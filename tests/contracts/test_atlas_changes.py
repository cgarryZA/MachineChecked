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


def test_a_declaration_that_moved_and_changed_names_the_claims_it_reopens(tmp_path):
    snap1, g, doc, snap2 = pair(tmp_path)
    rep = report(declarations=[{"name": "A.move", "change": "statement", "claims": ["C9"]}],
                 claims=[{"claim": "C9", "evidence": [
                     {"name": "A.move", "outcome": "reopened",
                      "because": [{"dependency": "lean", "name": "A.move"}]}]}])
    cmp = ac.compare(snap1, snap2, doc, g.find, g.users, rep)
    validate(cmp, "atlas-changes")
    (m,) = cmp["moved"]
    assert (m["change"], m["basis"], m["claims_reopened"]) == ("statement", "changes", ["C9"])
    assert cmp["claims_reopened"] == ["C9"]
    # A declaration that only moved reopens nothing.
    plain = ac.compare(snap1, snap2, doc, g.find, g.users, report())
    assert plain["moved"][0]["claims_reopened"] == []


def test_a_declaration_moved_down_its_file_is_not_marked(tmp_path):
    """The source digest is of the declaration's own lines, not of where they are: a line
    inserted above it changes nothing of it."""
    (tmp_path / "A.lean").write_text("one\ntwo\n")
    rs = [rec("A.one", "A", 1), rec("A.two", "A", 2, ["A.one"])]
    st = {"A.one": "one : P", "A.two": "two : Q"}
    _, _, snap1 = side(rs, st, "r-1", tmp_path)
    (tmp_path / "A.lean").write_text("-- a note\n\none\ntwo\n")
    g, doc, snap2 = side([rec("A.one", "A", 3), rec("A.two", "A", 4, ["A.one"])], st, "r-2",
                         tmp_path)
    cmp = ac.compare(snap1, snap2, doc, g.find, g.users, report())
    assert cmp["changed"] == [] and cmp["moved"] == [] and cmp["reached"] == []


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


def changes_json(root, capsys, *args):
    from prooflens import cli
    capsys.readouterr()
    cli.main(["changes", "-c", str(root / "machinechecked.toml"), "--json", *args])
    return json.loads(capsys.readouterr().out)


def agrees(cmp, rep, doc):
    """The comparison `cmp` marks what `changes --json` (`rep`) lists for the same pair, with
    its words, and names the claims it reopens; what it reaches is the map's dependencies."""
    from prooflens import changes as chg
    validate(cmp, "atlas-changes")
    assert (cmp["from"], cmp["to"]) == ({k: rep["from"][k] for k in ("release", "evidence")},
                                        {k: rep["to"][k] for k in ("release", "evidence")})
    names = doc["declarations"]["name"]
    marked = {names[c["i"]]: c for c in cmp["changed"]}
    listed = {d["name"]: d["change"] for d in rep["declarations"]
              if d["change"] in ("statement", "proof") and d["name"] in names}
    assert {n: (c["change"], c["basis"]) for n, c in marked.items()} == \
        {n: (ch, "changes") for n, ch in listed.items()}
    uo, ut = doc["edges"]["used_by"]["offsets"], doc["edges"]["used_by"]["targets"]
    above, stack = set(), [names.index(n) for n in marked]
    while stack:
        v = stack.pop()
        for w in ut[uo[v]:uo[v + 1]]:
            if w not in above:
                above.add(w)
                stack.append(w)
    assert set(cmp["reached"]) == above - {names.index(n) for n in marked}
    for n, c in marked.items():
        assert c["claims_reopened"] == sorted({d["claim"] for d in chg.due(rep)
                                               if d["name"] == n})
    return marked


