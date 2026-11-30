"""Folding compiler-generated constants into the declarations they belong to (#812), on
synthetic probe records shaped as Lean writes them; `inspect` folds this way (the map is the
reference tool's, which folds by its own rule)."""

from prooflens.folding import fold, shown_name


def rec(name, kind="def", lines=None, facing=True, st=(), va=(), module="M", **extra):
    return {"name": name, "kind": kind, "module": module,
            "range": {"line": lines[0], "end_line": lines[1]} if lines else None,
            "user_facing": facing, "statement_uses": list(st), "value_uses": list(va), **extra}


def edges(f, name):
    i = f.index[name]
    return sorted(f.shown[j] for j in f.statement[i]), sorted(f.shown[j] for j in f.value[i])


def test_an_auxiliary_lemma_is_part_of_its_proof():
    """`theorem bound : P := by simp [helper]` compiles to `bound` and `bound._simp_1`, which
    mentions `helper`: the map has `bound → helper` in its value, and no point for the lemma."""
    f = fold([rec("helper", lines=(1, 1)),
              rec("bound", "theorem", (3, 4), va=["bound._simp_1"]),
              rec("bound._simp_1", "theorem", facing=False, st=["helper"], va=["helper"])])
    assert f.shown == ["helper", "bound"]
    assert edges(f, "bound") == ([], ["helper"])
    assert f.folded[f.index["bound"]] == 1 and f.owner["bound._simp_1"] == f.index["bound"]


def test_an_equation_lemma_and_a_matcher_belong_to_their_definition():
    """Equation lemmas can be generated in another module, where they were first asked for."""
    f = fold([rec("pick", lines=(1, 3), va=["pick._f"]),
              rec("pick._f", facing=False, va=["pick.match_1", "helper"]),
              rec("pick.match_1", facing=False),
              rec("pick.eq_1", "theorem", facing=False, st=["pick"], module="N"),
              rec("helper", lines=(5, 5)),
              rec("uses_eq", "theorem", (1, 1), va=["pick.eq_1"], module="N")])
    assert f.shown == ["pick", "helper", "uses_eq"]
    assert edges(f, "pick") == ([], ["helper"])
    assert f.folded[f.index["pick"]] == 3
    assert edges(f, "uses_eq") == ([], ["pick"])


def test_a_structure_holds_its_constructor_fields_and_eliminators():
    """A field or the constructor states what the structure is: its uses are in the structure's
    statement. A definition in the structure's namespace, outside its lines, is a declaration of
    its own; a field's default value is part of the structure's value."""
    f = fold([rec("Pair", "inductive", (10, 13), va=["Pair.mk"]),
              rec("Pair.mk", "ctor", (10, 10), st=["Pair", "Bound"], va=["Pair"]),
              rec("Pair.fst", lines=(11, 11), st=["Pair"], va=["Pair"], detail="projection"),
              rec("Pair.le", "theorem", (12, 12), st=["Pair", "Bound"]),
              rec("Pair.casesOn", lines=(10, 13), st=["Pair", "Pair.rec"]),
              rec("Pair.rec", "rec", (10, 13), st=["Pair", "Pair.mk"]),
              rec("Pair.snd._default", facing=False, va=["helper"]),
              rec("Pair.sum", lines=(15, 15), st=["Pair"], va=["Pair.fst"]),
              rec("Bound", lines=(1, 1)), rec("helper", lines=(2, 2))])
    assert f.shown == ["Bound", "helper", "Pair", "Pair.sum"]
    assert edges(f, "Pair") == (["Bound"], ["helper"])
    assert f.folded[f.index["Pair"]] == 6
    # A use of a field is a use of the structure.
    assert edges(f, "Pair.sum") == (["Pair"], ["Pair"])


def test_a_private_declaration_is_known_by_the_name_its_author_wrote():
    mangled = "_private.M.0.secret"
    f = fold([rec(mangled, "theorem", (1, 2), st=["helper"]),
              rec("_private.M.0.secret.match_1", facing=False, va=["helper2"]),
              rec("helper", lines=(4, 4)), rec("helper2", lines=(5, 5)),
              rec("uses_secret", "theorem", (7, 7), va=[mangled])])
    assert "secret" in f.shown and mangled in f.names
    assert edges(f, mangled) == (["helper"], ["helper2"])
    assert edges(f, "uses_secret") == ([], ["secret"])
    assert shown_name({"name": "_private.A.B.0.x.y", "module": "A.B"}) == "x.y"
    assert shown_name({"name": "_private.A.B.0.x", "user_name": "x"}) == "x"


def test_a_generated_constant_with_no_owner_is_looked_through():
    """A notation's macro rules belong to no declaration: what uses them uses what they use."""
    f = fold([rec("_aux_M___macroRules_term_1", facing=False, va=["helper", "_aux_2"]),
              rec("_aux_2", facing=False, va=["helper2", "_aux_M___macroRules_term_1"]),
              rec("helper", lines=(1, 1)), rec("helper2", lines=(2, 2)),
              rec("user", lines=(4, 4), st=["_aux_M___macroRules_term_1"])])
    assert f.owner["_aux_M___macroRules_term_1"] is None and f.owner["_aux_2"] is None
    assert edges(f, "user") == (["helper", "helper2"], [])
    assert sum(f.folded) == 0


def test_self_uses_are_dropped_and_order_is_deterministic():
    a = [rec("b", lines=(2, 2), va=["b", "a"]), rec("a", lines=(1, 1), va=["b.eq_1"]),
         rec("b.eq_1", "theorem", facing=False, st=["b"])]
    f, g = fold(a), fold(list(reversed(a)))
    assert f.names == g.names == ["a", "b"]
    assert edges(f, "b") == ([], ["a"]) and edges(f, "a") == ([], ["b"])
    assert f.resolve(["b.eq_1", "zzz"]) == {f.index["b"]}
