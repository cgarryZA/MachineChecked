# Development

MachineChecked has a Python engine and a static Svelte reader. The reader is compiled and shipped inside the Python package; ordinary users do not need Node.

## Work locally

```sh
pip install -e '.[test]'
pytest -q
pytest -q --shard 2/4                    # the second of CI's four shards of the suite
(cd web && npm ci && npm run build)
(cd web && node tests/reader.test.mjs)   # the built reader in a browser, laptop and phone widths (needs the engine installed)
```

The built reader is committed under `engine/python/prooflens/web/` by CI: after each push to main, the `reader-bundle` job builds it from `web/src/` and commits it when it differs, so main and every release carry a reader that matches its sources. Pull requests leave it as main has it (CI fails one that changes it), so two pull requests that both change `web/src/` never conflict on the build. Every CI job that uses the reader builds it from the pull request's sources first, and the release workflow builds it before the package. To test a change to `web/src/` locally, rebuild it as above, then restore it before committing: `git checkout HEAD -- engine/python/prooflens/web && git clean -fdq engine/python/prooflens/web`.

The browser tests read the data the engine writes for the synthetic project `tests/fixtures/structure` from a committed copy, `web/tests/fixtures/structure/data`. `python3 web/tests/fixtures/make_structure.py` makes it again (it needs elan and a TeX distribution with latexmk); run it after changing the fixture or what the engine writes for it, and commit the result. `tests/simple/test_structure.py` fails while the copy differs from what the script makes, apart from the time of the build and what the TeX build decides: the PDF's bytes and hash, the coordinates of the anchors, and the release and evidence ids made from them. An anchor's page and line, and everything Lean and the engine write, are compared exactly. On Windows under Git Bash, put a native perl (Strawberry perl) before Git's `/usr/bin` on `PATH`: MiKTeX's `latexmk` runs the first perl it finds, and Git's MSYS perl rewrites the backslashes and braces of the LaTeX code the engine passes it.

CI runs the suite in four shards on parallel runners, and its `test` check passes when every shard does. The three audit-workflow checks, which run the reusable audit workflow on the plain example, run on every push to main and on a pull request only when it changes the workflows, `pyproject.toml`, the export or published-site code (`export.py`, `published.py`, `bundle.py`, `paper.py`) or `examples/plain-paper/`; other pull requests leave them to main. `tests/shards.py` deals out whole test files, longest first, by their times in `tests/durations.json`; each collected test is in exactly one shard, and a file the times do not list counts at the mean time per test. When the shards' times drift apart, download the times of one or more CI runs (`gh run download RUN_ID -p 'test-times-*' -D run-a`) and run `python tests/shards.py run-*/test-times-*/test-times.json` to rewrite `tests/durations.json`. Runners differ in speed by a third or more, so a shard's time varies with its runner; two runs let the script fit each file's time on a runner of average speed.

To exercise the zero-configuration flow, use `examples/plain-paper/`. For the locked-specification flow, use `examples/toy-paper/`. These are synthetic; public tests and examples must never include private manuscript or Lean content.

The agent guides' commands are tested: `tests/simple/test_agent_guide.py` runs each command of the `sh` blocks of `docs/AGENTS.md` and `skills/machinechecked/SKILL.md`, and each one the worked investigation names, on copies of the examples, and checks its exit code and the output the guide quotes. A command added to either guide is run there or listed as illustrative, with the reason.

## Code map

