"""The comparison of a claim with its Lean, as one JSON document (`machinechecked compare`), and
targeted queries about the declarations it involves.

A comparison packet is read from a build's site data (`<work dir>/site/data/`, written by
`view`, `build` and the full assessment): the claim's complete printed passage with its source
and how it was obtained, every linked declaration's complete statement, the definitions those
statements use, and, at the informed stage, what people have recorded about the correspondence.
It reuses the records the reader shows; it runs no Lean and changes no file.

A packet is filtered by stage before it is returned. `read` holds the paper only: the passage,
with the paper's `\\lean{...}` tags removed, since they name declarations. `compare` adds the
formal material and its mechanical structure: statements, binders, definitions, Lean's checks,
and the operations Lean totalises in a locked statement (`totalisations`). `informed` adds prior
interpretations: correspondence notes, review reports and markers, symbol links, statuses and
the assessment's findings with their dismissals, and, when a workspace is named, its auditor's
requirements of the claim with the passages that govern them and their alignment with Lean. Independent review uses `read` before its
reading is locked and `compare` before its verdict; any other use is an informed investigation.

What a build does not hold is said, not implied: a section the stage withholds is listed in
`retrieval.withheld`, content not extracted yet in `retrieval.unavailable` (with the issue that
owns it), and a list cut by `limit` gives the cursor that continues it. Passages and linked
statements are never cut; a proof step's context in the proof is kept to its first 20000
characters, and a passage whose context was cut says where.
"""

from __future__ import annotations

import difflib
import json
import re
from pathlib import Path

from . import manifest as mf
from .numbering import suspect as nb_suspect

PACKET_SCHEMA = "machinechecked/compare@1"
QUERY_SCHEMA = "machinechecked/query@1"
STAGES = ("read", "compare", "informed")

# What each stage shows, cumulatively.
CONTAINS = {"read": ["paper"], "compare": ["paper", "Lean"],
            "informed": ["paper", "Lean", "prior interpretations"]}

# Content the packet's shape provides for but the engine does not extract yet, by owner issue.
NOT_EXTRACTED = [
    {"what": "standing assumptions and definitions the passage refers to", "owner": "#69"},
    {"what": "typed facts inside proofs", "owner": "#145",
     "request": "`compare --query proof-facts NAME` reads one proof on request"},
]

# The constants Lean generates for a declaration (equations, matchers, auxiliary proofs).
GENERATED = re.compile(r"_.*|match_\d+|proof_\d+|eq_\d+|eq_def|eq_unfold")

# The paper's tags that name Lean declarations (prooflens.sty, and the blueprint's).
LEAN_TAGS = re.compile(r"\\(?:lean|leanok|mathlibok|notready)\b\*?(?:\s*\{[^{}]*\})?")

# The PDF extraction keeps this many characters of a statement (`pdfclaims.py`).
PDF_TEXT_CHARS = 4000


class CompareError(RuntimeError):
    """A request that cannot be answered from this build, with what it might have meant."""

    def __init__(self, message: str, kind: str = "unknown", candidates: list | None = None):
        super().__init__(message)
        self.kind = kind
        self.candidates = candidates or []

    def to_json(self) -> dict:
        return {"kind": self.kind, "message": str(self), "candidates": self.candidates}


def _text(seg) -> str:
    return (seg or {}).get("text", "") if isinstance(seg, dict) else str(seg or "")


def _generated(name: str, owner: str) -> bool:
    rest = name[len(owner) + 1:] if name.startswith(owner + ".") else ""
    return bool(rest) and all(GENERATED.fullmatch(c) for c in rest.split("."))


def resolve_claim(claims: list[dict], query: str, release: str | None) -> str:
    """The id of the one claim of `claims` (of release `release`) that `query` names: its id,
    its key within the paper (`thm:main`) or its printed number (`Theorem 2.1`)."""
    q = str(query or "").strip()
    if any(c["id"] == q for c in claims):
        return q
    norm = lambda s: re.sub(r"\s+", " ", str(s or "")).strip().lower()
    for match in (lambda c: c["id"].split(":", 1)[-1] == q,
                  lambda c: norm(c.get("number")) == norm(q)):
        found = [c["id"] for c in claims if match(c)]
        if len(found) == 1:
            return found[0]
        if found:
            raise CompareError(f"{q!r} names {len(found)} claims; give its id", "ambiguous",
                               found)
    near = difflib.get_close_matches(q, [c["id"] for c in claims], n=5, cutoff=0.3)
    raise CompareError(f"no claim {q!r} in release {release}", "unknown-claim", near)


class Site:
    """The claims, declaration records and review queue of one build's site data."""

    def __init__(self, data_dir: Path):
        self.data = Path(data_dir)
        p = self.data / "index.json"
        if not p.exists():
            raise CompareError("no build here: run `machinechecked view` or `machinechecked "
                               "build` first", "no-build")
        self.index = json.loads(p.read_text(encoding="utf-8"))
        self.claims = list(self.index.get("claims") or [])
        self._by_id = {c["id"]: c for c in self.claims}
        self._chunks: dict[str, dict | None] = {}
        self._store: dict[str, dict] | None = None

    def snapshot(self) -> dict:
        """What this build is: its release and evidence, the project's commit and each paper's
        revision and PDF checksum."""
        proj = self.index.get("project") or {}
        return {"release": self.index.get("release"), "evidence": self.index.get("evidence"),
                "mode": self.index.get("mode") or "full",
                "project": {k: proj.get(k) for k in ("name", "commit", "repository")
                            if proj.get(k) is not None},
                "papers": [{k: p.get(k) for k in ("id", "title", "revision", "pdf_sha256")
                            if p.get(k) is not None}
                           for p in self.index.get("papers") or []]}

    def chunk(self, cid: str) -> dict | None:
        """A claim's full record."""
        if cid not in self._chunks:
            meta = self._by_id.get(cid)
            p = meta and self.data / "claims" / meta["file"]
            from .shared_terms import expand
            self._chunks[cid] = (expand(json.loads(p.read_text(encoding="utf-8")))
                                 if p and p.exists() else None)
        return self._chunks[cid]

    def resolve_claim(self, query: str) -> str:
        """The id of the claim `query` names: its id, its key within the paper (`thm:main`) or
        its printed number (`Theorem 2.1`)."""
        return resolve_claim(self.claims, query, self.index.get("release"))

    def store(self) -> dict[str, dict]:
        """Every declaration record of the build, by name."""
        if self._store is None:
            self._store = {}
            for p in sorted((self.data / "decls").glob("*.json")):
                try:
                    rec = json.loads(p.read_text(encoding="utf-8"))
                except (OSError, ValueError):
                    continue
                if rec.get("name"):
                    self._store.setdefault(rec["name"], {**rec, "_key": p.stem})
        return self._store

    def script_owners(self) -> dict[str, str]:
        """The declaration each tactic-default script of the store belongs to: the one whose
        type has the default (`targets.script_owners`)."""
        if not hasattr(self, "_scripts"):
            from .targets import script_owners
            self._scripts = script_owners(self.store().values())
        return self._scripts

    def generated(self, name: str, owner: str) -> bool:
        """Whether `name` is a constant Lean generated for `owner`: by its name (`_generated`),
        or, for the tactic script of a tactic default, by the records, whatever its name."""
        return _generated(name, owner) or self.script_owners().get(name) == owner

    def queue(self) -> dict | None:
        p = self.data / "review-queue.json"
        return json.loads(p.read_text(encoding="utf-8")) if p.exists() else None

    def lean_index(self) -> list[dict]:
        p = self.data / "lean-index.json"
        try:
            return json.loads(p.read_text(encoding="utf-8")) if p.exists() else []
        except ValueError:
            return []

    def retrieval(self):
        """The build's content index of every project declaration (`retrieval.py`), or None
        when the build has none (no Lean was read, or a build before it existed)."""
        if not hasattr(self, "_retrieval"):
            from .retrieval import Retrieval
            p = self.data / "retrieval.json"
            try:
                self._retrieval = Retrieval.from_export(json.loads(p.read_text(encoding="utf-8")))
            except (OSError, ValueError, KeyError):
                self._retrieval = None
        return self._retrieval

    def numbering(self) -> dict | None:
        """The project's references to the paper's numbers (`numbering.py`)."""
        p = self.data / "numbering.json"
        try:
            return json.loads(p.read_text(encoding="utf-8")) if p.exists() else None
        except ValueError:
            return None

    def references(self, ch: dict) -> list[dict]:
        """The claim's references to the paper's numbers (`content.claim_references`), each that
        disagrees with the paper given its counterpart through the version maps the auditors'
        workspaces keep now (`version_map.kept_numbering`), which may be newer than the build."""
        refs = ch.get("references") or []
        if not any(nb_suspect(o) for o in refs):
            return refs
        from copy import deepcopy
        from . import numbering as nb
        from .version_map import kept_numbering
        pid = ch.get("paper")
        paper = next((p for p in self.index.get("papers") or [] if p.get("id") == pid), {})
        nmap = kept_numbering(self.data.parent.parent, pid, self.index.get("release"),
                              paper.get("revision"))
        if nmap is None:
            return refs
        refs = deepcopy(refs)
        for o in refs:
            src = (o.get("current") or {}).get("source")
            if isinstance(src, dict) and src.get("kept"):
                o.pop("current")  # read again from the maps kept now
        claims = [c for c in self.claims if c.get("paper") == pid]
        nb.resolve([o for o in refs if nb.suspect(o)], nmap,
                   nb.inventory(claims, True)["statements"])
        return refs

    def proposal(self, cid: str) -> dict | None:
        """The verdict the author proposes for proof step `cid` (`steps.proposal`), kept apart
        from its record (`data/proposals/<file>`); None when there is none. For the informed
        stage only: the read and compare stages never read it."""
        meta = self._by_id.get(cid)
        p = self.data / "proposals" / meta["file"] if meta else None
        try:
            rec = json.loads(p.read_text(encoding="utf-8")) if p and p.is_file() else None
        except ValueError:
            return None
        return rec.get("proposed") if isinstance(rec, dict) else None

    def part(self, key: str) -> dict | None:
        """A part stored on its own under its key (`data/expansions/<key>.json`,
        `manifest.split_expansions`): a definition expanded at an application, or a page of a
        declaration's equations. None when the build has no such part."""
        if not re.fullmatch(r"[0-9a-f]{24}", str(key or "")):
            return None
        p = self.data / "expansions" / f"{key}.json"
        try:
            return json.loads(p.read_text(encoding="utf-8")) if p.exists() else None
        except ValueError:
            return None


# -- the paper ---------------------------------------------------------------------------------

def context_cut_reason(cut: dict) -> str:
    """Where a proof step's context in the proof was cut (`steps.cut_text`), in words."""
    if not cut.get("line"):
        # Evidence written before cuts were recorded does not say where.
        return f"its context in the proof keeps only its first {cut.get('kept')} characters"
    return (f"its context in the proof is cut at {cut.get('file')}:{cut['line']}, after the "
            f"first {cut.get('kept')} of its {cut.get('chars')} characters (it runs to line "
            f"{cut.get('end_line')})")


