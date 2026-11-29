# Full assessment

Full assessment tracks formal proofs, correspondence reviews, source verification and independent
kernel replay for a pinned paper revision. Configure it with `machinechecked.toml`.

It requires a stable claim inventory, closed Lean specifications written from the paper, acceptance theorems, and review records. Existing acceptance systems can supply these records.

## Configure the project

Place `machinechecked.toml` in the working directory, or pass it with `-c`:

```toml
[project]
name = "my-paper"
lean_root = "."
modules = ["MyPaper"]
scope_roots = ["MyPaper"]
spec_prefix = "MyPaper.PaperSpec"
accept_prefix = "MyPaper.Acceptance"
inventory = "claims.json"
reviews = ["reviews/statements.md", "reviews/definitions.md"]
statement_authors = ["me"]
ai_reviewers = ["claude*"]
notation_macros = ["R", "E"]  # optional: notation whose definitions readings record (listing
                              # one reopens readings: `machinechecked inventory notation`)

[review]
check = "python3 tools/check.py"  # optional post-promotion check
snapshot = "review-snapshot"      # optional: the review snapshot build keeps, for reviewers
                                  # who clone the repository (REVIEWING.md)
promote = { spec = "reviews/statements.md" }  # optional: where promotion writes a first marker
                                              # (Record reviews, below)

[[paper]]
id = "A"
title = "My paper"
source = { path = "paper" }
root = "main.tex"
publish = { pdf = false, source_text = false, lean = false, reviews = false }
```

`spec_prefix` and `accept_prefix` name the modules of the statement layer and of the proof layer. A project whose layers span several namespaces, for example its own and those of a formalisation it builds on, lists them: `spec_prefix = ["MyPaper.PaperSpec", "Base.PaperSpec"]`. A specification or acceptance theorem under any listed prefix is in its layer, and no statement module under any of them may import a proof module under any of them. List those namespaces in `scope_roots` too, so that the definitions they declare are hashed and reviewed.

The probe loads the modules listed in `modules` and what they import. A proposition, proof, witness or definition the inventory names outside them is a violation that names it, with the project module that declares it when its source shows one: list that module in `modules`, or import it from a listed one. `machinechecked check --fix-modules` makes that edit: it adds each module the violations name to the end of `modules`, says which it added and which declarations each holds, and checks again with them. It adds only a module that a violation names as the one project module declaring a missing name; a name that several unlisted modules declare is reported for you to choose. Every other byte of `machinechecked.toml` (comments, order, layout) stays as it was; a `modules` it cannot extend in place (an inline table, say) is left unchanged, and the command prints the list to paste. With `--json`, `modules_added` lists what it added. The edit changes the configuration only: the statuses come from the check that follows.

Sources can also be a pinned Git revision (`source = { git = "owner/repo", rev = "<commit>" }`, of which only that revision is fetched) or a versioned arXiv record (`source = { arxiv = "2601.01234v2" }`: its source is downloaded from arXiv once and kept in the working directory, so later builds work offline; the version is required). Say which public record the paper is with `published` (an arXiv identifier with version such as `"arXiv:2601.01234v2"`, a DOI, or a URL) and, if the audited revision differs from it, how with `note` (for example `"This revision corrects Proposition 2.3."`); both go into `audit.json` and the reader, and change no status.

**The version an audit pins.** An audit pins exactly one version of its paper, and `audit.json` names it (`paper_version`, see the [data model](DATA_MODEL.md)):

