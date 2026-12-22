"""Authenticated gateway contract; real GPU smoke is in the separate workflow."""
import asyncio
import copy
import importlib.util
import io
import json
import math
import shutil
import struct
from pathlib import Path
import sys
import types
import unittest
import wave
import httpx
ROOT=Path(__file__).parent.parent
sys.path.insert(0,str(ROOT/"ace-service"))
# Local checks need not install the SDK; CI deployment uses the real pinned SDK.
SDK_PRESENT=importlib.util.find_spec("modal") is not None
if not SDK_PRESENT:
    class Stub:
        def __getattr__(self,name):return self
        def __call__(self,*args,**kwargs):
            if len(args)==1 and callable(args[0]) and not kwargs:return args[0]
            return self
        def __getitem__(self,key):return self
    class StubApp:
        def __init__(self,*args,**kwargs):pass
        def __getattr__(self,name):return lambda *args,**kwargs: lambda f:f
    dummy=types.ModuleType("modal");dummy.App=StubApp
    for name in ("Image","Volume","Dict"):setattr(dummy,name,Stub())
    for name in ("enter","exit","method","asgi_app"):setattr(dummy,name,lambda *a,**k:lambda f:f)
    sys.modules["modal"]=dummy
spec=importlib.util.spec_from_file_location("modal_app",ROOT/"ace-service/modal_app.py")
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)

SPEC={"model":m.MODEL,"prompt":"instrumental house","key_scale":"C Major","bpm":120,"duration":12,"creativity":.4,"seed":123}

class Workflow(unittest.TestCase):
    @unittest.skipUnless(SDK_PRESENT,"Modal SDK unavailable (stubbed local contracts)")
    def test_pinned_sdk_has_async_cancellation(self):
        # The deployment workflow installs modal==1.7.1 before running this
        # check; inspect the actual SDK without making any remote request.
        import inspect
        method=m.modal.FunctionCall.cancel
        self.assertTrue(callable(method.aio))
        self.assertIn("terminate_containers",inspect.signature(method).parameters)
    def test_gpu_smoke_and_deploy_require_manual_opt_in(self):
        workflow=(ROOT/".github/workflows/ace-modal.yml").read_text()
        self.assertIn("workflow_dispatch:",workflow)
        self.assertNotIn("\n  push:",workflow)
        self.assertIn("default: false",workflow)
        self.assertIn("if: inputs.deploy == true",workflow)

def wav():
    b=io.BytesIO()
    with wave.open(b,"wb") as w:w.setparams((2,2,22050,0,"NONE","not compressed"));w.writeframes(b"\0"*880)
    return b.getvalue()

class Store:
    def __init__(self):
        self.data={}
        async def get(k):return copy.deepcopy(self.data.get(k))
        async def put(k,v):self.data[k]=copy.deepcopy(v)
        self.get=types.SimpleNamespace(aio=get);self.put=types.SimpleNamespace(aio=put)

