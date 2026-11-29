"""`machinechecked image`: the map of a built site as a still image.

It opens the site's Map view in its presentation view (the map and a caption; `bare`: the map
alone) in a headless Chrome or Chromium already on the machine, waits until the map is drawn,
and saves what the page shows as a PNG. The image names the release it was made from, the
project and its commit in PNG text chunks. Nothing is installed with MachineChecked for it: the
browser is found on the machine (`CHROMIUM` or `CHROME` names one), and is driven over its
DevTools pipe with the standard library only, so it works on Linux and macOS.
"""

from __future__ import annotations

import base64
import functools
import glob
import http.server
import json
import os
import shutil
import struct
import subprocess
import sys
import tempfile
import threading
import urllib.parse
import zlib
from pathlib import Path

NEEDS = ("the map image needs Chrome or Chromium on this machine: install one, or set CHROMIUM "
         "to its path (`npx playwright install chromium` downloads one)")


class MapImageError(RuntimeError):
    pass


def find_browser() -> str | None:
    """A Chrome or Chromium executable: the one `CHROMIUM` or `CHROME` names, one on the PATH,
    or one Playwright downloaded."""
    for var in ("CHROMIUM", "CHROME"):
        if os.environ.get(var):
            p = os.environ[var]
            return p if Path(p).is_file() and os.access(p, os.X_OK) else None
    for name in ("chromium", "chromium-browser", "google-chrome", "google-chrome-stable", "chrome"):
        if shutil.which(name):
            return shutil.which(name)
    home = Path.home()
    patterns = [
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        "/Applications/Chromium.app/Contents/MacOS/Chromium",
        str(home / ".cache/ms-playwright/chromium-*/chrome-linux*/chrome"),
        str(home / "Library/Caches/ms-playwright/chromium-*/chrome-mac*/Chromium.app/Contents/MacOS/Chromium"),
        "/opt/pw-browsers/chromium-*/chrome-linux*/chrome",
    ]
    for pat in patterns:
        for p in sorted(glob.glob(pat), reverse=True):
            if os.access(p, os.X_OK):
                return p
    return None


# What the page is asked once it has loaded: wait until the map is drawn (or says why it is not),
# then report the caption and any control a reader could see, which a picture must not hold.
READY = r"""
(async () => {
  const until = async (test, ms) => { for (const end = Date.now() + ms; Date.now() < end;) {
    const v = test(); if (v) return v; await new Promise((r) => setTimeout(r, 50)); } return null; };
  const shown = await until(() => document.querySelector(".map-canvas[data-drawn]") ||
    document.querySelector("[role=alert], [data-map-closed], .map-view .nogl"), TIMEOUT);
  if (!shown || !shown.matches(".map-canvas[data-drawn]"))
    return { error: shown ? shown.textContent.trim() : "the map was not drawn in time" };
  // With a comparison asked for, its marks are drawn too.
  if (/[?&]since=/.test(location.hash)) {
    const v = await until(() => { const m = document.querySelector(".map-view[data-changes]"); return m && m.dataset.changes !== "loading" ? m : null; }, TIMEOUT);
    if (!v || v.dataset.changes !== "on") return { error: v?.dataset.changesSaid || "the comparison was not drawn in time" };
  }
  await document.fonts.ready;
  for (let k = 0; k < 4; k++) await new Promise((r) => requestAnimationFrame(r));
  const seen = (e) => { const r = e.getBoundingClientRect(), s = getComputedStyle(e);
    return r.width > 2 && r.height > 2 && s.visibility !== "hidden" && s.display !== "none" && +s.opacity > 0.05; };
  const controls = [...document.querySelectorAll("button, a[href], input, select, textarea, [tabindex]:not(.map-canvas)")]
    .filter(seen).map((e) => e.outerHTML.slice(0, 80));
  const caption = document.querySelector("[data-caption]");
  const words = caption ? [...caption.children].map((e) => e.textContent.trim()).join(" · ") : null;
  return { controls, caption: words };
})()
"""


