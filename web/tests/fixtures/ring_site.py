"""Write a synthetic map with an outer ring of a few thousand declarations, with the engine's own
code, for the reader's browser tests of how the ring is drawn and named at scale (#848).

    python3 ring_site.py SITE

`SITE` (a copy of the toy's site) gets the map of a project `Wide` of 600 declarations and the
outside part of its map (`data/atlas-outside.json`, with the ring, no neighbours): 3,000
declarations outside it, of five libraries, one of them nine tenths of the ring and in six
top-level modules, the others small, one of them in two. Prints the part as JSON. Nothing of a
real project is in it, and nothing is committed.
"""

import json
import sys
from pathlib import Path

from prooflens import atlas_outside as ao
from prooflens.schemas import validate
from prooflens.util import write_json

sys.path.insert(0, str(Path(__file__).parent))
from libraries_site import library, write_map  # noqa: E402

SMALL = [("Tiny", ["Tiny.A"], 40), ("Little", ["Little.A", "Little.B"], 90),
         ("Short", ["Short.A"], 70), ("Slight", ["Slight.A"], 100)]


def outside_names() -> list[tuple[str, str]]:
    """(name, module) of every outside declaration: `Vast` first, then the small libraries."""
    out = [(f"Vast.M{k % 6}.x{k}", f"Vast.M{k % 6}") for k in range(2700)]
    for lib, mods, n in SMALL:
        out += [(f"{mods[k % len(mods)]}.y{k}", mods[k % len(mods)]) for k in range(n)]
    return out


def main() -> None:
    site = Path(sys.argv[1])
    data = site / "data"
    index = json.loads((data / "index.json").read_text(encoding="utf-8"))
    proj = index.get("project") or {}
    own = library("Wide", ["Analysis", "Algebra", "Topology", "Measure"], 600)
    ext = outside_names()
    outside = [{"name": r["name"], "module": r["module"],
                "outside": [[ext[(k * 5 + e) % len(ext)][0], "theorem", ext[(k * 5 + e) % len(ext)][1], e == 0]
                            for e in range(5)]} for k, r in enumerate(own)]
    doc, g = write_map(site, own, index["release"],
                       {"name": proj.get("name"), "commit": proj.get("commit"),
                        "dirty": proj.get("dirty"), "repository": proj.get("repository")})
    part = ao.document(outside, g.find, g.n, doc, neighbours=[], ring=True)
    validate(part, "atlas-outside")
    write_json(data / "atlas-outside.json", part, indent=None)
    doc["outside"] = "data/atlas-outside.json"
    write_json(data / "atlas.json", doc, indent=None)
    index["atlas"] = "data/atlas.json"
    index["atlas_outside"] = "data/atlas-outside.json"
    for k in ("atlas_unavailable", "atlas_outside_unavailable", "atlas_changes"):
        index.pop(k, None)
    write_json(data / "index.json", index, indent=None)
    print(json.dumps(part))


if __name__ == "__main__":
    main()
