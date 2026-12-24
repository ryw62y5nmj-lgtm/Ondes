from fastapi.testclient import TestClient
from main import app,user
client=TestClient(app)
def test_health():
    assert client.get("/api/v2/health").json()["status"]=="ok"
def test_auth_required():
    assert client.post("/api/v2/automix",json={}).status_code in (401,403)
def test_advice():
    app.dependency_overrides[user]=lambda:{"id":"test"}
    try:
        p={"outgoing":{"bpm":120,"energy":0.5},"incoming":{"bpm":60,"energy":0.5}}
        r=client.post("/api/v2/automix",json=p)
        assert r.status_code==200
        assert r.json()["tempo_ratio"]==1
        assert client.post("/api/v2/grandmix",json=p).json()["render"]=="local"
        p["incoming"]["bpm"]=0
        assert client.post("/api/v2/automix",json=p).status_code==422
    finally:
        app.dependency_overrides.clear()
