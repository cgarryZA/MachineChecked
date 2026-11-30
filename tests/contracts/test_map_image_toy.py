"""#827's example on the toy example: `machinechecked build`, then `machinechecked image`, gives a
picture of the map at the size asked, made by the reference map tool's `poster.cjs`. It needs
Lean, TeX, Node and Playwright, and the network for the page's drawing library and typefaces.
The toy imports Lean here (`toy_mapped`), since at the pinned commit the reference's probe
needs it."""

import os
import shutil
import subprocess

import pytest

from conftest import ROOT, build, needs_lean, needs_tex
from prooflens import cli
from prooflens.mapimage import _node_path, png_size


def playwright_here() -> bool:
    node = shutil.which("node")
    if not node:
        return False
    # The Playwright of the reader's tests first, as the test gives it to the command.
    env = {**os.environ, "NODE_PATH": str(ROOT / "web" / "node_modules") + os.pathsep + _node_path(node)}
    launch = "require('playwright').chromium.launch().then((b) => b.close())"
    return subprocess.run([node, "-e", launch], env=env, capture_output=True,
                          timeout=120).returncode == 0


@needs_lean
@needs_tex
def test_build_then_image_gives_the_toy_map(toy_mapped, tmp_path, capsys, monkeypatch):
    if not playwright_here():
        pytest.skip("no Node with Playwright and its browser on this machine")
    index, _, cfg = build(toy_mapped)
    assert index.get("atlas"), index.get("atlas_unavailable")
    out = tmp_path / "map.png"
    monkeypatch.chdir(toy_mapped)
    monkeypatch.setenv("NODE_PATH", str(ROOT / "web" / "node_modules"))
    cli.main(["image", "--out", str(out), "--width", "800", "--height", "450", "--scale", "1",
              "--theme", "light"])
    assert f"800 × 450, the map of release {index['release']}" in capsys.readouterr().out
    assert png_size(out.read_bytes()) == (800, 450)
