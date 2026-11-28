"""The map of a formalisation: every declaration of the project's libraries and what it uses.

The probe's `atlas` request returns one record for every constant declared in the project's
libraries (`atlas-decl`): its kind, module and source lines, whether a reader knows it by name,
its docstring, the project constants its statement and its value mention, and how many other
constants each mentions. The build asks it in the sessions that index the project's modules
(`simple.LeanFacts.index`), which both modes run, and keeps it per module in the facts store with
the index, so the map adds no Lean session to a build.

From those records this module computes the map, the document `machinechecked/atlas@1`
(`docs/DATA_MODEL.md`): the declarations someone wrote (`folding.fold`), what each uses and what
uses it, its depth, its steps from the main results, how many declarations it rests on and how
many rest on it, one longest chain, clusters from module names and a position for each
declaration. Its Lean text (statements and docstrings) is a document of its own,
`machinechecked/atlas-text@1`, so that a reader can be given the map without it.

An edge of the map says that Lean's term for one declaration mentions another. It does not say
that a declaration states what a paper states: that takes a reviewer. "Unused" is a fact about
the main results the document names. The map is a display: it changes no status, and no status
is computed from it.
"""

from __future__ import annotations

import hashlib
import math
import re
from collections import Counter, defaultdict, deque
from pathlib import Path

from .config import work_dir_name
from .folding import fold
from .probe import lib_names
from .simple import ViewError, built_modules, module_failed_detail

SCHEMA = "machinechecked/atlas@1"
TEXT_SCHEMA = "machinechecked/atlas-text@1"
LAYOUT_VERSION = "atlas-layout@1"
# Up to this many declarations the closures are counted with one bit set per strongly connected
# component; above it, for BATCH declarations at a time, and no set per declaration is kept.
BITSET_LIMIT = 20000
BATCH = 4096
STATEMENT_CHARS = 4000
TOOL_MAIN = 5
CLUSTER_TARGET = 30

TOOL_RULE = ("chosen by MachineChecked: the theorems no declaration uses that rest on the most "
             "declarations")
RULES = {
    "accepted-clauses": "the proofs of the clauses of the formal claims whose status is accepted",
    "links": "the declarations the links file names",
    "tool": TOOL_RULE,
}
CLUSTER_RULE = ("from module names: directories first, then the words of a file name, cutting the "
                "largest cluster until there are about thirty")
CONFIGURED_RULE = "the module prefixes the configuration names, each with its label"


# -- the Lean facts ---------------------------------------------------------------------------

def extract(root: Path, work: Path | None = None, lake: str = "lake", log=None,
            refresh: bool = False, reuse_only: bool = False) -> dict:
    """Every constant of the built modules of the project at `root`, as the probe's `atlas`
    request returns it, with the complete statement of each declaration the index prints
    (`statements`, by name). The facts are those the build's index keeps (`work`, by default
    the project's own working directory); a module whose stored index is not current is indexed
    again, unless `reuse_only`. Raises ViewError when the project is not built, a module cannot
    be loaded or the request failed: a map with a library missing would show its declarations
    as unused."""
    from .simple import LeanFacts, StaleLean
    libs = lib_names(root)
    if not libs:
        raise ViewError("no Lean library found in the lakefile")
    built, unbuilt = built_modules(root, libs)
    if not built:
        raise ViewError("the Lean project is not built (run `lake build`)")
    work = work or root / work_dir_name(root) / "build"
    lean = LeanFacts(root, libs, built, unbuilt, work, lake, log or (lambda m: None),
                     reuse_only=reuse_only, refresh=refresh)
    try:
        with lean.store.lock(log):
            index, failed = lean.index(set())
    except StaleLean as e:
        raise ViewError(str(e)) from None
    return from_facts(lean, index, failed, root)


def from_facts(lean, index: list[dict], failed: dict[str, str], root: Path | None = None) -> dict:
    """The map's facts from a `LeanFacts` whose `index` has been read (`index`, `failed`, as it
    returned them), as `extract` returns them."""
    if failed:
        module, reason = sorted(failed.items())[0]
        raise ViewError(module_failed_detail(module, reason, root=root))
    recs, why = lean.atlas_records()
    if recs is None:
        raise ViewError(why)
    return {"records": recs, "constants": len(recs), "modules": sorted(lean.scope),
            "unbuilt": sorted(lean.unbuilt),
            "statements": {r["name"]: r["type"] for r in index if r.get("type") is not None},
            "cache": {"hit": lean.sessions == 0}}


# -- the graph and its measures ----------------------------------------------------------------

def components(n: int, uses: list[list[int]]) -> tuple[list[int], list[list[int]]]:
    """Strongly connected components (Tarjan's, iterative), each after everything it uses."""
    idx, low, on, comp = [-1] * n, [0] * n, [False] * n, [-1] * n
    stack: list[int] = []
    order: list[list[int]] = []
    counter = 0
    for s in range(n):
        if idx[s] != -1:
            continue
        work = [(s, 0)]
        while work:
            v, k = work.pop()
            if k == 0:
                idx[v] = low[v] = counter
                counter += 1
                stack.append(v)
                on[v] = True
            if k < len(uses[v]):
                work.append((v, k + 1))
                w = uses[v][k]
                if idx[w] == -1:
                    work.append((w, 0))
                elif on[w]:
                    low[v] = min(low[v], idx[w])
                continue
            for w in uses[v]:
                if on[w]:
                    low[v] = min(low[v], low[w])
            if low[v] == idx[v]:
                members = []
                while True:
                    w = stack.pop()
                    on[w] = False
                    comp[w] = len(order)
                    members.append(w)
                    if w == v:
                        break
                order.append(sorted(members))
    return comp, order