def passage(ch: dict, stage: str) -> dict:
    """A claim's printed passage, complete, with where it is and how it was obtained. A passage
    the build does not hold is `available: false`, with its source reference. Where the text
    comes from (`quality`) and how precisely it is placed (`source.position`) are separate
    facts: a paper read from its PDF gives text extracted from the PDF; a LaTeX paper gives its
    source text, placed exactly by its anchor or approximately (a proof step located by its
    line). A proof step's context in the proof that the build holds only in part makes the
    passage `complete: false`, with where it was cut (`context_cut`)."""
    anchor = ch.get("anchor") or {}
    approx = anchor.get("kind") in ("approximate", "pdf")
    from_pdf = ((ch.get("source_evidence") or {}).get("state") == "pdf-only"
                or anchor.get("kind") == "pdf")
    text = ch.get("statement_tex")
    quality = "text extracted from the PDF" if from_pdf else "LaTeX source"
    if not text and anchor.get("statement"):
        # Only an anchor found in the PDF keeps its text apart from `statement_tex`.
        text, quality = anchor["statement"], "text extracted from the PDF"
    begin, end = anchor.get("begin") or [None], anchor.get("end") or [None]
    source = {"file": anchor.get("file") or ch.get("location"), "line": anchor.get("line"),
              "label": anchor.get("label"), "page": begin[0], "page_end": end[0],
              "position": "approximate" if approx else "exact" if anchor else None,
              "sha256": ch.get("source_sha256") or anchor.get("source_sha256")}
    out = {"claim": ch["id"], "number": ch.get("number"), "heading": ch.get("heading"),
           "source": {k: v for k, v in source.items() if v is not None}}
    st = ch.get("step")
    if st:
        # A proof step is read in its proof: what the proof has fixed before it, and how it
        # is used after it. Its question is whether the printed step holds.
        par = st.get("parent") or {}
        out["step"] = {"unit": st.get("unit"),
                       "parent": {k: par.get(k) for k in ("id", "number") if par.get(k)},
                       "question": "Does the printed step hold, in its context?"}
        if st.get("parent_candidates"):
            # Its proof names no statement and follows an aside: either may be the one proved.
            out["step"]["parent_candidates"] = [{k: c.get(k) for k in ("id", "number")}
                                                for c in st["parent_candidates"]]
        if ch.get("context_tex"):
            out["context"] = ch["context_tex"]
            if ch.get("context_cut"):
                out["context_cut"] = ch["context_cut"]
    parts = [{k: p.get(k) for k in ("file", "start_line", "end_line", "macro", "text")
              if p.get(k) is not None} for p in ch.get("source_parts") or []]
    if not text and parts:
        # A pin of several passages holds each one's source text, the claim's own first.
        text, quality = parts[0]["text"], "LaTeX source"
    if not text:
        return {**out, "available": False, "text": None,
                "reason": "the build holds no printed text for this claim; read it in the paper "
                          "at the source given"}
    cuts = []
    if quality.startswith("text extracted") and len(text) >= PDF_TEXT_CHARS:
        cuts.append(f"the PDF extraction keeps the first {PDF_TEXT_CHARS} characters of a "
                    "statement")
    if out.get("context_cut"):
        cuts.append(context_cut_reason(out["context_cut"]))
    complete = not cuts
    removed = []
    if stage == "read" and LEAN_TAGS.search(text):
        text = re.sub(r"[ \t]{2,}", " ", LEAN_TAGS.sub("", text)).strip()
        removed.append("the paper's \\lean{...} tags, which name Lean declarations")
    out.update(available=True, text=text, quality=quality, complete=complete)
    own = ch.get("states")
    if isinstance(own, dict) and isinstance(own.get("text"), str):
        # A claim cut from a longer passage: the lines it states, which its pin holds; the
        # rest of the passage is its context.
        part = own["text"]
        if stage == "read" and LEAN_TAGS.search(part):
            part = re.sub(r"[ \t]{2,}", " ", LEAN_TAGS.sub("", part)).strip()
        out["states"] = {**{k: own.get(k) for k in ("file", "start_line", "end_line")},
                         "text": part}
    if parts:
        if stage == "read":
            for part in parts:
                if LEAN_TAGS.search(part["text"]):
                    part["text"] = re.sub(r"[ \t]{2,}", " ",
                                          LEAN_TAGS.sub("", part["text"])).strip()
                    if not removed:
                        removed.append("the paper's \\lean{...} tags, which name Lean "
                                       "declarations")
        out["parts"] = parts
    if not complete:
        out["reason"] = "; ".join(cuts) + "; read the rest in the paper at the source given"
    if removed:
        out["removed"] = removed
    return out


# -- the Lean ----------------------------------------------------------------------------------

def _statement(st: dict | None) -> dict | None:
    """A statement in full: its exact text, its binders and conclusion with their expression
    identifiers, and the whole of it as one tree (`tree`), with where each variable stands."""
    if not st:
        return None
    exact = st.get("exact")
    return {"text": _text(exact) if exact else None, "exact": exact,
            "binders": [{k: b.get(k) for k in ("id", "name", "role", "binder", "supplies", "type")
                         if b.get(k) is not None} for b in st.get("binders") or []],
            "conclusion": st.get("conclusion"), "tree": st.get("tree"),
            "closure": list(st.get("closure") or []), "fingerprint": st.get("fingerprint")}


def _with_objects(decls: list[dict], derivations=()) -> list[dict]:
    """The declarations with the objects of each statement and what the statement says about
    each, by where it stands (`objects.objects`), `derivations` (results cited for objects in a
    workspace) included only with the object each names."""
    from .objects import objects
    from .readable import readable
    for d in decls:
        st = d.get("statement")
        if isinstance(st, dict):
            st["objects"] = objects(st, d.get("name"), derivations)
            # The statement as the reader shows it, read as mathematics, with the same cited
            # results on their objects.
            st["readable"] = readable(st, d.get("name"), derivations)
    return decls


def _link(l: dict, role: str) -> dict:
    out = {"id": f"decl:{l['name']}", "name": l["name"], "role": role,
           "kind": l.get("kind"), "module": l.get("module"), "path": l.get("path"),
           "range": l.get("range"), "fingerprint": l.get("fingerprint"),
           "linked_by": l.get("source"), "doc": l.get("doc"),
           "statement": _statement(l.get("statement")),
           "lean": {"axioms": l.get("axioms"), "sorry": l.get("sorry"),
                    "errors": l.get("errors") or []}}
    if role == "candidate" and l.get("why"):
        out["why"] = l["why"]
    if out["statement"] is None:
        out["unavailable"] = "Lean did not check this declaration in this build, so its " \
                             "statement is not known"
    return out


def _step_decls(ch: dict) -> list[dict]:
    """A proof step's Lean: the declarations linked as establishing it, then those of the
    different formal route used instead (which do not state it)."""
    st = ch.get("step") or {}
    return [_link(l, "establishes the step") for l in st.get("links") or []] + \
        [_link(l, "formal route used instead") for l in (st.get("route") or {}).get("links") or []]


def step_lean(ch: dict) -> dict[str, bool]:
    """Whether a proof step has Lean for step 2 to show (#740): declarations linked as
    establishing it (`lean_linked`), and a different formal route used instead (`route_linked`).
    Two facts of the build that name no declaration and record no one's reading, so the read
    stage gives them too."""
    st = ch.get("step") or {}
    return {"lean_linked": bool(st.get("links")),
            "route_linked": bool((st.get("route") or {}).get("links"))}


def _clause(cl: dict, stage: str = "informed", claim: str | None = None,
            clauses: list | None = None) -> dict:
    """A locked statement of `claim` (whose clauses are `clauses`), named neutrally by its place
    among them (`position`), with its complete statement and the check of the proposition itself.
    A declared correction or special case of a printed clause says which, by that clause's place
    (`correction`). The rest is the outcome the author gives it, shown at the informed stage only,
    after the verdict: the author's name for the clause (`clause`, `label`), the theorems that
    prove, refute or witness it (`accept`, `refute`, `witness`, `proofs`, and their checks in
    `lean`), and the printed clause and kind of a correction by the author's names."""
    from .review_queue import clause_position
    clauses = clauses or []
    checks = cl.get("checks")
    out = {"id": f"decl:{cl.get('spec')}", "name": cl.get("spec"), "role": "locked statement",
           "position": clause_position(claim, clauses, cl) if claim else None,
           "statement": _statement(cl.get("statement")),
           "lean": checks if stage == "informed" else
           {k: v for k, v in (checks or {}).items() if k == "spec"}}
    rel = next((r for r in ("corrects", "restricts") if cl.get(r)), None)
    if rel:
        out["correction"] = {"relation": rel, "of_clause": clause_position(claim, clauses, cl[rel])
                             if claim else None}
    if stage != "informed":
        return out
    proofs = cl.get("proofs") or {}
    out.update({"clause": cl.get("name"), "label": cl.get("label"),
                "accept": cl.get("accept"), "refute": cl.get("refute"),
                "corrects": cl.get("corrects"), "restricts": cl.get("restricts"),
                "kind": cl.get("kind"), "witness": cl.get("witness"),
                "proofs": {k: {x: v.get(x) for x in ("name", "module", "range", "axioms", "sorry",
                                                      "errors") if x in v}
                           for k, v in proofs.items() if isinstance(v, dict)}})
    return out


def totalisations(ch: dict, cl: dict) -> list[dict]:
    """The operations Lean totalises in a locked statement `cl` of the claim record `ch`, as the
    assessment's totalisation warnings read them from the Lean alone: the operation, the type it
    is taken in, where it is applied (`at`, and the sub-term there, `subterms`) and what Lean
    gives it outside its domain (`message`). Every warning is listed, whatever has been decided
    about it. What carries a judgement is left to the informed stage: a dismissal, whether the
    engine finds the hypotheses supply the operation's conditions, the warning's state."""
    k = next((i for i, x in enumerate(ch.get("clauses") or []) if x is cl), None)
    if k is None:
        return []
    out = []
    for f in ch.get("findings") or []:
        if f.get("code") != "totalised" or f.get("subject") != f"{ch['id']}#{k}":
            continue
        occ = (f.get("occurrences") or [None])[0] or {}
        out.append({"operation": f.get("trigger"), "message": f.get("message"),
                    **{key: occ[key] for key in ("type", "at", "subterms")
                       if occ.get(key) is not None}})
    return out


def _with_totalisations(d: dict, ch: dict, cl: dict) -> dict:
    """A locked statement's declaration with its totalisations (`totalisations`), if any."""
    found = totalisations(ch, cl)
    return {**d, "totalised": found} if found else d


