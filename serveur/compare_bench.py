"""Compare les temps de deux rapports du même signal synthétique."""
import json
import sys
from pathlib import Path


def compare(a, b):
    if (a["gpu_demande"], b["gpu_demande"]) != ("T4", "L40S"):
        raise ValueError("Rapports T4 et L40S attendus dans cet ordre")
    if a["secondes_audio"] != b["secondes_audio"] or a["format"] != b["format"]:
        raise ValueError("Conditions différentes")
    lines = ["Comparaison Modal, secondes aller-retour (médiane des 2 derniers appels)"]
    for quality in ("rapide", "haute"):
        t4 = a["mesures"][quality]["mediane_deux_derniers_s"]
        l40s = b["mesures"][quality]["mediane_deux_derniers_s"]
        if t4 <= 0 or l40s <= 0:
            raise ValueError("Temps invalide")
        lines.append(f"{quality} : T4 {t4:.3f}s ; L40S {l40s:.3f}s ; rapport {t4/l40s:.2f}x")
    lines.append("Mesures directes Modal, hors HTTP/Supabase. Coûts et qualité musicale à vérifier séparément.")
    return "\n".join(lines)


if __name__ == "__main__":
    print(compare(*(json.loads(Path(p).read_text()) for p in sys.argv[1:3])))
