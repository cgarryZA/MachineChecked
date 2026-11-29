"""`review read --context` for a definition no passage defines: candidate passages of the paper
that may define it, each with why it was proposed (a label a passage cites that no claim holds,
the first use of a macro of the paper's own, a notation paragraph that uses a symbol the
passages use). They are context, never pins, and hold nothing of the Lean or of anyone's
reading, so they are shown before the reading is locked. The paper is synthetic; nothing builds
Lean."""

import json

import pytest

from prooflens import cli
from prooflens import review_cli as rc

WHO = "human:Candidate-Reviewer"
AUTHORED = "AUTHORED-NOTE: the filtration is read as complete."
SOURCE = r"""\documentclass{article}
\newcommand{\F}{\mathcal{F}}
\begin{document}
\section{Notation}

Throughout, $(\Omega, \mathcal{F}, P)$ is a probability space.

The filtration is
\begin{equation}\label{eq:filt}
  \F_t = \sigma(W_s : s \le t).
\end{equation}

\section{Results}

\begin{theorem}\label{thm:adapted}\lean{Syn.adapted}
Every solution is adapted to $\F$ of \eqref{eq:filt}, a sub-$\sigma$-field of $\mathcal{F}$.
\end{theorem}

\begin{lemma}\label{lem:other}
A lemma that says nothing of it.
\end{lemma}
\end{document}
"""
LINES = SOURCE.split("\n")


def claim(cid, kind, number, a, b, label, **more):
    return {"id": cid, "key": cid.split(":", 1)[1], "paper": "S", "kind": kind, "number": number,
            "heading": None, "location": "main.tex",
            "anchor": {"kind": "exact", "file": "main.tex", "line": a, "label": label},
            "excerpt": {"file": "main.tex", "start_line": a, "end_line": b},
            "statement_tex": "\n".join(LINES[a - 1:b]), "source_sha256": "s" * 64,
            "links": [], "clauses": [], "status": "reviewed by an author",
            "correspondence": {"note": AUTHORED}, "reviews": [{"reading": AUTHORED}], **more}


CLAIMS = [claim("S:thm:adapted", "theorem", "Theorem 2.1", 15, 17, "thm:adapted"),
          claim("S:lem:other", "lemma", "Lemma 2.2", 19, 21, "lem:other")]
UNITS = {"def": {"id": "def:Syn.Filtration", "kind": "def", "name": "Syn.Filtration",
                 "lean": ["Syn.Filtration"], "claims": [{"id": "S:thm:adapted"}]},
         "link": {"id": "link:thm:adapted", "kind": "link", "name": "Syn.adapted",
                  "lean": ["Syn.adapted"], "claims": [{"id": "S:thm:adapted"}]}}


@pytest.fixture
def work(tmp_path, monkeypatch):
    work = tmp_path / "proj" / ".machinechecked"
    data = work / "site" / "data"
    (data / "claims").mkdir(parents=True)
    (data / "decls").mkdir()
    for ch in CLAIMS:
        (data / "claims" / f"{ch['key']}.json").write_text(json.dumps(ch), encoding="utf-8")
    (data / "index.json").write_text(json.dumps({
        "schema": "prooflens/manifest@1", "mode": "simple", "release": "v-cand",
        "project": {"name": "syn"}, "papers": [{"id": "S", "title": "Synthetic"}],
        "claims": [{"id": ch["id"], "paper": "S", "number": ch["number"], "kind": ch["kind"],
                    "file": f"{ch['key']}.json"} for ch in CLAIMS]}), encoding="utf-8")
    (data / "review-queue.json").write_text(json.dumps({
        "schema": "prooflens/review-queue@1", "release": "v-cand", "mode": "simple",
        "units": [{**u, "papers": ["S"], "state": "pending", "reason": "Short"}
                  for u in UNITS.values()]}), encoding="utf-8")
    (work / "sources" / "S").mkdir(parents=True)
    (work / "sources" / "S" / "main.tex").write_text(SOURCE, encoding="utf-8")
    monkeypatch.setattr(cli, "_built_work", lambda a: (work, work.parent))
    return work


def read(capsys, uid, *args):
    cli.main(["review", "read", uid, *args, "--as", WHO])
    out = capsys.readouterr().out
    return json.loads(out) if "--json" in args else out


def test_candidates_for_a_definition_no_passage_defines(work, capsys):
    doc = read(capsys, UNITS["def"]["id"], "--context", "--json")
    c = doc["paper"]["candidates"]
    assert c["available"] and "not a pin" in c["note"]
    got = {(e["start_line"], e["end_line"]): e["why"] for e in c["candidates"]}
    assert got == {
        (6, 6): ["a notation or setting paragraph that uses the symbol F a passage uses"],
        (8, 11): ["it holds \\label{eq:filt}, which a passage cites and no claim of the "
                  "inventory holds", "it is the first use of \\F, which a passage uses"]}
    # The passage itself and the unrelated lemma are not proposed.
    assert all(e["start_line"] < 15 for e in c["candidates"])
    # Nothing of the Lean, the lean tags or anyone's reading is shown before the lock.
    text = json.dumps(c, ensure_ascii=False)
    for x in ("Syn.Filtration", "Syn.adapted", "\\lean", AUTHORED):
        assert x not in text
    out = read(capsys, UNITS["def"]["id"], "--context")
    assert "Candidate defining passages (a candidate passage that may define the object" in out
    assert "main.tex:8-11, proposed because it holds \\label{eq:filt}" in out
    assert "Syn.Filtration" not in out[out.find("Candidate defining passages"):]


def test_only_for_a_definition_and_only_on_request(work, capsys):
    assert "candidates" not in read(capsys, UNITS["def"]["id"], "--json")["paper"]
    assert "candidates" not in read(capsys, UNITS["link"]["id"], "--context", "--json")["paper"]


def test_without_the_source_it_says_so(work, capsys):
    s = rc.Session(work, rc.parse_reviewer(WHO), evidence={"kind": "snapshot"})
    pk = s.read(UNITS["def"]["id"], as_json=True, context=True)
    assert pk["paper"]["candidates"]["available"] is False
    import shutil
    shutil.rmtree(work / "sources")
    c = read(capsys, UNITS["def"]["id"], "--context", "--json")["paper"]["candidates"]
    assert c == {"available": False, "reason": "the build holds no copy of the paper's source"}
