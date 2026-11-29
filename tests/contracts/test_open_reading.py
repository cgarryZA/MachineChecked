"""#673: a reading the reviewer cannot settle stays open, and the reviews that rest on it are
found. A `reading choice` with no reading chosen is open; choosing it later makes what cites it
due, and rewrites nothing. A review report links the choices its verdict rests on at `submit`,
after the author's review showed them (never before); the choice's dependents list the report;
promotion refuses a report linked to an open choice, and once the reading is chosen shows it
beside the reviewer's comparison, saying so plainly when it changed since. Choosing a reading
changes no verdict and promotes nothing. Nothing here builds Lean."""

import json
from pathlib import Path

import pytest

from prooflens import promote as pr
from prooflens import reading_choice as rcm
from prooflens import review_cli as rc
from prooflens import workspace as wsp
from test_reading_choice import CHOICE, DEPENDENT, update, view, work  # noqa: F401
from test_requirements import opened, put
from test_review_withholds_outcome import UNIT, write_spec_site

OPEN = {k: v for k, v in CHOICE.items() if k not in ("chosen", "reason", "equivalence")}


def test_a_choice_with_no_reading_chosen_is_open(work):  # noqa: F811
    p = opened(work)
    # A reading chosen needs its reason, and a reason needs a reading.
    for rec, why in (({**OPEN, "chosen": "uniform"}, "why that reading is chosen"),
                     ({**OPEN, "reason": "Because."}, "for a choice left open")):
        with pytest.raises(wsp.WorkspaceError, match=why):
            update(work, p, [put(rec)])
    update(work, p, [put(OPEN), *DEPENDENT])
    v = view(work, p)
    (c,) = v["reading_choices"]
    assert (c["chosen"], c["reason"]) == (None, None) and rcm.is_open(c)
    assert c["lines"][0].endswith(": open, no reading is chosen yet")
    assert c["dependents"][0]["requirement"] == "r1"
    lemma = v["claims"]["P:lem:bound"]
    (r,) = [x for x in lemma["reading"]["requirements"] if x["local_id"] == "r1"]
    assert r["cites"][0]["line"] == "depends on the reading of P:def:sol in bounded, still open"


def test_choosing_an_open_reading_makes_what_cites_it_due_and_rewrites_nothing(work):  # noqa: F811
    p = opened(work)
    update(work, p, [put(OPEN), *DEPENDENT])
    rev = wsp.read(p)["records"]["f-bd"]["rev"]
    update(work, p, [{"op": "submit", "id": "f-bd", "base_rev": rev}])
    before = json.dumps(wsp.read(p)["records"]["f-bd"], sort_keys=True)
    assert view(work, p)["claims"]["P:lem:bound"]["findings"][0]["currency"]["state"] == \
        "current"
    choice = wsp.read(p)["records"]["c-bounded"]
    update(work, p, [put({**OPEN, "chosen": "uniform", "reason": "Lemma 1.1 needs it."},
                         choice["rev"])])
    f = view(work, p)["claims"]["P:lem:bound"]["findings"][0]
    assert f["currency"]["state"] == "stale"
    assert json.dumps(wsp.read(p)["records"]["f-bd"], sort_keys=True) == before


# -- a review that rests on a reading ------------------------------------------------------------

COMPARISON = "Faithful if P is read for every n; under the other reading, narrower."


@pytest.fixture
def review(tmp_path):
    """The synthetic full assessment of `test_review_withholds_outcome.py`, with a second
    auditor's open choice of the definition of P that Proposition 1 cites, and a reviewer at
    step 2 of Proposition 1's unit."""
    data = write_spec_site(tmp_path)
    work = data.parent.parent
    auditor = rc.parse_reviewer("human:Second-Auditor")
    ws = wsp.open_for(work, auditor, "informed")
    wsp.update(ws, [
        {"op": "put", "record": {"id": "c-q", "kind": "requirement", "claim": "S:def:p",
                                 "local_id": "q", "form": "reading choice",
                                 "text": "whether P allows exceptions",
                                 "readings": [{"id": "none", "text": "no exception"},
                                              {"id": "finite", "text": "finitely many"}]}},
        {"op": "put", "record": {"kind": "requirement", "claim": "S:prop:p", "local_id": "rq",
                                 "form": "conclusion", "text": "P(n), as Definition P reads",
                                 "reading_choices": [{"claim": "S:def:p", "choice": "q"}]}}],
        None, None, auditor["id"])
    s = rc.Session(work, rc.parse_reviewer("human:Blind-Referee"))
    s.begin(UNIT)
    s.lock(UNIT, "For every natural number n the synthetic property holds.")
    s.show(UNIT, as_json=True)
    s.decide(UNIT, "faithful", COMPARISON)
    return work, ws, s


