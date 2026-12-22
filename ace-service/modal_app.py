"""Private, separately deployed ACE-Step inference on Ondes' existing Modal account."""
import asyncio
import hashlib
import json
import math
import os
from pathlib import Path
import re
import secrets
import signal
import subprocess
import sys
import time
import threading

import modal

REVISION="2e59c9d00d62c86ddb3d3b779203a20663f001f7"
APP_NAME="ondes-acestep"
MODEL="acestep-v15-xl-turbo"  # only this checkpoint is activated in the initial deployment
ROOT="/opt/ace-step"
WEIGHTS="/checkpoints"
CACHE="/generated"
API_PORT=8001
ORIGINS=["https://ryw62y5nmj-lgtm.github.io","http://localhost:8080"]
SUPABASE_URL="https://nxujafnzmphabstohmab.supabase.co"
SUPABASE_KEY="sb_publishable_48zeKJpozgIUFKzVxKB20A_U5XHsjiU"
MAX_DAILY=30
MAX_HOURLY=8
MAX_PENDING=2
MAX_BYTES=24*1024*1024
CACHE_BYTES=512*1024*1024
JOB_TTL=3600
GPU_METRICS_TTL=60
CANCEL_TIMEOUT=5
app=modal.App(APP_NAME)
weights=modal.Volume.from_name("ondes-acestep-weights",create_if_missing=True)
generated=modal.Volume.from_name("ondes-acestep-generated",create_if_missing=True)
state=modal.Dict.from_name("ondes-acestep-jobs-v2",create_if_missing=True)
local_bridge=Path(__file__).with_name("server.py")
gpu_image=(modal.Image.debian_slim(python_version="3.11")
    .apt_install("git","ffmpeg","libsndfile1","build-essential","ca-certificates")
    .pip_install("uv==0.9.21")
    .run_commands(f"git clone https://github.com/ACE-Music/ACE-Step-1.5.git {ROOT}",
                  f"cd {ROOT} && git checkout --detach {REVISION} && uv sync --frozen",
                  f"cd {ROOT} && uv run --no-sync acestep-download --list",
                  f"if [ -e {ROOT}/checkpoints ]; then mv {ROOT}/checkpoints {ROOT}/checkpoints-template; fi && ln -s {WEIGHTS} {ROOT}/checkpoints")
    .add_local_file(str(local_bridge),remote_path="/opt/ondes/server.py"))
web_image=(modal.Image.debian_slim(python_version="3.11")
    .pip_install("fastapi==0.116.1","httpx==0.28.1")
    .add_local_file(str(local_bridge),remote_path="/opt/ondes/server.py"))

def bridge_module():
    if "/opt/ondes" not in sys.path:sys.path.insert(0,"/opt/ondes")
    import server
    return server

def command(args,timeout):
    env={**os.environ,"ACESTEP_CHECKPOINTS_DIR":WEIGHTS,"ACESTEP_PROJECT_ROOT":ROOT}
    return subprocess.run(args,cwd=ROOT,env=env,timeout=timeout,check=True)

@app.function(image=gpu_image,volumes={WEIGHTS:weights},cpu=2,memory=4096,
              timeout=1800,max_containers=1,scaledown_window=2)
def prepare_weights():
    # Download on CPU only. Official downloader obtains VAE, encoder and models.
    started=time.time()
    command(["uv","run","--no-sync","acestep-download","--model",MODEL],1650)
    # Verify both the requested model and shared components before allowing GPU work.
    required=[MODEL,"vae","Qwen3-Embedding-0.6B"]
    for name in required:
        p=Path(WEIGHTS)/name
        if not p.is_dir() or not any(p.rglob("*.safetensors")):raise RuntimeError("Missing weights: "+name)
    weights.commit()
    return {"model":MODEL,"download_seconds":round(time.time()-started,2)}

