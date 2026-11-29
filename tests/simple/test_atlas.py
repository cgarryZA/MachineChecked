"""The map's probe request (#811): one `atlas-decl` record for every constant of the project's
libraries, reachable from a main result or not, on a copy of the toy example's Lean project, on
each Lean version the probe supports.

In the toy example, the proofs of the paper's claims (`Toy.Acceptance.thm_*`, `prop_*`) are the
main results; the witness `thm_even_add_hypotheses` is used by none of them, so a `deps` walk
from them never reaches it, and the map must still list it. `Toy.triangle` is defined by pattern
matching, so Lean generates `Toy.triangle.match_1` and equation lemmas for it, which are not
user-facing.
"""

import shutil
import subprocess

import pytest

from conftest import TOY, needs_lean
from prooflens import atlas
from prooflens.simple import ViewError

MAIN = ["Toy.Acceptance.thm_even_add", "Toy.Acceptance.thm_triangle", "Toy.Acceptance.prop_pred",
        "Toy.Acceptance.prop_pred_pos", "Toy.Acceptance.thm_bound"]
UNUSED = "Toy.Acceptance.thm_even_add_hypotheses"


def lean_copy(dst, toolchain=None):
    shutil.copytree(TOY / "lean", dst, ignore=shutil.ignore_patterns(".lake"))
    if toolchain:
        if subprocess.run(["elan", "toolchain", "list"], capture_output=True,
                          text=True).stdout.find(toolchain) < 0:
            pytest.skip(f"{toolchain} is not installed")
        (dst / "lean-toolchain").write_text(toolchain + "\n")
    subprocess.run(["lake", "build"], cwd=dst, check=True, capture_output=True, timeout=900)
    return dst


@pytest.fixture(scope="module", params=[None, "leanprover/lean4:v4.24.0"])
def toy_lean(request, tmp_path_factory):
    return lean_copy(tmp_path_factory.mktemp("atlas") / "lean", request.param)


def reached(by: dict, roots: list[str]) -> set[str]:
    seen, stack = set(), list(roots)
    while stack:
        n = stack.pop()
        if n in seen or n not in by:
            continue
        seen.add(n)
        stack += by[n]["statement_uses"] + by[n]["value_uses"]
    return seen


@needs_lean
def test_every_constant_once_with_what_it_uses(toy_lean):
    out = atlas.extract(toy_lean)
    recs = out["records"]
    by = {r["name"]: r for r in recs}
    # One record per constant.
    assert len(by) == len(recs) == out["constants"]
    assert out["modules"] == ["Toy", "Toy.Acceptance", "Toy.Defs", "Toy.PaperSpec"]
    thm = by["Toy.Acceptance.thm_bound"]
    assert thm["kind"] == "theorem" and thm["module"] == "Toy.Acceptance" and thm["user_facing"]
    assert thm["range"]["line"] < thm["range"]["end_line"]
    assert thm["statement_uses"] == ["Toy.PaperSpec.thm_bound"]
    assert not thm["sorry"] and thm["value_external"] > 0
    # The index sessions ask for no statement: the index prints them, complete.
    assert thm["statement"] is None
    assert out["statements"]["Toy.Acceptance.thm_bound"] == "Toy.PaperSpec.thm_bound"
    spec = by["Toy.PaperSpec.thm_bound"]
    assert spec["doc"].startswith("Theorem 2.4") and "Toy.triangle" in spec["value_uses"]
    # The witness: the map lists it, though no main result's walk reaches it.
    assert UNUSED in by and by[UNUSED]["statement_uses"] == ["Toy.IsEven"]
    assert UNUSED not in reached(by, MAIN)
    # What Lean generates for `triangle` is there, and is not user-facing.
    gen = [n for n in by if n.startswith("Toy.triangle.") or ".triangle.match_1" in n]
    assert "Toy.triangle.match_1" in gen and not any(by[n]["user_facing"] for n in gen)
    assert all(by[n]["doc"] is None for n in gen)
    private = [r for r in recs if r["name"].startswith("_private.")]
    assert all(not r["user_name"].startswith("_private.") for r in private)
    assert by["Toy.IsEven"]["kind"] == "def" and by["Toy.IsEven"]["detail"] is None


