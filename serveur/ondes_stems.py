"""Ondes — séparation IA des 4 pistes dans le cloud (Modal).

Le téléphone envoie un extrait : son stéréo à 44,1 kHz, en entiers 16 bits entrelacés (petit-boutiste).
Une carte graphique Nvidia le sépare, au choix : « rapide » (HTDemucs, Meta, licence MIT, le modèle de l'application),
« haute » (HTDemucs ft, 4 modèles spécialisés) ou « pro » (voix MelBand RoFormer, puis batterie et basse HTDemucs ft),
et renvoie la voix, la batterie et la basse en FLAC, sans perte. La 4e piste (« autres instruments ») est recalculée
sur le téléphone : son d'origine moins les trois autres. C'est ce que fait déjà le rendu de la transition.

Accès : jeton de session Supabase obligatoire, vérifié auprès de Supabase avant tout calcul. Pendant l'essai, seul
le compte administrateur est accepté. Nombre de séparations limité par heure et par compte.
Rien n'est conservé : le son reste en mémoire le temps du calcul et n'apparaît dans aucun journal.

Mise en ligne : `modal deploy serveur/ondes_stems.py` (fait par GitHub Actions, voir .github/workflows/cloud.yml).
"""
import io
import json
import os
import struct
import time

import modal

# Un essai utilise une application éphémère séparée et ne modifie pas le service.
BENCH_GPU = os.environ.get("ONDES_BENCH_GPU", "")
if BENCH_GPU and BENCH_GPU not in ("T4", "L40S"):
    raise ValueError("ONDES_BENCH_GPU doit valoir T4 ou L40S")
PRODUCTION_GPU = "L40S"  # revenir à "T4" pour restaurer la configuration précédente
APP_NAME = "ondes-stems-bench" if BENCH_GPU else "ondes-stems"
LABEL = "ondes-stems-bench" if BENCH_GPU else "ondes-stems"  # adresse : https://<espace Modal>--ondes-stems.modal.run
SUPABASE_URL = "https://nxujafnzmphabstohmab.supabase.co"
SUPABASE_KEY = "sb_publishable_48zeKJpozgIUFKzVxKB20A_U5XHsjiU"  # clé publique (« publishable »), déjà présente dans le site
ORIGINS = [o for o in os.environ.get(
    "ONDES_ORIGINS", "https://ryw62y5nmj-lgtm.github.io,capacitor://localhost,https://localhost,http://localhost"
).split(",") if o]
SR = 44100
MAX_SEC = 40          # longueur maximale d'un extrait (une transition en demande environ 25 s, en deux envois)
PER_HOUR = 240        # séparations par heure, compte administrateur (essais)
PER_HOUR_CLIENT = 60  # séparations par heure pour un abonné ou un compte en essai (une transition en demande 2 : largement assez)
MAGIC = b"OND1"
KEEP = ("vocals", "drums", "bass")
QUALITES = ("rapide", "haute", "pro")
# Voix : MelBand RoFormer de Kimberley Jensen (score voix publié avec audio-separator : 12,6 contre 9,9 pour HTDemucs).
# Modèle communautaire sans licence explicite : réservé aux essais du compte administrateur.
VOICE_MODEL = "vocals_mel_band_roformer.ckpt"
MODEL_DIR = "/modeles"
VOICE_MIN = 12 * SR  # longueur minimale envoyée au modèle de voix

app = modal.App(APP_NAME)


def _download_model():
    """Télécharge les poids une fois, pendant la construction de l'image (pas à chaque démarrage)."""
    import logging

    from audio_separator.separator import Separator as AS
    from demucs.pretrained import get_model

    get_model("htdemucs")
    get_model("htdemucs_ft")
    AS(log_level=logging.WARNING, model_file_dir=MODEL_DIR, output_dir="/tmp").load_model(model_filename=VOICE_MODEL)


gpu_image = (
    modal.Image.debian_slim(python_version="3.11")
    .apt_install("ffmpeg")  # exigé par audio-separator au démarrage, même sans lecture de fichier
    .pip_install("torch==2.5.1", "torchaudio==2.5.1", "demucs==4.0.1", "numpy==1.26.4", "soundfile==0.14.0",
                 "audio-separator==0.30.2", "onnxruntime==1.32.0")
    .run_function(_download_model)
)
web_image = modal.Image.debian_slim(python_version="3.11").pip_install(
    "fastapi[standard]==0.168.3", "httpx==0.29.0", "numpy==1.26.4", "soundfile==0.14.0"
)


# ---------- Fonctions sans dépendance à Modal (testées en local) ----------

def pcm_to_float(body: bytes):
    """Entiers 16 bits entrelacés → tableau (2, n) en flottants."""
    import numpy as np

    if not body or len(body) % 4:
        raise ValueError("taille d'extrait invalide")
    return np.frombuffer(body, dtype="<i2").reshape(-1, 2).T.astype(np.float32) / 32768.0


def float_to_pcm16(y):
    """Tableau (2, n) en flottants → (n, 2) en entiers 16 bits."""
    import numpy as np

    return np.clip(np.round(np.asarray(y, dtype=np.float64).T * 32768.0), -32768, 32767).astype("<i2")


def pack(stems: dict, fmt: str, meta: dict) -> bytes:
    """Réponse : « OND1 », longueur de l'en-tête (4 octets), en-tête JSON, puis chaque piste (FLAC ou entiers 16 bits)."""
    import soundfile as sf

    blobs, desc = [], []
    for name, y in stems.items():
        pcm = float_to_pcm16(y)
        if fmt == "flac":
            buf = io.BytesIO()
            sf.write(buf, pcm, SR, format="FLAC", subtype="PCM_16")
            data = buf.getvalue()
        else:
            data = pcm.tobytes()
        blobs.append(data)
        desc.append({"name": name, "bytes": len(data), "format": fmt})
    head = json.dumps({**meta, "sr": SR, "stems": desc}).encode()
    return MAGIC + struct.pack("<I", len(head)) + head + b"".join(blobs)


def unpack(buf: bytes):
    """Inverse de pack (pour les essais) : renvoie l'en-tête et les pistes en tableaux (2, n)."""
    import numpy as np
    import soundfile as sf

    if buf[:4] != MAGIC:
        raise ValueError("réponse inattendue")
    hl = struct.unpack("<I", buf[4:8])[0]
    head = json.loads(buf[8:8 + hl])
    off, out = 8 + hl, {}
    for s in head["stems"]:
        data = buf[off:off + s["bytes"]]
        off += s["bytes"]
        if s["format"] == "flac":
            pcm, sr = sf.read(io.BytesIO(data), dtype="int16", always_2d=True)
            assert sr == SR
        else:
            pcm = np.frombuffer(data, dtype="<i2").reshape(-1, 2)
        out[s["name"]] = pcm.T.astype(np.float32) / 32768.0
    return head, out


def separate_array(model, x, device):
    """Sépare un tableau (2, n) ; normalisation identique à la commande « demucs » de Meta."""
    import torch
    from demucs.apply import apply_model

    wav = torch.from_numpy(x).to(device)
    ref = wav.mean(0)
    mean, std = ref.mean(), ref.std() + 1e-8
    with torch.no_grad():
        out = apply_model(model, ((wav - mean) / std)[None], shifts=0, split=True, overlap=0.25,
                          progress=False, device=device)[0]
    out = out * std + mean
    return {name: out[i].float().cpu().numpy() for i, name in enumerate(model.sources)}


