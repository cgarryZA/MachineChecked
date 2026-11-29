"""The reading an auditor chooses for a definition the paper leaves open, and the claims whose
interpretation depends on it (#597).

A paper's "bounded" may mean uniformly or eventually bounded. The choice is a requirement of the
definition's claim with the form `reading choice` (`requirements.py`): the readings it chooses
between (`readings`, each with an `id` and its `text`), the one chosen (`chosen`) and why
(`reason`). It may name a Lean declaration stating that two of the readings agree
(`equivalence`: `theorem`, `readings`), which need not exist yet. A choice with neither
`chosen` nor `reason` is open (#673): the reviewer could not settle it, and it is shown so.
Choosing it later changes its digest, so whatever rests on it is due for review again.

A review report may rest on a choice too (#673): at `review submit`, after the author's review
showed the choices, the reviewer links the ones their verdict rests on (`reading_choices` on the
report: `[{workspace, claim, choice, sha256}]`, the choice's digest when linked). A choice's
dependents include such reports (`report_dependents`). Promotion refuses a report linked to a
choice still open; choosing a reading never changes a verdict and promotes nothing.

A claim depends on a choice only where one of its requirements or findings cites it
(`reading_choices`: `[{claim, choice}]`, the definition's claim and the choice's local id). A
finding rests on each choice it cites, and on those its requirements cite, by a digest of the
readings and the one chosen (`dependencies.py`): when the choice changes, a submitted finding is
due for review, and is never rewritten.

The equivalence is shown with the declaration's exact statement. Its dependence reads `pending`
until the declaration is in the build, a theorem, proved, with only the allowed axioms, then
`discharged`. That is all it does: no verdict moves from one reading to the other, and what it
justifies is what its statement proves.

The choice is a prior interpretation: the read and compare steps of independent review never
show it, and `review author` does. Nothing here changes a status.
"""

from __future__ import annotations

import hashlib
import json
from pathlib import Path

FORM = "reading choice"
DEPENDENCY = "reading choice"
KIND = "reading-equivalence"  # the facts store's kind for an equivalence's check
STATE_WORDS = {"discharged": "discharged by", "pending": "pending"}


class ChoiceError(ValueError):
    pass


def _text(v, what: str) -> str:
    if not isinstance(v, str) or not v.strip():
        raise ChoiceError(f"a reading choice states {what}")
    return v.strip()


def content(out: dict, rec: dict) -> dict:
    """The fields of a `reading choice` requirement, checked: two or more readings with distinct
    ids, the one chosen among them and the reason, or neither (an open choice), and optionally
    the declaration stating that two of them agree."""
    rs = rec.get("readings")
    if not isinstance(rs, list) or len(rs) < 2:
        raise ChoiceError("a reading choice lists two or more readings (`readings`: "
                          "[{id, text}, ...])")
    readings, seen = [], set()
    for r in rs:
        if not isinstance(r, dict):
            raise ChoiceError("each reading is {id, text}")
        rid = _text(r.get("id"), "each reading's id (`id`)")
        if rid in seen:
            raise ChoiceError(f"two readings have the id {rid!r}")
        seen.add(rid)
        readings.append({"id": rid, "text": _text(r.get("text"), f"the text of reading {rid}")})
    if rec.get("chosen") in (None, "") and rec.get("reason") in (None, ""):
        # Open: the reviewer could not settle which reading the paper means.
        out.update(readings=readings, chosen=None, reason=None)
    else:
        chosen = _text(rec.get("chosen"), "the reading it chooses (`chosen`), or neither the "
                                          "reading nor a reason, for a choice left open")
        if chosen not in seen:
            raise ChoiceError(f"{chosen!r} is not one of the readings: {', '.join(sorted(seen))}")
        out.update(readings=readings, chosen=chosen,
                   reason=_text(rec.get("reason"), "why that reading is chosen (`reason`)"))
    eq = rec.get("equivalence")
    if eq not in (None, {}):
        if not isinstance(eq, dict) or set(eq) - {"theorem", "readings"}:
            raise ChoiceError("an equivalence is {theorem, readings}: the Lean declaration "
                              "stating that the readings agree, and the two it relates")
        between = eq.get("readings") or []
        if not (isinstance(between, list) and len(between) == 2 and set(between) <= seen
                and between[0] != between[1]):
            raise ChoiceError("an equivalence relates two different readings of the choice "
                              "(`readings`: [id, id])")
        out["equivalence"] = {"theorem": _text(eq.get("theorem"), "the equivalence's Lean "
                                                                  "declaration (`theorem`)"),
                              "readings": list(between)}
    if rec.get("reading_choices") not in (None, []):
        raise ChoiceError("a reading choice cites no other choice")
    return out


