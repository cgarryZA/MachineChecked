# Publication policy

## Three artifacts

| Artifact | Audience | Where |
|---|---|---|
| The demo | developers | GitHub Pages of this repository, built from the synthetic toy paper |
| A paper audit preview | the author and invited collaborators | `machinechecked serve` locally, or a private Actions artifact (retention is limited, so not an archive) |
| An approved paper release | referees and readers | a public, version-pinned static site produced by `machinechecked export` |

## Rules

1. **Everything defaults to private.** A paper's `publish` table must say explicitly
   `pdf = true`, `source_text = true`, `lean = true` or `reviews = true`. With
   `source_text = false`, the export carries no manuscript text, file paths or source locations,
   and a review snapshot carries no manuscript text: it says where each passage is, for the
   reviewer to read from the paper's source
   ([Reviewing](REVIEWING.md#a-paper-whose-text-may-not-be-redistributed)).
   With `lean = false`, it carries no Lean text: no statement, declaration body, type or term
   the build printed, anywhere, findings included. A warning keeps what it says without quoting
   the Lean (a totalisation warning names its operation, the structure on its type and the
   state of each condition of its rule, and leaves out the type, the sub-terms and the
   premises). Text that quotes the Lean is published only with it: review texts, a step
   review's comparison and verdict, and a dismissal's rationale need both `reviews = true`
   and `lean = true` (a step review's reading of the paper, made before the Lean is shown,
   needs `reviews = true` only). With `reviews = false`, it carries reviewers and states but not
   review texts.
   The auditors' accepted workspace records, what each submitted finding rests on, and the
   version maps they kept follow the same settings
   ([data model](DATA_MODEL.md#published-workspace-records-prooflenspublished-work1-written-by-the-export)).
   Drafts, unaccepted suggestions, rejected candidates and working notes are never published.
   The published semantic summary names what the settings withhold, so a reader sees
   "withheld", never "not assessed", for it.
   The map of the formalisation (the reference map tool's page and data, `map/index.html` and
   `map/atlas-data.json`; `data/atlas.json` with its Lean text, `data/atlas-text.json`,
   and, for a map stored in parts, every part under `data/atlas/`)
   prints every declaration's name, statement and docstring, and a declaration's name is Lean
   text: it is published only when every paper publishes its Lean (`lean = true`), and then
   whole, with only the claims the export publishes, and listed in `audit.json` (`map`). With
   `lean = false` for any paper the export carries no map at all: no file of it, no `atlas` in its
   index, which says why (`atlas_unavailable`), and no `map` in `audit.json`. An export of one
   paper of several carries no map, since the map covers the whole formalisation. The map's
   comparison with the release before (`data/atlas-changes/0.json`) goes with the map and only
   with it, when the export also carries the change summary, and names only the claims the
   export publishes; the map's comparisons with older releases stay out of an export. What the
   project uses outside it (`data/atlas-outside.json`: its neighbouring libraries and the outer
   ring), when the build wrote it, goes with the map and only with it.
2. **Assemble, then scan.** The export is assembled from allowed fields. Every file is then
   scanned against the private inputs, and any match blocks the export. A file larger than a
   site's loader reads (10 MB for a claim) blocks it too, and the export names the file and its
   size ([data model](DATA_MODEL.md#large-claims-machinecheckedshared-terms1)).
3. **Pin.** A public release names its evidence id, the project commit and every paper revision.
   For private sources, the release records the access required to reproduce it.
4. **Name the artifact.** A PDF with the audit appendix is a "Paper with Formal Verification Audit".
   Describe claim acceptance using the recorded per-claim results.
5. **The research repositories stay private** until their owner decides otherwise. Public
   MachineChecked development uses only the synthetic examples.
