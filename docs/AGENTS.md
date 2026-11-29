# Using MachineChecked with a coding agent

MachineChecked is a command-line tool, so a coding agent (Claude Code, Codex, Cursor and others)
can run it like any other. Two things help it do so well.

## Install the skill

[`skills/machinechecked/SKILL.md`](../skills/machinechecked/SKILL.md) is an
[Agent Skill](https://agentskills.io): it tells an agent when to use MachineChecked, which
commands to run, how to read their output, and what each status establishes. Copy the
`skills/machinechecked` folder into the agent's skills directory; for Claude Code that is
`.claude/skills/` in a project, or `~/.claude/skills/` for every project:

```sh
mkdir -p ~/.claude/skills
curl -sSfL https://raw.githubusercontent.com/cgarryZA/MachineChecked/main/skills/machinechecked/SKILL.md \
  --create-dirs -o ~/.claude/skills/machinechecked/SKILL.md
```

Then ask, in a Lean project with its paper: *"Which of the paper's claims are formalised, and
does Lean prove them?"*

## Machine-readable output

```sh
machinechecked check --json
```

prints one JSON document (`machinechecked/check@1`) with every claim's number, status, links
and suggestions. It exits 0 when every linked declaration is proved, 1 when one is missing or
not proved, and 2 when the check could not run (a missing program such as `lake`, missing Lean
project, unreadable paper or failed Lean probe). In that last case the document has
`"ok": false` and an `error` (`kind`: `missing-tool` with the `tool`, `error`, or `internal`;
`message`) and an empty claims list: report the execution error. Progress goes to stderr, so stdout is only
the JSON. `version` is MachineChecked's version, and `release` identifies the evidence the
statuses come from (it changes when the paper, the links or the Lean change). Each `status_code` is a stable machine-readable result; `status` is its display label.
A link whose module is not built (`link.module-unbuilt`) or could not be loaded
(`link.module-failed`) has a `status_detail` naming that module (for one that could not be
loaded, with the first lines of what Lean reported, and whether the module's library could not
be loaded in one session first); an ambiguous link
(`link.ambiguous`) has one naming the modules that declare the name. `check` prints the same
detail after the link's status.
`class` is only its coarse group for colouring (`proved`, `open`, `malformed`,
`unspecified`), and the skill explains both.
Without a `machinechecked.toml`, `warnings` lists names in module docstrings that the project
and its dependencies do not declare (`kind` `module-doc-name`, with `file`, `line`, `name` and
`message`; the message says when a short name reaches only a module or a namespace), and
references to the paper's numbers that disagree with the paper read here
(`kind` `paper-reference`, with `file`, `line`, `reference`, `status`, `id` and `message`;
each reference has its own `id`, a second copy of the same text in one place included), and a
PDF in which no numbered statement heading was recognised (`kind` `pdf-no-statements`, with
`message`; `notes` says the same, and `claims` is empty because nothing was found, not because
the paper has nothing to check); they do not change the exit code. `numbering` holds every such reference
(`numbering.references`: `reference`, its exact `text` and `context`, its `source` with
declaration, module, file, line and `where` it is (`docstring`, `name`, `module docstring` or
`comment`; a comment's declaration is null when it is on none), its `role` (`statement` or
`cited`), and `status`: `exact`, `other-kind`, `absent`, `unchecked`, `other-source` or
`mismatch`; `stale_lead` and `content.closer` when an exact reference's declaration reads
closer to another statement; `version` (`name`, `qualifier`, `identifier`) when the reference
is qualified as a number of another version whose declared numbering it is checked against,
`mismatch` meaning that the map pairs it with another statement than the one cited beside it)
and the project-level `pattern` (counts by status, `places`: the
declarations and modules holding disagreeing references, `drift`, `examples` (reference ids),
and whether the paper's numbering is complete; `inventory.statements` counts the paper's
numbered statements whose number is digits or an appendix letter and digits, `Lemma 2.1` or
`Lemma B.1`, each kind and number once, so equations, proof steps and statements named by a
letter alone, `Theorem A`, are not counted). Each suggestion has `reasons`: `signal`
(`content`, `uses`, `number`, `lexical`, `structure`) and `text`; a `number` reason has
`basis` "a lead" or "a possibly stale lead", and `references`: the ids of the references in
`numbering` it rests on.
In either mode, `semantic` is the audit's semantic summary (`prooflens/semantic-summary@1`):
per paper and per unit (`statements`, `notation`, `proof_steps`), the inventory, the formal
status counts, and per set of readings the coverage, basis and currency counts, with the
reviews, the kinds of finding recorded and the findings in force by currency
(`finding_currency`: `current`, `due` for review, `unchecked`, counted in findings, from the
workspaces in the working directory); each claim's `semantic` holds its own readings and keys,
and `clause_readings` when a workspace reads a clause or requirement of it (each with the `decl`
of the comparison it concerns). Quote these counts as they are, each with its unit: they are
never added into a total or a percentage
([data model](DATA_MODEL.md#semantic-summary-prooflenssemantic-summary1-derived)). In a published
audit, a paper's `withheld` lists what its publication settings leave out, and a reading's
`withheld` (`["question"]`) says its question's words are not published: report that as withheld,
never as not assessed.
In either mode, a claim has `hints` when an alignment of a workspace in the working directory
gives one: a computed pointer where an aligned paper expression and its Lean expression differ
in quantity, or could not be compared (`kind`, `feature`, `paper` and `lean` each with its exact
`text` and `normal` form, `variables`, `definition`, `reason`, `text`), each with the
`workspace`, its auditor (`by`) and `mode`; `dismissed_hints` are those a recorded difference
settles, with `settled`. A hint is not a finding and not a status: report it as something to
inspect, and never count it with the findings.

`check --json --claim CLAIM` (the claim's id, key or printed number; repeat it or separate several
by commas) gives only those claims, under `selected`. In a project with a `machinechecked.toml`
each then also has `passage` (`file`, `line`, `page`, `placement`, `label`, `source_sha256`),
`status_reason`, `blockers`, `clauses` (each with `name`, `proposition`, `proof`, `refutation`,
`witness`, `corrects` or `restricts`, `state`, `establishes` in words, `review` and its own
`blocked_by`), `findings` (those in force that concern it or a declaration it names) and
`review_units` (`id`, `kind`, `name`, `state`); `finding_details` is cut to those findings.
`--changed` selects the claims whose status, blockers, clauses or findings in force differ from
the release before (`changed_since`; each has `was`, its status there, or null for a new claim).
`--json-out FILE` writes the same document to `FILE`, also without `--json`, so one run gives
the text report and the JSON. `reused` is true when nothing the assessment reads changed since
a build made `release`, and the check reported that release's stored assessment without
assessing again. The exit status is the whole check's, whichever claims are selected.
`reading_choices` lists the reading choices the working directory's workspaces record for
definitions the paper leaves open, each with its `workspace`, its `readings`, `chosen` and
`reason` (both null when the choice is open), the requirements, findings and review reports
that rest on it (`dependents`; a report with its `unit`, `reviewer` and the digest it linked,
from `review submit --reading CLAIM:CHOICE`), and its `equivalence` with
Lean's answer now (`state`: `pending` or `discharged`, the declaration's exact `statement`, and
the `reason` it is pending) ([REVIEWING.md](REVIEWING.md#saved-investigations)).

In a project with a `machinechecked.toml` (the full assessment), the document also has
`findings` (totals per tier, dismissed warnings left out) and `finding_details`: each finding
with its `tier` (`violation`, `obligation`, `warning`), `code`, `subject` (the claim or clause,
for example `T:thm:bound#0`), `message`, and `dismissed` (who and why) when a warning was
dismissed. `same_family_accepted` lists the current reviews by a model reviewer the maintainer
accepted over promotion's same-family rule (`target`, `name`, `by`, and `family`: `yes` or
`unknown`, the reviewer's declaration). A warning with code `module-doc-name` is a name a module docstring lists that nothing
declares: its `subject` is the module, its `trigger` the name, and it has `file` and `line`.
A warning with code `review-citation` is a name or file that a block of review text cites and
nothing resolves: its `subject` is the review file, its `trigger` the token, `at` the block
(the marker that closes it, or `end of file`), `line` the first line and `lines` every line
of the block that cites it, with `file`; a dismissal of it gives its `at` and `fingerprint`
and covers that block only.
A warning with code `totalised` names the operation in `trigger`. For a supremum, an infimum, a
division, an inverse, an integral, a sum, a root, a logarithm, a derivative or a conditional
expectation, or `ENNReal.toReal`, it also has `occurrences`: each application of that operation the probe read in the
statement, with `operation`, its `type` (as Lean prints it; null when it could not be read) and
`type_head` (the type's head constant), `structure` (what decides the rule: `complete-lattice`,
`conditionally-complete-lattice`, `group`, `group-with-zero`, `one-element`, `unknown` when Lean
finds none of those, or null when the rule does not depend on one), `state` (`applies`, `none`
when the type gives the operation no exceptional case, or `unresolved`), `rule` (what the
operation gives there, when it applies), `at` (its positions in the proposition, the `id`s of
the printed sub-terms) and `subterms`: for each position, `at`, `text` (the sub-term there as
Lean prints it; null for a position past the first 512 of the statement) and, when the sub-term
is under one, `within`, the nearest binder or hypothesis around it (`kind`: `forall`, `exists`,
`fun`, `let`, `hypothesis` or `instance`; `part`: `scope` when the sub-term is under the
variable, `type` when it is in the hypothesis's statement or the variable's type; `id`, the
binder's identity; `name`, as the statement names it, `h1` for an unnamed hypothesis, or
null). Where the rule needs a condition (a supremum or infimum in a
conditionally complete type, an integral, `ENNReal.toReal`), the record also has `conditions`,
each with `condition` (`bounded-above`, `bounded-below`, `nonempty-index`, `nonempty-set`,
`integrable`, `finite`), `state` (`established`, `refuted`, `unresolved`), and for an
established or refuted one `by` (`premise` or `type`), `premise` (its name, empty when Lean
named it) and `statement` (the premise as Lean prints it, or the property of the types), and
`condition_state` for them together; a warning whose conditions are all established has
`resolved: true` and is left out of the open warnings' counts. Each application whose rule
applies or is unresolved is its own warning:
its `occurrences` holds that one record, `at` is its first position (the finding's `id` ends in
`@` and that position) and `fingerprint` identifies it in its scope (what a dismissal of it
records, with `at`). A warning about the applications a statement too large to read did not
reach has empty `occurrences` and `occurrences_complete: false`. A dismissed warning has
`dismissed` (`by`, `rationale`, and `form: "statement"` when the dismissal names the operation in
the whole statement rather than one application); `dismissal_stale` marks one whose dismissal no
longer applies. The site data and `export` carry the same fields.
When the configuration has one paper and the project is built, the document
also has `warnings` with the `paper-reference` warnings and `numbering`, as in zero
configuration; with several papers they are absent. When the configuration names a
`readings_ledger`, `warnings` also lists its stale rows (`kind` `readings-ledger`, with `row`,
`read_at`, `missing`, `changed`, `new` and `message`; docs/ASSURANCE.md): each asks for a fresh
reading of the row and changes no status. Report the violations and obligations by
subject and message; they are what blocks a claim from being accepted. `replay` is null when no Comparator replay counts; otherwise it
gives the record's `guard` (`guarded`, `unguarded`, or `unrecorded` for an older record), the
number of proofs `replayed`, and a `message` when they were not shown to run under the sandbox
guard. A violation whose message says `machinechecked check --fix-modules` lists a module names
a declaration in a project module missing from `modules`: `check --json --fix-modules` adds each
such module to `machinechecked.toml`, checks again, and gives the modules it added in
`modules_added` (empty when there was nothing to add); what it did is on stderr.

### What a declaration rests on

```sh
machinechecked inspect NAME --dependencies --json
```

prints one JSON document (`machinechecked/inspect@1`) about one declaration: its `declaration`
(kind, module, file, source `range`, `doc`, `statement`, `axioms`, `sorry`); the project's
declarations its statement mentions (`statement_dependencies`) and, kept apart, those its proof
or definition body uses (`proof_dependencies`; `value_kind` says which); the constants outside
the project it uses (`external_dependencies`); and a `closure` summary (`declarations`,
`deepest`, external constants per package). With `--dependencies`, `closure.members` lists every
project declaration reachable through statements and proofs, each with its own two lists and its
`depth` from NAME and how many generated constants were `folded` into it. The declarations
listed are those of the map: a constant Lean generates (`_proof_1`, `_simp_1`, `match_1`, an
equation lemma, a structure's constructor, fields and eliminators) stands for the declaration it
belongs to, its fields' uses in the structure's statement, the others' in the value; one that
belongs to no declaration is looked through. `closure.generated` counts the constants not listed.

The other records MachineChecked keeps erase proofs, so that fingerprints see statements only;
`inspect` is the one place proof dependencies appear, and it changes no status. `status` is
`found`, `ambiguous` (two modules declare the name: pass `--module`, and `modules` lists them),
`not built` (its module is not built), or `not found`. It exits 0 when found, 1 for any other
answer, and 2 when it could not run (with an `error`, as `check --json`). The answer is cached in
`.machinechecked/build/inspect/` until a Lean input or built module changes (`cache.hit`). A
dependency identifies the constants used by Lean’s terms.

### The map: what rests on what

```sh
machinechecked inspect --all --json
machinechecked inspect Toy.triangle --all --json
machinechecked inspect --all --unused --json
machinechecked inspect --all --top depended-on --limit 5 --json
machinechecked inspect --all --chain --json
```

read the map the last `build` or `view` wrote (`data/atlas.json`, derived from the reference map
tool's data, so they say what the map's page shows) and start no Lean session. The tool maps a
project that imports Lean, itself or through a dependency such as Mathlib; for one that does not
(the examples as they ship), `build` writes no map and `inspect --all` says why. They give
one JSON document (`machinechecked/atlas-measures@1`) with the `release`, the `project` and
its commit, the `main_results` the map measures from (`basis`: `saved` with who saved them
(`by`, `workspace`), else the `rule` that chose them), the map's `counts`, a `note` and
`declarations`, one row per declaration. Each row has the `name`, `kind`, `module`, `line`,
`cluster`, how many declarations it `uses` and how many it is `used_by`, its `depth` (the
longest chain of uses beneath it), its `steps` from the nearest main result (null when none uses
it), how many declarations it rests on (`depends_on`) and how many rest on it
(`depended_on_by`), and the `claims` that name it, each with its `role` and the `status` and
`status_code` the claim's page shows. The commands answer the questions a map answers:

- **What would changing a declaration affect?** With a name, the document has its row as
  `declaration`, with `depended_on_by_names` (everything that rests on it, through statements
  and proofs) and `claims_reached` (the claims whose declarations are among those, with their
  statuses). In the toy example, a change to `Toy.triangle` reaches `Toy.Acceptance.thm_bound`,
  the proof linked to Theorem 2.5, so Theorem 2.5 is among the claims reached. What depends on a declaration is what a change could affect,
  not what would break.
- **What does no main result use?** `--unused` keeps the rows whose `steps` is null. This is a
  fact about the main results named, not a judgement of the library: its other theorems, its
  examples and its interface lemmas are used by no five theorems.
- **What do most declarations rest on?** `--top depended-on` sorts by `depended_on_by`
  (`depends-on` and `depth` sort by the others), `--limit` rows. **The longest chain:**
  `--chain` lists it from the first main result.

It exits 0, 1 when the name is not a declaration of the map (`status`), and 2 when the build
wrote no map (with the reason, as `check --json`). A dependency means that Lean's term for
one declaration mentions the other; it does not show that a declaration states what the paper
states. The answer changes no status.

### A claim beside its Lean

```sh
machinechecked compare "Theorem 2.5" --json
```

prints one JSON document (`machinechecked/compare@1`) for one claim, read from the last
`view` or `build` (it runs no Lean and changes nothing). The claim is named by its id
(`T:thm:bound`), its key (`thm:bound`) or its printed number. The document holds:

- `snapshot`: the release and evidence it was read from, the project's commit, and each paper's
  revision and PDF checksum. Quote them with anything you conclude.
- `paper.passages`: the complete printed passage, with `source` (file, line, label, pages,
  `position` exact or approximate) and `quality` (`LaTeX source`, or `text extracted from the
  PDF`). `available: false` means the build holds no text for it; `complete: false` means the
  PDF extraction cut it, or that a proof step's context in the proof was cut (`context_cut`
  gives the file and line, and `reason` says it in words). Read those in the paper.
- `lean.declarations`: every linked declaration (or locked statement) with its complete
  statement: `statement.text` exactly as Lean prints it, `binders` and `conclusion` with their
  expression ids, `tree` (the whole statement as one tree, where each variable's `scope` says
  whether the statement establishes it, it is given, or it stands inside an assumption, a
  negation, an alternative or an equivalence), and Lean's checks (axioms, sorry, errors).
  `statement.objects` lists each object the statement binds, by number, with its `position`
  (`given`, `produced`, `assumed`, `premise`, `denied`, `alternative`, `equivalent`), a
  `reading` of what that position means for it, and what the statement says about it in
  `properties`, each with its `basis`: `type` (a field its type carries: a subtype's predicate,
  a structure's or class's proof field, inherited ones once, with the `field`, the structure
  that declares it, the parent projections it comes through, `via`, and its exact `statement`
  and `id`), `premise` (a hypothesis or premise that mentions it, with what a structure of
  propositions `states`), `conclusion`, `definition` (a definition applied to it, by its
  expansion's key) and `theorem` (a result cited for this object in the workspace, informed
  stage only). `data` lists its type's data fields and `instances` the instances that supply
  structure on it. `statement.readable` is the statement as the reader shows it, read as
  mathematics: its rows in order (objects grouped by where they stand, supplied structure,
  conditions, claims and connectives), each with its `role` (`input`, `assumption`, `output`)
  and the identity of its expression (`at`), and for each property of an object its `origin`
  (`type`, `established` for an object the statement produces, `assumed`, or `proved` by a
  result cited for that object). Each printed expression's `math` reads it as mathematical
  notions, each node at its sub-term's identity ([DATA_MODEL.md](DATA_MODEL.md)).
  A locked statement has its `position`, `{claim, clause}` (its clause counted from 1 in the
  inventory's order), and a correction or special case of a printed clause its `correction`,
  `{relation, of_clause}`. At the informed stage it also has the outcome its author gives it:
  the author's name for the clause (`clause`, `label`), the theorems named to prove, refute or
  witness it (`accept`, `refute`, `witness`, `proofs`, with their checks in `lean`), and the
  corrected clause and kind by the author's names (`corrects`, `restricts`, `kind`); the read
  and compare stages leave these out and list `outcome` in `retrieval.withheld`.
  From the compare stage a locked statement also has `totalised`, when Lean totalises an
  operation in it: one entry per totalisation warning of the assessment, with `operation`,
  `message` (what Lean gives the operation outside its domain), and, for an application read
  one by one, its `type`, `at` and `subterms` (the sub-term at each position, with the binder
  or hypothesis around it). Every warning is listed, dismissed or not; a dismissal, the
  conditions the engine finds supplied and the warning's state are in the claim's findings,
  shown at the informed stage.
  `lean.candidates` are suggestions
  nobody has confirmed, with their reasons. `lean.definitions` are the definitions the
  statements use, with their type and value and what each says (`defined_by`: its `params`,
  `body` and `result`, or every one of its `equations`, each with its theorem's name and exact
  statement); a structure has its fields (`structure`: `declares`, what it adds, and
  `inherits`, by parent) and a definition whose value is a structure what that value carries
  (`result_properties`, basis `definition`); `expansion: generic` marks them as the definitions as declared. `generated_for`
  marks the equations Lean generated for one of them, and the tactic script of a tactic default
  (`(h : 0 < n := by omega)`) with the declaration whose type has the default.
  `lean.expansions` are the definitions at the arguments of each application in a linked
  statement or a definition's body, the records the reader shows under the keys the statement
  gives them (`expansions[].key`): the arguments by parameter, then the body with them
  substituted or each equation that applies, as Lean substituted and checked them, with the
  definition's `fingerprint`. An expansion's own applications are references; `--query
  expansion KEY` gives one by its key. `lean.references` are the references to the paper's
  numbers that concern the claim, and `lean.numbering` their project-level pattern (as in
  `check --json`); a reference to a number of an earlier revision has `current`, its
  counterpart through the version maps the workspaces keep for this build, with
  `current.source.kept` naming each map and who kept it (as in `check --json`'s `numbering`).
  The text output lists the references that disagree with the paper, each with its message.
- `interpretations` (stage `informed`, the default): the correspondence note, review reports,
  author's review markers, symbol links, the status and the assessment's findings.
- `retrieval`: what is `included`, what the stage `withheld`, what is `unavailable` because it
  is not extracted yet (with the issue that owns it), what a targeted query gives `on_request`
  (`uses`, which runs Lean), and the cursor of the definitions list.

`--stage read` holds the paper only and `--stage compare` adds the Lean without any recorded
interpretation or outcome; the review protocol's `--json` output uses the same stages, and
`review author --json` adds `interpretations.account`, the author's account of each clause a
locked statement states, as step 3 prints it; it begins with `unit_account` (the unit's own
author review markers, ledger rows and clause accounts, with `recorded` and a plain `message`
when there are none) and puts the records of the claims that use the unit under `related`.
`review status --json` lists, after `open`, the units `not_open` for this reviewer, each with
its `reason` (`reviewed`, with the markers' `by`, `kind` and `hash`; `reported`, with the
report's `submitted_at` and `verdict`), and the reading choices submitted reports rest on
(`readings`: each choice with its `state`, `open`, `chosen` or `missing`, and the `units` that
rest on it, each with `since`, `settled` or `changed` when `new_decision` is invited).
Passages and linked
statements are never shortened; `--limit N` pages the definitions, and `--after ID` (the
`retrieval.definitions.next` it returns) continues them.

A proof step (`machinechecked compare "Equation (3)"`, or the review unit `step:<claim id>`) is a
claim of its own: its passage carries `step` (its parent and the question, whether the printed
step holds) and `context` (the proof up to it and the sentence after it); from the compare stage
its declarations have the role `establishes the step` or `formal route used instead`, and at the
informed stage `interpretations.step` holds its correspondence, route and review. Other lines of
a proof become a step with `machinechecked link "Theorem 3" --passage main.tex:31-32` (the result
whose proof holds them, and the lines of the build's copy of the source; DECLs and `--route`
link it as they link a claim); the result names the new passage (`claim.id`, such as
`P:thm:square/passage-1`). A selection outside the proof, one that cuts an environment, or one
that overlaps another step is refused with `ok: false`. In `check --json` a passage has `unit`
`proof-passage`, its `parent` and its `passage` pin; `passage.matches: false` means its lines no
longer hold the text it was selected at, so its review does not count (`moved_to` gives where
that text is now, to select it again with `link KEY --passage FILE:A-B`).

Targeted queries have one shape (`machinechecked/query@1`: `op`, `target`, `context`,
`results`, `provenance`, `retrieval`):

```sh
machinechecked compare --query definition Toy.triangle --json   # its type, value, equations
machinechecked compare --query mentions Toy.triangle --json     # statements that use it
machinechecked compare --query dependencies Toy.Acceptance.thm_bound --json   # runs inspect
machinechecked compare --query search "Theorem 2.5" --json     # declarations stating a claim
machinechecked compare --query search 'n ≤ C * n ^ 2' --json   # ... or an expression, or words
machinechecked compare --query proof-facts Toy.Acceptance.thm_bound --json   # facts inside its proof
machinechecked compare --query proof-facts Toy.Acceptance.thm_bound --match "n * n"   # ranked by symbols
machinechecked compare --query uses Toy.IsEven --json          # where it is used, and how
machinechecked compare --query impact Toy.triangle --json      # which main results use it
machinechecked workspace main "Theorem 2.5" --as llm:MODEL     # save the main results it traces
```

`search` ranks every declaration of the project's built modules, linked or not, by how much of
the query its complete statement, docstring, name and used definitions carry. A claim as the
target searches with its printed statement, over declarations of its sort, and says when a
result orders `∀` and `∃` differently. A declaration as the target searches for declarations
of its sort like it (`subject.declaration`): from a theorem, a theorem with the same
conclusion comes first, and each result's `structure` reasons compare it with the theorem as
Lean prints them, up to the names of their variables: the same or a different conclusion, the
hypotheses it does not assume or also assumes (`hypotheses`, exactly as printed), variables of
other types (`here`, `there`), and the order of `∀` and `∃`. Whether one statement implies the
other remains a question for review. Each result has its complete `statement`, its `score` and
its `reasons`; the `content` reason lists the shared terms, where they occur, and, for a
theorem with hypotheses, those in its conclusion (`conclusion`); a result reached through a
close match it uses says so (`signal` `uses`, with `via`). It is the search the suggestions and
the reader use, from the build's content index (`data/retrieval.json`), with no Lean session;
`--limit` and `--after` page it. Both the zero-configuration build and the full assessment
write that index. Nothing people recorded (links, rejections, notes) enters it. `mentions`
reads the complete statements of that index; with an older build it reads previews
(`complete: false` on such a result: get its statement with `dependencies`). `dependencies`
keeps the first 4000 characters of a statement; a longer one has `statement_complete: false`.

`uses` (also `machinechecked inspect NAME --used-by`) answers with one document
(`machinechecked/uses@1`) read from Lean's elaborated terms:

- `users`: the declarations that refer to it, each with how (`statement`, `proof`, `definition
  body`); a constant Lean generated is named under `via` beside the declaration it belongs to.
  `claims` lists the claims a user is linked to.
- `further`: the declarations that reach it through its users, nearest first, with the user
  each one goes `through`; a general result that uses a specialised helper is found here.
- `imports_without_use`: modules that import its module and use none of it (not uses).
- `applications`: each application inside a user's proof or body. `params` pairs every binder
  of the declaration (implicit and instance binders included) with the argument supplied and its
  instantiated type; a premise's `origin` says where its proof comes from (the caller's
  hypothesis, a hypothesis introduced in the proof, a theorem applied there, a constructor, a
  projection of a structure, an instance, or a term built in place) and `discharge` sums it up:
  `assumed` by the caller, `proved` in the caller, or `local`. `result` is the conclusion the
  application obtains; `unsupplied` the binders it leaves open. `objects` says which object
  receives each property: every argument supplied for a parameter (not a type or an instance),
  with the premises whose statement mentions that parameter (`basis` `premise`, with their
  `discharge`) and the conclusion when it mentions it (`conclusion`). Which binders a statement
  mentions is read from the declaration's type in Lean, never from printed names (`depends` on
  each binder, `result_depends`). Printed expressions mark each
  variable by its index in `locals`, whose `id` is the position of its binder, so two variables
  printed alike in different scopes stay distinct. `location.path` is the application's
  position in the elaborated term; its line is the enclosing declaration's.
- `scope`, `complete` and `answer`: the modules searched, those not built, those not loaded
  (`failed`, each with the first lines of what Lean reported, as `check` gives them), and
  `used`, `no use found in this scope`, or `not traced` when some modules were not searched.

Without `--json`, `uses` names each application by its `id`, marks each premise and the
conclusion with the objects they are about (`(about n)`), and ends with the reference a
workspace cites (`cite as evidence: {"app": {"callee": …, "id": …}}`). `--in CALLER` reads one
declaration (with the constants Lean generated for it), and `--in APP_ID` one application:
up to 64 applications in it rather than 8, each with `context`, every local in scope with its
`kind` (a parameter or hypothesis of the caller, a fact established earlier in the proof, a
variable introduced there), not only those it mentions. Its scope is that declaration:
`within` names it, and `no use found in this scope` means that it does not use NAME. An
application found that way is cited like any other. The first `uses` query after a change runs
Lean once over the project; later queries reuse the answers until a Lean input changes.

`impact NAME` traces the same references and answers whether each main result uses NAME, with
one result (`machinechecked/impact@1`):

- `selection`: which main results are traced, and where the choice comes from. `--main NAME`,
  repeated, names them (`basis` `given`), each a declaration or a claim standing for its linked
  Lean. Without it, the main results saved in a workspace are traced (`basis` `saved`, with the
  `workspace`, `reviewer`, `by`, `at` and `pins`: the release and project commit they were
  checked against, and a `note` when the build is of another commit). `machinechecked workspace
  main NAME...` saves them; when several workspaces save some, `--workspace ID` chooses one (the
  query is refused until it does). Without either, they are the declarations linked to the
  paper's theorems (`basis` `suggested`). `unlinked_claims` lists a chosen claim with no linked
  Lean, and `problems` what a saved selection names that the build no longer has (a claim not
  in its release, a declaration not declared); such a declaration stays a main result, *not
  traced*.
- `main_results`: for each, `use` (`proof`, `definition body`, `statement` when it is in the
  statement only, `none`, `not traced`, or `itself`), the `answer` in words ("used by its proof,
  directly; also in its statement", "formalized separately: not used by this main result") and
  `paths`: for each kind of use, the shortest path of references (`steps`, each with `from`,
  `to` and `refs`, and `via` for a constant Lean generated), with the ids of the `applications`
  of NAME at the end of the proof's path.
- `claims`: every claim with linked Lean, its `relation` (`linked`, `uses`, `not traced`,
  `none`) and each declaration's `use`, `answer` and `paths`. A difference between NAME and the
  paper can matter only to the claims that use it.
- `recorded`: the impacts the workspaces record at NAME's applications (findings with an
  `impact`), each with its `finding`, `claim`, `workspace`, `reviewer`, the `use` (`evidence`,
  application `id`, `caller`), the `requirement` at that use and its text, the `outcome`
  (`sufficient for this use`, `not sufficient`, `a separate scope question`, `unresolved`), `why`,
  the `difference` it concerns as it was read, and its `currency`; a main result lists those at
  its applications in `impacts`. `applications_all` names every application of NAME: one with no
  recorded impact has none, whatever another use's outcome. Record one as a finding with
  `"impact": {"difference": FINDING, "use": EVIDENCE, "outcome": ..., "why": ...}` and the
  requirement at the use ([Reviewing](REVIEWING.md#saved-investigations)).
- `applications` as `uses` gives them (with `applications_complete`), `imports_without_use`,
  `locations` (the module, kind and line of each declaration on a path), `scope`, and
  `complete: false` when an answer is `not traced`.

*Formalized separately* says only that this main result's Lean does not refer to NAME; *not
traced* gives what is missing and never means unused. The answer changes no status. Without
`--json`, each application is named by its `id`; applications in one declaration with the same
premises and result are shown once, with their number and ids.

`proof-facts NAME` asks Lean, for that one declaration, for the propositions its proof establishes
along the way: each `have` (and `let` of a proposition), each goal a `show` states, and each
application of a theorem of the project or of a theorem to a local fact. Each result has its
`type`, the locals it needs (`assumptions`: the hypotheses and variables its type and its proof
mention), the `cases` of the proof it lies in (a branch of a case split, a witness of an
`obtain`), the `premises` of an applied theorem with the local that supplies each, `used_by`, its
`source` line (`located` says how it was found) and its `ref`, the reference a workspace cites
(without `--json`, each fact's position `at` and a `cite as evidence` line).
Lean reads the facts a page at a time, 200 by default (`--limit N`); `retrieval.next` and
`subject.page` say whether more remain, and `--after` with that `next` reads the next page.
`--in AT` reads only the facts at or inside one position of the proof, such as an application's
`at`: that application and the facts inside its arguments. A fact's `id` (`f12`) is its place
among all the facts of the proof, so it is the same on every page and with `--in`, and each page
reports a fact (its `used_by`, its source line) as the whole list does.
`subject` holds the exported statement (`basis: "exported theorem"`), the proof's hash and what
was inspected, the `page` (`before`, `count`, `total`, `more`, `next`), `source_only` (a `have`
or `show` of the source with no typed counterpart, for instance inside a lemma Lean generated,
listed under `proof.auxiliary` and asked about by its own name), and `proof.complete: false` when
the walk reached its limit of 200,000 nodes. A fact's `basis` is always "established inside this
proof under this context": it is not an exported theorem, and `--match` ranks the facts of the
page by shared symbols without deciding that one bound gives another. Lean runs once per page;
each page is kept in the facts store, like `inspect`'s answers, and reused until the
declaration's module or a module it imports changes.
`--query composition CLAIM` gives the compositions the workspaces record for the claim (one
workspace's with `--workspace ID`), each as `workspace show` gives it: its steps, `basis`, `gaps`,
`next_step` and `bridge_check`. They are prior interpretations (`subject.contains`).
`--query connections CLAIM` gives the connections between objects the workspaces record for the
claim (one workspace's with `--workspace ID`), each the evidence record as `workspace show` gives
it, with its `currency`; they are prior interpretations too. A query
kind whose extraction is not built yet, or that this build cannot answer, gives `available:
false` with its `reason`, which names the issue that owns it when there is one. An error is `{"ok": false, "error":
{kind, message, candidates}}` with exit 1 (exit 2, kind `no-build`, when there is no build to
read: run `view` or `build`); `candidates` lists the claims or declarations you may have meant.

### Partial answers and paging

Every document says how much it holds; read these fields before concluding that something is
absent:

- `compare`: a passage with `available: false` is not in the build (read it in the paper at its
  `source`), and `complete: false` marks PDF text the extraction cut or a proof step's context
  that was cut (at its `context_cut`). `retrieval.unavailable`
  names what is not extracted yet, each with the issue that owns it and, where there is one,
  the query that gives it on `request`; `retrieval.on_request` lists the targeted queries.
- Lists: the packet's `retrieval.definitions` and the `retrieval` of a query give `total`,
  `returned` and `complete`; `--limit N` pages them, and `--after` with the `next` they return
  continues. A `mentions` result with `complete: false` holds a preview: get its statement with
  `dependencies`.
- `uses`: `scope` gives the libraries and the number of modules searched, the modules
  `unbuilt` and those that `failed` to load; `complete: false` says that some were not
  searched, so an `answer` of `not traced` (no use in the modules searched) leaves the others
  open. `applications_complete` says whether every application was read.
- `proof-facts`: `retrieval.next` (and `subject.page.more`) when more facts remain after the
  page, read with `--after`; `subject.proof.complete: false` (with `cut`) when the walk reached
  its node limit; `auxiliary` lists the lemmas Lean generated for parts of the proof, each to be
  asked about by its own name, and `not_inspected` what the walk does not read.
- `inspect`: `closure.generated` counts the compiler-generated constants it folded into the
  declarations listed or looked through.

A search that finds nothing describes the scope it searched. Report the query, the scope and
what was not built.

### What changed since the last release

In a project with a `machinechecked.toml`, `machinechecked changes --json` compares the latest
release with the one before it (`--from R1 --to R2` for any two) and prints one document,
`prooflens/changes@1`:

- `from` and `to`: each release's identity (evidence, project commit, Lean inputs, each paper's
  revision); `paper_changed` per paper and `lean_changed` say which side changed.
- `claims`: one entry per claim of either build, with `paper_change.class` (`unchanged`,
  `moved`, `changed`, `context-changed`, `removed`, `new`, `ambiguous`, `unknown`), its
  `reason`, the `context` passages or notation that changed, `proposed` or `candidates` for a
  removed claim whose text another claim now has (never applied), and `pin` when the inventory
  still pins the earlier text; `status.from` and `status.to`, each build's own status; `lean`,
  per clause, the `proposition`, the changed `definitions` and the `proofs`, each with its
  `change` (`statement`, `proof`, `removed`, `new`, `renamed`) and both builds' `text`; and
  `evidence`, every review with its `outcome` (`reopened`, `dropped`, `replaced`,
  `newly-current`, `kept`, `open`), and for a reopened one `because` (the dependency: a Lean
  declaration with both fingerprints and texts, or a paper passage with both digests and its
  changed context) and the `question` a new reading answers.
- `declarations`: every project declaration whose statement or proof changed, with the claims
  that depend on it.

Report the reopened reviews by claim, with their question; `kept` means the later build still
counts the same marker. A review that read a passage the manuscript no longer matches is
reopened (`because` names the passage), and a `caveat` marks one that a build counted
against a pinned earlier text before such reviews were reopened.
Nothing in the document is a status: report `status.to` as the claim's status. `--workspace ID`
adds `workspace.records`: the saved investigation's evidence, findings, questions,
counterexamples and compositions that are not current, each with its `state` and `changes`
(`workspace show --json` gives the currency of its requirements and passages).

`machinechecked changes --map --json` prints the version map instead (`prooflens/version-map@1`,
[DATA_MODEL.md](DATA_MODEL.md#version-map-prooflensversion-map1-derived)): each claim of the
earlier paper revision matched to the later one by its passage, whatever the two inventories
call it, with `class` (`unchanged`, `moved`, `context-changed`, `changed`, `removed`,
`ambiguous`, `unknown`, `new`), `by` (how it was matched), both sides' places, numbers and
recorded statuses (`from.recorded`, `to.recorded`), the `change` and the changed `context`.
`ambiguous` entries list `candidates`; a candidate by `number`, `id` or `line-diff` is a
proposal, never a match: report it as one and leave the choice to the maintainer
(`--match EARLIER=LATER`). `references` gives the later build's disagreeing paper numbers with
the counterpart the map names (`current`).

With `--map --workspace ID`, `workspace` is the workspace's findings judged through the map
(`prooflens/reopened@1`,
[DATA_MODEL.md](DATA_MODEL.md#findings-across-a-revision-prooflensreopened1-derived)): each
finding's `state` (`reopened`, `unchecked`, `current`), and per paper part it rests on (`paper`)
the `change` with its `diff`, the `dependency` and the `question`; `build` is its Lean side
against the later release's site, kept apart. Report a reopened finding with its question and
the part it names; an `unchecked` one is not known to be current, never current; a finding is
never moved to another claim. `--save` keeps the map in the workspace, and `workspace show
--json` then gives the same under `revisions` against a build of the later release, without
the manuscripts. On every build of the later revision, `check --json` (`numbering`, `warnings`)
and `compare` then give each reference in the Lean to an earlier paper number its `current`
counterpart, attributed to who kept the map. A published audit carries each kept map on the
claims it concerns, with what it reopens, and each submitted finding's `dependencies`, as the
paper's publication settings allow (`work` of a claim's passport,
[DATA_MODEL.md](DATA_MODEL.md#published-workspace-records-prooflenspublished-work1-written-by-the-export)).

### Reviewing from the terminal

`machinechecked review next|read|lock|show|decide|author|submit|status|export` takes a unit of
the review queue through the protocol in both kinds of project (see
[REVIEWING.md](REVIEWING.md)). In a project with no `machinechecked.toml`:

```sh
export MACHINECHECKED_REVIEWER=llm:MODEL
machinechecked build
machinechecked review next --json            # {"unit": {"id": "link:thm:odd-add", ...}}
machinechecked review read link:thm:odd-add --json    # the paper only
machinechecked review lock link:thm:odd-add reading.md --json    # {"step": "compare", "revealed_by": [], ...}
machinechecked review show link:thm:odd-add --json    # and the Lean
machinechecked review decide link:thm:odd-add faithful comparison.md --coverage full --basis direct --json
machinechecked review author link:thm:odd-add          # what was recorded before
machinechecked review submit link:thm:odd-add none.md --json
machinechecked review export --out machinechecked-reviews/my-reviews.json
```

`decide` records the coverage and its basis with the verdict, both optional
([Coverage with the verdict](REVIEWING.md#coverage-with-the-verdict)). Every verdict needs
`--detail` except `faithful`, `faithful to the correction` and, for a proof step, `holds as
printed`; `review decide --help` lists each verdict with what its detail says, as the review page
asks it. With `broader` on a statement, `--suspect-false FILE` says why you suspect the broader
statement false (the reason or a counterexample): the report records it as
`verdict.suspect_false` and groups the verdict as `suspect`, apart from the matches.

`review read --json` of a statement lists in `review.reveals` the definition units whose Lean
its step 2 will show and whose reading you have not locked. To keep a revealed definition's
review blind, run `review read DEF` and `review lock DEF reading.md` before `review show` of
the statement; locking is enough. `--with` does not do this: it locks one reading for
definitions read from exactly the same passages, and refuses a statement
([A unit that reveals others](REVIEWING.md#one-claim-at-a-time)).

For a definition unit, each passage of `review read --json` has a `role`: `defines` (the
definition's own claim, mapped to it in the inventory) or `uses`, the defining passages first.

`review read UNIT --context --json` gives each passage with the paper around it, as
`surroundings`: its sections, the paragraphs before and after it, its labels' printed numbers,
the statements it cites (with their passages), for a proof step the statement whose proof it
belongs to, and the statements that cite it or use a term it defines (`cited_by`, each with
`why`). It is read from the build's copy of the paper's source and is context, not the pinned
passage: the reading records only the passages ([REVIEWING.md](REVIEWING.md)).

For a proof step, `review read --json` gives `unit.lean_linked` (Lean is linked as establishing
the step) and `unit.route_linked` (a different formal route used instead is recorded), which name
no declaration; `review status --json` gives the same for each proof step left to review
(`steps`). A step with neither is judged on the mathematics alone: lock the reading, then
`review decide` with the argument you checked as the comparison.

**Difficult cases.** Where a verdict is easy to get wrong, the review guide works an example
through ([Difficult cases](REVIEWING.md#difficult-cases)); the review page lists the same at
step 2, and `review decide --help` names them. They are optional, and add no field: put what
you find in the comparison.

- **A definition: the objects it admits.** Compare the objects the paper's definition admits with
  those the Lean admits: a dropped condition (measurability, say) admits more, and a condition
  taken from a later statement (a growth bound a corollary assumes) excludes some. Record the
  coverage of the definition itself, not of the theorems that use it, and say what is missing when
  it is partial.
- **A value outside the intended domain.** Lean gives a function a value everywhere (x / 0 = 0,
  say). That is a representation choice only when you can say why the extra value never matters
  where the paper uses the object; when it can matter, record a mismatch or an open question.
- **A supremum or infimum of an empty or unbounded set.** On ℝ, Lean's supremum of an empty set,
  or of a set not bounded above, is 0, and ⨆ t ∈ s, f t counts 0 for every t outside s, so a bound
  can hold for a reason the paper does not intend. Check the value on the actual ordered type.
- **Hypotheses that must hold together.** One witness meeting every hypothesis at once shows that
  they can hold together; an example for each one separately does not. When the scope of a
  quantifier is ambiguous, a counterexample under one reading is worth recording. The author's
  account of a witness comes with the author's review, after your verdict.
- **A grid in place of continuous time.** A condition stated at grid times can lose what the paper
  requires between them: a martingale condition tested only at grid points says nothing of the
  conditional expectation at an intermediate time. Check whether the paper's object is the
  continuous one.
- **A rate stated over a finite index set.** A bound ∃ C, ∀ j in a finite set, |e j| ≤ C / N j ^
  2 holds for any sequence: C can be the largest of finitely many numbers. A rate claims one
  constant for every j (or as N → ∞); check what the paper's constant is uniform over, and
  record the finite version as narrower or mismatched.
- **Part of an equivalence.** When the paper states an equivalence and the Lean states one
  direction, the coverage is partial: say once what is missing ("the reverse implication remains
  open"), in the verdict's detail or, when the verdict needs none, in the comparison. The maintainer
  is shown it beside the partial coverage, in your words.

With `--json`, `lock`, `decide` and `submit` print one document (`machinechecked/review-step@1`)
saying what was recorded: the unit's `step` now (`compare`, `author`, `submitted`), with
`locked_at` and `revealed_by` (what you had already seen of the unit) after a lock, the `verdict`,
`group` (the report's: `suspect`, with `suspect_false`, for a broader statement you suspect
false), `decided_at` and `correspondence` after a verdict, and the `verdict`, `submitted_at` and
the report's `revealed_by` after the report. For many units, the same steps take `--manifest FILE
--json`: a JSON list of `{"unit", ...the step's fields}`, each text inline or as `NAME_file`,
applied entry by entry with the same refusals, and answered with one document listing each
entry's result, with the same fields (*Many units at once* in [REVIEWING.md](REVIEWING.md)). Each
unit still needs its own `read` before the lock and `author` before the report.

If the author's account changes your judgement, `submit` records it beside your blind verdict,
which stays as recorded: `--judgement-changed why.md`, and `--revised-verdict VERDICT` with
`--revised-detail detail.md` if you would now give another verdict (`judgement_changed`,
`revised_verdict`, `revised_detail` in a manifest). The result's `changed_judgement` holds it.
`review promote` never promotes such a report, and a published audit does not count it: for a
review that counts, take a fresh independent review, or an informed one (`--mode informed`).

Run `compare` on a claim only after its review, or say in the reading that you had: its default
stage shows the Lean and what others recorded. The steps are saved in your workspace
(`review-work/`, below); record an informed `compare` there before reviewing the same claim with
`{"op": "exposure", "what": ["Lean", "prior interpretations"], "claims": ["thm:bound"],
"how": "compare"}`, so the report lists it.

The reader's review page under `machinechecked view` uses the same workspace, so a unit a person
began there is continued from the terminal with the same `--as`, and the other way round.
`--mode informed` reviews in your informed workspace instead: no step is locked, a reading is
kept only when you `lock` one, and the report says `"mode": "informed"` and lists what you had
seen ([Informed investigation](REVIEWING.md#one-claim-at-a-time)). With `--json`, a refused step
prints `{"ok": false, "error": {"kind", "message"}}` and exits 2: `order` (a step before the one it
follows), `unknown-unit`, `stale` (the build changed the unit's Lean since `show`: run `show`
again), `conflict` (the draft changed meanwhile: read it again with `status`), `reported`,
`invalid`, `workspace`, `no-build`, `snapshot` or `paper-source` (below).

`review next` and `review status` take `--order` ([Review order](REVIEWING.md#review-order)):
`priority` (the default), `document` (the paper's order), or `informed`, which also ranks the
units by what the auditors' workspaces in the working directory record and by the main results
they save. `next --json` gives the `order` and the unit's `priority`: its `base` reason in the
queue, the `signals` that move it (each with `kind`, `text` and `claims`; a reopened review or
finding also has the `questions` a new reading answers): `reopened` and `changed` since the last
release; from the workspaces, `reopened finding` (a finding due for review), `out of date` (a
requirement, alignment or counterexample), `open question`, `difference` and `hint`, and `main
result`, with its `use` (`itself`, `proof`, `definition` or `statement`); `proof use` when
another claim's proof uses its Lean. Its `tier` is the strongest signal other than `main result`
and `proof use`, or null. `reason` puts them in words, naming claims and never the Lean.
`next --json` and `status --json` give the `reviewer`: its `id`, `kind`, `same_family_as_author`
and `same_family_rule` (`applies` to a model reviewer declared of the statements' author's family
or of unknown family, whose reports promotion refuses unless the maintainer accepts them
explicitly; `does not apply` otherwise); without `--json`, `next` says it once on standard error
and `status` on a line of its own. `status --json` gives the `open` units in that order and `order`: the order asked (`by`), the
queue's own record (`queue`, with each signal's `state`, `read` or `not available` with `why`)
and, for the informed order, what it read (`informed`: the `workspaces`, and the `main result`
trace). On the toy example, with Theorem 2.5 linked and saved as the paper's main result, and an
open question another auditor recorded on it, `review next --order informed --json` gives
(release, mode and workspace left out):

```json
{"schema": "machinechecked/review-next@1", "order": "informed",
 "unit": {"id": "link:thm:bound", "kind": "link",
          "reason": "An open question is recorded; a saved main result; short statement",
          "priority": {"base": "Short statement",
                       "signals": [{"kind": "open question", "text": "an open question is recorded",
                                    "claims": ["P:thm:bound"]},
                                   {"kind": "main result", "text": "a saved main result",
                                    "claims": ["P:thm:bound"], "use": "itself"}],
                       "tier": "open question"}}}
```

The workspaces' records are prior interpretations. Asking for the `informed` order records in
your workspace that you have seen them, for the claims it drew on (`workspace show`: "had seen:
prior interpretations of P:thm:bound (interpretation-informed review order, …)"). A later
reading of those claims is then not blind, and its report says so.

### Reviewing a project you did not build

An agent reviewer needs the project's review snapshot and no Lean, Lake or TeX
([REVIEWING.md](REVIEWING.md#reviewing-a-project-you-did-not-build)). A project can keep it in
its repository. Its author writes it once, after a build, and commits `review-snapshot/` (or the
directory `[review] snapshot` names); `machinechecked build` keeps it current:

```sh
machinechecked review pack
```

The agent clones the repository and takes the steps from the clone, with no flag:

```sh
export MACHINECHECKED_REVIEWER=llm:REVIEWER
machinechecked review next --json            # {"unit": {"id": "link:thm:odd-add", ...}}
machinechecked review read link:thm:odd-add --json    # the paper only
machinechecked review lock link:thm:odd-add ../reading.md
machinechecked review show link:thm:odd-add --json    # and the Lean
machinechecked review decide link:thm:odd-add faithful ../comparison.md --coverage full --basis direct
machinechecked review author link:thm:odd-add          # what was recorded before
machinechecked review submit link:thm:odd-add ../none.md
machinechecked review export --out ../my-reviews.json
```

With no build in the clone, each step reads the snapshot the project keeps and says so in one
line on standard error; standard output holds only the step's answer. A clone with a build of its
own is reviewed from that build, and the line says so. The work is kept in
`.machinechecked-review/` at the project's root.

An author can also send the snapshot, or attach it to a release:

```sh
machinechecked review pack --out review-snapshot.zip
```

The reviewer then works in a directory of its own, with the snapshot and its texts, and passes
`--snapshot` to every step:

```sh
export MACHINECHECKED_REVIEWER=llm:REVIEWER
machinechecked review next --snapshot review-snapshot.zip --json
machinechecked review read link:thm:odd-add --snapshot review-snapshot.zip --json
machinechecked review lock link:thm:odd-add reading.md --snapshot review-snapshot.zip
machinechecked review show link:thm:odd-add --snapshot review-snapshot.zip --json
machinechecked review decide link:thm:odd-add faithful comparison.md --coverage full --basis direct --snapshot review-snapshot.zip
machinechecked review author link:thm:odd-add --snapshot review-snapshot.zip
machinechecked review submit link:thm:odd-add none.md --snapshot review-snapshot.zip
machinechecked review export --out my-reviews.json --snapshot review-snapshot.zip
```

The steps, their locks and their refusals are those above. The work is kept in
`.machinechecked-review/` of the current directory (`--review-dir DIR` names another), and a zip
is extracted there. Before each step the snapshot, kept or sent, is checked against its
manifest; an incomplete or inconsistent one refuses the step with kind `snapshot`, naming the
file, and nothing is built.
Each report records the snapshot it was reviewed against (`evidence`, with the manifest's
`manifest_sha256` and the release, commit and paper revisions), and the maintainer's `review
promote` checks it against their own release.

A snapshot of a paper whose `publish.source_text` is false holds where each passage is in the
paper's source, not its text
([REVIEWING.md](REVIEWING.md#a-paper-whose-text-may-not-be-redistributed)). The first step reads
the passages from the source: an arXiv download kept in `.machinechecked-review/`, the paper's
folder in a clone of the project, or the copy given with `--paper-source [PAPER=]FILE` (a folder,
or the file arXiv serves). It checks every file and passage against its digest before showing
anything, and says on standard error where the text came from; the documents are then those of
a snapshot with the text. A source that cannot be obtained, or that differs, refuses the step
with kind `paper-source`, and the message says what to give.

### Recording links and findings

```sh
machinechecked link "Theorem 2" Plain.oddSum_eq_sq --coverage full --note-file note.md \
  --as "llm:MODEL" --json
```

checks the claim and the declarations against the last build (no Lean runs) and prints one
JSON document (`machinechecked/link@1`): the resolved `claim` (`id`, `key`, `number`), each
declaration's `build` state (`built`, `unbuilt`, `not loaded`, `external`, or `as shown` with its
`status_code` for a link the claim already has that does not resolve to one declaration), the
links-file entry `before` and `after`, and `written`. The record is written under the claim's
own key, however the claim was named. An unknown or ambiguous claim, or a name the project does
not declare, exits 1 with `ok: false` and `error.candidates`, and writes nothing; a name several
modules declare is given as `MODULE:NAME`, and the module is recorded with the link. `--reject
NAME` and `--clear` take the same checks, and `--dry-run` writes nothing. The reader's Link,
Unlink and Not this buttons go through the same checks and write the same entries.

Evidence, findings and open questions for a claim or a clause go into a workspace
(`machinechecked workspace`, described in [Reviewing](REVIEWING.md#saved-investigations)). The
first two records below are about the whole claim, as the link is; the last three are about one
clause: the requirements "for every n" and its conclusion, and the alignment of the conclusion
with two Lean targets, the conclusion of `Plain.oddSum_eq_sq` and the definition `Plain.oddSum`:

```sh
machinechecked workspace open --mode informed --as llm:MODEL
machinechecked workspace update - --as llm:MODEL <<'JSON'
{"op_id": "req-1", "ops": [
 {"op": "put", "record": {"id": "e-1", "kind": "evidence", "claim": "Theorem 2",
  "ref": {"decl": "Plain.oddSum_eq_sq"}, "role": "supports"}},
 {"op": "put", "record": {"id": "f-1", "kind": "finding", "claim": "Theorem 2",
  "coverage": "full", "evidence": ["e-1"],
  "note": "The recursion states the paper's sum."}},
 {"op": "put", "record": {"id": "r-n", "kind": "requirement", "claim": "Theorem 2",
  "local_id": "r1", "form": "for every", "binds": ["n"], "text": "for every n"}},
 {"op": "put", "record": {"id": "r-sum", "kind": "requirement", "claim": "Theorem 2",
  "local_id": "r1.1", "parent": "r1", "form": "conclusion",
  "text": "the sum of the first n odd numbers is n²"}},
 {"op": "put", "record": {"id": "a-sum", "kind": "alignment", "claim": "Theorem 2",
  "requirements": ["r1.1"], "lean": [{"decl": "Plain.oddSum_eq_sq", "conclusion": true},
                                     {"decl": "Plain.oddSum"}]}}]}
JSON
machinechecked workspace show --json
```

`update` prints the acknowledgement (`changed`, `revisions`, `revision`) or `ok: false` with the
`error` (exit 1); with `--dry-run` it prints the records as they would be saved, each claim
resolved to its id, and saves nothing. An edit of a record changed since its `base_rev` returns `conflicts` with both
versions. Repeat a request with its `op_id` after a lost answer: it changes nothing. A reviewer
with several workspaces in the project (the review protocol's independent one and an informed
one, say) names one with `--id`; `workspace list` gives their ids. `show --json` gives every
record with its `currency` (`current`, `stale` with the `changes`, or `unchecked`) and the
`resume` point. Each finding has its `dependencies`: the parts it rests on, each with its
version (the passage, the requirements and passages of its reading, alignments, cited
declarations with the definitions their statements use, applications, facts, the composition,
the bridge), and `kinds`, the evidence kinds it uses. A submitted finding records them when it is
submitted; it reads `stale` when one changed, naming it, and `unchecked` when one is not known
(`currency.unknown`, each with `why`), never `current`. A cited declaration records each
definition its statement expands at its arguments with that definition's fingerprint; when one
changes, the change carries `expansions` (`{at, name, was, now}`: the expansion's key as cited
and in this build, for `compare --query expansion KEY`). To cite a fact inside a proof, put its `ref` from `compare --query proof-facts`
as `"ref": {"fact": REF}`; a finding resting on it takes basis `reviewed_composition` (it is not
`direct` coverage), and `show` marks it `stale` once that proof changes. Requirements of a claim
(`requirement`), the passages that govern each one
(`fragment`: a region of the paper's source with its role, origin and scope) and their
association with Lean (`alignment`) are records of the same workspace; `show --json` gives each
claim's `reading`, `workspace suggest --claim C --requirement r1 [--apply]` proposes nearby
passages, and `compare C --workspace ID --json` carries the reading in
`interpretations.requirements` (and that workspace's compositions in
`interpretations.compositions`, and its connections in `interpretations.connections`; the read
and compare stages carry none). Evidence that derives a property of one object of the claim's
Lean names it, `"object": {"decl": NAME, "var": N}` (its number in `statement.objects`, or its
name when only one object has it); the record pins the object's binder, and the informed
packet lists a supporting result with that object only (basis `theorem`, and in
`interpretations.derivations`), never with another object of the same name or type. An argument that combines several results is a `composition`
record ([Reviewing](REVIEWING.md#saved-investigations)); a step can cite an application from
`compare --query uses` as `"ref": {"app": {"callee": NAME, "id": APP_ID}}`. How one result's
object is related to another's is evidence `{"connection": {from, to, relation, ...}}`, with its
scope, `conditions` and `support` ([Reviewing](REVIEWING.md#saved-investigations), [data
model](DATA_MODEL.md#workspace-prooflensworkspace1-written-by-the-reader-and-the-command-line));
an identification of a composition cites it as evidence, and an equality that holds only on a
domain, used to identify two objects outright, leaves an open `local to global` obligation. Differences from the
Lean are findings with a `difference` on the affected requirement; one resolved by a checked
bridge names its `theorem`, its `target` and the difference's `conditions` it resolves, Lean
checks it when it is recorded, and it reads as resolved only while Lean checks it. An alignment that names the
paper's `expression` (exactly as a passage governing it writes it: `"expression": "m + 4"`) with
a Lean expression (`conclusion`, `binder` or `at`) gives a computed hint in the reading's
`estimates.hints` when the two differ in quantity (`kind` `offset`, `coefficient`, `power` or
`terms`, with both texts, both normal forms, the variables matched and the definition the Lean
expression stands in), or `not compared` with the reason (a variable no alignment or symbol link
matches, a construct the TeX reader does not read: "unsupported: …"). Variables aligned with Lean
variables also give a `quantifier order` hint when the reading and the Lean statement choose them
in a different order (`∃ C, ∀ n` against `∀ n, ∃ C`, with `dependence: {paper, lean}`), and a
`quantifier` hint when one side produces a variable the other takes as given. A hint is a
pointer, never a finding: dismiss it with a difference that names it, `"hint": {"alignment": ID,
"kind": KIND}`. A counterexample
(`counterexample`: a specialisation, its reduction and violation, its admissibility obligations)
is read against its requirement's quantifiers, and a Lean certificate is evidence
`{"certificate": {theorem, target, certifies}}` that Lean checks when it is recorded. A
workspace started in informed mode records that the Lean was seen; `{"op": "exposure", "what":
"external material"}` records anything else you read.

## A worked investigation

This investigation asks whether the toy paper's Theorem 2.5 is formalised as printed: "There
is a constant $C$, independent of $n$, such that $T_n \le C n^2$ for every natural number $n$."
It runs in zero configuration, as in an ordinary Lean project, on a copy of the toy example's
Lean project with its paper inside (the example's own directory is a full assessment, whose
build holds no content index for `search`). Every command below runs as shown; `MODEL` stands
for your model's name.

```sh
cp -r examples/toy-paper/lean toy && mkdir toy/paper && cp examples/toy-paper/paper/toy.tex toy/paper/
cd toy && lake build Toy ToyAudit
export MACHINECHECKED_REVIEWER=llm:MODEL
machinechecked check --json > check.json
machinechecked build
```

**1. Read the claim and record its requirements.** `machinechecked compare "Theorem 2.5"
--stage read --json` gives the passage alone. The claim asks for one constant chosen before
every `n`. Record that reading, each requirement with the lines of the build's copy of the
source (`.machinechecked/sources/P/toy.tex`) it comes from:

```sh
machinechecked workspace open --mode informed
machinechecked workspace update - <<'JSON'
{"op_id": "t25-reading", "ops": [
 {"op": "put", "record": {"kind": "requirement", "claim": "Theorem 2.5", "local_id": "c",
  "form": "there is", "binds": ["C"], "independent_of": ["n"],
  "text": "a constant C, independent of n"}},
 {"op": "put", "record": {"kind": "requirement", "claim": "Theorem 2.5", "local_id": "c.1",
  "parent": "c", "form": "for every", "binds": ["n"], "domain": "n ≥ 0",
  "text": "for every natural number n"}},
 {"op": "put", "record": {"kind": "requirement", "claim": "Theorem 2.5", "local_id": "c.1.1",
  "parent": "c.1", "form": "conclusion", "text": "T_n ≤ C n²"}},
 {"op": "put", "record": {"kind": "fragment", "claim": "Theorem 2.5", "requirement": "c",
  "role": "constant dependence", "region": {"file": "toy.tex", "start_line": 66}}},
 {"op": "put", "record": {"kind": "fragment", "claim": "Theorem 2.5", "requirement": "c.1",
  "role": "quantifier domain", "region": {"file": "toy.tex", "start_line": 66}}},
 {"op": "put", "record": {"kind": "fragment", "claim": "Theorem 2.5", "requirement": "c.1.1",
  "role": "statement", "passage": {"claim": "Theorem 2.5"}}}]}
JSON
machinechecked workspace show --claim "Theorem 2.5"
```

`show` prints the reading, including `witness C: the claim produces it; chosen before n;
independent of n`.

**2. Find the Lean by its mathematics.**

```sh
machinechecked compare --query search "Theorem 2.5" --limit 3
machinechecked compare --query search 'triangle n ≤ C * n ^ 2' --limit 3
```

The claim's own search returns `ToyAudit.bound_range_corrected_holds`,
`Toy.Acceptance.thm_bound` and `ToyAudit.bound_range_at_one_false`, each with the terms it
shares. The expression search ranks `Toy.Acceptance.thm_triangle` first and reaches
`Toy.Acceptance.thm_bound` through it: "its proof uses Toy.Acceptance.thm_triangle, a close
match". The paper numbers in the Lean are leads. In `check.json`, Theorem 2.5's first
suggestion is `ToyAudit.bound_range_corrected_holds`, with a `number` reason from a module
docstring that cites Theorem 2.5 for a step of its proof; and `warnings` says that the
docstring of `Toy.PaperSpec.thm_bound` cites "Theorem 2.4", where the paper's 2.4 is Remark 2.4
(`numbering` gives that reference `status: other-kind`).

**3. Inspect the statement and its definitions.**

```sh
machinechecked compare "Theorem 2.5" --json > packet.json
machinechecked compare --query definition Toy.triangle
machinechecked compare --query dependencies Toy.Acceptance.thm_bound --json > deps.json
```

`lean.candidates` in `packet.json` gives both suggestions with their complete statements.
`ToyAudit.bound_range_corrected_holds` states `∀ (n k : Nat), 1 ≤ k → n ≤ k * n ^ 2`, a bound
on `n` for each `k`, with no triangular number. `Toy.Acceptance.thm_bound` states `∃ (C : Nat),
∀ (n : Nat), Toy.triangle n ≤ C * (n * n)`: `C` is chosen before `n`, as the paper
requires. `Toy.triangle` is a recursion (`T_0 = 0`, `T_(n+1) = T_n +
(n + 1)`, in `Toy.triangle._f`), the paper's sum in another representation. `deps.json` lists
`Toy.Acceptance.thm_triangle` among the proof's dependencies. With the user's agreement, record
the link and build again, so that a requirement can name a part of the linked statement:

```sh
machinechecked link "Theorem 2.5" Toy.Acceptance.thm_bound --as llm:MODEL --json
machinechecked build
```

**4. Follow the objects through the proof.**

```sh
machinechecked compare --query uses Toy.Acceptance.thm_triangle
machinechecked compare --query proof-facts Toy.Acceptance.thm_bound --match "n ≤ n * n"
machinechecked workspace main "Theorem 2.5"
machinechecked compare --query impact Toy.triangle
```

`uses` finds one application, `app:Toy.Acceptance.thm_bound:0`: `parameter n : Nat := n (the
variable n introduced in the proof)`, giving `2 * Toy.triangle n = n * (n + 1)`. It prints the
reference a workspace cites: `{"app": {"callee": "Toy.Acceptance.thm_triangle", "id":
"app:Toy.Acceptance.thm_bound:0"}}`. `proof-facts` ranks first `f2`, `hn : n ≤ n * n` at
`Toy/Acceptance.lean:44, at /1/1/2`, in the case `n : Nat`, each fact "established inside this
proof under its context", and prints its reference: `{"fact": {"decl":
"Toy.Acceptance.thm_bound", "at": "/1/1/2"}}`. `--json` gives both answers in full.
`workspace main` saves Theorem 2.5 as the paper's main result, under your name and with the
build's release and project commit. `impact` traces from that selection ("Main results (saved in
workspace ws-… by llm:MODEL …)"): `Toy.Acceptance.thm_bound` is "used by its proof, directly;
also in its statement" (through `Toy.PaperSpec.thm_bound`), with `8 applications in
Toy.Acceptance.thm_bound, with the same result: app:Toy.Acceptance.thm_bound:0 to
app:Toy.Acceptance.thm_bound:7`, and Theorem 2.5 is the one claim whose Lean uses
`Toy.triangle`. Without a saved selection, `impact` traces the declarations linked to the
paper's theorems, as a suggestion.

**5. Assemble the evidence.** Cite the application and the fact, and combine them. The
composition's bridge asks Lean to check that `Toy.Acceptance.thm_bound` proves
`Toy.PaperSpec.thm_bound` exactly; that this target says what the paper says remains your
reading, and its review is separate.

```sh
machinechecked workspace update - <<'JSON'
{"op_id": "t25-evidence", "ops": [
 {"op": "put", "record": {"kind": "alignment", "claim": "Theorem 2.5", "requirements": ["c.1.1"],
  "lean": [{"decl": "Toy.Acceptance.thm_bound", "conclusion": true}]}},
 {"op": "put", "record": {"id": "e-gauss", "kind": "evidence", "claim": "Theorem 2.5",
  "role": "supports", "ref": {"app": {"callee": "Toy.Acceptance.thm_triangle",
                                      "id": "app:Toy.Acceptance.thm_bound:0"}}}},
 {"op": "put", "record": {"id": "e-square", "kind": "evidence", "claim": "Theorem 2.5",
  "role": "supports", "ref": {"fact": {"decl": "Toy.Acceptance.thm_bound", "at": "/1/1/2"}}}},
 {"op": "put", "record": {"id": "c-bound", "kind": "composition", "claim": "Theorem 2.5",
  "coverage": "full", "steps": [
   {"id": "s1", "establishes": "2 T_n = n(n + 1) for the n the proof fixes",
    "uses": ["e-gauss"], "substitutions": [{"variable": "n", "value": "n", "in": "e-gauss"}]},
   {"id": "s2", "establishes": "n ≤ n²", "uses": ["e-square"]},
   {"id": "s3", "establishes": "T_n ≤ 1 · n² for every n", "after": ["s1", "s2"],
    "requirements": ["c"], "inference": "2 T_n = n² + n ≤ 2 n²"}],
  "identifications": [{"left": {"step": "s1", "object": "n"},
                       "right": {"step": "s2", "object": "n"},
                       "how": "evidence", "evidence": ["e-gauss", "e-square"]}],
  "obligations": [{"id": "o1", "kind": "constant dependence", "text": "C = 1 is chosen before n",
                   "state": "discharged", "by": {"steps": ["s3"]}}],
  "bridge": {"theorem": "Toy.Acceptance.thm_bound", "target": "Toy.PaperSpec.thm_bound"}}},
 {"op": "put", "record": {"id": "f-bound", "kind": "finding", "claim": "Theorem 2.5",
  "coverage": "full", "basis": "checked_bridge", "composition": "c-bound",
  "note": "Gauss's identity at the proof's n and n ≤ n² give C = 1, chosen before n."}}]}
JSON
machinechecked compare --query composition "Theorem 2.5"
```

The application and the fact are cited as `uses` and `proof-facts` print them; the fact's `at` is
its position in the proof term, and the workspace keeps the fact's hashes and type with it. The composition reads `every clause, through
a checked bridge`.

**6. Compare the estimate and the printed proof.** The Lean writes `C * (n * n)` for `C n²`, a
difference of notation only. The proof's Equation (3), "for every natural number $k \ge 0$, $n
\le k n^2$", is a claim of its own: it fails at `k = 0`, `n = 1`, and the Lean proof uses
`n ≤ n * n` instead. `ToyAudit` holds a Lean certificate of the failure. Record the formal
route the Lean takes, then the difference, the step's reading, the counterexample and the
verdict:

```sh
machinechecked compare "Equation (3)"
machinechecked link "Equation (3)" Toy.Acceptance.thm_bound --route --as llm:MODEL
machinechecked build
machinechecked compare "Equation (3)" --json > step.json
machinechecked workspace update - <<'JSON'
{"op_id": "eq3", "ops": [
 {"op": "put", "record": {"id": "f-power", "kind": "finding", "claim": "Theorem 2.5",
  "requirement": "c.1.1", "note": "Lean writes n² as n * n.",
  "difference": {"feature": "power", "paper": "C n^2", "lean": "C * (n * n)",
                 "outcome": "no difference", "why": "n * n is n² in ℕ"}}},
 {"op": "put", "record": {"kind": "requirement", "claim": "Equation (3)", "local_id": "n",
  "form": "for every", "binds": ["n"], "domain": "n ≥ 0", "text": "the n the proof fixes"}},
 {"op": "put", "record": {"kind": "fragment", "claim": "Equation (3)", "requirement": "n",
  "role": "earlier choice", "region": {"file": "toy.tex", "start_line": 71}}},
 {"op": "put", "record": {"kind": "requirement", "claim": "Equation (3)", "local_id": "n.k",
  "parent": "n", "form": "for every", "binds": ["k"], "domain": "k ≥ 0",
  "text": "for every natural number k ≥ 0"}},
 {"op": "put", "record": {"kind": "fragment", "claim": "Equation (3)", "requirement": "n.k",
  "role": "quantifier domain", "region": {"file": "toy.tex", "start_line": 75}}},
 {"op": "put", "record": {"kind": "requirement", "claim": "Equation (3)", "local_id": "n.k.1",
  "parent": "n.k", "form": "conclusion", "text": "n ≤ k n²"}},
 {"op": "put", "record": {"kind": "fragment", "claim": "Equation (3)", "requirement": "n.k.1",
  "role": "statement", "passage": {"claim": "Equation (3)"}}},
 {"op": "put", "record": {"id": "e-refutes", "kind": "evidence", "claim": "Equation (3)",
  "role": "supports", "ref": {"certificate": {"theorem": "ToyAudit.bound_range_at_one_false",
                                              "target": "ToyAudit.bound_range_at_one",
                                              "certifies": "refutes"}}}},
 {"op": "put", "record": {"id": "x-zero", "kind": "counterexample", "claim": "Equation (3)",
  "requirement": "n.k.1", "specialisation": {"assign": {"n": 1, "k": 0}},
  "reduced": "1 ≤ k · 1²", "violation": "at k = 0 it reads 1 ≤ 0", "evidence": ["e-refutes"],
  "admissibility": [{"obligation": "the proof may fix n = 1", "state": "verified",
                     "method": "read from the proof"},
                    {"obligation": "k = 0 satisfies k ≥ 0", "state": "verified",
                     "method": "arithmetic"}]}},
 {"op": "put", "record": {"id": "f-step", "kind": "finding", "claim": "Equation (3)",
  "requirement": "n.k.1", "verdict": "false as printed", "counterexamples": ["x-zero"],
  "note": "It fails at k = 0, n = 1; the proof uses only k = 1, and the Lean proof uses n ≤ n * n."}}]}
JSON
machinechecked workspace show --claim "Equation (3)"
```

The first `compare` shows the step with the proof around it. In `step.json`,
`Toy.Acceptance.thm_bound` has the role `formal route used instead`: it does not state the
step. `show` reads the step as `for every n (n ≥ 0); for every k (k ≥ 0): n ≤ k n²` and the
counterexample as `an admissible counterexample to this reading`, with the certificate's scope:
it certifies `ToyAudit.bound_range_at_one` only, not the reading. Run before that fragment is
recorded, `machinechecked workspace suggest --claim "Equation (3)" --requirement n.k` proposes
the same line 75, the sentence before the display, as the quantifier's domain; `--apply` saves
it as a proposal, and a `put` of it with `"state": "accepted"` accepts it.

**7. Record what is open, and hand the work on.**

```sh
machinechecked workspace update - <<'JSON'
{"op_id": "t25-question", "ops": [
 {"op": "put", "record": {"id": "q-domain", "kind": "question", "claim": "Theorem 2.5",
  "requirement": "c", "text": "Lean takes C : Nat; the paper does not say where C lives. Is a real constant intended?"}},
 {"op": "submit", "id": "f-bound", "base_rev": 1},
 {"op": "submit", "id": "f-power", "base_rev": 1},
 {"op": "submit", "id": "f-step", "base_rev": 1},
 {"op": "resume", "state": {"claim": "Theorem 2.5", "question": "q-domain"}}]}
JSON
machinechecked workspace export --out ../t25-work.json
machinechecked build --site ../site
```

Another agent, in its own copy of the project, runs `machinechecked workspace import
../t25-work.json --as llm:OTHER` and `machinechecked workspace show --id ws-… --json`: `resume`
names the claim and the open question, and each record's `currency` is `current` while the
paper and the Lean are those it was recorded against. It continues with `workspace update --id
ws-…`, under its own name. To share only chosen findings with collaborators through the
repository, `workspace share --claim CLAIM` writes them into `machinechecked-work/` to commit,
and a collaborator's `workspace continue FILE` takes them into an informed workspace
([REVIEWING.md](REVIEWING.md#saved-investigations)). There, `machinechecked review next --order informed --json` gives
`link:thm:bound` first, for its open question, and says it is the saved main result
([Reviewing from the terminal](#reviewing-from-the-terminal)), and records that this reviewer
has seen the workspace's interpretations. `../site/data/work/` holds the submitted findings, the composition
and the reading; the reader shows them on the claim under **Auditors' readings**, attributed to
`llm:MODEL`, informed investigation, and in the comparison each finding that names a requirement
under the rows its alignments name (`f-power` under the conclusion of `Toy.Acceptance.thm_bound`;
`f-bound` on the whole claim). Theorem 2.5 reads `linked: Lean proof checked`: a
finding changes no status. An independent review of the claim goes through `machinechecked
review`, whose report lists this workspace's exposure in `reading.revealed_by`.

**8. Resume after a change.** Change the claim in `paper/toy.tex` to "for every positive
natural number $n$" and run `machinechecked build`. `workspace show` marks the three
requirements, whose passages changed, `stale`, and with them the findings and the composition;
the bridge reads "out of date: the paper's passage is not the version the auditor read", so
`f-bound` reads as `reviewed_composition` again. The evidence in the Lean stays `current`.
Read the new text, then put each record again with its `base_rev` and `"repin": true` (here
`c.1` with `"domain": "n ≥ 1"` and its new text, and the three fragments as they were; `show
--json` gives their ids and revisions). A
composition that a submitted finding rests on is not edited: record a new one, which Lean
checks again with its bridge, and supersede the finding:

```json
{"op": "supersede", "id": "f-bound", "base_rev": 2,
 "reason": "the passage now says positive n; the argument covers every n",
 "record": {"id": "f-bound-2", "coverage": "full", "basis": "checked_bridge",
            "composition": "c-bound-2",
            "note": "The argument gives C = 1 for every n, positive or not."}}
```

Both findings remain, and `show` lists `f-bound-2` as current. `f-power`, submitted against the
earlier reading, stays `stale`: a submitted finding keeps the versions it was submitted with, and
its `changes` name the requirements and passages re-pinned since. Supersede it the same way once
you have read its difference against the new text. In a full assessment,
`machinechecked changes --workspace ID` lists the stale evidence, findings, questions,
counterexamples and compositions beside the reviews the new release reopened.

## A note for your project's AGENTS.md or CLAUDE.md

```md
## Paper and formalisation

This project formalises `paper/main.tex`. To see which claims are linked to Lean and what Lean
establishes about them, run `machinechecked check --json` after `lake build`
(install: `pip install machinechecked`, or run it with `uvx machinechecked`).
Links are in `machinechecked.links.json` and `\lean{}` tags. Report proof results for the
formal statement, and correspondence reviews with their recorded provenance.
```
