"""A display overlay changes what the site shows, never what is assessed."""

import json

from conftest import build, edit, needs_lean, needs_tex


@needs_lean
@needs_tex
def test_display_overlay(toy):
    before, body0, cfg = build(toy)
    (toy / "display.json").write_text(json.dumps({
        "claims": {"T:thm:triangle": {"title_tex": r"$T_n = n(n+1)/2$", "number": "Theorem 2.2*",
                                      "number_note": "a test correction"},
                   "T:rem:pred": {"title_tex": ""}},
        "clauses": {"corrected: positive n": {"title_tex": r"corrected: positive $n$"}}}))
    edit(toy / "machinechecked.toml", 'statement_authors = ["statement-author"]',
         'statement_authors = ["statement-author"]\ndisplay = "display.json"')
    after, body1, cfg = build(toy)
    assert body1["assessment"] == body0["assessment"]
    c = {x["id"]: x for x in after["claims"]}
    assert c["T:thm:triangle"]["number"] == "Theorem 2.2*"
    assert c["T:thm:triangle"]["title"] == r"$T_n = n(n+1)/2$"
    assert c["T:rem:pred"]["title"] == ""
    assert [x["status"] for x in after["claims"]] == [x["status"] for x in before["claims"]]
    chunk = json.loads((cfg.out_dir / "site/data/claims" / c["T:prop:pred"]["file"]).read_text())
    labels = {cl["name"]: cl["label"] for cl in chunk["clauses"]}
    assert labels["corrected: positive n"] == r"corrected: positive $n$"
    assert labels["as printed"] == "as printed"
    tri = json.loads((cfg.out_dir / "site/data/claims" / c["T:thm:triangle"]["file"]).read_text())
    assert tri["number_note"] == "a test correction"


def _statuses(index):
    return [(c["id"], c["status"]) for c in index["claims"]]


@needs_lean
@needs_tex
def test_map_is_a_display(toy_mapped, monkeypatch):
    """Building with the map, with the map the toy as it is gets at the pinned reference (none,
    #883), and with no map gives the same assessment and statuses: no status is derived from
    the map."""
    from prooflens import pipeline
    before, body0, cfg = build(toy_mapped)
    data = cfg.out_dir / "site" / "data"
    assert (data / "atlas.json").is_file() and (data.parent / "map" / "index.html").is_file()
    doc = json.loads((data / "atlas.json").read_text())
    assert doc["declarations"]["name"]

    monkeypatch.setattr(pipeline, "atlas_facts",
                        lambda *a, **k: {"unavailable": "No map, for the test."})
    without, body2, cfg = build(toy_mapped)
    assert body2["assessment"] == body0["assessment"]
    assert _statuses(without) == _statuses(before)
    assert not (data / "atlas.json").exists() and not (data.parent / "map").exists()
    site_index = json.loads((data / "index.json").read_text())
    assert site_index.get("atlas_unavailable") == "No map, for the test."
    assert "atlas" not in site_index


@needs_lean
@needs_tex
def test_a_map_that_cannot_be_made_changes_no_status(toy_mapped, tmp_path):
    """The toy as it is gets no map at the pinned reference (#883) and the same statuses as with
    one."""
    import shutil
    plain = tmp_path / "plain"
    shutil.copytree(toy_mapped, plain, symlinks=True)
    defs = plain / "lean" / "Toy" / "Defs.lean"
    defs.write_text(defs.read_text().replace("import Lean\n", "", 1))
    mapped, body0, _ = build(toy_mapped)
    unmapped, body1, cfg = build(plain)
    assert json.loads((cfg.out_dir / "site" / "data" / "index.json").read_text()).get(
        "atlas_unavailable")
    assert _statuses(unmapped) == _statuses(mapped)
