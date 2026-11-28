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
    out = atlas.extract(toy_lean, statements=True)
    recs = out["records"]
    by = {r["name"]: r for r in recs}
    # One record per constant, and the session's own count agrees.
    assert len(by) == len(recs) == out["constants"] == sum(out["counts"].values())
    assert out["modules"] == ["Toy", "Toy.Acceptance", "Toy.Defs", "Toy.PaperSpec"]
    thm = by["Toy.Acceptance.thm_bound"]
    assert thm["kind"] == "theorem" and thm["module"] == "Toy.Acceptance" and thm["user_facing"]
    assert thm["range"]["line"] < thm["range"]["end_line"]
    assert thm["statement_uses"] == ["Toy.PaperSpec.thm_bound"]
    assert thm["statement"] == "Toy.PaperSpec.thm_bound" and not thm["sorry"]
    assert thm["value_external"] > 0
    spec = by["Toy.PaperSpec.thm_bound"]
    assert spec["doc"].startswith("Theorem 2.4") and "Toy.triangle" in spec["value_uses"]
    # The witness: the map lists it, though no main result's walk reaches it.
    assert UNUSED in by and by[UNUSED]["statement_uses"] == ["Toy.IsEven"]
    assert UNUSED not in reached(by, MAIN)
    # What Lean generates for `triangle` is there, and is not user-facing.
    gen = [n for n in by if n.startswith("Toy.triangle.") or ".triangle.match_1" in n]
    assert "Toy.triangle.match_1" in gen and not any(by[n]["user_facing"] for n in gen)
    assert all(by[n]["statement"] is None and by[n]["doc"] is None for n in gen)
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
def test_statements_are_left_out_unless_asked_for(toy_lean):
    out = atlas.extract(toy_lean, statements=False)
    assert not out["statements"]
    assert all(r["statement"] is None for r in out["records"])
    assert any(r["doc"] for r in out["records"])


@needs_lean
def test_the_answer_is_kept_until_a_module_changes(tmp_path):
    root = lean_copy(tmp_path / "lean")
    first = atlas.extract(root)
    assert not first["cache"]["hit"]
    # A second request, and one without statements after one with, start no Lean session.
    again = atlas.extract(root, lake="/bin/false")
    assert again["cache"]["hit"] and again["records"] == first["records"]
    with_text = atlas.extract(root, statements=True)
    assert not with_text["cache"]["hit"]
    assert atlas.extract(root, lake="/bin/false")["cache"]["hit"]
    # An edit to a module, built, reopens the answer.
    defs = root / "Toy" / "Defs.lean"
    defs.write_text(defs.read_text().replace(
        "end Toy", "theorem lonely : triangle 0 = 0 := rfl\n\nend Toy"))
    subprocess.run(["lake", "build"], cwd=root, check=True, capture_output=True, timeout=900)
    with pytest.raises(ViewError):
        atlas.extract(root, lake="/bin/false")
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
    (t,) = [r for r in atlas.extract(root, statements=True)["records"] if r["name"] == "Long.t"]
    assert statement_cut(t["statement"]) and t["statement"].startswith('"xxx')


def test_a_failed_request_or_module_is_an_error_not_a_smaller_map(tmp_path, monkeypatch):
    """A map with a library missing would call its declarations unused: a request that fails,
    or a module that does not load, stops the extraction, and nothing is stored."""
    from prooflens import simple
    root = tmp_path / "p"
    (root / "A").mkdir(parents=True)
    (root / "lakefile.toml").write_text('name = "p"\n\n[[lean_lib]]\nname = "A"\n')
    monkeypatch.setattr(atlas, "built_modules", lambda r, l: (["A"], []))

    def answer(records, failed=None):
        def probe(root, modules, libs, requests, lake="lake", log=None, work=None,
                  sessions=None, **k):
            sessions["A"] = ["A"]
            return [dict(r, probe_group="A") for r in records], failed or {}
        return probe
    monkeypatch.setattr(atlas, "probe_modules", answer(
        [{"record": "atlas", "name": "", "errors": ["probe-error: maximum recursion depth"]}]))
    with pytest.raises(ViewError, match="probe-error"):
        atlas.extract(root)
    monkeypatch.setattr(atlas, "probe_modules", answer([], {"A": "error: unknown module"}))
    with pytest.raises(ViewError):
        atlas.extract(root)
    ok = [{"record": "atlas-decl", "name": "A.x", "module": "A"},
          {"record": "atlas-decl", "name": "B.y", "module": "B"},
          {"record": "atlas", "name": "", "errors": [], "count": 2}]
    monkeypatch.setattr(atlas, "probe_modules", answer(ok))
    out = atlas.extract(root)
    # A constant of a module outside the session's own (an import) is its own library's.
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
