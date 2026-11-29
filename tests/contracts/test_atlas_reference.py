"""The map is the reference map tool's, byte for byte (#883): its four files are copied unchanged
at a pinned commit and checked against their hashes; a build runs the copied `atlas.py` and
writes its page and data into the site as they are, and derives the atlas document from that
data; when the tool cannot run, the build writes no map, says why, and is otherwise unchanged.
The Lean projects are synthetic, or the toy example."""

import hashlib
import json
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

from conftest import ROOT, build, needs_lean, needs_tex
from prooflens import atlas
from prooflens import atlas_ref
from prooflens.schemas import validate

# The reference's files at the pinned commit, as #883 lists them.
PINNED = "e936206cb0a17f2b145073724a53f380cc5fd18b"
TABLE = {
    "AtlasProbe.lean": (5363, "f005fadbeb8c1b0bb62d72b44d5d88ad47bdc59d357aaf4d48db16b358853831"),
    "atlas.py": (35620, "d5336b76767e9ba22db9793526fb766744f146624d4426ecb41b3dde2b4e851d"),
    "viewer.html": (85465, "5cd0c3d54d7517d40177b4d6ddce26a01036856bd90e025ed3569c0744f5a3d8"),
    "poster.cjs": (2403, "e184c54f66bca1221418b20e35c571d196bf523b495b53ac73ecf458304a4680"),
}


def test_the_copied_files_are_the_pinned_ones():
    pin = atlas_ref.pin()
    assert pin["repository"] == "cgarryZA/LevyStochCalc" and pin["path"] == "tools/atlas"
    assert pin["commit"] == PINNED
    assert sorted(p.name for p in atlas_ref.DIR.iterdir()) == sorted([*TABLE, "PIN.json"])
    for name, (size, digest) in TABLE.items():
        raw = (atlas_ref.DIR / name).read_bytes()
        assert (len(raw), hashlib.sha256(raw).hexdigest()) == (size, digest), name
        assert pin["files"][name] == {"bytes": size, "sha256": digest}
    assert atlas_ref.mismatches() == []


def test_a_changed_copy_is_found_and_no_map_is_made_from_it(tmp_path, monkeypatch):
    copy = tmp_path / "atlas_ref"
    shutil.copytree(atlas_ref.DIR, copy)
    (copy / "viewer.html").write_bytes((copy / "viewer.html").read_bytes() + b" ")
    monkeypatch.setattr(atlas_ref, "DIR", copy)
    assert atlas_ref.mismatches() == [f"viewer.html is not the file of commit {PINNED}"]
    (tmp_path / "proj").mkdir()
    (tmp_path / "proj" / "lakefile.toml").write_text('name = "p"\n')
    got = atlas_ref.run(tmp_path / "proj", tmp_path / "site", tmp_path / "work", libs=["P"],
                        title=None, headlines=[], neighbours=[])
    assert got == {"unavailable": "The map was not made: the copied map tool is not the "
                                  f"pinned one (viewer.html is not the file of commit {PINNED})."}
    assert not (tmp_path / "site" / "map").exists()


def test_the_vendoring_script_takes_a_full_commit_only():
    script = ROOT / "scripts" / "vendor_atlas.py"
    for bad in ([], ["main"], ["e936206"]):
        r = subprocess.run([sys.executable, str(script), *bad], capture_output=True, text=True)
        assert r.returncode == 2 and "usage: vendor_atlas.py COMMIT" in r.stderr


def test_the_command_line_is_the_readmes():
    argv = atlas_ref.arguments(Path("/p"), ["Main", "Examples"], "A paper",
                               ["P.main", "P.second"], [("Dep", "https://h/dep/atlas-data.json")],
                               Path("/s/map/index.html"), Path("/s/map/atlas-data.json"))
    assert argv[1:] == [str(atlas_ref.DIR / "atlas.py"), "--project", "/p",
                        "--lib", "Main", "--lib", "Examples", "--title", "A paper",
                        "--headline", "P.main", "--headline", "P.second",
                        "--neighbour", "Dep=https://h/dep/atlas-data.json",
                        "--out", "/s/map/index.html", "--data", "/s/map/atlas-data.json"]


