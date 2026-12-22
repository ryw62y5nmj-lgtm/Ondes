"""Private, separately deployed ACE-Step inference on Ondes' existing Modal account."""
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time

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
app=modal.App(APP_NAME)
weights=modal.Volume.from_name("ondes-acestep-weights",create_if_missing=True)
generated=modal.Volume.from_name("ondes-acestep-generated",create_if_missing=True)
state=modal.Dict.from_name("ondes-acestep-jobs-v1",create_if_missing=True)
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
        import secrets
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
        self.process=subprocess.Popen(["uv","run","--no-sync","acestep-api"],cwd=ROOT,env=env)
        self.upstream=bridge_module().Upstream(f"http://127.0.0.1:{API_PORT}",token)
        while time.monotonic()-started<180:
            if self.process.poll() is not None:raise RuntimeError("ACE-Step exited during startup")
            try:
                if MODEL in self.upstream.models():break
            except Exception:pass
            time.sleep(2)
        else:
            self.process.terminate()
            raise TimeoutError("ACE-Step load timeout")
        self.load_seconds=round(time.monotonic()-started,2)

    @modal.exit()
    def close(self):
        if getattr(self,"process",None) and self.process.poll() is None:
            self.process.terminate()
            try:self.process.wait(timeout=10)
            except subprocess.TimeoutExpired:self.process.kill()

    @modal.method()
    def generate(self,spec,key,expires_at):
        bridge=bridge_module()
        spec=bridge.validate(spec)
        if spec["model"]!=MODEL or not re.fullmatch(r"[a-f0-9]{64}",key):raise ValueError("Invalid job")
        if time.time()>expires_at:raise TimeoutError("Queue deadline elapsed")
        started=time.monotonic()
        root=Path(CACHE);root.mkdir(exist_ok=True,parents=True)
        generated.reload()
        target=root/(key+".wav")
        cache_prune(root)
        cached=target.is_file()
        if cached:
            data=target.read_bytes()
            os.utime(target,None)
        else:
            # One request at a time; the GPU container has no concurrent inputs.
            data=self.upstream.generate(spec,time.monotonic()+min(180,max(0,expires_at-time.time())))
            if len(data)>MAX_BYTES:raise ValueError("Audio too large")
            tmp=root/(key+".part")
            try:tmp.write_bytes(data);tmp.replace(target)
            finally:tmp.unlink(missing_ok=True)
        cache_prune(root);generated.commit()
        gpu=bridge.gpu_status()
        metrics={"gpu":gpu,"model":MODEL,"seconds":round(time.monotonic()-started,2),
                 "cold":self.cold,"loadSeconds":self.load_seconds,"cached":cached,"bytes":len(data)}
        self.cold=False
        if len(data)>MAX_BYTES or data[:4]!=b"RIFF" or data[8:12]!=b"WAVE":raise ValueError("Invalid WAV")
        return {"audio":data,"metrics":metrics}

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