@needs_lean
def test_a_walk_from_a_main_result_misses_what_the_map_lists(toy_lean):
    """`deps` from the theorem whose witness it is does not reach the witness."""
    from prooflens.deps import inspect
    doc = inspect(toy_lean, "Toy.Acceptance.thm_even_add")
    assert doc["ok"]
    members = {m["name"] for m in doc["closure"]["members"]}
    assert "Toy.IsEven" in members and UNUSED not in members


@needs_lean
def test_the_answer_is_kept_until_a_module_changes(tmp_path):
    root = lean_copy(tmp_path / "lean")
    first = atlas.extract(root)
    assert not first["cache"]["hit"]
    # A second request starts no Lean session.
    again = atlas.extract(root, lake="/bin/false")
    assert again["cache"]["hit"] and again["records"] == first["records"]
    # An edit to a module, built, reopens the answer.
    defs = root / "Toy" / "Defs.lean"
    defs.write_text(defs.read_text().replace(
        "end Toy", "theorem lonely : triangle 0 = 0 := rfl\n\nend Toy"))
    subprocess.run(["lake", "build"], cwd=root, check=True, capture_output=True, timeout=900)
    with pytest.raises(ViewError):
        atlas.extract(root, reuse_only=True)
    fresh = atlas.extract(root)
    assert not fresh["cache"]["hit"]
    lonely = next(r for r in fresh["records"] if r["name"] == "Toy.lonely")
    assert lonely["user_facing"] and "Toy.triangle" in lonely["statement_uses"]
    assert fresh["constants"] > first["constants"]


@needs_lean
def test_a_long_statement_is_cut_as_inspect_cuts_it(tmp_path):
    root = tmp_path / "long"
    root.mkdir()
    shutil.copyfile(TOY / "lean" / "lean-toolchain", root / "lean-toolchain")
    (root / "lakefile.toml").write_text('name = "long"\ndefaultTargets = ["Long"]\n\n'
                                        '[[lean_lib]]\nname = "Long"\n')
    text = "x" * 5000
    (root / "Long.lean").write_text(f'theorem Long.t : "{text}" = "{text}" := rfl\n')
    subprocess.run(["lake", "build"], cwd=root, check=True, capture_output=True, timeout=900)
    from prooflens.deps import statement_cut
    f = atlas.extract(root)
    assert len(f["statements"]["Long.t"]) > 10000
    d, t = atlas.document(f["records"], release=None, project={"name": "l", "commit": None,
                                                                "repository": None},
                          tool={"name": "machinechecked", "version": "0"},
                          statements=f["statements"])
    i = d["declarations"]["name"].index("Long.t")
    assert statement_cut(t["statement"][i]) and t["statement"][i].startswith('"xxx')
    assert t["statement_cut"][i] == 1


def test_a_failed_request_or_module_is_an_error_not_a_smaller_map(tmp_path, monkeypatch):
    """A map with a module missing would call its declarations unused: a module that does not
    load, or an `atlas` request that failed, gives no map."""
    from prooflens import simple
    root = tmp_path / "p"
    (root / "A").mkdir(parents=True)
    (root / "lakefile.toml").write_text('name = "p"\n\n[[lean_lib]]\nname = "A"\n')
    monkeypatch.setattr(atlas, "built_modules", lambda r, l: (["A"], []))
    monkeypatch.setattr(simple, "built_modules", lambda r, l: (["A"], []))

    def answer(records, failed=None):
        def probe(root, modules, libs, requests, lake="lake", log=None, work=None,
                  sessions=None, **k):
            sessions["A"] = ["A"]
            base = [{"record": "module", "name": "A", "imports": []}, {"record": "done"}]
            return [dict(r, probe_group="A") for r in records + base], failed or {}
        return probe
    monkeypatch.setattr(simple, "probe_modules", answer(
        [{"record": "atlas-decl", "name": "A.x", "module": "A"},
         {"record": "atlas", "name": "", "errors": ["probe-error: maximum recursion depth"]}]))
    with pytest.raises(ViewError, match="not extracted"):
        atlas.extract(root, refresh=True)
    monkeypatch.setattr(simple, "probe_modules", answer([], {"A": "error: unknown module"}))
    with pytest.raises(ViewError):
        atlas.extract(root, refresh=True)
    ok = [{"record": "atlas-decl", "name": "A.x", "module": "A"},
          {"record": "atlas-decl", "name": "B.y", "module": "B"},
          {"record": "atlas", "name": "", "errors": [], "count": 2}]
    monkeypatch.setattr(simple, "probe_modules", answer(ok))
    out = atlas.extract(root, refresh=True)
    # Each module's records are its own: a constant of another module is kept with that one.
    assert [r["name"] for r in out["records"]] == ["A.x"] and not out["cache"]["hit"]