def _choose(ws: Path, chosen: str) -> None:
    rec = wsp.read(ws)["records"]["c-q"]
    wsp.update(ws, [{"op": "put", "base_rev": rec["rev"],
                     "record": {**{k: rec[k] for k in ("id", "kind", "claim", "local_id",
                                                       "form", "text", "readings")},
                                "chosen": chosen, "reason": "The paper's Section 2 says so."}}],
               None, None, "human:Second-Auditor")


def test_a_report_links_a_reading_only_after_the_author_s_review(review):
    work, ws, s = review
    # Before step 3 nothing of the choices is offered, and no link is taken.
    with pytest.raises(rc.ReviewError, match="read the author's review first"):
        s.submit(UNIT, "none", None, ["S:def:p:q"])
    s.author(UNIT)
    shown = {f"{c['claim']}:{c['choice']}" for c in s.reading_choices(s.unit(UNIT))}
    assert "S:def:p:q" in shown
    with pytest.raises(rc.ReviewError, match="not a reading choice the author's review showed"):
        s.submit(UNIT, "none", None, ["S:def:p:elsewhere"])
    with pytest.raises(rc.ReviewError, match="name a reading choice as CLAIM:CHOICE"):
        s.submit(UNIT, "none", None, ["q"])
    r = s.submit(UNIT, "none", None, ["S:def:p:q"])
    (link,) = r["reading_choices"]
    v = rcm.current(work)[(link["workspace"], "S:def:p", "q")]
    assert link == {"workspace": link["workspace"], "claim": "S:def:p", "choice": "q",
                    "sha256": rcm.digest(v)}
    assert link["workspace"]
    assert r["verdict"]["value"] == "faithful" and r["comparison"]["text"] == COMPARISON
    # The choice's dependents list the report, with its unit.
    every = wsp.list_all(work)
    (q,) = [c for _, w in every for c in rcm.views(w["records"].values(), None, False, every,
                                                    w["id"]) if c["choice"] == "q"]
    reps = [d for d in q["dependents"] if d["kind"] == "report"]
    assert [(d["unit"], d["reviewer"]) for d in reps] == [(UNIT, "Blind Referee")]
    assert any("the review of " + UNIT in ln for ln in rcm.lines(q))


def test_promotion_refuses_an_open_reading_and_shows_a_chosen_one(review):
    work, ws, s = review
    s.author(UNIT)
    r = s.submit(UNIT, "none", None, ["S:def:p:q"])
    kept = json.dumps(r, sort_keys=True)
    now = rcm.current(work)
    (why,) = pr.reading_refusals(r, now)
    assert why.startswith("the verdict rests on the reading choice q of S:def:p, which is "
                          "still open: settle the reading first.")
    assert COMPARISON in why
    assert pr.reading_lines(r, now) == []
    assert rcm.rests_on(r, now)[0] == {"claim": "S:def:p", "choice": "q",
                                       "reviewer": "Blind Referee", "open": True,
                                       "chosen": None, "chosen_text": None, "since": "open"}
    # Choosing the reading changes no verdict and promotes nothing: the report is as it was,
    # and no review file was written.
    _choose(ws, "finite")
    now = rcm.current(work)
    assert pr.reading_refusals(r, now) == []
    assert pr.reading_lines(r, now) == [
        "rests on the reading choice q of S:def:p: now finite, finitely many",
        "the choice was open when the reviewer linked it: read the reviewer's comparison "
        "against the reading chosen since"]
    assert rcm.rests_on(r, now)[0]["since"] == "settled"
    reports = rc.Session(work, rc.parse_reviewer("human:Blind-Referee")).work["reports"]
    assert json.dumps(reports[-1], sort_keys=True) == kept
    assert not list(work.parent.rglob("*.md"))
    # A choice that changes after a report linked it chosen is said plainly.
    (link,) = r["reading_choices"]
    v = now[(link["workspace"], "S:def:p", "q")]
    linked_chosen = {**r, "reading_choices": [{**link, "sha256": rcm.digest(v)}]}
    assert pr.reading_lines(linked_chosen, now) == [
        "rests on the reading choice q of S:def:p: now finite, finitely many"]
    _choose(ws, "none")
    now = rcm.current(work)
    assert pr.reading_lines(linked_chosen, now)[1] == (
        "the choice changed after the reviewer linked it: the reviewer judged it as it was then")
    assert rcm.rests_on(linked_chosen, now)[0]["since"] == "changed"
    # A choice no workspace records any more refuses the report too.
    assert pr.reading_refusals(r, {})[0].startswith(
        "the verdict rests on the reading choice q of S:def:p, which no workspace here records")


