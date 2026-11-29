"""Write two synthetic libraries' maps, with the engine's own code, for the reader's browser tests
of maps shown side by side (#849) and of the outer ring (#848).

    python3 libraries_site.py SITE NEIGHBOUR_SITE NEIGHBOUR_ADDRESS CORE_SITE CORE_ADDRESS

`NEIGHBOUR_SITE` gets the map of a library `ToyBase` (`data/atlas.json`, `data/atlas-text.json`
and an index), as its own site would publish it. `SITE` (a copy of the toy's site) gets the map
of a project `Own` that builds on it, and the outside part of its map
(`data/atlas-outside.json`, `atlas.document` then `atlas_outside.document`) naming `ToyBase`
as a neighbour published at `NEIGHBOUR_ADDRESS`, with the ring of the libraries that are not
neighbours (`Dep`, and Lean's core). One of the names `Own` uses of `ToyBase` is not on
`ToyBase`'s map, as when the two maps are of different revisions. `ToyBase` builds in turn on a
library `ToyCore` (at `CORE_SITE`, published at `CORE_ADDRESS`): `ToyBase`'s map names its own
outside part (`outside`), which names `ToyCore` as its neighbour. Prints what the tests need
as JSON. Nothing of a real project is in it, and nothing is committed.
"""

import json
import sys
from pathlib import Path

from prooflens import atlas
from prooflens import atlas_changes as ac
from prooflens import atlas_outside as ao
from prooflens.schemas import validate
from prooflens.util import write_json


def rec(name, module, line, uses=()):
    return {"name": name, "kind": "theorem" if line % 3 else "def", "module": module,
            "range": {"line": line, "end_line": line + 1}, "user_facing": True,
            "statement_uses": list(uses[:1]), "value_uses": list(uses[1:]),
            "doc": f"Synthetic declaration {name.rsplit('.', 1)[-1]}.",
            "statement_external": 0, "value_external": 0}


