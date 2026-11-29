<script>
  import { untrack } from "svelte";
  import { loadProposal } from "../lib/data.js";
  import { loadQueue, loadClaim, canEdit, askReviewOrder, reviewWork, reviewStep, reviewInWorkspace } from "../lib/data.js";
  import { href, route, go, withQuery } from "../lib/route.svelte.js";
  import { VERDICTS, GROUPS, CHECKLIST, MARKS, STEP_VERDICTS, STEP_GROUPS, loadWork, saveWork, now, reviewerId,
           needsDetail, buildReport, exportFile, ORDERS, ORDER_EXPOSURE, byOrder, orderedUnits, recordExposure,
           revealedIn, holdsBack, COVERAGE_FOR, COVERAGE_CHOICES, BASIS_CHOICES, reportCorrespondence,
           draftCoverage, coverageWords, undoReport, leanOf, READER_SEEN } from "../lib/review.js";
  import { questionsOf } from "../lib/review.js";
  import { DIFFICULT_CASES, DIFFICULT_CASES_GUIDE } from "../lib/review.js";
  import { changedJudgement } from "../lib/review.js";
  import { suspectOffered } from "../lib/review.js";
  import { chosenWorkspace } from "../lib/workfile.js";
  import Comparison from "./Comparison.svelte";
  import WorkspaceFile from "./WorkspaceFile.svelte";
  import { comparisonInputs, pinScope } from "../lib/comparison.js";

  // The review queue: one unit at a time, in three steps. Read the paper and write your own
  // reading; then see the Lean, compare and record a verdict; then read the author's review.
  // Each step draws the reader's comparison (Comparison.svelte) from the inputs the protocol
  // allows it (`comparison.comparisonInputs`): the paper only; then the paper with the unit's
  // complete Lean as Lean extracted it, without any association, review or finding a person
  // recorded; then, after the verdict, the records as the reader shows them.
  let { index } = $props();

  let queue = $state(null);
  let error = $state(null);
  // The queue of the index the page is given, loaded again when it is given another; a reply
  // for an earlier index is dropped.
  $effect(() => {
    let live = true;
    queue = null; error = null;
    loadQueue(index).then((q) => { if (live) queue = q; }).catch((e) => { if (live) error = String(e); });
    return () => { live = false; };
  });

  // The review work of the project the page opens on. The site loads one index per page
  // (App.svelte), so the project does not change while the page is open. Under `machinechecked
  // view` (`served`) the engine keeps the drafts, reports and exposure in the reviewer's
  // workspace, the one `machinechecked review` continues, and makes every step with the command
  // line's checks; this browser keeps only who is reviewing and the page's choices (paper, part,
  // order, skipped units). A static copy of the site keeps all of it in this browser.
  const project = untrack(() => index.project?.name) || "project";
  const served = untrack(() => canEdit(index));
  // Under `machinechecked view`, the workspace of the reviewer's that this browser chose to work in
  // (`WorkspaceFile`), named before the work is first read.
  if (served) reviewInWorkspace(chosenWorkspace(project));
  let work = $state(served ? { ...loadWork(project), drafts: {}, reports: [], exposure: [] } : loadWork(project));
  let stored = $state(true);
  const PAGE = ["reviewer", "selection", "order", "skipped", "exported"];
  function persist() {
    if (!served) { stored = saveWork(project, $state.snapshot(work)); return; }
    const snap = $state.snapshot(work);
    stored = saveWork(project, { ...loadWork(project), ...Object.fromEntries(PAGE.map((k) => [k, snap[k]])) });
    queueEdit();
  }

  // Who is reviewing: asked once, kept in this browser.
  let who = $state({ kind: "human", name: "", model: "", sameFamily: "no" });
  function setReviewer() {
    if (who.kind === "human" ? !who.name.trim() : !who.model.trim()) return;
    const r = { ...who, sameFamily: who.kind === "human" ? "no" : who.sameFamily };
    // The id is fixed once, so that the engine finds the same workspace on another day.
    work.reviewer = { ...r, id: reviewerId(r) };
    persist();
  }

  // The engine's review service (`review_cli.api`). `shared` is the work as the engine last
  // saved it; each step answers with it. Requests go one after another, so that what was typed
  // is saved before the step that follows it. Until the engine has given the work, `shared` is
  // null and nothing is done in the workspace. `generation` counts the workspaces the page has
  // worked in: an answer for an earlier one is dropped.
  let shared = $state(null);
  let serviceError = $state(null);
  let chain = Promise.resolve();
  let generation = $state(0);
  const me = () => [work.reviewer.id || reviewerId(work.reviewer), work.reviewer.kind === "model" ? work.reviewer.sameFamily || "unknown" : "no"];
  function adopt(st, gen = generation) {
    if (gen !== generation) return;
    if (typeof st?.workspace?.id !== "string") throw new Error("The engine's answer names no workspace.");
    shared = { workspace: st.workspace, editable: st.editable };
    // What is typed and not yet saved stays as typed.
    const mine = pending && st.drafts[pending.unit];
    if (mine && mine.stage === pending.stage) Object.assign(mine, pending.fields);
    work.drafts = st.drafts; work.reports = st.reports; work.exposure = st.exposure;
  }
  function call(action, body = {}) {
    const gen = generation;
    const run = chain.then(() => reviewStep(...me(), action, body));
    chain = run.catch(() => {});
    return run.then((st) => { adopt(st, gen); serviceError = null; return st; });
  }
  // A step the engine refused: its reason is shown, and the work is read again, since another
  // window or a terminal may have moved the unit on.
  async function act(action, body = {}) {
    try { return await call(action, body); } catch (e) { serviceError = String(e?.message || e); await reload(); return null; }
  }
  async function reload() {
    const gen = generation;
    try { adopt(await reviewWork(...me()), gen); } catch (e) { if (gen === generation) serviceError = String(e?.message || e); }
  }
  // Read when the page has no work yet, and again in each workspace it moves to.
  $effect(() => { generation; if (served && work.reviewer && !shared) untrack(reload); });
  // Another of the reviewer's workspaces to work in (none: their first). What was typed is saved
  // in the one it was typed in; then the page forgets which units it began, and reads the work
  // of the one chosen.
  async function switchWorkspace(id) {
    sendEdit();
    await chain;
    reviewInWorkspace(id);
    generation++;
    begun.clear(); shownFor.clear(); seenOf = {};
    // The informed order's exposure is recorded in the workspace worked in: it is asked for
    // again once the one chosen is loaded.
    informed = null; orderError = null;
    serviceError = null; shared = null;
  }
  // What was typed, saved shortly after typing stops: only the fields the unit's step may still
  // change (`editable`, the engine's list). Moving to another unit saves it at once.
  let editTimer = null;
  let pending = null;
  function sendEdit() {
    clearTimeout(editTimer);
    const body = pending;
    pending = null;
    if (!body) return;
    const run = chain.then(() => reviewStep(...me(), "edit", body));
    chain = run.catch(() => {});
    run.then(() => { serviceError = null; }, (e) => { serviceError = String(e?.message || e); reload(); });
  }
  function queueEdit() {
    const u = current, d = draft;
    const fields = shared?.editable?.[d?.stage];
    if (pending && (pending.unit !== u?.id || pending.stage !== d?.stage)) sendEdit();
    if (!u || !d || !fields) return;
    const snap = $state.snapshot(d);
    pending = { unit: u.id, stage: d.stage, fields: Object.fromEntries(fields.filter((k) => k in snap).map((k) => [k, snap[k] ?? null])) };
    clearTimeout(editTimer);
    editTimer = setTimeout(sendEdit, 400);
  }
  // A step about to be sent carries what was typed for it.
  function settle() { clearTimeout(editTimer); pending = null; }

  // What to review: a paper, then a section of statements or a group of definitions.
  let paper = $state(route.target || route.unit ? "all" : work.selection?.paper || "all");
  let group = $state(route.target || route.unit ? "all" : work.selection?.group || "all");
  function select() { work.selection = { paper, group }; go(withQuery(location.hash, { claim: null, unit: null, seen: null })); persist(); }

  const fpOf = (u) => u.fingerprint || JSON.stringify(u.fingerprints || {});
  const reportFor = (u) => work.reports.find((r) => r.unit.id === u.id &&
    (r.pins.fingerprint || JSON.stringify(r.pins.fingerprints || {})) === fpOf(u));
  const groupOf = (u) => (u.kind === "def" ? "def:" + u.section : "sec:" + (u.paper || "") + ":" + u.section);
  const groupLabel = (g) => g.startsWith("def:") ? "Definitions · " + g.slice(4)
    : "Statements · " + (index.papers.length > 1 ? "Paper " + g.split(":")[1] + " " : "") + "§" + g.split(":")[2];

  // The order: the queue's own (priority), the paper's, or the informed order, which also uses
  // what the auditors' workspaces record as open. The build writes the first two; the informed
  // order comes from the local server of `machinechecked view`. Its records are prior
  // interpretations: choosing it asks first, and the exposure is recorded before the order is
  // shown, so that a reading of a claim it drew on is not taken as blind.
  const local = $derived(canEdit(index));
  const offered = (o) => o === "priority" || (o === "document" ? !!queue?.orders?.document : o === "informed" && local);
  const order = $derived(offered(work.order) ? work.order : "priority");
  let informed = $state(null);
  let orderError = $state(null);
  let asking = $state(false);
  let fetching = null;
  // Under `machinechecked view` the exposure is recorded in the workspace the page works in, so
  // the order is asked for only once the engine has given that workspace, and an answer that
  // comes after the page moved to another is dropped.
  const workspaceReady = $derived(!served || !!shared?.workspace);
  async function loadInformed() {
    const gen = generation;
    if (fetching === gen || !workspaceReady) return;
    fetching = gen; orderError = null;
    try {
      const got = await askReviewOrder("informed");
      if (gen !== generation) return;
      // Recorded before the order is shown: in the reviewer's workspace when the engine keeps
      // the work, else in this browser.
      if (served) { if (got.drawn.length) await call("expose", { claims: got.drawn, what: ["prior interpretations"], how: ORDER_EXPOSURE }); }
      else if (recordExposure(work, got.drawn, now())) persist();
      if (gen === generation) informed = got;
    } catch (e) {
      if (gen === generation) orderError = String(e?.message || e);
    } finally { if (fetching === gen) fetching = null; }
  }
  $effect(() => { if (queue && order === "informed" && !informed && !orderError && workspaceReady) loadInformed(); });
  function chooseOrder(o) {
    if (o === order) return;
    if (o === "informed") { asking = true; return; }
    asking = false;
    work.order = o; go(withQuery(location.hash, { claim: null, unit: null, seen: null })); persist();
  }
  async function useInformed() {
    asking = false;
    informed = null;
    await loadInformed();
    if (!informed) return;
    work.order = "informed"; go(withQuery(location.hash, { claim: null, unit: null, seen: null })); persist();
  }
  const arranged = $derived(order === "document" ? queue?.orders?.document : order === "informed" ? informed?.units : null);
  const ordered = $derived(queue ? orderedUnits(queue.units, arranged) : []);

  const inPaper = $derived(ordered.filter((u) => paper === "all" || (u.papers || []).includes(paper)));
  const groups = $derived([...new Set(inPaper.map(groupOf))].sort());
  const selected = $derived(inPaper.filter((u) => group === "all" || groupOf(u) === group));
  const open = $derived(selected.filter((u) => u.state !== "reviewed" && !reportFor(u)));
  const fresh = $derived(open.filter((u) => !work.skipped.includes(u.id)));
  const skippedHere = $derived(open.filter((u) => work.skipped.includes(u.id)));
  // A unit asked for by its id (`?unit=`, the Overview's Review next) or by a claim of it (`?claim=`).
  const requested = $derived(ordered.find((u) => (route.unit ? u.id === route.unit : u.claims.some((c) => c.id === route.target)) && !reportFor(u) && !work.skipped.includes(u.id)));
  const current = $derived(requested || fresh[0] || skippedHere[0] || null);
  const savedHere = $derived(selected.filter((u) => reportFor(u)).length);
  const doneBefore = $derived(selected.filter((u) => u.state === "reviewed").length);
  const unexported = $derived(work.reports.length - (work.exported || 0));

  // The card's draft, kept as it is typed. Opened from a claim's page (**Review it**), the
  // claim's Lean was shown before the reading: that is recorded first, as exposure of the claim
  // (on a static copy as the engine records it, so that a workspace file carries it).
  const begun = new Set();
  let seenOf = $state({});
  $effect(() => {
    if (!current) return;
    const seenHere = route.readerSeen && current.claims.some((c) => c.id === route.target);
    if (served) {
      const u = current, d = work.drafts[u.id];
      if (!shared || begun.has(u.id) || (d && d.stage !== "read")) return;
      begun.add(u.id);
      untrack(async () => {
        if (seenHere && !(await act("expose", { claims: [route.target], what: ["Lean"], how: READER_SEEN }))) return;
        const st = await act("begin", { unit: u.id });
        if (st) seenOf[u.id] = st.seen_before;
      });
      return;
    }
    if (!work.drafts[current.id]) work.drafts[current.id] = { stage: "read", reading: "" };
    const d = work.drafts[current.id];
    if (d.stage === "read" && seenHere && recordExposure(work, [route.target], now(), ["Lean"], READER_SEEN)) persist();
  });
  const draft = $derived(current ? work.drafts[current.id] || null : null);
  // A verdict recorded in a terminal: the author's review is shown once the engine has recorded
  // that it is (`review author`), as the command line does.
  // The engine answers with the reading choices on the unit's claims (#673), which step 3 shows
  // and the report may link: asked again when the page comes back to a unit at step 3.
  const shownFor = new Set();
  let choicesOf = $state({});
  $effect(() => {
    if (!served || !current || draft?.stage !== "author" || shownFor.has(current.id)) return;
    shownFor.add(current.id);
    const id = current.id;
    untrack(async () => {
      const st = await act("author", { unit: id });
      if (st && Array.isArray(st.reading_choices)) choicesOf = { ...choicesOf, [id]: st.reading_choices };
    });
  });
  const choices = $derived(current ? choicesOf[current.id] || [] : []);
  const choiceKey = (c) => `${c.claim}:${c.choice}`;
  function toggleReading(c, on) {
    const now = new Set(draft.readings || []);
    if (on) now.add(choiceKey(c)); else now.delete(choiceKey(c));
    draft.readings = [...now];
    persist();
  }
  // On a static copy, a verdict recorded elsewhere and imported in a workspace file: the card
  // shows the author's review with it, and records that it is shown now.
  $effect(() => {
    if (served || !current || draft?.stage !== "author" || draft.author_shown_at) return;
    draft.author_shown_at = now();
    persist();
  });

  // What the card shows, loaded when it changes.
  let claims = $state([]);
  $effect(() => {
    const u = current;
    claims = [];
    if (!u) return;
    // Every claim of the unit: a statement stated in several places is read in all of them.
    Promise.all(u.claims.map((c) => loadClaim(index, c.id).catch(() => null)))
      .then((cs) => { if (current === u) claims = cs.filter(Boolean); });
  });
  // What the card's comparison may show at this step: the unit's declarations (a statement's
  // clause, a linked claim's declarations, a proof step's links, or a definition of its own).
  const inputs = $derived.by(() => {
    if (!current || !draft) return null;
    // Under `machinechecked view`, what people recorded is drawn once the engine has recorded
    // that the author's review is shown.
    const mode = draft.stage === "read" ? "read" : draft.stage === "compare" || (served && !draft.author_shown_at) ? "compare" : "after";
    if (current.kind === "def") return comparisonInputs(mode, [], { decls: mode === "read" ? [] : [{ name: current.name, key: current.key }] });
    const only = current.kind === "spec" ? [current.name] : current.kind === "link" ? current.lean || null : null;
    return comparisonInputs(mode, claims, { only });
  });
  const cardScope = $derived(current ? pinScope(index, "unit:" + current.id, null) : null);
  const host = $derived(claims[0]);

  // What this reviewer has already seen of unit `u`, in this browser: the units whose Lean
  // (step 2) or author's review (step 3) they reached, and that show u's Lean or u's review,
  // and the prior interpretations of its claims an informed order drew on.
  function revealedBy(u) {
    return revealedIn(work, queue.units, u);
  }
  // What the engine says this reviewer had seen, under `machinechecked view`; else what this
  // browser recorded.
  const seenBefore = $derived(current && draft?.stage === "read"
    ? (served ? seenOf[current.id] || [] : revealedBy(current)) : []);
  const seenText = (s) => byOrder(s) ? "prior interpretations of its claims (through the informed order)"
    : `the ${s.what} of this unit (in ${s.unit})`;
  // The reason the card gives: the order's own, unless the informed order's would show prior
  // interpretations before the verdict of a reading locked without them (`holdsBack`).
  const withheld = $derived(!!current && !!draft && holdsBack(order, current, draft));
  const reason = $derived(!current ? "" : withheld
    ? (queue.units.find((u) => u.id === current.id)?.reason || "") + " · the informed order's reason for it is shown after your verdict"
    : current.reason);
  // The questions a new reading answers (of a review or a finding that a change reopened), as
  // the order gives them, held back with its reason.
  const questions = $derived(!current ? [] : questionsOf(withheld ? queue.units.find((u) => u.id === current.id) : current));

  function lockReading() {
    if ((draft.reading || "").trim().length < 20) return;
    if (served) { settle(); act("lock", { unit: current.id, reading: draft.reading }); return; }
    draft.revealed_by = revealedBy(current);
    // The passages read are those of this release: the report pins their digests.
    draft.source_sha256 = current.source_sha256 || null;
    draft.locked_at = now(); draft.stage = "compare"; persist();
  }
  // A proof step is reviewed as printed, with verdicts of its own.
  const verdicts = $derived(current?.kind === "step" ? STEP_VERDICTS : VERDICTS);
  const groupsOf = $derived(current?.kind === "step" ? STEP_GROUPS : GROUPS);
  function choose(g) {
    draft.group = g; draft.verdict = verdicts[g].length === 1 ? verdicts[g][0].value : null;
    // A coverage that does not agree with the new kind of verdict is not kept.
    if (draft.coverage && !(COVERAGE_FOR[g] || []).includes(draft.coverage)) draft.coverage = null;
    chooseVerdict();
  }
  // A suspicion that the broader statement is false goes with a broader verdict on a statement
  // (`suspectOffered`): another verdict does not keep it.
  const suspicionOffered = $derived(!!current && suspectOffered(current, draft?.verdict));
  function chooseVerdict() {
    if (!suspectOffered(current, draft.verdict)) draft.suspect_false = null;
    persist();
  }
  function suspect(on) {
    draft.suspect_false = on ? draft.suspect_false || "" : null;
    persist();
  }
  const detailWanted = $derived(draft?.verdict ? needsDetail(draft.verdict, current?.kind) : null);
  // The reviewer's coverage, recorded with the verdict, for a statement or a definition (a proof
  // step's review records whether the step holds).
  const coverageChoices = $derived(COVERAGE_CHOICES.filter((c) => (COVERAGE_FOR[draft?.group] || []).includes(c.value)));
  const coverageProblems = $derived(current && current.kind !== "step" && draft?.stage === "compare"
    ? reportCorrespondence(current, draft.verdict, draftCoverage(draft)).problems : []);
  const canDecide = $derived(!!draft?.verdict && (!detailWanted || (draft.detail || "").trim().length > 0)
                             && (draft.comparison || "").trim().length > 0 && !coverageProblems.length
                             // A suspicion says why.
                             && (!suspicionOffered || draft.suspect_false == null || draft.suspect_false.trim().length > 0));
  function chooseBasis() {
    if (draft.basis === "checked_bridge" && !draft.bridge) draft.bridge = { theorem: (current.lean || [])[0] || "", target: "" };
    persist();
  }
  // The version of a bridge's target in this build, when a claim's links record that bridge and
  // the build checked it: the report pins it, so a later change to the target is seen.
  function targetPin(b) {
    for (const c of claims) {
      const own = c?.correspondence?.bridge;
      if (own && own.theorem === b.theorem && own.target === b.target) return own.current?.target_fingerprint || null;
    }
    return null;
  }
  function decide() {
    if (!canDecide) return;
    if (served) {
      // The engine pins the bridge's target and checks that the Lean drawn here is the build's.
      settle();
      const d = $state.snapshot(draft);
      act("decide", { unit: current.id, verdict: d.verdict, comparison: d.comparison, detail: d.detail || "",
        witness: d.witness || "", checklist: d.checklist || {}, coverage: current.kind !== "step" ? draftCoverage(d) : null,
        suspect_false: suspicionOffered ? d.suspect_false ?? null : null,
        shown: { fingerprint: current.fingerprint || null, fingerprints: current.fingerprints || null }, show_author: true });
      return;
    }
    if (!suspicionOffered) draft.suspect_false = null;
    if (current.kind !== "step") {
      const given = draftCoverage(draft);
      if (given.bridge) given.bridge = { ...given.bridge, target_fingerprint: targetPin(given.bridge) };
      draft.correspondence = reportCorrespondence(current, draft.verdict, given).correspondence;
    }
    // The Lean the verdict is about: the report pins this version, as the engine's does.
    draft.lean = leanOf(current);
    draft.decided_at = now(); draft.stage = "author"; draft.author_shown_at = now(); persist();
  }
  async function saveReport() {
    const unitId = current.id;
    if (served) {
      settle();
      // An explicit `{}` when no judgement changed: the engine does not fall back on what was saved.
      const st = await act("submit", { unit: unitId, disagreements: draft.disagreements || "none", changed: $state.snapshot(draft.changed) || {},
                                       reading_choices: [...(draft.readings || [])] });
      if (!st) return;
      work.skipped = work.skipped.filter((id) => id !== unitId);
      lastIssue = st.report.issue_draft;
      persist();
      return;
    }
    // As the engine's submit: what was recorded as seen before the reading was locked, a workspace
    // imported since included, is listed with what the lock recorded.
    const d = $state.snapshot(draft);
    d.revealed_by = [...(d.revealed_by || [])];
    for (const s of revealedIn(work, queue.units, current, d.locked_at || null)) {
      if (!d.revealed_by.some((o) => o.unit === s.unit && o.what === s.what)) d.revealed_by.push(s);
    }
    const r = buildReport({ index, unit: current, draft: d, reviewer: work.reviewer });
    work.reports.push(r);
    work.skipped = work.skipped.filter((id) => id !== unitId);
    delete work.drafts[unitId];
    lastIssue = r.issue_draft;
    persist();
  }
  // A proof step's author's proposed verdict: asked for only once the verdict is recorded, so the
  // page holds none before it (#678).
  let proposal = $state(null);
  $effect(() => {
    const u = current, d = draft;
    proposal = null;
    if (!u || u.kind !== "step" || d?.stage !== "author" || (served && !d.author_shown_at)) return;
    loadProposal(index, u.claims[0]?.id).then((p) => { if (current === u) proposal = p; });
  });
  const STEP_LABEL = Object.fromEntries(Object.values(STEP_VERDICTS).flat().map((v) => [v.value, v.label]));
  // A judgement changed after the author's review (`changedJudgement`): kept beside the verdict.
  function toggleChanged() {
    draft.changed = draft.changed ? null : { reason: "", verdict: null, detail: "" };
    persist();
  }
  function changedEdited() {
    if (draft.changed) delete draft.changed.recorded_at;
    persist();
  }
  const revisedVerdicts = $derived(current ? Object.values(current.kind === "step" ? STEP_VERDICTS : VERDICTS).flat()
    .filter((v) => v.value !== draft?.verdict && (!v.refuteOnly || current.refute) && (!v.correctionOnly || current.correction || current.introduced_by?.length)) : []);
  const revisedDetail = $derived(draft?.changed?.verdict ? needsDetail(draft.changed.verdict, current?.kind) : null);
  // Ticked, the box asks for the reason even before anything is typed.
  const changedProblems = $derived(!draft?.changed ? [] : (() => {
    const { problems } = changedJudgement(current, draft.verdict, draft.changed);
    return problems.length || (draft.changed.reason || "").trim() ? problems
      : ["a changed judgement says why it changed: give the reason"];
  })());
  function skip() {
    if (!work.skipped.includes(current.id)) work.skipped.push(current.id);
    else work.skipped = [...work.skipped.filter((id) => id !== current.id), current.id];
    persist();
  }
  async function undo() {
    if (served) {
      if (!work.reports.length) return;
      settle();
      if (await act("undo")) {
        work.exported = Math.min(work.exported || 0, work.reports.length);
        lastIssue = null;
        persist();
      }
      return;
    }
    // In this browser, as the engine does it; a refusal is shown as the engine's are.
    serviceError = undoReport(work);
    if (serviceError) return;
    work.exported = Math.min(work.exported || 0, work.reports.length);
    lastIssue = null;
    persist();
  }
  function doExport() { exportFile(index, $state.snapshot(work)); work.exported = work.reports.length; persist(); }
  let lastIssue = $state(null);