# What Chromium says when this machine cannot run its sandbox: the namespaces it needs are
# forbidden to an unprivileged user (recent Ubuntu, GitHub's runners), or it runs as root.
NO_SANDBOX = ("No usable sandbox", "Running as root without --no-sandbox")
UNSANDBOXED = ("machinechecked: the picture was drawn without the browser's sandbox, because this "
               "machine cannot run it")


class _Pipe:
    """The DevTools protocol over Chrome's `--remote-debugging-pipe`: JSON messages, each ended
    by a NUL byte, written to the browser's descriptor 3 and read from its descriptor 4.

    `origin` set, the page's requests are held (`Fetch.requestPaused`): those to that origin go
    on, any other is refused and kept in `refused`."""

    def __init__(self, exe: str, profile: str, sandbox: bool = True):
        to_r, self.to_w = os.pipe()
        self.from_r, from_w = os.pipe()

        def fds():
            os.dup2(to_r, 3)
            os.dup2(from_w, 4)

        args = [exe, "--headless=new", "--remote-debugging-pipe", f"--user-data-dir={profile}",
                "--no-first-run", "--no-default-browser-check", "--hide-scrollbars", "--mute-audio",
                "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist",
                "about:blank"]
        if not sandbox:
            args.insert(1, "--no-sandbox")
        # The descriptors Python opens are closed when the browser starts (PEP 446); the two
        # `dup2` puts at 3 and 4 are kept, so nothing else needs closing.
        self.log = tempfile.TemporaryFile()
        self.proc = subprocess.Popen(args, preexec_fn=fds, close_fds=False, stdin=subprocess.DEVNULL,
                                     stdout=subprocess.DEVNULL, stderr=self.log)
        os.close(to_r)
        os.close(from_w)
        self.buf = b""
        self.n = 0
        self.origin: str | None = None
        self.refused: list[str] = []
        self._sent = 1 << 30

    def call(self, method: str, params: dict | None = None, session: str | None = None) -> dict:
        self.n += 1
        msg = {"id": self.n, "method": method, "params": params or {}}
        if session:
            msg["sessionId"] = session
        try:
            os.write(self.to_w, json.dumps(msg).encode() + b"\0")
        except BrokenPipeError:
            raise MapImageError(f"the browser stopped: {self._said()}") from None
        while True:
            while b"\0" not in self.buf:
                chunk = os.read(self.from_r, 1 << 16)
                if not chunk:
                    raise MapImageError(f"the browser stopped: {self._said()}")
                self.buf += chunk
            raw, self.buf = self.buf.split(b"\0", 1)
            reply = json.loads(raw)
            if reply.get("method") == "Fetch.requestPaused":
                self._decide(reply)
            elif reply.get("id") == self.n:
                if "error" in reply:
                    raise MapImageError(f"{method}: {reply['error'].get('message')}")
                return reply.get("result", {})

    def _decide(self, event: dict):
        """Lets a held request go on if it is to the served origin, and refuses it otherwise."""
        p = event.get("params", {})
        url = p.get("request", {}).get("url", "")
        ok = self.origin is not None and (url == self.origin or url.startswith(self.origin + "/"))
        if not ok:
            self.refused.append(url)
        self._sent += 1
        msg = {"id": self._sent, "sessionId": event.get("sessionId"),
               "method": "Fetch.continueRequest" if ok else "Fetch.failRequest",
               "params": {"requestId": p.get("requestId")} if ok else
               {"requestId": p.get("requestId"), "errorReason": "BlockedByClient"}}
        os.write(self.to_w, json.dumps(msg).encode() + b"\0")

    def _written(self) -> str:
        """Everything the browser wrote on its standard error."""
        self.log.seek(0)
        return self.log.read().decode(errors="replace")

    def _said(self) -> str:
        return why_it_stopped(self._written())

    def close(self):
        try:
            self.call("Browser.close")
        except Exception:
            pass
        try:
            self.proc.wait(timeout=10)
        except subprocess.TimeoutExpired:
            self.proc.kill()
        self.log.close()
        for fd in (self.to_w, self.from_r):
            try:
                os.close(fd)
            except OSError:
                pass


