"""`machinechecked image` without Node or a browser: the site it needs, the refusal of a map that
is not the site's own, what it says when Node or Playwright is missing, and the command line of
the reference map tool's `poster.cjs`, which makes the picture. The picture itself is made by
`tests/contracts/test_map_image_toy.py` where Node and Playwright are installed."""

import json
import re
import struct
import zlib
from pathlib import Path

import pytest

from prooflens import cli
from prooflens import mapimage
from prooflens.atlas_ref import DIR
from prooflens.mapimage import (NEEDS_NODE, NEEDS_PLAYWRIGHT, MapImageError, map_image,
                                map_mismatch, png_size, poster_arguments)


def tiny_png(w=3, h=2) -> bytes:
    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))
    raw = b"".join(b"\0" + b"\xff\xff\xff" * w for _ in range(h))
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b""))


def site(tmp_path, atlas=True, page=True):
    d = tmp_path / "site" / "data"
    d.mkdir(parents=True)
    index = {"release": "r-0001", "papers": [], "claims": []}
    if atlas:
        index["atlas"] = "data/atlas.json"
        (d / "atlas.json").write_text(json.dumps({
            "schema": "machinechecked/atlas@1", "release": "r-0001", "project": {"name": "toy"},
            "reference": {"page": "map/index.html", "data": "map/atlas-data.json"}}))
        if page:
            (tmp_path / "site" / "map").mkdir()
            (tmp_path / "site" / "map" / "index.html").write_text("<!doctype html>")
    else:
        index["atlas_unavailable"] = "This audit does not publish its Lean, so it has no map."
    (d / "index.json").write_text(json.dumps(index))
    return tmp_path / "site"


def test_the_picture_s_size_is_read_from_its_header():
    assert png_size(tiny_png(5, 4)) == (5, 4)


def test_a_site_without_a_map_says_why(tmp_path):
    with pytest.raises(MapImageError, match="does not publish its Lean"):
        map_image(site(tmp_path, atlas=False), tmp_path / "map.png")


def test_a_site_without_the_map_page_says_so(tmp_path):
    with pytest.raises(MapImageError, match=re.escape("no map page (map/index.html)")):
        map_image(site(tmp_path, page=False), tmp_path / "map.png")


def test_without_node_it_says_what_it_needs(tmp_path, monkeypatch, capsys):
    monkeypatch.setattr(mapimage.shutil, "which", lambda name: None)
    with pytest.raises(MapImageError, match="needs Node"):
        map_image(site(tmp_path), tmp_path / "map.png")
    with pytest.raises(SystemExit) as e:
        cli.main(["image", "--site", str(tmp_path / "site"), "--out", str(tmp_path / "map.png")])
    assert e.value.code == 2
    assert NEEDS_NODE in capsys.readouterr().err
    assert not (tmp_path / "map.png").exists()


def test_the_picture_is_poster_cjs_s_and_the_site_is_served_for_it(tmp_path, monkeypatch, capsys):
    """The copied `poster.cjs` is given the page by its address on a server of the site, with the
    size, scale, look, caption, arrangement and libraries asked; what it writes is the picture."""
    seen = {}

    def run(argv, **kw):
        if str(DIR / "poster.cjs") not in argv:      # npm, asked where its packages are
            return mapimage.subprocess.CompletedProcess(argv, 0, "/npm/global\n", "")
        seen["argv"], seen["env"] = argv, kw["env"]
        import urllib.request
        seen["page"] = urllib.request.urlopen(argv[2]).read().decode()
        Path(argv[3]).write_bytes(tiny_png(800, 450))
        return mapimage.subprocess.CompletedProcess(argv, 0, "", "")
    monkeypatch.setattr(mapimage.shutil, "which", lambda name: "/usr/bin/node")
    monkeypatch.setattr(mapimage.subprocess, "run", run)
    cli.main(["image", "--site", str(site(tmp_path)), "--out", str(tmp_path / "map.png"),
              "--width", "400", "--height", "225", "--scale", "2", "--theme", "light", "--bare",
              "--view", "apart", "--with", "ToyBase"])
    assert "800 × 450, the map of release r-0001" in capsys.readouterr().out
    argv = seen["argv"]
    assert argv[:2] == ["/usr/bin/node", str(DIR / "poster.cjs")]
    assert re.fullmatch(r"http://127\.0\.0\.1:\d+/map/index\.html", argv[2])
    assert argv[3:] == [str(tmp_path / "map.png"), "--width", "400", "--height", "225", "--scale",
                        "2", "--theme", "light", "--bare", "--apart", "--with", "ToyBase"]
    assert seen["page"] == "<!doctype html>"
    assert "/npm/global" in seen["env"]["NODE_PATH"].split(":")