def library(root: str, parts: list[str], n: int):
    """`n` declarations in `root`'s modules `parts`, each using up to two earlier ones."""
    names = [f"{root}.{parts[k % len(parts)]}.d{k}" for k in range(n)]
    return [rec(names[k], f"{root}.{parts[k % len(parts)]}", k + 1,
                [names[j] for j in sorted({k // 2, k // 3}) if j < k]) for k in range(n)]


def write_map(site: Path, recs, release: str, project: dict) -> tuple[dict, atlas.Graph]:
    g = atlas.Graph(recs)
    statements = {r["name"]: f"{r['name'].rsplit('.', 1)[-1]} : True" for r in recs}
    doc, text = atlas.document(recs, release=release, project=project,
                               tool={"name": "machinechecked", "version": "0"},
                               statements=statements, graph=g)
    validate(doc, "atlas")
    write_json(site / "data" / "atlas.json", doc, indent=None)
    write_json(site / "data" / "atlas-text.json", text, indent=None)
    return doc, g


def main() -> None:
    site, nsite, address, csite, caddress = Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3], Path(sys.argv[4]), sys.argv[5]
    # The neighbour's neighbour, as its own site publishes it.
    core_recs = library("ToyCore", ["Logic", "Nat"], 14)
    (csite / "data").mkdir(parents=True, exist_ok=True)
    core_project = {"name": "toycore", "commit": "a" * 40, "dirty": False, "repository": "example/toycore"}
    core_doc, _ = write_map(csite, core_recs, "r-toycore-0001", core_project)
    # The neighbour, as its own site publishes it, with what it uses of `ToyCore`.
    base_recs = library("ToyBase", ["Order", "Algebra", "Sets"], 36)
    (nsite / "data").mkdir(parents=True, exist_ok=True)
    base_project = {"name": "toybase", "commit": "b" * 40, "dirty": False, "repository": "example/toybase"}
    base_doc, gb = write_map(nsite, base_recs, "r-toybase-0001", base_project)
    core_names = [r["name"] for r in core_recs]
    base_out = [{"name": r["name"], "module": r["module"],
                 "outside": [[core_names[(k * 3) % len(core_names)], "theorem", core_names[(k * 3) % len(core_names)].rsplit(".", 1)[0], k % 2 == 0]] if k % 3 == 0 else []}
                for k, r in enumerate(base_recs)]
    base_part = ao.document(base_out, gb.find, gb.n, base_doc, neighbours=[
        {"library": "ToyCore", "atlas": caddress, "package": "toycore", "url": "https://example.org/toycore.git", "commit": core_project["commit"]}])
    validate(base_part, "atlas-outside")
    write_json(nsite / "data" / "atlas-outside.json", base_part, indent=None)
    base_doc["outside"] = "data/atlas-outside.json"   # as the engine's build writes it
    write_json(nsite / "data" / "atlas.json", base_doc, indent=None)
    write_json(nsite / "data" / "index.json", {"schema": "prooflens/manifest@1", "release": "r-toybase-0001",
                                               "project": base_project, "atlas": "data/atlas.json",
                                               "papers": [], "claims": []}, indent=None)
    # The project, which uses some of `ToyBase` (and one name `ToyBase`'s map does not have),
    # of another library `Dep`, and of Lean's core.
    data = site / "data"
    index = json.loads((data / "index.json").read_text(encoding="utf-8"))
    proj = index.get("project") or {}
    own = library("Own", ["Bounds", "Series"], 40)
    used = [r["name"] for r in base_recs]
    outside = []
    for k, r in enumerate(own):
        mention = []
        if k % 4 == 0:
            mention.append([used[(k * 5) % len(used)], "theorem", used[(k * 5) % len(used)].rsplit(".", 1)[0], k % 8 == 0])
        if k == 6:
            mention.append(["ToyBase.Order.not_on_its_map", "theorem", "ToyBase.Order", True])
        if k % 5 == 1:
            mention.append([f"Dep.Y.e{k % 3}", "theorem", "Dep.Y", False])
        if k % 9 == 2:
            mention.append(["Nat", "inductive", "Init.Prelude", True])
        outside.append({"name": r["name"], "module": r["module"], "outside": mention})
    doc, g = write_map(site, own, index["release"],
                       {"name": proj.get("name"), "commit": proj.get("commit"),
                        "dirty": proj.get("dirty"), "repository": proj.get("repository")})
    part = ao.document(outside, g.find, g.n, doc, neighbours=[
        {"library": "ToyBase", "atlas": address, "package": "toybase", "url": "https://example.org/toybase.git", "commit": base_project["commit"]}], ring=True)
    validate(part, "atlas-outside")
    write_json(data / "atlas-outside.json", part, indent=None)
    # The map names its outside part, as the engine's build writes it.
    doc["outside"] = "data/atlas-outside.json"
    write_json(data / "atlas.json", doc, indent=None)
    # Its comparison with the release before, in which its last two declarations were not yet.
    earlier = own[:-2]
    g0 = atlas.Graph(earlier)
    d0, _ = atlas.document(earlier, release="r-own-before", project=doc["project"],
                           tool={"name": "machinechecked", "version": "0"}, graph=g0)
    snap0 = ac.snapshot(d0, g0.fold.names, g0.fold.records, {}, None)
    snap1 = ac.snapshot(doc, g.fold.names, g.fold.records, {}, None)
    cmp = ac.compare(snap0, snap1, doc, g.find, g.users,
                     {"from": {"release": "r-own-before", "evidence": "e0"}, "to": {"release": index["release"], "evidence": "e1"},
                      "declarations": [], "claims": []})
    validate(cmp, "atlas-changes")
    write_json(data / "atlas-changes" / "0.json", cmp, indent=None)
    index["atlas"] = "data/atlas.json"
    index["atlas_outside"] = "data/atlas-outside.json"
    for k in ("atlas_unavailable", "atlas_outside_unavailable"):
        index.pop(k, None)
    index["atlas_changes"] = [{"from": "r-own-before", "path": "data/atlas-changes/0.json"}]
    write_json(data / "index.json", index, indent=None)
    print(json.dumps({"own": {"names": doc["declarations"]["name"], "release": doc["release"], "changes": cmp},
                      "base": {"names": base_doc["declarations"]["name"], "release": base_doc["release"],
                               "project": base_project, "clusters": [c["label"] for c in base_doc["clusters"]["list"]],
                               "outside": base_part},
                      "core": {"names": core_doc["declarations"]["name"], "project": core_project},
                      "outside": part}))


if __name__ == "__main__":
    main()