def map_mismatch(atlas: dict, index: dict, descriptor: dict | None = None) -> str | None:
    """Why the map is not the site's own, in the reader's words (`web/src/lib/map/atlas.js`,
    `mapMismatch`), or None: its release must be the index's, and the project commit and
    repository it was made from those of the audit (its descriptor, when the site has one, else
    the index). A map that names no commit is drawn."""
    audit = (descriptor or {}).get("formalisation") or index.get("project") or {}
    mine = atlas.get("project") or {}
    if atlas.get("release") != index.get("release"):
        return (f"This map was made for another release ({atlas.get('release') or 'none'}) than "
                f"this audit ({index.get('release') or 'none'}), so it is not shown.")
    a, b = (mine.get("commit") or ""), (audit.get("commit") or "")
    if a and not (len(a) >= 7 and len(b) >= 7 and (a.lower().startswith(b.lower())
                                                   or b.lower().startswith(a.lower()))):
        return (f"This map was made from another commit of the project ({a[:7]}) than this audit "
                f"({b[:7] or 'none'}), so it is not shown.")
    if mine.get("repository") and \
            str(mine["repository"]).lower() != str(audit.get("repository") or "").lower():
        return (f"This map was made from another repository ({mine['repository']}) than this "
                f"audit ({audit.get('repository') or 'none'}), so it is not shown.")
    return None


def why_it_stopped(written: str) -> str:
    """Why the browser stopped, in plain words, from what it wrote: its own fatal line when it
    wrote one (a crash dump follows it, which says nothing to a reader), else its first lines."""
    if any(m in written for m in NO_SANDBOX):
        return "this machine cannot run the browser's sandbox"
    lines = [ln.strip() for ln in written.splitlines() if ln.strip() and "dbus" not in ln]
    for level in (":FATAL:", ":ERROR:"):
        for ln in lines:
            if level in ln and "] " in ln:
                return ln.split("] ", 1)[1].strip()
    return " ".join(lines[:2])[:300] or "it gave no reason"


def launch(exe: str, profile: str) -> _Pipe:
    """The browser, started with its sandbox; started once more without it only when it stops
    because this machine cannot run the sandbox, which is said on standard error."""
    pipe = _Pipe(exe, profile)
    try:
        pipe.call("Browser.getVersion")
        return pipe
    except MapImageError:
        written = pipe._written()
        pipe.close()
        if not any(m in written for m in NO_SANDBOX):
            raise
    pipe = _Pipe(exe, profile, sandbox=False)
    try:
        pipe.call("Browser.getVersion")
    except MapImageError:
        pipe.close()
        raise
    print(UNSANDBOXED, file=sys.stderr)
    return pipe


def png_with_text(png: bytes, text: dict[str, str]) -> bytes:
    """The PNG with `tEXt` chunks (Latin-1 keywords and text) after its header chunk."""
    if png[:8] != b"\x89PNG\r\n\x1a\n":
        raise MapImageError("the browser's image is not a PNG")
    end_ihdr = 8 + 8 + struct.unpack(">I", png[8:12])[0] + 4
    chunks = b""
    for k, v in text.items():
        data = k.encode("latin-1") + b"\0" + v.encode("latin-1", "replace")
        chunks += struct.pack(">I", len(data)) + b"tEXt" + data + \
            struct.pack(">I", zlib.crc32(b"tEXt" + data) & 0xFFFFFFFF)
    return png[:end_ihdr] + chunks + png[end_ihdr:]


def png_text(png: bytes) -> dict[str, str]:
    """The `tEXt` chunks of a PNG."""
    out, at = {}, 8
    while at < len(png):
        n = struct.unpack(">I", png[at:at + 4])[0]
        kind, data = png[at + 4:at + 8], png[at + 8:at + 8 + n]
        if kind == b"tEXt":
            k, _, v = data.partition(b"\0")
            out[k.decode("latin-1")] = v.decode("latin-1")
        at += 12 + n
    return out


def png_size(png: bytes) -> tuple[int, int]:
    return struct.unpack(">II", png[16:24])