def cache_prune(root):
    now=time.time()
    # A terminated container may have left an uncommitted partial file.
    for p in root.glob("*.part"):
        if re.fullmatch(r"[a-f0-9]{64}",p.stem):p.unlink(missing_ok=True)
    files=sorted(root.glob("*.wav"),key=lambda p:p.stat().st_mtime)
    for p in list(files):
        if now-p.stat().st_mtime>86400:p.unlink(missing_ok=True);files.remove(p)
    total=sum(p.stat().st_size for p in files)
    while files and total>CACHE_BYTES:
        p=files.pop(0);total-=p.stat().st_size;p.unlink(missing_ok=True)

@app.cls(image=gpu_image,gpu="L40S",cpu=4,memory=16384,
         volumes={WEIGHTS:weights,CACHE:generated},max_containers=1,min_containers=0,
         scaledown_window=15,timeout=240,startup_timeout=240)
class Generator:
    @modal.enter()
    def load(self):
        self._process_lock=threading.Lock();self.process=None
        self._launch(180)

    def _launch(self,budget):
        self.cold=True;started=time.monotonic()
        weights.reload()
        if not (Path(WEIGHTS)/MODEL).is_dir():raise RuntimeError("Weights not prepared")
        token=secrets.token_urlsafe(32)
        env={**os.environ,"ACESTEP_CHECKPOINTS_DIR":WEIGHTS,"ACESTEP_PROJECT_ROOT":ROOT,
             "ACESTEP_CONFIG_PATH":MODEL,"ACESTEP_DEVICE":"cuda","ACESTEP_INIT_LLM":"false",
             "ACESTEP_NO_INIT":"false","ACESTEP_USE_FLASH_ATTENTION":"false","ACESTEP_API_HOST":"127.0.0.1",
             "ACESTEP_API_PORT":str(API_PORT),"ACESTEP_QUEUE_WORKERS":"1","ACESTEP_API_KEY":token,
             "ACESTEP_OFFLOAD_TO_CPU":"false","ACESTEP_OFFLOAD_DIT_TO_CPU":"false"}
        # All official API routes (including file/training routes) stay on loopback.
        # A separate process group also allows us to stop the uv child server.
        with self._process_lock:
            self.process=subprocess.Popen(["uv","run","--no-sync","acestep-api"],cwd=ROOT,env=env,start_new_session=True)
            process=self.process
        self.upstream=bridge_module().Upstream(f"http://127.0.0.1:{API_PORT}",token)
        watchdog=threading.Timer(max(0,budget),self._stop)
        watchdog.daemon=True;watchdog.start()
        try:
            while time.monotonic()-started<budget:
                if process.poll() is not None:raise RuntimeError("ACE-Step exited during startup")
                try:
                    if MODEL in self.upstream.models():
                        self.load_seconds=round(time.monotonic()-started,2)
                        return
                except Exception:pass
                time.sleep(2)
            raise TimeoutError("ACE-Step load timeout")
        except Exception:
            self._stop()
            raise
        finally:
            watchdog.cancel();watchdog.join()

    def _stop(self):
        with self._process_lock:
            process=self.process
            if not process:return
            self.process=None
            # The process group can contain the child server even if uv has exited.
            try:os.killpg(process.pid,signal.SIGKILL)
            except ProcessLookupError:pass
            try:process.wait(timeout=5)
            except subprocess.TimeoutExpired:pass

    @modal.exit()
    def close(self):
        self._stop()

    @modal.method()
    def generate(self,spec,key,expires_at):
        bridge=bridge_module()
        spec=bridge.validate(spec)
        if spec["model"]!=MODEL or not re.fullmatch(r"[a-f0-9]{64}",key):raise ValueError("Invalid job")
        if time.time()>=expires_at:raise TimeoutError("Queue deadline elapsed")
        started=time.monotonic()
        root=Path(CACHE);root.mkdir(exist_ok=True,parents=True)
        generated.reload()
        target=root/(key+".wav")
        cache_prune(root)
        cached=target.is_file()
        if cached:
            data=target.read_bytes() if target.stat().st_size<=MAX_BYTES else b""
            if not valid_wav(data):
                target.unlink(missing_ok=True)
                cached=False
            else:os.utime(target,None)
        if not cached:
            if self.process is None or self.process.poll() is not None:self._launch(min(180,max(0,expires_at-time.time())))
            remaining=min(180,max(0,expires_at-time.time()))
            if remaining<=0:raise TimeoutError("Queue deadline elapsed")
            # Bound actual inference, not just the browser wait; kill the
            # isolated server process group at the deadline. Restart on next use.
            operation_deadline=time.monotonic()+remaining
            watchdog=threading.Timer(remaining,self._stop)
            watchdog.daemon=True;watchdog.start()
            try:
                data=self.upstream.generate(spec,operation_deadline)
                if time.monotonic()>=operation_deadline or time.time()>=expires_at:raise TimeoutError("Generation deadline elapsed")
                if not valid_wav(data):raise ValueError("Invalid WAV")
            except Exception:
                # An upstream exception can leave a hidden GPU task active.
                self._stop()
                raise
            finally:
                watchdog.cancel();watchdog.join()
            tmp=root/(key+".part")
            try:tmp.write_bytes(data);tmp.replace(target)
            finally:tmp.unlink(missing_ok=True)
        cache_prune(root);generated.commit()
        gpu=bridge.gpu_status()
        metrics={"gpu":gpu,"gpuMeasuredAt":time.time() if gpu is not None else None,"model":MODEL,"seconds":round(time.monotonic()-started,2),
                 "cold":self.cold,"loadSeconds":self.load_seconds,"cached":cached,"bytes":len(data)}
        self.cold=False
        if time.time()>=expires_at:raise TimeoutError("Generation deadline elapsed")
        return {"audio":data,"metrics":metrics}