def closure_counts(n: int, comp: list[int], order: list[list[int]],
                   comp_uses: list[set[int]], batch: int) -> tuple[list[int], list[int]]:
    """For each declaration, how many declarations it rests on and how many rest on it, counted
    with bit sets over `batch` declarations at a time (one set per component and batch)."""
    k = len(order)
    comp_users: list[set[int]] = [set() for _ in range(k)]
    for c in range(k):
        for d in comp_uses[c]:
            comp_users[d].add(c)
    below = [0] * n
    above = [0] * n
    for start in range(0, n, batch):
        end = min(n, start + batch)
        own = [0] * k
        for v in range(start, end):
            own[comp[v]] |= 1 << (v - start)
        down = [0] * k   # the batch's declarations a component rests on, its own included
        for c in range(k):
            m = own[c]
            for d in comp_uses[c]:
                m |= down[d]
            down[c] = m
        up = [0] * k     # the batch's declarations that rest on a component, its own included
        for c in range(k - 1, -1, -1):
            m = own[c]
            for u in comp_users[c]:
                m |= up[u]
            up[c] = m
        for c in range(k):
            dn, un = down[c].bit_count(), up[c].bit_count()
            for v in order[c]:
                below[v] += dn
                above[v] += un
    return [b - 1 for b in below], [a - 1 for a in above]


def measure(n: int, uses: list[list[int]]) -> dict:
    """Depth, the closure counts and the components, with cycles condensed."""
    comp, order = components(n, uses)
    comp_uses = [set() for _ in order]
    for v in range(n):
        for w in uses[v]:
            if comp[w] != comp[v]:
                comp_uses[comp[v]].add(comp[w])
    height = [0] * len(order)
    for c in range(len(order)):
        height[c] = max((height[d] + 1 for d in comp_uses[c]), default=0)
    batch = n if n <= BITSET_LIMIT else BATCH
    below, above = closure_counts(n, comp, order, comp_uses, max(1, batch))
    return {"comp": comp, "depth": [height[comp[v]] for v in range(n)], "depends_on": below,
            "depended_on_by": above,
            "method": {"method": "bitsets"} if n <= BITSET_LIMIT
            else {"method": "batched", "batch": BATCH}}


def steps_from(n: int, uses: list[list[int]], sources: list[int]) -> list[int | None]:
    dist: list[int | None] = [None] * n
    queue = deque()
    for s in sources:
        if dist[s] is None:
            dist[s] = 0
            queue.append(s)
    while queue:
        v = queue.popleft()
        for w in uses[v]:
            if dist[w] is None:
                dist[w] = dist[v] + 1
                queue.append(w)
    return dist


def longest_chain(star: int | None, uses: list[list[int]], depth: list[int], comp: list[int],
                  name: list[str]) -> list[int]:
    if star is None:
        return []
    chain = [star]
    while True:
        nxt = [w for w in uses[chain[-1]] if comp[w] != comp[chain[-1]]]
        if not nxt:
            return chain
        chain.append(max(nxt, key=lambda w: (depth[w], name[w])))


# -- clusters ----------------------------------------------------------------------------------

WORD = re.compile(r"[A-Z]+[0-9]*(?![a-z])|[A-Z][a-z0-9]*|[a-z0-9]+")


def module_levels(module: str, strip: str | None) -> list[str]:
    """A module name as the levels a cluster may be cut at: its directories, then the words of
    its file name (`Ito.JumpFormulaClosure` gives `Ito`, `Jump`, `Formula`, `Closure`;
    `C12Mollify` gives `C12`, `Mollify`)."""
    parts = module.split(".")
    if strip and parts[0] == strip and len(parts) > 1:
        parts = parts[1:]
    return parts[:-1] + (WORD.findall(parts[-1]) or [parts[-1]])


def _cut(levels: list[list[str]], target: int, smallest: int) -> dict[tuple, list[int]]:
    """Start from the first level and keep cutting the largest cluster at its next level, until
    there are `target` and none holds more than a twelfth of the declarations (or there are a
    third as many again); what a cut leaves too small to stand stays with its parent."""
    n = len(levels)
    groups: dict[tuple, list[int]] = defaultdict(list)
    for i, w in enumerate(levels):
        groups[tuple(w[:1])].append(i)
    done: set[tuple] = set()
    while True:
        open_ = [k for k in groups if k not in done]
        if not open_ or len(groups) >= target * 4 // 3:
            break
        key = max(open_, key=lambda k: (len(groups[k]), k))
        if len(groups) >= target and len(groups[key]) * 12 <= n:
            break
        members = groups[key]
        if (key and key[-1] == "…") or len(members) < 2 * smallest:
            done.add(key)
            continue
        depth = len(key)
        parts: dict[tuple, list[int]] = defaultdict(list)
        for i in members:
            parts[tuple(levels[i][:depth + 1])].append(i)
        if len(parts) == 1:
            (only,) = parts
            if only == key:
                done.add(key)
            else:
                del groups[key]
                groups[only] = members
            continue
        big = {k: v for k, v in parts.items() if len(v) >= smallest and k != key}
        if not big:
            done.add(key)
            continue
        rest = [i for k, v in parts.items() if k not in big for i in v]
        del groups[key]
        groups.update(big)
        if rest:
            groups[key + ("…",)] = rest
            done.add(key + ("…",))
    return groups


