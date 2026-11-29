"""A library whose modules are not named under it (#833): Lake defines a library's modules by its
`roots` and `globs`, not by its name. Synthetic: a project of two libraries, `Toy` and
`ToyExamples`, the second with `srcDir = "examples"` and `roots = ["Demo"]`;
`examples/Demo/Basic.lean` declares `Demo.Basic.small_case`. It must be indexed, found by
`inspect`, checked through a zero-configuration link, and on the map."""

import shutil
import subprocess

import pytest

from conftest import ROOT, TOY, needs_lean, needs_tex
from prooflens.probe import by_library, lib_names, unread_libraries

LAKEFILE = '''name = "roots"
defaultTargets = ["Toy", "ToyExamples"]

[[lean_lib]]
name = "Toy"

[[lean_lib]]
name = "ToyExamples"
srcDir = "examples"
roots = ["Demo"]
'''


def test_a_librarys_modules_are_named_by_its_roots_and_globs(tmp_path):
    (tmp_path / "lakefile.toml").write_text(
        LAKEFILE + '\n[[lean_lib]]\nname = "More"\nglobs = ["Gl.*", "Single"]\n')
    assert lib_names(tmp_path) == ["Toy", "Demo", "Gl", "Single"]
    assert unread_libraries(tmp_path) == []
    # Each library is one Lean session, whatever its number of roots.
    assert by_library(["Demo.Basic", "Gl.A", "Single", "Toy.X"], lib_names(tmp_path),
                      tmp_path) == [("More", ["Gl.A", "Single"]),
                                    ("Toy", ["Toy.X"]), ("ToyExamples", ["Demo.Basic"])]


def test_a_lakefile_lean_is_read_the_same_way_and_computed_roots_are_named(tmp_path):
    (tmp_path / "lakefile.lean").write_text(
        "import Lake\nopen Lake DSL\n\npackage roots\n\nlean_lib Toy\n\n"
        "lean_lib ToyExamples where\n  srcDir := \"examples\"\n  roots := #[`Demo, `«Other»]\n\n"
        "lean_lib Globbed where\n  globs := #[.submodules `Gl]\n\n"
        "lean_lib Computed where\n  roots := myRoots\n")
    assert lib_names(tmp_path) == ["Toy", "Demo", "Other", "Gl", "Computed"]
    assert unread_libraries(tmp_path) == ["Computed"]
    from prooflens.simple import unread_libraries_note
    (note,) = unread_libraries_note(tmp_path)
    assert "Computed" in note and "may be missing" in note


@pytest.fixture(scope="module")
def project(tmp_path_factory):
    root = tmp_path_factory.mktemp("roots") / "roots"
    (root / "Toy").mkdir(parents=True)
    (root / "examples" / "Demo").mkdir(parents=True)
    shutil.copyfile(TOY / "lean" / "lean-toolchain", root / "lean-toolchain")
    (root / "lakefile.toml").write_text(LAKEFILE)
    (root / "Toy.lean").write_text("import Toy.Main\n")
    (root / "Toy" / "Main.lean").write_text(
        "namespace Toy\n\ntheorem two : 1 + 1 = 2 := rfl\n\nend Toy\n")
    (root / "examples" / "Demo.lean").write_text("import Demo.Basic\n")
    (root / "examples" / "Demo" / "Basic.lean").write_text(
        "import Toy\n\nnamespace Demo.Basic\n\n"
        "/-- A small case of `Toy.two`. -/\ntheorem small_case : 1 + 1 = 2 := Toy.two\n\n"
        "end Demo.Basic\n")
    r = subprocess.run(["lake", "build"], cwd=root, capture_output=True, text=True, timeout=900)
    if r.returncode != 0:
        pytest.skip(f"could not build the fixture: {r.stdout[-500:]}")
    return root


@needs_lean
def test_the_examples_library_is_indexed_inspected_and_mapped(project):
    from prooflens import atlas_ref
    from prooflens.deps import inspect
    from prooflens.layout import libraries
    from prooflens.simple import built_modules, project_index
    built, unbuilt = built_modules(project, lib_names(project))
    assert "Demo.Basic" in built and not unbuilt
    index, failed = project_index(project, log=lambda m: None)
    assert not failed and "Demo.Basic.small_case" in {d["name"] for d in index}
    doc = inspect(project, "Demo.Basic.small_case")
    assert doc["ok"] and doc["statement_dependencies"] == [] \
        and doc["proof_dependencies"] == ["Toy.two"]
    # The map is made by the reference tool with every library of the lakefile (`--lib`).
    assert atlas_ref.libraries(project) == [name for name, _, _ in libraries(project)]
    assert len(atlas_ref.libraries(project)) == 2


@needs_lean
@needs_tex
def test_a_link_into_the_examples_library_is_checked(project, tmp_path):
    from prooflens.simple import build_view, save_link
    root = tmp_path / "roots"
    shutil.copytree(project, root, symlinks=True)
    shutil.copytree(ROOT / "examples" / "plain-paper" / "paper", root / "paper")
    paper = root / "paper" / "main.tex"
    first = build_view(root, paper, root / ".machinechecked", log=lambda m: None)
    claim = next(c for c in first["body"]["claims"] if c["kind"] == "theorem")
    save_link(root, "paper/main.tex", claim["key"], ["Demo.Basic.small_case"])
    view = build_view(root, paper, root / ".machinechecked", log=lambda m: None)
    (link,) = next(c for c in view["body"]["claims"] if c["key"] == claim["key"])["links"]
    assert link["name"] == "Demo.Basic.small_case"
    assert link["status_code"] == "link.checked", link
