"""#612: audit work a contributor shares on purpose, and a collaborator continues explicitly.
`workspace share` writes the chosen submitted findings and what they rest on, never drafts,
questions, exposure or review work, under the paper's publication settings, into
`machinechecked-work/`, saying whose name and which records it writes. Informed views find it;
nothing an independent session runs reads it, and neither does `export`. `workspace continue`
brings it into the recipient's informed workspace, matched by id: loading it again adds
nothing, a record the recipient holds otherwise is kept as a conflict, authors are kept, and
the workspace records where the records came from and the exposure. Nothing here builds Lean."""

import json
from types import SimpleNamespace

import pytest

from prooflens import config as cfgmod
from prooflens import review_cli as rc
from prooflens import shared_work as sw
from prooflens import workspace as wsp
from test_reading_choice import CHOICE, DEPENDENT, update, work  # noqa: F401
from test_requirements import WHO, opened, put, snap_of

EVERYTHING = cfgmod.Publish(pdf=True, source_text=True, lean=True, reviews=True)
NO_REVIEWS = cfgmod.Publish(pdf=True, source_text=True, lean=True, reviews=False)
OTHER = rc.parse_reviewer("human:B-Colleague")


@pytest.fixture
def shared(work):  # noqa: F811
    """A's informed workspace with a submitted finding resting on a reading choice, a draft
    finding, a question and an exposure: the project is the working directory's parent."""
    p = opened(work)
    update(work, p, [put(CHOICE), *DEPENDENT,
                     put({"id": "f-draft", "kind": "finding", "claim": "Lemma 1.1",
                          "coverage": "partial", "note": "PRIVATE-DRAFT: not yet."}),
                     put({"id": "q-1", "kind": "question", "claim": "Lemma 1.1",
                          "text": "PRIVATE-QUESTION: is u bounded?"})])
    rev = wsp.read(p)["records"]["f-bd"]["rev"]
    update(work, p, [{"op": "submit", "id": "f-bd", "base_rev": rev},
                     {"op": "exposure", "what": ["Lean"], "claims": ["Lemma 1.1"],
                      "how": "PRIVATE-EXPOSURE"}])
    return work, p


def test_share_writes_the_chosen_submitted_work_and_nothing_private(shared):
    work, p = shared
    ws = wsp.read(p)
    doc = sw.share(ws, lambda cid: EVERYTHING, ["P:lem:bound"], None, "r-1")
    assert doc["contributor"] == {"id": WHO["id"], "kind": WHO["kind"], "name": WHO["name"],
                                  "identity": WHO["identity"]} | (
        {"model": WHO["model"]} if WHO.get("model") else {})
    assert doc["workspace"] == ws["id"] and doc["mode"] == "informed"
    kinds = {rid: r["kind"] for rid, r in doc["records"].items()}
    assert kinds["f-bd"] == "finding" and kinds["r-bd"] == "requirement"
    assert kinds["c-bounded"] == "requirement", "the reading choice it cites"
    text = json.dumps(doc)
    for private in ("f-draft", "q-1", "PRIVATE", "exposure", "provenance", "drafts"):
        assert private not in text, private
    # With the reviews unpublished, the auditor's prose is left out and named.
    quiet = sw.share(ws, lambda cid: NO_REVIEWS, ["P:lem:bound"], None, "r-1")
    assert "note" not in quiet["records"]["f-bd"]
    assert quiet["records"]["f-bd"]["withheld"] == ["note"]
    # Only a submitted finding is shared; an unknown one is refused.
    with pytest.raises(sw.SharedError, match="only a submitted finding is shared"):
        sw.share(ws, lambda cid: EVERYTHING, None, ["f-draft"])
    with pytest.raises(sw.SharedError, match="no finding f-none"):
        sw.share(ws, lambda cid: EVERYTHING, None, ["f-none"])


def test_share_says_whose_name_and_which_records_it_writes(shared, capsys):
    from prooflens.cli import _workspace_share
    work, p = shared
    root = work.parent
    a = SimpleNamespace(claim=None, finding=["f-bd"], out=None, id=wsp.read(p)["id"],
                        reviewer=WHO["id"], config=None)
    w = SimpleNamespace(work=work, root=root, project=root, snap=snap_of(work), path=lambda: p)
    import prooflens.cli as cli
    cli_assurance = cli._assurance_config
    try:
        cli._assurance_config = lambda a: None
        _workspace_share(a, w)
    finally:
        cli._assurance_config = cli_assurance
    out = capsys.readouterr().out
    f = sw.directory(root) / f"{wsp.read(p)['id']}.json"
    assert f.is_file()
    assert f"shared work of {WHO['name']} ({WHO['id']})" in out
    assert "finding f-bd on P:lem:bound" in out
    assert "meant to be committed: anyone with the repository sees your name and these " \
           "records" in out
    (row,) = sw.found(root)
    assert (row["file"], row["findings"], row["claims"]) == (
        f"{sw.DIR}/{f.name}", 1, ["P:def:sol", "P:lem:bound"])


