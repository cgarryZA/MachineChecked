"""A synthetic claim whose clauses state long statements, in the shape the probe gives them:
expressions labelled by their paths from the root of the statement's tree, each binder's type
with the structure fields it brings (`properties`), and the tree, the exact text, the
conclusion and the binders all referring to those paths. Nothing here is of a real project."""

FIELDS = ("meas", "bound", "lip", "growth")


def _math(at: str, depth: int, leaf: str) -> dict:
    """A small expression at path `at`: an application nested `depth` deep."""
    if depth == 0:
        return {"id": at, "k": "const", "name": leaf}
    return {"id": at, "k": "app", "fn": {"id": at + "/0", "k": "const", "name": "Syn.op"},
            "args": [_math(at + "/1", depth - 1, leaf), {"id": at + "/2", "k": "var", "var": 0}]}


def _segments(at: str, text: str) -> list[dict]:
    return [{"t": w, "at": f"{at}/{i}"} for i, w in enumerate(text.split())]


def _type(at: str, k: int) -> dict:
    text = f"Syn.Coeff (Fin {k + 2}) ℝ (fun t => t + {k})"
    return {"id": at, "text": text, "segments": _segments(at, text), "terms": [],
            "math": _math(at, 4, f"Syn.Coeff{k % 7}")}


def _properties(at: str, k: int) -> list[dict]:
    return [{"field": f, "kind": "proposition", "structure": "Syn.Coefficients",
             "projection": f"Syn.Coefficients.{f}", "term": f"x{k}.{f}",
             "depends": [k], "type": _type(f"{at}#{f}:/", k)} for f in FIELDS]


def statement(clause: int, binders: int = 60) -> dict:
    """The statement of clause `clause`: `binders` binders (the same for every clause), then a
    conclusion that differs from clause to clause."""
    bs, path = [], ""
    for k in range(binders):
        path += "/1"
        bs.append({"id": path, "name": f"x{k}", "role": "data", "binder": "explicit",
                   "supplies": "data", "type": _type(path + "/0", k),
                   "properties": _properties(path, k)})
    concl_at = path + "/1"
    ctext = " ".join(f"∑ i in Finset.range {clause + 2}, ∫ t, x{k} t i" for k in range(12))
    conclusion = {"id": concl_at, "text": ctext, "segments": _segments(concl_at, ctext),
                  "math": _math(concl_at, 12, f"Syn.goal{clause}")}
    tree = {"op": "prop", "id": concl_at, "math": conclusion["math"], "after": []}
    for k in reversed(range(binders)):
        b = bs[k]
        tree = {"op": "forall", "id": b["id"], "name": b["name"], "var": k,
                "binder": "explicit", "scope": "given", "supplies": "data",
                "type": b["type"], "properties": b["properties"],
                "after": list(range(k)), "within": [], "args": [tree]}
    text = " ".join(f"∀ (x{k} : {b['type']['text']})," for k, b in enumerate(bs)) + " " + ctext
    return {"binders": bs, "conclusion": conclusion, "tree": tree,
            "exact": {"id": "/", "text": text, "segments": _segments("/", text), "terms": []},
            "readable": {"rows": [{"text": b["type"]["text"], "at": b["id"]} for b in bs]},
            "axioms": ["propext"], "closure": ["Syn.Coeff"], "direct": ["Syn.Coeff"],
            "fingerprint": f"fp{clause}", "legacy_hash": f"lh{clause}"}


def claim(clauses: int = 3, binders: int = 60) -> dict:
    """A claim with `clauses` clauses, each stating a statement of `binders` binders."""
    return {"schema": "prooflens/manifest@1", "release": "r-syn", "id": "S:thm:big",
            "paper": "S", "status_code": "proved", "statement_tex": "A long statement.",
            "decls": {}, "findings": [],
            "clauses": [{"name": f"clause {i + 1}", "spec": f"Syn.spec{i}",
                         "statement": statement(i, binders)} for i in range(clauses)]}
