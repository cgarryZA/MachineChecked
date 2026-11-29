# Evidence policy

What each check establishes and how claims reach acceptance.

The [structured status contract](STATUS_CONTRACT.md) lists the machine-readable codes and
independent evidence dimensions. Labels never control acceptance or reader behaviour.

## The levels of a claim

A claim of a paper is in the inventory with a scope. Out-of-scope claims (`expository`,
`literature`, `empirical`, `proof-step`, `part-of`, `duplicate`) are listed with the reason.
A scope decision is about formal coverage: `proof-step` says the step is outside the formal proof
assessment, never that anyone read it. A proof step has its own links and its own review, shown
beside it and never taken from, or given to, its enclosing result; a step no report covers is
shown as not reviewed. Neither changes a status. A proof passage selected in zero configuration
is pinned by its lines' text; while those lines hold other text, no review of it counts, until
it is selected again. A
`formal` claim has clauses; a `definition` claim has Lean definitions.

A formal claim's status, from strongest to weakest:

| Status | Meaning |
|---|---|
| `formal: accepted` | every clause: a closed proposition, a theorem whose type is exactly it, only allowed axioms, and a current review of the proposition and of every project definition it depends on by a reviewer who did not write the statements |
| `formal: proved, author-reviewed` | as accepted, with author provenance for at least one required review |
| `formal: proved, review pending` | proved, but some review is missing or stale |
| `refuted as printed[; corrected statement proved][; other clauses open]` | a theorem proves the negation of the printed claim |
| `a printed variant refuted[; corrected statement proved][; other clauses open]` | a theorem proves the negation of an original clause other than the one stating the claim as printed (a second printing, say) |
| `formal: open as printed; corrected statement proved[, review pending / , author-reviewed / and reviewed]` | a printed clause is open (or refuted only outside the paper's standing assumptions), and a proposition that corrects it is proved; the review level is the correction's |
| `formal: open as printed; special case proved[, …]` | a printed clause believed true is open, and a special case of it is proved; the printed claim is not refuted |
| `formal: proved assuming results not yet proved` | every open printed clause has a theorem whose type is exactly its proposition assuming other propositions (`accept_from`), and at least one of those is not proved; the clause becomes proved once each is the proposition of a proved clause |
| `formal: open; some clauses proved` | some clauses are proved, and a printed clause with nothing proved for it is open |
| `formal: open` | a proposition is written, a proof is missing |
| `formal: unspecified` | no proposition is written yet: no clause names one |
| `formal: malformed` | the inventory gives corrections but no original clause |

None of the statuses between `refuted as printed` and `formal: open` is a proof of the printed
claim, so none is accepted: they say what is proved beside it. A refutation whose counterexample
lies outside the paper's standing assumptions (`refute_scope`) refutes the formal proposition
only; the printed claim reads open, with the reason under its status. Its class lemmas (a theorem
that the counterexample meets each standing assumption the clause declares,
`standing_assumptions`) are recorded, their theorems checked as proofs, and shown, but they change
no status: nothing checks that a lemma's statement says what its assumption needs, and the list of
assumptions is the author's own. When every declared assumption has a proved lemma, the reason
under the status says so, and that the refutation still reads as outside the paper's assumptions
until the lemmas' statements are independently reviewed. The readings a refutation is declared to
cover or not to cover (`refutation_covers`, `refutation_does_not_cover`) are shown and their
theorems checked, and change no status. A correction's `kind` (`added-hypothesis`, `partial`,
`negation`) is shown beside it and in the reason; a reason under a status, and a kind, are display
only and change nothing assessed.

A proof from other propositions composes with their proofs: the clause it proves is proved only
when each proposition it assumes is proved, outright or in turn from proved propositions, and
each proof involved has passed its own checks. A cycle of such proofs proves nothing and is a
violation.

A proof that fails a check (wrong type, disallowed axiom,
`sorry`, missing declaration) does not count, so its clause is open; the failure is a violation
and fails the paper's consistency check.

