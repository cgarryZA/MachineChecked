"""What changed on the map between two releases of the full assessment.

A build keeps, beside its evidence record, the map's facts of each declaration
(`machinechecked/atlas-release@1`, `maps/<evidence id>.json` in the work directory): its name,
kind and module, a digest of its statement as Lean prints it and of its source lines, its
position in both arrangements and its cluster. The evidence record itself is unchanged, so its
id, and the releases it names, are those of a build without a map.

A comparison (`machinechecked/atlas-changes@1`, `data/atlas-changes/<k>.json`) is of the later
release with one earlier one: the release before it (the pair of `data/changes.json`), then the
release before that, and so on (`changes.previous_release`), up to LIMIT. Each draws on the
change report of its own pair (`changes.py`):

- a declaration of the later map that the earlier one does not have is added; one the earlier
  map has and the later does not is removed, drawn where it was; one with the same name in
  another module is moved, never removed and added;
- a declaration the change report lists as changed is changed as the report says (`statement`
  or `proof`); any other declaration of both maps whose printed statement or source lines
  differ is changed as the maps say (`statement`: its printed statement; `source`: only its
  source lines);
- what depends on a changed declaration is read from the later map's dependencies, and the
  claims whose evidence a change reopens are the report's, by the declaration the report names.

Nothing here is a status or assesses anything: it is the report's words and plain facts of two
maps. A release built before releases kept their map has none, and the map offers no
comparison with it.
"""

from __future__ import annotations

import hashlib
from pathlib import Path

SNAPSHOT = "machinechecked/atlas-release@1"
SCHEMA = "machinechecked/atlas-changes@1"
DIR = "data/atlas-changes"
LIMIT = 10
NOTE = ("A mark is what changed in Lean between the two releases: the change report's words "
        "for the declarations it lists, else a plain difference of the two maps. A dependency "
        "means Lean's term for one declaration mentions the other: what depends on a change is "
        "what it could affect, not what it broke. The claims named are those whose evidence "
        "the change report reopens.")
NO_MAP = ("The map cannot be compared with release {release}: that release was built before "
          "releases kept their map.")
OVER = ("The map is compared with the {limit} releases before it only; compare with release "
        "{release} with `machinechecked changes --from {release}`.")


def _digest(text: str | None) -> str | None:
    return None if text is None else hashlib.sha256(text.encode("utf-8")).hexdigest()[:16]


def path(out_dir: Path, eid: str) -> Path:
    return Path(out_dir) / "maps" / f"{eid}.json"


def snapshot(doc: dict, names: list[str], records: list[dict], statements: dict | None,
             root: Path | None) -> dict:
    """The facts of each declaration of the atlas document `doc` that a later comparison needs:
    `names` the declarations' full names and `records` their probe records, in `doc`'s order,
    `statements` the printed statements by name, `root` the Lean project the sources are read
    from."""
    from .layout import module_file
    statements = statements or {}
    lines: dict[str, list[str] | None] = {}

    def source(r: dict) -> str | None:
        m, rng = r.get("module"), r.get("range") or {}
        if not m or not rng.get("line") or root is None:
            return None
        if m not in lines:
            try:
                lines[m] = (Path(root) / module_file(root, m)).read_text(
                    encoding="utf-8", errors="replace").splitlines()
            except OSError:
                lines[m] = None
        ls = lines[m]
        first, last = rng["line"], rng.get("end_line") or rng["line"]
        if ls is None or not 1 <= first <= last <= len(ls):
            return None
        return _digest("\n".join(ls[first - 1:last]))

    d = doc["declarations"]
    return {
        "schema": SNAPSHOT, "release": doc.get("release"),
        "clusters": [c["label"] for c in doc["clusters"]["list"]],
        "declarations": {
            "name": list(names), "kind": [doc["kinds"][k] for k in d["kind"]],
            "module": [doc["modules"][m] for m in d["module"]],
            "statement": [_digest(statements.get(n)) for n in names],
            "source": [source(r) for r in records],
            **{k: d[k] for k in ("x", "y", "apart_x", "apart_y", "cluster")}}}


def save(out_dir: Path, eid: str, snap: dict) -> None:
    from .util import write_json
    write_json(path(out_dir, eid), snap, indent=None)


def load(out_dir: Path | None, eid: str | None) -> dict | None:
    from .util import read_json
    if out_dir is None or not eid:
        return None
    try:
        snap = read_json(path(out_dir, eid))
    except (OSError, ValueError):
        return None
    return snap if snap.get("schema") == SNAPSHOT else None


def pairs(out_dir: Path, release: str | None, before: dict):
    """The earlier releases the map of `release` is compared with, each `(release, change
    report, why not)`: the release before it, as `data/changes.json` has it (`before`, the
    report of that pair), then the release before that one, and so on
    (`changes.previous_release` each time), at most LIMIT, each once and never `release`
    itself. The report of any pair after the first is the one `machinechecked changes --from
    RELEASE --to release` prints (`changes.between`). The chain is what `previous_release`
    makes of the store's record of builds, so the same release gives the same list however
    the store has grown since, and a build that reproduces an earlier release is compared as
    that release."""
    from . import changes as chg
    from . import evidence as ev
    first = (before.get("from") or {}).get("release")
    out = [(first, before, None)]
    seen = {first, release}
    name = first
    while True:
        try:
            name = chg.previous_release(out_dir, name) if name else None
        except (ev.EvidenceError, KeyError, TypeError, ValueError, OSError):
            name = None
        if name is None or name in seen:
            break
        seen.add(name)
        if len(out) >= LIMIT:
            out.append((name, None, OVER.format(limit=LIMIT, release=name)))
            break
        why = ev.release_unavailable(out_dir, name)
        if why:
            out.append((name, None, f"The map cannot be compared with release {name}: {why}."))
            continue
        try:
            out.append((name, chg.between(out_dir, name, release), None))
        except (chg.ChangesError, ev.EvidenceError, KeyError, TypeError, ValueError) as e:
            out.append((name, None, f"The map cannot be compared with release {name}: {e}."))
    return out


