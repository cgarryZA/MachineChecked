// Browser tests of the built reader (engine/python/prooflens/web), in headless Chromium, at a
// laptop and a phone width. Run after `npm run build`: `node tests/reader.test.mjs`.
// Set CHROMIUM to a browser binary when Playwright's own is not installed, SHOTS to a directory
// to keep screenshots, and ONLY to a regular expression to run only the checks it matches.
//
// A paper page with two formalisations, written by the engine: the chosen project must drive
// every claim view, and the two projects' links must never show together. Needs the engine
// importable (`pip install -e .`); set PYTHON to choose the interpreter.
//
// The claim inspector is tested on the toy example's audit data (tests/fixtures/toy/data), as
// the engine exported it, served with the current reader. To refresh it after a change to the
// data format: `machinechecked build && machinechecked export --out OUT` in a copy of
// examples/toy-paper, then copy OUT/data there.

import "./presentation.test.mjs";
import "./review.test.mjs";
import "./coverage.test.mjs";
import "./retrieval.test.mjs";
import "./comparison.test.mjs";
import "./findings.test.mjs";
import "./connections.test.mjs";
import "./impact.test.mjs";
import "./mainresults.test.mjs";
import "./names.test.mjs";
import "./shared.test.mjs";
import "./workfile.test.mjs";
import "./mappalette.test.mjs";
import "./mapdoc.test.mjs";
import "./mappicture.test.mjs";
import { chromium } from "playwright";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import os from "node:os";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { GLOSS, gloss } from "../src/lib/gloss.js";
import { readingWords } from "../src/lib/coverage.js";
import { writeAtlas } from "./fixtures/make_atlas.mjs";
import { mapTests, toyMapTests } from "./map.test.mjs";

// Every plain-English note: a full Lean name, one short sentence or two, nothing about proofs.
for (const [name, text] of Object.entries(GLOSS)) {
  assert.match(name, /^[A-Z][\w.]*$/, `gloss key ${name}`);
  assert.ok(text.length > 10 && text.length <= 220 && /[.)]$/.test(text), `gloss of ${name}: ${text}`);
  assert.ok(!/verif|proved|proof|checked|correct/i.test(text), `gloss of ${name} speaks of proof`);
}
assert.equal(gloss("No.Such.Name"), null);
assert.equal(gloss("toString"), null, "only the table's own entries");

const here = path.dirname(fileURLToPath(import.meta.url));
// Text as it reads, with its white space collapsed.
const words = (s) => s.replace(/\s+/g, " ").trim();
const reader = path.resolve(here, "../../engine/python/prooflens/web");
const A = "alpha/project-a", B = "beta/project-b";

// The paper page is written by the engine (`prooflens.paper.write_paper_site`), as machinechecked.org
// writes its paper pages, so the test reads exactly the data a real page has.
const FIXTURE = String.raw`
import json, sys
from pathlib import Path
from prooflens.paper import claim_map, paper_claims, write_paper_site
A, B = "alpha/project-a", "beta/project-b"
def anchor(env, number, page, y0):
    return {"env": env, "number": number, "title": None, "begin": [page, 0, y0], "end": [page, 0, y0 + 40]}
def fy(rows):
    return {"sources": [{"title": "A paper with two formalisations", "relationship": "formalizes"}],
            "alignment": {"statements": [{"source": f"{k} {n}", "lean": names} for k, n, names in rows]}}
paper = {"id": "arxiv:2601.00001", "title": "A paper with two formalisations", "authors": ["A. Author"],
         "links": {}, "formalisations": [
             {"repository": A, "commit": "a" * 40, "stated_by": {"source": "formalization.yaml"},
              "report_url": "https://github.com/cgarryZA/machinechecked.org/issues/new?title=x"},
             {"repository": B, "commit": "b" * 40, "stated_by": {"source": "formalization.yaml"}}]}
anchors = [anchor("theorem", "1", 1, 100), anchor("theorem", "2", 1, 300),
           anchor("theorem", "3", 2, 100), anchor("lemma", "4", 2, 300)]
claims = paper_claims(anchors, paper["title"], [
    (paper["formalisations"][0], fy([("theorem", "1", ["A.Some.Rather.Long.Namespace.with_a_declaration_name_long_enough_to_overflow_a_phone"]), ("theorem", "3", ["A.three"])])),
    (paper["formalisations"][1], fy([("theorem", "2", ["B.two"]), ("theorem", "3", ["B.three"])]))])
write_paper_site(Path(sys.argv[1]), paper, claims, [612, 792], None, Path(sys.argv[2]))

# A long paper (30 pages), with statements early, in the middle and late, and its PDF.
def pdf(pages, text="Searchable paper page {n}. Alpha theorem."):
    objs = ["<< /Type /Catalog /Pages 2 0 R >>",
            "<< /Type /Pages /Kids [" + " ".join(f"{3 + i} 0 R" for i in range(pages)) +
            f"] /Count {pages} >>"]
    font = 3 + 2 * pages
    annot = font + 1
    objs += [f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 {font} 0 R >> >> /Contents {3 + pages + i} 0 R /Annots [{annot} 0 R] >>" for i in range(pages)]
    for i in range(pages):
        content = f"BT /F1 14 Tf 60 700 Td ({text.format(n=i + 1)}) Tj ET"
        objs.append(f"<< /Length {len(content)} >>\nstream\n{content}\nendstream")
    objs.append("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")
    objs.append("<< /Type /Annot /Subtype /Link /Rect [60 660 180 680] /A << /S /URI /URI (https://example.org/paper) >> >>")
    out, offsets = bytearray(b"%PDF-1.4\n"), []
    for i, o in enumerate(objs, 1):
        offsets.append(len(out))
        out += f"{i} 0 obj\n{o}\nendobj\n".encode()
    xref = len(out)
    out += f"xref\n0 {len(objs) + 1}\n0000000000 65535 f \n".encode()
    out += b"".join(f"{o:010d} 00000 n \n".encode() for o in offsets)
    out += f"trailer\n<< /Size {len(objs) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode()
    return bytes(out)
long_paper = {**paper, "id": "arxiv:2601.00002", "title": "A long paper", "formalisations": []}
long_claims = paper_claims([anchor("theorem", "2", 2, 300), anchor("theorem", "15", 15, 400),
                            anchor("theorem", "28", 28, 200)], long_paper["title"], [])
long_claims[0]["anchor"]["end"] = [3, 0, 150]
site = Path(sys.argv[1]).parent / "long"
write_paper_site(site, long_paper, long_claims, [612, 792], "paper.pdf", Path(sys.argv[2]))
(site / "paper.pdf").write_bytes(pdf(30))

# A long paper whose many claims have titles with mathematics, so the contents list is far taller
# than the window and holds KaTeX's absolutely positioned MathML.
tall_paper = {**paper, "id": "arxiv:2601.00004", "title": "A paper with many titled claims", "formalisations": []}
tall_anchors = [{**anchor("theorem", str(i), 1 + i // 2, 100 + 300 * (i % 2)), "title": f"Bound on $x_{{{i}}}^2 + \\sum_k a_k$"}
                for i in range(1, 61)]
tall_claims = paper_claims(tall_anchors, tall_paper["title"], [])
site = Path(sys.argv[1]).parent / "tall"
write_paper_site(site, tall_paper, tall_claims, [612, 792], "paper.pdf", Path(sys.argv[2]))
(site / "paper.pdf").write_bytes(pdf(31))

# A paper in two versions, one page each (as machinechecked.org writes them): arXiv v1, and the
# latest manuscript at a commit, whose claims are numbered differently and linked differently.
# Project A has an audit of each version (#42): the panel names each one's version and commit.
two = {**paper, "id": "arxiv:2601.00003", "title": "A paper in two versions",
       "formalisations": [{**paper["formalisations"][0], "audits": [
           {"url": "https://audit.example/a/v1/", "author": "A. Author"},
           {"url": "https://audit.example/a/latest", "author": "A. Author"}]},
                          paper["formalisations"][1]]}
versions = [{"id": "arxiv:2601.00003v1", "kind": "published", "href": "/versions/v1/",
             "pdf": "https://arxiv.org/pdf/2601.00003v1", "audits": [
                 {"url": "https://audit.example/a/v1/", "author": "A. Author", "repository": A, "commit": "1" * 40}]},
            {"id": "manuscript:abc1234", "kind": "manuscript", "revision": "abc1234" + "0" * 33,
             "href": "../latest/", "label": "arXiv v2", "audits": [
                 {"url": "https://audit.example/a/latest/", "author": "A. Author", "repository": A, "commit": "2" * 40}]}]
pages = {"v1": ([anchor("theorem", "1", 1, 100), anchor("theorem", "2", 1, 300),
                 anchor("theorem", "3", 1, 500)],
                [("theorem", "1", ["A.one"])], [("theorem", "2", ["B.two"])], "Version one text."),
         "latest": ([anchor("lemma", "1", 1, 100), anchor("theorem", "2", 1, 300),
                     anchor("theorem", "3", 1, 500)],
                    [("theorem", "3", ["A.three"])], [], "Latest manuscript text.")}
# The claim map between them (#225), from the two inventories: v1's Theorem 1 is the latest
# Theorem 3 with its statement changed (the same label), Theorem 2 became Lemma 1 (the same
# statement), Theorem 3 was removed, and the latest Theorem 2 is new (each has a label the other
# version lacks, so a removal and an addition are certain, #296).
inventory = {"v1": [("theorem-1", "Theorem 1", "thm:bound", "A bound."),
                    ("theorem-2", "Theorem 2", None, "An identity."),
                    ("theorem-3", "Theorem 3", "rem:old", "A remark.")],
             "latest": [("lemma-1", "Lemma 1", None, "An identity."),
                        ("theorem-2", "Theorem 2", "thm:new", "Another identity."),
                        ("theorem-3", "Theorem 3", "thm:bound", "A sharper bound.")]}
claim_maps = [claim_map(versions[0]["id"], [{"key": k, "number": n, "label": l, "statement": t}
                                            for k, n, l, t in inventory["v1"]],
                        versions[1]["id"], [{"key": k, "number": n, "label": l, "statement": t}
                                            for k, n, l, t in inventory["latest"]])]
for (name, (anchors, a_rows, b_rows, text)), v in zip(pages.items(), versions):
    site = Path(sys.argv[1]).parent / "versions" / name
    cl = paper_claims(anchors, two["title"], [(two["formalisations"][0], fy(a_rows)),
                                              (two["formalisations"][1], fy(b_rows))])
    write_paper_site(site, two, cl, [612, 792], "paper.pdf", Path(sys.argv[2]), audits={},
                     versions=versions, version=v["id"], claim_maps=claim_maps)
    (site / "paper.pdf").write_bytes(pdf(1, text))
    # On v1, project A's audit pins the version without pinning every claim; B's checks it.
    if name == "v1":
        idx = json.loads((site / "data" / "index.json").read_text())
        rec = {"kind": "published", "id": v["id"], "label": "arXiv v1"}
        idx["audits"] = {two["formalisations"][0]["repository"]: {"paper_version": {**rec, "checked": False}},
                         two["formalisations"][1]["repository"]: {"paper_version": {**rec, "checked": True}}}
        (site / "data" / "index.json").write_text(json.dumps(idx))
`;
const root = fs.mkdtempSync(path.join(os.tmpdir(), "mc-reader-"));
const made = spawnSync(process.env.PYTHON || "python3", ["-c", FIXTURE, path.join(root, "paper"), reader], { encoding: "utf8" });
if (made.status !== 0) throw new Error("the engine could not write the paper page:\n" + made.stderr);
fs.cpSync(reader, path.join(root, "toy"), { recursive: true });
fs.cpSync(path.join(here, "fixtures", "toy", "data"), path.join(root, "toy", "data"), { recursive: true });
const TOY = JSON.parse(fs.readFileSync(path.join(here, "fixtures", "toy", "data", "index.json"), "utf8"));
fs.writeFileSync(path.join(root, "toy/audit.json"), JSON.stringify({ schema: "machinechecked/audit@1", data: "data/index.json", author: "A. Author" }));
// The toy example with a synthetic map of its formalisation (fixtures/make_atlas.mjs), in a
// project whose repository is known, so that a declaration links to its source, at the commit
// the map names.
fs.cpSync(path.join(root, "toy"), path.join(root, "atlas"), { recursive: true });
fs.writeFileSync(path.join(root, "atlas/data/index.json"), JSON.stringify({ ...TOY, project: { ...TOY.project, repository: "example/toy", commit: "0123456789abcdef0123456789abcdef01234567" } }));
const ATLAS = writeAtlas(path.join(root, "atlas"));
// A synthetic statement with some shape (tests/fixtures/structure, regenerated by
// fixtures/make_structure.py): objects with their own conditions, a shared condition, an
// alternating prefix and a conjunction.
fs.cpSync(reader, path.join(root, "structure"), { recursive: true });
fs.cpSync(path.join(here, "fixtures", "structure", "data"), path.join(root, "structure", "data"), { recursive: true });
const SHAPE = JSON.parse(fs.readFileSync(path.join(here, "fixtures", "structure", "data", "index.json"), "utf8"));
// The same data with `Shape.pick` stored as Lean stores a private declaration
// (`_private.<module>.0.<name>`, #426): in every name and reference, not in printed text.
fs.cpSync(path.join(root, "structure"), path.join(root, "private"), { recursive: true });
{
  const PRIVATE = "_private.Shape.Expand.0.";
  const rename = (s) => (typeof s === "string" && /^Shape\.pick(\.|$)/.test(s) ? PRIVATE + s : s);
  const privatise = (o) => Array.isArray(o) ? o.map((x) => (typeof x === "string" ? rename(x) : privatise(x)))
    : o && typeof o === "object" ? Object.fromEntries(Object.entries(o).map(([k, v]) =>
      [rename(k), ["name", "ref"].includes(k) ? rename(v) : typeof v === "string" ? v : privatise(v)]))
    : o;
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => {
    const f = path.join(d, e.name);
    if (e.isDirectory()) walk(f);
    else if (e.name.endsWith(".json")) fs.writeFileSync(f, JSON.stringify(privatise(JSON.parse(fs.readFileSync(f, "utf8")))));
  });
  walk(path.join(root, "private", "data"));
}
// Where a declaration is used (#144): the synthetic project tests/fixtures/uses, regenerated by
// fixtures/make_uses.py with the answers its local server gives.
fs.cpSync(reader, path.join(root, "uses"), { recursive: true });
fs.cpSync(path.join(here, "fixtures", "uses", "data"), path.join(root, "uses", "data"), { recursive: true });
const USES = JSON.parse(fs.readFileSync(path.join(here, "fixtures", "uses", "data", "index.json"), "utf8"));
// The same claims with auditors' readings in the form the engine writes them (#138; see
// tests/simple/test_coverage_basis.py): full by composition, full through a checked bridge, and
// an unresolved question.
fs.cpSync(path.join(root, "structure"), path.join(root, "basis"), { recursive: true });
const READINGS = {
  "P:thm:layout": { coverage: "full", basis: "reviewed_composition", refs: ["Shape.layout"],
                    argument: "Apply Shape.layout twice, once for each bound." },
  "P:thm:witnesses": { coverage: "full", basis: "checked_bridge", refs: ["Shape.witnesses"],
                       bridge: { theorem: "Shape.witnesses", target: "Shape.Spec.witnesses", state: "checked", reasons: [],
                                 pinned: {}, current: {} } },
  "P:thm:shapes": { coverage: "unresolved", question: "Is the paper's set finite?", would_decide: "Its Section 1." },
};
// And reviewers' reports with the coverage recorded with their verdicts, as `simple.review_view`
// shows them: a checked bridge the engine reads as the reviewer's composition, and an unresolved
// coverage whose question is the verdict's detail.
const REPORT = (verdict, correspondence) => ({
  reviewer: { id: "human:B-Reviewer", kind: "human", name: "B. Reviewer", identity: "self-declared" },
  verdict, reading: "A synthetic reading.", comparison: "A synthetic comparison.", checklist: {},
  locked_at: "2026-01-01T00:00:00Z", submitted_at: "2026-01-01T00:05:00Z", reviewed: ["Shape.layout"],
  current: true, correspondence: { refs: [], argument: null, next_step: null, bridge: null, question: null, would_decide: null, ...correspondence } });
const REPORTS = {
  "P:thm:layout": [REPORT({ group: "matches", value: "faithful", detail: "" },
    { coverage: "full", basis: "reviewed_composition", refs: ["Shape.layout"], next_step: "State the combination as one Lean result.",
      recorded_basis: "checked_bridge", basis_reason: ["the target is not the version the reviewer read"],
      bridge: { theorem: "Shape.layout", target: "Shape.Spec.layout" } })],
  "P:thm:shapes": [REPORT({ group: "cannot", value: "cannot determine", detail: "Is the set finite?" },
    { coverage: "unresolved", basis: null, question: "Is the set finite?", would_decide: "Its Section 1." })],
};
for (const c of SHAPE.claims) {
  const f = path.join(root, "basis", "data", "claims", c.file);
  const chunk = JSON.parse(fs.readFileSync(f, "utf8"));
  chunk.correspondence = { source: "confirmed", basis: null, refs: [], argument: null, bridge: null, question: null,
                           would_decide: null, confidence: null, note: "", by: "A. Auditor", ...READINGS[c.id] };
  chunk.reviews = REPORTS[c.id] || [];
  // A report whose reviewer changed their judgement after the author's account, as
  // `simple.uncounted_view` lists it: not counted (#665).
  if (c.id === "P:thm:witnesses") chunk.uncounted_reviews = [{
    reviewer: { id: "human:C-Reviewer", kind: "human", name: "C. Reviewer", identity: "self-declared" },
    verdict: { value: "faithful", detail: "" }, decided_at: "2026-01-02T00:00:00Z", submitted_at: "2026-01-02T00:09:00Z",
    changed_judgement: { reason: "The author's account shows the witnesses are chosen after n.", recorded_at: "2026-01-03T00:00:00Z",
                         verdict: { value: "narrower", detail: "Lean fixes the witnesses first." } },
    why: "the reviewer changed their judgement after the author's account: not counted" }];
  fs.writeFileSync(f, JSON.stringify(chunk));
}

// A broader statement its reviewer suspects false (#637), as `simple.review_view` shows the report.
fs.cpSync(path.join(root, "basis"), path.join(root, "basissuspect"), { recursive: true });
{
  const c = SHAPE.claims.find((x) => x.id === "P:thm:layout");
  const f = path.join(root, "basissuspect", "data", "claims", c.file);
  const chunk = JSON.parse(fs.readFileSync(f, "utf8"));
  chunk.reviews[0].verdict = { group: "suspect", value: "broader", detail: "Take j := k.",
                               suspect_false: "At j = 2 the broader layout fails." };
  fs.writeFileSync(f, JSON.stringify(chunk));
}

// #694: a review of part of a claim, with what its reviewer says is missing, as the engine
// writes it: on a zero-configuration report, and on a promoted review from its archived record.
const MISSING = "The reverse implication remains open: <b>only</b> A implies B is proved.";
fs.cpSync(path.join(root, "basis"), path.join(root, "basismissing"), { recursive: true });
{
  const c = SHAPE.claims.find((x) => x.id === "P:thm:layout");
  const f = path.join(root, "basismissing", "data", "claims", c.file);
  const chunk = JSON.parse(fs.readFileSync(f, "utf8"));
  chunk.reviews[0].missing = { text: MISSING, from: "comparison", reviewer: "B. Reviewer", submitted_at: "2026-01-02T10:00:00Z" };
  fs.writeFileSync(f, JSON.stringify(chunk));
}
fs.cpSync(path.join(root, "toy"), path.join(root, "toymissing"), { recursive: true });
{
  const c = TOY.claims.find((x) => x.id === "T:prop:pred");
  const f = path.join(root, "toymissing", "data", "claims", c.file);
  const chunk = JSON.parse(fs.readFileSync(f, "utf8"));
  const cl = chunk.clauses.find((x) => x.spec_review?.current?.length);
  cl.spec_review.current[0] = { ...cl.spec_review.current[0], missing: { text: MISSING, from: "detail", reviewer: "Test Referee",
    submitted_at: "2026-01-03T10:00:00Z", report: "reports/pred-referee.json" } };
  fs.writeFileSync(f, JSON.stringify(chunk));
}

// #673: reviews that rest on a reading choice, as the engine writes them: a zero-configuration
// report whose reading has been chosen since, and a promoted review whose reading changed since.
fs.cpSync(path.join(root, "basis"), path.join(root, "basisrests"), { recursive: true });
{
  const c = SHAPE.claims.find((x) => x.id === "P:thm:layout");
  const f = path.join(root, "basisrests", "data", "claims", c.file);
  const chunk = JSON.parse(fs.readFileSync(f, "utf8"));
  chunk.reviews[0].rests_on = [{ claim: "P:def:shape", choice: "<b>bounded</b>", reviewer: "B. Reviewer", open: false,
    chosen: "uniform", chosen_text: "bounded uniformly", since: "settled" }];
  fs.writeFileSync(f, JSON.stringify(chunk));
}
fs.cpSync(path.join(root, "toy"), path.join(root, "toyrests"), { recursive: true });
{
  const c = TOY.claims.find((x) => x.id === "T:prop:pred");
  const f = path.join(root, "toyrests", "data", "claims", c.file);
  const chunk = JSON.parse(fs.readFileSync(f, "utf8"));
  const cl = chunk.clauses.find((x) => x.spec_review?.current?.length);
  cl.spec_review.current[0] = { ...cl.spec_review.current[0], rests_on: [{ claim: "T:def:even", choice: "even", reviewer: "Test Referee",
    open: false, chosen: "mod", chosen_text: "n mod 2 = 0", since: "changed" }] };
  fs.writeFileSync(f, JSON.stringify(chunk));
}

// A model reviewer's declared family (#613). In zero configuration, a report by a model of unknown
// family; in the toy's full assessment, a review the maintainer accepted over the same-family
// rule, as the assessment reads it back (`accepted_family` on the record and on the clause's
// review evidence).
fs.cpSync(path.join(root, "basis"), path.join(root, "basisfamily"), { recursive: true });
{
  const c = SHAPE.claims.find((x) => x.id === "P:thm:layout");
  const f = path.join(root, "basisfamily", "data", "claims", c.file);
  const chunk = JSON.parse(fs.readFileSync(f, "utf8"));
  chunk.reviews[0].reviewer = { id: "llm:synthetic-model", kind: "model", model: "synthetic-model", identity: "self-declared",
                                same_family_as_author: "unknown" };
  fs.writeFileSync(f, JSON.stringify(chunk));
}
fs.cpSync(path.join(root, "toy"), path.join(root, "toyfamily"), { recursive: true });
{
  const c = TOY.claims.find((x) => x.id === "T:prop:pred");
  const f = path.join(root, "toyfamily", "data", "claims", c.file);
  const chunk = JSON.parse(fs.readFileSync(f, "utf8"));
  const cl = chunk.clauses.find((x) => x.spec_review?.current?.length);
  cl.spec_review.current[0] = { ...cl.spec_review.current[0], by: "llm:some-model", accepted_family: "unknown" };
  cl.spec_review.accepted_family = "unknown";
  cl.evidence.review = { ...cl.evidence.review, accepted_family: "unknown" };
  fs.writeFileSync(f, JSON.stringify(chunk));
}

// A definition only a correction uses, as the build records it on the declaration (#617).
fs.cpSync(path.join(root, "toy"), path.join(root, "toyintro"), { recursive: true });
for (const f of fs.readdirSync(path.join(root, "toyintro", "data", "decls"))) {
  const file = path.join(root, "toyintro", "data", "decls", f);
  const rec = JSON.parse(fs.readFileSync(file, "utf8"));
  if (rec.name !== "Toy.IsEven") continue;
  rec.introduced_by_correction = [{ claim: "T:prop:pred", clause: 2, of_clause: 1, relation: "corrects" }];
  fs.writeFileSync(file, JSON.stringify(rec));
}

// Synthetic display excerpts as the engine writes them (fixtures/make_excerpt.py).
const excerpts = spawnSync(process.env.PYTHON || "python3", [path.join(here, "fixtures", "make_excerpt.py")], { encoding: "utf8" });
if (excerpts.status !== 0) throw new Error(excerpts.stderr);
const EXCERPTS = JSON.parse(excerpts.stdout);

const states = spawnSync(process.env.PYTHON || "python3", [path.join(here, "fixtures", "make_status.py"), root, reader], { encoding: "utf8" });
if (states.status !== 0) throw new Error(states.stderr);

const publication = spawnSync(process.env.PYTHON || "python3", [path.join(here, "../../tests/published_fixture.py"), path.join(root, "published"), reader], { encoding: "utf8" });
if (publication.status !== 0) throw new Error(publication.stderr);
const PUB = JSON.parse(fs.readFileSync(path.join(root, "published/data/index.json")));
// A paper page that joined a statement of its PDF to the audit's entry by printed number, as
// machinechecked.org writes it when it cannot show the PDF the audit read (`matched`); and the
// same page with a match that names the revision the audit read and no version.
const MATCHED = JSON.parse(fs.readFileSync(path.join(root, "matched/data/index.json")));
fs.cpSync(path.join(root, "matched"), path.join(root, "matched-revision"), { recursive: true });
{
  const dir = path.join(root, "matched-revision", "data");
  const unlabelled = (c) => { delete c.by_project["synthetic/alpha"].audit.matched.version; return c; };
  const idx = structuredClone(MATCHED);
  const row = idx.claims.find((c) => c.by_project?.["synthetic/alpha"]?.audit?.matched);
  unlabelled(row);
  fs.writeFileSync(path.join(dir, "index.json"), JSON.stringify(idx));
  const f = path.join(dir, "claims", row.file);
  fs.writeFileSync(f, JSON.stringify(unlabelled(JSON.parse(fs.readFileSync(f, "utf8")))));
}

// A synthetic review queue with a reviewed target after an unrelated pending unit.
fs.cpSync(path.join(root, "toy"), path.join(root, "review"), { recursive: true });
const reviewIndex = structuredClone(TOY);
reviewIndex.review_queue = "data/review-queue.json";
const reviewUnits = ["T:thm:bound", "T:thm:even-add"].map((id, i) => {
  const c = TOY.claims.find((c) => c.id === id);
  const claim = JSON.parse(fs.readFileSync(path.join(root, "toy/data/claims", c.file)));
  return { id: `spec:${claim.clauses[0].spec}`, kind: "spec", name: claim.clauses[0].spec,
    state: i ? "reviewed" : "pending", reason: "Synthetic review", fingerprint: "synthetic-" + i,
    claims: [{ id }], papers: ["T"], paper: "T", section: "2", reveals: { lean: [], author: [] },
    author_review: [{ by: "Synthetic author", text: "Synthetic author review kept until the verdict." }] };
});
fs.writeFileSync(path.join(root, "review/data/index.json"), JSON.stringify(reviewIndex));
fs.writeFileSync(path.join(root, "review/data/review-queue.json"), JSON.stringify({ authors: ["Synthetic author"], needs_statement: [], units: reviewUnits }));

// A review queue holding one proof step with no Lean link, as the engine writes it.
fs.cpSync(path.join(root, "toy"), path.join(root, "review-step"), { recursive: true });
const stepRow = TOY.claims.find((c) => c.id === "T:eq:bound-range");
const stepChunk = JSON.parse(fs.readFileSync(path.join(root, "toy/data/claims", stepRow.file)));
fs.writeFileSync(path.join(root, "review-step/data/index.json"), JSON.stringify(reviewIndex));
fs.writeFileSync(path.join(root, "review-step/data/review-queue.json"), JSON.stringify({ authors: [], needs_statement: [], units: [{
  id: "step:T:eq:bound-range", kind: "step", unit: "proof-equation", name: "Equation (3)", lean: [],
  route: ["Toy.Acceptance.thm_bound"], fingerprints: { source: stepChunk.source_sha256 },
  parent: { id: "T:thm:bound", number: "Theorem 2.5" }, state: "pending", reason: "Proof step of Theorem 2.5; no Lean is linked to it",
  claims: [{ id: "T:eq:bound-range" }], papers: ["T"], paper: "T", section: "2", author_review: [] }] }));
// The step's author's proposed verdict, written apart from its record as the engine writes it
// (`steps.split_proposals`, #678).
const PROPOSAL = { verdict: "false as printed", note: "AUTHOR-PROPOSAL: the step fails for k = 0.", theorem: "Toy.Acceptance.bound_range_counterexample", by: "A. Author", source: "inventory" };
fs.mkdirSync(path.join(root, "review-step/data/proposals"), { recursive: true });
fs.writeFileSync(path.join(root, "review-step/data/proposals", stepRow.file), JSON.stringify({ schema: "machinechecked/step-proposal@1", claim: "T:eq:bound-range", unit: "step:T:eq:bound-range", proposed: PROPOSAL }));

// The toy example's review queue as the engine builds it from the audit's data, with the paper's
// order (#128): `queueFor(DATA)` writes it beside the data and names it in the index.
const QUEUE = String.raw`
import json, sys
from pathlib import Path
from prooflens import review_queue as rq
d = Path(sys.argv[1])
index = json.loads((d / "index.json").read_text())
chunks = {c["file"]: json.loads((d / "claims" / c["file"]).read_text()) for c in index["claims"]}
store = {p.stem: json.loads(p.read_text()) for p in (d / "decls").glob("*.json")}
q = rq.prioritise(rq.assurance_queue(index, chunks, store, []), claims=index["claims"])
(d / "review-queue.json").write_text(json.dumps(q))
(d / "index.json").write_text(json.dumps({**index, "review_queue": "data/review-queue.json"}))
print(json.dumps(q))`;
function queueFor(data) {
  const r = spawnSync(process.env.PYTHON || "python3", ["-c", QUEUE, data], { encoding: "utf8" });
  if (r.status !== 0) throw new Error("the engine could not build the review queue:\n" + r.stderr);
  return JSON.parse(r.stdout);
}
fs.cpSync(path.join(root, "toy"), path.join(root, "review-order"), { recursive: true });
const ORDER_QUEUE = queueFor(path.join(root, "review-order", "data"));
// The same queue prioritised by the engine with a comparison of two releases that reopened the
// review of Proposition 2.3's statement, with the question a new reading answers (#477).
const REOPENED = String.raw`
import json, sys
from pathlib import Path
from prooflens import review_queue as rq
d = Path(sys.argv[1])
index = json.loads((d / "index.json").read_text())
chunks = {c["file"]: json.loads((d / "claims" / c["file"]).read_text()) for c in index["claims"]}
store = {p.stem: json.loads(p.read_text()) for p in (d / "decls").glob("*.json")}
doc = {"from": {"release": "r-earlier"}, "to": {"release": index["release"]}, "declarations": [],
       "claims": [{"claim": "T:prop:pred", "number": "Proposition 2.3", "lean": [], "paper_change": {"class": "changed"},
                   "evidence": [{"target": "spec", "name": "Toy.PaperSpec.prop_pred", "outcome": "reopened",
                                 "because": [{"dependency": "paper", "claim": "T:prop:pred", "change": "changed"}],
                                 "question": "Does the proposition still state Proposition 2.3 as the paper now prints it?"}]}]}
q = rq.prioritise(rq.assurance_queue(index, chunks, store, []), doc, claims=index["claims"])
(d / "review-queue.json").write_text(json.dumps(q))
(d / "index.json").write_text(json.dumps({**index, "review_queue": "data/review-queue.json"}))
print(json.dumps(q))`;
fs.cpSync(path.join(root, "toy"), path.join(root, "review-questions"), { recursive: true });
const QUESTIONS_QUEUE = (() => {
  const r = spawnSync(process.env.PYTHON || "python3", ["-c", REOPENED, path.join(root, "review-questions", "data")], { encoding: "utf8" });
  if (r.status !== 0) throw new Error("the engine could not prioritise the review queue:\n" + r.stderr);
  return JSON.parse(r.stdout);
})();
const REVIEW_KEY = "prooflens-review:toy-paper";
const kindWord = (u) => ({ def: "Definition", link: "Linked claim", step: "Proof step" })[u.kind] || "Statement";
const whyIs = (pg, text) => pg.waitForFunction((t) => document.querySelector(".review .unit .why")?.textContent === t, text)
  .catch(async (e) => { throw new Error(`the card's reason is ${JSON.stringify(await pg.locator(".review .unit .why").textContent())}, not ${JSON.stringify(text)}`); });

// The same review queue on a build that holds the step's context in the proof only in part, as
// the engine records it (`context_cut`), and one whose evidence predates the record of where.
for (const [dir, cut] of [["cut-step", { file: "toy.tex", line: 71, end_line: 80, kept: 20000, chars: 28000 }], ["cut-step-old", { kept: 20000 }]]) {
  fs.cpSync(path.join(root, "review-step"), path.join(root, dir), { recursive: true });
  fs.writeFileSync(path.join(root, dir, "data/claims", stepRow.file), JSON.stringify({ ...stepChunk, context_cut: cut }));
}

// The toy audit with an auditor's published workspace records on Definition 1.1, in the form
// `published_work.py` writes them: the passport names their file.
fs.cpSync(path.join(root, "toy"), path.join(root, "toywork"), { recursive: true });
const workRow = TOY.claims.find((c) => c.id === "T:def:even");
const workPath = path.join(root, "toywork/data/claims", workRow.file);
fs.writeFileSync(workPath, JSON.stringify({ ...JSON.parse(fs.readFileSync(workPath)), work: "work/" + workRow.file }));
fs.mkdirSync(path.join(root, "toywork/data/work"), { recursive: true });
const cur = { state: "current", changes: [] };
fs.writeFileSync(path.join(root, "toywork/data/work", workRow.file), JSON.stringify({
  schema: "prooflens/published-work@1", release: TOY.release, claim: "T:def:even", readings: [{
    workspace: "ws-111111111111", mode: "independent", reviewer: { id: "llm:synthetic-model", kind: "model", model: "synthetic-model", identity: "self-declared" },
    requirements: [{ id: "q1", kind: "requirement", claim: "T:def:even", local_id: "even", form: "definition", text: "n is even when n = 2k", depth: 0, currency: cur }],
    fragments: [{ id: "p1", kind: "fragment", claim: "T:def:even", requirement: "even", role: "statement", origin: "printed", state: "accepted",
                  state_by: "llm:synthetic-model", region: { paper: "T", file: "toy.tex", start_line: 12, end_line: 12, sha256: "x", text: "A synthetic printed sentence." }, currency: cur }],
    alignments: [{ id: "a1", kind: "alignment", claim: "T:def:even", requirements: ["even"], relation: "corresponds",
                   lean: [{ decl: "Toy.IsEven" }], created_by: "llm:synthetic-model", currency: { state: "stale", changes: [{ decl: "Toy.IsEven", was: "a", now: "b" }] } },
                 { id: "a2", kind: "alignment", claim: "T:def:even", requirements: ["even"], fragments: ["p1"], relation: "corresponds",
                   lean: [{ decl: "Toy.IsEven", at: "/1/1/1/0/0/0", target: "n = 2 * k" }, { decl: "Toy.IsEven", var: 0, target: "n" }],
                   created_by: "llm:synthetic-model", currency: cur },
                 { id: "a3", kind: "alignment", claim: "T:def:even", requirements: ["even"], fragments: ["p-gone"], relation: "corresponds",
                   lean: [{ decl: "Toy.IsEven" }], created_by: "llm:synthetic-model",
                   currency: { state: "stale", changes: [{ fragment: "p-gone", was: "accepted", now: "missing" }] } }],
    findings: [
      { id: "f-c1", kind: "finding", claim: "T:def:even", coverage: "partial", basis: "reviewed_composition", composition: "c-1",
        state: "submitted", submitted_at: "2026-10-20T00:00:00Z", created_by: "llm:synthetic-model", evidence: [], in_force: true, currency: cur,
        // What it rests on (#462), as `published_work.public_dependencies` gives it.
        dependencies: { kinds: ["composition"], at: "2026-10-20T00:00:00Z", unknown: [{ dependency: "evidence", record: "e-9", why: "the evidence e-9 is not in this workspace" }],
          items: [{ dependency: "passage", claim: "T:def:even", sha256: "x" }, { dependency: "reading", record: "q1", requirement: "even", sha256: "y" },
                  { dependency: "context", record: "p1", requirement: "even", role: "statement", origin: "printed", region: { paper: "T", sha256: "z" } },
                  { dependency: "composition", record: "c-1", sha256: "w" }] } },
      { id: "f-c2", kind: "finding", claim: "T:def:even", coverage: "full", basis: "checked_bridge", composition: "c-2",
        state: "submitted", submitted_at: "2026-10-20T00:00:00Z", created_by: "llm:synthetic-model", evidence: [], in_force: true, currency: cur },
      { id: "f-c3", kind: "finding", claim: "T:def:even", coverage: "full", basis: "reviewed_composition", recorded_basis: "checked_bridge",
        basis_reason: ["Lean finds no such theorem"], bridge: { theorem: "Toy.no_such_bridge", target: "Toy.Spec.synthetic" },
        bridge_check: { state: "unchecked", reasons: ["Lean finds no such theorem"] },
        state: "submitted", submitted_at: "2026-10-20T00:00:00Z", created_by: "llm:synthetic-model", evidence: [], in_force: true, currency: cur }],
    evidence: [{ id: "e-1", kind: "evidence", claim: "T:def:even", role: "supports", ref: { decl: "Toy.IsEven" }, currency: cur },
               { id: "e-2", kind: "evidence", claim: "T:def:even", role: "supports",
                 ref: { app: { callee: "Toy.even_add", id: "app:Toy.synthetic:0", caller: "Toy.synthetic", app_hash: "x" } }, currency: { state: "unchecked", changes: [] } }],
    compositions: [
      { id: "c-1", kind: "composition", claim: "T:def:even", coverage: "partial", basis: "reviewed_composition", created_by: "llm:synthetic-model",
        steps: [{ id: "s1", establishes: "SYNTHETIC-STEP: some n is even", uses: ["e-1"] },
                { id: "s2", establishes: "some m is even", uses: ["e-2"], substitutions: [{ variable: "a", value: "m" }] }],
        obligations: [{ id: "o1", kind: "compatible witnesses", state: "open", text: "n and m may differ" }],
        evidence: ["e-1", "e-2"], gaps: { requirements: 1, uncovered: ["even"], open: ["o1"] }, complete: false,
        next_step: "State the combination as one Lean result.", currency: cur },
      { id: "c-2", kind: "composition", claim: "T:def:even", coverage: "full", basis: "checked_bridge", created_by: "llm:synthetic-model",
        steps: [{ id: "s1", establishes: "the whole definition", uses: ["e-1"], requirements: ["even"] }],
        evidence: ["e-1"], gaps: { requirements: 1, uncovered: [], open: [] }, complete: true, next_step: null,
        bridge: { theorem: "Toy.synthetic_bridge", target: "Toy.Spec.synthetic" }, bridge_check: { state: "checked", reasons: [] }, currency: cur }],
    // A version map the auditor kept (#462), as `published_work.revisions` gives it for a paper
    // whose source text is not published: classes, claims and words that quote no place.
    revisions: [{ map: { paper: "T", from: { release: "r-earlier" }, to: { release: TOY.release }, kept_at: "2026-10-21T00:00:00Z", kept_by: "llm:synthetic-model" },
      build_checked: true,
      claims: [{ class: "changed", by: ["label"], reason: "its text changed", from: { claim: "T:def:even", number: "Definition 1.2" }, to: { claim: "T:def:even", number: "Definition 1.1" } }],
      findings: [
        { id: "f-c1", claim: "T:def:even", state: "reopened", kinds: ["composition"], class: "changed",
          paper: [{ state: "reopened", class: "changed", text: "the passage of T:def:even", dependency: { dependency: "passage", claim: "T:def:even", sha256: "x" },
                    change: { class: "changed", reason: "its text changed" }, question: "Does finding f-c1 still hold for the changed text of Definition 1.1 (T:def:even)?" }],
          build: { state: "current", changes: [] } },
        { id: "f-c2", claim: "T:def:even", state: "unchecked", kinds: ["composition"], class: "changed",
          paper: [{ state: "unchecked", text: "the passage of T:def:even", why: "the version of the passage of Definition 1.2 (T:def:even) it read was not recorded" }] }],
      evidence: [], passages: [] }] }] }));

// #77: the toy audit with records people made about Theorem 2.1 (its symbol links, a
// correspondence note, and a published reading that aligns passages of the paper with rows of the
// Lean), with the review queue the engine builds for it: the reader draws them, independent
// Compare is given none of them. #549: the reading also records connections between objects (as
// `connections.public` publishes them with the Lean), and the claim carries connections computed
// from Lean's terms (`computed_connections`).
fs.cpSync(path.join(root, "toy"), path.join(root, "toycmp"), { recursive: true });
const CONN = (() => {
  const spec = "Toy.PaperSpec.thm_even_add", proof = "Toy.Acceptance.thm_even_add";
  const fact = { decl: proof, at: "/1", name: "ha" }, app = { callee: "Toy.IsEven", caller: proof, id: "app:Toy.Acceptance.thm_even_add:0" };
  const a = { decl: spec, var: 0, id: "/", name: "a", type: "Nat" }, b = { decl: spec, var: 1, id: "/1", name: "b", type: "Nat" };
  const ev = (id, connection, currency = cur) => ({ id, kind: "evidence", claim: "T:thm:even-add", role: "supports", ref: { connection }, currency });
  return {
    recorded: [ev("e-wit", { relation: "equal", from: a, to: { fact, local: "a" }, conditions: ["SYNTHETIC-CONNECTION: as the proof introduces it"], support: [{ fact }] }),
               ev("e-old", { relation: "shared witness", from: b, to: { fact, local: "b" } },
                  { state: "stale", changes: [{ decl: spec, var: 1, reason: "Toy.PaperSpec.thm_even_add: variable 1 is now c : Nat, not b : Nat, the object the connection was recorded at" }] })],
    computed: [{ relation: "equal", from: { fact, local: "a" }, to: { app, param: "n" }, support: [{ app }] },
               { relation: "definitional", from: { decl: spec, at: "/1/1/1/1", target: "Toy.IsEven (a + b)" }, to: { fact, local: "h" },
                 unfolds: [{ decl: "Toy.IsEven" }], conditions: ["SYNTHETIC-COMPUTED"] }] };
})();
{
  const row = TOY.claims.find((c) => c.id === "T:thm:even-add");
  const file = path.join(root, "toycmp/data/claims", row.file);
  const rec = JSON.parse(fs.readFileSync(file));
  const spec = rec.clauses[0].spec;
  rec.correspondence = { source: "confirmed", coverage: "full", basis: "direct", refs: [spec], note: "SYNTHETIC-NOTE: the author's reading of the sum.",
                         by: "A. Auditor", argument: null, bridge: null, question: null, would_decide: null, confidence: null };
  rec.work = "work/" + row.file;
  rec.computed_connections = CONN.computed;
  fs.writeFileSync(file, JSON.stringify(rec));
  fs.mkdirSync(path.join(root, "toycmp/data/work"), { recursive: true });
  const req = (local_id, form, text) => ({ id: "q-" + local_id, kind: "requirement", claim: row.id, local_id, form, text, depth: 0, currency: cur });
  const frag = (id, requirement, text) => ({ id, kind: "fragment", claim: row.id, requirement, role: "statement", origin: "printed", state: "accepted",
    state_by: "human:A-Auditor", region: { paper: "T", file: "toy.tex", start_line: 1, end_line: 1, sha256: "x", text }, currency: cur });
  fs.writeFileSync(path.join(root, "toycmp/data/work", row.file), JSON.stringify({
    schema: "prooflens/published-work@1", release: TOY.release, claim: row.id, readings: [{
      workspace: "ws-222222222222", mode: "informed", reviewer: { id: "human:A-Auditor", kind: "human", name: "A Auditor", identity: "self-declared" },
      requirements: [req("ab", "for every", "SYNTHETIC-REQUIREMENT: a and b, even natural numbers"), req("sum", "conclusion", "their sum is even")],
      fragments: [frag("p-ab", "ab", "SYNTHETIC-PASSAGE: if a and b are even natural numbers"), frag("p-sum", "sum", "then a + b is even")],
      alignments: [{ id: "al-ab", kind: "alignment", claim: row.id, requirements: ["ab"], relation: "corresponds",
                     lean: [{ decl: spec, var: 0 }, { decl: spec, var: 1 }], created_by: "human:A-Auditor", currency: cur },
                   { id: "al-sum", kind: "alignment", claim: row.id, requirements: ["sum"], relation: "corresponds",
                     lean: [{ decl: spec, conclusion: true }], created_by: "human:A-Auditor", currency: cur }],
      findings: [{ id: "f-sum", kind: "finding", claim: row.id, requirement: "sum", coverage: "full", basis: "direct", state: "submitted",
                   submitted_at: "2026-10-20T00:00:00Z", created_by: "human:A-Auditor", evidence: [], in_force: true, currency: cur,
                   note: "SYNTHETIC-FINDING: the conclusion is the paper's." }],
      evidence: CONN.recorded, compositions: [] }] }));
}
queueFor(path.join(root, "toycmp", "data"));

// #74: the toy audit with published readings whose findings concern particular clauses: the
// corrected predecessor clause's added `0 < n`, by two auditors; the uniform bound's natural
// output constant, three bases of one coverage at its conclusion, and a finding whose statement
// changed since it was recorded; and the proof step Equation (3), assessed on its own.
fs.cpSync(path.join(root, "toy"), path.join(root, "toyfind"), { recursive: true });
{
  fs.mkdirSync(path.join(root, "toyfind/data/work"), { recursive: true });
  const reviewer = (name) => ({ id: "human:" + name.replace(/ /g, "-"), kind: "human", name, identity: "self-declared" });
  const req = (cid, local_id, form, text) => ({ id: "q-" + local_id, kind: "requirement", claim: cid, local_id, form, text, depth: 0, currency: cur });
  const align = (cid, id, requirement, lean, relation = "corresponds", currency = cur) =>
    ({ id, kind: "alignment", claim: cid, requirements: [requirement], relation, lean, created_by: "human:A-Auditor", currency });
  const finding = (cid, id, requirement, extra) => ({ id, kind: "finding", claim: cid, ...(requirement ? { requirement } : {}), state: "submitted",
    submitted_at: "2026-10-20T00:00:00Z", created_by: "human:A-Auditor", evidence: [], in_force: true, currency: cur, ...extra });
  const publish = (cid, readings) => {
    const row = TOY.claims.find((c) => c.id === cid);
    const file = path.join(root, "toyfind/data/claims", row.file);
    fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file)), work: "work/" + row.file }));
    fs.writeFileSync(path.join(root, "toyfind/data/work", row.file), JSON.stringify({ schema: "prooflens/published-work@1", release: TOY.release, claim: cid,
      readings: readings.map((r) => ({ mode: "informed", requirements: [], fragments: [], alignments: [], findings: [], evidence: [], compositions: [], counterexamples: [], ...r })) }));
  };
  const P = "T:prop:pred", corrected = "Toy.PaperSpec.prop_pred_pos";
  publish(P, [
    { workspace: "ws-a00000000001", reviewer: reviewer("A Auditor"),
      requirements: [req(P, "pos", "assumption", "n is positive")],
      fragments: [{ id: "p-pos", kind: "fragment", claim: P, requirement: "pos", role: "proposed correction", origin: "correction", state: "accepted",
                    state_by: "human:A-Auditor", region: { paper: "T", file: "toy.tex", start_line: 50, end_line: 50, sha256: "x", text: "SYNTHETIC-CORRECTION: for every positive n" }, currency: cur }],
      alignments: [align(P, "al-pos", "pos", [{ decl: corrected, binder: 1, target: "h1 : 0 < n" }], "additional assumption")],
      findings: [finding(P, "f-pos", "pos", { difference: { feature: "additional assumption", paper: "every natural number n", lean: "0 < n", outcome: "difference",
                                                            transport: "the printed clause, refuted at n = 0" },
                                              note: "The correction adds 0 < n; the printed clause has none." }),
                 finding(P, "f-whole", null, { coverage: "changed", basis: "direct", note: "The corrected clause states the claim for positive n." })] },
    { workspace: "ws-b00000000002", reviewer: reviewer("B Auditor"),
      requirements: [req(P, "pos2", "assumption", "the predecessor of a positive n")],
      alignments: [align(P, "al-pos2", "pos2", [{ decl: corrected, binder: 1 }, { decl: corrected, conclusion: true }], "additional assumption")],
      findings: [finding(P, "f-pos2", "pos2", { coverage: "changed", basis: "direct", created_by: "human:B-Auditor" })] }]);
  const B = "T:thm:bound", bound = "Toy.PaperSpec.thm_bound";
  const e1 = { id: "e1", kind: "evidence", claim: B, role: "supports", ref: { decl: "Toy.Acceptance.thm_bound" }, currency: cur };
  const comp = (id, basis, check) => ({ id, kind: "composition", claim: B, coverage: "full", basis, created_by: "human:A-Auditor", evidence: ["e1"],
    steps: [{ id: "s1", establishes: "T_n ≤ n² for every n", uses: ["e1"], requirements: ["bound"] }], gaps: { requirements: 1, uncovered: [], open: [] },
    complete: true, next_step: basis === "reviewed_composition" ? "State the combination as one Lean result." : null, currency: cur,
    ...(check ? { bridge: { theorem: "Toy.Acceptance.thm_bound", target: bound }, bridge_check: check } : {}) });
  publish(B, [{ workspace: "ws-a00000000001", reviewer: reviewer("A Auditor"),
    requirements: [req(B, "c", "there is", "a constant C, independent of n"), req(B, "bound", "conclusion", "T_n ≤ C n²"), req(B, "old", "condition", "an earlier reading")],
    alignments: [align(B, "al-c", "c", [{ decl: bound, binder: 0, target: "C : Nat" }]),
                 align(B, "al-bound", "bound", [{ decl: bound, conclusion: true, target: "Toy.triangle n ≤ C * (n * n)" }]),
                 align(B, "al-old", "old", [{ decl: bound, binder: 1, target: "n : Nat" }], "corresponds",
                       { state: "stale", changes: [{ decl: bound, was: "pl-fp-v1:earlier", now: "pl-fp-v1:now" }] })],
    evidence: [e1], compositions: [comp("c-arg", "reviewed_composition"), comp("c-bridge", "checked_bridge", { state: "checked", reasons: [] })],
    findings: [finding(B, "f-c", "c", { note: "C : Nat is the type of the constant the statement produces: an output, not a hypothesis." }),
               finding(B, "f-direct", "bound", { coverage: "full", basis: "direct", evidence: ["e1"] }),
               finding(B, "f-arg", "bound", { coverage: "full", basis: "reviewed_composition", composition: "c-arg", evidence: ["e1"] }),
               finding(B, "f-bridge", "bound", { coverage: "full", basis: "checked_bridge", composition: "c-bridge", evidence: ["e1"] }),
               finding(B, "f-old", "old", { note: "SYNTHETIC-OLD: made against an earlier statement.",
                                            currency: { state: "stale", changes: [{ decl: bound, reason: "Toy.PaperSpec.thm_bound changed" }] } })] }]);
  const S = "T:eq:bound-range";
  publish(S, [{ workspace: "ws-a00000000001", reviewer: reviewer("A Auditor"),
    requirements: [req(S, "n.k.1", "conclusion", "n ≤ k n²")],
    findings: [finding(S, "f-step", "n.k.1", { verdict: "false as printed", note: "It fails at k = 0, n = 1; the Lean proof uses n ≤ n * n." })] }]);
}

// The engine's semantic summary (#129, `semantic.refresh`) of copies of the toy audit, of the
// readings and reports above, and of the toy audit with its published workspace records, as a
// published audit carries it.
for (const [from, to] of [["toy", "toysem"], ["basis", "basissem"], ["toywork", "toyworksem"], ["toyfind", "toyfindsem"]]) fs.cpSync(path.join(root, from), path.join(root, to), { recursive: true });
const summarised = spawnSync(process.env.PYTHON || "python3", ["-c",
  "import sys\nfrom pathlib import Path\nfrom prooflens import semantic\nfor d in sys.argv[1:]: semantic.refresh(Path(d) / 'data', 'A. Author')",
  ...["toysem", "basissem", "toyworksem", "toyfindsem"].map((d) => path.join(root, d))], { encoding: "utf8" });
if (summarised.status !== 0) throw new Error("the engine could not summarise:\n" + summarised.stderr);
const SEM = Object.fromEntries(["toysem", "basissem", "toyworksem", "toyfindsem"].map((d) => [d, JSON.parse(fs.readFileSync(path.join(root, d, "data/index.json"), "utf8"))]));

// #479: a copy of the toy audit whose published readings concern parts of claims (`toyfind`), as
// an audit that does not publish review texts carries it, with an unresolved reading of Theorem
// 2.5 whose question's words are withheld (`published_work.withheld_prose`).
fs.cpSync(path.join(root, "toyfind"), path.join(root, "toyfindclosed"), { recursive: true });
{
  const row = TOY.claims.find((c) => c.id === "T:thm:bound");
  const file = path.join(root, "toyfindclosed/data/work", row.file);
  const w = JSON.parse(fs.readFileSync(file, "utf8"));
  w.readings[0].findings.push({ id: "f-open", kind: "finding", claim: "T:thm:bound", coverage: "unresolved", state: "submitted",
    submitted_at: "2026-10-21T00:00:00Z", created_by: "human:A-Auditor", evidence: [], in_force: true, currency: cur, withheld: ["question", "note"] });
  fs.writeFileSync(file, JSON.stringify(w));
  const parts = spawnSync(process.env.PYTHON || "python3", ["-c",
    "import sys\nfrom pathlib import Path\nfrom prooflens import semantic\n"
    + "semantic.refresh(Path(sys.argv[1]) / 'data', 'A. Author', {'T': ['reviews']})",
    path.join(root, "toyfindclosed")], { encoding: "utf8" });
  if (parts.status !== 0) throw new Error("the engine could not summarise the parts:\n" + parts.stderr);
}

// #499: a copy of `toyfind` whose proof step carries a difference recorded as resolved by a checked
// bridge that was not checked against the Lean project at export (`published_work._difference`).
fs.cpSync(path.join(root, "toyfind"), path.join(root, "toyfindbridge"), { recursive: true });
{
  const row = TOY.claims.find((c) => c.id === "T:eq:bound-range");
  const file = path.join(root, "toyfindbridge/data/work", row.file);
  const w = JSON.parse(fs.readFileSync(file, "utf8"));
  w.readings[0].findings.push({ id: "f-res", kind: "finding", claim: "T:eq:bound-range", requirement: "n.k.1", state: "submitted",
    submitted_at: "2026-10-21T00:00:00Z", created_by: "human:A-Auditor", evidence: [], in_force: true, currency: cur,
    note: "SYNTHETIC-BRIDGE: a bridge restates the step for k ≥ 1.",
    difference: { feature: "domain", outcome: "resolved", paper: "k ≥ 0", lean: "1 ≤ k",
                  resolution: { by: "checked bridge", theorem: "ToyAudit.bound_range_corrected_holds", target: "ToyAudit.bound_range_corrected",
                                text: "the bridge restates it" },
                  bridge_check: { state: "unchecked", reasons: ["no Lean project to check the bridge against"] } } });
  fs.writeFileSync(file, JSON.stringify(w));
}

// #414: the page with two audits of one version (`combined`), as machinechecked.org writes it with
// each listed audit's semantic summary on its registry entry (its scripts/summary.py record: the
// counts of the audited paper, the sets of readings, and the pins it was checked against). The
// first repository's audit carries the counts of the readings and reports above (`basissem`); a
// further audit of it has a summary the site could not show; the second repository's audit
// exports none.
fs.cpSync(path.join(root, "combined"), path.join(root, "summaries"), { recursive: true });
const SUMMARY = SEM.basissem.semantic, SUMMARY_PAPER = Object.keys(SUMMARY.papers)[0];
const UNSUPPORTED = "MachineChecked 0.1.21, which builds this site, does not read prooflens/semantic-summary@1.";
{
  const file = path.join(root, "summaries", "data", "index.json");
  const idx = JSON.parse(fs.readFileSync(file, "utf8"));
  const alpha = idx.paper.formalisations[0], loaded = idx.audits[alpha.repository];
  const { revision, paper_version, ...counts } = SUMMARY.papers[SUMMARY_PAPER];
  alpha.audits[0].semantic = { url: alpha.audits[0].url + "data/index.json", schema: SUMMARY.schema,
    digest: SUMMARY.digest, state: "loaded", release: loaded.release, commit: loaded.commit,
    author: SUMMARY.audit.author, paper_key: SUMMARY_PAPER, revision, paper_version,
    selected: SUMMARY.selected, sets: SUMMARY.sets, paper: counts };
  // Its map, as the site records it (scripts/atlasmap.py), with its outside part naming two
  // libraries it builds on, one at a release of its map the site knows; the further audit's map
  // was read but its outside part failed its check; a third audit's map could not be read.
  const toybase = { library: "ToyBase", atlas: "https://toybase.example/data/atlas.json", package: "<b>toybase</b>", url: "https://example.org/toybase.git",
    commit: "b".repeat(40), declarations: 3, release: "r-toybase-0001" };
  const toycore = { library: "ToyCore", atlas: "https://toycore.example/data/atlas.json", package: "toycore", url: null, commit: null, declarations: 1 };
  alpha.audits[0].map = { state: "loaded", descriptor: alpha.audits[0].url + "audit.json", url: alpha.audits[0].url + "data/atlas.json",
    release: loaded.release, commit: loaded.commit, repository: alpha.repository, layout: "together", form: "single", declarations: 30, dependencies: 42,
    outside: { state: "loaded", release: loaded.release, scope: "neighbours", neighbours: [toybase, toycore] } };
  alpha.audits.push({ url: "https://audit.example/other/", author: "C. Author",
    semantic: { url: "https://audit.example/other/data/index.json", schema: SUMMARY.schema,
                digest: "0".repeat(64), state: "unsupported", detail: UNSUPPORTED },
    map: { state: "loaded", descriptor: "https://audit.example/other/audit.json", url: "https://audit.example/other/data/atlas.json",
           release: "r-other", commit: "d".repeat(40), declarations: 5, dependencies: 4,
           outside: { state: "incompatible", detail: "The outside part names another release than its map <i>r-x</i>." } } });
  alpha.audits.push({ url: "https://audit.example/third/", author: "D. Author",
    map: { state: "unavailable", descriptor: "https://audit.example/third/audit.json", detail: "The map could not be read (<i>404</i>)." } });
  fs.writeFileSync(file, JSON.stringify(idx));
}

// The toy audit with the comparison to an earlier release (`changes.py`, prooflens/changes@1):
// a definition whose statement changed reopens the review that read it, a context change beside
// an unchanged display is reported with its pin, and an unchanged claim is hidden by default.
fs.cpSync(path.join(root, "toy"), path.join(root, "toychanges"), { recursive: true });
const marker = { by: "a.referee", kind: "human", provenance: "self-declared", file: "reviews/definitions.md", line: 10, hash: "pl-fp-v1:old", source: { "T:def:even": "d".repeat(64) } };
const unchangedRow = (cid) => ({ claim: cid, paper: "T", number: TOY.claims.find((c) => c.id === cid).number, kind: "theorem", scope: "formal",
  status: { from: { status: "formal: accepted", status_code: "formal.accepted" }, to: { status: "formal: accepted", status_code: "formal.accepted" } },
  paper_change: { class: "unchanged", reason: "the same text at the same place", context: [], from: "same", to: { location: "toy.tex", sha256: "e".repeat(64) } },
  lean_changed: false, lean: [], evidence: [{ target: "spec", name: "Toy.PaperSpec.thm_triangle", clause: "statement", outcome: "kept", from: { state: "reviewed", marker }, to: { state: "reviewed", marker: "same" } }], due: false });
const CHANGES = {
  schema: "prooflens/changes@1",
  from: { release: "r-earlier", evidence: "1".repeat(64), project: { commit: "a".repeat(40), dirty: false }, papers: { T: { revision: "b".repeat(40), mode: "latex" } } },
  to: { release: TOY.release, evidence: TOY.evidence, project: { commit: "c".repeat(40), dirty: false }, papers: { T: { revision: "b".repeat(40), mode: "latex" } } },
  paper_changed: { T: false }, lean_changed: true,
  counts: { claims: { "context-changed": 1, unchanged: 2 }, evidence: { reopened: 1, kept: 2 }, declarations: { statement: 1 }, status_changed: 1 },
  claims: [
    { claim: "T:def:even", paper: "T", number: "Definition 1.1", kind: "definition", scope: "definition",
      status: { from: { status: "definition: reviewed", status_code: "definition.reviewed" }, to: { status: "definition: review pending", status_code: "definition.review-pending" } },
      paper_change: { class: "unchanged", reason: "the same text at the same place", context: [], from: "same", to: { location: "toy.tex", sha256: "d".repeat(64) } },
      lean_changed: true, due: true,
      lean: [{ clause: "definition", in: "both", definitions: [{ name: "Toy.IsEven", change: "statement",
        from: { fingerprint: "pl-fp-v1:old", text: "Toy.IsEven : Nat → Prop\n∀ (n : Nat), Toy.IsEven n = ∃ (k : Nat), n = 2 * k" },
        to: { fingerprint: "pl-fp-v1:new", text: "Toy.IsEven : Nat → Prop\n∀ (n : Nat), Toy.IsEven n = ∃ (k : Nat), n = k + k <img src=x onerror=alert(1)>" } }], definitions_unchanged: 0, proofs: [] }],
      evidence: [{ target: "def", name: "Toy.IsEven", clause: "definition", outcome: "reopened", from: { state: "reviewed", marker }, to: { state: "stale", marker: null },
        because: [{ dependency: "lean", name: "Toy.IsEven", was: "pl-fp-v1:old", now: "pl-fp-v1:new" }],
        question: "Does Toy.IsEven still define what Definition 1.1 (T:def:even) prints, now that its definition has changed?" }] },
    { claim: "T:eq:bound-range", paper: "T", number: "Equation (3)", kind: "equation", scope: "proof-step",
      status: { from: { status: "out of scope: proof-step", status_code: "scope.proof-step" }, to: { status: "out of scope: proof-step", status_code: "scope.proof-step" } },
      paper_change: { class: "context-changed", reason: "its own passage is unchanged; the context its pin covers changed",
        context: [{ what: "passage", part: 1, change: "changed", from: { location: "toy.tex:71", sha256: "1".repeat(64) }, to: { location: "toy.tex:71", sha256: "2".repeat(64) } }],
        pin: "the inventory still pins the earlier text: the source check reports the difference, and a review of the earlier text counts only for that text until the passage is read again and pinned",
        from: { location: "toy.tex:75", sha256: "3".repeat(64), part_text: [{ location: "toy.tex:75", text: "n \\le k n^2" }, { location: "toy.tex:71", text: "Fix $n$." }] },
        to: { location: "toy.tex:75", sha256: "4".repeat(64), part_text: [{ location: "toy.tex:75", text: "n \\le k n^2" }, { location: "toy.tex:71", text: "Fix $n \\ge 1$." }] } },
      lean_changed: false, due: false, lean: [],
      evidence: [{ target: "step", name: "T:eq:bound-range", outcome: "kept", from: { state: "false" }, to: { state: "false" }, caveat: "counted against the pinned earlier text; the paper now prints another" }] },
    unchangedRow("T:thm:triangle")],
  declarations: [], note: "Each status is the one its own build computed. A reopened review needs a new reading at the later revision; the earlier reading stays in the review files as it was." };
fs.writeFileSync(path.join(root, "toychanges/data/changes.json"), JSON.stringify(CHANGES));
fs.writeFileSync(path.join(root, "toychanges/data/index.json"), JSON.stringify({ ...TOY, changes: "data/changes.json" }));
// The same audit after the earlier release's evidence was pruned: no comparison, and the reason.
fs.cpSync(path.join(root, "toy"), path.join(root, "toypruned"), { recursive: true });
fs.writeFileSync(path.join(root, "toypruned/data/index.json"), JSON.stringify({ ...TOY, changes_unavailable: "No change summary: the evidence of release r-earlier was pruned on 2026-01-02." }));

fs.cpSync(path.join(root, "toy"), path.join(root, "long-statement"), { recursive: true });
const longFile = TOY.claims.find((c) => c.id === "T:thm:even-add").file;
const longPath = path.join(root, "long-statement/data/claims", longFile);
const longClaim = JSON.parse(fs.readFileSync(longPath));
const longStatement = longClaim.clauses[0].statement;
longStatement.binders = Array.from({ length: 12 }, (_, i) => ({ name: `x${i}`, role: "forall", binder: "explicit", type: { text: "Nat" } }));
longStatement.conclusion = { text: "x0 = x0" };
longStatement.exact = { text: "∀ " + longStatement.binders.map((b) => `(${b.name} : Nat)`).join(" ") + ", x0 = x0" };
// A statement made up here has no tree or reading the engine made of it: its rows are its
// binders, in the Lean's own words.
delete longStatement.tree;
delete longStatement.readable;
fs.writeFileSync(longPath, JSON.stringify(longClaim));

// Facts inside a proof (tests/fixtures/prooffacts, regenerated by fixtures/make_prooffacts.py):
// `/pfedit/` is that reader as the local `view` serves it, answering `api/proof-facts` with the
// engine's own answers and capturing the workspace edits it is sent.
fs.cpSync(reader, path.join(root, "prooffacts"), { recursive: true });
fs.cpSync(path.join(here, "fixtures", "prooffacts", "data"), path.join(root, "prooffacts", "data"), { recursive: true });
const PF = JSON.parse(fs.readFileSync(path.join(here, "fixtures", "prooffacts", "data", "index.json"), "utf8"));
const PF_FACTS = JSON.parse(fs.readFileSync(path.join(here, "fixtures", "prooffacts", "facts.json"), "utf8"));
const pfPosted = [], pfAsked = [];
const PF_WS = { id: "ws-facts", mode: "informed", reviewer: "human:Test", revision: 1, findings: 0, open_questions: 0, reports: 0, claims: {} };
function proofFactsApi(url, query, req, res) {
  const json = (o) => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
  if (url === "/pfedit/api/proof-facts") {
    const q = new URLSearchParams(query);
    pfAsked.push(q.get("name"));
    return json(PF_FACTS[q.get("name")]);
  }
  if (url === "/pfedit/api/workspaces") return json({ workspaces: [PF_WS] });
  if (url === "/pfedit/api/workspace" && req.method === "POST") {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => { pfPosted.push(JSON.parse(body)); json({ ok: true }); });
    return;
  }
  if (url === "/pfedit/api/workspace") return json(PF_WS);
  if (url === "/pfedit/api/proof") return json(PF_PROOF);
  if (url === "/pfedit/api/link" && req.method === "POST") {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => { pfLinked.push(JSON.parse(body)); json({ claim: { id: "P:lem:sharp/passage-1" }, changed: true }); });
    return;
  }
  res.writeHead(404); res.end();
}
// The proof of Lemma 1 as the local server gives it for the selection of a passage
// (`authoring.proof_route`), with one step already selected in it; and the links it is sent.
const PF_PROOF = { claim: "P:lem:sharp", proofs: [{ file: "main.tex", start_line: 20, end_line: 25,
  lines: ["\\begin{proof}", "Since $C h \\ge x + 1$,", "we have $x \\le x + 1 \\le C h$.", "This is the bound.", "Nothing more is needed.", "\\end{proof}"],
  steps: [{ id: "P:lem:sharp/passage-1", number: "Proof of Lemma 1, main.tex:24", unit: "proof-passage", start_line: 24, end_line: 24 }] }] };
const pfLinked = [];

// `/pfsearch/` is the same local reader with the synthetic content index of
// tests/fixtures/retrieval (written by the engine), and a library its build leaves out: the
// link picker's search, by text and from a result, and the scope it states.
fs.cpSync(path.join(root, "prooffacts"), path.join(root, "pfsearch"), { recursive: true });
const RET = JSON.parse(fs.readFileSync(path.resolve(here, "../../tests/fixtures/retrieval/cases.json"), "utf8"));
fs.writeFileSync(path.join(root, "pfsearch", "data", "retrieval.json"), JSON.stringify(RET.index));
fs.writeFileSync(path.join(root, "pfsearch", "data", "index.json"), JSON.stringify({ ...PF, editable: true, retrieval: "data/retrieval.json", index_scope: { left_out: ["Other"], modules: 2 } }));

// `/pfpaged/` is the same local reader answering with the engine's pages of one fact each
// (`compare --query proof-facts Facts.bound --limit 1 --after …`), by the cursor asked for.
fs.cpSync(path.join(root, "prooffacts"), path.join(root, "pfpaged"), { recursive: true });
fs.writeFileSync(path.join(root, "pfpaged", "data", "index.json"), JSON.stringify({ ...PF, editable: true }));
const pfCursors = [];

// #550: the main results a workspace saves. `/toymain/` is the toy audit with one published
// selection, as `published_work.main_results` writes it (with a claim the release no longer has,
// and one of a paper it does not publish); `/mainedit/` is the toy reader as the local `view`
// serves it, its workspace routes answered by the engine itself (`workspace.api`) over a working
// directory of its own.
const ENGINE_ROUTES = String.raw`
import json, sys
from pathlib import Path
from urllib.parse import parse_qs
from prooflens import workspace as wsp
work, method, route, query = Path(sys.argv[1]), sys.argv[2], sys.argv[3], sys.argv[4]
gets, posts = wsp.api(work, work / "site" / "data", None)
table = gets if method == "GET" else posts
if route not in table:
    print(json.dumps([404, {"error": "not found"}]))
    sys.exit()
try:
    out = table[route](parse_qs(query)) if method == "GET" else \
        {"ok": True, **(table[route](json.loads(sys.stdin.read() or "{}")) or {})}
    print(json.dumps([200, out]))
except Exception as e:
    print(json.dumps([409 if getattr(e, "conflicts", None) is not None else 400, {"error": str(e)}]))`;
const engineRoute = (work, method, route, query = "", body = "") => {
  const r = spawnSync(process.env.PYTHON || "python3", ["-c", ENGINE_ROUTES, work, method, route, query], { input: body, encoding: "utf8" });
  if (r.status !== 0) throw new Error("the engine's local routes failed:\n" + r.stderr);
  return JSON.parse(r.stdout);
};
const MAINWORK = path.join(root, "mainwork"), PUBWORK = path.join(root, "pubwork");
for (const w of [MAINWORK, PUBWORK]) fs.cpSync(path.join(root, "toy", "data"), path.join(w, "site", "data"), { recursive: true });
const MAIN_WS = engineRoute(MAINWORK, "POST", "/api/workspace", "", JSON.stringify({ action: "open", reviewer: "human:A-Auditor", mode: "informed" }))[1].id;
const saveMain = (main) => engineRoute(MAINWORK, "POST", "/api/workspace", "", JSON.stringify({ action: "update", id: MAIN_WS, ops: [{ op: "main-results", main }] }));
const PUBLISHED_MAIN = (() => {
  const r = spawnSync(process.env.PYTHON || "python3", ["-c", String.raw`
import json, sys
from pathlib import Path
from prooflens import published_work as pw, review_cli as rc, workspace as wsp
from prooflens.targets import Snapshot
work = Path(sys.argv[1])
snap = Snapshot(work / "site" / "data")
p = wsp.open_for(work, rc.parse_reviewer("human:A-Auditor"), "informed", sources=snap.sources())
wsp.update(p, [{"op": wsp.MAIN_OP, "main": ["Theorem 2.5", "Toy.triangle"]}], snap, None)
raw = json.loads(p.read_text())
raw["main_results"]["selected"] += [{"claim": "T:thm:gone"}, {"claim": "Q:thm:other"}]
p.write_text(json.dumps(raw))
print(json.dumps(pw.main_results(work, snap)))`, PUBWORK], { encoding: "utf8" });
  if (r.status !== 0) throw new Error("the engine could not publish the main results:\n" + r.stderr);
  return JSON.parse(r.stdout);
})();
fs.cpSync(path.join(root, "toy"), path.join(root, "toymain"), { recursive: true });
fs.writeFileSync(path.join(root, "toymain/data/index.json"), JSON.stringify({ ...TOY, main_results: PUBLISHED_MAIN }));

const types = { ".pdf": "application/pdf", ".html": "text/html", ".json": "application/json", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".woff2": "font/woff2" };
// `/toyedit/` is the toy reader as the local `view` serves it: its index says it may edit, and
// symbol links it saves are captured here instead of written.
const posted = [];
const server = http.createServer((req, res) => {
  let url = decodeURIComponent(req.url.split("?")[0]);
  if (url.startsWith("/pfedit/api/")) return proofFactsApi(url, req.url.split("?")[1] || "", req, res);
  if (url.startsWith("/pfsearch/api/")) return proofFactsApi("/pfedit/" + url.slice("/pfsearch/".length), req.url.split("?")[1] || "", req, res);
  if (url === "/pfpaged/api/proof-facts") {
    const q = new URLSearchParams(req.url.split("?")[1] || "");
    pfCursors.push(q.get("after"));
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify(PF_FACTS.pages[q.get("name")][q.get("after") || ""]));
  }
  if (url.startsWith("/pfpaged/api/")) return proofFactsApi("/pfedit/" + url.slice("/pfpaged/".length), req.url.split("?")[1] || "", req, res);
  if (url === "/pfedit/data/index.json") {
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify({ ...PF, editable: true }));
  }
  if (url.startsWith("/pfedit/")) url = "/prooffacts/" + url.slice("/pfedit/".length);
  if (url.startsWith("/mainedit/api/")) {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const [code, out] = engineRoute(MAINWORK, req.method, url.slice("/mainedit".length), req.url.split("?")[1] || "", body);
      res.writeHead(code, { "content-type": "application/json" });
      res.end(JSON.stringify(out));
    });
    return;
  }
  if (url === "/mainedit/data/index.json") {
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify({ ...TOY, editable: true }));
  }
  if (url.startsWith("/mainedit/")) url = "/toy/" + url.slice("/mainedit/".length);
  if (url === "/toyedit/api/symbol" && req.method === "POST") {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => { posted.push(JSON.parse(body)); res.writeHead(200, { "content-type": "application/json" }); res.end("{\"ok\": true}"); });
    return;
  }
  if (url === "/toyedit/data/index.json") {
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify({ ...TOY, editable: true }));
  }
  if (url.startsWith("/toyedit/")) url = "/toy/" + url.slice("/toyedit/".length);
  if (url.endsWith("/")) url += "index.html";
  const p = path.join(root, url);
  if (!p.startsWith(root) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": types[path.extname(p)] || "application/octet-stream" });
  fs.createReadStream(p).pipe(res);
}).listen(0);
const origin = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined });
let failures = 0;
if (process.env.SHOTS) fs.mkdirSync(process.env.SHOTS, { recursive: true });

// `ONLY` (a regular expression) runs only the checks whose name it matches.
const ONLY = process.env.ONLY ? new RegExp(process.env.ONLY) : null;
async function check(name, width, fn, height = 900) {
  if (ONLY && !ONLY.test(name)) return;
  const pg = await browser.newPage({ viewport: { width, height } });
  pg.setDefaultTimeout(10000);
  const errors = [];
  pg.on("pageerror", (e) => { errors.push(String(e)); console.log(`PAGE ERROR ${name}: ${e.stack || e}`); });
  try {
    await fn(pg);
    assert.deepEqual(errors, [], "no page errors");
    console.log(`ok   ${name} (${width}px)`);
  } catch (e) {
    failures++;
    console.log(`FAIL ${name} (${width}px): ${e.message}`);
    if (process.env.SHOTS) {
      await pg.screenshot({ path: path.join(process.env.SHOTS, `failure-${failures}-${width}.png`) });
      fs.writeFileSync(path.join(process.env.SHOTS, `failure-${failures}.json`), JSON.stringify({ name, errors, message: e.message, storage: await pg.evaluate(() => Object.fromEntries(Object.entries(localStorage))) }, null, 2));
    }
  } finally {
    await pg.close();
  }
}

// Whether `cond` holds within `ms` milliseconds, asked every 25 ms: for a state of this process
// (a request the test server received) that the page changes in its own time.
const until = async (cond, ms = 5000) => {
  for (const end = Date.now() + ms; !cond() && Date.now() < end;) await new Promise((r) => setTimeout(r, 25));
  return cond();
};

// The Lean names the open claim's comparison lists.
const panelNames = async (pg) => (await pg.locator(".claim-view .lean .block .decl code").allTextContents()).map((s) => s.trim());
const open = async (pg, claim) => {
  await pg.evaluate((id) => { location.hash = `#/r/paper/read/P/${encodeURIComponent(id)}`; }, claim);
  await pg.waitForSelector(".claim-view h1");
};
const dots = async (pg) => pg.locator(".reader-layout > nav.toc li .dot").evaluateAll((ds) => ds.map((d) => d.className));
// The paper's formalisations, which open from their button as a dialog.
const showPanel = async (pg) => {
  await pg.locator(".reader-tools button", { hasText: "Formalisations" }).click();
  await pg.waitForSelector("dialog[open] .info .card");
};

await check("a static page asks for nothing outside its directory, and nothing fails", 1300, async (pg) => {
  const outside = [], failed = [];
  pg.on("request", (r) => { const u = new URL(r.url()); if (u.origin === origin && !u.pathname.startsWith("/paper/")) outside.push(u.pathname); });
  pg.on("response", (r) => { if (r.status() >= 400) failed.push(`${r.status()} ${r.url()}`); });
  await pg.goto(origin + "/paper/");
  await pg.waitForSelector("select[aria-label='Formalisation shown']");
  await pg.waitForLoadState("networkidle");
  assert.deepEqual(outside, [], "requests outside the page's directory");
  assert.deepEqual(failed, [], "failed requests");
});

for (const width of [1300, 390]) {
  await check("the first project is chosen by default, and only its links show", width, async (pg) => {
    await pg.goto(origin + "/paper/");
    await pg.waitForSelector("select[aria-label='Formalisation shown']");
    assert.equal(await pg.inputValue("select[aria-label='Formalisation shown']"), A);
    await open(pg, "P:theorem-3");
    assert.deepEqual(await panelNames(pg), ["A.three"]);
    await open(pg, "P:theorem-2");
    assert.deepEqual(await panelNames(pg), [], "B's link does not show under A");
    assert.match(await pg.locator(".claim-view").textContent(), /not linked/);
  });

  await check("the Formalisations dialog gives the site's report link for the chosen listing", width, async (pg) => {
    await pg.goto(origin + "/paper/");
    await showPanel(pg);
    const report = pg.locator("dialog[open] a", { hasText: "Report this listing" });
    assert.equal(await report.getAttribute("href"), "https://github.com/cgarryZA/machinechecked.org/issues/new?title=x");
    if (process.env.SHOTS) await pg.screenshot({ path: path.join(process.env.SHOTS, `formalisations-${width}.png`) });
    await pg.keyboard.press("Escape");
    await pg.locator("dialog[open]").waitFor({ state: "detached" });
    await pg.selectOption("select[aria-label='Formalisation shown']", B);
    await showPanel(pg);
    assert.equal(await pg.locator("dialog[open] a", { hasText: "Report this listing" }).count(), 0);
  });

  await check("choosing the other project changes every claim view and keeps the claim", width, async (pg) => {
    await pg.goto(origin + "/paper/#/r/paper/read/P/P%3Atheorem-3");
    await pg.waitForSelector(".claim-view h1");
    await pg.selectOption("select[aria-label='Formalisation shown']", B);
    await pg.waitForFunction(() => document.querySelector(".claim-view")?.textContent.includes("B.three"));
    assert.deepEqual(await panelNames(pg), ["B.three"], "never both projects' links");
    assert.equal(new URL(pg.url()).searchParams.get("project"), B, "the address keeps the choice");
    assert.match(pg.url(), /#\/r\/paper\/read\/P\/P%3Atheorem-3$/, "the selected claim stays open");
    if (process.env.SHOTS) await pg.screenshot({ path: path.join(process.env.SHOTS, `selector-${width}.png`) });
    await open(pg, "P:theorem-1");
    assert.deepEqual(await panelNames(pg), [], "A's link does not show under B");
  });

  await check("the address chooses the project, and the contents follow it", width, async (pg) => {
    await pg.goto(origin + `/paper/?project=${encodeURIComponent(B)}`);
    await pg.waitForSelector("select[aria-label='Formalisation shown']");
    assert.equal(await pg.inputValue("select[aria-label='Formalisation shown']"), B);
    if (width > 1180) {
      // Theorem 1 (A only), 2 (B only), 3 (both), Lemma 4 (none): under B, 2 and 3 are linked.
      assert.deepEqual((await dots(pg)).map((c) => c.includes("st-declared")), [false, true, true, false]);
    }
  });
}

await check("a long Lean name stays inside the comparison on a phone", 390, async (pg) => {
  await pg.goto(origin + "/paper/");
  await pg.waitForSelector("select[aria-label='Formalisation shown']");
  await open(pg, "P:theorem-1");
  assert.deepEqual(await panelNames(pg), ["A.Some.Rather.Long.Namespace.with_a_declaration_name_long_enough_to_overflow_a_phone"]);
  const [scroll, client] = await pg.locator(".claim-view").evaluate((a) => [a.scrollWidth, a.clientWidth]);
  assert.ok(scroll <= client, `the comparison scrolls sideways (${scroll} > ${client})`);
});

// Whether the band of claim `id` is in view in the paper pane.
const bandInView = (id) => {
  const band = document.querySelector(`[data-claim="${CSS.escape(id)}"]`);
  const pane = band?.closest(".paperpane");
  if (!band || !pane) return false;
  const b = band.getBoundingClientRect(), p = pane.getBoundingClientRect();
  return b.top >= p.top - 1 && b.top <= p.bottom;
};
// After `n` frames are drawn: the layout a change set off (a resize, the scroll that follows it)
// has run.
const frames = (pg, n) => pg.evaluate((n) => new Promise((done) => {
  const next = (k) => (k ? requestAnimationFrame(() => next(k - 1)) : done());
  next(n);
}), n);
// The band comes into view within a bounded time, and is still in view once the frames after
// it are drawn.
const comesIntoView = async (pg, id) => {
  if (!(await pg.waitForFunction(bandInView, id, { timeout: 10000 }).then(() => true, () => false))) return false;
  await frames(pg, 2);
  return pg.evaluate(bandInView, id);
};
// Whether the comparison's block of declaration `spec` is at the top of the part of its scroller
// in view (its top in the upper third), where a link to it (`?at=<spec>::top`) puts it.
const blockAtTop = (spec) => {
  const b = document.querySelector(`.cmp [data-spec="${CSS.escape(spec)}"]`);
  if (!b) return false;
  let s = b.parentElement;
  while (s && !["auto", "scroll"].includes(getComputedStyle(s).overflowY)) s = s.parentElement;
  const v = s ? s.getBoundingClientRect() : { top: 0, bottom: innerHeight };
  const top = Math.max(v.top, 0), bottom = Math.min(v.bottom, innerHeight);
  const t = b.getBoundingClientRect().top;
  return t >= top - 1 && t <= top + (bottom - top) / 3;
};
// The block comes to the top within a bounded time, and is still there once the frames after it
// are drawn.
const comesToTop = async (pg, spec) => {
  if (!(await pg.waitForFunction(blockAtTop, spec, { timeout: 10000 }).then(() => true, () => false))) return false;
  await frames(pg, 2);
  return pg.evaluate(blockAtTop, spec);
};

// #465: the reader has two views. A paper opens on its PDF, with its contents where they are open
// and its formalisations closed; choosing a claim in the PDF or the contents opens its comparison
// in the paper's place; Back and "Back to paper" return to the PDF where the reader left it.
const paperPos = (pg) => pg.locator(".paperpane").evaluate((e) => [e.scrollTop, e.scrollLeft]);
const claimHeading = (n) => new RegExp(`^Theorem ${n}\\b`);
const showsComparison = async (pg, width, n) => {
  await pg.locator(".claim-view h1", { hasText: claimHeading(n) }).waitFor();
  await pg.locator(".claim-view .cmp").waitFor();
  assert.equal(await pg.locator(".paperpane").isHidden(), true, "the comparison takes the paper's place");
  const box = await pg.locator(".claim-view").boundingBox();
  assert.ok(box.width >= width - (width > 1180 ? 260 : 0) - 2, `the comparison has the paper's width (${box.width})`);
  assert.equal(await pg.getByRole("button", { name: "Expand comparison" }).count(), 0);
  assert.equal(await pg.getByRole("separator").count(), 0, "no panel to resize");
};
const backAt = async (pg, pos, how) => {
  await pg.locator(".paperpane .pdf canvas").first().waitFor();
  await frames(pg, 2);
  assert.equal(await pg.locator(".claim-view").count(), 0, `no claim view after ${how}`);
  const now = await paperPos(pg);
  assert.ok(Math.abs(now[0] - pos[0]) <= 1 && now[1] === pos[1], `${how} returns to the same place in the paper (${now} for ${pos})`);
};
for (const width of [1300, 390]) {
  await check("a paper opens on its PDF, a claim on its comparison, and Back returns to the same place", width, async (pg) => {
    await pg.goto(origin + "/long/");
    await pg.locator(".paperpane .pdf .page canvas").first().waitFor();
    assert.equal(await pg.locator(".claim-view").count(), 0, "no claim is open");
    const paperBox = await pg.locator(".paperpane").boundingBox();
    assert.ok(paperBox.width >= width - (width > 1180 ? 260 : 0) - 2, `the PDF has the reader's width (${paperBox.width})`);
    const contents = pg.getByRole("button", { name: "Contents", exact: true });
    assert.equal(await contents.getAttribute("aria-expanded"), String(width > 1180), "contents open on a wide screen");
    assert.equal(await pg.locator(".reader-layout > nav.toc").isVisible(), width > 1180);
    const formalisations = pg.getByRole("button", { name: "Formalisations", exact: true });
    assert.equal(await formalisations.getAttribute("aria-expanded"), "false", "the formalisations are closed");
    assert.equal(await pg.locator("dialog[open]").count(), 0);
    assert.equal(await pg.locator(".info").count(), 0);
    if (process.env.SHOTS) await pg.screenshot({ path: path.join(process.env.SHOTS, `paper-${width}.png`) });

    // A claim chosen in the PDF.
    await pg.getByRole("spinbutton", { name: "Page number" }).fill("15");
    await pg.getByRole("spinbutton", { name: "Page number" }).press("Enter");
    const band = pg.locator(".pdf [data-claim='P:theorem-15']");
    await band.scrollIntoViewIfNeeded();
    await frames(pg, 2);
    const pos = await paperPos(pg);
    assert.ok(pos[0] > 0, "the paper is scrolled");
    await band.click();
    await showsComparison(pg, width, 15);
    assert.equal(await pg.locator(".claim-view").evaluate((e) => e === document.activeElement), true, "focus moves to the claim");
    assert.doesNotMatch(pg.url(), /compare=/);
    if (process.env.SHOTS) await pg.screenshot({ path: path.join(process.env.SHOTS, `comparison-from-pdf-${width}.png`) });
    await pg.getByRole("button", { name: "Back to paper", exact: true }).click();
    await backAt(pg, pos, "Back to paper");

    // A claim chosen in the contents.
    if (width > 1180) await pg.locator(".reader-layout > nav.toc strong", { hasText: /^Theorem 28$/ }).click();
    else {
      await contents.click();
      await pg.locator("dialog[open] a", { hasText: "Theorem 28" }).click();
      assert.equal(await pg.locator("dialog[open]").count(), 0, "the contents close");
    }
    await showsComparison(pg, width, 28);
    assert.equal(await pg.locator(".reader-layout > nav.toc").isVisible(), width > 1180, "the contents stay as they were");
    await pg.goBack();
    await backAt(pg, pos, "Back");
    assert.equal(await pg.locator(".reader-layout > nav.toc").isVisible(), width > 1180);
    // Forward opens the claim again.
    await pg.goForward();
    await showsComparison(pg, width, 28);

    // A link of the earlier expanded comparison opens the same view.
    await pg.goto(origin + "/long/#/r/paper/read/P/P%3Atheorem-2?compare=1");
    await showsComparison(pg, width, 2);
    assert.equal(await pg.locator("dialog[open]").count(), 0);
  });
}

// A claim opened by its link hides a paper not yet shown: leaving it shows the claim's place in
// the paper, marked, wherever it is in a long paper.
const ids = ["P:theorem-2", "P:theorem-15", "P:theorem-28"];
await check("Back to paper from a claim opened by its link shows the claim's place", 1300, async (pg) => {
  for (const id of ids) {
    await pg.goto("about:blank");
    await pg.goto(origin + `/long/#/r/paper/read/P/${encodeURIComponent(id)}`);
    await pg.waitForSelector(".claim-view h1");
    await pg.getByRole("button", { name: "Back to paper", exact: true }).click();
    assert.ok(await comesIntoView(pg, id), `${id} not in view after leaving it`);
    assert.equal(await pg.locator(`.pdf [data-claim="${id}"]`).first().evaluate((e) => e.classList.contains("sel")), true, `${id} is marked`);
    // Another claim chosen and left returns to this place, which is no longer marked.
    const pos = await paperPos(pg);
    await pg.locator(".reader-layout > nav.toc strong", { hasText: /^Theorem 15$/ }).click();
    await pg.waitForSelector(".claim-view h1");
    await pg.getByRole("button", { name: "Back to paper", exact: true }).click();
    await backAt(pg, pos, "Back to paper");
    assert.equal(await pg.locator(".pdf .band.sel").count(), 0);
  }
});

// The claim page's "Show in the paper" opens the paper, not the claim, at the claim's place,
// marked (#471).
for (const width of [1300, 390]) {
  await check("Show in the paper opens the paper at the claim's place", width, async (pg) => {
    for (const id of ["P:theorem-15", "P:theorem-28"]) {
      await pg.goto("about:blank");
      await pg.goto(origin + `/long/#/r/paper/claim/${encodeURIComponent(id)}`);
      await pg.locator("button[aria-label='More']").click();
      await pg.getByRole("link", { name: "Show in the paper", exact: true }).click();
      await pg.waitForSelector(`.pdf [data-claim="${id}"]`);
      assert.equal(await pg.locator(".claim-view").count(), 0, "no claim is open");
      assert.ok(await comesIntoView(pg, id), `${id} not in view`);
      assert.equal(await pg.locator(`.pdf [data-claim="${id}"]`).first().evaluate((e) => e.classList.contains("sel")), true, `${id} is marked`);
    }
  });
}

// The reader fills the window and the document never scrolls (#65, #214): not after opening a
// claim deep in a long paper by its link, and not after wheel scrolling in any pane.
const pageScroll = (pg) => pg.evaluate(() => ({ height: innerHeight, scrollHeight: document.scrollingElement.scrollHeight, scrollY }));
const assertNoPageScroll = async (pg, when) => {
  const s = await pageScroll(pg);
  assert.equal(s.scrollHeight, s.height, `document taller than the window ${when}: ${JSON.stringify(s)}`);
  assert.equal(s.scrollY, 0, `document scrolled ${when}: ${JSON.stringify(s)}`);
};
for (const [width, height] of [[1440, 900], [2000, 1000], [390, 844]]) {
  await check("the document never scrolls after a deep link or scrolling a pane", width, async (pg) => {
    await pg.goto(origin + `/tall/#/r/paper/read/P/${encodeURIComponent("P:theorem-55")}`);
    await pg.waitForSelector(".claim-view h1");
    await pg.waitForTimeout(1500);
    await assertNoPageScroll(pg, "after opening a claim by its link");
    // The contents and the claim, then the paper the claim leaves.
    const panes = { contents: ".reader-layout > nav.toc", claim: ".claim-view", paper: ".paperpane" };
    let scrolled = 0;
    for (const [name, sel] of Object.entries(panes)) {
      if (name === "paper") {
        await pg.getByRole("button", { name: "Back to paper", exact: true }).click();
        await pg.locator(sel).waitFor();
      }
      const pane = pg.locator(sel);
      if (!(await pane.count()) || !(await pane.isVisible())) continue;
      const box = await pane.boundingBox();
      if (!box || box.width < 2 || box.height < 2) continue;
      await pg.mouse.move(box.x + box.width / 2, box.y + Math.min(box.height / 2, 200));
      for (const dy of [4000, -1500, 8000]) { await pg.mouse.wheel(0, dy); await pg.waitForTimeout(150); }
      await assertNoPageScroll(pg, `after scrolling the ${name} pane`);
      scrolled++;
    }
    assert.equal(scrolled, width > 1180 ? 3 : 2, "every pane shown was scrolled");
    if (width > 1180) {
      const toc = await pg.locator(".reader-layout > nav.toc").evaluate((n) => [n.scrollTop, n.scrollHeight > n.clientHeight]);
      assert.ok(toc[1] && toc[0] > 0, `the contents pane scrolls inside its own box (${toc})`);
    }
  }, height);
}

// A paper in two versions: the drop-down beside the project selector opens the other version's
// page, with its own PDF, claim numbers and statuses; the address keeps the version and the
// project; a deep link opens a claim in its version; switching changes no status.
const VERSION = "select[aria-label='Paper version shown']";
const statusOf = async (pg, claim) => {
  await open(pg, claim);
  return pg.locator(".claim-view [data-status]").first().getAttribute("data-status");
};
const statuses = async (pg, claims) => {
  const out = [];
  for (const c of claims) out.push(await statusOf(pg, c));
  return out;
};
for (const width of [1300, 390]) {
  await check("the version drop-down switches the paper, its numbering and its statuses", width, async (pg) => {
    await pg.goto(origin + "/versions/v1/");
    await pg.waitForSelector(VERSION);
    assert.deepEqual((await pg.locator(VERSION + " option").allTextContents()).map((t) => t.trim()),
      ["arXiv v1", "Latest manuscript (commit abc1234)"], "labels from the version, never a number a manuscript lacks");
    assert.equal(await pg.inputValue(VERSION), "arxiv:2601.00003v1");
    await pg.waitForFunction(() => document.querySelector(".paperpane")?.textContent.includes("Version one text."));
    const v1 = await statuses(pg, ["P:theorem-1", "P:theorem-2"]);
    assert.deepEqual(v1, ["link.no-audit", "link.none"]);
    await pg.selectOption("select[aria-label='Formalisation shown']", A);
    await pg.waitForSelector(".version.unchecked");
    assert.match(await pg.locator(".version.unchecked").textContent(), /not checked against its claims/);
    await pg.selectOption("select[aria-label='Formalisation shown']", B);
    assert.equal(await pg.locator(".version.unchecked").count(), 0, "a checked version carries no note");
    const v1b = await statuses(pg, ["P:theorem-1", "P:theorem-2"]);
    if (process.env.SHOTS) await pg.screenshot({ path: path.join(process.env.SHOTS, `versions-${width}.png`) });

    await pg.selectOption(VERSION, "manuscript:abc1234");
    await pg.waitForURL(/\/versions\/latest\//);
    const u = new URL(pg.url());
    assert.equal(u.searchParams.get("project"), B, "the project goes with the version");
    assert.equal(u.hash.replace(/^#\/?$/, ""), "", "the claim does not: numbers differ between versions");
    await pg.waitForSelector(VERSION);
    assert.equal(await pg.inputValue(VERSION), "manuscript:abc1234");
    assert.equal(await pg.inputValue("select[aria-label='Formalisation shown']"), B);
    await pg.waitForFunction(() => document.querySelector(".paperpane")?.textContent.includes("Latest manuscript text."));
    // The chosen version's label is shown whole, at a phone's width too.
    const cut = await pg.locator(VERSION).evaluate((sel) => {
      const cs = getComputedStyle(sel);
      const ctx = document.createElement("canvas").getContext("2d");
      ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      const text = ctx.measureText(sel.selectedOptions[0].textContent.trim()).width;
      const room = sel.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 20;
      return text > room ? `${Math.round(text)} > ${Math.round(room)}` : null;
    });
    assert.equal(cut, null, `the version's label is cut off (${cut})`);
    if (process.env.SHOTS) await pg.screenshot({ path: path.join(process.env.SHOTS, `versions-latest-${width}.png`) });
    await pg.selectOption("select[aria-label='Formalisation shown']", A);
    assert.deepEqual(await statuses(pg, ["P:lemma-1", "P:theorem-2", "P:theorem-3"]), ["link.none", "link.none", "link.no-audit"]);

    await pg.selectOption(VERSION, "arxiv:2601.00003v1");
    await pg.waitForURL(/\/versions\/v1\//);
    await pg.waitForSelector(VERSION);
    assert.deepEqual(await statuses(pg, ["P:theorem-1", "P:theorem-2"]), v1, "statuses are unchanged by switching");
    await pg.selectOption("select[aria-label='Formalisation shown']", B);
    assert.deepEqual(await statuses(pg, ["P:theorem-1", "P:theorem-2"]), v1b);
    const [scroll, client] = await pg.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
    assert.ok(scroll <= client, `the page scrolls sideways (${scroll} > ${client})`);
  });

  await check("a deep link opens a claim in its version", width, async (pg) => {
    await pg.goto(origin + "/versions/latest/#/r/paper/read/P/P%3Atheorem-3");
    await pg.waitForSelector(".claim-view h1");
    assert.match(await pg.locator(".claim-view h1").textContent(), /Theorem 3/);
    assert.equal(await pg.inputValue(VERSION), "manuscript:abc1234");
    assert.equal(await pg.locator(".claim-view [data-status]").first().getAttribute("data-status"), "link.no-audit");
    await pg.goto(origin + "/versions/v1/#/r/paper/read/P/P%3Atheorem-2");
    await pg.waitForSelector(".claim-view h1");
    assert.match(await pg.locator(".claim-view h1").textContent(), /Theorem 2/);
    assert.equal(await pg.inputValue(VERSION), "arxiv:2601.00003v1");
    assert.equal(await pg.locator(".claim-view [data-status]").first().getAttribute("data-status"), "link.none");
  });
}

// #225: a claim shows what it is in the other version, from the site's claim map, with a link
// to that claim on the other version's page; a removed and a new claim say so. Statuses are each
// page's own.
const counterpart = async (pg, claim, number) => {
  await open(pg, claim);
  await pg.waitForFunction((n) => document.querySelector(".claim-view h1")?.textContent.includes(n), number);
  return (await pg.locator(".claim-view .counterpart").allTextContents()).map((t) => t.replace(/\s+/g, " ").trim());
};
for (const width of [1300, 390]) {
  await check("a claim shows its counterpart in the other version and links there", width, async (pg) => {
    await pg.goto(origin + "/versions/v1/");
    await pg.waitForSelector(VERSION);
    assert.deepEqual(await counterpart(pg, "P:theorem-1", "Theorem 1"),
      ["Theorem 3 in Latest manuscript (commit abc1234), statement changed."]);
    assert.deepEqual(await counterpart(pg, "P:theorem-2", "Theorem 2"),
      ["Lemma 1 in Latest manuscript (commit abc1234), renumbered."]);
    assert.deepEqual(await counterpart(pg, "P:theorem-3", "Theorem 3"),
      ["Removed in Latest manuscript (commit abc1234)."]);
    assert.equal(await pg.locator(".claim-view .counterpart a").count(), 0, "a removed claim links nowhere");
    assert.deepEqual(await statuses(pg, ["P:theorem-1", "P:theorem-2", "P:theorem-3"]), ["link.no-audit", "link.none", "link.none"]);
    if (process.env.SHOTS) {
      await counterpart(pg, "P:theorem-1", "Theorem 1");
      await pg.screenshot({ path: path.join(process.env.SHOTS, `counterpart-${width}.png`) });
    }

    await counterpart(pg, "P:theorem-1", "Theorem 1");
    await pg.locator(".claim-view .counterpart a", { hasText: "Theorem 3" }).click();
    await pg.waitForURL(/\/versions\/latest\//);
    const u = new URL(pg.url());
    assert.equal(decodeURIComponent(u.hash), "#/r/paper/read/P/P:theorem-3");
    await pg.waitForFunction(() => document.querySelector(".claim-view h1")?.textContent.includes("Theorem 3"));
    assert.equal(await pg.inputValue(VERSION), "manuscript:abc1234");
    assert.deepEqual((await pg.locator(".claim-view .counterpart").allTextContents()).map((t) => t.replace(/\s+/g, " ").trim()),
      ["Theorem 1 in arXiv v1, statement changed."]);
    assert.equal(await pg.locator(".claim-view [data-status]").first().getAttribute("data-status"), "link.no-audit");
    assert.deepEqual(await counterpart(pg, "P:theorem-2", "Theorem 2"), ["New in this version: not in arXiv v1."]);
    assert.deepEqual(await counterpart(pg, "P:lemma-1", "Lemma 1"), ["Theorem 2 in arXiv v1, renumbered."]);
    await pg.locator(".claim-view .counterpart a", { hasText: "Theorem 2" }).click();
    await pg.waitForURL(/\/versions\/v1\//);
    await pg.waitForFunction(() => document.querySelector(".claim-view h1")?.textContent.includes("Theorem 2"));
    assert.equal(await pg.inputValue(VERSION), "arxiv:2601.00003v1");
    const [scroll, client] = await pg.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
    assert.ok(scroll <= client, `the page scrolls sideways (${scroll} > ${client})`);
  });
}

// #42: each audit in the Formalisations dialog names the version it pins and its commit; the audit
// of the page's version is the action, and audits of other versions link to their own pages.
for (const width of [1300, 390]) {
  await check("each audit names its version and commit; other versions link to their pages", width, async (pg) => {
    await pg.goto(origin + `/versions/v1/?project=${encodeURIComponent(A)}`);
    await showPanel(pg);
    const card = pg.locator(`.info .card[data-repository="${A}"]`);
    assert.deepEqual((await card.locator(".audit.here .btn").allTextContents()).map((t) => t.trim()), ["Open the audit of arXiv v1"]);
    assert.match(await card.locator(".audit.here").textContent(), /by A\. Author · commit 111111111111/);
    assert.equal(decodeURIComponent(await card.locator(".audit.here .btn").getAttribute("href")), "/read/?audit=https://audit.example/a/v1/");
    const other = card.locator(".elsewhere a");
    assert.deepEqual((await other.allTextContents()).map((t) => t.trim()), ["Latest manuscript (commit abc1234)"]);
    assert.match(await card.locator(".elsewhere li").textContent(), /commit 222222222222/);
    const to = new URL(await other.getAttribute("href"));
    assert.equal(to.pathname, "/versions/latest/");
    assert.equal(to.searchParams.get("project"), A);

    await pg.goto(origin + `/versions/latest/?project=${encodeURIComponent(A)}`);
    await showPanel(pg);
    assert.deepEqual((await pg.locator(".info .audit.here .btn").allTextContents()).map((t) => t.trim()), ["Open the audit of Latest manuscript (commit abc1234)"]);
    assert.deepEqual((await pg.locator(".info .elsewhere a").allTextContents()).map((t) => t.trim()), ["arXiv v1"]);
    const [scroll, client] = await pg.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
    assert.ok(scroll <= client, `the page scrolls sideways (${scroll} > ${client})`);
  });
}

// #398: an audit the site says did not load is shown with its reason, never as the page's audit;
// a loaded audit beside it stays the action; a page written before the site gave each audit its
// state shows its listing's reason and audit as it did.
for (const width of [1300, 390]) {
  await check("an audit that did not load is shown with its reason, not as the page's audit", width, async (pg) => {
    const card = (repo) => pg.locator(`.info .card[data-repository="${repo}"]`);
    const texts = async (loc) => (await loc.allTextContents()).map((t) => t.replace(/\s+/g, " ").trim());
    const open = async (repo) => {
      await pg.goto(origin + `/failed/?project=${encodeURIComponent(repo)}`);
      await showPanel(pg);
      await card(repo).waitFor();
    };
    await open("synthetic/alpha");
    assert.deepEqual(await texts(card("synthetic/alpha").locator(".audit.here .btn")), ["Open the audit"]);
    assert.match(await card("synthetic/alpha").locator(".audit.here").textContent(), /by A\. Author · commit aaaaaaaaaaaa/);
    const lost = card("synthetic/alpha").locator(".audit.failed");
    assert.deepEqual(await texts(lost), ["Audit unavailable: HTTP Error 404: Not Found Open the audit by A. Author"]);
    assert.equal(await lost.getAttribute("data-state"), "unavailable");
    assert.equal(await lost.locator(".btn").count(), 0, "a failed audit is not the page's action");
    assert.equal(decodeURIComponent(await lost.locator("a").getAttribute("href")), "/read/?audit=https://audit.example/latest/");
    assert.equal(await card("synthetic/alpha").locator(".audit").count(), 2);

    await open("synthetic/beta");
    const beta = card("synthetic/beta");
    assert.equal(await beta.locator(".btn").count(), 0);
    assert.deepEqual(await texts(beta.locator(".audit.failed")),
      ["Audit incompatible: Audit pins another version of the paper than the listing names Open the audit by B. Author"]);
    const text = await beta.textContent();
    assert.equal(text.split("Audit incompatible").length, 2, "the reason is given once");
    assert.doesNotMatch(text, /No claim-level audit|No audit of this version/);

    // Data without a state for each audit: as before.
    await open("synthetic/gamma");
    const gamma = card("synthetic/gamma");
    assert.equal(await gamma.locator(".audit.failed").count(), 0);
    assert.match(await gamma.textContent(), /Audit unavailable: HTTP Error 404: Not Found/);
    assert.deepEqual(await texts(gamma.locator(".audit.here .btn")), ["Open the audit"]);
    const [scroll, client] = await pg.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
    assert.ok(scroll <= client, `the page scrolls sideways (${scroll} > ${client})`);
  });
}

// #212: a page with two audits of one version opens on the most-starred one; a claim it does not
// map shows the next audit's evidence, labelled with that audit; choosing one audit shows only its
// evidence and flags the claims it does not map. Statuses are each one audit's, never combined.
const CA = "synthetic/alpha", CB = "synthetic/beta", FORMAL = "select[aria-label='Formalisation shown']";
const SOURCE = ".claim-view [data-source]";
const sourceOf = async (pg) => (await pg.locator(SOURCE).count()) ? pg.locator(SOURCE).first().getAttribute("data-source") : null;
for (const width of [1300, 390]) {
  await check("the audits of a version open together, the most-starred first, each claim labelled", width, async (pg) => {
    await pg.goto(origin + "/combined/");
    await pg.waitForSelector(FORMAL);
    assert.equal(await pg.inputValue(FORMAL), "", "the audits together are the default");
    assert.equal((await pg.locator(FORMAL + " option").first().textContent()).trim(), "All audits, by stars");
    assert.match(await pg.locator("[data-together]").textContent(), /audit of synthetic\/alpha by A\. Author \(most GitHub stars\)/);
    assert.equal(await statusOf(pg, "P:theorem-1"), "formal.author-reviewed", "the default audit's status");
    assert.equal(await sourceOf(pg), "default");
    assert.match(await pg.locator(SOURCE).textContent(), /From the audit of synthetic\/alpha by A\. Author at commit aaaaaaaaaaaa/);
    assert.equal(await statusOf(pg, "P:theorem-2"), "formal.refuted.corrected", "the second audit's own status");
    assert.equal(await sourceOf(pg), "filled");
    assert.match(await pg.locator(SOURCE).textContent(), /From another audit\..*synthetic\/beta by B\. Author at commit cccccccccccc/s);
    assert.equal(await statusOf(pg, "P:theorem-3"), "link.none", "a claim no audit maps keeps the default's state");
    assert.equal(await sourceOf(pg), "unmapped", "and is attributed to no audit");
    if (width > 1180) {
      await pg.goto(origin + "/combined/");
      await pg.waitForSelector(".reader-layout > nav.toc li");
      assert.deepEqual(await pg.locator(".reader-layout > nav.toc li .from").allTextContents(), ["From synthetic/beta"]);
      await showPanel(pg);
      assert.deepEqual(await pg.locator(".info .card .rank").allTextContents(), ["Default audit · 10 GitHub stars", "Audit 2 · 3 GitHub stars"]);
    }
    if (process.env.SHOTS) await pg.screenshot({ path: path.join(process.env.SHOTS, `combined-${width}.png`) });
    const [scroll, client] = await pg.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
    assert.ok(scroll <= client, `the page scrolls sideways (${scroll} > ${client})`);
  });

  await check("choosing one audit shows only its evidence and flags the claims it lacks", width, async (pg) => {
    await pg.goto(origin + "/combined/#/r/paper/read/P/P%3Atheorem-1");
    await pg.waitForSelector(".claim-view h1");
    await pg.selectOption(FORMAL, CB);
    await pg.waitForFunction(() => document.querySelector(".claim-view [data-status]")?.getAttribute("data-status") === "formal.open");
    assert.equal(new URL(pg.url()).searchParams.get("project"), CB);
    assert.equal(await sourceOf(pg), null, "one audit chosen: no attribution to another");
    assert.equal(await statusOf(pg, "P:theorem-3"), "link.none");
    assert.equal(await sourceOf(pg), "missing");
    assert.match(await pg.locator(SOURCE).textContent(), /Not in this audit: the audit of synthetic\/beta does not map this claim/);
    await pg.selectOption(FORMAL, CA);
    assert.equal(await statusOf(pg, "P:theorem-2"), "link.none", "never the other audit's status");
    assert.equal(await sourceOf(pg), "missing");
    if (width > 1180) {
      await pg.goto(origin + `/combined/?project=${encodeURIComponent(CA)}`);
      await pg.waitForSelector(".reader-layout > nav.toc li");
      assert.deepEqual(await pg.locator(".reader-layout > nav.toc li .from").allTextContents(), ["Not in this audit", "Not in this audit"]);
      await showPanel(pg);
      assert.equal(await pg.locator(".info .card").count(), 1);
      await pg.keyboard.press("Escape");
    }
    await pg.selectOption(FORMAL, "");
    assert.equal(new URL(pg.url()).searchParams.get("project"), null, "the audits together leave the address plain");
    assert.equal(await statusOf(pg, "P:theorem-2"), "formal.refuted.corrected");
  });

  await check("choosing another audit clears a selection made in the first one's statement", width, async (pg) => {
    // Both audits state Theorem 1 with a declaration of the same name; an expression selected in
    // one build names nothing in the other (#73).
    await pg.route("**/combined/data/claims/*theorem-1*", async (route) => {
      const response = await route.fetch();
      const rec = await response.json();
      const seg = (t) => ({ t });
      for (const p of Object.values(rec.by_project || {})) {
        const cl = p.record?.clauses?.[0];
        if (cl?.statement) cl.statement.conclusion = { id: "/", text: "a + b ≤ b + a",
          segments: ["a", " + ", "b", " ≤ ", "b + a"].map(seg),
          terms: [{ id: "/", from: 0, to: 5 }, { id: "/0/1", from: 0, to: 3 }] };
      }
      route.fulfill({ response, json: rec });
    });
    await pg.goto(origin + `/combined/?project=${encodeURIComponent(CA)}#/r/paper/read/P/P%3Atheorem-1`);
    const st = pg.locator(".claim-view .view .stmt").first();
    await st.locator(".p", { hasText: "+" }).first().click();
    assert.equal((await st.locator(".in").allTextContents()).join(""), "a + b");
    await pg.selectOption(FORMAL, CB);
    await pg.waitForFunction(() => document.querySelector(".claim-view [data-status]")?.getAttribute("data-status") === "formal.open");
    await st.locator(".p", { hasText: "+" }).first().waitFor();
    assert.equal(await pg.locator(".claim-view .view .stmt .in").count(), 0, "nothing selected in the other audit's statement");
  });

  await check("the stars choose the default audit, and the listing's order holds without them", width, async (pg) => {
    await pg.goto(origin + "/combined-beta/");
    await pg.waitForSelector(FORMAL);
    assert.match(await pg.locator("[data-together]").textContent(), /audit of synthetic\/beta by B\. Author/);
    assert.equal(await statusOf(pg, "P:theorem-1"), "formal.open");
    assert.equal(await sourceOf(pg), "default");
    if (width > 1180) {
      await pg.goto(origin + "/combined-beta/");
      await pg.waitForSelector(".reader-layout > nav.toc li");
      const prose = pg.locator(".reader-layout > nav.toc li", { hasText: "Paragraph 2" });
      assert.equal((await prose.locator(".from").textContent()).trim(), "From synthetic/alpha");
    }
    await pg.goto(origin + "/combined-unranked/");
    await pg.waitForSelector(FORMAL);
    assert.equal((await pg.locator(FORMAL + " option").first().textContent()).trim(), "All audits, listing order");
    assert.doesNotMatch(await pg.locator("[data-together]").textContent(), /most GitHub stars/);
    assert.equal(await statusOf(pg, "P:theorem-1"), "formal.author-reviewed");
  });
}

// #414: each listed audit's semantic summary is under that audit's own line of the panel: per unit,
// the correspondence and evidence basis of its selected readings, its reviews and findings, each
// count in the summary's words and linked to that audit's filtered Overview; another set of
// readings is linked apart. An audit without a summary shows what it showed before, and one the
// site could not show says why.
const VOCAB = JSON.parse(fs.readFileSync(path.resolve(here, "../../engine/python/prooflens/data/semantic.json"), "utf8"));
for (const width of [1300, 390]) {
  await check("each listed audit shows its own semantic summary, each count linked to its Overview", width, async (pg) => {
    await pg.goto(origin + "/summaries/");
    await showPanel(pg);
    const alpha = pg.locator(`.info .card[data-repository="${CA}"]`), beta = pg.locator(`.info .card[data-repository="${CB}"]`);
    await alpha.locator(".semantic").waitFor();
    assert.equal(await pg.locator(".info .semantic").count(), 1, "one summary, on its own audit's line");
    const sum = alpha.locator(".semantic");
    assert.equal(await sum.getAttribute("data-audit"), "https://audit.example/");
    assert.equal(await sum.getAttribute("data-digest"), SUMMARY.digest);
    assert.match(await sum.locator("p").first().textContent(), /Correspondence and evidence basis: the audit's readings, by A\. Auditor\./);
    const block = SUMMARY.papers[SUMMARY_PAPER], set = SUMMARY.selected;
    const units = ["statements", "notation", "proof_steps"].filter((u) => block.inventory[u].records > 0);
    assert.deepEqual(await sum.locator(".unit").evaluateAll((els) => els.map((e) => e.dataset.unit)), units);
    const overview = (q) => "/read/?audit=" + encodeURIComponent("https://audit.example/") + "#/r/r-synthetic/overview?" + new URLSearchParams(q);
    for (const u of units) {
      const row = sum.locator(`.unit[data-unit="${u}"]`);
      assert.match(await row.locator(".head").textContent(), new RegExp(`^${block.inventory[u].records} `));
      for (const [dim, param, table, vocab] of [["coverage", "coverage", block.coverage[set][u], VOCAB.coverage],
                                                ["basis", "basis", block.basis[set][u], VOCAB.basis],
                                                ["review", "review", block.review[u], u === "proof_steps" ? VOCAB.step_review : VOCAB.review],
                                                ["findings", "finding", block.findings[u], VOCAB.findings]]) {
        const want = Object.keys(vocab).filter((k) => table[k] > 0)
          .map((k) => [k, `${vocab[k].label} (${table[k]})`, overview({ set, unit: u, [param]: k })]);
        const got = await row.locator(`[data-dimension="${dim}"] a`).evaluateAll((as) => as.map((a) => [a.dataset.key, a.textContent, a.getAttribute("href")]));
        assert.deepEqual(got, want, `${u} ${dim}`);
      }
    }
    // An open question is shown, distinct from what is not assessed.
    const statements = sum.locator('.unit[data-unit="statements"]');
    assert.equal(await statements.locator('[data-dimension="coverage"] a[data-key="unresolved"]').textContent(), `Unresolved (${block.coverage[set].statements.unresolved})`);
    assert.ok(await statements.locator('[data-dimension="coverage"] a[data-key="not_assessed"]').count());
    // The other set of readings is linked, counted apart.
    const others = SUMMARY.sets.filter((s) => s.id !== set);
    assert.deepEqual(await sum.locator(".others a").evaluateAll((as) => as.map((a) => [a.textContent, a.getAttribute("href")])),
      others.map((s) => [`Reviews by ${s.reviewer.name}`, overview({ set: s.id, unit: "statements" })]));
    assert.match(await sum.locator("details").textContent(), new RegExp(`release r-synthetic, project commit aaaaaaaaaaaa.*digest ${SUMMARY.digest.slice(0, 12)}`, "s"));
    // A count's link opens that audit's Overview on the claims it counts.
    const href = await statements.locator('[data-dimension="coverage"] a[data-key="unresolved"]').getAttribute("href");
    await pg.goto(origin + `/basissem/#/r/${SEM.basissem.release}/overview?` + href.split("?").pop());
    await pg.locator(".coverage .claims li").first().waitFor();
    assert.equal(await pg.locator(".coverage .claims li").count(), block.coverage[set].statements.unresolved);
    await pg.goto(origin + "/summaries/");
    await showPanel(pg);
    await alpha.locator(".semantic").waitFor();
    // An audit the site could not show a summary for says why, with no count; an audit without a
    // summary shows what it showed before.
    const other = alpha.locator('.semantic-state[data-audit="https://audit.example/other/"]');
    assert.equal(await other.getAttribute("data-state"), "unsupported");
    assert.equal((await other.textContent()).trim(), `Semantic summary unsupported: ${UNSUPPORTED}`);
    assert.equal(await beta.locator(".semantic, .semantic-state").count(), 0);
    assert.doesNotMatch(await beta.textContent(), /Semantic summary|\(\d+\)/);
    assert.match(await beta.locator(".audit.here").textContent(), /by B\. Author · commit cccccccccccc/);
    if (process.env.SHOTS) await pg.screenshot({ path: path.join(process.env.SHOTS, `summaries-${width}.png`), fullPage: true });
    const [scroll, client] = await pg.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
    assert.ok(scroll <= client, `the page scrolls sideways (${scroll} > ${client})`);
  });
}

// #861: each listed audit's map, as the site's plain page shows it: its counts linked to the Map
// view and the libraries it builds on linked with them shown; a map the site could not show says
// why; nothing of a map is fetched by the dialog.
await check("each listed audit shows its map: the counts, the Map view, and what it builds on", 1300, async (pg) => {
  const asked = [];
  pg.on("request", (r) => asked.push(r.url()));
  await pg.goto(origin + "/summaries/");
  await showPanel(pg);
  const alpha = pg.locator(`.info .card[data-repository="${CA}"]`), beta = pg.locator(`.info .card[data-repository="${CB}"]`);
  const map = alpha.locator('[data-map="https://audit.example/"]');
  await map.waitFor();
  const view = "/read/?audit=" + encodeURIComponent("https://audit.example/") + "#/r/r-synthetic/map";
  assert.equal(await map.locator("[data-map-view]").textContent(), "Map: 30 declarations, 42 dependencies");
  assert.equal(await map.locator("[data-map-view]").getAttribute("href"), view);
  // What it builds on: ToyBase at the release of its map the site knows, ToyCore by name only.
  const w = map.locator("[data-map-with] a");
  assert.equal(await w.textContent(), "With what it builds on: ToyBase, ToyCore");
  assert.equal(await w.getAttribute("href"), view + "?" + new URLSearchParams({ with: "ToyBase@r-toybase-0001,ToyCore" }));
  assert.equal((await map.locator('[data-neighbour="ToyBase"]').textContent()).trim(),
    "ToyBase: this project was built against commit bbbbbbbbbbbb of https://example.org/toybase.git; it uses 3 declarations of it; its map at release r-toybase-0001.");
  assert.equal((await map.locator('[data-neighbour="ToyCore"]').textContent()).trim(),
    "ToyCore: the revision this project was built against is not recorded; it uses 1 declaration of it.");
  // A map whose outside part failed its check: its counts and link, and why, as text, with no link.
  const other = alpha.locator('[data-map="https://audit.example/other/"]');
  assert.equal(await other.locator("[data-map-view]").textContent(), "Map: 5 declarations, 4 dependencies");
  assert.equal((await other.locator('[data-outside-state="incompatible"]').textContent()).trim(),
    "What it builds on is not shown (incompatible): The outside part names another release than its map <i>r-x</i>.");
  assert.equal(await other.locator("[data-map-with], [data-neighbour]").count(), 0);
  // A map the site could not show: its reason, as text, and no counts or link.
  assert.equal((await alpha.locator('.map-state[data-map-state="unavailable"]').textContent()).trim(), "Map unavailable: The map could not be read (<i>404</i>).");
  assert.equal(await alpha.locator('[data-map="https://audit.example/third/"]').count(), 0);
  assert.equal(await pg.locator(".info b, .info i").count(), 0, "every string as text");
  // An audit without a map shows nothing of one.
  assert.equal(await beta.locator("[data-map], .map-state").count(), 0);
  // Nothing of a map was fetched.
  assert.ok(!asked.some((u) => /atlas/.test(u)), asked.filter((u) => /atlas/.test(u)).join(" "));
});

// The claim's inspections on the toy audit: a definition opens beside the row it was opened from,
// with the claim left where it was; Back closes it and returns to the reference.
const toyClaim = async (pg, id) => {
  await pg.goto(origin + `/toy/#/r/${TOY.release}/read/T/${encodeURIComponent(id)}`);
  await pg.waitForSelector(".claim-view h1");
};
const claimScroll = (pg) => pg.locator(".claim-view").evaluate((e) => e.scrollTop);

// The paper's statement is typeset from its source only when all of it can be; otherwise the
// PDF excerpt is shown, never a partial rendering.
const withExcerpt = async (pg, excerpt) => {
  await pg.route("**/toy/data/claims/*even-add*", async (route) => {
    const response = await route.fetch();
    route.fulfill({ response, json: { ...(await response.json()), excerpt } });
  });
  await toyClaim(pg, "T:thm:even-add");
};
for (const width of [1300, 390]) {
  await check("a statement is typeset whole from its source, with the PDF and source on request", width, async (pg) => {
    await withExcerpt(pg, EXCERPTS.complete);
    const ex = pg.locator(".claim-view .view .paper .excerpt");
    await ex.locator(".katex").first().waitFor();
    assert.equal(await ex.locator(".katex").count(), 3, "both inline formulas and the display");
    const text = (await ex.textContent()).replace(/\s+/g, " ");
    assert.match(text, /Then, as in \[1, Lemma 3\],/, "a citation with its note; the line after a comment is kept");
    assert.match(text, /Proposition 1\.2 applies to \(1\.1\)\./, "references as printed");
    assert.match(await ex.locator(".display .tag").textContent(), /\(1\.1\)/, "the equation's printed number");
    assert.ok(!(await pg.locator(".claim-view .paper .crop").isVisible()), "the PDF excerpt is folded");
    await pg.locator(".claim-view .paper summary", { hasText: "As printed in the PDF" }).click();
    await pg.locator(".claim-view .paper .crop canvas").waitFor();
    await pg.locator(".claim-view .paper summary", { hasText: "LaTeX source" }).click();
    assert.match(await pg.locator(".claim-view .paper .rawsrc pre").textContent(), /% not printed\nThen/);
  });
}
for (const [name, why] of [["katex-refuses", "the reader cannot typeset its mathematics"], ["engine-refuses", "the engine found a command it does not reproduce"]]) {
  await check(`a statement falls back to the PDF whole when ${why}`, 1300, async (pg) => {
    await withExcerpt(pg, EXCERPTS[name]);
    await pg.locator(".claim-view .paper .crop canvas").waitFor();
    assert.ok(await pg.locator(".claim-view .paper .crop").isVisible());
    assert.equal(await pg.locator(".claim-view .paper .excerpt:visible").count(), 0, "no partial rendering");
    assert.equal(await pg.locator(".claim-view .paper summary", { hasText: "As printed in the PDF" }).count(), 0);
  });
}
// A totalisation warning lists the applications it read with their types, and marks them in
// its clause's statement on request.
for (const width of [1300, 390]) {
  await check("a warning shows the type of its operation and marks it in the statement", width, async (pg) => {
    await pg.route("**/toy/data/claims/*prop_pred*", async (route) => {
      const response = await route.fetch();
      const json = await response.json();
      json.findings = json.findings.map((f) => f.subject.endsWith("#0") ? { ...f, occurrences: [
        { operation: f.trigger, type: "Nat", type_head: "Nat", structure: null, state: "applies",
          rule: "truncated subtraction on ℕ: a - b = 0 when a < b", at: ["/1/0/1"],
          subterms: [{ at: "/1/0/1", text: "n - 1", within: { kind: "forall", part: "scope", id: "/", name: "n" } }] },
        { operation: f.trigger, type: "Nat", type_head: "Nat", structure: "group", state: "none", rule: null, at: [] }] }
        : f.dismissed ? { ...f, at: "/1/1/1", dismissed: { ...f.dismissed, form: "statement" } } : f);
      route.fulfill({ response, json });
    });
    await toyClaim(pg, "T:prop:pred");
    await pg.locator(".claim-view .view .chipbtn").click();
    await pg.locator(".claim-view details.warning summary").click();
    const item = pg.locator(".claim-view [data-finding='totalised:T:prop:pred#0:instSubNat']");
    const occ = await item.locator(".occ li").allTextContents();
    assert.deepEqual(occ.map((t) => t.replace(/\s+/g, " ").trim()), [
      "n - 1 under ∀ n, in Nat: truncated subtraction on ℕ: a - b = 0 when a < b",
      "in Nat, a group: no exceptional case in this type"]);
    assert.equal(await pg.locator(".claim-view [data-finding='totalised:T:prop:pred#1:instSubNat'] .show").count(), 0, "nothing to mark");
    // A dismissal of the operation in the whole statement says so.
    assert.match(await pg.locator(".claim-view [data-finding='totalised:T:prop:pred#1:instSubNat'] .dz").textContent(),
      /dismissal of the operation in the whole statement/);
    await item.locator(".show").click();
    const view = pg.locator(".claim-view .view");
    await view.locator(".mk").first().waitFor();
    assert.equal((await view.locator(".mk").allTextContents()).join("").replace(/\s+/g, " "), "n − ℕ 1", "the operation, not the whole statement");
    assert.equal(await view.locator(".block").nth(0).locator(".mk").count() > 0, true, "in the printed clause");
    assert.equal(await view.locator(".block").nth(1).locator(".mk").count(), 0, "not in the corrected one");
    assert.match(await view.locator(".marknote").textContent(), /in Nat/);
    assert.ok(await view.locator(".mk").first().isVisible());
    const box = await view.locator(".mk").first().boundingBox();
    assert.ok(box && box.x >= 0 && box.x + box.width <= width, "on screen");
    await view.locator(".marknote button").click();
    assert.equal(await view.locator(".mk").count(), 0, "cleared");
  });
}
// A warning lists the conditions its rule needs at the application, with what establishes them;
// one whose conditions are all established reads as resolved.
for (const width of [1300, 390]) {
  await check("a warning shows the conditions of its rule and whether the statement supplies them", width, async (pg) => {
    await pg.route("**/toy/data/claims/*prop_pred*", async (route) => {
      const response = await route.fetch();
      const json = await response.json();
      json.findings = json.findings.map((f) => f.subject.endsWith("#0") ? { ...f, resolved: true, at: "/1/0/1", occurrences: [
        { operation: f.trigger, type: "Real", type_head: "Real", structure: "conditionally-complete-lattice", state: "applies",
          rule: "a supremum in ℝ is 0 when the set is unbounded or empty", at: ["/1/0/1"], condition_state: "established",
          conditions: [
            { condition: "bounded-above", state: "established", by: "premise", premise: "hf", statement: "BddAbove (Set.range f)" },
            { condition: "nonempty-index", state: "established", by: "type", statement: "Lean finds Nonempty ℕ" }] }] } : f);
      route.fulfill({ response, json });
    });
    await toyClaim(pg, "T:prop:pred");
    await pg.locator(".claim-view .view .chipbtn").click();
    await pg.locator(".claim-view details.warning summary").click();
    const item = pg.locator(".claim-view [data-finding='totalised:T:prop:pred#0:instSubNat']");
    const conds = await item.locator(".conds li").allTextContents();
    assert.deepEqual(conds.map((t) => t.replace(/\s+/g, " ").trim()), [
      "needs bounded above: established by the premise hf : BddAbove (Set.range f)",
      "needs a nonempty index type: established (Lean finds Nonempty ℕ)"]);
    assert.match(await item.textContent(), /resolved: the statement supplies every condition/);
    const box = await item.locator(".conds li").first().boundingBox();
    assert.ok(box && box.x >= 0 && box.x + box.width <= width, "on screen");
  });
}
// An export without the Lean publishes a warning's application without its type, its conditions
// without the statements that establish them, and a dismissal without its rationale (#559).
await check("a warning from an export without the Lean says what it does not publish", 1300, async (pg) => {
  await pg.route("**/toy/data/claims/*prop_pred*", async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    json.findings = json.findings.map((f) => f.subject.endsWith("#0") ? { ...f, resolved: false, at: "/1/0/1",
      dismissed: { by: "auditor", rationale: "" }, occurrences: [
        { operation: f.trigger, type_head: "Real", structure: "conditionally-complete-lattice", state: "applies",
          rule: "a supremum in ℝ is 0 when the set is unbounded or empty", at: ["/1/0/1"], condition_state: "established",
          conditions: [
            { condition: "bounded-above", state: "established", by: "premise", premise: "hf" },
            { condition: "bounded-above", state: "established", by: "premise", premise: "" },
            { condition: "nonempty-index", state: "established", by: "type" }] }] } : f);
    route.fulfill({ response, json });
  });
  await toyClaim(pg, "T:prop:pred");
  await pg.locator(".claim-view .view .chipbtn").click();
  await pg.locator(".claim-view details.warning summary").click();
  const item = pg.locator(".claim-view [data-finding='totalised:T:prop:pred#0:instSubNat']");
  assert.match(words(await item.locator(".occ > li").first().textContent()),
    /^in a type this audit does not publish, a conditionally complete lattice: a supremum in ℝ/);
  const conds = await item.locator(".conds li").allTextContents();
  assert.deepEqual(conds.map(words), [
    "needs bounded above: established by the premise hf",
    "needs bounded above: established by a premise",
    "needs a nonempty index type: established (by an instance Lean finds on its type)"]);
  assert.equal(words(await item.locator(".dz").textContent()), "dismissed by auditor");
});
await check("a theorem of the toy paper is typeset with its equation number", 1300, async (pg) => {
  await toyClaim(pg, "T:thm:triangle");
  const ex = pg.locator(".claim-view .view .paper .excerpt");
  await ex.locator(".katex").first().waitFor();
  assert.match(await ex.locator(".display .tag").textContent(), /\(1\)/);
});

for (const width of [1300, 390]) {
  await check("a definition opens beside its row, the claim stays; Back returns to the reference as it was", width, async (pg) => {
    await toyClaim(pg, "T:def:even");
    const ref = pg.locator(".claim-view .lean .ref", { hasText: "Toy.IsEven" });
    await ref.scrollIntoViewIfNeeded();
    const panel = await claimScroll(pg);
    await ref.click();
    const insp = pg.locator(".claim-view .inspection");
    await insp.locator(".decl.inspector").waitFor();
    assert.equal(await insp.evaluate((e) => e.closest("[data-row]")?.dataset.row), "Toy.IsEven::top", "under the definition's own row");
    assert.ok(await pg.locator(".claim-view .view h1").isVisible(), "the claim stays");
    assert.ok(await pg.locator(".claim-view .view .paper .excerpt").isVisible(), "the paper's passage stays");
    assert.equal(await pg.locator(".claim-view .defn.readable[data-decl='Toy.triangle']").isVisible(), true, "the other definition stays");
    assert.match(await insp.locator(".crumbs").textContent(), /Back.*IsEven/s);
    assert.equal(await insp.locator(".crumbs .back").evaluate((e) => e === document.activeElement), true, "focus moves to the inspection");
    await insp.locator(".crumbs .back").click();
    await insp.waitFor({ state: "detached" });
    assert.equal(await pg.locator(".claim-view .defn.exact:visible").count(), 2, "both exact definitions remain in the claim comparison");
    assert.equal(await claimScroll(pg), panel, "the claim's scroll position comes back");
    assert.equal(await ref.evaluate((e) => e === document.activeElement), true, "focus returns to the reference");
  });

  await check("a definition claim shows each definition as it is written, beside the paper", width, async (pg) => {
    await toyClaim(pg, "T:def:even");
    const view = pg.locator(".claim-view .view");
    const even = view.locator(".lean .defn.readable[data-decl='Toy.IsEven']");
    const tri = view.locator(".lean .defn.readable[data-decl='Toy.triangle']");
    await tri.locator(".eq").first().waitFor();
    assert.ok(await view.locator(".paper").textContent().then((t) => /triangular number/.test(t)), "the paper passage is beside them");
    // Evenness by its body, with its parameter and the witness's type.
    assert.match(await even.locator(".head").textContent(), /Toy\.IsEven\s*\(n : Nat\)\s*:\s*Prop/);
    assert.equal((await even.locator(".body").textContent()).trim(), "∃ (k : Nat), n = 2 * k");
    // The triangular numbers by their two equations, as Lean states them; the compiled
    // recursion is folded away.
    const eqs = await tri.locator(".eq").allTextContents();
    assert.equal(eqs.length, 2);
    assert.match(eqs[0], /Toy\.triangle 0 = 0/);
    assert.match(eqs[1], /for\s*\(n : Nat\):\s*Toy\.triangle n\.succ = Toy\.triangle n \+ \(n \+ 1\)/);
    const exact = view.locator(".exact-pane .defn.exact[data-decl='Toy.triangle']");
    assert.match(await exact.locator(".src").textContent(), /\| n \+ 1 => triangle n \+ \(n \+ 1\)/);
    assert.deepEqual(await exact.locator(".thm .tn").allTextContents(), ["Toy.triangle.eq_1", "Toy.triangle.eq_2"]);
    assert.equal(await exact.locator("details.compiled").getAttribute("open"), null, "the compiled value is a secondary view");
    assert.match(await exact.locator("details.compiled").textContent(), /Nat\.brecOn/);
    assert.ok(!(await view.locator(".lean .defn.readable").allTextContents()).join(" ").includes("brecOn"), "no compiled recursion in the readable Lean");
    // A sub-term selected in the readable body is the same sub-term of the exact value.
    await even.locator(".body .p", { hasText: "2" }).first().click();
    const lit = view.locator(".exact-pane .defn.exact[data-decl='Toy.IsEven'] .in");
    assert.equal((await lit.allTextContents()).join(""), "2 * k");
    // Selecting in an equation selects the same sub-term of its theorem.
    await tri.locator(".eq").nth(1).locator(".body .p", { hasText: "1" }).last().click();
    const mine = (await tri.locator(".eq").nth(1).locator(".in").allTextContents()).join("");
    assert.match(mine, /^\(?n \+ 1\)?$/);
    assert.equal((await exact.locator(".thm[data-eq='Toy.triangle.eq_2'] .in").allTextContents()).join(""), mine);
  });

  await check("the main view is the paper and the Lean, with the assumptions shown", width, async (pg) => {
    await toyClaim(pg, "T:thm:even-add");
    const view = pg.locator(".claim-view .view");
    await view.locator(".lean .ribbon").waitFor();
    assert.deepEqual(await view.locator(".cmp .grid > section > h2").allTextContents(), ["Paper", "Lean"]);
    assert.equal(await view.locator(".lean .exact-pane .exact pre").count(), 1, "the complete exact statement follows the rows");
    assert.equal(await view.locator(".lean .ribbon > li").count(), 3, "a short statement is shown in full, a and b in one row");
    assert.equal(await view.locator(".chipbtn [data-status]").getAttribute("data-status"), "formal.accepted", "the engine status is preserved");
    const text = await view.textContent();
    for (const gone of ["not accepted", "Comparator", "a.referee", "pl-fp-v1", "Toy.Defs", "its meaning reviewed"])
      assert.ok(!text.includes(gone), `"${gone}" is not in the main view`);
    // #74: the review's `Correspondence:` field above the proposition's rows, up to its verdict.
    assert.equal(words(await view.locator(".lean [data-review-field='Toy.PaperSpec.thm_even_add']").textContent()),
      "Correspondence · from a review of Toy.PaperSpec.thm_even_add, by a human reviewer both quantifiers, both hypotheses and the conclusion appear as printed. The witness `thm_even_add_hypotheses` meets the hypotheses at `a = 2`, `b = 4`, which are nonzero.");
    // A statement whose prefix chooses a value is shown in order.
    await toyClaim(pg, "T:thm:bound");
    const bound = pg.locator(".claim-view .view .lean .block").first();
    await bound.locator(".ribbon").waitFor();
    assert.match(await bound.locator(".ribbon li").first().textContent(), /there is/i);
  });

  await check("the status opens the audit details, where an accepted claim's missing replay is a further check", width, async (pg) => {
    await toyClaim(pg, "T:thm:even-add");
    await pg.locator(".claim-view .chipbtn").click();
    const details = pg.locator(".claim-view .details");
    await details.waitFor();
    const text = await details.textContent();
    assert.match(text, /Checks and evidence/);
    assert.match(text, /Independent replay: not recorded/);
    assert.ok(!/not accepted/i.test(text), "no 'not accepted' heading on an accepted claim");
    await pg.locator(".claim-view .crumbs .back").click();
    await pg.waitForSelector(".claim-view .view h1");
  });

  await check("the audit details list the unreviewed declarations only a witness uses, and a definition's candidates", width, async (pg) => {
    const W = "Toy.Acceptance.thm_even_add_hypotheses";
    const patch = (glob, extra) => pg.route(glob, async (route) => {
      const response = await route.fetch();
      const rec = await response.json();
      rec.clauses[0] = { ...rec.clauses[0], ...extra };
      route.fulfill({ response, json: rec });
    });
    await patch("**/toy/data/claims/*even-add*", { witness_defs: [{ name: "Toy.triangle", witnesses: [W], state: "pending" }] });
    await patch("**/toy/data/claims/*def_even*", { witness_candidates: [{ name: "Toy.triangle", uses: ["Toy.IsEven"], witnesses: [W] }] });
    await toyClaim(pg, "T:thm:even-add");
    await pg.locator(".claim-view .chipbtn").click();
    const list = pg.locator(".claim-view .details .witness-defs");
    await list.waitFor();
    assert.match(await list.textContent(), /Toy\.triangle\s*— no review/);
    await list.locator("button.ref").click();
    await pg.waitForSelector(".claim-view .decl.inspector");
    await toyClaim(pg, "T:def:even");
    await pg.locator(".claim-view .chipbtn").click();
    const cands = pg.locator(".claim-view .details .witness-candidates");
    await cands.waitFor();
    assert.match(await cands.textContent(), /Toy\.triangle\s*— uses Toy\.IsEven; used by Toy\.Acceptance\.thm_even_add_hypotheses/);
  });

  // #179: a full assessment's claim lists the Lean's references to the paper's numbers that
  // disagree with the paper; one that agrees is not listed.
  await check("a full-assessment claim lists the stale paper numbers in its Lean", width, async (pg) => {
    const src = { declaration: "Toy.PaperSpec.thm_bound", module: "Toy.PaperSpec", file: "Toy/PaperSpec.lean", line: 25, where: "docstring" };
    await pg.route("**/toy/data/claims/T_thm_bound-*", async (route) => {
      const response = await route.fetch();
      const rec = await response.json();
      rec.references = [
        { id: "ref:000000000001", reference: "Theorem 2.4", status: "other-kind", source: src,
          message: "the docstring of Toy.PaperSpec.thm_bound (Toy/PaperSpec.lean:25) cites Theorem 2.4: the paper's 2.4 is Remark 2.4, not a theorem" },
        { id: "ref:000000000002", reference: "Theorem 2.5", status: "exact", source: src, message: "an exact reference" }];
      route.fulfill({ response, json: rec });
    });
    await toyClaim(pg, "T:thm:bound");
    const h = pg.locator(".claim-view h3", { hasText: "Paper numbers in the Lean" });
    await h.waitFor();
    const items = await h.locator("xpath=following-sibling::ul[1]/li").allTextContents();
    assert.deepEqual(items, ["the docstring of Toy.PaperSpec.thm_bound (Toy/PaperSpec.lean:25) cites Theorem 2.4: the paper's 2.4 is Remark 2.4, not a theorem"]);
  });

  // #348: a docstring that repeats a stale number gives two references, and the claim lists
  // both, also from data whose two references share an id (as an earlier engine wrote them).
  await check("a stale number repeated in one docstring is listed twice", width, async (pg) => {
    const src = { declaration: "Toy.PaperSpec.thm_bound", module: "Toy.PaperSpec", file: "Toy/PaperSpec.lean", line: 25, where: "docstring" };
    const message = "the docstring of Toy.PaperSpec.thm_bound (Toy/PaperSpec.lean:25) cites Lemma 7.7: this version of the paper has no statement numbered 7.7";
    await pg.route("**/toy/data/claims/T_thm_bound-*", async (route) => {
      const response = await route.fetch();
      const rec = await response.json();
      rec.references = [0, 21].map((at) => ({ id: "ref:000000000003", reference: "Lemma 7.7", status: "absent", source: src, at, message }));
      route.fulfill({ response, json: rec });
    });
    await toyClaim(pg, "T:thm:bound");
    const h = pg.locator(".claim-view h3", { hasText: "Paper numbers in the Lean" });
    await h.waitFor();
    assert.deepEqual(await h.locator("xpath=following-sibling::ul[1]/li").allTextContents(), [message, message]);
  });

  await check("a definition opens beside its paper definition; reviews and provenance are under Details", width, async (pg) => {
    await toyClaim(pg, "T:thm:even-add");
    await pg.locator(".claim-view .lean .r", { hasText: "IsEven" }).first().click();
    const insp = pg.locator(".claim-view .decl.inspector");
    await insp.waitFor();
    await pg.locator(".claim-view h2", { hasText: "Paper · Definition 1.1" }).waitFor();
    const def = pg.locator(".claim-view .inspection .paper-def", { has: pg.locator("h2", { hasText: "Paper · Definition 1.1" }) });
    await def.locator(".excerpt .katex").first().waitFor();
    assert.match(await def.locator(".excerpt").textContent(), /triangular number/, "the paper's definition, typeset from its source");
    const extra = insp.locator("details.extra");
    assert.equal(await extra.getAttribute("open"), null, "Details is folded");
    assert.ok(!(await insp.locator(":scope > :not(details)").allTextContents()).join(" ").includes("a.referee"));
    await extra.locator("summary").click();
    assert.match(await extra.textContent(), /a\.referee/);
  });

  await check("a definition only a correction uses says the formalisation introduced it", width, async (pg) => {
    await pg.goto(origin + `/toyintro/#/r/${TOY.release}/read/T/${encodeURIComponent("T:thm:even-add")}`);
    await pg.waitForSelector(".claim-view h1");
    await pg.locator(".claim-view .lean .r", { hasText: "IsEven" }).first().click();
    const insp = pg.locator(".claim-view .decl.inspector");
    await insp.waitFor();
    await insp.locator("details.extra summary").click();
    const note = insp.locator(".introduced");
    await note.waitFor();
    assert.equal((await note.textContent()).replace(/\s+/g, " ").trim(),
      "Introduced by the formalisation: only clause 2 of T:prop:pred, which corrects clause 1, uses it. A review of it can say it is what the correction needs, never that the paper printed it.");
  });

  await check("the menu holds the occasional actions", width, async (pg) => {
    await toyClaim(pg, "T:thm:even-add");
    await pg.locator(".claim-view button[aria-label='More']").click();
    const items = await pg.locator(".claim-view .menu > a, .claim-view .menu > button").allTextContents();
    assert.ok(items.includes("Open as a page") && items.some((i) => /Copy (link|reference)/.test(i)));
    const reports = pg.locator(".claim-view .menu a", { hasText: "View existing reports" });
    assert.match(await reports.getAttribute("href"), /^https:\/\/github\.com\/cgarryZA\/MachineChecked\/issues\?q=.*T%3Athm%3Aeven-add/);
  });
}

for (const width of [1300, 390]) {
    await check("a linked symbol of the paper and its Lean variable highlight each other", width, async (pg) => {
    await toyClaim(pg, "T:thm:even-add");
    const tex = pg.locator(".claim-view .view .paper .tex");
    await tex.locator("[data-sym]").first().waitFor();
    assert.equal(await tex.locator("[data-sym]").count(), 4, "a and b, twice each, in the mathematics only");
    await tex.locator("[data-sym]").first().hover();
    const lean = pg.locator(".claim-view .view .lean");
    assert.ok(await lean.locator(".var.hl[data-var='0']").count() > 0, "a is highlighted in the Lean");
    assert.equal(await lean.locator(".v.hl").textContent(), "a");
    assert.match(await pg.locator(".claim-view .view .linkby").textContent(), /Symbol correspondence by human:A-Referee/);
    await pg.mouse.move(0, 0);
    await lean.locator(".concl .var[data-var='1']").first().hover();
    assert.equal(await tex.locator("[data-sym].hl").count(), 2, "both b in the paper");
  });
}

for (const width of [1300, 390]) {
  await check("a link to one occurrence of a variable lights that occurrence only", width, async (pg) => {
    // The probe gives each occurrence of a variable its own identity (`at`) beside the variable's
    // number (#73); a link may name one occurrence.
    await pg.route("**/toy/data/claims/*even-add*", async (route) => {
      const response = await route.fetch();
      const rec = await response.json();
      const cl = rec.clauses.find((c) => c.spec === "Toy.PaperSpec.thm_even_add");
      // An identity no sub-term of the data has: the occurrence's own.
      const at = "/occurrence-of-b";
      cl.statement.conclusion.segments = cl.statement.conclusion.segments.map((x) => x.var === 1 ? { ...x, at } : x);
      const relabel = (m) => { if (m && typeof m === "object") { if (m.k === "var" && m.var === 1) m.id = at; Object.values(m).forEach(relabel); } };
      relabel(cl.statement.conclusion.math);
      rec.symbols = [{ symbol: { tex: "b", occurrence: "all" }, lean: { decl: cl.spec, at }, by: "human:A-Referee", stale: false }];
      route.fulfill({ response, json: rec });
    });
    await toyClaim(pg, "T:thm:even-add");
    const tex = pg.locator(".claim-view .view .paper .tex");
    await tex.locator("[data-sym]").first().waitFor();
    await tex.locator("[data-sym]").first().hover();
    const lean = pg.locator(".claim-view .view .lean");
    assert.deepEqual(await lean.locator(".in").allTextContents(), ["b"], "the conclusion's b, not the binder");
    assert.equal(await lean.locator(".var.hl").count(), 0, "a link to an occurrence is not a link to the variable");
  });

await check("in the local reader a symbol is linked by choosing it and clicking its variable", width, async (pg) => {
    await pg.goto(origin + `/toyedit/#/r/${TOY.release}/read/T/${encodeURIComponent("T:thm:even-add")}`);
    await pg.waitForSelector(".claim-view .view h1");
    const mk = pg.locator(".claim-view .mklink");
    await mk.locator("summary").click();
    const chips = await mk.locator(".chip").evaluateAll((cs) => cs.map((c) => c.dataset.tex));
    assert.ok(chips.includes("a") && chips.includes("b"), chips.join(","));
    await mk.locator(".chip[data-tex='a']").click();
    await pg.locator(".claim-view .view .lean .ribbon .v", { hasText: /^a$/ }).click();
    await mk.locator("input.who").fill("Test Referee");
    assert.match(await mk.textContent(), /to the variable a of Toy\.PaperSpec\.thm_even_add/);
    // Saving posts the link, then reloads the page.
    const sent = posted.length, reloaded = pg.waitForEvent("load").then(() => true, () => false);
    await mk.locator("button", { hasText: "Save link" }).click();
    assert.ok(await until(() => posted.length > sent), "the link is posted");
    assert.ok(await reloaded, "the page reloads after saving");
    // The variable is sent by its number: two variables can share a name (#73).
    assert.deepEqual(posted.at(-1), { action: "add", claim: "T:thm:even-add", tex: "a",
      decl: "Toy.PaperSpec.thm_even_add", var: "0", by: "human:Test-Referee" });
    // A published audit offers no such control.
    await toyClaim(pg, "T:thm:even-add");
    assert.equal(await pg.locator(".claim-view .mklink").count(), 0);
  });

  await check("a link that takes some occurrences of a symbol marks only those", width, async (pg) => {
    // Two objects printed with one symbol are linked apart, each naming its occurrences (#99).
    await pg.route("**/toy/data/claims/*even-add*", async (route) => {
      const response = await route.fetch();
      const rec = await response.json();
      const spec = "Toy.PaperSpec.thm_even_add";
      rec.symbols = [
        { symbol: { tex: "a", occurrence: [2], of: 2, object: "a in the sum" }, lean: { decl: spec, var: 0 }, by: "human:A-Referee", stale: false },
        { symbol: { tex: "b", occurrence: "all" }, lean: { decl: spec, var: 1 }, by: "human:A-Referee", stale: false }];
      route.fulfill({ response, json: rec });
    });
    await toyClaim(pg, "T:thm:even-add");
    const tex = pg.locator(".claim-view .view .paper .tex");
    await tex.locator("[data-sym]").first().waitFor();
    assert.deepEqual(await tex.locator("[data-sym]").allTextContents(), ["b", "a", "b"], "the a of the sum only");
    await tex.locator("[data-sym]", { hasText: "a" }).hover();
    assert.match(await pg.locator(".claim-view .view .linkby").textContent(), /Symbol correspondence by human:A-Referee for a in the sum\./);
  });

  await check("in the local reader a definition's symbol is linked at the occurrences chosen", width, async (pg) => {
    await pg.goto(origin + `/toyedit/#/r/${TOY.release}/read/T/${encodeURIComponent("T:def:even")}`);
    await pg.waitForSelector(".claim-view .view h1");
    const mk = pg.locator(".claim-view .mklink");
    await mk.locator("summary").click();
    await mk.locator(".chip[data-tex='n']").click();
    assert.match(await mk.locator(".occ").textContent(), /It occurs 5 times/);
    await mk.locator("[data-occ='1']").check();
    await mk.locator("[data-occ='2']").check();
    // A claim that only defines: a sub-term of the definition's body is the link's Lean side.
    const even = pg.locator(".claim-view .view .lean .defn.readable[data-decl='Toy.IsEven']");
    await even.locator(".body .p", { hasText: "2" }).first().click();
    await mk.locator("input.who").fill("Test Referee");
    const save = mk.locator("button", { hasText: "Save link" });
    assert.ok(await save.isDisabled(), "occurrences linked apart are one object, which the link names");
    await mk.getByRole("textbox", { name: "The object of the paper" }).fill("n, the number defined");
    const sent = posted.length, reloaded = pg.waitForEvent("load").then(() => true, () => false);
    await save.click();
    assert.ok(await until(() => posted.length > sent), "the link is posted");
    assert.ok(await reloaded, "the page reloads after saving");
    const at = posted.at(-1).at;
    assert.ok(typeof at === "string" && at.startsWith("/"), "a sub-term, by its identity: " + at);
    assert.deepEqual(posted.at(-1), { action: "add", claim: "T:def:even", tex: "n", decl: "Toy.IsEven", at,
      by: "human:Test-Referee", occurrences: [1, 2], object: "n, the number defined" });
  });

  await check("a link that no longer holds says why, and is not drawn", width, async (pg) => {
    await pg.route("**/toyedit/data/claims/*even-add*", async (route) => {
      const response = await route.fetch();
      const rec = await response.json();
      rec.symbols = [{ symbol: { tex: "b" }, lean: { decl: "Toy.PaperSpec.thm_even_add", term: 3, in: "c" }, by: "human:Old",
                       stale: true, stale_because: ["positional"] }];
      route.fulfill({ response, json: rec });
    });
    await pg.goto(origin + `/toyedit/#/r/${TOY.release}/read/T/${encodeURIComponent("T:thm:even-add")}`);
    await pg.waitForSelector(".claim-view .view h1");
    const mk = pg.locator(".claim-view .mklink");
    await mk.locator("summary").click();
    const old = mk.locator("[data-link='b']");
    assert.match((await old.textContent()).replace(/\s+/g, " "), /\(stale\).*Not shown: it names its Lean object by place and number in an earlier display\. Link it again, or remove it\./);
    assert.equal(await pg.locator(".claim-view .view .paper .tex [data-sym]").count(), 0, "a stale link is not drawn");
  });

  await check("a linked definition keeps its parameters in order, and a recursive one shows its equations", width, async (pg) => {
    await pg.goto(origin + `/structure/#/r/${SHAPE.release}/read/P/${encodeURIComponent("P:def:multiple")}`);
    const lean = pg.locator(".claim-view .view section.lean");
    const mult = lean.locator(".defn.readable[data-decl='Shape.MultipleAbove']");
    await mult.waitFor();
    assert.match(await mult.locator(".head").textContent(), /\(b : Nat\)\s*\{m : Nat\}\s*\(n : Nat\)\s*:\s*Prop/);
    assert.equal((await mult.locator(".body").textContent()).trim(), "∃ (q : Nat), b ≤ q ∧ n = m * q");
    const fib = lean.locator(".defn.readable[data-decl='Shape.fib'] .eq");
    assert.equal(await fib.count(), 3);
    assert.match(await fib.nth(0).textContent(), /Shape\.fib 0 = 0/);
    const exact = pg.locator(".claim-view .view .exact-pane .defn.exact[data-decl='Shape.fib']");
    assert.equal(await exact.locator(".thm").count(), 3);
    assert.match(await exact.locator(".src").textContent(), /\| n \+ 2 => fib n \+ fib \(n \+ 1\)/);
  });

  await check("properties carried by a type stay with their object: given, assumed or produced", width, async (pg) => {
    const open = async (id) => {
      await pg.goto(origin + `/structure/#/r/${SHAPE.release}/read/P/${encodeURIComponent(id)}`);
      const st = pg.locator(".claim-view .view :not(.suggestion) > .stmt");
      await st.waitFor();
      return st;
    };
    // A supplied solution: its proof fields are in its type, one inherited from its parent; the
    // extra assumption is a row of its own.
    let st = await open("P:thm:supplied");
    const given = st.locator(".ribbon .carried.given");
    assert.equal(await given.count(), 1);
    const start = given.locator(".prop[data-field='start']");
    assert.match(await start.textContent(), /included in its type\s*s\.path\(0\) = d.*field start of Solution, from Base/s);
    assert.match(await given.locator(".prop[data-field='le_bound']").textContent(), /for every n ∈ ℕ, s\.path\(n\) ≤ s\.bound/);
    assert.match(await given.locator(".data").textContent(), /s\.path : ℕ → ℕ, s\.bound : ℕ/);
    // The extra assumption is about s alone, so it is shown under s, as a condition of its own.
    assert.match(await st.locator(".ribbon .line.sub").textContent(), /assume\s*s\.bound ≤ 5/);
    assert.equal(await st.locator(".ribbon .subc .carried").count(), 0, "an assumption is not a property of a type");
    // The assumed existence keeps its solution inside the assumption; the result's own solution
    // is produced.
    st = await open("P:thm:assumed");
    const inner = st.locator(".ribbon li.hypothesis .inner");
    assert.equal(await inner.count(), 1);
    assert.match(await inner.textContent(), /Inside this assumption:\s*for every\s*d.*if\s*Admissible\(d\)\s*then\s*there is\s*s/s);
    assert.equal(await inner.locator(".carried.inside .prop").count(), 2);
    assert.equal(await st.locator(".ribbon > li.exists .carried.produced").count(), 1);
    // An established solution is produced under the condition on d.
    st = await open("P:thm:produced");
    assert.deepEqual(await st.locator(".ribbon > li").evaluateAll((ls) => ls.map((l) => l.className.split(" ").find((c) => ["forall", "hypothesis", "exists"].includes(c)))), ["forall", "exists"]);
    assert.match(await st.locator(".ribbon > li.forall .line.sub").textContent(), /assume\s*Admissible\(d\)/);
    assert.match(await st.locator(".carried.produced .basis").textContent(), /Producing this object establishes/);
    // A subtype's predicate is in its type; a class instance stays an input with its law.
    st = await open("P:thm:positive");
    assert.match(await st.locator(".carried.given .prop[data-field='property']").textContent(), /0 < p\.val/);
    st = await open("P:thm:single");
    assert.match(await st.locator(".carried.given .prop[data-field='uniq']").textContent(), /for every a : T, a = default.*field uniq of Single/s);
    assert.match(await st.locator(".concl").textContent(), /Subsingleton\(T\)/);
    // A supplied measure space carries its laws; that it is a probability space is an assumption
    // stating what its field says.
    st = await open("P:thm:probability");
    assert.match(await st.locator(".carried.given .prop[data-field='measure_empty']").textContent(), /field measure_empty of MeasureData/);
    assert.match(await st.locator(".carried.states .prop[data-field='measure_univ']").textContent(), /assumed here.*= 1/s);
    assert.equal(await st.locator(".carried.produced").count(), 0);
    // Inside a negation the solution is not produced: its properties stay local to that claim.
    st = await open("P:thm:none-large");
    assert.equal(await st.locator(".carried.produced").count(), 0, "a negated existence produces nothing");
    assert.match(await st.locator(".concl .carried.local .basis").textContent(), /within the clause that contains it/);
    // A sub-term of a property can be selected, and the exact Lean selects the same one.
    await open("P:thm:supplied");
    await pg.locator(".claim-view .view .carried .prop[data-field='start'] .m.pick > .o").first().click();
    assert.ok(await pg.locator(".claim-view .view .carried .prop[data-field='start'] .in").count() > 0);
    const exactField = pg.locator(".exact-pane .carried .field[data-field='start']");
    assert.match(await exactField.textContent(), /s\.start : s\.path 0 = d/);
    assert.match(await exactField.locator(".origin").textContent(), /Shape\.Base\.start/);
    assert.ok(await exactField.locator(".in").count() > 0, "the exact view selects the same sub-term");
  });

  await check("a structure shows the fields it adds to its parent, and a construction what its value carries", width, async (pg) => {
    const open = async (id) => {
      await pg.goto(origin + `/structure/#/r/${SHAPE.release}/read/P/${encodeURIComponent(id)}`);
      await pg.locator(".claim-view .view section.lean .defn").first().waitFor();
      return pg.locator(".claim-view .view section.lean");
    };
    // The concrete structure extends the abstract one: its inherited fields are listed under
    // the parent, and what it adds apart, each stated of an object `self`.
    let lean = await open("P:def:profile");
    const con = lean.locator(".defn.readable[data-decl='Shape.Concrete'] .made");
    await con.waitFor();
    const names = (loc) => loc.evaluateAll((ls) => ls.map((l) => l.dataset.field));
    assert.match(await con.locator(".lbl").first().textContent(), /inherited from\s*Profile/i);
    assert.deepEqual(await names(con.locator(".fields:not(.added) .field")), ["f", "C", "bound"]);
    assert.deepEqual(await names(con.locator(".fields.added .field")), ["N", "support", "p", "periodic"]);
    assert.match(await con.locator(".field[data-field='support']").textContent(), /support\s*:\s*∀ \(n : Nat\), self\.N ≤ n → self\.f n = 0/);
    assert.match(await con.locator(".field[data-field='N']").textContent(), /data/);
    const prof = lean.locator(".defn.readable[data-decl='Shape.Profile'] .made");
    assert.deepEqual(await names(prof.locator(".field")), ["f", "C", "bound"]);
    assert.equal(await prof.locator(".fields.added").count(), 0, "a structure without a parent adds to none");
    const exact = pg.locator(".claim-view .view .exact-pane .defn.exact[data-decl='Shape.Concrete']");
    assert.match(await exact.locator(".thm[data-field='support']").textContent(), /Shape\.Concrete\.support.*self\.N ≤ n/s);
    // A construction's value carries the fields its definition establishes; a helper that
    // accepts the structure has them in its input's type, apart from its hypothesis.
    lean = await open("P:thm:build");
    const val = lean.locator(".defn.readable[data-decl='Shape.build'] .made.value");
    await val.waitFor();
    assert.match(await val.textContent(), /Established by this definition/);
    assert.match(await val.locator(".field[data-field='support']").textContent(), /\(Shape\.build N\)\.N ≤ n → \(Shape\.build N\)\.f n = 0/);
    assert.equal(await val.locator(".field[data-field='N']").count(), 0, "data is not a property");
    await pg.goto(origin + `/structure/#/r/${SHAPE.release}/read/P/${encodeURIComponent("P:thm:vanishes")}`);
    const st = pg.locator(".claim-view .view :not(.suggestion) > .stmt");
    await st.waitFor();
    assert.match(await st.locator(".carried.given .prop[data-field='support']").textContent(), /c\.N ≤ n ⟹ c\.f\(n\) = 0.*field support of Concrete/s);
    assert.match(await st.locator(".ribbon > li.hypothesis").textContent(), /assume\s*c\.N ≤ n/);
  });

  await check("a definition expands at the arguments of each application, beside the statement", width, async (pg) => {
    // An expansion is fetched from its own file, not with the claim. The readable statement
    // shows what each definition it applies says at its arguments (#70), so the rows read the
    // expansions of their applications.
    const fetched = [];
    pg.on("request", (r) => { if (r.url().includes("/data/expansions/")) fetched.push(r.url()); });
    await pg.goto(origin + `/structure/#/r/${SHAPE.release}/read/P/${encodeURIComponent("P:thm:jet")}`);
    const st = pg.locator(".claim-view .view :not(.suggestion) > .stmt").first();
    await st.locator(".ribbon").waitFor();
    const defined = st.locator(".def[data-definition='Shape.JetBound']");
    await defined.first().locator(".m").first().waitFor();
    assert.deepEqual((await defined.allTextContents()).map((t) => t.replace(/\s+/g, " ").trim()).map((t) => t.match(/j ≤ n \+ \d/)?.[0]),
      ["j ≤ n + 5", "j ≤ n + 4"], "each application's definition at its own arguments");
    assert.equal(new Set(fetched).size, 2, "each application's expansion, once");
    // The assumption at order n + 5 and the conclusion at n + 4 are different applications.
    const chips = st.locator("button.xb");
    assert.equal(await chips.count(), 2);
    await chips.nth(0).click();
    let xp = st.locator(".inspect .xp");
    await xp.waitFor();
    assert.match(await xp.locator(".occ").textContent(), /Shape\.JetBound f S \(n \+ 5\) C/);
    assert.match((await xp.locator(".args").textContent()).replace(/\s+/g, " "), /k := n \+ 5/);
    assert.match(await xp.locator(".body").textContent(), /∀ \(j : Nat\), j ≤ n \+ 5 → ∀ \(x : Nat\), S x → f j x ≤ C/);
    assert.equal(new Set(fetched).size, 2, "opening an expansion fetches nothing more");
    assert.equal(await st.locator(".ribbon .in").count() > 0, true, "the application stays visible and selected");
    await chips.nth(1).click();
    xp = st.locator(".inspect .xp");
    assert.match(await xp.locator(".body").textContent(), /j ≤ n \+ 4/);
    assert.doesNotMatch(await xp.locator(".body").textContent(), /n \+ 5/);

    // A partial application keeps the parameter it still needs; the definition it is passed to
    // expands with it applied, and that application expands in turn.
    await pg.goto(origin + `/structure/#/r/${SHAPE.release}/read/P/${encodeURIComponent("P:thm:below")}`);
    const every = pg.locator(".claim-view .view :not(.suggestion) > .stmt").filter({ hasText: "Every(AllBelow(7), vs)" }).first();
    await every.locator(".ribbon").waitFor();
    await every.locator("button.xb", { hasText: /^Shape\.AllBelow 7$/ }).click();
    xp = every.locator(".inspect .xp").first();
    assert.match((await xp.locator(".line").textContent()).replace(/\s+/g, " "), /still to supply \(v : Fin 2 → Nat\): ∀ \(i : Fin 2\), v i ≤ 7/);
    assert.match((await xp.locator(".args").textContent()).replace(/\s+/g, " "), /α := Nat \(implicit\) ?instance := instLENat ?bound := 7 ?n := 2 \(implicit\)/);
    await every.locator("button.xb", { hasText: /^Shape\.Every/ }).first().click();
    xp = every.locator(".inspect .xp").first();
    await xp.locator("button.xb").click();
    assert.match(await xp.locator(".xp .body").textContent(), /∀ \(i : Fin 2\), v i ≤ 7/);
    // A bound variable of the definition is renamed apart from the statement's own i.
    const below = pg.locator(".claim-view .view :not(.suggestion) > .stmt").filter({ hasText: "AllBelow(i, v)" }).first();
    await below.locator("button.xb").first().click();
    assert.match(await below.locator(".inspect .xp .body").textContent(), /∀ \(i_1 : Fin 3\), v i_1 ≤ i$/);

    // A definition by equations shows the equation that applies, specialised, with its case
    // condition and its theorem's name.
    await pg.goto(origin + `/structure/#/r/${SHAPE.release}/read/P/${encodeURIComponent("P:thm:steps")}`);
    const steps = pg.locator(".claim-view .view :not(.suggestion) > .stmt").filter({ hasText: "steps(k + 3)" }).first();
    await steps.locator(".concl").waitFor();
    await steps.locator("button.xb").click();
    xp = steps.locator(".inspect .xp");
    assert.match((await xp.locator(".eq").textContent()).replace(/\s+/g, " "), /Shape\.steps \(k \+ 3\) = if h : k \+ 3 = 0 then 0 else Shape\.steps \(k \+ 3 - 1\) \+ 1 expand Shape\.steps \(k \+ 3 - 1\) Shape\.steps\.eq_1/);
    const pick = pg.locator(".claim-view .view :not(.suggestion) > .stmt").filter({ hasText: "pick(k + 1, 0)" }).first();
    await pick.locator("button.xb").click();
    xp = pick.locator(".inspect .xp");
    assert.match((await xp.locator(".eq").textContent()).replace(/\s+/g, " "), /provided \(x_3 : k \+ 1 = 0 → False\): Shape\.pick \(k \+ 1\) 0 = 1 Shape\.pick\.eq_2/);
    assert.match(await xp.textContent(), /Not applying here: Shape\.pick\.eq_1, Shape\.pick\.eq_3/);
    assert.match((await xp.locator(".args").textContent()).replace(/\s+/g, " "), /argument 1 := k \+ 1/);
    if (width === 1300) await pg.screenshot({ path: process.env.SHOT_DIR ? path.join(process.env.SHOT_DIR, "expansion.png") : path.join(os.tmpdir(), "mc-expansion.png") });
  });

  await check("a private definition is shown by the name its author wrote", width, async (pg) => {
    await pg.goto(origin + `/private/#/r/${SHAPE.release}/read/P/${encodeURIComponent("P:thm:steps")}`);
    const pick = pg.locator(".claim-view .view :not(.suggestion) > .stmt").filter({ hasText: "pick(k + 1, 0)" }).first();
    await pick.locator(".concl").waitFor();
    await pick.locator("button.xb").click();
    const xp = pick.locator(".inspect .xp");
    assert.equal((await xp.locator(".head .nm").textContent()).trim(), "Shape.pick");
    assert.match((await xp.locator(".eq").textContent()).replace(/\s+/g, " "), /Shape\.pick \(k \+ 1\) 0 = 1 Shape\.pick\.eq_2/);
    assert.match(await xp.textContent(), /Not applying here: Shape\.pick\.eq_1, Shape\.pick\.eq_3/);
    assert.doesNotMatch(await xp.textContent(), /_private/);
    // Its declaration, opened from the statement: the heading is the written name, the stored
    // one is its title.
    await pick.locator(".concl .r", { hasText: /^pick$/ }).first().click();
    const head = pg.locator(".claim-view .decl.inspector .ihead code").first();
    await head.waitFor();
    assert.equal((await head.textContent()).trim(), "Shape.pick");
    assert.equal(await head.getAttribute("title"), "_private.Shape.Expand.0.Shape.pick");
    assert.doesNotMatch(await pg.locator(".claim-view .decl.inspector .defn.readable").first().textContent(), /_private/);
  });

  await check("a definition with more equations than its record lists loads the others when asked", width, async (pg) => {
    const fetched = [];
    pg.on("request", (r) => { if (r.url().includes("/data/expansions/")) fetched.push(r.url()); });
    await pg.goto(origin + `/structure/#/r/${SHAPE.release}/read/P/${encodeURIComponent("P:def:digit")}`);
    const view = pg.locator(".claim-view .view");
    const val = view.locator(".lean .defn.readable[data-decl='Shape.Digit.val']");
    await val.locator(".eq").first().waitFor();
    // A definition by equations shows its type, then the first 64 of its seventy equations.
    assert.match(await val.locator(".head").textContent(), /Shape\.Digit\.val\s*:\s*Shape\.Digit → Nat/);
    assert.equal(await val.locator(".eq").count(), 64);
    assert.equal(fetched.length, 0, "the further equations are fetched only when asked for");
    assert.match(await val.locator("button.more").textContent(), /Show the 6 further equations/);
    await val.locator("button.more").click();
    await val.locator(".eq[data-eq='Shape.Digit.val.eq_70']").waitFor();
    assert.equal(await val.locator(".eq").count(), 70);
    assert.equal(fetched.length, 1, "one page holds the six");
    assert.equal(await val.locator("button.more").count(), 0);
    const exact = view.locator(".exact-pane .defn.exact[data-decl='Shape.Digit.val']");
    assert.equal(await exact.locator(".thm").count(), 64);
    await exact.locator("button.more").click();
    await exact.locator(".thm[data-eq='Shape.Digit.val.eq_70']").waitFor();
    assert.equal(await exact.locator(".thm").count(), 70);
    // At the last digit the seventieth equation applies; the 69 others are named, folded.
    await pg.goto(origin + `/structure/#/r/${SHAPE.release}/read/P/${encodeURIComponent("P:thm:digit")}`);
    const st = pg.locator(".claim-view .view :not(.suggestion) > .stmt").first();
    await st.locator("button.xb").click();
    const xp = st.locator(".inspect .xp");
    assert.match(await xp.locator(".eq").textContent(), /Shape\.Digit\.val\.eq_70/);
    assert.match(await xp.locator("details.na summary").textContent(), /^Not applying here: Shape\.Digit\.val\.eq_1, .* and 57 more$/);
  });

  await check("a statement keeps its order, with each object's own conditions beside it", width, async (pg) => {
    await pg.goto(origin + `/structure/#/r/${SHAPE.release}/read/P/${encodeURIComponent("P:thm:layout")}`);
    const st = pg.locator(".claim-view .view :not(.suggestion) > .stmt");
    await st.locator(".ribbon").waitFor();
    const rows = (await st.locator(".ribbon > li").allTextContents()).map((t) => t.replace(/\s+/g, " ").trim());
    assert.equal(rows.length, 7, rows.join(" | "));
    assert.match(rows[0], /^for every E : Type given given Inhabited\(E\) supplied structure$/, "an instance that supplies data is given");
    assert.match(rows[1], /^for every j ∈ ℕ given assume 1 ≤ j assumed$/);
    assert.match(rows[2], /^for every k ∈ ℕ given$/);
    assert.match(rows[3], /^assume j ≤ k assumed, relating several objects$/, "a condition on two objects stays a row of its own");
    assert.match(rows[5], /^there is C ∈ ℕ produced by the statement/);
    assert.match(await st.locator(".concl .op").first().textContent(), /all of the following/);
    assert.equal(await st.locator(".concl [data-readable] > .parts > li").count(), 2);
  });

  await check("a reading shows its coverage and, separately, its basis", width, async (pg) => {
    const reading = async (id) => {
      await pg.goto(origin + `/basis/#/r/${SHAPE.release}/read/P/${encodeURIComponent(id)}`);
      const box = pg.locator(".coverage[data-basis]");
      await box.waitFor();
      return { text: (await box.textContent()).replace(/\s+/g, " ").trim(), basis: await box.getAttribute("data-basis"),
               tone: await box.getAttribute("data-tone") };
    };
    const comp = await reading("P:thm:layout");
    assert.equal(comp.basis, "reviewed_composition");
    assert.match(comp.text, /^Every clause, by an argument combining Lean results/);
    assert.match(comp.text, /The auditor's argument: Apply Shape\.layout twice, once for each bound\. Lean has not checked this combination\.\s*Next step: State the combination as one Lean result\./);
    assert.match(comp.text, /The auditor's reading, by A\. Auditor/);
    assert.notEqual(comp.tone, "full", "a composition is not drawn as a Lean result");
    const bridge = await reading("P:thm:witnesses");
    assert.equal(bridge.basis, "checked_bridge");
    assert.match(bridge.text, /^Every clause, through a checked bridge/);
    assert.match(bridge.text, /Bridge: Shape\.witnesses\. Lean checks its proof and that its type is exactly the target\./);
    assert.match(bridge.text, /Target: Shape\.Spec\.witnesses\. The auditor read it against the paper\./);
    const open = await reading("P:thm:shapes");
    assert.equal(open.basis, "unspecified");
    assert.match(open.text, /^Unresolved/);
    assert.match(open.text, /Open question: Is the paper's set finite\?\s*Would decide it: Its Section 1\./);
    // A referenced declaration opens in the inspector.
    await reading("P:thm:layout");
    await pg.locator(".coverage[data-basis] button.ref").first().click();
    await pg.waitForFunction(() => decodeURIComponent(location.hash).includes("Shape.layout"));
  });

  await check("a review shows the coverage recorded with its verdict, never more than the engine read", width, async (pg) => {
    const report = async (id) => {
      await pg.goto(origin + `/basis/#/r/${SHAPE.release}/read/P/${encodeURIComponent(id)}`);
      const r = pg.locator("details.review");
      await r.locator(":scope > summary").click();
      const box = r.locator(".report-coverage");
      await box.waitFor();
      return { text: (await box.textContent()).replace(/\s+/g, " ").trim(), basis: await box.getAttribute("data-basis") };
    };
    const bridge = await report("P:thm:layout");
    assert.equal(bridge.basis, "reviewed_composition");
    assert.match(bridge.text, /^Every clause, by an argument combining Lean results \(the reviewer's coverage, recorded with the verdict\)/);
    assert.match(bridge.text, /Lean has not checked this combination\.\s*Next step: State the combination as one Lean result\./);
    assert.match(bridge.text, /Recorded as a checked bridge \(Shape\.layout for Shape\.Spec\.layout\); no bridge Lean checks now: the target is not the version the reviewer read\./);
    assert.doesNotMatch(bridge.text, /through a checked bridge/);
    const open = await report("P:thm:shapes");
    assert.equal(open.basis, "unspecified");
    assert.match(open.text, /^Unresolved/);
    assert.match(open.text, /Open question: Is the set finite\?\s*Would decide it: Its Section 1\./);
  });

  await check("a review of a broader statement suspected false says so, with why", width, async (pg) => {
    await pg.goto(origin + `/basissuspect/#/r/${SHAPE.release}/read/P/${encodeURIComponent("P:thm:layout")}`);
    const r = pg.locator("details.review");
    await r.locator(":scope > summary").waitFor();
    assert.match((await r.locator(":scope > summary").textContent()).replace(/\s+/g, " "), /^Review: Broader, suspected false, by B\. Reviewer/);
    assert.equal(await r.getAttribute("data-group"), "suspect", "grouped apart from the matches");
    await r.locator(":scope > summary").click();
    assert.equal((await r.locator(".suspect-false").textContent()).replace(/\s+/g, " ").trim(),
                 "The reviewer suspects the broader statement false: At j = 2 the broader layout fails.");
    // A review that records no suspicion shows none.
    await pg.goto(origin + `/basis/#/r/${SHAPE.release}/read/P/${encodeURIComponent("P:thm:layout")}`);
    await pg.locator("details.review > summary").waitFor();
    assert.equal(await pg.locator("details.review .suspect-false").count(), 0);
    assert.equal(await pg.locator("details.review").getAttribute("data-group"), "matches");
  });

  await check("beside a review of part of the claim, what its reviewer says is missing, in their words and attributed", width, async (pg) => {
    // Zero configuration: from the report, visible without opening the review.
    await pg.goto(origin + `/basismissing/#/r/${SHAPE.release}/read/P/${encodeURIComponent("P:thm:layout")}`);
    const z = pg.locator('.claim-view [data-missing="report"]');
    await z.waitFor();
    assert.equal(await z.isVisible(), true);
    assert.equal((await z.textContent()).trim(), `What is missing, as B. Reviewer says on 2026-01-02: \u201c${MISSING}\u201d`);
    // A full assessment: from the promoted review's archived record, named.
    await pg.goto(origin + `/toymissing/#/r/${TOY.release}/read/T/${encodeURIComponent("T:prop:pred")}`);
    const f = pg.locator('.claim-view [data-missing="reports/pred-referee.json"]');
    await f.waitFor();
    assert.equal((await f.textContent()).trim(),
      `What is missing, as Test Referee says on 2026-01-03: \u201c${MISSING}\u201d (report reports/pred-referee.json)`);
    assert.equal(await pg.locator(".claim-view .missing b").count(), 0, "the reviewer's words as text");
    // Without it, nothing is said.
    await pg.goto(origin + `/toy/#/r/${TOY.release}/read/T/${encodeURIComponent("T:prop:pred")}`);
    await pg.waitForSelector(".claim-view h1");
    assert.equal(await pg.locator(".claim-view [data-missing]").count(), 0);
  });

  await check("beside a review that rests on a reading, the reading as it stands and whether a new decision is invited", width, async (pg) => {
    await pg.goto(origin + `/basisrests/#/r/${SHAPE.release}/read/P/${encodeURIComponent("P:thm:layout")}`);
    const z = pg.locator(".claim-view .rests-on-reading");
    await z.waitFor();
    assert.equal(await z.isVisible(), true);
    assert.equal(await z.getAttribute("data-since"), "settled");
    assert.equal((await z.textContent()).trim(),
      "This review rests on the reading \u2018<b>bounded</b>\u2019 of P:def:shape, as B. Reviewer says. It was open then; chosen since: uniform, bounded uniformly. A new decision is invited.");
    assert.equal(await pg.locator(".claim-view .rests-on-reading b").count(), 0, "as text");
    await pg.goto(origin + `/toyrests/#/r/${TOY.release}/read/T/${encodeURIComponent("T:prop:pred")}`);
    const f = pg.locator('.claim-view .rests-on-reading[data-rests-on="T:def:even:even"]');
    await f.waitFor();
    assert.equal((await f.textContent()).trim(),
      "This review rests on the reading \u2018even\u2019 of T:def:even, as Test Referee says. It has changed since: now mod, n mod 2 = 0. A new decision is invited.");
    await pg.goto(origin + `/toy/#/r/${TOY.release}/read/T/${encodeURIComponent("T:prop:pred")}`);
    await pg.waitForSelector(".claim-view h1");
    assert.equal(await pg.locator(".claim-view .rests-on-reading").count(), 0);
  });

  await check("a reviewer's declared model family is shown beside the review", width, async (pg) => {
    await pg.goto(origin + `/basisfamily/#/r/${SHAPE.release}/read/P/${encodeURIComponent("P:thm:layout")}`);
    const summary = pg.locator("details.review > summary");
    await summary.waitFor();
    assert.match((await summary.textContent()).replace(/\s+/g, " "),
      /by the AI model synthetic-model \(self-declared\), a model of unknown family, \d{4}-/);
    // A review accepted over the same-family rule says so, beside the review and on its evidence.
    await pg.goto(origin + `/toyfamily/#/r/${TOY.release}/read/T/${encodeURIComponent("T:prop:pred")}`);
    await pg.waitForSelector(".claim-view h1");
    const chip = pg.locator(".claim-view .chipbtn");
    assert.match((await chip.textContent()).replace(/\s+/g, " "), /by a model of unknown family, accepted over the same-family rule/);
    await chip.click();
    const pill = pg.locator(".claim-view .details .review .pill.family");
    await pill.waitFor();
    assert.equal((await pill.textContent()).trim(), "a model of unknown family, accepted by the maintainer over the same-family rule");
    assert.equal(await pill.getAttribute("data-family"), "unknown");
    assert.equal(await pg.locator(".claim-view .details .review .pill.family").count(), 1, "only the review accepted so");
  });

  await check("a report whose judgement changed is listed in the audit details as not counted", width, async (pg) => {
    await pg.goto(origin + `/basis/#/r/${SHAPE.release}/read/P/${encodeURIComponent("P:thm:witnesses")}`);
    await pg.locator(".claim-view .chipbtn").click();
    const box = pg.locator(".claim-view .details .uncounted");
    await box.waitFor();
    const text = (await box.textContent()).replace(/\s+/g, " ").trim();
    assert.match(text, /^Faithful before the author's account, by C\. Reviewer \(self-declared\), 2026-01-02; changed after it to Narrower, 2026-01-03\./);
    assert.match(text, /Lean fixes the witnesses first\. The author's account shows the witnesses are chosen after n\./);
    assert.match(await pg.locator(".claim-view .details").textContent(), /Reports not counted \(1\)/);
    assert.equal(await pg.locator("details.review").count(), 0, "it is not shown as a review");
  });

  await check("a \"there is\" inside a conclusion shows its witness's type and scope", width, async (pg) => {
    await pg.goto(origin + `/structure/#/r/${SHAPE.release}/read/P/${encodeURIComponent("P:thm:witnesses")}`);
    const st = pg.locator(".claim-view .view :not(.suggestion) > .stmt").first();
    await st.locator(".concl").waitFor();
    const parts = (await st.locator(".concl [data-readable] > .parts > li").allTextContents()).map((t) => t.replace(/\s+/g, ""));
    assert.equal(parts.length, 2, parts.join(" | "));
    assert.equal(parts[0], "thereisx:ℕ→ℕproducedbythestatement,dependingonjsuchthatallofthefollowingx(j)=jj≤x(j)");
    assert.equal(parts[1], "thereisx:Boolproducedbythestatement,dependingonjsuchthatx=true");
    // The two x are different variables: pointing at one highlights only its own occurrences.
    await st.locator(".concl .var[data-var='1']").first().hover();
    assert.equal(await st.locator(".concl .var.hl").count(), 2, "both occurrences of the first x");
    assert.equal(await st.locator(".var.hl[data-var='2']").count(), 0, "not the other x");
    await st.locator(".concl .var[data-var='2']").first().click();
    await pg.mouse.move(0, 0);
    assert.match((await st.locator(".inspect").textContent()).replace(/\s+/g, " "), /x ?: ?Bool.*there is/);
  });

  await check("negation, implication and \"for every\" inside a conclusion keep their scope", width, async (pg) => {
    await pg.goto(origin + `/structure/#/r/${SHAPE.release}/read/P/${encodeURIComponent("P:thm:shapes")}`);
    const st = pg.locator(".claim-view .view :not(.suggestion) > .stmt").first();
    await st.locator(".concl").waitFor();
    assert.match((await st.locator(".ribbon").textContent()).replace(/\s+/g, " "), /assume Nonempty\(E\) assumed/);
    const parts = (await st.locator(".concl [data-readable] > .parts > li").allTextContents()).map((t) => t.replace(/\s+/g, ""));
    assert.equal(parts.length, 2, parts.join(" | "));
    assert.equal(parts[0], "itisnotthecasethatthereisx∈ℕinsideanegationsuchthatx<0");
    assert.equal(parts[1], "atleastoneofthefollowingforeveryn∈ℕinonealternative0≤nif1=1thenthereism∈ℕinonealternativesuchthatm=1");
  });

  await check("each binder reads in its scope: an assumption's own existence stays inside it", width, async (pg) => {
    const open = async (id) => {
      await pg.goto(origin + `/structure/#/r/${SHAPE.release}/read/P/${encodeURIComponent(id)}`);
      const st = pg.locator(".claim-view .view :not(.suggestion) > .stmt").first();
      await st.locator(".concl").waitFor();
      return st;
    };
    const flat = (t) => t.replace(/\s+/g, "");
    const reading = async (st, v) => {
      await st.locator(`.var[data-var='${v}']`).first().click();
      await pg.mouse.move(0, 0);
      return (await st.locator(".inspect").textContent()).replace(/\s+/g, " ");
    };
    // (h : ∀ x, A x → ∃ y, B x y): the assumption's structure is shown inside it, and its y is
    // a variable of its own, apart from the y the statement establishes.
    let st = await open("P:thm:conditional");
    const within = st.locator(".ribbon li .inner.within");
    assert.equal(await within.count(), 1, "only the assumption that quantifies shows its structure");
    assert.equal(flat(await within.textContent()), "Insidethisassumption:foreveryx∈ℕifA(x)thenthereisy∈ℕassumedtoexistsuchthatB(x,y)");
    const rows = (await st.locator(".ribbon > li").allTextContents()).map((t) => t.replace(/\s+/g, " ").trim());
    assert.match(rows.at(-1), /^there is y ∈ ℕ produced by the statement/);
    await within.locator(".var[data-var='7']").first().hover();
    assert.equal(await st.locator(".var.hl").count(), 1, "only the assumption's y");
    assert.equal(await st.locator(".concl .var.hl").count(), 0, "not the statement's y");
    assert.match(await reading(st, 7), /y ?: ?Nat.*Inside an assumption: not chosen by the statement/);
    assert.match(await reading(st, 5), /y ?: ?Nat.*Chosen by the statement \(there is\)/);
    // An existence established under a premise, one inside a side of an equivalence and one in
    // an alternative: each keeps its place.
    st = await open("P:thm:premised");
    const parts = (await st.locator(".concl [data-readable] > .parts > li").allTextContents()).map(flat);
    assert.deepEqual(parts, ["ifPthenthereisx∈ℕproducedbythestatement,dependingonP,Qsuchthatx=0",
      "thefollowingareequivalentQthereisn∈ℕinonesideofanequivalencesuchthatn=n",
      "atleastoneofthefollowingthereisx∈ℕinonealternativesuchthatx=1Q"]);
    // P, Q and hq are 0, 1 and 2; the variables bound inside the conclusion follow them.
    const vs = await st.locator(".concl .var").evaluateAll((es) => [...new Set(es.map((e) => +e.dataset.var))].filter((v) => v >= 3).sort());
    assert.deepEqual(vs, [3, 4, 5], "three variables bound inside, two of them named x");
    assert.match(await reading(st, vs[0]), /Chosen by the statement \(there is\), for the part it belongs to/);
    assert.match(await reading(st, vs[1]), /Inside one side of an equivalence/);
    assert.match(await reading(st, vs[2]), /Inside one alternative of an “or”/);
    // ∃ Φ : G →[Nat] H, A Φ ∧ B Φ: one witness with its whole type, in both parts; each
    // assumption's Φ is its own.
    st = await open("P:thm:one-map");
    const last = (await st.locator(".ribbon > li").allTextContents()).at(-1).replace(/\s+/g, " ").trim();
    assert.match(last, /^there is Φ : G →\[Nat\] H produced by the statement/);
    await st.locator(".concl .var[data-var='7']").first().hover();
    assert.equal(await st.locator(".var.hl").count(), 2, "the witness in both of its parts");
    assert.equal(await st.locator(".ribbon .inner.within").count(), 2);
    assert.equal(await st.locator(".ribbon .inner.within .var.hl").count(), 0, "not the assumptions' Φ");
  });

  // #70: a statement read as mathematics in the comparison's readable cells. Objects introduced
  // together share a row; each object, condition and conclusion has its role and its origin;
  // each definition is shown at its arguments without being opened; every fragment that can be
  // chosen is a sub-term of the exact statement, and choosing it there or here selects it in both.
  await check("a statement reads as mathematics, each fragment tied to its exact Lean", width, async (pg) => {
    const rowsOf = async (st) => (await st.locator(":scope > .ribbon > li, :scope > .concl").allTextContents()).map((t) => t.replace(/\s+/g, " ").trim());
    const stmts = pg.locator(".claim-view .view :not(.suggestion) > .stmt");
    await pg.goto(origin + `/toy/#/r/${TOY.release}/read/T/${encodeURIComponent("T:thm:even-add")}`);
    let st = stmts.first();
    await st.locator(".concl .def[data-definition='Toy.IsEven'] .m").first().waitFor();
    let rows = await rowsOf(st);
    assert.equal(rows.length, 4, rows.join(" | "));
    assert.match(rows[0], /^for every a, b ∈ ℕ given$/, "a and b share one row");
    assert.match(rows[1], /^assume IsEven\(a\) .*assumed defined by IsEven: there is k ∈ ℕ, a = 2 · k$/, "the natural witness, at a");
    assert.match(rows[2], /^assume IsEven\(b\) .*defined by IsEven: there is k ∈ ℕ, b = 2 · k$/);
    assert.match(rows[3], /^then IsEven\(a \+ b\) .*defined by IsEven: there is k ∈ ℕ, a \+ b = 2 · k$/);
    const roles = (sel) => st.locator(sel).evaluateAll((ls) => ls.map((l) => [l.dataset.role, l.dataset.origin ?? null]));
    assert.deepEqual(await roles("[data-readable] .line.cond"), [["assumption", "assumed"], ["assumption", "assumed"]]);
    assert.deepEqual(await roles("[data-readable] .line.claim"), [["output", "established"]]);
    assert.deepEqual(await roles("[data-readable] .line.obj"), [["input", null]]);
    // Every fragment that can be chosen names a sub-term or an occurrence of the exact statement.
    const claimFile = fs.readdirSync(path.join(here, "fixtures", "toy", "data", "claims")).find((f) => f.startsWith("T_thm_even-add"));
    const rec = JSON.parse(fs.readFileSync(path.join(here, "fixtures", "toy", "data", "claims", claimFile), "utf8"));
    const exact = rec.clauses.find((c) => c.spec === "Toy.PaperSpec.thm_even_add").statement.exact;
    const known = new Set([...exact.terms.map((t) => t.id), ...exact.segments.filter((x) => x.at).map((x) => x.at)]);
    const shown = await st.locator("[data-readable] .m.pick").evaluateAll((ls) => ls.map((l) => l.dataset.at));
    assert.ok(shown.length >= 4, shown.join(" "));
    assert.deepEqual(shown.filter((a) => !known.has(a)), [], "each is the exact statement's own");
    // Chosen in the exact Lean, the same sub-term is lit here; chosen here, it is lit there.
    const exactPane = pg.locator(".claim-view .exact-pane .exact > pre").first();
    await exactPane.locator(".c.p, .p", { hasText: "+" }).first().click();
    assert.equal((await exactPane.locator(".in").allTextContents()).join("").replace(/^\((.*)\)$/, "$1"), "a + b");
    assert.equal((await st.locator("[data-readable] .in").allTextContents()).join(""), "a + b");
    await st.locator(".concl [data-readable] .m.pick[data-k='apply'] > .o", { hasText: "(" }).first().click();
    assert.equal((await st.locator(".concl [data-readable] .in").allTextContents()).join(""), "IsEven(a + b)");
    assert.match((await exactPane.locator(".in").allTextContents()).join(""), /^Toy\.IsEven ?\(a \+ b\)$/);

    // The two orders of the constant read differently: chosen once, above every n, or for each n.
    await pg.goto(origin + `/structure/#/r/${SHAPE.release}/read/P/${encodeURIComponent("P:thm:bound-once")}`);
    await stmts.nth(1).locator(".concl").waitFor();
    const [once, each] = [await rowsOf(stmts.nth(0)), await rowsOf(stmts.nth(1))];
    assert.match(once[0], /^there is C ∈ ℕ produced by the statement, one for all the objects below$/);
    assert.match(once[1], /^for every n ∈ ℕ given$/);
    assert.match(each[0], /^for every n ∈ ℕ given$/);
    assert.match(each[1], /^there is C ∈ ℕ produced by the statement, depending on n$/);

    // The isometry: supplied σ-algebras, measures with the properties their type carries, the
    // σ-finiteness assumptions apart, the typed isometry from L² of the product measure, a
    // representative of each class and its uniqueness almost everywhere.
    await pg.goto(origin + `/structure/#/r/${SHAPE.release}/read/P/${encodeURIComponent("P:thm:isometry")}`);
    st = stmts.first();
    await st.locator(".concl").waitFor();
    rows = await rowsOf(st);
    assert.equal(await st.locator("[data-readable] .line.struct[data-origin='supplied']").count(), 2, "two supplied σ-algebras");
    assert.match(rows[1], /^given a σ-algebra on Ω₁ supplied structure/);
    const mu = st.locator(":scope > .ribbon > li", { hasText: "a measure on Ω₁" });
    assert.ok(await mu.locator(".carried.given .prop[data-origin='type']").count() > 0, "a measure's laws are in its type");
    assert.equal(await st.locator("[data-readable] .line.cond[data-origin='assumed']", { hasText: "is σ-finite" }).count(), 2, "σ-finiteness is assumed, apart");
    const phi = st.locator("[data-readable] .line.obj", { hasText: "Φ" });
    for (const k of ["isometry_equiv", "lp", "prod_measure", "euclidean"]) assert.equal(await phi.locator(`[data-k='${k}']`).count() > 0, true, k);
    assert.match((await phi.textContent()).replace(/\s+/g, " "), /Φ : L2\(μ ⊗ ν; ℝ\) ≃ₗᵢℝ ℝ3/);
    const concl = st.locator(".concl [data-readable]");
    assert.match((await concl.textContent()).replace(/\s+/g, " "), /there is g : Ω₁ × Ω₂ → ℝ produced by the statement.*such that for almost every x ∈ Ω₁ × Ω₂ for \(μ ⊗ ν\), g\(x\) = F~\(x\)/);
    assert.match((await concl.textContent()).replace(/\s+/g, " "), /g = h almost everywhere for \(μ ⊗ ν\)/);
    assert.ok(await concl.locator("[data-k='rep']").count() > 0, "the representative of the class F is marked");
    assert.match(await concl.locator(".legend").textContent(), /representative of the class F/);

    // A disjunction of two witnesses both named x, a coercion and a quantified hypothesis.
    await pg.goto(origin + `/structure/#/r/${SHAPE.release}/read/P/${encodeURIComponent("P:thm:alternatives")}`);
    st = stmts.first();
    await st.locator(".concl").waitFor();
    const xs = await st.locator(".concl [data-readable] > .parts > li .line.obj .v").evaluateAll((ls) => ls.map((l) => [l.textContent, l.dataset.var]));
    assert.equal(xs.length, 2);
    assert.ok(xs.every(([n]) => n === "x") && xs[0][1] !== xs[1][1], "two witnesses named x are two objects");
    assert.match((await st.locator(".concl [data-readable]").textContent()).replace(/\s+/g, " "), /^at least one of the following there is x ∈ ℝ in one alternative such that \(n in ℝ\) < x there is x ∈ ℕ in one alternative such that 2 · x = n/);
    assert.ok(await st.locator("[data-readable] [data-k='coe']").count() > 0, "the coercion is drawn as one");
    assert.equal(await st.locator("[data-readable] .inner.within").count(), 1, "the quantified hypothesis shows its own structure");

    // A σ-algebra m besides the instance mΩ: each application after m is bound names the one it
    // is taken for (#515); before, f and g are measurable for the instance.
    await pg.goto(origin + `/structure/#/r/${SHAPE.release}/read/P/${encodeURIComponent("P:thm:adapted")}`);
    st = stmts.first();
    await st.locator(".concl").waitFor();
    const said = (await st.locator("[data-readable]").allTextContents()).join(" ").replace(/\s+/g, "");
    for (const s of ["StronglyMeasurable(f)∧Measurable(g)", "StronglyMeasurable[m](f)", "Measurable[m](g)", "StronglyMeasurable[mΩ](g)"]) {
      assert.ok(said.includes(s), s);
    }
    assert.match((await st.locator(".concl [data-readable]").textContent()).replace(/\s+/g, ""), /StronglyMeasurable\[m\]\(g\)/);

    // Notation not read as mathematics stays exact Lean.
    await pg.goto(origin + `/structure/#/r/${SHAPE.release}/read/P/${encodeURIComponent("P:thm:one-map")}`);
    st = stmts.first();
    await st.locator(".concl").waitFor();
    assert.ok((await st.locator("[data-readable] code.xl").allTextContents()).includes("G →[Nat] H"));
  });

  await check("clicking inside an expression selects it, and each click widens it", width, async (pg) => {
    await pg.goto(origin + `/structure/#/r/${SHAPE.release}/read/P/${encodeURIComponent("P:thm:layout")}`);
    const st = pg.locator(".claim-view .view :not(.suggestion) > .stmt");
    await st.locator(".ribbon").waitFor();
    const plus = st.locator(".concl [data-readable] > .parts > li").nth(1).locator(".m.pick[data-k='op'] > .o", { hasText: "+" }).first();
    const text = async () => (await st.locator(".inspect.term code").textContent()).trim();
    await plus.click();
    assert.equal(await text(), "n + x");
    await plus.click();
    assert.equal(await text(), "n + x ≤ n + C");
    await plus.click();
    assert.equal(await st.locator(".inspect.term").count(), 0, "a click past the largest releases it");
  });

  await check("a sub-term selected in one view of a statement is selected in the other", width, async (pg) => {
    await pg.goto(origin + `/structure/#/r/${SHAPE.release}/read/P/${encodeURIComponent("P:thm:layout")}`);
    const st = pg.locator(".claim-view .view :not(.suggestion) > .stmt").first();
    await st.locator(".ribbon").waitFor();
    const exact = pg.locator(".claim-view .exact pre").first();
    await exact.waitFor();
    const lit = async (loc) => (await loc.locator(".in").allTextContents()).join("").trim();
    // Chosen in the readable statement: the same sub-term, found by its identity in the
    // proposition, is lit in the exact Lean (#73).
    await st.locator(".concl [data-readable] > .parts > li").nth(1).locator(".m.pick[data-k='op'] > .o", { hasText: "+" }).first().click();
    assert.equal(await lit(st), "n + x", "readable: " + await lit(st));
    assert.equal(await lit(exact), "n + x", "exact: " + await lit(exact));
    // And the reverse: chosen in the exact Lean, lit in the readable statement.
    await exact.locator(".c.p, .p", { hasText: "≤" }).first().click();
    const there = await lit(exact);
    assert.ok(there.includes("≤"), there);
    assert.equal(await lit(st), there);
  });

  await check("a selection belongs to its claim: choosing another claim clears it", width, async (pg) => {
    const go = async (id) => {
      await pg.goto(origin + `/structure/#/r/${SHAPE.release}/read/P/${encodeURIComponent(id)}`);
      const st = pg.locator(".claim-view .view :not(.suggestion) > .stmt").first();
      await st.locator(".concl").waitFor();
      return st;
    };
    let st = await go("P:thm:layout");
    await st.locator(".concl [data-readable] > .parts > li").nth(1).locator(".m.pick[data-k='op'] > .o", { hasText: "+" }).first().click();
    const exact = pg.locator(".claim-view .exact pre").first();
    assert.equal((await exact.locator(".in").allTextContents()).join("").trim(), "n + x");
    await go("P:thm:witnesses");
    st = await go("P:thm:layout");
    await exact.waitFor();
    assert.equal(await st.locator(".in").count(), 0, "nothing selected in the readable statement");
    assert.equal(await exact.locator(".in").count(), 0, "nor in the exact Lean");
  });

  await check("a name's plain-English note appears only on request, beside the name", width, async (pg) => {
    await pg.goto(origin + `/structure/#/r/${SHAPE.release}/read/P/${encodeURIComponent("P:thm:layout")}`);
    const st = pg.locator(".claim-view .view :not(.suggestion) > .stmt");
    await st.locator(".ribbon").waitFor();
    assert.equal(await st.locator(".note").count(), 0, "no note by default");
    await st.locator("button.g", { hasText: "Inhabited" }).click();
    const note = st.locator(".note");
    assert.match(await note.textContent(), /Inhabited.*designated element.*the Lean definition is what the statement uses/s);
    await st.locator("button.g", { hasText: "Inhabited" }).click();
    assert.equal(await st.locator(".note").count(), 0, "a second click closes it");
  });

  await check("hovering a variable highlights it everywhere; a click holds it", width, async (pg) => {
    await pg.goto(origin + `/structure/#/r/${SHAPE.release}/read/P/${encodeURIComponent("P:thm:layout")}`);
    const st = pg.locator(".claim-view .view :not(.suggestion) > .stmt");
    await st.locator(".ribbon").waitFor();
    const x = st.locator(".concl .var[data-var='6']").first();
    await x.hover();
    assert.equal(await st.locator(".var.hl").count(), 2, "both occurrences of x in the conclusion");
    assert.equal(await st.locator(".v.hl").textContent(), "x", "and its binder");
    await x.click();
    await pg.mouse.move(0, 0);
    const insp = st.locator(".inspect");
    assert.match((await insp.textContent()).replace(/\s+/g, " "), /x ?: ?Nat.*Any value \(for all\)/);
    await st.locator(".ribbon .v", { hasText: "j" }).click();
    assert.match((await insp.textContent()).replace(/\s+/g, " "), /j ?: ?Nat.*1 ≤ j/);
    await st.locator(".ribbon .v", { hasText: "C" }).click();
    assert.match(await insp.textContent(), /Chosen by the statement \(there is\)/);
  });
}

for (const width of [1300, 390]) {
  await check("structured statuses agree across coverage, passport, evidence and public paper", width, async (pg) => {
    const cases = [
      ["pending", 1, "formal.review-pending", "pending", "not-run"],
      ["author", 2, "formal.author-reviewed", "author-reviewed", "not-run"],
      ["accepted", 3, "formal.accepted", "reviewed", "not-run"],
      ["replayed", 4, "formal.review-pending", "pending", "pass"],
      ["stale-replay", 5, "formal.accepted", "reviewed", "unverified"],
      ["pdf", 6, "formal.accepted", "reviewed", "pass"],
      ["source-mismatch", 7, "formal.accepted", "reviewed", "pass"],
    ];
    for (const [name, number, code, review, replay] of cases) {
      await pg.goto(origin + "/states/#/r/states/coverage");
      assert.match(await pg.locator(".coverage h1").textContent(), /Overview/);
      const cov = pg.locator(".coverage .paper").filter({ has: pg.locator("h2", { hasText: new RegExp(`^${name}$`) }) });
      const chip = cov.locator(`.claims li[data-status='${code}'] [data-status]`);
      await chip.waitFor();
      const label = await chip.textContent();
      await pg.goto(origin + `/states/#/r/states/claim/${encodeURIComponent(name + ":claim")}`);
      const passport = pg.locator(".view .chipbtn [data-status]");
      await passport.waitFor();
      assert.equal(await passport.textContent(), label);
      assert.equal(await passport.getAttribute("data-status"), code);
      assert.ok(!/deliberately misleading/.test(await pg.locator(".view").textContent()));
      assert.equal(await pg.locator(".view .verdict").count(), 0, "single proved clause adds no redundant verdict");
      await pg.locator(".view .chipbtn").click();
      for (const [dim, state] of [["formal", "proved"], ["review", review], ["replay", replay]]) {
        const rung = pg.locator(`.details [data-dimension='${dim}']`);
        assert.equal(await rung.getAttribute("data-state"), state);
      }
      if (name === "pdf") assert.match(await pg.locator("[data-dimension='source']").textContent(), /PDF hash matched.*approximate location/);
      if (name === "source-mismatch") assert.equal(await pg.locator("[data-dimension='source']").getAttribute("data-state"), "fail");
      await pg.goto(origin + `/states-public/#/r/paper/claim/${encodeURIComponent("P:" + name + ":claim")}`);
      await pg.locator(".view .chipbtn [data-status]").waitFor();
      assert.equal(await pg.locator(".view .chipbtn [data-status]").getAttribute("data-status"), code);
      assert.match(await pg.locator(".recorded").textContent(), /Synthetic reviewer/);
      assert.ok(!(await pg.locator(".recorded").textContent()).includes(label), "attribution does not repeat the verdict");
    }
    await pg.goto(origin + "/states-public/?project=b%2Fproject#/r/paper/claim/P%3Aunlisted");
    await pg.locator(".view .chipbtn [data-status]").waitFor();
    assert.equal(await pg.locator(".view .chipbtn [data-status]").getAttribute("data-status"), "link.no-audit");
  });
}

for (const width of [1300, 390]) {
  await check("complete published audit, independent evidence and PDF revision", width, async (pg) => {
    await pg.goto(origin + "/published/#/r/paper/read/P/P%3Atheorem-1");
    await pg.waitForSelector(".claim-view .lean .block");
    assert.match(await pg.locator(".claim-view .paper h2").textContent(), /audited revision/);
    assert.equal(await pg.locator(".claim-view .crop").count(), 1, "full audited PDF crop is available");
    assert.doesNotMatch(await pg.locator(".claim-view .crop").textContent(), /Estimated/);
    // The auditor's accepted workspace records, read-only and attributed.
    const work = pg.locator(".claim-view .published-work");
    await work.waitFor();
    assert.match(await work.textContent(), /Reading by A Auditor \(self-declared\)/);
    assert.match(await work.locator("[data-req='r1']").textContent(), /the synthetic bound holds/);
    assert.match(await work.locator("[data-alignment='a1']").textContent(), /Synthetic\.bound.*corresponds.*A-Auditor/);
    assert.deepEqual(await work.locator("[data-kind='finding']").evaluateAll((es) => es.map((e) => e.classList.contains("old"))), [true, false]);
    assert.match(await work.textContent(), /Supersedes f1: A synthetic stronger theorem/);
    // A counterexample on the requirement, with what it can show and what its certificate checks.
    const cx = work.locator("[data-cx='x1']");
    assert.equal(await cx.getAttribute("data-standing"), "candidate");
    assert.match(await cx.textContent(), /Counterexample · a candidate counterexample: not yet shown admissible · by human:A-Auditor[\s\S]*Against: the synthetic bound holds[\s\S]*n = 0 reduces the reading to 1 ≤ 0, which fails/);
    assert.match(await cx.textContent(), /Certificate: Synthetic\.no_bound: Lean checks that its type is the negation of Synthetic\.Bound; it certifies that proposition only/);
    assert.equal(await work.locator("button, input, textarea, select").count(), 0, "nothing to edit");
    // #74: its finding in force, on no requirement, is the whole claim's in the comparison; the
    // superseded one is not drawn there.
    assert.match(words(await pg.locator(".claim-view .cmp .row-findings.claim [data-finding='f2']").textContent()), /^Every clause, in one Lean statement A synthetic direct reading\. Stated by: Synthetic\.bound By A Auditor, informed investigation/);
    assert.equal(await pg.locator(".claim-view .cmp [data-finding='f1']").count(), 0);
    assert.equal(await pg.locator(".edition select").inputValue(), "original");
    await pg.locator(".view .chipbtn").click();
    for (const [dim, state] of [["formal","proved"],["review","author-reviewed"],["source","fail"],["replay","not-run"]]) {
      assert.equal(await pg.locator(`.details [data-dimension='${dim}']`).getAttribute("data-state"), state);
    }
    assert.match(await pg.locator(".details").textContent(), /Synthetic statement review/);
    assert.match(await pg.locator(".details .foot").textContent(), /r-synthetic.*aaaaaaaaaaaa/);
    await pg.locator(".details details.decl summary").click();
    await pg.waitForFunction(() => document.body.textContent.includes("Synthetic definition review."));
    const source = pg.locator(".details a.src-link, .details .decl a").filter({ hasText: "Lean source" });
    assert.match(await source.first().getAttribute("href"), /synthetic\/alpha\/blob\/a{40}/);
    await pg.locator(".back").first().click();
    await pg.selectOption("select[aria-label='Formalisation shown']", "synthetic/beta");
    await pg.waitForFunction(() => document.querySelector(".view .chipbtn [data-status]")?.dataset.status === "link.none");
    assert.equal(await pg.locator(".view .lean .statement").count(), 0);
    assert.doesNotMatch(await pg.locator(".claim-view").textContent(), /Synthetic statement review/);
    assert.equal(await pg.locator(".claim-view .published-work").count(), 0, "another project's readings are not shown");
    assert.equal(await pg.locator(".claim-view .cmp [data-finding]").count(), 0, "nor its findings");
    assert.equal(await pg.locator(".edition select").inputValue(), "original", "project choice keeps the paper");
    await pg.selectOption("select[aria-label='Formalisation shown']", "synthetic/alpha");
    // The PDF control is the paper's.
    await pg.getByRole("button", { name: "Back to paper", exact: true }).click();
    await pg.selectOption("select[aria-label='Paper revision']", PUB.editions[0].edition);
    assert.equal(new URL(pg.url()).searchParams.get("edition"), PUB.editions[0].edition);
    await pg.waitForSelector(".paperpane [data-claim='P:theorem-1']");
    const extra = PUB.claims.find((c) => c.id !== "P:theorem-1");
    await open(pg, extra.id);
    await pg.waitForFunction(() => document.querySelector(".view .chipbtn [data-status]")?.dataset.status === "formal.refuted.corrected");
    assert.equal(await pg.locator(".claim-view .lean .block").count(), 2);
    if (process.env.SHOTS) await pg.screenshot({ path: path.join(process.env.SHOTS, `published-${width}.png`) });
  });
}

// A claim joined to an audit's entry by printed number, on a page that cannot show the PDF the
// audit read, says so beside the audit's status (#408). The audit's own entry, and a claim whose
// record has no `matched`, look as before; the status is the engine's in every case.
for (const width of [1300, 390]) {
  await check("a claim matched by printed number to an audit of another PDF says so", width, async (pg) => {
    const status = pg.locator(".claim-view .view .chipbtn [data-status]");
    const note = pg.locator(".claim-view .view .matched");
    const after = ": the audit read another PDF of the paper than the one shown here.";
    await pg.goto(origin + "/matched/#/r/paper/read/P/P%3Atheorem-1");
    await status.waitFor();
    assert.equal(await status.getAttribute("data-status"), "formal.author-reviewed");
    assert.equal(await note.getAttribute("data-matched"), "number");
    assert.equal((await note.textContent()).trim(),
      "Matched by its printed number to the audit's entry for Latest manuscript (commit 956fe0b)" + after);
    assert.ok(await pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    if (process.env.SHOTS) await pg.screenshot({ path: path.join(process.env.SHOTS, `matched-${width}.png`) });
    // The audit's own entry is joined to no statement of this PDF.
    const own = MATCHED.claims.find((c) => c.projects);
    await open(pg, own.id);
    await pg.waitForFunction(() => document.querySelector(".claim-view .view .chipbtn [data-status]")?.dataset.status === "formal.refuted.corrected");
    assert.equal(await note.count(), 0);
    // Without the version's label, the note names the revision the audit read.
    await pg.goto(origin + "/matched-revision/#/r/paper/read/P/P%3Atheorem-1");
    await note.waitFor();
    assert.equal(await status.getAttribute("data-status"), "formal.author-reviewed");
    assert.equal((await note.textContent()).trim(),
      "Matched by its printed number to the audit's entry for revision dddddddddddd" + after);
    // A record without `matched` has no note.
    await pg.goto(origin + "/published/#/r/paper/read/P/P%3Atheorem-1");
    await status.waitFor();
    assert.equal(await status.getAttribute("data-status"), "formal.author-reviewed");
    assert.equal(await note.count(), 0);
  });
}

for (const width of [1300, 390]) {
  await check("the changes since the earlier release name what changed and what is due for review", width, async (pg) => {
    await pg.goto(origin + "/toy/" + `#/r/${TOY.release}/changes`);
    await pg.waitForSelector("main.ch");
    assert.equal(await pg.locator("[data-changes]").count(), 0, "a release without an earlier one shows no comparison");
    assert.equal(await pg.locator("[data-changes-unavailable]").count(), 0);
    await pg.goto(origin + "/toypruned/" + `#/r/${TOY.release}/changes`);
    await pg.waitForSelector("main.ch [data-changes-unavailable]");
    assert.match(await pg.locator("[data-changes-unavailable]").textContent(), /evidence of release r-earlier was pruned on 2026-01-02/);
    assert.equal(await pg.locator("[data-changes]").count(), 0, "a pruned earlier release is not compared");
    await pg.goto(origin + "/toychanges/" + `#/r/${TOY.release}/changes`);
    const section = pg.locator("[data-changes]");
    await section.waitFor();
    assert.match(await section.locator("h2").textContent(), /Changes since release r-earlier/);
    // The unchanged claim is listed only on request.
    assert.equal(await section.locator("article.claim").count(), 2);
    const def = section.locator("article[data-claim='T:def:even']");
    // Both builds' statuses, each as its own build recorded it.
    assert.deepEqual(await def.locator(".status [data-status]").evaluateAll((xs) => xs.map((x) => x.dataset.status)), ["definition.reviewed", "definition.review-pending"]);
    const reopened = def.locator("[data-outcome='reopened']");
    assert.match(await reopened.textContent(), /Due for review: review of Toy\.IsEven by a\.referee/);
    assert.match(await reopened.textContent(), /Because Toy\.IsEven changed\./);
    assert.match(await reopened.locator(".question").textContent(), /still define what Definition 1\.1/);
    const was = await def.locator(".lean pre").allTextContents();
    assert.match(was[0], /n = 2 \* k/);
    assert.match(was[1], /n = k \+ k <img src=x onerror=alert\(1\)>/, "a string is shown as text");
    assert.equal(await def.locator(".lean img").count(), 0);
    assert.equal(await def.locator("h3 a").getAttribute("href"), `#/r/${TOY.release}/claim/T%3Adef%3Aeven`);
    const ctx = section.locator("article[data-claim='T:eq:bound-range']");
    assert.match(await ctx.locator(".pc").textContent(), /Context changed/);
    assert.match(await ctx.locator(".ctx").textContent(), /passage toy\.tex:71 changed/);
    assert.match(await ctx.textContent(), /the inventory still pins the earlier text/);
    // The sentence that changed, in both versions; the unchanged display is not repeated.
    assert.deepEqual(await ctx.locator(".text pre").allTextContents(), ["Fix $n$.", "Fix $n \\ge 1$."]);
    assert.match(await ctx.locator(".text").first().textContent(), /Earlier context \(toy\.tex:71\)/);
    assert.match(await ctx.locator("[data-outcome='kept']").textContent(), /counted against the pinned earlier text/);
    await section.locator("label.all input").check();
    assert.equal(await section.locator("article.claim").count(), 3);
    const box = await section.boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= width + 1, "the comparison fits the page");
    if (process.env.SHOTS) await pg.screenshot({ path: path.join(process.env.SHOTS, `changes-${width}.png`), fullPage: true });
  });
}

await check("direct audit has compact attribution with provenance on request", 390, async (pg) => {
  await pg.goto(origin + "/toy/?audit=" + encodeURIComponent(origin + "/toy/"));
  const banner = pg.locator(".attribution");
  await banner.waitFor();
  assert.match(await banner.textContent(), /Audit by A. Author/);
  assert.ok((await banner.boundingBox()).height < 50);
  await banner.locator("a").click();
  await pg.waitForSelector("main.ch");
  assert.match(await pg.locator("main.ch").textContent(), /A. Author/);
});

// #462: a published finding says what it rests on, and a version map its auditor kept says what a
// revision of the paper reopens, attributed, without quoting the paper where it is not published.
await check("a published reading shows what each finding rests on and what a kept map reopens", 390, async (pg) => {
  const at = `#/r/${TOY.release}/read/T/T%3Adef%3Aeven`;
  await pg.goto(origin + "/toywork/?audit=" + encodeURIComponent(origin + "/toywork/") + at);
  const work = pg.locator(".claim-view .published-work");
  await work.waitFor();
  const rests = work.locator("[data-kind='finding']").first().locator("[data-line='rests-on']");
  assert.equal((await rests.textContent()).replace(/\s+/g, " "),
    "Rests on: this claim's passage; requirement even; a passage of the paper (its text is not published) (the statement of even); composition c-1 [composition]");
  assert.match(await work.locator("[data-line='unidentified']").textContent(), /Not identified: the evidence e-9 is not in this workspace/);
  const rv = work.locator("[data-revision='T']");
  const text = (await rv.textContent()).replace(/\s+/g, " ");
  assert.match(text, /From release r-earlier to release [^ ]+ · version map kept by llm:synthetic-model 2026-10-21/);
  assert.match(text, /Definition 1\.2 \(T:def:even\) → Definition 1\.1 \(T:def:even\): its text changed/);
  assert.match(await rv.locator("[data-finding='f-c1']").textContent(), /Due for review: finding f-c1[\s\S]*Changed: the passage of T:def:even: its text changed\.[\s\S]*Does finding f-c1 still hold for the changed text of Definition 1\.1/);
  assert.match(await rv.locator("[data-finding='f-c2']").textContent(), /Not known to be current: finding f-c2[\s\S]*Not known: the passage of T:def:even: the version of the passage/);
  assert.equal(await rv.locator("pre").count(), 0, "no diff where the paper's text is not published");
  const [scroll, client] = await pg.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
  assert.ok(scroll <= client, `the page scrolls sideways (${scroll} > ${client})`);
});

// #77: a published reading pairs a definition's row with the passages aligned with it: each passage
// printed once in the row, a passage no longer kept and a stale alignment marked, attributed.
await check("a definition's row is paired with the passages a published reading aligns with it", 1300, async (pg) => {
  await pg.goto(origin + `/toywork/#/r/${TOY.release}/claim/${encodeURIComponent("T:def:even")}`);
  const cell = pg.locator(".cmp .defrow[data-row='Toy.IsEven::top'] .pcell");
  await cell.locator(".aligned").first().waitFor();
  assert.match(await pg.getByRole("combobox", { name: "Rows" }).locator("option:checked").textContent(), /Aligned with the paper by the AI model synthetic-model/);
  assert.deepEqual(await cell.locator(".aligned").evaluateAll((es) => es.map((e) => e.dataset.alignment)), ["a1", "a2", "a3"]);
  assert.deepEqual(await cell.locator("pre.frag").allTextContents(), ["A synthetic printed sentence."], "the passage once in the row");
  assert.match(await cell.locator("[data-alignment='a1']").textContent(), /even definition: n is even when n = 2k[\s\S]*recorded by llm:synthetic-model · changed since it was recorded/);
  assert.match((await cell.locator("[data-alignment='a2']").textContent()).replace(/\s+/g, " "), /The passage above\..*Toy\.IsEven \(sub-term: n = 2 \* k\); Toy\.IsEven \(variable: n\) · recorded by llm:synthetic-model/);
  assert.match(await cell.locator("[data-alignment='a3']").textContent(), /a passage no longer kept/);
  assert.match(await pg.locator(".cmp .defrow[data-row='Toy.triangle::top'] .pcell").textContent(), /Not aligned with the paper in this reading/);
  assert.equal(await pg.locator(".cmp .paper.whole .excerpt").count(), 1, "the printed passage stays whole above the rows");
});

await check("a direct audit shows its published readings beside an unchanged status", 1300, async (pg) => {
  const at = `#/r/${TOY.release}/read/T/T%3Adef%3Aeven`;
  await pg.goto(origin + "/toy/?audit=" + encodeURIComponent(origin + "/toy/") + at);
  await pg.waitForSelector(".claim-view .view .chipbtn [data-status]");
  const before = await pg.locator(".claim-view .view .chipbtn [data-status]").getAttribute("data-status");
  assert.equal(await pg.locator(".claim-view .published-work").count(), 0);
  await pg.goto(origin + "/toywork/?audit=" + encodeURIComponent(origin + "/toywork/") + at);
  const work = pg.locator(".claim-view .published-work");
  await work.waitFor();
  assert.equal(await pg.locator(".claim-view .view .chipbtn [data-status]").getAttribute("data-status"), before);
  assert.match(await work.textContent(), /Reading by the AI model synthetic-model · independent review/);
  assert.equal(await work.locator("pre.src").textContent(), "A synthetic printed sentence.");
  assert.match(await work.locator("[data-role='statement']").textContent(), /toy\.tex:12 · printed for this claim · accepted by llm:synthetic-model/);
  assert.match(await work.locator("[data-alignment='a1']").textContent(), /Toy\.IsEven.*the Lean changed since it was recorded/);
  // An alignment that names its passage shows it; one whose passage is no longer kept says so.
  assert.match((await work.locator("[data-alignment='a2']").textContent()).replace(/\s+/g, " "), /^On toy\.tex:12: Lean: Toy\.IsEven \(sub-term: n = 2 \* k\); Toy\.IsEven \(variable: n\) · corresponds · recorded by llm:synthetic-model$/);
  assert.match((await work.locator("[data-alignment='a3']").textContent()).replace(/\s+/g, " "), /^On a passage no longer kept: Lean: Toy\.IsEven · corresponds · recorded by llm:synthetic-model · a passage it names no longer governs the reading$/);
  // Each finding resting on a composition shows it: the auditor's argument with its open
  // obligation and the next step, or a checked bridge; neither reads as a direct result.
  const findings = work.locator("[data-kind='finding']");
  assert.match(await findings.nth(0).locator("strong").first().textContent(), /^Part of the claim, by an argument combining Lean results$/);
  const c1 = work.locator("[data-composition='c-1']");
  const t1 = (await c1.textContent()).replace(/\s+/g, " ");
  assert.match(t1, /s1 SYNTHETIC-STEP: some n is even · from Toy\.IsEven/);
  assert.match(t1, /s2 some m is even · from Toy\.even_add applied in Toy\.synthetic · with a := m/);
  assert.match(t1, /Open: compatible witness choices n and m may differ/);
  assert.match(t1, /No step establishes even\./);
  assert.match(t1, /Lean has not checked this combination\. Next step: State the combination as one Lean result\./);
  assert.match(await findings.nth(1).locator("strong").first().textContent(), /^Every clause, through a checked bridge$/);
  const t2 = (await work.locator("[data-composition='c-2']").textContent()).replace(/\s+/g, " ");
  assert.match(t2, /Bridge: Toy\.synthetic_bridge for the target Toy\.Spec\.synthetic\. Lean checks its proof/);
  assert.doesNotMatch(t2, /Next step/);
  // A finding recorded as a checked bridge of its own, which Lean does not check, reads as the
  // auditor's composition and says what it was recorded as.
  assert.match(await findings.nth(2).locator("strong").first().textContent(), /^Every clause, by an argument combining Lean results$/);
  assert.equal(await findings.nth(2).locator("[data-line='recorded']").textContent(),
               "Recorded as a checked bridge (Toy.no_such_bridge for Toy.Spec.synthetic); no bridge Lean checks now: Lean finds no such theorem.");
  assert.doesNotMatch(await findings.nth(2).textContent(), /through a checked bridge/);
  assert.doesNotMatch(await work.textContent(), /in one Lean statement/);
});

for (const width of [1440, 1000, 390, 320]) {
  await check("comparison keeps all three representations and long assumptions visible", width, async (pg) => {
    await pg.goto(origin + `/long-statement/#/r/${TOY.release}/read/T/T%3Athm%3Aeven-add?compare=1`);
    await pg.locator(".claim-view .exact pre").waitFor();
    assert.deepEqual(await pg.locator(".cmp .grid > section > h2").allTextContents(), ["Paper", "Lean"]);
    assert.equal(await pg.locator(".lean .ribbon > li").count(), 12);
    assert.match(await pg.locator(".exact pre").textContent(), /x11 : Nat/);
    assert.equal(await pg.locator(".paperpane").isHidden(), true);
    const sizes = await pg.evaluate(() => ({ width: innerWidth, height: innerHeight, scroll: document.documentElement.scrollWidth, bottom: document.documentElement.scrollHeight }));
    assert.ok(sizes.scroll <= sizes.width + 1, JSON.stringify(sizes));
    assert.ok(sizes.bottom <= sizes.height + 1, JSON.stringify(sizes));
    if (process.env.SHOTS) await pg.screenshot({ path: path.join(process.env.SHOTS, `comparison-${width}.png`) });
  });
}

// #77: one comparison renderer. The reader, the claim page and the review page's Compare stage
// draw a claim's rows with the same components, so a statement keeps the same scope, and a
// definition claim both its definitions, in each.
const REVIEW_SHAPE = "prooflens-review:structure";
// The review page at its Compare stage for `unit`: a reviewer and a reading locked for it.
// Every other unit of the queue is skipped, so the page comes to this one.
async function compareStage(pg, site, release, storageKey, unit, claimId) {
  const queue = JSON.parse(fs.readFileSync(path.join(root, site, "data", "review-queue.json"), "utf8"));
  const skipped = queue.units.map((u) => u.id).filter((id) => id !== unit);
  await pg.goto(origin + `/${site}/`);
  await pg.evaluate(([k, id, skipped]) => localStorage.setItem(k, JSON.stringify({ reviewer: { kind: "human", name: "Synthetic reviewer" }, skipped,
    drafts: { [id]: { stage: "compare", reading: "A synthetic reading, locked before the Lean was shown.", locked_at: "2026-01-01T00:00:00Z", revealed_by: [] } } })), [storageKey, unit, skipped]);
  await pg.goto(origin + `/${site}/#/r/${release}/review` + (claimId ? `?claim=${encodeURIComponent(claimId)}` : ""));
  const cmp = pg.locator(".review .unit .cmp");
  await cmp.waitFor();
  return cmp;
}
// A statement's rows as they read: each row's role, how its objects' properties stand, what
// stays inside an assumption, and its readable text.
const scopeOf = (cmp) => cmp.locator(".stmt").first().evaluate((st) => [...st.querySelectorAll(":scope > .ribbon > li, :scope > .concl")].map((r) => ({
  row: r.dataset.row, role: (r.className.match(/\b(forall|exists|hypothesis|instance)\b/) || ["conclusion"])[0],
  carried: [...r.querySelectorAll("[data-carried]")].map((c) => c.dataset.carried),
  inside: r.querySelectorAll(".inner, .within").length,
  text: r.querySelector(".readable").textContent.replace(/\s+/g, " ").trim() })));
await check("the reader, the claim page and review's Compare draw one comparison, with the same scope", 1300, async (pg) => {
  const cases = [["toycmp", TOY.release, "T", "T:thm:even-add", REVIEW_KEY, "spec:Toy.PaperSpec.thm_even_add"],
    ...["supplied", "assumed", "produced", "witnesses", "conditional", "none-large"].map((n) =>
      ["structure", SHAPE.release, "P", "P:thm:" + n, REVIEW_SHAPE, "link:thm:" + n])];
  for (const [site, release, paper, claim, key, unit] of cases) {
    await pg.goto(origin + `/${site}/#/r/${release}/read/${paper}/${encodeURIComponent(claim)}`);
    const inReader = pg.locator(".claim-view .cmp");
    await inReader.locator(".stmt .readable").first().waitFor();
    const reader = await scopeOf(inReader);
    await pg.goto(origin + `/${site}/#/r/${release}/claim/${encodeURIComponent(claim)}`);
    const onPage = pg.locator("main.page .cmp");
    await onPage.locator(".stmt .readable").first().waitFor();
    assert.deepEqual(await scopeOf(onPage), reader, `${claim}: the claim page`);
    const inReview = await compareStage(pg, site, release, key, unit, claim);
    await inReview.locator(".stmt .readable").first().waitFor();
    assert.deepEqual(await scopeOf(inReview), reader, `${claim}: review's Compare`);
    assert.ok(reader.length && reader.at(-1).role === "conclusion", claim);
    for (const cmp of [inReview]) {
      assert.equal(await cmp.locator(".exact-pane .exact > pre").count(), 1, `${claim}: the complete exact statement`);
      assert.ok(await cmp.locator(".paper .passage").count() >= 1, `${claim}: the paper's passage`);
    }
  }
});

// #758: before the verdict, review's Compare shows nothing of the outcome the author gives a
// locked statement: no theorem that proves, refutes or witnesses it, no name of its clause, no
// state. A correction says which printed clause it corrects, by its place, and every statement is
// offered the verdict that a refutation of it would not be valid. After the verdict, the author's
// account names them.
await check("review's Compare withholds the outcome the author gives a statement until the verdict", 1300, async (pg) => {
  const cases = [["spec:Toy.PaperSpec.prop_pred", "clause 1 of T:prop:pred, “as printed”: refuted\n  refutation: Toy.Acceptance.prop_pred"],
                 ["spec:Toy.PaperSpec.prop_pred_pos", "clause 2 of T:prop:pred, “corrected: positive n”: proved\n  corrects clause 1, “as printed”"]];
  for (const [unit, account] of cases) {
    const cmp = await compareStage(pg, "review-order", TOY.release, REVIEW_KEY, unit, "T:prop:pred");
    await cmp.locator(".stmt .readable").first().waitFor();
    const card = pg.locator(".review .unit");
    const text = await card.textContent();
    for (const absent of ["Toy.Acceptance", "“as printed”", "positive n", "refuted"])
      assert.ok(!text.includes(absent), `${unit}: ${absent} is not shown before the verdict`);
    if (unit.endsWith("_pos")) assert.match(await card.locator(".correction-note").textContent(), /This proposition is a correction of the printed clause 1 of T:prop:pred\./);
    else assert.equal(await card.locator(".correction-note").count(), 0);
    assert.equal(await pg.getByRole("textbox", { name: "Witness comparison", exact: true }).count(), 1, `${unit}: whether a witness is given is not shown`);
    await pg.getByRole("textbox", { name: "Comparison", exact: true }).fill("A synthetic comparison.");
    await pg.getByRole("button", { name: "There's a problem", exact: true }).click();
    assert.equal(await pg.getByRole("radio", { name: "Refutation not valid", exact: true }).count(), 1, `${unit}: offered whether or not it is refuted`);
    await pg.getByRole("button", { name: "Matches the paper", exact: true }).click();
    await pg.getByRole("radio", { name: "Faithful", exact: true }).check();
    await pg.getByRole("button", { name: "Record verdict and show the author's review" }).click();
    await pg.locator(".review .account").first().waitFor();
    assert.ok((await pg.locator(".review .account").first().textContent()).startsWith(account), `${unit}: the author's account after the verdict`);
    // #685: what the verdict means for the claim, when a clause refutes the proposition.
    const refuted = pg.locator(".review .refuted-line");
    if (unit.endsWith("_pos")) assert.equal(await refuted.count(), 0, `${unit}: no clause refutes it`);
    else assert.equal(await refuted.textContent(), "This proposition is refuted by Toy.Acceptance.prop_pred: Lean checks that it proves the negation, so no proof of the proposition can follow.");
  }
});

await check("a definition claim shows both its definitions in the reader, on its page and in review's Compare", 1300, async (pg) => {
  const defs = async (cmp) => {
    await cmp.locator(".defn.readable[data-decl='Toy.triangle'] .eq").first().waitFor();
    return { even: (await cmp.locator(".defn.readable[data-decl='Toy.IsEven'] .body").textContent()).trim(),
             triangle: (await cmp.locator(".defn.readable[data-decl='Toy.triangle'] .eq").allTextContents()).map((t) => t.replace(/\s+/g, " ").trim()),
             exact: await cmp.locator(".exact-pane .defn.exact").count() };
  };
  await pg.goto(origin + `/toy/#/r/${TOY.release}/read/T/${encodeURIComponent("T:def:even")}`);
  const reader = await defs(pg.locator(".claim-view .cmp"));
  assert.equal(reader.even, "∃ (k : Nat), n = 2 * k");
  assert.equal(reader.triangle.length, 2);
  assert.equal(reader.exact, 2);
  await pg.goto(origin + `/toy/#/r/${TOY.release}/claim/${encodeURIComponent("T:def:even")}`);
  assert.deepEqual(await defs(pg.locator("main.page .cmp")), reader);
  // Each definition's own review unit draws it with the same components.
  let cmp = await compareStage(pg, "review-order", TOY.release, REVIEW_KEY, "def:Toy.IsEven", "T:def:even");
  await cmp.locator(".defn.readable[data-decl='Toy.IsEven'] .body").waitFor();
  assert.equal((await cmp.locator(".defn.readable[data-decl='Toy.IsEven'] .body").textContent()).trim(), reader.even);
  assert.equal(await cmp.locator(".defn.exact[data-decl='Toy.IsEven']").count(), 1);
  cmp = await compareStage(pg, "review-order", TOY.release, REVIEW_KEY, "def:Toy.triangle", "T:def:even");
  await cmp.locator(".defn.readable[data-decl='Toy.triangle'] .eq").first().waitFor();
  assert.deepEqual((await cmp.locator(".defn.readable[data-decl='Toy.triangle'] .eq").allTextContents()).map((t) => t.replace(/\s+/g, " ").trim()), reader.triangle);
  // A linked definition claim of the structure fixture, reviewed as one unit: both definitions.
  cmp = await compareStage(pg, "structure", SHAPE.release, REVIEW_SHAPE, "link:def:multiple", "P:def:multiple");
  await cmp.locator(".defn.readable[data-decl='Shape.fib'] .eq").first().waitFor();
  assert.equal(await cmp.locator(".defn.readable[data-decl='Shape.MultipleAbove']").count(), 1);
  assert.equal(await cmp.locator(".defn.readable[data-decl='Shape.fib'] .eq").count(), 3);
});

// #77: a definition opened from a row opens below that row: the paper's bound, the theorem and the
// selected sub-term stay on the page, on a desktop, a short desktop and a phone.
for (const [width, height, where] of [[1300, 900, "claim"], [1300, 560, "claim"], [1300, 560, "read"], [390, 844, "read"]]) {
  await check(`a definition opened from a row keeps the paper's bound, the theorem and the selection (${where}, ${height}px high)`, width, async (pg) => {
    const page = where === "claim" ? `claim/${encodeURIComponent("P:thm:jet")}` : `read/P/${encodeURIComponent("P:thm:jet")}`;
    await pg.goto(origin + `/structure/#/r/${SHAPE.release}/${page}`);
    const cmp = pg.locator(".cmp");
    const hyp = cmp.locator(".stmt [data-row]").filter({ has: pg.locator("[data-slot=readable]", { hasText: "JetBound(f, S, n + 5, C)" }) });
    await hyp.waitFor();
    await hyp.locator("[data-slot=readable] .m.pick[data-k='op'] > .o", { hasText: "+" }).first().click();
    const picked = (await hyp.locator("[data-slot=readable] .in").allTextContents()).join("");
    assert.match(picked, /^\(?n \+ 5\)?$/);
    await hyp.locator("[data-slot=readable] .ex .r", { hasText: /^JetBound$/ }).first().click();
    const insp = hyp.locator(".inspection");
    await insp.locator(".decl.inspector .defn.readable .body").first().waitFor();
    assert.match((await insp.textContent()).replace(/\s+/g, " "), /∀ \(j : Nat\), j ≤ k → ∀ \(x : Nat\), S x → f j x ≤ C/, "the definition's own bound");
    assert.equal((await hyp.locator("[data-slot=readable] .in").allTextContents()).join(""), picked, "the selected sub-term stays selected");
    // The exact Lean writes the argument in brackets.
    assert.equal((await cmp.locator(".exact-pane .exact > pre .in").allTextContents()).join("").replace(/^\((.*)\)$/, "$1"), picked, "in the exact statement too");
    const passage = cmp.locator(".paper .excerpt");
    assert.match(await passage.textContent(), /first\s*n\s*\+\s*5/);
    for (const [what, loc] of [["the paper's passage", passage], ["the claim", pg.locator("h1")], ["the theorem's row", hyp.locator("[data-slot=readable]")], ["its conclusion", cmp.locator(".stmt .concl")]])
      assert.ok(await loc.isVisible(), what + " stays on the page");
    const inView = (loc) => loc.evaluate((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.bottom > 0 && r.top < innerHeight; });
    assert.ok(await inView(insp), "the definition is in view");
    if (width > 800) assert.ok(await inView(passage), "the paper's bound is in view beside it");
    // Back closes it and leaves the selection; Forward opens it again in its place.
    await pg.goBack();
    await insp.waitFor({ state: "detached" });
    assert.equal((await hyp.locator("[data-slot=readable] .in").allTextContents()).join(""), picked);
    await pg.goForward();
    await insp.locator(".decl.inspector").waitFor();
    assert.ok(await pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "no sideways scroll");
    if (process.env.SHOTS) await pg.screenshot({ path: path.join(process.env.SHOTS, `inspect-${where}-${width}x${height}.png`) });
  }, height);
}

// #77: pins. A property pinned on one object stays with it while another is opened, and is not
// shown for another claim's object of the same name, nor in another audit.
await check("a pinned property stays with its own witness, claim and audit", 1300, async (pg) => {
  const claimPage = (id) => pg.evaluate(([r, c]) => { location.hash = `#/r/${r}/claim/${encodeURIComponent(c)}`; }, [SHAPE.release, id]);
  await pg.goto(origin + `/structure/#/r/${SHAPE.release}/claim/${encodeURIComponent("P:thm:two-solutions")}`);
  // The two solutions s and t are introduced together, so they share one row (#70); each
  // property is its own object's.
  const row = pg.locator(".stmt [data-row='b:1']");
  const s = row, t = row;
  assert.equal(await pg.locator(".stmt [data-row='b:2']").count(), 0);
  await row.locator(".prop[data-field='start'] button.origin").nth(0).click();
  const sPanel = row.locator(".inspection", { hasText: "s.start" });
  await sPanel.waitFor();
  assert.match((await sPanel.textContent()).replace(/\s+/g, " "), /s\.start : s\.path 0 = d/);
  assert.match(await sPanel.textContent(), /A field of the given object s: part of what the statement is given/);
  assert.match(await sPanel.textContent(), /Field start of Shape\.Solution, inherited from Shape\.Base/);
  await sPanel.getByRole("button", { name: "Pin" }).click();
  assert.equal(await sPanel.getByRole("button", { name: "Pinned" }).getAttribute("aria-pressed"), "true");
  // The other witness's property opens beside the row; the pin stays with s.
  await t.locator(".prop[data-field='start'] button.origin").nth(1).click();
  const tPanel = t.locator(".inspection:not(.pinned)");
  await tPanel.waitFor();
  assert.match((await tPanel.textContent()).replace(/\s+/g, " "), /t\.start : t\.path 0 = d/);
  assert.equal(await s.locator(".inspection.pinned").count(), 1, "s's property is still open");
  assert.match((await s.locator(".inspection.pinned").textContent()).replace(/\s+/g, " "), /s\.start : s\.path 0 = d/);
  assert.doesNotMatch((await s.locator(".inspection.pinned").textContent()).replace(/\s+/g, " "), /t\.start/, "t's is not pinned");
  await tPanel.locator(".back").click();
  await tPanel.waitFor({ state: "detached" });
  assert.equal(await s.locator(".inspection.pinned").count(), 1);
  // Another claim's solution s, with its own property start: the pin is not shown there.
  await claimPage("P:thm:supplied");
  await pg.locator("h1", { hasText: "Theorem 4" }).waitFor();
  await pg.locator(".stmt [data-row='b:1'] .prop[data-field='start']").waitFor();
  assert.equal(await pg.locator(".inspection").count(), 0, "no pin of another claim's object");
  await claimPage("P:thm:two-solutions");
  await pg.locator(".stmt [data-row='b:1'] .inspection.pinned").waitFor();
  // A pin made in one audit of a paper is not shown in another audit of it.
  await pg.goto(origin + `/combined/?project=${encodeURIComponent(CA)}#/r/paper/read/P/P%3Atheorem-1`);
  await pg.locator(".claim-view .chipbtn").click();
  const details = pg.locator(".claim-view .inspection[data-kind='details']");
  await details.waitFor();
  await details.getByRole("button", { name: "Pin" }).click();
  await pg.locator(".claim-view .crumbs .back").click();
  assert.equal(await pg.locator(".claim-view .inspection.pinned[data-kind='details']").count(), 1, "pinned in this audit");
  await pg.selectOption(FORMAL, CB);
  await pg.waitForFunction(() => document.querySelector(".claim-view [data-status]")?.getAttribute("data-status") === "formal.open");
  assert.equal(await pg.locator(".claim-view .inspection").count(), 0, "not in the other audit");
  await pg.selectOption(FORMAL, CA);
  await pg.locator(".claim-view .inspection.pinned[data-kind='details']").waitFor();
});

// #77: the review input boundary. The reader draws what people recorded about a claim, attributed;
// independent Compare is given the complete mathematics and none of it, in its data (nothing is
// fetched or written to the page and hidden); after the verdict the later stage shows it.
await check("independent Compare is given the complete mathematics and no prior interpretation", 1300, async (pg) => {
  const fetched = [];
  pg.on("request", (r) => fetched.push(new URL(r.url()).pathname));
  await pg.goto(origin + `/toycmp/#/r/${TOY.release}/read/T/${encodeURIComponent("T:thm:even-add")}`);
  const reader = pg.locator(".claim-view .cmp");
  await reader.locator(".stmt [data-row='b:0'] .pcell .aligned").waitFor();
  assert.match(await reader.getByRole("combobox", { name: "Rows" }).locator("option:checked").textContent(), /Aligned with the paper by A Auditor/);
  assert.match((await reader.locator(".stmt [data-row='b:0'] .pcell").textContent()).replace(/\s+/g, " "),
    /SYNTHETIC-PASSAGE: if a and b are even natural numbers\s*ab\s*for every: SYNTHETIC-REQUIREMENT: a and b, even natural numbers\s*corresponds · Toy\.PaperSpec\.thm_even_add \(variable\); Toy\.PaperSpec\.thm_even_add \(variable\) · recorded by human:A-Auditor/);
  assert.equal(await reader.locator(".stmt [data-row='b:1']").count(), 0, "a and b share the row of a");
  assert.match(await reader.locator(".stmt [data-row='c'] .pcell").textContent(), /then a \+ b is even[\s\S]*sum/);
  assert.match(await reader.locator(".stmt [data-row='b:2'] .pcell").textContent(), /Not aligned with the paper in this reading/);
  assert.equal(await reader.locator(".paper.whole .excerpt").count(), 1, "the printed passage once, whole");
  assert.ok(await reader.locator(".paper [data-sym]").count() > 0, "and the symbol links");
  // #74: the reading's finding at the row its alignment names, and the author's correspondence field.
  assert.match(await reader.locator(".stmt [data-row='c'] [data-finding='f-sum']").textContent(), /SYNTHETIC-FINDING: the conclusion is the paper's/);
  assert.match(await reader.locator("[data-review-field='Toy.PaperSpec.thm_even_add']").textContent(), /both quantifiers/);
  // The Lean's own rows beside the whole passage, on request.
  await reader.getByRole("combobox", { name: "Rows" }).selectOption("none");
  await reader.locator(".grid > section.lean").waitFor();
  assert.equal(await reader.locator(".pcell").count(), 0);

  fetched.length = 0;
  const cmp = await compareStage(pg, "toycmp", TOY.release, REVIEW_KEY, "spec:Toy.PaperSpec.thm_even_add", "T:thm:even-add");
  await cmp.locator(".stmt .ribbon > li").first().waitFor();
  // The complete mathematics: the passage, every row, the conclusion and the exact statement.
  await cmp.locator(".paper .excerpt .katex").first().waitFor();
  assert.match(await cmp.locator(".paper .excerpt").textContent(), /are even natural numbers/);
  assert.equal(await cmp.locator(".stmt .ribbon > li").count(), 3);
  assert.match(await cmp.locator(".stmt .concl").textContent(), /IsEven\(a \+ b\)/);
  assert.match(await cmp.locator(".exact-pane .exact pre").textContent(), /∀ \(a b : Nat\), Toy\.IsEven a → Toy\.IsEven b → Toy\.IsEven \(a \+ b\)/);
  // Without anything people recorded: no symbol link, no alignment, no row pairing.
  assert.equal(await cmp.locator("[data-sym], .pcell, [data-alignment], select[aria-label='Rows'], .linkby").count(), 0);
  // A definition opened from its row comes without its review or the paper definition linked to it.
  await cmp.locator(".stmt [data-row='b:2'] [data-slot=readable] .ex .r", { hasText: /^IsEven$/ }).click();
  const insp = cmp.locator(".stmt [data-row='b:2'] .inspection");
  await insp.locator(".decl.inspector").waitFor();
  await insp.locator("details.extra summary").click();
  await pg.waitForLoadState("networkidle");
  const html = await pg.evaluate(() => document.body.innerHTML);
  for (const absent of ["A-Referee", "A-Auditor", "SYNTHETIC-NOTE", "SYNTHETIC-PASSAGE", "SYNTHETIC-REQUIREMENT", "a.referee", "Paper · Definition",
                        "SYNTHETIC-FINDING", "both quantifiers", "Correspondence", "SYNTHETIC-CONNECTION", "SYNTHETIC-COMPUTED", "definitionally equal"])
    assert.ok(!html.includes(absent), `${absent} is not on the page`);
  assert.equal(await cmp.locator(".row-findings, [data-finding], [data-review-field]").count(), 0, "no finding or author's note in Compare");
  assert.equal(await cmp.locator(".row-connections, [data-connection]").count(), 0, "no connection between objects, recorded or computed, in Compare");
  assert.deepEqual(fetched.filter((p) => p.includes("/data/work/")), [], "nor fetched");
  await insp.locator(".back").click();
  // After the verdict, the later stage shows what people recorded, attributed.
  await pg.getByRole("textbox", { name: "Comparison", exact: true }).fill("A synthetic comparison.");
  await pg.getByRole("button", { name: "Matches the paper", exact: true }).click();
  await pg.getByRole("radio", { name: "Faithful", exact: true }).check();
  await pg.getByRole("button", { name: "Record verdict and show the author's review" }).click();
  await cmp.locator(".paper [data-sym]").first().waitFor();
  await cmp.locator(".stmt [data-row='b:0'] .pcell .aligned").waitFor();
  await cmp.locator(".stmt [data-row='c'] [data-finding='f-sum']").waitFor();
  await cmp.locator(".stmt [data-row='b:0'] .row-connections [data-origin='recorded']").waitFor();
  await cmp.locator(".stmt [data-row='c'] .row-connections [data-origin='computed']").waitFor();
});

// #549: each object's connections beside its row, with relation, conditions and support, recorded
// and computed ones marked apart; one that changed since it was recorded is never placed at a
// row; the chain from one object to another on request.
for (const width of [1300, 390]) {
  await check("an object's connections are beside its row, and the chain on request", width, async (pg) => {
    await pg.goto(origin + `/toycmp/#/r/${TOY.release}/read/T/${encodeURIComponent("T:thm:even-add")}`);
    const cmp = pg.locator(".claim-view .cmp");
    const rowA = cmp.locator(".stmt [data-row='b:0'] .row-connections");
    await rowA.waitFor();
    const conns = async (loc) => loc.locator("[data-connection]").evaluateAll((cs) => cs.map((c) => [c.dataset.origin, c.dataset.state || "", c.textContent.replace(/\s+/g, " ").trim()]));
    assert.deepEqual(await conns(rowA), [["recorded", "current",
      "Recorded a of Toy.PaperSpec.thm_even_add and a in the proof of Toy.Acceptance.thm_even_add are equal, when SYNTHETIC-CONNECTION: as the proof introduces it, by ha inside the proof of Toy.Acceptance.thm_even_add. Recorded by A Auditor"]]);
    // The conclusion's sub-term, with the connection the build computed, marked apart.
    assert.deepEqual(await conns(cmp.locator(".stmt [data-row='c'] .row-connections")), [["computed", "",
      "Computed `Toy.IsEven (a + b)` in Toy.PaperSpec.thm_even_add and h in the proof of Toy.Acceptance.thm_even_add are definitionally equal, when SYNTHETIC-COMPUTED, unfolding Toy.IsEven. Computed from the Lean's terms"]]);
    // The row of b, whose connection changed since it was recorded, has none: that one is with the
    // whole claim, with what changed, and so is the one between objects of Lean not shown here.
    assert.equal(await cmp.locator(".stmt [data-row='b:2'] .row-connections, .stmt [data-row='b:3'] .row-connections").count(), 0);
    const whole = cmp.locator(".row-connections[data-connections-at='claim']");
    const rest = await conns(whole);
    assert.deepEqual(rest.map(([o, st]) => [o, st]), [["recorded", "stale"], ["computed", ""]]);
    assert.match(rest[0][2], /b of Toy\.PaperSpec\.thm_even_add and b in the proof of Toy\.Acceptance\.thm_even_add are one witness\. Recorded by A Auditor · changed since it was recorded Changed: Toy\.PaperSpec\.thm_even_add: variable 1 is now c : Nat, not b : Nat.*Not placed at a row/);
    assert.match(rest[1][2], /a in the proof of Toy\.Acceptance\.thm_even_add and n of Toy\.IsEven applied in Toy\.Acceptance\.thm_even_add are equal, by Toy\.IsEven applied in Toy\.Acceptance\.thm_even_add\. Computed from the Lean's terms Its objects are in Lean this comparison does not show/);
    // The chain, on request: from a, through the recorded connection to the proof's a, then the
    // computed one to the argument of Toy.IsEven.
    assert.equal(await rowA.locator("[data-chain-step]").count(), 0, "only on request");
    await rowA.locator("details.chain > summary").click();
    assert.match(await rowA.locator(".pick").textContent(), /From a of Toy\.PaperSpec\.thm_even_add/);
    const to = rowA.getByRole("combobox", { name: "Chain to" });
    assert.deepEqual((await to.locator("option").allTextContents()).map((t) => t.trim()),
      ["a in the proof of Toy.Acceptance.thm_even_add", "n of Toy.IsEven applied in Toy.Acceptance.thm_even_add"]);
    await to.selectOption({ label: "n of Toy.IsEven applied in Toy.Acceptance.thm_even_add" });
    const steps = rowA.locator("[data-chain-step]");
    await pg.waitForFunction(() => document.querySelectorAll(".stmt [data-row='b:0'] [data-chain-step]").length === 2);
    assert.deepEqual(await steps.evaluateAll((ls) => ls.map((l) => l.dataset.origin)), ["recorded", "computed"]);
    assert.match(await steps.nth(0).textContent(), /^a of Toy\.PaperSpec\.thm_even_add and a in the proof of Toy\.Acceptance\.thm_even_add are equal, when SYNTHETIC-CONNECTION/);
    assert.match(await steps.nth(1).textContent(), /are equal, by Toy\.IsEven applied in Toy\.Acceptance\.thm_even_add\. Computed from the Lean's terms$/);
    assert.match(await rowA.locator(".chain").textContent(), /Its steps come from more than one record/);
    if (width < 500) assert.ok(await pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "no sideways scroll");
    const [scroll, client] = await pg.locator(".claim-view").evaluate((v) => [v.scrollWidth, v.clientWidth]);
    assert.ok(scroll <= client + 1, `the comparison stays inside the claim view (${scroll} > ${client})`);
  });
}

// #74: findings at the paper and Lean clauses they explain, each through an alignment of its own
// reading, attributed; what no alignment places stays on the whole claim. A proof step's finding
// is the step's, and moving to another claim takes each claim's findings with it.
for (const width of [1300, 390]) {
  await check("findings are shown at the clauses they explain", width, async (pg) => {
    const go = (id) => pg.evaluate(([r, c]) => { location.hash = `#/r/${r}/read/T/${encodeURIComponent(c)}`; }, [TOY.release, id]);
    await pg.goto(origin + `/toyfind/#/r/${TOY.release}/read/T/${encodeURIComponent("T:prop:pred")}`);
    const cmp = pg.locator(".claim-view .cmp");
    const corrected = cmp.locator(".block[data-spec='Toy.PaperSpec.prop_pred_pos']");
    const pos = corrected.locator(".stmt [data-row='b:0'] [data-finding='f-pos']");
    await pos.waitFor();
    // The added 0 < n at its clause only: the row of n and its condition, in the corrected clause.
    assert.equal(await cmp.locator("[data-finding='f-pos']").count(), 1);
    assert.equal(await cmp.locator(".block[data-spec='Toy.PaperSpec.prop_pred'] [data-finding]").count(), 0, "not at the printed clause");
    assert.equal(await corrected.locator(".stmt [data-row='c'] [data-finding='f-pos']").count(), 0, "not at its conclusion");
    const text = words(await pos.textContent());
    assert.match(text, /^An additional assumption difference: a difference paper every natural number n; Lean 0 < n · transport inspected: the printed clause, refuted at n = 0/);
    assert.match(text, /The correction adds 0 < n; the printed clause has none\./);
    // Its passage is beside the row, the rows being paired with this reading: named, not printed again.
    assert.match(text, /Paper: pos assumption: n is positive · toy\.tex:50 \(proposed correction\) Lean:/);
    assert.match(await corrected.locator(".stmt [data-row='b:0'] .pcell").textContent(), /SYNTHETIC-CORRECTION: for every positive n/);
    assert.match(text, /Lean: h1 : 0 < n in Toy\.PaperSpec\.prop_pred_pos, an assumption · an additional assumption of the Lean/);
    assert.match(text, /By A Auditor, informed investigation/);
    // A second auditor's finding at the same clause, attributed apart; named, not repeated, at the
    // other row it concerns.
    const changed = readingWords("changed", "direct");
    assert.match(words(await corrected.locator(".stmt [data-row='b:0'] [data-finding='f-pos2']").textContent()), new RegExp("^" + changed + ".*By B Auditor, informed investigation"));
    assert.equal(words(await corrected.locator(".stmt [data-row='c'] [data-finding-ref='f-pos2']").textContent()),
      `Also concerns this row: “${changed}”, by B Auditor, explained at the row of n in prop_pred_pos.`);
    // With the Lean's own rows, the finding prints its passage.
    await cmp.getByRole("combobox", { name: "Rows" }).selectOption("none");
    await cmp.locator(".grid > section.lean").waitFor();
    assert.match(words(await pos.textContent()), /toy\.tex:50 \(proposed correction\) SYNTHETIC-CORRECTION: for every positive n Lean:/);
    assert.equal(await cmp.locator("[data-finding='f-pos']").count(), 1, "still at its row");
    // The finding on no requirement is the whole claim's.
    assert.match(words(await cmp.locator(".row-findings.claim [data-finding='f-whole']").textContent()), new RegExp("^" + changed + " The corrected clause states the claim for positive n\\."));
    assert.equal(await cmp.locator(".row-findings.claim [data-finding]").count(), 1);
    if (width < 500) assert.ok(await pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "no sideways scroll");
    if (process.env.SHOTS) await pos.screenshot({ path: path.join(process.env.SHOTS, `finding-pred-${width}.png`) });

    // The uniform bound: its natural constant in its output role; one coverage with three bases at
    // the conclusion; a finding made against an earlier statement stays on the whole claim.
    await go("T:thm:bound");
    const c = cmp.locator(".block[data-spec='Toy.PaperSpec.thm_bound'] .stmt [data-row='b:0'] [data-finding='f-c']");
    await c.waitFor();
    assert.equal(await cmp.locator("[data-finding='f-pos'], [data-finding='f-whole']").count(), 0, "the other claim's findings went with it");
    assert.equal(words(await c.locator(".head").textContent()), "C : Nat is the type of the constant the statement produces: an output, not a hypothesis.",
      "a finding that records a note only is headed by it");
    assert.match(words(await c.textContent()), /Lean: C : Nat in Toy\.PaperSpec\.thm_bound, the type of an object the statement produces · corresponds/);
    const concl = cmp.locator(".block[data-spec='Toy.PaperSpec.thm_bound'] .stmt [data-row='c']");
    assert.deepEqual((await concl.locator("[data-finding] .head").allTextContents()).map(words),
      [readingWords("full", "direct"), readingWords("full", "reviewed_composition"), readingWords("full", "checked_bridge")]);
    assert.match(words(await concl.locator("[data-finding='f-arg']").textContent()), /Lean has not checked this combination|Next step/);
    const old = cmp.locator(".row-findings.claim [data-finding='f-old']");
    assert.match(words(await old.textContent()), /Lean: n : Nat in Toy\.PaperSpec\.thm_bound · corresponds · its statement changed since this was recorded/);
    assert.match(words(await old.textContent()), /what it rests on changed since it was recorded/);
    assert.equal(await cmp.locator("[data-finding='f-step']").count(), 0, "the proof step's finding is not the theorem's");
    if (process.env.SHOTS) await cmp.screenshot({ path: path.join(process.env.SHOTS, `finding-bound-${width}.png`) });

    // Equation (3), a proof step of the bound, with its own finding.
    await go("T:eq:bound-range");
    const step = cmp.locator(".row-findings.claim [data-finding='f-step']");
    await step.waitFor();
    assert.match(words(await step.textContent()), /^The printed step: false as printed It fails at k = 0, n = 1/);
    assert.equal(await cmp.locator("[data-finding='f-c'], [data-finding='f-direct']").count(), 0);
    // The full record is still listed with the audit's readings.
    assert.equal(await pg.locator(".claim-view .published-work [data-kind='finding']").count(), 1);
  });
}

// #499: a difference recorded as resolved by a checked bridge that Lean did not check at export
// reads as recorded, with why, at its clause and with the audit's readings; never as resolved.
await check("a checked bridge Lean does not check reads as recorded, not resolved", 1300, async (pg) => {
  await pg.goto(origin + `/toyfindbridge/#/r/${TOY.release}/read/T/${encodeURIComponent("T:eq:bound-range")}`);
  const res = pg.locator(".claim-view .cmp .row-findings.claim [data-finding='f-res']");
  await res.waitFor();
  const recorded = "recorded as resolved by a checked bridge; Lean does not check it now: no Lean project to check the bridge against";
  const text = words(await res.textContent());
  assert.match(text, /^A domain difference: recorded as resolved; Lean does not check its bridge now /);
  assert.ok(text.includes("paper k ≥ 0; Lean 1 ≤ k · " + recorded), text);
  assert.equal(await res.locator(".diff [data-bridge=unchecked]").count(), 1);
  const pub = pg.locator(".claim-view .published-work [data-kind='finding']", { hasText: "SYNTHETIC-BRIDGE" });
  const ptext = words(await pub.textContent());
  assert.match(ptext, /^A domain difference: recorded as resolved; Lean does not check its bridge now/);
  assert.ok(ptext.includes(recorded), ptext);
  for (const t of [text, ptext]) assert.ok(!/resolved by checked bridge|difference: resolved/.test(t), t);
});

// #77: on a desktop, a short desktop and a phone, the comparison keeps its complete content, its
// sources, keyboard operation and the browser's history.
for (const [width, height] of [[1300, 900], [1300, 520], [390, 844]]) {
  await check(`the comparison keeps its content, sources, keyboard and history (${width}x${height})`, width, async (pg) => {
    await pg.goto(origin + `/toy/#/r/${TOY.release}/read/T/${encodeURIComponent("T:thm:even-add")}`);
    const cmp = pg.locator(".claim-view .cmp");
    await cmp.locator(".stmt .ribbon > li").first().waitFor();
    assert.equal(await cmp.locator(".stmt .ribbon > li").count(), 3, "every row");
    for (const [what, loc] of [["the conclusion", cmp.locator(".stmt .concl")], ["the exact statement", cmp.locator(".exact-pane .exact pre")], ["the passage", cmp.locator(".paper .excerpt")]]) {
      await loc.scrollIntoViewIfNeeded();
      assert.ok(await loc.isVisible(), what);
    }
    // The source of the passage and of the Lean, on request.
    await cmp.locator(".paper summary", { hasText: "LaTeX source" }).click();
    assert.match(await cmp.locator(".paper .rawsrc pre").textContent(), /\\begin\{theorem\}|even/);
    // A reference opens by keyboard; focus moves into the inspection, and Escape returns it.
    const ref = cmp.locator(".stmt [data-row='b:2'] [data-slot=readable] .ex .r", { hasText: /^IsEven$/ });
    await ref.focus();
    await pg.keyboard.press("Enter");
    const insp = cmp.locator(".inspection");
    await insp.locator(".decl.inspector").waitFor();
    assert.equal(await insp.locator(".back").evaluate((e) => e === document.activeElement), true, "focus is in the inspection");
    await insp.locator("details.extra summary").click();
    assert.match(await insp.locator(".extra").textContent(), /Toy\.Defs/, "the declaration's source");
    await pg.keyboard.press("Escape");
    await insp.waitFor({ state: "detached" });
    assert.equal(await ref.evaluate((e) => e === document.activeElement), true, "focus is back on the reference");
    // Back and Forward close and reopen it.
    await ref.click();
    await insp.locator(".decl.inspector").waitFor();
    await pg.goBack();
    await insp.waitFor({ state: "detached" });
    await pg.goForward();
    await insp.locator(".decl.inspector").waitFor();
    assert.ok(await pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "no sideways scroll");
  }, height);
}

await check("search supports Tab and Enter, definition targets and Escape", 1300, async (pg) => {
  await pg.goto(origin + "/toy/");
  const input = pg.getByRole("combobox", { name: "Search claims and definitions" });
  await input.fill("even");
  await pg.locator(".search [role=option]").first().waitFor();
  await input.press("Tab");
  await pg.keyboard.press("Enter");
  await pg.locator(".claim-view h1").waitFor();
  await input.fill("Toy.IsEven");
  const definition = pg.locator(".search [role=option]").filter({ has: pg.locator("code", { hasText: "Toy.IsEven" }) });
  await definition.focus(); await definition.press("Enter");
  await pg.locator(".crumbs").waitFor();
  assert.match(pg.url(), /inspect=Toy.IsEven/);
  assert.match(await pg.locator(".decl.inspector:visible").first().textContent(), /Toy.IsEven/);
  await input.fill("even"); await input.press("Escape");
  assert.equal(await pg.locator(".search .results").count(), 0);
});

await check("canonical paper search follows the selected project", 1300, async (pg) => {
  await pg.goto(origin + "/paper/?project=beta%2Fproject-b");
  const search = pg.getByRole("combobox", { name: "Search claims and definitions" });
  await search.fill("B.three");
  await pg.locator(".search [role=option]").first().waitFor();
  await search.press("Enter");
  await pg.waitForFunction(() => document.querySelector(".claim-view")?.textContent.includes("B.three"));
  assert.deepEqual(await panelNames(pg), ["B.three"]);
});

await check("menus dismiss with Escape and return focus", 390, async (pg) => {
  await toyClaim(pg, "T:thm:even-add");
  const more = pg.getByRole("button", { name: "More", exact: true });
  await more.click(); await pg.keyboard.press("Tab"); await pg.keyboard.press("Escape");
  assert.equal(await more.getAttribute("aria-expanded"), "false");
  assert.equal(await more.evaluate((e) => e === document.activeElement), true);
});

await check("browser Back and Forward restore definition inspection", 1300, async (pg) => {
  await toyClaim(pg, "T:thm:even-add");
  const before = pg.url();
  const reference = pg.locator(".claim-view .lean a.r", { hasText: "Toy.IsEven" }).first();
  assert.match(await reference.getAttribute("href"), /inspect=Toy.IsEven/);
  await reference.click(); await pg.locator(".crumbs").waitFor();
  await pg.goBack(); await pg.waitForSelector(".view h1"); assert.equal(pg.url(), before);
  await pg.goForward(); await pg.locator(".crumbs").waitFor();
  assert.match(await pg.locator(".decl.inspector:visible").first().textContent(), /Toy.IsEven/);
});

await check("late claim responses cannot overwrite a newer selection", 1300, async (pg) => {
  let finish, started;
  const wait = new Promise((r) => finish = r), requested = new Promise((r) => started = r);
  await pg.route("**/toy/data/claims/*even-add*", async (route) => { started(); await wait; await route.continue(); });
  await pg.goto(origin + `/toy/#/r/${TOY.release}/read/T/T%3Athm%3Aeven-add`);
  await requested;
  await pg.evaluate((release) => location.hash = `#/r/${release}/read/T/T%3Athm%3Abound`, TOY.release);
  await pg.locator(".claim-view h1", { hasText: "Theorem 2.5" }).waitFor();
  finish(); await pg.waitForLoadState("networkidle");
  assert.match(await pg.locator(".claim-view h1").textContent(), /Theorem 2.5/);
});

await check("failed claim loads can be retried", 1300, async (pg) => {
  let attempts = 0;
  await pg.route("**/toy/data/claims/*even-add*", (route) => ++attempts === 1 ? route.fulfill({ status: 503, body: "Unavailable" }) : route.continue());
  await pg.goto(origin + `/toy/#/r/${TOY.release}/read/T/T%3Athm%3Aeven-add`);
  await pg.locator(".claim-view").getByRole("button", { name: "Try again" }).click();
  await pg.locator(".claim-view h1").waitFor(); assert.equal(attempts, 2);
});

await check("names in module docstrings that nothing declares are listed, dismissals shown", 1300, async (pg) => {
  const mk = (name, line, dismissed) => ({ id: `module-doc-name:Toy.Defs:${name}`, tier: "warning", code: "module-doc-name", subject: "Toy.Defs", trigger: name,
    message: `Toy/Defs.lean:${line}: module docstring names ${name}, which is not declared`, ...(dismissed ? { dismissed } : {}) });
  const general = [mk("Toy.gone_lemma", 7), mk("Toy.old_bound", 8, { by: "auditor", rationale: "kept as a pointer" })];
  await pg.route("**/toy/data/index.json", (r) => r.fulfill({ contentType: "application/json", body: JSON.stringify({ ...TOY, findings: { ...TOY.findings, general } }) }));
  await pg.goto(origin + "/toy/");
  const banner = pg.locator("details.docnames");
  assert.match(await banner.locator("summary").textContent(), /^Warning: 1 name\(s\) in module docstrings are not declared .*\(1 dismissed\)$/);
  await banner.locator("summary").click();
  const items = await banner.locator("li").allTextContents();
  assert.equal(items.length, 2);
  assert.match(items[0], /Toy\/Defs.lean:7: module docstring names Toy.gone_lemma, which is not declared/);
  assert.match(items[1], /dismissed by auditor: “kept as a pointer”/);
});

await check("contents close after a mobile selection", 390, async (pg) => {
  await pg.goto(origin + "/paper/");
  await pg.getByRole("button", { name: "Contents", exact: true }).click();
  assert.equal(await pg.getByRole("button", { name: "Contents", exact: true }).getAttribute("aria-expanded"), "true");
  await pg.locator("dialog[open] a", { hasText: "Theorem 3" }).click();
  await pg.locator(".claim-view h1").waitFor();
  assert.equal(await pg.locator("dialog[open]").count(), 0);
  assert.equal(await pg.locator(".claim-view").evaluate((e) => e === document.activeElement), true);
});

await check("PDF text, links, page search and zoom work together", 1300, async (pg) => {
  await pg.goto(origin + "/long/");
  await pg.locator(".textLayer span", { hasText: "Alpha theorem" }).first().waitFor();
  assert.equal(await pg.locator(".pdf-links a").first().getAttribute("href"), "https://example.org/paper");
  await pg.getByRole("searchbox", { name: "Find in paper" }).fill("page 15.");
  await pg.getByRole("button", { name: "Find", exact: true }).click();
  await pg.waitForFunction(() => document.querySelector(".find-status")?.textContent.includes("1 of 1"));
  assert.equal(await pg.getByRole("spinbutton", { name: "Page number" }).inputValue(), "15");
  await pg.getByRole("combobox", { name: "PDF zoom" }).selectOption("1.5");
  // The zoom keeps the page the reader was on.
  await pg.locator('[data-page="15"] .textLayer span').first().waitFor();
  await pg.waitForTimeout(300);
  assert.equal(await pg.getByRole("spinbutton", { name: "Page number" }).inputValue(), "15", "the zoom keeps the page");
  const top15 = await pg.locator('[data-page="15"]').evaluate((e) => e.getBoundingClientRect().top - e.closest(".pdf").parentElement.getBoundingClientRect().top);
  assert.ok(top15 >= 0 && top15 < 300, `page 15 stays at the top of the view (${top15})`);
  // A page number typed while the view moves is the one opened.
  await pg.getByRole("spinbutton", { name: "Page number" }).fill("2");
  await pg.locator(".pdf").evaluate((e) => { e.parentElement.scrollTop += 40; });
  await pg.waitForTimeout(300);
  assert.equal(await pg.getByRole("spinbutton", { name: "Page number" }).inputValue(), "2", "the page tracker leaves a typed number alone");
  await pg.getByRole("spinbutton", { name: "Page number" }).press("Tab");
  await pg.locator('[data-page="2"] .textLayer span').first().waitFor();
  assert.ok((await pg.locator(".band").first().boundingBox()).width <= 32, "claim marker occupies the margin");
});

await check("expression controls have names and the paper's pages scroll by keyboard", 1440, async (pg) => {
  await toyClaim(pg, "T:thm:even-add");
  const empty = await pg.locator(".lean [role=button]").evaluateAll((es) => es.filter((e) => !/[\p{L}\p{N}∀∃∈≤≥=+×→↔∧∨¬]/u.test(e.textContent)).map((e) => e.textContent));
  assert.deepEqual(empty, []);
  // The paper's pages are a labelled region with a tab stop, which scrolls by keyboard.
  await pg.getByRole("button", { name: "Back to paper", exact: true }).click();
  const pages = pg.getByRole("region", { name: "Paper pages" });
  assert.equal(await pages.getAttribute("tabindex"), "0");
  assert.match(await pg.locator("#" + await pages.getAttribute("aria-describedby")).textContent(), /arrow keys, Page Up and Page Down/);
  await pg.locator(".pdf canvas").first().waitFor();
  // The pages take their width a frame after they are shown and scroll to the claim left; until
  // then the pane's position is not settled, so it is read once those frames are drawn.
  await frames(pg, 2);
  const scroller = await pages.evaluateHandle((e) => [e, e.parentElement].find((x) => x.scrollHeight > x.clientHeight));
  const top = await scroller.evaluate((e) => e.scrollTop);
  await pages.focus(); await pg.keyboard.press("PageDown");
  // The browser scrolls after the key, sooner or later on a loaded machine.
  const scrolled = await pg.waitForFunction(([e, from]) => e.scrollTop > from, [scroller, top], { timeout: 5000 })
    .then(() => true, () => false);
  assert.ok(scrolled, "Page Down scrolls the pages");
});

for (const scheme of ["light", "dark"]) await check(`${scheme} theme text meets contrast requirements`, 1300, async (pg) => {
  await pg.emulateMedia({ colorScheme: scheme }); await toyClaim(pg, "T:thm:even-add");
  const ratios = await pg.evaluate(() => {
    const style = getComputedStyle(document.documentElement);
    const luminance = (hex) => { const rgb = hex.trim().replace("#", "").replace(/^([0-9a-f])([0-9a-f])([0-9a-f])$/i, "$1$1$2$2$3$3").match(/../g).map((s) => parseInt(s, 16) / 255).map((v) => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4); return rgb[0] * .2126 + rgb[1] * .7152 + rgb[2] * .0722; };
    return [["--faint", "--bg"], ["--faint", "--surface-2"], ["--on-accent", "--accent"], ["--tier-warning", "--bg"], ["--tier-warning", "--surface"]].map(([a,b]) => { const x = luminance(style.getPropertyValue(a)), y = luminance(style.getPropertyValue(b)); return (Math.max(x,y)+.05)/(Math.min(x,y)+.05); });
  });
  assert.ok(ratios.every((r) => r >= 4.5), JSON.stringify(ratios));
  if (process.env.SHOTS) await pg.screenshot({ path: path.join(process.env.SHOTS, `theme-${scheme}.png`) });
});

await check("multi-page excerpts include both pages", 390, async (pg) => {
  await pg.goto(origin + "/long/#/r/paper/read/P/P%3Atheorem-2?compare=1");
  await pg.locator(".claim-view .crop canvas").last().waitFor();
  assert.equal(await pg.locator(".claim-view .crop canvas").count(), 2);
  assert.deepEqual(await pg.locator(".claim-view .crop .page-label").allTextContents(), ["Page 2", "Page 3"]);
});

await check("search retries after a failed index request", 1300, async (pg) => {
  let attempts = 0;
  await pg.route("**/toy/data/search.json", (r) => ++attempts === 1 ? r.fulfill({ status: 503 }) : r.continue());
  await pg.goto(origin + "/toy/");
  await pg.getByRole("combobox", { name: "Search claims and definitions" }).fill("even");
  await pg.locator(".search").getByRole("button", { name: "Try again" }).click();
  await pg.locator(".search [role=option]").first().waitFor(); assert.equal(attempts, 2);
});

await check("review opens the selected claim, keeps protocol order and exports a saved report", 390, async (pg) => {
  await pg.addInitScript(([unit, next]) => localStorage.setItem("prooflens-review:toy-paper", JSON.stringify({
    selection: { paper: "unrelated-paper", group: "sec:unrelated:1" },
    drafts: { [unit]: { stage: "read", reading: "A previously started blind draft." },
      [next]: { stage: "read", reading: "Preserve this other unfinished reading." } }
  })), [reviewUnits[1].id, reviewUnits[0].id]);
  await pg.goto(origin + `/review/#/r/${TOY.release}/read/T/T%3Athm%3Aeven-add`);
  await pg.getByRole("button", { name: "More", exact: true }).click();
  await pg.getByRole("link", { name: "Review it", exact: true }).click();
  await pg.getByRole("textbox", { name: "Your name" }).fill("Synthetic reviewer");
  await pg.getByRole("button", { name: "Start", exact: true }).click();
  await pg.locator(".review .unit .pnum").waitFor();
  assert.match(await pg.locator(".review .unit .pnum").textContent(), /Theorem 2.1/);
  await pg.locator(".review .unit .excerpt .katex").first().waitFor();
  assert.match(await pg.locator(".review .unit .excerpt").textContent(), /are even natural numbers/, "the statement as typeset from its source");
  assert.match(await pg.locator(".review .warn").textContent(), /prior exposure/);
  assert.equal(await pg.locator(".review .stmt").count(), 0);
  assert.equal(await pg.locator(".review .author").count(), 0);
  await pg.getByRole("textbox", { name: "Your reading", exact: true }).fill("Every pair of even natural numbers has an even sum.");
  await pg.getByRole("button", { name: "Lock my reading and show the Lean" }).click();
  await pg.locator(".review .stmt").waitFor();
  assert.equal(await pg.locator(".review .author").count(), 0);
  // The difficult cases are offered at step 2, closed until the reviewer opens them (#667, #674).
  const cases = pg.locator(".review details.difficult");
  assert.equal(await cases.count(), 1);
  assert.equal(await cases.getAttribute("open"), null, "closed until opened");
  await cases.locator("summary").click();
  assert.match(await cases.textContent(), /A grid in place of continuous time\. A condition stated at grid times/);
  assert.match(await cases.locator("a").getAttribute("href"), /docs\/REVIEWING\.md#difficult-cases$/);
  await pg.getByRole("textbox", { name: "Comparison", exact: true }).fill("The quantifiers and conclusion agree in this synthetic example.");
  await pg.getByRole("button", { name: "Matches the paper", exact: true }).click();
  await pg.getByRole("radio", { name: "Faithful", exact: true }).check();
  // The coverage is recorded with the verdict, from the values that agree with it, and its
  // basis separately; the author's review is still hidden.
  const coverage = pg.getByRole("combobox", { name: "Coverage of the claim", exact: true });
  assert.deepEqual(await coverage.locator("option").allTextContents(), ["Not recorded", "Every clause", "Part of the claim"]);
  await coverage.selectOption({ label: "Every clause" });
  await pg.getByRole("combobox", { name: "How it is supported", exact: true }).selectOption({ label: "By an argument combining Lean results" });
  await pg.getByRole("textbox", { name: "Your argument: how these results together give the claim" }).fill("The sum of two even numbers is even, applied once.");
  assert.equal(await pg.locator(".review .author").count(), 0);
  await pg.getByRole("button", { name: "Record verdict and show the author's review" }).click();
  await pg.locator(".review .author").waitFor();
  assert.match(await pg.locator(".review .unit").textContent(), /Your coverage: Every clause, by an argument combining Lean results/);
  // A judgement changed after the author's review (#665): its reason, and a revised verdict with
  // the detail it needs, before the report can be saved; the blind verdict stays as recorded.
  await pg.getByRole("checkbox", { name: "My judgement changed after reading the author's review" }).check();
  const save = pg.getByRole("button", { name: "Save report", exact: true });
  assert.ok(await save.isDisabled(), "a changed judgement says why");
  await pg.getByRole("textbox", { name: "Why your judgement changed" }).fill("The author's account reads the sum over integers.");
  assert.ok(!(await pg.getByRole("combobox", { name: "The verdict you would give now (optional)" }).locator("option").allTextContents()).includes("Faithful"),
            "the blind verdict is not offered again");
  await pg.getByRole("combobox", { name: "The verdict you would give now (optional)" }).selectOption({ label: "Narrower" });
  assert.ok(await save.isDisabled(), "a narrower verdict needs its detail");
  await pg.locator("#changed-detail").fill("Lean states it for natural numbers only.");
  await pg.getByRole("button", { name: "Save report", exact: true }).click();
  await pg.getByRole("button", { name: "Export reports (1 new)", exact: true }).waitFor();
  const report = await pg.evaluate(() => JSON.parse(localStorage.getItem("prooflens-review:toy-paper")).reports[0]);
  assert.deepEqual(report.unit.claims, ["T:thm:even-add"]);
  assert.equal(report.reading.revealed_by[0].what, "Lean");
  assert.equal(report.verdict.value, "faithful");
  assert.deepEqual({ ...report.changed_judgement, recorded_at: null }, {
    reason: "The author's account reads the sum over integers.", recorded_at: null,
    verdict: { group: "problem", value: "narrower", detail: "Lean states it for natural numbers only." } });
  assert.ok(report.author_review.shown_at <= report.changed_judgement.recorded_at);
  assert.deepEqual(report.correspondence, { coverage: "full", basis: "reviewed_composition",
                                            argument: "The sum of two even numbers is even, applied once." });
  assert.ok(report.reading.locked_at <= report.comparison.decided_at && report.comparison.decided_at <= report.author_review.shown_at);
  assert.equal(await pg.evaluate((id) => JSON.parse(localStorage.getItem("prooflens-review:toy-paper")).drafts[id].reading, reviewUnits[0].id), "Preserve this other unfinished reading.");
  const download = pg.waitForEvent("download");
  await pg.getByRole("button", { name: "Export reports (1 new)", exact: true }).click();
  const file = await download; const exported = JSON.parse(fs.readFileSync(await file.path()));
  assert.deepEqual(exported.reports[0], report);
});

// #473: on a static copy, Undo gives the report's unit back at step 3 as the engine's Undo does,
// so the report saved again records what the first one recorded, its checklist among it.
await check("on a static copy, Undo keeps what the report recorded, its checklist among it", 390, async (pg) => {
  await pg.goto(origin + `/review/#/r/${TOY.release}/review`);
  await pg.evaluate((k) => localStorage.setItem(k, JSON.stringify({ reviewer: { kind: "human", name: "Synthetic reviewer" } })), REVIEW_KEY);
  await pg.reload();
  const stored = () => pg.evaluate((k) => JSON.parse(localStorage.getItem(k)), REVIEW_KEY);
  await pg.getByRole("textbox", { name: "Your reading", exact: true }).fill("The bound holds for every natural number, with the printed constant.");
  await pg.getByRole("button", { name: "Lock my reading and show the Lean" }).click();
  await pg.getByRole("button", { name: "Quantifiers and their order: matches", exact: true }).click();
  await pg.getByRole("button", { name: "Constants: unsure", exact: true }).click();
  await pg.getByRole("textbox", { name: "Comparison", exact: true }).fill("The quantifiers agree; the constant is the printed one.");
  await pg.getByRole("button", { name: "Matches the paper", exact: true }).click();
  await pg.getByRole("radio", { name: "Faithful", exact: true }).check();
  await pg.getByRole("button", { name: "Record verdict and show the author's review" }).click();
  await pg.locator(".review .author").waitFor();
  await pg.getByRole("button", { name: "Save report", exact: true }).click();
  await pg.getByRole("button", { name: "Export reports (1 new)", exact: true }).waitFor();
  const [first] = (await stored()).reports;
  assert.deepEqual(first.comparison.checklist, { quantifiers: "matches", constants: "unsure" });
  await pg.getByRole("button", { name: "Undo last", exact: true }).click();
  await pg.getByRole("button", { name: "Save report", exact: true }).waitFor();
  const work = await stored();
  assert.deepEqual(work.reports, []);
  assert.deepEqual(work.drafts[first.unit.id].checklist, first.comparison.checklist, "the draft keeps the checklist");
  await pg.getByRole("button", { name: "Save report", exact: true }).click();
  await pg.getByRole("button", { name: "Export reports (1 new)", exact: true }).waitFor();
  const [second] = (await stored()).reports;
  assert.deepEqual(second, { ...first, submitted_at: second.submitted_at }, "the report saved again is the one taken back");
});

// #637: a broader statement the reviewer suspects false. The page offers the suspicion with a
// broader verdict only, asks why before the verdict can be recorded, and the report records it
// and groups the verdict apart from the matches; its issue draft says so.
await check("on a static copy, a broader statement can be recorded as suspected false", 1300, async (pg) => {
  await pg.goto(origin + `/review/#/r/${TOY.release}/review`);
  await pg.evaluate((k) => localStorage.setItem(k, JSON.stringify({ reviewer: { kind: "human", name: "Synthetic reviewer" } })), REVIEW_KEY);
  await pg.reload();
  await pg.getByRole("textbox", { name: "Your reading", exact: true }).fill("The bound holds for every natural number, with the printed constant.");
  await pg.getByRole("button", { name: "Lock my reading and show the Lean" }).click();
  await pg.getByRole("textbox", { name: "Comparison", exact: true }).fill("Lean states the bound with no hypothesis on n.");
  await pg.getByRole("button", { name: "Matches the paper", exact: true }).click();
  const suspect = pg.getByRole("checkbox", { name: "I suspect the broader statement is false" });
  await pg.getByRole("radio", { name: "Faithful", exact: true }).check();
  assert.equal(await suspect.count(), 0, "not offered with a faithful verdict");
  await pg.getByRole("radio", { name: "Broader; implies the printed claim", exact: true }).check();
  await pg.locator("#verdict-detail").fill("Take n := 0.");
  const record = pg.getByRole("button", { name: "Record verdict and show the author's review" });
  assert.ok(!(await record.isDisabled()));
  await suspect.check();
  assert.ok(await record.isDisabled(), "a suspicion says why");
  await pg.getByRole("textbox", { name: "Why: the reason or a counterexample" }).fill("At n = 1 the broader bound fails.");
  await record.click();
  await pg.locator(".review .author").waitFor();
  assert.match(await pg.locator(".review .unit").textContent(), /Your verdict: broader, suspected false — Take n := 0\./);
  assert.match(await pg.locator(".review .suspect-false").textContent(), /Why you suspect the broader statement false: At n = 1 the broader bound fails\./);
  await pg.getByRole("button", { name: "Save report", exact: true }).click();
  await pg.getByRole("button", { name: "Export reports (1 new)", exact: true }).waitFor();
  const [report] = (await pg.evaluate((k) => JSON.parse(localStorage.getItem(k)), REVIEW_KEY)).reports;
  assert.deepEqual(report.verdict, { group: "suspect", value: "broader", detail: "Take n := 0.", suspect_false: "At n = 1 the broader bound fails." });
  assert.match(report.issue_draft.title, /: broader, suspected false \(/);
  assert.match(await pg.locator("section.issue").textContent(), /broader, suspected false/);
});

// #488: on a static copy, the verdict records the Lean it was recorded against. The site is rebuilt
// with other Lean for the unit before the report is saved: the report pins the Lean the verdict was
// recorded against, and the unit is open again for the new Lean.
await check("on a static copy, a report pins the Lean its verdict was recorded against", 1300, async (pg) => {
  const site = path.join(root, "review-rebuilt");
  fs.cpSync(path.join(root, "review"), site, { recursive: true });
  const queueFile = path.join(site, "data", "review-queue.json");
  const queue = JSON.parse(fs.readFileSync(queueFile, "utf8"));
  const [unit] = queue.units;
  await pg.goto(origin + `/review-rebuilt/#/r/${TOY.release}/review`);
  await pg.evaluate((k) => localStorage.setItem(k, JSON.stringify({ reviewer: { kind: "human", name: "Synthetic reviewer" } })), REVIEW_KEY);
  await pg.reload();
  const stored = () => pg.evaluate((k) => JSON.parse(localStorage.getItem(k)), REVIEW_KEY);
  await pg.getByRole("textbox", { name: "Your reading", exact: true }).fill("The bound holds for every natural number, with the printed constant.");
  await pg.getByRole("button", { name: "Lock my reading and show the Lean" }).click();
  await pg.getByRole("textbox", { name: "Comparison", exact: true }).fill("The quantifiers agree; the constant is the printed one.");
  await pg.getByRole("button", { name: "Matches the paper", exact: true }).click();
  await pg.getByRole("radio", { name: "Faithful", exact: true }).check();
  await pg.getByRole("button", { name: "Record verdict and show the author's review" }).click();
  await pg.locator(".review .author").waitFor();
  fs.writeFileSync(queueFile, JSON.stringify({ ...queue, units: [{ ...unit, fingerprint: unit.fingerprint + "-rebuilt" }, ...queue.units.slice(1)] }));
  await pg.reload();
  await pg.getByRole("button", { name: "Save report", exact: true }).click();
  await pg.getByRole("button", { name: "Export reports (1 new)", exact: true }).waitFor();
  const [report] = (await stored()).reports;
  assert.deepEqual([report.pins.fingerprint, report.pins.fingerprints, report.pins.legacy_hash], [unit.fingerprint, null, null],
                   "the report pins the Lean the verdict was recorded against, not the rebuilt site's");
  await pg.locator(".review .steps li.on", { hasText: "1. Read" }).waitFor();
  assert.equal(await pg.locator(".review .unit .why").textContent(), "Statement · Synthetic review", "the unit is open again for the new Lean");
});

// The review page's order (#128): the queue's priority order, or the paper's order the build
// wrote, each with the engine's reasons; a static copy offers no informed order.
await check("the review page offers the priority and paper orders with the engine's reasons", 390, async (pg) => {
  await pg.goto(origin + `/review-order/#/r/${TOY.release}/review`);
  await pg.evaluate((k) => localStorage.setItem(k, JSON.stringify({ reviewer: { kind: "human", name: "Synthetic reviewer" } })), REVIEW_KEY);
  await pg.reload();
  const order = pg.getByRole("combobox", { name: "Order", exact: true });
  const first = ORDER_QUEUE.units.find((u) => u.state !== "reviewed");
  await whyIs(pg, `${kindWord(first)} · ${first.reason}`);
  assert.equal(await order.inputValue(), "priority");
  const disabled = (v) => order.locator(`option[value=${v}]`).evaluate((o) => o.disabled);
  assert.equal(await disabled("informed"), true, "a static copy has no informed order");
  assert.equal(await disabled("document"), false);
  await order.selectOption("document");
  const paper = ORDER_QUEUE.orders.document[0], unit = ORDER_QUEUE.units.find((u) => u.id === paper.id);
  assert.match(paper.reason, /^In the paper's order; /);
  assert.notEqual(paper.id, first.id, "the paper's order starts elsewhere");
  await whyIs(pg, `${kindWord(unit)} · ${paper.reason}`);
  assert.equal(await pg.evaluate((k) => JSON.parse(localStorage.getItem(k)).order, REVIEW_KEY), "document");
  // The choice is kept, and the next unit is the paper order's next.
  await pg.reload();
  await whyIs(pg, `${kindWord(unit)} · ${paper.reason}`);
  assert.equal(await order.inputValue(), "document");
  await pg.getByRole("button", { name: "Skip", exact: true }).click();
  const second = ORDER_QUEUE.orders.document[1];
  await whyIs(pg, `${kindWord(ORDER_QUEUE.units.find((u) => u.id === second.id))} · ${second.reason}`);
  await order.selectOption("priority");
  await whyIs(pg, `${kindWord(first)} · ${first.reason}`);
  assert.ok(await pg.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "no horizontal scroll");
});

// The questions a new reading answers, under the unit's reason, as `review next` prints them
// (#477): here of a review the comparison with the previous release reopened.
await check("the review page shows the question a reopened review asks", 390, async (pg) => {
  await pg.goto(origin + `/review-questions/#/r/${TOY.release}/review`);
  await pg.evaluate((k) => localStorage.setItem(k, JSON.stringify({ reviewer: { kind: "human", name: "Synthetic reviewer" } })), REVIEW_KEY);
  await pg.reload();
  const first = QUESTIONS_QUEUE.units[0];
  assert.equal(first.id, "spec:Toy.PaperSpec.prop_pred");
  assert.equal(first.priority.tier, "reopened");
  await whyIs(pg, `Statement · ${first.reason}`);
  assert.match(first.reason, /^Reopened since the last release: the passage of Proposition 2\.3 changed; /);
  const asked = pg.getByRole("list", { name: "Questions a new reading answers" });
  assert.deepEqual(await asked.locator("li").allTextContents(),
                   ["Does the proposition still state Proposition 2.3 as the paper now prints it?"]);
  // A unit no change reopened asks none.
  await pg.getByRole("button", { name: "Skip", exact: true }).click();
  await whyIs(pg, `${kindWord(QUESTIONS_QUEUE.units[1])} · ${QUESTIONS_QUEUE.units[1].reason}`);
  assert.equal(await asked.count(), 0);
  assert.ok(await pg.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "no horizontal scroll");
});

// #478: the Overview's Review next is the queue the build wrote, in its priority order with the
// engine's reasons, each entry opening the review page at that unit; nothing is ranked by the page.
for (const width of [1300, 390]) {
  await check("the overview ranks what to review next and opens the review page at a unit", width, async (pg) => {
    await pg.goto(origin + `/review-order/#/r/${TOY.release}/overview`);
    await pg.evaluate((k) => localStorage.setItem(k, JSON.stringify({ reviewer: { kind: "human", name: "Synthetic reviewer" }, order: "document" })), REVIEW_KEY);
    await pg.reload();
    const next = pg.getByRole("region", { name: "Review next" });
    await next.locator("li").first().waitFor();
    const open = ORDER_QUEUE.units.filter((u) => u.state !== "reviewed");
    assert.ok(open.length > 5);
    // The queue's first five open units, in its priority order (not the paper order the review
    // page was left on), each with the engine's reason and named by its claims' numbers.
    assert.deepEqual(await next.locator("li").evaluateAll((xs) => xs.map((x) => x.dataset.unit)), open.slice(0, 5).map((u) => u.id));
    const number = Object.fromEntries(TOY.claims.map((c) => [c.id, c.number]));
    for (const [i, u] of open.slice(0, 5).entries()) {
      const text = words(await next.locator("li").nth(i).textContent());
      const names = u.claims.map((c) => number[c.id]);
      assert.ok(text.startsWith(u.kind === "def" ? "A definition used by " + names[0] : names[0]), text);
      assert.ok(text.endsWith(`${kindWord(u)} ${u.reason}`), text);
      if (u.kind !== "step") assert.ok(!text.includes(u.name), "the unit's Lean is not named");
    }
    assert.match(words(await next.locator("p").last().textContent()), new RegExp(`^In the review queue's priority order: .* ${open.length} units are open in this build\\. Open the review queue →$`));
    // An entry opens the review page at its unit, whatever the order chosen there.
    const third = open[2];
    await next.locator("li").nth(2).getByRole("link").click();
    const hash = await pg.evaluate(() => location.hash);
    assert.match(hash, /\/review\?unit=/);
    assert.equal(new URLSearchParams(hash.split("?")[1]).get("unit"), third.id);
    await whyIs(pg, `${kindWord(third)} · ${(ORDER_QUEUE.orders.document.find((x) => x.id === third.id) || third).reason}`);
    if (width < 500) assert.ok(await pg.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "no horizontal scroll");
  });
}

await check("a declaration lists its users; a static copy names the command for its applications", 390, async (pg) => {
  await pg.goto(origin + `/uses/#/r/${USES.release}/read/P/${encodeURIComponent("P:lem:half")}?inspect=Uses.half_lt`);
  const uses = pg.locator(".claim-view .decl.inspector details.uses");
  await uses.locator("summary").click();
  await uses.locator(".list li").first().waitFor();
  const users = (await uses.locator(".list li").allTextContents()).map((t) => t.replace(/\s+/g, " ").trim());
  assert.deepEqual(users.map((u) => u.split(" ")[0]),
    ["Uses.caller_assumes", "Uses.caller_proves", "Uses.half_lt_four", "Uses.main_bound"]);
  assert.match(users[3], /proof · Uses\.Paper/);
  assert.match(await uses.textContent(), /machinechecked compare --query uses Uses\.half_lt/);
  assert.equal(await uses.getByRole("button", { name: "Show each application" }).count(), 0, "a static copy asks no server");
  // A user opens in the inspector, and its own users are listed there.
  await uses.getByRole("button", { name: "Uses.half_lt_four" }).click();
  await pg.waitForURL(/inspect=Uses.half_lt_four/);
  const next = pg.locator(".claim-view .decl.inspector:visible details.uses");
  await next.locator("summary").click();
  assert.match(await next.locator(".list").textContent(), /Uses\.main_bound/);
});

// The applications, from the engine's answer under a local server like `machinechecked view`'s.
{
  const { spawn } = await import("node:child_process");
  const py = spawn(process.env.PYTHON || "python3", [path.join(here, "fixtures", "uses_server.py"), path.join(root, "uses"), path.join(here, "fixtures", "uses", "api-uses.json")]);
  const port = await new Promise((ok, fail) => {
    py.stdout.once("data", (d) => ok(String(d).trim()));
    py.once("exit", (c) => fail(new Error("the uses server stopped: " + c)));
  });
  try {
    for (const width of [1300, 390]) {
      await check("each application shows its arguments and whether the caller assumes or proves each premise", width, async (pg) => {
        await pg.goto(`http://127.0.0.1:${port}/#/r/${USES.release}/read/P/${encodeURIComponent("P:lem:half")}?inspect=Uses.half_lt`);
        const uses = pg.locator(".claim-view .decl.inspector details.uses");
        await uses.locator("summary").click();
        await uses.getByRole("button", { name: "Show each application" }).click();
        await uses.locator(".app").first().waitFor();
        const apps = uses.locator(".app");
        assert.equal(await apps.count(), 4);
        const app = (caller) => apps.filter({ has: pg.locator(".ahead", { hasText: caller }) });
        const assumes = app("Uses.caller_assumes");
        const h = assumes.locator("li.role-premise").first();
        assert.match(await h.textContent(), /Uses\.Good m/);
        assert.match(await h.locator(".d").textContent(), /assumed by the caller/);
        assert.match(await h.textContent(), /the caller's hypothesis hm/);
        const proves = app("Uses.caller_proves");
        const hp = proves.locator("li.role-premise").first();
        assert.match(await hp.textContent(), /Uses\.Good \(2 \* \(m \+ 1\)\)/);
        assert.match(await hp.locator(".d").textContent(), /proved in the caller/);
        assert.match(await hp.textContent(), /Uses\.good_double/);
        assert.match(await proves.textContent(), /gives\s*2 \* \(m \+ 1\) \/ 2 < 2 \* \(m \+ 1\)/);
        // The premise and the conclusion name the object they are about: the number constructed.
        assert.equal((await hp.locator(".about").textContent()).trim(), "about n");
        // Asked for in its caller alone, the application lists every local of its context.
        await proves.getByRole("button", { name: "Show its context" }).click();
        const ctx = proves.locator("ul.ctx li");
        await ctx.first().waitFor();
        assert.equal(await ctx.count(), 1);
        assert.match((await ctx.first().textContent()).replace(/\s+/g, " "), /m Nat a parameter of the caller/);
        assert.equal(await proves.getByRole("button", { name: "Show its context" }).count(), 0);
        // The general wrapper the paper's theorem is linked to is marked as such.
        assert.match(await app("Uses.main_bound").locator(".ahead").textContent(), /linked to P:thm:main/);
        assert.equal(await pg.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, "no horizontal scroll");
      });
    }
  } finally { py.kill(); }
}


await check("a proof step's own page shows its author's proposal, which is not its review", 390, async (pg) => {
  await pg.goto(origin + `/review-step/#/r/${TOY.release}/read/T/${encodeURIComponent("T:eq:bound-range")}`);
  const box = pg.locator(".claim-view .view .paper .finding .proposal");
  await box.waitFor();
  const text = (await box.textContent()).replace(/\s+/g, " ").trim();
  assert.match(text, /^The author proposes: False as printed — AUTHOR-PROPOSAL: the step fails for k = 0\./);
  assert.match(text, /It names Toy\.Acceptance\.bound_range_counterexample, the author's and not checked by Lean here\. A proposal is not a review: it changes neither the step's review nor Theorem 2\.5's status\./);
  // The step's own review reads as it did without it.
  assert.equal(await pg.locator(".claim-view .view .paper .finding").getAttribute("data-review"), "false");
});

for (const width of [1300, 390]) {
  await check("a proof step shows its own finding beside the equation, apart from its parent", width, async (pg) => {
    await toyClaim(pg, "T:eq:bound-range");
    const view = pg.locator(".claim-view .view");
    assert.equal(await view.locator(".chipbtn [data-status]").getAttribute("data-status"), "scope.proof-step", "the scope decision is the status");
    const finding = view.locator(".paper .finding");
    assert.equal(await finding.getAttribute("data-review"), "false");
    assert.match(await finding.textContent(), /false as printed.*k = 0/s);
    assert.match(await finding.textContent(), /Theorem 2\.5/);
    assert.match(await view.locator("section.lean").textContent(), /No Lean declaration is linked as establishing this step/);
    assert.match(await view.locator("section.lean").textContent(), /Different formal route used instead.*Toy\.Acceptance\.thm_bound/s);
    await view.locator(".paper .context summary").click();
    assert.match(await view.locator(".paper .context").textContent(), /k = 1/);
    // A linked step that no one has reviewed reads as not reviewed.
    await toyClaim(pg, "T:eq:bound-sum");
    assert.equal(await pg.locator(".claim-view .view .paper .finding").getAttribute("data-review"), "unreviewed");
    assert.match(await pg.locator(".claim-view .view .paper .finding").textContent(), /not reviewed/);
    assert.match(await pg.locator(".claim-view .view section.lean").textContent(), /Toy\.Acceptance\.thm_triangle/);
    // The parent keeps its own status and lists its steps.
    await toyClaim(pg, "T:thm:bound");
    assert.equal(await pg.locator(".claim-view .view .chipbtn [data-status]").getAttribute("data-status"), "formal.review-pending");
    const rows = pg.locator(".claim-view .view .steps li");
    assert.equal(await rows.count(), 2);
    assert.match(await rows.nth(1).textContent(), /Equation \(3\).*false as printed/s);
    assert.equal(await pg.locator(".claim-view .view .paper .finding").count(), 0, "the parent has no step finding");
    await rows.nth(1).locator("a").click();
    await pg.waitForFunction(() => decodeURIComponent(location.hash).endsWith("T:eq:bound-range"));
  });
}

// #544: a selected proof passage says which lines it was selected at; when they no longer hold
// its text, it says so on its page and in its parent's list of steps, and where the text is now.
await check("a proof passage whose lines changed says so, and where its text is now", 1300, async (pg) => {
  const parentRow = TOY.claims.find((c) => c.id === "T:thm:bound");
  const moved = { file: "toy.tex", start_line: 75, end_line: 78, sha256: "a".repeat(64), scheme: "tex-region-v1", matches: false, moved_to: { start_line: 77, end_line: 80 } };
  await pg.route(`**/toy/data/claims/${stepRow.file}`, async (route) => {
    const c = await (await route.fetch()).json();
    route.fulfill({ json: { ...c, step: { ...c.step, unit: "proof-passage", passage: moved, review: { state: "stale", finding: null, reports: [] } } } });
  });
  await pg.route(`**/toy/data/claims/${parentRow.file}`, async (route) => {
    const c = await (await route.fetch()).json();
    route.fulfill({ json: { ...c, steps: c.steps.map((x) => x.id === "T:eq:bound-range" ? { ...x, unit: "proof-passage", review: "stale", passage: { file: "toy.tex", start_line: 75, end_line: 78, matches: false } } : x) } });
  });
  await toyClaim(pg, "T:eq:bound-range");
  const finding = pg.locator(".claim-view .view .paper .finding");
  assert.match(words(await finding.locator(".kind").textContent()), /^Passage of a proof of Theorem 2\.5, selected at toy\.tex:75–78$/);
  assert.match(words(await finding.locator("[data-passage=changed]").textContent()), /no longer hold the text it was selected at, so no review of it counts until it is selected again; that text is now at toy\.tex:77–80\./);
  assert.equal(await finding.getByRole("button").count(), 0, "a static copy offers no selection");
  await toyClaim(pg, "T:thm:bound");
  assert.match(words(await pg.locator(".claim-view .view .steps li").nth(1).textContent()), /its lines changed since it was selected/);
});

// #572: a step whose proof names no statement and follows an aside (a remark) has no parent; its
// page names the statements its proof may prove, each a link, and asserts neither.
await check("a step whose proof's statement is not certain names the candidates", 1300, async (pg) => {
  const candidates = [{ id: "T:thm:bound", number: "Theorem 2.5" }, { id: "T:rem:pred", number: "Remark 2.4" }];
  await pg.route(`**/toy/data/claims/${stepRow.file}`, async (route) => {
    const c = await (await route.fetch()).json();
    route.fulfill({ json: { ...c, parent: null, step: { ...c.step, parent: null, parent_candidates: candidates } } });
  });
  await toyClaim(pg, "T:eq:bound-range");
  const kind = pg.locator(".claim-view .view .paper .finding .kind");
  assert.match(words(await kind.textContent()), /^Equation in a proof whose statement is not certain: Theorem 2\.5 or Remark 2\.4$/);
  assert.deepEqual(await kind.locator("[data-parent=uncertain] a").allTextContents(), ["Theorem 2.5", "Remark 2.4"]);
});

// #544: in the local reader, lines of a statement's proof are selected as a passage and sent as
// `link --passage` sends them; a line of a step already selected cannot be chosen again.
for (const width of [1300, 390]) await check("lines of a proof are selected as a passage in the local reader", width, async (pg) => {
  await pg.goto(origin + `/pfedit/#/r/${PF.release}/claim/${encodeURIComponent("P:lem:sharp")}`);
  const select = pg.locator("details.select");
  await select.locator("summary").click();
  const src = select.locator("ol.src");
  await src.waitFor();
  assert.equal(await src.locator("button.ln").count(), 6);
  assert.ok(await src.locator("button[data-line='20']").isDisabled(), "the proof's opening line is not in a passage");
  assert.ok(await src.locator("button[data-line='24']").isDisabled(), "a line of a selected step is taken");
  assert.match(await src.locator("button[data-line='24']").textContent(), /Proof of Lemma 1, main\.tex:24/);
  await src.locator("button[data-line='22']").click();
  await src.locator("button[data-line='21']").click();
  assert.equal(await src.locator("button.ln.on").count(), 2);
  assert.match(words(await select.locator(".pick").textContent()), /^Lines 21–22 of main\.tex\./);
  const sent = pfLinked.length;
  await select.getByRole("button", { name: "Select as a proof passage" }).click();
  assert.ok(await until(() => pfLinked.length > sent), "the selection is sent");
  assert.deepEqual(pfLinked.at(-1), { key: "lem:sharp", passage: "main.tex:21-22" });
});

// A context the build holds only in part is drawn as partial, with where it was cut, in the step
// view and on the review page; a whole context carries no such mark.
for (const width of [1300, 390]) {
  await check("a proof step's cut context says where it was cut, in the reader and the review", width, async (pg) => {
    await toyClaim(pg, "T:eq:bound-range");
    const whole = pg.locator(".claim-view .view .paper .context");
    assert.equal(await whole.getAttribute("data-cut"), "whole");
    assert.equal((await whole.locator("summary").textContent()).trim(), "Its context in the proof");
    assert.equal(await whole.locator(".cut, .cut-end").count(), 0);

    await pg.goto(origin + `/cut-step/#/r/${TOY.release}/read/T/${encodeURIComponent("T:eq:bound-range")}`);
    await pg.waitForSelector(".claim-view h1");
    const ctx = pg.locator(".claim-view .view .paper .context");
    assert.equal(await ctx.getAttribute("data-cut"), "cut");
    assert.equal((await ctx.locator("summary").textContent()).trim(), "Its context in the proof (cut)");
    await ctx.locator("summary").click();
    assert.equal(await pg.getByRole("note").filter({ hasText: "Cut at" }).textContent(),
      "Cut at toy.tex:71. This shows the first 20000 of its 28000 characters; the context runs on to line 80. Read the rest in the paper.");
    assert.ok(await ctx.locator(".cut-end").isVisible(), "the text ends with a mark at the cut");
    assert.match(await ctx.locator(".tex").textContent(), /k = 1/, "the kept text is still shown");
    assert.equal(await pg.locator(".claim-view .view .chipbtn [data-status]").getAttribute("data-status"), "scope.proof-step", "the status is unchanged");

    // The review page shows the same cut before the reading is locked.
    await pg.goto(origin + `/cut-step/#/r/${TOY.release}/review?claim=T%3Aeq%3Abound-range`);
    await pg.getByRole("textbox", { name: "Your name" }).fill("Synthetic reviewer");
    await pg.getByRole("button", { name: "Start", exact: true }).click();
    const rctx = pg.locator(".review .unit .context");
    await rctx.waitFor();
    assert.equal(await rctx.getAttribute("data-cut"), "cut");
    assert.match(await rctx.locator(".cut").textContent(), /^Cut at toy\.tex:71\. This shows the first 20000 of its 28000 characters/);
    assert.ok(await rctx.locator(".cut").isVisible(), "the note is shown with the context, open");

    // Evidence that does not record where it was cut says only how much is shown.
    await pg.goto(origin + `/cut-step-old/#/r/${TOY.release}/read/T/${encodeURIComponent("T:eq:bound-range")}`);
    await pg.waitForSelector(".claim-view h1");
    await pg.locator(".claim-view .view .paper .context summary").click();
    assert.equal(await pg.locator(".claim-view .view .paper .context .cut").textContent(),
      "This shows only its first 20000 characters; the build does not record where it was cut. Read the rest in the paper.");
    assert.equal(await pg.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, "no horizontal scroll");
  });
}

await check("the overview counts statements and proof steps apart", 1300, async (pg) => {
  await pg.goto(origin + `/toy/#/r/${TOY.release}/overview`);
  await pg.getByRole("button", { name: /^Proof steps \(2\)$/ }).click();
  assert.equal(await pg.locator(".coverage .claims li").count(), 2);
  assert.match(await pg.locator(".coverage .claims").textContent(), /Review of the printed step: false as printed/);
  await pg.getByRole("button", { name: /^Statements \(\d+\)$/ }).click();
  assert.equal(await pg.locator(".coverage .claims li").count(), TOY.claims.length - 2);
});

for (const width of [1300, 390]) {
  await check("the overview shows the engine's semantic summary and filters by it", width, async (pg) => {
    await pg.goto(origin + `/basissem/#/r/${SHAPE.release}/overview`);
    const sem = pg.locator(".coverage .semantic");
    await sem.waitFor();
    assert.equal(await sem.getAttribute("data-digest"), SEM.basissem.semantic.digest);
    const buttons = (dim) => pg.locator(`.semantic [data-dimension="${dim}"] button`).allTextContents();
    // The engine's counts, each claim once: the same coverage with different bases, and an
    // unresolved question; nothing is added into a total.
    assert.deepEqual(await buttons("coverage"), ["Any", "Every clause (2 statements)", "Unresolved (1 statement)", `Not assessed (${SHAPE.claims.length - 3} statements)`]);
    assert.deepEqual(await buttons("basis"), ["Any", "By an argument combining Lean results (1 statement)", "Through a checked bridge (1 statement)", "Basis not recorded (1 statement)"]);
    assert.deepEqual(await buttons("findings"), ["Any", "Open questions (1 statement)"]);
    assert.match(await pg.locator(".coverage .inventory").textContent(), new RegExp(`^${SHAPE.claims.length} statements, ${SHAPE.claims.length} linked to \\d+ declarations$`));
    assert.doesNotMatch(await pg.locator(".coverage").textContent(), /%/);
    // A count applies its filter; the address names the subset, and opening it shows the same.
    await pg.getByRole("button", { name: "Unresolved (1 statement)", exact: true }).click();
    assert.equal(await pg.locator(".coverage .claims li").count(), 1);
    assert.equal(await pg.locator(".coverage .claims li .question").textContent(), "Is the paper's set finite?");
    assert.match(await pg.evaluate(() => location.hash), /\/overview\?coverage=unresolved$/);
    await pg.reload();
    await pg.locator(".coverage .claims li").first().waitFor();
    assert.equal(await pg.locator(".coverage .claims li").count(), 1);
    assert.equal(await pg.getByRole("button", { name: "Unresolved (1 statement)", exact: true }).getAttribute("aria-pressed"), "true");
    // Another reviewer's readings are a set of their own, chosen explicitly.
    const readings = pg.getByRole("combobox", { name: "Readings shown" });
    assert.deepEqual(await readings.locator("option").allTextContents(), ["The audit's readings", "Reviews by B. Reviewer"]);
    await readings.selectOption({ label: "Reviews by B. Reviewer" });
    assert.match(await pg.evaluate(() => location.hash), /set=review%3Ahuman%3AB-Reviewer/);
    await pg.getByRole("button", { name: "Any" }).first().click();
    assert.deepEqual(await buttons("coverage"), ["Any", "Every clause (1 statement)", "Unresolved (1 statement)", `Not assessed (${SHAPE.claims.length - 2} statements)`]);
    await pg.getByRole("button", { name: "Every clause (1 statement)", exact: true }).click();
    assert.equal(await pg.locator(".coverage .claims li").count(), 1);
    assert.match(await pg.locator(".coverage .claims li").textContent(), /By an argument combining Lean results \(recorded as through a checked bridge\)/);
    assert.match(await pg.locator(".coverage .claims li").textContent(), /Current, informed/);
    assert.equal(await pg.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, "no horizontal scroll");
  });
}

await check("the overview keeps units apart and shows a workspace's readings as their own set", 1300, async (pg) => {
  await pg.goto(origin + `/toysem/#/r/${TOY.release}/overview?unit=proof_steps`);
  await pg.locator(".coverage .semantic").waitFor();
  assert.equal(await pg.getByRole("button", { name: /^Proof steps \(2\)$/ }).getAttribute("aria-pressed"), "true");
  assert.deepEqual(await pg.locator('.semantic [data-dimension="coverage"] button').allTextContents(), ["Any", "Every clause (1)", "Not assessed (1)"]);
  assert.match(await pg.locator(".coverage .inventory").textContent(), /^8 statements, 6 linked to 8 declarations · 2 proof steps \(2 equations\), 1 linked to 1 declaration$/);
  // With every unit shown, each count names its unit.
  await pg.getByRole("button", { name: /^Statements and proof steps/ }).click();
  assert.deepEqual(await pg.locator('.semantic [data-dimension="review"] button').allTextContents(),
    ["Any", "Current, independent (1 statement)", "Current, by an author (3 statements)", "Not reviewed (4 statements)", "False as printed (1 proof step)", "Printed step not reviewed (1 proof step)"]);
  await pg.goto(origin + `/toyworksem/#/r/${TOY.release}/overview`);
  const readings = pg.getByRole("combobox", { name: "Readings shown" });
  await readings.selectOption({ label: "Workspace readings by llm:synthetic-model (independent)" });
  await pg.getByRole("button", { name: "Every clause (1 statement)", exact: true }).click();
  assert.equal(await pg.locator(".coverage .claims li").count(), 1);
  assert.match(await pg.locator(".coverage .claims li").textContent(), /Definition 1\.1.*Every clause.*By an argument combining Lean results \(recorded as through a checked bridge\)/s);
});

for (const width of [1300, 390]) {
  await check("the overview filters claims by the readings of their parts and links to each part's block", width, async (pg) => {
    await pg.goto(origin + `/toyfindsem/#/r/${TOY.release}/overview?set=${encodeURIComponent("workspace:ws-b00000000002")}`);
    await pg.locator(".coverage .semantic").waitFor();
    const group = pg.locator('.semantic [data-dimension="clause_coverage"]');
    assert.deepEqual(await group.locator("button").allTextContents(), ["Any", "Stated differently (1 statement)"]);
    await group.getByRole("button", { name: "Stated differently (1 statement)", exact: true }).click();
    assert.match(await pg.evaluate(() => location.hash), /clause=changed/);
    const row = pg.locator(".coverage .claims li");
    assert.equal(await row.count(), 1);
    // The whole statement has no reading in this set; its part has one, named and linked.
    assert.match(await row.locator(".cov").textContent(), /Clauses only \(1\)/);
    const part = row.locator('[data-part="pos2"]');
    assert.equal((await part.textContent()).replace(/\s+/g, " ").trim(), "requirement pos2: Stated differently");
    await part.locator("a").click();
    await pg.waitForFunction(() => /\/read\/T\/T%3Aprop%3Apred\?at=Toy\.PaperSpec\.prop_pred_pos%3A%3Atop$/.test(location.hash));
    const block = pg.locator('.cmp [data-spec="Toy.PaperSpec.prop_pred_pos"]');
    await block.and(pg.locator("[data-reached]")).waitFor();
    // The published readings arrive after the block is drawn and pair the rows, which draws it
    // again lower down: it is at the top of the view once the comparison has settled.
    assert.ok(await comesToTop(pg, "Toy.PaperSpec.prop_pred_pos"), "the part's block is at the top of the view");
    assert.equal(await pg.locator(".cmp [data-reached]").count(), 1, "one block is marked");
    // Another workspace's part reading: a requirement at the conclusion of Theorem 2.5.
    await pg.goto(origin + `/toyfindsem/#/r/${TOY.release}/overview?set=${encodeURIComponent("workspace:ws-a00000000001")}&clause=full`);
    await pg.locator(".coverage .claims li").first().waitFor();
    assert.equal(await pg.locator(".coverage .claims li").count(), 1, "one claim has a part stated in full");
    assert.match(await pg.locator('.coverage .claims li [data-part="bound"]').textContent(), /requirement bound: Stated in full/);
    assert.equal(await pg.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, "no horizontal scroll");
  });
}

await check("the overview says what a publication withholds, never not assessed", 390, async (pg) => {
  await pg.goto(origin + `/toyfindclosed/#/r/${TOY.release}/overview?set=${encodeURIComponent("workspace:ws-a00000000001")}&coverage=unresolved`);
  await pg.locator(".coverage .claims li").first().waitFor();
  assert.match(await pg.locator(".coverage .withheld").textContent(), /^This publication withholds review texts and auditors' notes: where a reading's words are not published, the Overview says “Withheld”\.$/);
  const row = pg.locator(".coverage .claims li");
  assert.equal(await row.count(), 1);
  assert.match(await row.locator(".cov").textContent(), /^Unresolved/);
  assert.equal(await row.locator('.question [data-withheld="question"]').textContent(), "Withheld");
  assert.doesNotMatch(await row.textContent(), /Not assessed|see the claim/);
  // An audit that withholds nothing says nothing of it.
  await pg.goto(origin + `/toyfindsem/#/r/${TOY.release}/overview`);
  await pg.locator(".coverage .semantic").waitFor();
  assert.equal(await pg.locator(".coverage .withheld").count(), 0);
});

// #478: the Overview counts the findings in force of a published audit by their currency, in
// findings, and filters the claims by it.
await check("the overview counts findings in force that are current and due for review", 1300, async (pg) => {
  await pg.goto(origin + `/toyfindsem/#/r/${TOY.release}/overview`);
  const group = pg.locator('.semantic [data-dimension="finding_currency"]');
  await group.waitFor();
  assert.deepEqual(SEM.toyfindsem.semantic.papers.T.finding_currency.statements, { current: 7, due: 1, unchecked: 0 });
  assert.deepEqual(await group.locator("button").allTextContents(), ["Any", "Current (8 findings)", "Due for review (1 finding)"]);
  await group.getByRole("button", { name: "Due for review (1 finding)", exact: true }).click();
  assert.match(await pg.evaluate(() => location.hash), /\/overview\?finding_currency=due$/);
  assert.equal(await pg.locator(".coverage .claims li").count(), 1);
  const row = pg.locator(".coverage .claims li");
  assert.match(await row.locator(".claim").textContent(), /Theorem 2\.5/);
  assert.equal(await row.locator(".fc").textContent(), "Findings in force: 4 current · 1 due for review");
  // Each unit by itself: the proof step's finding is counted with the proof steps.
  await pg.goto(origin + `/toyfindsem/#/r/${TOY.release}/overview?unit=proof_steps`);
  await group.waitFor();
  assert.deepEqual(await group.locator("button").allTextContents(), ["Any", "Current (1 finding)"]);
  // An audit whose summary has no such counts shows no such filter.
  await pg.goto(origin + `/toysem/#/r/${TOY.release}/overview`);
  await pg.locator(".coverage .semantic").waitFor();
  assert.equal(await pg.locator('.semantic [data-dimension="finding_currency"]').count(), 0);
});

await check("a proof step with no Lean link is reviewed as printed and reported as a step", 390, async (pg) => {
  // #678: the author's proposal is fetched only once the verdict is recorded.
  const asked = [];
  pg.on("request", (r) => { if (r.url().includes("/data/proposals/")) asked.push(r.url()); });
  await pg.goto(origin + `/review-step/#/r/${TOY.release}/review?claim=T%3Aeq%3Abound-range`);
  await pg.getByRole("textbox", { name: "Your name" }).fill("Synthetic reviewer");
  await pg.getByRole("button", { name: "Start", exact: true }).click();
  await pg.locator(".review .unit .pnum").waitFor();
  assert.match(await pg.locator(".review .unit").textContent(), /Proof step.*A step of the proof of Theorem 2\.5/s);
  await pg.getByRole("textbox", { name: "Your reading", exact: true }).fill("For every k >= 0, with n fixed, the step says n <= k n^2.");
  await pg.getByRole("button", { name: "Lock my reading and show the Lean" }).click();
  await pg.getByText("Different formal route used instead").waitFor();
  await pg.getByRole("textbox", { name: "Comparison", exact: true }).fill("At k = 0 and n = 1 it reads 1 <= 0.");
  await pg.getByRole("button", { name: "It fails as printed", exact: true }).click();
  await pg.getByRole("radio", { name: "False as printed", exact: true }).check();
  await pg.locator("#verdict-detail").fill("Fails at k = 0, n = 1; holds for k >= 1.");
  assert.equal(await pg.locator(".review .cover").count(), 0, "a step's review records no coverage");
  assert.deepEqual(asked, [], "no proposal is fetched before the verdict");
  assert.ok(!(await pg.content()).includes(PROPOSAL.note), "nor shown");
  assert.equal(await pg.locator(".review details.difficult").count(), 0, "the difficult cases compare Lean with the paper");
  await pg.getByRole("button", { name: "Record verdict and show the author's review" }).click();
  // After it, step 3 shows the proposal beside the author's review; it is not the review.
  const proposal = pg.locator(".review .proposal");
  await proposal.waitFor();
  assert.match((await proposal.textContent()).replace(/\s+/g, " "), /The author's proposed verdict on this step, by A\. Author False as printed — AUTHOR-PROPOSAL: the step fails for k = 0\. It names Toy\.Acceptance\.bound_range_counterexample \(the author's; Lean does not check it here\)\. A proposal completes no review/);
  assert.equal(asked.length, 1, "fetched once, after the verdict");
  await pg.getByRole("button", { name: "Save report", exact: true }).click();
  await pg.getByRole("button", { name: "Export reports (1 new)", exact: true }).waitFor();
  const report = await pg.evaluate(() => JSON.parse(localStorage.getItem("prooflens-review:toy-paper")).reports[0]);
  assert.equal(report.unit.kind, "step");
  assert.equal(report.unit.target, "proof-equation");
  assert.deepEqual(report.unit.lean, []);
  assert.deepEqual(report.unit.parent, { id: "T:thm:bound", number: "Theorem 2.5" });
  assert.equal(report.pins.fingerprints.source, stepChunk.source_sha256);
  assert.equal(report.verdict.value, "false as printed");
  assert.ok(!JSON.stringify(report).includes(PROPOSAL.note), "the proposal is not part of the report");
  assert.equal(report.correspondence, null);
  assert.equal(report.issue_draft.title, "Equation (3) in the proof of Theorem 2.5: false as printed");
});

// Under `view`, a linked theorem's proof is read on request: each fact with the assumptions it
// needs and the case it lies in, the weakening with the local that supplies each hypothesis, and
// a citation that keeps the fact's basis. A static copy offers none of this.
await check("the facts inside a linked theorem's proof are read on request and cited", 1300, async (pg) => {
  await pg.addInitScript(() => localStorage.setItem("machinechecked-workspace", "ws-facts"));
  await pg.goto(origin + `/pfedit/#/r/${PF.release}/claim/${encodeURIComponent("P:lem:sharp")}`);
  const panel = pg.locator("details.facts[data-decl='Facts.bound']");
  await panel.locator("summary").click();
  assert.deepEqual(pfAsked, [], "nothing is read before it is asked for");
  await panel.getByRole("button", { name: "Read the proof" }).click();
  const strong = panel.locator(".fact[data-kind=have]");
  await strong.waitFor();
  const text = (await strong.textContent()).replace(/\s+/g, " ");
  assert.match(text, /strong/);
  assert.match(text, /x ≤ C \* h/);
  assert.match(text, /assuming hx : x \+ 1 ≤ C \* h/);
  assert.match(text, /established inside this proof under this context/);
  const weaken = (await panel.locator(".fact[data-kind=application]").textContent()).replace(/\s+/g, " ");
  assert.match(weaken, /Facts\.weaken/);
  assert.match(weaken, /needs hC : 0 ≤ C, supplied by hC/);
  assert.match(weaken, /needs hx : x ≤ C \* h, supplied by strong/);
  assert.deepEqual(pfAsked, ["Facts.bound"]);
  await strong.getByRole("button", { name: "Cite in the investigation" }).click();
  await strong.getByText("cited").waitFor();
  const put = pfPosted.at(-1);
  assert.equal(put.action, "update");
  assert.equal(put.id, "ws-facts");
  const rec = put.ops[0].record;
  const expected = PF_FACTS["Facts.bound"].results.find((f) => f.name === "strong").ref;
  assert.deepEqual(rec.ref, { fact: expected });
  assert.equal(rec.role, "supports");
  assert.equal(rec.claim, "P:lem:sharp");
});

// The link picker searches every declaration of the content index the way the engine does, and
// from a result finds the statements like it, each compared with it; nothing is linked.
for (const width of [1300, 390]) await check("the link picker searches by content and from a result", width, async (pg) => {
  await pg.goto(origin + `/pfsearch/#/r/${PF.release}/claim/${encodeURIComponent("P:thm:cases")}`);
  const picker = pg.locator(".picker");
  const sent = pfPosted.length;
  await picker.getByRole("searchbox", { name: "Search the project's declarations" }).fill("absolute value of a sum");
  const status = picker.getByRole("status");
  await status.filter({ hasText: "declarations matching the search" }).waitFor();
  const said = (await status.textContent()).replace(/\s+/g, " ");
  assert.match(said, new RegExp(`among ${RET.index.docs.length} declarations of the libraries this paper's build indexes, linked or not; Other, which formalization.yaml maps only to other papers, is not searched here`));
  const item = picker.locator("li").filter({ has: pg.locator("code", { hasText: /^Ineq\.triangle_abs_of_nonneg$/ }) });
  await item.getByRole("button", { name: "Similar to Ineq.triangle_abs_of_nonneg" }).click();
  await status.filter({ hasText: "theorems like Ineq.triangle_abs_of_nonneg" }).waitFor();
  assert.match((await status.textContent()).replace(/\s+/g, " "), /Each is compared with Ineq\.triangle_abs_of_nonneg as Lean prints them; whether one implies the other is for review\./);
  const expect = RET.like.find((c) => c.name === "Ineq.triangle_abs_of_nonneg").expect.results;
  assert.deepEqual((await picker.locator("li code").allTextContents()).slice(0, expect.length), expect.map((r) => r.name), "the engine's order");
  const first = (await picker.locator("li").first().textContent()).replace(/\s+/g, " ");
  assert.match(first, /the same conclusion as Ineq\.triangle_abs_of_nonneg/);
  assert.match(first, /it does not assume 0 ≤ a and 0 ≤ b, which Ineq\.triangle_abs_of_nonneg assumes/);
  assert.match(await picker.locator("details.ref summary").textContent(), /∀ \(a b : ℝ\), 0 ≤ a → 0 ≤ b → \|a \+ b\| ≤ \|a\| \+ \|b\|/);
  assert.equal(pfPosted.length, sent, "a search records nothing");
  assert.ok(await pg.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "no horizontal scroll");
});

// Lean reads the facts of a proof a page at a time: "Read more" asks for the page after the last
// fact shown, until none remain. The pages together are the whole proof's facts, each with its
// id and as the whole answer shows it, and a fact of a later page opens by its id.
await check("the facts inside a proof are read a page at a time", 1300, async (pg) => {
  await pg.goto(origin + `/pfpaged/#/r/${PF.release}/claim/${encodeURIComponent("P:lem:sharp")}`);
  const panel = pg.locator("details.facts[data-decl='Facts.bound']");
  await panel.locator("summary").click();
  await panel.getByRole("button", { name: "Read the proof" }).click();
  const shown = () => panel.locator(".fact[data-fact]").evaluateAll((es) => es.map((e) => e.dataset.fact));
  const whole = PF_FACTS["Facts.bound"].results.map((f) => f.id);
  assert.ok(whole.length > 2, "the whole proof has more than two facts");
  await panel.locator(`.fact[data-fact='${whole[0]}']`).waitFor();
  for (let n = 1; n < whole.length; n++) {
    assert.deepEqual(await shown(), whole.slice(0, n));
    assert.match((await panel.locator(".more").textContent()).replace(/\s+/g, " "), new RegExp(`${n} of ${whole.length} facts read`));
    await panel.getByRole("button", { name: "Read more" }).click();
    await panel.locator(`.fact[data-fact='${whole[n]}']`).waitFor();
  }
  assert.deepEqual(await shown(), whole);
  assert.equal(await panel.getByRole("button", { name: "Read more" }).count(), 0, "no page remains");
  assert.deepEqual(pfCursors.splice(0), [null, ...whole.slice(0, -1)]);
  // The weakening, on the last page, names the local of the first page's fact that supplies it.
  const weaken = (await panel.locator(".fact[data-kind=application]").textContent()).replace(/\s+/g, " ");
  assert.match(weaken, /needs hx : x ≤ C \* h, supplied by strong/);
  const strong = (await panel.locator(".fact[data-kind=have]").textContent()).replace(/\s+/g, " ");
  assert.match(strong, new RegExp(`used by ${PF_FACTS["Facts.bound"].results.find((f) => f.name === "strong").used_by.join(", ")}`));

  // An inspection of the last fact, opened afresh by its id, reads the page that starts with it.
  const last = whole.at(-1);
  await pg.goto(origin + `/pfpaged/#/r/${PF.release}/claim/${encodeURIComponent("P:lem:sharp")}?inspect=${encodeURIComponent(`fact:Facts.bound|${last}`)}`);
  await pg.reload();
  const inspected = pg.locator(`section.inspection[data-kind=fact] .fact[data-fact='${last}']`);
  await inspected.waitFor();
  assert.match(await inspected.textContent(), /Facts\.weaken/);
  assert.deepEqual(pfCursors.splice(0), [whole.at(-2)]);
});

await check("a fact established in one case shows that case", 390, async (pg) => {
  await pg.goto(origin + `/pfedit/#/r/${PF.release}/claim/${encodeURIComponent("P:thm:cases")}`);
  const panel = pg.locator("details.facts[data-decl='Facts.bound_cases']");
  await panel.locator("summary").click();
  await panel.getByRole("button", { name: "Read the proof" }).click();
  const doubled = panel.locator(".fact[data-kind=have]");
  await doubled.waitFor();
  assert.match((await doubled.textContent()).replace(/\s+/g, " "), /in the case hh : 0 ≤ h/);
  assert.ok(await pg.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "no horizontal scroll");
});

await check("a static copy of the reader offers no proof reading", 1300, async (pg) => {
  await pg.goto(origin + `/prooffacts/#/r/${PF.release}/claim/${encodeURIComponent("P:lem:sharp")}`);
  await pg.locator("section.lean").waitFor();
  assert.equal(await pg.locator("details.facts").count(), 0);
});

// A saved investigation, under the engine's own local server: started in the reader, resumed
// and edited through the engine's workspace service (as `machinechecked workspace` does), and
// reopened in the reader with the same question and finding.
{
  fs.cpSync(path.join(root, "toy"), path.join(root, "toyws"), { recursive: true });
  const work = path.join(root, "toyws-work");
  const { spawn } = await import("node:child_process");
  const py = spawn(process.env.PYTHON || "python3", [path.join(here, "fixtures", "workspace_server.py"), path.join(root, "toyws"), work]);
  const port = await new Promise((ok, fail) => {
    py.stdout.once("data", (d) => ok(String(d).trim()));
    py.once("exit", (c) => fail(new Error("the workspace server stopped: " + c)));
  });
  const engine = (code) => {
    const r = spawnSync(process.env.PYTHON || "python3", ["-c", code, work], { encoding: "utf8" });
    if (r.status !== 0) throw new Error(r.stderr);
    return r.stdout ? JSON.parse(r.stdout) : null;
  };
  const claimUrl = `http://127.0.0.1:${port}/#/r/${TOY.release}/claim/${encodeURIComponent("T:thm:even-add")}`;
  // A reviewer's review work as the engine keeps it (`review_cli.Session.state`), and steps made
  // as `machinechecked review` makes them (`s` is that reviewer's session), answering with the work.
  const REVIEW_SESSION = String.raw`
import json, sys
from pathlib import Path
from prooflens import review_cli as rc
work = Path(sys.argv[1])
s = rc.Session(work, rc.parse_reviewer(sys.argv[2]), data_dir=work.parent / "toyws" / "data")
`;
  const reviewSteps = (who, steps) => {
    const r = spawnSync(process.env.PYTHON || "python3", ["-c", REVIEW_SESSION + steps + "\nprint(json.dumps(rc.Session(work, s.reviewer, data_dir=s.data).state()))", work, who], { encoding: "utf8" });
    if (r.status !== 0) throw new Error(r.stderr);
    return JSON.parse(r.stdout);
  };
  const reviewState = (who) => reviewSteps(who, "");
  try {
    await check("an investigation started in the reader is resumed and edited from the terminal", 1300, async (pg) => {
      await pg.goto(claimUrl);
      const inv = pg.locator("section.investigation");
      await inv.waitFor();
      assert.match(await inv.textContent(), /informed investigation/);
      await inv.getByRole("textbox", { name: "Your name" }).fill("Test Auditor");
      await inv.getByRole("button", { name: "Start an investigation" }).click();
      await inv.locator("summary", { hasText: "Ask a question" }).click();
      await inv.getByRole("textbox", { name: "Question" }).fill("Does “even” mean ∃ k, n = 2k here?\nCheck the definition.");
      await inv.getByRole("button", { name: "Save question" }).click();
      await inv.locator("[data-kind=question]").waitFor();
      await inv.locator("summary", { hasText: "Record a finding" }).click();
      await inv.getByRole("combobox", { name: "Coverage" }).selectOption("changed");
      await inv.getByRole("textbox", { name: "Note" }).fill("The Lean adds a hypothesis.");
      await inv.getByRole("button", { name: "Save draft" }).click();
      await inv.locator("[data-kind=finding]").waitFor();

      // The terminal sees the same records, and edits the finding.
      const saved = engine(String.raw`
import json, sys
from pathlib import Path
from prooflens import workspace as wsp
from prooflens.targets import Snapshot
(p, ws), = wsp.list_all(Path(sys.argv[1]))
f = next(r for r in ws["records"].values() if r["kind"] == "finding")
wsp.update(p, [{"op": "put", "base_rev": f["rev"], "record": {**{k: f[k] for k in ("id", "claim", "note")}, "kind": "finding", "coverage": "full", "note": "Edited in the terminal: the hypothesis is implied."}}], Snapshot(Path(sys.argv[1]).parent / "toyws" / "data"))
print(json.dumps(wsp.read(p)))`);
      assert.equal(saved.mode, "informed");
      assert.equal(saved.reviewer.id, "human:Test-Auditor");
      assert.equal(saved.resume.claim, "T:thm:even-add");
      const q = Object.values(saved.records).find((r) => r.kind === "question");
      assert.equal(q.text, "Does “even” mean ∃ k, n = 2k here?\nCheck the definition.");
      assert.equal(saved.resume.question, q.id);

      // Reopened in a new browser context (nothing kept in the page), the edit is there.
      const pg2 = await browser.newPage({ viewport: { width: 1300, height: 900 } });
      try {
        await pg2.goto(claimUrl);
        const inv2 = pg2.locator("section.investigation");
        await inv2.getByRole("button", { name: /^Continue ws-/ }).click();
        await inv2.locator("[data-kind=finding]").waitFor();
        assert.match(await inv2.locator("[data-kind=finding]").textContent(), /Every clause[\s\S]*Edited in the terminal/);
        assert.match(await inv2.locator("[data-kind=question] .text").textContent(), /Check the definition/);
        // A stale edit from the first page is refused, and the terminal's version shown.
        await inv.getByRole("button", { name: "Submit" }).click();
        await inv.locator("[role=alert]").waitFor();
        assert.match(await inv.locator("[role=alert]").textContent(), /changed elsewhere/);
        await inv.locator("[data-kind=finding]", { hasText: "Edited in the terminal" }).waitFor();
        // A finding by composition is recorded as full coverage with its basis, and never
        // reads as a direct result.
        const add = inv.locator("details.add", { hasText: "Record a finding" });
        if (!(await add.evaluate((d) => d.open))) await add.locator("summary").click();
        await inv.getByRole("combobox", { name: "Coverage" }).selectOption("composition");
        await inv.getByRole("textbox", { name: "Argument" }).fill("Apply it to each summand.");
        await inv.getByRole("textbox", { name: "Note" }).fill("Two results combined.");
        await inv.getByRole("button", { name: "Save draft" }).click();
        const comp = inv.locator("[data-kind=finding]", { hasText: "Apply it to each summand." });
        await comp.waitFor();
        assert.match((await comp.textContent()).replace(/\s+/g, " "),
          /^Every clause, by an argument combining Lean results.*Lean has not checked this combination\..*Next step: State the combination as one Lean result\./);
      } finally { await pg2.close(); }
    });

    // A reading choice of the toy's definition of evenness, saved from the terminal, and a
    // requirement of the theorem on even sums that cites it: the theorem's investigation shows the
    // choice and the dependence, in the engine's words (#597).
    await check("a reading choice is shown on the claims that depend on it", 1300, async (pg) => {
      engine(String.raw`
import sys
from pathlib import Path
from prooflens import workspace as wsp
from prooflens.targets import Snapshot
(p, ws), = wsp.list_all(Path(sys.argv[1]))
s = Snapshot(Path(sys.argv[1]).parent / "toyws" / "data")
wsp.update(p, [{"op": "put", "record": {"kind": "requirement", "claim": "T:def:even", "local_id": "even", "form": "reading choice", "text": "what even means", "readings": [{"id": "two", "text": "n = 2k for some k"}, {"id": "mod", "text": "n mod 2 = 0"}], "chosen": "two", "reason": "The paper writes n = 2k.", "equivalence": {"theorem": "Toy.even_iff_mod", "readings": ["two", "mod"]}}},
               {"op": "put", "record": {"kind": "requirement", "claim": "T:thm:even-add", "local_id": "rc", "form": "assumption", "text": "m and n are even", "reading_choices": [{"claim": "T:def:even", "choice": "even"}]}}], s)
print("null")`);
      await pg.goto(claimUrl);
      const inv = pg.locator("section.investigation");
      await inv.getByRole("button", { name: /^Continue ws-/ }).click();
      const choice = inv.locator(".choices [data-choice=even]");
      await choice.waitFor();
      assert.equal(await choice.getAttribute("data-equivalence"), "pending");
      const text = (await choice.textContent()).replace(/\s+/g, " ").trim();
      assert.match(text, /^reading choice even of T:def:even \(what even means\): two, n = 2k for some k\. Reason: The paper writes n = 2k\./);
      assert.match(text, /not chosen: mod, n mod 2 = 0/);
      assert.match(text, /equivalence of readings two and mod: pending Toy\.even_iff_mod/);
      assert.match(text, /depended on by T:thm:even-add, requirement rc/);
      assert.match(await inv.locator("[data-req=rc] .cite").textContent(),
        /depends on the reading of T:def:even chosen in even: two, n = 2k for some k; pending Toy\.even_iff_mod/);
    });

    // A requirement of Theorem 2.2 with its source: the sentence that sets the quantifier's
    // domain is suggested from the paper's source, accepted, and a wrong suggestion removed
    // with its reason; a later use and an alignment saved from the terminal are shown apart.
    fs.mkdirSync(path.join(root, "sources", "T"), { recursive: true });
    fs.copyFileSync(path.join(here, "..", "..", "examples", "toy-paper", "paper", "toy.tex"), path.join(root, "sources", "T", "toy.tex"));
    await check("a requirement keeps the passages that govern it", 1300, async (pg) => {
      await pg.goto(`http://127.0.0.1:${port}/#/r/${TOY.release}/claim/${encodeURIComponent("T:thm:triangle")}`);
      const inv = pg.locator("section.investigation");
      await inv.getByRole("button", { name: /^Continue ws-/ }).click();
      await inv.locator("summary", { hasText: "Add a requirement" }).click();
      await inv.getByRole("textbox", { name: "Local id" }).fill("r1");
      await inv.getByRole("combobox", { name: "Form" }).selectOption("for every");
      await inv.getByRole("textbox", { name: "Variables" }).fill("n");
      await inv.getByRole("textbox", { name: "Requirement" }).fill("for every natural number n");
      await inv.getByRole("button", { name: "Save requirement" }).click();
      const req = inv.locator("[data-req=r1]");
      await req.waitFor();
      assert.match(await req.textContent(), /r1 for every n: for every natural number n[\s\S]*the statement · this claim's passage · printed for this claim/);
      await req.getByRole("button", { name: "Suggest nearby context" }).click();
      const proposed = req.locator(".frag.proposed", { hasText: "For every natural number $n$," });
      await proposed.waitFor();
      assert.match(await proposed.textContent(), /Suggested: domain of a quantifier · toy\.tex:46/);
      await proposed.getByRole("button", { name: "Accept" }).click();
      const accepted = req.locator(".frag[data-role='quantifier domain']:not(.proposed)");
      await accepted.waitFor();
      assert.match(await accepted.textContent(), /For every natural number \$n\$,[\s\S]*domain of a quantifier · toy\.tex:46 · printed for this claim · by human:Test-Auditor \(suggested by MachineChecked\)/);
      // A later use and an alignment, saved through the engine.
      engine(String.raw`
import json, sys
from pathlib import Path
from prooflens import workspace as wsp
from prooflens.targets import Snapshot
(p, ws), = wsp.list_all(Path(sys.argv[1]))
s = Snapshot(Path(sys.argv[1]).parent / "toyws" / "data")
wsp.update(p, [{"op": "put", "record": {"kind": "fragment", "claim": "T:thm:triangle", "requirement": "r1", "role": "later use", "region": {"file": "toy.tex", "start_line": 79}}},
               {"op": "put", "record": {"kind": "fragment", "claim": "T:thm:triangle", "requirement": "r1", "role": "context", "origin": "inferred", "state": "proposed", "region": {"file": "toy.tex", "start_line": 41}}},
               {"op": "put", "record": {"kind": "alignment", "claim": "T:thm:triangle", "requirements": ["r1"], "lean": [{"decl": "Toy.PaperSpec.thm_triangle", "var": "n"}]}}], s)
print("null")`);
      await pg.reload();
      await req.locator(".frag.use").waitFor();
      assert.match(await req.locator(".frag.use").textContent(), /Used later at toy\.tex:79: a use of the result; this reading is unchanged/);
      assert.match(await req.locator("[data-alignment]").textContent(), /Lean: Toy\.PaperSpec\.thm_triangle \(variable: n\) · corresponds · recorded by human:Test-Auditor/);
      assert.equal(await inv.locator(".witness").count(), 0);
      // A wrong proposal is removed with its reason, and kept as removed.
      const wrong = req.locator(".frag.proposed");
      await wrong.getByRole("button", { name: "Remove" }).click();
      await req.getByRole("textbox", { name: "Why remove it" }).fill("Not about n.");
      await req.getByRole("button", { name: "Remove passage" }).click();
      await req.locator("details.removed").waitFor();
      assert.equal(await req.locator(".frag.proposed").count(), 0);
      await req.locator("details.removed summary").click();
      assert.match(await req.locator("details.removed").textContent(), /toy\.tex:41 \(context\), removed by human:Test-Auditor: Not about n\./);

      // A composition saved from the terminal is shown with its steps and obligations, as the
      // auditor's argument with the next step.
      engine(String.raw`
import sys
from pathlib import Path
from prooflens import workspace as wsp
from prooflens.targets import Snapshot
(p, ws), = wsp.list_all(Path(sys.argv[1]))
s = Snapshot(Path(sys.argv[1]).parent / "toyws" / "data")
wsp.update(p, [{"op": "put", "record": {"id": "e-tri", "kind": "evidence", "claim": "T:thm:triangle", "role": "supports", "ref": {"decl": "Toy.Acceptance.thm_triangle", "external": True}}},
               {"op": "put", "record": {"id": "c-tri", "kind": "composition", "claim": "T:thm:triangle", "coverage": "full", "steps": [
                   {"id": "s1", "establishes": "the closed form for every n", "uses": ["e-tri"], "requirements": ["r1"]}]}},
               {"op": "put", "record": {"id": "f-tri", "kind": "finding", "claim": "T:thm:triangle", "coverage": "full", "basis": "reviewed_composition", "composition": "c-tri", "note": "By the composition."}}], s)
print("null")`);
      await pg.reload();
      const comp = inv.locator("[data-composition='c-tri']");
      await comp.waitFor();
      assert.match((await comp.textContent()).replace(/\s+/g, " "),
        /^Every clause, by an argument combining Lean results · composition c-tri · human:Test-Auditor s1 the closed form for every n · from Toy\.Acceptance\.thm_triangle · establishes r1 Lean has not checked this combination\. Next step: State the combination as one Lean result\.$/);
      const f = inv.locator("[data-kind=finding]", { hasText: "By the composition." });
      assert.match((await f.textContent()).replace(/\s+/g, " "), /^Every clause, by an argument combining Lean results.*Rests on composition c-tri\./);

      // #74: a finding on r1, saved through the engine, is shown in the comparison at the row its
      // alignment names, as this investigation's; the finding on no requirement is the claim's.
      engine(String.raw`
import sys
from pathlib import Path
from prooflens import workspace as wsp
from prooflens.targets import Snapshot
(p, ws), = wsp.list_all(Path(sys.argv[1]))
wsp.update(p, [{"op": "put", "record": {"id": "f-r1", "kind": "finding", "claim": "T:thm:triangle", "requirement": "r1", "note": "n ranges over every natural number, as printed."}}], Snapshot(Path(sys.argv[1]).parent / "toyws" / "data"))
print("null")`);
      await pg.reload();
      const atRow = pg.locator(".cmp .block[data-spec='Toy.PaperSpec.thm_triangle'] .stmt [data-row='b:0'] [data-finding='f-r1']");
      await atRow.waitFor();
      assert.match(words(await atRow.textContent()),
        /^n ranges over every natural number, as printed\. · draft Paper: r1 for every n: for every natural number n · .*Lean: n in Toy\.PaperSpec\.thm_triangle, an object the statement is given · corresponds Recorded in your investigation \(human:Test-Auditor\)/);
      assert.match(words(await pg.locator(".cmp .row-findings.claim [data-finding='f-tri']").textContent()), /^Every clause, by an argument combining Lean results · draft By the composition\./);
    });


    // An alignment made in the reader (#99): a requirement's passage, the expression selected in
    // the Lean, and a whole declaration, saved together and removed again.
    await check("an alignment is made in the reader from a passage and the selected expression", 1300, async (pg) => {
      await pg.goto(`http://127.0.0.1:${port}/#/r/${TOY.release}/claim/${encodeURIComponent("T:thm:triangle")}`);
      const inv = pg.locator("section.investigation");
      await inv.getByRole("button", { name: /^Continue ws-/ }).click();
      const form = inv.locator("details.align");
      await form.locator("summary").click();
      await form.locator("[data-al-req='r1']").check();
      await form.locator("label", { hasText: "toy.tex:46" }).locator("input").check();
      await pg.locator("section.lean .concl .p", { hasText: "+" }).first().click();
      await form.getByRole("button", { name: "Add the expression selected in Toy.PaperSpec.thm_triangle" }).click();
      await form.getByRole("combobox", { name: "A whole declaration" }).selectOption("Toy.PaperSpec.thm_triangle");
      await form.getByRole("button", { name: "Add", exact: true }).click();
      assert.equal(await form.locator(".target").count(), 2);
      await form.getByRole("textbox", { name: "Alignment note" }).fill("The sum is the triangular number.");
      await form.getByRole("button", { name: "Save alignment" }).click();
      const req = inv.locator("[data-req=r1]");
      const made = req.locator("[data-alignment]", { hasText: "On toy.tex:46" });
      await made.waitFor();
      assert.match((await made.textContent()).replace(/\s+/g, " "),
        /^On toy\.tex:46: Lean: Toy\.PaperSpec\.thm_triangle \(sub-term: \(?n \+ 1\)?\); Toy\.PaperSpec\.thm_triangle · corresponds · recorded by human:Test-Auditor The sum is the triangular number\. · Remove$/);
      const id = await made.getAttribute("data-alignment");
      const saved = engine(String.raw`
import json, sys
from pathlib import Path
from prooflens import workspace as wsp
(p, ws), = wsp.list_all(Path(sys.argv[1]))
print(json.dumps(ws["records"][sys.argv[2]]))`.replace("sys.argv[2]", JSON.stringify(id)));
      assert.deepEqual(saved.requirements, ["r1"]);
      assert.equal(saved.fragments.length, 1);
      assert.ok(saved.lean[0].at && saved.lean[0].target.includes("+"), JSON.stringify(saved.lean));
      await made.getByRole("button", { name: "Remove" }).click();
      await req.locator("[data-alignment]", { hasText: "On toy.tex:46" }).waitFor({ state: "detached" });
      assert.equal(await req.locator("[data-alignment]", { hasText: "On toy.tex:46" }).count(), 0);
    });

    // A printed proof step refuted by a counterexample (#111): the step's reading with the
    // order of its quantifiers, the counterexample and what its certificate checks, the
    // finding on the step, and the corrected reading with its own evidence, apart.
    await check("a refuted proof step shows its counterexample and the corrected reading apart", 1300, async (pg) => {
      engine(String.raw`
import sys
from pathlib import Path
from prooflens import workspace as wsp
from prooflens.targets import Snapshot
(p, ws), = wsp.list_all(Path(sys.argv[1]))
s = Snapshot(Path(sys.argv[1]).parent / "toyws" / "data")
C = "T:eq:bound-range"
def req(lid, form, text, **kw):
    return {"op": "put", "record": {"kind": "requirement", "claim": C, "local_id": lid, "form": form, "text": text, **kw}}
def cert(theorem, target, certifies, stmt):
    return {"certificate": {"theorem": theorem, "target": target, "certifies": certifies, "type": ("¬" if certifies == "refutes" else "") + target, "target_statement": stmt, "target_fingerprint": "0" * 16, "result": "checked", "reasons": []}}
wsp.update(p, [
  req("n", "for every", "the n fixed by the proof", binds=["n"], domain="n ≥ 0"),
  req("n.k", "for every", "every natural number k ≥ 0", binds=["k"], domain="k ≥ 0", parent="n"),
  req("n.k.1", "conclusion", "n ≤ k n²", parent="n.k"),
  {"op": "put", "record": {"kind": "fragment", "claim": C, "requirement": "n.k.1", "role": "statement", "passage": {"claim": C}}},
  req("n.kc", "for every", "every natural number k ≥ 1", binds=["k"], domain="k ≥ 1", parent="n", origin="correction", corrects="n.k"),
  {"op": "put", "record": {"kind": "fragment", "claim": C, "requirement": "n.kc", "role": "proposed correction", "passage": {"claim": C}}},
  {"op": "put", "record": {"id": "e-ref", "kind": "evidence", "claim": C, "role": "supports", "ref": cert("ToyAudit.bound_range_at_one_false", "ToyAudit.bound_range_at_one", "refutes", "∀ (k : Nat), 1 ≤ k * 1 ^ 2")}},
  {"op": "put", "record": {"id": "x-zero", "kind": "counterexample", "claim": C, "requirement": "n.k.1", "specialisation": {"assign": {"n": 1, "k": 0}}, "reduced": "1 ≤ k · 1²", "violation": "at k = 0 it reads 1 ≤ 0", "admissibility": [{"obligation": "k = 0 satisfies k ≥ 0", "state": "verified", "method": "arithmetic"}], "evidence": ["e-ref"]}},
  {"op": "put", "record": {"id": "f-false", "kind": "finding", "claim": C, "requirement": "n.k.1", "verdict": "false as printed", "counterexamples": ["x-zero"], "note": "k = 0, n = 1."}},
  {"op": "put", "record": {"id": "e-pro", "kind": "evidence", "claim": C, "role": "supports", "ref": cert("ToyAudit.bound_range_corrected_holds", "ToyAudit.bound_range_corrected", "proves", "∀ (n k : Nat), 1 ≤ k → n ≤ k * n ^ 2")}},
  {"op": "put", "record": {"id": "f-fixed", "kind": "finding", "claim": C, "requirement": "n.kc", "coverage": "full", "basis": "checked_bridge", "evidence": ["e-pro"], "note": "holds for k ≥ 1"}},
  {"op": "put", "record": {"id": "f-order", "kind": "finding", "claim": C, "requirement": "n.k.1", "difference": {"feature": "domain", "paper": "k ≥ 0", "lean": "1 ≤ k", "outcome": "difference", "transport": "none applies: k = 0 is excluded"}, "note": "the Lean adds k ≥ 1"}}], s)
# A difference recorded as resolved by a checked bridge Lean never checked, as a hand-edited
# workspace file can hold one (#499): the engine reads it as recorded, not resolved.
ws = wsp.read(p)
ws["records"]["f-bridge"] = {**ws["records"]["f-order"], "id": "f-bridge", "note": "SYNTHETIC-BRIDGE", "difference": {"feature": "representation", "paper": "k n²", "lean": "k * n ^ 2", "outcome": "resolved", "transport": "a bridge", "resolution": {"by": "checked bridge", "theorem": "ToyAudit.bound_range_corrected_holds", "target": "ToyAudit.bound_range_corrected", "text": "the bridge restates it"}}}
with wsp._locked(p):
    wsp._write(p, ws)
print("null")`);
      await pg.goto(`http://127.0.0.1:${port}/#/r/${TOY.release}/claim/${encodeURIComponent("T:eq:bound-range")}`);
      const inv = pg.locator("section.investigation");
      await inv.getByRole("button", { name: /^Continue ws-/ }).click();
      const req = inv.locator("[data-req='n.k.1']");
      await req.waitFor();
      const printed = req.locator(".estimate[data-reading=printed]");
      assert.match(await printed.textContent(), /Read as printed: for every n \(n ≥ 0\); for every k \(k ≥ 0\): n ≤ k n²/);
      const cx = printed.locator("[data-cx=x-zero]");
      assert.equal(await cx.getAttribute("data-standing"), "admissible counterexample");
      assert.match(await cx.textContent(), /n = 1, k = 0 reduces the reading to 1 ≤ k · 1², which fails \(at k = 0 it reads 1 ≤ 0\)\./);
      assert.match(await cx.locator(".cert").textContent(), /^Lean checks that the type of ToyAudit\.bound_range_at_one_false is the negation of ToyAudit\.bound_range_at_one \(∀ \(k : Nat\), 1 ≤ k \* 1 \^ 2\)\. It certifies that proposition only, not the reading it is attached to\./);
      assert.match(await printed.locator(".verdict").textContent(), /The printed step: false as printed/);
      // The corrected reading has its own evidence; the printed requirement stays.
      const corrected = req.locator(".estimate[data-reading='n.kc']");
      assert.match(await corrected.textContent(), /Read with the correction n\.kc: for every n \(n ≥ 0\); for every k \(k ≥ 1\): n ≤ k n²/);
      assert.equal(await corrected.locator("[data-cx]").count(), 0);
      assert.match(await corrected.locator(".cert").textContent(), /ToyAudit\.bound_range_corrected_holds is exactly ToyAudit\.bound_range_corrected/);
      assert.match(await inv.locator("[data-req='n.k']").textContent(), /n\.k for every k \(k ≥ 0\): every natural number k ≥ 0/);
      assert.match(await req.locator(".diff[data-feature=domain]").textContent(), /Domain, a difference: paper k ≥ 0; Lean 1 ≤ k · transport inspected: none applies/);
      const bridged = "recorded as resolved by a checked bridge; Lean does not check it now: Lean did not check it when it was recorded";
      assert.equal(words(await req.locator(".diff[data-feature=representation]").textContent()),
                   "Representation, recorded as resolved; Lean does not check its bridge now: paper k n²; Lean k * n ^ 2 · transport inspected: a bridge · " + bridged);
      const bridgeFinding = inv.locator("[data-kind=finding]", { hasText: "SYNTHETIC-BRIDGE" });
      assert.equal(await bridgeFinding.locator("strong").first().textContent(), "A representation difference: recorded as resolved; Lean does not check its bridge now");
      assert.match(await inv.locator("[data-kind=finding]", { hasText: "k = 0, n = 1." }).textContent(), /The printed step: false as printed/);
      // A finding recorded as a checked bridge with no bridge reads as the auditor's composition.
      const fixed = inv.locator("[data-kind=finding]", { hasText: "holds for k ≥ 1" });
      assert.match(await fixed.locator("strong").first().textContent(), /^Every clause, by an argument combining Lean results$/);
      assert.equal(await fixed.locator("[data-line='recorded']").textContent(),
                   "Recorded as a checked bridge; no bridge Lean checks now: no bridge is recorded.");
    });

    // #77: an informed investigation opens its saved evidence beside the claim, and keeps the
    // comparison's pins in its resume state: a resumed investigation shows them where they were,
    // on the same build only.
    await check("an investigation opens its saved evidence beside the claim and resumes its pins", 1300, async (pg) => {
      engine(String.raw`
import sys
from pathlib import Path
from prooflens import workspace as wsp
from prooflens.targets import Snapshot
(p, ws), = wsp.list_all(Path(sys.argv[1]))
wsp.update(p, [{"op": "put", "record": {"id": "e-even", "kind": "evidence", "claim": "T:thm:even-add", "ref": {"decl": "Toy.IsEven"}, "role": "supports"}}], Snapshot(Path(sys.argv[1]).parent / "toyws" / "data"))
print("null")`);
      const resume = () => engine(String.raw`
import json, sys
from pathlib import Path
from prooflens import workspace as wsp
(p, ws), = wsp.list_all(Path(sys.argv[1]))
print(json.dumps(ws["resume"]))`);
      await pg.goto(claimUrl);
      const inv = pg.locator("section.investigation");
      await inv.getByRole("button", { name: /^Continue ws-/ }).click();
      await inv.locator("button.ev[data-evidence='e-even']").click();
      const saved = pg.locator(".cmp .inspection[data-kind='evidence']");
      await saved.locator(".decl.inspector").waitFor();
      assert.match(await saved.textContent(), /Saved in the investigation ws-\w+ as supports/);
      assert.match(await saved.locator(".decl.inspector").textContent(), /Toy\.IsEven/);
      assert.ok(await pg.locator("h1").isVisible() && await pg.locator(".cmp .stmt .concl").isVisible(), "the claim stays");
      await saved.locator(".back").click();
      await saved.waitFor({ state: "detached" });
      // A definition pinned beside its row is saved where the investigation resumes.
      const row = pg.locator(".stmt [data-row='b:2']");
      await row.locator("[data-slot=readable] .ex .r", { hasText: /^IsEven$/ }).click();
      const panel = row.locator(".inspection");
      await panel.locator(".decl.inspector").waitFor();
      await panel.getByRole("button", { name: "Pin" }).click();
      assert.ok(await until(() => (resume().pinned || []).length === 1, 8000), "the pin is saved");
      const r = resume();
      assert.equal(r.claim, "T:thm:even-add");
      assert.deepEqual(r.pinned.map((x) => [x.token, x.at, x.release]), [["Toy.IsEven", "Toy.PaperSpec.thm_even_add::b:2", TOY.release]]);
      // Resumed in a new browser, the pin is where it was.
      const pg2 = await browser.newPage({ viewport: { width: 1300, height: 900 } });
      try {
        await pg2.goto(claimUrl);
        await pg2.locator("section.investigation").getByRole("button", { name: /^Continue ws-/ }).click();
        await pg2.locator(".stmt [data-row='b:2'] .inspection.pinned .decl.inspector").waitFor();
      } finally { await pg2.close(); }
      // A pin saved on another build of the project is not shown on this one.
      engine(String.raw`
import sys
from pathlib import Path
from prooflens import workspace as wsp
from prooflens.targets import Snapshot
(p, ws), = wsp.list_all(Path(sys.argv[1]))
pinned = [{**x, "release": "r-another-build"} for x in ws["resume"]["pinned"]]
wsp.update(p, [{"op": "resume", "state": {"claim": "T:thm:even-add", "pinned": pinned}}], Snapshot(Path(sys.argv[1]).parent / "toyws" / "data"))
print("null")`);
      const pg3 = await browser.newPage({ viewport: { width: 1300, height: 900 } });
      try {
        await pg3.goto(claimUrl);
        const inv3 = pg3.locator("section.investigation");
        await inv3.getByRole("button", { name: /^Continue ws-/ }).click();
        await inv3.locator("button.ev[data-evidence='e-even']").waitFor();
        assert.equal(await pg3.locator(".inspection").count(), 0, "no pin from another build");
        assert.equal(resume().pinned[0].release, "r-another-build", "and the saved one is left as it was");
      } finally { await pg3.close(); }
    });

    // The informed order (#128), from the engine's own local server: asked for before anything is
    // fetched, its exposure recorded before it is shown, the order and reasons the engine gives,
    // and held back from a reading locked without it until that reading's verdict.
    await check("the informed review order is asked for, recorded as exposure and held back before a verdict", 1300, async (pg) => {
      const queue = queueFor(path.join(root, "toyws", "data"));
      const expected = engine(String.raw`
import json, sys
from pathlib import Path
from prooflens import workspace as wsp
from prooflens.review_cli import order_route
from prooflens.targets import Snapshot
work = Path(sys.argv[1])
data = work.parent / "toyws" / "data"
(p, ws), = wsp.list_all(work)
wsp.update(p, [{"op": "put", "record": {"kind": "question", "claim": "T:prop:pred", "text": "Is n = 0 allowed?"}},
               {"op": "put", "record": {"kind": "finding", "claim": "T:cor:even-triangle", "coverage": "changed", "note": "Stated for n ≥ 1."}}], Snapshot(data))
print(json.dumps(order_route(work, data)({"order": ["informed"]})))`);
      const byId = Object.fromEntries(queue.units.map((u) => [u.id, u]));
      const locked = "spec:Toy.PaperSpec.prop_pred";
      assert.equal(queue.units[0].id, locked, "first in the queue's order");
      assert.equal(expected.units[0].id, locked, "first in the informed order");
      assert.match(expected.units[0].reason, /^An open question is recorded; /);
      assert.ok(expected.drawn.includes("T:prop:pred") && expected.drawn.includes("T:cor:even-triangle"));
      assert.notDeepEqual(expected.units.map((u) => u.id), queue.units.filter((u) => u.state !== "reviewed").map((u) => u.id));
      const saved = () => pg.evaluate((k) => JSON.parse(localStorage.getItem(k) || "{}"), REVIEW_KEY);
      // The page keeps the reviewer's work in their workspace, through the engine's review
      // service: `shared()` is that work as the engine has it.
      const shared = () => reviewState("human:Synthetic-reviewer");
      // A reading locked in a terminal before the informed order is chosen (at a time well before
      // it: times are kept to the second, and one in the same second counts as before the lock);
      // its verdict is not yet recorded.
      reviewSteps("human:Synthetic-reviewer", String.raw`
s.read("spec:Toy.PaperSpec.prop_pred")
s.lock("spec:Toy.PaperSpec.prop_pred", "A reading locked before the informed order.")
s.work["drafts"]["spec:Toy.PaperSpec.prop_pred"]["locked_at"] = "2026-01-01T00:00:00Z"
s.save()`);
      await pg.goto(`http://127.0.0.1:${port}/#/r/${TOY.release}/review`);
      await pg.evaluate((k) => localStorage.setItem(k, JSON.stringify({ reviewer: { kind: "human", name: "Synthetic reviewer" } })), REVIEW_KEY);
      const asked = [];
      pg.on("request", (r) => { if (r.url().includes("/api/review-order")) asked.push(r.url()); });
      await pg.reload();
      await whyIs(pg, `Statement · ${byId[locked].reason}`);
      assert.match(await pg.locator(".review .locked").textContent(), /A reading locked before the informed order\./);
      const order = pg.getByRole("combobox", { name: "Order", exact: true });
      assert.equal(await order.locator("option[value=informed]").evaluate((o) => o.disabled), false, "the local server offers it");
      // Choosing it asks first; nothing is fetched or recorded until the reviewer agrees.
      await order.selectOption("informed");
      const ask = pg.getByRole("region", { name: "The informed order" });
      await ask.waitFor();
      assert.match(await ask.textContent(), /prior interpretations[\s\S]*recorded as not blind/);
      assert.equal(await order.inputValue(), "priority");
      await ask.getByRole("button", { name: "Keep the priority order" }).click();
      assert.equal(await ask.count(), 0);
      assert.deepEqual(asked, []);
      assert.deepEqual(shared().exposure, []);
      await order.selectOption("informed");
      await ask.getByRole("button", { name: "Use the informed order" }).click();
      await pg.locator(".review [role=status]", { hasText: "draws on the workspaces' records" }).waitFor();
      assert.equal((await saved()).order, "informed");
      assert.deepEqual(shared().exposure.map((e) => [e.what, e.claims, e.how]),
                       [[["prior interpretations"], [...expected.drawn].sort(), "interpretation-informed review order"]]);
      // The reading locked without it: its card keeps the queue's reason until the verdict.
      await whyIs(pg, `Statement · ${byId[locked].reason} · the informed order's reason for it is shown after your verdict`);
      await pg.getByRole("textbox", { name: "Comparison", exact: true }).fill("The synthetic comparison of this reading.");
      await pg.getByRole("button", { name: "Matches the paper", exact: true }).click();
      await pg.getByRole("radio", { name: "Faithful", exact: true }).check();
      await pg.getByRole("button", { name: "Record verdict and show the author's review" }).click();
      await whyIs(pg, `Statement · ${expected.units[0].reason}`);
      await pg.getByRole("button", { name: "Save report", exact: true }).click();
      assert.ok(await until(() => shared().reports.length === 1, 8000), "the report is saved in the workspace");
      assert.deepEqual(shared().reports[0].reading.revealed_by, [], "that reading was blind");
      // The next units come in the engine's informed order, with its reasons; a reading of a claim
      // the order drew on is recorded as not blind.
      const next = expected.units[1];
      assert.match(next.reason, /^An open question is recorded; /);
      await whyIs(pg, `${kindWord(byId[next.id])} · ${next.reason}`);
      await pg.locator(".review .unit .warn", { hasText: "prior interpretations of its claims (through the informed order)" }).waitFor();
      await pg.getByRole("textbox", { name: "Your reading", exact: true }).fill("A reading made after choosing the informed order.");
      await pg.getByRole("button", { name: "Lock my reading and show the Lean" }).click();
      await whyIs(pg, `${kindWord(byId[next.id])} · ${next.reason}`);
      assert.ok(await until(() => shared().drafts[next.id]?.stage === "compare", 8000), "the reading is locked in the workspace");
      const wid = shared().workspace.id;
      assert.deepEqual(shared().drafts[next.id].revealed_by, [{ unit: `workspace ${wid} (interpretation-informed review order)`, what: "author's review" }]);
      await pg.getByRole("button", { name: "Skip", exact: true }).click();
      for (const u of expected.units.slice(2, 5)) {
        await whyIs(pg, `${kindWord(byId[u.id])} · ${u.reason}`);
        await pg.getByRole("button", { name: "Skip", exact: true }).click();
      }
      // The choice is kept; loading it again records nothing new.
      await pg.reload();
      await pg.locator(".review [role=status]", { hasText: "draws on the workspaces' records" }).waitFor();
      assert.equal(await order.inputValue(), "informed");
      assert.equal(shared().exposure.length, 1);
    });

    // #478: under the local server, which offers the informed order, the Overview's Review next
    // is still the queue's own priority order, even for a reviewer who chose the informed order
    // on the review page: it asks for no order, fetches no workspace record and records nothing.
    await check("the overview's review next shows no prior interpretation", 1300, async (pg) => {
      const queue = queueFor(path.join(root, "toyws", "data"));
      const who = "human:Synthetic-reviewer";
      const before = reviewState(who).exposure;
      const asked = [];
      pg.on("request", (r) => { const u = new URL(r.url()).pathname; if (u.includes("/api/review-order") || u.includes("/data/work/")) asked.push(u); });
      await pg.goto(`http://127.0.0.1:${port}/#/r/${TOY.release}/overview`);
      await pg.evaluate((k) => localStorage.setItem(k, JSON.stringify({ reviewer: { kind: "human", name: "Synthetic reviewer" }, order: "informed" })), REVIEW_KEY);
      await pg.reload();
      const next = pg.getByRole("region", { name: "Review next" });
      await next.locator("li").first().waitFor();
      const open = queue.units.filter((u) => u.state !== "reviewed").slice(0, 5);
      assert.deepEqual(await next.locator("li").evaluateAll((xs) => xs.map((x) => x.dataset.unit)), open.map((u) => u.id));
      for (const [i, u] of open.entries()) assert.ok(words(await next.locator("li").nth(i).textContent()).endsWith(u.reason), u.id);
      assert.doesNotMatch(await next.textContent(), /recorded|open question/i);
      await pg.waitForLoadState("networkidle");
      assert.deepEqual(asked, []);
      assert.deepEqual(reviewState(who).exposure, before);
    });

    // An answer to the list of workspaces that cannot be read (cut short as a page reloads, or
    // not this server's) is an error: the overview does not fail on it (#787).
    await check("an unreadable list of workspaces is an error, not a page error", 1300, async (pg) => {
      await pg.route("**/api/workspaces", (route) => route.fulfill({ status: 200, contentType: "application/json", body: "{" }));
      await pg.goto(`http://127.0.0.1:${port}/#/r/${TOY.release}/overview`);
      await pg.getByRole("region", { name: "Review next" }).locator("li").first().waitFor();
      await pg.waitForLoadState("networkidle");
    });

    // #495: the review page acts on the reviewer's workspace only once the engine has given it.
    // `holdWork(pg)` holds the engine's answers to the page's reads of the review work (GET
    // /api/review) for a workspace (`""`: none named, the reviewer's first) until released.
    const holdWork = async (pg) => {
      const gates = new Map();
      await pg.route(/\/api\/review\?/, async (route) => {
        const response = await route.fetch();
        const gate = gates.get(new URL(route.request().url()).searchParams.get("workspace") || "");
        if (gate) await gate.promise;
        await route.fulfill({ response }).catch(() => {});
      });
      return {
        hold: (ws) => { let release; gates.set(ws, { promise: new Promise((ok) => { release = ok; }), release: () => release() }); },
        release: (ws) => { gates.get(ws)?.release(); gates.delete(ws); },
      };
    };
    const posted = (pg) => {
      const out = [];
      pg.on("request", (r) => { if (r.method() === "POST" && new URL(r.url()).pathname === "/api/review") out.push({ ...JSON.parse(r.postData() || "{}"), at: Date.now() }); });
      return out;
    };
    const ordered = (exposure) => exposure.filter((e) => e.how === "interpretation-informed review order");
    // An auditor's open question, which the informed order draws on.
    const openQuestion = () => engine(String.raw`
import sys
from pathlib import Path
from prooflens import review_cli as rc
from prooflens import workspace as wsp
from prooflens.targets import Snapshot
work = Path(sys.argv[1])
s = Snapshot(work.parent / "toyws" / "data")
p = wsp.open_for(work, rc.parse_reviewer("human:Open-auditor"), "informed", sources=s.sources())
if "q-open" not in wsp.read(p)["records"]:
    wsp.update(p, [{"op": "put", "record": {"id": "q-open", "kind": "question", "claim": "T:thm:bound", "text": "Is C uniform?"}}], s)`);

    await check("the review page records the informed order's exposure only in a workspace it has loaded", 1300, async (pg) => {
      queueFor(path.join(root, "toyws", "data"));
      openQuestion();
      const who = "human:Late-reviewer";
      const held = await holdWork(pg);
      const posts = posted(pg);
      const asked = [];
      pg.on("request", (r) => { if (new URL(r.url()).pathname === "/api/review-order") asked.push(r.url()); });
      await pg.goto(`http://127.0.0.1:${port}/#/r/${TOY.release}/review`);
      held.hold("");
      await pg.evaluate((k) => localStorage.setItem(k, JSON.stringify({ reviewer: { kind: "human", name: "Late reviewer" }, order: "informed" })), REVIEW_KEY);
      await pg.reload();
      await pg.locator(".review .bar").waitFor();
      // While the engine has not given the work, the page asks for no order and records nothing.
      await pg.waitForTimeout(1500);
      assert.deepEqual([asked, posts.map((x) => x.action)], [[], []]);
      assert.equal(await pg.locator(".review [data-workspace]").count(), 0);
      held.release("");
      await pg.locator(".review [data-workspace]").waitFor();
      await pg.locator(".review [role=status]", { hasText: "draws on the workspaces' records" }).waitFor();
      assert.ok(posts.some((x) => x.action === "expose"));
      assert.equal(ordered(reviewState(who).exposure).length, 1, "recorded in the workspace the page works in");
    });

    await check("an answer the review page cannot read is an error, not a workspace", 1300, async (pg) => {
      // A body cut short (a read interrupted, say by a reload): the page shows why and offers to
      // read the work again; it draws nothing from it.
      queueFor(path.join(root, "toyws", "data"));
      let cut = true;
      await pg.route(/\/api\/review\?/, async (route) => {
        if (!cut) return route.continue();
        await route.fulfill({ status: 200, contentType: "application/json", body: '{"schema": "machinechecked/review-work@1", "workspace": ' });
      });
      await pg.goto(`http://127.0.0.1:${port}/#/r/${TOY.release}/review`);
      await pg.evaluate((k) => localStorage.setItem(k, JSON.stringify({ reviewer: { kind: "human", name: "Synthetic reviewer" } })), REVIEW_KEY);
      await pg.reload();
      await pg.locator(".review [role=alert]", { hasText: "could not be read" }).waitFor();
      assert.equal(await pg.locator(".review [data-workspace]").count(), 0);
      assert.equal(await pg.locator(".review .unit").count(), 0, "no unit is begun");
      cut = false;
      await pg.getByRole("button", { name: "Read it again", exact: true }).click();
      await pg.locator(".review [data-workspace]").waitFor();
      assert.equal(await pg.locator(".review [role=alert]").count(), 0);
    });

    await check("switching workspaces records the informed order's exposure in the one chosen, once loaded", 1300, async (pg) => {
      queueFor(path.join(root, "toyws", "data"));
      openQuestion();
      // Two workspaces of one reviewer: the first, and a copy of it under another id.
      const ids = engine(String.raw`
import json, sys
from pathlib import Path
from prooflens import review_cli as rc
from prooflens import workspace as wsp
from prooflens.targets import Snapshot
work = Path(sys.argv[1])
s = Snapshot(work.parent / "toyws" / "data")
p = wsp.open_for(work, rc.parse_reviewer("human:Switch-reviewer"), "independent", sources=s.sources())
a = wsp.export(p)
wsp.import_(work, {**a, "id": "ws-switch-second"}, s, "human:Switch-reviewer", "test")
print(json.dumps({"a": a["id"], "b": "ws-switch-second"}))`);
      const file = (id) => JSON.parse(fs.readFileSync(path.join(work, "review-work", id === ids.a ? "human_Switch-reviewer.json" : `${id}.json`), "utf8"));
      const held = await holdWork(pg);
      await pg.goto(`http://127.0.0.1:${port}/#/r/${TOY.release}/review`);
      // The first workspace's answer is held; the reviewer chooses the other meanwhile.
      held.hold("");
      await pg.evaluate((k) => localStorage.setItem(k, JSON.stringify({ reviewer: { kind: "human", name: "Switch reviewer" }, order: "informed" })), REVIEW_KEY);
      await pg.reload();
      const choice = pg.getByRole("combobox", { name: "Workspace", exact: true });
      await pg.waitForFunction(() => document.querySelectorAll(".review select[aria-label=Workspace] option").length === 2);
      await choice.selectOption(ids.b);
      await pg.locator(`.review [data-workspace="${ids.b}"]`).waitFor();
      await pg.locator(".review [role=status]", { hasText: "draws on the workspaces' records" }).waitFor();
      // The first workspace's answer, given late, does not take the page back to it.
      held.release("");
      await pg.waitForTimeout(1000);
      assert.equal(await pg.locator(`.review [data-workspace="${ids.b}"]`).count(), 1);
      assert.equal(ordered(file(ids.a).exposure || []).length, 0, "nothing recorded in a workspace never loaded");
      assert.equal(ordered(file(ids.b).exposure || []).length, 1);
      // Back to the first, its answer held: nothing is recorded there until it is loaded, and then
      // the informed order is asked for again and recorded there.
      held.hold(ids.a);
      await choice.selectOption(ids.a);
      await pg.waitForTimeout(1500);
      assert.equal(ordered(file(ids.a).exposure || []).length, 0);
      assert.equal(await pg.locator(".review [data-workspace]").count(), 0);
      held.release(ids.a);
      await pg.locator(`.review [data-workspace="${ids.a}"]`).waitFor();
      await pg.locator(".review [role=status]", { hasText: "draws on the workspaces' records" }).waitFor();
      assert.ok(await until(() => ordered(file(ids.a).exposure || []).length === 1, 8000), "recorded in the workspace chosen");
    });

    // #122: one review, begun in the reader and continued in a terminal, and the other way
    // round, under the engine's own local server: the same draft, pins, exposure and verdict.
    await check("a review begun in the reader is continued in a terminal, and the other way round", 1300, async (pg) => {
      const who = "human:Resume-reviewer";
      const state = () => reviewState(who);
      const queue = JSON.parse(fs.readFileSync(path.join(root, "toyws", "data", "review-queue.json"), "utf8"));
      const unit = queue.units.find((u) => u.claims.some((c) => c.id === "T:thm:even-add"));
      // Opened from the claim's page: its Lean was shown before the reading.
      await pg.goto(`http://127.0.0.1:${port}/#/r/${TOY.release}/read/T/T%3Athm%3Aeven-add`);
      await pg.getByRole("button", { name: "More", exact: true }).click();
      await pg.getByRole("link", { name: "Review it", exact: true }).click();
      // The claim page's investigation asks for a name too: this is the review page's.
      const setup = pg.locator("main.review .setup");
      await setup.getByRole("textbox", { name: "Your name" }).fill("Resume reviewer");
      await setup.getByRole("button", { name: "Start", exact: true }).click();
      await pg.locator(".review .unit .warn", { hasText: "prior exposure" }).waitFor();
      const reading = "Every pair of even natural numbers has an even sum, read in the reader.";
      await pg.getByRole("textbox", { name: "Your reading", exact: true }).fill(reading);
      // What is typed is saved in the workspace before it is locked.
      assert.ok(await until(() => state().drafts[unit.id]?.reading === reading, 8000), "the typed reading is saved");
      await pg.getByRole("button", { name: "Lock my reading and show the Lean" }).click();
      assert.ok(await until(() => state().drafts[unit.id]?.stage === "compare", 8000), "the reading is locked");
      // The terminal continues it: the Lean, then the verdict.
      const after = reviewSteps(who, String.raw`
u = "${unit.id}"
s.show(u)
s.decide(u, "faithful", "Compared in the terminal: the same quantifiers.", coverage={"coverage": "full", "basis": "direct"})`);
      const d = after.drafts[unit.id];
      assert.equal(d.reading, reading);
      assert.deepEqual(d.source_sha256, unit.source_sha256 ?? null);
      // Back in the reader: the terminal's verdict, then the author's review, recorded as shown.
      await pg.reload();
      await pg.locator(".review .unit", { hasText: "Your verdict: faithful" }).waitFor();
      assert.match(await pg.locator(".review .unit").textContent(), /Your coverage: Every clause/);
      assert.ok(await until(() => !!state().drafts[unit.id].author_shown_at, 8000), "the engine recorded that the author's review was shown");
      await pg.waitForFunction(() => ![...document.querySelectorAll(".review .unit p.muted")].some((x) => x.textContent === "Loading…"));
      await pg.getByRole("textbox", { name: "Response to the author’s review" }).fill("none");
      await pg.getByRole("button", { name: "Save report", exact: true }).click();
      assert.ok(await until(() => state().reports.length === 1, 8000), "the report is saved");
      const r = state().reports[0];
      assert.equal(r.reading.text, reading);
      assert.equal(r.verdict.value, "faithful");
      assert.equal(r.comparison.text, "Compared in the terminal: the same quantifiers.");
      assert.deepEqual(r.correspondence, { coverage: "full", basis: "direct" });
      assert.deepEqual(r.reading.revealed_by.map((s) => s.what), ["Lean"], "the claim's page showed its Lean");
      assert.match(r.reading.revealed_by[0].unit, /\(the claim's page in the reader\)$/);
      // The other way round: a reading locked in the terminal is finished in the reader. The
      // page offers the queue's first open unit.
      const second = queue.units.find((u) => u.state !== "reviewed" && u.id !== unit.id);
      const begun = reviewSteps(who, String.raw`
u = "${second.id}"
s.read(u)
s.lock(u, "A reading of the second unit, locked in the terminal.")`);
      assert.equal(begun.drafts[second.id].stage, "compare");
      await pg.goto(`http://127.0.0.1:${port}/#/r/${TOY.release}/review`);
      await pg.locator(".review .locked", { hasText: "A reading of the second unit, locked in the terminal." }).waitFor();
      await pg.getByRole("textbox", { name: "Comparison", exact: true }).fill("Compared in the reader.");
      await pg.getByRole("button", { name: "Matches the paper", exact: true }).click();
      await pg.getByRole("radio", { name: "Faithful", exact: true }).check();
      await pg.getByRole("button", { name: "Record verdict and show the author's review" }).click();
      assert.ok(await until(() => state().drafts[second.id]?.stage === "author" && !!state().drafts[second.id].author_shown_at, 8000));
      const done = reviewSteps(who, String.raw`
r = s.submit("${second.id}", "none")`);
      const r2 = done.reports.find((x) => x.unit.id === second.id);
      assert.equal(r2.comparison.text, "Compared in the reader.");
      assert.equal(r2.reading.text, "A reading of the second unit, locked in the terminal.");
      assert.ok(r2.reading.locked_at <= r2.comparison.decided_at && r2.comparison.decided_at <= r2.author_review.shown_at);
    });
    // #673: the choice is offered at the review page's author step, never before, and the report
    // links the one the verdict rests on. (Last here: its reviewer's workspace is one more.)
    await check("the review page offers the reading choices at its author step, and the report links them", 1300, async (pg) => {
      const unit = "spec:Toy.PaperSpec.thm_even_add", who = "human:Choice-reviewer";
      queueFor(path.join(root, "toyws", "data"));
      reviewSteps(who, String.raw`
s.begin("${unit}")
s.lock("${unit}", "Even numbers add to an even number.")
s.save()`);
      await pg.goto(`http://127.0.0.1:${port}/#/r/${TOY.release}/review?unit=${encodeURIComponent(unit)}`);
      await pg.evaluate((k) => localStorage.setItem(k, JSON.stringify({ reviewer: { kind: "human", name: "Choice reviewer" } })), REVIEW_KEY);
      await pg.reload();
      await pg.getByRole("textbox", { name: "Comparison", exact: true }).waitFor();
      // At step 2 nothing of the choice is on the page.
      assert.equal(await pg.locator(".reading-choice").count(), 0);
      assert.doesNotMatch(await pg.locator("main").textContent(), /The paper writes n = 2k/);
      await pg.getByRole("textbox", { name: "Comparison", exact: true }).fill("Faithful if even means n = 2k; under n mod 2 = 0 the same.");
      await pg.getByRole("button", { name: "Matches the paper", exact: true }).click();
      await pg.getByRole("radio", { name: "Faithful", exact: true }).check();
      await pg.getByRole("button", { name: "Record verdict and show the author's review" }).click();
      const c = pg.locator('.reading-choice[data-choice="T:def:even:even"]');
      await c.waitFor();
      assert.match((await c.textContent()).replace(/\s+/g, " "), /Chosen: two, n = 2k for some k\. Reason: The paper writes n = 2k\./);
      await c.getByRole("checkbox", { name: "My verdict rests on how this reading is settled" }).check();
      await pg.getByRole("button", { name: "Save report", exact: true }).click();
      assert.ok(await until(() => reviewState(who).reports.length === 1, 8000), "the report is saved");
      const r = reviewState(who).reports[0];
      assert.deepEqual(r.reading_choices.map((x) => [x.claim, x.choice]), [["T:def:even", "even"]]);
      assert.match(r.reading_choices[0].sha256, /^choice-v1:/);
    });
    // #612: work a collaborator shared on purpose, in the project's machinechecked-work/: listed
    // in the informed Investigation section, shown read-only, continued into the auditor's own
    // workspace on request; loading it again adds nothing.
    {
      fs.mkdirSync(path.join(root, "machinechecked-work"), { recursive: true });
      const sharedDoc = { schema: "prooflens/shared-work@1", shared_at: "2026-11-20T10:00:00Z", release: TOY.release,
        workspace: "ws-colleague", mode: "informed",
        contributor: { id: "human:B-Colleague", kind: "human", name: "B. Colleague", identity: "self-declared" },
        claims: ["T:thm:even-add"],
        records: { "f-shared": { id: "f-shared", kind: "finding", claim: "T:thm:even-add", rev: 2, state: "submitted",
          coverage: "full", note: "SHARED: the sum of two evens is even, as <b>stated</b>.", evidence: [],
          created_at: "2026-11-19T10:00:00Z", created_by: "human:B-Colleague", submitted_at: "2026-11-19T11:00:00Z" } } };
      fs.writeFileSync(path.join(root, "machinechecked-work", "colleague.json"), JSON.stringify(sharedDoc));
    }
    for (const width of [1300, 390]) {
      await check("shared work is listed in the investigation, shown read-only and continued on request", width, async (pg) => {
        await pg.goto(claimUrl);
        const inv = pg.locator("section.investigation");
        // The auditor's own workspace, by its reviewer: other checks here open informed workspaces
        // of their own, and the shared work must come into this one.
        await inv.locator("p", { hasText: "human:Test-Auditor" }).getByRole("button", { name: /^Continue ws-/ }).click();
        const box = inv.locator('.shared-file[data-shared="machinechecked-work/colleague.json"]');
        await box.waitFor();
        assert.match((await box.textContent()).replace(/\s+/g, " "), /Shared by B\. Colleague \(human:B-Colleague\): 1 finding\(s\) on T:thm:even-add/);
        await box.getByRole("button", { name: "Show" }).click();
        const rec = box.locator('li[data-record="f-shared"]');
        await rec.waitFor();
        assert.match(await rec.textContent(), /by human:B-Colleague: SHARED: the sum of two evens is even, as <b>stated<\/b>\./);
        assert.equal(await box.locator("li b").count(), 0, "as text");
        await box.getByRole("button", { name: "Continue in my workspace" }).click();
        const note = inv.locator("[data-shared-note]");
        await note.waitFor();
        assert.match(await note.textContent(), width === 1300 ? /^1 record\(s\) added, 0 already here\.$/ : /^0 record\(s\) added, 1 already here\.$/);
        const [scroll, client] = await pg.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
        assert.ok(scroll <= client, `the page scrolls sideways (${scroll} > ${client})`);
      });
    }
  } finally { py.kill(); }
}

// The findings a revision of the paper reopens (#120), under the engine's own local server: a
// workspace made by the engine against the toy build, with the version map it keeps from an
// earlier release to this one (a synthetic map of the toy's claims: one moved and renumbered,
// one changed, one ambiguous), and a declaration changed in this build since.
{
  fs.cpSync(path.join(root, "toy"), path.join(root, "toyrev"), { recursive: true });
  const work = path.join(root, "toyrev-work");
  const made = spawnSync(process.env.PYTHON || "python3", ["-c", String.raw`
import json, sys
from pathlib import Path
from prooflens import review_cli as rc
from prooflens import workspace as wsp
from prooflens.targets import Snapshot
work, data, release = Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3]
s = Snapshot(data)
p = wsp.open_for(work, rc.parse_reviewer("human:Test-Auditor"), "informed", sources=s.sources())
put = lambda r: {"op": "put", "record": r}
wsp.update(p, [
  put({"id": "e-even", "kind": "evidence", "claim": "T:thm:even-add", "role": "supports", "ref": {"decl": "Toy.PaperSpec.thm_even_add"}}),
  put({"id": "f-moved", "kind": "finding", "claim": "T:thm:even-add", "coverage": "full", "basis": "direct", "evidence": ["e-even"], "note": "SYNTHETIC: the Lean states it."}),
  put({"id": "f-quiet", "kind": "finding", "claim": "T:thm:even-add", "coverage": "partial", "note": "SYNTHETIC: a note on the moved theorem."}),
  put({"id": "f-bound", "kind": "finding", "claim": "T:thm:bound", "coverage": "full", "note": "SYNTHETIC: the bound with its constant."}),
  put({"id": "f-pred", "kind": "finding", "claim": "T:prop:pred", "coverage": "partial", "note": "SYNTHETIC: the predecessor."})], s)
wsp.update(p, [{"op": "submit", "id": i, "base_rev": 1} for i in ("f-moved", "f-quiet", "f-bound", "f-pred")], s)
def side(cid, number, line, sha=None):
    return {"claim": cid, "number": number, "location": f"toy.tex:{line}", "sha256": sha or s.chunk(cid)["source_sha256"]}
doc = {"schema": "prooflens/version-map@1", "paper": "T", "from": {"release": "r-earlier"}, "to": {"release": release},
  "claims": [
    {"class": "moved", "reason": "the same text at another place, now Theorem 2.2", "by": ["text"], "renumbered": True, "moved": True,
     "from": side("T:thm:even-add", "Theorem 2.1", 40), "to": side("T:thm:even-add", "Theorem 2.2", 44)},
    {"class": "changed", "reason": "its label leads to a passage with other text", "by": ["label"],
     "from": side("T:thm:bound", "Theorem 2.5", 70), "to": side("T:thm:bound", "Theorem 2.6", 74, "f" * 64),
     "change": {"diff": ["--- toy.tex:70 at r1", "+++ toy.tex:74 at r2", "@@ -1 +1 @@", "-such that $T_n \\le C n^2$", "+such that $T_n \\le C n^2 + 1$ <img src=x onerror=alert(1)>"]}},
    {"class": "ambiguous", "reason": "label prop:pred occurs 2 times", "by": [], "from": side("T:prop:pred", "Proposition 2.3", 50), "to": None,
     "candidates": [{"claim": "T:prop:pred", "by": ["label"]}, {"claim": "T:rem:pred", "by": ["label"]}]}],
  "passages": []}
wsp.update(p, [{"op": "version-map", "map": doc}], s)
# A declaration the moved theorem's finding cites changes in this build.
for f in (data / "claims").glob("*.json"):
    t = f.read_text()
    fp = s.fingerprints()["Toy.PaperSpec.thm_even_add"]
    if fp in t:
        f.write_text(t.replace(fp, "pl-fp-v1:synthetic-later"))
# The build's semantic summary counts the workspace's findings in force, as a view's build does.
from prooflens.pipeline import with_workspace_findings
index = json.loads((data / "index.json").read_text())
chunks = {c["file"]: json.loads((data / "claims" / c["file"]).read_text()) for c in index["claims"]}
with_workspace_findings(data, index, index, chunks, work)
print(json.dumps({"id": wsp.read(p)["id"]}))`, work, path.join(root, "toyrev", "data"), TOY.release], { encoding: "utf8" });
  if (made.status !== 0) throw new Error("the engine could not make the workspace:\n" + made.stderr);
  const wsId = JSON.parse(made.stdout).id;
  const { spawn } = await import("node:child_process");
  const py = spawn(process.env.PYTHON || "python3", [path.join(here, "fixtures", "workspace_server.py"), path.join(root, "toyrev"), work]);
  const port = await new Promise((ok, fail) => {
    py.stdout.once("data", (d) => ok(String(d).trim()));
    py.once("exit", (c) => fail(new Error("the workspace server stopped: " + c)));
  });
  try {
    for (const width of [390, 1300]) {
      await check("the changes view shows the findings a revision of the paper reopens", width, async (pg) => {
        await pg.goto(`http://127.0.0.1:${port}/#/r/${TOY.release}/changes`);
        const section = pg.locator("[data-revision]");
        await section.waitFor();
        assert.match(await section.locator(".where").textContent(), new RegExp(`Workspace ${wsId}, paper T: release r-earlier → ${TOY.release}; version map kept by human:Test-Auditor`));
        // The changed theorem first: the earlier finding, the change with both texts, the
        // dependency and the question; the diff is text.
        const bound = section.locator("article[data-claim='T:thm:bound']");
        assert.match(await bound.locator("h3").textContent(), /Theorem 2\.5 → Theorem 2\.6\s*Passage changed/);
        assert.equal(await bound.locator("h3 a").getAttribute("href"), `#/r/${TOY.release}/claim/T%3Athm%3Abound`);
        const fb = bound.locator("[data-finding='f-bound']");
        assert.equal(await fb.getAttribute("data-state"), "reopened");
        assert.match(await fb.locator("p").first().textContent(), /^Due for review: finding f-bound by human:Test-Auditor: Every clause$/);
        assert.equal(await fb.locator(".earlier").textContent(), "SYNTHETIC: the bound with its constant.");
        assert.match(await fb.locator(".dep p").first().textContent(), /^Changed: the passage of T:thm:bound \(toy\.tex:70 → toy\.tex:74\): its label leads to a passage with other text\.$/);
        assert.deepEqual(await fb.locator(".diff .del").allTextContents(), ["-such that $T_n \\le C n^2$"]);
        assert.deepEqual(await fb.locator(".diff .add").allTextContents(), ["+such that $T_n \\le C n^2 + 1$ <img src=x onerror=alert(1)>"]);
        assert.equal(await fb.locator(".diff img").count(), 0);
        assert.equal(await fb.locator(".question").textContent(), "Does finding f-bound still hold for the changed text of Theorem 2.6 (T:thm:bound)?");
        // The ambiguous claim: not known to be current, with the candidates.
        const pred = section.locator("[data-finding='f-pred']");
        assert.equal(await pred.getAttribute("data-state"), "unchecked");
        assert.match(await pred.locator(".dep p").textContent(), /^Not known: the passage of T:prop:pred \(toy\.tex:50\): the version map cannot tell which later claim Proposition 2\.3 \(T:prop:pred\) is: .*candidates: T:prop:pred, T:rem:pred.*--match\.$/);
        // The moved theorem: its passage keeps both findings current; the declaration one cites
        // changed in this build, which reopens that one only.
        const moved = section.locator("article[data-claim='T:thm:even-add']");
        assert.match(await moved.locator("h3").textContent(), /Theorem 2\.1 → Theorem 2\.2\s*Moved/);
        const fm = moved.locator("[data-finding='f-moved']");
        assert.equal(await fm.getAttribute("data-state"), "reopened");
        assert.match(await fm.locator(".kept").textContent(), /^Still current: the passage of T:thm:even-add: the same text at another place, now Theorem 2\.2\.$/);
        assert.equal(await fm.locator("[data-dep=build] p").first().textContent(), "Changed in this build: Toy.PaperSpec.thm_even_add changed.");
        const fq = moved.locator("[data-finding='f-quiet']");
        assert.equal(await fq.getAttribute("data-state"), "current");
        assert.match(await fq.textContent(), /Still current: finding f-quiet by human:Test-Auditor: Part of the claim[\s\S]*Still current: the passage of T:thm:even-add/);
        // Those with something to review come first.
        assert.deepEqual(await section.locator("article.claim").evaluateAll((xs) => xs.map((x) => x.dataset.claim)),
                         ["T:thm:bound", "T:thm:even-add", "T:prop:pred"]);
        assert.ok(await pg.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "no horizontal scroll");
        if (process.env.SHOTS) await pg.screenshot({ path: path.join(process.env.SHOTS, `revision-${width}.png`), fullPage: true });
      });
    }
    // #478: the Overview counts the findings in force as the Changes view judges them.
    await check("the overview counts the findings a revision reopens as due for review", 1300, async (pg) => {
      await pg.goto(`http://127.0.0.1:${port}/#/r/${TOY.release}/overview`);
      const group = pg.locator('.semantic [data-dimension="finding_currency"]');
      await group.waitFor();
      assert.deepEqual(await group.locator("button").allTextContents(),
                       ["Any", "Current (1 finding)", "Due for review (2 findings)", "Not known to be current (1 finding)"]);
      await group.getByRole("button", { name: "Due for review (2 findings)", exact: true }).click();
      assert.deepEqual(await pg.locator(".coverage .claims li .claim strong").allTextContents(), ["Theorem 2.1", "Theorem 2.5"]);
    });
    // The informed order on the review page (#477): a finding the revision reopened leads, with
    // the question a new reading answers, as `review next --order informed` gives them; the
    // queue's own order asks none.
    await check("the informed review order puts the findings a revision reopened first, with their questions", 1300, async (pg) => {
      const data = path.join(root, "toyrev", "data");
      const queue = queueFor(data);
      const r = spawnSync(process.env.PYTHON || "python3", ["-c", String.raw`
import json, sys
from pathlib import Path
from prooflens.review_cli import order_route
print(json.dumps(order_route(Path(sys.argv[1]), Path(sys.argv[2]))({"order": ["informed"]})))`, work, data], { encoding: "utf8" });
      if (r.status !== 0) throw new Error(r.stderr);
      const expected = JSON.parse(r.stdout);
      const at = expected.units.findIndex((u) => u.priority.tier === "reopened finding");
      const due = expected.units[at];
      assert.equal(due.id, "spec:Toy.PaperSpec.thm_bound");
      assert.ok(expected.units.slice(0, at).every((u) => u.id.startsWith("def:")), "only the definitions its review shows come before it");
      assert.match(due.reason, /^A recorded finding is due for review: the passage of Theorem 2\.6 changed in the revision; /);
      const qs = due.priority.signals.flatMap((s) => s.questions || []);
      assert.deepEqual(qs, ["Does finding f-bound still hold for the changed text of Theorem 2.6 (T:thm:bound)?"]);
      await pg.goto(`http://127.0.0.1:${port}/#/r/${TOY.release}/review`);
      await pg.evaluate((k) => localStorage.setItem(k, JSON.stringify({ reviewer: { kind: "human", name: "Revision reviewer" } })), REVIEW_KEY);
      await pg.reload();
      const first = queue.units.find((u) => u.state !== "reviewed");
      await whyIs(pg, `${kindWord(first)} · ${first.reason}`);
      const asked = pg.getByRole("list", { name: "Questions a new reading answers" });
      assert.equal(await asked.count(), 0, "the queue's own order asks nothing of the workspaces");
      const order = pg.getByRole("combobox", { name: "Order", exact: true });
      await order.selectOption("informed");
      const ask = pg.getByRole("region", { name: "The informed order" });
      assert.match(await ask.textContent(), /findings a change\s+made due for review/);
      await ask.getByRole("button", { name: "Use the informed order" }).click();
      await pg.locator(".review [role=status]", { hasText: "draws on the workspaces' records" }).waitFor();
      for (const u of expected.units.slice(0, at)) {
        await whyIs(pg, `${kindWord(queue.units.find((x) => x.id === u.id))} · ${u.reason}`);
        await pg.getByRole("button", { name: "Skip", exact: true }).click();
      }
      await whyIs(pg, `Statement · ${due.reason}`);
      assert.deepEqual(await asked.locator("li").allTextContents(), qs);
    });
    await check("a static copy of the site shows no workspace across the revision", 1300, async (pg) => {
      await pg.goto(origin + "/toychanges/" + `#/r/${TOY.release}/changes`);
      await pg.locator("[data-changes]").waitFor();
      assert.equal(await pg.locator("[data-revision]").count(), 0);
    });
  } finally { py.kill(); }
}

// Why a cited declaration is not known to be current (#434), under the engine's own local
// server: evidence recorded on the toy build, then naming a declaration this build shows no
// version of, and a draft finding citing it. The reader says why, beside each.
{
  fs.cpSync(path.join(root, "toy"), path.join(root, "toyunknown"), { recursive: true });
  const work = path.join(root, "toyunknown-work");
  const made = spawnSync(process.env.PYTHON || "python3", ["-c", String.raw`
import json, sys
from pathlib import Path
from prooflens import review_cli as rc
from prooflens import workspace as wsp
from prooflens.targets import Snapshot
work, data = Path(sys.argv[1]), Path(sys.argv[2])
s = Snapshot(data)
p = wsp.open_for(work, rc.parse_reviewer("human:Test-Auditor"), "informed", sources=s.sources())
wsp.update(p, [{"op": "put", "record": {"id": "e-gone", "kind": "evidence", "claim": "T:def:even", "role": "supports", "ref": {"decl": "Toy.IsEven"}}},
               {"op": "put", "record": {"id": "f-gone", "kind": "finding", "claim": "T:def:even", "coverage": "full", "evidence": ["e-gone"], "note": "SYNTHETIC: cites a declaration since renamed."}}], s)
ws = json.loads(p.read_text())
ws["records"]["e-gone"]["ref"]["decl"] = "Toy.IsEvenOld"
p.write_text(json.dumps(ws))
print(json.dumps({"id": ws["id"]}))`, work, path.join(root, "toyunknown", "data")], { encoding: "utf8" });
  if (made.status !== 0) throw new Error("the engine could not make the workspace:\n" + made.stderr);
  const { spawn } = await import("node:child_process");
  const py = spawn(process.env.PYTHON || "python3", [path.join(here, "fixtures", "workspace_server.py"), path.join(root, "toyunknown"), work]);
  const port = await new Promise((ok, fail) => {
    py.stdout.once("data", (d) => ok(String(d).trim()));
    py.once("exit", (c) => fail(new Error("the workspace server stopped: " + c)));
  });
  try {
    await check("a record not known to be current says why", 1300, async (pg) => {
      await pg.goto(`http://127.0.0.1:${port}/#/r/${TOY.release}/claim/${encodeURIComponent("T:def:even")}`);
      const inv = pg.locator("section.investigation");
      await inv.getByRole("button", { name: /^Continue ws-/ }).click();
      const f = inv.locator("[data-kind=finding]");
      await f.waitFor();
      assert.equal(await f.locator("[data-currency=unchecked]").count(), 1);
      assert.equal(await f.locator("[data-unknown='f-gone']").textContent(),
        "Not known to be current: this build shows no version of Toy.IsEvenOld.");
      assert.equal(await inv.locator("[data-unknown='e-gone']").textContent(),
        "Toy.IsEvenOld is not known to be current: this build shows no version of Toy.IsEvenOld.");
    });
  } finally { py.kill(); }
}

// #482: review work moves as a workspace file between a static copy of the site, the command line
// and `machinechecked view`, and back, keeping its drafts, findings, pins and exposure. One toy site
// is both the static copy (served here) and the last build of a project whose working directory the
// engine's local server and `machinechecked workspace` use.
for (const width of [1300, 390]) {
  const name = `wsfile-${width}`;
  const site = path.join(root, name);
  fs.cpSync(path.join(root, "toy"), site, { recursive: true });
  const queue = queueFor(path.join(site, "data"));
  const proj = path.join(root, `${name}-project`);
  const work = path.join(proj, ".machinechecked");
  fs.mkdirSync(work, { recursive: true });
  fs.writeFileSync(path.join(proj, "lakefile.toml"), 'name = "toy"\n');
  fs.symlinkSync(site, path.join(work, "site"), "dir");
  // `machinechecked ARGS...` in the project, with its JSON answer.
  const machinechecked = (...args) => {
    const r = spawnSync(process.env.PYTHON || "python3", ["-c", "import sys; from prooflens import cli; cli.main(sys.argv[1:])", ...args],
                        { cwd: proj, encoding: "utf8" });
    if (r.status !== 0) throw new Error(`machinechecked ${args.join(" ")}:\n${r.stdout}${r.stderr}`);
    return r.stdout.trim().startsWith("{") ? JSON.parse(r.stdout) : r.stdout;
  };
  const saved = async (download, file) => { fs.copyFileSync(await (await download).path(), file); return JSON.parse(fs.readFileSync(file, "utf8")); };
  const exported = (pg, file) => {
    const download = pg.waitForEvent("download");
    return pg.getByRole("button", { name: "Export workspace", exact: true }).click().then(() => saved(download, file));
  };
  const choose = async (pg, file) => {
    const chooser = pg.waitForEvent("filechooser");
    await pg.getByRole("button", { name: "Import workspace", exact: true }).click();
    await (await chooser).setFiles(file);
  };
  const refusal = /The file was not imported: not a workspace this version can read \(schema 'prooflens\/workspace@2'\)\./;
  const open = queue.units.filter((u) => u.state !== "reviewed");
  const [first, second] = open;
  assert.deepEqual([first.id, second.kind], ["spec:Toy.PaperSpec.prop_pred", "def"], "the toy queue as this test reads it");
  const newer = path.join(root, `${name}-newer.json`);
  fs.writeFileSync(newer, JSON.stringify({ schema: "prooflens/workspace@2", id: "ws-from-a-later-version", mode: "independent" }));
  const { spawn } = await import("node:child_process");
  const py = spawn(process.env.PYTHON || "python3", [path.join(here, "fixtures", "workspace_server.py"), site, work]);
  const port = await new Promise((ok, fail) => {
    py.stdout.once("data", (d) => ok(String(d).trim()));
    py.once("exit", (c) => fail(new Error("the workspace server stopped: " + c)));
  });
  try {
    await check("review work travels as a workspace file between a static copy, the command line and view", width, async (pg) => {
      // On the static copy: a report, a draft at step 2, and the claim's Lean seen before a reading.
      await pg.goto(`${origin}/${name}/#/r/${TOY.release}/read/T/T%3Aprop%3Apred`);
      await pg.getByRole("button", { name: "More", exact: true }).click();
      await pg.getByRole("link", { name: "Review it", exact: true }).click();
      await pg.getByRole("textbox", { name: "Your name" }).fill("Synthetic reviewer");
      await pg.getByRole("button", { name: "Start", exact: true }).click();
      await pg.locator(".review .unit .warn", { hasText: "prior exposure" }).waitFor();
      await pg.getByRole("textbox", { name: "Your reading", exact: true }).fill("For every natural number n, the predecessor of n is at most n.");
      await pg.getByRole("button", { name: "Lock my reading and show the Lean" }).click();
      await pg.getByRole("button", { name: "Quantifiers and their order: matches", exact: true }).click();
      await pg.getByRole("textbox", { name: "Comparison", exact: true }).fill("The quantifier and the bound agree.");
      await pg.getByRole("button", { name: "Matches the paper", exact: true }).click();
      await pg.getByRole("radio", { name: "Faithful", exact: true }).check();
      await pg.getByRole("button", { name: "Record verdict and show the author's review" }).click();
      await pg.getByRole("button", { name: "Save report", exact: true }).click();
      await pg.getByRole("button", { name: "Export reports (1 new)", exact: true }).waitFor();
      await pg.goto(`${origin}/${name}/#/r/${TOY.release}/review`);
      await whyIs(pg, `Definition · ${second.reason}`);
      await pg.getByRole("textbox", { name: "Your reading", exact: true }).fill("The triangular number of n: the sum of the first n numbers.");
      await pg.getByRole("button", { name: "Lock my reading and show the Lean" }).click();
      await pg.getByRole("button", { name: "Its parameters: unsure", exact: true }).click();
      await pg.getByRole("textbox", { name: "Comparison", exact: true }).fill("The same recursion; the parameter's type to check.");
      const browserWork = (p = pg) => p.evaluate((k) => JSON.parse(localStorage.getItem(k)), REVIEW_KEY);
      const F1 = await exported(pg, path.join(root, `${name}-static.json`));
      const mine = await browserWork();
      assert.equal(F1.schema, "prooflens/workspace@1");
      assert.equal(F1.mode, "independent");
      assert.equal(F1.reviewer.id, "human:Synthetic-reviewer");
      assert.equal(mine.workspace.id, F1.id, "this browser's work is that workspace from now on");
      assert.deepEqual(F1.review, { drafts: mine.drafts, reports: mine.reports });
      assert.deepEqual(F1.review.drafts[second.id].checklist, { parameters: "unsure" });
      assert.deepEqual(F1.review.reports.map((r) => [r.unit.id, r.pins.fingerprint]), [[first.id, first.fingerprint]]);
      assert.deepEqual(F1.exposure.map((e) => [e.what, e.claims, e.how]), [[["Lean"], ["T:prop:pred"], "the claim's page in the reader"]]);
      assert.deepEqual(F1.review.reports[0].reading.revealed_by, [{ unit: "review page (the claim's page in the reader)", what: "Lean" }]);

      // In a terminal: `workspace import`, and a finding recorded in the workspace.
      const imported = machinechecked("workspace", "import", path.join(root, `${name}-static.json`), "--as", "human:Synthetic-reviewer");
      assert.deepEqual({ ...imported, path: null }, { workspace: F1.id, path: null, added: [], conflicts: [], problems: [],
        drafts: { applied: Object.keys(F1.review.drafts).sort().map((unit) => ({ unit, how: "added" })), not_applied: [] } });
      const ops = path.join(root, `${name}-ops.json`);
      fs.writeFileSync(ops, JSON.stringify({ ops: [{ op: "put", record: { id: "f-synthetic", kind: "finding", claim: "T:thm:triangle",
        coverage: "changed", note: "SYNTHETIC: a finding recorded in a terminal." } }] }));
      machinechecked("workspace", "update", ops, "--id", F1.id, "--as", "human:Synthetic-reviewer");

      // #493: a unit taken to step 2 on the static copy, exported and imported again: the newer
      // draft comes across, and the import says so.
      const pos = open.find((u) => u.id === "spec:Toy.PaperSpec.prop_pred_pos");
      await pg.goto(`${origin}/${name}/#/r/${TOY.release}/read/T/T%3Aprop%3Apred`);
      await pg.getByRole("button", { name: "More", exact: true }).click();
      await pg.getByRole("link", { name: "Review it", exact: true }).click();
      await whyIs(pg, `Statement · ${pos.reason}`);
      await pg.getByRole("textbox", { name: "Your reading", exact: true }).fill("For every positive n, the predecessor of n is below n.");
      await pg.getByRole("button", { name: "Lock my reading and show the Lean" }).click();
      await pg.getByRole("textbox", { name: "Comparison", exact: true }).waitFor();
      const F1b = await exported(pg, path.join(root, `${name}-static-b.json`));
      const again = machinechecked("workspace", "import", path.join(root, `${name}-static-b.json`), "--as", "human:Synthetic-reviewer");
      assert.deepEqual(again.drafts, { applied: [{ unit: pos.id, how: "advanced from step 1 to step 2" }], not_applied: [] });
      const kept = JSON.parse(fs.readFileSync(path.join(work, "review-work", `${F1.id}.json`), "utf8"));
      assert.deepEqual(kept.review.drafts[pos.id], F1b.review.drafts[pos.id]);
      assert.equal(kept.records["f-synthetic"].note, "SYNTHETIC: a finding recorded in a terminal.", "the finding recorded there stays");
      await pg.goto(`${origin}/${name}/#/r/${TOY.release}/review`);
      await whyIs(pg, `Definition · ${second.reason}`);

      // Under `view`: the page works in the imported workspace once it is chosen, continues the
      // draft, and exports the workspace as `workspace export` writes it.
      const F2file = path.join(root, `${name}-view.json`);
      const vp = await browser.newPage({ viewport: { width, height: 900 } });
      vp.setDefaultTimeout(10000);
      try {
        await vp.goto(`http://127.0.0.1:${port}/#/r/${TOY.release}/review`);
        await vp.evaluate((k) => localStorage.setItem(k, JSON.stringify({ reviewer: { kind: "human", name: "Synthetic reviewer" } })), REVIEW_KEY);
        await vp.reload();
        await vp.locator(".review [data-workspace]").waitFor();
        // The reviewer's first workspace, which the page begins its first unit in.
        const firstFile = path.join(work, "review-work", "human_Synthetic-reviewer.json");
        assert.ok(await until(() => fs.existsSync(firstFile), 8000), "the page began a unit in the first workspace");
        const first = JSON.parse(fs.readFileSync(firstFile, "utf8")).id;
        const choice = vp.getByRole("combobox", { name: "Workspace", exact: true });
        await choice.selectOption(F1.id);
        await vp.locator(`.review [data-workspace="${F1.id}"]`).waitFor();
        // The reviewer's first workspace, which the page began a unit in, stays on offer.
        await vp.waitForFunction(() => document.querySelectorAll(".review select[aria-label=Workspace] option").length === 2);
        assert.deepEqual((await choice.locator("option").allTextContents()).sort(), [`${F1.id} (independent)`, `${first} (independent)`].sort());
        await whyIs(vp, `Definition · ${second.reason}`);
        assert.equal(await vp.getByRole("button", { name: "Its parameters: unsure", exact: true }).getAttribute("aria-pressed"), "true");
        assert.equal(await vp.getByRole("textbox", { name: "Comparison", exact: true }).inputValue(), "The same recursion; the parameter's type to check.");
        await vp.getByRole("button", { name: "Matches the paper", exact: true }).click();
        await vp.getByRole("radio", { name: "Faithful", exact: true }).check();
        await vp.getByRole("button", { name: "Record verdict and show the author's review" }).click();
        await vp.getByRole("button", { name: "Save report", exact: true }).waitFor();
        const F2 = await exported(vp, F2file);
        const cli = path.join(root, `${name}-cli.json`);
        machinechecked("workspace", "export", "--id", F1.id, "--out", cli);
        assert.deepEqual({ ...F2, exported_at: null }, { ...JSON.parse(fs.readFileSync(cli, "utf8")), exported_at: null }, "as `workspace export` writes it");
        assert.deepEqual(F2.review.reports, F1.review.reports, "the report and its pins");
        assert.deepEqual(F2.exposure, F1.exposure, "what was seen");
        assert.equal(F2.records["f-synthetic"].note, "SYNTHETIC: a finding recorded in a terminal.");
        const d = F2.review.drafts[second.id], was = F1.review.drafts[second.id];
        assert.deepEqual([d.stage, d.verdict, d.checklist, d.reading, d.locked_at, d.lean.fingerprint],
                         ["author", "faithful", { parameters: "unsure" }, was.reading, was.locked_at, second.fingerprint]);
        // A response to the author's review typed here, then a file whose draft differs only in
        // that: the page asks first, and keeps the draft here when asked to.
        await vp.getByRole("textbox", { name: "Response to the author’s review" }).fill("Typed under view.");
        const inView = () => JSON.parse(fs.readFileSync(path.join(work, "review-work", `${F1.id}.json`), "utf8")).review.drafts[second.id];
        assert.ok(await until(() => inView().disagreements === "Typed under view.", 8000), "what was typed is saved");
        await choose(vp, F2file);
        const askView = vp.getByRole("region", { name: `Import workspace ${F1.id}` });
        await askView.waitFor();
        assert.match(await askView.textContent(), new RegExp(`draft of ${second.id.replace(/\./g, "\\.")} differs from the one here only in\\s+what was typed`));
        await askView.getByRole("button", { name: "Keep the drafts here" }).click();
        assert.match(await vp.locator(".review [role=status]", { hasText: "Imported workspace" }).textContent(),
                     /was not applied: differs from the draft here only in what was typed at step 3; kept as here\./);
        assert.equal(inView().disagreements, "Typed under view.");

        // A file of this reviewer's imported there: the page works in it.
        const copy = path.join(root, `${name}-copy.json`);
        fs.writeFileSync(copy, JSON.stringify({ ...F1, id: "ws-imported-in-view" }));
        await choose(vp, copy);
        await vp.locator(".review [role=status]", { hasText: "Imported workspace ws-imported-in-view; the review page works in it." }).waitFor();
        await vp.locator('.review [data-workspace="ws-imported-in-view"]').waitFor();
        await vp.locator(".review .steps li.on", { hasText: "2. Compare" }).waitFor();
        // A newer file is refused there, with the engine's reason.
        await choose(vp, newer);
        assert.match(await vp.locator(".review [role=alert]", { hasText: "not imported" }).textContent(), refusal);
        assert.ok(await vp.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "no horizontal scroll");
      } finally { await vp.close(); }

      // Back on the static copy: the file's draft continues the browser's, which it replaces; the
      // work is the workspace's, written again as it was read.
      const F2 = JSON.parse(fs.readFileSync(F2file, "utf8"));
      await choose(pg, F2file);
      // The drafts: the one continued under `view`, and the one taken to step 2 here.
      assert.equal(Object.keys(F2.review.drafts).length, 2);
      const imported2 = await pg.locator(".review [role=status]", { hasText: "Imported workspace" }).textContent();
      assert.match(imported2, new RegExp(`Imported workspace ${F1.id}: 2 drafts, 1 report, 1 record\\.`));
      assert.doesNotMatch(imported2, /not applied/);
      await pg.locator(".review .unit", { hasText: "Your verdict: faithful" }).waitFor();
      const F3 = await exported(pg, path.join(root, `${name}-static-again.json`));
      assert.deepEqual({ ...F3, exported_at: null, provenance: null }, { ...F2, exported_at: null, provenance: null },
                       "the drafts, findings, pins and exposure exactly");
      assert.deepEqual(F3.provenance.slice(0, -1), F2.provenance);
      assert.deepEqual([F3.provenance.at(-1).event, F3.provenance.at(-1).by, F3.provenance.at(-1).from],
                       ["imported", "human:Synthetic-reviewer", `${name}-view.json`]);
      // What was typed here at the same step: asked first, kept, or taken from the file.
      await pg.getByRole("textbox", { name: "Response to the author’s review" }).fill("Typed on the static copy.");
      await pg.waitForFunction(([k, id]) => JSON.parse(localStorage.getItem(k)).drafts[id]?.disagreements === "Typed on the static copy.", [REVIEW_KEY, second.id]);
      for (const [button, expected, how] of [["Keep the drafts here", "Typed on the static copy.", "import"],
                                              ["Take the file's drafts", F2.review.drafts[second.id].disagreements, "import, replaced"]]) {
        await choose(pg, F2file);
        const ask = pg.getByRole("region", { name: `Import workspace ${F1.id}` });
        await ask.waitFor();
        await ask.getByRole("button", { name: button }).click();
        await ask.waitFor({ state: "detached" });
        const w = await browserWork();
        assert.equal(w.drafts[second.id].disagreements, expected, button);
        const c = w.workspace.conflicts.at(-1);
        assert.deepEqual([c.id, c.how], [`draft ${second.id}`, how], button);
        assert.equal(w.drafts[second.id].locked_at, F2.review.drafts[second.id].locked_at, "the locked reading is as it was");
      }
      // A newer file is refused here too, with the reason, and changes nothing.
      const before = await browserWork();
      await choose(pg, newer);
      assert.match(await pg.locator(".review [role=alert]", { hasText: "not imported" }).textContent(), refusal);
      assert.deepEqual(await browserWork(), before);
      assert.ok(await pg.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "no horizontal scroll");

      // Another browser, with no reviewer named yet, continues the workspace from the file.
      const other = await browser.newPage({ viewport: { width, height: 900 } });
      other.setDefaultTimeout(10000);
      try {
        await other.goto(`${origin}/${name}/#/r/${TOY.release}/review`);
        await choose(other, F2file);
        await other.locator(".review .who", { hasText: "human:Synthetic-reviewer" }).waitFor();
        await other.locator(".review .unit", { hasText: "Your verdict: faithful" }).waitFor();
        const theirs = await browserWork(other);
        assert.deepEqual([theirs.drafts, theirs.reports, theirs.exposure], [F2.review.drafts, F2.review.reports, F2.exposure]);
      } finally { await other.close(); }
    });
  } finally { py.kill(); }
}

// #501: computed hints beside the aligned row, under the engine's own local server. The structure
// fixture's Theorem 17 states `JetBound f S (n + 5) C → JetBound f S (n + 4) C`; the build's copy
// of its source here writes the claim with m for the Lean's n. An investigation aligns m with n,
// the assumption's m + 5 with the hypothesis (a rename: no hint), and the conclusion's m + 4 with
// the hypothesis too (an index offset). The hint is a computed pointer, dismissed with a reason in
// the Investigation, and review's Compare stage shows none.
{
  const base = path.join(root, "hintws");
  const site = path.join(base, "site");
  fs.cpSync(path.join(root, "structure"), site, { recursive: true });
  const jetLine = "If the first $n + 5$ differences of $f$ are bounded by $C$ on $S$, so are the first $n + 4$.";
  const paper = fs.readFileSync(path.join(here, "..", "..", "tests", "fixtures", "structure", "paper", "main.tex"), "utf8");
  assert.ok(paper.includes(jetLine));
  fs.mkdirSync(path.join(base, "sources", "P"), { recursive: true });
  fs.writeFileSync(path.join(base, "sources", "P", "main.tex"), paper.replace(jetLine, jetLine.replaceAll("$n + ", "$m + ")));
  const line = paper.split("\n").indexOf(jetLine) + 1;
  const work = path.join(base, "work");
  const engine = (code, ...args) => {
    const r = spawnSync(process.env.PYTHON || "python3", ["-c", code, work, path.join(site, "data"), ...args], { encoding: "utf8" });
    if (r.status !== 0) throw new Error(r.stderr);
    return r.stdout.trim() ? JSON.parse(r.stdout) : null;
  };
  const made = engine(String.raw`
import json, sys
from pathlib import Path
from prooflens import review_cli as rc
from prooflens import workspace as wsp
from prooflens.targets import Snapshot
work, s, line = Path(sys.argv[1]), Snapshot(Path(sys.argv[2])), int(sys.argv[3])
C = "P:thm:jet"
p = wsp.open_for(work, rc.parse_reviewer("human:Hint-Auditor"), "informed", sources=s.sources())
put = lambda r: {"op": "put", "record": {"claim": C, **r}}
region = {"file": "main.tex", "start_line": line}
wsp.update(p, [
  put({"id": "r-m", "kind": "requirement", "local_id": "m", "form": "for every", "binds": ["m"], "text": "for every m"}),
  put({"id": "r-h", "kind": "requirement", "local_id": "m.h", "parent": "m", "form": "assumption", "text": "the first m + 5 differences are bounded"}),
  put({"id": "r-c", "kind": "requirement", "local_id": "m.c", "parent": "m", "form": "conclusion", "text": "so are the first m + 4"}),
  put({"id": "p-h", "kind": "fragment", "requirement": "m.h", "role": "statement", "region": region}),
  put({"id": "p-c", "kind": "fragment", "requirement": "m.c", "role": "statement", "region": region}),
  put({"id": "a-m", "kind": "alignment", "requirements": ["m"], "lean": [{"decl": "Shape.jet_lower", "var": "n"}]}),
  put({"id": "a-h", "kind": "alignment", "requirements": ["m.h"], "expression": "m + 5", "lean": [{"decl": "Shape.jet_lower", "binder": "h"}]}),
  put({"id": "a-x", "kind": "alignment", "requirements": ["m.c"], "expression": "m + 4", "lean": [{"decl": "Shape.jet_lower", "binder": "h"}]})], s)
# #502: one constant C before every n, aligned with Shape.bound_each, which chooses C after n.
B = "P:thm:bound-once"
putb = lambda r: {"op": "put", "record": {"claim": B, **r}}
wsp.update(p, [
  putb({"id": "rb-c", "kind": "requirement", "local_id": "c", "form": "there is", "binds": ["C"], "text": "a constant C"}),
  putb({"id": "rb-n", "kind": "requirement", "local_id": "c.n", "parent": "c", "form": "for every", "binds": ["n"], "text": "for every n"}),
  putb({"id": "ab-C", "kind": "alignment", "requirements": ["c"], "lean": [{"decl": "Shape.bound_each", "var": "C"}]}),
  putb({"id": "ab-n", "kind": "alignment", "requirements": ["c.n"], "lean": [{"decl": "Shape.bound_each", "var": "n"}]})], s)
print(json.dumps({"id": wsp.read(p)["id"]}))`, String(line));
  const { spawn } = await import("node:child_process");
  const py = spawn(process.env.PYTHON || "python3", [path.join(here, "fixtures", "workspace_server.py"), site, work]);
  const port = await new Promise((ok, fail) => {
    py.stdout.once("data", (d) => ok(String(d).trim()));
    py.once("exit", (c) => fail(new Error("the workspace server stopped: " + c)));
  });
  const claimUrl = `http://127.0.0.1:${port}/#/r/${SHAPE.release}/claim/${encodeURIComponent("P:thm:jet")}`;
  try {
    for (const width of [1300, 390]) {
      await check("a computed hint is shown beside its aligned row, and dismissed with a reason", width, async (pg) => {
        await pg.goto(claimUrl);
        const inv = pg.locator("section.investigation");
        await inv.getByRole("button", { name: `Continue ${made.id}` }).click();
        const cmp = pg.locator(".cmp.paired");
        const offset = cmp.locator(".aligned[data-alignment='a-x']").first();
        await offset.locator(".hint[data-hint='offset']").waitFor();
        assert.match(words(await offset.locator(".hint").textContent()),
          /^Computed hint a pointer to inspect, not a finding The paper's m \+ 4 and Lean's n \+ 5 differ by 1: Lean's is larger \(m as n; in Shape\.jet_lower, the argument k of Shape\.JetBound, which expands to ∀ \(j : Nat\), j ≤ n \+ 5 → ∀ \(x : Nat\), S x → f j x ≤ C\)\. Paper m \+ 4 · Lean n \+ 5$/);
        assert.match(words(await offset.textContent()), /corresponds · the paper's m \+ 4 · /);
        // Beside the hypothesis's row, with the paper's passage it comes from.
        assert.equal(await offset.evaluate((e) => e.closest("[data-row]")?.dataset.row), "b:4");
        assert.match(await offset.locator(".frag").first().textContent(), /so are the first \$m \+ 4\$/);
        // A rename alone, m + 5 against n + 5, gives none.
        const renamed = cmp.locator(".aligned[data-alignment='a-h']").first();
        await renamed.waitFor();
        assert.equal(await renamed.locator(".hint").count(), 0);
        assert.match(words(await renamed.textContent()), /the paper's m \+ 5/);
        // The Investigation lists it as a computed hint, with Dismiss.
        const item = inv.locator("[data-hint-alignment='a-x']");
        assert.match(words(await item.textContent()), /differ by 1.*\(computed hint: a pointer to inspect, not a finding\)/);
        await item.getByRole("button", { name: "Dismiss", exact: true }).click();
        await item.getByRole("textbox", { name: "Why dismiss it" }).fill("One more derivative is assumed; the claim is weaker as printed.");
        await item.getByRole("button", { name: "Dismiss hint" }).click();
        // Dismissed: apart, with its reason, in both places; the hint itself is gone.
        await inv.locator("details.dismissed").waitFor();
        await inv.locator("details.dismissed summary").click();
        assert.match(words(await inv.locator("details.dismissed").textContent()),
          /^Dismissed hints \(1\) The paper's m \+ 4 and Lean's n \+ 5 differ by 1.* Dismissed by f-\S+ \(no difference, human:Hint-Auditor\): One more derivative is assumed; the claim is weaker as printed\.$/);
        assert.equal(await offset.locator(".hint").count(), 0);
        await offset.locator("details.dismissed summary").click();
        assert.match(words(await offset.locator("details.dismissed").textContent()),
          /Dismissed by human:Hint-Auditor, no difference: One more derivative is assumed; the claim is weaker as printed\./);
        const recorded = engine(String.raw`
import json, sys
from pathlib import Path
from prooflens import workspace as wsp
(p, ws), = wsp.list_all(Path(sys.argv[1]))
f = next(r for r in ws["records"].values() if r["kind"] == "finding")
print(json.dumps(f))`);
        assert.deepEqual(recorded.difference, { feature: "index offset", paper: "m + 4", lean: "n + 5", outcome: "no difference",
          why: "One more derivative is assumed; the claim is weaker as printed.", hint: { alignment: "a-x", kind: "offset" } });
        assert.equal(recorded.state, "draft");
        assert.ok(await pg.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "no horizontal scroll");
        if (process.env.SHOTS) await pg.screenshot({ path: path.join(process.env.SHOTS, `hints-${width}.png`), fullPage: true });
        // The dismissal is removed again, for the next width.
        engine(String.raw`
import sys
from pathlib import Path
from prooflens import workspace as wsp
(p, ws), = wsp.list_all(Path(sys.argv[1]))
f = next(r for r in ws["records"].values() if r["kind"] == "finding")
wsp.update(p, [{"op": "delete", "id": f["id"], "base_rev": f["rev"]}])
print("null")`);
      });
    }

    // #502: a difference of quantifier order is a computed hint beside the witness's row.
    for (const width of [1300, 390]) {
      await check("a quantifier order hint is shown beside the witness's row", width, async (pg) => {
        await pg.goto(`http://127.0.0.1:${port}/#/r/${SHAPE.release}/claim/${encodeURIComponent("P:thm:bound-once")}`);
        await pg.locator("section.investigation").getByRole("button", { name: `Continue ${made.id}` }).click();
        const at = pg.locator(".cmp.paired .aligned[data-alignment='ab-C']").first();
        const h = at.locator(".hint[data-hint='quantifier order']");
        await h.waitFor();
        assert.match(words(await h.textContent()),
          /^Computed hint a pointer to inspect, not a finding The paper chooses C before n, so C may not depend on n; in Shape\.bound_each, C is chosen after n and may depend on it, whatever its type mentions\. Paper there is C; for every n · Lean for every n; there is C$/);
        assert.equal(await at.evaluate((e) => e.closest(".block")?.dataset.decl), "Shape.bound_each");
        assert.equal(await pg.locator(".cmp.paired .aligned[data-alignment='ab-n'] .hint").count(), 0, "beside the witness only");
        assert.ok(await pg.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "no horizontal scroll");
      });
    }

    // The alignment form offers the passage's mathematics as the paper's expression.
    await check("the alignment form offers the passage's mathematics as the paper expression", 1300, async (pg) => {
      await pg.goto(claimUrl);
      const inv = pg.locator("section.investigation");
      await inv.getByRole("button", { name: `Continue ${made.id}` }).click();
      const form = inv.locator("details.align");
      await form.locator("summary").click();
      await form.locator("[data-al-req='m.c']").check();
      const pick = form.getByRole("combobox", { name: "Mathematics of the passage" });
      assert.deepEqual(await pick.locator("option").allTextContents(), ["pick from the passage…", "m + 5", "f", "C", "S", "m + 4"]);
      await pick.selectOption("m + 4");
      assert.equal(await form.getByRole("textbox", { name: "Paper expression" }).inputValue(), "m + 4");
      await form.getByRole("combobox", { name: "A whole declaration" }).selectOption("Shape.jet_lower");
      await form.getByRole("button", { name: "Add", exact: true }).click();
      await form.getByRole("button", { name: "Save alignment" }).click();
      const req = inv.locator("[data-req='m.c']");
      const saved = req.locator("[data-alignment]", { hasText: "Paper: m + 4 Lean: Shape.jet_lower ·" });
      await saved.waitFor();
      await saved.getByRole("button", { name: "Remove" }).click();
      await saved.waitFor({ state: "detached" });
    });

    // Review's Compare stage pairs no rows with the investigation and shows no hint, though the
    // investigation has one for this claim.
    await check("review's Compare stage shows no computed hint", 1300, async (pg) => {
      const who = "human:Boundary-reviewer";
      engine(String.raw`
import sys
from pathlib import Path
from prooflens import review_cli as rc
s = rc.Session(Path(sys.argv[1]), rc.parse_reviewer(sys.argv[3]), data_dir=Path(sys.argv[2]))
s.read("link:thm:jet")
s.lock("link:thm:jet", "A synthetic reading, locked before the Lean was shown.")
print("null")`, who);
      await pg.goto(claimUrl);
      await pg.evaluate((k) => localStorage.setItem(k, JSON.stringify({ reviewer: { kind: "human", name: "Boundary reviewer" } })), REVIEW_SHAPE);
      await pg.goto(`http://127.0.0.1:${port}/#/r/${SHAPE.release}/review?claim=${encodeURIComponent("P:thm:jet")}`);
      const unit = pg.locator(".review .unit");
      await unit.locator(".locked", { hasText: "A synthetic reading, locked before the Lean was shown." }).waitFor();
      const cmp = unit.locator(".cmp");
      await cmp.locator(".stmt .readable").first().waitFor();
      assert.equal(await cmp.getAttribute("data-mode"), "compare");
      assert.equal(await cmp.locator(".hint, .aligned, details.dismissed").count(), 0);
      assert.doesNotMatch(await cmp.textContent(), /Computed hint|differ by 1/);
    });
  } finally { py.kill(); }
}

// #550: the main results each declaration's use is traced from, with who saved them, when, their
// pins and their problems: read-only in a published audit; under `view`, added, removed and
// cleared through the engine's `main-results` operation, its refusals shown in its words.
const itemsOf = async (loc) => (await loc.locator("li").allTextContents()).map(words);
for (const width of [1300, 390]) {
  await check("a published audit's main results are shown, read-only", width, async (pg) => {
    await pg.goto(origin + `/toymain/#/r/${TOY.release}/overview`);
    const panel = pg.locator("section.mains");
    const pub = panel.locator("[data-published]");
    await pub.waitFor();
    assert.match(words(await pub.locator("p").first().textContent()),
      new RegExp(`^Saved in workspace ws-\\w+ by A Auditor \\(informed\\)\\. Saved by human:A-Auditor on \\S+, against release ${TOY.release}\\.$`));
    assert.deepEqual(await itemsOf(pub), ["Theorem 2.5 (T:thm:bound) · stands for its linked Lean", "Toy.triangle · in Toy.Defs",
      `T:thm:gone · no claim T:thm:gone in release ${TOY.release}`]);
    assert.match(words(await pub.locator("[data-left-out]").textContent()), /^1 more not named: main results this published data cannot name/);
    assert.equal(await panel.locator("input, select, button").count(), 0, "read-only");
    if (width < 500) assert.ok(await pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "no sideways scroll");
    // The toy audit publishes none: no panel.
    await pg.goto(origin + `/toy/#/r/${TOY.release}/overview`);
    await pg.locator("main.coverage h1").waitFor();
    assert.equal(await pg.locator("section.mains").count(), 0);
  });

  await check("under view the main results are edited through the engine, its refusals shown as it words them", width, async (pg) => {
    saveMain([]);
    await pg.goto(origin + `/mainedit/#/r/${TOY.release}/overview`);
    const panel = pg.locator("section.mains");
    await panel.locator("[data-suggested]").waitFor();
    assert.equal(words(await panel.locator("[data-suggested]").textContent()),
      "This workspace saves none; impact traces from the suggestion, the declarations linked to the paper's theorems.");
    assert.deepEqual(await itemsOf(panel.locator(".entries")), ["Toy.Acceptance.thm_even_add · linked to Theorem 2.1 (T:thm:even-add)",
      "Toy.Acceptance.thm_triangle · linked to Theorem 2.2 (T:thm:triangle)", "Toy.Acceptance.thm_bound · linked to Theorem 2.5 (T:thm:bound)"]);
    const box = panel.getByRole("textbox", { name: "Main result to add" });
    const add = panel.getByRole("button", { name: "Add", exact: true });
    await box.fill("Theorem 2.5");
    await add.click();
    await panel.locator("[data-saved]").waitFor();
    assert.match(words(await panel.locator("[data-saved]").textContent()), new RegExp(`^Saved by human:A-Auditor on \\S+, against release ${TOY.release}\\.$`));
    assert.deepEqual(await itemsOf(panel.locator(".entries")), ["Theorem 2.5 (T:thm:bound) · its linked Lean: Toy.Acceptance.thm_bound Remove"]);
    assert.equal(await box.inputValue(), "");
    // A name the build cannot check is refused, in the engine's words, and nothing is saved.
    await box.fill("No.Such.thing");
    await add.click();
    const alert = panel.getByRole("alert");
    await alert.waitFor();
    assert.equal(await alert.textContent(), `No.Such.thing is neither a claim of release ${TOY.release} nor a declaration of the project`);
    assert.equal(await box.inputValue(), "No.Such.thing", "what was typed stays, to correct it");
    assert.equal(await panel.locator(".entries li").count(), 1);
    await box.fill("Toy.triangle");
    await box.press("Enter");
    await pg.waitForFunction(() => document.querySelectorAll("section.mains .entries li").length === 2);
    assert.equal(await panel.getByRole("alert").count(), 0);
    assert.deepEqual((await itemsOf(panel.locator(".entries")))[1], "Toy.triangle · in Toy.Defs Remove");
    // Saved elsewhere meanwhile (a terminal): the reader saves nothing over it, and shows it.
    saveMain(["Theorem 2.1"]);
    await panel.getByRole("button", { name: "Remove Theorem 2.5 (T:thm:bound)" }).click();
    await alert.waitFor();
    assert.match(await alert.textContent(), /changed elsewhere .* Nothing was saved; they are shown now\.$/);
    assert.deepEqual(await itemsOf(panel.locator(".entries")), ["Theorem 2.1 (T:thm:even-add) · its linked Lean: Toy.Acceptance.thm_even_add Remove"]);
    assert.deepEqual(engineRoute(MAINWORK, "GET", "/api/main-results", "id=" + MAIN_WS)[1].selected, [{ claim: "T:thm:even-add" }]);
    // Removing one saves the others; Clear removes them all, and the suggestion is traced again.
    await box.fill("Toy.triangle");
    await add.click();
    await pg.waitForFunction(() => document.querySelectorAll("section.mains .entries li").length === 2);
    await panel.getByRole("button", { name: "Remove Theorem 2.1 (T:thm:even-add)" }).click();
    await pg.waitForFunction(() => document.querySelectorAll("section.mains .entries li").length === 1);
    assert.deepEqual(engineRoute(MAINWORK, "GET", "/api/main-results", "id=" + MAIN_WS)[1].selected, [{ decl: "Toy.triangle", module: "Toy.Defs", build: "built" }]);
    await panel.getByRole("button", { name: "Clear" }).click();
    await panel.locator("[data-suggested]").waitFor();
    assert.equal(engineRoute(MAINWORK, "GET", "/api/main-results", "id=" + MAIN_WS)[1].basis, "suggested");
    if (width < 500) assert.ok(await pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "no sideways scroll");
  });
}

await mapTests({ check, origin, root, dir: "atlas", atlas: ATLAS.atlas, text: ATLAS.text, release: TOY.release, python: process.env.PYTHON || "python3", frames, claims: TOY.claims, browserPath: process.env.CHROMIUM || chromium.executablePath() });
await toyMapTests({ check, origin, root, reader });

await browser.close();
server.close();
fs.rmSync(root, { recursive: true, force: true });
if (failures) {
  console.log(`${failures} failure(s)`);
  process.exit(1);
}
console.log("all reader tests passed");