@needs_lean
@needs_tex
def test_toy_three_releases_and_the_map_agrees_with_changes(toy, capsys):
    from prooflens import pipeline
    _, _, cfg = build(toy)
    data = cfg.out_dir / "site" / "data"
    assert "atlas_changes" not in json.loads((data / "index.json").read_text())
    # A definition's body changes.
    edit(toy / "lean/Toy/Defs.lean", "∃ k, n = 2 * k", "∃ k, n = k + k")
    index, _, cfg = build(toy)
    rep = changes_json(toy, capsys)
    r1, r2 = rep["from"]["release"], rep["to"]["release"]
    assert index["atlas_changes"] == [{"from": r1, "path": "data/atlas-changes/0.json"}]
    doc = json.loads((data / "atlas.json").read_text())
    marked = agrees(json.loads((data / "atlas-changes/0.json").read_text()), rep, doc)
    assert "Toy.IsEven" in marked and marked["Toy.IsEven"]["claims_reopened"]
    # A line above `Toy.triangle` moves it down its file and changes nothing of it.
    edit(toy / "lean/Toy/Defs.lean", "/-- The triangular number", "-- A note.\n\n"
         "/-- The triangular number")
    index, _, cfg = build(toy)
    doc = json.loads((data / "atlas.json").read_text())
    r3 = index["release"]
    assert index["atlas_changes"] == [{"from": r2, "path": "data/atlas-changes/0.json"},
                                      {"from": r1, "path": "data/atlas-changes/1.json"}]
    near = json.loads((data / "atlas-changes/0.json").read_text())
    agrees(near, changes_json(toy, capsys, "--from", r2, "--to", r3), doc)
    names = doc["declarations"]["name"]
    assert "Toy.triangle" not in {names[c["i"]] for c in near["changed"]}
    assert near["moved"] == []
    # The first release against the third: not adjacent, as `changes --from --to` has it.
    far = json.loads((data / "atlas-changes/1.json").read_text())
    assert "Toy.IsEven" in agrees(far, changes_json(toy, capsys, "--from", r1, "--to", r3), doc)
    # An export carries only the comparison whose change summary it publishes; with
    # `lean = false`, none.
    from prooflens import config as cfgmod
    from prooflens.export import export
    out = toy.parent / "public"
    export(cfgmod.load(toy / "machinechecked.toml"), out)
    pidx = json.loads((out / "data/index.json").read_text())
    assert pidx["atlas_changes"] == index["atlas_changes"][:1]
    assert not (out / "data/atlas-changes/1.json").exists()
    published = json.loads((out / "data/atlas-changes/0.json").read_text())
    validate(published, "atlas-changes")
    assert set(published["claims_reopened"]) <= {c["id"] for c in pidx["claims"]}
    edit(toy / "machinechecked.toml", "lean = true", "lean = false")
    closed = toy.parent / "closed"
    export(cfgmod.load(toy / "machinechecked.toml"), closed)
    assert not (closed / "data/atlas-changes").exists()
    assert "atlas_changes" not in json.loads((closed / "data/index.json").read_text())
    edit(toy / "machinechecked.toml", "lean = false", "lean = true")
    # A release that kept no map facts is listed with why, and not compared.
    (cfg.out_dir / "maps" / f"{rep['from']['evidence']}.json").unlink()
    pipeline.rebuild_site(cfg)
    index = json.loads((data / "index.json").read_text())
    assert index["atlas_changes"] == [{"from": r2, "path": "data/atlas-changes/0.json"},
                                      {"from": r1, "unavailable": ac.NO_MAP.format(release=r1)}]
    assert not (data / "atlas-changes/1.json").exists()


@needs_lean
@needs_tex
def test_a_map_stored_in_parts_keeps_its_facts_and_its_comparison(toy, capsys, monkeypatch):
    """Above the split threshold (lowered to the toy's size) the kept facts and the comparison
    are those of the map before it is split: the same marks as `changes --json`."""
    monkeypatch.setattr(atlas, "SPLIT_FROM", 2)
    monkeypatch.setattr(atlas, "CHUNK", 8)
    _, _, cfg = build(toy)
    data = cfg.out_dir / "site" / "data"
    assert json.loads((data / "atlas.json").read_text())["form"] == "split"
    edit(toy / "lean/Toy/Defs.lean", "∃ k, n = 2 * k", "∃ k, n = k + k")
    index, _, cfg = build(toy)
    rep = changes_json(toy, capsys)
    assert (cfg.out_dir / "maps" / f"{rep['from']['evidence']}.json").is_file()
    assert (cfg.out_dir / "maps" / f"{rep['to']['evidence']}.json").is_file()
    assert index["atlas_changes"][0]["path"] == "data/atlas-changes/0.json"
    first = json.loads((data / "atlas.json").read_text())
    doc = atlas.joined(first, lambda p: json.loads((data.parent / p).read_text()))
    assert "Toy.IsEven" in agrees(json.loads((data / "atlas-changes/0.json").read_text()),
                                  rep, doc)