def _reopened(report: dict) -> dict[str, set[str]]:
    """By declaration name, the claims whose evidence the change report reopens because of it:
    the declaration a reopened or dropped review is of, and the Lean dependency it names."""
    out: dict[str, set[str]] = {}
    for c in report.get("claims") or []:
        for e in c.get("evidence") or []:
            if e.get("outcome") not in ("reopened", "dropped"):
                continue
            names = {e.get("name")} | {b.get("name") for b in e.get("because") or []
                                        if b.get("dependency") == "lean"}
            for n in names - {None}:
                out.setdefault(n, set()).add(c["claim"])
    return out


def compare(old: dict, new: dict, doc: dict, find, users: list[list[int]],
            report: dict) -> dict:
    """The comparison of the earlier release's map facts `old` with the later `new`, drawn on
    the later atlas document `doc`: `find(name)` is the later map's declaration of a Lean name
    (`atlas.Graph.find`), `users` what uses each of its declarations, `report` the change
    report of the same two releases."""
    a, b = old["declarations"], new["declarations"]
    at = {n: i for i, n in enumerate(a["name"])}
    bt = {n: i for i, n in enumerate(b["name"])}
    added = [j for j, n in enumerate(b["name"]) if n not in at]
    removed = [i for i, n in enumerate(a["name"]) if n not in bt]
    moved, change = [], {}
    for d in report.get("declarations") or []:
        if d.get("change") not in ("statement", "proof"):
            continue
        j = find(d["name"])
        if j is None or b["name"][j] not in at:
            continue
        if change.get(j, ("", ""))[0] != "statement":
            change[j] = (d["change"], "changes")
    for j, n in enumerate(b["name"]):
        i = at.get(n)
        if i is None:
            continue
        if j not in change:
            if a["statement"][i] != b["statement"][j]:
                change[j] = ("statement", "map")
            elif a["source"][i] != b["source"][j]:
                change[j] = ("source", "map")
        if a["module"][i] != b["module"][j]:
            moved.append(j)
    reopened = _reopened(report)
    claims_of: dict[int, set[str]] = {}
    for n, cs in reopened.items():
        j = find(n)
        if j is not None:
            claims_of.setdefault(j, set()).update(cs)
    seen = set(change)
    stack = list(change)
    while stack:
        v = stack.pop()
        for w in users[v]:
            if w not in seen:
                seen.add(w)
                stack.append(w)
    reached = sorted(seen - set(change))
    labels = [c["label"] for c in doc["clusters"]["list"]]
    counts: dict[str, dict[str, int]] = {}

    def count(label: str, what: str) -> None:
        counts.setdefault(label, {"added": 0, "removed": 0, "moved": 0, "changed": 0})[what] += 1

    dc = doc["declarations"]["cluster"]
    for j in added:
        count(labels[dc[j]], "added")
    for j in moved:
        count(labels[dc[j]], "moved")
    for j in change:
        if j not in moved:
            count(labels[dc[j]], "changed")
    for i in removed:
        count(old["clusters"][a["cluster"][i]], "removed")
    order = {lab: k for k, lab in enumerate(labels)}
    by = doc["declarations"]["depended_on_by"]
    changed = [{"i": j, "change": change[j][0], "basis": change[j][1],
                "depended_on_by": by[j], "claims_reopened": sorted(claims_of.get(j, ()))}
               for j in sorted(change) if j not in moved]
    all_claims = sorted({c for j in change for c in claims_of.get(j, ())})
    return {
        "schema": SCHEMA, "release": doc.get("release"),
        "from": {k: (report.get("from") or {}).get(k) for k in ("release", "evidence")},
        "to": {k: (report.get("to") or {}).get(k) for k in ("release", "evidence")},
        "counts": {"added": len(added), "removed": len(removed), "moved": len(moved),
                   "changed": len(changed), "reached": len(reached),
                   "claims_reopened": len(all_claims)},
        "added": added,
        "changed": changed,
        "moved": [{"i": j, "from_module": a["module"][at[b["name"][j]]],
                   "change": change[j][0] if j in change else None,
                   "basis": change[j][1] if j in change else None,
                   "claims_reopened": sorted(claims_of.get(j, ())) if j in change else []}
                  for j in moved],
        "removed": [{"name": a["name"][i], "kind": a["kind"][i], "module": a["module"][i],
                     **{k: a[k][i] for k in ("x", "y", "apart_x", "apart_y")},
                     "cluster": old["clusters"][a["cluster"][i]]} for i in removed],
        "reached": reached,
        "claims_reopened": all_claims,
        "clusters": [{"label": lab, **counts[lab]}
                     for lab in sorted(counts, key=lambda s: (order.get(s, len(order)), s))],
        "note": NOTE}
