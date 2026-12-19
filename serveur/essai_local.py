"""Essais locaux du serveur de séparation, sans Modal ni carte graphique :
format de réponse, sécurité de l'application web, et calcul HTDemucs sur le processeur avec un modèle non entraîné
(les poids réels ne sont téléchargés que sur Modal). Usage : python serveur/essai_local.py
"""
import asyncio
import os
import sys
import time

import numpy as np

sys.path.insert(0, os.path.dirname(__file__))
import ondes_stems as S  # noqa: E402

ok = True


def check(cond, msg):
    global ok
    print(("OK   " if cond else "ÉCHEC ") + msg)
    ok = ok and bool(cond)


# 1. Définition Modal (décorateurs acceptés par le SDK installé)
import warnings  # noqa: E402
with warnings.catch_warnings():
    warnings.simplefilter("ignore")
    declared = {"Separator"} <= set(S.app.registered_classes) and "api" in S.app.registered_functions
check(declared,
      "application Modal : classe Separator et fonction web api déclarées")

# 2. Format de réponse : FLAC et entiers 16 bits donnent exactement les mêmes échantillons
rng = np.random.default_rng(1)
n = S.SR * 3
stems = {k: (rng.standard_normal((2, n)) * 0.1).astype(np.float32) for k in S.KEEP}
h1, a = S.unpack(S.pack(stems, "flac", {"n": n}))
h2, b = S.unpack(S.pack(stems, "pcm", {"n": n}))
check(all(np.array_equal(a[k], b[k]) for k in S.KEEP), "FLAC sans perte : identique aux entiers 16 bits")
check(all(np.max(np.abs(a[k] - stems[k])) <= 1 / 32768 for k in S.KEEP), "écart dû à la quantification ≤ 1 pas de 16 bits")
flac_bytes = sum(s["bytes"] for s in h1["stems"])
pcm_bytes = sum(s["bytes"] for s in h2["stems"])
print(f"     taille sur du bruit (pire cas) : FLAC {flac_bytes / 1e6:.2f} Mo, brut {pcm_bytes / 1e6:.2f} Mo")

# 3. Application web : accès, limites, CORS (séparation simulée)
from fastapi.testclient import TestClient  # noqa: E402

calls = {"n": 0}


async def fake_access(auth):
    tok = auth.split(" ", 1)[1]
    return {"admin": (True, "u-admin", "", True), "client": (True, "u-client", "", False),
            "expire": (False, "u-expire", "essai terminé", False)}.get(tok, (False, None, "session invalide"))


async def fake_quota(uid, admin=True):
    calls["n"] += 1
    return calls["n"] <= 3


async def fake_sep(body, fmt, qual="rapide"):
    x = S.pcm_to_float(body)
    return S.pack({"vocals": x * 0.5, "drums": x * 0.25, "bass": x * 0.125}, fmt, {"n": int(x.shape[1]), "gpu": "essai", "qualite": qual})


cli = TestClient(S.make_web(fake_sep, fake_access, fake_quota, origins=["https://ryw62y5nmj-lgtm.github.io"]))
x = (rng.standard_normal((2, S.SR)) * 0.2).astype(np.float32)
body = S.float_to_pcm16(x).tobytes()
check(cli.get("/").json().get("ok") is True, "GET / répond")
check(cli.post("/separate", content=body).status_code == 401, "sans jeton : refus 401")
check(cli.post("/separate", content=body, headers={"Authorization": "Bearer inconnu"}).status_code == 401, "jeton invalide : refus 401")
check(cli.post("/separate", content=body, headers={"Authorization": "Bearer expire"}).status_code == 403, "essai terminé, abonnement inactif : refus 403")
r = cli.post("/separate", content=b"", headers={"Authorization": "Bearer admin"})
check(r.status_code == 413, "extrait vide : refus 413")
big = b"\0" * (S.SR * 4 * S.MAX_SEC + 4)
check(cli.post("/separate", content=big, headers={"Authorization": "Bearer admin"}).status_code == 413, "extrait de plus de 40 s : refus 413")
check(calls["n"] == 0, "les extraits refusés ne comptent pas dans la limite horaire")
codes = [cli.post("/separate", content=body, headers={"Authorization": "Bearer admin"}).status_code for _ in range(4)]
check(codes == [200, 200, 200, 429], "limite d'essai à 3 par heure : 3 acceptés puis refus 429")
calls["n"] = 0
r = cli.post("/separate", content=body, headers={"Authorization": "Bearer admin", "X-Ondes-Format": "flac", "X-Ondes-Qualite": "pro"})
head, out = S.unpack(r.content)
check(head.get("qualite") == "pro", "niveau de qualité transmis au calcul")
calls["n"] = 0
r2 = cli.post("/separate", content=body, headers={"Authorization": "Bearer admin", "X-Ondes-Qualite": "nimporte"})
check(S.unpack(r2.content)[0].get("qualite") == "rapide", "niveau inconnu : rapide")
calls["n"] = 0
r3 = cli.post("/separate", content=body, headers={"Authorization": "Bearer client", "X-Ondes-Qualite": "pro"})
check(r3.status_code == 200 and S.unpack(r3.content)[0].get("qualite") == "haute", "abonné : accepté, « pro » ramené à « haute » (licence)")
check(r.status_code == 200 and head["n"] == S.SR and set(out) == set(S.KEEP), "administrateur : 3 pistes renvoyées")
check(np.max(np.abs(out["vocals"] - np.round(x * 0.5 * 32768) / 32768)) < 2 / 32768, "contenu de la piste exact")
pre = cli.options("/separate", headers={"Origin": "https://ryw62y5nmj-lgtm.github.io", "Access-Control-Request-Method": "POST",
                                         "Access-Control-Request-Headers": "authorization,content-type,x-ondes-format"})