def test_a_neighbour_names_its_map_data_not_an_atlas_document():
    assert atlas_ref.neighbour_problem("https://h/dep/map/atlas-data.json") is None
    assert atlas_ref.neighbour_problem("https://h/dep/atlas-data.json?v=2") is None
    why = atlas_ref.neighbour_problem("https://h/dep/data/atlas.json")
    assert why.startswith("the neighbour's address https://h/dep/data/atlas.json does not name "
                          "its map data: give the address of the atlas-data.json")
    pairs, why = atlas.neighbours_of([{"library": "Dep", "atlas": "https://h/dep/data/atlas.json"}])
    assert pairs == [] and why.startswith("The map was not made: [[atlas.neighbours]] Dep: ")


def test_a_lakefile_lean_project_has_no_map_and_says_why(tmp_path):
    (tmp_path / "lakefile.lean").write_text("import Lake\n")
    got = atlas_ref.run(tmp_path, tmp_path / "site", tmp_path / "work", libs=[], title=None,
                        headlines=[], neighbours=[])
    assert got == {"unavailable": atlas_ref.LAKEFILE_LEAN}
    assert atlas_ref.lakefile_problem(tmp_path / "none") == atlas_ref.NO_LAKEFILE


def test_reusing_the_lean_facts_without_a_kept_answer_makes_no_map(tmp_path):
    (tmp_path / "lakefile.toml").write_text('name = "p"\n')
    got = atlas_ref.run(tmp_path, tmp_path / "site", tmp_path / "work", libs=["P"],
                        title=None, headlines=[], neighbours=[], reuse_only=True)
    assert got == {"unavailable": atlas_ref.NOT_REUSED}


# -- on Lean ----------------------------------------------------------------------------------

SYN = {
    "lakefile.toml": 'name = "syn"\ndefaultTargets = ["Syn"]\n\n[[lean_lib]]\nname = "Syn"\n\n'
                     '[[lean_lib]]\nname = "SynExamples"\n',
    "lean-toolchain": "leanprover/lean4:v4.32.0\n",
    "Syn.lean": "import Syn.Basic\nimport Syn.Main\n",
    "Syn/Basic.lean": (
        "import Lean\n\nnamespace Syn\n\n/-- The sum of the first `n` natural numbers. -/\n"
        "def tri : Nat → Nat\n  | 0 => 0\n  | n + 1 => tri n + (n + 1)\n\n"
        "/-- A pair of bounds. -/\nstructure Bounds where\n  lo : Nat\n  hi : Nat\n"
        "  le : lo ≤ hi\n\ntheorem tri_zero : tri 0 = 0 := rfl\n\nend Syn\n"),
    "Syn/Main.lean": (
        "import Syn.Basic\n\nnamespace Syn\n\n"
        "theorem tri_succ (n : Nat) : tri (n + 1) = tri n + (n + 1) := rfl\n\n"
        "/-- The main result. -/\ntheorem tri_le (n : Nat) : tri n ≤ tri (n + 1) := by\n"
        "  rw [tri_succ]; omega\n\n"
        "def bounds (n : Nat) : Bounds := ⟨tri n, tri (n + 1), tri_le n⟩\n\nend Syn\n"),
    # A library Lake's default targets leave out: the build builds it before the tool reads it.
    "SynExamples.lean": "import Syn.Main\n\nnamespace Syn\n\n"
                        "theorem tri_one : tri 1 = 1 := rfl\n\nend Syn\n",
}


@pytest.fixture
def syn(tmp_path):
    root = tmp_path / "syn"
    for rel, text in SYN.items():
        (root / rel).parent.mkdir(parents=True, exist_ok=True)
        (root / rel).write_text(text)
    r = subprocess.run(["lake", "build"], cwd=root, capture_output=True, text=True)
    assert r.returncode == 0, r.stdout + r.stderr
    return root


