"""A review snapshot without the paper's text, of statements with `%` comments in them (#882).

The build reads a statement's environment body without its comments (`util.strip_comments`), so
the text it keeps is no passage of the source as it is. The snapshot finds it as the same reading
of a range of the source (the form `uncommented`), and a reviewer reads it again from the source
the same way, checked against its digest. A text that no range of the source gives is still
refused. The fast tests use a synthetic paper (the site of `test_compare.write_site`); the last
builds the toy example with a commented statement."""

import json
from pathlib import Path

import pytest

from conftest import needs_lean, needs_tex
from prooflens import cli
from prooflens import review_snapshot as rs
from prooflens import snapshot_text as st
from prooflens.tex import statement_at
from prooflens.util import norm_ws, strip_comments
from test_compare import write_site
from test_snapshot_without_text import private, review

THEOREMS = [
    # A comment inside a display, between two rows.
    "\\begin{theorem}[Bound]\\label{thm:t0}\n"
    "For every $n$,\n"
    "\\begin{align*}\n"
    "  a_n &\\le C \\\\\n"
    "% the constant from Lemma 2\n"
    "  b_n &\\le D.\n"
    "\\end{align*}\n"
    "\\end{theorem}\n",
    # A comment at the end of a line, and a word cut by a comment.
    "\\begin{theorem}\\label{thm:t1}\n"
    "Every jet is bounded, % uniformly in $n$\n"
    "and the bound is sharp%\n"
    "ly attained.\n"
    "\\end{theorem}\n",
    # A comment holding a reference, and a title holding one, with an escaped percent kept.
    "\\begin{theorem}[As in \\eqref{eq:x}]\\label{thm:t2}\n"
    "At least 50\\% of the mass lies below $C$ % by \\eqref{eq:x} and \\ref{thm:t0}\n"
    "for every $n \\ge 1$.\n"
    "\\end{theorem}\n",
]


def kept(path: Path, line: int) -> str:
    """What the build keeps of the theorem opening on `line` of `path` (`tex.parse_plx`)."""
    return norm_ws(strip_comments(statement_at(path, line, "theorem")))


@pytest.fixture
def paper(tmp_path):
    """The synthetic site whose claims t0, t1 and t2 state the theorems above, from `main.tex`;
    returns the site data and the source's folder."""
    data = write_site(tmp_path, n_claims=3)
    src = tmp_path / "work" / "sources" / "S"
    src.mkdir(parents=True)
    main, lines = "\\documentclass{article}\n\\begin{document}\n", []
    for t in THEOREMS:
        lines.append(main.count("\n") + 1)
        main += t + "\n"
    (src / "main.tex").write_text(main + "\\end{document}\n")
    for i, line in enumerate(lines):
        f = data / "claims" / f"S_thm_t{i}.json"
        ch = json.loads(f.read_text())
        text = kept(src / "main.tex", line)
        ch["statement_tex"] = text
        ch["anchor"] = {**ch["anchor"], "kind": "exact", "file": "main.tex", "line": line,
                        "statement": text}
        ch["excerpt"] = None
        f.write_text(json.dumps(ch))
    index = json.loads((data / "index.json").read_text())
    index["papers"][0]["mode"] = "latex"
    (data / "index.json").write_text(json.dumps(index))
    return data, src


def test_statements_with_comments_are_left_out_and_found_again(paper, tmp_path):
    data, src = paper
    texts = {i: json.loads((data / "claims" / f"S_thm_t{i}.json").read_text())["statement_tex"]
             for i in range(3)}
    # What the build keeps has no comment in it, and is no passage of the source as it is.
    assert "Lemma 2" not in texts[0] and "uniformly" not in texts[1] and "sharp ly" in texts[1]
    assert "\\ref{thm:t0}" not in texts[2] and "50\\% of the mass" in texts[2]
    raw = (src / "main.tex").read_bytes()
    assert all(t not in raw.decode() for t in texts.values())
    m = rs.pack(data, tmp_path / "snap", without=private(src))
    assert m["schema"] == rs.SCHEMA_WITHOUT_TEXT
    refs = json.loads((tmp_path / "snap" / st.REFS).read_text())["claims"]
    for i in (0, 1, 2):
        for r in refs[f"claims/S_thm_t{i}.json"]:
            a, b = r["bytes"]
            assert r["form"] == "uncommented" and st.formed(raw[a:b], r["form"]) == texts[i]
        ch = json.loads((tmp_path / "snap" / "data" / "claims" / f"S_thm_t{i}.json").read_text())
        assert ch["statement_tex"] is None and ch["anchor"]["statement"] is None


