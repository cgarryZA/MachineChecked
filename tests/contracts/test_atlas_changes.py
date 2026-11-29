"""The map's comparison of two releases (#825): on synthetic maps and change reports with the
standard library only, then on the toy paper built twice with a definition's body changed."""

import json

import pytest

from conftest import build, edit, needs_lean, needs_tex
from prooflens import atlas
from prooflens import atlas_changes as ac
from prooflens.schemas import validate


def rec(name, module, line, uses=()):
    return {"name": name, "kind": "theorem", "module": module,
            "range": {"line": line, "end_line": line}, "user_facing": True,
            "statement_uses": [], "value_uses": list(uses), "doc": None,
            "statement_external": 0, "value_external": 0}


def side(records, statements, release, root=None):
    g = atlas.Graph(records)
    doc, _ = atlas.document(records, release=release, project={"name": "p", "commit": None,
                            "repository": None}, tool={"name": "m", "version": "0"}, graph=g)
    return g, doc, ac.snapshot(doc, g.fold.names, g.fold.records, statements, root)


def report(declarations=(), claims=()):
    return {"from": {"release": "r-1", "evidence": "e1"},
            "to": {"release": "r-2", "evidence": "e2"},
            "declarations": list(declarations), "claims": list(claims)}


def pair(tmp_path):
    """Release 1: `A.base ← A.mid ← B.top`, `A.gone`, `A.move` in `A`. Release 2: `A.gone`
    removed, `B.new` added, `A.move` now in module `C` with the same source, `A.base`'s printed
    statement changed, `A.mid`'s source changed."""
    (tmp_path / "A.lean").write_text("base\nmid\ngone\nmove\n")
    (tmp_path / "B.lean").write_text("top\n")
    old = [rec("A.base", "A", 1), rec("A.mid", "A", 2, ["A.base"]),
           rec("A.gone", "A", 3), rec("A.move", "A", 4), rec("B.top", "B", 1, ["A.mid"])]
    s1 = {"A.base": "base : P", "A.mid": "mid : Q", "A.gone": "gone : R",
          "A.move": "move : S", "B.top": "top : T"}
    _, _, snap1 = side(old, s1, "r-1", tmp_path)
    (tmp_path / "A.lean").write_text("base\nmid -- edited\n")
    (tmp_path / "B.lean").write_text("top\nnew\n")
    (tmp_path / "C.lean").write_text("move\n")
    new = [rec("A.base", "A", 1), rec("A.mid", "A", 2, ["A.base"]),
           rec("A.move", "C", 1), rec("B.top", "B", 1, ["A.mid"]), rec("B.new", "B", 2)]
    s2 = {**s1, "A.base": "base : P'", "B.new": "new : U"}
    s2.pop("A.gone")
    g, doc, snap2 = side(new, s2, "r-2", tmp_path)
    return snap1, g, doc, snap2


def names(doc, ixs):
    return {doc["declarations"]["name"][i] for i in ixs}


def test_added_removed_moved_and_changed_from_the_two_maps(tmp_path):
    snap1, g, doc, snap2 = pair(tmp_path)
    cmp = ac.compare(snap1, snap2, doc, g.find, g.users, report())
    validate(cmp, "atlas-changes")
    assert names(doc, cmp["added"]) == {"B.new"}
    assert [r["name"] for r in cmp["removed"]] == ["A.gone"]
    assert {"x", "y", "apart_x", "apart_y", "cluster"} <= set(cmp["removed"][0])
    # A declaration that moved to another module is moved, not removed and added.
    assert [(doc["declarations"]["name"][m["i"]], m["from_module"], m["change"])
            for m in cmp["moved"]] == [("A.move", "A", None)]
    ch = {doc["declarations"]["name"][c["i"]]: (c["change"], c["basis"]) for c in cmp["changed"]}
    assert ch == {"A.base": ("statement", "map"), "A.mid": ("source", "map")}
    # What depends on a change, from the later map's dependencies.
    assert names(doc, cmp["reached"]) == {"B.top"}
    assert cmp["counts"] == {"added": 1, "removed": 1, "moved": 1, "changed": 2, "reached": 1,
                             "claims_reopened": 0}
    assert sum(c["added"] + c["removed"] + c["moved"] + c["changed"]
               for c in cmp["clusters"]) == 5


def test_the_change_report_names_the_change_and_the_claims_it_reopens(tmp_path):
    snap1, g, doc, snap2 = pair(tmp_path)
    rep = report(
        declarations=[{"name": "A.mid", "change": "statement", "claims": ["C1", "C2"]},
                      {"name": "B.top", "change": "proof", "claims": ["C2"]}],
        claims=[{"claim": "C1", "evidence": [
                    {"name": "A.mid", "outcome": "reopened",
                     "because": [{"dependency": "lean", "name": "A.mid"}]}]},
                {"claim": "C2", "evidence": [
                    {"name": "X.spec", "outcome": "kept"},
                    {"name": "X.other", "outcome": "reopened",
                     "because": [{"dependency": "paper", "claim": "C2"}]}]}])
    cmp = ac.compare(snap1, snap2, doc, g.find, g.users, rep)
    validate(cmp, "atlas-changes")
    ch = {doc["declarations"]["name"][c["i"]]: c for c in cmp["changed"]}
    # The report's words where it lists the declaration; the maps' elsewhere.
    assert (ch["A.mid"]["change"], ch["A.mid"]["basis"]) == ("statement", "changes")
    assert (ch["B.top"]["change"], ch["B.top"]["basis"]) == ("proof", "changes")
    assert (ch["A.base"]["change"], ch["A.base"]["basis"]) == ("statement", "map")
    # Only the claim whose reopened evidence names the declaration: C2 is reopened by its
    # paper, not by a change of the Lean.
    assert ch["A.mid"]["claims_reopened"] == ["C1"]
    assert ch["B.top"]["claims_reopened"] == [] and cmp["claims_reopened"] == ["C1"]