| Location | Responsibility |
|---|---|
| `engine/python/prooflens/simple.py` | Find a paper, scan ordinary Lean projects and manage links |
| `engine/python/prooflens/tex.py` | Compile LaTeX and extract claim positions |
| `engine/python/prooflens/pdfclaims.py` | Find numbered statements in a PDF by their bold headings, or, in a PDF with none, by a kind and number starting a paragraph |
| `engine/python/prooflens/formalization.py` | Read a project's `formalization.yaml` |
| `engine/python/prooflens/paper.py` | A paper page's data (the site's paper pages), in the reader's standard format |
| `engine/python/prooflens/data/ProofLensProbe.lean` | Elaborated Lean declarations and dependency data |
| `engine/python/prooflens/deps.py` | `inspect`: a declaration's statement and proof dependencies |
| `engine/python/prooflens/folding.py` | The declarations someone wrote, from the constants Lean holds: compiler-generated constants folded into the declarations they belong to (the map and `inspect`) |
| `engine/python/prooflens/atlas_ref.py`, `data/atlas_ref/` | The reference map tool (`AtlasProbe.lean`, `atlas.py`, `viewer.html`, `poster.cjs` of `cgarryZA/LevyStochCalc`), copied unchanged at the commit `PIN.json` names with each file's size and SHA-256, and how a build runs it (below) |
| `engine/python/prooflens/atlas.py` | The atlas document, derived from the reference tool's data; `inspect --all` |
| `engine/python/prooflens/uses.py` | `inspect --used-by` and `compare --query uses`: reverse references and applications with the source of each premise |
| `engine/python/prooflens/facts.py` | The facts store: extracted Lean facts kept between builds, `inspect` and `check` |
| `engine/python/prooflens/proof_facts.py` | `compare --query proof-facts`: the typed facts inside one proof (the probe's `proof-facts` request), kept in the facts store |
| `engine/python/prooflens/assess.py` | Full-assessment states and findings |
| `engine/python/prooflens/review_queue.py` | Review units and queue ordering |
| `engine/python/prooflens/promote.py` | Maintainer-controlled review promotion |
| `engine/python/prooflens/manifest.py` | Data for the static reader |
| `engine/python/prooflens/bundle.py` | Portable HTML |
| `engine/python/prooflens/mapimage.py` | `image`: the reference map tool's `poster.cjs` run on the last build's map page, served on `127.0.0.1` (Node and Playwright) |
| `engine/python/prooflens/export.py` | Explicitly approved public exports |
| `web/src/` | Browser reader |
| `web/src/components/Map*.svelte`, `web/src/lib/map/` | The Map view: the reference map tool's page framed in a sandbox (`allow-scripts allow-popups allow-popups-to-escape-sandbox`, never `allow-same-origin`), after the atlas document is checked to be the audit's (`mapMismatch`), and the table and card read from the atlas model. A chunk of its own with its styles, fetched when the view opens (`lib/mapload.js`). A one-file bundle carries every chunk as text and runs the reader's own script from a Blob URL, so that the chunk imports the same modules, and carries the map page as text, framed with `srcdoc` (`bundle.py`). The first load holds none of the view; what the map leaves there (its loader and the review gate, about 2,500 bytes) is held to `MAP_FIRST_LOAD`, 3,500 bytes of code, and the build fails otherwise (`web/vite.config.js`) |
| `.github/actions/browser/` | CI's Chromium: the browser of the pinned Playwright version and the system packages it needs, with bounded, retried downloads kept in caches |
| `.github/workflows/pages.yml` | Publishes the toy audit CI built (its data only) for machinechecked.org's demo; the site itself is the `cgarryZA/machinechecked.org` repository |
| `.github/workflows/paper-a.yml` | The status regression on the public Paper A (below) |

## The reference map tool

The map is the reference map tool's, byte for byte: its four files are in
`engine/python/prooflens/data/atlas_ref/`, with the reference's commit and each file's size and
SHA-256 in `PIN.json`. They are never edited here, not even their white space: a change the map
needs is made in the reference (`tools/atlas/` of `cgarryZA/LevyStochCalc`) and arrives with the
next pin. `python3 scripts/vendor_atlas.py COMMIT` is the only way they change: it fetches the
four files at that commit and writes them and `PIN.json`. `tests/contracts/test_atlas_reference.py`
fails when a file's hash is not the recorded one, and checks that a build writes the tool's page
byte for byte as `atlas.py` writes it by hand.

## How a full assessment flows

```
acquire (credentials, no execution) -> extract and verify (sandboxed, no credentials)
    -> evidence store (content-addressed, append-only)
    -> release policy (allowlist, redaction, provenance)
    -> presentation manifest (chunked per claim) -> web reader / bundle / export
```

- **Hashes.** A legacy 128-bit structural hash is kept (`legacy_hash`) so that existing review markers keep matching; a versioned SHA-256 fingerprint (`pl-fp-v1`) of a canonical serialisation is computed beside it. Both detect structural change; neither shows that two expressions are mathematically equivalent.
- **Findings come in three tiers.** A `violation` is a mechanical contradiction and can fail CI; a `warning` is a heuristic and can be dismissed with a rationale bound to a fingerprint; an `obligation` needs a reviewer's judgement.
- **Lean sessions.** Both modes run the probe through `probe.lean_session`, one Lean session per library (`probe.by_library`; a library's modules are those its `roots` and `globs` name, `layout.libraries`, read from `lakefile.toml` or the literal names of a `lakefile.lean`, and those under its own name when it gives neither; a library whose roots are computed is named in a note, `tests/simple/test_library_roots.py`): two libraries may declare the same name, and Lean can load both and silently keep one. A name two sessions find as different declarations is reported ambiguous, an error, never a choice. Modules of one library are one session, importing them in the order configured. Each request, and each declaration of a closure or the index, has its own heartbeat budget; a request that fails, even by exhausting it or the recursion depth, emits its own `probe-error` record and the session goes on (`tests/simple/test_probe_budget.py`, on Lean 4.24 and 4.32). The probe flushes its output, ends with a `done` record giving the number of bytes before it, and exits with an error when a write fails. `lean_session` reads the output only when it ends with that record and the count matches; otherwise, or when a line does not decode, it raises `ProbeError` naming the file, the line and the free space of its file system (before and after the session). A full disk counts as a resource failure, never as an error in a module. With `MACHINECHECKED_KEEP_PROBE` set, the partial output is moved to the work directory (`tests/contracts/test_probe_output.py`, on Lean 4.24 and 4.32). In the zero-configuration view a library whose session fails is split in halves, and the message says why the session failed (its first error, as `simple.loading_error` gives it).
- **Extracted Lean facts** (`prooflens.facts`, used by `simple.LeanFacts` and `deps.inspect`): zero configuration stores what the probe extracts in `.machinechecked/build/facts/`: each built module's index (with the names in its docstrings that its environment does not know; when the view is built, a name the indexed modules hold is left out, as their index declares it or their `refs` records list it (every constant, those Lean generates included), since a module re-indexed alone sees only what it imports; a name that remains is looked for among the constants of the modules of a library left out of the paper's index whose sources could hold it, by the scope rule below, indexed for that question alone (`tests/simple/test_scope.py`)), each linked or suggested declaration's record (per declaration and module, with the records of its closure stored once by content), each checked bridge's `accept` answer (with the environment of the bridge theorem's module and the target's), each `inspect` answer, and the modules that could not be loaded (with the start and the end of what the session printed, and, for a module loaded on its own after its library's session failed, that library and its number of modules: a link's `status_detail`, the build's note, `uses`, `inspect`, proof facts and certificate checks give the first lines, `simple.loading_error`). Each entry records the environment it came from: the digest of every module of the project or a path dependency in it (its source and the size and time of its compiled files), found through the import graph the probe's `modules` request reports, together with the probe, the MachineChecked version, the libraries, the toolchain, the lakefiles and the Lake manifests. An entry is reused only while all of these are unchanged, so an edit outside Lean starts no Lean session and an edit to a module reopens only what its importers extracted; modules of other packages are pinned by the manifest and toolchain. A session that does not finish, or a request that fails, stores nothing. A module that fails to load is stored as failed only when Lean reports an error in it (it does not import or elaborate); out of memory, a time limit, a heartbeat budget, a killed process or an unfinished session is stored only as an attempt, so the next build loads the module again and its progress line says that the earlier attempt failed (`probe.failure_is_deterministic`). Writes are atomic and extraction holds the store's lock, so concurrent identical requests make one extraction. Progress lines say what is reused and why anything is extracted. Deleting the folder costs only time (`tests/simple/test_facts.py`).
- **A refresh** (`build --refresh`, `LeanFacts(refresh=True)`) uses a stored entry only if the same build wrote it, so every fact the build reads (each indexed module's index, each linked or suggested declaration's record, each bridge's answer, each recorded load failure) is extracted again and replaces the stored one; entries it does not read stay. A refresh and a build that reuses the stored facts give the same view (`tests/simple/test_facts.py`). In a full assessment, `--refresh` discards the stored module indexes and load failures before the build.
- **Index scope** (`simple.index_scope`): a paper's build indexes every built module except those of a library whose namespace formalization.yaml maps only to other papers (`formalization.foreign_roots`). A module of such a library is indexed all the same whenever it could hold a linked name, so that a name two libraries declare is found in both and a link never reads checked where indexing every library would make it ambiguous. Including a module costs only time; leaving out one that holds the name could round a status up. A module could hold a linked name when the file names it as a linked declaration's module; when its source contains, as a whole word and in any case, one of the name's words (`simple.name_words`: each component of the name, which is the last component of the name and of each of its prefixes, and each beginning of one at an underscore, with and without trailing primes); when its source uses an attribute that translates names (`to_additive`, `to_dual`); or when its source cannot be read. The words cover the names Lean generates, which extend a name some source declares or a namespace it enters: projections, constructors, recursors, equation lemmas and auxiliary definitions, and the names `simps`, `mk_iff` or `irreducible_def` append to. Every module is indexed, as before libraries were left out, when a linked name has a component starting with `inst` (Lean names instances itself, `deriving` included, and their fields, `instReprFoo.repr`), when it is written in `«»`, or when a source of the project defines commands, builds declarations in a quotation or runs code that adds them (`: command`, `` `(def … ``, `run_cmd`, `CommandElabM`, `addDecl`, `initialize`, …). Not detected: a command of a dependency other than these attributes that names its declarations with words its call does not contain. A linked name no module in scope holds is still looked for in the modules left out, and its answer is stored per session like any other. The index holds theorems, definitions, inductive types, opaque constants and axioms; the reverse references read in the same sessions (`refs` records) list every constant of each module, instances, constructors, recursors, equation lemmas and projections included. A linked name is checked in every module in scope whose index or `refs` records hold it, so a hand-written name that another library has only as a generated constant reads ambiguous and names both modules, with or without a scope (`tests/simple/test_generated_names.py`). A name the index sessions of a build answered is taken from them only when they loaded every module that holds it; otherwise those modules are loaded for it. The scope is read from sources alone; the view records it (`index_scope`, also in the site's `index.json`), and its note names the libraries left out. `compare --query search --all-libraries` searches the index of every built module (`simple.project_index`), indexing what the store does not hold; `inspect` never depended on the index (`tests/simple/test_scope.py`).
- **Kernel checking.** Comparator is the high-assurance replay; a build-cache hit or a text log is not a replay record.
- **Build cache** (`prooflens.cache`, `machinechecked cache`; `scripts/lean_cache.py` keeps the old script's arguments): a restore into another checkout rebuilds no module, a one-file change rebuilds only what it affects, archives over 2 GiB are split, corrupt, mismatched or incomplete archives are refused, a restore without the disk space for it is refused before it downloads, a restore that fails part way leaves the build untouched, and an archive in the older layout restores into a folder whose name differs in case and writes nothing beside it (`tests/simple/test_cache.py`). The reusable workflow `.github/workflows/audit.yml` is run by CI on the plain example.

## Seeded failures

Each failure a full assessment must catch has a test, mostly in `tests/mutations/`.

| Seeded failure | Required response | Test |
|---|---|---|
| `sorry` in a transitive dependency | violation; claim malformed | `test_sorry_in_a_transitive_dependency` |
| Acceptance theorem with an extra hypothesis | exact-type violation | `test_proof_with_an_extra_hypothesis` |
| Definition changed after review | fingerprint changes; review stale; claim not accepted | `test_changed_definition_reopens_its_review` |
| `∃ C, ∀ n` reversed to `∀ n, ∃ C` | quantifier order recorded and shown; review reopened | `test_quantifier_reversal`, `test_a_reviewed_statement_that_changes_reopens_its_review` |
| Zero witness for a nondegenerate regime | witness passes; regime obligation stays open | `test_regime_without_a_nondegenerate_witness` |
| Hypothesis hidden in an instance (`[Fact (1 < p)]`, `[NeZero 0]`) beside standard instances | witness obligation naming that binder; instance-only propositions get a low-signal warning | `test_a_premise_or_an_unlisted_class_keeps_the_obligation_and_names_its_binder` |
| Macro-generated numbered theorem not in the inventory | inventory-gap violation | `test_macro_generated_theorem_missing_from_the_inventory` |
| Manuscript claim edited | source-changed violation | `test_changed_manuscript_claim` |
| Claim pinned at its label line, or mid-sentence | `source-region` warning naming the paragraph; no status changes; a line of definitions or a single command ends the paragraph | `test_label_lines_partial_sentences_and_section_crossings`, `test_advice_is_a_dismissible_warning_that_changes_no_status`, `test_definition_and_command_lines_end_sentences` |
| Author review declared human | still author-reviewed | `test_author_review_declared_human_is_still_not_independent` |
| Justified totalised operation | warning dismissed; dismissal lapses when the statement changes | `test_dismissal_lapses_when_the_statement_changes` |
| Two suprema in one statement, one dismissed; one's type changed; both moved | two warnings, the other stays open; only the changed one's dismissal lapses; both dismissals follow; a dismissal of the old form dismisses both until the statement changes | `test_each_supremum_is_judged_by_its_type` (`each_occurrence_has_its_own_finding`) |
| A real supremum with or without its bound, a bound for another family, `Integrable f μ` beside `∫ g ∂μ` and `∫ f ∂ν`, finiteness almost everywhere | established and the warning resolved; unresolved, never refuted; only `∫ f ∂μ` established; unresolved | `test_each_supremum_is_judged_by_its_type` (`side_conditions`) |
| Review text citing a lemma or file that does not exist | warning with file and line (violation with `review_citations_strict`); no status changes | `test_a_dangling_citation_is_a_warning_or_in_strict_mode_a_violation` |
| One missing name cited in a retired reading and in a current one; one block dismissed; a further citation in that block; a dismissal without `at` | a warning per block, the other stays open; the dismissal lapses and reads as stale; it covers the first block only and the others read as stale | `test_a_dismissal_covers_the_block_it_names_and_no_other`, `test_a_dismissal_lapses_when_its_block_cites_the_token_again`, `test_a_dismissal_written_before_blocks_covers_the_first_block_only` |
| A proposition, proof, witness or definition the probe cannot find (its module not in `modules`) | violation naming the declaration, and the module that declares it when the source shows one; clause open; no statement shown or queued; `check --fix-modules` adds a module only when it is the one unlisted module declaring the name, keeps the rest of the file, and checks again | `test_a_module_left_out_of_modules`, `test_a_proposition_in_a_module_the_probe_does_not_load`, `test_check_fix_modules_lists_the_modules_a_clause_needs`, `tests/contracts/test_fix_modules.py` |
| Specification layer imports acceptance layer | layering violation | `test_specification_layer_importing_the_acceptance_layer` |
| Private source or PDF in an export | export blocked | `test_export_with_a_leak_is_blocked`, `test_unapproved_pdf_is_blocked` |
| A lemma no claim names, with a docstring and statement only the map prints, exported with `lean = false` | no map (no `atlas.json` or `atlas-text.json`, the index says why, no `map` in `audit.json`); its name, docstring and statement appear nowhere in the export | `test_the_map_is_published_with_the_lean_and_not_without_it` |
| Shell escape or writes outside the build directory | refused | `test_shell_escape_is_off`, `test_tex_cannot_write_outside_its_build_directory` |

Not yet covered: a manuscript and a displayed PDF from different commits (a provenance mismatch), and a quantifier reversal reported as a finding between two releases.

## The Paper A regression

CI's `Paper A statuses` check (`.github/workflows/paper-a.yml`) builds a real formalisation with the pull request's engine: the public Paper A, `cgarryZA/mvfbsdej-well-posedness-lean`, at the commit `PAPER_A_COMMIT` names. It compares every claim's status with the status Paper A's own acceptance checker gives it in `acceptance/status.json`, and fails on any difference. The log and the job summary list each differing claim with both statuses, under the line `Paper A: N claims, D differences`.

The check runs on pull requests and pushes to main that change the probe (`data/ProofLensProbe.lean`, `probe.py`), `assess.py`, `status.py`, `manifest.py`, `tex.py`, `data/prooflens.sty`, `source_regions.py`, the review parsers (`reviews.py`, `review_sources.py`, `review_citations.py`, `steps.py`) or the workflow itself. It can also be run by hand (Actions, Paper A, Run workflow).

- **Lean build.** Mathlib's build comes from `lake exe cache get`. Paper A's own build comes from the Actions cache, else from Paper A's `build-cache` release (`machinechecked cache restore`), else from source.
- **Stored Lean results.** A full run probes Paper A (about 35 minutes in all on CI's runners, 25 of them the probe) and keeps its Lean results in the Actions cache: the releases, evidence records, content index and facts store of its `.machinechecked/`. Their key holds everything `build --reuse-lean` requires of stored results (`pipeline.reusable_lean`): the pinned commit, the toolchain, the probe's hash, Paper A's Lean inputs, the probe settings and requests, and the engine's version and fingerprint version. A run whose key matches builds with `--reuse-lean` (about 8 minutes in all). If the engine refuses the stored results, the run builds in full.
- **Who reuses them.** A full run on main keeps its results for every pull request; a full run on a pull request keeps them for that pull request's later runs. A change to the probe, or a version bump in `pyproject.toml`, makes the next run a full one.

To bump Paper A:

1. Choose a commit of Paper A's `main` whose CI passed. Its acceptance check regenerates `acceptance/status.json` and fails if the result differs from the committed file, so that file is the checker's verdict at that commit.
2. Set `PAPER_A_COMMIT` in `paper-a.yml` to it and open a pull request. Its first run builds and probes in full. The probe must compile on Paper A's toolchain (`tests/simple/test_structure.py` runs it on Lean 4.24 and 4.32).
3. A reported difference is a claim on which this engine and Paper A's checker disagree at that commit. Fix the engine, or raise it on Paper A's repository, before the pull request merges.
4. The merge's push to main stores the Lean results for the new commit.

## Design principles

- The paper is the primary view. The Lean statement is one click away.
- Suggested links are not reviews. A passing Lean check is not correspondence with the paper.
- Use straightforward language and keep technical evidence available without making it the default view.
- The viewer displays statuses from evidence; it does not upgrade them.
- Keep private research out of this public repository. Run the private-content check before pushing.
- Preserve downstream acceptance results when changing extraction, schemas, proof checking or review logic.

The detailed engineering rules live in [CLAUDE.md](../CLAUDE.md). The evolving product direction is in [PLAN.md](../PLAN.md).

## The command list

The public command is `machinechecked`; `prooflens` is an alias, the same entry point
(`prooflens.cli:main`). `machinechecked --help` lists the everyday commands, `view`, `build`,
`check` and `review` (with the maintainer's `review promote`), and its last lines name every
other command. `machinechecked help --all` lists all of them by group with what each does, and
`machinechecked COMMAND --help` (or `help COMMAND`) gives a command's options. The list is
`COMMANDS` in `cli.py`: a command added to the parser and not to it fails
`tests/contracts/test_command_name.py`, and a command the agent guides name that `help --all`
does not list fails `tests/simple/test_agent_guide.py`.

Each command has its own handler in `cli.py` (`cmd_*`; `workspace` and `review` have one
function per action) and its own parser function (`_add_*`). They share how a command finds what
it works on: `_load_full` (the full assessment's configuration: `-c`, else `machinechecked.toml`
in the current directory), `_lean_root` (the Lean project), `_built_work` and `_last_build` (the
last build's working directory and site data), and `_could_not_run` (exit 2, with the command's
own JSON document for `check`, `inspect` and `link` with `--json`). `view`, `build` and `check`
keep one handler for each kind of project, zero configuration and the full assessment, until the
two share one pipeline (#76).

Where each command is listed (#79). Callers were counted in this repository's workflows,
scripts, docs and tests, and in machinechecked.org's; the site imports the package and runs no
command, and its pages and README name `view`, `build`, `check` and `export`.

| Command | Callers | What it is for | Listed |
|---|---|---|---|
| `view` | README, Getting started, Reviewing, the skill, the release notes, the site's home page | open the reader | `--help` |
| `build` | CI (the toy example, the installed wheel), the audit and Paper A workflows (`--site`, `--reuse-lean`), the guides | the reader to share, or a site to publish; a full assessment's release | `--help` |
| `check` | README, the agent guides, the exit-code tests, the site's `llms.txt` | CI's gate, and JSON for scripts and agents | `--help` |
| `review` | Reviewing, the agent guides, the reader's Review page; `review promote` in Full assessment | the review protocol from the terminal, and the maintainer's promotion | `--help` |
| `link` | Getting started, the agent guides | record links from the terminal, as the reader does | `help --all` |
| `workspace` | the agent guides, Reviewing | keep a saved investigation | `help --all` |
| `compare` | the agent guides, Reviewing, the reader's hints | a claim's packet, and targeted queries | `help --all` |
| `inspect` | the agent guides, Getting started | a declaration's dependencies, or where it is used | `help --all` |
| `changes` | Full assessment, Source regions, Reviewing, the agent guides | compare two releases; the version map | `help --all` |
| `inventory` | Source regions; messages of `build` and `review promote` | pin and repin the claims' passages | `help --all` |
| `reassess` | Full assessment, Evidence policy (`review promote` runs the same step) | apply new reviews and dismissals without Lean | `help --all` |
| `site` | Full assessment; the messages of `changes --workspace` | the reader of a stored release | `help --all` |
| `bundle` | Full assessment (a private project's one-file audit) | a full assessment's reader as one HTML file | `help --all` |
| `export` | CI (the demo, `--data-only`), Full assessment, Publication policy, the site's README | the approved public audit | `help --all` |
| `serve` | Publication policy (an audit's local preview) | serve a built site or an export | `help --all` |
| `image` | Getting started (the map) | the map of the last build as a picture, by the reference's `poster.cjs` (Node and Playwright) | `help --all` |
| `evidence` | Full assessment, Getting started, Data model | list and prune stored evidence | `help --all` |
| `symbol` | Symbol links | link a symbol of the paper to a Lean object | `help --all` |
| `replay` | Full assessment, Evidence policy | Comparator's replay record | `help --all` |
| `cache` | the audit and Paper A workflows (`cache restore`), Getting started; `scripts/lean_cache.py` calls the same code | the Lean build cache for CI | `help --all` |
| `validate` | no guide; the exit-code tests use it as a stand-in command | check a JSON file against an engine schema (`build` checks its own) | `help --all`, under Development |

Every command keeps its name and its behaviour, so no script that runs one changes. Before #79,
`--help` listed ten commands, the three everyday ones beside `changes`, `cache`, `replay`,
`inspect`, `compare`, `symbol` and `inventory`, and named the others in its closing paragraph.
Now it lists four:

```text
usage: machinechecked [-h] [--version] {view,build,check,review} ...

positional arguments:
  {view,build,check,review}
    view                open the reader
    build               write the reader as one HTML file to share
    check               report what the Lean side establishes (exit 1 if a linked declaration is
                        missing or unproved, 2 if the check could not run)
    review              review the claims one at a time from the terminal; `review promote` turns
                        reports into review markers (maintainer)
…
Further commands: link, workspace, compare, inspect, changes, inventory, reassess, site, bundle,
export, serve, evidence, symbol, replay, cache, validate. `machinechecked help --all` says what
each does, and `machinechecked COMMAND --help` gives its options.
```

## Advanced commands

### Content search and paper numbers

`retrieval.py` indexes every user-facing declaration of the project's built modules from the
probe's `index` records: the complete statement, the docstring, the name, and the project
constants the statement mentions (`uses`) and the value uses (`value_uses`). A text's terms are
words (split at underscores and capitals, lower case, lightly stemmed), symbols (`\le`, `≤` and
`<=` are one term; `≥` is folded into `≤`), numerals and dotted constants. A declaration's
score is the share of the query's rarity-weighted terms it carries; the users of the ten best
matches join the results through them. The declarations Lean generates for an inductive type
(`casesOn`, `noConfusion`, `mk.injEq`, …) and notation parsers are left out (`generated`).
`lean_shape` reads a printed statement's variables, hypotheses and conclusion; a search from a
theorem (`search_like`) lifts a theorem with the same conclusion, up to the names of its
variables (`normal_parts`, with and without their types), half way to 1, and compares each
result's parts with the theorem's (`structure_reasons`). The zero-configuration view writes the index to
`data/retrieval.json` with its word tables, and so does the full assessment (`content.py`: the
index of every built module from the facts store, with `LeanFacts.index`, and the paper-number
check of a one-paper configuration, kept in `<work>/content/<evidence id>.json` beside the
evidence record and never in it; a reassessed record shows the content of the record it was
reassessed from); `web/src/lib/retrieval.js` reads the tables from it
and implements the same scoring. `tests/fixtures/retrieval/make_cases.py` writes the cases both
must answer alike (`tests/contracts/test_retrieval.py` checks the file is current, and
`web/tests/retrieval.test.mjs` runs the reader's side): regenerate it after changing either.
The same test measures retrieval on a synthetic index of 40,000 declarations.

`numbering.py` finds references to numbered statements in docstrings, names, module
docstrings and ordinary comments (`comment_blocks`, a small Lean comment lexer) and checks them
against the paper's claims and, from the compilation's table of contents, its sections.
`simple.suggest` combines content (weight 0.7), cited numbers (0.2, less for a possibly stale
lead; `numbering.citation` decides which reference a cited number rests on) and names (0.1).
The fixture `tests/fixtures/renumbered` is a paper renumbered after its Lean was written.

`inspect NAME [--dependencies] [--json]` reports what a declaration's statement mentions and, separately, what its proof uses, through the whole project (the probe's `deps` request; every other record stays proof-erased). `inspect NAME --used-by` reports the other direction: the probe's `apps` request lists the declarations whose statement or value mentions NAME (`user` records) and describes each application of it in their values (`app` records: each binder with its actual argument, the instantiated premise, the origin of the proof supplied, the earlier binders its type mentions (`depends`, read from the declaration's type before substitution, null from the first binder Lean had to unfold the type to reach), and the type of the application with the binders it mentions (`result_depends`)). Given `callers` (`--in`), the request searches those declarations and the constants Lean generated for them, describes up to 64 applications in each, and lists each application's whole local context (`context`, each local with its `kind`). The search enters a value only along subterms that mention NAME, examines each shared subterm once (at most a million per user), describes at most 8 applications in each of at most 30 users, and prints a term above 600 nodes by its head only; `appscan` and `uses` records say what a bound left out. The `refs` request gives every declaration's references to the project's constants, from which `uses.py` derives further callers and the reader's `data/uses.json` (the zero-configuration build asks it in the indexing sessions and stores it per module with the index in the facts store; a `uses` answer is stored there too, reopened by an edit to any module of the project). `compare --query proof-facts NAME` walks one declaration's elaborated proof term (the probe's `proof-facts` request): `have`, `let` of a proposition, `show`, and applications of project theorems or of theorems to a local fact, each with its local context, the locals it needs, the case arguments of eliminators it lies under and its sub-expression position. The walk enters no generated `_proof_` lemma (it lists them), visits shared closed sub-terms once, and stops at 200,000 nodes (query field `facts_nodes`), saying so. It always walks the whole term in the same order, so a fact's index among the facts it meets is its identity (`f12`), as a local's (`l3`) and a case's (`s1`) are; the request's `facts_after` (an index) and `facts_within` (a printed term position) select a page of at most `facts_items` facts (200), and only those are printed. The record's `page` gives the facts selected, those before the page, the last one kept and whether more remain; `used_by` and `uses_facts` are computed over the whole walk, and `outline` lists every `have` and `show` met, against which `proof_facts.py` places source lines, so a page reports each fact as the whole list does. Each page is cached under its own key. Each fact is printed with its own heartbeat budget, and a request that fails emits a `probe-error` for itself only. Statement fingerprints are unchanged: the request adds a record of its own. The map of a formalisation (`atlas.py`) asks the probe's `atlas` request: one `atlas-decl` record for every constant declared in the project's libraries, reachable from a main result or not (its kind, a reader's word for it beyond the kind (`detail`: structure, class, instance, projection or abbreviation), module, source lines, whether it is user-facing, the name its author wrote, its docstring, the project constants its statement and its value mention and how many other constants each mentions, and whether either mentions `sorryAx`), then an `atlas` record with their number. Statements are printed only when asked (`statements`), each under its own heartbeat budget and cut at 4,000 characters as a `depnode` record's is. The build asks the request, without statements, in the sessions that index the project's modules (`LeanFacts.index`, which zero configuration and the full assessment's content index both run), and keeps each module's records with its index in the facts store (`atlas`; null when the request failed), so the map starts no Lean session of its own and is reopened with the module's index; the statements come from the index. A module that does not load, or a request that failed, gives no map: a map with a module missing would show its declarations as unused, and the index says why (`atlas_unavailable`) (`tests/simple/test_atlas.py`, on Lean 4.24 and 4.32). `atlas.document` computes the map from these records (data model: the map). `folding.fold` turns these records, or a `deps` request's `depnode` records, into the declarations someone wrote and what each uses, and `inspect` lists the same declarations as the map: a constant is a declaration when it has source lines, a user-facing name, is not a constructor or recursor, and is not part of an inductive type (a constant whose name extends the type's and whose lines lie within the type's: a projection, `casesOn`, `noConfusion`); a generated constant belongs to the nearest declaration its name extends (in the same module when two hold that name), its uses counted in that declaration's statement for a part of an inductive type and in its value otherwise; one that belongs to none is looked through (`tests/contracts/test_folding.py`). Full-assessment users can use `reassess` (new reviews without a Lean re-probe), `changes` (what changed between two releases, and the reviews it reopens, `changes.py`), `site` (regenerate the reader from stored evidence), `bundle` (single-file HTML), `export` (approved public data) and `review promote` (maintainer approval).

## Releasing

Bump `version` in `pyproject.toml` on `main`. The `Release` workflow then tags the commit
`v<version>`, creates the GitHub release and publishes the package to PyPI by trusted publishing;
a version that already has a tag is left alone. Run it by hand from the Actions tab if needed.
