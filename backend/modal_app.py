from pathlib import Path
import modal

root = Path(__file__).resolve().parent
app = modal.App("ondes-music-intelligence")
image = (modal.Image.debian_slim(python_version="3.11")
    .apt_install("libchromaprint-tools", "ffmpeg", "libsamplerate0", "libfftw3-single3")
    .pip_install("fastapi==0.115.12", "httpx==0.28.1", "essentia==2.1b6.dev1110", "numpy<2")
    .add_local_file(root / "main.py", "/root/main.py")
    .add_local_file(root / "music_intelligence.py", "/root/music_intelligence.py"))

@app.function(image=image, secrets=[modal.Secret.from_name("ondes-acoustid"), modal.Secret.from_name("ondes-api-auth")], timeout=180, memory=2048, cpu=2, max_containers=1, min_containers=0, scaledown_window=30)
@modal.asgi_app()
def api():
    from main import app as fastapi_app
    return fastapi_app