def test_review_reads_the_passage_again_without_its_comments(paper, tmp_path, capsys):
    data, src = paper
    rs.pack(data, tmp_path / "with-text")
    rs.pack(data, tmp_path / "without", without=private(src))
    expected, _ = review(capsys, tmp_path / "wa", tmp_path / "with-text", "read", "link:thm:t0",
                         "--json")
    got, _ = review(capsys, tmp_path / "wb", tmp_path / "without", "read", "link:thm:t0",
                    "--json", given=[f"S={src}"])
    assert got == expected
    shown = json.dumps([p.get("text") for p in json.loads(got)["paper"]["passages"]])
    assert "a_n &\\\\le C" in shown and "Lemma 2" not in shown and "uniformly" not in shown


def test_a_text_the_source_does_not_give_is_still_refused(paper, tmp_path):
    data, src = paper
    f = data / "claims" / "S_thm_t1.json"
    ch = json.loads(f.read_text())
    # The comment's words kept, as if the comment were printed: no reading of the source gives it.
    ch["statement_tex"] = "Every jet is bounded, uniformly in $n$ and the bound is sharp"
    f.write_text(json.dumps(ch))
    with pytest.raises(rs.SnapshotError, match="statement_tex of S:thm:t1 is no passage"):
        rs.pack(data, tmp_path / "snap", without=private(src))


@needs_lean
@needs_tex
def test_the_toy_with_a_commented_statement_and_its_text_private_builds_its_snapshot(
        toy, monkeypatch, capsys):
    """The issue's example: the toy's Gauss theorem with a comment inside its display and one at
    the end of a line, its text private and a review snapshot kept. `build` writes the snapshot
    without the text, and `review read` gives the statement as the build read it."""
    tex = next((toy / "paper").glob("*.tex"))
    src = tex.read_text()
    old = "For every natural number $n$,\n\\begin{equation}\\label{eq:gauss}\n" \
          "  2\\,T_n = n(n+1).\n"
    assert old in src
    tex.write_text(src.replace(old, "For every natural number $n$, % the sum of the first n\n"
                               "\\begin{equation}\\label{eq:gauss}\n"
                               "% the identity of Lemma 2, see \\eqref{eq:gauss}\n"
                               "  2\\,T_n = n(n+1).\n"))
    cfg = toy / "machinechecked.toml"
    cfg.write_text(cfg.read_text().replace("publish = { pdf = true, source_text = true,",
                                           "publish = { pdf = true, source_text = false,")
                   + '\n[review]\nsnapshot = "review-snapshot"\n')
    monkeypatch.chdir(toy)
    cli.main(["build"])
    assert "the text of paper T is left out" in capsys.readouterr().out
    refs = json.loads((toy / "review-snapshot" / st.REFS).read_text())["claims"]
    assert any(r["form"] == "uncommented" for rs_ in refs.values() for r in rs_)
    cli.main(["review", "read", "def:Toy.triangle", "--json", "--as", "human:Toy-Referee",
              "--snapshot", str(toy / "review-snapshot"), "--paper-source", str(toy / "paper")])
    shown = [p.get("text") or "" for p in json.loads(capsys.readouterr().out)["paper"]["passages"]]
    gauss = [t for t in shown if "2\\,T_n = n(n+1)." in t]
    assert gauss and all("Lemma 2" not in t and "the sum of the first" not in t for t in gauss)
