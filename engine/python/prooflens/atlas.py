"""The map of a formalisation: every declaration of the project's libraries and what it uses.

The probe's `atlas` request returns one record for every constant declared in the project's
libraries (`atlas-decl`): its kind, module and source lines, whether a reader knows it by name,
its docstring, the project constants its statement and its value mention, and how many other
constants each mentions; with `statements`, also each user-facing constant's statement as Lean
prints it. This module asks for it, one Lean session per library as every probe request is, and
keeps the answer in the facts store until a Lean input or a built module changes.

An edge of the map says that Lean's term for one declaration mentions another. It does not say
that a declaration states what a paper states: that takes a reviewer. The map is a display: it
changes no status, and no status is computed from it.
"""

from __future__ import annotations

from pathlib import Path

from .config import work_dir_name
from .facts import graphs
from .probe import lib_names
from .simple import ViewError, built_modules, module_failed_detail, probe_modules

KIND = "atlas"


def _own_records(recs: list[dict], sessions: dict[str, list[str]]) -> list[dict]:
    """The `atlas-decl` records of each session's own modules. A session of one library also
    sees the constants of the libraries it imports; those are reported by their own library's
    session, so each constant is kept once, from the session of its library."""
    own = {label: set(ms) for label, ms in sessions.items()}
    return [r for r in recs if r.get("record") == "atlas-decl"
            and r.get("module") in own.get(r.get("probe_group"), ())]


def _summaries(recs: list[dict]) -> dict[str, dict]:
    return {r.get("probe_group", ""): r for r in recs if r.get("record") == "atlas"}


def _without_statements(body: dict, statements: bool) -> dict:
    if statements or not body.get("statements"):
        return body
    return {**body, "statements": False,
            "records": [{**r, "statement": None} for r in body["records"]]}


def extract(root: Path, statements: bool = False, lake: str = "lake", log=None,
            refresh: bool = False) -> dict:
    """Every constant of the built modules of the project at `root`, as the probe's `atlas`
    request returns it, with the number of constants each session reported (`counts`) and the
    modules the request covered. Reused from the facts store while the environment it came from
    is unchanged; with `refresh`, extracted again. Raises ViewError when the project is not
    built, a module cannot be loaded or the request fails: a map with a library missing would
    say that its declarations are unused."""
    from .deps import store
    libs = lib_names(root)
    if not libs:
        raise ViewError("no Lean library found in the lakefile")
    built, _ = built_modules(root, libs)
    if not built:
        raise ViewError("the Lean project is not built (run `lake build`)")
    st = store(root, libs)
    key = f"statements={bool(statements)}"
    quiet = log or (lambda m: None)
    with st.lock(log):
        # An answer with the statements also answers a request without them.
        for k in ([key] if statements else [key, "statements=True"]):
            entry, _ = (None, None) if refresh else st.get(KIND, k)
            if entry is not None:
                return {**_without_statements(entry["body"], statements),
                        "cache": {"hit": True}}
        sessions: dict[str, list[str]] = {}
        request = [{"kind": "atlas", "name": "", "statements": bool(statements)},
                   {"kind": "modules", "name": ""}]
        recs, failed = probe_modules(root, built, libs, request, lake, log=quiet,
                                     work=root / work_dir_name(root) / "build",
                                     sessions=sessions)
        if failed:
            module, reason = sorted(failed.items())[0]
            raise ViewError(module_failed_detail(module, reason, root=root))
        summaries = _summaries(recs)
        for label in sessions:
            s = summaries.get(label)
            if s is None:
                raise ViewError(f"lean: the atlas request of {label} returned no summary")
            if s.get("errors"):
                raise ViewError(f"lean: the atlas request of {label} failed: {s['errors'][0]}")
        decls = _own_records(recs, sessions)
        for d in decls:
            d.pop("probe_group", None)
        graph: dict[str, list[str]] = {}
        for g in graphs(recs).values():
            graph.update(g)
        body = {"statements": bool(statements), "modules": sorted(built),
                "counts": {label: summaries[label]["count"] for label in sorted(sessions)},
                "constants": len(decls), "records": decls}
        st.put(KIND, key, st.environment(built, graph), body=body)
    return {**body, "cache": {"hit": False}}