class Gateway(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.store=Store();self.calls=[];self.ready=False;self.clock=100000.0
        self.cancelled=[];self.polls=[];self.fail_cancel=False;self.advance_on_poll=0
        async def access(auth):return {"Bearer admin-a":"a","Bearer admin-b":"b"}.get(auth)
        async def spawn(spec,key,deadline):
            self.calls.append(key)
            await asyncio.sleep(0)
            return "call-"+str(len(self.calls))
        async def poll(call):
            self.polls.append(call);self.clock+=self.advance_on_poll
            if not self.ready:raise TimeoutError()
            return {"audio":wav(),"metrics":{"gpu":[{"usedMB":5000,"totalMB":48000,"utilization":1}],"gpuMeasuredAt":self.clock}}
        async def cancel(call):
            self.cancelled.append(call)
            if self.fail_cancel:raise RuntimeError("cancel request uncertain")
        self.client=httpx.AsyncClient(transport=httpx.ASGITransport(app=m.create_web(access,self.store,spawn,poll,cancel,lambda:self.clock)),base_url="http://test")
    async def asyncTearDown(self):await self.client.aclose()
    async def test_auth_validation_and_isolation(self):
        self.assertEqual((await self.client.post("/jobs",json=SPEC)).status_code,401)
        self.assertEqual((await self.client.post("/jobs",json={**SPEC,"model":"other"},headers={"Authorization":"Bearer admin-a"})).status_code,400)
        headers={"Authorization":"Bearer admin-a"}
        res=await self.client.post("/jobs",json=SPEC,headers=headers)
        self.assertEqual(res.status_code,202);key=res.json()["id"]
        self.assertEqual((await self.client.post("/jobs",json=SPEC,headers=headers)).json()["id"],key)
        self.assertEqual(len(self.calls),1)
        self.assertEqual((await self.client.get("/jobs/"+key,headers={"Authorization":"Bearer admin-b"})).status_code,404)
        self.assertEqual((await self.client.get("/jobs/"+key,headers=headers)).json()["state"],"running")
        self.ready=True
        self.assertEqual((await self.client.get("/jobs/"+key,headers=headers)).json()["state"],"ready")
        audio=await self.client.get("/jobs/"+key+"/audio",headers=headers)
        self.assertEqual(audio.content,wav())
        self.assertEqual((await self.client.get("/health",headers=headers)).json()["gpu"][0]["usedMB"],5000)
    async def test_expired_result_cannot_be_polled_or_turn_ready(self):
        h={"Authorization":"Bearer admin-a"}
        res=await self.client.post("/jobs",json={**SPEC,"ttl":5},headers=h)
        key=res.json()["id"]
        self.ready=True;self.clock+=6
        res=await self.client.get("/jobs/"+key,headers=h)
        self.assertEqual(res.json()["state"],"failed")
        self.assertEqual(self.polls,[])
        self.assertEqual(self.cancelled,["call-1"])
        self.assertEqual((await self.client.get("/jobs/"+key+"/audio",headers=h)).status_code,409)
        retry=await self.client.post("/jobs",json=SPEC,headers=h)
        self.assertNotEqual(retry.json()["id"],key)
        self.assertEqual(self.calls[0],self.calls[1],"cache key can be reused, attempt ID cannot")
        self.assertEqual((await self.client.get("/jobs/"+key,headers=h)).json()["state"],"failed")

    async def test_deadline_crossed_during_poll(self):
        h={"Authorization":"Bearer admin-a"}
        key=(await self.client.post("/jobs",json={**SPEC,"ttl":5},headers=h)).json()["id"]
        self.ready=True;self.advance_on_poll=6
        self.assertEqual((await self.client.get("/jobs/"+key,headers=h)).json()["state"],"failed")
        self.assertEqual(len(self.polls),1)
        self.assertEqual((await self.client.get("/jobs/"+key+"/audio",headers=h)).status_code,409)

    async def test_cancel_is_owned_idempotent_and_terminal(self):
        h={"Authorization":"Bearer admin-a"};other={"Authorization":"Bearer admin-b"}
        key=(await self.client.post("/jobs",json=SPEC,headers=h)).json()["id"]
        self.assertEqual((await self.client.post("/jobs/"+key+"/cancel",headers=other,json={})).status_code,404)
        self.assertEqual(self.cancelled,[])
        res=await self.client.post("/jobs/"+key+"/cancel",headers=h,json={})
        self.assertEqual(res.json(),{"state":"cancelled","error":"Annulé","cancelConfirmed":True})
        self.assertEqual((await self.client.post("/jobs/"+key+"/cancel",headers=h,json={})).json()["state"],"cancelled")
        self.assertEqual(self.cancelled,["call-1"])
        self.ready=True
        self.assertEqual((await self.client.get("/jobs/"+key,headers=h)).json()["state"],"cancelled")
        self.assertEqual(self.polls,[])
        self.assertEqual((await self.client.get("/health",headers=h)).json()["queue"],0)
        new=(await self.client.post("/jobs",json=SPEC,headers=h)).json()["id"]
        self.assertNotEqual(new,key)

    async def test_uncertain_cancel_reserves_slot_until_deadline(self):
        h={"Authorization":"Bearer admin-a"};self.fail_cancel=True
        keys=[]
        for seed in range(m.MAX_PENDING):
            keys.append((await self.client.post("/jobs",json={**SPEC,"seed":seed,"ttl":5},headers=h)).json()["id"])
        for key in keys:
            res=await self.client.post("/jobs/"+key+"/cancel",headers=h,json={})
            self.assertFalse(res.json()["cancelConfirmed"])
        self.assertEqual((await self.client.post("/jobs",json=SPEC,headers=h)).status_code,429)
        self.clock+=6
        self.assertEqual((await self.client.post("/jobs",json=SPEC,headers=h)).status_code,202)
        self.assertEqual(len(self.cancelled),m.MAX_PENDING*2)

    async def test_health_is_configured_not_live_and_metadata_expires(self):
        h={"Authorization":"Bearer admin-a"}
        initial=(await self.client.get("/health",headers=h)).json()
        self.assertTrue(initial["modelsAreConfigured"]);self.assertEqual(initial["status"],"configured")
        self.assertIsNone(initial["gpu"]);self.assertIsNone(initial["gpuMeasuredAt"])
        key=(await self.client.post("/jobs",json={**SPEC,"ttl":5},headers=h)).json()["id"]
        self.assertEqual((await self.client.get("/health",headers=h)).json()["queue"],1)
        self.ready=True
        self.assertEqual((await self.client.get("/jobs/"+key,headers=h)).json()["state"],"ready")
        self.clock+=6
        audio=await self.client.get("/jobs/"+key+"/audio",headers=h)
        self.assertEqual(audio.content,wav(),"result accepted within deadline remains available for retention")
        recent=(await self.client.get("/health",headers=h)).json()
        self.assertEqual(recent["status"],"recent");self.assertIsNotNone(recent["gpuMeasuredAt"])
        self.clock+=m.GPU_METRICS_TTL
        stale=(await self.client.get("/health",headers=h)).json()
        self.assertIsNone(stale["gpu"]);self.assertIsNone(stale["gpuMeasuredAt"])
        self.clock+=m.JOB_TTL
        self.assertEqual((await self.client.get("/jobs/"+key,headers=h)).status_code,404)
        self.assertEqual(self.store.data["user:a"]["jobs"],{})
        self.assertTrue(self.store.data["user:a"]["times"],"daily quota outlives job metadata")

    async def test_parallel_retries_do_not_exceed_quota_or_duplicate(self):
        h={"Authorization":"Bearer admin-a"}
        responses=await asyncio.gather(*[self.client.post("/jobs",json=SPEC,headers=h) for _ in range(8)])
        self.assertEqual(len({x.json()["id"] for x in responses}),1)
        self.assertEqual(len(self.calls),1)
        responses=await asyncio.gather(*[self.client.post("/jobs",json={**SPEC,"seed":i},headers=h) for i in range(8)])
        self.assertEqual(sum(r.status_code==202 for r in responses),m.MAX_PENDING-1)
        self.assertEqual(len(self.calls),m.MAX_PENDING)

    async def test_successful_cancellation_does_not_reset_hourly_daily_quota(self):
        h={"Authorization":"Bearer admin-a"}
        for n in range(m.MAX_DAILY):
            if n and n%m.MAX_HOURLY==0:
                res=await self.client.post("/jobs",json={**SPEC,"seed":900},headers=h)
                self.assertEqual(res.status_code,429)
                self.clock+=3601
            r=await self.client.post("/jobs",json={**SPEC,"seed":n},headers=h)
            self.assertEqual(r.status_code,202)
            await self.client.post("/jobs/"+r.json()["id"]+"/cancel",headers=h,json={})
        self.assertEqual((await self.client.post("/jobs",json=SPEC,headers=h)).status_code,429)
        self.clock+=86401
        self.assertEqual((await self.client.post("/jobs",json=SPEC,headers=h)).status_code,202)

    async def test_quota_and_cors(self):
        h={"Authorization":"Bearer admin-a"}
        for k in range(m.MAX_PENDING):
            self.assertEqual((await self.client.post("/jobs",json={**SPEC,"seed":k},headers=h)).status_code,202)
        self.assertEqual((await self.client.post("/jobs",json={**SPEC,"seed":900},headers=h)).status_code,429)
        self.assertEqual(len(self.calls),m.MAX_PENDING)
        self.assertEqual((await self.client.post("/jobs",content=b"x"*9000,headers=h)).status_code,413)
        self.assertEqual((await self.client.post("/jobs",json=SPEC,headers={**h,"Origin":"https://unrelated.example"})).status_code,401)
        cors=await self.client.options("/jobs",headers={"Origin":m.ORIGINS[0],"Access-Control-Request-Method":"POST","Access-Control-Request-Headers":"authorization,content-type"})
        self.assertEqual(cors.headers["access-control-allow-origin"],m.ORIGINS[0])

@unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"),"FFmpeg unavailable")
class AudioProbe(unittest.TestCase):
    def tone(self,silent=False,seconds=12):
        b=io.BytesIO()
        pattern=struct.pack("<2205h",*(0 if silent else int(6000*math.sin(2*math.pi*440*i/22050)) for i in range(2205)))
        with wave.open(b,"wb") as w:
            w.setparams((1,2,22050,0,"NONE","not compressed"))
            w.writeframes(pattern*(seconds*10))
        return b.getvalue()

    def test_probe_verifies_signal_and_duration(self):
        result=m.probe_audio(self.tone())
        self.assertTrue(-45<result["integratedLUFS"]<-3)
        self.assertTrue(-40<result["truePeakDBTP"]<=.5)
        with self.assertRaisesRegex(ValueError,"quality guard"):m.probe_audio(self.tone(True))
        with self.assertRaisesRegex(ValueError,"duration"):m.probe_audio(self.tone(seconds=2))

if __name__=="__main__":unittest.main()
