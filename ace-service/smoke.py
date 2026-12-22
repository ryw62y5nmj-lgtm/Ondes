"""Opt-in real inference smoke test; requires an already running private bridge."""
import argparse
import json
import os
import secrets
import time
from urllib.request import Request, urlopen

p=argparse.ArgumentParser(description=__doc__)
p.add_argument("--model",default="acestep-v15-xl-turbo")
p.add_argument("--timeout",type=int,default=180)
p.add_argument("--seed",type=int,default=None,help="Explicit seed to reproduce a result; random by default to avoid cache")
a=p.parse_args()
if not 10<=a.timeout<=300:raise SystemExit("Timeout must be 10–300 s")
url=os.environ.get("ONDES_ACE_URL","http://127.0.0.1:8766").rstrip("/")
token=os.environ["ONDES_ACE_TOKEN"]
def request(path,body=None,raw=False):
    headers={"Authorization":"Bearer "+token,"Content-Type":"application/json"}
    with urlopen(Request(url+path,data=json.dumps(body).encode() if body is not None else None,headers=headers),timeout=30) as r:
        content=r.read(24*1024*1024+1)
    if len(content)>24*1024*1024:raise RuntimeError("Too large")
    return content if raw else json.loads(content)
health=request("/health")
if a.model not in health["models"] or health.get("suspended"):raise SystemExit("Selected model not ready")
started=time.monotonic()
job=request("/jobs",{"model":a.model,"prompt":"minimal house DJ instrumental, tight four-four, clean percussion, no voices, no bass, C major",
                     "key_scale":"C Major","bpm":120,"duration":12,"creativity":.35,"seed":a.seed if a.seed is not None else secrets.randbelow(2147483648),"priority":0,"ttl":a.timeout})
while job["state"] in {"queued","running"}:
    if time.monotonic()-started>a.timeout:raise TimeoutError("Inference deadline exceeded")
    time.sleep(2);job={**request("/jobs/"+job["id"]),"id":job["id"]}
if job["state"]!="ready":raise RuntimeError(job)
audio=request("/jobs/"+job["id"]+"/audio",raw=True)
# Python 3.12 wave supports PCM. ACE WAV may use IEEE float, so verify
# both using ffprobe on stdin instead of assuming integer sample format.
import subprocess
info=json.loads(subprocess.run(["ffprobe","-v","error","-show_entries","stream=sample_rate,channels:format=duration","-of","json","pipe:0"],input=audio,capture_output=True,check=True,timeout=10).stdout)
if not info["streams"] or int(info["streams"][0]["channels"]) not in {1,2}:raise RuntimeError("Invalid generated audio")
print(json.dumps({"model":a.model,"seconds":round(time.monotonic()-started,2),"bytes":len(audio),"audio":info,"gpu":request("/health").get("gpu")},indent=2))
