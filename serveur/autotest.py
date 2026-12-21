"""Vérification du serveur déployé sur Modal (lancée par GitHub Actions juste après `modal deploy`).

- séparation d'un morceau synthétique de 20 s sur la vraie carte graphique : temps à froid et à chaud, carte utilisée ;
- part d'énergie de chaque piste (le kick et le charleston doivent aller surtout dans la batterie, la ligne grave dans la basse) ;
- adresse publique : état, refus sans jeton, refus avec un faux jeton (vérifié auprès de Supabase), CORS du site.
Rien de ce test ne contient de vrai morceau.
"""
import json
import sys
import time
import urllib.error
import urllib.request

import numpy as np

sys.path.insert(0, __file__.rsplit("/", 1)[0])
import ondes_stems as S  # noqa: E402
import modal  # noqa: E402

report, ok = {}, True


def check(cond, msg):
    global ok
    print(("OK   " if cond else "ÉCHEC ") + msg, flush=True)
    ok = ok and bool(cond)


def synth(sec=20.0, sr=S.SR):
    t = np.arange(int(sec * sr)) / sr
    beat = 0.5  # 120 BPM
    ph = t % beat
    kick = np.sin(2 * np.pi * 55 * ph * (1 + 2 * np.exp(-ph * 40))) * np.exp(-ph * 9)
    rng = np.random.default_rng(3)
    hp = (t + beat / 2) % beat
    hat = rng.standard_normal(t.size) * np.exp(-hp * 60) * 0.25
    hat = np.diff(hat, prepend=0.0)  # bruit éclairci vers l'aigu
    notes = np.array([55, 55, 73.4, 82.4])[(t // 2).astype(int) % 4]
    bass = np.sign(np.sin(2 * np.pi * np.cumsum(notes) / sr)) * 0.25
    bass = np.convolve(bass, np.ones(40) / 40, mode="same")
    chord = sum(np.sin(2 * np.pi * f * t) for f in (261.6, 329.6, 392.0)) * 0.08
    vib = 440 * (1 + 0.01 * np.sin(2 * np.pi * 5.5 * t))
    voice = sum(np.sin(2 * np.pi * np.cumsum(vib * k) / sr) / k for k in (1, 2, 3, 4)) * 0.12 * ((t % 4) < 3)
    mono = kick * 0.6 + hat + bass + chord + voice
    x = np.stack([mono, mono * 0.95 + chord * 0.05]).astype(np.float32)
    return x / max(1.0, np.max(np.abs(x)) / 0.9)


x = synth()
body = S.float_to_pcm16(x).tobytes()
Sep = modal.Cls.from_name(S.APP_NAME, "Separator")

t0 = time.time()
h1, a = S.unpack(Sep().separate.remote(body, "flac", "rapide"))
t1 = time.time()
h2, b = S.unpack(Sep().separate.remote(body, "pcm", "rapide"))
t2 = time.time()
# les trois niveaux de qualité sur la vraie carte : premier appel (chargement des modèles) puis appel à chaud
niveaux = {}
for q in ("pro", "pro", "haute", "rapide"):
    tq = time.time()
    hq, sq = S.unpack(Sep().separate.remote(body, "flac", q))
    niveaux.setdefault(q, []).append({"aller_retour_s": round(time.time() - tq, 1), "calcul_ms": hq.get("ms_gpu"),
                                      "niveau_utilise": hq.get("qualite"), "chargement_ms": hq.get("load_ms")})
    if q == "pro":
        pro = sq
report["niveaux"] = niveaux
check(all(x["niveau_utilise"] == "pro" for x in niveaux["pro"]), "niveau pro calculé sans repli : " + str([x["niveau_utilise"] for x in niveaux["pro"]]))
e_pro = {k: float(np.mean(v ** 2)) for k, v in pro.items()}
print("     pro, part d'énergie :", {k: round(v / max(1e-12, float(np.mean(x ** 2))), 3) for k, v in e_pro.items()}, flush=True)
report["carte"] = h1.get("gpu")
report["premier_appel_s"] = round(t1 - t0, 1)
report["second_appel_s"] = round(t2 - t1, 1)
report["calcul_gpu_ms"] = [h1.get("ms_gpu"), h2.get("ms_gpu")]
report["chargement_modele_ms"] = h1.get("load_ms")
report["demarrage_a_froid"] = h1.get("cold")
report["taille_flac_mo"] = round(sum(s["bytes"] for s in h1["stems"]) / 1e6, 2)
report["taille_brute_mo"] = round(sum(s["bytes"] for s in h2["stems"]) / 1e6, 2)
check(h1["n"] == x.shape[1] and set(a) == set(S.KEEP), "3 pistes de la bonne longueur")
check(S.PRODUCTION_GPU.upper() in str(h1.get("gpu", "")).upper(), "calcul sur la carte graphique attendue : " + str(h1.get("gpu")))
diff = max(float(np.max(np.abs(a[k] - b[k]))) for k in S.KEEP)
check(diff <= 4 / 32768, f"FLAC et brut identiques à {diff * 32768:.0f} pas de 16 bits près")
other = x - a["vocals"] - a["drums"] - a["bass"]
e = {k: float(np.mean(v ** 2)) for k, v in {**a, "other": other}.items()}
tot = sum(e.values())
report["part_energie"] = {k: round(v / tot, 3) for k, v in e.items()}
print("     part d'énergie :", report["part_energie"], flush=True)
check(e["drums"] + e["bass"] > 0.2 * tot, "batterie et basse détectées (part ≥ 20 %)")

url = modal.Function.from_name(S.APP_NAME, "api").get_web_url()
report["adresse"] = url
print("     adresse :", url, flush=True)


def req(path, method="GET", data=None, headers=None):
    r = urllib.request.Request(url + path, data=data, method=method, headers=headers or {})
    try:
        with urllib.request.urlopen(r, timeout=60) as resp:
            return resp.status, dict(resp.headers), resp.read()
    except urllib.error.HTTPError as err:
        return err.code, dict(err.headers), err.read()


st, _, data = req("/")
check(st == 200 and json.loads(data).get("ok") is True, "adresse publique joignable")
st, _, _ = req("/separate", "POST", body[:S.SR * 4], {"Content-Type": "application/octet-stream"})
check(st == 401, f"sans jeton : refus ({st})")
st, _, data = req("/separate", "POST", body[:S.SR * 4], {"Authorization": "Bearer jeton-bidon", "Content-Type": "application/octet-stream"})
check(st == 401, f"faux jeton refusé par Supabase ({st} : {data[:80]!r})")
st, hd, _ = req("/separate", "OPTIONS", None, {"Origin": "https://ryw62y5nmj-lgtm.github.io", "Access-Control-Request-Method": "POST",
                                                "Access-Control-Request-Headers": "authorization,content-type,x-ondes-format"})
acao = {k.lower(): v for k, v in hd.items()}.get("access-control-allow-origin")
check(st == 200 and acao == "https://ryw62y5nmj-lgtm.github.io", "CORS : le site Ondes est autorisé")

report["resultat"] = "tout est bon" if ok else "des vérifications échouent"
print("\n" + json.dumps(report, ensure_ascii=False, indent=1), flush=True)
sys.exit(0 if ok else 1)

