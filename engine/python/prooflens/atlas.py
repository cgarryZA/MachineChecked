"""The map of a formalisation: every declaration of the project's libraries and what it uses.

The map is made by the reference map tool, copied unchanged into the package (`atlas_ref.py`):
a build runs its `atlas.py`, which writes the page `map/index.html` and its data
`map/atlas-data.json` into the site as they are. From that data this module derives the atlas
document `machinechecked/atlas@1` (`docs/DATA_MODEL.md`) that `inspect --all`, the export, the
website's paper pages and the audit's descriptor read: the same declarations, clusters,
positions and measures as the page, in the document's columns, with the main results the audit
names and the declarations each claim names. Its Lean text (statements and docstrings) is a
document of its own, `machinechecked/atlas-text@1`, so that a reader can be given the map
without it.

A dependency of the map says that Lean's term for one declaration mentions another. It does not
say that a declaration states what a paper states: that takes a reviewer. "Unused" is a fact about
the main results the document names. The map is a display: it changes no status, and no status
is computed from it.
"""

from __future__ import annotations

import re
import shutil
from collections import defaultdict
from pathlib import Path

from . import atlas_ref
from .probe import lib_names  # noqa: F401  (`atlas_outside` reads the libraries from here)

SCHEMA = "machinechecked/atlas@1"
TEXT_SCHEMA = "machinechecked/atlas-text@1"
STATEMENT_CHARS = 4000

TOOL_RULE = ("chosen by the reference map tool: the theorems no declaration uses that rest on "
             "the most declarations, at most five")
RULES = {
    "accepted-clauses": "the proofs of the clauses of the formal claims whose status is accepted",
    "links": "the declarations the links file names",
    "tool": TOOL_RULE,
}
CLUSTER_RULE = ("made by the reference map tool from module names: directories first, then the "
                "words of a file name, cutting the largest cluster until there are about 28; a "
                "small family of files joins the cluster it shares the most uses with")
NONE_FOUND = ("the main results named ({names}) are no declaration of the map, so the map tool "
              "chose its own")
# The reference's private names, as its probe writes them (`_private.<Module>.0.<name>`).
PRIVATE = re.compile(r"^_private\.(.*?)\.\d+\.(.*)$")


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


# -- the reference's data, as a graph ----------------------------------------------------------

class Graph:
    """The declarations of the reference tool's data `ref` and what each uses: what the main
    results, the claims, the comparisons with earlier releases and the outside part are matched
    against."""

    def __init__(self, ref: dict):
        self.ref = ref
        self.names: list[str] = list(ref["name"])
        self.n = n = len(self.names)
        self.uses: list[list[int]] = [sorted(set(u)) for u in ref["uses"]]
        self.users: list[list[int]] = [[] for _ in range(n)]
        for i, us in enumerate(self.uses):
            for j in us:
                self.users[j].append(i)
        modules = ref["modules"]
        self.module = [modules[m] for m in ref["module"]]
        self.by_name: dict[str, list[int]] = defaultdict(list)
        for i, nm in enumerate(self.names):
            self.by_name[nm].append(i)
        self.records = [{"module": self.module[i],
                         "range": {"line": ref["line"][i], "end_line": ref["end"][i]}}
                        for i in range(n)]

    def find(self, name: str, module: str | None = None) -> int | None:
        """The declaration a main result, a claim or a probe record names: by name, a private
        name by the name its author wrote, a constant Lean generated for a declaration (its
        name with more components) by that declaration; in `module` when given. None when the
        map has none, or several."""
        m = PRIVATE.match(name)
        name = m.group(2) if m else name
        parts = name.split(".")
        for k in range(len(parts), 0, -1):
            cands = self.by_name.get(".".join(parts[:k]), [])
            if module:
                cands = [i for i in cands if self.module[i] == module]
            if cands:
                return cands[0] if len(cands) == 1 else None
        return None


def headline_names(choices: list[dict]) -> tuple[dict | None, list[str]]:
    """The choice of main results the map is made with (`main_choices`) and its names, in
    order, for the tool's `--headline`: a saved selection, else the first choice that names
    any; (None, []) when none does, and the tool then chooses."""
    for ch in choices:
        names = list(dict.fromkeys(e["name"] for e in ch.get("names") or [] if e.get("name")))
        if ch["basis"] == "saved" or names:
            return ch, names
    return None, []


def main_results(g: Graph, choice: dict | None, names: list[str], choices: list[dict]) -> dict:
    """The main results of the map: the declarations the tool took as its headline theorems
    (`headline`, the starred one first), named by the basis of `choice`, the choice whose
    `names` were given to it; the tool's own choice when it was given none it found."""
    heads = list(g.ref.get("headline") or [])
    taken: dict[int, list[str]] = {}
    left = []
    for h in names:
        # The tool takes a name as a declaration of that name or one ending in `.name`.
        hit = [i for i in heads if g.names[i] == h or g.names[i].endswith("." + h)]
        if hit:
            taken.setdefault(hit[0], []).append(h)
        else:
            left.append(h)
    note = next((c.get("note") for c in choices if c.get("note")), None)
    if choice is None or not taken:
        if choice is not None and names:
            note = NONE_FOUND.format(names=", ".join(names))
        return {"basis": "tool", "rule": TOOL_RULE, "problems": [], "note": note,
                "declarations": heads, "claims_of": [[] for _ in heads],
                "left_out": sorted(set(left)), "star": g.ref.get("star")}
    claims = {e["name"]: list(e.get("claims") or []) for e in choice.get("names") or []}
    found = [i for i in heads if i in taken]
    out = {"basis": choice["basis"], "rule": RULES.get(choice["basis"])}
    for k in ("workspace", "reviewer", "by", "at", "pins", "selected"):
        if choice.get(k) is not None:
            out[k] = choice[k]
    out.update(problems=choice.get("problems") or [], note=choice.get("note") or note,
               declarations=found,
               claims_of=[sorted({c for h in taken[i] for c in claims.get(h, [])}) for i in found],
               left_out=sorted(set(left)), star=found[0] if found else None)
    return out


def document(ref: dict, *, release: str | None, project: dict, tool: dict,
             lean: dict | None = None, main: dict | None = None,
             claims: list[dict] | None = None, graph: Graph | None = None
             ) -> tuple[dict, dict]:
    """The atlas document and its text document (`docs/DATA_MODEL.md`) of the reference tool's
    data `ref`: its declarations, clusters, arrangements and measures, column for column, with
    `main` the main results (`main_results`) and `claims` each claim's declarations
    (`{id, declarations: [[name, role]]}`). Deterministic: the same data gives the same
    documents."""
    g = graph or Graph(ref)
    n, uses = g.n, g.uses
    st = [set(s) for s in ref["statement_uses"]]
    stmt_flags = [[1 if j in st[i] else 0 for j in uses[i]] for i in range(n)]
    uo, ut = csr(uses)
    bo, bt = csr([sorted(u) for u in g.users])
    steps = [None if d is None or d < 0 else d for d in ref["dist"]]
    sorry = set(ref.get("sorry") or [])
    counts = ref["counts"]
    doc_claims = []
    for c in claims or []:
        decls = []
        for name, role in c.get("declarations", []):
            i = g.find(name)
            if i is not None and [i, role] not in decls:
                decls.append([i, role])
        if decls:
            doc_claims.append({"id": c["id"], "declarations": decls})
    pin = atlas_ref.pin()
    mr = main or main_results(g, None, [], [])
    doc = {
        "schema": SCHEMA, "form": "single", "release": release, "project": project,
        "tool": tool, "lean": {"version": (lean or {}).get("version"), "text": True},
        "text": "data/atlas-text.json",
        "reference": {"repository": pin["repository"], "commit": pin["commit"],
                      "page": atlas_ref.PAGE, "data": atlas_ref.DATA},
        "layout": {"version": f"reference@{pin['commit']}",
                   "arrangements": ["together", "apart"]},
        "closures": {"method": "reference"},
        "counts": {"constants": counts["constants"],
                   "generated": counts["constants"] - counts["declarations"],
                   "declarations": n, "dependencies": len(ut),
                   "statement_dependencies": sum(map(sum, stmt_flags)),
                   "used": sum(1 for s in steps if s is not None),
                   "unused": sum(1 for s in steps if s is None),
                   "max_depth": counts.get("max_height", 0),
                   "max_steps": counts.get("max_dist", 0)},
        "main_results": mr, "chain": list(ref.get("chain") or []),
        "kinds": list(ref["kinds"]), "modules": list(ref["modules"]),
        "clusters": {"source": "modules", "rule": CLUSTER_RULE, "unmatched_modules": [],
                     "list": [{"label": c["label"], "size": c["size"], "used": c["used"],
                               "x": c["lx"], "y": c["ly"], "apart_x": c["lx2"],
                               "apart_y": c["ly2"], "r": c["r"]}
                              for c in ref["clusters"]]},
        "declarations": {
            "name": list(g.names), "private": list(ref["private"]), "kind": list(ref["kind"]),
            "module": list(ref["module"]), "line": list(ref["line"]),
            "end_line": list(ref["end"]), "cluster": list(ref["cluster"]),
            "x": list(ref["x"]), "y": list(ref["y"]),
            "apart_x": list(ref["x2"]), "apart_y": list(ref["y2"]),
            "tree": list(ref["tree"]), "depth": list(ref["height"]), "steps": steps,
            "depends_on": list(ref["needs"]), "depended_on_by": list(ref["breaks"]),
            "external": list(ref["external"]),
            "sorry": [1 if i in sorry else 0 for i in range(n)]},
        "edges": {"uses": {"offsets": uo, "targets": ut,
                           "statement": [b for fl in stmt_flags for b in fl]},
                  "used_by": {"offsets": bo, "targets": bt}},
        "claims": doc_claims,
    }
    cut = [cut_statement(s) for s in ref["sig"]]
    text = {"schema": TEXT_SCHEMA, "form": "single", "release": release,
            "statement": [c[0] for c in cut], "statement_cut": [c[1] for c in cut],
            "doc": list(ref["doc"])}
    return doc, text


# -- the site data -----------------------------------------------------------------------------

def neighbours_of(configured: list[dict]) -> tuple[list[tuple[str, str]], str | None]:
    """The `--neighbour ROOT=URL` pairs of the configuration's neighbours (`[[atlas.neighbours]]`:
    `library`, `atlas`), or why the map cannot be made with them: each `atlas` must name the
    neighbour's map data (`atlas_ref.neighbour_problem`)."""
    out = []
    for nb in configured or []:
        why = atlas_ref.neighbour_problem(nb["atlas"])
        if why:
            return [], f"The map was not made: [[atlas.neighbours]] {nb['library']}: {why}."
        out.append((nb["library"], nb["atlas"]))
    return out, None


def write_site(data: Path, index: dict, chunks: dict[str, dict], facts: dict | None,
               work_dir: Path | None = None, root: Path | None = None,
               given: dict | None = None, changes: dict | None = None,
               evidence: str | None = None, outside: dict | None = None, log=None) -> None:
    """Make the map of the build and write it into its site: the reference tool's page and data
    (`map/`, `atlas_ref.run`) beside the site data `data`, and the atlas document derived from
    them (`atlas.json`, `atlas-text.json`), named in `index.json` (`atlas`); or, when there is
    none, say why there (`atlas_unavailable`). `facts` says how to run the tool (`{root, work,
    lake, reuse_only, neighbours}`, the configured neighbours) or why there is no map
    (`unavailable`); nothing is written when it is None. `index` is the index as written and
    `given` the caller's copy; both get the key. With `evidence`, the build's evidence id, the
    map's facts are kept beside it in `work_dir` (`atlas_changes.save`); with `changes`, the
    change report of the release before, the map's comparisons with that release and the
    earlier ones are written as well (`atlas_changes.pairs`), listed as `atlas_changes`.
    `outside`, the facts of what the project uses outside it (`pipeline.outside_facts`), is
    written beside the map (`atlas-outside.json`, listed as `atlas_outside`), or why there is
    none (`atlas_outside_unavailable`)."""
    from . import atlas_changes as ac
    from .schemas import validate
    from .util import write_json
    if facts is None:
        return
    keys: dict = {}
    site = data.parent
    shutil.rmtree(data / "atlas", ignore_errors=True)
    for stale in ("atlas.json", "atlas-text.json", "atlas-outside.json"):
        (data / stale).unlink(missing_ok=True)
    atlas_ref.remove(site)
    why = facts.get("unavailable")
    choices = main_choices(data, index, chunks, work_dir, root) if why is None else []
    choice, names = headline_names(choices)
    ran = None
    if why is None:
        neighbours, why = neighbours_of(facts.get("neighbours") or [])
    if why is None:
        papers = index.get("papers") or []
        title = papers[0].get("title") if len(papers) == 1 else \
            (index.get("project") or {}).get("name")
        froot = Path(facts["root"])
        ran = atlas_ref.run(froot, site, Path(facts["work"]), libs=atlas_ref.libraries(froot),
                            title=title, headlines=names, neighbours=neighbours,
                            lake=facts.get("lake") or "lake",
                            reuse_only=bool(facts.get("reuse_only")), log=log)
        why = ran.get("unavailable")
    if why is not None:
        keys["atlas_unavailable"] = why
        if log and facts.get("unavailable") is None:
            log(f"note: {why}")
    elif len(ran["data"]["name"]) > MAP_LIMIT:
        atlas_ref.remove(site)
        keys["atlas_unavailable"] = too_large(len(ran["data"]["name"]))
    else:
        from .deps import _tool_version
        ref = ran["data"]
        ref = {**ref, "doc": [d or None for d in ref["doc"]]}
        proj = index.get("project") or {}
        claims = [{"id": c["id"], "declarations": claim_declarations(c)}
                  for c in sorted(chunks.values(), key=lambda c: c.get("id") or "")
                  if isinstance(c, dict) and c.get("id")]
        order = {c["id"]: i for i, c in enumerate(index.get("claims") or [])}
        claims.sort(key=lambda c: order.get(c["id"], len(order)))
        g = Graph(ref)
        doc, text = document(
            ref, release=index.get("release"),
            project={"name": proj.get("name"), "commit": proj.get("commit"),
                     "dirty": proj.get("dirty"), "repository": proj.get("repository")},
            tool={"name": "machinechecked", "version": _tool_version()},
            lean={"version": (index.get("lean") or {}).get("lean")},
            main=main_results(g, choice, names, choices), claims=claims, graph=g)
        validate(doc, "atlas")
        validate(text, "atlas-text")
        statements = dict(zip(g.names, ref["sig"]))
        # The kept facts and the comparisons read the single form, before any split.
        snap = ac.snapshot(doc, g.names, g.records, statements, root)
        if evidence and work_dir is not None:
            ac.save(work_dir, evidence, snap)
        if changes is not None and work_dir is not None:
            entries = []
            for k, (rel, rep, why) in enumerate(ac.pairs(work_dir, index.get("release"),
                                                         changes)):
                old = ac.load(work_dir, (rep.get("from") or {}).get("evidence")) if rep else None
                if why is None and old is None:
                    why = ac.NO_MAP.format(release=rel)
                if why is not None:
                    entries.append({"from": rel, "unavailable": why})
                    continue
                cmp = ac.compare(old, snap, doc, g.find, g.users, rep)
                validate(cmp, "atlas-changes")
                write_json(data / "atlas-changes" / f"{k}.json", cmp, indent=None)
                entries.append({"from": rel, "path": f"{ac.DIR}/{k}.json"})
            if entries:
                keys["atlas_changes"] = entries
        if outside is not None:
            from . import atlas_outside as ao
            part = ({"unavailable": outside["unavailable"]} if outside.get("unavailable")
                    else ao.document(outside["records"], g.find, g.n, doc,
                                     outside.get("neighbours"), outside.get("ring", True)))
            if part.get("unavailable"):
                keys["atlas_outside_unavailable"] = part["unavailable"]
            else:
                validate(part, "atlas-outside")
                write_json(data / "atlas-outside.json", part, indent=None)
                keys["atlas_outside"] = ao.FILE
                # The map names its outside part, as it names its text, so that a reader with
                # only the map's address finds it.
                doc["outside"] = ao.FILE
                validate(doc, "atlas")
        if g.n > SPLIT_FROM:
            doc, text, parts = split(doc, text, CHUNK)
            validate(doc, "atlas")
            validate(text, "atlas-text")
            for path, part in parts.items():
                write_json(data / Path(path).relative_to("data"), part, indent=None)
        write_json(data / "atlas.json", doc, indent=None)
        write_json(data / "atlas-text.json", text, indent=None)
        keys["atlas"] = "data/atlas.json"
    for d in (index, given):
        if d is not None:
            for k in ("atlas", "atlas_unavailable", "atlas_changes", "atlas_outside",
                      "atlas_outside_unavailable"):
                d.pop(k, None)
            d.update(keys)
    validate(index, "manifest-index")
    write_json(data / "index.json", index, indent=None)


def site_facts(root: Path | None, work: Path, lake: str = "lake", reuse_only: bool = True,
               neighbours: list[dict] | None = None) -> dict:
    """How a build runs the map tool (`write_site`'s `facts`), or why it cannot, in a plain
    sentence: the build has no Lean project."""
    if root is None:
        return {"unavailable": "The map was not made: the build has no Lean project."}
    return {"root": str(root), "work": str(work), "lake": lake, "reuse_only": reuse_only,
            "neighbours": list(neighbours or [])}


# -- the split form ----------------------------------------------------------------------------

SPLIT_FROM = 20000
CHUNK = 4096
ALL_EDGES_LIMIT = 200000
EDGE_BUDGET_REASON = ("Above 200,000 dependencies the reader draws the tree links and the "
                      "selection's dependencies only: drawing every dependency at once would "
                      "make the map too slow to move.")
DRAWN = ("x", "y", "apart_x", "apart_y", "cluster", "kind", "tree", "depended_on_by", "steps",
         "depth", "users")
# Counts the split form adds, from the edges it moves out of the first part: `users` in the
# first part, `direct_uses` with the other columns. The single form has the edges themselves.
DERIVED = ("users", "direct_uses")
PARTS = "data/atlas"
MAP_LIMIT = 250000


def too_large(n: int) -> str:
    """Why a project of `n` declarations gets no map."""
    return (f"The map was not computed: the project has {n:,} declarations, more than the "
            f"{MAP_LIMIT:,} a map is made for. Counting what each declaration rests on takes "
            "time that grows with the square of the project's size.")


def split(doc: dict, text: dict, chunk: int = CHUNK) -> tuple[dict, dict, dict[str, dict]]:
    """The split form of a single-form atlas document and its text document: the document a
    reader loads first (the drawing columns, and everything of the single form but the other
    columns, the names and the edges), the text document's index of its chunks, and the parts,
    by published path. Every array keeps its meaning; only where it is stored changes."""
    d = doc["declarations"]
    n = len(d["name"])
    rel = doc.get("release")
    starts = range(0, n, chunk)
    parts: dict[str, dict] = {}
    names = []
    for k, a in enumerate(starts):
        path = f"{PARTS}/names/{k}.json"
        parts[path] = {"release": rel, "from": a, "name": d["name"][a:a + chunk],
                       "private": d["private"][a:a + chunk]}
        names.append(path)
    uo, bo = doc["edges"]["uses"]["offsets"], doc["edges"]["used_by"]["offsets"]
    d = {**d, "users": [bo[i + 1] - bo[i] for i in range(n)],
         "direct_uses": [uo[i + 1] - uo[i] for i in range(n)]}
    parts[f"{PARTS}/columns.json"] = {"release": rel, **{
        k: v for k, v in d.items() if k not in DRAWN and k not in ("name", "private")}}
    parts[f"{PARTS}/uses.json"] = {"release": rel, **doc["edges"]["uses"]}
    parts[f"{PARTS}/used-by.json"] = {"release": rel, **doc["edges"]["used_by"]}
    first = {k: v for k, v in doc.items() if k != "edges"}
    first.update(
        form="split", declarations={k: d[k] for k in DRAWN},
        parts={"chunk": chunk, "columns": f"{PARTS}/columns.json", "names": names,
               "uses": f"{PARTS}/uses.json", "used_by": f"{PARTS}/used-by.json"},
        edge_budget={"all_edges_limit": ALL_EDGES_LIMIT, "reason": EDGE_BUDGET_REASON})
    files = []
    for k, a in enumerate(starts):
        path = f"{PARTS}/text/{k}.json"
        parts[path] = {"release": rel, "from": a, **{f: text[f][a:a + chunk]
                                     for f in ("statement", "statement_cut", "doc")}}
        files.append(path)
    text_index = {"schema": TEXT_SCHEMA, "form": "split", "release": text.get("release"),
                  "chunk": chunk, "files": files}
    return first, text_index, parts


def joined(doc: dict, read) -> dict:
    """The single form of an atlas document `doc` of either form; `read(path)` reads a part by
    its published path. Raises ValueError for a part of another release."""
    if doc.get("form") != "split":
        return doc

    def part(path: str) -> dict:
        got = read(path)
        if got.get("release") != doc.get("release"):
            raise ValueError(f"{path} is of release {got.get('release')}, not of the map's "
                             f"release {doc.get('release')}: build the site again")
        return {k: v for k, v in got.items() if k != "release"}

    p = doc["parts"]
    decl = dict(doc["declarations"])
    decl.update(part(p["columns"]))
    decl["name"], decl["private"] = [], []
    for path in p["names"]:
        names = part(path)
        decl["name"] += names["name"]
        decl["private"] += names["private"]
    for k in DERIVED:
        decl.pop(k, None)
    out = {k: v for k, v in doc.items() if k not in ("parts", "edge_budget")}
    out.update(form="single", declarations=decl,
               edges={"uses": part(p["uses"]), "used_by": part(p["used_by"])})
    return out


# -- what the map is made with ----------------------------------------------------------------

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


# -- the measures for agents (`inspect --all`) -------------------------------------------------

MEASURES_SCHEMA = "machinechecked/atlas-measures@1"
MEASURES_NOTE = ("A dependency means that Lean's term for one declaration mentions the other; it "
                 "does not show that a declaration states what the paper states. Steps and 'used "
                 "by no main result' are relative to the main results named here. 'Depended on "
                 "by' is what a change could affect, not what would break.")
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
    try:
        doc = joined(read_json(data / Path(index["atlas"]).relative_to("data")),
                     lambda path: read_json(data / Path(path).relative_to("data")))
    except (OSError, ValueError) as e:
        raise AtlasMissing(f"the map's files cannot be read ({e}): build the site again") \
            from None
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
