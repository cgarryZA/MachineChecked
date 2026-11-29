# Getting started

MachineChecked opens your paper beside its Lean formalisation. It runs in your Lean project,
saves generated data in `.machinechecked/`, and records confirmed links in `machinechecked.links.json`.

Use `view` to explore, `build` to share a reader, and `check` to inspect proof results in automation.

## Before you start

You need a Lean project with a `lakefile`, Python 3.11 or later, and a working Lean toolchain (usually installed with [elan](https://github.com/leanprover/elan)). Build the Lean modules you want to inspect:

```sh
lake build
```

MachineChecked reads the built declarations and reports which modules need building. A library may keep its sources in a folder of its own (`srcDir` in `lakefile.toml` or `lakefile.lean`, written as a string or as strings joined with `/`); MachineChecked reads each module's source there. A library's modules are those its `roots` and `globs` name, as Lake defines them (a library `ToyExamples` with `roots = ["Demo"]` holds `Demo` and `Demo.*`), or those under its own name when it gives neither; when a `lakefile.lean` computes them, the build says so in a note.

For a LaTeX paper, install TeX Live with `latexmk`. Some papers also need `xelatex` or `lualatex`. For a PDF, install Poppler (`pdftohtml`, `pdfinfo`). The web reader is included.

## Open the reader

Run this inside the Lean project's directory:

```sh
uvx machinechecked view
```

Or install it once:

```sh
pip install machinechecked
machinechecked view
```

After installing, pass a specific paper when useful. With `uvx`, prefix each command with `uvx`:

```sh
machinechecked view paper/main.tex
machinechecked view paper/main.pdf
```

MachineChecked looks for a root LaTeX document first, otherwise a PDF. If several candidates remain, it lets you choose. Leanblueprint projects can use their existing `\lean{...}` tags; `blueprint/src/print.tex` is the paper, and an engine the blueprint's `latexmkrc` names is used (the engine name is read from the file).

## Open a PDF or a paper at a URL

A paper can be a URL: `machinechecked view https://…/paper.pdf` downloads it once into `.machinechecked/papers/`.

LaTeX environments supply statement boundaries. For PDFs, MachineChecked detects bold numbered
headings and estimates each statement’s end at the next proof, section or statement. A PDF with
no bold headings, as many journals set them, is read by its paragraphs: a statement kind and its
number starting a paragraph and followed by the statement ("Theorem 2.1 Suppose …") is a heading.
PDF detection requires a text layer. When it recognises no heading, `view`, `build` and `check`
say so in a warning (`check --json`: a note, and a warning of kind `pdf-no-statements`). The
reader marks these locations as approximate.

## Use a formalization.yaml

MachineChecked reads an existing [`formalization.yaml`](https://github.com/mathlib-initiative/formalization.yaml):

- its formalised sources are offered as papers;
- the mappings in its `alignment` (in the shape `statements: [{source, lean}]`) become links, labelled *formalization.yaml*: attributed to the project; a row's `note` is shown beside the claim's links as the project's note;
- its review status and counts appear as the project’s reported metadata.

When the file names several sources, a mapping is used for a paper only if it names that paper by a word distinctive to its title.
A library whose namespace the file maps only to other papers is not indexed for this paper: its
suggestions, search and paper-number checks cover the paper's own libraries, and the reader's
notes name the libraries left out. A module of such a library is still indexed when it could
hold a name the paper links: its source uses one of the name's words (a part of the name between
dots, or the start of one up to an underscore, in any case) or an attribute that renames
declarations, such as `to_additive`. Every library is indexed when a linked name is one Lean
gives an instance (`inst…`), or when the project defines its own commands. A link into the
other library is therefore checked there, and a name both libraries hold reads ambiguous, as
with every library indexed ([evidence policy](EVIDENCE_POLICY.md) names the case this does not
detect). `machinechecked compare --query search TEXT --all-libraries` searches every library,
and `machinechecked inspect NAME` reaches any declaration.

Build the Lean project to check its linked declarations.

## Select a claim

The reader opens on the paper, with its contents beside it on a wide screen. Select a numbered
statement in the contents or its margin marker: its comparison of **Paper** with **Lean** takes
the paper's place, and **Back to paper** (or the browser's Back) returns to where you were
reading. The Lean is shown in rows: each object with the conditions on it alone (objects
introduced together, such as `a b : ℕ`, share a row), each other condition, then the conclusion,
in the statement's order; a definition has a row of its own. Each row reads as mathematics: what
each object is, whether it is given, produced by the statement or inside an assumption, where
each property comes from (its type, an assumption, or producing the object), and what each
definition says at its arguments. Notation the reader does not know stays exact Lean. Selecting
a fragment selects the same sub-term in the exact Lean, which is beside the row when the window
is wide enough, and the complete exact statement follows the rows. A short passage of the paper
stays beside the Lean while the Lean scrolls. On a phone the paper comes first, then the Lean,
row by row. The claim page (**Open as a page**, in the ⋯ menu) and the review page use the same
comparison. The exact statement comes directly from Lean; rebuilding an older audit adds it.

When an audit publishes an auditor's reading that aligns passages of the paper with the Lean,
or your own investigation has one, **Rows** pairs each row with the passages aligned with it,
the requirement each states and who recorded it; a row no passage is aligned with says so, and
the printed passage stays whole above the rows. Lean has not checked these associations;
**The Lean's own rows** puts the whole passage beside the Lean again.

An auditor's finding is shown under the row of the Lean it explains when its reading records
which: the finding names a requirement, and an alignment of the same reading names a variable,
an assumption, a part of the conclusion or the conclusion of a declaration shown. The finding
gives its coverage and basis in the same words as everywhere else, or the difference it records
(the paper's expression and the Lean's), its note, the requirement and passages it concerns, each
Lean target with its role (an object the statement is given or produces, an assumption, the
conclusion) and the relation recorded, and its auditor; the date, the evidence and any
composition are under **Details**. A finding that concerns several rows is written out at the
first and named at the others, and findings of several auditors at one row stay apart. A finding
on no requirement, on a requirement aligned with nothing, or aligned with Lean whose statement
changed since it was recorded is listed under **Findings on the whole claim**, with the Lean it
named; it is never moved to another expression. A review of a proposition with a
`Correspondence:` field shows that field above the proposition's rows, as written, up to the next
field (`Verdict:`, say) or section; the reviewer and the full review are in **Audit details**.
Findings and notes change no status.

An object whose type is a subtype, structure or class shows the properties its type carries,
as they apply to it, with the field and structure each comes from: for a given object they are
part of what is given, for a witness they are established with it, and for an object inside an
assumption, a negation or one alternative they stay inside it. An assumption that is a class of
propositions shows what its fields state. **Exact Lean** lists each carried property as the Lean
term that gives it (`s.start : s.path 0 = d`) with its field's declaration; many fields are
folded under a summary. A linked structure lists its fields, those inherited under each parent
and those it adds apart, so a structure that extends another shows exactly what it adds; a
definition whose value is a structure lists the properties that value carries, established by
the definition.

Click a variable to see its type and conditions. Click an expression to select it; further clicks
widen the selection, and the same expression is selected in the exact Lean. Dotted names open
short mathematical notes.

A Lean declaration name opens its complete definition just below the row it is in; the claim,
the selected expression and the paper's passage stay on the page. A property carried by an
object's type opens the same way from its field (**field start of Solution**), and says whether
it is part of what the statement is given, established with an object the statement produces,
or what an assumption states. A reference inside an inspection continues it, with the trail at
its top; **Back**, Escape and browser Back return to where you were, the focus on the name you
opened it from, and browser Forward opens it again. **Pin** keeps an inspection open while you
open another reference; a pin belongs to its claim, project and build, so it is not shown on
another object, another audit or another build. **Audit details** opens above the comparison in
the same way. Definition links can be copied or opened in another tab.

A definition shows what it says: its parameters, in their order and as they are written, and its
body with its type; a definition by pattern matching or recursion shows its type and the
equations Lean derives for it (its equation theorems), each under its own variables. **Exact
Lean** shows the authored source of the definition, the exact statement of each equation theorem
with its name and the elaborated value; the compiled form of a recursive definition is folded
under **Compiled value**. A definition with more than 64 equations shows the first 64, and
**Show the further equations** loads the others.

A definition applied in a statement expands where it stands: after the expression, **expand**
lists its applications of the project's definitions. Choosing one shows the arguments, by the
definition's parameters, and the definition at those arguments: its body with them substituted,
or the equations that apply to them with any case condition and the equation theorem's name.
Lean performs the substitution and checks it. Applications inside an expansion expand in turn.

**Used by**, under a declaration, lists the declarations that refer to it and how (in their
statement, proof or definition body); a user opens like any declaration, so a specialised lemma
leads to the general result that applies it. In the reader `view` serves, **Show each
application** asks Lean for every application: the argument supplied for each binder, whether
the caller assumes each premise or proves it (and with what), the conclusion obtained, and the
object each premise and the conclusion are about; *Show its context* lists every local in scope
at one application. From a terminal: `machinechecked inspect NAME --used-by`, or
`machinechecked compare --query uses NAME --json`; `--in CALLER` (or an application's id)
reads one declaration's applications with their contexts.

**How the main results use a declaration.** `machinechecked compare --query impact NAME` traces
NAME from each main result of the paper. The main results are the declarations linked to the
paper's theorems, shown as a suggestion. `machinechecked workspace main "Theorem 1" [NAME...]`
saves your own choice in your workspace (a claim, for its linked declarations, or a declaration),
as does the **Main results** panel of the reader's Overview under `machinechecked view`, and the
answer then says whose choice it traces from and the project commit it was saved against; `--main` chooses them for one query. Each main result has its own answer: *used
by its proof*, *in its statement only*, *formalized separately: not used by this main result*,
or *not traced*. A use comes with the shortest path of Lean references from the main result to
NAME, direct or through other declarations, and with the applications of NAME at the end of a
proof's path: their arguments, each premise with how it is supplied, and the result. Importing a
module is not a use. A trace that reaches a module not built or not loaded reads *not traced*
and names the module. The answer also lists the claims whose linked Lean uses NAME: a difference
between NAME and the paper can matter only to these. The trace is a fact about the Lean terms;
whether a recorded difference matters at one of these applications is a reviewer's reading,
recorded as an impact at that use ([What a difference affects at a use](REVIEWING.md#saved-investigations))
and listed in the same answer, per application.

The trace is a fact about the Lean terms of the build. *Formalized separately* describes the
Lean: the declaration keeps its own correspondence review, and no status changes. Whether a
difference matters at a use (say the lemma's Lean needs one more derivative than the paper
prints, and the main proof needs only finitely many) is a reviewer's judgement: record it as a
finding in a workspace, attributed to you ([saved investigations](REVIEWING.md#saved-investigations)).

Click the evidence summary for proof checks, reviews and provenance. The ⋯ menu contains
**Copy link**, **Report issue** and **Review it**; reviewing opens the selected claim.

Under `machinechecked view`, the review page saves your drafts and reports in your workspace in
the project's working directory. `machinechecked review` continues the same review in a terminal,
with the same steps and checks, and the page continues what the terminal began
([Reviewing from the command line](REVIEWING.md#one-claim-at-a-time)).

The review page says why each unit comes next and, for a review or a finding that a change
reopened, lists the question a new reading answers. **Order** chooses the paper's order, or
under `machinechecked view` the informed order: it also reads the auditors' workspaces, and puts
first the findings a change made due for review, then what is out of date, open or different,
with the main results a workspace saves and what they use ahead of the rest
([Review order](REVIEWING.md#review-order)). Those records are prior interpretations, so choosing
it records that you have seen them.

The paper toolbar provides page navigation, fit/zoom, text search and **Open original PDF**.
PDF text can be selected and copied. The claim markers occupy the margin.

## Connect a claim to Lean

MachineChecked suggests declarations by what they state. It compares the claim's printed
statement with every declaration of the project, linked or not: the complete Lean statement,
its docstring, its name and the definitions the statement uses. A docstring citing the claim's
number and a name resembling its label also count, for less. Each suggestion lists its reasons:
the terms it shares with the claim and where they occur, a citation of the claim's number, a
close match its proof uses (a wrapper of a helper, say), and a difference in the order of `∀`
and `∃`. Confirm a candidate to save the association.

You can:

- **Link** a suggested declaration;
- choose **Not this** to reject the suggestion;
- search the project's declarations by statement, symbols or name, or with **Search with this
  claim**, and link another. Open a result to read its complete statement. **Similar** finds
  the declarations like a result; for a theorem, each says how its hypotheses and conclusion
  differ from the result's.

The search box at the top of the reader finds declarations by their statements too.

### Paper numbers in the Lean

`view`, `build` and `check` read every reference to a numbered statement or section in the
project's docstrings, declaration names, module docstrings and comments (`Theorem 2.1`,
`Lemma B.1` in an appendix, `lemma_3_4`, `-- by Lemma 2.2`), and compare it with the paper read
here:

- the paper has that statement;
- the number belongs to another kind of statement (`Lemma 3.3` where the paper's 3.3 is a
  proposition);
- this version of the paper has no statement with that number;
- the paper's numbering is not completely known (a PDF read by its headings), so it is not
  checked;
- the reference is to another work, or in a namespace the project maps to another paper.

A reference is to another work when a citation follows its number (`Theorem 4.1 of [Gauss]`,
`Lemma 9 [AB]`, `Lemma 9~\cite{AB}`, `Lemma 9 of ref. [3]`, `of *An Introduction*`), with a
work's authors (`Theorem 3 in Hardy and Wright`, `of Gauss (1801)`, `in Smith et al.`,
`in Serre's book`, `of Serre, *A Course in Arithmetic*`) or another paper (`of Paper B`), or
when a citation comes just before it: an open citation bracket (`[AB, Lemma 9]`), `et al.`, an
author's possessive (`Gauss's Lemma 4.22`, `[AB]'s Lemma 9`, `Smith et al.'s Theorem 3`), or a
chapter after a comma, as a book's citation gives it (`Hardy–Wright, *An Introduction*, Ch. IV,
Prop. 4.7`). A possessive of the paper, a part of it or the Lean (`the paper's Lemma 2.1`,
`Lean's Theorem 2.1`), a part of the paper or the Lean after the number
(`Lemma 7.7 in Section 7`, `from Appendix A`, `in Figure 2`, `in Eq. (4)`, `in Proof of
Lemma 3`, `in Lean`), the paper itself (`of the Paper`), a mathematical term or an ordinary
word after it (`in Hilbert spaces`, `in refined form`, `in reference to Lemma 2`), one name
alone with no year, title or citation (`in Rudin`), a possessive earlier in the sentence
(`By Gauss's lemma and Lemma 2.1`) and a chapter in prose (`In Chapter 4, Lemma 4.2`) leave
the reference checked against the paper. A citation after the part names another work
(`Lemma 4.1 in Section 4 of [AB]`).

Digits that run together in a name (`lem41_bound`, or `Assumption22` written as an
identifier in a docstring) are read in every way the paper could mean them, `4.1` and `41`: the
reading the paper has a statement of that kind for is checked, a name whose readings the paper
has several of is left unchecked, and the name disagrees with the paper only when no reading
fits. A number written in prose (`Lemma 41`) is read as written.

A declaration's name and its docstring's opening citation (`/-- Theorem 3.1. … -/`) name what
the declaration states. When that number exists but the declaration reads much closer to
another statement, the reference is named as a possibly stale lead, with the closer statement.
A later citation in the docstring (`under Assumption 2.2`) names what the statement relies on,
and is checked only for the number and kind it cites. A comment (`--` or `/- … -/`) belongs to
the declaration it lies in or that starts on the next line, and otherwise to its module. A
comment just before a declaration that opens with a reference (`-- Lemma 2.5: …`) names what the
declaration states; any other reference in a comment is a citation. In a comment, a kind
written against its number (`lemma21`) is code, not a reference. When the paper prints one
number twice, the reference is exact and says that it does not tell which. `check` prints each
disagreement with its file and line.

When several references disagree with the paper, making a good share of those checked and
lying in more than one declaration or module, the reader's notes say that the Lean appears to
follow another version of the paper, with counts and a few examples. One stray reference, or
one docstring listing several, is reported by itself. In a full assessment, `machinechecked
changes --map` matches the claims of two releases' revisions of the paper and gives each
disagreeing reference the later number the map names for it: one, several when the match is
ambiguous, a proposal marked as one, or none for a removed claim
([the version map](SOURCE_REGIONS.md#comparing-two-revisions-the-version-map)). Once an auditor
keeps the map in a workspace (`changes --map --workspace ID --save`), `check`, the claim page and
`compare` show that counterpart on every build of the later revision, and say who kept the map.

When the docstrings also cite another version's numbers on purpose (`Remark 3.1 (Remark 3.3 of
the journal version)`), declare that version's numbering: a name, the phrase that qualifies its
numbers, and a map from the paper's numbers to that version's. In a full assessment it goes under
the paper in `machinechecked.toml` ([ASSURANCE.md](ASSURANCE.md#configure-the-project)); with
zero configuration, in `machinechecked.links.json` under the paper's key:

```json
"numberings": {"paper/main.tex": [{"name": "journal", "qualifier": "of the journal version",
                                   "map": {"Proposition 2": "Proposition 5"}}]}
```

A number followed by that phrase is checked against the map, never against the paper read: it
agrees when the map gives it; it is flagged when the number of the paper just before it in the
same sentence (`Proposition 2` in `Proposition 2 (Proposition 6 of the journal version)`) is not
the statement the map pairs it with, even when the paper read happens to have a statement with
that number; and it is not checked when the map does not give it, unless the map says it is
complete (`"complete": true`), when it is flagged. A number without the phrase is checked
against the paper read, as before. The map changes no status.

A suggestion's cited number rests on the docstring's reference to it. A number of another work
(`Theorem 2.1 of [Gauss]`), a section, or the start of a longer number (`Theorem 2.1.3`) is
no lead to the claim. The number's reason lists the references it rests on and calls the
number "a lead", or "a possibly stale lead" when its declaration reads closer to another
statement or the Lean appears to follow another version. A possibly stale lead counts less,
so statement content ranks further above it; the candidate it names can still be the right
one. None of this links a declaration or changes a status. A full assessment
(a project with a `machinechecked.toml`) checks the same references, each against the paper it
belongs to when there are several ([ASSURANCE.md](ASSURANCE.md)).

### Save and record links

The local reader saves your decisions in `machinechecked.links.json` at the repository root and refreshes the view. Commit that small file if you want the associations to travel with the project.

The same from a terminal, with the same checks and no Lean run (it resolves names against the
last `view` or `build`):

```sh
machinechecked link "Lemma 2.3" Example.inverse_bound Example.inverse_solves \
  --coverage changed --confidence high --note-file note.md --as "A. Auditor"
machinechecked link "Theorem 4" --coverage full --basis reviewed_composition \
  --argument-file argument.md          # also --bridge THEOREM TARGET, --question, --would-decide
machinechecked link "Lemma 2.3" --reject Example.other --reason "a different estimate"
machinechecked link "Lemma 2.3" --clear     # the paper's \lean tags apply again
```

A claim is named by its id, its key (`lem:bound`) or its number, and its record is written under
its key; a number two claims share, or a name the build does not have, is refused with the
candidates, and nothing is written. A name several modules declare is given as `MODULE:NAME`
(`machinechecked link "Lemma 2.3" Example.Bounds:Example.inverse_bound`), and the module is
recorded with the link. A declaration whose module is not built is recorded and reads as such
until it is built. `--dry-run` shows the change and `--json` prints it as one document. The
reader's buttons go through the same checks and write the same entries.

A link records the declaration associated with a claim. A correspondence review compares their
assumptions, definitions and conclusion; see [Reviewing](REVIEWING.md).

**Coverage notes.** An auditor who has compared a claim with its declarations can say how far
they state it, with `machinechecked link` as above; the claim's entry of
`machinechecked.links.json` then reads:

```json
"lemma-8.6": {"lean": ["Proj.inverse_bound", "Proj.inverse_solves"],
              "coverage": "changed", "confidence": "high",
              "note": "The bound needs n + 5 derivatives where (8.19) has m + 4.",
              "by": "A. Auditor"}
```

`coverage` says how far the claim and the declarations agree: `full` (every clause), `partial`
(some clauses have no counterpart), `changed` (a clause is stated with other hypotheses, bound or
setting), `related` (a comparable result) or `unresolved` (an open question). `confidence` is
`high`, `medium` or `low`. The reader shows the reading under the claim's status, as the
auditor's, and `check --json` reports it as the claim's `correspondence`. A reading changes no
status. It describes the declarations it was written for: when the list changes, it moves to
`earlier_notes` in the file and is no longer shown. A value other than these is ignored.

**How the coverage is supported.** The optional `basis` records it separately from the coverage
itself. Three claims of the synthetic project `tests/fixtures/coverage` show the three bases of
full coverage:

```json
"thm:two":   {"lean": ["Cover.even_add"], "coverage": "full", "basis": "direct"},
"thm:four":  {"lean": ["Cover.even_add"], "coverage": "full",
              "basis": "reviewed_composition",
              "argument": "Apply Cover.even_add to a and b, to c and d, then to the two sums."},
"thm:three": {"lean": ["Cover.three_even"], "coverage": "full", "basis": "checked_bridge",
              "bridge": {"theorem": "Cover.three_even", "target": "Cover.Spec.three_even",
                         "target_fingerprint": "…", "source_sha256": "…"}}
```

- `direct`: the linked declarations state the claim. The reader shows **Every clause, in one Lean
  statement**.
- `reviewed_composition`: the claim follows by combining the linked declarations through the
  auditor's `argument`. The reader shows **Every clause, by an argument combining Lean results**,
  with the argument, its author, and that Lean has not checked the combination. Beside it the reader and
  `check` give the next step: state the combination as one Lean result. A composition never reads
  as a direct result. A stored `"coverage": "composed"` reads as `full` with this basis, its note
  as the argument.
- `checked_bridge`: a linked theorem whose type Lean checks is exactly `target`, a proposition
  stated as a definition, which the auditor read against the paper. The reader shows **Every
  clause, through a checked bridge** only when that check passes, the proof has no `sorry` and only
  the standard axioms, and the target and the paper's passage are the versions the auditor read:
  `target_fingerprint` and `source_sha256` pin them, and `check --json` gives their current values
  (`correspondence.bridge.current`) to copy. A changed target, a change to a definition it uses, or
  a changed passage reads as out of date until the auditor reads it again and updates the pins.

`refs` may list the linked declarations a basis rests on (all of them by default). Without a
`basis`, the reading reads **Every clause**, and its support is not recorded.

An `unresolved` reading records the question and what would decide it:

```json
"thm:double": {"lean": ["Cover.even_two_mul"], "coverage": "unresolved",
               "question": "Does 'number' mean a natural number or an integer?",
               "would_decide": "The paper's standing conventions."}
```

The reader shows **Unresolved** with the open question and what would decide it. A claim with
no declaration linked keeps only an `unresolved` reading, whose question may be whether any Lean
states the claim; with nothing linked, the reading has no basis.

## Link a proof step

A numbered equation inside a printed proof is a target of its own. In zero configuration,
every numbered display with one `\label` inside a `proof` environment, and every labelled row
of a display of several rows (`align`, `gather`, …), is listed as **Equation (n)**. A display
opened by a macro defined as its environment (`\def\beq{\begin{equation}}`) counts too. A numbered
display of a proof that is not listed (a row sharing its line with another, a label with no
printed number) is named in the notes, with its line and why. Each is listed
under the result whose proof holds it (the result the proof's optional argument names, by its
`\ref` or its printed number, as in `[Proof of Theorem 2.1]`, else the statement just before the
proof). When that statement is a remark or an example and the result before it has no proof yet,
either may be the one proved: the step has no parent, and `check --json` (`parent_candidates`),
its passport and its review packet name both. Name the statement in the proof's optional
argument to settle it. Its passport shows the equation, its context in the proof and its own
review; the enclosing result lists its steps. A context kept only in part is marked
**(cut)**, with the line where it was cut.

A step is linked in two ways, kept apart:

- **Lean that establishes this step**: the declarations that state the step as printed, with the
  same `coverage`, `basis` and `note` as a statement's link;
- **Different formal route used instead**: the declarations that reach the enclosing result by
  another argument and do not state the step.

The local reader saves both in the step's entry of `machinechecked.links.json`:

```json
"eq:bound-range": {"route": {"lean": ["Toy.Acceptance.thm_bound"],
                             "note": "Lean bounds n by n * n and does not use the printed family.",
                             "by": "A. Auditor"}}
```

From the terminal, `machinechecked link` records both (the step by its label or number):

```sh
machinechecked link eq:bound-sum Toy.Acceptance.thm_triangle --coverage full
machinechecked link "Equation (3)" Toy.Acceptance.thm_bound --route --note "Lean bounds n by n * n."
machinechecked link eq:bound-range --route        # clears the recorded route
```

Any other lines of a proof can be selected as a **proof passage**: give the result whose proof
holds them and the lines, in the paper's source as the build reads it (`main.tex`, or
`paper/main.tex` from the project's root):

```sh
machinechecked link "Theorem 3" --passage main.tex:31-32 Plain.sq_odd --route \
  --note "Lean multiplies out (2k + 1)(2k + 1)."
machinechecked link thm:square/passage-1 --passage main.tex:33-34   # pins it again
machinechecked link thm:square/passage-1 --passage none             # removes it
```

The passage gets a key of its own (`thm:square/passage-1`), is listed among the steps of its
result as **Proof of Theorem 3, main.tex:31–32**, and is linked and reviewed (`step:` unit) like
an equation. Its lines must lie inside the proof, open and close the same environments, and
meet no other step: a line of a proof belongs to one step, so an overlapping selection is
refused. In the local reader, **Select a passage of its proof** on a result shows its proof line
by line; click the first line, then the last, and **Select as a proof passage**. The links file
keeps the passage's pin, the digest of its lines' text, with its parent:

```json
"thm:square/passage-1": {"passage": {"file": "main.tex", "start_line": 31, "end_line": 32,
                                     "parent": "thm:square", "scheme": "tex-region-v1",
                                     "sha256": "…", "line_sha256": ["…", "…"], "by": "…"},
                         "route": {"lean": ["Plain.sq_odd"], "note": "…"}}
```

When the paper changes so that those lines no longer hold that text, the passage reads
**its lines changed since it was selected**: it shows no text, no review of it counts, and the
build's notes say where the text is now when the file holds it at one place. Select it again
there (`link KEY --passage FILE:A-B`, or **Select it there**) to restore it; a review made on the
same text counts again.

A row of `formalization.yaml` can name a step (`source: Equation (3)`) and, with
`route: different`, its formal route. A step linked only to a formal route reads **linked: a
different formal route** (in the warning colour: Lean reaches this by a different route than the
printed step); nothing is suggested for a step. A step never takes its enclosing
result's status, coverage or review: until a reviewer reports on it, it reads **not reviewed**.
In a full assessment, a step is an inventory entry with `unit` and `parent` (see the
[data model](DATA_MODEL.md)).

## Compare the printed and Lean statements

Select a claim to see the printed statement beside its Lean statement. For a LaTeX paper the statement is typeset from its source when the whole passage can be, under the paper's own macros and with its printed reference and equation numbers; otherwise it is the excerpt of the PDF, which is always available under **As printed in the PDF** ([what decides](SOURCE_REGIONS.md#display-excerpts)). The Lean statement is set out as its variables, its hypotheses in order, and its conclusion. A “there is” inside the conclusion shows its witness with its type, and the parts that use that witness beneath it; two witnesses of the same name in different parts are different variables. When the project's repository is on GitHub, **Lean source** opens the declaration at the exact commit and line. Where a corrected statement stands beside the printed one, a box says what the correction changes: the hypotheses it adds or drops, and whether the conclusion is the same. **Review it** opens the review queue, and **Report issue** a report to the audit's repository.

## Interpret the status

- **Not linked / suggested:** no confirmed correspondence.
- **Linked, proof checked:** Lean accepts the named formal theorem, subject to its axioms.
- **Linked, Lean definition:** the link is to a definition, which introduces a mathematical object.
- **Linked, Lean not checked:** the project, or the declaration's own module, is not built, so Lean has not been run on it here. A project can be partly built: what is built is checked, and each link says whether its module is.
- **Linked, Lean name is ambiguous:** several modules declare the same name (a statement left as a challenge and its solution, for instance). Name the intended module in the `formalization.yaml` row (`module: …`), or link the name as `MODULE:NAME` (`machinechecked link CLAIM MODULE:NAME`). Each Lean library is inspected in its own Lean session, so libraries that cannot be loaded together are handled. A library that cannot be loaded in one session is loaded a few modules at a time; a module that still cannot be loaded on its own is reported as such (**Linked, Lean not checked (module could not be loaded)**), and each link into it, the build's note and `check` give the first lines of what Lean reported, and say when the module's library was loaded apart first.
- **Incomplete (`sorry`):** the formal proof has unfinished obligations.
- **Further axioms:** the proof relies on axioms beyond the default allowlist.
- **Definition / declaration not found:** the linked item is not a checked theorem or cannot be resolved from the built modules.

MachineChecked keeps what Lean reported in `.machinechecked/`, so the next `view`, `build` or `check` asks Lean again only about modules that changed (and the modules that import them). Linking a claim, writing a note or editing the paper starts no Lean session. `machinechecked build --reuse-lean` builds from what is kept alone, and names what Lean must be asked when that is not enough. A module that Lean reports an error in stays unindexed until the project's Lean files, toolchain or Lake manifest change; a module that could not be loaded for want of memory or time, or because the Lean session was stopped, is tried again on the next build.
`machinechecked build --refresh` asks Lean again for everything the build reads (the index of
each module, the records of linked and suggested declarations, the modules recorded as failing
to load) and keeps the new answers in place of the old; `inspect` answers and the facts of other
papers' libraries stay. When nothing changed, it gives the statuses that reusing them gives.

For projects with a separate acceptance framework, further statuses and evidence are available. [Read the evidence policy](EVIDENCE_POLICY.md) before interpreting them.

## See the whole audit at once

The **Overview** lists every claim with its correspondence with the Lean, how that is
supported (its evidence basis), the difference or open question recorded, its review, and its
proof status. It opens with **Review next**: the first units of the review queue in its
priority order (changed evidence first, then use in another claim's proof, then less effort),
each with the reason it comes there. Select one to open the review page at that unit. The list
uses only the build's own records, so it shows nothing a later blind reading must not see.

Its counts are the audit's [semantic summary](DATA_MODEL.md#semantic-summary-prooflenssemantic-summary1-derived),
as the engine computed it from the readings, reports and findings:

- Each count names its unit: statements, notation records or proof steps. Each claim is counted
  once in each dimension; counts of different units, and of different dimensions, are never
  added.
- Select a count to show those claims. The address keeps the selection, so a link opens the same
  subset.
- **Readings shown** chooses whose readings are counted: the audit's own (the links file), each
  reviewer's reports, or each published workspace. They are never combined.
- **Findings in force** counts the auditors' submitted findings, in findings, by whether each is
  **current** for this build, **due for review** (a passage, Lean statement or record it rests
  on changed since it was submitted) or **not known to be current**. Under `view` these are the
  findings of the workspaces in the project's working directory, judged as the Changes view
  judges them; a published audit counts the findings it publishes. Select one to show the
  claims with such a finding.
- **Clauses and requirements** filters by a workspace's readings of parts of a claim (a clause,
  or a requirement it records), counted apart from readings of whole statements. Each part is
  listed under the claim's correspondence and links to its declaration in the claim's comparison.
- A published audit says what its publication settings withhold. Where a reading's question is
  not published, the Overview says **Withheld**.

`check` and `build` print the same summary of the audit's readings. For the readings above, with
a statement left unlinked, a notation record and a proof equation read as stating part of its
step:

```
semantic summary of paper P (the audit's readings):
  5 statements, 4 linked to 3 declarations
    correspondence: every clause (3); unresolved (1); not assessed (1)
    basis: in one Lean statement (1); by an argument combining Lean results (1); through a checked bridge (1); basis not recorded (1)
    reviews: not reviewed (5)
    findings: open questions (1)
  1 notation record, 1 linked to 1 declaration
    correspondence: not assessed (1)
    reviews: not reviewed (1)
  1 proof step, 1 linked to 1 declaration
    correspondence: part of the claim (1)
    basis: in one Lean statement (1)
    reviews: printed step not reviewed (1)
```

With submitted findings in a workspace, each unit also has a line counted in findings, such as
`findings in force: 3 current; 1 due for review`.

`check --json` gives the whole summary as `semantic`, and each claim's readings as its own
`semantic`. The summary changes no status.

## See the formalisation as a map

When the build has mapped the Lean project, the header offers **Map**: a night sky in which every
declaration of the project is a point of light, placed in a burst with the others of its module,
and every use a thread; the threads that hang each burst together are the brighter ones. Light
adds up where the map is dense, and its brightness follows the zoom, so that a small screen is not
washed out. **Light** draws the same map on paper; the choice is kept in this browser, and
`&theme=dark` or `&theme=light` in the address chooses it. Drag to move, scroll or pinch to zoom;
names appear once you zoom in.

The map fills the window under its title and counts. A row of tools beside the title opens one
panel at a time, and <kbd>Esc</kbd> closes it:

- **Find a declaration** (or <kbd>/</kbd>) searches names, the most used first, and flies to the
  one chosen.
- **Colours and layers**: colour by cluster, by **steps** from the nearest main result, or by
  **depth** (the longest chain of uses beneath a declaration). The main results are gold stars;
  **Every use** is on by default, and **Grey what the main results do not use** and **Longest
  chain** are on request.
- **Clusters** lists the clusters and their sizes, and what is unused by the main results it
  names; choose a cluster to bring it forward.
- **Libraries**, where the map names what its project uses outside it, lists this map and the
  libraries it builds on whose maps are published (`[[atlas.neighbours]]`). Choosing one fetches
  its map from its own site as untrusted data (without credentials; checked against the atlas
  document's shape before any of it is used; every string of it shown as text) and draws it
  whole beside this one, which stays where it is, every map fitted in the room the title, the tools
  and an open panel leave, with a faint thread for every use from one
  library to the other, joined by name. A neighbour stored in parts downloads its first part,
  every names chunk, its columns and both halves of its dependencies when it is shown. A neighbour may
  name neighbours of its own, which are offered too; `&with=` keeps the maps shown, each with the
  release of its map (`&with=ToyBase@r-1`); a link opened after the library has published another
  release shows that one and says so. What a
  declaration uses and what uses it, everything it depends on and that depends on it, and the
  steps from this audit's main results are counted across the maps shown; each map's points
  keep their sizes. The header, the caption and the files keep this audit's own counts, release
  and commit, and name each other map with its own counts and commit; the panel counts the
  threads between each pair. A neighbour's declarations carry none of this audit's claims or statuses;
  its card names its library, repository and commit, and whether that is the revision this
  project was built against. A name this map uses that the neighbour's map does not have gets no
  thread and is listed, with how many times this map uses such names and both commits. A map that cannot be fetched or does not match is
  said, and nothing of it is drawn. In an independent review the neighbours' maps, like this
  one, wait until every unit has a verdict.
- **Outside the project** (in Colours and layers), off by default, draws the outer ring: the
  declarations outside the project that its declarations use, of the libraries not shown as
  maps, as small points that grow quieter as they crowd, so that the ring stays dimmer than the
  project's own at any scale. Every library is named outside the ring, and each top-level module
  whose name fits its arc; the links of the declaration chosen are drawn. The PDF and the image
  show the ring and its names as the screen does. The layer's row says how many declarations of
  how many libraries it shows. A point of the
  ring opens a card saying it is outside the project and not part of this audit, with the
  project's declarations that use it. Nothing of either is fetched before it is asked for.
- **What changed**, in a full assessment with earlier releases, compares the map with one of
  them, the release before first. Each mark has its own shape as well as its colour, and the
  legend names them: a ring for a declaration added, a diamond for one changed, a square for one
  moved to another module, a cross where a removed one was, and a faint small ring for what
  depends on a change. A changed declaration's card says what changed in the change report's
  words ("only its proof changed") or, where the report does not list it, as the two maps differ
  ("only its source text changed"), and names the claims whose evidence the change reopens; the
  panel lists them all, the removed declarations and a count per cluster, a cluster the map no
  longer has among them. A dependency is what a
  change could affect, not what it broke, and nothing of the comparison changes a status. A
  release the map cannot be compared with is listed with the reason. `&since=<release>` in the
  address keeps the comparison, in the table, the presentation view and the PDF too.
- **Spread the clusters apart** (or <kbd>E</kbd>) moves the map from its picture, where clusters
  that use one another sit close and their branches cross, to an arrangement where every cluster
  has room; each cluster moves as one piece, and a chosen declaration stays in the middle.
  Apart, a long thread, or one that ends at a much-used declaration, is fainter. `&view=apart`
  in the address opens the map apart.
- **Save the map as a PDF** writes the map as it is now (arrangement, colouring, look and what
  is highlighted) as a one-page PDF drawn as lines and discs, sharp at any size, with the caption
  of the presentation view. Its type is in the standard Helvetica and Times faces, which hold
  Latin characters only: any other character in a name is written as "?". The PDF names the
  release and the project's commit in its document information. It is not offered where the
  map is shown inside another page.
- **Save the map as an image** writes the same page as a PNG: the PDF and the image are drawn
  from one description of it, so they show the same marks, the same labels in the same places
  and the same caption. The image is three pixels to a point of the PDF, or fewer so that it
  stays under nine million pixels, which a phone can make: a map of 5,000 declarations is about
  2,600 by 3,000 pixels and 10 to 13 MB, made in 3 to 8 seconds in a headless browser drawing
  in software. In the dark look light adds up in it as on the screen, and its type is in the
  reader's own faces, so any character the reader shows is written. A mark fainter than a file
  can hold (one part in eighty in an image, in 250 in a PDF) is drawn at that faintest or left
  out, by a fixed rule, so that as many are drawn as give the same light. The image names the
  release and the project's commit in its text chunks, as `machinechecked image` does. It is
  not offered where the map is shown inside another page.
- The last two tools are **Present** and the choice between the night sky and paper.
- Choose a point to open its card: its docstring and statement, its kind, length, module and
  source at the commit the map was computed from, and what it uses (marking the uses in its
  statement) and what uses it. Each list, the shortest chain from a main result, everything it
  depends on and everything that depends on it can be drawn on the map.
- The address names the declaration, the colouring and the highlight, pinned to the release, so
  a link opens the same view.
- **Claim** colours the declarations the audit's claims name (a statement, a proof, a witness,
  a refutation, a definition mapped to the paper) with each claim's status, exactly as the
  claim's page shows it; a declaration two claims name is drawn as such, and its card shows both.
  What those declarations rest on is marked as used by them, which is a use in Lean, not a
  status. The card names each claim with its status chip and links to its comparison, and each
  cluster says how many claims have declarations in it.
- From a claim's comparison, **Show on the map** (in its ⋯ menu) opens the map on the claim's
  declarations and everything they depend on.
- **Show as a table** lists the same declarations with their kind, cluster, uses, users, depth,
  steps from a main result, and what they depend on and what depends on them; sort by any
  column, filter by name or cluster, and choose a row to open its card. In the card, what a
  declaration uses and what uses it are links, so the graph can be walked without the picture.
  Where the browser cannot draw the map (no WebGL), the table is the view.
- With the map focused, the arrow keys move it, <kbd>+</kbd> and <kbd>−</kbd> zoom, <kbd>0</kbd>
  shows it all, <kbd>N</kbd> chooses the next declaration in view (<kbd>Shift</kbd>+<kbd>N</kbd>
  the one before) and <kbd>Esc</kbd> closes the card. With reduced motion set, the map jumps
  instead of flying.
- Clusters are named on the map, on the card and in the table, so colour is never the only sign
  of one. The colours of steps and depth keep their order in lightness, which the tests check for
  the common colour-vision deficiencies in both themes.

The map's code is loaded only when the view opens; a one-file bundle carries it.

The map is shown only with the audit it was built with: its release must be the audit's, and
the project commit and repository it was made from the audit's (an audit read from elsewhere
names them in its descriptor). Otherwise the Map view, its table, the presentation view, the PDF
and `machinechecked image` show no map and say which of the three differs, with both values: a
status is joined to a declaration by its claim, and a map of another build could put it on a
declaration this audit never assessed. A map that names no commit, of a project outside Git, is
shown.

A large map comes in parts. The reader draws it from its first part, which holds the positions
and the numbers drawn; the names follow in chunks, and a card fetches its own chunk of
statements; its counts of what a declaration uses and what uses it come from the map's columns.
Each half of the dependencies is fetched when a list on the card, a highlight, the claim
colouring or the table first needs it, and the list says so while it loads. Above the map's budget of dependencies, **Every use** is not offered,
and the panel says why; the tree links and the chosen declaration's dependencies are still
drawn. A part left from another build (of another release) is refused, and the map says which.
A test writes a map of 100,000 declarations and a million uses with the engine's writer and
opens it within 10 seconds.

**Present** (or <kbd>P</kbd>) shows only the map and a caption: the project, its counts of
declarations and dependencies, and its repository. <kbd>Esc</kbd> leaves. The address keeps it:
`&present` with the caption, `&present=bare` without. To save that view as a picture for a paper,
a talk or a README:

```sh
machinechecked build
machinechecked image --out map.png                      # 3200 × 1800, dark
machinechecked image --out map.png --theme light --bare --width 1200 --height 675 --scale 1
machinechecked image --out map.png --view apart          # the clusters spread apart
machinechecked image --out map.png --since r-…           # marked since an earlier release
```

`--since R` marks what changed since release R, as **What changed** does in the Map view.
`image` opens the last build's map in a headless Chrome or Chromium already on the machine (set
`CHROMIUM` to choose one; it says so when it finds none) and installs nothing. The picture names
the release, the project and its commit in its PNG text, and holds no button or panel. The
browser opens only the site the command serves on `127.0.0.1`, and runs with its sandbox; where
the machine cannot run that sandbox (as root, or where unprivileged user namespaces are off, as
on recent Ubuntu), it runs without it and the command says so.

### How the map is made

`view` and `build` write the map (`data/atlas.json`) with the rest of the site: every declaration
of the project's built modules is a point, and every use of one declaration in another's
statement or proof is a dependency. The constants Lean generates (`_proof_1`, equation lemmas, a
structure's constructor and fields) count as the declaration they belong to. For each
declaration the map gives what it uses and what uses it, its depth (the longest chain of uses
beneath it), how many declarations it rests on and how many rest on it, and its steps from the
main results.

**Main results.** Steps, and "used by none of the main results", are relative to the main
results the map names: those you save with `machinechecked workspace main`, else the proofs of
the accepted claims (a full assessment) or the declarations your links name (zero
configuration), else the theorems nothing uses that rest on the most, which the map says the
tool chose. A declaration no main result uses may be a library's other result, an example or
an interface lemma.

**Clusters** come from module names. Directories are the first levels, and the words of a file
name further ones (`Ito/JumpFormulaClosure.lean` has the levels `Ito`, `Jump`, `Formula`,
`Closure`; `C12Mollify` is `C12`, `Mollify`). Starting from the whole project, the largest
cluster is cut at its next level until there are about thirty and none holds more than a
twelfth of the declarations; what a cut leaves too small to stand stays with its parent, as
`Ito · other`. The first cut keeps at most two thirds of the clusters, the largest families, so
that a directory of many small files still leaves clusters to spend on its large ones; each
small family it leaves joins the cluster it shares the most uses with, in either direction, and
families tied to no cluster make one cluster, `Other`. A label keeps directories apart and joins
the words the members share (`Ito · JumpFormula`); it names the members the cluster was cut as,
not the small families that joined it, so a declaration's card gives its own module. The rule
depends only on the module names and the uses, so the same project gets the same clusters. To name them yourself, list module prefixes in `machinechecked.toml`:

```toml
[[atlas.clusters]]
label = "Bounds"
prefixes = ["Toy.Bounds"]
```

Each declaration then goes to the longest prefix of its module; modules no prefix covers are
listed as such and drawn as one cluster of their own.

**Positions** are computed by the build, in two arrangements, with no randomness but a hash of
each declaration's name and arithmetic that gives the same bits on every machine, so the same
project gives the same picture. Each cluster is a burst: a declaration hangs from the
declaration of its cluster that uses it most immediately; those nothing in the cluster uses make
its head, single declarations in the core and large trees at its rim, at the golden angle; what
each rests on fans out from it over a cone, the largest branches in the middle, a chain of lemmas
in a line, and every tree leans to the same side, so the cluster reads as a head with a spray.
A cluster is centred on its centre of mass, and its extent is the distance within which 95 in
100 of its declarations lie (rounded up a step). *Together*, the normal view, draws clusters
that use one another close, their outer branches crossing; *apart* starts from it pushed
outwards, so every cluster keeps its neighbours, and gives each room: no two clusters' extents
overlap. Each cluster is turned to point away from the middle of the map by the same angle in
both, so going from one to the other moves it without changing its shape. One new lemma leaves
every other cluster where it was, in both, unless its own cluster's extent crosses a step;
inside its cluster, a new lemma that nothing there uses joins the head and can reshuffle it.
**Size.** Measured on synthetic projects with ten uses per declaration, on one core:

| Declarations | Map built in | Memory | Stored as | Loaded first | In all | Opens in the reader | Reader's memory |
|---|---|---|---|---|---|---|---|
| 5,000 | under 1 s | 50 MB | one file | 1.3 MB | 1.4 MB | 2.5 s | 26 MB |
| 100,000 | 19 s | 580 MB | parts | 5.9 MB | 31 MB | 1.5 s | 48 MB |
| 250,000 | 2 min | 1.4 GB | parts | 15 MB | 82 MB | 3.3 s | 140 MB |
| 500,000 | 9 min | 2.7 GB | parts | 31 MB | 167 MB | no map: above the limit | |
| 1,000,000 | 39 min | 5.5 GB | parts | 62 MB | 339 MB | no map: above the limit | |

The reader's times are from opening the Map view to its first drawing, in a headless Chromium
drawing in software (no graphics card), at 1300 × 860; its memory is the page's JavaScript heap
with its arrays once the map is open. At 5,000 the map draws every use; at 100,000 its
million uses are above the budget, so it draws the tree links only, which is why it opens
sooner. A graphics card draws far faster.

The rows above the limit were made with the limit lifted, to measure them. At 1,000,000
declarations, counting what each declaration rests on is 38 of the 39 minutes. The reader opens
that map in 14 s with 375 MB, having loaded its first 62 MB.

A map of more than 20,000 declarations is stored in parts: the reader loads the positions and
the numbers it colours by first, a chunk of names or of statements when a card needs it, and
each half of the dependencies when a list on a card or a highlight first needs it; above
200,000 dependencies it draws the tree links and the selection's dependencies, not all of them
at once. Above 250,000
declarations `view` and `build` write no map, and the index says why (`atlas_unavailable`):
the exact counts of what each declaration rests on and of what rests on it take time that
grows with the square of the project's size (n²), while every other step of the map grows in
proportion to it.

**What the project uses outside it.** The map shows the project's own libraries; for each
declaration it counts the constants outside them that its terms mention. Two settings say
which, in a part of the map of its own (`data/atlas-outside.json`), which the reader fetches
only when it is asked for, and which the map names; every number, cluster and position of the
project's declarations is the same with it or without it.

*Neighbouring libraries.* Name a library the project builds on, and the address its own map's
atlas document is published at:

```toml
[[atlas.neighbours]]
library = "ToyBase"     # the first component of its module names
atlas = "https://example.org/toybase/data/atlas.json"
```

The build then records, for each declaration, the declarations of `ToyBase` its statement and
its value mention. The reader can show that library's map beside this one, joined by every use
from one to the other. A neighbour's declarations never carry this audit's claims or statuses.

*The outer ring.* `[atlas] outside = true`, or `--outside` with `view` or `build` in zero
configuration (kept for later runs; `--no-outside` turns it off), records the uses of every
other library too, and places those declarations on a ring well beyond the map in both
arrangements: one arc per library (the first component of its module; Lean's own `Init`,
`Std`, `Lean` and `Lake` are one, `Lean core`), split by its top-level modules, with gaps
between them, each arc in proportion to its size:

```toml
[atlas]
outside = true
```

Either way the part holds the outside declarations the project's declarations mention directly,
each folded as the map folds the project's (a constructor, a structure's field or a `match_1`
counts as the declaration it belongs to), with its kind, module and library, and which of the
project's declarations use it, in the statement or only in the value; nothing of their
statements, docstrings or what they in turn use. The build asks for it in the same Lean sessions
that index the modules, and keeps it per module, as the map's facts are kept; turned on after a
build has stored its index, it loads the modules once more. Measured on a public formalisation
of 5,625 declarations on Mathlib: it uses 5,409 outside declarations (4,883 of Mathlib) 515,461
times, the part is 9.4 MB, and asking for it added 20 seconds to a cold index of about 20
minutes; a build with nothing changed reads it in 2 seconds. A part of more than 20,000
declarations or 2,000,000 uses is not written, and the index says why; so is one whose Lean
request failed, with the map as it is. Outside declarations are not part of the audit: the part
says what the project uses, not that it is right.

**A summary for an index of many maps.** Beside the map, `build` writes `data/atlas-summary.json`,
named in `audit.json`: the map's size and main results, the libraries the project builds on
other than Mathlib (with the repository and commit its Lake manifest pins, and how many of
their declarations it uses and how often), its uses of Mathlib by area (the directory under
`Mathlib/`), and a thumbnail of at most 500 declarations in the map's own coordinates (all of
them in a smaller map, else the 500 the most others rest on). It is what a page of many
projects draws without fetching each map. Measured on a public formalisation of 5,625
declarations on Mathlib: 11 KB, computed in under a second; reading what the project uses
outside it, which the summary needs, rides in the sessions that index the modules (about 20
seconds on a cold index of about 20 minutes there, nothing on a warm one).

In a Lake project with no paper, `view` and `build` show the map alone. `machinechecked inspect
--all` prints the same measures from the last build, for scripts and agents
([AGENTS.md](AGENTS.md#the-map-what-rests-on-what)).

**What the map says.** A dependency means Lean's term for one declaration mentions the other,
in its statement or its proof. It does not show that a declaration states what the paper
states: that takes a reviewer. Where a declaration sits says nothing of whether it is correct.

- "Used by no main result" is relative to the main results the map names, not a judgement of
  the library.
- Everything that depends on a declaration is what a change to it could affect, not what would
  break.
- Depth counts declarations in a chain of uses, not difficulty.
- The map is a display: it changes no status, and no status is computed from it. Building with
  the map, with clusters named by hand or with no map gives the same statuses, which a test
  checks.
- An export carries the map whole, with only the claims it publishes. With `lean = false` for
  any paper it carries no map at all, and its index says why; an export of one paper of several
  carries none either ([PUBLICATION_POLICY.md](PUBLICATION_POLICY.md)).

## Share or publish

```sh
machinechecked build
```

This produces `.machinechecked/MachineChecked.html` (or the file `--out` names). It includes the reader, the paper and its generated data, and opens directly from disk in a browser. It can be sent to another reader without requiring them to install anything.

To publish the reader on the web instead, write it as a directory and put that directory on any static host, such as GitHub Pages:

```sh
machinechecked build --site public/ --author "Your Name" --issues owner/repo
```

If the Lean repository is private, add `--private-repository`: the reader then labels its source links as private instead of naming the repository. The name is still inside the links and the data, and the links open only for people with access.

The directory carries `audit.json`: the public paper identifier, the version of the paper it
pins, audited revision, Lean project commit, publisher and data location. Sites such as machinechecked.org use it to load the audit.
Review the exported paper and Lean statements before publishing.

To check the linked declarations in automation:

```sh
machinechecked check
```

The command exits with an error when a linked declaration is missing or unproved.
`check --claim "Theorem 2"` (or the claim's id or key) shows only that claim: its status, each
linked declaration with its status, and its reviews (the exit status is still the whole
check's). `check --json-out FILE` also writes the `check --json` document to `FILE` from the
same run. With a `machinechecked.toml`, `--claim` shows each clause and what blocks it, and
`--changed` the claims a change affected ([Assurance](ASSURANCE.md#run-checks-and-generate-a-site)).

It also warns, with the file and line, about each name a module docstring lists that the project and its dependencies do not declare: a dotted name such as `Widget.foo_le_bar`, or the name a list item begins with under a "Main …" heading. A deleted or renamed declaration often leaves such a name behind. Names resolve as in Lean, through the namespaces the file enters and opens. A module or namespace written in full (`Example.Shapes.Widget`) is accepted; a shorter name that reaches only a module or a namespace gets its own warning. A declaration or module of the same library counts even when the project does not import it. A name Lean generates (a projection, a constructor, a derived instance) counts when a built module holds it, in a library the paper's index leaves out too. The reader's banner lists them too. A warning does not change the exit code.

Generated files in `.machinechecked/` are Git-ignored. Use `--out` to save the HTML elsewhere.
The bundle contains the paper and Lean statements; share it with an appropriate audience.

## Build in your own CI and save the build

A large project can take hours to build. Two things save that time, both on your own resources:

**A saved build.** After `lake build`, `machinechecked cache save` archives the build output (not Mathlib's, which `lake exe cache get` supplies) with a manifest: the commit, Lean version, platform, dependencies, and every file's SHA-256. `machinechecked cache publish OWNER/REPO` uploads it, with your project's `LICENSE` and `NOTICE`, to a `build-cache` prerelease of that repository; set `MACHINECHECKED_GH_TOKEN` to a token that can write releases there. Anyone can then restore it:

```sh
machinechecked cache restore OWNER/REPO --build    # minutes instead of hours
```

Restore picks a saved build with the same Lean inputs (whatever the clone's folder or history, shallow or rewritten), else the nearest one of an earlier commit (which needs the history: `fetch-depth: 0` with `actions/checkout`), always with the same Lean version, platform and dependencies; it checks every SHA-256 and unpacks it; `--build` then runs `lake build --rehash`, which rebuilds exactly what changed since. A mismatched, incomplete or corrupt archive is refused, and the build happens from source. Before downloading, restore checks that the archive and its unpacked build fit on the disk, and says how much space it needs if they do not; it unpacks into a staging folder and moves the files into place only when the whole archive is read, so a failed restore leaves the build as it was. An archive saved before archives were named after the Lake package unpacks into the project and its path dependencies whatever the case of their folders' names, and is refused if it holds anything else. `--from DIR` restores from a folder of saved archives instead. `machinechecked cache prune OWNER/REPO --keep N` deletes all but the newest `N` saved builds of each package, platform and Lean version. A restored build supplies compiled artifacts. Comparator supplies independent kernel replay.

**Your own workflow.** MachineChecked's reusable workflow builds your project on your GitHub Actions minutes, restoring a saved build when there is one, and uploads the audit (`build --site`) as an artifact you can publish:

```yaml
# .github/workflows/machinechecked.yml in your repository
on: { push: { branches: [main] }, workflow_dispatch: }
jobs:
  audit:
    uses: cgarryZA/MachineChecked/.github/workflows/audit.yml@main
    with:
      cache-repo: you/your-project   # optional
      paper: paper/main.tex          # optional
      tex: true                      # the paper is LaTeX
```

The workflow uses your repository’s GitHub Actions runners and build cache.

## Publish an audit of each paper version

An audit pins one version of its paper: a published version (`published = "arXiv:2601.01234v1"`, labelled "arXiv v1") or an unpublished manuscript at a commit (`version = "manuscript"` with the source's `rev`, labelled "Latest manuscript (commit abc1234)"). The [full assessment guide](ASSURANCE.md) says how to declare it; `build` refuses an audit whose claim inventory is pinned to another version. When some claims carry no pin, the version is shown as declared by the author and not checked against the claims.

To publish an audit of each version side by side, keep the configuration of each on its own Lean ref (for example a branch `audit-v1` holding the published version's configuration, and `main` for the latest manuscript), and call the workflow once per audit with `ref` and `subpath`. Each call uploads its audit under that subpath; one deploy job merges them into one GitHub Pages site, at `/v1/` and `/latest/`:

```yaml
# .github/workflows/machinechecked.yml in your repository
on: { push: { branches: [main] }, workflow_dispatch: }
jobs:
  v1:
    uses: cgarryZA/MachineChecked/.github/workflows/audit.yml@main
    with: { ref: audit-v1, subpath: v1, tex: true }
  latest:
    uses: cgarryZA/MachineChecked/.github/workflows/audit.yml@main
    with: { subpath: latest, tex: true }
  deploy:
    needs: [v1, latest]
    runs-on: ubuntu-24.04
    permissions: { pages: write, id-token: write }
    environment: github-pages
    steps:
      - uses: actions/download-artifact@v8
        with: { pattern: machinechecked-audit*, merge-multiple: true, path: site }
      - uses: actions/upload-pages-artifact@v5
        with: { path: site }
      - uses: actions/deploy-pages@v5
```

A deploy replaces the whole site, so every run builds every audit; a saved build (`cache-repo`) keeps the frozen one quick. Each audit's `site_url` (in the configuration on its ref) is its own address, such as `https://you.github.io/project/v1/`.

A paper page that lists audits of several versions gives each version its own page, and the reader a drop-down beside the formalisation selector to switch between them ([data model](DATA_MODEL.md)). Each version keeps its own PDF, claim numbers and statuses.

When the site relates the claims of two versions, a claim says what it became in the other version and links to it: "Theorem 3 in Latest manuscript (commit abc1234), statement changed", "Lemma 1 in arXiv v1, renumbered", or "Removed in Latest manuscript (commit abc1234)".

Under **Formalisations**, each audit names the version it pins and its commit. **Open the audit** opens the audit of the version shown; audits of other versions link to their own version's page. An audit the site could not load says why ("Audit unavailable: …"), with a plain link to try it in the reader.

## Read a paper with several audits

On machinechecked.org, a paper version with audits from several Lean projects opens with all of them, under **All audits** in the formalisation selector:

- Each claim shows the evidence of the default audit: the audit whose repository has the most GitHub stars (or the first listed, when the site has no star counts).
- A claim the default audit does not map shows the evidence of the next audit, by stars, that maps it. The claim names that audit's author, repository and commit, and the contents list marks the claim with its repository.
- Each claim's status comes from one audit, named with the claim.
- Choosing one project shows only its evidence. A claim its audit does not map is marked **Not in this audit**.

Audits are shown together only on the page of the paper version they pin.

## Add a badge to your README

Once your paper is listed on machinechecked.org (a repository whose `formalization.yaml` names an
arXiv paper is listed within a day), its page has a badge that says how far the site's knowledge
of it goes ("Lean repository linked", or "audit published"):

```md
[![MachineChecked](https://machinechecked.org/papers/2601.01234/badge.svg)](https://machinechecked.org/papers/2601.01234/)
```

Use your paper's arXiv identifier.

## Share a claim or report a problem

A claim has **Copy link**, which copies its permanent address when the site is hosted. On an unhosted local copy, it copies a claim reference instead.

To enable **Report issue**, launch the reader with a repository for reports and the eventual public address:

```sh
machinechecked view --issues owner/repo --site-url https://example.org/audit/
```

This opens a prefilled GitHub issue *draft* with claim identifiers, relevant Lean names and revision details. Review the draft on GitHub and submit it there.

Both settings are saved in `machinechecked.links.json`; full assessments use `[project]`.
The configured `issues` repository receives reports. **Copy link** is available for every claim.

## Troubleshooting

| Problem | What to do |
|---|---|
| No Lake project found | Run the command inside the Lean repository (or one of its subdirectories). |
| Missing built modules | Run `lake build` for the necessary library targets and reopen the reader. |
| No paper found | Pass the exact `.tex` or `.pdf` path. |
| Multiple LaTeX roots | Choose the correct root or pass its path. |
| `lake` not found | Install elan and put `~/.elan/bin` on `PATH`. |
| "the Lean probe's output is incomplete" | The probe's output was cut short, usually by a full disk; the message names the file, the line and the free space. Free space under `.machinechecked/build` and build again. To inspect the partial output, set `MACHINECHECKED_KEEP_PROBE=1`: it is then kept in `.machinechecked/build`. |
| A full assessment's builds fill the disk | Each build stores its evidence in `.machinechecked/evidence/`. `machinechecked evidence prune` deletes all but the newest releases' evidence ([Full assessment](ASSURANCE.md#stored-evidence-and-disk-use)). |
| On Windows | MachineChecked runs, but LaTeX then runs without the CPU-time and file-size limits it has on Linux and macOS (only a 30-minute timeout). For a paper you did not write, use WSL. |
| TeX compilation fails | The reader still opens from the paper's PDF if there is one, and names the LaTeX error. A paper that needs XeLaTeX should say so with `% !TEX program = xelatex`, a `latexmkrc`, or by loading `fontspec`/`unicode-math`. |
| A marker is approximate (dashed) | Numbered environments in LaTeX are placed exactly. Claims recorded by line are placed by SyncTeX, and claims from a PDF by their headings; both are approximate, and a claim whose place is ambiguous is left unplaced instead of guessed. |
| A PDF statement is missing | Its heading is probably not one the PDF reader recognises (see above); give the LaTeX source if you have it. |
| Reader is read-only | A hosted site or standalone HTML cannot save links to your local repository; run `machinechecked view` locally to edit. |
| A review step is refused | The page or `machinechecked review` says why and what to do: a step before the one it follows, a unit the last build does not have (your draft is kept), Lean the build changed since it was shown to you, or a draft another window or terminal changed meanwhile. Reload the page, or run `machinechecked review status`, and repeat the step. |

For independent review, continue with the [Review guide](REVIEWING.md). For locked specifications and formal acceptance policies, see [Full assessment](ASSURANCE.md).
