"""Write a map in parts into a site, with the engine's own writer, for the reader's browser tests.

    python3 split_site.py SITE N USES CHUNK SEED

(CHUNK 0 writes the single form instead, as the engine does for a small project.)

A synthetic project of N declarations, each using up to USES earlier ones, chosen by a seeded
generator, in a few invented directories and files: the engine makes its atlas document
(`atlas.document`), splits it into chunks of CHUNK (`atlas.split`), checks both against their
schemas, and writes them into SITE's data, naming the map in its `index.json` with the site's
own release and project. Nothing of a real project is in it, and nothing is committed: the
tests make it when they run. It prints the time and the peak memory it took.
"""

import json
import random
import resource
import sys
import time
from pathlib import Path

from prooflens import atlas
from prooflens.schemas import validate
from prooflens.util import write_json


def records(n: int, per: int, seed: int) -> tuple[list[dict], dict[str, str]]:
    rnd = random.Random(seed)
    mods = [f"Big.Dir{d}.File{w}Part{k}" for d in range(8) for w in "ABCDEFG" for k in range(4)]
    recs, statements = [], {}
    for i in range(n):
        m = mods[i * len(mods) // n]
        name = f"{m}.d{i}"
        uses = sorted({recs[rnd.randrange(i)]["name"] for _ in range(min(i, per))}) if i else []
        recs.append({"name": name, "kind": "theorem" if i % 3 else "def", "module": m,
                     "range": {"line": 3 * i + 1, "end_line": 3 * i + 3}, "user_facing": True,
                     "statement_uses": uses[:1], "value_uses": uses[1:],
                     "doc": f"Synthetic declaration {i}.", "statement_external": i % 4,
                     "value_external": i % 3})
        statements[name] = f"d{i} (n : Nat) : n ≤ n + {i}"
    return recs, statements


def main() -> None:
    site, n, per, chunk, seed = Path(sys.argv[1]), *map(int, sys.argv[2:6])
    t = time.time()
    data = site / "data"
    index = json.loads((data / "index.json").read_text(encoding="utf-8"))
    proj = index.get("project") or {}
    recs, statements = records(n, per, seed)
    doc, text = atlas.document(
        recs, release=index["release"],
        project={"name": proj.get("name"), "commit": proj.get("commit"),
                 "dirty": proj.get("dirty"), "repository": proj.get("repository")},
        tool={"name": "machinechecked", "version": "0"}, statements=statements)
    first, text_index, parts = atlas.split(doc, text, chunk) if chunk else (doc, text, {})
    validate(first, "atlas")
    validate(text_index, "atlas-text")
    for path, part in parts.items():
        write_json(site / path, part, indent=None)
    write_json(data / "atlas.json", first, indent=None)
    write_json(data / "atlas-text.json", text_index, indent=None)
    index["atlas"] = "data/atlas.json"
    index.pop("atlas_unavailable", None)
    write_json(data / "index.json", index, indent=None)
    print(json.dumps({"declarations": n, "dependencies": doc["counts"]["dependencies"],
                      "seconds": round(time.time() - t, 1),
                      "peak_MB": round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1e3)}))


if __name__ == "__main__":
    main()