def by_hand(root: Path, out: Path, *args: str) -> tuple[bytes, bytes]:
    """The page and data the copied `atlas.py` writes when run by hand."""
    out.mkdir(parents=True, exist_ok=True)
    r = subprocess.run([sys.executable, str(atlas_ref.DIR / "atlas.py"), "--project", str(root),
                        *args, "--out", str(out / "index.html"),
                        "--data", str(out / "atlas-data.json")],
                       cwd=root, capture_output=True, text=True)
    assert r.returncode == 0, r.stderr
    return (out / "index.html").read_bytes(), (out / "atlas-data.json").read_bytes()


@needs_lean
def test_a_project_s_map_is_the_tool_s_page_byte_for_byte(syn, tmp_path):
    from prooflens.simple import write_map_site
    site = tmp_path / "site"
    index = write_map_site(syn, site, None, log=lambda *a: None)
    assert index["atlas"] == "data/atlas.json" and not index.get("atlas_unavailable")
    page, data = by_hand(syn, tmp_path / "hand", "--lib", "Syn", "--lib", "SynExamples",
                         "--title", "syn")
    assert (site / "map" / "index.html").read_bytes() == page
    assert (site / "map" / "atlas-data.json").read_bytes() == data
    # The atlas document is the tool's data, column for column.
    ref = json.loads(data)
    doc = json.loads((site / "data" / "atlas.json").read_text())
    text = json.loads((site / "data" / "atlas-text.json").read_text())
    validate(doc, "atlas")
    validate(text, "atlas-text")
    d = doc["declarations"]
    assert d["name"] == ref["name"] and "Syn.tri_one" in d["name"]
    for mine, theirs in (("x", "x"), ("y", "y"), ("apart_x", "x2"), ("apart_y", "y2"),
                         ("cluster", "cluster"), ("depth", "height"), ("tree", "tree"),
                         ("depends_on", "needs"), ("depended_on_by", "breaks")):
        assert d[mine] == ref[theirs], mine
    assert d["steps"] == [None if s < 0 else s for s in ref["dist"]]
    assert [c["label"] for c in doc["clusters"]["list"]] == [c["label"] for c in ref["clusters"]]
    assert doc["counts"]["declarations"] == ref["counts"]["declarations"]
    assert doc["counts"]["dependencies"] == ref["counts"]["dependencies"]
    assert doc["main_results"]["basis"] == "tool"
    assert doc["main_results"]["declarations"] == ref["headline"]
    assert doc["layout"]["version"] == f"reference@{PINNED}"
    assert doc["reference"] == {"repository": "cgarryZA/LevyStochCalc", "commit": PINNED,
                                "page": "map/index.html", "data": "map/atlas-data.json"}
    assert text["statement"] == ref["sig"]
    desc = json.loads((site / "audit.json").read_text())
    assert desc["map"]["page"] == "map/index.html"
    assert desc["map"]["page_data"] == "map/atlas-data.json"


@needs_lean
def test_the_main_results_are_given_as_headline_theorems_the_first_starred(syn, tmp_path,
                                                                           monkeypatch):
    from prooflens.simple import write_map_site
    site = tmp_path / "site"
    write_map_site(syn, site, None, log=lambda *a: None)
    data = site / "data"
    index = json.loads((data / "index.json").read_text())
    choices = [{"basis": "links", "names": [{"name": "Syn.bounds", "claims": ["P:thm:b"]},
                                            {"name": "Syn.tri_le", "claims": ["P:thm:a"]},
                                            {"name": "Syn.nothing", "claims": []}]}]
    facts = atlas.site_facts(syn, syn / ".machinechecked" / "build", reuse_only=True)
    monkeypatch.setattr(atlas, "main_choices", lambda *a, **k: choices)
    atlas.write_site(data, index, {}, facts, None, syn)
    page, ref = by_hand(syn, tmp_path / "hand", "--lib", "Syn", "--lib", "SynExamples",
                        "--title", "syn", "--headline", "Syn.bounds", "--headline", "Syn.tri_le",
                        "--headline", "Syn.nothing")
    assert (site / "map" / "index.html").read_bytes() == page
    ref = json.loads(ref)
    mr = json.loads((data / "atlas.json").read_text())["main_results"]
    names = ref["name"]
    assert mr["basis"] == "links" and [names[i] for i in mr["declarations"]] == \
        ["Syn.bounds", "Syn.tri_le"]
    assert names[mr["star"]] == "Syn.bounds" and mr["left_out"] == ["Syn.nothing"]
    assert mr["claims_of"] == [["P:thm:b"], ["P:thm:a"]]


