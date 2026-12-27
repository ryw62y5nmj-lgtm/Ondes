import os
from fastapi import FastAPI, HTTPException, Depends
from fastapi.middleware.cors import CORSMiddleware
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from pydantic import BaseModel, Field
import httpx
app=FastAPI(title="Ondes API",version="2.0.0-alpha")
app.add_middleware(CORSMiddleware,allow_origins=["https://ryw62y5nmj-lgtm.github.io"],allow_methods=["GET","POST"],allow_headers=["Authorization","Content-Type"])
bearer=HTTPBearer()
async def session_access(auth:HTTPAuthorizationCredentials):
    url=os.getenv("SUPABASE_URL")
    key=os.getenv("SUPABASE_PUBLISHABLE_KEY")
    if not url or not key: raise HTTPException(503,"Auth not configured")
    try:
        async with httpx.AsyncClient(timeout=8) as client:
            r=await client.get(url.rstrip("/")+"/auth/v1/user",headers={"apikey":key,"Authorization":"Bearer "+auth.credentials})
    except httpx.HTTPError: raise HTTPException(503,"Auth unavailable")
    if r.status_code!=200: raise HTTPException(401,"Invalid session")
    try:
        async with httpx.AsyncClient(timeout=8) as client:
            access=await client.post(url.rstrip("/")+"/rest/v1/rpc/my_access",headers={"apikey":key,"Authorization":"Bearer "+auth.credentials},json={})
    except httpx.HTTPError: raise HTTPException(503,"Access unavailable")
    if access.status_code!=200: raise HTTPException(503,"Access unavailable")
    rights=access.json()
    if not isinstance(rights,dict) or rights.get("active") is not True: raise HTTPException(403,"Active account required")
    return r.json(), rights

async def user(auth:HTTPAuthorizationCredentials=Depends(bearer)):
    identity, _ = await session_access(auth)
    return identity

async def admin_user(auth:HTTPAuthorizationCredentials=Depends(bearer)):
    identity, rights = await session_access(auth)
    if rights.get("is_admin") is not True:
        raise HTTPException(403,"Administrator required")
    return identity

class Track(BaseModel):
    bpm:float=Field(gt=0,le=400)
    energy:float=Field(ge=0,le=1)
class Pair(BaseModel):
    outgoing:Track
    incoming:Track
@app.get("/api/v2/health")
def health():
    return {"status":"ok","version":"2.0.0-alpha","audio_engine":"local","cloud_audio":"existing Modal service"}
@app.post("/api/v2/automix")
def automix(pair:Pair, identity=Depends(user)):
    a,b=pair.outgoing,pair.incoming
    factor=min((0.5,1,2),key=lambda k:abs(b.bpm*k/a.bpm-1))
    ratio=a.bpm/(b.bpm*factor)
    return {"tempo_ratio":ratio,"compatible":abs(ratio-1)<=0.08,"suggested_bars":8 if abs(a.energy-b.energy)<0.3 else 4,"advisory_only":True}

from typing import Literal
class AnalysisSummary(BaseModel):
    bpm:float=Field(gt=0,le=400)
    energy:float=Field(ge=0,le=1)
    duration:float=Field(gt=0,le=86400)
    camelot:str=Field(pattern=r"^(?:[1-9]|1[0-2])[AB]$")
@app.post("/api/v2/analyze")
def analyze_summary(track:AnalysisSummary, identity=Depends(user)):
    return {"analysis":track.model_dump(),"source":"client-analysis","energy_class":"high" if track.energy>=0.7 else "low" if track.energy<0.3 else "medium"}
@app.post("/api/v2/grandmix")
def grandmix_advice(pair:Pair, identity=Depends(user)):
    plan=automix(pair,identity)
    return {**plan,"roles":["vocals","drums","bass","other"],"render":"local","separation":"existing-cloud-or-local"}
@app.get("/api/v2/capabilities")
def capabilities():
    return {"analysis":"local","automix":"local-with-server-advice","grandmix":"local-with-server-advice","stems":"existing-modal","learning":"existing-supabase","identification":"acoustid-chromaprint","metadata":"musicbrainz-automatic"}

from fastapi import Request
from tempfile import NamedTemporaryFile
from starlette.concurrency import run_in_threadpool
import asyncio
audio_slots=asyncio.Semaphore(2)
@app.post("/api/v2/audio")
async def audio_analysis(request:Request, identity=Depends(user)):
    from music_intelligence import analyze_audio, identify
    limit=40*1024*1024
    if not request.headers.get("content-type","").startswith(("audio/","application/octet-stream")):
        raise HTTPException(415,"Audio required")
    async with audio_slots:
        with NamedTemporaryFile(suffix=".audio") as tmp:
            size=0
            async for chunk in request.stream():
                size+=len(chunk)
                if size>limit: raise HTTPException(413,"Audio too large")
                tmp.write(chunk)
            tmp.flush()
            if not size: raise HTTPException(400,"Empty audio")
            try:
                analysis=await run_in_threadpool(analyze_audio,tmp.name)
            except Exception:
                raise HTTPException(422,"Audio analysis failed")
            try:
                metadata=await identify(tmp.name)
            except Exception:
                metadata={"status":"unavailable"}
            return {"analysis":analysis,"metadata":metadata,"tags":await run_in_threadpool(probe_tags,tmp.name)}

# Artwork lookup: authenticated, bounded, and shared per warm container.
import time
import base64
import re
from collections import OrderedDict
cover_lock=asyncio.Lock()
cover_cache=OrderedDict()
mb_next=0.0
class CoverQuery(BaseModel):
    artist:str=Field(min_length=1,max_length=200)
    album:str=Field(default='',max_length=200)
    title:str=Field(default='',max_length=200)
def normalized(s):
    return re.sub(r"[^\w]+","",s.casefold())
async def mb_request(client,params):
    global mb_next
    for attempt in range(3):
        await asyncio.sleep(max(0,mb_next-time.monotonic()))
        mb_next=time.monotonic()+1.1
        try:
            r=await client.get("https://musicbrainz.org/ws/2/release",params=params)
            if r.status_code not in (429,503): return r
        except httpx.HTTPError:
            pass
        await asyncio.sleep(2**attempt)
    return None
@app.post("/api/v2/cover")
async def cover_lookup(query:CoverQuery,identity=Depends(user)):
    if not query.album and query.title:
        async with httpx.AsyncClient(timeout=10,headers={'User-Agent':'Ondes/2.1 (https://github.com/ryw62y5nmj-lgtm/Ondes)'}) as lookup:
            try:
                response=await lookup.get('https://itunes.apple.com/search',params={'term':query.artist+' '+query.title,'entity':'song','limit':20,'country':'US'})
                response.raise_for_status()
                matches=[x for x in response.json().get('results',[]) if normalized(x.get('artistName',''))==normalized(query.artist) and normalized(x.get('trackName',''))==normalized(query.title)]
                albums={normalized(x.get('collectionName','')) for x in matches if x.get('collectionName')}
                if len(albums)!=1: return {'source':None,'logs':['Titre/artiste : correspondance absente ou album ambigu']}
                query=CoverQuery(artist=query.artist,album=matches[0]['collectionName'],title=query.title)
            except (httpx.HTTPError,ValueError): return {'source':None,'logs':['Recherche titre/artiste indisponible']}
    key=(normalized(query.artist),normalized(query.album))
    if not all(key): raise HTTPException(422,"Invalid album")
    async with cover_lock:
        cached=cover_cache.get(key)
        if cached and cached[0]>time.monotonic():
            return {**cached[1],"cache":True}
        logs=[]
        async with httpx.AsyncClient(timeout=10,follow_redirects=True,headers={"User-Agent":"Ondes/2.1 (https://github.com/ryw62y5nmj-lgtm/Ondes)"}) as client:
            q=lambda s: re.sub(r'[^\w\s-]',' ',s)
            try:
                r=await mb_request(client,{"query":'release:"'+q(query.album)+'" AND artist:"'+q(query.artist)+'"',"fmt":"json","limit":8})
                logs.append("MusicBrainz HTTP "+str(r.status_code if r is not None else "503/timeout"))
                if r is not None and r.is_success:
                    for rel in r.json().get("releases",[]):
                        if normalized(rel.get("title",""))!=key[1] or not any(normalized(a.get("name",""))==key[0] for a in rel.get("artist-credit",[])): continue
                        rid=rel.get("id","")
                        if not re.fullmatch(r"[a-f0-9-]{36}",rid): continue
                        a=await client.get("https://coverartarchive.org/release/"+rid+"/front-250")
                        logs.append("Cover Art Archive HTTP "+str(a.status_code))
                        if a.is_success and a.headers.get("content-type","").split(";")[0] in ("image/jpeg","image/png","image/webp") and len(a.content)<=2*1024*1024:
                            result={"source":"coverartarchive","image":"data:"+a.headers["content-type"].split(";")[0]+";base64,"+base64.b64encode(a.content).decode(),"logs":logs}
                            break
                    else: result=None
                else: result=None
            except (httpx.HTTPError,ValueError):
                result=None
                logs.append("MusicBrainz/CAA network error")
            if result is None:
                try:
                    r=await client.get("https://itunes.apple.com/search",params={"term":query.artist+" "+query.album,"entity":"album","limit":15,"country":"US"})
                    logs.append("iTunes HTTP "+str(r.status_code))
                    if r.is_success:
                        for item in r.json().get("results",[]):
                            if normalized(item.get("artistName",""))!=key[0] or normalized(item.get("collectionName",""))!=key[1]: continue
                            url=item.get("artworkUrl100","")
                            if url.startswith("https://") and ".mzstatic.com/" in url:
                                result={"source":"itunes","url":url,"album_url":item.get("collectionViewUrl"),"logs":logs}
                                break
                except (httpx.HTTPError,ValueError):
                    logs.append("iTunes network error")
            if result is None: return {"source":None,"logs":logs}
            result['album']=query.album
            cover_cache[key]=(time.monotonic()+86400,result)
            while len(cover_cache)>64: cover_cache.popitem(last=False)
            return result