def choices(records) -> dict[tuple[str, str], dict]:
    """The reading choices among a workspace's records, by (claim, local id)."""
    return {(r["claim"], r["local_id"]): r for r in records
            if r.get("kind") == "requirement" and r.get("form") == FORM}


def cited(value, records, resolve) -> list[dict]:
    """The choices a requirement or finding cites (`reading_choices`), checked: each one names
    the claim (resolved by `resolve`) and the local id of a reading choice of this workspace."""
    if not isinstance(value, list):
        raise ChoiceError("`reading_choices` lists the choices cited: [{claim, choice}, ...]")
    have, out = choices(records), []
    for c in value:
        if not isinstance(c, dict) or set(c) - {"claim", "choice"}:
            raise ChoiceError("a cited choice is {claim, choice}")
        claim = resolve(c.get("claim"))
        lid = _text(c.get("choice"), "the cited choice's local id (`choice`)")
        if (claim, lid) not in have:
            raise ChoiceError(f"{claim} has no reading choice {lid!r} in this workspace (add it "
                              "first)")
        if {"claim": claim, "choice": lid} not in out:
            out.append({"claim": claim, "choice": lid})
    return out


def digest(rec: dict) -> str:
    """What a finding that cites a choice records of it: its readings and the one chosen. Its
    reason alone changing does not change what the dependent interpretation rests on."""
    body = {"readings": rec.get("readings"), "chosen": rec.get("chosen")}
    return "choice-v1:" + hashlib.sha256(json.dumps(body, sort_keys=True,
                                                    ensure_ascii=False).encode()).hexdigest()


def items(f: dict, records: dict, reqs: list[dict]) -> tuple[list[dict], list[dict]]:
    """The choices finding `f` rests on: those it cites and those its requirements `reqs` cite,
    each with its digest (`dependencies.collect`), and those this workspace no longer has."""
    have = choices(records.values())
    wanted = list(f.get("reading_choices") or [])
    for r in reqs:
        wanted += [c for c in r.get("reading_choices") or [] if c not in wanted]
    out, missing = [], []
    for c in wanted:
        rec = have.get((c.get("claim"), c.get("choice")))
        if rec is None:
            missing.append({"dependency": DEPENDENCY, "claim": c.get("claim"),
                            "why": f"{c.get('claim')} has no reading choice {c.get('choice')} "
                                   "in this workspace"})
            continue
        it = {"dependency": DEPENDENCY, "record": rec["id"], "claim": rec["claim"],
              "choice": rec["local_id"], "sha256": digest(rec)}
        if it not in out:
            out.append(it)
    return out, missing


# -- the equivalence -------------------------------------------------------------------------