def valid_wav(data):
    return isinstance(data,bytes) and 44<=len(data)<=MAX_BYTES and data[:4]==b"RIFF" and data[8:12]==b"WAVE"

async def admin_access(auth):
    import httpx
    if not auth or not auth.startswith("Bearer ") or len(auth)>8192:return None
    headers={"apikey":SUPABASE_KEY,"Authorization":auth}
    async with httpx.AsyncClient(timeout=10) as c:
        u=await c.get(SUPABASE_URL+"/auth/v1/user",headers=headers)
        if u.status_code!=200:return None
        uid=u.json().get("id")
        if not uid:return None
        a=await c.post(SUPABASE_URL+"/rest/v1/rpc/my_access",headers=headers,json={})
        if a.status_code!=200 or a.json().get("is_admin") is not True:return None
        return uid

def create_web(check_access,store,spawn,poll,cancel=None,clock=time.time):
    """Dependency-injected API; test without a GPU or account credentials.

    One bounded ledger per administrator keeps quota, idempotency and job
    changes atomic within the single-concurrency ASGI function. Distinct job
    IDs prevent a late poll from observing a newer attempt at the same spec.
    """
    from fastapi import FastAPI,Request
    from fastapi.middleware.cors import CORSMiddleware
    from fastapi.responses import JSONResponse,Response
    web=FastAPI(docs_url=None,redoc_url=None,openapi_url=None)
    web.add_middleware(CORSMiddleware,allow_origins=ORIGINS,allow_methods=["GET","POST","OPTIONS"],
                       allow_headers=["authorization","content-type"],max_age=600)
    lock=asyncio.Lock()
    active={"queued","running"}

    def reply(status,data):
        return JSONResponse(data,status_code=status,headers={"Cache-Control":"no-store"})

    async def owner(req):
        origin=req.headers.get("origin")
        if origin and origin not in ORIGINS:return None
        try:return await check_access(req.headers.get("authorization",""))
        except Exception:return None

    async def stop(row):
        if not row.get("call") or not cancel:return False
        try:
            await asyncio.wait_for(cancel(row["call"]),CANCEL_TIMEOUT)
            return True
        except Exception:return False

    def fail(row,error):
        row.update(state="failed",error=error)

    async def load(uid):
        ledger=await store.get.aio("user:"+uid) or {"times":[],"jobs":{}}
        now=clock()
        ledger["times"]=[t for t in ledger["times"] if now-t<86400]
        for key,row in list(ledger["jobs"].items()):
            if row["state"] in active and now>=row["expires"]:
                fail(row,"Délai écoulé")
                row["cancelConfirmed"]=await stop(row)
            elif row.get("hold") and now>=row["expires"]:
                row["cancelConfirmed"]=await stop(row)
                row["hold"]=False
            if now-row["created"]>=JOB_TTL:ledger["jobs"].pop(key)
        if now-ledger.get("metricsAt",0)>=GPU_METRICS_TTL:
            ledger.pop("metrics",None);ledger.pop("metricsAt",None)
        return ledger

    async def save(uid,ledger):
        await store.put.aio("user:"+uid,ledger)

    def occupied(ledger,now):
        return sum(now<row["expires"] and (row["state"] in active or row.get("hold",False))
                   for row in ledger["jobs"].values())

    def outcome(row,audio=False):
        phase=row["state"]
        payload={"state":phase}
        if row.get("error"):payload["error"]=row["error"]
        if phase=="cancelled":payload["cancelConfirmed"]=row.get("cancelConfirmed",False)
        if audio:
            return reply(202 if phase in active else 409,payload)
        return reply(200,payload)

    @web.get("/")
    async def public_health():
        return {"ok":True,"service":APP_NAME,"revision":REVISION,"model":MODEL,"inferenceStatus":"not_checked"}

    @web.get("/health")
    async def health(req:Request):
        uid=await owner(req)
        if not uid:return reply(401,{"error":"Admin Ondes requis"})
        async with lock:
            ledger=await load(uid)
            await save(uid,ledger)
            count=occupied(ledger,clock())
            return reply(200,{"models":[MODEL],"modelsAreConfigured":True,"queue":count,
                              "gpu":ledger.get("metrics",{}).get("gpu"),"gpuConfigured":"L40S",
                              "gpuMeasuredAt":ledger.get("metricsAt"),
                              "status":"pending" if count else "recent" if ledger.get("metricsAt") else "configured",
                              "suspended":False,"limits":{"hour":MAX_HOURLY,"day":MAX_DAILY}})

    @web.post("/jobs")
    async def submit(req:Request):
        uid=await owner(req)
        if not uid:return reply(401,{"error":"Admin Ondes requis"})
        body=bytearray()
        async for part in req.stream():
            body.extend(part)
            if len(body)>8192:return reply(413,{"error":"Requête trop grande"})
        try:
            data=json.loads(body);spec=bridge_module().validate(data)
            ttl=data.get("ttl",120)
            if type(ttl) not in (int,float) or not 5<=ttl<=300:raise ValueError("Délai invalide")
            if spec["model"]!=MODEL:raise ValueError("Seul XL Turbo est provisionné")
            priority=data.get("priority",0)
            if type(priority) is not int or not 0<=priority<=10:raise ValueError("Priorité invalide")
        except (ValueError,TypeError,AttributeError):return reply(400,{"error":"Paramètres invalides ou modèle non disponible"})

        async with lock:
            ledger=await load(uid);now=clock()
            jobs=ledger["jobs"]
            cache_key=hashlib.sha256(bridge_module().canonical([uid,REVISION,spec])).hexdigest()
            for key,previous in jobs.items():
                if previous.get("cacheKey")==cache_key and (previous["state"]=="ready" or
                   previous["state"] in active and now<previous["expires"]):
                    await save(uid,ledger)
                    return reply(202,{"id":key,"state":"ready" if previous["state"]=="ready" else "queued"})
            times=ledger["times"]
            if len(times)>=MAX_DAILY or sum(now-x<3600 for x in times)>=MAX_HOURLY or occupied(ledger,now)>=MAX_PENDING:
                await save(uid,ledger)
                return reply(429,{"error":"Quota ACE-Step atteint · DSP conservé"})
            key=secrets.token_hex(32)
            row={"cacheKey":cache_key,"created":now,"expires":now+ttl,"call":None,"state":"queued"}
            jobs[key]=row;times.append(now)
            # Reserve before spawning; even an ambiguous failure costs a quota slot.
            await save(uid,ledger)
            try:
                row["call"]=await spawn(spec,cache_key,row["expires"])
            except Exception:
                fail(row,"File GPU indisponible")
                row["hold"]=True
                await save(uid,ledger)
                return reply(503,{"error":"File GPU indisponible"})
            await save(uid,ledger)
            return reply(202,{"id":key,"state":"queued"})

    @web.post("/jobs/{key}/cancel")
    async def cancel_job(key:str,req:Request):
        uid=await owner(req)
        if not uid:return reply(401,{"error":"Admin Ondes requis"})
        if not re.fullmatch(r"[a-f0-9]{64}",key):return reply(404,{"error":"Introuvable"})
        async with lock:
            ledger=await load(uid);row=ledger["jobs"].get(key)
            if not row:
                await save(uid,ledger)
                return reply(404,{"error":"Introuvable"})
            if row["state"] in active:
                row["state"]="cancelled";row["error"]="Annulé"
                row["cancelConfirmed"]=await stop(row)
                row["hold"]=not row["cancelConfirmed"]
            await save(uid,ledger)
            return outcome(row)

    @web.get("/jobs/{key}")
    @web.get("/jobs/{key}/audio")
    async def result(key:str,req:Request):
        uid=await owner(req)
        if not uid:return reply(401,{"error":"Admin Ondes requis"})
        if not re.fullmatch(r"[a-f0-9]{64}",key):return reply(404,{"error":"Introuvable"})
        audio=req.url.path.endswith("/audio")
        async with lock:
            ledger=await load(uid);row=ledger["jobs"].get(key)
            if not row:
                await save(uid,ledger)
                return reply(404,{"error":"Introuvable"})
            if row["state"] not in active|{"ready"}:
                await save(uid,ledger)
                return outcome(row,audio)
            if not row.get("call"):
                fail(row,"Envoi GPU échoué");row["hold"]=True
                await save(uid,ledger)
                return outcome(row,audio)
            try:out=await poll(row["call"])
            except TimeoutError:
                if row["state"]!="ready":
                    row["state"]="running"
                    if clock()>=row["expires"]:
                        fail(row,"Délai écoulé")
                        row["cancelConfirmed"]=await stop(row)
                else:fail(row,"Résultat GPU indisponible")
                await save(uid,ledger)
                return outcome(row,audio)
            except Exception:
                if row["state"] in active:
                    row["cancelConfirmed"]=await stop(row);row["hold"]=not row["cancelConfirmed"]
                fail(row,"Génération GPU échouée")
                await save(uid,ledger)
                return outcome(row,audio)
            # Never serve a first-time result that arrived after its deadline.
            if row["state"]!="ready" and clock()>=row["expires"]:
                fail(row,"Délai écoulé")
                await save(uid,ledger)
                return outcome(row,audio)
            data=out.get("audio",b"") if isinstance(out,dict) else b""
            metrics=out.get("metrics",{}) if isinstance(out,dict) else {}
            if not valid_wav(data) or not isinstance(metrics,dict):
                fail(row,"WAV invalide")
                await save(uid,ledger)
                return outcome(row,audio)
            if row["state"]!="ready":
                row["state"]="ready"
                measured_at=metrics.get("gpuMeasuredAt")
                if type(measured_at) in (int,float) and math.isfinite(measured_at) and 0<=clock()-measured_at<GPU_METRICS_TTL:
                    ledger["metrics"]=metrics;ledger["metricsAt"]=measured_at
            await save(uid,ledger)
            if audio:return Response(data,media_type="audio/wav",headers={"Cache-Control":"no-store"})
            return reply(200,{"state":"ready","metrics":metrics})
    return web