def _definition(rec: dict, stage: str, site: Site | None = None) -> dict:
    out = {"id": f"def:{rec['name']}", "name": rec["name"], "kind": rec.get("kind"),
           "module": rec.get("module"), "range": rec.get("range"), "doc": rec.get("doc"),
           "fingerprint": rec.get("fingerprint"),
           "signature": _text(rec.get("signature")) or None,
           "value": _text(rec.get("value")) or None, "uses": list(rec.get("uses") or []),
           "expansion": "generic",
           "note": "the definition as declared; `lean.expansions` gives it at the arguments of "
                   "each application a statement or body here makes, and `--query expansion KEY` "
                   "any expansion by its key"}
    out.update(_says(rec, site))
    out.update(_made_of(rec))
    # A structure, an inductive or an axiom has no body, but its authored source is read the
    # same way: a structure's fields as written, with their docstrings.
    if "lean_source" not in out and rec.get("lean_source") is not None:
        out["lean_source"] = rec["lean_source"]
    if out.get("structure") and site is not None:
        out["structure"] = _with_field_docs(out["structure"], site)
    if stage == "informed" and rec.get("review") is not None:
        out["review"] = rec["review"]
    return out


def _says(rec: dict, site: Site | None = None) -> dict:
    """What a definition says, from its declaration record, as the reader shows it (#97):
    `defined_by` (`body` or `equations`), its parameters, body and result type, or every
    equation Lean derives for it, each `{name, statement, params, equation}` (with those stored
    in pages of their own, `equations_more`, read from `site`), and its authored source. A page
    the build does not hold is listed in `equations_unavailable`. The applications inside a body
    refer to their expansions by key (`_expansions`)."""
    if "defined_by" not in rec:
        return {}
    out = {k: rec[k] for k in ("defined_by", "params", "body", "result", "equation_names",
                               "equations_omitted", "definition_error", "lean_source")
           if rec.get(k) is not None}
    if rec.get("equations") is not None:
        eqs, gone = list(rec["equations"]), []
        for ref in rec.get("equations_more") or []:
            page = site.part(ref.get("key")) if site else None
            if page is None:
                gone.append({"name": ref.get("name"), "key": ref.get("key"),
                             "available": False})
            else:
                eqs += page.get("equations") or []
        out["equations"] = eqs
        if gone:
            out["equations_unavailable"] = gone
    return out


def _made_of(rec: dict) -> dict:
    """What a structure is made of (`structure`, its fields grouped into those it declares and
    those it inherits from each parent, `objects.structure_view`), and what a construction's
    value carries (`result_properties`: the fields of its value, established by the
    definition), from the declaration record, with any failure to read them."""
    from .objects import structure_view
    out = {k: rec[k] for k in ("structure_error", "result_properties",
                               "result_properties_omitted", "result_properties_error")
           if rec.get(k) is not None}
    view = structure_view(rec)
    if view is not None:
        out["structure"] = view
    return out


def _with_field_docs(view: dict, site: Site) -> dict:
    """A structure view (`objects.structure_view`) with each field's docstring (`doc`), read
    from the record of the field's projection, where the build holds one with a docstring."""
    store = site.store()
    fields = []
    for f in view.get("fields") or []:
        doc = (store.get(f.get("projection") or "") or {}).get("doc")
        fields.append({**f, "doc": doc} if doc and "doc" not in f else f)
    return {**view, "fields": fields}


def _expansions(site: Site, parts: list) -> list[dict]:
    """The expansions `parts` (a packet's declarations and definitions) refer to by key, in the
    order they occur: each a definition at the arguments of one application in a statement or a
    body, as the reader shows it, `{key, at, id, name, fingerprint, args, defined_by, ...}`. An
    expansion's own applications stay references (`--query expansion KEY` gives each); one the
    build does not hold is `{key, available: false}`."""
    keys: dict[str, None] = {}

    def walk(o):
        if isinstance(o, dict):
            if mf.is_expansion_ref(o):
                keys.setdefault(o["key"])
            else:
                for v in o.values():
                    walk(v)
        elif isinstance(o, list):
            for v in o:
                walk(v)
    walk(parts)
    out = []
    for k in keys:
        x = site.part(k)
        out.append({"key": k, **x} if x is not None else
                   {"key": k, "available": False, "reason": "this build holds no file for it"})
    return out


def _definitions(site: Site, ch_list: list[dict], names: list[str], stage: str,
                 owners: tuple = (), covered: dict | None = None) -> list[dict]:
    """The records of `names` (each statement's closure), in order, each with the constants
    Lean generated for it; then every project constant those records use (in a type, a value, a
    binder's or a field's type), transitively, that `names` left out, each with the definition
    it was reached through (`reached_through`). So a reviewer, who cannot open the sources, is
    shown every constant the Lean they compare mentions; the constants of the project's other
    dependencies (`dependency_uses`, not Mathlib's or Lean's) are listed too, each with its
    package and signature, or by name with why when the probe could not describe it. `covered`
    names the constants a
    structure's unit reviews with it (its constructor and projections), each with its
    structure, which they are listed as generated for."""
    covered = covered or {}
    store = site.store()
    keys = {}
    for ch in ch_list:
        keys.update(ch.get("decls") or {})

    def record(n):
        rec = store.get(n)
        if rec is None and n in keys:
            p = site.data / "decls" / f"{keys[n]}.json"
            rec = json.loads(p.read_text(encoding="utf-8")) if p.exists() else None
        return rec

    out, seen = [], set()
    todo = [(n, None, False) for n in names]
    while todo:
        n, via, dep = todo.pop(0)
        if n in seen:
            continue
        seen.add(n)
        rec = record(n)
        if rec is None:
            if via is None:
                out.append({"id": f"def:{n}", "name": n, "available": False,
                            "reason": "this build holds no record of it"})
            elif dep:
                out.append({"id": f"def:{n}", "name": n, "dependency": None,
                            "reached_through": via, "available": False,
                            "reason": "not shown: a constant of another dependency that this "
                                      "build could not describe"})
            continue
        if rec.get("dependency") is not None and rec.get("error"):
            # A constant of another dependency the probe could not describe: named, with why,
            # so that the report records what the reviewer was not shown (#801).
            out.append({"id": f"def:{n}", "name": n, "kind": rec.get("kind"),
                        "module": rec.get("module"), "dependency": rec["dependency"],
                        "reached_through": via, "available": False,
                        "reason": f"not shown: its signature could not be printed "
                                  f"({rec['error']})"})
            continue
        d = _definition(rec, stage, site)
        d["generated_for"] = covered.get(n) or next((m for m in [*owners, *names]
                                                     if m != n and site.generated(n, m)), None)
        if via is not None:
            d["reached_through"] = via
        if rec.get("dependency") is not None:
            d["dependency"] = rec["dependency"]
        out.append(d)
        todo += [(u, n, False) for u in rec.get("uses") or [] if u not in seen]
        # The constants of the project's other dependencies (not Mathlib, not Lean's own) it
        # uses, which a reviewer could not otherwise see (#801).
        todo += [(u, n, True) for u in rec.get("dependency_uses") or [] if u not in seen]
    return out


def _page(items: list[dict], limit: int | None, after: str | None) -> tuple[list[dict], dict]:
    start = 0
    if after:
        ids = [x["id"] for x in items]
        if after not in ids:
            raise CompareError(f"cursor {after!r} is not an item of this list", "bad-cursor")
        start = ids.index(after) + 1
    part = items[start:start + limit] if limit else items[start:]
    more = start + len(part) < len(items)
    return part, {"total": len(items), "returned": len(part), "complete": not more and not start,
                  "after": after, "next": part[-1]["id"] if more and part else None}


# -- packets -----------------------------------------------------------------------------------

def _informed(ch: dict) -> dict:
    """What people and the assessment have recorded about a claim."""
    return {"claim": ch["id"],
            "correspondence": ch.get("correspondence"), "reviews": ch.get("reviews") or [],
            "symbols": ch.get("symbols") or [],
            "clause_reviews": [{"clause": cl.get("name"), "spec": cl.get("spec"),
                                "spec_review": cl.get("spec_review"),
                                "def_reviews": cl.get("def_reviews"),
                                # What the author expects of the clause, and why (#650).
                                **{k: cl[k] for k in ("expect", "expect_reason", "reason")
                                   if cl.get(k)}}
                               for cl in ch.get("clauses") or []],
            "assessment": {k: ch.get(k) for k in ("status", "status_code", "class", "blockers",
                                                   "status_reason",
                                                   "findings", "scope", "scope_note",
                                                   "source_evidence", "source_matches")},
            **({"step": {k: (ch["step"] or {}).get(k) for k in ("correspondence", "route",
                                                                 "review")}}
               if ch.get("step") else {})}


# What a packet with locked statements leaves out before the verdict, besides the
# interpretations: the outcome the author gives each statement (`_clause`).
OUTCOME = {"section": "outcome", "reason": "the theorems the author gives to prove, refute or "
           "witness each locked statement, the author's names for its clauses, the kind and "
           "reason of a correction, and the state each clause is assessed in are shown after the "
           "verdict; a clause is named by its place among its claim's clauses"}


def _withheld(stage: str, outcome: bool = False) -> list[dict]:
    out = []
    if stage == "read":
        out.append({"section": "lean", "reason": "the Lean is shown after the reading is locked"})
    if stage in ("read", "compare"):
        out.append({"section": "interpretations", "reason": "correspondence notes, reviews, "
                    "symbol links, statuses, recorded requirements and connections between "
                    "objects are shown after the verdict"})
        if outcome:
            out.append(dict(OUTCOME))
    return out


def _head(site: Site, stage: str, request: dict) -> dict:
    if stage not in STAGES:
        raise CompareError(f"stage {stage!r} is not one of {', '.join(STAGES)}", "bad-stage")
    return {"schema": PACKET_SCHEMA, "request": request, "snapshot": site.snapshot(),
            "stage": stage, "contains": CONTAINS[stage]}


def _claim_ref(ch: dict) -> dict:
    return {k: ch.get(k) for k in ("id", "key", "paper", "number", "kind", "heading")
            if ch.get(k) is not None}


# Content a packet leaves to a targeted query, because it runs Lean.
ON_REQUEST = [{"what": "where each declaration is used, each application's arguments and the "
                       "source of each premise", "query": "uses"},
              {"what": "how each main result uses a linked declaration, and which claims' Lean "
                       "uses it", "query": "impact"}]


def _retrieval(stage: str, sections: list[str], page: dict | None, extra: list | None = None,
               outcome: bool = False):
    """What a packet holds and leaves out; `outcome` when it has locked statements, whose
    outcome the stage may withhold."""
    return {"included": sections, "withheld": _withheld(stage, outcome),
            "unavailable": ([] if stage == "read" else NOT_EXTRACTED) + (extra or []),
            "on_request": [] if stage == "read" else ON_REQUEST,
            "definitions": page}


