"""Regenerate web/tests/fixtures/toymap: what `machinechecked build` writes of the map for a copy
of the toy example with a neighbour, for the reader's checks of the Map tab. Needs elan and TeX
Live.

    python3 web/tests/fixtures/make_toymap.py

At the pinned commit the reference map tool's probe needs the project to import Lean itself
(#883), which the toy does not. So the copy's first module imports Lean, as `toy_mapped` in
tests/conftest.py does; and it imports a small synthetic library, ToyBase, built beside it and
named as a neighbour whose map is published at `NEIGHBOUR`, so that the map has a library
beside it and threads to it. ToyBase's own map is made by the copied `atlas.py` and kept as
`toybase/map/`.

Kept (`KEEP`): the site's index, the atlas document and its text, and the reference's page and
data; and, in `shipped.json`, why the toy example as it ships has no map, as its build says. Run it after changing the toy example, the pinned reference or what the engine writes for
it, and commit the result: `tests/contracts/test_toymap_fixture.py` makes the files again and
fails when the committed copy differs (`differences`), apart from what names the build.
"""

import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
SRC = ROOT / "examples" / "toy-paper"
OUT = Path(__file__).resolve().parent / "toymap"
REF = ROOT / "engine" / "python" / "prooflens" / "data" / "atlas_ref"
KEEP = ("data/index.json", "data/atlas.json", "data/atlas-text.json",
        "map/index.html", "map/atlas-data.json")
NEIGHBOUR = "https://toybase.example/map/atlas-data.json"

# The date every copied file is given (2026-01-01, UTC), so that the paper compiles the same way
# from every checkout.
EPOCH = 1767225600

TOYBASE = {
    "lakefile.toml": ('name = "toybase"\ndefaultTargets = ["ToyBase"]\n\n'
                      '[[lean_lib]]\nname = "ToyBase"\n'),
    "ToyBase.lean": "import ToyBase.Basic\n",
    "ToyBase/Basic.lean": (
        "import Lean\n\n"
        "/-! A small synthetic library the toy example's copy builds on. -/\n\n"
        "namespace ToyBase\n\n"
        "/-- Twice a natural number. -/\n"
        "def twice (n : Nat) : Nat := n + n\n\n"
        "/-- Twice `n` is `2 * n`. -/\n"
        "theorem twice_eq (n : Nat) : twice n = 2 * n := by unfold twice; omega\n\n"
        "/-- Twice is monotone. -/\n"
        "theorem twice_le {m n : Nat} (h : m ≤ n) : twice m ≤ twice n := by\n"
        "  rw [twice_eq, twice_eq]; omega\n\n"
        "end ToyBase\n"),
}
# What the toy's copy adds to its first module: declarations that use ToyBase.
USES_BASE = ("\n/-- Twice `n`, from the library the toy builds on. -/\n"
             "def Toy.double (n : Nat) : Nat := ToyBase.twice n\n\n"
             "/-- Doubling is monotone. -/\n"
             "theorem Toy.double_mono {m n : Nat} (h : m ≤ n) : Toy.double m ≤ Toy.double n :=\n"
             "  ToyBase.twice_le h\n")


def _stamp(d: Path) -> None:
    for p in [d, *d.rglob("*")]:
        if not p.is_symlink():
            os.utime(p, (EPOCH, EPOCH))


def make_toybase(dest: Path) -> Path:
    """ToyBase, built, at `dest`, with its own map in `dest/map`."""
    for rel, text in TOYBASE.items():
        (dest / rel).parent.mkdir(parents=True, exist_ok=True)
        (dest / rel).write_text(text, encoding="utf-8")
    shutil.copy2(SRC / "lean" / "lean-toolchain", dest / "lean-toolchain")
    _stamp(dest)
    subprocess.run(["lake", "build"], cwd=dest, check=True, capture_output=True)
    (dest / "map").mkdir()
    subprocess.run([sys.executable, str(REF / "atlas.py"), "--project", str(dest), "--lib",
                    "ToyBase", "--title", "ToyBase", "--out", str(dest / "map" / "index.html"),
                    "--data", str(dest / "map" / "atlas-data.json")],
                   check=True, capture_output=True)
    return dest


def copy_example(dest: Path, base: Path) -> Path:
    """A copy of the toy example at `dest` whose Lean imports Lean and the library at `base`,
    with that library's map configured as its neighbour."""
    shutil.copytree(SRC, dest, symlinks=True,
                    ignore=shutil.ignore_patterns(".prooflens", ".machinechecked", ".lake"))
    lean = dest / "lean"
    with open(lean / "lakefile.toml", "a", encoding="utf-8") as f:
        f.write(f'\n[[require]]\nname = "toybase"\npath = "{os.path.relpath(base, lean)}"\n')
    defs = lean / "Toy" / "Defs.lean"
    defs.write_text("import Lean\nimport ToyBase\n" + defs.read_text(encoding="utf-8")
                    + USES_BASE, encoding="utf-8")
    with open(dest / "machinechecked.toml", "a", encoding="utf-8") as f:
        f.write(f'\n[[atlas.neighbours]]\nlibrary = "ToyBase"\natlas = "{NEIGHBOUR}"\n')
    _stamp(dest)
    subprocess.run(["lake", "update"], cwd=lean, check=True, capture_output=True)
    return dest