def test_the_review_page_is_offered_the_choices_at_its_author_step_and_links_them(review):
    work, ws, s = review
    post = rc.api(work, work / "site" / "data")[1]["/api/review"]
    who = {"reviewer": "human:Blind-Referee"}
    st = post({**who, "action": "author", "unit": UNIT})
    assert [(c["claim"], c["choice"]) for c in st["reading_choices"]
            if c["choice"] == "q"] == [("S:def:p", "q")]
    # What the page ticks is kept in the draft, and the report links it.
    post({**who, "action": "edit", "unit": UNIT, "stage": "author",
          "fields": {"readings": ["S:def:p:q"]}})
    with pytest.raises(rc.ReviewError, match="CLAIM:CHOICE"):
        post({**who, "action": "edit", "unit": UNIT, "stage": "author",
              "fields": {"readings": "S:def:p:q"}})
    r = post({**who, "action": "submit", "unit": UNIT, "disagreements": "none"})["report"]
    assert [(c["claim"], c["choice"]) for c in r["reading_choices"]] == [("S:def:p", "q")]


def test_the_claim_view_is_told_how_a_linked_reading_stands(review, tmp_path):
    work, ws, s = review
    s.author(UNIT)
    r = s.submit(UNIT, "none", None, ["S:def:p:q"])
    # Zero configuration: the report as the claim view shows it.
    from prooflens.simple import review_view
    claim = {"id": "S:prop:p", "source_sha256": None}
    assert review_view(r, [], claim, rcm.current(work))["rests_on"][0]["since"] == "open"
    # A full assessment: from the archived record a promoted marker links, when it is that
    # marker's (`review_missing.record_of`).
    root = tmp_path / "proj"
    (root / "reviews" / "reports").mkdir(parents=True)
    pins = {**r["pins"], "legacy_hash": "a" * 32}
    (root / "reviews" / "reports" / "q.json").write_text(json.dumps({**r, "pins": pins}))
    marker = {"name": r["unit"]["name"], "hash": "a" * 32, "file": "reviews/S.md", "line": 4,
              "text": "Review by human:Blind-Referee: faithful (report `reports/q.json`)."}
    body = {"assessment": {"claims": [{"clauses": [{"spec_review": {"current": [marker]}}]}]}}
    _choose(ws, "finite")
    got = rcm.for_evidence(body, root, work)
    assert got[("reviews/S.md", 4)][0]["since"] == "settled"
    assert got[("reviews/S.md", 4)][0]["chosen"] == "finite"
    assert rcm.for_evidence(body, root, work) and not rcm.for_evidence(
        {"assessment": {"claims": [{"clauses": [{"spec_review": {"current": [
            {**marker, "hash": "b" * 32}]}}]}]}}, root, work)


def test_review_status_groups_the_units_by_the_reading_they_rest_on(review):
    from prooflens.cli import _status_reading_lines, _status_readings
    from test_review_withholds_outcome import FIXED_UNIT
    work, ws, s = review
    s.author(UNIT)
    s.submit(UNIT, "none", None, ["S:def:p:q"])
    s.begin(FIXED_UNIT)
    s.lock(FIXED_UNIT, "With the hypothesis 0 < n, P(n) holds.")
    s.show(FIXED_UNIT, as_json=True)
    s.decide(FIXED_UNIT, "faithful to the correction", COMPARISON)
    s.author(FIXED_UNIT)
    s.submit(FIXED_UNIT, "none", None, ["S:def:p:q"])
    (g,) = _status_readings(s)
    assert (g["claim"], g["choice"], g["state"], g["chosen"]) == ("S:def:p", "q", "open", None)
    assert [(u["unit"], u["since"], u["new_decision"]) for u in g["units"]] == [
        (UNIT, "open", False), (FIXED_UNIT, "open", False)]
    lines = _status_reading_lines([g])
    assert lines[1].startswith("    q of S:def:p (workspace ") and \
        lines[1].endswith(": open, no reading is chosen yet")
    assert lines[2].startswith(f"      {UNIT} (Blind Referee, ")
    # Once the reading is chosen, both units are invited to a new decision; nothing else moves.
    _choose(ws, "finite")
    (g,) = _status_readings(s)
    assert (g["state"], g["chosen"]) == ("chosen", "finite")
    assert [(u["unit"], u["since"], u["new_decision"]) for u in g["units"]] == [
        (UNIT, "settled", True), (FIXED_UNIT, "settled", True)]
    lines = _status_reading_lines([g])
    assert lines[1].endswith(": chosen: finite, finitely many")
    assert all(ln.endswith("chosen since the review linked it: a new decision is invited")
               for ln in lines[2:])
    assert [r["verdict"]["value"] for r in s.work["reports"]] == [
        "faithful", "faithful to the correction"]