# Folding (#812) against Lean: a synthetic project with each kind of generated constant.
FOLD = """namespace Fold

def helper (n : Nat) : Nat := n + 0

theorem helper_eq (n : Nat) : helper n = n := rfl

@[simp] theorem helper_simp (n : Nat) : helper n = n := rfl

theorem helper_le (n : Nat) : helper n ≤ n := Nat.le_of_eq (helper_eq n)

/-- Proved by `simp` with a lemma that is not an equation: Lean makes an auxiliary lemma. -/
theorem bound (n : Nat) : helper n ≤ n ∧ True := by
  simp [-helper_simp, helper_le]

def pick : Nat → Nat
  | 0 => 1
  | n + 1 => pick n + helper n

theorem pick_succ (n : Nat) : pick (n + 1) = pick n + helper n := by simp [pick]

def Bound : Nat := 7

structure Pair where
  fst : Nat
  snd : Nat := helper 3
  le : fst ≤ fst + Bound := by omega

def Pair.sum (p : Pair) : Nat := p.fst + p.snd

private theorem secret (n : Nat) : helper n + 0 = n := by simp [helper_eq]

theorem uses_secret (n : Nat) : helper n + 0 = n := secret n

notation "⟪" n "⟫" => helper n

theorem notated (n : Nat) : ⟪n⟫ = n := helper_eq n

end Fold
"""


@pytest.fixture(scope="module", params=[None, "leanprover/lean4:v4.24.0"])
def fold_project(request, tmp_path_factory):
    root = tmp_path_factory.mktemp("fold") / "fold"
    (root / "Fold").mkdir(parents=True)
    toolchain = request.param or (TOY / "lean" / "lean-toolchain").read_text().strip()
    if subprocess.run(["elan", "toolchain", "list"], capture_output=True,
                      text=True).stdout.find(toolchain) < 0:
        pytest.skip(f"{toolchain} is not installed")
    (root / "lean-toolchain").write_text(toolchain + "\n")
    (root / "lakefile.toml").write_text('name = "fold"\ndefaultTargets = ["Fold"]\n\n'
                                        '[[lean_lib]]\nname = "Fold"\n')
    (root / "Fold.lean").write_text("import Fold.Basic\n")
    (root / "Fold" / "Basic.lean").write_text(FOLD)
    subprocess.run(["lake", "build"], cwd=root, check=True, capture_output=True, timeout=900)
    return root


