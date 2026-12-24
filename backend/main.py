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
