"""The map's outer ring (#848): the declarations outside the project that its declarations use
directly, on request. First on synthetic probe records with the standard library only; then on
a synthetic project of 40 declarations that uses 12 declarations of a library `Dep` in a
package of its own, on each Lean version the probe supports."""

import json
import math
import shutil
import subprocess

import pytest

from conftest import needs_lean, needs_tex
from atlas_ref_data import rec, reference_data
from prooflens import atlas
from prooflens import atlas_outside as ao
from prooflens.schemas import validate


def project():
    rs = [rec(f"P.{'AB'[i % 2]}.d{i}", f"P.{'AB'[i % 2]}", i + 1,
              [f"P.{'AB'[j % 2]}.d{j}" for j in (i // 2, i // 3) if j < i]) for i in range(40)]
    ring = [{"name": f"P.{'AB'[i % 2]}.d{i}", "module": f"P.{'AB'[i % 2]}",
             "outside": [[f"Dep.{'XY'[k % 2]}.e{k}", "theorem", f"Dep.{'XY'[k % 2]}", k % 3 == 0]
                         for k in range(12) if (i + k) % 7 == 0]
             + [["Nat", "inductive", "Init.Prelude", True]]} for i in range(40)]
    return rs, ring


def doc_of(rs):
    g = atlas.Graph(reference_data(rs))
    d, _ = atlas.document(g.ref, release="r-1", project={"name": "p", "commit": None,
                          "repository": None}, tool={"name": "m", "version": "0"}, graph=g)
    return g, d


def test_the_ring_is_its_own_document_and_changes_nothing_of_the_map():
    rs, ring = project()
    g, d = doc_of(rs)
    before = json.dumps(d, sort_keys=True)
    out = ao.document(ring, g.find, g.n, d, ring=True)
    validate(out, "atlas-outside")
    assert json.dumps(d, sort_keys=True) == before
    names = out["declarations"]["name"]
    assert len([n for n in names if n.startswith("Dep.")]) == 12 and "Nat" in names
    libs = {L["name"]: L for L in out["libraries"]}
    assert libs["Dep"]["size"] == 12 and libs["Lean core"]["size"] == 1
    assert [m["name"] for m in libs["Dep"]["modules"]] == ["Dep.X", "Dep.Y"]
    # Each library, and each module in it, is one band of the order.
    for L in out["libraries"]:
        assert all(names[j].startswith(L["name"] if L["name"] != "Lean core" else "Nat")
                   for j in range(L["from"], L["from"] + L["size"]))
    # Who uses what, both ways, by the map's declaration numbers.
    uo, ut = out["uses"]["offsets"], out["uses"]["targets"]
    bo, bt = out["used_by"]["offsets"], out["used_by"]["targets"]
    assert len(uo) == g.n + 1 and len(bo) == len(names) + 1
    pairs = {(i, j) for i in range(g.n) for j in ut[uo[i]:uo[i + 1]]}
    assert pairs == {(i, j) for j in range(len(names)) for i in bt[bo[j]:bo[j + 1]]}
    i = d["declarations"]["name"].index("P.A.d0")
    assert sorted(names[j] for j in ut[uo[i]:uo[i + 1]]) == ["Dep.X.e0", "Dep.Y.e7", "Nat"]
    assert out["counts"] == {"declarations": 13, "ring": 13, "uses": len(pairs), "using": 40}
    # Whether the statement mentions it, for each use, the same both ways.
    st_of = {(i, ut[k]): out["uses"]["statement"][k] for i in range(g.n)
             for k in range(uo[i], uo[i + 1])}
    assert st_of == {(bt[k], j): out["used_by"]["statement"][k] for j in range(len(names))
                     for k in range(bo[j], bo[j + 1])}
    assert st_of[(i, names.index("Dep.X.e0"))] == 1 and st_of[(i, names.index("Dep.Y.e7"))] == 0


NEIGHBOURS = [{"library": "Dep", "atlas": "https://example.org/dep/map/atlas-data.json"}]


def test_a_named_neighbour_is_recorded_without_the_ring_and_left_off_it_with_the_ring():
    rs, ring = project()
    g, d = doc_of(rs)
    only = ao.document(ring, g.find, g.n, d, NEIGHBOURS)
    validate(only, "atlas-outside")
    assert only["scope"] == "neighbours" and only["counts"]["ring"] == 0
    assert set(only["declarations"]["name"]) == {f"Dep.{'XY'[k % 2]}.e{k}" for k in range(12)}
    assert only["neighbours"] == [{**NEIGHBOURS[0], "package": None, "url": None, "commit": None,
                                   "declarations": 12}]
    assert all(v is None for v in only["declarations"]["x"])
    both = ao.document(ring, g.find, g.n, d, NEIGHBOURS, ring=True)
    validate(both, "atlas-outside")
    assert both["scope"] == "all" and both["counts"]["ring"] == 1
    assert [(L["name"], L["neighbour"]) for L in both["libraries"]] == [
        ("Dep", True), ("Lean core", False)]
    nat = both["declarations"]["name"].index("Nat")
    assert both["declarations"]["x"][nat] is not None
    assert all(both["declarations"]["x"][j] is None for j in range(12))


def test_the_configuration_names_neighbours_and_says_what_is_wrong():
    ring, nbs, problems = ao.read_config({"outside": True, "neighbours": [
        {"library": "Dep", "atlas": "https://example.org/a.json"},
        {"library": "Dep", "atlas": "https://example.org/b.json"},
        {"library": "Bad.Name", "atlas": "x"}, {"atlas": "y"}]})
    assert ring and nbs == [{"library": "Dep", "atlas": "https://example.org/a.json"}]
    assert len(problems) == 3 and "named twice" in problems[0]
    assert ao.read_config(None) == (False, [], [])


def test_the_ring_lies_beyond_every_cluster_in_both_arrangements_and_is_reproducible():
    rs, ring = project()
    g, d = doc_of(rs)
    out = ao.document(ring, g.find, g.n, d, ring=True)
    for x, y, cx, cy in (("x", "y", "x", "y"), ("apart_x", "apart_y", "apart_x", "apart_y")):
        far = max(math.hypot(c[cx], c[cy]) + c["r"] for c in d["clusters"]["list"])
        assert min(math.hypot(a, b) for a, b in zip(out["declarations"][x],
                                                   out["declarations"][y])) > far
    assert ao.document(ring, g.find, g.n, d, ring=True) == out
    # The same ring however the records are ordered.
    assert ao.document(list(reversed(ring)), g.find, g.n, d, ring=True)["declarations"] == \
        out["declarations"]


def angle_of(x, y):
    return math.atan2(y, x) % (2 * math.pi)


def test_the_ring_is_one_arc_per_library_and_module_with_gaps_and_named_middles():
    """Libraries and their top-level modules are arcs in the document's order from the top,
    with a gap between libraries and a smaller one between modules; each carries the middle of
    its arc in both arrangements; and the ring lies a cluster's extent beyond the map."""
    rs, ring = project()
    g, d = doc_of(rs)
    out = ao.document(ring, g.find, g.n, d, ring=True)
    D = out["declarations"]
    mods = [(L, M) for L in out["libraries"] for M in L["modules"]]
    spans = []
    for L, M in mods:
        angles = [angle_of(D["x"][j], D["y"][j]) for j in range(M["from"], M["from"] + M["size"])]
        rel = [(a - ao.START) % (2 * math.pi) for a in angles]
        spans.append((min(rel), max(rel), L["name"]))
        mid = (angle_of(M["x"], M["y"]) - ao.START) % (2 * math.pi)
        assert min(rel) - 1e-9 <= mid <= max(rel) + 1e-9 or M["size"] == 1
        # The same angle in both arrangements, but for the rounding to hundredths.
        assert angle_of(M["x"], M["y"]) == pytest.approx(angle_of(M["apart_x"], M["apart_y"]),
                                                         abs=0.01)
    # In order round the ring, apart by at least the gaps.
    for (a0, a1, l0), (b0, b1, l1) in zip(spans, spans[1:]):
        assert b0 - a1 >= (ao.LIBRARY_GAP if l0 != l1 else ao.MODULE_GAP) - 1e-9
    assert all("x" in L and "apart_y" in L for L in out["libraries"])
    far = max(math.hypot(c["x"], c["y"]) + c["r"] for c in d["clusters"]["list"])
    biggest = max(c["r"] for c in d["clusters"]["list"])
    assert min(math.hypot(a, b) for a, b in zip(D["x"], D["y"])) >= far + biggest - 0.01


RING_BITS = "36ece2e94e94a52a405dcbac1002b7562fd952468069e0bac9b58d89ab62990c"


def test_the_rings_places_are_the_same_bits_on_every_machine():
    import hashlib
    rs, ring = project()
    g, d = doc_of(rs)
    out = ao.document(ring, g.find, g.n, d, ring=True)
    got = hashlib.sha256(json.dumps([out["declarations"], out["libraries"]],
                                    sort_keys=True).encode()).hexdigest()
    assert got == RING_BITS


def test_a_ring_over_the_limit_is_not_written(monkeypatch):
    rs, ring = project()
    g, d = doc_of(rs)
    monkeypatch.setattr(ao, "LIMIT", 5)
    out = ao.document(ring, g.find, g.n, d, ring=True)
    assert out == {"unavailable": ao.too_large(13)} and "uses 13 of them" in out["unavailable"]
    monkeypatch.setattr(ao, "LIMIT", 100)
    monkeypatch.setattr(ao, "USES_LIMIT", 10)
    out = ao.document(ring, g.find, g.n, d, ring=True)
    assert "more than the 10 this part" in out["unavailable"] and "times" in out["unavailable"]


# -- a project and a library it requires, built with Lean ----------------------------------

DEP = "namespace Dep\n\n" + "\n".join(f"theorem e{k} : {k} = {k} := rfl"
                                      for k in range(12)) + "\n\nend Dep"
BASE = """namespace ToyBase

theorem add_le (a b : Nat) : a ≤ a + b := Nat.le_add_right a b

theorem unused_lemma : (1 : Nat) = 1 := rfl

structure Pt where
  x : Nat

end ToyBase
"""
# `import Lean`: at the pinned commit the reference map tool's probe compiles only in a project
# that imports Lean (#883).
PROJ_HEAD = "import Lean\nimport Dep\nimport ToyBase\n\nnamespace Proj\n\n"
PROJ_TAIL = """
theorem bound (a b : Nat) : a ≤ a + b := ToyBase.add_le a b

def origin : ToyBase.Pt := ⟨0⟩

def originX : Nat := origin.x
"""


def proj_source():
    lines = []
    for i in range(40):
        uses = [k for k in range(12) if (i + k) % 7 == 0]
        if uses:
            body = " ∧ ".join(f"({k} = {k})" for k in uses)
            proof = "⟨" + ", ".join(f"Dep.e{k}" for k in uses) + "⟩" if len(uses) > 1 \
                else f"Dep.e{uses[0]}"
            lines.append(f"theorem t{i} : {body} := {proof}")
        else:
            lines.append(f"theorem t{i} : True := trivial")
    return PROJ_HEAD + "\n".join(lines) + "\n" + PROJ_TAIL + "\nend Proj\n"


def make(tmp, toolchain):
    if subprocess.run(["elan", "toolchain", "list"], capture_output=True,
                      text=True).stdout.find(toolchain) < 0:
        pytest.skip(f"{toolchain} is not installed")
    dep, base, proj = tmp / "dep", tmp / "toybase", tmp / "proj"
    base.mkdir()
    (base / "lakefile.toml").write_text('name = "toybase"\ndefaultTargets = ["ToyBase"]\n\n'
                                        '[[lean_lib]]\nname = "ToyBase"\n')
    (base / "ToyBase.lean").write_text(BASE)
    (dep).mkdir()
    (dep / "lakefile.toml").write_text('name = "dep"\ndefaultTargets = ["Dep"]\n\n'
                                       '[[lean_lib]]\nname = "Dep"\n')
    (dep / "Dep.lean").write_text(DEP + "\n")
    (proj).mkdir()
    (proj / "lakefile.toml").write_text('name = "proj"\ndefaultTargets = ["Proj"]\n\n'
                                        '[[require]]\nname = "dep"\npath = "../dep"\n\n'
                                        '[[require]]\nname = "toybase"\n'
                                        'path = "../toybase"\n\n'
                                        '[[lean_lib]]\nname = "Proj"\n')
    (proj / "Proj.lean").write_text(proj_source())
    for d in (dep, base, proj):
        (d / "lean-toolchain").write_text(toolchain + "\n")
    subprocess.run(["lake", "build"], cwd=proj, check=True, capture_output=True, timeout=900)
    return proj


def run_cli(monkeypatch, capsys, cwd, *args):
    from prooflens import cli
    monkeypatch.chdir(cwd)
    code = 0
    try:
        cli.main(list(args))
    except SystemExit as e:
        code = e.code if isinstance(e.code, int) else 1
    return code, capsys.readouterr()


@needs_lean
@pytest.mark.parametrize("toolchain", ["leanprover/lean4:v4.32.0", "leanprover/lean4:v4.24.0"])
def test_the_ring_of_a_project_that_uses_a_library(tmp_path, monkeypatch, capsys, toolchain):
    proj = make(tmp_path, toolchain)
    data = proj / ".machinechecked" / "site" / "data"
    code, out = run_cli(monkeypatch, capsys, proj, "build")
    assert code == 0, out.err
    if toolchain == "leanprover/lean4:v4.24.0":
        # At the pinned commit the reference map tool's probe does not compile on Lean 4.24
        # (#883): the build succeeds without a map, and says why with Lean's first error.
        index = json.loads((data / "index.json").read_text())
        assert index["atlas_unavailable"].startswith(
            "The map was not made: the reference map tool's Lean probe (lake env lean "
            "AtlasProbe.lean) failed: ") and ": error" in index["atlas_unavailable"]
        assert not (data / "atlas.json").exists()
        return
    # Again, so that this build, like the next, reads the map's facts from the store (the
    # release of a map alone names whether they were extracted).
    code, out = run_cli(monkeypatch, capsys, proj, "build")
    plain = (data / "atlas.json").read_bytes()
    index = json.loads((data / "index.json").read_text())
    assert "atlas_outside" not in index and not (data / "atlas-outside.json").exists()
    code, out = run_cli(monkeypatch, capsys, proj, "build", "--outside")
    assert code == 0, out.err
    code, out = run_cli(monkeypatch, capsys, proj, "build")
    # The map differs by the one key that names its outside part, and in nothing else.
    with_ring = json.loads((data / "atlas.json").read_text())
    assert with_ring.pop("outside") == "data/atlas-outside.json"
    assert with_ring == json.loads(plain)
    index = json.loads((data / "index.json").read_text())
    assert index["atlas_outside"] == "data/atlas-outside.json"
    ring = json.loads((data / "atlas-outside.json").read_text())
    validate(ring, "atlas-outside")
    libs = {L["name"]: L for L in ring["libraries"]}
    assert libs["Dep"]["size"] == 12
    names, decls = ring["declarations"]["name"], with_ring["declarations"]["name"]
    i = decls.index("Proj.t1")
    uo, ut = ring["uses"]["offsets"], ring["uses"]["targets"]
    assert {names[j] for j in ut[uo[i]:uo[i + 1]] if names[j].startswith("Dep.")} == \
        {"Dep.e6"}
    i = decls.index("Proj.t0")
    assert {names[j] for j in ut[uo[i]:uo[i + 1]] if names[j].startswith("Dep.")} == \
        {"Dep.e0", "Dep.e7"}
    # A named neighbour: its declarations the project uses, folded as the map folds (the
    # structure's constructor and field stand for the structure), and none it does not use.
    from prooflens import atlas as atlas_mod
    work = proj / ".machinechecked" / "build"
    got = ao.facts(proj, work, reuse_only=True)
    g = atlas_mod.Graph(json.loads((data.parent / "map" / "atlas-data.json").read_text()))
    nb = ao.document(got["records"], g.find, g.n, with_ring,
                     [{"library": "ToyBase", "atlas": "https://example.org/toybase.json"}])
    validate(nb, "atlas-outside")
    assert set(nb["declarations"]["name"]) == {"ToyBase.add_le", "ToyBase.Pt"}
    assert nb["neighbours"][0]["declarations"] == 2
    # A local package: the manifest names it, and pins no revision.
    (src,) = ao.neighbour_sources(proj, [{"library": "ToyBase", "atlas": "x"}])
    assert (src["package"], src["commit"]) == ("toybase", None)
    b = with_ring["declarations"]["name"].index("Proj.bound")
    j = nb["declarations"]["name"].index("ToyBase.add_le")
    bo, bt = nb["used_by"]["offsets"], nb["used_by"]["targets"]
    assert bt[bo[j]:bo[j + 1]] == [b] and nb["used_by"]["statement"][bo[j]] == 0
    # The setting is kept: a later build without the flag keeps the ring.
    code, out = run_cli(monkeypatch, capsys, proj, "build")
    assert json.loads((data / "index.json").read_text())["atlas_outside"]
    if toolchain != "leanprover/lean4:v4.32.0":
        return
    # A map stored in parts leaves this part its own file, the same as with the single form.
    from prooflens import atlas as atlas_mod
    monkeypatch.setattr(atlas_mod, "SPLIT_FROM", 2)
    monkeypatch.setattr(atlas_mod, "CHUNK", 8)
    code, out = run_cli(monkeypatch, capsys, proj, "build")
    assert code == 0, out.err
    first = json.loads((data / "atlas.json").read_text())
    assert first["form"] == "split" and first["outside"] == "data/atlas-outside.json"
    assert json.loads((data / "atlas-outside.json").read_text()) == ring
    monkeypatch.undo()
    # A request that fails gives the map without the ring, and says why.
    from prooflens import facts, simple
    real = simple.probe_modules

    def failing(root, modules, libs, requests, *a, **k):
        recs, failed = real(root, modules, libs, requests, *a, **k)
        for r in recs:
            if r.get("record") == "outside":
                r["errors"] = ["probe-error: a synthetic failure"]
        return [r for r in recs if r.get("record") != "atlas-outside"], failed
    monkeypatch.setattr(simple, "probe_modules", failing)
    shutil.rmtree(proj / ".machinechecked" / "build" / facts.DIR / "outside")
    code, out = run_cli(monkeypatch, capsys, proj, "build")
    assert code == 0, out.err
    index = json.loads((data / "index.json").read_text())
    assert "atlas_outside" not in index and not (data / "atlas-outside.json").exists()
    assert "a synthetic failure" in index["atlas_outside_unavailable"]
    # The map as it was, but for its release, which names that this build started a session.
    assert {**json.loads((data / "atlas.json").read_text()), "release": None} == \
        {**json.loads(plain), "release": None}


def test_a_full_assessment_asks_for_the_ring_in_its_configuration(toy, monkeypatch):
    """`[atlas] outside = true` asks for the ring, and naming a neighbour asks for its uses;
    without either nothing is asked."""
    from prooflens import config as cfgmod
    from prooflens import pipeline
    asked = []
    monkeypatch.setattr(ao, "facts", lambda *a, **k: asked.append(a) or {"records": []})
    cfg = cfgmod.load(toy / "machinechecked.toml")
    assert pipeline.outside_facts(cfg) is None and asked == []
    with open(toy / "machinechecked.toml", "a") as f:
        f.write("\n[atlas]\noutside = true\n")
    cfg = cfgmod.load(toy / "machinechecked.toml")
    assert pipeline.outside_facts(cfg, reuse_only=True) == {"records": [], "ring": True,
                                                            "neighbours": []}
    assert asked[0][0] == cfg.lean_root and asked[0][-1] is True
    edit_toml = (toy / "machinechecked.toml").read_text().replace("outside = true\n", (
        "[[atlas.neighbours]]\nlibrary = \"ToyBase\"\n"
        "atlas = \"https://example.org/toybase/map/atlas-data.json\"\n"))
    (toy / "machinechecked.toml").write_text(edit_toml)
    got = pipeline.outside_facts(cfgmod.load(toy / "machinechecked.toml"))
    assert got["ring"] is False and got["neighbours"][0]["library"] == "ToyBase"


@needs_lean
@needs_tex
def test_an_export_carries_the_ring_only_with_the_map(toy_mapped, tmp_path):
    from conftest import build, edit
    toy = toy_mapped
    from prooflens import config as cfgmod
    from prooflens.export import export
    with open(toy / "machinechecked.toml", "a") as f:
        f.write("\n[atlas]\noutside = true\n")
    index, _, cfg = build(toy)
    site = cfg.out_dir / "site" / "data"
    assert index["atlas_outside"] == "data/atlas-outside.json"
    ring = json.loads((site / "atlas-outside.json").read_text())
    assert "Lean core" in {L["name"] for L in ring["libraries"]}
    out = tmp_path / "public"
    export(cfgmod.load(toy / "machinechecked.toml"), out)
    assert json.loads((out / "data/index.json").read_text())["atlas_outside"] == \
        "data/atlas-outside.json"
    assert json.loads((out / "data/atlas-outside.json").read_text()) == ring
    edit(toy / "machinechecked.toml", "lean = true", "lean = false")
    closed = tmp_path / "closed"
    export(cfgmod.load(toy / "machinechecked.toml"), closed)
    assert not (closed / "data/atlas-outside.json").exists()
    pidx = json.loads((closed / "data/index.json").read_text())
    assert "atlas_outside" not in pidx and "atlas_outside_unavailable" not in pidx


def test_a_neighbours_package_and_pinned_revision_come_from_the_lake_manifest(tmp_path):
    """The package whose sources hold the neighbour's root module provides it: a fetched one
    gives its pinned revision and address, a local one none, and a library no package holds,
    or two do, gives nothing."""
    root = tmp_path / "proj"
    (root / ".lake/packages/toybase").mkdir(parents=True)
    (root / ".lake/packages/toybase/ToyBase.lean").write_text("")
    (root / ".lake/packages/other").mkdir(parents=True)
    (root / "../local/Local.lean").parent.mkdir(parents=True, exist_ok=True)
    (root / "../local/Local.lean").write_text("")
    (root / "../twice").mkdir()
    (root / "../twice/Twice.lean").write_text("")
    (root / ".lake/packages/other/Twice.lean").write_text("")
    (root / "lake-manifest.json").write_text(json.dumps({"version": "1.1.0", "packages": [
        {"type": "git", "name": "toybase", "url": "https://example.org/toybase.git",
         "rev": "0123456789abcdef0123456789abcdef01234567", "subDir": None},
        {"type": "git", "name": "other", "url": "https://example.org/other.git", "rev": "ff"},
        {"type": "path", "name": "local", "dir": "../local"},
        {"type": "path", "name": "twice", "dir": "../twice"}]}))
    got = {n["library"]: n for n in ao.neighbour_sources(root, [
        {"library": lib, "atlas": "x"} for lib in ("ToyBase", "Local", "Twice", "Absent")])}
    assert (got["ToyBase"]["package"], got["ToyBase"]["url"], got["ToyBase"]["commit"]) == (
        "toybase", "https://example.org/toybase.git", "0123456789abcdef0123456789abcdef01234567")
    assert (got["Local"]["package"], got["Local"]["commit"]) == ("local", None)
    assert got["Twice"]["package"] is None and got["Absent"]["package"] is None
    assert ao.neighbour_sources(tmp_path / "none", [{"library": "X", "atlas": "y"}])[0][
        "commit"] is None


def test_the_rings_layout_calls_no_function_of_the_platforms_mathematical_library():
    import inspect
    import re
    src = "".join(inspect.getsource(f) for f in (ao._place, ao._arcs, ao._mark, ao._xy,
                                                   ao._extent))
    assert set(re.findall(r"math\.(\w+)", src)) <= {"sqrt"}