def claim_packet(site: Site, claim: str, stage: str = "informed", limit: int | None = None,
                 after: str | None = None, reading: dict | None = None) -> dict:
    """The comparison packet of one claim: its passage, its linked declarations (and, from
    the compare stage, unconfirmed suggestions as candidates) and the definitions they use.
    `reading` is a workspace's reading of the claim (`requirements.reading`, with that
    workspace's `compositions` and `connections`, `workspace_reading`), included at the informed
    stage only."""
    cid = site.resolve_claim(claim)
    ch = site.chunk(cid)
    if ch is None:
        raise CompareError(f"{cid}: its record is missing from this build", "no-record")
    out = _head(site, stage, {"claim": claim, "stage": stage, "limit": limit, "after": after})
    out["claim"] = _claim_ref(ch)
    out["paper"] = {"passages": [passage(ch, stage)]}
    sections = ["paper"]
    page = None
    if stage != "read":
        decls = _step_decls(ch) if ch.get("step") else \
            [_link(l, "link") for l in ch.get("links") or []]
        decls += [_with_totalisations(_clause(cl, stage, ch["id"], ch.get("clauses")), ch, cl)
                  for cl in ch.get("clauses") or [] if cl.get("statement")]
        # Results an auditor cited for objects are prior interpretations: informed stage only.
        derived = ((reading or {}).get("derivations") or []) if stage == "informed" else []
        _with_objects(decls, derived)
        cands = _with_objects([_link(s, "candidate") for s in ch.get("suggestions") or []])
        names = [n for d in decls for n in ((d.get("statement") or {}).get("closure") or [])]
        names += [n for n in (ch.get("decls") or {}) if n not in names]
        defs, page = _page(_definitions(site, [ch], names, stage), limit, after)
        out["lean"] = {"declarations": decls, "candidates": cands, "definitions": defs,
                       "expansions": _expansions(site, [decls, defs]),
                       "references": site.references(ch)}
        num = site.numbering()
        if num and num.get("pattern"):
            out["lean"]["numbering"] = num["pattern"]
        sections.append("lean")
        if not decls:
            out["lean"]["note"] = ("no Lean is linked to this step: review the printed step "
                                   "itself" if ch.get("step") else
                                   "no declaration is linked to this claim")
    if stage == "informed":
        out["interpretations"] = _informed(ch)
        if ch.get("step"):
            out["interpretations"]["proposed"] = site.proposal(ch["id"])
        if reading is not None:
            reading = dict(reading)
            out["interpretations"]["compositions"] = reading.pop("compositions", [])
            out["interpretations"]["connections"] = reading.pop("connections", [])
            out["interpretations"]["derivations"] = reading.pop("derivations", [])
            out["interpretations"]["requirements"] = reading
        sections.append("interpretations")
    out["retrieval"] = _retrieval(stage, sections, page, outcome=any(
        cl.get("statement") for cl in ch.get("clauses") or []))
    return out


def workspace_reading(site: Site, work: Path, wid: str, claim: str,
                      root: Path | None = None) -> dict:
    """A workspace's reading of a claim, as `claim_packet` takes it: its requirements, witnesses,
    alignments and questions, its compositions, its connections between objects and the
    results it cites for objects, each as `workspace show` gives them."""
    from . import workspace as wsp
    from .connections import records
    from .objects import derivations
    from .targets import Snapshot
    cid = site.resolve_claim(claim)
    try:
        ws = wsp.read(wsp.find(work, wid))
    except wsp.WorkspaceError as e:
        raise CompareError(str(e), "unknown-workspace") from None
    v = wsp.view(ws, Snapshot(work / "site" / "data"), cid, root)
    c = v["claims"].get(cid) or {}
    return {"workspace": ws["id"], "reviewer": v["reviewer"], "mode": v["mode"],
            **(c.get("reading") or {"requirements": [], "witnesses": [], "alignments": [],
                                    "questions": []}),
            "compositions": c.get("compositions") or [],
            "connections": records(c.get("evidence")),
            "derivations": derivations(c.get("evidence"))}


DIGEST_COVERS = {"passage": "the passage, as this build pins it",
                 "notation": "the passage with the definitions of the notation macros it uses "
                             "(`notation_macros`), so that a changed definition reopens the "
                             "reading"}


def passage_digests(unit: dict, chunks: list[dict]) -> list[dict]:
    """For each claim of a review unit, the two digests a reviewer sees, each with what it
    covers: the passage's pin in this build (`passage`, the passage's `source.sha256`), and the
    digest a report on the unit pins and its marker records (`recorded`, the unit's
    `source_sha256`). They differ only when the passage uses notation macros the configuration
    lists: the recorded digest then covers their definitions too. Both are of this build's
    text."""
    rec = unit.get("source_sha256") or {}
    out = []
    for ch in chunks:
        got, pin = rec.get(ch["id"]), ch.get("source_sha256")
        if got is None:
            continue
        out.append({"claim": ch["id"], "passage": pin, "recorded": got, "same": got == pin,
                    "covers": DIGEST_COVERS["passage" if got == pin else "notation"]})
    return out


def unit_packet(site: Site, unit: dict, stage: str) -> dict:
    """The packet of one review unit at a stage of the protocol: the passages of every claim
    of the unit, and from the compare stage the unit's own Lean (a claim's confirmed links, a
    locked statement, or a definition) with the definitions it uses."""
    chunks = [site.chunk(c["id"]) for c in unit.get("claims") or []]
    out = _head(site, stage, {"unit": unit["id"], "stage": stage})
    # The unit's declaration names are Lean: not part of the read stage.
    keys = ("id", "kind", "unit", "parent", "papers") if stage == "read" else \
        ("id", "kind", "unit", "parent", "name", "lean", "route", "papers", "correction",
         "introduced_by")
    out["unit"] = {k: unit.get(k) for k in keys if unit.get(k) is not None}
    if out["unit"].get("correction"):
        # That it corrects a printed clause is the inventory's, and which one is given by its
        # place among its claim's clauses. The clause's name and the reason given for the
        # correction are the author's, shown with the author's review.
        cor = out["unit"]["correction"]
        out["unit"]["correction"] = dict(cor) if stage == "informed" else \
            {"relation": cor.get("relation"), "of_clause": cor.get("of_clause")}
    missing = [c["id"] for c, ch in zip(unit.get("claims") or [], chunks) if ch is None]
    chunks = [ch for ch in chunks if ch is not None]
    if unit["kind"] == "step" and chunks:
        out["unit"].update(step_lean(chunks[0]))
    out["claims"] = [_claim_ref(ch) for ch in chunks]
    out["paper"] = {"passages": [passage(ch, stage) for ch in chunks],
                    "complete": not missing, "missing": missing}
    digests = passage_digests(unit, chunks)
    if digests:
        out["paper"]["digests"] = digests
    if unit["kind"] == "def":
        out["paper"]["note"] = (f"a definition used by {len(unit.get('claims') or [])} claim(s); "
                                "every one of their passages is included")
        # Which passages define the notion and which only use it (#626), the defining first.
        names = set(unit.get("lean") or [unit.get("name")])
        for p, ch in zip(out["paper"]["passages"], chunks):
            p["role"] = passage_role(ch, names)
        out["paper"]["passages"].sort(key=lambda p: p["role"] != "defines")
    sections = ["paper"]
    page = None
    extra = []
    if stage != "read":
        decls, names = [], []
        if unit["kind"] == "step":
            for ch in chunks[:1]:
                decls += _step_decls(ch)
        elif unit["kind"] == "link":
            want = unit.get("lean") or []
            for ch in chunks:
                for l in ch.get("links") or []:
                    if l["name"] in want and not any(d["name"] == l["name"] for d in decls):
                        decls.append(_link(l, "link"))
        elif unit["kind"] == "spec":
            found = next(((ch, x) for ch in chunks for x in ch.get("clauses") or []
                          if x.get("spec") == unit["name"]), None)
            if found:
                d = _with_totalisations(_clause(found[1], stage, found[0]["id"],
                                                found[0].get("clauses")), found[0], found[1])
                decls.append(d)
                cor = out["unit"].get("correction")
                if cor and not cor.get("of_clause") and (d.get("correction") or {}).get(
                        "of_clause"):
                    # A queue written before it named the printed clause by its place.
                    cor["of_clause"] = d["correction"]["of_clause"]
        else:
            rec = site.store().get(unit["name"])
            if rec:
                decls.append({**_definition(rec, stage, site),
                              "role": "definition under review"})
                # A structure's unit covers its constructor and projections: listed first.
                covered = [n for n in unit.get("lean") or [] if n != rec["name"]]
                names = covered + sorted(m for m in site.store()
                                         if site.generated(m, rec["name"]) and m not in covered)
                names += [n for n in rec.get("uses") or [] if n not in names]
            # A definition only a correction uses (#617) is compared with the correcting
            # proposition, named by its place; its wording is the author's, after the verdict.
            for e in unit.get("introduced_by") or []:
                ch = site.chunk(e.get("claim")) or {}
                cls = ch.get("clauses") or []
                k = e.get("clause")
                if k and 0 < k <= len(cls) and cls[k - 1].get("statement"):
                    decls.append({**_clause(cls[k - 1], stage, ch["id"], cls),
                                  "role": "correction that uses it"})
        _with_objects(decls)
        for d in decls:
            names += [n for n in (d.get("statement") or {}).get("closure") or []
                      if n not in names]
        if not decls and unit["kind"] == "step":
            out["note"] = "no Lean is linked to this step: review the printed step itself"
        elif not decls:
            extra.append({"what": f"the Lean of {unit['id']}", "owner": None,
                          "reason": "this build holds no statement for it"})
        defs = _definitions(site, chunks, names, stage,
                            (unit["name"],) if unit["kind"] == "def" else (),
                            {n: unit["name"] for n in unit.get("lean") or []
                             if unit["kind"] == "def" and n != unit["name"]})
        out["lean"] = {"declarations": decls, "definitions": defs,
                       "expansions": _expansions(site, [decls, defs])}
        page = {"total": len(defs), "returned": len(defs), "complete": True, "after": None,
                "next": None}
        sections.append("lean")
    if stage == "informed":
        out["interpretations"] = {"author_review": unit.get("author_review") or [],
                                  "account": unit_account(unit, chunks),
                                  "refutation_scope": unit.get("refutation_scope") or [],
                                  "refuted_by": unit.get("refuted_by") or [],
                                  # A proof step's author's proposed verdict (#678).
                                  **({"proposed": site.proposal(chunks[0]["id"])
                                      if chunks else None} if unit["kind"] == "step" else {}),
                                  "claims": [_informed(ch) for ch in chunks]}
        sections.append("interpretations")
    # A definition only a correction uses withholds the correcting clause's outcome from step 2;
    # step 1 says nothing of it, so that it reads as any definition's (#617).
    out["retrieval"] = _retrieval(stage, sections, page, extra, outcome=unit["kind"] == "spec" or (
        stage == "compare" and bool(unit.get("introduced_by"))))
    return out


