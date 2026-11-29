"""The map's summary for an index of many maps (#859): counts that agree with the atlas
document, what the project builds on outside Mathlib, its uses of Mathlib by area (from module
names alone, each outside declaration once), and a thumbnail by a fixed rule. On synthetic
records first, then on a synthetic project that requires two packages, `Dep` and `ToyBase`
(`test_atlas_outside.make`; `examples/toy-paper` is left as it is)."""

import json

import pytest

from conftest import needs_lean
from prooflens import atlas
from prooflens import atlas_summary as asum
from prooflens.schemas import validate


def rec(name, module, line, uses=()):
    return {"name": name, "kind": "theorem", "module": module,
            "range": {"line": line, "end_line": line}, "user_facing": True,
            "statement_uses": [], "value_uses": list(uses), "doc": None,
            "statement_external": 0, "value_external": 0}


def side(n=6):
    rs = [rec(f"P.d{i}", "P.A" if i % 2 else "P.B", i + 1,
              [f"P.d{j}" for j in (i - 1,) if j >= 0]) for i in range(n)]
    g = atlas.Graph(rs)
    doc, _ = atlas.document(rs, release="r-1", project={"name": "p", "commit": None,
                            "repository": None}, tool={"name": "m", "version": "0"}, graph=g)
    return g, doc


def test_mathlib_by_area_and_each_outside_declaration_once():
    g, doc = side()
    outside = {"records": [
        {"name": "P.d0", "module": "P.B", "outside": [
            ["Nat", "inductive", "Init.Prelude", True],
            ["MeasureTheory.integral", "def", "Mathlib.MeasureTheory.Integral.Bochner", True],
            ["Finset.sum", "def", "Mathlib.Algebra.BigOperators.Basic", False],
            ["ToyBase.add_le", "theorem", "ToyBase", False]]},
        {"name": "P.d1", "module": "P.A", "outside": [
            ["MeasureTheory.integral", "def", "Mathlib.MeasureTheory.Integral.Bochner", True],
            ["Mathlib.top", "def", "Mathlib", False],
            ["ToyBase.add_le", "theorem", "ToyBase", True]]}]}
    s = asum.summary(doc, {"name": "p", "title": None, "repository": None, "commit": None},
                     outside, g.find, None)
    validate(s, "atlas-summary")
    areas = {a["area"]: a for a in s["mathlib"]["areas"]}
    assert areas["MeasureTheory"] == {"area": "MeasureTheory", "declarations": 1, "uses": 2}
    assert areas["Algebra"] == {"area": "Algebra", "declarations": 1, "uses": 1}
    assert areas["(top level)"]["declarations"] == 1
    assert s["builds_on"] == [{"library": "ToyBase", "repository": None, "commit": None,
                               "declarations": 1, "uses": 2}]
    assert "Lean core" not in json.dumps(s)
    assert s["counts"] == {"declarations": 6, "dependencies": doc["counts"]["dependencies"],
                           "clusters": len(doc["clusters"]["list"])}
    # Nothing of a statement, a docstring or a proof.
    assert "statement" not in json.dumps({k: v for k, v in s.items() if k != "thumbnail"})


def test_the_thumbnail_rule(monkeypatch):
    g, doc = side(12)
    t = asum.thumbnail(doc)
    assert len(t["points"]["x"]) == 12 and t["points"]["x"] == doc["declarations"]["x"]
    monkeypatch.setattr(asum, "THUMBNAIL", 4)
    t = asum.thumbnail(doc)
    by = doc["declarations"]["depended_on_by"]
    chosen = sorted(sorted(range(12), key=lambda i: (-by[i], i))[:4])
    assert t["points"]["x"] == [doc["declarations"]["x"][i] for i in chosen]
    assert asum.thumbnail(doc) == t


def test_a_summary_without_outside_facts_says_what_it_lacks():
    g, doc = side()
    s = asum.summary(doc, {"name": "p", "title": None, "repository": None, "commit": None},
                     {"unavailable": "no facts, for the test"}, g.find, None)
    validate(s, "atlas-summary")
    assert s["builds_on"] == [] and s["mathlib"]["areas"] == [] and \
        s["lacks"] == "no facts, for the test"


@needs_lean
def test_build_writes_a_summary_that_agrees_with_the_map(tmp_path, monkeypatch, capsys):
    from test_atlas_outside import make, run_cli
    proj = make(tmp_path, "leanprover/lean4:v4.32.0")
    data = proj / ".machinechecked" / "site" / "data"
    code, out = run_cli(monkeypatch, capsys, proj, "build", "--outside")
    assert code == 0, out.err
    s = json.loads((data / "atlas-summary.json").read_text())
    validate(s, "atlas-summary")
    doc = json.loads((data / "atlas.json").read_text())
    ring = json.loads((data / "atlas-outside.json").read_text())
    assert s["release"] == doc["release"]
    assert s["counts"] == {"declarations": doc["counts"]["declarations"],
                           "dependencies": doc["counts"]["dependencies"],
                           "clusters": len(doc["clusters"]["list"])}
    # What it builds on: the counts the outside part gives, library by library.
    libs = {L["name"]: L for L in ring["libraries"]}
    bo, bt = ring["used_by"]["offsets"], ring["used_by"]["targets"]
    for b in s["builds_on"]:
        L = libs[b["library"]]
        assert b["declarations"] == L["size"]
        assert b["uses"] == sum(bo[j + 1] - bo[j] for j in range(L["from"], L["from"] + L["size"]))
    assert {b["library"] for b in s["builds_on"]} == {"Dep", "ToyBase"}
    desc = json.loads((proj / ".machinechecked" / "site" / "audit.json").read_text())
    validate(desc, "audit")
    assert desc["map"]["summary"] == "data/atlas-summary.json"
    assert desc["map"]["declarations"] == s["counts"]["declarations"]
    assert len(json.dumps(s)) < 50_000
