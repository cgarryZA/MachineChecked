"""What a reviewer says is missing beside a coverage of part of a claim (display only).

A reviewer who records that a unit's Lean states part of the claim (`correspondence.coverage`
`partial`) explains what is left out in the verdict's detail, or else in the comparison: "the
reverse implication remains open". That text is shown beside the partial coverage, in the
reviewer's words, attributed to the report it comes from: its reviewer, the time it was
submitted and, for a promoted review, its archived record. It is entered once, in the report,
and read from there.

Nothing here computes or changes a status. In a full assessment the text is read when the site
data is written, from the record a promoted marker links (``Review by …(report
`reports/STEM.json`).``), and only when that record is the one the marker records: it reviewed
the marker's declaration at the marker's hash, and read each passage the marker says it read at
the digest the marker records. A record that is missing, unreadable or of another review gives
nothing, and the marker shows what it shows without it.
"""

from __future__ import annotations

import json
import os
import re
from pathlib import Path

from .review_sources import report_digests

# The record a promoted marker's `Review by` line links (`promote.review_by_line`).
RECORD = re.compile(r"\(report `([^`\n]+)`\)\.[ \t]*$", re.M)


def _text(v) -> str | None:
    return v.strip() if isinstance(v, str) and v.strip() else None


def of_report(r: dict) -> dict | None:
    """What report `r` says is missing, when it records a coverage of part of the claim: the
    verdict's detail, else the comparison (`from` says which), with the reviewer and the time
    the report was submitted. None otherwise, or when it says nothing."""
    cor = r.get("correspondence") if isinstance(r, dict) else None
    if not isinstance(cor, dict) or cor.get("coverage") != "partial":
        return None
    detail = _text((r.get("verdict") or {}).get("detail"))
    comparison = _text((r.get("comparison") or {}).get("text"))
    said, source = (detail, "detail") if detail else (comparison, "comparison")
    if not said:
        return None
    rv = r.get("reviewer") or {}
    return {"text": said, "from": source,
            "reviewer": _text(rv.get("name")) or _text(rv.get("id")) or "unknown",
            "submitted_at": _text(r.get("submitted_at"))}


def words(m: dict) -> str:
    """What is missing, as the reviewer says it, attributed: the reviewer's words quoted, never
    the tool's own judgement."""
    when = f" on {m['submitted_at'][:10]}" if m.get("submitted_at") else ""
    return f"What is missing, as {m['reviewer']} says{when}: \u201c{m['text']}\u201d"


def _matches(record: dict, marker: dict) -> bool:
    """Whether the archived `record` is the report `marker` was promoted from: it reviewed the
    marker's declaration at the marker's hash (the legacy hash or the fingerprint it pinned),
    and read every passage the marker says it read at the digest the marker records."""
    pins = record.get("pins") or {}
    name, h = marker.get("name"), marker.get("hash")
    unit = (record.get("unit") or {}).get("name")
    pinned = {pins.get("legacy_hash"), pins.get("fingerprint")} if name == unit else set()
    pinned.add((pins.get("fingerprints") or {}).get(name) if isinstance(name, str) else None)
    if not isinstance(h, str) or h not in pinned - {None}:
        return False
    read = report_digests(record) or {}
    return all(read.get(cid) == d for cid, d in (marker.get("source") or {}).items())


def record_of(marker: dict, root: Path) -> tuple[dict, str] | None:
    """The archived record the promoted review `marker` (a marker record, its file relative to
    `root`) links, with the link as its line gives it; None when the marker links no record,
    the record cannot be read, or it is not the marker's (`_matches`)."""
    m = RECORD.search(marker.get("text") or "")
    if not m or not isinstance(marker.get("file"), str):
        return None
    link = m.group(1)
    path = Path(link) if os.path.isabs(link) else (Path(root) / marker["file"]).parent / link
    try:
        record = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    if not isinstance(record, dict) or not _matches(record, marker):
        return None
    return record, link


def archived(marker: dict, root: Path) -> dict | None:
    """What the promoted review `marker` (a marker record, `reviews.Review.to_json`, its file
    relative to `root`) says is missing, from the record its line links, with that record's
    path (`report`, as the line names it); None when the marker links no record, the record
    cannot be read or is not the marker's, or it records no coverage of part of the claim."""
    got = record_of(marker, root)
    if got is None:
        return None
    record, link = got
    out = of_report(record)
    return {**out, "report": link} if out else None


def for_evidence(body: dict, root: Path) -> dict[tuple[str, int], dict]:
    """For each current review of a proposition in the assessment `body`, what it says is
    missing, by its marker's place (file, line)."""
    out: dict[tuple[str, int], dict] = {}
    for c in (body.get("assessment") or {}).get("claims") or []:
        for cl in c.get("clauses") or []:
            for r in ((cl.get("spec_review") or {}).get("current") or []):
                got = archived(r, root)
                if got:
                    out[(r.get("file"), r.get("line"))] = got
    return out
