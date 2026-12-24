import os
from fastapi import FastAPI, HTTPException, Depends
from fastapi.middleware.cors import CORSMiddleware
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from pydantic import BaseModel, Field
import httpx
app=FastAPI(title="Ondes API",version="2.0.0-alpha")
app.add_middleware(CORSMiddleware,allow_origins=["https://ryw62y5nmj-lgtm.github.io"],allow_methods=["GET","POST"],allow_headers=["Authorization","Content-Type"])
bearer=HTTPBearer()
async def user(auth:HTTPAuthorizationCredentials=Depends(bearer)):
    url=os.getenv("SUPABASE_URL")
    key=os.getenv("SUPABASE_PUBLISHABLE_KEY")
    if not url or not key: raise HTTPException(503,"Auth not configured")
    try:
        async with httpx.AsyncClient(timeout=8) as client:
            r=await client.get(url.rstrip("/")+"/auth/v1/user",headers={"apikey":key,"Authorization":"Bearer "+auth.credentials})
    except httpx.HTTPError: raise HTTPException(503,"Auth unavailable")
    if r.status_code!=200: raise HTTPException(401,"Invalid session")
    return r.json()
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
            return {"analysis":analysis,"metadata":metadata}
