"""Authenticated gateway contract; real GPU smoke is in the separate workflow."""
import asyncio
import importlib.util
import io
import json
from pathlib import Path
import sys
import types
import unittest
import wave
import httpx
ROOT=Path(__file__).parent.parent
sys.path.insert(0,str(ROOT/"ace-service"))
# Local checks need not install the SDK; CI deployment uses the real pinned SDK.
if importlib.util.find_spec("modal") is None:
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
        async def get(k):return self.data.get(k)
        async def put(k,v):self.data[k]=v
        self.get=types.SimpleNamespace(aio=get);self.put=types.SimpleNamespace(aio=put)

class Gateway(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.store=Store();self.calls=[];self.ready=False
        async def access(auth):return {"Bearer admin-a":"a","Bearer admin-b":"b"}.get(auth)
        async def spawn(spec,key,deadline):self.calls.append(key);return "call-"+key
        async def poll(call):
            if not self.ready:raise TimeoutError()
            return {"audio":wav(),"metrics":{"gpu":[{"usedMB":5000,"totalMB":48000,"utilization":1}]}}
        self.client=httpx.AsyncClient(transport=httpx.ASGITransport(app=m.create_web(access,self.store,spawn,poll)),base_url="http://test")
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
    async def test_quota_and_cors(self):
        h={"Authorization":"Bearer admin-a"}
        for k in range(m.MAX_PENDING):
            self.assertEqual((await self.client.post("/jobs",json={**SPEC,"seed":k},headers=h)).status_code,202)
        self.assertEqual((await self.client.post("/jobs",json={**SPEC,"seed":900},headers=h)).status_code,429)
        self.assertEqual(len(self.calls),m.MAX_PENDING)
        self.assertEqual((await self.client.post("/jobs",content=b"x"*9000,headers=h)).status_code,413)
        cors=await self.client.options("/jobs",headers={"Origin":m.ORIGINS[0],"Access-Control-Request-Method":"POST","Access-Control-Request-Headers":"authorization,content-type"})
        self.assertEqual(cors.headers["access-control-allow-origin"],m.ORIGINS[0])

if __name__=="__main__":unittest.main()