@needs_lean
def test_generated_constants_fold_into_their_declarations(fold_project):
    from prooflens.folding import fold
    recs = atlas.extract(fold_project)["records"]
    f = fold(recs)
    shown = set(f.shown)
    uses = lambda n: ({f.shown[j] for j in f.statement[f.index[n]]},  # noqa: E731
                      {f.shown[j] for j in f.value[f.index[n]]})
    assert shown == {f"Fold.{n}" for n in (
        "helper", "helper_eq", "helper_simp", "helper_le", "bound", "pick", "pick_succ", "Bound",
        "Pair", "Pair.sum", "secret", "uses_secret", "«term⟪_⟫»", "notated")}
    # The auxiliary lemma `simp` made is part of `bound`'s proof.
    aux = [n for n in f.owner if n.startswith("Fold.bound._simp")]
    assert aux and all(f.shown[f.owner[n]] == "Fold.bound" for n in aux)
    assert "Fold.helper_le" in uses("Fold.bound")[1]
    # Equation lemmas and matchers belong to `pick`.
    assert {f.shown[f.owner[n]] for n in f.owner if "pick." in n} == {"Fold.pick"}
    assert f.folded[f.index["Fold.pick"]] >= 3
    # The structure holds its constructor, fields and eliminators; what its fields state is in
    # its statement, a field's default in its value.
    assert all(f.shown[f.owner[f"Fold.Pair.{p}"]] == "Fold.Pair"
               for p in ("mk", "fst", "snd", "le", "rec", "casesOn"))
    assert uses("Fold.Pair")[0] == {"Fold.Bound"} and "Fold.helper" in uses("Fold.Pair")[1]
    assert uses("Fold.Pair.sum")[1] == {"Fold.Pair"}
    # The private theorem is known by its own name.
    mangled = f.names[f.shown.index("Fold.secret")]
    assert mangled.startswith("_private.") and uses("Fold.uses_secret")[1] == {"Fold.secret"}
    # The notation's macro rules belong to no declaration and are looked through.
    assert any(o is None and "macroRules" in n for n, o in f.owner.items())


@needs_lean
def test_inspect_lists_the_declarations_the_map_has(fold_project):
    from prooflens.deps import inspect
    doc = inspect(fold_project, "Fold.Pair.sum")
    members = {m["name"]: m for m in doc["closure"]["members"]}
    assert "Fold.Pair" in members and not any(n.startswith("Fold.Pair.") for n in members)
    assert doc["statement_dependencies"] == ["Fold.Pair"]
    assert members["Fold.Pair"]["statement_dependencies"] == ["Fold.Bound"]
    assert members["Fold.Pair"]["folded"] > 0 and doc["closure"]["generated"] > 0
    proof = inspect(fold_project, "Fold.bound")
    assert "Fold.helper_le" in proof["proof_dependencies"]
    assert not any("_simp" in m["name"] for m in proof["closure"]["members"])


# The map in the build's site data (#813–#816, #818, #823): written by `build` in both modes,
# from the facts the build's index keeps, with no Lean session of its own.

@pytest.fixture(scope="module")
def toy_built(tmp_path_factory):
    from conftest import build
    dst = tmp_path_factory.mktemp("toybuilt") / "toy"
    shutil.copytree(TOY, dst, ignore=shutil.ignore_patterns(".machinechecked", ".prooflens"),
                    symlinks=True)
    index, body, cfg = build(dst)
    return dst, index, cfg


def site_json(cfg, name):
    import json
    return json.loads((cfg.out_dir / "site" / "data" / name).read_text(encoding="utf-8"))


@needs_lean
def test_build_writes_the_map_into_the_site_data(toy_built):
    from prooflens.schemas import validate
    _, index, cfg = toy_built
    written = site_json(cfg, "index.json")
    assert written["atlas"] == index["atlas"] == "data/atlas.json"
    assert "atlas_unavailable" not in written
    doc, text = site_json(cfg, "atlas.json"), site_json(cfg, "atlas-text.json")
    validate(doc, "atlas")
    validate(text, "atlas-text")
    d = doc["declarations"]
    names = d["name"]
    assert doc["release"] == written["release"] and doc["counts"]["declarations"] == len(names)
    assert doc["project"]["commit"] == written["project"]["commit"]
    assert UNUSED in names and "Toy.triangle.match_1" not in names
    # The main results: no workspace saves any, so the proofs of the accepted formal claims.
    mr = doc["main_results"]
    accepted = {c["id"] for c in written["claims"] if c["status_code"] == "formal.accepted"}
    assert mr["basis"] == "accepted-clauses" and set(sum(mr["claims_of"], [])) == accepted
    assert all(d["steps"][i] == 0 for i in mr["declarations"])
    # Claims carry their declarations and roles, and no status.
    bound = next(c for c in doc["claims"] if c["id"] == "T:thm:bound")
    roles = {(names[i], r) for i, r in bound["declarations"]}
    assert roles == {("Toy.PaperSpec.thm_bound", "spec"), ("Toy.Acceptance.thm_bound", "accept")}
    assert '"status' not in json_text(doc) and '"class"' not in json_text(doc)
    pred = next(c for c in doc["claims"] if c["id"] == "T:prop:pred")
    assert ("Toy.Acceptance.prop_pred", "refute") in {(names[i], r) for i, r in pred["declarations"]}
    # The Lean text is a file of its own.
    i = names.index("Toy.Acceptance.thm_even_add_hypotheses")
    assert text["statement"][i].startswith("Toy.IsEven 2") and text["doc"][i].startswith("The hyp")