def check(root: Path, theorem: str, cached_only: bool = True, lake: str = "lake") -> dict:
    """Lean's record of the declaration `theorem` (the probe's `link` request, with its kind,
    statement, `sorry` and axiom errors), kept in the facts store with its module's environment
    and reused until a module of it changes. `cached_only` answers from the store or with
    `status: "not checked"`."""
    from .config import work_dir_name
    from .deps import _resolve, store
    from .facts import graphs
    from .probe import lib_names
    from .simple import ViewError, _clean, built_modules, probe_modules
    libs = lib_names(root)
    if not libs:
        raise ViewError("no Lean library found in the lakefile")
    built, unbuilt = built_modules(root, libs)
    if not built:
        raise ViewError("the Lean project is not built (run `lake build`)")
    module, answer = _resolve(root, theorem, None, built, unbuilt)
    if answer is not None:
        return {"status": answer["status"], "record": None,
                "reason": f"{theorem}: {answer['status']}"}
    st = store(root, libs)
    key = f"{theorem}\0{module or '*'}"
    entry, _ = st.get(KIND, key)
    if entry is not None:
        return entry["body"]
    if cached_only:
        return {"status": "not checked", "record": None,
                "reason": "Lean has not checked it since the Lean last changed; `machinechecked "
                          "check` checks it"}
    with st.lock(None):
        entry, _ = st.get(KIND, key)
        if entry is not None:
            return entry["body"]
        mods = [module] if module else built
        recs, failed = probe_modules(root, mods, libs, [{"kind": "link", "name": theorem},
                                                        {"kind": "modules", "name": ""}],
                                     lake, log=lambda m: None,
                                     work=root / work_dir_name(root) / "build")
        found = [r for r in recs if r.get("record") == "link" and r.get("name") == theorem
                 and "missing" not in (r.get("errors") or [])]
        if len({r.get("probe_group") for r in found}) > 1:
            return {"status": "ambiguous", "record": None,
                    "reason": f"several libraries declare {theorem}"}
        if any(str(e).startswith("probe-error") for r in recs for e in r.get("errors") or []):
            return {"status": "not checked", "record": None,
                    "reason": "the probe failed on this request; ask again"}
        if not found and failed:
            return {"status": "not checked", "record": None,
                    "reason": "some built modules could not be loaded: "
                              + ", ".join(sorted(failed)[:3])}
        rec = found[0] if found else None
        body = {"status": "checked" if rec else "not found",
                "record": _clean(rec) if rec else None,
                **({} if rec else {"reason": f"{theorem} is not in the Lean project"})}
        graph: dict[str, list[str]] = {}
        for gr in graphs(recs).values():
            graph.update(gr)
        st.put(KIND, key, st.environment([rec["module"]] if rec and rec.get("module")
                                         else mods, graph), body=body)
    return body


def statement_text(rec: dict | None) -> str | None:
    """The declaration's statement as Lean prints it, from its probe record."""
    st = (rec or {}).get("statement") or {}
    for k in ("text", "exact"):
        v = st.get(k)
        if isinstance(v, dict):
            v = v.get("text")
        if isinstance(v, str) and v:
            return v
    return None


def equivalence(eq: dict, root, check_now: bool = False) -> dict:
    """An equivalence's state: `discharged` when Lean's record of its declaration is a theorem,
    with no `sorry` and only the allowed axioms; `pending` otherwise (not in the build yet, not
    proved, another axiom, or not checked), with `reason`; and the declaration's exact statement
    when Lean gave it. A discharged equivalence moves no verdict between the readings."""
    out = {"theorem": eq["theorem"], "readings": list(eq.get("readings") or [])}
    if root is None:
        return {**out, "state": "pending", "statement": None,
                "reason": "no Lean project to check it against"}
    from .simple import ViewError
    try:
        body = check(Path(root), eq["theorem"], cached_only=not check_now)
    except ViewError as e:
        body = {"status": "not checked", "record": None, "reason": str(e)}
    rec = body.get("record")
    out["statement"] = statement_text(rec)
    if body.get("status") != "checked" or rec is None:
        return {**out, "state": "pending", "reason": body.get("reason") or body.get("status")}
    if rec.get("kind") != "theorem":
        return {**out, "state": "pending", "reason": f"{eq['theorem']} is not a theorem"}
    if rec.get("sorry"):
        return {**out, "state": "pending", "reason": f"the proof of {eq['theorem']} uses sorry"}
    if rec.get("errors"):
        return {**out, "state": "pending",
                "reason": f"{eq['theorem']} fails a check: " + ", ".join(map(str, rec["errors"]))}
    return {**out, "state": "discharged", "reason": None}


# -- views -----------------------------------------------------------------------------------

def dependents(records, key: tuple[str, str]) -> list[dict]:
    """The requirements and findings that cite the choice `key` (claim, local id), each once."""
    want = {"claim": key[0], "choice": key[1]}
    return [{"claim": r["claim"], "record": r["id"], "kind": r["kind"],
             **({"requirement": r["local_id"]} if r.get("kind") == "requirement" else {})}
            for r in sorted(records, key=lambda r: (r.get("created_at") or "", r["id"]))
            if r.get("kind") in ("requirement", "finding")
            and want in (r.get("reading_choices") or [])]


