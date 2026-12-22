import importlib.util
import json
from pathlib import Path
import tempfile
import threading
import time
import unittest
BASE=Path(__file__).parent.parent
def module(name):
    s=importlib.util.spec_from_file_location(name,BASE/"ace-service"/(name+".py"))
    m=importlib.util.module_from_spec(s);s.loader.exec_module(m);return m
server=module("server");profiles=module("profiles")
SPEC={"model":"acestep-v15-xl-turbo","prompt":"instrumental house","key_scale":"C Major","bpm":120,"duration":12,"creativity":.4,"seed":123}
class Upstream(server.Upstream):
    def __init__(self):self.calls=[];self.actual=SPEC["model"];self.file="/v1/audio?path=output.wav"
    def request(self,path,body=None,audio=False):
        self.calls.append((path,body,audio))
        if path=="/v1/models":return {"models":[{"name":SPEC["model"]}]}
        if path=="/release_task":return {"task_id":"task"}
        if path=="/query_result":return [{"task_id":"task","status":1,"result":json.dumps([{"file":self.file,"dit_model":self.actual}])}]
        if audio:return b"RIFF"+b"0000WAVE"+b"audio"
        raise AssertionError(path)
class Tests(unittest.TestCase):
    def test_api_contract(self):
        u=Upstream();data=u.generate(SPEC,time.monotonic()+10)
        self.assertTrue(data.startswith(b"RIFF"))
        body=u.calls[1][1]
        self.assertEqual(body["model"],SPEC["model"]);self.assertEqual(body["lyrics"],"[Instrumental]")
        self.assertEqual(body["audio_format"],"wav");self.assertEqual(body["inference_steps"],8)
        self.assertEqual(body["seed"],123);self.assertEqual(body["batch_size"],1)
        self.assertEqual(u.calls[2][1],{"task_id_list":["task"]})
    def test_unverified_model_and_url_fail_closed(self):
        u=Upstream();u.actual="wrong"
        with self.assertRaises(RuntimeError):u.generate(SPEC,time.monotonic()+10)
        u.actual=SPEC["model"];u.file="https://attacker.example/v1/audio?path=secret"
        with self.assertRaises(ValueError):u.generate(SPEC,time.monotonic()+10)
    def test_dedup_and_cache(self):
        with tempfile.TemporaryDirectory(dir=BASE) as td:
            u=Upstream();b=server.Bridge(u,td)
            key=b.submit(SPEC);b.pending.join()
            self.assertEqual(b.state(key)["state"],"ready")
            count=len(u.calls);self.assertEqual(b.submit(SPEC),key);self.assertEqual(len(u.calls),count)
            self.assertTrue((Path(td)/(key+".wav")).is_file())
            with self.assertRaises(ValueError):b.submit({**SPEC,"model":"untrusted"})
            with self.assertRaises(ValueError):b.submit({**SPEC,"bpm":float("nan")})
    def test_cancelled_and_resubmitted_attempts_are_isolated(self):
        class Blocking(Upstream):
            def __init__(self):
                super().__init__();self.started=threading.Event();self.release=threading.Event();self.seeds=[]
            def generate(self,spec,deadline):
                self.seeds.append(spec["seed"])
                if spec["seed"]==123:
                    self.started.set()
                    if not self.release.wait(3):raise RuntimeError("test timed out")
                return super().generate(spec,deadline)
        with tempfile.TemporaryDirectory(dir=BASE) as td:
            u=Blocking();b=server.Bridge(u,td)
            running=b.submit(SPEC);self.assertTrue(u.started.wait(2))
            queued=b.submit({**SPEC,"seed":456})
            self.assertEqual(b.cancel(queued)["state"],"cancelled")
            self.assertEqual(b.submit({**SPEC,"seed":456}),queued)
            self.assertEqual(b.cancel(running)["state"],"cancelled")
            u.release.set();b.pending.join()
            self.assertEqual(u.seeds,[123,456])
            self.assertEqual(b.state(running)["state"],"cancelled")
            self.assertFalse((Path(td)/(running+".wav")).exists())
            self.assertEqual(b.state(queued)["state"],"ready")
    def test_known_terminal_deadline_does_not_suspend_queue(self):
        u=Upstream()
        with self.assertRaises(server.GenerationExpired):u.generate(SPEC,time.monotonic()-1)

    def test_authorized_dataset_only(self):
        self.assertTrue(profiles.allowed({"artist":"A","title":"T","licenseUrl":"https://creativecommons.org/licenses/by/4.0/"}))
        self.assertFalse(profiles.allowed({"artist":"A","title":"T","licenseUrl":"https://creativecommons.org/licenses/by-nc/4.0/"}))
        self.assertFalse(profiles.allowed({"artist":"A","title":"T","licenseUrl":"https://creativecommons.org.evil/licenses/by/4.0"}))
        self.assertFalse(profiles.allowed({"title":"T","licenseUrl":"https://creativecommons.org/licenses/by/4.0/"}))
if __name__=="__main__":unittest.main()