def write_data(work: Path, out: Path) -> None:
    """Build the copy `work` and put what the checks read of its site at `out`."""
    subprocess.run([sys.executable, "-m", "prooflens", "build"], cwd=work, check=True,
                   capture_output=True)
    site = next(work.glob(".*/site"))
    index = json.loads((site / "data" / "index.json").read_text(encoding="utf-8"))
    if not index.get("atlas"):
        sys.exit(f"the copy of the toy example has no map: {index.get('atlas_unavailable')}")
    shutil.rmtree(out, ignore_errors=True)
    for f in KEEP:
        (out / f).parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(site / f, out / f)


def shipped(work: Path) -> dict:
    """Why the toy example as it ships, copied to `work`, has no map, as its build says."""
    shutil.copytree(SRC, work, symlinks=True,
                    ignore=shutil.ignore_patterns(".prooflens", ".machinechecked", ".lake"))
    _stamp(work)
    subprocess.run([sys.executable, "-m", "prooflens", "build"], cwd=work, check=True,
                   capture_output=True)
    index = json.loads(next(work.glob(".*/site/data/index.json")).read_text(encoding="utf-8"))
    if index.get("atlas"):
        sys.exit("the toy example as it ships has a map: the reader's check of its reason "
                 "(map.test.mjs) and this fixture's shipped.json go")
    return {"atlas_unavailable": index.get("atlas_unavailable")}


def make(tmp: Path, out: Path) -> None:
    """The fixture, made in the empty directory `tmp` and written to `out`."""
    base = make_toybase(tmp / "toybase")
    write_data(copy_example(tmp / "toy", base), out)
    shutil.copytree(base / "map", out / "toybase" / "map")
    (out / "shipped.json").write_text(json.dumps(shipped(tmp / "shipped"), indent=1) + "\n",
                                      encoding="utf-8")


# What names the build rather than what it found: the release and evidence it made, the time,
# the commit and its state, the version of MachineChecked, and what the TeX installation decides
# (the PDF's hash and the anchors' coordinates on its pages).
NAMES_THE_BUILD = ("release", "evidence", "created", "commit", "dirty", "pdf_sha256")


def _comparable(v, at: str = "", in_anchor: bool = False):
    if isinstance(v, dict):
        return {k: "<build>" if k in NAMES_THE_BUILD or (at == "tool" and k == "version")
                else _comparable(x, k, in_anchor or k == "anchor") for k, x in v.items()}
    if isinstance(v, list):
        return [_comparable(x, at, in_anchor) for x in v]
    if in_anchor and isinstance(v, float):
        return "<coordinate>"
    return v


def _paths(a, b, at: str = "", out: list | None = None, limit: int = 6) -> list[str]:
    """The first `limit` places where two JSON values differ, as dotted paths."""
    out = [] if out is None else out
    if len(out) >= limit:
        return out
    if isinstance(a, dict) and isinstance(b, dict):
        for k in sorted(set(a) | set(b)):
            _paths(a.get(k), b.get(k), f"{at}.{k}" if at else k, out, limit)
    elif isinstance(a, list) and isinstance(b, list) and len(a) == len(b):
        for i, (x, y) in enumerate(zip(a, b)):
            _paths(x, y, f"{at}[{i}]", out, limit)
    elif a != b:
        out.append(f"{at or '(top)'}: {json.dumps(a)[:60]} here, {json.dumps(b)[:60]} committed")
    return out


# The reference's page holds its data inline, on the line `atlas.py` writes in its place.
INLINE = re.compile(r"^const INLINE = (.*);$", re.M)


def _page(text: str) -> tuple[str, object]:
    """The page with its inline data taken out, and that data."""
    m = INLINE.search(text)
    return INLINE.sub("const INLINE = …;", text), json.loads(m.group(1)) if m else None


def differences(made: Path, committed: Path) -> list[str]:
    """How the files `made` and the files `committed` differ: the files only one of them has,
    and the first places where a file's content differs, apart from what names the build."""
    def files(d):
        return {p.relative_to(d).as_posix() for p in d.rglob("*") if p.is_file()}
    a, b = files(made), files(committed)
    out = ([f"{f}: not committed" for f in sorted(a - b)]
           + [f"{f}: committed, no longer made" for f in sorted(b - a)])
    for f in sorted(a & b):
        x = (made / f).read_text(encoding="utf-8")
        y = (committed / f).read_text(encoding="utf-8")
        if f.endswith(".html"):
            (x, x_data), (y, y_data) = _page(x), _page(y)
            if x != y:
                out.append(f"{f}: the page differs")
            x, y = x_data, y_data
        else:
            x, y = json.loads(x), json.loads(y)
        x, y = _comparable(x), _comparable(y)
        if x != y:
            out.append(f"{f}: differs ({'; '.join(_paths(x, y))})")
    return out


def main() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        make(Path(tmp), OUT)
    print(f"wrote {OUT}")


if __name__ == "__main__":
    main()