def unit_account(unit: dict, chunks: list[dict]) -> list[dict]:
    """The author's account of each clause a locked proposition's unit states, one per claim
    (`review_queue.clause_account`), read from the claims' records: shown after the verdict."""
    from .review_queue import clause_account
    if unit.get("kind") != "spec":
        return []
    return [{"claim": ch["id"], "lines": clause_account(ch["id"], cl, ch.get("clauses") or [])}
            for ch in chunks for cl in ch.get("clauses") or [] if cl.get("spec") == unit["name"]]


# -- targeted queries --------------------------------------------------------------------------

def _mentions(site: Site, name: str) -> list[dict]:
    """Declarations of the build whose statement mentions the constant `name`."""
    found: dict[str, dict] = {}

    def refs(seg) -> set:
        return {s.get("ref") for s in (seg or {}).get("segments") or [] if isinstance(s, dict)}

    for meta in site.claims:
        ch = site.chunk(meta["id"]) or {}
        for l in (ch.get("links") or []) + (ch.get("suggestions") or []):
            st = l.get("statement") or {}
            if name in refs(st.get("exact")) and l["name"] != name:
                found.setdefault(l["name"], {"id": f"decl:{l['name']}", "name": l["name"],
                                             "module": l.get("module"),
                                             "statement": _text(st.get("exact")),
                                             "complete": True, "claims": []})
                found[l["name"]]["claims"].append(ch["id"])
        for cl in ch.get("clauses") or []:
            st = cl.get("statement") or {}
            if cl.get("spec") and name in refs(st.get("exact")):
                found.setdefault(cl["spec"], {"id": f"decl:{cl['spec']}", "name": cl["spec"],
                                              "statement": _text(st.get("exact")),
                                              "complete": True, "claims": []})
                found[cl["spec"]]["claims"].append(ch["id"])
    for n, rec in site.store().items():
        if n not in found and n != name and name in refs(rec.get("signature")):
            found[n] = {"id": f"decl:{n}", "name": n, "module": rec.get("module"),
                        "statement": _text(rec.get("signature")), "complete": True,
                        "claims": []}
    # The build's content index holds every project declaration's complete statement and the
    # constants it mentions.
    ret = site.retrieval()
    if ret is not None:
        for d in ret.docs:
            n = d["name"]
            if n not in found and n != name and name in (d.get("uses") or []):
                found[n] = {"id": f"decl:{n}", "name": n, "module": d.get("module"),
                            "statement": d.get("type") or "", "complete": True, "claims": []}
        return sorted(found.values(), key=lambda r: r["name"])
    # An older build's index holds a preview of each type: a match there is a candidate whose
    # full statement `dependencies` (or `inspect`) gives.
    pat = re.compile(r"(?<![\w.])" + re.escape(name) + r"(?![\w])")
    short = name.rsplit(".", 1)[-1]
    spat = re.compile(r"(?<![\w.])" + re.escape(short) + r"(?![\w])")
    for d in site.lean_index():
        n = d.get("name")
        if not n or n in found or n == name:
            continue
        ty = d.get("type") or ""
        if pat.search(ty) or spat.search(ty):
            found[n] = {"id": f"decl:{n}", "name": n, "module": d.get("module"),
                        "statement": ty, "complete": d.get("type_complete", len(ty) < 300),
                        "claims": [],
                        "note": "a preview of the type, from the build's index of the project"}
    return sorted(found.values(), key=lambda r: r["name"])


QUERIES = {
    "definition": "a declaration's record: its type, its value or body, and the constants Lean "
                  "generated for it",
    "mentions": "the declarations whose statement mentions a constant",
    "search": "the project's declarations whose complete statements best match a claim's printed "
              "statement, a Lean expression or words, with the reasons for each",
    "dependencies": "what a declaration's statement and proof use (runs `inspect`)",
    "uses": "where a declaration is applied, and the source of each premise (with --in, inside "
            "one declaration or one application, with the context of each)",
    "proof-facts": "the typed facts inside a declaration's proof, each with its assumptions and "
                   "cases, a page at a time (with --in, those at or inside one position of the "
                   "proof, such as an application's; Lean reads each page once, and it is "
                   "cached)",
    "composition": "the auditors' compositions for a claim: the steps, the results each rests "
                   "on, substitutions, identifications, obligations and any Lean bridge",
    "connections": "the auditors' connections between objects for a claim: each relation with "
                   "its ends, scope, conditions and support, and whether it is current",
    "impact": "how each main result uses a declaration (the path from its proof or its "
              "statement, and the applications at the end), and which claims' Lean uses it",
    "expansion": "a definition at the arguments of one application, by the key a statement, a "
                 "body or another expansion gives it (`expansions[].key`): the arguments by "
                 "parameter, and the body or the equations that apply there",
}
# Queries the engine does not answer yet, by owner issue.
NOT_YET: dict[str, str] = {}


def linked_claims(site: Site) -> dict[str, list[str]]:
    """The claims each declaration is linked to in this build (confirmed links and locked
    statements, not suggestions)."""
    out: dict[str, list[str]] = {}
    for meta in site.claims:
        ch = site.chunk(meta["id"]) or {}
        names = [l["name"] for l in ch.get("links") or []]
        names += [n for cl in ch.get("clauses") or [] for n in (cl.get("spec"), cl.get("accept"))
                  if n]
        for n in dict.fromkeys(names):
            out.setdefault(n, []).append(ch.get("id") or meta["id"])
    return out


def mark_claims(doc: dict, claims: dict[str, list[str]]) -> dict:
    """A uses document with the claims each user, further caller and caller is linked to."""
    if not doc.get("ok"):
        return doc
    for key in ("users", "further"):
        for u in doc.get(key) or []:
            if u["name"] in claims:
                u["claims"] = claims[u["name"]]
    for a in doc.get("applications") or []:
        if a["caller"] in claims:
            a["caller_claims"] = claims[a["caller"]]
    doc["linked_users"] = sorted({u["name"] for k in ("users", "further")
                                  for u in doc.get(k) or [] if u["name"] in claims})
    return doc


def query(site: Site, op: str, target: str, limit: int | None = None, after: str | None = None,
          root: Path | None = None, log=None, match: str | None = None,
          workspace: str | None = None, main: list[str] | None = None,
          every_library: bool = False, within: str | None = None) -> dict:
    """One targeted query: `{op, context, target, results, provenance, retrieval}`. An
    operation the engine does not extract yet answers `available: false` with its owner.
    `search` with `every_library` searches every library of the project, also those the
    build's index leaves out.
    `proof-facts` answers with one page of the facts inside the target's proof (ranked against
    `match` when given): `limit` facts (200 by default) after the fact `after`, at or inside the
    term position `within` (`--in`) when given; `subject` holds the declaration, locals, cases,
    source-only lines and the page.
    `composition` answers with the compositions recorded for the target claim in the
    workspaces of the build's working directory (or in `workspace`): prior interpretations,
    which an independent review reads only after its verdict. `impact` traces the target from
    the main results named in `main` (declarations or claims), else from those saved in a
    workspace of the working directory (in `workspace`, when named), else from the declarations
    linked to the paper's theorems (`impact.py`). `uses` with `within` (`--in`) answers for
    one declaration, or one application by its id, with every local of each application's
    context."""
    if op not in QUERIES:
        raise CompareError(f"no query {op!r}; the queries are: {', '.join(QUERIES)}", "bad-query")
    if within and op not in ("uses", "proof-facts"):
        raise CompareError("--in goes with the queries uses and proof-facts", "bad-query")
    out = {"schema": QUERY_SCHEMA, "op": op, "target": target, "limit": limit, "after": after,
           "context": site.snapshot()}
    if op in NOT_YET:
        return {**out, "available": False, "results": [],
                "reason": f"{QUERIES[op]}: not extracted yet ({NOT_YET[op]})"}
    if op == "definition":
        store = site.store()
        rec = store.get(target)
        if rec is None:
            raise CompareError(f"{target}: this build holds no record of it; `dependencies` "
                               "asks Lean", "unknown-declaration",
                               difflib.get_close_matches(target, list(store), n=5, cutoff=0.5))
        names = [target] + sorted(m for m in store if site.generated(m, target))
        results = _definitions(site, [], names, "compare")
        prov = "the build's declaration records"
    elif op == "expansion":
        x = site.part(target)
        if x is None:
            raise CompareError(f"{target}: this build holds no expansion under this key; a "
                               "statement's `expansions` give the keys", "unknown-expansion")
        results = [{"key": target, **x}]
        prov = "the build's expansions, computed and checked by Lean when it was built"
    elif op == "mentions":
        results = _mentions(site, target)
        prov = "the statements of the build, and its index of the project"
    elif op == "uses":
        if root is None:
            raise CompareError("`uses` needs the Lean project", "no-project")
        from .uses import uses
        results = [mark_claims(uses(root, target, None, log=log, within=within),
                               linked_claims(site))]
        prov = "Lean (the elaborated terms of the project), cached until a Lean input changes"
    elif op == "impact":
        results = [_impact(site, root, target, main, log, workspace)]
        prov = ("Lean (the references of the project's declarations and the applications of the "
                "target, from its elaborated terms), cached until a Lean input changes")
    elif op == "search":
        if every_library and root is None:
            raise CompareError("searching every library needs the Lean project", "no-project")
        return {**out, **search(site, target, limit, after, root if every_library else None,
                                log)}
    elif op == "composition":
        from . import composition as cp
        from .targets import Snapshot, TargetError
        from .workspace import WorkspaceError
        cid = site.resolve_claim(target)
        try:
            results = cp.query(site.data.parent.parent, Snapshot(site.data), cid, root,
                               workspace)
        except (WorkspaceError, TargetError) as e:
            raise CompareError(str(e), "unknown-workspace") from None
        out["subject"] = {"claim": cid, "contains": ["prior interpretations"],
                          "note": "an auditor's composition is a reading: its basis is the "
                                  "auditor's argument unless a bridge is checked, and it changes "
                                  "no status"}
        prov = ("the workspaces of the working directory; a bridge's check from the facts store "
                "(`workspace show` asks Lean again)")
    elif op == "connections":
        from . import connections as cn
        from .targets import Snapshot, TargetError
        from .workspace import WorkspaceError
        cid = site.resolve_claim(target)
        try:
            results = cn.query(site.data.parent.parent, Snapshot(site.data), cid, root,
                               workspace)
        except (WorkspaceError, TargetError) as e:
            raise CompareError(str(e), "unknown-workspace") from None
        out["subject"] = {"claim": cid, "contains": ["prior interpretations"],
                          "note": "a connection is an auditor's record of how two objects are "
                                  "related, resting on the support it names; it changes no "
                                  "status"}
        prov = ("the workspaces of the working directory; each connection checked against the "
                "build (applications and facts from the facts store)")
    elif op == "proof-facts":
        if root is None:
            raise CompareError("`proof-facts` needs the Lean project", "no-project")
        from .proof_facts import page_request, rank
        for code, asked in (("bad-cursor", (after, None)), ("bad-position", (None, within))):
            try:
                page_request(*asked)
            except ValueError as e:
                raise CompareError(str(e), code) from None
        if limit is not None and limit < 1:
            raise CompareError("--limit is the number of facts a page holds: 1 or more",
                               "bad-limit")
        doc = _proof_facts(root, target, log, limit, after, within)
        results = rank(doc["facts"], match) if match else doc["facts"]
        out["subject"] = {k: doc.get(k) for k in ("declaration", "proof", "page", "locals",
                                                   "scopes", "source_only", "note", "cache")}
        if match:
            out["match"] = {"query": match, "candidates": len(results),
                            "of": len(doc["facts"]),
                            "note": "ranked by shared symbols among the facts of this page; a "
                                    "candidate is not a claim that one bound gives another"}
        # Lean reads one page: the retrieval is the page's, whatever the ranking keeps of it.
        pg = doc["page"]
        return {**out, "available": True, "results": results,
                "provenance": "Lean (the declaration's elaborated proof), kept in the facts store "
                              "until a module it was read from changes",
                "retrieval": {"total": pg["total"], "returned": len(results),
                              "complete": not pg["more"] and not pg["before"], "after": after,
                              "within": within, "before": pg["before"], "count": pg["count"],
                              "next": pg["next"]}}
    else:
        if root is None:
            raise CompareError("`dependencies` needs the Lean project", "no-project")
        from .deps import inspect
        res = inspect(root, target, None, log=log)
        results = [res]
        prov = "Lean (inspect), cached until a Lean input changes"
    part, page = _page(results, limit, after)
    return {**out, "available": True, "results": part, "provenance": prov, "retrieval": page}


