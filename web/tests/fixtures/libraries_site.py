"""Write two synthetic libraries' maps, with the engine's own code, for the reader's browser tests
of maps shown side by side (#849) and of the outer ring (#848).

    python3 libraries_site.py SITE NEIGHBOUR_SITE NEIGHBOUR_ADDRESS CORE_SITE CORE_ADDRESS LAKES

`NEIGHBOUR_SITE` gets the map of a library `ToyBase` (`data/atlas.json`, `data/atlas-text.json`
and an index), as its own site would publish it. `SITE` (a copy of the toy's site) gets the map
of a project `Own` that builds on it, and the outside part of its map
(`data/atlas-outside.json`) naming `ToyBase`
as a neighbour published at `NEIGHBOUR_ADDRESS`, with the ring of the libraries that are not
neighbours (`Dep`, and Lean's core). One of the names `Own` uses of `ToyBase` is not on
`ToyBase`'s map, as when the two maps are of different revisions. `ToyBase` builds in turn on a
library `ToyCore` (at `CORE_SITE`, published at `CORE_ADDRESS`): `ToyBase`'s map names its own
outside part (`outside`), which names `ToyCore` as its neighbour. Every map and outside part
is written by the engine's own writer (`atlas.write_site`), with each neighbour's package and
pinned commit read from a Lake manifest under `LAKES`. Prints what the tests need as JSON. Nothing of a real project is in it, and nothing is committed.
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


def lake_root(where: Path, package: str, library: str, commit: str) -> Path:
    """A Lake project's files as far as the engine reads them for a neighbour: a manifest that
    pins `package` at `commit`, and the package's sources holding `library`'s root module."""
    (where / ".lake" / "packages" / package).mkdir(parents=True, exist_ok=True)
    (where / ".lake" / "packages" / package / f"{library}.lean").write_text("", encoding="utf-8")
    write_json(where / "lake-manifest.json", {"version": "1.1.0", "packages": [
        {"name": package, "type": "git", "url": f"https://example.org/{package}.git", "rev": commit,
         "inputRev": "main", "scope": "", "manifestFile": "lake-manifest.json", "inherited": False}]})
    return where


def publish(site: Path, recs, index: dict, config: dict | None = None, outside=None, lake: Path | None = None,
            claims: dict | None = None) -> dict:
    """The map of `recs` written into `site` by the engine's own writer (`atlas.write_site`),
    with the outside part when `config` (an `[atlas]` table) asks for one: `outside` is the
    probe's records, and the neighbours' packages and pins are read from the Lake project `lake`.
    `claims` are the claims' chunks, whose declarations the map records."""
    facts = {"records": recs, "statements": {r["name"]: f"{r['name'].rsplit('.', 1)[-1]} : True" for r in recs}}
    part = None
    if config is not None:
        ring, neighbours, problems = ao.read_config(config)
        assert not problems, problems
        part = {"records": outside, "ring": ring, "neighbours": ao.neighbour_sources(lake or site, neighbours)}
    (site / "data").mkdir(parents=True, exist_ok=True)
    atlas.write_site(site / "data", index, claims or {}, facts, outside=part)
    write_json(site / "data" / "index.json", index, indent=None)
    return json.loads((site / "data" / "atlas.json").read_text(encoding="utf-8"))


def site_index(like: dict, release: str, project: dict, evidence: str) -> dict:
    """The index of a library's own site: the toy's, of another release and project, with no
    papers and no claims."""
    return {**{k: like[k] for k in ("schema", "summary", "classes", "findings") if k in like},
            "release": release, "evidence": evidence * 64, "project": project, "papers": [], "claims": []}


def main() -> None:
    site, nsite, address, csite, caddress = Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3], Path(sys.argv[4]), sys.argv[5]
    lakes = Path(sys.argv[6])
    toy = json.loads((site / "data" / "index.json").read_text(encoding="utf-8"))
    # The neighbour's neighbour, as its own site publishes it.
    core_recs = library("ToyCore", ["Logic", "Nat"], 14)
    core_project = {"name": "toycore", "commit": "a" * 40, "dirty": False, "repository": "example/toycore"}
    core_doc = publish(csite, core_recs, site_index(toy, "r-toycore-0001", core_project, "c"))
    # The neighbour, as its own site publishes it, with what it uses of `ToyCore`.
    base_recs = library("ToyBase", ["Order", "Algebra", "Sets"], 36)
    base_project = {"name": "toybase", "commit": "b" * 40, "dirty": False, "repository": "example/toybase"}
    core_names = [r["name"] for r in core_recs]
    base_out = [{"name": r["name"], "module": r["module"],
                 "outside": [[core_names[(k * 3) % len(core_names)], "theorem", core_names[(k * 3) % len(core_names)].rsplit(".", 1)[0], k % 2 == 0]] if k % 3 == 0 else []}
                for k, r in enumerate(base_recs)]
    base_doc = publish(nsite, base_recs, site_index(toy, "r-toybase-0001", base_project, "d"),
                       {"neighbours": [{"library": "ToyCore", "atlas": caddress}]}, base_out,
                       lake_root(lakes / "toybase", "toycore", "ToyCore", core_project["commit"]))
    base_part = json.loads((nsite / "data" / "atlas-outside.json").read_text(encoding="utf-8"))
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
        if k in (6, 10):
            mention.append(["ToyBase.Order.not_on_its_map", "theorem", "ToyBase.Order", True])
        if k % 5 == 1:
            mention.append([f"Dep.Y.e{k % 3}", "theorem", "Dep.Y", False])
        if k % 9 == 2:
            mention.append(["Nat", "inductive", "Init.Prelude", True])
        outside.append({"name": r["name"], "module": r["module"], "outside": mention})
    doc = publish(site, own, index, {"outside": True, "neighbours": [{"library": "ToyBase", "atlas": address}]}, outside,
                  lake_root(lakes / "own", "toybase", "ToyBase", base_project["commit"]),
                  # Two of the toy's claims, each naming a declaration of `Own`; the first uses `ToyBase`.
                  {"bound": {"id": "T:thm:bound", "links": [{"name": "Own.Bounds.d4"}]},
                   "even": {"id": "T:thm:even-add", "links": [{"name": "Own.Series.d1"}]}})
    part = json.loads((data / "atlas-outside.json").read_text(encoding="utf-8"))
    # Its comparison with the release before, in which its last two declarations were not yet.
    g = atlas.Graph(own)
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
    index["atlas_changes"] = [{"from": "r-own-before", "path": "data/atlas-changes/0.json"}]
    write_json(data / "index.json", index, indent=None)
    print(json.dumps({"own": {"names": doc["declarations"]["name"], "release": doc["release"], "changes": cmp},
                      "base": {"names": base_doc["declarations"]["name"], "release": base_doc["release"],
                               "project": base_project, "clusters": [c["label"] for c in base_doc["clusters"]["list"]],
                               "outside": base_part},
                      "core": {"names": core_doc["declarations"]["name"], "release": core_doc["release"], "project": core_project},
                      "outside": part}))


if __name__ == "__main__":
    main()
