"""The reference map tool, copied unchanged, and how a build runs it.

The map of a formalisation is made by the reference tool of cgarryZA/LevyStochCalc
(`tools/atlas/`): its Lean probe `AtlasProbe.lean`, its script `atlas.py`, its page
`viewer.html` and its image script `poster.cjs`. They are copied byte for byte into
`data/atlas_ref/` from one commit of the reference, which `PIN.json` there names with each
file's size and SHA-256. `scripts/vendor_atlas.py COMMIT` is the only way they change; they are
never edited in this repository (`docs/DEVELOPMENT.md`), and a change the map needs is made in
the reference and arrives with the next pin.

A build runs the copied `atlas.py` on the built project as the reference's README says
(`arguments`), and writes what it writes, unchanged, into the site: the page `map/index.html`
and its data `map/atlas-data.json`, which other maps fetch. The atlas document
`machinechecked/atlas@1` is derived from that data (`atlas.document`). When the tool cannot run
(the project's Lake file is `lakefile.lean`, a library does not build, the probe or the script
fails), the build writes no map and says why; nothing else of the build changes.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

DIR = Path(__file__).resolve().parent / "data" / "atlas_ref"
FILES = ("AtlasProbe.lean", "atlas.py", "viewer.html", "poster.cjs")
PAGE = "map/index.html"
DATA = "map/atlas-data.json"
# The probe's answer, kept in the build's working directory so that a build that reuses its
# Lean facts (`--reuse-lean`, `reassess`) makes the map again without Lean (`--decls`).
KEPT = "atlas-ref/decls.jsonl"
# Why the last build that ran Lean made no map, kept so that a build reusing its Lean facts says
# the same.
FAILED = "atlas-ref/failed.txt"
DATA_FILE = "atlas-data.json"
LAKEFILE_LEAN = ("The map was not made: the project's Lake file is lakefile.lean, and the "
                 "reference map tool reads lakefile.toml only.")
NO_LAKEFILE = "The map was not made: the project has no lakefile.toml."
NOT_REUSED = ("The map was not made: this run reuses the Lean facts, and no earlier build kept "
              "the map tool's answer. Run `machinechecked build` without --reuse-lean.")


def pin() -> dict:
    """The record of the copied files: the reference's repository and commit, and each file's
    size and SHA-256."""
    return json.loads((DIR / "PIN.json").read_text(encoding="utf-8"))


def mismatches() -> list[str]:
    """The copied files whose bytes are not those `PIN.json` records, each with why."""
    out = []
    for name, want in pin()["files"].items():
        p = DIR / name
        if not p.is_file():
            out.append(f"{name} is missing")
            continue
        raw = p.read_bytes()
        if len(raw) != want["bytes"] or hashlib.sha256(raw).hexdigest() != want["sha256"]:
            out.append(f"{name} is not the file of commit {pin()['commit']}")
    return out


def lakefile_problem(root: Path) -> str | None:
    """Why the reference tool cannot read the Lake project at `root`, or None."""
    if (root / "lakefile.toml").is_file():
        return None
    return LAKEFILE_LEAN if (root / "lakefile.lean").is_file() else NO_LAKEFILE


def libraries(root: Path) -> list[str]:
    """The names of the `lean_lib`s of `root`'s `lakefile.toml`, in its order: the libraries of
    the audit, each given to the tool with `--lib`."""
    from .layout import libraries as lake_libraries
    return [name for name, _, _ in lake_libraries(root)]


def neighbour_problem(url: str) -> str | None:
    """Why `url` cannot be a neighbour's map for the reference tool, or None: it must be the
    address of the neighbour's map data, the `atlas-data.json` the tool publishes beside its
    page. An atlas document of MachineChecked (`data/atlas.json`), which earlier versions took,
    is not one."""
    path = re.sub(r"[?#].*$", "", url)
    if path.rsplit("/", 1)[-1] == DATA_FILE:
        return None
    return (f"the neighbour's address {url} does not name its map data: give the address of "
            f"the {DATA_FILE} its map publishes beside its page (for a MachineChecked audit, "
            f"`{DATA}` of the audit), not a MachineChecked atlas document")


def arguments(root: Path, libs: list[str], title: str | None, headlines: list[str],
              neighbours: list[tuple[str, str]], out: Path, data: Path,
              decls: Path | None = None, keep: Path | None = None) -> list[str]:
    """The command line of the copied `atlas.py` for the project at `root`: `--lib` for each
    library, `--title`, `--headline` for each main result by its full name (the first is
    starred), `--neighbour ROOT=URL` for each neighbour, `--out` and `--data`; with `decls`, the
    probe's earlier answer instead of Lean (`--decls`), else `keep` keeps the answer."""
    argv = [sys.executable, str(DIR / "atlas.py"), "--project", str(root)]
    for lib in libs:
        argv += ["--lib", lib]
    if title:
        argv += ["--title", title]
    for h in headlines:
        argv += ["--headline", h]
    for r, u in neighbours:
        argv += ["--neighbour", f"{r}={u}"]
    argv += ["--out", str(out), "--data", str(data)]
    if decls is not None:
        argv += ["--decls", str(decls)]
    elif keep is not None:
        argv += ["--keep-decls", str(keep)]
    return argv