def test_the_command_line_is_poster_cjs_s_usage():
    usage = (DIR / "poster.cjs").read_text()
    for flag in ("--width", "--height", "--scale", "--theme", "--bare", "--apart", "--with"):
        assert flag in usage
    assert poster_arguments("node", "u", Path("o.png"), 1600, 900, 2, "dark", False, "together",
                            []) == ["node", str(DIR / "poster.cjs"), "u", "o.png", "--width",
                                    "1600", "--height", "900", "--scale", "2", "--theme", "dark"]


@pytest.mark.parametrize("said, expect", [
    ("Error: Cannot find module 'playwright'\nRequire stack:\n- poster.cjs", NEEDS_PLAYWRIGHT),
    ("node:internal\n  throw err;\nTimeoutError: page.waitForFunction: Timeout 60000ms exceeded.",
     "the reference map tool's poster.cjs failed: TimeoutError: page.waitForFunction: "
     "Timeout 60000ms exceeded."),
    ("node:internal/process/promises:394\n    triggerUncaughtException(err, true);\n    ^\n\n"
     "browserType.launch: Executable doesn't exist at /x/headless_shell\n    at poster.cjs:36:34 {\n"
     "  name: 'Error'\n}",
     "the reference map tool's poster.cjs failed: browserType.launch: Executable doesn't exist at "
     "/x/headless_shell"),
])
def test_a_failure_of_poster_cjs_is_said_in_its_own_line(tmp_path, monkeypatch, said, expect):
    monkeypatch.setattr(mapimage.shutil, "which", lambda name: "/usr/bin/node")
    monkeypatch.setattr(mapimage.subprocess, "run", lambda argv, **kw:
                        mapimage.subprocess.CompletedProcess(argv, 1, "", said))
    with pytest.raises(MapImageError) as e:
        map_image(site(tmp_path), tmp_path / "map.png")
    assert str(e.value) == expect


@pytest.mark.parametrize("change, said", [
    ({"release": "r-9999"}, "another release (r-9999) than this audit (r-0001)"),
    ({"project": {"name": "toy", "commit": "def5678" + "0" * 33}}, "another commit of the project (def5678) than this audit (abc1234)"),
    ({"project": {"name": "toy", "commit": "abc1234" + "0" * 33, "repository": "someone/else"}},
     "another repository (someone/else) than this audit (example/toy)"),
])
def test_a_map_that_is_not_the_sites_own_is_refused_with_the_reason(tmp_path, monkeypatch, capsys, change, said):
    s = site(tmp_path)
    index = json.loads((s / "data" / "index.json").read_text())
    index["project"] = {"name": "toy", "commit": "abc1234" + "0" * 33, "repository": "example/toy"}
    (s / "data" / "index.json").write_text(json.dumps(index))
    atlas_doc = {"schema": "machinechecked/atlas@1", "release": "r-0001",
                 "project": {"name": "toy", "commit": "abc1234" + "0" * 33, "repository": "example/toy"}}
    (s / "data" / "atlas.json").write_text(json.dumps({**atlas_doc, **change}))
    monkeypatch.setattr(mapimage.shutil, "which", lambda name: None)
    with pytest.raises(MapImageError, match=re.escape(said)):
        map_image(s, tmp_path / "map.png")
    with pytest.raises(SystemExit) as e:
        cli.main(["image", "--site", str(s), "--out", str(tmp_path / "map.png")])
    assert e.value.code == 2 and said in capsys.readouterr().err
    assert not (tmp_path / "map.png").exists()


def test_a_map_that_names_no_commit_is_the_sites_own():
    index = {"release": "r-1", "project": {"commit": None, "repository": None}}
    assert map_mismatch({"release": "r-1", "project": {"commit": None}}, index) is None
    # The audit's descriptor is the authority when the site has one.
    desc = {"formalisation": {"commit": "f" * 40, "repository": "a/b"}}
    assert "another commit" in map_mismatch({"release": "r-1", "project": {"commit": "e" * 40}}, index, desc)