def search(site: Site, target: str, limit: int | None = None, after: str | None = None,
           every_library: Path | None = None, log=None) -> dict:
    """The content search (`retrieval.Retrieval.search`) the reader and the suggestions use. A
    target naming a claim searches with its printed statement, over declarations of its sort;
    a target naming a declaration of the index searches for declarations like it
    (`Retrieval.search_like`), and from a theorem says how each result's hypotheses and
    conclusion compare with its; any other target is the query itself. Nothing recorded by
    people (links, rejections, notes) enters the search or its results. It searches the
    build's content index; with `every_library` (the Lean project), the index of every built
    module instead, from the facts store, extracting what it does not hold (a paper's build
    leaves out the libraries formalization.yaml maps only to other papers)."""
    from .retrieval import paper_quantifiers
    if every_library is not None:
        ret, scope = _every_library(every_library, log)
    else:
        ret, scope = site.retrieval(), _build_scope(site)
    if ret is None:
        return {"available": False, "results": [],
                "reason": "this build has no content index of the project's declarations; "
                          "`machinechecked view` or `build` with the project built writes one"}
    try:
        cid = site.resolve_claim(target)
    except CompareError:
        cid = None
    kinds, order, subject, like = None, None, {"text": target}, None
    if cid is None and target in ret.by_name:
        like = target
        d = ret.docs[ret.by_name[target]]
        theorem = d.get("kind") == "theorem"
        subject = {"declaration": target, "module": d.get("module"), "statement": d.get("type"),
                   "complete": True, "kinds": "theorems" if theorem else "definitions",
                   **({"note": LIKE_NOTE} if theorem else {})}
    elif cid:
        ch = site.chunk(cid) or {}
        text = " ".join(x for x in (ch.get("title"), ch.get("statement_tex")
                                    or (ch.get("anchor") or {}).get("statement")) if x)
        definition = ch.get("scope") == "definition"
        kinds = (lambda k: k != "theorem") if definition else (lambda k: k == "theorem")
        order = paper_quantifiers(text)
        subject = {"claim": cid, "text": text,
                   "kinds": "definitions" if definition else "theorems"}
    else:
        text = target
    try:
        res = ret.search_like(like, limit=limit or 20, after=after) if like else \
            ret.search(text, kinds=kinds, limit=limit or 20, after=after, paper_order=order)
    except ValueError as e:
        raise CompareError(str(e), "bad-cursor") from None
    for r in res["results"]:
        r["id"] = f"decl:{r['name']}"
    content = "complete statements, docstrings, names and the definitions each statement uses"
    prov = f"the build's content index ({content}); no Lean session" if every_library is None \
        else f"the index of every built module ({content}), from the facts store; Lean " \
             "indexes what it does not hold"
    return {"available": True, "subject": subject, "results": res["results"],
            "query": res["query"], "scope": {"declarations": len(ret), **scope},
            "provenance": prov, "retrieval": res["page"]}


LIKE_NOTE = ("each result's hypotheses and conclusion are compared with the declaration's as "
             "Lean prints them, up to the names of their variables; whether one statement "
             "implies the other is a question for review")


def _build_scope(site: Site) -> dict:
    """What the build's content index covers: every built module, unless the build left out
    the libraries formalization.yaml maps only to other papers (`simple.index_scope`)."""
    left = site.index.get("index_scope") or {}
    if not left.get("left_out"):
        return {"what": "every user-facing declaration of the project's built modules, linked "
                        "or not"}
    return {"what": "every user-facing declaration of the built modules this paper's build "
                    "indexes, linked or not",
            "left_out": left["left_out"],
            "note": f"{left.get('modules')} built module(s) of {', '.join(left['left_out'])}, "
                    "which formalization.yaml maps only to other papers, are not in this "
                    "build's index; --all-libraries searches every library"}


def _every_library(root: Path, log) -> tuple:
    """The content index of every built module of the project, and what it covers."""
    from .retrieval import Retrieval
    from .simple import ViewError, project_index
    try:
        full, failed = project_index(root, log=log)
    except ViewError as e:
        raise CompareError(str(e), "no-project") from None
    scope = {"what": "every user-facing declaration of the project's built modules, linked or "
                     "not, whatever paper maps them"}
    if failed:
        scope["note"] = (f"{len(failed)} built module(s) could not be loaded and are not "
                         f"searched: {', '.join(sorted(failed)[:5])}"
                         + ("…" if len(failed) > 5 else ""))
    return Retrieval.build(full), scope


def _impact(site: Site, root: Path | None, target: str, main: list[str] | None, log,
            workspace: str | None = None) -> dict:
    """The impact document of `target` (`impact.impact`), or the reason there is none, as a
    refusal."""
    if root is None:
        raise CompareError("`impact` needs the Lean project", "no-project")
    from .impact import impact
    from .simple import ViewError
    saved = None if main else saved_main_results(site, workspace, root)
    try:
        return impact(site, root, target, main, log, saved)
    except ViewError as e:
        raise CompareError(str(e), "no-project") from None


def saved_main_results(site: Site, workspace: str | None, root: Path | None) -> dict | None:
    """The main results saved in the workspace named, else in the one workspace of the build's
    working directory that saves any, with what this build lacks of them (`problems`); None when
    no workspace saves any, and `{workspace, selected: None}` when the one named saves none.
    Several workspaces saving main results, and none named, is refused with their ids."""
    from . import workspace as wsp
    from .targets import Snapshot
    try:
        found = wsp.main_result_selections(site.data.parent.parent, workspace)
    except wsp.WorkspaceError as e:
        raise CompareError(str(e), "unknown-workspace") from None
    if not found:
        return {"workspace": workspace, "selected": None} if workspace else None
    if len(found) > 1:
        raise CompareError("several workspaces save main results ("
                           + ", ".join(f"{s['workspace']} by {s['by']}" for s in found)
                           + "): choose one with --workspace ID, or name the main results with "
                             "--main", "ambiguous", [s["workspace"] for s in found])
    (s,) = found
    return {**s, "problems": wsp.main_results_problems(s, Snapshot(site.data), root)}


def _proof_facts(root: Path, target: str, log, limit: int | None = None,
                 after: str | None = None, within: str | None = None) -> dict:
    """A page of the facts inside `target`'s proof (`limit` facts after the fact `after`, at or
    inside the position `within`), or the reason there are none, as a refusal. `target` is a
    declaration name, optionally `Module:Name` when several modules declare the name."""
    from .proof_facts import extract
    from .simple import ViewError
    module, _, name = target.rpartition(":") if ":" in target else (None, "", target)
    try:
        doc = extract(root, name, module or None, log=log,
                      limits={"facts": limit} if limit else None, after=after, within=within)
    except ViewError as e:
        raise CompareError(str(e), "no-project") from None
    if not doc["ok"]:
        raise CompareError(f"{name}: {doc['status']}" + (f" ({', '.join(doc['modules'])})"
                                                         if doc.get("modules") else "")
                           + (f": {doc['reason']}" if doc.get("reason") else ""),
                           doc["status"].replace(" ", "-"), doc.get("modules") or [])
    return doc


# -- text --------------------------------------------------------------------------------------

# A definition unit's passage: one that defines the notion, or one that only uses it (#626).
PASSAGE_ROLES = ("defines", "uses")
# How much of a passage that only uses the definition the plain text of step 1 prints.
USE_CHARS = 300


def passage_role(ch: dict, names: set[str]) -> str:
    """`defines` when the claim is a definition the inventory maps to one of the unit's
    declarations `names` (a clause lists it in `defs`), `uses` otherwise: a passage that names
    the notion without being its definition."""
    mapped = {d for cl in ch.get("clauses") or [] for d in cl.get("defs") or []}
    return "defines" if ch.get("scope") == "definition" and mapped & names else "uses"


def roles_text(passages: list[dict], full: bool = False) -> str:
    """A definition unit's passages for the terminal: those that define the notion in full,
    then those that only use it, each abbreviated to its first `USE_CHARS` characters unless
    `full`."""
    defines = [p for p in passages if p.get("role") == "defines"]
    uses = [p for p in passages if p.get("role") != "defines"]
    out = [f"Passages that define it ({len(defines)}):" if defines else
           "No passage is recorded as defining it (a definition claim of the inventory mapped to "
           "it): every passage below only uses it."]
    out += [passage_text(p) for p in defines]
    if uses:
        out.append(f"Passages that use it ({len(uses)})"
                   + (":" if full else ", each abbreviated: `review read UNIT --full` prints "
                      "them in full, and `--json` gives each whole:"))
    for p in uses:
        if full or not p.get("available") or len(p.get("text") or "") <= USE_CHARS:
            out.append(passage_text(p))
        else:
            cut = {**p, "text": p["text"][:USE_CHARS].rstrip() + " …"}
            out.append(passage_text(cut) + f"\n  (abbreviated: {len(p['text'])} characters)")
    return "\n\n".join(out)


