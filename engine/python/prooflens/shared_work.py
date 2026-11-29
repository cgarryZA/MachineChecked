"""Audit work a contributor shares with the project's collaborators on purpose (#612).

An auditor's workspace (`workspace.py`) stays in their working directory, which the project
does not commit. To let a colleague who clones the project find and continue some of it, the
auditor shares it explicitly: `workspace share` writes the records selected, by claim or by
finding, into a file of the project's `machinechecked-work/` directory, meant to be committed.
The file (`prooflens/shared-work@1`) names its contributor and their workspace, because sharing
is their act, and holds only accepted work: the submitted findings selected (superseded ones
included), with the requirements, accepted passages and alignments of their claims, the
evidence, compositions and counterexamples they rest on and the reading choices they cite.
Drafts, proposed or removed passages, questions, exposure, the review protocol's drafts and
reports, conflicts, provenance and operations are never shared. The paper's publication
settings apply as for a published audit (`published_work.py`): the auditor's prose only when
reviews are published (a record names the fields it leaves out, `withheld`), a passage's text
only with the source text, a Lean target's text only with the Lean.

Shared work is found in informed views only: `workspace show` of an informed workspace, `check
--json` and the reader's Investigation section. Nothing an independent session runs reads the
directory. `workspace shared FILE` shows a file as it is, each record with its author;
`workspace continue FILE` brings its records into the recipient's own informed workspace: a
record is matched by its id, so loading it again adds nothing, and one the recipient's workspace
holds in another version is kept as it is there, with the shared one beside it as a conflict.
Each record keeps its author (`created_by`) and pins; the workspace records where they came
from (`provenance`) and that its reviewer has now seen the claims' prior interpretations
(`exposure`). An independent workspace is refused.

A shared record is working material: it changes no status, it is not a review, and `review
promote` never reads it. `machinechecked export` does not read the directory either.
"""

from __future__ import annotations

import hashlib
import json
from pathlib import Path

SCHEMA = "prooflens/shared-work@1"
DIR = "machinechecked-work"
# What a workspace shares of its reviewer: who they say they are.
REVIEWER = ("id", "kind", "name", "model", "identity")


class SharedError(ValueError):
    pass


def directory(root: Path) -> Path:
    """The project's directory of shared work, beside `machinechecked-reviews/`."""
    return Path(root) / DIR


def _selected(ws: dict, claims: set[str] | None, findings: set[str] | None) -> dict[str, dict]:
    """The records of `ws` to share: the submitted findings of `claims` (or those named in
    `findings`), with what they rest on (`published_work.accepted`) and the reading choices
    they and their requirements cite. Nothing else of the workspace."""
    from .published_work import accepted
    from .reading_choice import choices
    recs = ws.get("records") or {}
    keep = accepted({"records": recs})
    chosen = {rid for rid, r in keep.items() if r.get("kind") == "finding"
              and (findings is None or rid in findings)
              and (claims is None or r.get("claim") in claims)}
    if findings is not None:
        unknown = sorted(findings - {rid for rid, r in recs.items()
                                     if r.get("kind") == "finding"})
        if unknown:
            raise SharedError(f"no finding {', '.join(unknown)} in workspace {ws.get('id')}")
        draft = sorted(f for f in findings if f not in chosen)
        if draft:
            raise SharedError(f"{', '.join(draft)}: only a submitted finding is shared (submit "
                              "it first)")
    if not chosen:
        raise SharedError("nothing to share: no submitted finding "
                          + (f"on {', '.join(sorted(claims))} " if claims else "")
                          + f"in workspace {ws.get('id')}")
    on = {keep[f]["claim"] for f in chosen}
    out = {}
    for rid, r in keep.items():
        k = r.get("kind")
        if k == "finding" and rid not in chosen:
            continue
        if k in ("requirement", "fragment", "alignment") and r.get("claim") not in on:
            continue
        out[rid] = r
    # What the chosen findings rest on, and nothing a finding left out rests on alone.
    used = set(chosen)
    for f in chosen:
        r = keep[f]
        used.update(x for x in [r.get("composition")] if x)
        used.update(x["id"] for x in r.get("counterexamples") or [])
    for rid in list(used):
        used.update((keep.get(rid) or {}).get("evidence") or [])
    out = {rid: r for rid, r in out.items()
           if r.get("kind") not in ("evidence", "composition", "counterexample") or rid in used}
    # The reading choices they cite (#597), each once.
    have = choices(recs.values())
    for r in list(out.values()):
        for c in r.get("reading_choices") or []:
            rec = have.get((c.get("claim"), c.get("choice")))
            if rec is not None:
                out[rec["id"]] = rec
    return out


