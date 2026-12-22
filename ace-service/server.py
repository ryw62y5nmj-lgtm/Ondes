"""Private bridge between Ondes and the official ACE-Step 1.5 REST server."""
import hashlib
import hmac
import json
import math
import os
from pathlib import Path
import queue
import re
import subprocess
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit
from urllib.request import Request, urlopen, HTTPRedirectHandler, build_opener

MODELS = {"acestep-v15-xl-base", "acestep-v15-xl-sft", "acestep-v15-xl-turbo",
          "acestep-v15-base", "acestep-v15-sft", "acestep-v15-turbo"}
MAX_AUDIO = 24 * 1024 * 1024
MAX_JOBS = 12
class GenerationExpired(RuntimeError):
    """Upstream is known terminal, but audio arrived after its deadline."""

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        raise ValueError("Unexpected upstream redirect")

def canonical(data):
    return json.dumps(data, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()

def validate(data):
    if not isinstance(data, dict): raise ValueError("Invalid request")
    model = data.get("model")
    if model not in MODELS: raise ValueError("Unsupported model")
    prompt = data.get("prompt")
    if not isinstance(prompt, str) or not 1 <= len(prompt) <= 1200: raise ValueError("Invalid prompt")
    key = data.get("key_scale")
    if not isinstance(key, str) or not re.fullmatch(r"[A-G][#b]? (Major|Minor)", key): raise ValueError("Invalid key")
    bpm, duration, creativity = (data.get(x) for x in ("bpm", "duration", "creativity"))
    for v, lo, hi in [(bpm, 30, 300), (duration, 10, 40), (creativity, 0, 1)]:
        if type(v) not in (int,float) or not math.isfinite(v) or not lo <= v <= hi: raise ValueError("Invalid musical parameter")
    seed = data.get("seed")
    if type(seed) is not int or not 0 <= seed <= 2147483647: raise ValueError("Invalid seed")
    return {"model": model, "prompt": prompt, "key_scale": key, "bpm": round(bpm),
            "duration": round(duration, 2), "creativity": round(creativity, 2), "seed": seed}

class Upstream:
    def __init__(self, base, token=""):
        self.base, self.token = base.rstrip("/"), token
        if urlsplit(self.base).scheme not in {"http", "https"}: raise ValueError("Invalid upstream")
        self.opener = build_opener(NoRedirect())
    def request(self, path, body=None, audio=False):
        headers = {"Accept":"audio/wav" if audio else "application/json"}
        if self.token: headers["Authorization"] = "Bearer " + self.token
        if body is not None: headers["Content-Type"]="application/json"
        req=Request(self.base+path, data=canonical(body) if body is not None else None, headers=headers)
        with self.opener.open(req, timeout=30) as res:
            maximum = MAX_AUDIO if audio else 1024*1024
            content=res.read(maximum+1)
        if len(content)>maximum: raise ValueError("Upstream response too large")
        if audio:
            if content[:4]!=b"RIFF" or content[8:12]!=b"WAVE": raise ValueError("ACE-Step did not return WAV")
            return content
        result=json.loads(content)
        if result.get("code") != 200: raise RuntimeError("ACE-Step API rejected request")
        return result["data"]
    def models(self):
        return [m["name"] for m in self.request("/v1/models")["models"] if m["name"] in MODELS and m.get("is_loaded",True)]
    def generate(self, spec, deadline):
        if spec["model"] not in self.models(): raise RuntimeError("Selected model is not loaded")
        turbo=spec["model"].endswith("-turbo")
        req={"model":spec["model"],"prompt":spec["prompt"],"lyrics":"[Instrumental]",
             "task_type":"text2music","bpm":spec["bpm"],"key_scale":spec["key_scale"],
             "time_signature":"4","audio_duration":spec["duration"],"audio_format":"wav",
             "thinking":False,"use_format":False,"use_cot_caption":False,"use_cot_language":False,
             "inference_steps":8 if turbo else 50,"batch_size":1,"use_random_seed":False,"seed":spec["seed"],
             "guidance_scale":round(8-2*spec["creativity"],2)}
        task=self.request("/release_task", req)["task_id"]
        # Do not submit a second GPU job until this one reaches a terminal state.
        # An expired request stops being useful to the browser, but the upstream
        # may still be working. Keep the queue closed until it finishes.
        while True:
            result=self.request("/query_result", {"task_id_list":[task]})
            if result:
                row=next((x for x in result if x.get("task_id")==task),None)
                if row and row["status"]==2: raise RuntimeError("ACE-Step generation failed")
                if row and row["status"]==1:
                    if time.monotonic()>deadline: raise GenerationExpired("Generation deadline elapsed")
                    records=json.loads(row["result"]) if isinstance(row["result"],str) else row["result"]
                    if not records: raise RuntimeError("Empty result")
                    item=records[0]
                    if item.get("dit_model") != spec["model"]: raise RuntimeError("Wrong or unverified model returned")
                    path=urlsplit(item["file"])
                    if path.scheme or path.netloc or path.path!="/v1/audio" or not path.query: raise ValueError("Unexpected audio URL")
                    return self.request(path.path+"?"+path.query, audio=True)
            if time.monotonic()>deadline+600: raise TimeoutError("Upstream stalled; restart bridge after checking GPU")
            time.sleep(2)

class Bridge:
    def __init__(self, upstream, cache, revision="v1", max_cache=512*1024*1024):
        self.upstream=upstream; self.cache=Path(cache); self.cache.mkdir(parents=True,exist_ok=True)
        self.revision=revision; self.max_cache=max_cache; self.jobs={}; self.lock=threading.Lock()
        self.pending=queue.PriorityQueue(MAX_JOBS); self.seq=0; self.fault=False
        threading.Thread(target=self.worker,daemon=True).start()
    def submit(self, data):
        spec=validate(data)
        priority=data.get("priority",0)
        if type(priority) is not int or not 0<=priority<=10: raise ValueError("Invalid priority")
        ttl=data.get("ttl",120)
        if type(ttl) not in (int,float) or not math.isfinite(ttl) or not 5<=ttl<=300: raise ValueError("Invalid deadline")
        key=hashlib.sha256(canonical([self.revision,spec])).hexdigest()
        with self.lock:
            if self.fault: raise RuntimeError("GPU queue suspended; check upstream and restart bridge")
            if key in self.jobs and self.jobs[key]["state"] in {"queued","running"}: return key
            if (self.cache/(key+".wav")).is_file():
                os.utime(self.cache/(key+".wav"),None)
                self.jobs[key]={"state":"ready","updated":time.time()};return key
            if self.pending.full(): raise queue.Full()
            self.seq+=1
            self.jobs[key]={"state":"queued","updated":time.time(),"attempt":self.seq}
            self.pending.put_nowait((priority,self.seq,key,spec,time.monotonic()+ttl))
            self.prune()
            return key
    def prune(self):
        for k,j in list(self.jobs.items()):
            if j["state"] not in {"queued","running"} and time.time()-j["updated"]>3600: self.jobs.pop(k)
        files=sorted(self.cache.glob("*.wav"),key=lambda p:p.stat().st_mtime)
        total=sum(p.stat().st_size for p in files)
        while files and total>self.max_cache:
            p=files.pop(0);total-=p.stat().st_size;p.unlink(missing_ok=True)
            self.jobs.pop(p.stem,None)
    def state(self,key):
        with self.lock: return dict(self.jobs.get(key,{"state":"missing"}))
    def cancel(self,key):
        with self.lock:
            row=self.jobs.get(key)
            if not row:return None
            if row["state"] in {"queued","running"}:
                row.update(state="cancelled",updated=time.time())
            return dict(row)
    def worker(self):
        while True:
            _,seq,key,spec,deadline=self.pending.get()
            try:
                with self.lock:
                    row=self.jobs.get(key)
                    # A queued key can be cancelled and resubmitted; don't execute
                    # its stale attempt or overwrite the replacement.
                    if not row or row.get("attempt")!=seq or row["state"]!="queued":continue
                    if self.fault or time.monotonic()>deadline:
                        row.update(state="failed",updated=time.time(),error="Generation expired or GPU queue suspended");continue
                    row.update(state="running",updated=time.time())
                audio=self.upstream.generate(spec,deadline)
                with self.lock:
                    row=self.jobs.get(key)
                    if not row or row.get("attempt")!=seq or row["state"]!="running":continue
                    if time.monotonic()>deadline:
                        row.update(state="failed",updated=time.time(),error="Generation deadline elapsed");continue
                    temp=self.cache/(key+".part")
                    try: temp.write_bytes(audio);temp.replace(self.cache/(key+".wav"))
                    finally: temp.unlink(missing_ok=True)
                    row.update(state="ready",updated=time.time())
                    self.prune()
            except Exception as e:
                with self.lock:
                    # An unknown GPU state still fails closed, even on cancellation.
                    if isinstance(e,(OSError,TimeoutError)):self.fault=True
                    row=self.jobs.get(key)
                    if row and row.get("attempt")==seq and row["state"]=="running":
                        row.update(state="failed",updated=time.time(),error=str(e)[:180])
            finally:self.pending.task_done()

def gpu_status():
    try:
        r=subprocess.run(["nvidia-smi","--query-gpu=memory.used,memory.total,utilization.gpu","--format=csv,noheader,nounits"],
                         capture_output=True,text=True,timeout=2,check=True)
        return [{"usedMB":int(a),"totalMB":int(b),"utilization":int(c)} for a,b,c in
                (line.split(",") for line in r.stdout.strip().splitlines())]
    except (OSError,ValueError,subprocess.SubprocessError): return None

def handler(bridge, token, origins):
    class Handler(BaseHTTPRequestHandler):
        def log_message(self,*args): pass
        def headers_common(self, content_type, length):
            self.send_header("Content-Type",content_type);self.send_header("Content-Length",str(length))
            self.send_header("Cache-Control","no-store");self.send_header("Vary","Origin")
            origin=self.headers.get("Origin")
            if origin in origins: self.send_header("Access-Control-Allow-Origin",origin)
        def reply(self,status,data):
            body=canonical(data);self.send_response(status);self.headers_common("application/json",len(body))
            self.end_headers();self.wfile.write(body)
        def authorized(self):
            origin=self.headers.get("Origin")
            return (not origin or origin in origins) and hmac.compare_digest(self.headers.get("Authorization",""),"Bearer "+token)
        def do_OPTIONS(self):
            if self.headers.get("Origin") not in origins: self.reply(403,{"error":"Origin denied"});return
            self.send_response(204);self.headers_common("text/plain",0)
            self.send_header("Access-Control-Allow-Methods","GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers","Content-Type, Authorization")
            self.send_header("Access-Control-Allow-Private-Network","true")
            self.end_headers()
        def do_POST(self):
            if not self.authorized(): self.reply(401,{"error":"Unauthorized"});return
            cancel=re.fullmatch(r"/jobs/([0-9a-f]{64})/cancel",self.path)
            if cancel:
                try:
                    size=int(self.headers.get("Content-Length","0"))
                    if not 0<=size<=1024:raise ValueError("Invalid body length")
                    if size:self.rfile.read(size)
                except (ValueError,TypeError):self.reply(400,{"error":"Invalid request"});return
                row=bridge.cancel(cancel[1])
                self.reply(200 if row else 404,row or {"error":"Not found"});return
            if self.path!="/jobs": self.reply(404,{"error":"Not found"});return
            try:
                size=int(self.headers.get("Content-Length","0"))
                if not 0<size<=8192: raise ValueError("Invalid body length")
                if self.headers.get_content_type()!="application/json": raise ValueError("Expected JSON")
                key=bridge.submit(json.loads(self.rfile.read(size)));self.reply(202,{"id":key,**bridge.state(key)})
            except (ValueError,TypeError) as e: self.reply(400,{"error":str(e)})
            except queue.Full: self.reply(429,{"error":"Queue full"})
            except RuntimeError as e: self.reply(503,{"error":str(e)})
        def do_GET(self):
            if not self.authorized(): self.reply(401,{"error":"Unauthorized"});return
            if self.path=="/health":
                try: models=bridge.upstream.models()
                except Exception: models=[]
                self.reply(200,{"models":models,"queue":bridge.pending.qsize(),"suspended":bridge.fault,"gpu":gpu_status()});return
            m=re.fullmatch(r"/jobs/([0-9a-f]{64})(/audio)?",self.path)
            if not m: self.reply(404,{"error":"Not found"});return
            key=m[1];state=bridge.state(key)
            if not m[2]: self.reply(404 if state["state"]=="missing" else 200,state);return
            try:
                p=bridge.cache/(key+".wav")
                if state["state"]!="ready": raise FileNotFoundError()
                data=p.read_bytes()
                if len(data)>MAX_AUDIO: raise ValueError("Audio too large")
                self.send_response(200);self.headers_common("audio/wav",len(data));self.end_headers();self.wfile.write(data)
            except (OSError,ValueError): self.reply(404,{"error":"Audio unavailable"})
    return Handler

if __name__=="__main__":
    token=os.environ.get("ONDES_ACE_TOKEN","")
    if len(token)<24: raise SystemExit("Set ONDES_ACE_TOKEN (at least 24 characters)")
    origins=set(os.environ.get("ONDES_ACE_ORIGINS","https://ryw62y5nmj-lgtm.github.io,http://localhost:8080").split(","))
    upstream=Upstream(os.environ.get("ACESTEP_URL","http://127.0.0.1:8001"),os.environ.get("ACESTEP_API_KEY",""))
    b=Bridge(upstream,os.environ.get("ONDES_ACE_CACHE",".ondes-ace-cache"),os.environ.get("ONDES_ACE_REVISION","v1"))
    # Loopback only; use a TLS reverse proxy for remote access.
    ThreadingHTTPServer(("127.0.0.1",int(os.environ.get("ONDES_ACE_PORT","8766"))),handler(b,token,origins)).serve_forever()
