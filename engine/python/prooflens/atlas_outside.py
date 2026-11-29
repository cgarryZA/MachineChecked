"""What the project's declarations use outside the project: its neighbouring libraries (#849)
and the map's outer ring (#848).

One optional part of the map (`machinechecked/atlas-outside@1`, `data/atlas-outside.json`)
holds the declarations outside the project that the project's declarations mention directly,
in their statement or their value, each folded as the map folds the project's (a constructor
or an auxiliary proof stands for the declaration it belongs to), with its kind, its module and
its library (the first component of its module), and which of the project's declarations use
it. Nothing of what those declarations in turn use is read, and no statement or docstring of
theirs is kept: the map is of the project.

It is written when the configuration names neighbouring libraries (`[[atlas.neighbours]]`,
each the first component of its module names and the address its atlas document is published
at), with the uses of those libraries; and, with the ring's setting (`[atlas] outside = true`,
or `--outside` in zero configuration), with the uses of every other library too, which get a
place beyond the clusters in both arrangements, one band per library and top-level module. A
neighbour is drawn by the reader as its own map, joined by name; the ring draws the rest.

The probe's `outside` request is asked in sessions of its own and kept per module in the facts
store, as the map's request is. The map document is the same with or without this part, and the
index names it (`atlas_outside`) or says why there is none (`atlas_outside_unavailable`).
Positions use only `+ - * /` and square roots, with the map's own trigonometry, so the same
project gives the same bits on every machine.
"""

from __future__ import annotations

import math
from pathlib import Path

SCHEMA = "machinechecked/atlas-outside@1"
FILE = "data/atlas-outside.json"
# A public formalisation of 5,625 declarations on Mathlib uses 5,409 outside declarations,
# 515,461 times (9.4 MB): the limits are about four times that.
LIMIT = 20000
USES_LIMIT = 2000000
STEP = 0.5     # between rows, and between neighbours along a row
START = 1.5707963267948966   # the ring starts at the top and runs anticlockwise
LIBRARY_GAP = 0.06   # radians between two libraries' arcs
MODULE_GAP = 0.015   # radians between two top-level modules of a library
MIN_ARC = 0.05       # radians: the least arc a module gets, so that it can be seen and named
RULE = ("the declarations outside the project that its declarations' statements and values "
        "mention directly, each folded as the map folds the project's, by library (the first "
        "component of its module) and top-level module")
CORE = ("Init", "Std", "Lean", "Lake")


def too_large(n: int, uses: int = 0) -> str:
    if n <= LIMIT:
        return (f"The declarations outside the project were not written: the project uses them "
                f"{uses:,} times, more than the {USES_LIMIT:,} this part of the map is made for.")
    return (f"The declarations outside the project were not written: the project uses {n:,} "
            f"of them, more than the {LIMIT:,} this part of the map is made for.")


# The ring's places use only + - * / and square roots, which IEEE 754 rounds correctly on every
# machine, so that the same project gives bit for bit the same places everywhere; directions
# come from `_cos_sin`, not from the platform's mathematical library.
TAU = 6.283185307179586


def _cos_sin(a: float) -> tuple[float, float]:
    """The cosine and sine of `a`: the angle reduced to a turn, divided by 2**10, a Taylor
    series there, then doubled back ten times."""
    a = a - TAU * math.floor(a / TAU)
    h = a / 1024.0
    h2 = h * h
    c = 1.0 - h2 / 2.0 * (1.0 - h2 / 12.0 * (1.0 - h2 / 30.0 * (1.0 - h2 / 56.0)))
    s = h * (1.0 - h2 / 6.0 * (1.0 - h2 / 20.0 * (1.0 - h2 / 42.0 * (1.0 - h2 / 72.0))))
    for _ in range(10):
        c, s = c * c - s * s, 2.0 * s * c
    return c, s


