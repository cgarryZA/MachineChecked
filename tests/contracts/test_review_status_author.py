"""`review status` lists the queue's units that are not open for this reviewer, with why
(#808), and `review author --json` begins with the unit's own account, or says plainly that it
has none (#807). The site is the synthetic full assessment of `test_review_withholds_outcome`;
nothing here builds Lean."""

import json

import pytest

from prooflens import cli
from prooflens import compare as cmp
from prooflens import review_cli as rc
from test_review_withholds_outcome import FIXED_UNIT, TEXTS, UNIT, WHO, write_spec_site


@pytest.fixture
def work(tmp_path, monkeypatch):
    data = write_spec_site(tmp_path)
    work = data.parent.parent
    monkeypatch.setattr(cli, "_built_work", lambda a: (work, work.parent))
    for name, text in TEXTS.items():
        (tmp_path / name).write_text(text)
    return work


def step(capsys, *args):
    cli.main(["review", *args, *WHO])
    return capsys.readouterr().out


def full_review(capsys, tmp_path, uid):
    step(capsys, "read", uid)
    step(capsys, "lock", uid, str(tmp_path / "reading.md"))
    step(capsys, "show", uid)
    step(capsys, "decide", uid, "faithful", str(tmp_path / "comparison.md"))
    step(capsys, "author", uid)
    step(capsys, "submit", uid, str(tmp_path / "none.md"))


def mark_reviewed(work, uid):
    """The queue's unit `uid` reviewed, with an accepted marker on its claims' records."""
    data = work / "site" / "data"
    qp = data / "review-queue.json"
    q = json.loads(qp.read_text())
    u = next(x for x in q["units"] if x["id"] == uid)
    u["state"] = "reviewed"
    qp.write_text(json.dumps(q))
    for c in u["claims"]:
        cp = data / "claims" / c["file"]
        ch = json.loads(cp.read_text())
        for cl in ch["clauses"]:
            if cl.get("spec") == u["name"]:
                cl["spec_review"] = {"state": "reviewed", "stale": [], "current": [
                    {"by": "human:Other-Referee", "kind": "human", "hash": "abc123",
                     "text": "SECRET-REVIEW-TEXT"}]}
        cp.write_text(json.dumps(ch))


def test_status_lists_the_units_not_open_for_this_reviewer_and_why(work, tmp_path, capsys):
    mark_reviewed(work, UNIT)
    full_review(capsys, tmp_path, FIXED_UNIT)
    doc = json.loads(step(capsys, "status", "--json"))
    assert doc["open"] == []
    rows = {r["unit"]: r for r in doc["not_open"]}
    assert rows[UNIT] == {"unit": UNIT, "reason": "reviewed", "markers": [
        {"by": "human:Other-Referee", "kind": "human", "hash": "abc123"}]}
    assert rows[FIXED_UNIT]["reason"] == "reported"
    assert rows[FIXED_UNIT]["report"]["verdict"] == "faithful"
    assert rows[FIXED_UNIT]["report"]["submitted_at"]
    text = step(capsys, "status")
    assert f"{UNIT}: reviewed (human:Other-Referee at abc123)" in text
    assert f"{FIXED_UNIT}: you reported it" in text
    # A marker's text is never shown here.
    assert "SECRET-REVIEW-TEXT" not in text + json.dumps(doc)


def test_a_reviewed_definition_is_listed_with_the_markers_on_its_records(work, capsys):
    """A definition's markers are on its declaration records, a structure's members' on each."""
    data = work / "site" / "data"
    marker = {"by": "human:Def-Referee", "kind": "human", "hash": "def456",
              "text": "SECRET-DEF-REVIEW"}
    for name, mark in (("Syn.Pair", marker), ("Syn.Pair.fst", {**marker, "hash": "fst789"})):
        (data / "decls" / f"{name}.json").write_text(json.dumps(
            {"name": name, "kind": "def", "review": {"state": "reviewed", "current": [mark]}}))
    qp = data / "review-queue.json"
    q = json.loads(qp.read_text())
    q["units"].append({"id": "def:Syn.Pair", "kind": "def", "name": "Syn.Pair",
                       "lean": ["Syn.Pair", "Syn.Pair.fst"], "claims": [], "papers": [],
                       "state": "reviewed", "reason": "Short"})
    qp.write_text(json.dumps(q))
    doc = json.loads(step(capsys, "status", "--json"))
    (row,) = [r for r in doc["not_open"] if r["unit"] == "def:Syn.Pair"]
    assert row == {"unit": "def:Syn.Pair", "reason": "reviewed", "markers": [
        {"by": "human:Def-Referee", "kind": "human", "hash": "def456"},
        {"by": "human:Def-Referee", "kind": "human", "hash": "fst789"}]}
    text = step(capsys, "status")
    assert "def:Syn.Pair: reviewed" in text and "SECRET-DEF-REVIEW" not in text


def test_author_json_begins_with_the_units_own_account(work, tmp_path, capsys):
    step(capsys, "read", UNIT)
    step(capsys, "lock", UNIT, str(tmp_path / "reading.md"))
    step(capsys, "show", UNIT)
    step(capsys, "decide", UNIT, "faithful", str(tmp_path / "comparison.md"))
    pk = json.loads(step(capsys, "author", UNIT, "--json"))
    assert list(pk)[0] == "unit_account"
    own = pk["unit_account"]
    assert own["recorded"] is True and own["message"] is None and own["author_review"]
    assert "claims" in pk["related"] and "claims" not in pk["interpretations"]


def test_author_json_says_plainly_when_the_unit_has_no_account(work, tmp_path, capsys,
                                                               monkeypatch):
    data = work / "site" / "data"
    q = json.loads((data / "review-queue.json").read_text())
    for u in q["units"]:
        if u["id"] == UNIT:
            u["author_review"] = []
    (data / "review-queue.json").write_text(json.dumps(q))
    monkeypatch.setattr(cmp, "unit_account", lambda unit, chunks: [])
    step(capsys, "read", UNIT)
    step(capsys, "lock", UNIT, str(tmp_path / "reading.md"))
    step(capsys, "show", UNIT)
    step(capsys, "decide", UNIT, "faithful", str(tmp_path / "comparison.md"))
    pk = json.loads(step(capsys, "author", UNIT, "--json"))
    own = pk["unit_account"]
    assert own["recorded"] is False and own["message"] == rc.NO_AUTHOR_ACCOUNT
    assert own["author_review"] == [] and own["account"] == [] and own["ledger"] == []