def voice_roformer(vsep, x):
    """Voix seule avec le modèle RoFormer, appelé directement (sans fichiers, donc sans conversion en 16 bits ni normalisation
    de la bibliothèque audio-separator)."""
    import numpy as np

    n = x.shape[1]
    # la bibliothèque échoue sous une tranche du modèle (485 100 échantillons, 11 s) : complété par du silence, retiré ensuite
    xp = np.pad(x, ((0, 0), (0, VOICE_MIN - n))) if n < VOICE_MIN else x
    src = vsep.model_instance.demix(mix=np.ascontiguousarray(xp, dtype=np.float32))
    key = next((k for k in src if str(k).lower() == "vocals"), None)
    if key is None:
        raise RuntimeError("piste voix absente de la sortie du modèle")
    v = np.asarray(src[key], dtype=np.float32)
    if v.shape[0] != 2:
        v = v.T
    out = np.zeros_like(x)
    m = min(n, v.shape[1])
    out[:, :m] = v[:, :m]
    return out


def make_web(sep_call, check_access, quota, origins=None):
    """Application web : GET / (état), POST /separate (jeton Supabase obligatoire)."""
    from fastapi import FastAPI, Request
    from fastapi.middleware.cors import CORSMiddleware
    from fastapi.responses import JSONResponse, Response

    web = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
    web.add_middleware(CORSMiddleware, allow_origins=origins or ORIGINS, allow_methods=["GET", "POST", "OPTIONS"],
                       allow_headers=["authorization", "content-type", "x-ondes-format", "x-ondes-qualite"],
                       expose_headers=["x-ondes-ms"], max_age=3600)

    def err(code, msg):
        return JSONResponse({"error": msg}, status_code=code)

    @web.get("/")
    async def health():
        return {"ok": True, "service": APP_NAME, "sr": SR, "maxSec": MAX_SEC}

    @web.post("/separate")
    async def separate(req: Request):
        t0 = time.time()
        auth = req.headers.get("authorization", "")
        if not auth.lower().startswith("bearer ") or len(auth) > 8192:
            return err(401, "connexion requise")
        try:
            r = await check_access(auth)
            ok, uid, why = r[0], r[1], r[2]
            admin = bool(r[3]) if len(r) > 3 else True
        except Exception:
            return err(503, "vérification du compte impossible pour le moment")
        if not ok:
            return err(403 if uid else 401, why)
        try:
            size = int(req.headers.get("content-length") or 0)
        except ValueError:
            size = 0
        if size > SR * 4 * MAX_SEC:
            return err(413, "extrait trop long (40 s au plus)")
        body = await req.body()
        if not body or len(body) % 4 or len(body) > SR * 4 * MAX_SEC:
            return err(413, "extrait invalide ou trop long (40 s au plus)")
        if not await quota(uid, admin):  # compté seulement pour un extrait valable
            return err(429, "trop de séparations cette heure-ci")
        fmt = "pcm" if req.headers.get("x-ondes-format", "flac").lower() == "pcm" else "flac"
        qual = req.headers.get("x-ondes-qualite", "rapide").lower()
        qual = qual if qual in QUALITES else "rapide"
        if qual == "pro" and not admin:  # modèle de voix sans licence claire : essais de l'administrateur seulement
            qual = "haute"
        try:
            out = await sep_call(body, fmt, qual)
        except Exception as e:  # le message d'erreur ne contient jamais le son
            return err(502, "séparation impossible (" + type(e).__name__ + ")")
        return Response(out, media_type="application/octet-stream",
                        headers={"x-ondes-ms": str(int((time.time() - t0) * 1000))})

    return web


async def supabase_access(auth: str):
    """Jeton de session → (autorisé, identifiant, raison, administrateur).
    Autorisés : l'administrateur, et tout compte actif (essai en cours ou abonnement payé)."""
    import httpx

    async with httpx.AsyncClient(timeout=10) as c:
        u = await c.get(f"{SUPABASE_URL}/auth/v1/user", headers={"apikey": SUPABASE_KEY, "Authorization": auth})
        if u.status_code != 200:
            return False, None, "session invalide ou expirée : reconnecte-toi"
        uid = (u.json() or {}).get("id")
        a = await c.post(f"{SUPABASE_URL}/rest/v1/rpc/my_access", json={},
                         headers={"apikey": SUPABASE_KEY, "Authorization": auth, "Content-Type": "application/json"})
        if a.status_code != 200:
            return False, uid, "droits du compte illisibles"
        acc = a.json() or {}
        if acc.get("is_admin"):
            return True, uid, "", True
        if acc.get("active"):
            return True, uid, "", False
        return False, uid, "essai terminé ou abonnement inactif", False


