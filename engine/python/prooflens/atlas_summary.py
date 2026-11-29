"""A summary of a map, for an index of many maps (#859).

`build` writes `data/atlas-summary.json` (`machinechecked/atlas-summary@1`) beside the atlas
document: a few kilobytes, for a chart of many projects that cannot fetch every map. It holds
the project and its release; the map's size; what the project builds on (each library it
uses that is neither Mathlib nor Lean's own, with the repository and commit its Lake manifest
pins, the number of that library's declarations it uses and the number of uses); the ground
it stands on (its uses of Mathlib by area, the directory under `Mathlib/` a declaration's
module is in, and Mathlib's commit); and a thumbnail of at most THUMBNAIL declarations in the
map's own coordinates, with their clusters.

The counts of outside declarations come from the probe's `outside` request (`atlas_outside`),
each folded declaration counted once for the project however many of its declarations use it;
a use is a pair of a project declaration and an outside declaration. Nothing of a statement, a
docstring or a proof is in it: names of main results and of libraries, counts, and places.
"""

from __future__ import annotations

import json
from pathlib import Path

SCHEMA = "machinechecked/atlas-summary@1"
FILE = "data/atlas-summary.json"
THUMBNAIL = 500
THUMBNAIL_RULE = (f"every declaration when the map has at most {THUMBNAIL}; else the "
                  f"{THUMBNAIL} that the most declarations rest on (depended_on_by), ties by "
                  "the map's order")
NO_OUTSIDE = ("what the project uses outside it was not read in this build (its Lean request "
              "failed or its facts were not extracted)")


def _mathlib_commit(root: Path | None) -> str | None:
    try:
        packages = json.loads((Path(root) / "lake-manifest.json").read_text(
            encoding="utf-8")).get("packages") or []
    except (OSError, ValueError, AttributeError, TypeError):
        return None
    for p in packages if isinstance(packages, list) else []:
        if isinstance(p, dict) and str(p.get("name", "")).lower() == "mathlib":
            rev = p.get("rev")
            return rev if isinstance(rev, str) and rev else None
    return None


def area_of(module: str) -> str:
    """The area of a Mathlib module: the directory under `Mathlib/` it is in, from its name
    alone (`Mathlib.MeasureTheory.Integral.Bochner` is in `MeasureTheory`); a module directly
    under `Mathlib` is in `(top level)`."""
    parts = module.split(".")
    return parts[1] if len(parts) > 2 else "(top level)"


def thumbnail(doc: dict) -> dict:
    """At most THUMBNAIL declarations of the atlas document `doc` (`THUMBNAIL_RULE`), with
    their places (together) and clusters, and the clusters' labels and families."""
    d = doc["declarations"]
    n = len(d["x"])
    if n <= THUMBNAIL:
        chosen = list(range(n))
    else:
        by = d["depended_on_by"]
        chosen = sorted(sorted(range(n), key=lambda i: (-by[i], i))[:THUMBNAIL])
    return {"rule": THUMBNAIL_RULE,
            "clusters": [{"label": c["label"], "family": c["family"]}
                         for c in doc["clusters"]["list"]],
            "points": {"x": [d["x"][i] for i in chosen], "y": [d["y"][i] for i in chosen],
                       "cluster": [d["cluster"][i] for i in chosen]}}


def summary(doc: dict, project: dict, outside: dict | None, find,
            root: Path | None) -> dict:
    """The summary of the atlas document `doc` (in its single form) of `project` (`name`,
    `title`, `repository`, `commit`), with the probe's `atlas-outside` records of `outside`
    (`atlas_outside.facts`; `find` is the map's declaration of a project constant, so that a
    generated constant's uses count as its declaration's)."""
    from .atlas_outside import library_of, neighbour_sources
    names = doc["declarations"]["name"]
    out = {"schema": SCHEMA, "release": doc.get("release"),
           "project": {k: project.get(k) for k in ("name", "title", "repository", "commit")},
           "atlas": "data/atlas.json",
           "counts": {"declarations": doc["counts"]["declarations"],
                      "dependencies": doc["counts"]["dependencies"],
                      "clusters": len(doc["clusters"]["list"])},
           "main_results": [names[i] for i in doc["main_results"]["declarations"]],
           "builds_on": [], "mathlib": {"commit": _mathlib_commit(root), "areas": []},
           "thumbnail": thumbnail(doc)}
    if outside is None or outside.get("unavailable"):
        out["lacks"] = (outside or {}).get("unavailable") or NO_OUTSIDE
        return out
    uses: set[tuple[int, str]] = set()
    module_of: dict[str, str] = {}
    for r in outside.get("records") or []:
        i = find(r["name"])
        if i is None:
            continue
        for entry in r.get("outside") or []:
            uses.add((i, entry[0]))
            module_of.setdefault(entry[0], entry[2])
    libs: dict[str, dict] = {}
    areas: dict[str, dict] = {}
    for i, name in uses:
        module = module_of[name]
        lib = library_of(module)
        if lib == "Lean core":
            continue
        if lib == "Mathlib":
            a = areas.setdefault(area_of(module), {"declarations": set(), "uses": 0})
        else:
            a = libs.setdefault(lib, {"declarations": set(), "uses": 0})
        a["declarations"].add(name)
        a["uses"] += 1
    sources = {s["library"]: s for s in neighbour_sources(root, [
        {"library": lib, "atlas": ""} for lib in sorted(libs)])} if root is not None else {}
    out["builds_on"] = [{"library": lib, "repository": (sources.get(lib) or {}).get("url"),
                         "commit": (sources.get(lib) or {}).get("commit"),
                         "declarations": len(v["declarations"]), "uses": v["uses"]}
                        for lib, v in sorted(libs.items())]
    out["mathlib"]["areas"] = [{"area": a, "declarations": len(v["declarations"]),
                                "uses": v["uses"]}
                               for a, v in sorted(areas.items(),
                                                  key=lambda kv: (-kv[1]["uses"], kv[0]))]
    return out
