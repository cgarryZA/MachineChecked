"""One reading for several statement units of the same passage, with a note for each locked
with it (#803). The site is the synthetic full assessment of `test_review_withholds_outcome`,
whose two statement units are the clauses of one claim; nothing here builds Lean."""

import json

import pytest

from prooflens import cli
from prooflens import promote as pr
from prooflens import review_cli as rc
from test_review_withholds_outcome import FIXED_UNIT, TEXTS, UNIT, WHO, write_spec_site


@pytest.fixture
def work(tmp_path, monkeypatch):
    data = write_spec_site(tmp_path)
    work = data.parent.parent
    monkeypatch.setattr(cli, "_built_work", lambda a: (work, work.parent))
    for name, text in TEXTS.items():
        (tmp_path / name).write_text(text)
    (tmp_path / "note.md").write_text("For the corrected clause: positive n only.")
    (tmp_path / "other.md").write_text("A note written after seeing the Lean.")
    return work


def step(capsys, *args, code=None):
    capsys.readouterr()
    try:
        cli.main(["review", *args, *WHO])
    except SystemExit as e:
        assert code is not None and e.code == code, capsys.readouterr()
    out = capsys.readouterr()
    return out.out + out.err


def session(work):
    return rc.Session(work, rc.parse_reviewer(WHO[1]))


def test_two_clauses_of_one_passage_share_a_reading_each_with_its_note(work, tmp_path, capsys):
    step(capsys, "read", UNIT, "--with", FIXED_UNIT)
    step(capsys, "lock", UNIT, str(tmp_path / "reading.md"), "--with", FIXED_UNIT,
         "--note", f"{FIXED_UNIT}={tmp_path / 'note.md'}")
    s = session(work)
    a, b = s.work["drafts"][UNIT], s.work["drafts"][FIXED_UNIT]
    assert a["reading"] == b["reading"] and a["locked_at"] == b["locked_at"]
    assert a["locked_with"] == [FIXED_UNIT] and b["locked_with"] == [UNIT]
    assert "note" not in a and b["note"].startswith("For the corrected clause")
    # Once the Lean is shown, the note cannot be changed: the reading is locked.
    step(capsys, "show", FIXED_UNIT)
    said = step(capsys, "lock", FIXED_UNIT, str(tmp_path / "reading.md"),
                "--note", f"{FIXED_UNIT}={tmp_path / 'other.md'}", code=2)
    assert "step" in said
    step(capsys, "decide", FIXED_UNIT, "faithful", str(tmp_path / "comparison.md"))
    step(capsys, "author", FIXED_UNIT)
    step(capsys, "submit", FIXED_UNIT, str(tmp_path / "none.md"))
    (r,) = session(work).work["reports"]
    assert r["reading"]["note"].startswith("For the corrected clause") and r["reading"]["note_sha256"]
    assert "Note for this unit: For the corrected clause" in pr.report_text(r)
    out = tmp_path / "reports.json"
    step(capsys, "export", "--out", str(out))
    assert json.loads(out.read_text())["reports"][0]["reading"]["note"]


def test_a_note_changed_after_its_lock_is_refused(work, tmp_path, capsys):
    step(capsys, "read", UNIT, "--with", FIXED_UNIT)
    step(capsys, "lock", UNIT, str(tmp_path / "reading.md"), "--with", FIXED_UNIT,
         "--note", f"{UNIT}={tmp_path / 'note.md'}")
    step(capsys, "show", UNIT)
    step(capsys, "decide", UNIT, "faithful", str(tmp_path / "comparison.md"))
    step(capsys, "author", UNIT)
    s = session(work)
    s.work["drafts"][UNIT]["note"] = "edited by hand"
    s._save(UNIT)
    said = step(capsys, "submit", UNIT, str(tmp_path / "none.md"), code=2)
    assert "not the one locked with it" in said
    # Nor does a report whose note was edited pass export or promotion.
    r = {"reading": {"text": "x", "note": "edited", "note_sha256": "0" * 64}}
    assert rc.note_mismatch(r["reading"]) and not rc.note_mismatch({"text": "x"})


def test_a_sibling_read_through_another_unit_names_the_command(work, tmp_path, capsys):
    step(capsys, "read", UNIT)
    said = step(capsys, "lock", FIXED_UNIT, str(tmp_path / "reading.md"), code=2)
    assert f"you read its passages through {UNIT}" in said
    assert f"`review read {FIXED_UNIT}`" in said and f"--with {FIXED_UNIT}" in said
