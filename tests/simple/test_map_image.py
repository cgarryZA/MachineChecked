"""`machinechecked image` without a real browser: what it says when none is there, the site it
needs, the PNG text chunks that name the release, and how it starts the browser (with a
stand-in). The picture itself is made and checked by the reader's browser tests
(web/tests/map.test.mjs), where a browser is installed."""

import json
import os
import re
import struct
import sys
import zlib
from pathlib import Path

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
        (d / "atlas.json").write_text(json.dumps({"schema": "machinechecked/atlas@1", "release": "r-0001", "project": {"name": "toy"}}))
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


# A stand-in browser: it notes each start in `starts`, and either stops the way `FAIL` says (when
# started with its sandbox, or always if `ALWAYS`) or answers every DevTools message with an
# empty result, as Chromium does over `--remote-debugging-pipe`.
FAKE = r'''#!PYTHON
import json, os, sys
here = os.path.dirname(os.path.abspath(__file__))
with open(os.path.join(here, "starts"), "a") as f:
    f.write(" ".join(sys.argv[1:]) + "\n")
fail = open(os.path.join(here, "fail")).read()
if fail and ("--no-sandbox" not in sys.argv or os.path.exists(os.path.join(here, "always"))):
    sys.stderr.write(fail + "\n")
    sys.exit(1)
buf = b""
while True:
    chunk = os.read(3, 65536)
    if not chunk:
        break
    buf += chunk
    while b"\0" in buf:
        raw, buf = buf.split(b"\0", 1)
        msg = json.loads(raw)
        os.write(4, json.dumps({"id": msg["id"], "result": {}}).encode() + b"\0")
        if msg["method"] == "Browser.close":
            sys.exit(0)
'''

UBUNTU = ("[1:1:FATAL:zygote_host_impl_linux.cc(128)] No usable sandbox! If you are running on "
          "Ubuntu 23.10+ or another Linux distro that has disabled unprivileged user namespaces")


def fake_browser(tmp_path, fail: str, always: bool = False) -> str:
    d = tmp_path / "browser"
    d.mkdir()
    exe = d / "chrome"
    exe.write_text(FAKE.replace("PYTHON", sys.executable))
    exe.chmod(0o755)
    (d / "fail").write_text(fail)
    if always:
        (d / "always").write_text("")
    return str(exe)


def starts(exe) -> list[str]:
    return (Path(exe).parent / "starts").read_text().splitlines()


@pytest.mark.parametrize("why", [UBUNTU, "[1:1:ERROR:zygote_host_impl_linux.cc(117)] Running as "
                                         "root without --no-sandbox is not supported."])
def test_a_machine_that_cannot_run_the_sandbox_draws_without_it_and_says_so(tmp_path, capsys, why):
    from prooflens.mapimage import UNSANDBOXED, launch
    exe = fake_browser(tmp_path, why)
    pipe = launch(exe, str(tmp_path / "profile"))
    pipe.close()
    first, second = starts(exe)
    assert "--no-sandbox" not in first.split()
    assert "--no-sandbox" in second.split()
    assert capsys.readouterr().err.strip() == UNSANDBOXED


def test_the_browser_runs_with_its_sandbox_where_it_can(tmp_path, capsys):
    from prooflens.mapimage import launch
    exe = fake_browser(tmp_path, "")
    launch(exe, str(tmp_path / "profile")).close()
    assert ["--no-sandbox" in s.split() for s in starts(exe)] == [False]
    assert capsys.readouterr().err == ""


def test_any_other_stop_of_the_browser_is_an_error_and_not_retried(tmp_path, capsys):
    from prooflens.mapimage import launch
    exe = fake_browser(tmp_path, "[1:1:FATAL:gpu_init.cc] the GPU process could not start")
    with pytest.raises(MapImageError, match="the browser stopped: .*GPU process could not start"):
        launch(exe, str(tmp_path / "profile"))
    assert len(starts(exe)) == 1
    assert capsys.readouterr().err == ""


def test_a_browser_that_fails_without_its_sandbox_too_is_an_error(tmp_path, capsys):
    from prooflens.mapimage import UNSANDBOXED, launch
    exe = fake_browser(tmp_path, UBUNTU, always=True)
    with pytest.raises(MapImageError, match="this machine cannot run the browser's sandbox"):
        launch(exe, str(tmp_path / "profile"))
    assert len(starts(exe)) == 2
    assert UNSANDBOXED not in capsys.readouterr().err


