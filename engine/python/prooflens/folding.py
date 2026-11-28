"""The declarations someone wrote, from the constants Lean's environment holds.

Lean's environment holds many more constants than a project's authors wrote: a proof's auxiliary
lemmas (`foo._proof_1`, `foo._simp_1`), matchers and equation lemmas (`foo.match_1`,
`foo.eq_1`), and what Lean generates for an inductive type (its constructors, recursor,
eliminators, projections). `fold` turns the probe's records of constants (`atlas-decl` or
`depnode` records) into declarations and what each uses, with one rule:

* a constant is a declaration when it has source lines of its own, its name is not a generated
  one (the probe's `user_facing`), it is not a constructor or a recursor, and it is not part of
  an inductive type: a constant whose name extends an inductive type's and whose source lines lie
  within the type's (a projection, `casesOn`, `noConfusion`). A private declaration is one; it is
  known by the name its author wrote;
* a generated constant belongs to the nearest declaration its name extends (`foo._proof_1` to
  `foo`, `Foo.mk` and `Foo.x` to `Foo`), and what it uses counts as used by that declaration: in
  its statement for a part of an inductive type (a constructor or a field states what the type
  is), in its value otherwise;
* a generated constant that belongs to no declaration is looked through: what mentions it uses
  what it uses.

A use is a mention in Lean's term; it says nothing about what a declaration means.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field

PART_KINDS = frozenset({"ctor", "rec"})
PRIVATE = re.compile(r"^_private\.(?:.+?)\.0\.(.+)$")


def shown_name(rec: dict) -> str:
    """The name a reader knows a constant by: a private name unmangled."""
    if rec.get("user_name"):
        return rec["user_name"]
    name, module = rec["name"], rec.get("module") or ""
    pre = f"_private.{module}.0."
    if module and name.startswith(pre):
        return name[len(pre):]
    m = PRIVATE.match(name)
    return m.group(1) if m else name


def _prefixes(name: str):
    """The proper prefixes of a dotted name, longest first."""
    parts = name.split(".")
    for k in range(len(parts) - 1, 0, -1):
        yield ".".join(parts[:k])


def _within(outer: dict | None, inner: dict | None) -> bool:
    if not outer or not inner:
        return False
    return outer["line"] <= inner["line"] and inner["end_line"] <= outer["end_line"]


@dataclass
class Folded:
    """Declarations (numbered in `names`' order) and, for each, the declarations its statement
    and its value use (`statement`, `value`; a use in both is in both), and how many generated
    constants were folded into it. `owner` gives, for every other constant, the declaration it
    belongs to, or None when it is looked through."""

    names: list[str]
    shown: list[str]
    records: list[dict]
    statement: list[set[int]]
    value: list[set[int]]
    folded: list[int]
    owner: dict[str, int | None]
    index: dict[str, int] = field(default_factory=dict)
    _resolve: object = None

    def resolve(self, names) -> set[int]:
        """The declarations a mention of each of `names` stands for."""
        out: set[int] = set()
        for n in names:
            out |= self._resolve(n)
        return out

    def names_of(self, ixs) -> list[str]:
        return sorted(self.names[i] for i in ixs)


def fold(records: list[dict]) -> Folded:
    """The declarations among the probe's records of constants, and what each uses (module
    docstring). Declarations come in order of module, line and name."""
    by = {r["name"]: r for r in records}
    shown = {r["name"]: shown_name(r) for r in records}
    by_shown: dict[str, list[dict]] = {}
    for r in records:
        by_shown.setdefault(shown[r["name"]], []).append(r)

    def same_module(cands: list, module: str | None):
        """One candidate: the one in `module` if there is one, else the only one."""
        here = [c for c in cands if c.get("module") == module]
        if len(here) == 1:
            return here[0]
        return cands[0] if len(cands) == 1 else None

    def part_of_inductive(r: dict) -> bool:
        for p in _prefixes(shown[r["name"]]):
            q = same_module(by_shown.get(p, []), r.get("module"))
            if q is None:
                continue
            if q.get("kind") == "inductive":
                return _within(q.get("range"), r.get("range"))
            if q.get("kind") != "ctor":
                return False
        return False

    part = {r["name"]: r.get("kind") in PART_KINDS or part_of_inductive(r) for r in records}
    written = [r for r in records
               if r.get("range") and r.get("user_facing") and not part[r["name"]]]
    written.sort(key=lambda r: (r.get("module") or "", r["range"]["line"], shown[r["name"]]))
    index = {r["name"]: i for i, r in enumerate(written)}
    written_by_shown: dict[str, list[dict]] = {}
    for r in written:
        written_by_shown.setdefault(shown[r["name"]], []).append(r)

    def owner_of(r: dict) -> int | None:
        for p in _prefixes(shown[r["name"]]):
            q = same_module(written_by_shown.get(p, []), r.get("module"))
            if q is not None:
                return index[q["name"]]
        return None

    owner = {r["name"]: owner_of(r) for r in records if r["name"] not in index}
    memo: dict[str, frozenset] = {}

    def resolve(name: str, stack: frozenset = frozenset()) -> frozenset:
        if name in index:
            return frozenset((index[name],))
        if owner.get(name) is not None:
            return frozenset((owner[name],))
        if name in memo:
            return memo[name]
        r = by.get(name)
        if r is None or name in stack:
            return frozenset()
        out = frozenset().union(*(resolve(c, stack | {name})
                                  for c in r.get("statement_uses", []) + r.get("value_uses", [])))
        memo[name] = out
        return out

    n = len(written)
    st = [set() for _ in range(n)]
    va = [set() for _ in range(n)]
    folded = [0] * n
    for i, r in enumerate(written):
        for c in r.get("statement_uses", []):
            st[i] |= resolve(c)
        for c in r.get("value_uses", []):
            va[i] |= resolve(c)
    for r in records:
        o = owner.get(r["name"])
        if o is None:
            continue
        folded[o] += 1
        target = st if part[r["name"]] else va
        for c in r.get("statement_uses", []) + r.get("value_uses", []):
            target[o] |= resolve(c)
    for i in range(n):
        st[i].discard(i)
        va[i].discard(i)
    out = Folded(names=[r["name"] for r in written], shown=[shown[r["name"]] for r in written],
                 records=written, statement=st, value=va, folded=folded, owner=owner,
                 index=index)
    out._resolve = resolve
    return out