def passage_text(p: dict) -> str:
    """A passage for the terminal, with its source."""
    src = p.get("source") or {}
    where = ", ".join(x for x in (
        f"{src['file']}:{src['line']}" if src.get("file") and src.get("line") else src.get("file"),
        f"page {src['page']}" if src.get("page") else None) if x)
    head = (p.get("number") or p["claim"]) + (f" ({p['heading']})" if p.get("heading") else "")
    head += f"  [{p['claim']}]"
    if not p.get("available"):
        return f"{head}\nUNAVAILABLE: {p['reason']}" + (f" ({where})" if where else "")
    how = p["quality"] + (", approximate position" if src.get("position") == "approximate"
                          else "")
    body = f"{head}\n{p['text']}\n  ({how}" + (f"; {where}" if where else "") + ")"
    own = p.get("states")
    if own:
        lines = (f"lines {own['start_line']}-{own['end_line']}"
                 if own.get("end_line") != own.get("start_line") else f"line {own['start_line']}")
        body = (f"{head}\nThis unit states {lines} of {own['file']}, the part its pin holds:\n"
                f"{own['text']}\nThe whole passage it is part of, as context:\n{p['text']}\n"
                f"  ({how}" + (f"; {where}" if where else "") + ")")
    if not p.get("complete"):
        body += f"\n  INCOMPLETE: {p['reason']}"
    for k, part in enumerate(p.get("parts") or [], start=1):
        if k == 1:
            continue
        what = f"the definition of {part['macro']}" if part.get("macro") else "also pinned"
        body += (f"\n-- part {k} of its pin, {what} ({part['file']}:{part['start_line']}"
                 f"-{part['end_line']}):\n{part['text']}")
    if p.get("step"):
        par = p["step"].get("parent") or {}
        maybe = p["step"].get("parent_candidates") or []
        head = (f"A step of the proof of {par.get('number') or par.get('id') or 'its result'}"
                f" ({par.get('id') or 'no parent recorded'})" if par or not maybe else
                "A step of a proof whose statement is not certain: "
                + " or ".join(c.get("number") or c.get("id") for c in maybe))
        body = f"{head}. {p['step']['question']}\n" + body
        if p.get("context"):
            body += "\nIts context in the proof:\n" + p["context"]
    if p.get("surroundings"):
        from .passage_context import lines_of
        body += "\n" + "\n".join(lines_of(p["surroundings"]))
    return body


def search_text(out: dict) -> str:
    """A content search for the terminal: each result with its reasons and complete statement."""
    sub = out.get("subject") or {}
    head = (f"Declarations ({sub.get('kinds')}) matching {sub['claim']}" if sub.get("claim")
            else f"Declarations ({sub.get('kinds')}) like {sub['declaration']}"
            if sub.get("declaration") else f"Declarations matching {sub.get('text')!r}")
    lines = [f"{head}, among {out['scope']['declarations']} declarations of the project:"]
    if sub.get("declaration"):
        lines.append(f"  {sub['statement']}")
    for note in (sub.get("note"), out["scope"].get("note")):
        if note:
            lines.append(f"({note})")
    for r in out["results"]:
        lines.append(f"\n{r['name']}  ({r.get('kind')}, {r.get('module')})")
        for x in r["reasons"]:
            lines.append(f"  - {x['text']}")
        lines.append(f"  {r['statement']}")
    if not out["results"]:
        lines.append("(nothing in the project shares a term with it)")
    if out["retrieval"]["next"]:
        lines.append(f"\n(more: --after {out['retrieval']['next']})")
    return "\n".join(lines)


def statement_lines(d: dict) -> list[str]:
    """A declaration for the terminal: its binders and conclusion, then its exact text. An
    `inspect` answer (the result of the `dependencies` query) is shown by
    `dependencies_lines`, an expansion by `expansion_lines`."""
    if d.get("schema"):
        from .deps import SCHEMA as INSPECT_SCHEMA
        if d["schema"] == INSPECT_SCHEMA:
            return dependencies_lines(d)
    if "at" in d and ("defined_by" in d or "error" in d):
        return expansion_lines(d)
    st = d.get("statement")
    name = d.get("name")
    if st is None:
        if d.get("signature"):
            out = [f"{name}  ({d.get('kind')})", f"  type : {d['signature']}"]
            if d.get("value"):
                out.append(f"  value: {d['value']}")
            from .objects import structure_lines
            return out + says_lines(d) + structure_lines(d)
        return [f"{name}: {d.get('unavailable') or 'no statement in this build'}"]
    lines = [name]
    for b in st["binders"]:
        role = {"forall": "for all", "exists": "there is", "hypothesis": "assume",
                "instance": "instance"}.get(b.get("role"), b.get("role"))
        lines.append(f"  {role:9} {b.get('name')} : {_text(b.get('type'))}")
    lines.append(f"  {'then' if st['binders'] else '':9} {_text(st.get('conclusion'))}")
    if st.get("text"):
        lines.append(f"  exact: {st['text']}")
    if st.get("objects"):
        from .objects import object_lines
        lines += object_lines(st["objects"])
    if d.get("witness"):
        lines.append(f"\nWitness: {d['witness']}")
    return lines


BRACKETS = {"explicit": "()", "implicit": "{}", "strict-implicit": "⦃⦄", "instance": "[]"}


def _binder(p: dict) -> str:
    """A parameter as Lean writes it: `(n : Nat)`, `{α : Type}`, `[LE α]`."""
    left, right = BRACKETS.get(p.get("binder"), "()")
    t = _text(p.get("type"))
    return f"{left}{t}{right}" if p.get("binder") == "instance" else \
        f"{left}{p.get('name')} : {t}{right}"


def says_lines(d: dict) -> list[str]:
    """What a definition says (`_says`), for the terminal: its parameters and body, or each
    equation Lean derives for it, with its theorem."""
    if d.get("defined_by") == "body":
        ps = " ".join(_binder(p) for p in d.get("params") or [])
        return [(f"  defined, for {ps}, as: " if ps else "  defined as: ") + _text(d.get("body"))]
    if d.get("defined_by") == "equations":
        out = [f"  equation {e.get('name')}: {_text(e.get('statement'))}"
               for e in d.get("equations") or []]
        if d.get("equations_omitted"):
            out.append(f"  ({d['equations_omitted']} further equation(s) were not read from "
                       "Lean; `equation_names` names every one)")
        for g in d.get("equations_unavailable") or []:
            out.append(f"  (the equations from {g['name']} on are not in this build)")
        return out
    if d.get("definition_error"):
        return [f"  what it says could not be read from Lean: {d['definition_error']}"]
    return []


def totalisation_lines(d: dict) -> list[str]:
    """The operations Lean totalises in a locked statement (`totalisations`), for the terminal:
    each with the sub-terms where it is applied and what Lean gives it outside its domain."""
    if not d.get("totalised"):
        return []
    out = [f"Operations Lean totalises in {d.get('name')}, read from the Lean:"]
    for t in d["totalised"]:
        where = ", ".join(f"`{s['text']}`" for s in t.get("subterms") or [] if s.get("text"))
        msg = (t.get("message") or "").removesuffix(f" ({t.get('operation')} occurs in "
                                                    f"{d.get('name')})")
        out.append(f"  {t.get('operation')}" + (f" at {where}" if where else "") + f": {msg}")
    out.append("  Whether the hypotheses exclude these cases is for your comparison; the "
               "assessment's judgement of them comes after your verdict.")
    return out


def expansion_lines(x: dict) -> list[str]:
    """A definition at the arguments of one application (`--query expansion`, a packet's
    `lean.expansions`), for the terminal: the arguments by parameter, then the body there with
    any parameter still to supply, or each equation that applies, with its conditions."""
    if x.get("available") is False:
        return [f"expansion {x.get('key')}: ({x.get('reason')})"]
    out = [f"{x.get('name')} at the application {x.get('at')}  [expansion {x.get('key')}]"]
    args = ", ".join(f"{a.get('name') or '_'} := {_text(a.get('value'))}"
                     for a in x.get("args") or [])
    if args:
        out.append(f"  arguments: {args}")
    if x.get("error"):
        out.append(f"  not expanded: {x['error']}")
    elif x.get("defined_by") == "body":
        ps = " ".join(_binder(p) for p in x.get("params") or [])
        out.append((f"  still to supply {ps}: " if ps else "  is: ") + _text(x.get("body")))
    else:
        for e in x.get("equations") or []:
            out.append(f"  {e.get('name')}: {_text(e.get('statement'))}")
        if not x.get("equations"):
            out.append("  no equation applies to these arguments as written")
    return out


def dependencies_lines(doc: dict) -> list[str]:
    """An `inspect` answer for the terminal, naming everything its JSON names: the
    declaration's statement and Lean's checks, the project declarations its statement and its
    proof (or body) use, the constants outside the project they use, and every project
    declaration they reach (the packages outside it are summed up, as `inspect` does). A
    declaration Lean did not find is shown with Lean's answer and its reason."""
    name = doc.get("name")
    if not doc.get("ok"):
        where = ", ".join(doc.get("modules") or [])
        out = [f"{name}: {doc.get('status')}" + (f" ({where})" if where else "")
               + (f": {doc['reason']}" if doc.get("reason") else "")]
        if doc.get("status") == "ambiguous":
            out.append(f"  name its module with `machinechecked inspect {name} --module MODULE`")
        return out
    d = doc["declaration"]
    vk = doc.get("value_kind") or "none"
    line = (d.get("range") or {}).get("line")
    out = [f"{d['name']}  ({d['kind']}, {d['file']}" + (f":{line}" if line else "") + ")",
           f"  statement: {d['statement']}",
           f"  axioms: {', '.join(d.get('axioms') or []) or 'none'}"
           + ("  (uses sorry)" if d.get("sorry") else "")]
    ext = doc.get("external_dependencies") or {}
    out.append(f"  statement uses (this project): "
               f"{', '.join(doc.get('statement_dependencies') or []) or 'nothing'}")
    if vk == "none":
        out.append("  it has no proof or body")
    else:
        out.append(f"  {vk} uses (this project): "
                   f"{', '.join(doc.get('proof_dependencies') or []) or 'nothing'}")
    out.append(f"  statement uses (outside this project): "
               f"{', '.join(ext.get('statement') or []) or 'nothing'}")
    if vk != "none":
        out.append(f"  {vk} uses (outside this project): "
                   f"{', '.join(ext.get('proof') or []) or 'nothing'}")
    c = doc.get("closure") or {}
    outside = c.get("external") or {}
    packages = list((outside.get("by_package") or {}).items())
    by = ", ".join(f"{k} {v}" for k, v in packages[:5]) + (", …" if len(packages) > 5 else "")
    out.append(f"  reaches {c.get('declarations', 0)} declaration(s) of this project (deepest "
               f"{c.get('deepest', 0)} step(s)), and {outside.get('constants', 0)} constant(s) "
               "outside it" + (f": {by}" if by else ""))
    for m in c.get("members") or []:
        out.append(f"    {m['depth']:>3}  {m['name']}  ({m['kind']}, {m['module']})")
    if c.get("generated"):
        out.append(f"  ({c['generated']} constant(s) Lean generated were followed, not listed)")
    if doc.get("note"):
        out.append(f"  {doc['note']}")
    if (doc.get("cache") or {}).get("hit"):
        out.append("  (from the cache: no Lean input changed)")
    return out


