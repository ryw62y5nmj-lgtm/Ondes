import importlib.util
import unittest
from unittest.mock import patch
from pathlib import Path
spec=importlib.util.spec_from_file_location("catalog",Path(__file__).parent.parent/"scripts/catalog-inventory.py")
catalog=importlib.util.module_from_spec(spec);spec.loader.exec_module(catalog)

class Catalog(unittest.TestCase):
    def test_prepare_requires_audio_tools_before_download(self):
        loader=importlib.util.spec_from_file_location("prepare",Path(__file__).parent.parent/"scripts/prepare-catalog-batch.py")
        prepare=importlib.util.module_from_spec(loader);loader.loader.exec_module(prepare)
        with patch.object(prepare.shutil,"which",return_value=None):
            with self.assertRaisesRegex(RuntimeError,"ffmpeg, ffprobe"):
                prepare.prepare("never-read.json","never-create")

    def test_workflow_requires_audio_evidence(self):
        workflow=(Path(__file__).parent.parent/".github/workflows/full-catalog-training.yml").read_text()
        runner=(Path(__file__).parent.parent/"scripts/run-catalog-batch.sh").read_text()
        self.assertIn("apt-get install -y -qq ffmpeg",runner)
        self.assertIn("No audio prepared",runner)
        self.assertIn("No actual transition measurements",runner)
        self.assertIn("Pilot: no rendered transition passed audio verification",runner)
        self.assertIn("trap finish EXIT",runner)
        self.assertIn("No usable audio evidence",workflow)

    def test_full_catalog_campaign_is_manual_only(self):
        workflow=(Path(__file__).parent.parent/".github/workflows/full-catalog-training.yml").read_text()
        self.assertIn("workflow_dispatch:",workflow)
        self.assertNotIn("pull_request:",workflow)
        self.assertNotIn("push:",workflow)
        self.assertIn("github.event.repository.private == false",workflow)
        self.assertIn("needs: [inventory,pilot]",workflow)
        self.assertIn("needs.pilot.result == 'success'",workflow)
        self.assertIn("has_remaining",workflow)
        self.assertIn("previous-summary/evidence",workflow)
        self.assertIn("retry-batches.json",workflow)

    def test_explicit_licensing(self):
        for url in ["http://creativecommons.org/licenses/by/3.0/us/","https://creativecommons.org/licenses/by/4.0","https://creativecommons.org/publicdomain/zero/1.0/"]:
            self.assertIsNotNone(catalog.license_from_url(url))
        for url in ["https://creativecommons.org/licenses/by-nc/4.0/","https://creativecommons.org/licenses/by-nd/4.0/",
                    "https://creativecommons.org/licenses/by-sa/4.0/","http://creativecommons.org/publicdomain/mark/1.0/",
                    "https://creativecommons.org.evil.test/licenses/by/4.0/",""]:
            self.assertIsNone(catalog.license_from_url(url))
    def test_inventory_does_not_drop_same_artist_or_long_track(self):
        rows=[{"track_id":str(i),"artist_id":"same","artist_name":"Artist","track_title":"Title",
               "track_duration":"42:00","license_url":"https://creativecommons.org/licenses/by/4.0/"} for i in range(5)]
        tracks=list(catalog.fma_candidates(rows))
        self.assertEqual(len(tracks),5)
        self.assertEqual(len({t["id"] for batch in catalog.build_batches(tracks,2) for t in batch}),5)
    def test_commons_checks_source_and_attribution(self):
        info={"url":"https://upload.wikimedia.org/file.ogg","mime":"application/ogg","size":1000,
              "extmetadata":{"LicenseUrl":{"value":"https://creativecommons.org/licenses/by/4.0/"},"Artist":{"value":"<b>Artist</b>"}}}
        page={"pageid":3,"title":"File:Example.ogg","imageinfo":[info]}
        self.assertEqual(catalog.commons_candidate(page)["artist"],"Artist")
        info["extmetadata"]["Artist"]["value"]="No machine-readable author provided"
        self.assertIsNone(catalog.commons_candidate(page))
        info["extmetadata"]=[]
        self.assertIsNone(catalog.commons_candidate(page))

if __name__=="__main__":unittest.main()