- **A published version**: `published = "arXiv:2601.01234v1"` (or an arXiv source). It is labelled "arXiv v1". The inventory is pinned to it by its identifier: `"papers": {"T": {"commit": "2601.01234v1"}}`, or a claim's `"commit"`.
- **An unpublished manuscript**: `version = "manuscript"` with the manuscript's commit as the source's `rev` (`source = { git = "owner/manuscript", rev = "<commit>" }`; a folder in the project may state its `rev`, checked against the folder's history when it is a repository of its own). It is labelled "Latest manuscript (commit abc1234)", never with a version number, even when `published` names the paper's earlier arXiv version. The inventory is pinned to that commit.

**Another version's numbering.** When the version read numbers its statements differently from a version the Lean's docstrings also cite (a preprint read, a journal version cited), declare that version's numbering under its paper:

```toml
[[paper.numbering]]
name = "journal"
qualifier = "of the journal version"   # or qualifiers = ["of the journal version", "of the published version"]
identifier = "doi:10.0000/example"     # optional
complete = false                       # true when the map lists every numbered statement
[paper.numbering.map]                  # this version's number = that version's number
"Proposition 2" = "Proposition 5"
"Lemma 1" = "Lemma 7"
```

A citation followed by the qualifier (`Lemma 1 (Lemma 7 of the journal version)`) is then checked against the map, not against the version read ([Paper numbers in the Lean](GETTING_STARTED.md#paper-numbers-in-the-lean)). The map is the project's assertion: it changes no status.

`build` refuses an audit whose inventory is pinned to another version than the one it declares (for example `published` says arXiv v1 while the claims are pinned to a later manuscript commit), before Lean runs. A paper that declares no version is described by its source's commit when the inventory agrees, and by nothing otherwise. To publish an audit of each version, see [Publish an audit of each paper version](GETTING_STARTED.md#publish-an-audit-of-each-paper-version).

With multiple root TeX files, specify `root`. Without LaTeX, MachineChecked falls back to the paper's PDF and labels the weaker source evidence.

A paper published as a PDF is configured with `source = { path = "…" }` and `pdf = "paper.pdf"` (no `root`); its numbered statements are found by their bold headings (in a PDF with none, by a statement kind and number starting a paragraph), and any the headings miss can be placed by hand in `anchors.json`. To meet the release gate's source condition, pin the PDF with `pdf_sha256 = "<its SHA-256>"`: the gate then checks the hash, requires every claim in scope to be found, and states that the source is a PDF with approximate claim positions.

Under `[project]`, `author` is the name the audit is published under, `issues` the GitHub repository where Report issue opens reports, `site_url` the published reader's address, and `repository` the GitHub repository of the Lean source when it is not the project's `origin` remote. `repository_private = true` keeps the repository's name out of the reader's text; its Lean source links still name it, and open only for people with access.

Optional configuration includes `dismissals` (documented advisory warnings), `comparator_log` (a structured replay record) and `display` (a text-only display overlay). `machinechecked replay CONFIG` runs Comparator with its configuration (`lake env comparator CONFIG`, so Comparator must be installed) on a commit whose Lean inputs have no uncommitted changes, and writes the record to `comparator_log`: the commit, the Lean version and the Lake manifest's hash, whether it passed, and the theorems it replayed. Comparator's trust model also asks for a checking environment in which the solution was not compiled before, `landrun` on `PATH`, and the whole run under the sandbox guard `systemd-run --user --property=RestrictAddressFamilies=~AF_UNIX`. `replay` starts that guard itself when the machine has `systemd-run` and a user systemd manager that applies it (it checks that a Unix socket cannot be opened inside the guard), and runs Comparator directly when it is already under the guard; `--no-guard` opts out. A replay without the guard still counts as replay evidence: the reader shows it as "replayed without the sandbox guard", and `check`, `build` and exports say so too. A record made before `replay` recorded its conditions shows "sandbox guard not recorded". The record's `conditions` say how the run went: `guard` (`RestrictAddressFamilies=~AF_UNIX` or `none`), `guard_mode` (`started` by `replay`, `inherited` from the calling process, `unavailable` on this machine, or `opted-out`), the systemd unit, the kernel's Landlock ABI, and the path, SHA-256 and (for Comparator built in its checkout) commit of `comparator`, `landrun`, `lean4export` and, when enabled, `nanoda_bin`. `replay` notes an unguarded run, or a missing `landrun`, on its output. The assessment counts it for that commit and environment, and for a later commit when the record's commit is its ancestor and no Lean input (sources, lakefile, manifest, toolchain) changed since, so the record can be committed to the project; a CI checkout then needs enough history to show it (`fetch-depth: 0`). Display overlays control presentation; the inventory and evidence control assessment.

## Map claims to specifications

The claim inventory lists each printed claim, its pinned source, scope and clauses. Example:

```json
{
  "id": "A:thm:main",
  "paper": "A",
  "kind": "theorem",
  "number": "Theorem 2.1",
  "title": "Main result",
  "label": "thm:main",
  "location": "main.tex",
  "source_sha256": "<hash>",
  "scope": "formal",
  "scope_note": "",
  "scope_reviewed": true,
  "clauses": [
    {
      "name": "as printed",
      "spec": "MyPaper.PaperSpec.thm_main",
      "accept": "MyPaper.Acceptance.thm_main",
      "witness": "MyPaper.Acceptance.thm_main_hypotheses"
    }
  ]
}
```

This is one claim entry inside `claims.json`. The acceptance theorem must have the specification’s **exact closed proposition** as its type.

A claim's `number` is the one the paper prints: the heading its environment's `\newtheorem` declares and its counter (`\newtheorem{standing}{S.}` prints "S. 1", `\newtheorem{thm}{Theorem}` prints "Theorem 1.1"). An entry found by its number matches it as printed; one numbered after its environment's name ("Standing 1"), the form earlier versions used, still matches, with a warning (`inventory-number-form`) giving the printed number.

Every entry of a paper read from its LaTeX source carries a source pin (`source_sha256`). `check` reports an entry without one as a violation (`source-pin-missing`) and counts no review of its passage until it is pinned; the violation gives the fields to add (`fix` in `check --json`), with the digest of the passage as this build's manuscript prints it.

Other clause fields include `refute` (a proof of the printed proposition's negation), `accept_from` (a proof from other propositions, below), `corrects` (which original clause a correction addresses, with its `kind`), and `defs` for a definition claim.

**Corrections, special cases and refutations of a wider statement.** A clause other than the printed ones says how it relates to a printed clause, and a refutation says how far it reaches:

| Field | Use it for | What the claim reads |
|---|---|---|
| `corrects: "as printed"` | the printed clause is false (or believed false), and this clause is the printed claim with the correction: an added hypothesis, the true part with the false part negated, and so on | while the printed clause is open: `formal: open as printed; corrected statement proved, …`; once it is refuted as printed: `refuted as printed; corrected statement proved` |
| `restricts: "as printed"` | the printed claim is believed true, and only a special case is proved (an added hypothesis whose other cases are argued to hold vacuously, say) | `formal: open as printed; special case proved, …`: the printed claim is open, never refuted |
| `refute_scope: "outside-standing-assumptions"`, with `refute` | the counterexample lies outside the paper's standing assumptions (a filtration that is not complete, coefficients that are not measurable): it refutes the formal proposition, which is wider than the printed claim | the clause reads `refuted outside the paper's assumptions`, and the claim stays open as printed; it never reads `refuted as printed` |
| `standing_assumptions` and `class_lemmas`, with `refute_scope` | the paper's standing assumptions the formal statement omits (`["complete probability space", "right-continuous filtration"]`), and for each a class lemma: `{"assumption": …, "theorem": "Toy.witness_complete"}` (a theorem that the counterexample meets it), `{"assumption": …, "state": "up-to-identity", "identity": "the natural filtration equals its augmentation"}` (it holds only through an identity not proved in Lean), or `"state": "not-addressed"` | no change of status: the clause stays `refuted outside the paper's assumptions` whatever its lemmas say, since nothing checks that a lemma's statement says the counterexample meets its assumption and the list of assumptions is the author's own. Each lemma's theorem is checked as a proof is (it exists, is a theorem in the accept layer, uses only allowed axioms), and what each lemma shows is listed under the status; when every declared assumption has a lemma declared `proved` whose theorem passes those checks, a line under the status says so, and that the refutation still reads as outside the paper's assumptions until the lemmas' statements are independently reviewed |
| `refutation_covers` and `refutation_does_not_cover`, with `refute` | the readings of the printed sentence (quantifier moves, such as `∃ C after ∀ f`) the same counterexample also defeats, each optionally with a `theorem` proving the negation of that reading, and the readings it does not defeat (free text) | listed under the status: a reading with a theorem that passes the proof checks reads `proved by …`, one without reads `declared, no theorem`. The theorem's statement is shown to the reviewer, not compared with the declared move; neither field changes a status |
| `kind`, with `corrects` | what the correction does: `added-hypothesis` (the printed claim under an extra hypothesis), `partial` (part of the printed claim, the rest left open), or `negation` (for a printed "P and Q" with Q false: P, and not Q). A `negation` refutes the false part for every instance, not by one counterexample, and is not a narrowing of the printed claim | the same status as without it; the kind is shown beside the clause in the reader (`corrects "as printed" with an added hypothesis`, …) and in the reason under the claim's status |
| `reason` | one line saying what a correction or special case adds, or which assumption a counterexample breaks | shown under the claim's status, with the clause's name |
| `expect: "refute"` (or `"accept"`, `"undecided"`), with `expect_reason` | what the author expects of a clause before its proof exists, and why: a printed clause believed false, one believed true, or one not yet decided | shown under the status until a proof settles it; with `"refute"`, the missing refutation is listed as the clause's open obligation; a proof of the other kind is a warning (`expectation-contradicted`). It changes no status, and a reviewer sees it only after the verdict |

The review level after "proved" (`review pending`, `author-reviewed`, `reviewed`) is that of the correcting or special-case clauses. A refuted clause other than the one that states the claim as printed (the clause named `as printed`, else the first original) reads `a printed variant refuted[; …]`, with which clause under the status, never `refuted as printed`. None of these statuses is `accepted`, and none passes the release gate: the printed claim is not established. A claim with some clauses proved and another original clause open, with nothing proved for it, reads `formal: open; some clauses proved`, and the reason under it says how many. `check` counts each status on its own line. A correction and a special case name an original clause of their claim, never both, a refutation's scope comes with a refutation, and a `kind` comes with `corrects` and is one of the three above: `check` reports a violation otherwise. A kind never changes a status: a `negation` proved beside an open printed clause still reads `formal: open as printed; corrected statement proved, …`, and the printed clause reads `refuted as printed` only when its own `refute` is proved. The readings a refutation covers come with a refutation, and standing assumptions and class lemmas with `refute_scope`; a class lemma names a declared assumption, a lemma declared `proved` names its theorem, and one that holds up to an identity names it. A covering theorem or class lemma that is missing or fails a proof check is a violation (codes `refutation-cover`, `class-lemma`) and counts for nothing. `check` prints the scope of each checked refutation (`refutation  <claim>: …`), `check --json` gives it in each claim's `status_reason`, the reader shows it under the status, and the review page and `review author` show it, with the statement of each theorem named, only after the reviewer's verdict: it is the author's account.

A proposition with hypotheses and no `witness` (a theorem that meets them) carries a `witness` obligation, which names the hypotheses that need it. Instances of standard classes over the proposition's own variables (`[MeasurableSpace Ω]`, `[IsProbabilityMeasure P]`, `[InnerProductSpace ℝ F]`, `[NeZero N]`) have canonical instances, so a proposition whose only hypotheses are such instances gets a low-signal warning instead (code `witness-instances`), which lists the classes and can be dismissed like any warning. An instance of `Fact`, of a class of the project, or of a class applied to anything but a variable bound before it or a number system (`[NeZero 0]`) still needs a witness. `inhabited_classes` under `[project]` replaces the built-in list of classes treated as inhabited (`assess.INHABITED_CLASSES`); `inhabited_classes = []` raises the obligation for every instance. Neither finding changes a status.

A proposition that uses an operation Lean totalises (division, `0⁻¹`, the Bochner integral, a supremum, `∞.toReal`) gets a warning (code `totalised`, the operation as `trigger`) that says what the operation gives where the paper's would be undefined, so a reviewer can check the statement's side conditions; a dismissal records why the use is justified. A supremum or infimum is judged by the type it is taken in, which the probe reads from each application: in a complete lattice (a join of σ-algebras, a supremum in `ℝ≥0∞`) every family has one and there is no warning; in `ℝ` an empty or unbounded family gets 0; in another conditionally complete type it gets a default value, named with the type; when Lean finds neither lattice structure on the type (a type the statement quantifies over), the warning says the question is unresolved, as it does when the statement is too large for the probe to read the type of every application. A division or an inverse is judged the same way: in `ℕ` and `ℤ` division rounds and `n / 0 = 0`; in a field (a group with zero) `x / 0 = 0` and `0⁻¹ = 0`; in `ℝ≥0∞` `x / 0 = ∞` for `x ≠ 0` and `0⁻¹ = ∞`; the inverse of a square matrix is `0` when its determinant is not a unit; in a group neither has an exceptional case and there is no warning; in a type with none of these structures the warning says the question is unresolved. The Bochner integral of functions into a type with one element, and a sum in `ℝ≥0∞`, get no warning, since every such function is integrable and every such family summable; in any other type, or when the probe could not read every application, they keep theirs. A conversion `ENNReal.toReal`, a root, a logarithm, a derivative and a conditional expectation keep their warnings. Evidence recorded before the probe read these types leaves a supremum's or a division's question unresolved. Each application the probe read gets its own warning, with the sub-term at each of its positions as Lean prints it (`T / N`), the binder or hypothesis around it (in the hypothesis h1, under ∀ y), its type and what the type gives, so a reviewer can tell which application a warning is about before dismissing it; the reader shows these beside the warning and marks the application in the clause's statement (Audit details, Show in the statement); `check --json` and exports carry the same records, and an export without the Lean carries them without the type, the sub-terms and the premises ([publication policy](PUBLICATION_POLICY.md)). The warning changes no status.

For a supremum or infimum in a conditionally complete type (the reals), a Bochner integral and a conversion `ENNReal.toReal`, the probe also finds the condition the rule needs at that application and whether the statement supplies it: for `⨆ i, f i`, that `f` is bounded above (`BddAbove (Set.range f)`) and its index type nonempty; for `sSup s`, that `s` is bounded above and nonempty (below, for infima); for `∫ x, f x ∂μ`, `Integrable f μ` (or `IntegrableOn f s ν` when `μ` is `ν.restrict s`); for `x.toReal`, `x ≠ ⊤` or `x < ⊤`. Each condition reads **established**, citing the premise that gives it (a hypothesis in scope: a premise of the chain of quantifiers and implications the application is in, before or after it, a conjunct of one, or a premise quantified over data and specialised, but not one that needs a further hypothesis) or the property its types carry (Lean finds `Nonempty ι`; a family indexed by a proposition has at most one value; a type with a top or bottom element; a value `ENNReal.ofReal r` or `ENNReal.ofNNReal r`); **refuted**, citing a premise that negates it; or **unresolved**. The premise must be about the same family, set, function, measure or value under the same binders: a bound for another family, integrability of another function or for another measure, or finiteness almost everywhere does not count. A search that finds nothing leaves the condition unresolved; it never says the condition fails. When every condition of an application is established, its warning is **resolved**: it stays listed with its evidence and no longer counts among the open warnings. That changes no status and no correspondence verdict.

A warning about one application has its first position in the proposition (`at`) and a `fingerprint` of the application in its scope: the application itself, the variables it depends on and the hypotheses about them, its type and the structure Lean finds on it, and the fingerprints of the project's declarations it uses. A dismissal of it records both (`code` `totalised`, the proposition as `subject`, the operation as `trigger`, `at`, `fingerprint`, `rationale`, `by`) and dismisses that application only: a justified use of one supremum does not silence another in the same statement. It lapses when that application's type, structure, variables, hypotheses or declarations change, and holds when another part of the statement changes; when an edit moves the application, the dismissal follows the one application with its fingerprint, and a new application at its old position is open, not marked as having a dismissal that no longer applies. A dismissal without `at`, the form written before applications were read one by one, dismisses every warning of its operation in the proposition while the proposition's fingerprint is unchanged, and the warning says it is of that form (`dismissed.form`: `statement`; `check` counts them). The other warnings (a subtraction, an operation the probe does not read by type, evidence from before the record, applications a walk too large to finish did not reach) are one per operation in the proposition, dismissed as before.

A witness is only as good as the declarations that choose its instance. When a witness's statement uses a project declaration that no proposition's closure includes and no definition claim maps (an `abbrev` holding the paper's example values, say), `check` lists it while it has no current `def-review` (a warning, code `witness-def-review`, subject the declaration, trigger the witnesses; a dismissal lapses when the declaration changes), `check --json` gives the list under each claim (`witness_defs`), and the claim's audit details show it. A proof (a declaration whose type is a proposition: a theorem, a `_proof_1` Lean generates, a `Prop`-valued instance) carries no data and is not listed, nor is a declaration that only a proof inside the statement uses (the closure, like a proposition's, is taken with the proofs erased: `pick ⟨1, one_lt_bound⟩` reaches `pick`, not the `bound` that only the theorem `one_lt_bound` names), nor the tactic script Lean stores for a tactic default (`pos : 0 < val := by decide` makes `Pos.pos._autoParam`), which gives only a proof; such a script needs no review in a proposition's closure either. A definition claim's audit details list the witness-only declarations whose type or body uses a definition it maps, as candidates for its mapping (`witness_candidates`). The list changes no status. `require_witness_def_reviews = true` under `[project]` asks a review of each such declaration, as of the definitions a proposition depends on: until it has one, the claim reads review pending.

A refutation counts only when the inventory names it. When a theorem of the project has type `¬ S` or `S → False`, where `S` is the proposition of a clause with no `refute`, `check` warns (code `unrecorded-refutation`, subject the clause, trigger the theorem): "declaration X has type ¬ S; S is the proposition of clause C of the claim, which has no `refute`", and prints the field to add to the clause (`"refute": "X"`, also under `fix` in `check --json`). Only the shape of the type is compared, with nothing unfolded: a theorem stated about an abbreviation of `S` is not found. The search is one pass over the project's theorems. The warning changes no status: the clause stays open until the inventory names the refutation and its checks pass.

**A proof from another claim.** A printed proof often derives one claim from another of the same paper. A clause records such a proof with `accept_from`, naming the theorem and the propositions it assumes:

```json
{"name": "statement", "spec": "Toy.PaperSpec.lem2",
 "accept_from": {"theorem": "Toy.Acceptance.lem2_of_lem1", "assumes": ["Toy.PaperSpec.lem1"]}}
```

`check` verifies that the theorem's type is exactly the clause's proposition assuming those propositions, in the order given: `Toy.PaperSpec.lem1 → Toy.PaperSpec.lem2`, or for several, `A₁ → A₂ → S` or `A₁ ∧ A₂ → S`; that it lies in the acceptance layer, has no `sorry` and only allowed axioms. A theorem that fails a check is a violation (code `accept-from-…`) and proves nothing. While some assumed proposition is not proved, the clause reads `proved assuming` and the claim `formal: proved assuming results not yet proved`, with the propositions not yet proved, and the claims that state them, under the status (or "which no claim states" for a proposition of the project that no clause has). That status is open: it is never proved or accepted and does not pass the release gate. Once every assumed proposition is the proposition of a proved clause (proved outright, with allowed axioms, or in turn by `accept_from` from proved propositions), the clause is proved, and the claim's status follows its reviews as for any proof; the release gate then needs a replay of the `accept_from` theorem as well. A cycle (a proposition assumed, through other proofs, by a proof of itself) is a violation (code `accept-from-cycle`) and proves none of them. An `accept` that checks takes precedence over `accept_from`.

Out-of-scope labels such as `part-of`, `proof-step`, `duplicate`, `literature` and `empirical` require explicit reasons. Each scope decision is recorded for review.

## Record reviews

Reviews are ordinary Markdown, followed by a marker naming the checked declaration and its fingerprint:

```md
## Theorem 2.1

Reviewer's independent interpretation, comparison and verdict.

<!-- spec-review: MyPaper.PaperSpec.thm_main HASH by=reviewer kind=human source=MyPaper:thm:main@DIGEST -->
```

For definitions use `def-review`. The hash records the declaration version reviewed; relevant definition changes reopen the obligation. `source` records, per claim, the digest of the paper passage read (the claim's `source_sha256` pin); a change to that text reopens the obligation too. A claim id may hold `@` (the digest follows the last one); `build` refuses one with white space or `-->`, since a marker cannot carry it. A definition claim counts as reviewed only through a marker that read its own passage, so a later reading of another passage that names the same definition does not change it; its audit details name the marker its state rests on (`rests_on` in the assessment), and `check` warns when that marker's review text names another such claim and not this one (code `def-review-other-claim`). A definition in a statement's closure needs one review that read every passage naming it: separate readings do not combine, and the finding says where each passage was read. A declaration's record is its last marker, reading the review files in order: when a review at the current hash is followed by a marker at another hash (a re-reading kept in a file that sorts earlier, say), the review is not current, and the blocker and the finding name both markers (file, line, reviewer and hash), so that you can record the review again after the later marker or retire it. Reviewer identity is a record, not authenticated proof of identity. A section that reviews several declarations ends with one marker for each, and every marker carries the section's text.

A marker records a reading, so one with no review text before it (a heading followed only by markers, as when markers are copied without their reviews) counts as no review: the declaration reads as not reviewed, its claim as review pending, and `build` lists each such marker with its file and line (an obligation, code `review-without-reading`). `bare_markers_by = ["reviewer"]` under `[project]` lets the markers of the reviewers it names count without text.

The Review queue exports reports. The maintainer evaluates those reports before invoking `machinechecked review promote FILE.json`; promotion writes each acceptance marker after the declaration's last marker, preceded by a line ``Review by REVIEWER: VERDICT (report `reports/STEM.json`).``, which links the report's record, archived in `reports/` beside the review files ([Maintainer acceptance](REVIEWING.md#maintainer-acceptance)). That line is the text of the reviewer's marker, whatever precedes it (the file's title, or an author's section not yet closed by a marker); every other marker of the section, including one added later, keeps the section's text. The maintainer may also request further review.

**Where a first marker goes.** A declaration or proof step with no marker yet gets its first one at the end of a review file:

1. the file `[review.promote]` names for the marker's kind: `spec` for a proposition, `def` for a definition, `step` for a proof step;
2. else the review file named `definitions.md` (a definition) or `<paper id>.md` (a proposition or a proof step, of its first paper);
3. else the last review file `reviews` lists.

So with `reviews = ["reviews/statements.md", "reviews/definitions.md"]` and no setting, a proposition's first marker goes at the end of `definitions.md`. To keep them apart, name the files:

```toml
[project]
reviews = ["reviews/statements.md", "reviews/definitions.md", "reviews/steps.md"]

[review.promote]
spec = "reviews/statements.md"    # a proposition's first marker (spec-review)
def = "reviews/definitions.md"    # a definition's (def-review)
step = "reviews/steps.md"         # a proof step's (step-review)
```

Each file is one `reviews` lists, or a `.md` file directly in a directory it lists, so that the assessment reads the markers written there; the configuration is refused otherwise. A file not written yet is created. The constructor and projections of a structure's unit that have no marker yet follow the structure's marker. `review promote` prints each marker with its file and place before it asks.

## Run checks and generate a site

```sh
machinechecked build
machinechecked view
machinechecked check
```

Additional full-assessment commands:

```sh
machinechecked build --reuse-lean
machinechecked reassess
machinechecked site
machinechecked bundle --out audit.html
machinechecked export --out public-audit/
machinechecked changes
```

`build --site DIR` builds and then writes the same export to `DIR` in one step (as the reusable audit workflow does); it refuses a directory that is the project or holds anything but a previous site.

`check` reports the stored assessment, without building or probing again, when nothing a full build reads has changed since one made a release: the configuration, the inventory, the review and dismissal files, the replay record, the display, symbol and anchor files, each paper's source (a folder's files, or a git source's commit), every Lean input, the Lean project's commit, the probe and MachineChecked itself. It says so on its first line, names the release, and answers in seconds; when any of them changed, when a paper is read from arXiv or a remote branch, or when the probe failed on a request in that build, it builds as `build` does. `build` always assesses again.

`check --claim CLAIM` shows one claim (its id, its key such as `thm:main`, or its printed number such as `"Theorem 2.5"`, as `compare` takes them; repeat the option or separate several by commas) instead of the summary: its passage (file, line, page and how it is placed in the PDF), its status with the reasons and blockers the assessment gave, each clause with its proposition, proof or refutation and witness, what its Lean establishes, its review and its own blockers, the findings in force that concern the claim or a declaration it names, and its review units with their state:

```
T:thm:bound  Theorem 2.5 (Uniform bound)
  status: formal: proved, review pending
  passage: toy.tex, line 65, page 1 (placed: exact)
  clause “statement”: proved
    proposition: Toy.PaperSpec.thm_bound
    proof: Toy.Acceptance.thm_bound
    establishes: a Lean theorem proves its proposition
    review: pending
    blocked by: the proposition has no review; …
```

A clause's own blockers are the claim's computed for that clause alone, so a claim whose corrected clause is proved says why it is still open (the printed clause has no proof, say). `check --changed` shows the same view of each claim whose status, blockers, clauses or findings in force differ from the release before (`was:` gives its status there). `--json-out FILE` writes the `check --json` document to `FILE` from the same run, beside the text; with `--claim` or `--changed` the document holds only those claims, each with its view, and only their finding details. The exit status is the whole check's, whichever claims are shown. None of this changes what is assessed.

`build --reuse-lean` takes its probe records from the newest stored release made from the same Lean inputs, by the same probe and with the same probe settings (`modules`, `scope_roots`, the layer prefixes and `allowed_axioms`), and read by the same version of MachineChecked, whichever releases came after it; when no release has records that answer every request of the inventory, it stops and names what differs. Without `--reuse-lean`, every build asks Lean for its probe records afresh. `build --refresh` also discards the module indexes and load failures kept in the Lean facts store, so whatever the build reads from that store is extracted again.

`symbol add` links a symbol of a claim's printed statement to a variable (or a binder's type) of its Lean statement, under your name; the reader marks it in the claim's text and highlights each side from the other. A link is an assertion, pinned to the statement and the text and shown as stale when either changes; no status reads it (docs/SYMBOL_LINKS.md).

`check` and `build` also warn about each name a module docstring of the project lists that nothing declares (a dotted name such as `Widget.foo_le_bar`, or the name a list item begins with under a "Main …" heading), with its file and line: prose that advertises a result the project does not contain. Only the project's own modules are checked (those whose file is in the project, in its library's source folder when the lakefile sets `srcDir`; a dependency's docstrings are its own audit's). A name is resolved as Lean resolves an identifier: inside each namespace the file enters or declares into, and with every namespace the file opens (`open`, anywhere in the file, an `open … in` that opens for one command and the namespaces of an `open` that go on to the next lines included), so `Widget.area_nonneg` under `open Example.Shapes` names `Example.Shapes.Widget.area_nonneg`. A module or namespace written in full (`Example.Shapes.Widget`) is accepted wherever it appears. A shorter name counts only when it reaches a declaration: one that reaches only a module or a namespace through the file's namespaces is listed as such ("names `Widget`, which is the module `Example.Shapes.Widget`, not a declaration"), as the name of a declaration that is gone often does. A name is also accepted when a module of the same library declares it, or is that module, though the project does not import it: the library's sources are read for it, since the probe loads only the modules the project imports. It is a finding of the `warning` tier (code `module-doc-name`): it never changes a status or a gate, the reader lists it under the header, and an auditor can dismiss it with a written reason in the `dismissals` file, as any warning (`code`, the module as `subject`, the name as `trigger`, the finding's `fingerprint`, `rationale`, `by`). The fingerprint is that of the module, the heading the name is under and the name, so a name under two headings of one docstring is two warnings, each dismissed by its own dismissal, and a dismissal of one leaves the other open. When the name moves under another heading, its dismissal matches no warning and lapses: the warning under the new heading is marked as having a dismissal that no longer applies (`dismissal_stale`). A warning that a dismissal matches is never marked so because of another dismissal of the same name.

`build` indexes every declaration of the project's built modules, as zero configuration does, so the reader's search box and `compare --query search` find declarations by their statements, docstrings and names. The index is read from the Lean facts store that `machinechecked view` and zero-configuration builds share: a module whose index is stored current starts no Lean session, and `build --reuse-lean` writes no index when the store does not hold one. `check` and `build` also warn about each reference in the Lean's docstrings, names, module docstrings and comments to a number the paper does not give that statement (`Theorem 2.4` where the paper's 2.4 is a remark), with its file and line, as in [Getting started](GETTING_STARTED.md#paper-numbers-in-the-lean); the claim's passport lists the references that concern it. With several papers, each reference is checked against one paper: the paper its citation names, read at that reference's own place in the sentence, in a bracket or a `\cite` just before its number (`[U, Lemma 2.2]`, `[U]'s Lemma 2.2`, `\cite[Lemma 2.2]{U}`) or after it (`Lemma 2.2 of [U]`, `Lemma 2.2 of \cite{U}`, or the paper's title); a `\cite` of several keys names none of them; else the paper whose claims, or whose rows of `formalization.yaml`, name its declaration; else the paper whose claims' statements lie in the namespace or module that holds it (definitions, which papers share, do not count). A reference that none of these attributes to exactly one paper is listed as not checked, with the reason. `check --json` gives every reference and warning together (each warning with its `paper`) and, under `papers`, each paper's own warnings and references. The index and these references are kept beside the evidence, not in it: they change no status and no gate. `export` publishes them only for the whole audit and only when every paper publishes its Lean, and `bundle` leaves out an index over 8 MB (its search then finds claims and declarations by name) and says so.

`build` also resolves what review text cites in backticks: each token that looks like a Lean name (no spaces, and an `_` or a `.`) against the declarations, namespaces and modules of the project, its dependencies and Lean's library, where a name also resolves as the last components of a declaration's name (`bar_eq_span` for `Foo.bar_eq_span`), and a name in a module the audited modules do not import is looked up in the Lean sources of the project and its Lake packages; and each token that looks like a path (with a file extension, or a folder ending in `/`) against the files and folders of the project and its Lake packages, relative to any of their folders. What nothing resolves is listed as a warning (code `review-citation`, the review file as `subject`, the token as `trigger`), one for each block of review text that cites the token, with every line of the block that cites it: the marker's hash protects the declaration reviewed, not the result a review relies on. A block is the text up to the next marker, named (`at`) by that marker's kind, declaration and hash, such as `spec-review: Foo.spec <hash>`, or `end of file` after the last marker. A dismissal names one block: with the warning's `at` and `fingerprint`, which covers the lines of the block that cite the token, it holds while those lines are unchanged, wherever the block moves and whether or not its marker is retired. A citation of the token in another block is a warning of its own, and a further citation in the same block, an edit of a line that cites it, or another hash in the block's marker makes the warning read as stale (`dismissal_stale`). A dismissal without `at`, written before dismissals named a block, covers the block of the token's first citation in the file, where the warning it was given for was reported, and no other (`dismissed.form`: `file`); the token's other blocks in the file read as stale. Fenced code blocks, the `Review by` lines promotion writes, reviewers' names and notation are skipped; `review_citations_ignore` under `[project]` replaces the patterns of notation (by default a letter, perhaps primed, followed by a subscript or a field, such as `x_i`, `C_rel`, `X'_T` or `μ.law`, and two letters with a short subscript), and `review_citations_strict = true` makes each unresolved citation a violation. Text that records the removal of a declaration, and so must name it, is skipped too: an archived marker (an HTML comment that opens `<!-- archived at`, on one line or several), a removal record (a paragraph that opens with a bold lead-in saying that something was removed or retired, such as `**Clauses removed.**`, with a list directly under it; or a list item that opens so, with the items nested in it), and a name followed by such a note (`` `Foo.old_claim` (removed at rev2) ``). A live reading that cites a missing name is still listed. Names are resolved when the probe runs, so `build --reuse-lean` and `reassess` check only the names the last probe saw.

Setting `review_citations_ignore` replaces the default notation patterns: only the tokens its patterns match are skipped as notation. A token that only a default pattern skips is then cited, and its warning says that the setting replaced the defaults. To add a pattern, keep the defaults in the list, as `review_citations.DEFAULT_IGNORE` has them:

```toml
[project]
review_citations_ignore = [
  "^[^\\W\\d_]['′]*[._]",          # default: a letter, perhaps primed, with a subscript or a field
  "^[^\\W\\d_]{2}_[^\\W_]{1,6}$",  # default: two letters with a short subscript
  "^energy_t$",                    # this project's own notation
]
```

`review_citations_ignore = []` skips no notation.

A ledger of readings kept beside the inventory (notes such as "path continuity of `Toy.proc` is not proved") can be tied to the declarations it is about, so that a note does not go on saying something is missing after it has been added. `readings_ledger = "audit/readings.json"` under `[project]` names a JSON file holding a list of rows, or an object with a `rows` list; a row is

```json
{"id": "R1", "text": "path continuity of `Toy.proc` is not proved",
 "declarations": ["Toy.proc"], "namespaces": ["Toy"], "read_at": "abc1234"}
```

where `declarations` are the Lean names the row is about, `namespaces` (optional) further namespaces whose new declarations concern it (each named declaration's own namespace is one already), and `read_at` the Git revision of the Lean project at which the row was last read. `check` and `build` compare each row with the Lean project's working tree and warn (`kind` `readings-ledger` in `check --json`'s `warnings`, with `row`, `read_at`, `missing`, `changed`, `new` and `message`) about a row when a named declaration's lines differ from those at `read_at` (`changed`), when one of its namespaces has a declaration that its file did not declare at `read_at` (`new`, each with its statement as Lean prints it, so the reader sees exactly what was added: a bound on second moments of increments is not continuity), or when no built module declares a named name (`missing`). A row without `read_at`, or with a revision the repository does not have, is reported as such, and so is a ledger that cannot be read or a project that is not in a Git repository. The warning asks for a fresh reading: the auditor reads the row again and records the new revision in `read_at`. It never accepts, rewrites or dismisses a row, and it changes no status. Declarations are those of the index of the built modules, so a name of a dependency counts as missing; a declaration's lines run from its first line (its docstring) to the next declaration of its file.

`reassess` re-evaluates current reviews and dismissals against compatible stored evidence; when nothing changed, it names the release it read again, as a repeated build does. `export` assembles only explicitly permitted public fields and scans the result for private-content leakage.

With several papers in one configuration, `export --paper ID` exports one of them: its claims, the declarations they depend on, and their reviews. The export is then also scanned for what belongs to the other papers alone (their claim ids, the declarations only they use and their Lean text, their reviews, and their manuscripts unless published), except a paper whose source and Lean the configuration publishes in full.

The export is a complete site, reader included; with `--data-only` it holds only the audit's descriptor and data, for a site that reads it with its own reader (machinechecked.org opens it as `https://machinechecked.org/read/?audit=<its address>`).

### Stored evidence and disk use

Each build stores its evidence in `.machinechecked/evidence/` (and the declaration index that
search reads in `.machinechecked/content/`), one record per distinct build, and names a release
for it in `.machinechecked/releases/`. A record holds a full build, so a large project's records
can take hundreds of megabytes each. To keep the disk this uses bounded:

```sh
machinechecked evidence list                 # each release, newest first, with its size
machinechecked evidence prune --dry-run      # what pruning would delete, and why the rest stays
machinechecked evidence prune --keep N       # delete it (N is 2 by default, and at least 2)
```

Pruning deletes old evidence together with the release records that name it. It keeps the
newest `N` evidence records: the latest, which `reassess`, `site` and `export` read and the
next build compares with, then the one the latest is compared with, then older ones. It also keeps the evidence of every release given its own name
(`build --release NAME`), of the releases a workspace's version map compares, and the record a
kept one was reassessed from. `.machinechecked/pruned.json` records what was pruned, so a
comparison with a pruned release (`changes --from`, or the change summary of an older release
`site --release` shows) says that its evidence was pruned, and when.

When an earlier release's evidence file was deleted by hand, the next build completes without a
change summary and warns which release's evidence is missing, and the reader's **Details** page
says the same; the build after it has its change summary again. `evidence prune` removes a
release record whose evidence is gone once the record is older than the releases it keeps.

## What changed since the last release

Each build is a release. A build that reproduces the evidence of an earlier one (after a change
is reverted, say) names that earlier release again. The latest release is the one the last build
produced or reproduced: `site`, `export` and `changes` read it unless given a release, and
`reassess`, `inventory retire --markers`, `inventory notation`, `review promote` and `symbol add`
always read it. When the paper or the Lean changes, compare the new release with the one before
it:

```sh
machinechecked changes                       # the latest release against the one before it
machinechecked changes --from R1 --to R2     # any two releases
machinechecked changes --json                # the same, as one document (prooflens/changes@1)
machinechecked changes --map                 # each claim of the earlier revision in the later
```

For each claim it shows:

- **the paper**: whether its passage is `unchanged`, `moved`, `changed`, `context-changed` (its
  own passage is the same, and a further passage of its pin or the definition of a notation
  macro it uses changed), `removed` or `new`; `unknown` when a build has no digest of the
  passage (a passage it could not locate, or a paper read from its PDF). A removed claim whose
  text a new claim now has is offered as a proposed match, and two such claims make it
  `ambiguous`: a match carries no evidence over. When the inventory still pins the earlier text,
  the comparison says so: the source check reports the difference, and the reviews that read
  the passage are due until it is pinned again and read at the new pin.
- **the Lean**: for each clause, whether its proposition, each project definition its meaning
  depends on, and each of its proofs changed, with both statements as Lean prints them. A
  definition can change while its name and type stay the same; a proof can change while its
  statement stays the same. The tactic script Lean stores for a tactic default
  (`pos : 0 < val := by decide`) is not listed: it gives only a proof, so an edit of the tactic
  shows as a change of only the proof of the structure or definition whose source has it.
- **both statuses**, each as its own build computed it.
- **the evidence**: every review the earlier build counted, and what became of it in the later
  build: *still current*, *due for review* (with the change it depends on and the question a new
  reading answers), *no longer applies* (the claim no longer depends on that declaration; the
  review is never moved to another declaration), or *a new reading*.

A review of a statement reads the paper and the statement, never a proof: a proof that changed
leaves it current, and the comparison says that it stands through that change. A review of a
definition reopens when the definition changes, and with it every claim whose meaning depends
on it. A review of a passage reopens when the passage is pinned again with other text, and the
question names the changed context (for example the sentence before a display that fixes its
quantifier). The text of a changed further passage is shown from the builds' own records; add
`--from-source DIR` and `--to-source DIR`, the manuscript folders of the two revisions, to show
a claim's own changed passage too (a folder's text is shown only when it is the text the build
recorded).

**On the map of the formalisation.** The site data carries the same comparison for the map
([GETTING_STARTED](GETTING_STARTED.md#see-the-formalisation-as-a-map)), to draw in place
(`data/atlas-changes/`), with the release before and with each earlier release a reader may
choose (the release before that, and so on, up to 10): the declarations added, removed (drawn
where they were) and moved to another module (never shown as removed and added), and the changed
ones, each with what depends on it and the claims whose evidence the change reopens, with a
count per cluster. Each comparison draws on the change report of its own two releases, the one
`machinechecked changes --from R1 --to R2 --json` prints: a declaration it lists is marked with
its words (`statement`, or only its `proof`); any other declaration is marked from the two maps
(its printed statement, or only its source lines, differ: the text of those lines, not where
they are, so a declaration moved down its file is not marked). The claims are the report's, by
the declaration it names. A build keeps its map's facts beside its evidence (`maps/` in the work
directory, pruned with it); a release built before builds kept them is listed as not comparable,
with why. The map's marks change no status.

`--map` gives the **version map** instead: each claim of the earlier paper revision matched to
the later one by its passage, whatever the two inventories call it, as `unchanged`, `moved`
(also renumbered), `context-changed` (its lines are the same and a macro definition, the prose
opening its section, a further passage of its pin or a claim it relies on changed), `changed`,
`removed`, `new` or `ambiguous`, with both places, the exact change and each release's own
status and reviews. A shared number or id only proposes a match; `--match EARLIER=LATER`
records the maintainer's. The later release's references to paper numbers that disagree with
its paper get the counterpart the map names. The map changes no status
([Comparing two revisions](SOURCE_REGIONS.md#comparing-two-revisions-the-version-map)).

`--workspace ID` adds the records of a saved investigation that are no longer current against
the later release ([Saved investigations](REVIEWING.md#saved-investigations)), of every kind
(the claim's requirements, the passages that govern them and their alignments included), each
with the change that made it stale; an unchecked record is listed too, since it is not known
to be current. The terminal output lists them after the claims.

With `--map`, `--workspace ID` judges the workspace's findings through the version map instead.
Each paper part a finding rests on (its claim's passage, a passage it quotes, a passage attached
to one of its requirements, the passage a bridge was checked against) is current when the map
finds the same text, moved or renumbered or not; it is reopened when that text changed or was
removed, or when what the passage is read with changed and the finding rests on it; and it is
`unchecked` when the map leaves the claim ambiguous or cannot follow it. Each reopened finding
names the change, with its diff, the part it rests on and a question. Its Lean side is checked
against the later release's site, when it is built, and listed apart. `--save` keeps the map in
the workspace, for the reader's **Details** page, `workspace show` and the workspace's export;
`check`, the claim page and `compare` then give each reference in the Lean to an earlier paper
number its counterpart, and `export` publishes the map on the claims it concerns with the
findings it reopens ([Saved investigations](REVIEWING.md#saved-investigations)). Nothing here
changes a status.

The reader shows the same comparison on its **Details** page, and `export` publishes it with
what each paper's `publish` settings allow (its passages' places and text only with its source
text, the Lean statements only with its Lean). The comparison changes no status and writes
nothing but the map `--save` keeps: a reopened review needs a new reading at the new revision,
and the earlier reading stays in the review files as it was. The review queue offers the
reopened reviews first, with their questions ([Review order](REVIEWING.md#review-order)).

## What the evidence says

A **consistency check** ensures the recorded claims and the machine checks do not contradict one another. It can pass with unproved claims.

The stronger **release gate** requires every applicable claim and scope decision to meet the configured acceptance conditions, including current independent reviews and any required independent kernel replay.

Independent replay requires a structured record naming the project commit and theorem declarations.

Read [Evidence policy](EVIDENCE_POLICY.md), [Data model](DATA_MODEL.md), and [Publication policy](PUBLICATION_POLICY.md) for the precise semantics.

## Private projects

A private project keeps its configuration, inventory, reviews and site in its own repository. `machinechecked bundle` writes the site as one HTML file carrying its data and PDFs, to commit there and open with a double click; nothing is hosted. Nothing of a private project belongs in the MachineChecked repository: `scripts/check_public.py` refuses a push containing any term of a private denylist or any line of the project's Lean or LaTeX sources. An allow file (`--allow`) lists exact strings already published, such as a public paper's title; a denylisted term inside one of them passes, and anywhere else is still refused.
