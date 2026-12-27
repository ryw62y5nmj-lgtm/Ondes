import modal
app = modal.App("ondes-stems")
image = (modal.Image.debian_slim(python_version="3.11")
    .apt_install("libsndfile1", "ffmpeg")
    .pip_install("torch==2.5.1", "torchaudio==2.5.1", "demucs==4.0.1", "numpy==1.26.4", "soundfile==0.12.1", "fastapi==0.115.12", "httpx==0.28.1")
    .run_commands("python -c \"from demucs.pretrained import get_model; get_model('htdemucs')\""))

@app.cls(image=image, gpu="T4", cpu=2, memory=4096, timeout=180, max_containers=1, min_containers=0, scaledown_window=30, secrets=[modal.Secret.from_name("ondes-api-auth")])
class Stems:
    @modal.enter()
    def load(self):
        import torch
        from demucs.pretrained import get_model
        torch.set_num_threads(2)
        self.model = get_model("htdemucs").to("cuda").eval()

    @modal.asgi_app()
    def api(self):
        import os, io, json, struct, time, asyncio
        import httpx, numpy as np, soundfile as sf, torch
        from demucs.apply import apply_model
        from fastapi import FastAPI, Request, HTTPException
        from fastapi.responses import Response
        from fastapi.middleware.cors import CORSMiddleware
        from starlette.concurrency import run_in_threadpool
        api = FastAPI()
        api.add_middleware(CORSMiddleware, allow_origins=["https://ryw62y5nmj-lgtm.github.io"], allow_methods=["GET","POST"], allow_headers=["Authorization","Content-Type","X-Ondes-Format","X-Ondes-Qualite"])
        lock = asyncio.Lock()
        @api.get("/")
        def health():
            return {"status":"ok","model":"htdemucs","gpu":"T4","protocol":"OND1"}
        def separate(raw, fmt, qual):
            t = time.monotonic()
            x = np.frombuffer(raw, dtype="<i2").reshape(-1,2).astype(np.float32)/32768
            mix = torch.from_numpy(x.T.copy()).to("cuda")
            with torch.inference_mode():
                out = apply_model(self.model, mix[None], device="cuda", shifts=1, split=True, overlap=0.25, progress=False)[0].cpu().numpy()
            payload, stems = [], []
            for name in ("vocals","drums","bass"):
                a = out[self.model.sources.index(name)].T
                pcm = np.clip(np.rint(a*32768),-32768,32767).astype("<i2")
                if fmt == "flac":
                    f = io.BytesIO()
                    sf.write(f,pcm,44100,format="FLAC",subtype="PCM_16")
                    b = f.getvalue()
                else:
                    b = pcm.tobytes()
                payload.append(b)
                stems.append({"name":name,"format":fmt,"bytes":len(b)})
            head = json.dumps({"n":len(x),"stems":stems,"gpu":"T4","qualite":qual,"fmt":fmt,"ms_gpu":round((time.monotonic()-t)*1000)}).encode()
            return b"OND1"+struct.pack("<I",len(head))+head+b"".join(payload)
        @api.post("/separate")
        async def route(request:Request):
            token = request.headers.get("authorization","")
            if not token.startswith("Bearer "):
                raise HTTPException(401,"Authentication required")
            url = os.environ["SUPABASE_URL"].rstrip("/")
            headers = {"apikey":os.environ["SUPABASE_PUBLISHABLE_KEY"],"Authorization":token}
            async with httpx.AsyncClient(timeout=10) as client:
                auth = await client.get(url+"/auth/v1/user",headers=headers)
                if auth.status_code != 200:
                    raise HTTPException(401,"Invalid session")
                access = await client.post(url+"/rest/v1/rpc/my_access",headers=headers,json={})
                if access.status_code != 200:
                    raise HTTPException(403,"Access unavailable")
                member = auth.json().get("id")
                if not member:
                    raise HTTPException(401,"Invalid account")
                data = access.json()
                if not isinstance(data,dict) or not data.get("active"):
                    raise HTTPException(403,"Inactive account")
            fmt = request.headers.get("x-ondes-format","flac")
            qual = request.headers.get("x-ondes-qualite","pro")
            if fmt not in ("flac","pcm") or len(qual)>20:
                raise HTTPException(400,"Invalid format")
            if lock.locked():
                raise HTTPException(429,"GPU busy")
            async with lock:
                raw = bytearray()
                async for chunk in request.stream():
                    if len(raw)+len(chunk)>30*44100*4:
                        raise HTTPException(413,"Audio too long")
                    raw.extend(chunk)
                if not raw or len(raw)%4:
                    raise HTTPException(400,"Invalid stereo PCM")
                # Enable only after applying stem_budget_v4.sql and provisioning the
                # service key in the server secret. Fail closed if configured.
                if os.environ.get("ONDES_STEM_BUDGET_ENABLED") == "1":
                    key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY")
                    if not key:
                        raise HTTPException(503,"Stem quota unavailable")
                    try:
                        member_cap = int(os.environ.get("ONDES_USER_MONTH_AUDIO_SEC","7200"))*1000
                        workspace_cap = int(os.environ.get("ONDES_WORKSPACE_MONTH_AUDIO_SEC","36000"))*1000
                        audio_ms = (len(raw)*1000+44100*4-1)//(44100*4)
                        async with httpx.AsyncClient(timeout=10) as client:
                            quota = await client.post(url+"/rest/v1/rpc/reserve_stem_budget_v4",
                                headers={"apikey":key,"Authorization":"Bearer "+key},
                                json={"p_member":member,"p_audio_ms":audio_ms,"p_member_limit_ms":member_cap,
                                    "p_workspace_limit_ms":workspace_cap})
                        if quota.status_code != 200:
                            raise HTTPException(503,"Stem quota unavailable")
                        if quota.json() is not True:
                            raise HTTPException(429,"Monthly stem quota reached")
                    except (httpx.HTTPError,ValueError):
                        raise HTTPException(503,"Stem quota unavailable")
                return Response(await run_in_threadpool(separate,raw,fmt,qual),media_type="application/octet-stream")
        return api
