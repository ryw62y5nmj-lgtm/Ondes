"""Subset FMA without downloading entire archives. Python 3 standard library."""
import argparse
import csv
import hashlib
import io
import json
from pathlib import Path
import random
import re
import urllib.request
import zipfile

BASE = "https://os.unil.cloud.switch.ch/fma/"
# Exact historical license labels; no substring matching (NC/ND/SA excluded).
LICENSES = {
    "creative commons attribution": "CC-BY",
    "creative commons attribution 3.0": "CC-BY-3.0",
    "creative commons attribution 4.0": "CC-BY-4.0",
    "cc0": "CC0",
    "cc0 1.0 universal": "CC0",
    "public domain": "Public Domain",
}

class RangeFile(io.RawIOBase):
    """Seekable read-only HTTP file, with a bounded read-ahead cache."""
    def __init__(self, url):
        self.url = url
        self.pos = 0
        self.cached = b""
        self.offset = 0
        self.etag = None
        self.size = None
        self.downloaded = 0
        self._get(0, 0)

    def _get(self, start, end):
        headers = {"Range": f"bytes={start}-{end}", "Accept-Encoding": "identity"}
        if self.etag:
            headers["If-Match"] = self.etag
        with urllib.request.urlopen(urllib.request.Request(self.url, headers=headers), timeout=60) as response:
            m = re.fullmatch(r"bytes (\d+)-(\d+)/(\d+)", response.headers.get("Content-Range", ""))
            if response.status != 206 or not m or (int(m[1]), int(m[2])) != (start, end):
                raise OSError("Archive does not honor exact HTTP ranges; use local ZIP")
            total = int(m[3])
            if self.size is not None and total != self.size:
                raise OSError("Archive changed during download")
            self.size = total
            etag = response.headers.get("ETag")
            if self.etag and etag != self.etag:
                raise OSError("Archive changed during download")
            self.etag = etag
            data = response.read(end-start+2)
            if len(data) != end-start+1:
                raise OSError("Incomplete archive range")
            self.downloaded += len(data)
            return data

    def prefetch_member(self, entry):
        # A ZIP text reader usually requests 8 KiB at a time. Fetch the
        # compressed member once so it can be streamed locally.
        start = entry.header_offset
        end = min(self.size-1, start+entry.compress_size+128*1024)
        if end-start+1 <= 128*1024*1024:
            self.offset = start
            self.cached = self._get(start,end)

    def seekable(self): return True
    def readable(self): return True
    def tell(self): return self.pos

    def seek(self, offset, whence=0):
        pos = offset if whence == 0 else self.pos + offset if whence == 1 else self.size + offset
        if pos < 0:
            raise OSError("Negative seek")
        self.pos = pos
        return pos

    def read(self, n=-1):
        n = self.size-self.pos if n < 0 else min(n, self.size-self.pos)
        if n <= 0: return b""
        if n > 128*1024*1024: raise OSError("Archive read exceeds 128 MiB")
        if not (self.offset <= self.pos and self.pos+n <= self.offset+len(self.cached)):
            self.offset = self.pos
            self.cached = self._get(self.pos, min(self.size, self.pos+max(n, 256*1024))-1)
        start = self.pos-self.offset
        self.pos += n
        return self.cached[start:start+n]

def eligible_tracks(stream, seed):
    rows = csv.reader(stream)
    groups, names = next(rows), next(rows)
    columns = {key: i for i, key in enumerate(zip(groups, names))}
    def field(row, group, name):
        return row[columns[group, name]].strip()
    candidates = []
    for row in rows:
        try:
            if not row[0].isdigit(): continue
            license_label = field(row, "track", "license")
            license_id = LICENSES.get(license_label.lower())
            duration = int(field(row, "track", "duration"))
            artist = field(row, "artist", "id")
            genre = field(row, "track", "genre_top")
            title = field(row, "track", "title")
            artist_name = field(row, "artist", "name")
            if not license_id or not artist or not artist_name or not title or not genre or not 65 <= duration <= 240:
                continue
            candidates.append({"id": row[0].zfill(6), "artistId": artist, "artist": artist_name,
                "title": title, "genre": genre, "license": license_id, "licenseLabel": license_label,
                "duration": duration,
                "source": field(row,"track","url") if ("track","url") in columns else "https://github.com/mdeff/fma"})
        except (ValueError, IndexError):
            continue
    rng = random.Random(seed)
    rng.shuffle(candidates)
    by_genre = {}
    for track in candidates:
        by_genre.setdefault(track["genre"], []).append(track)
    # Round-robin genres, one artist per pilot, no duplicated title/artist.
    seen = set()
    while any(by_genre.values()):
        for genre in sorted(by_genre):
            while by_genre[genre]:
                t = by_genre[genre].pop()
                if t["artistId"] not in seen:
                    seen.add(t["artistId"])
                    yield t
                    break

def prepare(args):
    out = Path(args.output)
    out.mkdir(parents=True, exist_ok=True)
    print("Reading metadata archive", flush=True)
    metadata_src = args.metadata or RangeFile(BASE+"fma_metadata.zip")
    with zipfile.ZipFile(metadata_src) as metadata:
        entry = metadata.getinfo("fma_metadata/tracks.csv")
        if isinstance(metadata_src, RangeFile):
            metadata_src.prefetch_member(entry)
        with metadata.open(entry) as data:
            tracks = list(eligible_tracks(io.TextIOWrapper(data, encoding="utf-8-sig"), args.seed))
    print(f"Eligible artists: {len(tracks)}; reading full archive index", flush=True)
    if len(tracks)<args.count: raise RuntimeError("Not enough licensed tracks in metadata")
    audio_src = args.audio or RangeFile(BASE+"fma_full.zip")
    selected = []
    used_hashes = set()
    with zipfile.ZipFile(audio_src) as audio:
        for t in tracks:
            if len(selected) >= args.count: break
            name = f"fma_full/{t['id'][:3]}/{t['id']}.mp3"
            try:
                entry = audio.getinfo(name)
            except KeyError:
                continue
            if entry.file_size > 16*1024*1024 or entry.file_size < 4096: continue
            try:
                if isinstance(audio_src, RangeFile):
                    audio_src.prefetch_member(entry)
                raw = audio.read(entry)  # zipfile verifies CRC
            except (zipfile.BadZipFile, RuntimeError) as error:
                print(f"Skipped {t['id']}: {error}")
                continue
            digest = hashlib.sha256(raw).hexdigest()
            if digest in used_hashes: continue
            used_hashes.add(digest)
            (out / (t["id"]+".mp3")).write_bytes(raw)
            selected.append({**t, "sha256": digest})
            print(f"{len(selected)}/{args.count} | {t['id']} | {t['license']} | {t['genre']}", flush=True)
    if len(selected) < args.count:
        raise RuntimeError(f"Only {len(selected)} eligible tracks selected")
    manifest = {"dataset":"FMA release 2017", "seed":args.seed, "tracks":selected,
                "source":"https://github.com/mdeff/fma", "licensePolicy":"CC0/Public Domain/CC BY only; original metadata retained"}
    (out/"manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2)+"\n", encoding="utf-8")
    print(f"Prepared {len(selected)} tracks: {out}")

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", required=True)
    parser.add_argument("--count", type=int, default=24)
    parser.add_argument("--seed", type=int, default=20261222)
    parser.add_argument("--metadata", help="Local fma_metadata.zip (optional)")
    parser.add_argument("--audio", help="Local fma_full.zip (optional)")
    args = parser.parse_args()
    if not 4 <= args.count <= 5000: parser.error("count must be 4–5000")
    prepare(args)