Every definition in the closure of a proposition needs its own review, including the auxiliary
declarations Lean generates (`match_1`, `_f`): they are part of the definition's meaning. A
structure's constructor and projections each need a current review too; one review of the
structure's unit records them all, with a marker for each ([Structures](REVIEWING.md#structures)).
A closure is taken with the proofs in each statement and definition erased, a witness's as a
proposition's. A declaration that only a witness's statement uses needs no review; it is listed
while it has none, and a project can require its review (`require_witness_def_reviews`), which
can only hold a status back. A proof (a declaration whose type is a proposition: a theorem, a
`_proof_1` Lean generates, a `Prop`-valued instance such as `Fact (2 ≠ 0)`) carries no data, so
it cannot fix the instance a witness exhibits: it is not listed and needs no review. The tactic
script Lean stores for a tactic default (`pos : 0 < val := by decide`, an auto-parameter such as
`Pos.pos._autoParam`) gives only a proof of the proposition its field or binder states, and that
proposition is reviewed with the structure or definition: the script needs no review, in a
proposition's closure or a witness's.

## A review is a reading of a text

A review compares a Lean declaration with the paper's text, so it counts only for the text that was
read. A marker with no review text before it records no reading and does not count (unless the
configuration allows bare markers by its reviewer, `bare_markers_by`). A review of a proposition
reads the passages of every claim whose clauses state it; a review of a definition reads the
passages of the definition claims that name it. A definition that only occurs in a closure has no
passage of its own.