@needs_lean
@needs_tex
def test_the_toy_example_has_no_map_at_this_pin_and_its_build_says_why(toy):
    """The toy imports nothing, and at the pinned commit the reference's probe compiles only in
    a project that imports Lean (it opens `Lean` and adds no import of its own). So the build
    writes no map and says why, and is otherwise unchanged. Once the reference imports Lean
    itself and is pinned again, this test expects the map: the toy's page byte for byte what
    `atlas.py` writes by hand for the same inputs."""
    index, body, cfg = build(toy)
    site = cfg.out_dir / "site"
    why = json.loads((site / "data" / "index.json").read_text()).get("atlas_unavailable")
    assert why.startswith("The map was not made: the reference map tool's Lean probe "
                          "(lake env lean AtlasProbe.lean) failed: "), why
    assert not (site / "map").exists() and not (site / "data" / "atlas.json").exists()
    assert index["claims"] and all(c.get("status_code") for c in index["claims"])


@needs_lean
@needs_tex
def test_a_review_snapshot_carries_no_map(toy_mapped, tmp_path):
    from prooflens import review_snapshot as rs
    _, _, cfg = build(toy_mapped)
    site = cfg.out_dir / "site"
    assert (site / "map" / "index.html").is_file() and (site / "data" / "atlas.json").is_file()
    rs.pack(site / "data", tmp_path / "snap")
    held = [p.relative_to(tmp_path / "snap").as_posix() for p in (tmp_path / "snap").rglob("*")
            if p.is_file()]
    assert held and not [p for p in held if p.startswith("map/") or "atlas" in p]


def run_cli(monkeypatch, capsys, cwd, *args):
    from prooflens import cli
    monkeypatch.chdir(cwd)
    code = 0
    try:
        cli.main(list(args))
    except SystemExit as e:
        code = e.code if isinstance(e.code, int) else 1
    return code, capsys.readouterr()


def test_inspect_all_without_a_map_could_not_run(tmp_path, monkeypatch, capsys):
    (tmp_path / "lakefile.toml").write_text('name = "p"\n\n[[lean_lib]]\nname = "P"\n')
    code, out = run_cli(monkeypatch, capsys, tmp_path, "inspect", "--all", "--json")
    assert code == 2 and json.loads(out.out)["error"]["kind"] == "no-map"


@needs_lean
def test_a_project_with_no_paper_that_imports_nothing_gets_no_map_and_says_why(
        tmp_path, monkeypatch, capsys):
    """The plain example imports nothing, so at the pinned commit the reference's probe does
    not compile against it (#883): `build` succeeds, writes the site without a map and says
    why."""
    root = tmp_path / "nopaper"
    shutil.copytree(ROOT / "examples" / "plain-paper", root, symlinks=True,
                    ignore=shutil.ignore_patterns("paper", "formalization.yaml", ".prooflens",
                                                  ".machinechecked", "*.links.json"))
    code, out = run_cli(monkeypatch, capsys, root, "build")
    assert code == 0, out.err
    index = json.loads((root / ".machinechecked" / "site" / "data" / "index.json").read_text())
    assert "atlas" not in index
    assert index["atlas_unavailable"].startswith("The map was not made: the reference map "
                                                 "tool's Lean probe")
    assert not (root / ".machinechecked" / "site" / "map").exists()
