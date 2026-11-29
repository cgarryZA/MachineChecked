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
def test_map_is_a_display(toy, monkeypatch):
    """Building with the map, with clusters named by hand, and with no map gives the same
    assessment and statuses: no status is derived from the map."""
    from prooflens import pipeline
    before, body0, cfg = build(toy)
    data = cfg.out_dir / "site" / "data"
    assert (data / "atlas.json").is_file()
    doc = json.loads((data / "atlas.json").read_text())
    assert doc["declarations"]

    with open(toy / "machinechecked.toml", "a") as f:
        f.write('\n[[atlas.clusters]]\nlabel = "Everything"\nprefixes = ["Toy"]\n')
    clustered, body1, cfg = build(toy)
    assert body1["assessment"] == body0["assessment"]
    assert _statuses(clustered) == _statuses(before)
    assert [c["label"] for c in json.loads((data / "atlas.json").read_text())["clusters"]
            ["list"]][:1] == ["Everything"]

    monkeypatch.setattr(pipeline, "atlas_facts",
                        lambda *a, **k: {"unavailable": "No map, for the test."})
    without, body2, cfg = build(toy)
    assert body2["assessment"] == body0["assessment"]
    assert _statuses(without) == _statuses(before)
    assert not (data / "atlas.json").exists()
    site_index = json.loads((data / "index.json").read_text())
    assert site_index.get("atlas_unavailable") == "No map, for the test."
    assert "atlas" not in site_index