def json_text(doc):
    import json
    return json.dumps(doc)


@needs_lean
def test_saved_main_results_remeasure_the_map_without_lean(toy_built, monkeypatch):
    """An auditor's saved main results replace the fallback the next time the site is written,
    from the stored facts: no Lean session starts."""
    from prooflens import pipeline, simple
    from prooflens import review_cli as rc
    from prooflens import workspace as wsp
    from prooflens.targets import Snapshot
    _, _, cfg = toy_built
    snap = Snapshot(cfg.out_dir / "site" / "data")
    p = wsp.open_for(cfg.out_dir, rc.parse_reviewer("human:A-Auditor"), "informed",
                     sources=snap.sources())
    wsp.update(p, [{"op": wsp.MAIN_OP, "main": ["T:thm:bound"]}], snap, cfg.lean_root)

    def no_lean(*a, **k):
        raise AssertionError("a Lean session started")
    monkeypatch.setattr(simple, "probe_modules", no_lean)
    pipeline.rebuild_site(cfg)
    doc = site_json(cfg, "atlas.json")
    mr, names = doc["main_results"], doc["declarations"]["name"]
    assert mr["basis"] == "saved" and mr["workspace"] == wsp.read(p)["id"]
    assert [names[i] for i in mr["declarations"]] == ["Toy.Acceptance.thm_bound"]
    assert mr["claims_of"] == [["T:thm:bound"]] and mr["pins"]["release"]
    steps = dict(zip(names, doc["declarations"]["steps"]))
    assert steps["Toy.triangle"] is not None and steps[UNUSED] is None
    assert steps["Toy.Acceptance.thm_even_add"] is None
    wsp.update(p, [{"op": wsp.MAIN_OP, "main": []}], snap, cfg.lean_root)


@needs_lean
def test_a_new_leaf_moves_only_its_neighbourhood_on_the_toy_example(tmp_path):
    """The positions of two builds of the toy example's Lean, before and after a lemma that
    nothing uses is added: only declarations of the new lemma's cluster may move."""
    root = lean_copy(tmp_path / "lean")

    def positions():
        f = atlas.extract(root)
        d, _ = atlas.document(f["records"], release=None, project={"name": "t", "commit": None,
                                                                    "repository": None},
                              tool={"name": "machinechecked", "version": "0"})
        dd = d["declarations"]
        return {n: (x, y, dd["cluster"][i]) for i, (n, x, y) in
                enumerate(zip(dd["name"], dd["x"], dd["y"]))}

    before, again = positions(), positions()
    assert before == again
    defs = root / "Toy" / "Defs.lean"
    defs.write_text(defs.read_text().replace(
        "end Toy", "theorem lonely : triangle 0 = 0 := rfl\n\nend Toy"))
    subprocess.run(["lake", "build"], cwd=root, check=True, capture_output=True, timeout=900)
    after = positions()
    moved = [n for n in before
             if abs(before[n][0] - after[n][0]) + abs(before[n][1] - after[n][1]) > 0.05]
    lonely = after["Toy.lonely"][2]
    assert all(after[n][2] == lonely for n in moved), moved


@needs_lean
def test_zero_configuration_writes_the_map_with_its_links_as_main_results(tmp_path):
    import json
    from prooflens.simple import build_view, save_link, write_view_site
    plain = tmp_path / "plain"
    shutil.copytree(TOY.parent / "plain-paper", plain, symlinks=True, ignore=shutil.ignore_patterns(
        ".prooflens", ".machinechecked", "prooflens.links.json", "machinechecked.links.json"))
    paper = plain / "paper/main.tex"
    first = build_view(plain, paper, plain / ".machinechecked", log=lambda m: None)
    claim = next(c for c in first["body"]["claims"] if c["kind"] == "theorem")
    save_link(plain, "paper/main.tex", claim["key"], ["Plain.odd_add_odd"])
    view = build_view(plain, paper, plain / ".machinechecked", log=lambda m: None)
    site = plain / ".machinechecked" / "site"
    index = write_view_site(view, site, None, plain, site.parent)
    assert index["atlas"] == "data/atlas.json"
    doc = json.loads((site / "data" / "atlas.json").read_text(encoding="utf-8"))
    names = doc["declarations"]["name"]
    mr = doc["main_results"]
    assert mr["basis"] == "links" and [names[i] for i in mr["declarations"]] == ["Plain.odd_add_odd"]
    linked = next(c for c in doc["claims"] if c["id"] == claim["id"])
    assert [(names[i], r) for i, r in linked["declarations"]] == [("Plain.odd_add_odd", "link")]
    assert {"Plain.Odd", "Plain.oddSum", "Plain.oddSum_eq_sq"} <= set(names)


@needs_lean
def test_an_unbuilt_project_says_why_it_has_no_map(tmp_path):
    from prooflens.simple import build_view, write_view_site
    plain = tmp_path / "plain"
    shutil.copytree(TOY.parent / "plain-paper", plain, symlinks=True, ignore=shutil.ignore_patterns(
        ".lake", ".prooflens", ".machinechecked", "prooflens.links.json",
        "machinechecked.links.json"))
    view = build_view(plain, plain / "paper/main.tex", plain / ".machinechecked",
                      log=lambda m: None)
    site = plain / ".machinechecked" / "site"
    index = write_view_site(view, site, None, plain, site.parent)
    assert "atlas" not in index and index["atlas_unavailable"].startswith("The map was not")
    assert not (site / "data" / "atlas.json").exists()


# The map for agents and for a project with no paper (#823).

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
def test_inspect_all_reads_the_map_with_the_statuses_the_claims_pages_show(toy_built,
                                                                           monkeypatch, capsys):
    import json
    root, _, cfg = toy_built
    code, out = run_cli(monkeypatch, capsys, root, "inspect", "--all", "--json")
    assert code == 0, out.err
    doc = json.loads(out.out)
    assert doc["schema"] == "machinechecked/atlas-measures@1" and doc["ok"]
    index = site_json(cfg, "index.json")
    status = {c["id"]: (c["status"], c["status_code"]) for c in index["claims"]}
    shown = [(c["id"], c["status"], c["status_code"]) for r in doc["declarations"]
             for c in r["claims"]]
    assert shown and all(status[i] == (s, code_) for i, s, code_ in shown)
    # What a change to `Toy.triangle` could reach, and the claims among it.
    code, out = run_cli(monkeypatch, capsys, root, "inspect", "Toy.triangle", "--all", "--json")
    d = json.loads(out.out)["declaration"]
    assert {"Toy.Acceptance.thm_bound", "Toy.PaperSpec.thm_triangle"} <= \
        set(d["depended_on_by_names"])
    assert {"T:thm:bound", "T:thm:triangle"} <= {c["id"] for c in d["claims_reached"]}
    code, out = run_cli(monkeypatch, capsys, root, "inspect", "--all", "--unused", "--json")
    rows = json.loads(out.out)["declarations"]
    assert rows and all(r["steps"] is None for r in rows) and UNUSED in {r["name"] for r in rows}
    code, out = run_cli(monkeypatch, capsys, root, "inspect", "--all", "--top", "depended-on",
                        "--limit", "2")
    assert code == 0 and "Toy.triangle" in out.out.splitlines()[3]
    code, out = run_cli(monkeypatch, capsys, root, "inspect", "Toy.nothing", "--all", "--json")
    assert code == 1 and json.loads(out.out)["status"] == "not found"


def test_inspect_all_without_a_map_could_not_run(tmp_path, monkeypatch, capsys):
    import json
    (tmp_path / "lakefile.toml").write_text('name = "p"\n\n[[lean_lib]]\nname = "P"\n')
    code, out = run_cli(monkeypatch, capsys, tmp_path, "inspect", "--all", "--json")
    assert code == 2 and json.loads(out.out)["error"]["kind"] == "no-map"


@needs_lean
def test_a_lake_project_with_no_paper_gets_the_map_alone(tmp_path, monkeypatch, capsys):
    import json
    root = tmp_path / "nopaper"
    shutil.copytree(TOY.parent / "plain-paper", root, symlinks=True, ignore=shutil.ignore_patterns(
        "paper", "formalization.yaml", ".prooflens", ".machinechecked", "*.links.json"))
    code, out = run_cli(monkeypatch, capsys, root, "build")
    assert code == 0, out.err
    assert "no paper" in out.out and (root / ".machinechecked" / "MachineChecked.html").exists()
    data = root / ".machinechecked" / "site" / "data"
    index = json.loads((data / "index.json").read_text(encoding="utf-8"))
    assert index["papers"] == [] and index["claims"] == [] and index["atlas"] == "data/atlas.json"
    doc = json.loads((data / "atlas.json").read_text(encoding="utf-8"))
    assert doc["main_results"]["basis"] == "tool"
    assert {"Plain.odd_add_odd", "Plain.oddSum_eq_sq"} <= set(doc["declarations"]["name"])
    assert (root / ".machinechecked" / "site" / "audit.json").exists()


@needs_lean
def test_a_large_map_is_written_in_parts_and_reads_the_same(toy_built, tmp_path, monkeypatch):
    """Above the threshold the site's map is written in parts (here the threshold and the
    chunk are lowered to the toy's size); `inspect --all` reads it as it reads the single form,
    and writing a small map again removes the parts."""
    import json
    from prooflens import atlas
    root, _, cfg = toy_built
    data = cfg.out_dir / "site" / "data"
    copy = tmp_path / "data"
    shutil.copytree(data, copy)
    index = json.loads((copy / "index.json").read_text())
    chunks = {f.name: json.loads(f.read_text()) for f in (copy / "claims").glob("*.json")}
    facts = atlas.site_facts(cfg.lean_root, cfg.out_dir / "build")
    n = len(json.loads((data / "atlas.json").read_text())["declarations"]["name"])
    atlas.write_site(copy, index, chunks, facts, cfg.out_dir, cfg.lean_root)
    single, single_one = atlas.measures(copy), atlas.measures(copy, "Toy.triangle")
    monkeypatch.setattr(atlas, "SPLIT_FROM", 2)
    monkeypatch.setattr(atlas, "CHUNK", max(1, n // 3))
    atlas.write_site(copy, index, chunks, facts, cfg.out_dir, cfg.lean_root)
    first = json.loads((copy / "atlas.json").read_text())
    assert first["form"] == "split" and "edges" not in first
    assert set(first["declarations"]) == set(atlas.DRAWN)
    assert len(first["parts"]["names"]) >= 3
    assert all((copy.parent / p).is_file() for p in
               [*first["parts"]["names"], first["parts"]["columns"], first["parts"]["uses"],
                first["parts"]["used_by"]])
    text = json.loads((copy / "atlas-text.json").read_text())
    assert text["form"] == "split" and all((copy.parent / p).is_file() for p in text["files"])
    assert json.loads((copy / "index.json").read_text())["atlas"] == "data/atlas.json"
    assert atlas.measures(copy) == single
    assert atlas.measures(copy, "Toy.triangle") == single_one
    monkeypatch.undo()
    atlas.write_site(copy, index, chunks, facts, cfg.out_dir, cfg.lean_root)
    assert json.loads((copy / "atlas.json").read_text())["form"] == "single"
    assert not (copy / "atlas").exists()
    monkeypatch.setattr(atlas, "MAP_LIMIT", n - 1)
    atlas.write_site(copy, index, chunks, facts, cfg.out_dir, cfg.lean_root)
    why = json.loads((copy / "index.json").read_text())["atlas_unavailable"]
    assert f"has {n:,} declarations" in why and not (copy / "atlas.json").exists()
    with pytest.raises(atlas.AtlasMissing, match="more than"):
        atlas.measures(copy)
