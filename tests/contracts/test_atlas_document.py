"""The atlas document (#813, #814, #815, #816) on synthetic probe records: measures, clusters,
positions and main results, with the standard library only and no Lean."""

import json

import pytest

from prooflens import atlas
from prooflens.schemas import validate


def rec(name, module="Toy.A", line=1, uses=(), st=(), kind="theorem", **extra):
    return {"name": name, "kind": kind, "module": module,
            "range": {"line": line, "end_line": line}, "user_facing": True,
            "statement_uses": list(st), "value_uses": list(uses), "doc": None,
            "statement_external": 1, "value_external": 2, **extra}


def doc_of(records, main=None, **kw):
    d, text = atlas.document(records, release="r-1", project={"name": "p", "commit": "c" * 40,
                                                              "repository": None},
                             tool={"name": "machinechecked", "version": "0"}, main=main, **kw)
    validate(d, "atlas")
    validate(text, "atlas-text")
    return d, text


def col(d, field, name):
    return d["declarations"][field][d["declarations"]["name"].index(name)]


def saved(*names):
    return [{"basis": "saved", "names": [{"name": n, "claims": []} for n in names],
             "workspace": "w1", "reviewer": "alice", "by": "alice", "at": "2026-01-01T00:00:00Z",
             "pins": {"release": "r-0", "commit": "c" * 40}, "selected": [{"decl": n} for n in names],
             "problems": []}]


def test_a_chain_and_a_diamond():
    """With `main → a → b` and `main → b`: `main` has depth 2, `b` is one step from the main
    result, two declarations depend on `b`, and the longest chain is `main, a, b`."""
    rs = [rec("main", uses=["a", "b"], line=3), rec("a", uses=["b"], line=2), rec("b", line=1)]
    d, _ = doc_of(rs, saved("main"))
    assert col(d, "depth", "main") == 2 and col(d, "steps", "b") == 1
    assert col(d, "depended_on_by", "b") == 2 and col(d, "depends_on", "main") == 2
    assert [d["declarations"]["name"][i] for i in d["chain"]] == ["main", "a", "b"]
    assert d["counts"]["used"] == 3 and d["counts"]["unused"] == 0
    assert d["closures"] == {"method": "bitsets"}


def test_a_cycle_counts_as_one_step_and_an_unreached_declaration_has_no_steps():
    rs = [rec("top", uses=["x"], line=1), rec("x", uses=["y"], line=2),
          rec("y", uses=["x", "z"], line=3), rec("z", line=4), rec("lonely", uses=["z"], line=5)]
    d, _ = doc_of(rs, saved("top"))
    assert col(d, "depth", "x") == col(d, "depth", "y") == 1 and col(d, "depth", "top") == 2
    # x and y rest on each other and on z.
    assert col(d, "depends_on", "x") == 2 and col(d, "depended_on_by", "z") == 4
    assert col(d, "steps", "lonely") is None and d["counts"]["unused"] == 1