def view(rec: dict, records, root=None, check_now: bool = False) -> dict:
    """A reading choice as the informed views show it: its readings, the one chosen and why,
    the requirements and findings that cite it, and its equivalence's state."""
    out = {"claim": rec["claim"], "choice": rec["local_id"], "record": rec["id"],
           "text": rec.get("text"), "readings": rec.get("readings") or [],
           "chosen": rec.get("chosen"), "reason": rec.get("reason"),
           "dependents": dependents(records, (rec["claim"], rec["local_id"])),
           "by": rec.get("created_by")}
    if rec.get("equivalence"):
        out["equivalence"] = equivalence(rec["equivalence"], root, check_now)
    return out


def views(records, root=None, check_now: bool = False, workspaces=None,
          ws_id: str | None = None) -> list[dict]:
    """Every reading choice of a workspace's records (`view`); with the working directory's
    `workspaces` and this workspace's id, each choice's dependents include the review reports
    that link it (`report_dependents`)."""
    records = list(records)
    out = [view(r, records, root, check_now) for _, r in sorted(choices(records).items())]
    if workspaces is not None and ws_id:
        for v in out:
            v["dependents"] = v["dependents"] + report_dependents(
                workspaces, ws_id, (v["claim"], v["choice"]))
    return out


def is_open(v: dict) -> bool:
    """Whether the choice `v` is open: no reading chosen yet."""
    return not v.get("chosen")


def chosen_text(v: dict) -> str:
    if is_open(v):
        return "open: no reading is chosen yet"
    return next((r["text"] for r in v.get("readings") or [] if r["id"] == v.get("chosen")),
                v.get("chosen") or "")


def equivalence_line(eq: dict) -> str:
    """An equivalence in words: pending or discharged, with its declaration and statement."""
    a, b = (eq.get("readings") or ["?", "?"])[:2]
    head = (f"discharged by {eq['theorem']}" if eq["state"] == "discharged"
            else f"pending {eq['theorem']}" + (f" ({eq['reason']})" if eq.get("reason") else ""))
    return (f"equivalence of readings {a} and {b}: {head}"
            + (f"; it states: {eq['statement']}" if eq.get("statement") else "")
            + ". No verdict moves between the readings: what it justifies is what it states.")


def lines(v: dict, pad: str = "  ") -> list[str]:
    """A reading choice for the terminal."""
    out = [f"{pad}reading choice {v['choice']} of {v['claim']}"
           + (f" ({v['text']})" if v.get("text") else "")
           + (": open, no reading is chosen yet" if is_open(v)
              else f": {v['chosen']}, {chosen_text(v)}. Reason: {v.get('reason')}")]
    for r in v.get("readings") or []:
        if is_open(v):
            out.append(f"{pad}  reading {r['id']}, {r['text']}")
        elif r["id"] != v.get("chosen"):
            out.append(f"{pad}  not chosen: {r['id']}, {r['text']}")
    if v.get("equivalence"):
        out.append(f"{pad}  {equivalence_line(v['equivalence'])}")
    for d in v.get("dependents") or []:
        out.append(f"{pad}  depended on by {d['claim']}, "
                   + (f"requirement {d['requirement']}" if d.get("requirement")
                      else report_words(d) if d.get("kind") == "report"
                      else f"{d['kind']} {d['record']}"))
    return out


def cite_line(c: dict, v: dict | None) -> str:
    """A requirement's or finding's dependence on a choice, in words."""
    if v is None:
        return f"depends on reading choice {c['choice']} of {c['claim']}, not in this workspace"
    if is_open(v):
        return f"depends on the reading of {c['claim']} in {c['choice']}, still open"
    eq = v.get("equivalence")
    return (f"depends on the reading of {c['claim']} chosen in {c['choice']}: {v['chosen']}, "
            f"{chosen_text(v)}"
            + (f"; {STATE_WORDS[eq['state']]} {eq['theorem']}" if eq else ""))


# -- review reports that rest on a choice (#673) --------------------------------------------------

def link(given: list[str], shown: list[dict]) -> list[dict]:
    """The choices a report links (`review submit --reading CLAIM:CHOICE`), each one the review's
    step 3 showed (`shown`: `Session.reading_choices`), with its workspace and its digest now.
    A choice is named by its claim and its local id, `CLAIM:CHOICE`."""
    out = []
    for g in given or []:
        claim, sep, lid = str(g).rpartition(":")
        if not sep or not claim or not lid:
            raise ChoiceError(f"{g!r}: name a reading choice as CLAIM:CHOICE")
        hits = [c for c in shown if c["claim"] == claim and c["choice"] == lid]
        if not hits:
            names = ", ".join(f"{c['claim']}:{c['choice']}" for c in shown) or "none"
            raise ChoiceError(f"{g}: not a reading choice the author's review showed for this "
                              f"unit (it showed: {names})")
        for c in hits:
            it = {"workspace": c.get("workspace"), "claim": claim, "choice": lid,
                  "sha256": digest(c)}
            if it not in out:
                out.append(it)
    return out


