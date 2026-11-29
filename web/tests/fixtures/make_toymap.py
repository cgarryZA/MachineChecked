"""Regenerate web/tests/fixtures/toymap/data: the site data `machinechecked build` writes for the
toy example, map included, for the Map view's checks on the engine's own document. Only what
those checks read is kept (`KEEP`: the index, the map and its text, and the records of the claims
the map names). Needs elan and TeX Live.

    python3 web/tests/fixtures/make_toymap.py

Run it after changing the toy example or what the engine writes for it, and commit the result:
`tests/contracts/test_toymap_fixture.py` makes the data again and fails when the committed copy
differs (`differences`), apart from what names the build.
"""

import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
SRC = ROOT / "examples" / "toy-paper"
OUT = Path(__file__).resolve().parent / "toymap" / "data"
KEEP = ("index.json", "atlas.json", "atlas-text.json")

# The date every copied file is given (2026-01-01, UTC), so that the paper compiles the same way
# from every checkout.
EPOCH = 1767225600


def copy_example(dest: Path) -> Path:
    """A copy of the toy example (its built `.lake` linked, not copied) at `dest`."""
    shutil.copytree(SRC, dest, symlinks=True,
                    ignore=shutil.ignore_patterns(".prooflens", ".machinechecked"))
    for p in [dest, *dest.rglob("*")]:
        if not p.is_symlink():
            os.utime(p, (EPOCH, EPOCH))
    return dest


def write_data(work: Path, out: Path) -> None:
    """Build the copy `work` and put what the checks read of its site data at `out`."""
    subprocess.run([sys.executable, "-m", "prooflens", "build"], cwd=work, check=True,
                   capture_output=True)
    data = next(work.glob(".*/site")) / "data"
    index = json.loads((data / "index.json").read_text(encoding="utf-8"))
    atlas = json.loads((data / "atlas.json").read_text(encoding="utf-8"))
    named = {c["id"] for c in atlas.get("claims", [])}
    shutil.rmtree(out, ignore_errors=True)
    (out / "claims").mkdir(parents=True)
    for f in KEEP:
        shutil.copy2(data / f, out / f)
    for c in index["claims"]:
        if c["id"] in named:
            shutil.copy2(data / "claims" / c["file"], out / "claims" / c["file"])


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


def differences(made: Path, committed: Path) -> list[str]:
    """How the data `made` and the data `committed` differ: the files only one of them has, and
    the first places where a file's content differs, apart from what names the build."""
    def files(d):
        return {p.relative_to(d).as_posix() for p in d.rglob("*") if p.is_file()}
    a, b = files(made), files(committed)
    out = ([f"{f}: not committed" for f in sorted(a - b)]
           + [f"{f}: committed, no longer made" for f in sorted(b - a)])
    for f in sorted(a & b):
        x = _comparable(json.loads((made / f).read_text(encoding="utf-8")))
        y = _comparable(json.loads((committed / f).read_text(encoding="utf-8")))
        if x != y:
            out.append(f"{f}: differs ({'; '.join(_paths(x, y))})")
    return out


def main() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        work = copy_example(Path(tmp) / "toy")
        write_data(work, OUT)
    print(f"wrote {OUT}")


if __name__ == "__main__":
    main()