def _share_file(work, p):
    doc = sw.share(wsp.read(p), lambda cid: EVERYTHING, ["P:lem:bound"], None, "r-1")
    f = sw.directory(work.parent) / "a.json"
    f.parent.mkdir(exist_ok=True)
    f.write_text(json.dumps(doc))
    return f, doc


def test_continue_matches_by_id_keeps_authors_and_conflicts_and_records_where(shared):
    work, p = shared
    f, doc = _share_file(work, p)
    mine = wsp.open_for(work, OTHER, "informed", sources=snap_of(work).sources())
    res = sw.continue_(f, sw.read(f), mine, OTHER["id"])
    assert sorted(res["added"]) == sorted(doc["records"]) and not res["conflicts"]
    ws = wsp.read(mine)
    assert ws["records"]["f-bd"]["created_by"] == WHO["id"], "the contributor stays its author"
    assert ws["reviewer"]["id"] == OTHER["id"]
    (prov,) = [e for e in ws["provenance"] if e.get("event") == "continued"]
    assert (prov["contributor"], prov["from"], prov["digest"]) == (
        WHO["id"], "a.json", sw.digest(doc))
    assert ws["exposure"][-1]["what"] == ["prior interpretations"]
    assert ws["exposure"][-1]["claims"] == ["P:def:sol", "P:lem:bound"]
    # Again: nothing added, nothing duplicated.
    again = sw.continue_(f, sw.read(f), mine, OTHER["id"])
    assert again["added"] == [] and sorted(again["unchanged"]) == sorted(doc["records"])
    assert len(wsp.read(mine)["records"]) == len(ws["records"])
    # A record the recipient changed meanwhile is kept as theirs; the shared one is a conflict.
    edited = {**wsp.read(mine)["records"]["r-bd"], "text": "my own wording"}
    raw = wsp.read(mine)
    raw["records"]["r-bd"] = edited
    wsp._write(mine, raw)
    res = sw.continue_(f, sw.read(f), mine, OTHER["id"])
    assert res["conflicts"] == ["r-bd"]
    assert wsp.read(mine)["records"]["r-bd"]["text"] == "my own wording"
    assert wsp.read(mine)["conflicts"][-1]["how"] == "shared work"


def test_continue_refuses_an_independent_workspace(shared):
    work, p = shared
    f, _ = _share_file(work, p)
    blind = wsp.open_for(work, OTHER, "independent", sources=snap_of(work).sources())
    before = json.dumps(wsp.read(blind), sort_keys=True)
    with pytest.raises(sw.SharedError, match="is independent: a blind review takes in no one "
                                             "else's findings"):
        sw.continue_(f, sw.read(f), blind, OTHER["id"])
    assert json.dumps(wsp.read(blind), sort_keys=True) == before


def test_informed_views_find_it_and_independent_ones_do_not(shared):
    work, p = shared
    _share_file(work, p)
    root = work.parent
    assert wsp.view(wsp.read(p), snap_of(work), root=root)["shared"][0]["file"] == \
        f"{sw.DIR}/a.json"
    blind = wsp.open_for(work, OTHER, "independent", sources=snap_of(work).sources())
    assert "shared" not in wsp.view(wsp.read(blind), snap_of(work), root=root)


def test_nothing_an_independent_session_runs_reads_the_directory(tmp_path, monkeypatch):
    """The review steps, the queue and `review status` of a blind reviewer never read shared
    work, and an export never publishes it."""
    from test_review_withholds_outcome import UNIT, write_spec_site
    from prooflens import cli, published_work
    data = write_spec_site(tmp_path)
    work = data.parent.parent
    (work.parent / sw.DIR).mkdir()
    (work.parent / sw.DIR / "x.json").write_text("{}")

    def refuse(*a, **k):
        raise AssertionError("shared work was read")
    for name in ("found", "read", "directory", "continue_", "share"):
        monkeypatch.setattr(sw, name, refuse)
    s = rc.Session(work, rc.parse_reviewer("human:Blind-Referee"))
    s.begin(UNIT)
    s.read(UNIT, as_json=True)
    s.lock(UNIT, "For every natural number n, the property P(n) holds.")
    s.show(UNIT, as_json=True)
    s.state()
    s.open_units("priority")
    s.closed_units()
    cli._status_readings(s)
    published_work.write(data, work, lambda cid: EVERYTHING, None, None)


def test_the_reader_continues_shared_work_by_its_file_name_only(shared):
    work, p = shared
    _share_file(work, p)
    post = wsp.api(work, work / "site" / "data", work.parent)[1]["/api/workspace"]
    mine = wsp.open_for(work, OTHER, "informed", sources=snap_of(work).sources())
    wid = wsp.read(mine)["id"]
    res = post({"action": "continue", "id": wid, "file": "a.json"})
    assert "f-bd" in res["added"]
    # Only a file of the project's directory of shared work, by its name.
    for bad in ("../site/data/index.json", "missing.json", ""):
        with pytest.raises(wsp.WorkspaceError, match="no shared work"):
            post({"action": "continue", "id": wid, "file": bad})