- **Recorded digests.** A marker records, for each claim whose passage was shown to the
  reviewer, the digest of that passage as read (`source=CLAIM@DIGEST`, the claim's source pin
  `source_sha256`, scheme `tex-region-v1` for a claim located by line, `tex-regions-v1` for a pin
  of several passages or of macro definitions, whose digest covers each of them). `review promote` writes
  them from the report. A reading counts for a claim only while the digest it records for that
  claim is the claim's current pin. Otherwise the claim reads `review pending`, with a finding
  that names the claim and says that its text changed since the reading (or that the reading
  did not record its passage). The review of the declaration for another claim whose passage
  is unchanged stands. When the passage uses notation macros the configuration lists
  (`notation_macros`), the digest also covers their definitions, so a changed definition
  reopens the reading too, and a reading that did not record them does not count
  ([notation macros](SOURCE_REGIONS.md#notation-macros)): listing a macro reopens every
  reading of a passage that uses it, and `machinechecked inventory notation` lists them before
  the change. A definition's review in the closure of a statement must have read the
  current passage of every claim that names the definition, in one reading: readings of the
  passages made in separate reviews do not combine, and the finding names the marker that read
  each. A definition claim's review is the last marker at the definition's current hash that
  read that claim's passage; the assessment records it (`rests_on`), and a warning
  (`def-review-other-claim`) names one whose review text names another claim that names the
  definition, and not this one.
- **The manuscript must match the pin.** A reading counts against the text the paper prints.
  When the source check finds that the manuscript no longer matches a claim's pin (its
  passage, a further passage in `source_parts`, or a pinned macro definition: a
  `source-changed` violation), the claim's passage reads as unread for every review that read
  it, whatever digest the marker records: the claim reads `review pending`, with a finding
  (`source-unpinned`) that names the passage and where it differs. Pin the passage again
  (`inventory rebound --repin` at the paper's new revision, or `rebound` at the pinned revision)
  and record a reading at the new pin to restore the review; `review promote` refuses a report
  on such a passage. A paper read only from its PDF has no source check, and its readings count
  against the pin.
- **Every passage needs a pin.** A claim of a paper read from its LaTeX source that has no
  source pin (no `source_sha256`) is a `source-pin-missing` violation naming the claim: the
  source check has nothing to compare its passage with. No reading of its passage counts: a
  review that reads it is pending (`source-no-pin`) until the claim is pinned and a reading is
  recorded at the pin. The violation gives the fields that pin the passage as the build's
  manuscript prints it (`fix`, when the build locates the passage); no inventory command pins a
  claim that has no pin.
- **Markers written before the digests were recorded.** Such a marker counts for a claim only
  while the project's Git history shows the claim's passage unchanged since the marker was
  written: the commit that wrote the marker's line, and every later version of the inventory,
  keep the claim's pin (the same digest under the same scheme, or a legacy pin rehashed as
  `tex-region-v1` at the same paper revision and in the same file). A pin that changed reopens
  the review as above. When the history cannot show it (no Git repository, a shallow clone, a
  file not committed, a claim without a pin when the marker was written), the review is reported
  as *reviewed before source pins were recorded* and does not count.
- **Migration.** `python -m prooflens.review_sources --config FILE` lists the markers without
  digests and, with `--write`, adds the digest of each claim whose passage the history shows
  unchanged. It adds nothing for any other claim: those need a new reading.
- **A reading of a passage that no longer uses the declaration.** When the inventory moves a
  clause to another claim, a marker's reading of the old claim's passage is no reading of a
  passage that uses the declaration now. `inventory retire` lists such readings and, with
  `--write`, removes exactly them: it never rewrites one to the new claim and adds none. A
  marker none of whose readings still applies is retired whole instead, with the readings it
  recorded, except a definition's that no claim names, whose review reads no passage and which
  is left as it is. The claims that now use the declaration read as unread until someone reads
  them ([moving a clause](SOURCE_REGIONS.md#moving-a-clause-to-another-claim)). A marker retired
  whole (`<!-- retired spec-review: ... -->`) records no review; it keeps its review text and its
  attributes in the file. A marker an earlier version left as `source=none` gets the readings
  the Git history shows it had (`--markers`), and is then treated the same way; when the history
  does not show them, or one of them applies again, it is left for the maintainer, never
  guessed.

## Gates

| Gate | Passes when |
|---|---|
| Consistency check | no violation: every check ran and nothing contradicts the inventory |
| Release gate (per paper) | the source compiled and its hashes checked, or, for a paper published only as a PDF, the PDF pinned by its SHA-256 (`pdf_sha256`) and matching, with every claim in scope found in it (the gate then states that the source is a PDF and claim positions are approximate); consistency passes; every scope decision reviewed; every formal claim accepted and every definition claim reviewed by an independent reviewer; no printed clause refuted; every witness valid; a Comparator log shows a kernel replay of every proof of the paper |

Consistency checks agreement between the inventory and evidence. Each claim’s status records
its proof and review results.

## The evidence ladder

Each clause reports a result for every evidence dimension.

| Rung | Mechanical? | Passes when |
|---|---|---|
| locked statement | yes | the proposition is a definition of type `Prop` in the specification layer, over allowed axioms |
| exact statement | yes | the acceptance theorem's type is exactly the proposition (or its negation), and it has no `sorry`; checked on the build the probe ran on, which may be a restored cache |
| axioms | yes | its axioms are among the allowed (`propext`, `Classical.choice`, `Quot.sound` by default) |
| kernel replay | yes | a structured Comparator record (`comparator_log`: JSON with the full project `commit` and the exact names of the `replayed` theorems, as `machinechecked replay` writes it) covers this proof for this commit, or for an ancestor of it with no Lean input changed since; without one the rung is `not run`, never `failed`; a record of another commit, of a run that did not pass, of a tree with uncommitted Lean changes, or of another Lean version or set of Lake dependencies (when it names them), or a text log, is `unverified`; a replay made without Comparator's sandbox guard still passes, and the rung says "replayed without the sandbox guard" (or "sandbox guard not recorded" for a record that does not state its conditions) |
| witness | yes, for the theorem; the fit to the paper is reviewed | a proposition with hypotheses has a theorem meeting them (not needed for a clause whose refutation checks: a proof of ¬S exhibits an instance meeting S's hypotheses) |
| regimes | yes, for the theorems; the fit is reviewed | each regime the paper intends to cover has its witness |
| review | no | the proposition and its definitions have current reviews of their current Lean and paper text; `author` if only by an author; a clause with no proposition (a definition claim's, with no definition either) has nothing to review and stays `pending` |
| source | yes | the claim was located in the compiled paper and its source hash matches the inventory; `pdf-only` if there is no LaTeX |

## What each check establishes

- **Proof:** Lean establishes the formal proposition under its recorded axioms.
- **Correspondence:** reviewers compare the proposition and its definitions with the paper.
- **Review provenance:** markers record self-declared identities, the hashes reviewed and the
  digests of the paper passages read.
- **Witness:** a checked example establishes that the formal hypotheses can be met.
- **Source verification:** hashes identify the manuscript region or PDF being audited.
- **Replay:** a structured Comparator record identifies the proofs and build replayed, and
  states whether the run was under Comparator's sandbox guard.
- **Changes between releases:** `machinechecked changes` reports, from two releases' evidence,
  what changed in each claim's passage and Lean and which reviews the later build no longer
  counts, with the dependency that changed. It reports each build's own statuses and changes
  none; a change can only leave evidence due for review, and a review is never carried to
  another declaration or claim. `changes --map` matches the claims of two paper revisions by
  their passages: the same text shows the same passage, a label locates a changed one, and a
  shared number or id only proposes a match until the maintainer names it. A match carries no
  status or review from one side to the other. With `--workspace`, the map says which of an
  auditor's findings a revision reopens: a finding stays as it was recorded, and one the map
  cannot follow is not known to be current. Findings and maps are workspace records; no status
  reads them. A published audit carries, per claim, what each submitted finding rests on and what
  each kept map reopens, as the paper's publication settings allow.
- **The map:** the map of the formalisation (`data/atlas.json`) shows each declaration and its
  dependencies, where a dependency means Lean's term for one declaration mentions the other. It
  is a display: no status is computed from it, and building with or without it gives the same
  statuses. A dependency is not a review, "used by no main result" is relative to the main
  results named, and what depends on a declaration is what a change could affect, not what
  would break. Its claim colouring shows each claim's status as the claim's page does.
- **Suggestions and paper numbers:** a suggestion, a content search result or a check of the
  Lean's references to the paper's numbers names a candidate to inspect and why. It
  establishes nothing about correspondence and never makes a link: a claim with suggestions
  and no link reads `link.suggested`, unlinked and in the same class as `link.none`. A version
  map an auditor keeps gives a reference to an earlier number its counterpart, attributed to
  that auditor; it changes nothing else.

## Provenance of a release

Every evidence record contains:
- the tool version and fingerprint version;
- the Lean version and commit;
- the project commit and whether the tree was dirty;
- the toolchain and lake-manifest hash, and every dependency revision;
- for each paper: the source kind, revision, mode, root, compiled and committed PDF hashes, and
  the files read during compilation;
- the hashes of the review files.

`machinechecked build --reuse-lean` reuses the probe records of the newest stored release made
from the same Lean inputs (a SHA-256 over the project's and every path dependency's sources,
lakefiles, manifest and toolchain), by the same probe, with the same probe settings (`modules`,
`scope_roots`, the layer prefixes and `allowed_axioms`) and read by the same version of
MachineChecked (`lean_records_engine`: the records are its reading of the probe's output, and a
reassessment keeps it), when they answer every request of the claim inventory. A later release
made otherwise does not hide it. A record that does not state its probe settings or the version
that read it (stored by an earlier version) is not reused. A build with `--no-lean-build` probes
the Lean build files as they are, which may be older than the sources: it records no digest of
the Lean inputs, so its records are not reused. When no release qualifies, the build stops with
exit code 2, names the condition the closest release fails, and says to run
`machinechecked build` without `--reuse-lean`. `machinechecked reassess` applies new reviews and
dismissals to stored evidence, and refuses when the claim inventory changed; when nothing changed,
it reproduces the release it read.

In zero configuration, every build reuses the Lean facts it extracted before (a module's index, a
linked declaration's record, an `inspect` answer) while the modules of the environment they came
from (the declaration's module and everything it imports, in the project and its path
dependencies), the probe, the toolchain, the lakefiles and the Lake manifest are unchanged, and
extracts again only what a change reopens. A link, a note or an edit to the paper extracts
nothing. `machinechecked build --reuse-lean` uses the stored facts alone: when they do not cover
the build it starts no Lean session, stops with exit code 2 and names the modules to index or the
declarations to check, with the reason. `machinechecked build --refresh` uses no stored fact: it
extracts again everything the build reads and stores it in place of what was kept. Reuse never
changes what is assessed: for the same sources, a build from stored facts and a refreshed one
give the same statuses. A paper's build leaves out of its index the libraries formalization.yaml
maps only to other papers, and its notes say so. A module of such a library is indexed all the
same when it could hold a linked name: its source uses one of the name's words (a component of
the name, or its start up to an underscore, in any case) or an attribute that renames
declarations (`to_additive`, `to_dual`). Every library is indexed when a linked name is one Lean
gives an instance (`inst…`) or the project defines commands. A link into another library is
then checked by Lean there, and a name two libraries hold reads ambiguous without its module, as
when every library is indexed. A dependency's command that names a declaration with words its
call does not contain is not detected ([DEVELOPMENT.md](DEVELOPMENT.md)).

Evidence records are content-addressed and never rewritten. A release name, once given, keeps its
evidence. A build that reproduces an earlier evidence record names that record's release again,
and every command that reads the latest release reads the one the last build produced or
reproduced. `machinechecked evidence prune` deletes the evidence of older releases with their
release records, never the evidence of a release given its own name
([Stored evidence and disk use](ASSURANCE.md#stored-evidence-and-disk-use)); a comparison that
would need a pruned release says that its evidence was pruned.
