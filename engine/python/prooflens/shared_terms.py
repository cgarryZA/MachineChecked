"""The clauses of a claim's data file, written with their repeated parts once.

A statement's expressions carry identifiers that are paths from the root of its tree
(`/1/1/…/0`), and the tree, the exact text, the conclusion, the binders and the readable form
each refer to them. Under many binders the paths are long, and every rendering, and every
clause of the claim, repeats them and the subterms they label, as do a clause's witness and its
checks. So a claim whose clauses are large (more than `ABOVE` bytes) is written with a table,
`shared` (`SCHEMA`): its strings, sorted and each written as the length of the prefix it shares
with the one before and the rest (`strings`), and its repeated subterms (`terms`). In the
clauses a string of the table is `{"@s": i}` and a repeated subterm `{"@t": i}`; each clause is
itself a term, so an engine or a reader that does not know the table finds no clause it can read
and refuses the claim rather than show it without its statements. `expand` gives back the clauses exactly as they were, so every
reader sees the same objects; a smaller claim is written as before.
"""

from __future__ import annotations

import json

SCHEMA = "machinechecked/shared-terms@1"
ABOVE = 500_000  # bytes of a claim's clauses, as JSON without spaces, from which to share
MIN_STRING = 12  # a string is put in the table from this length ...
MIN_SINGLE = 24  # ... if it occurs twice, or from this length if once
MIN_TERM = 64  # bytes of a subterm, as written, from which a repeated one is shared
STRING, TERM = "@s", "@t"


class SharedTermsError(ValueError):
    pass


def _size(o) -> int:
    return len(json.dumps(o, ensure_ascii=False, separators=(",", ":")))




def _has_marker(o) -> bool:
    stack = [o]
    while stack:
        x = stack.pop()
        if isinstance(x, dict):
            if len(x) == 1 and (STRING in x or TERM in x):
                return True
            stack.extend(x.values())
        elif isinstance(x, list):
            stack.extend(x)
    return False


def share(chunk: dict, above: int = ABOVE) -> dict:
    """`chunk` with its clauses written with the table `shared`, when they take more than
    `above` bytes and sharing makes them smaller; otherwise `chunk` itself."""
    values = chunk.get("clauses")
    if not isinstance(values, list) or not values or "shared" in chunk:
        return chunk
    before = _size(values)
    if before <= above or _has_marker(values):
        return chunk
    # Strings, by how often they occur.
    count: dict[str, int] = {}
    stack = list(values)
    while stack:
        x = stack.pop()
        if isinstance(x, dict):
            stack.extend(x.values())
        elif isinstance(x, list):
            stack.extend(x)
        elif isinstance(x, str) and len(x) >= MIN_STRING:
            count[x] = count.get(x, 0) + 1
    table = sorted(s for s, n in count.items() if len(s) >= MIN_SINGLE or n >= 2)
    sindex = {s: i for i, s in enumerate(table)}
    strings, prev = [], ""
    for s in table:
        p = 0
        while p < min(len(s), len(prev)) and s[p] == prev[p]:
            p += 1
        strings.append([p, s[p:]] if p else s)
        prev = s

    # Subterms, numbered by their structure (a dict's keys, in order, and its values'
    # numbers), bottom up, with the size each takes as written.
    cons: dict[tuple, int] = {}
    seen: dict[int, int] = {}
    sizes: dict[int, int] = {}
    ids: dict[int, int] = {}  # id(object) -> its structure's number

    def number(o) -> tuple[int, int]:
        if isinstance(o, dict):
            parts = [(k, *number(v)) for k, v in o.items()]
            key = ("d",) + tuple((k, n) for k, n, _ in parts)
            size = 2 + sum(len(json.dumps(k, ensure_ascii=False)) + 1 + s
                           for k, _, s in parts) + max(len(parts) - 1, 0)
        elif isinstance(o, list):
            parts = [number(v) for v in o]
            key = ("l",) + tuple(n for n, _ in parts)
            size = 2 + sum(s for _, s in parts) + max(len(parts) - 1, 0)
        else:
            key = ("v", json.dumps(o, ensure_ascii=False))
            size = 9 if isinstance(o, str) and o in sindex else len(key[1])
        n = cons.setdefault(key, len(cons))
        if isinstance(o, dict):
            seen[n] = seen.get(n, 0) + 1
            sizes[n] = size
            ids[id(o)] = n
        return n, size

    for v in values:
        number(v)
    terms: list = []
    tindex: dict[int, int] = {}

    def emit(o):
        if isinstance(o, dict):
            n = ids[id(o)]
            if seen[n] >= 2 and sizes[n] >= MIN_TERM:
                if n not in tindex:
                    tindex[n] = len(terms)
                    terms.append(None)
                    terms[tindex[n]] = {k: emit(v) for k, v in o.items()}
                return {TERM: tindex[n]}
            return {k: emit(v) for k, v in o.items()}
        if isinstance(o, list):
            return [emit(v) for v in o]
        if isinstance(o, str) and o in sindex:
            return {STRING: sindex[o]}
        return o

    encoded = []
    for v in values:
        # Each clause is itself a term of the table, so that a reader that does not know the
        # table finds no clause it could take for one, and refuses the claim.
        e = emit(v)
        if not (isinstance(e, dict) and len(e) == 1 and TERM in e):
            terms.append(e)
            e = {TERM: len(terms) - 1}
        encoded.append(e)
    shared = {"schema": SCHEMA, "strings": strings, "terms": terms}
    if _size(encoded) + _size(shared) >= before:
        return chunk
    return {**chunk, "clauses": encoded, "shared": shared}


def expand(chunk):
    """`chunk` with its clauses as they were before `share`; a chunk without the table is
    returned as it is. A table in a format this version does not read is refused."""
    if not isinstance(chunk, dict) or "shared" not in chunk:
        return chunk
    sh = chunk["shared"]
    if not isinstance(sh, dict) or sh.get("schema") != SCHEMA:
        fmt = sh.get("schema") if isinstance(sh, dict) else None
        raise SharedTermsError(
            f"this claim's data was written by a newer MachineChecked (its clauses are in format "
            f"{fmt or '(none)'}; this version reads {SCHEMA}): update MachineChecked to read it")
    try:
        strings, prev = [], ""
        for e in sh.get("strings") or []:
            s = prev[:e[0]] + e[1] if isinstance(e, list) else e
            strings.append(s)
            prev = s
        terms = sh.get("terms") or []

        def dec(o, depth=0):
            if depth > 10_000:
                raise SharedTermsError("the claim's shared clauses refer to themselves")
            if isinstance(o, dict):
                if len(o) == 1 and STRING in o:
                    return strings[o[STRING]]
                if len(o) == 1 and TERM in o:
                    return dec(terms[o[TERM]], depth + 1)
                return {k: dec(v, depth + 1) for k, v in o.items()}
            if isinstance(o, list):
                return [dec(v, depth + 1) for v in o]
            return o

        out = {k: v for k, v in chunk.items() if k != "shared"}
        out["clauses"] = dec(chunk.get("clauses") or [])
    except (IndexError, TypeError, KeyError, RecursionError) as e:
        raise SharedTermsError(f"the claim's shared clauses are malformed ({e})") from e
    return out
