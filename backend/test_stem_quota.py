import asyncio
import json
import unittest
import httpx
from stem_quota import audio_ms_for_pcm, quota_ready, reserve_quota, QuotaReached, QuotaUnavailable

class StemQuotaTests(unittest.TestCase):
    def invoke(self, fn, status=200, result="ok", key="test-only"):
        seen=[]
        def handler(req):
            seen.append(req)
            return httpx.Response(status,json=result)
        async def run():
            async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
                if fn=="ready":
                    return await quota_ready(client,"https://example.test","public",key)
                return await reserve_quota(client,"https://example.test",{"apikey":"public","Authorization":"Bearer user"},key,30000)
        return run,seen
    def test_rounding_and_request_limit(self):
        self.assertEqual(audio_ms_for_pcm(4),1)
        self.assertEqual(audio_ms_for_pcm(30*44100*4),30000)
        for n in (0,5,30*44100*4+4):
            with self.assertRaises(ValueError):audio_ms_for_pcm(n)
    def test_reservation_sends_scoped_key_and_duration(self):
        run,seen=self.invoke("reserve")
        asyncio.run(run())
        self.assertEqual(seen[0].headers["X-Ondes-Quota-Key"],"test-only")
        self.assertEqual(seen[0].headers["Authorization"],"Bearer user")
        self.assertEqual(json.loads(seen[0].content),{"p_audio_ms":30000})
    def test_quota_and_denial(self):
        for result,exc in (("quota",QuotaReached),("denied",QuotaUnavailable),(False,QuotaUnavailable)):
            run,_=self.invoke("reserve",result=result)
            with self.assertRaises(exc):asyncio.run(run())
    def test_service_unavailable_and_missing_secret(self):
        for status,key in ((503,"test-only"),(200,None)):
            run,_=self.invoke("reserve",status=status,key=key)
            with self.assertRaises(QuotaUnavailable):asyncio.run(run())
    def test_health_checks_real_secret(self):
        run,_=self.invoke("ready",result=True)
        self.assertTrue(asyncio.run(run()))
        run,_=self.invoke("ready",result=False)
        with self.assertRaises(QuotaUnavailable):asyncio.run(run())


# Test the production ASGI ingress without importing Modal SDK or running GPU.
class IngressTests(unittest.TestCase):
    def setUp(self):
        import importlib.util
        import os
        import sys
        import types
        from unittest.mock import patch
        class Image:
            def __getattr__(self, _):return lambda *args,**kwargs:self
        class Decorators:
            def cls(self,**kwargs):return lambda x:x
        fake=types.SimpleNamespace(App=lambda _:Decorators(),Image=types.SimpleNamespace(debian_slim=lambda **kw:Image()),
                                   Secret=types.SimpleNamespace(from_name=lambda s:s),
                                   enter=lambda:lambda x:x,method=lambda:lambda x:x,asgi_app=lambda:lambda x:x)
        spec=importlib.util.spec_from_file_location("stems_modal_test",os.path.join(os.path.dirname(__file__),"stems_modal.py"))
        self.module=importlib.util.module_from_spec(spec)
        with patch.dict(sys.modules,{"modal":fake}):spec.loader.exec_module(self.module)
        self.calls=[]
        class Remote:
            async def aio(inner,raw,fmt,qual):
                self.calls.append(len(raw));return b"OND1"
        self.module.Demucs=lambda:types.SimpleNamespace(separate=types.SimpleNamespace(remote=Remote()))
        self.env=patch.dict(os.environ,{"SUPABASE_URL":"https://example.test","SUPABASE_PUBLISHABLE_KEY":"public","ONDES_STEM_QUOTA_KEY":"test-only"})
        self.env.start();self.addCleanup(self.env.stop)
    def test_quota_blocks_gpu_and_success_forwards_once(self):
        from fastapi.testclient import TestClient
        from unittest.mock import patch
        original=httpx.AsyncClient
        state={"quota":"quota"}
        def handler(req):
            if req.url.path.endswith("/user"):return httpx.Response(200,json={"id":"user"})
            if req.url.path.endswith("/my_access"):return httpx.Response(200,json={"active":True})
            if req.url.path.endswith("/stem_quota_ready_v4"):return httpx.Response(200,json=True)
            return httpx.Response(200,json=state["quota"])
        client=TestClient(self.module.Stems().api())
        with patch("httpx.AsyncClient",side_effect=lambda **kw:original(transport=httpx.MockTransport(handler),**kw)):
            self.assertEqual(client.get("/").json()["monthly_quota"],"active")
            self.assertEqual(client.post("/separate",content=b"\0"*4).status_code,401)
            headers={"Authorization":"Bearer user"}
            r=client.post("/separate",headers=headers,content=b"\0"*4)
            self.assertEqual(r.status_code,429)
            self.assertIn("Quota mensuel",r.json()["error"])
            self.assertEqual(self.calls,[])
            state["quota"]="denied"
            self.assertEqual(client.post("/separate",headers=headers,content=b"\0"*4).status_code,503)
            self.assertEqual(self.calls,[])
            state["quota"]="ok"
            self.assertEqual(client.post("/separate",headers=headers,content=b"\0"*4).content,b"OND1")
            self.assertEqual(self.calls,[4])

if __name__=="__main__":unittest.main()
