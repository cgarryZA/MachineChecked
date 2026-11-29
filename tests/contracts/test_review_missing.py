"""#694: beside a coverage of part of the claim, the reviewer's own words for what is missing,
attributed to their report: in zero configuration from the report, in a full assessment from the
record a promoted marker links. A display: the statuses are the same with the record or without
it, and a record that is not the marker's gives nothing."""

import json

from conftest import build, needs_lean, needs_tex
from prooflens import promote as pr
from prooflens import review_missing as rm

SAID = "The reverse implication remains open: the Lean proves only that A implies B."
REVIEWER = {"id": "human:Test-Referee", "kind": "human", "name": "Test Referee", "model": None,
            "same_family_as_author": "no", "identity": "self-declared"}


def partial(detail="", comparison="Item by item, the forward direction matches."):
    return {"correspondence": {"coverage": "partial", "basis": "direct"},
            "verdict": {"value": "faithful", "detail": detail},
            "comparison": {"text": comparison}, "reviewer": REVIEWER,
            "submitted_at": "2026-01-01T10:06:00Z"}


def test_the_detail_or_else_the_comparison_attributed_to_its_reviewer():
    assert rm.of_report(partial(detail=SAID)) == {
        "text": SAID, "from": "detail", "reviewer": "Test Referee",
        "submitted_at": "2026-01-01T10:06:00Z"}
    got = rm.of_report(partial(comparison=SAID))
    assert (got["text"], got["from"]) == (SAID, "comparison")
    assert rm.words(got) == f"What is missing, as Test Referee says on 2026-01-01: “{SAID}”"
    # Only beside a coverage of part of the claim, and only when the reviewer said something.
    full = {**partial(detail=SAID), "correspondence": {"coverage": "full", "basis": "direct"}}
    assert rm.of_report(full) is None
    assert rm.of_report({**partial(detail=SAID), "correspondence": None}) is None
    assert rm.of_report(partial(detail="", comparison=" ")) is None


def test_an_archived_record_counts_only_when_it_is_the_marker_s(tmp_path):
    (tmp_path / "reviews/reports").mkdir(parents=True)
    record = {**partial(detail=SAID), "unit": {"name": "Toy.Spec.iff"},
              "pins": {"legacy_hash": "a" * 32, "fingerprint": "pl-fp-v1:x",
                       "source_sha256": {"T:thm:iff": "b" * 64}}}
    path = tmp_path / "reviews/reports/r.json"
    path.write_text(json.dumps(record))
    marker = {"name": "Toy.Spec.iff", "hash": "a" * 32, "file": "reviews/T.md", "line": 3,
              "source": {"T:thm:iff": "b" * 64},
              "text": "Review by human:Test-Referee: faithful (report `reports/r.json`)."}
    got = rm.archived(marker, tmp_path)
    assert got == {**rm.of_report(record), "report": "reports/r.json"}
    assert rm.archived({**marker, "hash": "c" * 32}, tmp_path) is None
    assert rm.archived({**marker, "name": "Toy.Spec.other"}, tmp_path) is None
    assert rm.archived({**marker, "source": {"T:thm:iff": "d" * 64}}, tmp_path) is None
    assert rm.archived({**marker, "text": "Review by someone: faithful."}, tmp_path) is None
    path.write_text("not json")
    assert rm.archived(marker, tmp_path) is None
    path.unlink()
    assert rm.archived(marker, tmp_path) is None


def test_a_zero_configuration_report_carries_it():
    from prooflens.simple import review_view
    r = {**partial(detail=SAID), "pins": {}, "reading": {"text": "My reading."}}
    view = review_view(r, [], {"id": "T:thm:iff", "source_sha256": None})
    assert view["missing"] == rm.of_report(r)
    assert "missing" not in review_view({**r, "correspondence": None}, [],
                                        {"id": "T:thm:iff", "source_sha256": None})


def _claims(cfg):
    data = cfg.out_dir / "site/data"
    index = json.loads((data / "index.json").read_text())
    return index, {c["id"]: c for c in index["claims"]}


def _reviews(cfg, c):
    chunk = json.loads((cfg.out_dir / "site/data/claims" / c["file"]).read_text())
    return [r for cl in chunk["clauses"] for r in (cl.get("spec_review") or {}).get("current", [])]


@needs_lean
@needs_tex
def test_a_promoted_review_shows_what_is_missing_and_changes_no_status(toy, tmp_path):
    from test_promote import report, queue, promote_all, statuses
    index, _, cfg = build(toy)
    units = {u["name"]: u for u in queue(cfg)["units"]}
    names = ["Toy.PaperSpec.thm_triangle", "Toy.triangle", "Toy.triangle._f",
             "Toy.triangle.match_1"]
    reports = [report(index, units[n]) for n in names]
    reports[0]["correspondence"] = {"coverage": "partial", "basis": "direct"}
    reports[0]["comparison"]["text"] = SAID
    # The maintainer's plan says it, in the reviewer's words.
    assert pr.missing_text(reports[0]) == \
        f"What is missing, as Test Referee says on 2026-01-01: “{SAID}”"
    assert pr.missing_text(reports[1]) is None
    stems = promote_all(cfg, reports)
    with_record = statuses(cfg)
    idx, claims = _claims(cfg)
    tri = claims["T:thm:triangle"]
    rec = next(r for r in _reviews(cfg, tri) if r["name"] == "Toy.PaperSpec.thm_triangle")
    stem = next(s for s in stems if "thm_triangle" in s)
    want = {"text": SAID, "from": "comparison", "reviewer": "Test Referee",
            "submitted_at": "2026-01-01T10:06:00Z", "report": f"reports/{stem}.json"}
    assert rec["missing"] == want
    assert len(tri["missing"]) == 1
    assert {k: tri["missing"][0][k] for k in want} == want
    assert tri["missing"][0]["name"] == "Toy.PaperSpec.thm_triangle"
    # Only the review of part of the claim says so.
    assert all("missing" not in r for c in claims.values() for r in _reviews(cfg, c)
               if r is not rec and r["name"] != "Toy.PaperSpec.thm_triangle")

    # A record that is not the marker's (another hash pinned), or none: nothing is shown, and
    # every status is as it was.
    path = pr.reports_dir(cfg) / f"{stem}.json"
    kept = path.read_text()
    tampered = json.loads(kept)
    tampered["pins"]["legacy_hash"] = "0" * 32
    tampered["pins"]["fingerprint"] = None
    path.write_text(json.dumps(tampered))
    assert statuses(cfg) == with_record
    _, claims = _claims(cfg)
    assert all("missing" not in r for r in _reviews(cfg, claims["T:thm:triangle"]))
    assert "missing" not in claims["T:thm:triangle"]
    path.unlink()
    assert statuses(cfg) == with_record
    _, claims = _claims(cfg)
    assert all("missing" not in r for r in _reviews(cfg, claims["T:thm:triangle"]))
    path.write_text(kept)
    assert statuses(cfg) == with_record
    _, claims = _claims(cfg)
    assert claims["T:thm:triangle"]["missing"][0]["text"] == SAID
    # `check --json` gives it on the claim, attributed.
    from prooflens import cli
    import contextlib
    import io
    out = io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.suppress(SystemExit):
        cli.main(["check", "--json", "-c", str(toy / "machinechecked.toml")])
    doc = json.loads(out.getvalue())
    got = next(c for c in doc["claims"] if c["id"] == "T:thm:triangle")["missing"]
    assert {k: got[0][k] for k in want} == want
