"""Synthetic data in the shape the reference map tool's `atlas.py` writes (`atlas-data.json`),
for tests that need a map without running Lean: from records of declarations, each with its
name, module, kind, source line and the declarations it uses. The positions and measures are
simple stand-ins; the tests that read real data run the copied tool (`test_atlas_reference.py`).
"""

from __future__ import annotations


def rec(name, module, line, uses=(), kind="theorem", statement=()):
    return {"name": name, "module": module, "line": line, "kind": kind, "uses": list(uses),
            "statement": list(statement)}


def reference_data(records: list[dict], headline: list[int] | None = None) -> dict:
    n = len(records)
    names = [r["name"] for r in records]
    ix = {nm: i for i, nm in enumerate(names)}
    uses = [sorted({ix[u] for u in r["uses"] if u in ix}) for r in records]
    st = [sorted({ix[u] for u in r.get("statement") or [] if u in ix}) for r in records]
    users = [[] for _ in range(n)]
    for i, us in enumerate(uses):
        for j in us:
            users[j].append(i)

    def reach(i, edges):
        seen, stack = {i}, [i]
        while stack:
            for w in edges[stack.pop()]:
                if w not in seen:
                    seen.add(w)
                    stack.append(w)
        return len(seen) - 1

    height = [0] * n
    for i in sorted(range(n), key=lambda i: reach(i, uses)):
        height[i] = max([height[j] + 1 for j in uses[i]], default=0)
    heads = headline if headline is not None else \
        [i for i in range(n) if not users[i] and records[i]["kind"] == "theorem"][:1]
    dist = [-1] * n
    frontier = list(heads)
    for h in heads:
        dist[h] = 0
    while frontier:
        nxt = []
        for v in frontier:
            for w in uses[v]:
                if dist[w] == -1:
                    dist[w] = dist[v] + 1
                    nxt.append(w)
        frontier = nxt
    modules = sorted({r["module"] for r in records})
    tops = sorted({m.split(".")[0] if "." not in m else ".".join(m.split(".")[:2])
                   for m in modules})
    cluster = [tops.index(r["module"].split(".")[0] if "." not in r["module"]
                          else ".".join(r["module"].split(".")[:2])) for r in records]
    kinds = sorted({r["kind"] for r in records})
    return {
        "schema": "atlas-prototype@1", "title": "Synthetic", "project": "P", "roots": ["P"],
        "neighbours": [], "outside": {"roots": [], "names": [], "of": [], "uses": []},
        "repo": {"url": "", "sha": ""},
        "counts": {"declarations": n, "dependencies": sum(map(len, uses)), "constants": n + 3,
                   "used": sum(d != -1 for d in dist), "unused": sum(d == -1 for d in dist),
                   "max_height": max(height, default=0), "max_dist": max(dist, default=0)},
        "headline": heads, "star": heads[0] if heads else None,
        "chain": heads[:1], "kinds": kinds, "modules": modules,
        "sources": [m.replace(".", "/") + ".lean" for m in modules],
        "clusters": [{"label": t, "size": cluster.count(c),
                      "used": sum(1 for i in range(n) if cluster[i] == c and dist[i] != -1),
                      "lx": 10.0 * c, "ly": 0.0, "lx2": 20.0 * c, "ly2": 0.0, "r": 3.0}
                     for c, t in enumerate(tops)],
        "palette": {"light": ["#000000"] * len(tops), "dark": ["#ffffff"] * len(tops)},
        "name": names, "private": [0] * n, "kind": [kinds.index(r["kind"]) for r in records],
        "module": [modules.index(r["module"]) for r in records],
        "line": [r["line"] for r in records], "end": [r["line"] for r in records],
        "cluster": cluster,
        "x": [10.0 * cluster[i] + 0.1 * i for i in range(n)], "y": [0.1 * i for i in range(n)],
        "x2": [20.0 * cluster[i] + 0.1 * i for i in range(n)], "y2": [0.1 * i for i in range(n)],
        "height": height, "dist": dist, "needs": [reach(i, uses) for i in range(n)],
        "breaks": [reach(i, users) for i in range(n)], "external": [2] * n, "sorry": [],
        "tree": [uses[i][0] if uses[i] else -1 for i in range(n)], "uses": uses,
        "statement_uses": st, "sig": [f"{nm} : P" for nm in names], "doc": [""] * n}