def _label(key: tuple, members: list[int], levels: list[list[str]], dirs: list[int]) -> str:
    """Directories apart and the words the members' file names share joined (`Ito · JumpFormula`),
    `· other` for what a cut left of its parent."""
    rest = key[-1:] == ("…",)
    lv = list(key[:-1] if rest else key)
    if not rest:
        shared = []
        for level in zip(*(levels[i] for i in members)):
            if len(set(level)) != 1:
                break
            shared.append(level[0])
        lv = shared if len(shared) > len(lv) else lv
    d = min(min(dirs[i] for i in members), len(lv))
    head, tail = lv[:d], "".join(lv[d:])
    if tail and head and tail == head[-1]:
        tail += "…"
    label = " · ".join(head + ([tail] if tail else [])) or "(top level)"
    return label + (" · other" if rest else "")


def computed_clusters(modules: list[str], target: int = CLUSTER_TARGET):
    """A cluster for each declaration (by its module), with each cluster's label and module
    prefixes, from module names alone (`module_levels`, `_cut`). Deterministic."""
    firsts = {m.split(".")[0] for m in modules}
    strip = next(iter(firsts)) if len(firsts) == 1 else None
    levels = [module_levels(m, strip) for m in modules]
    dirs = [len(m.split(".")) - 1 - (1 if strip and len(m.split(".")) > 1 else 0)
            for m in modules]
    smallest = max(12, len(modules) // 140)
    groups = _cut(levels, target, smallest)
    keys = sorted(groups, key=lambda k: (-len(groups[k]), k))
    cluster = [0] * len(modules)
    out = []
    for c, key in enumerate(keys):
        for i in groups[key]:
            cluster[i] = c
        mods = sorted({modules[i] for i in groups[key]})
        out.append({"label": _label(key, groups[key], levels, dirs), "prefixes": mods})
    return cluster, out


def configured_clusters(modules: list[str], spec: list[dict]):
    """The clusters a configuration names (`[[atlas.clusters]]`: a `label` and `prefixes`):
    each declaration in the cluster of the longest prefix of its module; the modules no prefix
    covers make a cluster of their own and are reported."""
    out = [{"label": s["label"], "prefixes": list(s["prefixes"])} for s in spec]
    rest = len(out)
    cluster, unmatched = [], set()
    for m in modules:
        best = None
        for c, s in enumerate(spec):
            for p in s["prefixes"]:
                if (m == p or m.startswith(p + ".")) and (best is None or len(p) > best[1]):
                    best = (c, len(p))
        if best is None:
            unmatched.add(m)
            cluster.append(rest)
        else:
            cluster.append(best[0])
    if unmatched:
        out.append({"label": "modules no cluster names", "prefixes": sorted(unmatched)})
    return cluster, out, sorted(unmatched)


def read_cluster_config(raw) -> list[dict] | None:
    """`[[atlas.clusters]]` of a configuration, checked: each a `label` and a list of module
    `prefixes`. None when there are none."""
    from .config import ConfigError
    if raw is None:
        return None
    if not isinstance(raw, list) or not raw:
        raise ConfigError("[[atlas.clusters]] is a list of tables with a label and prefixes")
    out = []
    for s in raw:
        if not (isinstance(s, dict) and isinstance(s.get("label"), str) and s["label"].strip()
                and isinstance(s.get("prefixes"), list) and s["prefixes"]
                and all(isinstance(p, str) and p.strip() for p in s["prefixes"])):
            raise ConfigError("each [[atlas.clusters]] has a `label` and a non-empty list of "
                              "module `prefixes`")
        out.append({"label": s["label"].strip(), "prefixes": [p.strip() for p in s["prefixes"]]})
    return out


# -- positions ---------------------------------------------------------------------------------

ROOT_STEP, CHAIN_STEP, BRANCH_STEP, BRANCH_GROW, CONE_MAX = 0.62, 0.5, 0.7, 0.42, 2.1
SPREAD, GRAVITY_X, GRAVITY_Y = 0.98, 0.006, 0.011
STEPS = 600


# The layout uses only + - * / and square roots, which IEEE 754 rounds correctly on every
# machine, so that the same project gives bit for bit the same positions everywhere; directions
# and lengths come from the functions below, not from the platform's mathematical library.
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


def _ln1p(x: float) -> float:
    """log(1 + x) for x >= 0: twenty square roots, then a short series."""
    y = 1.0 + x
    for _ in range(20):
        y = math.sqrt(y)
    t = y - 1.0
    return 1048576.0 * t * (1.0 - t * (0.5 - t * (1.0 / 3.0 - t / 4.0)))


def _norm(dx: float, dy: float) -> float:
    return math.sqrt(dx * dx + dy * dy)


def unit(name: str, salt: str = "") -> float:
    """A number in [0, 1) fixed by a name: the layout's only randomness."""
    h = hashlib.sha256((salt + "\0" + name).encode()).digest()
    return int.from_bytes(h[:6], "big") / 2 ** 48


def layout(n: int, names: list[str], uses: list[list[int]], users: list[list[int]],
           cluster: list[int], n_clusters: int, depth: list[int]):
    """Each cluster is a burst. A declaration hangs from the declaration of its own cluster that
    uses it most immediately (the shallowest user deeper than it); those nothing in the cluster
    uses fill a disc around its centre, single declarations in the core and large trees at the
    rim, each at a place in its ring and an angle its name fixes; what a tree's root rests on
    fans outwards from it,
    an only child continuing the line. Cluster centres come from a small force simulation over
    the clusters (those that use one another attract, discs repel). Returns the positions, each
    declaration's tree link, and each cluster's centre and radius."""
    parent = [-1] * n
    for v in range(n):
        same = [u for u in users[v] if cluster[u] == cluster[v] and depth[u] > depth[v]]
        if same:
            parent[v] = min(same, key=lambda u: (depth[u], len(users[u]), names[u]))
    children: list[list[int]] = [[] for _ in range(n)]
    for v, p in enumerate(parent):
        if p != -1:
            children[p].append(v)
    size = [1] * n
    for v in sorted(range(n), key=lambda v: (depth[v], names[v])):
        if parent[v] != -1:
            size[parent[v]] += size[v]
    x, y = [0.0] * n, [0.0] * n
    members: list[list[int]] = [[] for _ in range(n_clusters)]
    for v in range(n):
        members[cluster[v]].append(v)
    for c in range(n_clusters):
        # The roots fill a disc: a ring for each size of tree (by powers of two), single
        # declarations in the core and large trees at the rim. Within its ring a root's place
        # and its angle are fixed by its name, so that one root more moves the others little.
        bands: dict[int, list[int]] = defaultdict(list)
        for v in members[c]:
            if parent[v] == -1:
                bands[size[v].bit_length()].append(v)
        stack, inner = [], 0
        for b in sorted(bands):
            # A ring's room is its count rounded up to a multiple of four.
            room = -(-len(bands[b]) // 4) * 4
            for r in sorted(bands[b], key=lambda v: names[v]):
                rad = ROOT_STEP * math.sqrt(inner + 0.35 + unit(names[r], "ring") * room)
                ang = TAU * unit(names[r], "root")
                co, si = _cos_sin(ang)
                x[r], y[r] = rad * co, rad * si
                stack.append((r, ang))
            inner += room
        while stack:
            p, direction = stack.pop()
            kids = sorted(children[p], key=lambda v: (-size[v], names[v]))
            k = len(kids)
            if not k:
                continue
            cone = 0.0 if k == 1 else min(CONE_MAX, 0.45 + 0.3 * math.sqrt(k))
            slots = sorted(range(k), key=lambda s: (abs(s - (k - 1) / 2), s))
            for rank, v in enumerate(kids):
                s = slots[rank]
                off = 0.0 if k == 1 else cone * (s / (k - 1) - 0.5)
                wobble = (unit(names[v], "angle") - 0.5) * (0.5 if k == 1 else 0.5 * cone / k)
                a = direction + off + wobble
                reach = CHAIN_STEP if k == 1 else BRANCH_STEP + BRANCH_GROW * _ln1p(size[v])
                length = reach * (0.75 + 0.5 * unit(names[v], "len"))
                co, si = _cos_sin(a)
                x[v] = x[p] + length * co
                y[v] = y[p] + length * si
                stack.append((v, a))
    radius = []
    for c in range(n_clusters):
        rs = sorted(_norm(x[v], y[v]) for v in members[c]) or [1.0]
        # Rounded up to a quarter, so that a small change in a cluster moves no centre.
        radius.append(max(1.5, math.ceil(rs[int(0.8 * (len(rs) - 1))] * 4) / 4))
    weight: Counter = Counter()
    for v in range(n):
        for w in uses[v]:
            if cluster[v] != cluster[w]:
                weight[tuple(sorted((cluster[v], cluster[w])))] += 1
    # The pull between two clusters grows with the uses between them in powers of two.
    weight = Counter({k: 1 << (w.bit_length() - 1) for k, w in weight.items()})
    golden = TAU / 2.0 * (3.0 - math.sqrt(5.0))
    scale = sum(radius) / max(1, n_clusters)
    turn = [_cos_sin(c * golden) for c in range(n_clusters)]
    cx = [1.9 * scale * math.sqrt(c) * turn[c][0] for c in range(n_clusters)]
    cy = [1.9 * scale * math.sqrt(c) * turn[c][1] for c in range(n_clusters)]
    top = max(weight.values(), default=1)
    pairs = sorted(weight.items())
    for step in range(STEPS):
        cool = 1 - step / STEPS
        fx, fy = [0.0] * n_clusters, [0.0] * n_clusters
        for (a, b), wt in pairs:
            dx, dy = cx[b] - cx[a], cy[b] - cy[a]
            d = _norm(dx, dy) or 1e-9
            pull = 0.02 * math.sqrt(wt / top) * max(0.0, d - (radius[a] + radius[b]))
            fx[a] += pull * dx / d
            fy[a] += pull * dy / d
            fx[b] -= pull * dx / d
            fy[b] -= pull * dy / d
        for a in range(n_clusters):
            fx[a] -= GRAVITY_X * cx[a]
            fy[a] -= GRAVITY_Y * cy[a]
            for b in range(a + 1, n_clusters):
                dx, dy = cx[b] - cx[a], cy[b] - cy[a]
                d = _norm(dx, dy) or 1e-9
                gap = SPREAD * (radius[a] + radius[b]) - d
                if gap > 0:
                    push = 0.5 * gap
                    fx[a] -= push * dx / d
                    fy[a] -= push * dy / d
                    fx[b] += push * dx / d
                    fy[b] += push * dy / d
        for c in range(n_clusters):
            cx[c] += fx[c] * (0.35 + 0.65 * cool)
            cy[c] += fy[c] * (0.35 + 0.65 * cool)
    for v in range(n):
        x[v] += cx[cluster[v]]
        y[v] += cy[cluster[v]]
    return x, y, parent, cx, cy, radius


# -- the document ------------------------------------------------------------------------------

KIND_CODES = {"theorem": "theorem", "def": "def", "inductive": "inductive", "opaque": "opaque",
              "axiom": "axiom", "quot": "def"}


def kind_code(r: dict) -> str:
    detail = r.get("detail")
    if detail in ("structure", "class", "instance", "abbrev"):
        return detail
    return KIND_CODES.get(r.get("kind"), "def")


def csr(lists: list[list[int]]) -> tuple[list[int], list[int]]:
    offsets, targets = [0], []
    for ls in lists:
        targets.extend(ls)
        offsets.append(len(targets))
    return offsets, targets


def cut_statement(text: str | None) -> tuple[str | None, int]:
    """A statement as `inspect`'s dependency records keep it: the first 4,000 characters, the
    cut marked with ` …`."""
    if text is None:
        return None, 0
    if len(text) > STATEMENT_CHARS:
        return text[:STATEMENT_CHARS] + " …", 1
    return text, 0


class Graph:
    """The folded graph of the map's records, with its measures: what a document is computed
    from, and what the main results can be changed on without asking Lean again."""

    def __init__(self, records: list[dict]):
        f = fold(records)
        self.fold = f
        self.n = n = len(f.names)
        self.uses = [sorted(f.statement[i] | f.value[i]) for i in range(n)]
        self.users: list[list[int]] = [[] for _ in range(n)]
        for i, us in enumerate(self.uses):
            for j in us:
                self.users[j].append(i)
        self.measures = measure(n, self.uses)
        self.by_name: dict[str, list[int]] = defaultdict(list)
        for i in range(n):
            self.by_name[f.names[i]].append(i)
            if f.shown[i] != f.names[i]:
                self.by_name[f.shown[i]].append(i)

    def find(self, name: str, module: str | None = None) -> int | None:
        """The declaration a main result or a claim names: by name (a generated constant stands
        for its owner), in `module` when given; None when the map has none, or several."""
        cands = list(self.by_name.get(name, []))
        if not cands and name in self.fold.owner and self.fold.owner[name] is not None:
            cands = [self.fold.owner[name]]
        if module:
            cands = [i for i in cands if self.fold.records[i].get("module") == module]
        cands = sorted(set(cands))
        return cands[0] if len(cands) == 1 else None

    def tool_main(self) -> list[int]:
        rs = self.fold.records
        tops = [i for i in range(self.n) if not self.users[i] and rs[i].get("kind") == "theorem"]
        below = self.measures["depends_on"]
        return sorted(tops, key=lambda i: (-below[i], self.fold.shown[i]))[:TOOL_MAIN]


def main_results(g: Graph, choices: list[dict]) -> dict:
    """The main results the map measures from: the first of `choices` that is usable. Each
    choice is a basis (`saved`, `accepted-clauses`, `links`) with its entries (`names`: each
    `{name, module, claims}`) and what says who chose them; a saved selection is used even when
    the build lacks its declarations (they are `left_out`, as its `problems` report them); a
    fallback is used when it names a declaration of the map; else the tool chooses."""
    for ch in choices:
        found, left, claims_of = [], [], []
        for e in ch.get("names", []):
            i = g.find(e["name"], e.get("module"))
            if i is None:
                left.append(e["name"])
            elif i not in found:
                found.append(i)
                claims_of.append(list(e.get("claims") or []))
            else:
                k = found.index(i)
                claims_of[k] = sorted(set(claims_of[k]) | set(e.get("claims") or []))
        if ch["basis"] == "saved" or found:
            out = {"basis": ch["basis"], "rule": RULES.get(ch["basis"])}
            for k in ("workspace", "reviewer", "by", "at", "pins", "selected"):
                if ch.get(k) is not None:
                    out[k] = ch[k]
            out.update(problems=ch.get("problems") or [], note=ch.get("note"),
                       declarations=found, claims_of=claims_of, left_out=sorted(set(left)),
                       star=found[0] if found else None)
            return out
    found = g.tool_main()
    return {"basis": "tool", "rule": TOOL_RULE, "problems": [],
            "note": next((c.get("note") for c in choices if c.get("note")), None),
            "declarations": found, "claims_of": [[] for _ in found], "left_out": [],
            "star": found[0] if found else None}


def document(records: list[dict], *, release: str | None, project: dict, tool: dict,
             lean: dict | None = None, statements: dict[str, str] | None = None,
             main: list[dict] | None = None, claims: list[dict] | None = None,
             clusters: list[dict] | None = None, constants: int | None = None,
             graph: Graph | None = None) -> tuple[dict, dict]:
    """The atlas document and its text document (`docs/DATA_MODEL.md`) of the map's `records`:
    `statements` the complete statements by name, `main` the choices of main results
    (`main_results`), `claims` each claim's declarations (`{id, declarations: [[name, role]]}`),
    `clusters` the configured ones, if any. Deterministic: the same records give the same
    document."""
    g = graph or Graph(records)
    f, n, uses, users = g.fold, g.n, g.uses, g.users
    meas = g.measures
    names = f.shown
    rs = f.records
    mods = sorted({r.get("module") or "" for r in rs})
    mod_ix = {m: i for i, m in enumerate(mods)}
    decl_mods = [r.get("module") or "" for r in rs]
    if clusters:
        cluster, cl_list, unmatched = configured_clusters(decl_mods, clusters)
        source, rule = "configured", CONFIGURED_RULE
    else:
        cluster, cl_list = computed_clusters(decl_mods)
        unmatched, source, rule = [], "modules", CLUSTER_RULE
    mr = main_results(g, main or [])
    steps = steps_from(n, uses, mr["declarations"])
    chain = longest_chain(mr["star"], uses, meas["depth"], meas["comp"], names)
    x, y, tree, cx, cy, radius = layout(n, names, uses, users, cluster, len(cl_list),
                                        meas["depth"])
    sizes, used_in = Counter(cluster), Counter(c for c, s in zip(cluster, steps) if s is not None)
    kinds = sorted({kind_code(r) for r in rs})
    kind_ix = {k: i for i, k in enumerate(kinds)}
    stmt_flags = [[1 if j in f.statement[i] else 0 for j in uses[i]] for i in range(n)]
    uo, ut = csr(uses)
    bo, bt = csr([sorted(u) for u in users])
    used = sum(1 for s in steps if s is not None)
    doc_claims = []
    for c in claims or []:
        decls = []
        for name, role in c.get("declarations", []):
            i = g.find(name)
            if i is not None and [i, role] not in decls:
                decls.append([i, role])
        if decls:
            doc_claims.append({"id": c["id"], "declarations": decls})
    doc = {
        "schema": SCHEMA, "form": "single", "release": release, "project": project,
        "tool": tool, "lean": {"version": (lean or {}).get("version"), "text": True},
        "text": "data/atlas-text.json", "layout": {"version": LAYOUT_VERSION},
        "closures": meas["method"],
        "counts": {"constants": constants if constants is not None else len(records),
                   "generated": len(records) - n, "declarations": n,
                   "dependencies": len(ut), "statement_dependencies": sum(map(sum, stmt_flags)),
                   "used": used, "unused": n - used,
                   "max_depth": max(meas["depth"], default=0),
                   "max_steps": max((s for s in steps if s is not None), default=0)},
        "main_results": mr, "chain": chain, "kinds": kinds, "modules": mods,
        "clusters": {"source": source, "rule": rule, "unmatched_modules": unmatched,
                     "list": [{"label": cl["label"], "size": sizes[c], "used": used_in[c],
                               "x": round(cx[c], 2), "y": round(cy[c], 2),
                               "r": round(radius[c], 2), "prefixes": cl["prefixes"]}
                              for c, cl in enumerate(cl_list)]},
        "declarations": {
            "name": names,
            "private": [0 if s == nm else 1 for s, nm in zip(names, f.names)],
            "kind": [kind_ix[kind_code(r)] for r in rs],
            "module": [mod_ix[r.get("module") or ""] for r in rs],
            "line": [(r.get("range") or {}).get("line") for r in rs],
            "end_line": [(r.get("range") or {}).get("end_line") for r in rs],
            "cluster": cluster, "x": [round(v, 2) for v in x], "y": [round(v, 2) for v in y],
            "tree": tree, "depth": meas["depth"], "steps": steps,
            "depends_on": meas["depends_on"], "depended_on_by": meas["depended_on_by"],
            "external": [int(r.get("statement_external") or 0)
                         + int(r.get("value_external") or 0) for r in rs],
            "folded": f.folded, "sorry": [1 if r.get("sorry") else 0 for r in rs]},
        "edges": {"uses": {"offsets": uo, "targets": ut, "statement": [b for fl in stmt_flags for b in fl]},
                  "used_by": {"offsets": bo, "targets": bt}},
        "claims": doc_claims,
    }
    statements = statements or {}
    cut = [cut_statement(statements.get(nm)) for nm in f.names]
    text = {"schema": TEXT_SCHEMA, "form": "single", "release": release,
            "statement": [c[0] for c in cut], "statement_cut": [c[1] for c in cut],
            "doc": [r.get("doc") for r in rs]}
    return doc, text



# -- the site data -----------------------------------------------------------------------------

ACCEPTED = "formal.accepted"
CLAUSE_ROLES = ("spec", "accept", "refute", "witness")


def claim_declarations(chunk: dict) -> list[list[str]]:
    """The declarations a claim names, each with the field that names it: a zero-configuration
    link (`link`), a clause's proposition, proof, refutation or witness, a proof from other
    propositions (`accept_from`), a definition (`def`), a regime's witness."""
    out: list[list[str]] = []

    def add(name, role):
        if name and [name, role] not in out:
            out.append([name, role])

    for l in chunk.get("links") or []:
        add(l.get("name"), "link")
    for cl in chunk.get("clauses") or []:
        for role in CLAUSE_ROLES:
            add(cl.get(role), role)
        add((cl.get("accept_from") or {}).get("theorem"), "accept_from")
        for d in cl.get("defs") or []:
            add(d, "def")
        for r in cl.get("regimes") or []:
            add(r.get("witness"), "witness")
    return out


def main_choices(data: Path, index: dict, chunks: dict[str, dict], work_dir: Path | None,
                 root: Path | None) -> list[dict]:
    """The choices of main results for a build's map, in order: those an auditor saved in a
    workspace of `work_dir`, then the proofs of the accepted formal claims' clauses (a full
    assessment) or the declarations the links name (zero configuration)."""
    from . import workspace as wsp
    from .impact import root_names
    from .targets import Snapshot
    by_id = {c["id"]: c for c in chunks.values() if isinstance(c, dict) and c.get("id")}
    out: list[dict] = []
    note = None
    if work_dir is not None:
        try:
            found = wsp.main_result_selections(work_dir)
        except wsp.WorkspaceError:
            found = []
        if len(found) == 1:
            (sel,) = found
            names = []
            for e in sel.get("selected") or []:
                if e.get("claim"):
                    names += [{"name": n, "claims": [e["claim"]]}
                              for n in root_names(by_id.get(e["claim"]) or {})]
                else:
                    names.append({"name": e["decl"], "module": e.get("module"), "claims": []})
            out.append({"basis": "saved", "names": names,
                        "problems": wsp.main_results_problems(sel, Snapshot(data), root),
                        **{k: sel.get(k) for k in ("workspace", "reviewer", "by", "at", "pins",
                                                   "selected")}})
            was = (sel.get("pins") or {}).get("commit")
            now = (index.get("project") or {}).get("commit")
            if was and now and was != now:
                out[-1]["note"] = (f"saved against project commit {was[:7]}; this build is of "
                                   f"commit {now[:7]}")
        elif found:
            note = ("several workspaces save main results ("
                    + ", ".join(f"{s['workspace']} by {s.get('by')}" for s in found)
                    + "); the map uses none of them")
    claims = index.get("claims") or []
    if index.get("mode") == "simple":
        names = [{"name": n, "claims": [c["id"]]} for c in claims
                 for n, role in claim_declarations(by_id.get(c["id"]) or {}) if role == "link"]
        out.append({"basis": "links", "names": names, "note": note})
    else:
        names = [{"name": n, "claims": [c["id"]]} for c in claims
                 if c.get("status_code") == ACCEPTED
                 for n, role in claim_declarations(by_id.get(c["id"]) or {})
                 if role in ("accept", "accept_from")]
        out.append({"basis": "accepted-clauses", "names": names, "note": note})
    return out


def write_site(data: Path, index: dict, chunks: dict[str, dict], facts: dict | None,
               work_dir: Path | None = None, root: Path | None = None,
               clusters: list[dict] | None = None, given: dict | None = None) -> None:
    """Write the map of the build into its site data `data` (`atlas.json`, `atlas-text.json`)
    and name it in `index.json` (`atlas`), or, when `facts` says why there is none
    (`unavailable`), say so there (`atlas_unavailable`). `index` is the index as written and
    `given` the caller's copy; both get the key. Nothing is written when `facts` is None."""
    from .schemas import validate
    from .util import write_json
    if facts is None:
        return
    keys: dict = {}
    if facts.get("unavailable"):
        keys["atlas_unavailable"] = facts["unavailable"]
    else:
        from .deps import _tool_version
        proj = index.get("project") or {}
        claims = [{"id": c["id"], "declarations": claim_declarations(c)}
                  for c in sorted(chunks.values(), key=lambda c: c.get("id") or "")
                  if isinstance(c, dict) and c.get("id")]
        order = {c["id"]: i for i, c in enumerate(index.get("claims") or [])}
        claims.sort(key=lambda c: order.get(c["id"], len(order)))
        doc, text = document(
            facts["records"], release=index.get("release"),
            project={"name": proj.get("name"), "commit": proj.get("commit"),
                     "dirty": proj.get("dirty"), "repository": proj.get("repository")},
            tool={"name": "machinechecked", "version": _tool_version()},
            lean={"version": (index.get("lean") or {}).get("lean")},
            statements=facts.get("statements"), main=main_choices(data, index, chunks, work_dir,
                                                                  root),
            claims=claims, clusters=clusters, constants=facts.get("constants"))
        validate(doc, "atlas")
        validate(text, "atlas-text")
        write_json(data / "atlas.json", doc, indent=None)
        write_json(data / "atlas-text.json", text, indent=None)
        keys["atlas"] = "data/atlas.json"
    index.update(keys)
    if given is not None:
        given.update(keys)
    validate(index, "manifest-index")
    write_json(data / "index.json", index, indent=None)


def site_facts(root: Path | None, work: Path, lake: str = "lake", log=None,
               reuse_only: bool = True) -> dict:
    """The map's facts for a build's site, from the facts store the build's index wrote
    (`work`), or why there are none (`{unavailable}`), in a plain sentence. Never raises: the
    map is a display, and a build never fails for want of one."""
    if root is None:
        return {"unavailable": "the build has no Lean project"}
    try:
        return extract(root, work, lake, log, reuse_only=reuse_only)
    except ViewError as e:
        first = str(e).strip().splitlines()[0] if str(e).strip() else "the Lean facts are missing"
        return {"unavailable": f"The map was not computed: {first}"}


# -- the measures for agents (`inspect --all`) -------------------------------------------------

MEASURES_SCHEMA = "machinechecked/atlas-measures@1"
MEASURES_NOTE = ("An edge means that Lean's term for one declaration mentions the other; it does "
                 "not show that a declaration states what the paper states. Steps and 'used by "
                 "no main result' are relative to the main results named here. 'Depended on by' "
                 "is what a change could affect, not what would break.")
TOP = {"depended-on": "depended_on_by", "depends-on": "depends_on", "depth": "depth"}
TOP_WORDS = {"depended-on": "declarations most others rest on",
             "depends-on": "declarations that rest on the most others",
             "depth": "deepest declarations"}


class AtlasMissing(RuntimeError):
    """The build has no map: why, in a sentence."""


def _walk(start: int, offsets: list[int], targets: list[int]) -> list[int]:
    seen, stack = {start}, [start]
    while stack:
        v = stack.pop()
        for w in targets[offsets[v]:offsets[v + 1]]:
            if w not in seen:
                seen.add(w)
                stack.append(w)
    seen.discard(start)
    return sorted(seen)


def measures(data: Path, name: str | None = None, unused: bool = False, top: str | None = None,
             limit: int = 10, chain: bool = False) -> dict:
    """The map of the build whose site data is `data`, for agents: one row per declaration with
    its measures and the claims that name it (with the status the claim's page shows, from
    `index.json`), narrowed to what no main result uses (`unused`), the `limit` declarations
    with the most of a measure (`top`, a key of TOP), or the longest chain (`chain`); with
    `name`, that declaration's row with what it uses and what uses it, everything it depends on,
    everything that depends on it, and the claims whose declarations are among those. Reads the
    site data only. Raises AtlasMissing when the build wrote no map."""
    from .util import read_json
    try:
        index = read_json(data / "index.json")
    except (OSError, ValueError):
        raise AtlasMissing("no build here: run `machinechecked build` first") from None
    if not index.get("atlas"):
        raise AtlasMissing(index.get("atlas_unavailable") or
                           "the last build wrote no map: run `machinechecked build` again")
    doc = read_json(data / Path(index["atlas"]).relative_to("data"))
    d = doc["declarations"]
    names = d["name"]
    n = len(names)
    eu, eb = doc["edges"]["uses"], doc["edges"]["used_by"]
    clusters = [c["label"] for c in doc["clusters"]["list"]]
    rows_of = {c["id"]: c for c in index.get("claims") or []}
    claims_of: dict[int, list[dict]] = defaultdict(list)
    for c in doc.get("claims") or []:
        row = rows_of.get(c["id"], {})
        for i, role in c["declarations"]:
            claims_of[i].append({"id": c["id"], "number": row.get("number"), "role": role,
                                 "status": row.get("status"),
                                 "status_code": row.get("status_code")})

    def row(i: int) -> dict:
        return {"name": names[i], "kind": doc["kinds"][d["kind"][i]],
                "module": doc["modules"][d["module"][i]], "line": d["line"][i],
                "cluster": clusters[d["cluster"][i]] if clusters else None,
                "uses": eu["offsets"][i + 1] - eu["offsets"][i],
                "used_by": eb["offsets"][i + 1] - eb["offsets"][i],
                "depth": d["depth"][i], "steps": d["steps"][i],
                "depends_on": d["depends_on"][i], "depended_on_by": d["depended_on_by"][i],
                "claims": claims_of.get(i, [])}

    mr = doc["main_results"]
    out = {"schema": MEASURES_SCHEMA, "ok": True, "release": doc["release"],
           "project": doc["project"],
           "main_results": {**{k: mr[k] for k in ("basis", "rule", "workspace", "by", "at",
                                                   "note", "left_out") if mr.get(k) is not None},
                            "names": [names[i] for i in mr["declarations"]]},
           "counts": doc["counts"], "note": MEASURES_NOTE}
    if name is not None:
        hits = [i for i in range(n) if names[i] == name]
        if len(hits) != 1:
            return {**out, "ok": False, "status": "ambiguous" if hits else "not found",
                    "name": name}
        (i,) = hits
        below = _walk(i, eu["offsets"], eu["targets"])
        above = _walk(i, eb["offsets"], eb["targets"])
        reached = sorted({c["id"]: c for j in [i, *above] for c in claims_of.get(j, [])}.values(),
                         key=lambda c: c["id"])
        out["declaration"] = {
            **row(i),
            "uses_names": [names[j] for j in eu["targets"][eu["offsets"][i]:eu["offsets"][i + 1]]],
            "used_by_names": [names[j] for j in eb["targets"][eb["offsets"][i]:eb["offsets"][i + 1]]],
            "depends_on_names": [names[j] for j in below],
            "depended_on_by_names": [names[j] for j in above],
            "claims_reached": [{k: c[k] for k in ("id", "number", "status", "status_code")}
                               for c in reached]}
        return out
    if chain:
        out["chain"] = [row(i) for i in doc["chain"]]
        return out
    ixs = list(range(n))
    if unused:
        ixs = [i for i in ixs if d["steps"][i] is None]
        out["selection"] = "used by no main result"
    if top:
        key = TOP[top]
        ixs = sorted(ixs, key=lambda i: (-d[key][i], names[i]))[:max(0, limit)]
        out["selection"] = f"the {limit} {TOP_WORDS[top]}" + (
            " among those used by no main result" if unused else "")
    out["declarations"] = [row(i) for i in ixs]
    return out


def measures_text(doc: dict) -> str:
    """`inspect --all` for a person."""
    if not doc.get("ok"):
        return f"{doc.get('name')}: {doc.get('status')}"
    mr = doc["main_results"]
    who = f"saved by {mr['by']}" if mr.get("basis") == "saved" and mr.get("by") else \
        mr.get("rule") or mr.get("basis")
    lines = [f"map of {doc['project'].get('name')} (release {doc['release']}): "
             f"{doc['counts']['declarations']} declarations, {doc['counts']['dependencies']} uses",
             f"main results ({who}): " + (", ".join(mr["names"]) or "none")]

    def line(r):
        steps = "–" if r["steps"] is None else r["steps"]
        claims = "; ".join(f"{c['number'] or c['id']} {c['role']}: {c['status']}"
                           for c in r["claims"])
        return (f"  {r['name']}  ({r['kind']}, {r['cluster']})  depth {r['depth']}, steps {steps}, "
                f"rests on {r['depends_on']}, rested on by {r['depended_on_by']}"
                + (f"  [{claims}]" if claims else ""))

    if "declaration" in doc:
        r = doc["declaration"]
        lines.append(line(r))
        lines.append(f"  everything that depends on it ({len(r['depended_on_by_names'])}): "
                     + (", ".join(r["depended_on_by_names"]) or "nothing"))
        lines.append(f"  claims reached ({len(r['claims_reached'])}): "
                     + (", ".join(f"{c['number'] or c['id']} ({c['status']})"
                                  for c in r["claims_reached"]) or "none"))
    elif "chain" in doc:
        lines.append(f"longest chain ({len(doc['chain'])}):")
        lines += [line(r) for r in doc["chain"]]
    else:
        if doc.get("selection"):
            lines.append(f"{doc['selection']} ({len(doc['declarations'])}):")
        lines += [line(r) for r in doc["declarations"]]
    lines.append(doc["note"])
    return "\n".join(lines)