def _first_error(text: str) -> str:
    """The line of a failed step's output that says what went wrong: Lean's first error
    (`file:line:col: error: …`), else the first line that names an error, else the last."""
    # The probe is compiled from a temporary directory: its path would make the sentence, and
    # the index that holds it, differ from one build to the next.
    text = re.sub(r"[^\s'\"]*/AtlasProbe\.lean", "AtlasProbe.lean", text)
    lines = [l.strip() for l in text.splitlines() if l.strip()]
    for l in lines:
        if re.search(r":\d+:\d+: error", l):
            return l
    for l in lines:
        if re.search(r"\berror\b", l, re.I) and not l.startswith(("Traceback", "File ")):
            return l
    return lines[-1] if lines else "no output"


def run(root: Path, out_dir: Path, work: Path, *, libs: list[str], title: str | None,
        headlines: list[str], neighbours: list[tuple[str, str]], lake: str = "lake",
        reuse_only: bool = False, log=None) -> dict:
    """Run the copied tool on the built project at `root` and write the page and its data into
    the site at `out_dir` (`PAGE`, `DATA`). Returns `{"data": the tool's data}`, or
    `{"unavailable": why}` in a plain sentence naming the step that failed; never raises, and
    writes nothing when it fails. Every library is built first (`lake build`), those Lake's
    default targets leave out included. With `reuse_only`, no Lean runs: the probe's answer a
    build kept in `work` is used, or there is no map."""
    root = Path(root)
    why = lakefile_problem(root)
    if why:
        return {"unavailable": why}
    bad = mismatches()
    if bad:
        return {"unavailable": "The map was not made: the copied map tool is not the pinned one ("
                               + "; ".join(bad) + ")."}
    kept, failed = Path(work) / KEPT, Path(work) / FAILED
    page, data = Path(out_dir) / PAGE, Path(out_dir) / DATA
    env = dict(os.environ)
    if os.sep in lake:
        env["PATH"] = str(Path(lake).resolve().parent) + os.pathsep + env.get("PATH", "")

    def fail(why: str) -> dict:
        if not reuse_only:
            failed.parent.mkdir(parents=True, exist_ok=True)
            failed.write_text(why, encoding="utf-8")
        return {"unavailable": why}

    if reuse_only:
        if not kept.is_file():
            return {"unavailable": failed.read_text(encoding="utf-8") if failed.is_file()
                    else NOT_REUSED}
        decls, keep = kept, None
    else:
        kept.parent.mkdir(parents=True, exist_ok=True)
        kept.unlink(missing_ok=True)
        failed.unlink(missing_ok=True)
        r = subprocess.run([lake, "build", *libs], cwd=root, env=env, capture_output=True,
                           text=True)
        if r.returncode != 0:
            return fail("The map was not made: building the libraries "
                        f"({', '.join(libs)}) failed: "
                        + _first_error(r.stdout + "\n" + r.stderr))
        decls, keep = None, kept
    page.parent.mkdir(parents=True, exist_ok=True)
    tmp_page, tmp_data = page.with_name(".index.html.new"), data.with_name(".atlas-data.json.new")
    argv = arguments(root, libs, title, headlines, neighbours, tmp_page, tmp_data, decls, keep)
    if log:
        log("the map: running the reference map tool (atlas.py of "
            f"{pin()['repository']} at {pin()['commit'][:12]})")
    r = subprocess.run(argv, cwd=root, env=env, capture_output=True, text=True)
    if r.returncode != 0 or not tmp_page.is_file() or not tmp_data.is_file():
        remove(out_dir)
        step = ("Lean probe (lake env lean AtlasProbe.lean)"
                if "AtlasProbe.lean" in r.stderr and "CalledProcessError" in r.stderr
                else "script (atlas.py)")
        if not reuse_only:
            kept.unlink(missing_ok=True)
        return fail(f"The map was not made: the reference map tool's {step} failed: "
                    + _first_error(r.stdout + "\n" + r.stderr))
    shutil.move(tmp_page, page)
    shutil.move(tmp_data, data)
    return {"data": json.loads(data.read_text(encoding="utf-8"))}


def remove(out_dir: Path) -> None:
    """The site at `out_dir` without the reference's page and data."""
    shutil.rmtree(Path(out_dir) / "map", ignore_errors=True)
