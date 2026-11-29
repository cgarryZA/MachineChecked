"""Regenerate web/tests/fixtures/toychanges: the site data `machinechecked build` writes for the
toy example's second release, with the map's comparison with the release before, and beside it
`machinechecked changes --json` for the same two releases, for the reader's check that the map's
marks are the change report's. Between the two builds `Toy.IsEven`'s body changes. Only what the
check reads is kept (`KEEP`: the index, the map, its text and the comparison). Needs elan and TeX
Live.

    python3 web/tests/fixtures/make_toychanges.py

Run it after changing the toy example or what the engine writes for it, and commit the result:
`tests/contracts/test_toychanges_fixture.py` makes the data again and fails when the committed
copy differs (`differences`), apart from what names the build.
"""

import importlib.util
import json
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
OUT = HERE / "toychanges"
KEEP = ("index.json", "atlas.json", "atlas-text.json", "atlas-changes/0.json")

_spec = importlib.util.spec_from_file_location("make_toymap", HERE / "make_toymap.py")
toymap = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(toymap)
copy_example = toymap.copy_example


def write_data(work: Path, out: Path) -> None:
    """Build the copy `work` twice, `Toy.IsEven`'s body changed between, and put what the check
    reads of the second build's site data at `out/data`, with the change report at
    `out/changes.json`."""
    build = [sys.executable, "-m", "prooflens", "build"]
    subprocess.run(build, cwd=work, check=True, capture_output=True)
    defs = work / "lean" / "Toy" / "Defs.lean"
    text = defs.read_text(encoding="utf-8")
    assert "∃ k, n = 2 * k" in text
    defs.write_text(text.replace("∃ k, n = 2 * k", "∃ k, n = k + k", 1), encoding="utf-8")
    subprocess.run(build, cwd=work, check=True, capture_output=True)
    report = subprocess.run([sys.executable, "-m", "prooflens", "changes", "--json"], cwd=work,
                            check=True, capture_output=True, text=True).stdout
    data = next(work.glob(".*/site")) / "data"
    shutil.rmtree(out, ignore_errors=True)
    for f in KEEP:
        (out / "data" / f).parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(data / f, out / "data" / f)
    (out / "changes.json").write_text(json.dumps(json.loads(report), ensure_ascii=False, indent=1) + "\n",
                                      encoding="utf-8")


def _build_names(v, at: str = ""):
    """`toymap`'s placeholders, and the release an `atlas_changes` entry names (`from`)."""
    if isinstance(v, dict):
        return {k: "<build>" if at == "atlas_changes" and k == "from" else _build_names(x, k)
                for k, x in v.items()}
    if isinstance(v, list):
        return [_build_names(x, at) for x in v]
    return v


def differences(made: Path, committed: Path) -> list[str]:
    """How the fixture `made` and the fixture `committed` differ, apart from what names the
    build (`make_toymap.differences`, with the releases `atlas_changes` lists)."""
    with tempfile.TemporaryDirectory() as tmp:
        sides = []
        for name, src in (("made", made), ("committed", committed)):
            d = Path(tmp) / name
            for p in src.rglob("*.json"):
                q = d / p.relative_to(src)
                q.parent.mkdir(parents=True, exist_ok=True)
                q.write_text(json.dumps(_build_names(json.loads(p.read_text(encoding="utf-8")))), encoding="utf-8")
            sides.append(d)
        return toymap.differences(*sides)


def main() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        work = copy_example(Path(tmp) / "toy")
        write_data(work, OUT)
    print(f"wrote {OUT}")


if __name__ == "__main__":
    main()
