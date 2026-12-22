import csv
import importlib.util
import io
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location("prepare", Path(__file__).parent.parent/"scripts/prepare-fma.py")
prepare = importlib.util.module_from_spec(spec)
spec.loader.exec_module(prepare)

class LicenseFilter(unittest.TestCase):
    def test_only_exact_licenses_and_distinct_artists(self):
        buffer = io.StringIO()
        writer = csv.writer(buffer)
        writer.writerow(["","track","track","artist","track","track","artist"])
        writer.writerow(["","license","duration","id","genre_top","title","name"])
        for i,license in enumerate(["Creative Commons Attribution","Creative Commons Attribution-NonCommercial",
            "Creative Commons Attribution-NoDerivatives","CC0","Public Domain","unknown","Creative Commons Attribution"]):
            writer.writerow([i+1,license,90,1 if i==6 else i+1,"Rock","title","artist"])
        buffer.seek(0)
        rows = list(prepare.eligible_tracks(buffer,10))
        self.assertEqual(len(rows),3)
        self.assertEqual({r["license"] for r in rows},{"CC-BY","CC0","Public Domain"})

if __name__ == "__main__": unittest.main()