def report_dependents(workspaces, ws_id: str, key: tuple[str, str]) -> list[dict]:
    """The submitted review reports, in any of `workspaces` (`[(path, ws)]`), that link the
    choice `key` (claim, local id) of workspace `ws_id`, each with its unit, reviewer, time and
    the digest it linked."""
    out = []
    for _, ws in workspaces:
        for r in (ws.get("review") or {}).get("reports") or []:
            for c in r.get("reading_choices") or []:
                if (c.get("workspace"), c.get("claim"), c.get("choice")) != (ws_id, *key):
                    continue
                rv = r.get("reviewer") or {}
                out.append({"kind": "report", "claim": key[0],
                            "unit": (r.get("unit") or {}).get("id"),
                            "claims": (r.get("unit") or {}).get("claims") or [],
                            "reviewer": rv.get("name") or rv.get("id"),
                            "submitted_at": r.get("submitted_at"), "sha256": c.get("sha256")})
    return out


def report_words(d: dict) -> str:
    """A report that rests on a choice, in words."""
    return (f"the review of {d.get('unit')} by {d.get('reviewer')}"
            + (f", submitted {str(d['submitted_at'])[:10]}" if d.get("submitted_at") else ""))


def since(link_: dict, v: dict | None) -> str | None:
    """How the choice a report linked stands now (`v`, its view, or None when no workspace has
    it): None when it is as it was linked; else `settled` (it was open and a reading is chosen
    now), `changed` (its readings or the one chosen changed), `open` (still or again open) or
    `missing`."""
    if v is None:
        return "missing"
    if link_.get("sha256") == digest(v):
        return "open" if is_open(v) else None
    if is_open(v):
        return "open"
    was_open = link_.get("sha256") == digest({"readings": v.get("readings"), "chosen": None})
    return "settled" if was_open else "changed"


def current(work_dir: Path) -> dict[tuple, dict]:
    """The reading choices the workspaces of `work_dir` record now, by (workspace, claim, local
    id) (`views`)."""
    from . import workspace as wsp
    out = {}
    for _, ws in wsp.list_all(work_dir):
        for v in views((ws.get("records") or {}).values()):
            out[(ws.get("id"), v["claim"], v["choice"])] = v
    return out


def rests_on(r: dict, now: dict) -> list[dict]:
    """The reading choices report `r` rests on (#673), as the reader shows them beside its
    verdict: each choice, its reviewer, how it stands now (`chosen` and its text, or open) and
    whether a new decision is invited (`since`: `settled`, `changed`, `missing`, or None)."""
    rv = r.get("reviewer") or {}
    out = []
    for c in r.get("reading_choices") or []:
        v = now.get((c.get("workspace"), c.get("claim"), c.get("choice")))
        out.append({"claim": c.get("claim"), "choice": c.get("choice"),
                    "reviewer": rv.get("name") or rv.get("id"),
                    "open": v is None or is_open(v),
                    "chosen": None if v is None or is_open(v) else v.get("chosen"),
                    "chosen_text": None if v is None or is_open(v) else chosen_text(v),
                    "since": since(c, v)})
    return out


def for_evidence(body: dict, root: Path, work_dir: Path) -> dict[tuple[str, int], list[dict]]:
    """For each current review of a proposition in the assessment `body` whose archived record
    (`review_missing.record_of`) rests on reading choices, how they stand now (`rests_on`), by
    its marker's place (file, line). A display: no status reads it."""
    from .review_missing import record_of
    out: dict[tuple[str, int], list[dict]] = {}
    now = None
    for c in (body.get("assessment") or {}).get("claims") or []:
        for cl in c.get("clauses") or []:
            for m in ((cl.get("spec_review") or {}).get("current") or []):
                got = record_of(m, root)
                if not got or not got[0].get("reading_choices"):
                    continue
                now = current(work_dir) if now is None else now
                out[(m.get("file"), m.get("line"))] = rests_on(got[0], now)
    return out

