#!/usr/bin/env bash
# Run only on a manually authorised standard Linux runner. Keep diagnostics
# outside the temporary audio directory so even a failed batch has evidence.
set -euo pipefail

batch=${1:?batch ID required}
mode=${2:-train}
[[ "$batch" =~ ^[0-9]{3}$ && ( "$mode" == pilot || "$mode" == train ) ]] || {
  echo "Invalid batch or mode" >&2; exit 2;
}
: "${RUNNER_TEMP:?RUNNER_TEMP is required}"
inventory="inventory/batch-$batch.json"
audio="$RUNNER_TEMP/catalog"
verification="$RUNNER_TEMP/catalog-validation"
mkdir -p batch-results
stage=initialization

finish() {
  local rc=$?
  # Preserve real prepare output even if preparation or the browser failed.
  if [[ -f "$audio/manifest.json" ]]; then
    cp "$audio/manifest.json" batch-results/attribution.json || true
  fi
  # The batch may produce a statistical candidate; only the full aggregate
  # can produce the reviewable model source. Preserve model.json instead.
  rm -f batch-results/fma-model.js
  python - "$batch" "$mode" "$stage" "$rc" <<'PY'
import json,sys
batch,mode,stage,rc=sys.argv[1:]
with open("batch-results/run-status.json","w",encoding="utf-8") as f:
    json.dump({"batch":batch,"mode":mode,"stage":stage,"exitCode":int(rc)},f,indent=2)
PY
  exit "$rc"
}
trap finish EXIT

# Inventory is already pinned for this campaign. Record all tracks as
# unprocessed until a real preparation manifest replaces this placeholder.
python - "$inventory" <<'PY'
import json,sys
with open(sys.argv[1],encoding="utf-8") as f: tracks=json.load(f)
with open("batch-results/attribution.json","w",encoding="utf-8") as f:
    json.dump({"dataset":"catalogues","planned":len(tracks),"tracks":[],
               "skipped":[{"id":t["id"],"reason":"Preparation did not finish"} for t in tracks]},f)
PY

stage=audio_tools
sudo apt-get update -qq
sudo apt-get install -y -qq ffmpeg
ffmpeg -version
ffprobe -version
google-chrome --version

stage=preparation
python scripts/prepare-catalog-batch.py --batch "$inventory" --output "$audio"
cp "$audio/manifest.json" batch-results/attribution.json
python -c "import json; d=json.load(open('batch-results/attribution.json')); assert d['tracks'], 'No audio prepared; inspect exclusions'"

stage=render
node scripts/train-fma.mjs "$audio" batch-results
stage=evidence
# Run exactly the same evidence validator as the final aggregator. A
# green subprocess or a manifest alone is not proof of audio measurements.
node scripts/aggregate-catalog.mjs inventory "$verification" batch-results
python - "$verification/report.json" "$mode" <<'PY'
import json,sys
with open(sys.argv[1],encoding="utf-8") as f: d=json.load(f)
assert d["usablePairs"] > 0 and d["analyzed"] > 0, "No actual transition measurements"
if sys.argv[2]=="pilot":
    assert d["passingPairs"] > 0, "Pilot: no rendered transition passed audio verification"
    with open("batch-results/campaign.json",encoding="utf-8") as f: campaign=json.load(f)
    assert campaign.get("timedOut") is False, "Pilot: rendering budget elapsed before campaign completion"
PY
stage=complete