def read_config(raw) -> tuple[bool, list[dict], list[str]]:
    """From a configuration's `[atlas]` table, whether the ring is asked for (`outside`), the
    neighbouring libraries (`[[atlas.neighbours]]`: `library`, `atlas`) and what is wrong with
    them, in sentences."""
    raw = raw if isinstance(raw, dict) else {}
    ring = raw.get("outside") is True
    out, problems = [], []
    for k, e in enumerate(raw.get("neighbours") or []):
        lib = e.get("library") if isinstance(e, dict) else None
        url = e.get("atlas") if isinstance(e, dict) else None
        if not isinstance(lib, str) or not lib or "." in lib or \
                not isinstance(url, str) or not url:
            problems.append(f"neighbour {k + 1} needs a `library` (the first component of its "
                            "module names) and an `atlas` (the address of its atlas document)")
            continue
        if any(n["library"] == lib for n in out):
            problems.append(f"the neighbour {lib} is named twice")
            continue
        out.append({"library": lib, "atlas": url})
    return ring, out, problems


def neighbour_sources(root: Path, neighbours: list[dict]) -> list[dict]:
    """Each neighbour with the package of `root`'s Lake manifest that provides its library and
    the revision the manifest pins: `package` (its name), `url` (as the manifest records it)
    and `commit` (its `rev`), each null when it cannot be determined. The package is the one
    whose sources hold the library's root module (`<library>.lean` where the package's layout
    puts it, under `.lake/packages/` for a fetched package or at its `dir` for a local one); a
    library no package or more than one package holds has none, and a local package has no
    revision. Reads files only."""
    import json as _json
    from .layout import module_file
    try:
        packages = _json.loads((Path(root) / "lake-manifest.json").read_text(
            encoding="utf-8")).get("packages") or []
    except (OSError, ValueError, AttributeError):
        packages = []
    out = []
    for nb in neighbours:
        found = []
        for p in packages if isinstance(packages, list) else []:
            if not isinstance(p, dict) or not isinstance(p.get("name"), str):
                continue
            if p.get("type") == "path" and isinstance(p.get("dir"), str):
                where = Path(root) / p["dir"]
            else:
                where = Path(root) / ".lake" / "packages" / p["name"]
            if isinstance(p.get("subDir"), str) and p["subDir"]:
                where = where / p["subDir"]
            try:
                held = (where / module_file(where, nb["library"])).is_file()
            except (OSError, ValueError):
                held = False
            if held:
                found.append(p)
        p = found[0] if len(found) == 1 else None
        rev = p.get("rev") if p and p.get("type") == "git" else None
        out.append({**nb, "package": p["name"] if p else None,
                    "url": p.get("url") if p and isinstance(p.get("url"), str) else None,
                    "commit": rev if isinstance(rev, str) and rev else None})
    return out


def facts(root: Path, work: Path, lake: str = "lake", log=None,
          reuse_only: bool = False) -> dict:
    """The facts of the project at `root` (`{"records": [atlas-outside records]}`), from the
    facts store at `work`, else from the probe; or why there are none (`{"unavailable":
    sentence}`). Never raises: this part of the map is a display."""
    from .atlas import lib_names
    from .simple import LeanFacts, StaleLean, ViewError, built_modules
    try:
        libs = lib_names(root)
        built, unbuilt = built_modules(root, libs)
        if not built:
            return {"unavailable": "The declarations outside the project were not read: the "
                                   "Lean project is not built."}
        lean = LeanFacts(root, libs, built, unbuilt, work, lake, log or (lambda m: None),
                         reuse_only=reuse_only)
        with lean.store.lock(log):
            recs, why = lean.outside()
    except StaleLean:
        return {"unavailable": "The declarations outside the project were not read: their Lean "
                               "facts were not extracted; run `machinechecked build`."}
    except ViewError as e:
        first = (str(e).strip().splitlines() or ["the Lean facts are missing"])[0]
        return {"unavailable": f"The declarations outside the project were not read: {first}"}
    if recs is None:
        return {"unavailable": f"The declarations outside the project were not read: {why}"}
    return {"records": recs}