def test_the_counts_are_the_same_in_batches(monkeypatch):
    """Above the stated size the closures are counted in batches, and the document says so."""
    rs = [rec(f"d{i}", uses=[f"d{j}" for j in (i // 2, i // 3) if j < i], line=i)
          for i in range(60)]
    small, _ = doc_of(rs, saved("d59"))
    monkeypatch.setattr(atlas, "BITSET_LIMIT", 10)
    monkeypatch.setattr(atlas, "BATCH", 7)
    big, _ = doc_of(rs, saved("d59"))
    assert big["closures"] == {"method": "batched", "batch": 7}
    for f in ("depends_on", "depended_on_by", "depth", "steps"):
        assert big["declarations"][f] == small["declarations"][f]


def test_the_document_names_its_release_commit_and_main_results():
    d, text = doc_of([rec("t", st=["s"]), rec("s", kind="def", line=2, doc="Defines s.")],
                     saved("t"), statements={"t": "s", "s": "ℕ" * 5000})
    assert d["release"] == "r-1" and d["project"]["commit"] == "c" * 40
    mr = d["main_results"]
    assert mr["basis"] == "saved" and mr["by"] == "alice" and mr["pins"]["release"] == "r-0"
    assert mr["declarations"] == [d["declarations"]["name"].index("t")]
    i = d["declarations"]["name"].index("s")
    assert text["doc"][i] == "Defines s." and text["statement_cut"][i] == 1
    assert text["statement"][i].endswith(" …") and len(text["statement"][i]) == 4002
    # The statement use is marked as such.
    k = d["declarations"]["name"].index("t")
    lo, hi = d["edges"]["uses"]["offsets"][k], d["edges"]["uses"]["offsets"][k + 1]
    assert d["edges"]["uses"]["targets"][lo:hi] == [i] and d["edges"]["uses"]["statement"][lo:hi] == [1]


# -- main results (#816) -------------------------------------------------------------------

def test_a_saved_selection_reports_what_the_build_lacks():
    rs = [rec("t1", uses=["l"]), rec("t4", line=2), rec("l", line=3), rec("other", line=4)]
    choice = saved("t1", "gone")
    choice[0]["problems"] = [{"problem": "not declared", "decl": "gone"}]
    d, _ = doc_of(rs, choice + [{"basis": "accepted-clauses", "names": [{"name": "t4"}]}])
    mr = d["main_results"]
    assert mr["basis"] == "saved" and mr["left_out"] == ["gone"]
    assert mr["problems"] == [{"problem": "not declared", "decl": "gone"}]
    assert [d["declarations"]["name"][i] for i in mr["declarations"]] == ["t1"]
    assert d["counts"]["used"] == 2 and col(d, "steps", "other") is None


@pytest.mark.parametrize("basis", ["accepted-clauses", "links"])
def test_each_fallback_and_the_tools_own_choice(basis):
    rs = [rec("ex", uses=["big"], line=1), rec("big", uses=["l1", "l2"], line=2),
          rec("l1", line=3), rec("l2", line=4), rec("thm", uses=["l1"], line=5)]
    d, _ = doc_of(rs, [{"basis": basis, "names": [{"name": "thm", "claims": ["T:1"]}]}])
    mr = d["main_results"]
    assert mr["basis"] == basis and mr["rule"] == atlas.RULES[basis]
    assert mr["claims_of"] == [["T:1"]] and d["counts"]["used"] == 2
    # A fallback that names nothing in the map leaves the choice to the tool, which says so.
    d, _ = doc_of(rs, [{"basis": basis, "names": [{"name": "nowhere"}]}])
    mr = d["main_results"]
    assert mr["basis"] == "tool" and mr["rule"] == atlas.TOOL_RULE
    names = [d["declarations"]["name"][i] for i in mr["declarations"]]
    assert names == ["ex", "thm"] and mr["star"] == d["declarations"]["name"].index("ex")


def test_an_empty_project_has_a_map_with_nothing_in_it():
    d, text = doc_of([])
    assert d["counts"]["declarations"] == 0 and d["main_results"]["star"] is None
    assert d["chain"] == [] and d["clusters"]["list"] == [] and text["statement"] == []


def test_a_generated_main_result_stands_for_its_declaration():
    rs = [rec("t", uses=["t._proof_1"]), rec("t._proof_1", user_facing=False, uses=["l"])]
    rs[1]["range"] = None
    rs.append(rec("l", line=3))
    d, _ = doc_of(rs, saved("t._proof_1"))
    assert d["main_results"]["declarations"] == [d["declarations"]["name"].index("t")]


# -- clusters (#814) -----------------------------------------------------------------------

def modules_doc(modules, **kw):
    rs = [rec(f"{m}.d{k}", module=m, line=k + 1) for m, count in modules for k in range(count)]
    return doc_of(rs, **kw)[0]


def labels(d):
    return {c["label"]: c["size"] for c in d["clusters"]["list"]}


def test_a_deep_tree_is_cut_at_its_directories():
    mods = [(f"Lib.Analysis.Measure.M{i}", 40) for i in range(6)] + \
           [(f"Lib.Algebra.Group.G{i}", 40) for i in range(6)] + [("Lib.Basic", 10)]
    d = modules_doc(mods)
    ls = labels(d)
    assert sum(ls.values()) == 490 and len(ls) >= 3
    assert all(not l.startswith("Lib") for l in ls)
    assert any(l.startswith("Analysis") for l in ls) and any(l.startswith("Algebra") for l in ls)
    assert all(size * 12 <= 490 or "·" in l or len(ls) >= 30 for l, size in ls.items())


def test_a_flat_directory_is_cut_by_the_words_of_its_file_names():
    """`Toy/Bounds/Upper`, `Toy/Bounds/Lower` and forty files `Toy/Limit*`: the clusters are
    `Bounds` and `Limit…`, cut further only where one dominates."""
    mods = [("Toy.Bounds.Upper", 6), ("Toy.Bounds.Lower", 6)] + \
           [(f"Toy.Limit{w}", 3) for w in ("Sup", "Inf", "Seq", "Cauchy") for _ in range(1)] + \
           [(f"Toy.Limit{w}{k}", 3) for w in ("Sup", "Inf") for k in "ABCDEFGHIJKLMNOPQR"]
    d = modules_doc(mods)
    ls = labels(d)
    assert "Bounds" in ls and any(l.startswith("Limit") for l in ls)
    assert sum(ls.values()) == 12 + 12 + 108


def test_names_with_digits_and_acronyms_split_into_words():
    assert atlas.module_levels("Toy.C12Mollify", "Toy") == ["C12", "Mollify"]
    assert atlas.module_levels("Toy.Ito.JumpFormulaClosure", "Toy") == \
        ["Ito", "Jump", "Formula", "Closure"]
    assert atlas.module_levels("Toy.LpSpaceHTTP2", "Toy") == ["Lp", "Space", "HTTP2"]
    assert atlas.module_levels("Toy", "Toy") == ["Toy"]


def test_a_project_with_one_module_is_one_cluster():
    d = modules_doc([("Single", 7)])
    assert len(d["clusters"]["list"]) == 1 and d["clusters"]["list"][0]["size"] == 7
    assert d["clusters"]["list"][0]["prefixes"] == ["Single"]


def test_the_clusters_are_deterministic():
    mods = [(f"Lib.Part{c}{k}", 5) for c in "ABCDEF" for k in range(8)]
    assert modules_doc(mods)["clusters"] == modules_doc(list(reversed(mods)))["clusters"]


def test_configured_clusters_replace_the_computed_ones_and_report_the_rest():
    spec = atlas.read_cluster_config([{"label": "Bounds", "prefixes": ["Toy.Bounds"]},
                                      {"label": "Upper only", "prefixes": ["Toy.Bounds.Upper"]}])
    d = modules_doc([("Toy.Bounds.Upper", 2), ("Toy.Bounds.Lower", 3), ("Toy.Other", 1)],
                    clusters=spec)
    assert d["clusters"]["source"] == "configured"
    assert labels(d) == {"Bounds": 3, "Upper only": 2, "modules no cluster names": 1}
    assert d["clusters"]["unmatched_modules"] == ["Toy.Other"]
    from prooflens.config import ConfigError
    with pytest.raises(ConfigError):
        atlas.read_cluster_config([{"label": "x"}])


# -- positions (#815) ----------------------------------------------------------------------

def project(n=120, extra=()):
    rs = []
    for i in range(n):
        m = f"Lib.Part{'ABC'[i % 3]}"
        rs.append(rec(f"{m}.d{i}", module=m, line=i + 1,
                      uses=[f"Lib.Part{'ABC'[j % 3]}.d{j}" for j in (i // 2, i // 3) if j < i]))
    return rs + list(extra)


def test_the_same_project_gives_the_same_positions():
    a, _ = doc_of(project())
    b, _ = doc_of(list(reversed(project())))
    assert json.dumps(a, sort_keys=True) == json.dumps(b, sort_keys=True)
    assert a["layout"] == {"version": "atlas-layout@3", "arrangements": ["together", "apart"]}
    n = a["counts"]["declarations"]
    assert all(t == -1 or a["declarations"]["cluster"][t] == a["declarations"]["cluster"][i]
               for i, t in enumerate(a["declarations"]["tree"]))
    assert len(a["declarations"]["x"]) == n and len(a["clusters"]["list"]) == 3


def test_a_new_leaf_moves_only_its_neighbourhood():
    """One new lemma leaves every other cluster where it was, in both arrangements, unless its
    own cluster's extent crosses a step; inside its cluster a new root can reshuffle the head.
    Across leaves added to different places of projects of three sizes, most leave the extent
    as it was."""
    kept = tried = 0
    for n in (120, 300, 600):
        before, _ = doc_of(project(n))
        for at in range(3, 60, 7):
            leaf = rec("Lib.PartA.leaf", module="Lib.PartA", line=99999,
                       uses=[f"Lib.PartA.d{3 * at}"])
            after, _ = doc_of(project(n, extra=[leaf]))
            tried += 1
            if [c["r"] for c in before["clusters"]["list"]] != \
                    [c["r"] for c in after["clusters"]["list"]]:
                continue
            kept += 1
            pos = lambda d: {k: v for k, *v in zip(  # noqa: E731
                d["declarations"]["name"], d["declarations"]["x"], d["declarations"]["y"],
                d["declarations"]["apart_x"], d["declarations"]["apart_y"])}
            p, q = pos(before), pos(after)
            assert all(p[k] == q[k] for k in p if not k.startswith("Lib.PartA.")), at
    assert kept * 3 >= tried * 2, (kept, tried)


# The same picture on every machine: the layout is computed with + - * / and square roots only,
# which IEEE 754 rounds correctly everywhere, so its positions are the same bits on any platform
# and Python version. The hash below was computed on one machine; CI's runners must agree.
LAYOUT_BITS = "b6b90658d24c557556ac81674bcbdb60e6212c169c056dceb3df955dc661e487"


def test_the_layout_is_the_same_bits_on_every_machine():
    import hashlib
    g = atlas.Graph(project())
    cl, lst, _ = atlas.computed_clusters([r["module"] for r in g.fold.records],
                                         [u + b for u, b in zip(g.uses, g.users)])
    pos = atlas.layout(g.n, g.fold.shown, g.uses, g.users, cl, len(lst), g.measures["depth"],
                       [c["label"] for c in lst])
    bits = " ".join(v.hex() for k in ("x", "y", "apart_x", "apart_y", "cx", "cy", "apart_cx",
                                      "apart_cy", "r", "turn") for v in pos[k])
    assert hashlib.sha256(bits.encode()).hexdigest() == LAYOUT_BITS


def test_the_layout_calls_no_function_of_the_platforms_mathematical_library():
    import inspect
    import re
    src = "".join(inspect.getsource(f) for f in (
        atlas.layout, atlas._burst, atlas._settle, atlas._separate, atlas._extent,
        atlas._cos_sin, atlas._ln1p, atlas._atan2, atlas._remainder, atlas._norm, atlas.unit))
    used = set(re.findall(r"math\.(\w+)", src))
    assert used <= {"sqrt", "floor", "ceil"}, used
    assert not re.search(r"\*\*\s*[0-9.]*\.", src), "a fractional power"
    assert abs(atlas._cos_sin(1.0)[0] - 0.5403023058681398) < 1e-12
    assert abs(atlas._ln1p(9.0) - 2.302585092994046) < 1e-9
    import math
    for y, x in ((1.0, 2.0), (-3.0, 0.5), (0.2, -4.0), (-1.0, -1.0), (5.0, 0.0), (0.0, -2.0)):
        assert abs(atlas._atan2(y, x) - math.atan2(y, x)) < 1e-12, (y, x)
    assert abs(atlas._remainder(7.0) - math.remainder(7.0, 2 * math.pi)) < 1e-12


def test_the_document_does_not_depend_on_the_order_python_hashes_strings_in():
    import os
    import subprocess
    import sys
    from pathlib import Path
    here = Path(__file__).resolve().parent
    code = ("import json, hashlib\nfrom test_atlas_document import project, doc_of\n"
            "print(hashlib.sha256(json.dumps(doc_of(project())[0], sort_keys=True)"
            ".encode()).hexdigest())")
    outs = {subprocess.run([sys.executable, "-c", code], cwd=here, capture_output=True, text=True,
                           env={**os.environ, "PYTHONHASHSEED": seed,
                                "PYTHONPATH": os.pathsep.join([str(here), *sys.path])},
                           check=True).stdout for seed in ("1", "2")}
    assert len(outs) == 1


# -- the two arrangements (#815) -------------------------------------------------------------

def entangled(n=3000, k=24):
    """A synthetic library whose clusters use one another heavily: each declaration uses three
    earlier ones, two of them in other modules, and every module has a long chain of lemmas."""
    import random
    rnd = random.Random(7)
    mods = [f"Lib.Part{c}{w}" for c in "ABCDEF" for w in ("Basic", "Main", "Aux", "More")][:k]
    rs = []
    for i in range(n):
        m = mods[i % len(mods)]
        uses = set()
        if i >= len(mods):
            uses.add(f"d{i - len(mods)}")
        for _ in range(2):
            if i:
                uses.add(f"d{rnd.randrange(i)}")
        rs.append(rec(f"d{i}", module=m, line=i + 1, uses=sorted(uses)))
    return rs


def test_apart_has_no_overlapping_extents_and_each_cluster_moves_as_one():
    d, _ = doc_of(entangled())
    D, C = d["declarations"], d["clusters"]["list"]
    assert len(C) >= 4
    for a in range(len(C)):
        for b in range(a + 1, len(C)):
            dx, dy = C[a]["apart_x"] - C[b]["apart_x"], C[a]["apart_y"] - C[b]["apart_y"]
            assert (dx * dx + dy * dy) ** 0.5 >= C[a]["r"] + C[b]["r"], (C[a], C[b])
    for i, c in enumerate(D["cluster"]):
        move = (round(C[c]["apart_x"] - C[c]["x"], 2), round(C[c]["apart_y"] - C[c]["y"], 2))
        assert (round(D["apart_x"][i] - D["x"][i], 2), round(D["apart_y"][i] - D["y"][i], 2)) \
            == move, D["name"][i]
    # Together draws clusters that use one another close: their discs may overlap there.
    near = sum(1 for a in range(len(C)) for b in range(a + 1, len(C))
               if ((C[a]["x"] - C[b]["x"]) ** 2 + (C[a]["y"] - C[b]["y"]) ** 2) ** 0.5
               < C[a]["r"] + C[b]["r"])
    assert near > 0
    # Each cluster's extent holds 95 in 100 of its declarations, round its centre of mass.
    for c, cl in enumerate(C):
        own = [i for i, k in enumerate(D["cluster"]) if k == c]
        inside = sum(1 for i in own if ((D["x"][i] - cl["x"]) ** 2
                                        + (D["y"][i] - cl["y"]) ** 2) ** 0.5 <= cl["r"] + 0.02)
        assert inside >= 0.95 * len(own) - 1, cl["label"]


# -- small families (#814) -------------------------------------------------------------------

def test_a_directory_of_many_small_families_joins_them_to_the_clusters_they_use():
    """Forty files `Toy/Limit*`, thirty `Toy/Bound*` and fifty more, each with a first word of
    its own and five declarations: `Limit…` and `Bound…`, cut further by their next word, and
    each of the fifty joins the cluster it uses or is used by most, not fifty clusters of five.
    A family tied to nothing goes to `Other`."""
    words = ["Alpha", "Beta", "Gamma", "Delta", "Eps", "Zeta", "Eta", "Theta", "Iota", "Kappa"]
    rs = []
    for f in range(40):
        m = f"Toy.Limit{words[f % 10]}{f}"
        rs += [rec(f"{m}.d{k}", module=m, line=k + 1, uses=[f"{m}.d{k - 1}"] if k else [])
               for k in range(5)]
    for f in range(30):
        m = f"Toy.Bound{words[f % 10]}{f}"
        rs += [rec(f"{m}.d{k}", module=m, line=k + 1) for k in range(5)]
    for f in range(50):
        m = f"Toy.{chr(65 + f // 26)}{chr(97 + f % 26)}{chr(97 + (7 * f) % 26)}Lemma"
        target = "Toy.LimitAlpha0.d0" if f % 2 else "Toy.BoundAlpha0.d0"
        rs += [rec(f"{m}.d{k}", module=m, line=k + 1, uses=[target] if f < 49 else [])
               for k in range(5)]
    d, _ = doc_of(rs)
    C = d["clusters"]["list"]
    labels = [c["label"] for c in C]
    assert len(C) < 50 and any(l.startswith("Limit") for l in labels) \
        and any(l.startswith("Bound") for l in labels), labels
    # The fifty families joined clusters they use; their names are not in the labels.
    assert all(l.startswith(("Limit", "Bound", "Other")) for l in labels), labels
    lim = next(c for c in C if "Toy.LimitAlpha0" in c["prefixes"])
    assert "Toy.AbhLemma" in lim["prefixes"]
    # The one family tied to nothing is in `Other`.
    other = next(c for c in C if c["label"] == "Other")
    assert other["prefixes"] == ["Toy.BxfLemma"]
    # Families for the palette: in order of size, every cluster in one.
    fams = d["clusters"]["families"]
    assert sorted(k for f in fams for k in f["clusters"]) == list(range(len(C)))
    assert [f["size"] for f in fams] == sorted((f["size"] for f in fams), reverse=True)


# -- the split form (#821) -------------------------------------------------------------------

def test_the_split_form_holds_the_same_arrays_in_parts():
    """Split into chunks of 50, the document a reader loads first holds the drawing columns
    (both arrangements among them) and no names or edges; joined again, it is the single form,
    and the text chunks are the text document's arrays, in order."""
    d, text = doc_of(project(120))
    first, text_index, parts = atlas.split(d, text, chunk=50)
    validate(first, "atlas")
    validate(text_index, "atlas-text")
    assert first["form"] == "split" and "edges" not in first
    assert set(first["declarations"]) == set(atlas.DRAWN)
    assert {"apart_x", "apart_y"} <= set(first["declarations"])
    assert first["parts"]["chunk"] == 50 and len(first["parts"]["names"]) == 3
    assert first["edge_budget"]["all_edges_limit"] == atlas.ALL_EDGES_LIMIT
    assert [parts[p]["from"] for p in first["parts"]["names"]] == [0, 50, 100]
    assert set(parts[first["parts"]["columns"]]).isdisjoint(first["declarations"])
    # The direct counts, exactly the differences of the offsets the parts carry.
    uo, bo = d["edges"]["uses"]["offsets"], d["edges"]["used_by"]["offsets"]
    assert first["declarations"]["users"] == [bo[i + 1] - bo[i] for i in range(120)]
    assert parts[first["parts"]["columns"]]["direct_uses"] == [uo[i + 1] - uo[i]
                                                              for i in range(120)]
    assert len(first["declarations"]) == 11
    assert not {"users", "direct_uses"} & set(d["declarations"])
    assert atlas.joined(first, parts.__getitem__) == d
    assert all(part["release"] == "r-1" for part in parts.values())
    stale = {**parts, first["parts"]["uses"]: {**parts[first["parts"]["uses"]], "release": "r-0"}}
    with pytest.raises(ValueError, match="r-0"):
        atlas.joined(first, stale.__getitem__)
    assert text_index["chunk"] == 50 and len(text_index["files"]) == 3
    for f in ("statement", "statement_cut", "doc"):
        assert [v for p in text_index["files"] for v in parts[p][f]] == text[f]
    with pytest.raises(Exception):
        validate({**first, "edges": d["edges"]}, "atlas")
    with pytest.raises(Exception):
        validate({**d, "form": "split"}, "atlas")


def test_a_small_project_keeps_the_single_form():
    d, _ = doc_of(project(120))
    assert d["form"] == "single" and atlas.joined(d, None) is d
