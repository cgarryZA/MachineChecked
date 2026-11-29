"""Build the toy example at two releases, a definition's body changed between them, and print
the second build's site and the change report of the pair, for the reader's browser test that the
map's marks agree with `machinechecked changes --json`.

    python3 toy_changes.py WORK

WORK is an empty directory: the toy example is copied into it and built there twice with the
engine on `PYTHONPATH` (its full assessment writes the map and its comparison with the release
before). Prints `{"site", "report"}` as JSON. Needs Lean and TeX, as the toy example does.
"""

import contextlib
import io
import json
import shutil
import sys
from pathlib import Path

from prooflens import cli
from prooflens import config as cfgmod
from prooflens.pipeline import build

EXAMPLE = Path(__file__).resolve().parents[3] / "examples" / "toy-paper"


def main() -> None:
    work = Path(sys.argv[1]) / "toy-paper"
    shutil.copytree(EXAMPLE, work, ignore=shutil.ignore_patterns(".machinechecked", ".prooflens"))
    cfg = cfgmod.load(work / "machinechecked.toml")
    quiet = lambda *a, **k: None  # noqa: E731
    build(cfg, log=quiet)
    defs = work / "lean" / "Toy" / "Defs.lean"
    text = defs.read_text()
    assert "∃ k, n = 2 * k" in text
    defs.write_text(text.replace("∃ k, n = 2 * k", "∃ k, n = k + k", 1))
    build(cfg, log=quiet)
    out = io.StringIO()
    import os
    os.chdir(work)
    with contextlib.redirect_stdout(out):
        try:
            cli.main(["changes", "--json"])
        except SystemExit as e:
            if e.code not in (0, None):
                raise
    print(json.dumps({"site": str(cfg.out_dir / "site"), "report": json.loads(out.getvalue())}))


if __name__ == "__main__":
    main()
