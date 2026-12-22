"""Prepare explicitly authorized audio profiles and control official LoRA API.
Run on the private GPU host, never through the public browser service."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
from urllib.request import Request, urlopen

GENRES={"techno","house","rap","afro-house","hardstyle","trance","pop","electronic","other"}
LICENSE=re.compile(r"https?://creativecommons\.org/(?:licenses/by/(?:[1-4]\.0|2\.5)(?:/[a-z]{2}(?:-[a-z]+)?)?|publicdomain/zero/1\.0)/?")
AUDIO={".wav",".mp3",".flac",".ogg",".opus",".m4a",".aac",".aiff"}

def run(cmd):
    return subprocess.run(cmd,check=True,capture_output=True,timeout=300).stdout

def allowed(row):
    return bool(row.get("artist") and row.get("title") and (
        LICENSE.fullmatch(str(row.get("licenseUrl",""))) or
        isinstance(row.get("authorization"),str) and len(row["authorization"].strip())>=20))

def prepare(manifest, source, output, genre):
    if genre not in GENRES: raise ValueError("Invalid profile genre")
    source=Path(source).resolve();out=Path(output).resolve()/genre
    out.mkdir(parents=True,exist_ok=True)
    if any(out.iterdir()):raise ValueError('Choose an empty output profile to preserve provenance')
    records=json.loads(Path(manifest).read_text());credits=[];errors=[]
    if not isinstance(records,list): raise ValueError("Expected list of audio records")
    for row in records:
        try:
            if not isinstance(row,dict) or not allowed(row): raise ValueError("Missing explicit rights or credits")
            audio=(source/row["file"]).resolve()
            if not audio.is_relative_to(source) or not audio.is_file() or audio.suffix.lower() not in AUDIO: raise ValueError("Invalid audio path")
            if audio.stat().st_size>512*1024*1024: raise ValueError("Audio exceeds 512 MiB")
            with audio.open("rb") as f: digest=hashlib.file_digest(f,"sha256").hexdigest()
            if any(x["sha256"]==digest for x in credits):continue
            duration=float(run(["ffprobe","-v","error","-show_entries","format=duration","-of","csv=p=0",str(audio)]))
            if not 10<=duration<=600: raise ValueError("Duration outside 10–600 s")
            stem=digest[:24];target=out/(stem+".wav")
            with tempfile.TemporaryDirectory(dir=out) as td:
                wav=Path(td)/"audio.wav";pcm=Path(td)/"sample.f32"
                run(["ffmpeg","-v","error","-nostdin","-y","-i",str(audio),"-vn","-ac","2","-ar","48000","-c:a","pcm_s16le",str(wav)])
                # Measure a representative up-to-90-second middle window. Full audio is retained.
                run(["ffmpeg","-v","error","-nostdin","-y","-ss",str(max(0,(duration-90)/2)),"-i",str(wav),"-t","90","-ac","2","-ar","22050","-f","f32le",str(pcm)])
                meta=json.loads(run(["node",str(Path(__file__).with_name("annotate.mjs")),str(pcm)]))
                wav.replace(target)
            # Never invent a caption, lyrics or key. User-supplied captions are optional;
            # ACE-Step Dataset Builder can auto-label the remaining tracks.
            annotation={k:meta[k] for k in ("bpm","keyscale","timesignature") if meta[k] is not None}
            if row.get("caption"):annotation["caption"]=str(row["caption"])[:1200]
            annotation["genre"]=genre.replace("-"," ")
            (out/(stem+".json")).write_text(json.dumps(annotation,ensure_ascii=False,indent=2))
            if isinstance(row.get("lyrics"),str): (out/(stem+".lyrics.txt")).write_text(row["lyrics"])
            credits.append({**row,"sha256":digest,"prepared":target.name,"duration":duration,"measured":meta})
            print("Prepared",target.name,flush=True)
        except Exception as e: errors.append({"file":row.get("file") if isinstance(row,dict) else None,"error":str(e)[:250]})
    # Keep metadata out of the scan directory to avoid confusing dataset scanner.
    report=out.parent/(genre+"-provenance.json")
    report.write_text(json.dumps({"profile":genre,"tracks":credits,"excluded":errors},ensure_ascii=False,indent=2))
    print("Prepared",len(credits),"excluded",len(errors),"report",report)
    if not credits:raise RuntimeError("No authorized audio prepared")

def api(method,path,body=None):
    base=os.environ.get("ACESTEP_URL","http://127.0.0.1:8001").rstrip("/")
    headers={"Content-Type":"application/json"}
    if os.environ.get("ACESTEP_API_KEY"):headers["Authorization"]="Bearer "+os.environ["ACESTEP_API_KEY"]
    with urlopen(Request(base+path,data=json.dumps(body).encode() if body is not None else None,headers=headers,method=method),timeout=30) as reply:
        result=json.load(reply)
    if isinstance(result,dict) and result.get("code",200)!=200: raise RuntimeError(str(result)[:500])
    return result

def control(args):
    # Check installed API schema instead of assuming unofficial endpoints.
    schema=api("GET","/openapi.json").get("paths",{})
    routes={"start":("POST","/v1/training/start"),"status":("GET","/v1/training/status"),"stop":("POST","/v1/training/stop")}
    method,path=routes[args.command]
    if method.lower() not in schema.get(path,{}):raise RuntimeError("Installed ACE-Step lacks this route/method; use official Gradio training UI")
    body=None
    if args.command=="start":
        if not args.tensor_dir.is_dir():raise ValueError("Tensor directory missing")
        if not 1<=args.epochs<=500:raise ValueError("Epochs must be between 1 and 500")
        models=api("GET","/v1/models")["data"]
        if models.get("default_model")!="acestep-v15-xl-base":raise RuntimeError("Load XL Base as the default non-quantized training model first")
        body={"tensor_dir":str(args.tensor_dir.resolve()),"output_dir":str(args.output.resolve()),"train_epochs":args.epochs}
    elif method=="POST":body={}
    print(json.dumps(api(method,path,body),indent=2))

if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__);sub=p.add_subparsers(dest="command",required=True)
    a=sub.add_parser("prepare");a.add_argument("manifest",type=Path);a.add_argument("source",type=Path);a.add_argument("output",type=Path);a.add_argument("--genre",choices=sorted(GENRES),required=True)
    a=sub.add_parser("start");a.add_argument("tensor_dir",type=Path);a.add_argument("output",type=Path);a.add_argument("--epochs",type=int,default=50)
    sub.add_parser("status");sub.add_parser("stop")
    args=p.parse_args()
    if args.command=="prepare":prepare(args.manifest,args.source,args.output,args.genre)
    else:control(args)
