#!/usr/bin/env python3
"""Copy the reference map tool's files into the package, at one commit of the reference.

    python3 scripts/vendor_atlas.py COMMIT

fetches `tools/atlas/AtlasProbe.lean`, `atlas.py`, `viewer.html` and `poster.cjs` of
cgarryZA/LevyStochCalc at the full commit hash COMMIT, writes them unchanged into
`engine/python/prooflens/data/atlas_ref/`, and records the commit and each file's size and
SHA-256 in `PIN.json` there. This is the only way those files change: they are never edited in
this repository (`docs/DEVELOPMENT.md`), and `tests/contracts/test_atlas_reference.py` fails
when a file's hash is not the recorded one.
"""

from __future__ import annotations

import hashlib
import json
import re
import sys
import urllib.request
from pathlib import Path

REPOSITORY = "cgarryZA/LevyStochCalc"
PATH = "tools/atlas"
FILES = ("AtlasProbe.lean", "atlas.py", "viewer.html", "poster.cjs")
DEST = Path(__file__).resolve().parents[1] / "engine" / "python" / "prooflens" / "data" / "atlas_ref"


def fetch(commit: str, name: str) -> bytes:
    url = f"https://raw.githubusercontent.com/{REPOSITORY}/{commit}/{PATH}/{name}"
    with urllib.request.urlopen(url, timeout=60) as r:
        return r.read()


def main(argv: list[str]) -> int:
    if len(argv) != 1 or not re.fullmatch(r"[0-9a-f]{40}", argv[0]):
        print("usage: vendor_atlas.py COMMIT (the reference's full commit hash)", file=sys.stderr)
        return 2
    commit = argv[0]
    got = {name: fetch(commit, name) for name in FILES}
    DEST.mkdir(parents=True, exist_ok=True)
    for name, data in got.items():
        (DEST / name).write_bytes(data)
    pin = {"repository": REPOSITORY, "path": PATH, "commit": commit,
           "files": {name: {"bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()}
                     for name, data in got.items()}}
    (DEST / "PIN.json").write_text(json.dumps(pin, indent=1) + "\n", encoding="utf-8")
    for name, e in pin["files"].items():
        print(f"{name}: {e['bytes']} bytes, {e['sha256']}")
    print(f"pinned {REPOSITORY} at {commit}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
