"""A project's libraries are each indexed in a session of their own (#840); a session emits
records for its own modules only (#856). On a synthetic Lake package with a library `Main` of
40 modules and a library `Examples` of 2 modules that import `Main`. The index's sessions ask
the map's outside request too (`outside`), which is module-wide like the others."""

import json
import shutil
import subprocess
from collections import Counter

import pytest

from conftest import TOY, needs_lean


def make(root):
    (root / "Main").mkdir(parents=True)
    (root / "Examples").mkdir()
    for k in range(40):
        prev = f"import Main.M{k - 1}\n\n" if k else ""
        uses = f" := Main.t{k - 1}" if k else " := rfl"
        (root / "Main" / f"M{k}.lean").write_text(
            prev + f"namespace Main\n\ntheorem t{k} : (0 : Nat) = 0{uses}\n\n"
            + "".join(f"theorem t{k}_{q} : ({q} : Nat) = {q} := rfl\n" for q in range(5))
            + "\nend Main\n")
    (root / "Main.lean").write_text("".join(f"import Main.M{k}\n" for k in range(40)))
    for k in range(2):
        (root / "Examples" / f"E{k}.lean").write_text(
            "import Main\n\nnamespace Examples\n\n"
            f"theorem e{k} : (0 : Nat) = 0 := Main.t39\n\nend Examples\n")
    (root / "Examples.lean").write_text("import Examples.E0\nimport Examples.E1\n")
    (root / "lakefile.toml").write_text(
        'name = "two"\ndefaultTargets = ["Main", "Examples"]\n\n'
        '[[lean_lib]]\nname = "Main"\n\n[[lean_lib]]\nname = "Examples"\n')
    shutil.copy(TOY / "lean" / "lean-toolchain", root / "lean-toolchain")
    subprocess.run(["lake", "build"], cwd=root, check=True, capture_output=True, timeout=900)


def index(root, work, monkeypatch):
    """Index the project with an empty store; return, per session, the modules it was asked
    to load and how many index, refs and atlas records it emitted for each module."""
    from prooflens import simple
    from prooflens.probe import lib_names
    seen = []
    real = simple.run_simple_probe

    def counted(root_, modules, libs, requests, *a, **k):
        recs = real(root_, modules, libs, requests, *a, **k)
        per = Counter(r.get("module") for r in recs
                      if r.get("record") in ("index", "refs", "atlas-decl", "atlas-outside"))
        seen.append((sorted(modules), dict(per)))
        return recs
    monkeypatch.setattr(simple, "run_simple_probe", counted)
    libs = lib_names(root)
    built, unbuilt = simple.built_modules(root, libs)
    lean = simple.LeanFacts(root, libs, built, unbuilt, work, log=lambda m: None, outside=True)
    with lean.store.lock(None):
        lean.index(set())
    return seen


@needs_lean
def test_a_librarys_session_emits_records_for_its_own_modules_only(tmp_path, monkeypatch):
    root = tmp_path / "two"
    make(root)
    seen = index(root, tmp_path / "work", monkeypatch)
    by = {tuple(m): per for m, per in seen}
    ex = next(per for mods, per in by.items() if all(m.startswith("Examples") for m in mods))
    main = next(per for mods, per in by.items() if any(m.startswith("Main.") for m in mods))
    print(json.dumps({"examples_session": sum(ex.values()), "main_session": sum(main.values()),
                      "examples_modules": sorted(ex)}))
    assert set(ex) <= {"Examples", "Examples.E0", "Examples.E1"}
    assert sum(ex.values()) * 10 < sum(main.values())


def stored(work):
    """Every file of a facts store but its lock and its statistics, by its path."""
    d = work / "facts"
    return {p.relative_to(d).as_posix(): p.read_bytes() for p in sorted(d.rglob("*.json"))}


def toy(root):
    shutil.copytree(TOY / "lean", root, ignore=shutil.ignore_patterns(".lake"))
    subprocess.run(["lake", "build"], cwd=root, check=True, capture_output=True, timeout=900)


@needs_lean
@pytest.mark.parametrize("maker", [make, toy], ids=["two-libraries", "toy"])
def test_the_store_is_the_same_as_when_every_session_walked_every_module(tmp_path, monkeypatch,
                                                                        maker):
    """Byte for byte: a store made with each session walking its own modules holds what one
    made with every session walking every project module it loads (the earlier behaviour),
    on the synthetic package and on the toy example."""
    from prooflens import simple
    root = tmp_path / "two"
    maker(root)
    index(root, tmp_path / "new", monkeypatch)
    monkeypatch.undo()
    real = simple.run_simple_probe

    def everything(root_, modules, libs, requests, *a, extra=None, **k):
        extra = {k_: v for k_, v in (extra or {}).items() if k_ != "walk_modules"}
        return real(root_, modules, libs, requests, *a, extra=extra, **k)
    monkeypatch.setattr(simple, "run_simple_probe", everything)
    libs = __import__("prooflens.probe", fromlist=["lib_names"]).lib_names(root)
    built, unbuilt = simple.built_modules(root, libs)
    lean = simple.LeanFacts(root, libs, built, unbuilt, tmp_path / "old", log=lambda m: None,
                            outside=True)
    with lean.store.lock(None):
        lean.index(set())
    new, old = stored(tmp_path / "new"), stored(tmp_path / "old")
    assert set(new) == set(old)
    assert [k for k in new if new[k] != old[k]] == []
