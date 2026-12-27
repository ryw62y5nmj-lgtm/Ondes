import modal
from pathlib import Path
app = modal.App("ondes-stems")
gpu_image = (modal.Image.debian_slim(python_version="3.11")
    .apt_install("libsndfile1", "ffmpeg")
    .pip_install("torch==2.5.1", "torchaudio==2.5.1", "demucs==4.0.1", "numpy==1.26.4", "soundfile==0.12.1", "fastapi==0.115.12", "httpx==0.28.1")
    .run_commands("python -c \"from demucs.pretrained import get_model; get_model('htdemucs')\""))
api_image = (modal.Image.debian_slim(python_version="3.11")
    .pip_install("fastapi==0.115.12", "httpx==0.28.1")
    .add_local_file(Path(__file__).resolve().parent / "stem_quota.py", "/root/stem_quota.py"))

@app.cls(image=gpu_image, gpu="T4", cpu=2, memory=4096, timeout=180, max_containers=1, min_containers=0, scaledown_window=30)
class Demucs:
    @modal.enter()
    def load(self):
        import torch
        from demucs.pretrained import get_model
        torch.set_num_threads(2)
        self.model = get_model("htdemucs").to("cuda").eval()

    @modal.method()
    def separate(self, raw, fmt, qual):
        import io, json, struct, time
        import numpy as np, soundfile as sf, torch
        from demucs.apply import apply_model
        t = time.monotonic()
        x = np.frombuffer(raw, dtype="<i2").reshape(-1,2).astype(np.float32)/32768
        mix = torch.from_numpy(x.T.copy()).to("cuda")
        with torch.inference_mode():
            out = apply_model(self.model, mix[None], device="cuda", shifts=1, split=True, overlap=0.25, progress=False)[0].cpu().numpy()
        payload, stems = [], []
        # Clients OND1 historiques : exactement 3 pistes. Le quatrième
        # canal source provient de la même inférence, sans deuxième passe.
        direct = qual == "haute-4"
        roles = ("vocals", "drums", "bass", "other") if direct else ("vocals", "drums", "bass")
        for name in roles:
            a = out[self.model.sources.index(name)].T
            if not np.isfinite(a).all():
                raise ValueError("Invalid stem samples")
            # A shared stereo scale preserves peaks above 0 dBFS in PCM16.
            scale = max(1.0, float(np.max(np.abs(a))) * 32768 / 32767) if direct else 1.0
            pcm = np.clip(np.rint(a*(32768/scale)),-32768,32767).astype("<i2")
            if fmt == "flac":
                f = io.BytesIO()
                sf.write(f,pcm,44100,format="FLAC",subtype="PCM_16")
                b = f.getvalue()
            else:
                b = pcm.tobytes()
            payload.append(b)
            stems.append({"name":name,"scale":scale,"format":fmt,"bytes":len(b)})
        head = json.dumps({"n":len(x),"stems":stems,"gpu":"T4","qualite":qual,"fmt":fmt,"ms_gpu":round((time.monotonic()-t)*1000)}).encode()
        return b"OND1"+struct.pack("<I",len(head))+head+b"".join(payload)

@app.cls(image=api_image, cpu=1, memory=512, timeout=240, max_containers=1, min_containers=0, scaledown_window=30, secrets=[modal.Secret.from_name("ondes-api-auth"), modal.Secret.from_name("ondes-stem-quota-v4")])
class Stems:
    @modal.asgi_app()
    def api(self):
        import os, asyncio
        import httpx
        from fastapi import FastAPI, Request, HTTPException
        from fastapi.responses import Response, JSONResponse
        from fastapi.middleware.cors import CORSMiddleware
        from stem_quota import quota_ready, reserve_quota, audio_ms_for_pcm, QuotaUnavailable, QuotaReached
        api = FastAPI()
        api.add_middleware(CORSMiddleware, allow_origins=["https://ryw62y5nmj-lgtm.github.io"], allow_methods=["GET","POST"], allow_headers=["Authorization","Content-Type","X-Ondes-Format","X-Ondes-Qualite"])
        lock = asyncio.Lock()
        @api.get("/")
        async def health():
            try:
                async with httpx.AsyncClient(timeout=10) as client:
                    await quota_ready(client, os.environ["SUPABASE_URL"], os.environ["SUPABASE_PUBLISHABLE_KEY"], os.environ.get("ONDES_STEM_QUOTA_KEY"))
            except QuotaUnavailable:
                raise HTTPException(503,"Stem quota unavailable")
            return {"status":"ok","model":"htdemucs","gpu":"T4","protocol":"OND1","monthly_quota":"active"}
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
                # Reserve against the durable month ledger before inference.
                # Failure never authorizes an unrestricted GPU request.
                try:
                    async with httpx.AsyncClient(timeout=10) as client:
                        await reserve_quota(client, url, headers, os.environ.get("ONDES_STEM_QUOTA_KEY"), audio_ms_for_pcm(len(raw)))
                except QuotaReached:
                    return JSONResponse(status_code=429,content={"error":"Quota mensuel de séparation atteint"})
                except QuotaUnavailable:
                    return JSONResponse(status_code=503,content={"error":"Quota de séparation indisponible"})
                return Response(await Demucs().separate.remote.aio(bytes(raw),fmt,qual),media_type="application/octet-stream")
        return api