def test_the_command_reports_a_stopped_browser_in_plain_words(tmp_path, monkeypatch, capsys):
    exe = fake_browser(tmp_path, "[1:1:FATAL:gpu_init.cc] the GPU process could not start")
    monkeypatch.setenv("CHROMIUM", exe)
    with pytest.raises(SystemExit) as e:
        cli.main(["image", "--site", str(site(tmp_path)), "--out", str(tmp_path / "map.png")])
    assert e.value.code == 2
    assert "the browser stopped" in capsys.readouterr().err
    assert not (tmp_path / "map.png").exists()


def test_a_request_off_the_served_site_is_refused(tmp_path):
    from prooflens.mapimage import _Pipe
    exe = fake_browser(tmp_path, "")
    pipe = _Pipe(exe, str(tmp_path / "profile"))
    pipe.origin = "http://127.0.0.1:8123"
    sent = []
    real = os.write
    try:
        os.write = lambda fd, b: sent.append(json.loads(b.rstrip(b"\0"))) or len(b)
        for url in ("http://127.0.0.1:8123/data/index.json", "http://127.0.0.1:81234/x",
                    "https://example.org/font.woff2"):
            pipe._decide({"sessionId": "s", "params": {"requestId": url, "request": {"url": url}}})
    finally:
        os.write = real
        pipe.close()
    assert [m["method"] for m in sent] == ["Fetch.continueRequest", "Fetch.failRequest",
                                          "Fetch.failRequest"]
    assert pipe.refused == ["http://127.0.0.1:81234/x", "https://example.org/font.woff2"]


CRASH = """[123:123:1129/003208.553665:ERROR:bus.cc(407)] Failed to connect to the bus: dbus-daemon
Received signal 6
#0 0x55d0c0ffee00 base::debug::CollectStackTrace()
#1 0x55d0c0ffee11 (/opt/chrome/chrome+0x1234)
  r8: 0000000000000000  r9: 00007ffd3a2b1c20 r10: 0000000000000008 r11: 0000000000000246
  dx: 0000000000000006 ax: 0000000000000000 cx: 00007f1a2b3c4d5e sp: 00007ffd3a2b1c20
[end of stack trace]
"""


def test_a_crash_is_reported_by_its_fatal_line_not_its_stack_trace():
    from prooflens.mapimage import why_it_stopped
    fatal = CRASH.replace("Received signal 6", "[123:123:1129/003208.6:FATAL:zygote_host_impl_linux.cc"
                          "(128)] Check failed: renderer could not start.\nReceived signal 6")
    assert why_it_stopped(fatal) == "Check failed: renderer could not start."
    assert why_it_stopped(CRASH.replace("Received signal 6", "[1:1:FATAL:zygote_host_impl_linux.cc"
                          "(128)] No usable sandbox! If you are running on Ubuntu 23.10+")) == \
        "this machine cannot run the browser's sandbox"
    # Without a fatal line, the first lines it wrote, never the registers at the end.
    plain = "Trace/breakpoint trap\n" + CRASH.split("\n", 1)[1]
    said = why_it_stopped(plain)
    assert said.startswith("Trace/breakpoint trap Received signal 6")
    assert "dx:" not in said and "end of stack trace" not in said
    assert why_it_stopped("") == "it gave no reason"


def test_the_image_command_needs_nothing_beyond_the_standard_library():
    """It adds no dependency to an ordinary install: the module imports only the standard
    library (the browser is found on the machine)."""
    import ast
    import prooflens.mapimage as m
    tree = ast.parse(Path(m.__file__).read_text(encoding="utf-8"))
    names = {a.name.split(".")[0] for n in ast.walk(tree) if isinstance(n, ast.Import) for a in n.names}
    names |= {n.module.split(".")[0] for n in ast.walk(tree) if isinstance(n, ast.ImportFrom) and n.module and not n.level}
    assert names - {"__future__"} <= set(sys.stdlib_module_names), names - set(sys.stdlib_module_names)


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
    monkeypatch.setenv("CHROMIUM", str(tmp_path / "no-such-browser"))
    with pytest.raises(MapImageError, match=re.escape(said)):
        map_image(s, tmp_path / "map.png")
    with pytest.raises(SystemExit) as e:
        cli.main(["image", "--site", str(s), "--out", str(tmp_path / "map.png")])
    assert e.value.code == 2 and said in capsys.readouterr().err
    assert not (tmp_path / "map.png").exists()


def test_a_map_that_names_no_commit_is_the_sites_own():
    from prooflens.mapimage import map_mismatch
    index = {"release": "r-1", "project": {"commit": None, "repository": None}}
    assert map_mismatch({"release": "r-1", "project": {"commit": None}}, index) is None
    # The audit's descriptor is the authority when the site has one.
    desc = {"formalisation": {"commit": "f" * 40, "repository": "a/b"}}
    assert "another commit" in map_mismatch({"release": "r-1", "project": {"commit": "e" * 40}}, index, desc)