# ---------- Modal ----------

@app.cls(image=gpu_image, gpu=BENCH_GPU or PRODUCTION_GPU, scaledown_window=2 if BENCH_GPU else 30,
         timeout=240, max_containers=1 if BENCH_GPU else 3)
class Separator:
    @modal.enter()
    def load(self):
        import torch
        from demucs.pretrained import get_model

        t0 = time.time()
        self.device = "cuda" if torch.cuda.is_available() else "cpu"
        self.model = get_model("htdemucs")
        self.model.to(self.device).eval()
        self.ft = None
        self.vsep = None
        self.gpu = torch.cuda.get_device_name(0) if self.device == "cuda" else "processeur"
        self.load_ms = int((time.time() - t0) * 1000)
        self.cold = True

    def _ft(self):
        if self.ft is None:
            from demucs.pretrained import get_model

            t0 = time.time()
            self.ft = get_model("htdemucs_ft")
            self.ft.to(self.device).eval()
            self.load_ms += int((time.time() - t0) * 1000)
        return self.ft

    def _voice(self):
        if self.vsep is None:
            import logging

            from audio_separator.separator import Separator as AS

            t0 = time.time()
            self.vsep = AS(log_level=logging.WARNING, model_file_dir=MODEL_DIR, output_dir="/tmp",
                           use_autocast=self.device == "cuda")
            self.vsep.load_model(model_filename=VOICE_MODEL)
            self.load_ms += int((time.time() - t0) * 1000)
        return self.vsep

    def _run(self, x, qual):
        if qual == "pro":  # voix d'abord (RoFormer), puis batterie et basse dans l'instrumental (Demucs ft)
            v = voice_roformer(self._voice(), x)
            st = separate_array(self._ft(), x - v, self.device)
            return {"vocals": v, "drums": st["drums"], "bass": st["bass"]}
        return separate_array(self._ft() if qual == "haute" else self.model, x, self.device)

    @modal.method()
    def separate(self, body: bytes, fmt: str = "flac", qual: str = "rapide") -> bytes:
        t0 = time.time()
        x = pcm_to_float(body)
        used = qual
        try:
            stems = self._run(x, qual)
        except Exception as e:  # le niveau pro ne doit jamais priver de pistes : repli sur le niveau haut
            if qual != "pro":
                raise
            used = "haute (repli : " + type(e).__name__ + ")"
            stems = self._run(x, "haute")
        meta = {"n": int(x.shape[1]), "gpu": self.gpu, "ms_gpu": int((time.time() - t0) * 1000), "qualite": used,
                "cold": self.cold, "load_ms": self.load_ms if self.cold else 0}
        self.cold = False
        return pack({k: stems[k] for k in KEEP}, fmt, meta)


@app.function(image=web_image, scaledown_window=120, max_containers=1, timeout=240)
@modal.concurrent(max_inputs=16)
@modal.asgi_app(label=LABEL)
def api():
    quota_dict = modal.Dict.from_name("ondes-stems-quota", create_if_missing=True)

    async def quota(uid, admin=True):
        key = f"{uid}:{int(time.time() // 3600)}"
        n = (await quota_dict.get.aio(key, 0)) + 1
        await quota_dict.put.aio(key, n)
        return n <= (PER_HOUR if admin else PER_HOUR_CLIENT)

    async def sep_call(body, fmt, qual="rapide"):
        return await Separator().separate.remote.aio(body, fmt, qual)

    return make_web(sep_call, supabase_access, quota)

