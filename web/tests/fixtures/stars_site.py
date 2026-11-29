"""Write a synthetic map whose main results crowd (#881), with the engine's own code, for the
reader's browser tests of how they are drawn.

    python3 stars_site.py SITE

`SITE` (a copy of the toy's site) gets the map of a project `Crowd` of 4,000 declarations in
eight modules, with 80 main results, 60 of them packed in two modules as an audit's acceptance
theorems and the statements they prove are: each of 30 statements rests on one shared
definition, and each of 30 acceptance theorems on its statement. The other 20 are spread. Prints the main results' names as JSON. Nothing of a real project is in
it, and nothing is committed.
"""

import json
import sys
from pathlib import Path

from prooflens import atlas
from prooflens.schemas import validate
from prooflens.util import write_json

sys.path.insert(0, str(Path(__file__).parent))
from libraries_site import library, rec  # noqa: E402

PARTS = ["Acceptance", "PaperSpec", "Bounds", "Series", "Limits", "Order", "Algebra", "Sets"]


def main() -> None:
    site = Path(sys.argv[1])
    data = site / "data"
    index = json.loads((data / "index.json").read_text(encoding="utf-8"))
    recs = library("Crowd", PARTS[2:], 3880)
    shared = recs[0]["name"]
    specs = [f"Crowd.PaperSpec.spec{k}" for k in range(30)]
    thms = [f"Crowd.Acceptance.thm{k}" for k in range(30)]
    line = len(recs) + 1
    for k in range(30):
        recs.append(rec(specs[k], "Crowd.PaperSpec", line + k, [shared, shared]))
    for k in range(30):
        recs.append(rec(thms[k], "Crowd.Acceptance", line + 30 + k, [specs[k], specs[k]]))
    for k in range(60):
        recs.append(rec(f"Crowd.PaperSpec.aux{k}", "Crowd.PaperSpec", line + 60 + k,
                        [specs[k % 30], specs[k % 30]]))
    by_part = {p: [r["name"] for r in recs if r["module"] == f"Crowd.{p}"] for p in PARTS}
    mains = thms + specs + [n for p in PARTS[2:] for n in by_part[p][-4:]][:20]
    proj = index.get("project") or {}
    doc, text = atlas.document(
        recs, release=index["release"],
        project={"name": proj.get("name"), "commit": proj.get("commit"),
                 "dirty": proj.get("dirty"), "repository": proj.get("repository")},
        tool={"name": "machinechecked", "version": "0"},
        statements={r["name"]: "True" for r in recs},
        main=[{"basis": "saved", "names": [{"name": n} for n in mains], "by": "a test",
               "at": "2026-11-29T00:00:00Z"}])
    validate(doc, "atlas")
    write_json(data / "atlas.json", doc, indent=None)
    write_json(data / "atlas-text.json", text, indent=None)
    index["atlas"] = "data/atlas.json"
    for k in ("atlas_unavailable", "atlas_outside", "atlas_outside_unavailable", "atlas_changes"):
        index.pop(k, None)
    write_json(data / "index.json", index, indent=None)
    print(json.dumps({"main": mains, "n": len(doc["declarations"]["name"])}))


if __name__ == "__main__":
    main()
