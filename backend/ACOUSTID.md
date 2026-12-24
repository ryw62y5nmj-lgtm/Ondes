# AcoustID

Register an application at https://acoustid.org/new-application and configure its client key as the server environment variable `ACOUSTID_API_KEY`. Never commit the key or expose it in the browser. Install fpcalc (Chromaprint). Configure SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY for the authenticated audio endpoint.

POST `/api/v2/audio` with a valid Supabase bearer token, raw audio body and audio MIME type. The endpoint returns analysis and metadata; metadata.status may be matched, ambiguous, unmatched, not_configured, lookup_failed or unavailable. Audio is held in a temporary file and removed after processing. External lookup sends fingerprint and duration, not raw audio, to AcoustID. Verify with a known recording before enabling automatic identification in the UI.
