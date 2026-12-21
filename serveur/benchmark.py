"""Benchmark Modal isolé sur un signal synthétique fixe de 20 secondes.

Usage : ONDES_BENCH_GPU=T4 modal run serveur/benchmark.py --output bench-T4.json
Aucun audio utilisateur n'est envoyé. Le processus Modal est temporaire.
"""
import json
import os
import statistics
import sys
import time
from pathlib import Path

import numpy as np
sys.path.insert(0, str(Path(__file__).resolve().parent))
import ondes_stems as S

if not S.BENCH_GPU:
    raise RuntimeError("Définir ONDES_BENCH_GPU à T4 ou L40S pour cet essai")

app = S.app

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



@app.local_entrypoint()
def main(output: str = "bench.json"):
    x = synth()
    body = S.float_to_pcm16(x).tobytes()
    sep = S.Separator()
    result = {"gpu_demande": S.BENCH_GPU, "secondes_audio": x.shape[1] / S.SR,
              "format": "flac", "mesures": {}}
    for qual in ("rapide", "haute"):
        runs = []
        # Une première exécution puis deux répétitions pour observer le coût à chaud.
        for _ in range(3):
            start = time.perf_counter()
            raw = sep.separate.remote(body, "flac", qual)
            received = time.perf_counter()
            head, stems = S.unpack(raw)
            decoded = time.perf_counter()
            if S.BENCH_GPU.upper() not in str(head.get("gpu", "")).upper():
                raise RuntimeError("GPU différent du GPU demandé")
            if head.get("qualite") != qual or set(stems) != set(S.KEEP):
                raise RuntimeError("Résultat de séparation inattendu")
            if any(y.shape != x.shape or not np.isfinite(y).all() for y in stems.values()):
                raise RuntimeError("Piste invalide")
            runs.append({"aller_retour_s": round(received - start, 3),
                         "decodage_s": round(decoded - received, 3),
                         "calcul_ms": head.get("ms_gpu"),
                         "froid": head.get("cold"), "chargement_ms": head.get("load_ms")})
            result["gpu_reel"] = head["gpu"]
        result["mesures"][qual] = {
            "appels": runs,
            "mediane_deux_derniers_s": round(statistics.median(r["aller_retour_s"] for r in runs[1:]), 3)
        }
    Path(output).parent.mkdir(parents=True, exist_ok=True)
    Path(output).write_text(json.dumps(result, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(json.dumps(result, indent=2, ensure_ascii=False))
