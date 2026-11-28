"""`machinechecked image` without a browser: what it says when none is there, the site it needs,
and the PNG text chunks that name the release. The picture itself is made and checked by the
reader's browser tests (web/tests/map.test.mjs), where a browser is installed."""

import json
import struct
import zlib

import pytest

from prooflens import cli
from prooflens.mapimage import NEEDS, MapImageError, map_image, png_size, png_text, png_with_text


def tiny_png(w=3, h=2) -> bytes:
    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))
    raw = b"".join(b"\0" + b"\xff\xff\xff" * w for _ in range(h))
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b""))


def site(tmp_path, atlas=True):
    d = tmp_path / "site" / "data"
    d.mkdir(parents=True)
    index = {"release": "r-0001", "papers": [], "claims": []}
    if atlas:
        index["atlas"] = "data/atlas.json"
        (d / "atlas.json").write_text(json.dumps({"schema": "machinechecked/atlas@1", "project": {"name": "toy"}}))
    else:
        index["atlas_unavailable"] = "This audit does not publish its Lean, so it has no map."
    (d / "index.json").write_text(json.dumps(index))
    return tmp_path / "site"


def test_the_picture_names_its_release_in_its_text_chunks():
    png = png_with_text(tiny_png(), {"machinechecked:release": "r-0001", "Title": "Map of toy"})
    assert png_size(png) == (3, 2)
    assert png_text(png) == {"machinechecked:release": "r-0001", "Title": "Map of toy"}
    # Every chunk's checksum holds, so a viewer reads the file.
    at = 8
    while at < len(png):
        n = struct.unpack(">I", png[at:at + 4])[0]
        assert struct.unpack(">I", png[at + 8 + n:at + 12 + n])[0] == zlib.crc32(png[at + 4:at + 8 + n])
        at += 12 + n


def test_without_a_browser_it_says_what_it_needs(tmp_path, monkeypatch, capsys):
    monkeypatch.setenv("CHROMIUM", str(tmp_path / "no-such-browser"))
    with pytest.raises(MapImageError, match="needs Chrome or Chromium"):
        map_image(site(tmp_path), tmp_path / "map.png")
    with pytest.raises(SystemExit) as e:
        cli.main(["image", "--site", str(tmp_path / "site"), "--out", str(tmp_path / "map.png")])
    assert e.value.code == 2
    assert NEEDS in capsys.readouterr().err
    assert not (tmp_path / "map.png").exists()


def test_a_site_without_a_map_says_why(tmp_path):
    with pytest.raises(MapImageError, match="does not publish its Lean"):
        map_image(site(tmp_path, atlas=False), tmp_path / "map.png")
