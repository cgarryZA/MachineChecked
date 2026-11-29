"""#827's example on the toy example: `machinechecked build`, then `machinechecked image`, gives a
picture of the map at the size asked, naming the release it was made from, with the caption's
counts the atlas document's. It needs Lean, TeX and a browser (`CHROMIUM`, or one installed)."""

import json
import os

import pytest

from conftest import ROOT, build, needs_lean, needs_tex
from prooflens import cli
from prooflens.mapimage import find_browser, png_size, png_text


@needs_lean
@needs_tex
def test_build_then_image_gives_the_toy_map(toy, tmp_path, capsys):
    if not find_browser():
        pytest.skip("no Chrome or Chromium on this machine")
    index, _, cfg = build(toy, web_dist=ROOT / "engine" / "python" / "prooflens" / "web")
    site = cfg.out_dir / "site"
    if not (site / "index.html").exists():
        pytest.skip("web app not built")
    assert index.get("atlas"), index.get("atlas_unavailable")
    atlas = json.loads((site / index["atlas"]).read_text())
    out = tmp_path / "map.png"
    os.chdir(toy)
    cli.main(["image", "--out", str(out), "--width", "800", "--height", "450", "--scale", "1",
              "--theme", "light"])
    assert f"800 × 450, the map of release {index['release']}" in capsys.readouterr().out
    png = out.read_bytes()
    assert png_size(png) == (800, 450)
    text = png_text(png)
    assert text["machinechecked:release"] == index["release"]
    counts = atlas["counts"]
    caption = (f"{atlas['project']['name']} · {counts['declarations']:,} declarations · "
               f"{counts['dependencies']:,} dependencies")
    assert text["Description"].startswith(caption), text["Description"]