def _public(r: dict, pub) -> dict:
    """A record as the publication settings `pub` let it be shared: the auditor's prose only
    with the reviews (the fields left out named in `withheld`), a passage's text only with the
    source text, the Lean text an evidence or alignment names only with the Lean."""
    from .published_work import CX_PROSE, PROSE, _ref, _region, withheld_prose
    out = dict(r)
    if not pub.reviews:
        gone = withheld_prose(r)
        for f in (*PROSE, *CX_PROSE):
            out.pop(f, None)
        if gone:
            out["withheld"] = gone
    if r.get("kind") == "fragment" and isinstance(r.get("region"), dict):
        out["region"] = _region(r["region"], pub.source_text)
    if r.get("kind") == "evidence" and isinstance(r.get("ref"), dict):
        out["ref"] = _ref(r["ref"], pub)
    if r.get("kind") == "alignment" and not pub.lean:
        out["lean"] = [{k: v for k, v in t.items() if k != "target"} for t in r.get("lean") or []]
    return out


def share(ws: dict, pub_for, claims: list[str] | None = None,
          findings: list[str] | None = None, release: str | None = None) -> dict:
    """The shared-work document of workspace `ws`: its records selected by claim or finding
    (`_selected`), each as its paper's settings `pub_for(claim)` let it be shared, with the
    contributor (the workspace's reviewer), the workspace and its mode, and the release it was
    shared from."""
    recs = _selected(ws, set(claims) if claims else None, set(findings) if findings else None)
    who = ws.get("reviewer") or {}
    from .workspace import now
    return {"schema": SCHEMA, "shared_at": now(), "release": release,
            "workspace": ws.get("id"), "mode": ws.get("mode"),
            "contributor": {k: who[k] for k in REVIEWER if who.get(k) is not None},
            "claims": sorted({r["claim"] for r in recs.values() if r.get("claim")}),
            "records": {rid: _public(r, pub_for(r.get("claim"))) for rid, r in
                        sorted(recs.items())}}


def digest(doc: dict) -> str:
    return "sha256:" + hashlib.sha256(json.dumps(doc, sort_keys=True, ensure_ascii=False)
                                      .encode()).hexdigest()


def read(path: Path) -> dict:
    """A shared-work file, checked for its form."""
    try:
        doc = json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, ValueError) as e:
        raise SharedError(f"{path}: not a shared-work file ({e})") from None
    if not isinstance(doc, dict) or doc.get("schema") != SCHEMA or \
            not isinstance(doc.get("records"), dict) or \
            not isinstance(doc.get("contributor"), dict):
        raise SharedError(f"{path}: not a shared-work file ({SCHEMA})")
    return doc


def summary(doc: dict, path: Path, root: Path | None = None) -> dict:
    """A shared-work file as the informed views list it: its contributor, workspace and mode,
    the claims, how many findings, and the file."""
    recs = doc["records"].values()
    try:
        shown = Path(path).relative_to(root).as_posix() if root else str(path)
    except ValueError:
        shown = str(path)
    return {"file": shown, "contributor": doc["contributor"],
            "workspace": doc.get("workspace"), "mode": doc.get("mode"),
            "shared_at": doc.get("shared_at"), "release": doc.get("release"),
            "claims": doc.get("claims") or [],
            "findings": sum(1 for r in recs if r.get("kind") == "finding"),
            "records": len(doc["records"]), "digest": digest(doc)}


