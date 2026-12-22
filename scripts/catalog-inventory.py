"""Build a deterministic catalogue manifest from rights information at the source."""
import argparse
import collections
import csv
import hashlib
import html
import importlib.util
import io
import json
from pathlib import Path
import random
import re
import time
import urllib.parse
import urllib.request
import zipfile

spec = importlib.util.spec_from_file_location("fma", Path(__file__).with_name("prepare-fma.py"))
fma = importlib.util.module_from_spec(spec)
spec.loader.exec_module(fma)

def license_from_url(value):
    p = urllib.parse.urlsplit(value.strip())
    if p.scheme not in ("http", "https") or p.netloc.lower() not in ("creativecommons.org", "www.creativecommons.org"):
        return None
    if p.query or p.fragment: return None
    path = p.path.rstrip("/").lower()
    m = re.fullmatch(r"/licenses/by/(1\.0|2\.0|2\.5|3\.0|4\.0)(?:/[a-z]{2}(?:-[a-z]{2})?)?", path)
    if m: return "CC-BY-"+m[1], "https://creativecommons.org"+path+"/"
    if path == "/publicdomain/zero/1.0": return "CC0", "https://creativecommons.org/publicdomain/zero/1.0/"
    return None

def fma_candidates(rows):
    for row in rows:
        lic=license_from_url(row.get("license_url",""))
        ident=row.get("track_id","").strip()
        artist=row.get("artist_id","").strip()
        name=row.get("artist_name","").strip()
        title=row.get("track_title","").strip()
        if not lic or not ident.isdigit() or not artist or not name or not title: continue
        yield {"id":ident.zfill(6),"catalog":"fma","artistId":artist,"artist":name,
               "title":title,"license":lic[0],"licenseUrl":lic[1],
               "source":row.get("track_url","") or "https://github.com/mdeff/fma",
               "archiveEntry":f"fma_full/{ident.zfill(6)[:3]}/{ident.zfill(6)}.mp3",
               "durationText":row.get("track_duration","")}

def fma_inventory(metadata_path=None,audio_path=None):
    raw=metadata_path or fma.RangeFile(fma.BASE+"fma_metadata.zip")
    with zipfile.ZipFile(raw) as z:
        entry=z.getinfo("fma_metadata/raw_tracks.csv")
        if isinstance(raw,fma.RangeFile):raw.prefetch_member(entry)
        with z.open(entry) as data:
            rows=list(fma_candidates(csv.DictReader(io.TextIOWrapper(data,encoding="utf-8-sig"))))
    # Match the raw catalogue against the actual audio release.
    archive=audio_path or fma.RangeFile(fma.BASE+"fma_full.zip")
    with zipfile.ZipFile(archive) as z:
        names={i.filename:i.file_size for i in z.infolist()}
    missing=[t["id"] for t in rows if t["archiveEntry"] not in names]
    available=[{**t,"bytes":names[t["archiveEntry"]]} for t in rows if t["archiveEntry"] in names]
    unique={t["id"]:t for t in available}
    print(f"FMA: {len(unique)} tracks with explicit CC BY/CC0 URLs in the archive; {len(missing)} licensed metadata rows without audio",flush=True)
    return list(unique.values()),{"missingAudio":missing,"source":"FMA release 2017"}

USER_AGENT="OndesResearch/1.0 (https://github.com/ryw62y5nmj-lgtm/Ondes)"
API="https://commons.wikimedia.org/w/api.php"
def commons_request(params):
    url=API+"?"+urllib.parse.urlencode({"action":"query","format":"json","maxlag":"5",**params})
    req=urllib.request.Request(url,headers={"User-Agent":USER_AGENT})
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req,timeout=30) as resp: result=json.load(resp)
            if "error" in result: raise RuntimeError(result["error"].get("info","Commons error"))
            time.sleep(.25)
            return result
        except (OSError,RuntimeError) as err:
            if attempt==2:raise
            time.sleep(2**attempt)

def clean_html(value):
    return " ".join(html.unescape(re.sub(r"<[^>]*>"," ",value)).split())

def commons_candidate(page):
    infos=page.get("imageinfo",[])
    if not infos:return None
    info=infos[0]
    meta=info.get("extmetadata",{})
    if not isinstance(meta,dict):return None
    def value(k):
        field=meta.get(k,{})
        return field.get("value","") if isinstance(field,dict) else ""
    lic=license_from_url(value("LicenseUrl"))
    artist=clean_html(value("Artist"))
    url=info.get("url","")
    address=urllib.parse.urlsplit(url)
    mime=info.get("mime","")
    if not lic or not artist or re.search(r"no machine-readable|unknown author|author unknown|not provided",artist,re.I) or address.scheme!="https" or address.netloc!="upload.wikimedia.org" or not (mime.startswith("audio/") or mime=="application/ogg"):return None
    if not page.get("pageid") or not page.get("title","").startswith("File:"):return None
    title=page["title"][5:]
    return {"id":"wc-"+str(page["pageid"]),"catalog":"commons","artistId":"wc-"+hashlib.sha256(artist.casefold().encode()).hexdigest()[:20],
            "artist":artist,"title":title,"license":lic[0],"licenseUrl":lic[1],
            "source":info.get("descriptionurl","https://commons.wikimedia.org/wiki/"+urllib.parse.quote(page["title"])),
            "audioUrl":url,"bytes":info.get("size",0)}

def commons_inventory(limit=400,max_categories=80):
    # The music-by-genre tree excludes speech and generic sound effects.
    queue=collections.deque([("Category:Audio files of music by genre",0),("Category:Audio files of music",0)])
    seen=set();rows={};errors=[]
    while queue and len(seen)<max_categories and len(rows)<limit:
        category,depth=queue.popleft()
        if category in seen:continue
        seen.add(category)
        if depth<2:
            extra={}
            while True:
                try:q=commons_request({"list":"categorymembers","cmtitle":category,"cmtype":"subcat","cmlimit":100,**extra})
                except Exception as error:errors.append(str(error));break
                for p in (q.get("query",{}).get("categorymembers",[]) or []):
                    title=p["title"]
                    if category.endswith("by genre") or depth>0:
                        if not re.search(r"partial|pronunciation|tuning|rhythm patterns|demonstration|MIDI|sound logo",title,re.I):
                            queue.append((title,depth+1))
                if not q.get("continue"):break
                extra=q["continue"]
        extra={};pages_read=0
        while len(rows)<limit and pages_read<4:
            pages_read+=1
            try:q=commons_request({"generator":"categorymembers","gcmtitle":category,"gcmtype":"file","gcmlimit":50,
                "prop":"imageinfo","iiprop":"url|mime|extmetadata|size","iiextmetadatafilter":"LicenseUrl|Artist",**extra})
            except Exception as error:errors.append(str(error));break
            pages=q.get("query",{}).get("pages",{})
            for page in (pages.values() if isinstance(pages,dict) else pages):
                t=commons_candidate(page)
                if t:rows[t["id"]]=t
                if len(rows)>=limit:break
            if not q.get("continue"):break
            extra=q["continue"]
        print(f"Commons: {len(seen)} categories, {len(rows)} licensed audio files",flush=True)
    return list(rows.values()),{"categoriesVisited":len(seen),"remainingCategories":len(queue),"limit":limit,"maxCategories":max_categories,"errors":errors}

def build_batches(tracks,batch_size,seed=20261222):
    # Shuffle deterministically within each source, mix artists across batches.
    rng=random.Random(seed)
    all_tracks=sorted(tracks,key=lambda t:t["id"]);rng.shuffle(all_tracks)
    by_source=collections.defaultdict(list)
    for t in all_tracks:by_source[t["catalog"]].append(t)
    interleaved=[]
    while any(by_source.values()):
        for source in sorted(by_source):
            if by_source[source]:interleaved.append(by_source[source].pop())
    return [interleaved[i:i+batch_size] for i in range(0,len(interleaved),batch_size)]

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output",required=True)
    parser.add_argument("--batch-size",type=int,default=80)
    parser.add_argument("--commons-limit",type=int,default=400)
    parser.add_argument("--commons-categories",type=int,default=80)
    parser.add_argument("--fma-metadata")
    parser.add_argument("--fma-audio")
    parser.add_argument("--fma-only",action="store_true")
    args=parser.parse_args()
    if not 20<=args.batch_size<=120:parser.error("batch size must be 20–120")
    tracks,report=fma_inventory(args.fma_metadata,args.fma_audio)
    reports={"fma":report}
    if not args.fma_only:
        try:
            extra,reports["commons"]=commons_inventory(args.commons_limit,args.commons_categories)
            tracks.extend(extra)
        except Exception as error:
            reports["commons"]={"error":str(error)}
            print("Commons inventory failed independently:",error,flush=True)
    batches=build_batches(tracks,args.batch_size)
    if len(batches)>250:raise RuntimeError("Too many batches for a single GitHub matrix; increase batch size or split inventory")
    out=Path(args.output);out.mkdir(parents=True,exist_ok=True)
    for i,batch in enumerate(batches):
        (out/f"batch-{i:03}.json").write_text(json.dumps(batch,ensure_ascii=False),encoding="utf-8")
    info={"tracks":len(tracks),"counts":dict(collections.Counter(t["catalog"] for t in tracks)),
          "batches":len(batches),"reports":reports}
    (out/"inventory-report.json").write_text(json.dumps(info,ensure_ascii=False,indent=2),encoding="utf-8")
    (out/"matrix.json").write_text(json.dumps({"batch":[f"{i:03}" for i in range(len(batches))]}),encoding="utf-8")
    print(json.dumps({k:v for k,v in info.items() if k!="reports"}),flush=True)

if __name__=="__main__":main()