@app.function(image=web_image,max_containers=1,min_containers=0,scaledown_window=15,timeout=60)
@modal.asgi_app(label=APP_NAME)
def gateway():
    backend=Generator()
    async def spawn(spec,key,deadline):
        call=await backend.generate.spawn.aio(spec,key,deadline)
        return call.object_id
    async def poll(call_id):
        return await modal.FunctionCall.from_id(call_id).get.aio(timeout=0)
    async def cancel(call_id):
        # The Generator has exactly one input in flight; stop its process
        # container too, so no loopback server keeps an abandoned GPU task.
        await modal.FunctionCall.from_id(call_id).cancel.aio(terminate_containers=True)
    return create_web(admin_access,state,spawn,poll,cancel)

def probe_audio(data,expected_seconds=12):
    """Check a real WAV on the CI runner; the browser's DSP gate is separate."""
    import tempfile
    if not valid_wav(data):raise ValueError("Invalid generated WAV")
    with tempfile.NamedTemporaryFile(suffix=".wav") as f:
        f.write(data);f.flush()
        probe=subprocess.run(["ffprobe","-v","error","-select_streams","a",
                              "-show_entries","format=duration:stream=sample_rate,channels",
                              "-of","json",f.name],capture_output=True,check=True,timeout=30)
        info=json.loads(probe.stdout)
        streams=info.get("streams",[])
        duration=float(info["format"]["duration"])
        if not math.isfinite(duration) or not .67*expected_seconds<=duration<=1.34*expected_seconds:
            raise ValueError("Generated duration differs from request")
        if len(streams)!=1 or int(streams[0]["channels"]) not in {1,2} or not 16000<=int(streams[0]["sample_rate"])<=96000:
            raise ValueError("Invalid generated audio stream")
        analysis=subprocess.run(["ffmpeg","-hide_banner","-nostdin","-i",f.name,
                                 "-af","ebur128=peak=true","-f","null","-"],
                                capture_output=True,text=True,check=True,timeout=60).stderr
    summary=analysis.rsplit("Summary:",1)[-1]
    loud=re.search(r"Integrated loudness:\s+I:\s+([+-]?[\d.]+|[-+]?inf)\s+LUFS",summary)
    peak=re.search(r"True peak:\s+Peak:\s+([+-]?[\d.]+|[-+]?inf)\s+dBFS",summary)
    if not loud or not peak:raise ValueError("Missing signal quality measurements")
    lufs,dbtp=float(loud[1]),float(peak[1])
    # Raw generation guard only: reject near silence or gross overdrive; the
    # DSP gate downstream checks tighter broadcast/mix headroom and timing.
    if not (math.isfinite(lufs) and math.isfinite(dbtp) and -45<lufs<-3 and -40<dbtp<=.5):
        raise ValueError(f"Generated signal failed quality guard: {lufs} LUFS, {dbtp} dBTP")
    return {**info,"integratedLUFS":lufs,"truePeakDBTP":dbtp}

@app.local_entrypoint()
def smoke():
    # Authorized one-generation GPU smoke; no login tokens needed for private SDK calls.
    print(json.dumps(prepare_weights.remote()))
    spec={"model":MODEL,"prompt":"instrumental minimal house transition, clean kick and hats, C major, no vocals",
          "key_scale":"C Major","bpm":120,"duration":12,"creativity":.35,"seed":secrets.randbelow(2147483648)}
    key=hashlib.sha256(json.dumps(spec,sort_keys=True).encode()).hexdigest()
    result=Generator().generate.remote(spec,key,time.time()+900)
    # Inspect actual output WAV bytes on the CI runner. No public/audio artifact is uploaded.
    info=probe_audio(result["audio"],spec["duration"])
    print(json.dumps({"result":"ok","audio":info,**result["metrics"]},indent=2))
