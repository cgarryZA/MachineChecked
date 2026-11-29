"""`machinechecked image`: the map of a built site as a still image.

The image is made by the reference map tool's `poster.cjs`, copied with its page
(`atlas_ref.py`): it opens the site's map page (`map/index.html`) in its presentation view (the
map and a caption; `bare`: the map alone) in headless Chromium and saves what it shows as a
PNG. The site is served on this machine for it, so that a page that shows its neighbours can
fetch their maps. It needs Node and Playwright (`npm install playwright`, then
`npx playwright install chromium`), and the page loads its drawing library and typefaces from
other sites, as it does in a browser.
"""

from __future__ import annotations

import functools
import http.server
import json
import os
import re
import shutil
import struct
import subprocess
import threading
from pathlib import Path

from .atlas_ref import DIR, PAGE

NEEDS_NODE = ("the map image is made by the reference map tool's poster.cjs, which needs Node: "
              "install Node, then Playwright (`npm install playwright`, "
              "`npx playwright install chromium`)")
NEEDS_PLAYWRIGHT = ("the reference map tool's poster.cjs needs Playwright: run "
                    "`npm install playwright` and `npx playwright install chromium`")


class MapImageError(RuntimeError):
    pass


def map_mismatch(atlas: dict, index: dict, descriptor: dict | None = None) -> str | None:
    """Why the map is not the site's own, in the reader's words (`web/src/lib/map/atlas.js`,
    `mapMismatch`), or None: its release must be the index's, and the project commit and
    repository it was made from those of the audit (its descriptor, when the site has one, else
    the index). A map that names no commit is shown."""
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


def png_size(png: bytes) -> tuple[int, int]:
    return struct.unpack(">II", png[16:24])


def poster_arguments(node: str, url: str, out: Path, width: int, height: int, scale: float,
                     theme: str, bare: bool, view: str, beside: list[str]) -> list[str]:
    """The command line of the copied `poster.cjs` for the page at `url`."""
    argv = [node, str(DIR / "poster.cjs"), url, str(out), "--width", str(width),
            "--height", str(height), "--scale", f"{scale:g}", "--theme", theme]
    if bare:
        argv.append("--bare")
    if view == "apart":
        argv.append("--apart")
    if beside:
        argv += ["--with", ",".join(beside)]
    return argv


def _node_path(node: str) -> str:
    """Where `poster.cjs` may find Playwright: the global packages of `node`'s npm and those of
    the current directory, after any NODE_PATH already set."""
    paths = [p for p in os.environ.get("NODE_PATH", "").split(os.pathsep) if p]
    npm = Path(node).with_name("npm")
    try:
        root = subprocess.run([str(npm) if npm.exists() else "npm", "root", "-g"],
                              capture_output=True, text=True, timeout=30).stdout.strip()
        if root:
            paths.append(root)
    except (OSError, subprocess.SubprocessError):
        pass
    paths.append(str(Path.cwd() / "node_modules"))
    return os.pathsep.join(paths)


def map_image(site: Path, out: Path, width: int = 1600, height: int = 900, scale: float = 2,
              theme: str = "dark", bare: bool = False, view: str = "together",
              beside: list[str] | None = None, timeout: float = 120) -> dict:
    """Writes the site's map as a PNG of `width` × `height` CSS pixels at `scale` device pixels
    each, with the libraries named in `beside` (or `all`) shown beside it. Returns the image's
    facts."""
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
    page = (atlas.get("reference") or {}).get("page") or PAGE
    if not (site / page).is_file():
        raise MapImageError(f"this site has no map page ({page}): build it again")
    node = shutil.which("node")
    if not node:
        raise MapImageError(NEEDS_NODE)
    handler = functools.partial(_Quiet, directory=str(site))
    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    url = f"http://127.0.0.1:{httpd.server_address[1]}/{page}"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.unlink(missing_ok=True)
    try:
        ran = subprocess.run(
            poster_arguments(node, url, out, width, height, scale, theme, bare, view, beside or []),
            capture_output=True, text=True, timeout=timeout,
            env={**os.environ, "NODE_PATH": _node_path(node)})
    except subprocess.TimeoutExpired:
        raise MapImageError(f"the reference map tool's poster.cjs did not finish within "
                            f"{timeout:g} seconds")
    finally:
        httpd.shutdown()
    if ran.returncode != 0 or not out.is_file():
        said = ran.stderr or ran.stdout
        if "Cannot find module 'playwright'" in said:
            raise MapImageError(NEEDS_PLAYWRIGHT)
        # Node's own report: the line that names the error (`TimeoutError: …`,
        # `browserType.launch: …`), not the stack or the error's fields after it.
        lines = [ln.strip() for ln in said.splitlines() if ln.strip()]
        first = next((ln for ln in lines if re.match(r"[\w.]+: \S", ln) and not ln.startswith("name: ")),
                     lines[-1] if lines else "no output")
        raise MapImageError(f"the reference map tool's poster.cjs failed: {first[:300]}")
    w, h = png_size(out.read_bytes())
    return {"out": out, "width": w, "height": h, "release": index["release"]}


class _Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass
