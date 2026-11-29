"""The public export.

The export is assembled from fields each paper's `publish` settings allow; it is never a copy of
the private preview with things removed. After assembly every output file is scanned against the
private inputs (manuscript sources, Lean sources, PDFs not approved), and any match blocks the
export.
"""

from __future__ import annotations

import json
import shutil
from pathlib import Path

from . import evidence as ev
from . import manifest as mf
from .config import Config
from .schemas import validate
from .shared_terms import share
from .util import read_json, sha256_bytes, sha256_file, write_json

MIN_LINE = 30  # a private source line at least this long must not occur in the export


class ExportError(RuntimeError):
    pass


def _pick(d: dict | None, keys: list[str]) -> dict | None:
    if d is None:
        return None
    return {k: d[k] for k in keys if k in d}


# The codes of the findings whose message can quote the Lean (a type, a hypothesis).
LEAN_QUOTING = {"totalised", "witness"}

# The fields of an application a warning is about that quote the Lean, and of its conditions.
LEAN_OCCURRENCE_KEYS = {"type", "rule", "subterms"}
LEAN_CONDITION_KEYS = {"statement"}


def _public_finding(f: dict, keys: list[str], lean: bool) -> dict:
    """The fields `keys` of a finding. Without the Lean (`lean` false), its message and the
    applications it is about are the forms the assessment made without quoting it
    (`withheld`); a finding recorded before those forms existed keeps no field that can quote
    the Lean (`LEAN_QUOTING`, `LEAN_OCCURRENCE_KEYS`, `LEAN_CONDITION_KEYS`); and a dismissal
    keeps who made it, not its rationale, which can quote the Lean."""
    out = _pick(f, keys)
    if lean:
        return out
    if out.get("dismissed"):
        out["dismissed"] = {**out["dismissed"], "rationale": ""}
    held = f.get("withheld") or {}
    if "message" in out and (f.get("code") in LEAN_QUOTING or "message" in held):
        out["message"] = held.get("message",
                                  f"a {f.get('code')} finding; its message quotes the Lean, "
                                  "which this audit does not publish")
    if out.get("occurrences"):
        occ = held.get("occurrences") or [{k: v for k, v in o.items()
                                           if k not in LEAN_OCCURRENCE_KEYS}
                                          for o in out["occurrences"]]
        out["occurrences"] = [{**{k: v for k, v in o.items() if k != "subterms"},
                               **({"conditions": [{k: v for k, v in c.items()
                                                   if k not in LEAN_CONDITION_KEYS}
                                                  for c in o["conditions"]]}
                                  if o.get("conditions") else {})}
                              for o in occ]
    return out


DECL_KEYS_LEAN = ["name", "kind", "module", "range", "doc", "signature", "value", "uses",
                  "fingerprint", "legacy_hash", "defined_by", "params", "body", "equations",
                  "equation_names", "equations_omitted", "definition_error", "result",
                  "lean_source", "structure", "structure_error", "result_properties",
                  "result_properties_omitted", "result_properties_error"]
DECL_KEYS_MIN = ["name", "kind", "module", "fingerprint", "legacy_hash"]


def claim_names(chunk: dict) -> set[str]:
    """The declarations a claim depends on: the definitions its statements unfold to (`decls`)
    and the declarations its clauses name (specification, proof, refutation, witnesses)."""
    names = set(chunk.get("decls", {}))
    for cl in chunk.get("clauses", []):
        names |= {cl[k] for k in ("spec", "accept", "refute", "witness") if cl.get(k)}
        if cl.get("accept_from"):
            names.add(cl["accept_from"]["theorem"])
        names |= set(cl.get("defs") or [])
        names |= {r["witness"] for r in cl.get("regimes", []) if r.get("witness")}
    return names


def _one_paper(index: dict, chunks: dict, store: dict, pid: str):
    """The release restricted to paper `pid`: its claims, the declaration records of their
    closure, and its own summary, gates and finding totals."""
    from collections import Counter
    kept = {name: c for name, c in chunks.items() if c["paper"] == pid}
    names = set().union(*(claim_names(c) for c in kept.values())) if kept else set()
    claim_ids = {c["id"] for c in kept.values()}
    general = [f for f in index["findings"]["general"]]
    tiers = Counter(f["tier"] for c in kept.values() for f in c.get("findings", [])
                    if not (f.get("dismissed") or f.get("resolved")))
    tiers.update(f["tier"] for f in general if not (f.get("dismissed") or f.get("resolved")))
    one = {**index,
           "papers": [p for p in index["papers"] if p["id"] == pid],
           "claims": [c for c in index["claims"] if c["id"] in claim_ids],
           "summary": {k: v for k, v in index["summary"].items() if k == pid},
           "units": {k: v for k, v in (index.get("units") or {}).items() if k == pid},
           "gates": {k: v for k, v in (index.get("gates") or {}).items() if k == pid},
           "findings": {"total": dict(tiers), "general": general}}
    one["classes"] = {st: cls for st, cls in index["classes"].items()
                      if st in one["summary"].get(pid, {})}
    return one, kept, {k: d for k, d in store.items() if d.get("name") in names}


def other_papers_material(cfg: Config, pid: str, index: dict, chunks: dict,
                          store: dict) -> list[tuple[str, str, bool]]:
    """What belongs to the papers other than `pid` alone, as (text, what it is, whole word):
    their claim ids, the declarations only their claims use, their review texts and their
    statements' Lean text. A paper the configuration publishes in full (its source and Lean) may
    appear, as a dependency, and gives nothing here. Each paper's manuscript lines are private
    through `private_inputs` already, unless it publishes its source."""
    public = {p.id for p in cfg.papers if p.publish.source_text and p.publish.lean}
    mine = set().union(*(claim_names(c) for c in chunks.values() if c["paper"] == pid))
    by_name = {d.get("name"): d for d in store.values()}
    out = []
    for c in chunks.values():
        if c["paper"] == pid or c["paper"] in public:
            continue
        out.append((c["id"], f"a claim id of paper {c['paper']}", True))
        for n in sorted(claim_names(c) - mine):
            out.append((n, f"a declaration only paper {c['paper']} uses", True))
            d = by_name.get(n) or {}
            for ln in (str(d.get("signature") or "").splitlines()
                       + str((d.get("lean_source") or {}).get("text") or "").splitlines()):
                if len(ln.strip()) >= MIN_LINE:
                    out.append((ln.strip(), f"Lean text of {n}", False))
        for cl in c.get("clauses", []):
            for r in ((cl.get("spec_review") or {}).get("current", []) +
                      (cl.get("spec_review") or {}).get("stale", [])):
                said = (r.get("missing") or {}).get("text") or ""
                for ln in ((r.get("text") or "") + "\n" + said).splitlines():
                    if len(ln.strip()) >= MIN_LINE:
                        out.append((ln.strip(), f"a review line of paper {c['paper']}", False))
    return out


def public_claim(chunk: dict, pub) -> dict:
    """The fields of a claim passport that `pub` allows."""
    out = _pick(chunk, ["schema", "release", "id", "paper", "number", "title", "kind", "scope",
                        "scope_note", "scope_reviewed", "status", "status_code", "class", "source_matches", "source_evidence",
                        "source_sha256", "blockers"])
    if chunk.get("status_reason"):
        out["status_reason"] = chunk["status_reason"]
    out["location"] = chunk.get("location") if pub.source_text else None
    out["statement_tex"] = chunk.get("statement_tex") if pub.source_text else None
    out["context_tex"] = chunk.get("context_tex") if pub.source_text else None
    if chunk.get("context_cut") and pub.source_text:
        out["context_cut"] = chunk["context_cut"]
    out["excerpt"] = chunk.get("excerpt") if pub.source_text else None
    if chunk.get("source_parts") and pub.source_text:
        out["source_parts"] = chunk["source_parts"]
    a = chunk.get("anchor")
    # `head` (the baseline of the first line) is what the index's top is computed from, so the
    # published claim must keep it for its location to agree with the index.
    out["anchor"] = _pick(a, ["id", "env", "number", "label", "begin", "head", "end", "kind",
                              "source_sha256"] +
                          (["file", "line"] if pub.source_text else [])) if a else None
    clauses = []
    for cl in chunk["clauses"]:
        c = _pick(cl, ["name", "spec", "accept", "refute", "accept_from", "assumes", "corrects",
                       "restricts", "refute_scope", "kind", "reason", "expect", "expect_reason",
                       "witness", "defs", "state", "review", "checks", "evidence",
                       "refutation_does_not_cover", "standing_assumptions"])
        if not pub.lean and c.get("checks"):
            # A witness's check carries the statement it proves.
            c["checks"] = {k: ({x: y for x, y in v.items() if x != "type"}
                               if isinstance(v, dict) else v) for k, v in c["checks"].items()}
        # The theorems attached to a refutation's scope, with their Lean types only when the
        # Lean is published.
        for k in ("refutation_covers", "class_lemmas"):
            if cl.get(k):
                c[k] = [_pick(e, ["move", "assumption", "theorem", "identity", "state"] +
                              (["type"] if pub.lean else [])) for e in cl[k]]
        c["regimes"] = [_pick(r, ["name", "description", "witness", "discharged"] +
                              (["type"] if pub.lean else [])) for r in cl.get("regimes", [])]
        if pub.lean and cl.get("statement"):
            c["statement"] = cl["statement"]
            c["proofs"] = cl.get("proofs")
            c["witness_record"] = cl.get("witness_record")
        else:
            c["statement"] = None
        if "spec_review" in cl:
            # A review of a Lean statement quotes it: its text needs the Lean published too.
            c["spec_review"] = _reviews(cl["spec_review"], pub.reviews and pub.lean)
        if "def_reviews" in cl:
            c["def_reviews"] = {n: _pick(r, ["state", "by", "kind", "accepted_family"])
                                for n, r in cl["def_reviews"].items()}
        clauses.append(c)
    out["clauses"] = clauses
    # A symbol link names paper TeX and a place in the Lean statement: published with both.
    out["symbols"] = list(chunk.get("symbols", [])) if pub.source_text and pub.lean else []
    out["decls"] = dict(chunk.get("decls", {}))
    out["findings"] = [_public_finding(f, ["id", "tier", "code", "subject", "message", "trigger",
                                           "signal", "dismissed", "dismissal_stale",
                                           "occurrences", "occurrences_complete", "at",
                                           "resolved"], pub.lean)
                       for f in chunk["findings"]]
    out["unit"] = chunk.get("unit") or "statement"
    out["parent"] = chunk.get("parent")
    out["steps"] = list(chunk.get("steps") or [])
    if chunk.get("step"):
        out["step"] = public_step(chunk["step"], pub)
    return out


def public_step(st: dict, pub) -> dict:
    """A proof step's links, formal route and review, with what `pub` allows: the Lean
    statements of its links when the Lean is published, the reviewers' texts when reviews are
    (their comparison with the Lean, and their verdict's detail, when the Lean is too; their
    reading of the paper is made before the Lean is shown), its source location when the
    source text is."""
    def link(l):
        q = dict(l)
        if not pub.lean:
            q["statement"] = None
        return q

    rv = st.get("review") or {}
    reports = []
    for r in rv.get("reports") or []:
        q = dict(r)
        if not pub.reviews:
            q["reading"] = q["comparison"] = q["text"] = ""
            q["verdict"] = {**q["verdict"], "detail": ""}
        elif not pub.lean:
            q["comparison"] = q["text"] = ""
            q["verdict"] = {**q["verdict"], "detail": ""}
        reports.append(q)
    finding = next((q for q in reversed(reports) if q.get("current")), None)
    route = st.get("route")
    return {"unit": st.get("unit"), "parent": st.get("parent"),
            "source": {**(st.get("source") or {}),
                       **({} if pub.source_text else {"location": None, "region": None})},
            "links": [link(l) for l in st.get("links") or []],
            "correspondence": st.get("correspondence"),
            "route": {**route, "links": [link(l) for l in route.get("links") or []]}
            if route else None,
            "review": {"state": rv.get("state", "unreviewed"),
                       "finding": finding if rv.get("finding") else None, "reports": reports}}


def _reviews(r: dict | None, with_text: bool) -> dict | None:
    if r is None:
        return None
    # `accepted_family`: a model reviewer the maintainer accepted over the same-family rule.
    # `missing`: what a reviewer of part of the claim says is missing, in their words, published
    # as the review's text is.
    keys = ["target", "name", "hash", "by", "kind", "provenance", "accepted_family"] + \
        (["text", "missing"] if with_text else [])
    return {"state": r["state"], "current": [_pick(x, keys) for x in r.get("current", [])],
            "stale": [_pick(x, keys) for x in r.get("stale", [])]}


def private_inputs(cfg: Config) -> tuple[list[Path], set[str]]:
    """Text files whose lines must not appear, and file hashes that must not appear."""
    texts, hashes = [], set()
    for paper in cfg.papers:
        src = cfg.out_dir / "sources" / paper.id
        if not paper.publish.source_text:
            texts += [p for p in src.rglob("*") if p.suffix in (".tex", ".bib", ".sty", ".cls",
                                                                  ".bbl", ".md")]
        if not paper.publish.pdf:
            hashes |= {sha256_file(p) for p in src.rglob("*.pdf")}
            built = cfg.out_dir / "site" / "data" / "papers" / f"{paper.id}.pdf"
            if built.exists():
                hashes.add(sha256_file(built))
    if not any(p.publish.lean for p in cfg.papers):
        texts += [p for p in cfg.lean_root.rglob("*.lean") if ".lake" not in p.parts]
    return texts, hashes


def scan(out: Path, texts: list[Path], hashes: set[str],
         inventory: Path | None = None,
         strings: list[tuple[str, str, bool]] = ()) -> list[str]:
    """Every leak of a private input into the export, with the JSON field that carries it.

    A line of a private Lean file that the claim inventory also contains (a docstring the
    inventory's description repeats, say) is not a leak of the Lean: the inventory is published
    with the audit. A line of a private manuscript stays private wherever else it appears."""
    published = ""
    if inventory is not None and inventory.exists():
        published = "\n".join(_strings(json.loads(inventory.read_text(encoding="utf-8"))))
    import re
    words = [(re.compile(r"(?<![\w.'])" + re.escape(t) + r"(?![\w.'])") if whole else None, t, what)
             for t, what, whole in strings]
    lines = {}
    for t in texts:
        for ln in t.read_text(encoding="utf-8", errors="replace").splitlines():
            s = ln.strip()
            if len(s) >= MIN_LINE and not s.startswith(("%", "--", "/-", "import ")) \
                    and not (t.suffix == ".lean" and s in published):
                lines.setdefault(s, t)
    leaks = []
    for f in sorted(out.rglob("*")):
        if not f.is_file():
            continue
        b = f.read_bytes()
        if sha256_bytes(b) in hashes:
            leaks.append(f"{f.relative_to(out)}: is a private PDF")
            continue
        if f.suffix in (".json", ".html", ".js", ".css", ".txt", ".md", ".svg"):
            text = b.decode("utf-8", errors="replace")
            # JSON escapes; compare against the decoded strings as well, and name the field.
            fields = []
            if f.suffix == ".json":
                try:
                    fields = list(_strings_at(json.loads(text)))
                except json.JSONDecodeError:
                    pass
            found = None
            # Every string of the file in one, so that a line absent from all of them, the usual
            # case, is ruled out by one search; a line with the separator is looked for in each.
            joined = "\0".join(v for _, v in fields)
            for s, src in lines.items():
                if "\0" in s or s in joined:
                    where = next((path for path, v in fields if s in v), None)
                else:
                    where = None
                if where is not None or s in text:
                    found = f"a line of {src.name}" + (f" (in {where})" if where else "")
                    break
            for rx, t, what in words if found is None else ():
                hit = (lambda v: rx.search(v)) if rx else (lambda v: t in v)
                where = next((path for path, v in fields if hit(v)), None)
                if where is not None or hit(text):
                    found = f"{what}, {t}" + (f" (in {where})" if where else "")
                    break
            if found:
                leaks.append(f"{f.relative_to(out)}: contains {found}")
    return leaks


def _strings_at(obj, path="$"):
    """Every string in a JSON value, with where it is (`$.clauses[0].regimes[0].description`)."""
    if isinstance(obj, str):
        yield path, obj
    elif isinstance(obj, dict):
        for k, v in obj.items():
            yield from _strings_at(v, f"{path}.{k}")
    elif isinstance(obj, list):
        for i, v in enumerate(obj):
            yield from _strings_at(v, f"{path}[{i}]")


def _strings(obj):
    if isinstance(obj, str):
        yield obj
    elif isinstance(obj, dict):
        for v in obj.values():
            yield from _strings(v)
    elif isinstance(obj, list):
        for v in obj:
            yield from _strings(v)


def built_lean_root(cfg: Config, record: dict) -> Path | None:
    """The Lean project the evidence `record` was built from: the configuration's, while every
    Lean input (here and in each path dependency) is as that build read it. Otherwise None, so
    that nothing is checked against another version of the Lean."""
    from .pipeline import lean_inputs_digest
    built = ((record.get("body") or {}).get("provenance") or {}).get("lean_inputs_sha256")
    if not built:
        return None
    try:
        return cfg.lean_root if lean_inputs_digest(cfg) == built else None
    except OSError:
        return None


NO_LEAN_MAP = "This audit does not publish its Lean, so it has no map."
ONE_PAPER_MAP = ("The map covers the whole formalisation, so an export of one paper of several "
                 "does not carry it.")


def too_large(out: Path, index: str) -> list[str]:
    """The files of the exported audit at `out` that a site's loader would refuse for their
    size (`published.limit_of`; `index` is the index's path), each with its size and the
    limit."""
    from .cli import _mb
    from .published import limit_of
    found = []
    for p in sorted([out / "audit.json", *(out / "data").rglob("*")]):
        if not p.is_file():
            continue
        rel = p.relative_to(out).as_posix()
        size, limit = p.stat().st_size, limit_of(rel, index)
        if limit is not None and size > limit:
            found.append(f"{rel}: {_mb(size)} ({size} bytes), over the limit of {_mb(limit)}")
    return found


def chunks_ids(chunks: dict) -> list[str]:
    return [c["id"] for c in chunks.values() if isinstance(c, dict) and c.get("id")]


def public_map(cfg: Config, data: Path, release: str, paper: str | None,
               claims: set[str], with_changes: bool = False) -> dict:
    """Write the map of the formalisation (the reference tool's `map/index.html` and
    `map/atlas-data.json`, and the atlas document `atlas.json`, `atlas-text.json` derived from
    them) into the export beside its data `data`, and return the index's key for it: `atlas`, or why there is none
    (`atlas_unavailable`). A map prints every declaration's name, statement and docstring: it is
    published only when every paper publishes its Lean (a declaration's name is Lean text),
    and only in an export of the whole audit, or of its one paper. It is the map the build
    wrote for this release, with every part of a map stored in parts; its claims are those the
    export publishes. What the project uses outside it, when the build wrote it, goes with it
    (`atlas-outside.json`). With `with_changes` (the export carries `changes.json`), the map's
    comparison with the release before goes with it, naming only the claims the export
    publishes, or the reason the build gave for having none; the comparisons with older
    releases stay out of an export."""
    from .util import read_json
    if not all(p.publish.lean for p in cfg.papers):
        return {"atlas_unavailable": NO_LEAN_MAP}
    if paper is not None and len(cfg.papers) > 1:
        return {"atlas_unavailable": ONE_PAPER_MAP}
    site = cfg.out_dir / "site" / "data"
    try:
        index = read_json(site / "index.json")
        doc = read_json(site / "atlas.json") if index.get("atlas") else None
        text = read_json(site / "atlas-text.json") if doc is not None else None
    except (OSError, ValueError):
        doc = text = None
        index = {}
    if doc is None or doc.get("release") != release:
        why = index.get("atlas_unavailable") if index.get("release") == release else None
        return {"atlas_unavailable": why or (
            f"The map of release {release} is not in the working directory: run "
            f"`machinechecked site --release {release}` or build again, then export.")}
    doc = {**doc, "claims": [c for c in doc.get("claims") or [] if c["id"] in claims]}
    parts = []
    if doc.get("form") == "split":
        # A map stored in parts goes with every part, each as the build wrote it.
        p = doc["parts"]
        parts = [*p["names"], p["columns"], p["uses"], p["used_by"], *(text.get("files") or [])]
        try:
            copies = {path: read_json(site.parent / path) for path in parts}
        except (OSError, ValueError):
            return {"atlas_unavailable": (
                f"The parts of the map of release {release} are not all in the working "
                f"directory: run `machinechecked site --release {release}`, then export.")}
        for path, part in copies.items():
            write_json(data.parent / path, part, indent=None)
    write_json(data / "atlas.json", doc, indent=None)
    write_json(data / "atlas-text.json", text, indent=None)
    # The reference tool's page and data, as the build wrote them beside the site data: the
    # map the reader opens, and the data other maps fetch.
    from .atlas_ref import DATA, PAGE
    for rel in (PAGE, DATA):
        if (site.parent / rel).is_file():
            (data.parent / rel).parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(site.parent / rel, data.parent / rel)
    keys = {"atlas": "data/atlas.json"}
    # What the project uses outside it goes with the map, and only with it.
    try:
        ring = read_json(site / "atlas-outside.json") if index.get("atlas_outside") else None
    except (OSError, ValueError):
        ring = None
    if ring is not None and ring.get("release") == release:
        write_json(data / "atlas-outside.json", ring, indent=None)
        keys["atlas_outside"] = index["atlas_outside"]
    elif index.get("atlas_outside_unavailable"):
        keys["atlas_outside_unavailable"] = index["atlas_outside_unavailable"]
    if not with_changes:
        return keys
    # Only the comparison with the release before, whose change summary the export carries.
    first = (index.get("atlas_changes") or [None])[0]
    if not first:
        return keys
    if first.get("unavailable"):
        keys["atlas_changes"] = [first]
        return keys
    try:
        cmp = read_json(site.parent / first["path"])
    except (OSError, ValueError, KeyError):
        return keys
    if cmp.get("release") != release:
        return keys
    cmp["changed"] = [{**c, "claims_reopened": [k for k in c["claims_reopened"] if k in claims]}
                      for c in cmp["changed"]]
    cmp["moved"] = [{**m, "claims_reopened": [k for k in m["claims_reopened"] if k in claims]}
                    for m in cmp["moved"]]
    cmp["claims_reopened"] = [k for k in cmp["claims_reopened"] if k in claims]
    cmp["counts"]["claims_reopened"] = len(cmp["claims_reopened"])
    write_json(data.parent / first["path"], cmp, indent=None)
    keys["atlas_changes"] = [first]
    return keys


def export(cfg: Config, out: Path, release: str | None = None,
           web_dist: Path | None = None, paper: str | None = None) -> dict:
    """The approved public fields of a release (by default the latest, `evidence.latest`),
    scanned for private material. With `paper`, only that paper: its claims, the declarations
    they depend on (their closure) and their reviews, scanned also against what belongs to the
    other papers alone."""
    if paper is not None and paper not in {p.id for p in cfg.papers}:
        raise ExportError(f"no paper {paper} in the configuration")
    last = ev.latest(cfg.out_dir)
    if last is None:
        raise ExportError("no release: run `machinechecked build` first")
    relrec = ev.release(cfg.out_dir, release) if release else last
    record = ev.load(cfg.out_dir, relrec["evidence"])
    # With the display layer the site is built with (descriptions, printed numbers, symbol
    # links): what is shown changes, never what is assessed.
    from .pipeline import load_display
    index, chunks, store = mf.build(record, relrec["release"], load_display(cfg))
    pubs = {p.id: p.publish for p in cfg.papers}
    # The content index and the paper-number check hold every declaration of the project: they
    # are published with the whole audit when every paper publishes its Lean (`content.py`).
    from . import content as content_mod
    found = content_mod.load(cfg.out_dir, relrec["evidence"], record["body"]) \
        if paper is None and all(p.publish.lean for p in cfg.papers) else None
    _, ref_chunks = content_mod.apply(index, chunks, found)
    full_index, full_chunks, full_store = index, chunks, store
    if paper is not None:
        index, chunks, store = _one_paper(index, chunks, store, paper)

    if out.exists():
        shutil.rmtree(out)
    if web_dist and web_dist.exists():
        shutil.copytree(web_dist, out)
    data = out / "data"
    pidx = _pick(index, ["schema", "release", "evidence", "created", "tool", "lean", "summary",
                         "classes", "gates", "search"])
    pidx["issues"], pidx["site_url"] = cfg.issues, cfg.site_url
    pidx["project"] = _pick(index["project"], ["name", "commit", "dirty", "toolchain",
                                               "repository", "repository_private",
                                               "source_prefix", "source_roots",
                                               "lake_manifest_sha256", "dependencies"])
    from .pipeline import source_info
    pidx["project"].update(source_info(cfg))
    pidx["papers"] = []
    for p in index["papers"]:
        pub = pubs[p["id"]]
        q = _pick(p, ["id", "title", "mode", "revision", "pdf_sha256", "page_size", "note",
                      "published", "published_note", "source_commit",
                      "paper_version"])
        q["root"] = p.get("root") if pub.source_text else None
        q["pdf"] = p["pdf"] if pub.pdf else None
        pidx["papers"].append(q)
        if pub.pdf and p["pdf"]:
            src = cfg.out_dir / "site" / "data" / p["pdf"]
            (data / "papers").mkdir(parents=True, exist_ok=True)
            shutil.copyfile(src, data / p["pdf"])
    every_lean = all(p.publish.lean for p in cfg.papers)
    pidx["findings"] = {"total": index["findings"]["total"],
                        "general": [_public_finding(f, ["id", "tier", "code", "subject",
                                                        "message", "trigger", "dismissed",
                                                        "dismissal_stale", "occurrences",
                                                        "occurrences_complete", "at",
                                                        "resolved"], every_lean)
                                    for f in index["findings"]["general"]]}
    pidx["claims"] = [_pick(c, ["id", "paper", "number", "title", "kind", "scope", "unit",
                                "parent", "step_review", "status", "status_code", "class", "anchor", "counts",
                                "file"]) for c in index["claims"]]
    pidx["units"] = index.get("units") or {}
    write_json(data / "index.json", pidx, indent=None)
    # Definitions expanded at their applications, and a declaration's equations after its first
    # 64, are written on their own, and only those that a published statement or declaration
    # refers to (`mf.split_expansions`).
    expansions: dict[str, dict] = {}
    pins = mf.fingerprints(store)
    for name, chunk in chunks.items():
        pc = public_claim(chunk, pubs[chunk["paper"]])
        if (ref_chunks.get(name) or {}).get("references"):
            pc["references"] = ref_chunks[name]["references"]
        write_json(data / "claims" / name, share(mf.split_expansions(pc, expansions, pins)),
                   indent=None)
    # Declarations are shared between papers: their Lean text and review texts are exported only
    # when every paper allows it. A redacted record is a different record, so it gets its own key.
    shown = [p for p in cfg.papers if paper is None or p.id == paper]
    lean_ok = all(p.publish.lean for p in shown)
    rev_ok = all(p.publish.reviews for p in shown)
    # A review of a declaration quotes its Lean: its text needs the Lean published too.
    rev_text_ok = rev_ok and lean_ok
    rekey = {}
    for key, d in store.items():
        q = _pick(d, DECL_KEYS_LEAN if lean_ok else DECL_KEYS_MIN)
        q["review"] = _reviews(d.get("review"), rev_text_ok)
        q = mf.split_expansions(q, expansions, pins)
        new = mf.record_key(q)
        rekey[key] = new
        write_json(data / "decls" / f"{new}.json", q, indent=None)
    for name in chunks:
        path = data / "claims" / name
        c = json.loads(path.read_text(encoding="utf-8"))
        c["decls"] = {n: rekey[k] for n, k in c["decls"].items()}
        write_json(path, c, indent=None)
    for key, x in expansions.items():
        write_json(data / "expansions" / f"{key}.json", x, indent=None)
    # What changed since the release before, with what the papers publish.
    from . import changes as chg
    from .pipeline import release_changes
    unavailable = []
    doc = release_changes(cfg, relrec["release"], unavailable)
    if doc is not None:
        write_json(data / "changes.json", chg.public(doc, pubs, lean_ok, rev_ok, paper),
                   indent=None)
        pidx["changes"] = "data/changes.json"
        write_json(data / "index.json", pidx, indent=None)
    elif unavailable:
        pidx["changes_unavailable"] = unavailable[0]
        write_json(data / "index.json", pidx, indent=None)
    # The search index, with only what each paper allows.
    srch = mf.search_index(index, chunks)
    pub_search = {"claims": [], "decls": srch["decls"] if lean_ok else []}
    for c in srch["claims"]:
        pub = pubs[c["paper"]]
        pub_search["claims"].append({**c, "statement": c["statement"] if pub.source_text else "",
                                     "lean": c["lean"] if pub.lean else []})
    write_json(data / "search.json", pub_search, indent=None)
    # The map of the formalisation, as the build wrote it, within the publication settings.
    pidx.update(public_map(cfg, data, relrec["release"], paper, set(chunks_ids(chunks)),
                           with_changes=doc is not None))
    write_json(data / "index.json", pidx, indent=None)
    if found:
        content_mod.write(data, found)
        pidx.update({k: v for k, v in content_mod.apply(pidx, {}, found)[0].items()
                     if k in ("retrieval", "numbering")})
        write_json(data / "index.json", pidx, indent=None)
    # The workspace records the auditors accepted, with what each paper publishes, and what Lean
    # says of them now when the Lean project is the one the release was built from; and the
    # main results the auditors saved, which it adds to the index written above.
    from . import published_work
    paper_of = {c["id"]: c["paper"] for c in chunks.values()}
    try:
        published_work.write(data, cfg.out_dir, lambda cid: pubs[paper_of[cid]],
                             cfg.out_dir / "sources", built_lean_root(cfg, record))
    except published_work.PublishError as e:
        shutil.rmtree(out)
        raise ExportError(str(e)) from None
    # The semantic summary, computed from the records just published (`semantic.py`), so that
    # nothing the export leaves out is counted; it says what each paper's settings withhold.
    from . import semantic
    semantic.refresh(data, cfg.author, {p.id: [k for k in semantic.WITHHOLDS
                                               if not getattr(p.publish, k)] for p in shown})
    from . import audit
    arx = [p.source["arxiv"] for p in shown if p.source.get("arxiv")]
    desc = audit.descriptor(
        json.loads((data / "index.json").read_text(encoding="utf-8")), cfg.lean_root,
        author=cfg.author,
        paper_url=f"https://arxiv.org/abs/{arx[0]}" if len(shown) == 1 and arx else None,
        data=data)
    validate(desc, "audit")
    write_json(out / audit.NAME, desc)
    large = too_large(out, desc.get("data") or "data/index.json")
    if large:
        shutil.rmtree(out)
        raise ExportError("export refused: a site reading this audit refuses a file larger than "
                          "it reads, and these are:\n  " + "\n  ".join(large))
    texts, hashes = private_inputs(cfg)
    strings = (other_papers_material(cfg, paper, full_index, full_chunks, full_store)
               if paper is not None else [])
    leaks = scan(out, texts, hashes, cfg.inventory, strings)
    if leaks:
        shutil.rmtree(out)
        raise ExportError("export blocked; private material found:\n  " + "\n  ".join(leaks))
    return {"release": relrec["release"], "evidence": relrec["evidence"], "out": out}
