"""Fetch one catalogue batch, preserve credits; use separate intro/outro windows for long recordings."""
import argparse
import hashlib
import importlib.util
import json
from pathlib import Path
import re
import shutil
import subprocess
import urllib.parse
import urllib.request
import zipfile

spec=importlib.util.spec_from_file_location("catalog",Path(__file__).with_name("catalog-inventory.py"))
catalog=importlib.util.module_from_spec(spec);spec.loader.exec_module(catalog)
LIMIT=128*1024*1024

def command(args):
    return subprocess.run(args,check=True,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=180).stdout

def normalize(raw,track,out):
    digest=hashlib.sha256(raw.read_bytes()).hexdigest()
    info=json.loads(command(["ffprobe","-v","error","-select_streams","a:0","-show_entries","format=duration","-of","json",str(raw)]))
    duration=float(info["format"]["duration"])
    if duration<3:raise ValueError("Recording shorter than 3 s")
    identifier=track["id"]
    def encode(name,seek=None,length=None):
        target=out/name
        args=["ffmpeg","-nostdin","-v","error","-y"]
        if seek is not None:args+=["-ss",str(seek)]
        args+=["-i",str(raw),"-map","0:a:0","-vn","-ac","2","-ar","22050","-b:a","96k"]
        if length is not None:args+=["-t",str(length)]
        command(args+[str(target)])
    if duration>480:
        # Distinct real windows, never splice unrelated parts together.
        start=identifier+"-in.mp3";end=identifier+"-out.mp3"
        encode(start,0,180);encode(end,max(0,duration-180),180)
        return {**track,"sha256":digest,"duration":duration,"audioFile":start,"outAudioFile":end,"windows":"first/last 180 s"}
    name=identifier+".mp3";encode(name)
    return {**track,"sha256":digest,"duration":duration,"audioFile":name,"windows":"full"}

def prepare(manifest,output,audio=None):
    missing_tools=[name for name in ("ffmpeg","ffprobe") if not shutil.which(name)]
    if missing_tools:raise RuntimeError("Missing required audio tools: "+", ".join(missing_tools))
    tracks=json.loads(Path(manifest).read_text(encoding="utf-8"))
    out=Path(output);out.mkdir(parents=True,exist_ok=True)
    raw=out/"temporary-audio";picked=[];skipped=[]
    archive=None;src=None;seen=set()
    try:
        if any(t["catalog"]=="fma" for t in tracks):
            src=audio or catalog.fma.RangeFile(catalog.fma.BASE+"fma_full.zip")
            archive=zipfile.ZipFile(src)
        for t in tracks:
            try:
                if not re.fullmatch(r"[a-z0-9-]{1,60}",t["id"]) or not catalog.license_from_url(t.get("licenseUrl","")):raise ValueError("invalid ID or license")
                if not 0<t.get("bytes",0)<=LIMIT:raise ValueError("source size outside 128 MiB processing limit")
                if t["catalog"]=="fma":
                    entry=archive.getinfo(t["archiveEntry"])
                    if entry.file_size>LIMIT:raise ValueError("archive entry exceeds processing limit")
                    if isinstance(src,catalog.fma.RangeFile):src.prefetch_member(entry)
                    raw.write_bytes(archive.read(entry))  # CRC verified
                elif t["catalog"]=="commons":
                    u=urllib.parse.urlsplit(t["audioUrl"])
                    if u.scheme!="https" or u.netloc!="upload.wikimedia.org":raise ValueError("invalid Commons URL")
                    req=urllib.request.Request(t["audioUrl"],headers={"User-Agent":catalog.USER_AGENT})
                    with urllib.request.urlopen(req,timeout=60) as response:
                        data=response.read(LIMIT+1)
                    if len(data)>LIMIT:raise ValueError("download exceeds limit")
                    raw.write_bytes(data)
                else:raise ValueError("unsupported source")
                row=normalize(raw,t,out)
                if row["sha256"] in seen:raise ValueError("duplicate exact source recording in batch")
                seen.add(row["sha256"])
                picked.append(row)
                print(f"{len(picked)}/{len(tracks)} | {t['id']} | {t['catalog']} | {row['windows']}",flush=True)
            except Exception as e:
                skipped.append({"id":t.get("id"),"reason":str(e)[:250]})
                print("Excluded",t.get("id"),str(e)[:250],flush=True)
            finally:raw.unlink(missing_ok=True)
    finally:
        if archive:archive.close()
        if hasattr(src,"close"):src.close()
    (out/"manifest.json").write_text(json.dumps({"dataset":"catalogues","tracks":picked,"planned":len(tracks),"skipped":skipped},ensure_ascii=False),encoding="utf-8")
    print(f"Prepared {len(picked)} of {len(tracks)}; skipped {len(skipped)}",flush=True)
if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__);p.add_argument("--batch",required=True);p.add_argument("--output",required=True);p.add_argument("--fma-audio")
    a=p.parse_args();prepare(a.batch,a.output,a.fma_audio)