check(pre.status_code == 200 and pre.headers.get("access-control-allow-origin") == "https://ryw62y5nmj-lgtm.github.io",
      "CORS : le site Ondes est autorisé")
evil = cli.options("/separate", headers={"Origin": "https://exemple.invalid", "Access-Control-Request-Method": "POST"})
check("access-control-allow-origin" not in evil.headers, "CORS : un autre site est refusé")

# 4. HTDemucs sur le processeur (modèle non entraîné : vérifie le découpage, les formes et la normalisation)
import torch  # noqa: E402
from demucs.htdemucs import HTDemucs  # noqa: E402
from fractions import Fraction  # noqa: E402

torch.manual_seed(0)
model = HTDemucs(sources=["drums", "bass", "other", "vocals"], segment=Fraction(39, 5)).eval()
sig = (rng.standard_normal((2, S.SR * 12)) * 0.1).astype(np.float32)
t0 = time.time()
res = S.separate_array(model, sig, "cpu")
dt = time.time() - t0
check(set(res) == {"drums", "bass", "other", "vocals"} and all(v.shape == sig.shape and np.isfinite(v).all() for v in res.values()),
      f"HTDemucs (processeur) : 4 pistes de 12 s, formes correctes ({dt:.1f} s)")
silence = S.separate_array(model, np.zeros((2, S.SR * 2), np.float32), "cpu")
check(all(np.isfinite(v).all() for v in silence.values()), "silence : pas de division par zéro")

# 5. Niveau « pro » : voix RoFormer réelle (si le modèle est présent sur la machine d'essai), puis batterie et basse
MODELES = os.environ.get("ONDES_MODELES", "/tmp/rof/modeles")
try:
    import audio_separator  # noqa: F401
    have_voice = os.path.exists(os.path.join(MODELES, S.VOICE_MODEL))
except ImportError:
    have_voice = False
if have_voice:
    import logging
    import soundfile as sf
    from audio_separator.separator import Separator as AS

    vsep = AS(log_level=logging.WARNING, model_file_dir=MODELES, output_dir="/tmp")
    vsep.load_model(model_filename=S.VOICE_MODEL)
    ext, sr = sf.read(os.environ.get("ONDES_EXTRAIT", "/tmp/rof/extrait.wav"), dtype="float32", always_2d=True)
    xm = ext[: 6 * S.SR].T.copy()
    t0 = time.time()
    v1 = S.voice_roformer(vsep, xm)
    dt = time.time() - t0
    v2 = S.voice_roformer(vsep, xm * 1.8)  # le modèle doit suivre le niveau (aucune normalisation cachée)
    db = lambda a: 10 * np.log10(np.mean(a ** 2) + 1e-12)  # noqa: E731
    check(v1.shape == xm.shape and np.isfinite(v1).all(), f"voix RoFormer : bonne forme ({dt:.0f} s sur le processeur pour 6 s)")
    check(abs(db(v2) - db(v1 * 1.8)) < 0.5, f"niveau suivi sans normalisation ({db(v2) - db(v1 * 1.8):+.2f} dB)")
    check(db(v1) < db(xm) and db(xm - v1) < db(xm), f"voix {db(v1):.1f} dB, instrumental {db(xm - v1):.1f} dB, mix {db(xm):.1f} dB")
    st = S.separate_array(model, xm - v1, "cpu")
    check(all(st[k].shape == xm.shape for k in ("drums", "bass")), "batterie et basse calculées sur l'instrumental")
else:
    print("     (modèle de voix absent sur cette machine : essai « pro » sauté)")

print("\nRÉSULTAT :", "tout est bon" if ok else "des essais échouent")
sys.exit(0 if ok else 1)