def create_web(check_access,store,spawn,poll):
    """Dependency-injected API; test without a GPU or account credentials."""
    from fastapi import FastAPI,Request
    from fastapi.middleware.cors import CORSMiddleware
    from fastapi.responses import JSONResponse,Response
    web=FastAPI(docs_url=None,redoc_url=None,openapi_url=None)
    web.add_middleware(CORSMiddleware,allow_origins=ORIGINS,allow_methods=["GET","POST","OPTIONS"],
                       allow_headers=["authorization","content-type"],max_age=600)
    def reply(status,data):
        return JSONResponse(data,status_code=status,headers={"Cache-Control":"no-store"})
    async def owner(req):
        try:return await check_access(req.headers.get("authorization",""))
        except Exception:return None
    async def get_job(uid,key):
        row=await store.get.aio("job:"+key)
        if not row or row.get("owner")!=uid or time.time()-row["created"]>JOB_TTL:return None
        return row

    @web.get("/")
    async def public_health():
        return {"ok":True,"service":APP_NAME,"revision":REVISION,"model":MODEL}

    @web.get("/health")
    async def health(req:Request):
        uid=await owner(req)
        if not uid:return reply(401,{"error":"Admin Ondes requis"})
        info=await store.get.aio("quota:"+uid) or {}
        stats=await store.get.aio("metrics:"+uid) or {}
        active=0
        for key in info.get("pending",[]):
            job=await get_job(uid,key)
            if job and time.time()<job["expires"]:active+=1
        return reply(200,{"models":[MODEL],"queue":active,"gpu":stats.get("gpu"),"gpuConfigured":"L40S","suspended":False,"limits":{"hour":MAX_HOURLY,"day":MAX_DAILY}})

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
        except (ValueError,TypeError,AttributeError):return reply(400,{"error":"Paramètres invalides ou modèle non disponible"})
        now=time.time()
        key=hashlib.sha256(bridge_module().canonical([uid,REVISION,spec])).hexdigest()
        previous=await get_job(uid,key)
        if previous and (previous.get("ready") or now<previous["expires"]):
            return reply(202,{"id":key,"state":"ready" if previous.get("ready") else "queued"})
        quota=await store.get.aio("quota:"+uid) or {"times":[],"pending":[]}
        times=[x for x in quota["times"] if now-x<86400]
        pending=[]
        for k in quota["pending"]:
            other=await get_job(uid,k)
            if other and not other.get("ready") and now<other["expires"]:pending.append(k)
        if len(times)>=MAX_DAILY or sum(now-x<3600 for x in times)>=MAX_HOURLY or len(pending)>=MAX_PENDING:
            return reply(429,{"error":"Quota ACE-Step atteint · DSP conservé"})
        # The ASGI function has one container, one input: quota update is serialized.
        # Reserve the slot before spawning; on ambiguous errors the reservation remains.
        times.append(now);pending.append(key)
        await store.put.aio("quota:"+uid,{"times":times,"pending":pending})
        await store.put.aio("job:"+key,{"owner":uid,"created":now,"expires":now+ttl,"call":None})
        try:
            call=await spawn(spec,key,now+ttl)
            await store.put.aio("job:"+key,{"owner":uid,"created":now,"expires":now+ttl,"call":call})
        except Exception:return reply(503,{"error":"File GPU indisponible"})
        return reply(202,{"id":key,"state":"queued"})

    @web.get("/jobs/{key}")
    @web.get("/jobs/{key}/audio")
    async def result(key:str,req:Request):
        uid=await owner(req)
        if not uid:return reply(401,{"error":"Admin Ondes requis"})
        if not re.fullmatch(r"[a-f0-9]{64}",key):return reply(404,{"error":"Introuvable"})
        row=await get_job(uid,key)
        if not row:return reply(404,{"error":"Introuvable"})
        audio=req.url.path.endswith("/audio")
        if not row.get("call"):return reply(200,{"state":"failed","error":"Envoi GPU échoué"})
        try:out=await poll(row["call"])
        except TimeoutError:
            if time.time()>row["expires"]:return reply(200,{"state":"failed","error":"Délai écoulé"})
            return reply(202 if audio else 200,{"state":"running"})
        except Exception:return reply(200,{"state":"failed","error":"Génération GPU échouée"})
        data=out.get("audio",b"");metrics=out.get("metrics",{})
        if not isinstance(data,bytes) or not 44<=len(data)<=MAX_BYTES or data[:4]!=b"RIFF" or data[8:12]!=b"WAVE":
            return reply(200,{"state":"failed","error":"WAV invalide"})
        if not row.get("ready"):
            row["ready"]=True;await store.put.aio("job:"+key,row)
            await store.put.aio("metrics:"+uid,metrics)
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
    return create_web(admin_access,state,spawn,poll)

@app.local_entrypoint()
def smoke():
    # Authorized one-generation GPU smoke; no login tokens needed for private SDK calls.
    import secrets
    print(json.dumps(prepare_weights.remote()))
    spec={"model":MODEL,"prompt":"instrumental minimal house transition, clean kick and hats, C major, no vocals",
          "key_scale":"C Major","bpm":120,"duration":12,"creativity":.35,"seed":secrets.randbelow(2147483648)}
    key=hashlib.sha256(json.dumps(spec,sort_keys=True).encode()).hexdigest()
    result=Generator().generate.remote(spec,key,time.time()+900)
    # Inspect actual output WAV bytes on the CI runner. No public/audio artifact is uploaded.
    import tempfile
    with tempfile.NamedTemporaryFile(suffix=".wav") as f:
        f.write(result["audio"]);f.flush()
        probe=subprocess.run(["ffprobe","-v","error","-show_entries","format=duration:stream=sample_rate,channels",
                              "-of","json",f.name],capture_output=True,check=True,timeout=30)
        info=json.loads(probe.stdout)
    assert 8<=float(info["format"]["duration"])<=40
    print(json.dumps({"result":"ok","audio":info,**result["metrics"]},indent=2))
