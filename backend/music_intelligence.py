import os
import subprocess
import json
import httpx
import essentia.standard as es
import numpy as np

def analyze_audio(path):
    audio=es.MonoLoader(filename=path,sampleRate=44100)()
    if len(audio)<44100: raise ValueError("Audio too short")
    bpm,beats,confidence,_,_=es.RhythmExtractor2013(method="multifeature")(audio)
    key,scale,strength=es.KeyExtractor()(audio)
    return {"bpm":float(bpm),"beats":beats.tolist(),"tempo_confidence":float(confidence),"key":key,"scale":scale,"key_strength":float(strength),"rms":float(np.sqrt(np.mean(audio**2))),"duration":len(audio)/44100}

def fingerprint(path):
    result=subprocess.run(["fpcalc","-json","-length","120",path],capture_output=True,text=True,timeout=60,check=True)
    return json.loads(result.stdout)

async def identify(path):
    key=os.environ.get("ACOUSTID_API_KEY")
    if not key: return {"status":"not_configured"}
    fp=await __import__("asyncio").to_thread(fingerprint,path)
    async with httpx.AsyncClient(timeout=20) as client:
        response=await client.post("https://api.acoustid.org/v2/lookup",data={"client":key,"duration":int(fp["duration"]),"fingerprint":fp["fingerprint"],"meta":"recordings"})
        response.raise_for_status()
        data=response.json()
        if data.get("status")!="ok": return {"status":"lookup_failed"}
        candidates=sorted(data.get("results",[]),key=lambda x:x.get("score",0),reverse=True)
        if not candidates or candidates[0].get("score",0)<0.9: return {"status":"unmatched"}
        recordings=candidates[0].get("recordings",[])
        if len(recordings)!=1: return {"status":"ambiguous"}
        mbid=recordings[0]["id"]
        response=await client.get("https://musicbrainz.org/ws/2/recording/"+mbid,params={"fmt":"json","inc":"artist-credits+isrcs"},headers={"User-Agent":os.environ.get("MUSICBRAINZ_USER_AGENT","Ondes/2.0 (https://github.com/ryw62y5nmj-lgtm/Ondes)")})
        response.raise_for_status()
        record=response.json()
        return {"status":"matched","mbid":mbid,"confidence":candidates[0]["score"],"title":record.get("title"),"artist":"".join(a.get("name","")+a.get("joinphrase","") for a in record.get("artist-credit",[])),"isrcs":record.get("isrcs",[])}