def proof_facts_text(q: dict) -> str:
    """A `proof-facts` answer for the terminal: the exported statement, then each fact with
    what it needs, the cases it lies in, where the source states it and its position in the
    proof (`at`), which workspace evidence cites (`{"fact": {decl, at}}`, with the module when
    the query named one)."""
    sub = q.get("subject") or {}
    d = sub.get("declaration") or {}
    line = (d.get("range") or {}).get("line")
    out = [f"{d.get('name')}  ({d.get('kind')}, {d.get('file')}" + (f":{line}" if line else "")
           + f"; {d.get('basis')})", f"  statement: {_text(d.get('statement'))}"]
    m = q.get("match")
    page = sub.get("page") or {}
    total, before, count = (page.get("total", len(q["results"])), page.get("before") or 0,
                            page.get("count", len(q["results"])))
    inside = f" at or inside {page['within']} of" if page.get("within") else " inside"
    span = (f"{total} fact(s)" if not (before or page.get("more")) else
            f"fact {before + 1} of {total}" if count == 1 else
            f"facts {before + 1}–{before + count} of {total}" if count else
            f"no fact after {page.get('after')} (of {total})")
    out.append((f"  {len(q['results'])} of {span}{inside} its proof share symbols with "
                f"{m['query']!r}" if m else f"  {span}{inside} its proof")
               + ", each established inside this proof under its context:")
    locals_ = {l["id"]: l for l in sub.get("locals") or []}
    for f in q["results"]:
        src = f.get("source") or {}
        where = f"{src.get('file')}:{src.get('line')}" if src.get("line") else ""
        if src.get("located") == "the declaration only":
            where += " (the declaration; this fact's line is not known)"
        at = (f.get("ref") or {}).get("at")
        if at:
            where += (", " if where else "") + f"at {at}"
        label = f.get("name") if f["kind"] != "application" else f.get("head")
        out.append(f"  {f['id']:4} {f['what']}: " + (f"{label} : " if label else "")
                   + _text(f.get("type")) + (f"   [{where}]" if where else ""))
        hyps = [a for a in f.get("assumptions") or [] if a.get("role") == "hypothesis"]
        if hyps:
            out.append("         assuming " + "; ".join(f"{a['name']} : {a['type']}"
                                                         for a in hyps))
        for c in f.get("cases") or []:
            out.append(f"         {c}")
        for p in f.get("premises") or []:
            by = locals_.get(p.get("supplied_by") or "")
            out.append(f"         needs {p['name']} : {_text(p.get('type'))}"
                       + (f", supplied by {by['name']}" if by else ", supplied by a proof term"))
        if f.get("used_by"):
            out.append("         used by " + ", ".join(f["used_by"]))
        if f.get("match"):
            out.append("         shares " + " ".join(f["match"]["shared"]))
    cited = [f["ref"] for f in q["results"] if (f.get("ref") or {}).get("at")]
    if cited:
        from .uses import cite_text
        named = ":" in (q.get("target") or "")
        module = cited[0].get("module") if named else None
        ref = {"decl": cited[0]["decl"], **({"module": module} if module else {}),
               "at": cited[0]["at"]}
        out.append("  cite as evidence: " + cite_text({"fact": ref})
                   + (" (or another fact's at)" if len(cited) > 1 else ""))
    for o in sub.get("source_only") or []:
        out.append(f"  source only, line {o['source']['line']}: {o['text']}  ({o['note']})")
    proof = sub.get("proof") or {}
    if not proof.get("complete", True):
        out.append("  INCOMPLETE: " + "; ".join(proof.get("cut") or []))
    if proof.get("auxiliary"):
        out.append("  not entered: " + ", ".join(proof["auxiliary"])
                   + " (lemmas Lean generated for parts of the proof; ask about each by name)")
    if q["retrieval"].get("next"):
        out.append(f"  (more: --after {q['retrieval']['next']}"
                   + (f" --in {page['within']}" if page.get("within") else "") + ")")
    out.append(f"  {sub.get('note')}")
    if (sub.get("cache") or {}).get("hit"):
        out.append("  (from the cache: no Lean input changed)")
    return "\n".join(out)


def definitions_text(pk: dict, folded: dict[str, str] | None = None,
                     changed: dict[str, str] | None = None) -> str:
    """The definitions a packet's Lean uses, for a reviewer reading line by line: each once, with
    its docstring, its signature, and its body, equations or fields (one per line, with their
    full types). It is the text of `lean.definitions` in the JSON, nothing more or less; the
    constants Lean generates for a definition (its constructor, its projections, its equation
    lemmas) are listed under it by name. A definition in `folded` (by name, the unit it was shown
    with, unchanged) is one line naming that unit; one in `changed` is in full, saying it changed
    since it was shown with that unit."""
    folded, changed = folded or {}, changed or {}
    from .objects import structure_view
    defs = (pk.get("lean") or {}).get("definitions") or []
    under: dict[str, list[str]] = {}
    for d in defs:
        if d.get("generated_for"):
            under.setdefault(d["generated_for"], []).append(d["name"])
    out = []
    for d in defs:
        if d.get("generated_for"):
            continue
        if d.get("available") is False:
            out.append(f"{d['name']}: ({d['reason']})")
            continue
        head = (f"{d['name']}  ({d.get('kind')}; from the dependency {d['dependency']}, not "
                "part of the audit)" if d.get("dependency") else
                f"{d['name']}  ({d.get('kind')}; unit {d['id']})")
        if d.get("reached_through"):
            head += f", used by {d['reached_through']}"
        if d["name"] in folded:
            out.append(f"{head}: shown to you with {folded[d['name']]}, unchanged since")
            continue
        if d["name"] in changed:
            head += f"; changed since it was shown to you with {changed[d['name']]}"
        lines = [head]
        if d.get("doc"):
            lines += ["  doc: " + " ".join(d["doc"].split())]
        lines.append(f"  type: {d.get('signature')}")
        says = says_lines(d)
        view = structure_view(d)
        if says:
            lines += says
        elif view:
            fields = {f.get("field"): f for f in view.get("fields") or []}
            for f in [x for g in view["inherits"] for x in g["fields"]] + view["declares"]:
                x = fields.get(f) or {}
                kind = "" if x.get("kind") == "proposition" else " (data)"
                lines.append(f"  field {f} : {_text(x.get('type'))}{kind}")
                if x.get("doc"):
                    lines.append("    doc: " + " ".join(x["doc"].split()))
            if view.get("fields_omitted"):
                lines.append(f"  ({view['fields_omitted']} further field(s) are not listed)")
        elif d.get("value"):
            lines.append(f"  value: {d['value']}")
        if under.get(d["name"]):
            lines.append("  generated by Lean: " + ", ".join(under[d["name"]]))
        out.append("\n".join(lines))
    return "\n\n".join(out) or "(the Lean shown uses no definition of the project)"


def packet_text(pk: dict, full: bool = False) -> str:
    """A packet for the terminal. A definition unit's passages come with their roles
    (`roles_text`): at the read stage, the uses abbreviated unless `full`."""
    passages = pk["paper"]["passages"]
    out = [roles_text(passages, full or pk.get("stage") != "read")] \
        if any(p.get("role") for p in passages) else [passage_text(p) for p in passages]
    rd = (pk.get("interpretations") or {}).get("requirements")
    if rd:
        from .requirements import lines
        head = f"Requirements recorded in workspace {rd.get('workspace')} by {rd.get('reviewer')}"
        out.append("\n".join([head] + lines(rd)))
    comps = (pk.get("interpretations") or {}).get("compositions") or []
    if comps:
        from .composition import lines as composition_lines
        out.append("\n".join(["Compositions recorded in that workspace"]
                              + [x for c in comps for x in composition_lines(c)]))
    conns = (pk.get("interpretations") or {}).get("connections") or []
    if conns:
        from .connections import lines as connection_lines
        out.append("\n".join(["Connections between objects recorded in that workspace"]
                              + [x for c in conns for x in connection_lines(c)]))
    if pk["paper"].get("note"):
        out.insert(0, pk["paper"]["note"])
    for e in (pk.get("unit") or {}).get("introduced_by") or []:
        out.append(f"Only clause {e.get('clause')} of {e.get('claim')}, which "
                   + ("corrects" if e.get("relation") == "corrects" else "is a special case of")
                   + f" clause {e.get('of_clause')}, uses this definition: the formalisation "
                   "introduced it, and the passages above do not define it. Compare it with what "
                   "that proposition (below) requires of it: if it is what the correction needs, "
                   "the verdict is 'faithful to the correction', which says nothing of what the "
                   "paper printed.")
    cor = (pk.get("unit") or {}).get("correction")
    if cor:
        what = "a correction of" if cor["relation"] == "corrects" else "a special case of"
        # Before the verdict the printed clause is named by its place (`unit_packet`).
        of = cor.get("of_clause")
        which = (f"“{cor['of']}”" if cor.get("of") else
                 f"{of['clause']} of {of['claim']}" if of else "of its claim")
        out.append(f"This proposition is {what} the printed clause {which}"
                   + (f": {cor['reason']}" if cor.get("reason") else "")
                   + ". Compare it with the passage: if it is the printed claim with a "
                   "correction, and otherwise as printed, the verdict is 'faithful to the "
                   "correction'" + ("." if cor.get("of") else
                                    "; the correction its author declares is shown after your "
                                    "verdict."))
    lean = pk.get("lean")
    if lean is not None:
        for d in lean["declarations"]:
            head = {"establishes the step": "Lean linked as establishing this step:\n",
                    "formal route used instead": "The different formal route used instead "
                    "(it does not state the step):\n",
                    "correction that uses it": "The correcting proposition that uses it, "
                    "clause " + str((d.get("position") or {}).get("clause")) + " of "
                    + str((d.get("position") or {}).get("claim")) + ":\n"}.get(d.get("role"), "")
            out.append(head + "\n".join(statement_lines(d) + totalisation_lines(d)))
        for d in lean.get("candidates") or []:
            out.append("candidate (not confirmed): " + "\n".join(statement_lines(d)))
        for d in lean["definitions"]:
            if d.get("available") is False:
                out.append(f"{d['name']}: ({d['reason']})")
            elif not d.get("generated_for"):
                out.append("\n".join(statement_lines(d)))
        if lean.get("expansions"):
            out.append("Definitions at the arguments of each application above, substituted "
                       "and checked by Lean:\n"
                       + "\n".join(y for x in lean["expansions"] for y in expansion_lines(x)))
        refs = [o for o in lean.get("references") or [] if nb_suspect(o)]
        if refs:
            out.append("References in the Lean to the paper's numbers that disagree with this "
                       "version of the paper:\n" + "\n".join("  " + o["message"] for o in refs
                                                              if o.get("message")))
        if not lean["declarations"]:
            out.append("No Lean is linked to this step: assess the printed step itself."
                       if pk.get("note", "").startswith("no Lean is linked to this step")
                       else "(this build holds no statement for it)")
    for w in pk["retrieval"]["withheld"]:
        out.append(f"(not shown at this stage: {w['section']}; {w['reason']})")
    return "\n\n".join(out)