</script>

<main class="review">
  {#if error}
    <p class="bad">The review queue could not be loaded: {error}</p>
  {:else if !queue}
    <p class="muted">Loading…</p>
  {:else if !work.reviewer}
    <section class="card setup">
      <h1>Review</h1>
      <p>Read the paper, compare the Lean, then read the author’s review.
        Export your reports to share them with the maintainer.</p>
      <fieldset>
        <legend>Who is reviewing?</legend>
        <label><input type="radio" bind:group={who.kind} value="human" /> A person</label>
        <label><input type="radio" bind:group={who.kind} value="model" /> An AI model</label>
      </fieldset>
      {#if who.kind === "human"}
        <label class="field">Your name <input bind:value={who.name} placeholder="e.g. Ada Lovelace" /></label>
      {:else}
        <label class="field">Model and version <input bind:value={who.model} placeholder="e.g. some-model-2" /></label>
        <label class="field">Same model family as the author of the statements{queue.authors.length ? ` (${queue.authors.join(", ")})` : ""}?
          <select bind:value={who.sameFamily}><option value="yes">yes</option><option value="no">no</option><option value="unknown">don't know</option></select>
        </label>
      {/if}
      <p class="faint small">Reviewer identity is self-declared.</p>
      <button class="btn" onclick={setReviewer}>Start</button>
      {#if !served}<WorkspaceFile {index} units={queue.units} {served} bind:work {persist} compact />{/if}
    </section>
  {:else}
    <div class="bar">
      <label>Paper
        <select bind:value={paper} onchange={() => { group = "all"; select(); }}>
          <option value="all">All</option>
          {#each index.papers as p}<option value={p.id}>{index.papers.length > 1 ? "Paper " + p.id : p.title}</option>{/each}
        </select>
      </label>
      <label>Part
        <select bind:value={group} onchange={select}>
          <option value="all">All</option>
          {#each groups as g}<option value={g}>{groupLabel(g)}</option>{/each}
        </select>
      </label>
      <label title={queue.order?.note || ""}>Order
        <select aria-label="Order" value={order} onchange={(e) => { chooseOrder(e.currentTarget.value); e.currentTarget.value = order; }}>
          {#each ORDERS as o}
            <option value={o.value} disabled={!offered(o.value)} title={offered(o.value) ? o.hint
              : o.value === "informed" ? "Offered by machinechecked view, which reads the auditors' workspaces"
              : "This build's queue has no paper order; build again to add it"}>{o.label}</option>
          {/each}
        </select>
      </label>
      <span class="progress">
        {savedHere} saved · {skippedHere.length} skipped · {fresh.length} to review{doneBefore ? ` · ${doneBefore} already independently reviewed` : ""}
      </span>
      <span class="who faint" title="self-declared">{work.reviewer.id || reviewerId(work.reviewer)}</span>
      <button class="btn ghost" disabled={!work.reports.length} onclick={undo}>Undo last</button>
      <button class="btn" disabled={!work.reports.length} onclick={doExport}>Export reports{unexported > 0 ? ` (${unexported} new)` : ""}</button>
      <WorkspaceFile {index} units={queue.units} {served} bind:work {persist} reviewer={me()[0]}
        current={shared?.workspace || null} onswitch={switchWorkspace} />
    </div>
    {#if served && shared?.workspace}
      <p class="faint small" data-workspace={shared.workspace.id}>Your work is saved in your workspace {shared.workspace.id}, which
        <code>machinechecked review --as {me()[0]}</code> continues in a terminal.</p>
      {#if shared.workspace.mode === "informed"}
        <p class="warn" role="status">This workspace is an informed investigation: you have seen the Lean and earlier
          interpretations, so its reports record that their readings were not blind.</p>
      {/if}
    {/if}
    {#if serviceError}
      <p class="warn" role="alert">{serviceError}</p>
    {/if}
    {#if unexported > 0 || !stored}
      <p class="warn" role="status">{!stored && !served ? "Browser storage unavailable. Export after every report."
        : served ? `${unexported} report(s) not yet exported. Export them for the maintainer.`
        : `${unexported} report(s) saved in this browser. Export to keep a copy.`}</p>
    {/if}
    {#if asking}
      <section class="card ask" aria-labelledby="informed-title">
        <p id="informed-title"><strong>The informed order</strong></p>
        <p class="small">It also uses what the auditors' workspaces record for each claim: first the findings a change
          made due for review, with their questions; then records out of date, open questions, differences and hints;
          and the main results they save. These are prior interpretations, which a review otherwise shows after its verdict.
          Your readings of the claims it draws on are then recorded as not blind, and their reports are promoted
          only with <code>--allow-revealed</code>.</p>
        <div class="row">
          <button class="btn" disabled={!workspaceReady} onclick={useInformed}>Use the informed order</button>
          <button class="btn ghost" onclick={() => (asking = false)}>Keep the {order === "document" ? "paper" : "priority"} order</button>
        </div>
      </section>
    {/if}
    {#if orderError}
      <p class="warn" role="alert">The informed order could not be loaded: {orderError}{order === "informed" ? " The queue's own order is shown." : ""}
        {#if order === "informed"}<button class="btn ghost" onclick={() => (orderError = null)}>Try again</button>{/if}</p>
    {:else if order === "informed" && informed}
      <p class="faint small" role="status">{informed.drawn.length
        ? `The informed order draws on the workspaces' records of ${informed.drawn.length} claim(s); your readings of them are recorded as not blind.`
        : "The auditors' workspaces record nothing open for these units."}</p>
    {/if}
    {#if queue.needs_statement.length && (paper === "all" || queue.needs_statement.some((c) => c.paper === paper))}
      <p class="faint small">{queue.needs_statement.filter((c) => paper === "all" || c.paper === paper).length} claim(s) await a formal statement before review.</p>
    {/if}

    {#if lastIssue}
      <section class="card issue">
        <p class="lbl">Issue draft ({lastIssue.kind}) — ready to copy</p>
        <p><strong>{lastIssue.title}</strong></p>
        <pre>{lastIssue.body}</pre>
        <button class="btn ghost" onclick={() => navigator.clipboard?.writeText(lastIssue.title + "\n\n" + lastIssue.body)}>Copy</button>
        <button class="btn ghost" onclick={() => (lastIssue = null)}>Dismiss</button>
      </section>
    {/if}

    {#if served && !shared}
      {#if serviceError}
        <p class="muted">Your review work could not be read. <button class="btn ghost" onclick={() => { serviceError = null; reload(); }}>Read it again</button></p>
      {:else}
        <p class="muted">Loading your review work…</p>
      {/if}
    {:else if order === "informed" && !informed && !orderError}
      <p class="muted">Loading the informed order…</p>
    {:else if !current}
      <section class="card"><p>Review complete for this selection.</p></section>
    {:else if !draft}
      <p class="muted">Loading…</p>
    {:else}
      <article class="card unit">
        <ol class="steps">
          <li class:on={draft.stage === "read"}>1. Read</li>
          <li class:on={draft.stage === "compare"}>2. Compare</li>
          <li class:on={draft.stage === "author"}>3. Author's review</li>
        </ol>
        <p class="why faint">{current.kind === "def" ? "Definition" : current.kind === "link" ? "Linked claim" : current.kind === "step" ? "Proof step" : "Statement"} · {reason}{work.skipped.includes(current.id) ? " · skipped before" : ""}</p>
        {#if questions.length}
          <ul class="questions small" aria-label="Questions a new reading answers">
            {#each questions as q}<li>{q}</li>{/each}
          </ul>
        {/if}

        {#if current.kind === "def"}
          <h2>A definition used by {current.claims.length} claim(s)</h2>
          <p class="small">Used by:
            {#each current.claims as c, i}{i ? ", " : ""}<a href={href(index.release, "read", c.id.split(":")[0], c.id)} target="_blank" rel="noopener">{c.id}</a>{/each}
          </p>
          {#if current.members?.length && draft.stage !== "read"}
            <!-- Lean names: shown once the reading is locked. -->
            <p class="small">One review covers the structure and what Lean generates for it: {current.members.map((m) => `${m.name} (${m.role})`).join(", ")}.</p>
          {/if}
        {:else}
          {#if claims[0]?.step}<p class="small">A step of the proof of {claims[0].step.parent?.number || claims[0].step.parent?.id || "its result"}. Is it valid as printed? Judge the step on its own.</p>{/if}
          {#if claims.length < current.claims.length}
            <p class="warn">{current.claims.length - claims.length} of this unit's {current.claims.length} claims could not be loaded from this build.</p>
          {/if}
        {/if}
        {#if inputs && (inputs.passages.length || inputs.formal || inputs.definitions.length)}
          <Comparison {index} {inputs} scope={cardScope} headings />
        {/if}
        {#if current.kind !== "def"}
          <p class="small">{#each claims as c, i (c.id)}{i ? " · " : ""}<a href={href(index.release, "read", c.paper, c.id)} target="_blank" rel="noopener" title="Opens the paper and Lean reader">Open {c.number || c.id} in the paper ↗</a>{/each}</p>
        {/if}

        <h3 id="reading-label">Your reading{draft.stage === "read" ? "" : draft.locked_at ? " (locked " + draft.locked_at + ")" : " (not recorded)"}</h3>
        {#if draft.stage === "read"}
          {#if seenBefore.length}
            <p class="warn">You have already seen {seenBefore.map(seenText).join(" and ")}. The report records this prior exposure.</p>
          {/if}
          <p class="faint small">{current.kind === "def"
            ? "What is this object in the paper? Its setting, what it is built from, and anything left ambiguous."
            : current.kind === "step"
            ? "What the proof has fixed before this step (quantities, domains, constants); the premises it uses; its conclusion, with the range and order of its quantifiers; how the proof uses it next."
            : "The setting; every hypothesis, with its quantifiers and where it holds; the notion of solution; the conclusion, with its quantifier order and what constants depend on; every ambiguity and its readings."}</p>
          <textarea aria-labelledby="reading-label" rows="8" bind:value={draft.reading} oninput={persist}></textarea>
          <div class="row">
            <button class="btn" disabled={(draft.reading || "").trim().length < 20} onclick={lockReading}>Lock my reading and show the Lean</button>
            <button class="btn ghost" onclick={skip}>Skip</button>
          </div>
        {:else}
          <pre class="locked">{draft.reading}</pre>
          {#if current.kind !== "def" && !host}<p class="faint">Loading…</p>{/if}

          {#if draft.stage === "compare"}
            <h3 id="comparison-label">Comparison</h3>
            <!-- The printed clause by its place: its name, and the correction's kind and reason, are the author's, shown after the verdict. -->
            <!-- A definition only a correction uses (#617): the correcting clause by its place. -->
            {#each current.introduced_by || [] as e}<p class="small correction-note" data-introduced={e.clause}>Only clause {e.clause} of {e.claim}, which {e.relation === "restricts" ? "is a special case of" : "corrects"} clause {e.of_clause}, uses this definition: the formalisation introduced it, and the paper's passages do not define it. If it is what the correction needs, the verdict is <em>Faithful to the correction</em>, which says nothing of what the paper printed.</p>{/each}
            {#if current.correction}<p class="small correction-note">This proposition is {current.correction.relation === "restricts" ? "a special case of" : "a correction of"} the printed clause {current.correction.of_clause ? `${current.correction.of_clause.clause} of ${current.correction.of_clause.claim}` : "of its claim"}. Compare it with the passage: if it is the printed claim with a correction, and otherwise as printed, the verdict is <em>Faithful to the correction</em>; the correction its author declares is shown after your verdict.</p>{/if}
            <ul class="checklist" aria-label="What to compare">
              {#each CHECKLIST[current.kind === "def" ? "def" : current.kind === "step" ? "step" : "statement"] as it (it.key)}
                <li>
                  <span class="ck-label">{it.label}<span class="faint small">&nbsp;— {it.hint}</span></span>
                  <span class="ck-marks">
                    {#each MARKS as m}
                      <button class="mark" class:on={draft.checklist?.[it.key] === m.value} class:differs={m.value === "differs"} aria-pressed={draft.checklist?.[it.key] === m.value} aria-label={it.label + ": " + m.label}
                        onclick={() => { draft.checklist = { ...(draft.checklist || {}), [it.key]: draft.checklist?.[it.key] === m.value ? undefined : m.value }; persist(); }}>{m.label}</button>
                    {/each}
                  </span>
                </li>
              {/each}
            </ul>
            <p class="faint small">A guide: mark each item if it helps, and write what you found below.</p>
            {#if current.kind !== "step"}
              <details class="difficult small">
                <summary>Difficult cases</summary>
                <ul>{#each DIFFICULT_CASES as ex (ex.id)}<li><strong>{ex.title}.</strong> {ex.text}</li>{/each}</ul>
                <p class="faint">Worked examples: <a href={DIFFICULT_CASES_GUIDE} target="_blank" rel="noopener">Difficult cases</a> in the review guide.</p>
              </details>
            {/if}
            <textarea aria-labelledby="comparison-label" rows="6" bind:value={draft.comparison} oninput={persist} placeholder={current.kind === "step" ? "Does the step follow from what precedes it, for every value in the printed ranges? If Lean is linked, how does it compare with the printed step?" : "Item by item against your reading: each hypothesis, each quantifier and its order, the conclusion, representation choices, constants."}></textarea>
            <!-- For every locked statement: whether its author gives a witness is shown after the verdict. -->
            {#if current.kind === "spec"}
              <label for="witness-note">Witness comparison</label>
              <textarea id="witness-note" rows="3" bind:value={draft.witness} oninput={persist} placeholder="Can the hypotheses be met at an instance the paper intends, and is that instance non-trivial? The author's witness, if there is one, is shown after your verdict."></textarea>
            {/if}
            <div class="groups" role="group" aria-label="Overall correspondence">
              {#each groupsOf as g}<button class="choice" class:on={draft.group === g.key} aria-pressed={draft.group === g.key} onclick={() => choose(g.key)}>{g.label}</button>{/each}
            </div>
            {#if draft.group}
              <fieldset class="verdicts"><legend>Verdict</legend>
                {#each (verdicts[draft.group] || []).filter((v) => (!v.statementOnly || current.kind === "spec") && (!v.correctionOnly || current.correction || current.introduced_by?.length)) as v}
                  <label><input type="radio" bind:group={draft.verdict} value={v.value} onchange={chooseVerdict} /> {v.label}</label>
                {/each}
              </fieldset>
              {#if detailWanted}
                <label for="verdict-detail">{detailWanted}</label>
                <textarea id="verdict-detail" rows="3" bind:value={draft.detail} oninput={persist} placeholder={detailWanted}></textarea>
              {/if}
              {#if suspicionOffered}
                <label class="suspect"><input type="checkbox" checked={draft.suspect_false != null} onchange={(e) => suspect(e.currentTarget.checked)} /> I suspect the broader statement is false</label>
                {#if draft.suspect_false != null}
                  <label for="suspect-false">Why: the reason or a counterexample</label>
                  <textarea id="suspect-false" rows="3" bind:value={draft.suspect_false} oninput={persist}></textarea>
                  <p class="faint small">A proof of it may then never come, and a refutation of it would not refute the printed claim. The report groups this verdict apart from the matches.</p>
                {/if}
              {/if}
              {#if current.kind !== "step"}
                <div class="cover" role="group" aria-label="Coverage">
                  <label>Coverage of the claim (optional)
                    <select aria-label="Coverage of the claim" bind:value={draft.coverage} onchange={persist}>
                      <option value={null}>Not recorded</option>
                      {#each coverageChoices as c}<option value={c.value}>{c.label}</option>{/each}
                    </select>
                  </label>
                  {#if draft.coverage}
                    <label>How it is supported (optional)
                      <select aria-label="How it is supported" bind:value={draft.basis} onchange={chooseBasis}>
                        <option value={null}>Not recorded</option>
                        <!-- A checked bridge is one of the claim's linked theorems. -->
                        {#each BASIS_CHOICES.filter((b) => b.value !== "checked_bridge" || current.lean?.length) as b}<option value={b.value}>{b.label}</option>{/each}
                      </select>
                    </label>
                  {/if}
                  {#if draft.coverage && draft.basis === "reviewed_composition"}
                    <label for="cover-argument">Your argument: how these results together give the claim</label>
                    <textarea id="cover-argument" rows="3" bind:value={draft.argument} oninput={persist}></textarea>
                    <p class="faint small">Lean has not checked this combination.</p>
                  {/if}
                  {#if draft.coverage && draft.basis === "checked_bridge" && draft.bridge}
                    <label>Bridge theorem
                      <select aria-label="Bridge theorem" bind:value={draft.bridge.theorem} onchange={persist}>
                        {#each current.lean || [] as n}<option value={n}>{n}</option>{/each}
                      </select>
                    </label>
                    <label>Its target, a proposition stated as a definition <input aria-label="Bridge target" bind:value={draft.bridge.target} oninput={persist} /></label>
                  {/if}
                  {#if draft.coverage === "unresolved"}
                    <label for="cover-decide">What would decide it (optional)</label>
                    <textarea id="cover-decide" rows="2" bind:value={draft.would_decide} oninput={persist}></textarea>
                  {/if}
                  {#each coverageProblems as p}<p class="warn">{p.charAt(0).toUpperCase() + p.slice(1)}.</p>{/each}
                </div>
              {/if}
            {/if}
            <div class="row">
              <button class="btn" disabled={!canDecide} onclick={decide}>Record verdict and show the author's review</button>
              <button class="btn ghost" onclick={skip}>Skip</button>
            </div>
          {:else}
            <p class="small"><strong>Your verdict:</strong> {draft.verdict}{draft.suspect_false ? ", suspected false" : ""}{draft.detail ? " — " + draft.detail : ""} <span class="faint">(recorded {draft.decided_at})</span></p>
            {#if draft.suspect_false}<p class="small suspect-false"><strong>Why you suspect the broader statement false:</strong> <span class="pre">{draft.suspect_false}</span></p>{/if}
            {#if coverageWords(draft.correspondence)}<p class="small"><strong>Your coverage:</strong> {coverageWords(draft.correspondence)}</p>{/if}
            <h3>The author's review</h3>
            {#if served && !draft.author_shown_at}
              <p class="muted">Loading…</p>
            {:else}
              {#each current.author_review as r}
                <p class="lbl">{r.by}{r.file ? " · " + r.file + (r.line ? ":" + r.line : "") : ""}</p>
                <pre class="author">{r.text || "No text was written with this review marker."}</pre>
              {:else}
                <p class="faint">No review by the author is recorded for this unit.</p>
              {/each}
              {#each current.account || [] as a}
                <p class="lbl">The author's account of this proposition, for {a.claim}</p>
                <pre class="account">{a.lines.join("\n")}</pre>
              {/each}
              {#each current.refutation_scope || [] as s}
                <p class="lbl">Scope of the refutation of {s.claim}, as its author records it</p>
                <pre class="author">{s.lines.join("\n")}</pre>
              {/each}
              {#if proposal}
                <div class="proposal" data-verdict={proposal.verdict}>
                  <p class="lbl">The author's proposed verdict on this step{proposal.by ? ", by " + proposal.by : ""}</p>
                  <p><strong>{STEP_LABEL[proposal.verdict] || proposal.verdict}</strong>{#if proposal.note}<span class="pre">{" — " + proposal.note}</span>{/if}</p>
                  {#if proposal.theorem}<p class="small">It names <code>{proposal.theorem}</code> (the author's; Lean does not check it here).</p>{/if}
                  <p class="faint small">A proposal completes no review: your verdict is the review. A different conclusion goes in your response below.</p>
                </div>
              {/if}
              {#each choices as c (choiceKey(c))}
                <!-- A reading choice an auditor recorded (#597), shown after the verdict (#673). -->
                <div class="reading-choice" data-choice={choiceKey(c)} data-open={!c.chosen}>
                  <p class="lbl">A reading choice recorded in workspace {c.workspace}{c.reviewer ? " by " + c.reviewer : ""}: {c.choice} of {c.claim}{c.text ? " (" + c.text + ")" : ""}</p>
                  <p class="small">{c.chosen ? `Chosen: ${c.chosen}, ${(c.readings || []).find((x) => x.id === c.chosen)?.text || ""}. Reason: ${c.reason || ""}` : "Open: no reading is chosen yet."}</p>
                  <ul class="small">{#each c.readings || [] as x (x.id)}<li>{x.id}: {x.text}</li>{/each}</ul>
                  <label class="small"><input type="checkbox" checked={(draft.readings || []).includes(choiceKey(c))} onchange={(e) => toggleReading(c, e.currentTarget.checked)} /> My verdict rests on how this reading is settled</label>
                </div>
              {/each}
              {#if choices.length}<p class="faint small">A report linked to a reading still open is not promoted until the reading is chosen; choosing it changes no verdict.</p>{/if}
              {#each current.refuted_by || [] as r}
                <!-- What the verdict just recorded means for the claim (#685). -->
                <p class="refuted-line" data-checked={r.checked}>{r.line}</p>
              {/each}
            {/if}
            <label for="author-response">Response to the author’s review</label>
            <textarea id="author-response" rows="3" bind:value={draft.disagreements} oninput={persist} placeholder="Where you disagree with the author's review, or where it claims more than the Lean shows (or “none”). Your verdict stays as recorded."></textarea>
            <label class="changed-toggle"><input type="checkbox" checked={!!draft.changed} onchange={toggleChanged} /> My judgement changed after reading the author's review</label>
            {#if draft.changed}
              <div class="changed">
                <p class="faint small">Your verdict stays as recorded, with this beside it. Promotion does not promote a report whose judgement changed, and a published audit does not count it.</p>
                <label for="changed-reason">Why your judgement changed</label>
                <textarea id="changed-reason" rows="3" bind:value={draft.changed.reason} oninput={changedEdited}></textarea>
                <label for="changed-verdict">The verdict you would give now (optional)</label>
                <select id="changed-verdict" bind:value={draft.changed.verdict} onchange={changedEdited}>
                  <option value={null}>None named</option>
                  {#each revisedVerdicts as v (v.value)}<option value={v.value}>{v.label}</option>{/each}
                </select>
                {#if revisedDetail}
                  <label for="changed-detail">{revisedDetail}</label>
                  <textarea id="changed-detail" rows="2" bind:value={draft.changed.detail} oninput={changedEdited}></textarea>
                {/if}
                {#each changedProblems as why}<p class="small bad">{why}</p>{/each}
              </div>
            {/if}
            <div class="row">
              <button class="btn" onclick={saveReport} disabled={changedProblems.length > 0}>Save report</button>
              <button class="btn ghost" onclick={skip}>Skip</button>
            </div>
          {/if}
        {/if}
      </article>
    {/if}
  {/if}
</main>

<style>
  .review { max-width: 1320px; margin: 0 auto; padding: 16px 16px 80px; }
  .card { background: var(--surface); border: 1px solid var(--border); border-radius: 10px; padding: 16px 20px; margin: 12px 0; }
  .setup h1 { margin-top: 0; }
  fieldset { border: 0; padding: 0; margin: 12px 0; display: flex; gap: 16px; }
  .field { display: flex; flex-direction: column; gap: 4px; margin: 8px 0; font-size: 14px; }
  input:not([type]), select, textarea { font: inherit; font-size: 16px; color: var(--text); background: var(--surface); border: 1px solid var(--border); border-radius: 6px; padding: 6px 8px; }
  textarea { width: 100%; box-sizing: border-box; margin: 6px 0; font-family: var(--sans); }
  .bar { display: flex; gap: 12px; align-items: center; flex-wrap: wrap; font-size: 14px; }
  .bar label { display: flex; gap: 6px; align-items: center; min-width: 0; max-width: 100%; }
  /* A long paper title narrows its select instead of widening the page. */
  .bar select { min-width: 0; max-width: 100%; }
  .progress { color: var(--muted); }
  .who { margin-left: auto; font-family: var(--mono); font-size: 12px; }
  .warn { background: var(--surface-2); border-left: 3px solid var(--st-open); padding: 6px 10px; font-size: 13px; }
  .questions { margin: 2px 0 8px; padding-left: 20px; }
  .steps { list-style: none; display: flex; gap: 6px; padding: 0; margin: 0 0 6px; font-size: 13px; }
  .steps li { padding: 2px 10px; border-radius: 999px; background: var(--surface-2); color: var(--muted); }
  .steps li.on { background: var(--accent-soft); color: var(--text); }
  .why { font-size: 13px; margin: 4px 0 8px; }
  h2 { font-size: 15px; font-weight: 600; margin: 14px 0 6px; }
  h3 { font-size: 13px; text-transform: uppercase; letter-spacing: 0.05em; color: var(--muted); margin: 18px 0 6px; }
  .locked, .author, .account, .issue pre { white-space: pre-wrap; font: 14px/1.5 var(--sans); background: var(--surface-2); padding: 8px 10px; border-radius: 6px; margin: 0; }
  .row { display: flex; gap: 8px; margin-top: 8px; }
  .btn { border: 1px solid var(--accent); background: var(--accent); color: var(--on-accent); border-radius: 6px; padding: 5px 12px; cursor: pointer; font-size: 14px; }
  .btn.ghost { background: none; color: var(--accent); }
  .btn:disabled { opacity: 0.45; cursor: default; }
  .groups { display: flex; gap: 8px; margin: 12px 0 6px; flex-wrap: wrap; }
  .choice { flex: 1; min-width: 160px; padding: 10px; border-radius: 8px; border: 1px solid var(--border); background: var(--surface-2); cursor: pointer; font-size: 14px; color: var(--text); }
  .choice.on { border-color: var(--accent); background: var(--accent-soft); }
  .verdicts { display: flex; flex-direction: column; gap: 4px; font-size: 14px; margin: 6px 0; }
  .cover { display: flex; flex-direction: column; gap: 6px; font-size: 14px; margin: 10px 0 4px; }
  .cover > label:not([for]) { display: flex; flex-direction: column; gap: 4px; }
  .cover select, .cover input { max-width: 100%; }
  .lbl { font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: var(--faint); margin: 8px 0 2px; }
  .small { font-size: 13px; }
  .bad { color: var(--st-malformed); }
  @media (max-width: 640px) { .who { margin-left: 0; } }
  .checklist { list-style: none; padding: 0; margin: 6px 0; }
  .difficult { margin: 4px 0 8px; }
  .changed-toggle, .suspect { display: block; margin: 8px 0 4px; }
  .suspect-false .pre { white-space: pre-wrap; overflow-wrap: anywhere; }
  .proposal { border-left: 3px solid var(--accent); padding: 2px 0 2px 10px; margin: 8px 0; }
  .proposal p { margin: 2px 0; }
  .refuted-line { border-left: 3px solid var(--tier-warning); padding: 2px 0 2px 10px; margin: 8px 0; }
  .changed { border-left: 3px solid var(--tier-warning); padding: 2px 0 2px 10px; margin: 4px 0 8px; }
  .difficult ul { margin: 6px 0; padding-left: 18px; }
  .difficult li { margin: 4px 0; }
  .checklist li { display: flex; justify-content: space-between; gap: 12px; align-items: baseline; padding: 4px 0; border-bottom: 1px solid var(--border); flex-wrap: wrap; }
  .ck-marks { display: flex; gap: 4px; flex: none; }
  .mark { font: inherit; font-size: 12px; padding: 1px 8px; border-radius: 10px; border: 1px solid var(--border); background: var(--surface); color: var(--muted); cursor: pointer; }
  .mark.on { border-color: var(--accent); color: var(--accent); background: var(--accent-soft, transparent); }
  .mark.differs.on { border-color: var(--st-open, #b7791f); color: var(--st-open, #b7791f); }
</style>