def test_a_comparison_is_never_a_status(tmp_path):
    snap1, g, doc, snap2 = pair(tmp_path)
    cmp = ac.compare(snap1, snap2, doc, g.find, g.users, report())
    words = repr(cmp).lower()
    assert "status" not in words and "dead" not in words


def test_a_release_without_kept_map_facts_has_none(tmp_path):
    assert ac.load(tmp_path, "e-none") is None
    assert ac.load(None, "e") is None
    (tmp_path / "maps").mkdir()
    (tmp_path / "maps" / "e-old.json").write_text('{"schema": "something@0"}')
    assert ac.load(tmp_path, "e-old") is None
    assert "built before releases kept their map" in ac.NO_MAP.format(release="r-1")


def changes_json(root, capsys):
    from prooflens import cli
    capsys.readouterr()
    cli.main(["changes", "-c", str(root / "machinechecked.toml"), "--json"])
    return json.loads(capsys.readouterr().out)


@needs_lean
@needs_tex
def test_toy_a_definitions_body_changes_and_the_map_agrees_with_changes(toy, capsys):
    from prooflens import changes as chg
    from prooflens import pipeline
    _, _, cfg = build(toy)
    data = cfg.out_dir / "site" / "data"
    first = json.loads((data / "index.json").read_text())
    assert "atlas_changes" not in first and not (data / "atlas-changes.json").exists()
    edit(toy / "lean/Toy/Defs.lean", "∃ k, n = 2 * k", "∃ k, n = k + k")
    index, _, cfg = build(toy)
    rep = changes_json(toy, capsys)
    assert index["atlas_changes"] == [{"from": rep["from"]["release"],
                                       "path": "data/atlas-changes.json"}]
    cmp = json.loads((data / "atlas-changes.json").read_text())
    validate(cmp, "atlas-changes")
    doc = json.loads((data / "atlas.json").read_text())
    names = doc["declarations"]["name"]
    assert (cmp["from"], cmp["to"]) == ({k: rep["from"][k] for k in ("release", "evidence")},
                                        {k: rep["to"][k] for k in ("release", "evidence")})
    marked = {names[c["i"]]: c for c in cmp["changed"]}
    # Every change the report lists, on a declaration of the map, is marked as it says.
    listed = {d["name"]: d["change"] for d in rep["declarations"]
              if d["change"] in ("statement", "proof")}
    assert "Toy.IsEven" in listed
    for name, change in listed.items():
        if name in names:
            assert (marked[name]["change"], marked[name]["basis"]) == (change, "changes")
    assert set(marked) == {n for n in listed if n in names}
    # What depends on it, from the map's dependencies, and the claims the report reopens.
    i = names.index("Toy.IsEven")
    uo, ut = doc["edges"]["used_by"]["offsets"], doc["edges"]["used_by"]["targets"]
    above, stack = set(), [i]
    while stack:
        for w in ut[uo[stack[-1]]:uo[stack.pop() + 1]]:
            if w not in above:
                above.add(w)
                stack.append(w)
    assert set(cmp["reached"]) == above - {names.index(n) for n in marked}
    assert above and marked["Toy.IsEven"]["depended_on_by"] == len(above)
    due = {d["claim"] for d in chg.due(rep) if d["name"] == "Toy.IsEven"}
    assert due and marked["Toy.IsEven"]["claims_reopened"] == sorted(due)
    assert cmp["added"] == [] and cmp["removed"] == [] and cmp["moved"] == []
    # An export carries it with the map, naming only the claims it publishes; with
    # `lean = false` it carries neither.
    from prooflens import config as cfgmod
    from prooflens.export import export
    out = toy.parent / "public"
    export(cfgmod.load(toy / "machinechecked.toml"), out)
    pidx = json.loads((out / "data/index.json").read_text())
    assert pidx["atlas_changes"] == index["atlas_changes"]
    published = json.loads((out / "data/atlas-changes.json").read_text())
    validate(published, "atlas-changes")
    shown = {c["id"] for c in pidx["claims"]}
    assert set(published["claims_reopened"]) == set(cmp["claims_reopened"]) & shown
    edit(toy / "machinechecked.toml", "lean = true", "lean = false")
    closed = toy.parent / "closed"
    export(cfgmod.load(toy / "machinechecked.toml"), closed)
    cidx = json.loads((closed / "data/index.json").read_text())
    assert not (closed / "data/atlas-changes.json").exists()
    assert "atlas_changes" not in cidx and "atlas_changes_unavailable" not in cidx
    edit(toy / "machinechecked.toml", "lean = false", "lean = true")
    # A release that kept no map facts: the map says so and offers no comparison.
    (cfg.out_dir / "maps" / f"{rep['from']['evidence']}.json").unlink()
    pipeline.rebuild_site(cfg)
    index = json.loads((data / "index.json").read_text())
    assert "atlas_changes" not in index and not (data / "atlas-changes.json").exists()
    assert index["atlas_changes_unavailable"] == ac.NO_MAP.format(release=rep["from"]["release"])
    assert index["changes"] == "data/changes.json"