def map_image(site: Path, out: Path, width: int = 1600, height: int = 900, scale: float = 2,
              theme: str = "dark", bare: bool = False, timeout: float = 60, view: str = "together",
              since: str | None = None) -> dict:
    """Writes the site's map as a PNG of `width` × `height` CSS pixels at `scale` device pixels
    each. Returns the image's facts."""
    index = json.loads((site / "data" / "index.json").read_text(encoding="utf-8"))
    if not index.get("atlas"):
        raise MapImageError(index.get("atlas_unavailable") or "this site has no map: build it with "
                            "the Lean project built")
    atlas = json.loads((site / index["atlas"]).read_text(encoding="utf-8"))
    descriptor = None
    if (site / "audit.json").is_file():
        descriptor = json.loads((site / "audit.json").read_text(encoding="utf-8"))
    why = map_mismatch(atlas, index, descriptor)
    if why:
        raise MapImageError(why)
    if sys.platform == "win32":
        raise MapImageError("the map image is made on Linux or macOS; on Windows, open the Map "
                            "view, press P and take a screenshot")
    exe = find_browser()
    if not exe:
        raise MapImageError(NEEDS)
    handler = functools.partial(_Quiet, directory=str(site))
    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    present = ("present=bare" if bare else "present") + f"&theme={theme}" + ("&view=apart" if view == "apart" else "")
    if since:
        if not any(e.get("from") == since and e.get("path") for e in index.get("atlas_changes") or []):
            why = next((e.get("unavailable") for e in index.get("atlas_changes") or []
                        if e.get("from") == since and e.get("unavailable")), None)
            raise MapImageError(why or f"this map is not compared with release {since}")
        present += "&since=" + urllib.parse.quote(since, safe="")
    origin = f"http://127.0.0.1:{httpd.server_address[1]}"
    url = f"{origin}/#/r/{index['release']}/map?{present}"
    with tempfile.TemporaryDirectory(prefix="mc-map-image-") as profile:
        try:
            pipe = launch(exe, profile)
        except BaseException:
            httpd.shutdown()
            raise
        pipe.origin = origin
        try:
            target = pipe.call("Target.createTarget", {"url": "about:blank"})["targetId"]
            s = pipe.call("Target.attachToTarget", {"targetId": target, "flatten": True})["sessionId"]
            pipe.call("Emulation.setDeviceMetricsOverride",
                      {"width": width, "height": height, "deviceScaleFactor": scale, "mobile": False}, s)
            pipe.call("Emulation.setEmulatedMedia", {"features": [
                {"name": "prefers-color-scheme", "value": theme},
                {"name": "prefers-reduced-motion", "value": "reduce"}]}, s)
            # The page may reach only the site served here: any other request is refused.
            pipe.call("Fetch.enable", {"patterns": [{"urlPattern": "*"}]}, s)
            pipe.call("Page.enable", {}, s)
            pipe.call("Page.navigate", {"url": url}, s)
            got = pipe.call("Runtime.evaluate", {
                "expression": READY.replace("TIMEOUT", str(int(timeout * 1000))),
                "awaitPromise": True, "returnByValue": True, "timeout": int(timeout * 1000) + 5000}, s)
            ready = got.get("result", {}).get("value") or {}
            if ready.get("error"):
                raise MapImageError(f"the map could not be drawn: {ready['error']}")
            if ready.get("controls"):
                raise MapImageError("a control is visible in the presentation view: "
                                    + "; ".join(ready["controls"]))
            if pipe.refused:
                raise MapImageError(f"the site asked for something other than itself, which was "
                                    f"refused: {pipe.refused[0]}")
            shot = pipe.call("Page.captureScreenshot", {"format": "png"}, s)
        finally:
            pipe.close()
            httpd.shutdown()
    project = atlas.get("project") or {}
    text = {
        "Title": f"Map of {project.get('name') or 'the formalisation'}",
        "Software": f"MachineChecked {atlas.get('tool', {}).get('version', '')}".strip(),
        "Source": f"release {index['release']}",
        "machinechecked:release": index["release"],
    }
    if project.get("commit"):
        text["machinechecked:commit"] = project["commit"]
    if ready.get("caption"):
        text["Description"] = ready["caption"]
    png = png_with_text(base64.b64decode(shot["data"]), text)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_bytes(png)
    w, h = png_size(png)
    return {"out": out, "width": w, "height": h, "release": index["release"],
            "caption": ready.get("caption"), "browser": exe}


class _Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass
