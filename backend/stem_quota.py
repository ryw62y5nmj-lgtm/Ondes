"""Server-only monthly reservation protocol. No user audio or credentials logged."""
import httpx

class QuotaUnavailable(Exception):
    pass

class QuotaReached(Exception):
    pass

def audio_ms_for_pcm(length: int) -> int:
    if length <= 0 or length % 4 or length > 30 * 44100 * 4:
        raise ValueError("Invalid stereo PCM length")
    return (length * 1000 + 44100 * 4 - 1) // (44100 * 4)

async def _rpc(client, url, headers, key, name, payload):
    if not key:
        raise QuotaUnavailable("Quota key not configured")
    try:
        r = await client.post(url.rstrip("/") + "/rest/v1/rpc/" + name,
                              headers={**headers, "x-ondes-quota-key": key},
                              json=payload)
        if r.status_code != 200:
            raise QuotaUnavailable("Quota service unavailable")
        return r.json()
    except (httpx.HTTPError, ValueError):
        raise QuotaUnavailable("Quota service unavailable") from None

async def quota_ready(client, url, publishable_key, key):
    if await _rpc(client, url, {"apikey": publishable_key}, key,
                  "stem_quota_ready_v4", {}) is not True:
        raise QuotaUnavailable("Quota credential unavailable")
    return True

async def reserve_quota(client, url, headers, key, audio_ms):
    if not isinstance(audio_ms, int) or isinstance(audio_ms, bool) or not 1 <= audio_ms <= 30000:
        raise ValueError("Invalid audio duration")
    result = await _rpc(client, url, headers, key, "reserve_stem_quota_v4",
                        {"p_audio_ms": audio_ms})
    if result == "quota":
        raise QuotaReached("Monthly stem quota reached")
    if result != "ok":
        raise QuotaUnavailable("Quota reservation unavailable")