def library_of(module: str) -> str:
    """The library a module belongs to, by its first component; Lean's own (`Init`, `Std`,
    `Lean`, `Lake`) is one library, `Lean core`."""
    first = module.split(".")[0] if module else ""
    return "Lean core" if first in CORE else (first or "(unknown)")


def top_module(module: str) -> str:
    parts = module.split(".")
    return ".".join(parts[:2]) if len(parts) > 1 else module


def _extent(xs, ys, rs) -> float:
    return max((math.sqrt(x * x + y * y) + r for x, y, r in zip(xs, ys, rs)), default=0.0)


def _csr(lists: list[list[tuple[int, int]]]) -> dict:
    offsets, targets, statement = [0], [], []
    for lst in lists:
        for t, s in sorted(lst):
            targets.append(t)
            statement.append(s)
        offsets.append(len(targets))
    return {"offsets": offsets, "targets": targets, "statement": statement}


def _arcs(sizes: list[int], room: float) -> list[float]:
    """Arcs in proportion to `sizes` filling `room` radians, none below MIN_ARC (or an equal
    share, when the room is too small for that)."""
    if not sizes:
        return []
    least = min(MIN_ARC, room / len(sizes))
    fixed: set[int] = set()
    while True:
        free = room - least * len(fixed)
        weight = sum(sz for k, sz in enumerate(sizes) if k not in fixed)
        arcs = [least if k in fixed else free * sz / weight for k, sz in enumerate(sizes)]
        small = {k for k, a in enumerate(arcs) if a < least and k not in fixed}
        if not small:
            return arcs
        fixed |= small


def _place(libs: list[dict], clusters: list[dict], x, y, ax, ay) -> None:
    """Places the ring's declarations (in place) and the middle of each library's and module's
    arc (`x`, `y`, `apart_x`, `apart_y` on each): beyond the map in each arrangement by the
    largest cluster's extent, one arc per library and per top-level module in the document's
    order from START, with gaps between them, each arc in proportion to its size; inside an
    arc, rows of declarations STEP apart, outwards."""
    rs = [c["r"] for c in clusters]
    margin = max(rs, default=1.0)
    r_near = _extent([c["x"] for c in clusters], [c["y"] for c in clusters], rs) + margin
    r_far = _extent([c["apart_x"] for c in clusters], [c["apart_y"] for c in clusters],
                    rs) + margin
    mods = [g for L in libs for g in L["modules"]]
    gaps = LIBRARY_GAP * len(libs) + MODULE_GAP * (len(mods) - len(libs))
    arcs = _arcs([g["size"] for g in mods], max(TAU - gaps, 0.0))
    angle, k = START, 0
    for L in libs:
        first = angle
        for g in L["modules"]:
            arc = arcs[k]
            k += 1
            # As many on a row as fit STEP apart at the inner radius, rows outwards.
            per = max(1, min(g["size"], int(arc * r_near / STEP)))
            for q in range(g["size"]):
                j = g["from"] + q
                c, s = _cos_sin(angle + arc * ((q % per) + 0.5) / per)
                row = q // per
                x[j], y[j] = _xy(r_near + row * STEP, c, s)
                ax[j], ay[j] = _xy(r_far + row * STEP, c, s)
            _mark(g, angle + arc / 2, r_near, r_far)
            angle += arc + MODULE_GAP
        angle += LIBRARY_GAP - MODULE_GAP
        _mark(L, (first + angle - LIBRARY_GAP) / 2, r_near, r_far)


def _xy(r: float, c: float, s: float) -> tuple[float, float]:
    # `+ 0.0` writes a negative zero as 0.0.
    return round(r * c, 2) + 0.0, round(r * s, 2) + 0.0


def _mark(g: dict, angle: float, r_near: float, r_far: float) -> None:
    c, s = _cos_sin(angle)
    g["x"], g["y"] = _xy(r_near, c, s)
    g["apart_x"], g["apart_y"] = _xy(r_far, c, s)


