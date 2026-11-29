"""The constants of a required package other than Mathlib that the project's declarations use
(#801): the probe's `dependencies` request names them, folded, with their kind, module, package,
signature and docstring, and `review show --definitions` lists each under its package. On a
synthetic project that requires a local package `OtherLib`, on each Lean version the probe
supports."""

import json
import subprocess

import pytest

from conftest import needs_lean
from prooflens import compare as cmp
from prooflens import probe

OTHER = """namespace OtherLib

/-- The augmentation of a number. -/
def aug (n : Nat) : Nat := n + 1

/-- A pair of numbers. -/
structure Pair where
  fst : Nat
  snd : Nat

def unusedThing : Nat := 7

end OtherLib
"""
PROJ = """import OtherLib

namespace Proj

/-- The project's own definition, through `OtherLib.aug`. -/
def filt (n : Nat) : Nat := OtherLib.aug (OtherLib.aug n)

def pair : OtherLib.Pair := ⟨1, 2⟩

def first : Nat := pair.fst

end Proj
"""


def make(tmp, toolchain):
    if subprocess.run(["elan", "toolchain", "list"], capture_output=True,
                      text=True).stdout.find(toolchain) < 0:
        pytest.skip(f"{toolchain} is not installed")
    other, proj = tmp / "other", tmp / "proj"
    other.mkdir()
    (other / "lakefile.toml").write_text('name = "otherlib"\ndefaultTargets = ["OtherLib"]\n\n'
                                         '[[lean_lib]]\nname = "OtherLib"\n')
    (other / "OtherLib.lean").write_text(OTHER)
    proj.mkdir()
    (proj / "lakefile.toml").write_text('name = "proj"\ndefaultTargets = ["Proj"]\n\n'
                                        '[[require]]\nname = "otherlib"\npath = "../other"\n\n'
                                        '[[lean_lib]]\nname = "Proj"\n')
    (proj / "Proj.lean").write_text(PROJ)
    for d in (other, proj):
        (d / "lean-toolchain").write_text(toolchain + "\n")
    subprocess.run(["lake", "build"], cwd=proj, check=True, capture_output=True, timeout=900)
    return proj


def lean_of(proj):
    query = {"scope_roots": ["Proj"], "spec_prefix": "Proj.Spec", "accept_prefix": "Proj.Acc",
             "allowed_axioms": ["propext", "Classical.choice", "Quot.sound"],
             "requests": [{"kind": "decl", "name": "Proj.filt"},
                          {"kind": "decl", "name": "Proj.first"},
                          probe.dependencies_request(proj)]}
    return probe.lean_session(proj, ["Proj"], query, probe.parse_records)


def site_of(tmp, lean):
    """A site holding the declaration records as a build's would."""
    data = tmp / "site" / "data"
    (data / "decls").mkdir(parents=True)
    (data / "index.json").write_text(json.dumps({"claims": []}))
    recs = {**lean["decls"], **{n: d for n, d in (lean.get("dependency_decls") or {}).items()}}
    for k, (n, d) in enumerate(sorted(recs.items())):
        (data / "decls" / f"k{k}.json").write_text(json.dumps(d))
    return cmp.Site(data)


@needs_lean
@pytest.mark.parametrize("toolchain", ["leanprover/lean4:v4.32.0", "leanprover/lean4:v4.24.0"])
def test_the_constants_of_another_dependency_are_listed_with_their_signatures(tmp_path,
                                                                            toolchain):
    proj = make(tmp_path, toolchain)
    assert probe.dependency_roots(proj) == ["OtherLib=otherlib"]
    lean = lean_of(proj)
    deps = lean["dependency_decls"]
    # Folded, as the map folds outside constants: the structure's constructor and field stand
    # for the structure; nothing the project does not use is read.
    assert set(deps) == {"OtherLib.aug", "OtherLib.Pair"}
    aug = deps["OtherLib.aug"]
    assert aug["dependency"] == "otherlib" and aug["kind"] == "def"
    assert "Nat" in json.dumps(aug["signature"]) and aug["doc"].startswith("The augmentation")
    assert lean["decls"]["Proj.filt"]["dependency_uses"] == ["OtherLib.aug"]
    assert "OtherLib.aug" not in (lean["decls"]["Proj.filt"].get("uses") or [])
    site = site_of(tmp_path, lean)
    defs = cmp._definitions(site, [], ["Proj.filt", "Proj.first"], "compare")
    by = {d["name"]: d for d in defs}
    assert by["OtherLib.aug"]["dependency"] == "otherlib"
    assert by["OtherLib.aug"]["reached_through"] == "Proj.filt"
    text = cmp.definitions_text({"lean": {"definitions": defs}})
    assert "OtherLib.aug  (def; from the dependency otherlib, not part of the audit)" in text
    assert "OtherLib.unusedThing" not in text
    # Mathlib and Lean's own constants stay out, as before.
    assert not any(d["name"].startswith(("Nat.", "Lean.")) for d in defs)


def test_a_constant_the_build_could_not_describe_is_named_with_why(tmp_path):
    data = tmp_path / "data"
    (data / "decls").mkdir(parents=True)
    (data / "index.json").write_text(json.dumps({"claims": []}))
    (data / "decls" / "a.json").write_text(json.dumps({
        "name": "Proj.f", "kind": "def", "signature": {"text": "Nat"},
        "dependency_uses": ["OtherLib.gone", "OtherLib.bad"]}))
    (data / "decls" / "b.json").write_text(json.dumps({
        "name": "OtherLib.bad", "kind": "def", "dependency": "otherlib",
        "error": "probe-error: cannot print"}))
    defs = cmp._definitions(cmp.Site(data), [], ["Proj.f"], "compare")
    by = {d["name"]: d for d in defs}
    assert by["OtherLib.gone"]["available"] is False and "could not describe" in \
        by["OtherLib.gone"]["reason"]
    assert by["OtherLib.bad"]["available"] is False and "cannot print" in \
        by["OtherLib.bad"]["reason"]
    text = cmp.definitions_text({"lean": {"definitions": defs}})
    assert "OtherLib.gone: (not shown" in text and "OtherLib.bad: (not shown" in text