def found(root: Path | None) -> list[dict]:
    """The shared-work files of the project at `root` (`summary` each); a file that is not one
    is listed with why, and nothing of it is read."""
    if root is None:
        return []
    d = directory(root)
    out = []
    for p in sorted(d.glob("*.json")) if d.is_dir() else []:
        try:
            out.append(summary(read(p), p, root))
        except SharedError as e:
            out.append({"file": p.relative_to(root).as_posix(), "error": str(e)})
    return out


def lines(doc: dict) -> list[str]:
    """A shared-work file for the terminal, read-only: who shared it, and each record with its
    author."""
    c = doc["contributor"]
    out = [f"shared by {c.get('name') or c.get('id')} ({c.get('id')}) from workspace "
           f"{doc.get('workspace')} ({doc.get('mode')}), {doc.get('shared_at')}"
           + (f", release {doc['release']}" if doc.get("release") else "")]
    for rid, r in doc["records"].items():
        what = r.get("note") or r.get("text") or r.get("form") or ""
        out.append(f"  {r.get('claim')}  {r.get('kind')} {rid}"
                   + (f" ({r['state']})" if r.get("state") else "")
                   + f", by {r.get('created_by')}" + (f": {what}" if what else "")
                   + (f" [withheld: {', '.join(r['withheld'])}]" if r.get("withheld") else ""))
    return out


def continue_(path: Path, doc: dict, ws_path: Path, by: str) -> dict:
    """Bring the shared work `doc` (read from `path`) into the recipient's workspace at
    `ws_path`: an informed one, never an independent one. Each record is matched by its id: one
    the workspace lacks is added as shared, keeping its author and pins; one it holds the same
    is left; one it holds in another version is kept as it is, and the shared one is kept beside
    it as a conflict. The workspace records where the records came from (`provenance`) and that
    its reviewer has seen the claims' prior interpretations (`exposure`)."""
    from . import workspace as wsp
    at = wsp.now()
    added, same, conflicts = [], [], []
    with wsp._locked(ws_path):
        ws = wsp.read(ws_path)
        if ws.get("mode") != "informed":
            raise SharedError(
                f"workspace {ws.get('id')} is independent: a blind review takes in no one "
                "else's findings. Continue shared work in an informed workspace "
                "(`machinechecked workspace open --mode informed`).")
        c = doc["contributor"]
        if c.get("id") == (ws.get("reviewer") or {}).get("id") and \
                doc.get("workspace") == ws.get("id"):
            raise SharedError("this is your own workspace's shared work: there is nothing to "
                              "continue")
        for rid, r in doc["records"].items():
            mine = ws["records"].get(rid)
            if mine is None:
                ws["records"][rid] = r
                added.append(rid)
            elif mine == r:
                same.append(rid)
            else:
                ws.setdefault("conflicts", []).append(
                    {"id": rid, "base_rev": r.get("rev"), "current": mine, "proposed": r,
                     "at": at, "by": by, "how": "shared work"})
                conflicts.append(rid)
        source = {"event": "continued", "at": at, "by": by, "from": Path(path).name,
                  "digest": digest(doc), "contributor": c.get("id"),
                  "workspace": doc.get("workspace")}
        if added or conflicts:
            ws.setdefault("provenance", []).append(source)
            ws["exposure"].append({"what": ["prior interpretations"],
                                   "claims": doc.get("claims") or [], "at": at,
                                   "how": f"shared work of {c.get('id')} ({Path(path).name})"})
            wsp._write(ws_path, ws)
    return {"workspace": ws.get("id"), "from": Path(path).name, "contributor": c,
            "added": added, "unchanged": same, "conflicts": conflicts}