def document(records: list[dict], find, n: int, doc: dict,
             neighbours: list[dict] | None = None, ring: bool = False) -> dict:
    """The outside part of the atlas document `doc` (of `n` declarations) from the probe's
    `atlas-outside` records: `find(name)` is the map's declaration of a project constant
    (`atlas.Graph.find`), so a generated constant's uses count as its declaration's. It holds
    the uses of the `neighbours` (`read_config`), and with `ring` those of every other library,
    which get places beyond the clusters (`_place`); or `{"unavailable": sentence}` above
    LIMIT."""
    neighbours = list(neighbours or [])
    named = {nb["library"] for nb in neighbours}
    uses: dict[tuple[int, str], int] = {}
    where: dict[str, tuple[str, str]] = {}
    for r in records:
        i = find(r["name"])
        if i is None:
            continue
        for entry in r.get("outside") or []:
            name, kind, module = entry[0], entry[1], entry[2]
            st = 1 if len(entry) > 3 and entry[3] else 0
            if not ring and library_of(module) not in named:
                continue
            uses[(i, name)] = max(uses.get((i, name), 0), st)
            where.setdefault(name, (kind, module))
    lib = {o: library_of(where[o][1]) for o in where}
    top = {o: top_module(where[o][1]) for o in where}
    # The neighbours first, in the order the configuration names them; then the ring.
    rank = {nb["library"]: k for k, nb in enumerate(neighbours)}
    order = sorted(where, key=lambda o: (lib[o] not in named, rank.get(lib[o], 0), lib[o],
                                         top[o], where[o][1], o))
    total = len(order)
    if total > LIMIT or len(uses) > USES_LIMIT:
        return {"unavailable": too_large(total, len(uses))}
    index_of = {o: j for j, o in enumerate(order)}
    kinds = sorted({where[o][0] for o in order})
    modules = sorted({where[o][1] for o in order})
    kind_ix = {k: i for i, k in enumerate(kinds)}
    mod_ix = {mo: i for i, mo in enumerate(modules)}
    libraries = []
    for j, o in enumerate(order):
        if not libraries or libraries[-1]["name"] != lib[o]:
            libraries.append({"name": lib[o], "neighbour": lib[o] in named, "size": 0,
                              "from": j, "modules": []})
        L = libraries[-1]
        L["size"] += 1
        if not L["modules"] or L["modules"][-1]["name"] != top[o]:
            L["modules"].append({"name": top[o], "size": 0, "from": j})
        L["modules"][-1]["size"] += 1
    x, y, ax, ay = [None] * total, [None] * total, [None] * total, [None] * total
    ring_libs = [L for L in libraries if not L["neighbour"]]
    m = sum(L["size"] for L in ring_libs)
    _place(ring_libs, doc["clusters"]["list"], x, y, ax, ay)
    for L in libraries:
        if L["neighbour"]:
            for g in [L, *L["modules"]]:
                g.update(x=None, y=None, apart_x=None, apart_y=None)
    by: list[list[tuple[int, int]]] = [[] for _ in order]
    of: list[list[tuple[int, int]]] = [[] for _ in range(n)]
    for (i, o), st in uses.items():
        by[index_of[o]].append((i, st))
        of[i].append((index_of[o], st))
    sizes = {L["name"]: L["size"] for L in libraries}
    return {
        "schema": SCHEMA, "release": doc.get("release"), "rule": RULE,
        "scope": "all" if ring else "neighbours",
        "neighbours": [{"library": nb["library"], "atlas": nb["atlas"],
                        "package": nb.get("package"), "url": nb.get("url"),
                        "commit": nb.get("commit"),
                        "declarations": sizes.get(nb["library"], 0)} for nb in neighbours],
        "counts": {"declarations": total, "ring": m, "uses": len(uses),
                   "using": sum(1 for lst in of if lst)},
        "kinds": kinds, "modules": modules, "libraries": libraries,
        "declarations": {
            "name": order, "kind": [kind_ix[where[o][0]] for o in order],
            "module": [mod_ix[where[o][1]] for o in order],
            "x": x, "y": y, "apart_x": ax, "apart_y": ay},
        "used_by": _csr(by), "uses": _csr(of)}