def probe_tags(path):
    import subprocess,json
    try:
        p=subprocess.run(["ffprobe","-v","error","-show_format","-show_streams","-of","json",path],capture_output=True,text=True,timeout=15,check=True)
        data=json.loads(p.stdout)
        fmt=data.get("format",{})
        stream=next((x for x in data.get("streams",[]) if x.get("codec_type")=="audio"),{})
        tags={str(k).lower():str(v)[:1000] for k,v in {**stream.get("tags",{}),**fmt.get("tags",{})}.items()}
        allowed=("title","artist","album","album_artist","albumartist","genre","date","year","track","disc","composer","producer","isrc","label","publisher")
        return {**{k:tags[k] for k in allowed if k in tags},"codec":stream.get("codec_name"),"sample_rate":stream.get("sample_rate"),"bit_rate":fmt.get("bit_rate"),"duration":fmt.get("duration")}
    except (OSError,ValueError,subprocess.SubprocessError):
        return {}


# Facturation de l'espace Modal : aucun jeton Modal transmis au navigateur.
from datetime import datetime, timezone
from xml.etree import ElementTree
import math

billing_lock=asyncio.Lock()
billing_cache=None

def modal_costs():
    import modal
    summary=modal.Workspace.from_context().billing.summary(cycle="this month")
    values=[float(summary.metered_cost),float(summary.billed_cost)]
    if not all(math.isfinite(x) for x in values):
        raise ValueError("Invalid billing totals")
    return values

async def eur_rate():
    try:
        async with httpx.AsyncClient(timeout=5) as client:
            response=await client.get("https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml")
            response.raise_for_status()
        root=ElementTree.fromstring(response.content)
        for day in root.iter():
            if "time" not in day.attrib: continue
            for rate in day:
                if rate.get("currency")=="USD":
                    value=float(rate.attrib["rate"])
                    if math.isfinite(value) and value>0: return value,day.attrib["time"]
    except Exception:
        pass
    return None,None

@app.get("/api/v2/admin/modal-billing")
async def modal_billing(identity=Depends(admin_user)):
    global billing_cache
    async with billing_lock:
        today=datetime.now(timezone.utc).date().isoformat()
        if billing_cache and billing_cache[0]>time.monotonic() and billing_cache[1]["day"]==today:
            return billing_cache[1]
        try:
            gross,net=await run_in_threadpool(modal_costs)
        except Exception:
            raise HTTPException(503,"Modal billing unavailable for this workspace")
        rate,fx_date=await eur_rate()
        result={"month":today[:7],"day":today,"metered_usd":gross,"billed_usd":net,
                "metered_eur":gross/rate if rate else None,"billed_eur":net/rate if rate else None,
                "fx_date":fx_date}
        billing_cache=(time.monotonic()+900,result)
        return result
