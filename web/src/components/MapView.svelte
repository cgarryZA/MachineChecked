<script>
  // The Map tab: the reference map tool's page (`map/index.html`, which the build writes, its
  // data inline), framed in a sandbox; or, with `?as=table`, a table of the same declarations,
  // from the atlas document the build derives from the reference's data (`index.atlas`). Before
  // either opens, the atlas document is checked to be this audit's: its release, commit and
  // repository (`mapMismatch`). The view is fetched only when it opens (lib/mapload.js). The map
  // shows no status.
  import { untrack, tick } from "svelte";
  import { loadAtlas, loadAtlasPart, auditInfo, mapPage } from "../lib/data.js";
  import * as code from "../lib/map/atlasmap.js";
  import { route, href, follow } from "../lib/route.svelte.js";
  import MapCard from "./MapCard.svelte";
  import MapTable from "./MapTable.svelte";
  let { index } = $props();

  const GUIDE = "https://github.com/cgarryZA/MachineChecked/blob/main/docs/GETTING_STARTED.md#see-the-formalisation-as-a-map";
  const ACTS = ["uses", "users", "chain", "depends", "dependents"];

  let A = $state.raw(null), text = $state.raw(null), textError = $state(null);
  let error = $state(null), refused = $state(null), page = $state.raw(null);
  let asTable = $state(route.as === "table");
  let selected = $state(-1), act = $state(null);
  const fmt = (n) => Number(n).toLocaleString("en-US");
  const plural = (n, one, many = one + "s") => `${fmt(n)} ${n === 1 ? one : many}`;

  // A large map comes in parts (lib/map/parts.js); the table waits for its names, columns and
  // dependencies, fetched when the table first opens.
  let parts = null, got = $state(0);
  loadAtlas(untrack(() => index)).then((doc) => {
    const why = code.mapMismatch(doc, untrack(() => index), auditInfo);
    if (why) { refused = why; return; }
    // A map made by a release before the reference tool has no page: only the table shows it.
    page = doc.reference ? mapPage(doc) : null;
    const a = new code.Atlas(doc);
    if (a.split) parts = new code.Parts(a, loadAtlasPart, () => { got++; });
    A = a;
  }).catch((e) => { error = String(e.message || e); });
  const tableReady = $derived(got >= 0 && A && (!A.split || (A.hasNames && A.hasColumns && A.hasEdges)));
  $effect(() => {
    if (!asTable || !A) return;
    untrack(() => {
      if (parts) Promise.all([parts.names(), parts.columns(), parts.edges()]).catch((e) => { error = String(e.message || e); });
      if (!text && !textError) loadAtlasPart(A.doc.text).then((t) => {
        if (t && t.release !== A.doc.release) throw new Error(`The map's Lean text belongs to release ${t.release}, not to this map's release ${A.doc.release}: it was left from another build. Build the site again.`);
        text = t ? new code.AtlasText(t, A.n) : null; textError = t ? null : "This map does not carry the Lean text.";
      }).catch((e) => { textError = String(e.message || e); });
    });
  });
  // A map in parts fetches the chunk of Lean text a card shows.
  $effect(() => {
    const t = text, i = selected;
    if (parts && t && i >= 0 && !t.has(i)) untrack(() => parts.text(t, i).then(() => { got++; }, (e) => { textError = String(e.message || e); }));
  });

  // The reference page's own address options, from the reader's: `star` opens its card on the
  // starred main result, `with` shows the libraries named beside it, `view=apart` spreads the
  // clusters, `theme` chooses its look and `present` shows only the map.
  const pageQuery = $derived.by(() => {
    const q = new URLSearchParams();
    if (route.star) q.set("star", "");
    const libs = route.with.map((w) => w.replace(/@.*$/, "")).filter(Boolean);
    if (libs.length) q.set("with", libs.join(","));
    if (route.apart) q.set("view", "apart");
    if (route.look) q.set("theme", route.look);
    if (route.present) q.set("present", route.present === "bare" ? "bare" : "");
    const s = q.toString().replace(/=(&|$)/g, "$1");
    return s ? "?" + s : "";
  });
  const frameSrc = $derived(page?.src ? page.src + pageQuery : null);

  function link(i, a = act) {
    const q = new URLSearchParams();
    if (i >= 0) { q.set("decl", A.name[i]); if (A.ambiguous(i)) q.set("mod", A.moduleOf(i)); }
    if (i >= 0 && a) q.set("hl", a);
    if (asTable) q.set("as", "table");
    const s = q.toString();
    return href(index.release, "map") + (s ? "?" + s : "");
  }
  const hrefOf = (j) => link(j, null);
  function select(i, focusCard = false) {
    if (i !== selected) act = null;
    selected = i;
    if (location.hash !== link(i)) { location.hash = link(i); follow(); }
    if (i >= 0 && focusCard) tick().then(() => document.querySelector(".map-card h2")?.focus());
  }
  function setAct(a) {
    act = act === a ? null : a;
    history.replaceState(history.state, "", link(selected));
  }
  function showTable(on) {
    asTable = on;
    if (!on) selected = -1;
    location.hash = on ? link(selected) : href(index.release, "map");
    follow();
  }
  $effect(() => { const t = route.as === "table"; if (t !== untrack(() => asTable)) asTable = t; });
  // A declaration chosen by its link (or by Back and Forward).
  $effect(() => {
    const d = route.decl, m = route.mod;
    got;
    if (!A) return;
    untrack(() => {
      const i = d ? A.find(d, m) : -1;
      if (i === selected) return;
      selected = i;
      act = i >= 0 && ACTS.includes(route.hl) ? route.hl : null;
    });
  });
  const counts = $derived(A?.doc.counts);
  const mains = $derived(A?.doc.main_results);
  const hasMain = $derived(!!A && A.main.length > 0);
  // Who or what chose the main results, in a phrase: "unused" is always relative to them.
  const basis = $derived.by(() => {
    if (!mains) return "";
    if (mains.basis === "saved") return `saved by ${mains.by || mains.reviewer || "the auditor"}`;
    if (mains.basis === "tool") return "chosen by MachineChecked";
    if (mains.basis === "links") return "the declarations the links file names";
    if (mains.basis === "accepted-clauses") return "the proofs of accepted claims";
    return mains.basis;
  });
  const reference = $derived(A?.doc.reference);
  const title = $derived(`The map of ${A?.doc.project?.name || "the formalisation"}`);
</script>

<div class="map-view" data-map-view={asTable ? "table" : "page"}>
  {#if refused}
    <p class="state" role="alert" data-map-refused>{refused}</p>
  {:else if error}
    <p class="state" role="alert">The map could not be shown: {error}</p>
  {:else if !A}
    <p class="state muted">Loading the map…</p>
  {:else if asTable}
    <div class="table-pane" class:carded={selected >= 0}>
      <header class="table-head">
        <p class="counts">{plural(counts.declarations, "declaration")} · {plural(counts.dependencies, "dependency", "dependencies")}</p>
        <button class="switch" type="button" onclick={() => showTable(false)}>Show the map</button>
      </header>
      {#if tableReady}
        <MapTable {A} {selected} {hrefOf} {hasMain} choose={(i) => select(i, true)} />
      {:else}
        <p class="muted">Loading the declarations…</p>
      {/if}
      {#if selected >= 0}
        <div class="card-pane">
          <MapCard {A} {index} {text} {textError} textVersion={got} i={selected} {act} {setAct} {hrefOf} {basis}
            go={(j) => select(j, true)} close={() => select(-1)} />
        </div>
      {/if}
    </div>
  {:else}
    <div class="bar">
      <p class="counts">{plural(counts.declarations, "declaration")} · {plural(counts.dependencies, "dependency", "dependencies")}</p>
      <button class="switch" type="button" onclick={() => showTable(true)}>Show as a table</button>
      {#if frameSrc}<a class="switch" href={frameSrc} target="_blank" rel="noopener noreferrer" data-map-page>Open the map on its own page</a>{/if}
      <a class="switch" href={GUIDE} target="_blank" rel="noopener noreferrer">What the map shows</a>
      {#if reference}<span class="from small muted" data-map-reference>Drawn by the reference map tool of {reference.repository} at commit <code>{String(reference.commit).slice(0, 7)}</code></span>{/if}
    </div>
    {#if page}
      <!-- The page runs its own scripts in a sandbox without the reader's origin: it cannot reach
           the reader's page, data or storage. -->
      <iframe class="map-frame" {title} src={frameSrc} srcdoc={page?.srcdoc ?? null}
        sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox" referrerpolicy="no-referrer"
        data-map-frame></iframe>
    {:else}
      <p class="state" data-map-earlier>This map was made by an earlier release of MachineChecked,
        which published no map page with it. Show as a table to see its declarations.</p>
    {/if}
  {/if}
</div>

<style>
  .map-view { position: relative; height: 100%; min-height: 420px; display: flex; flex-direction: column; font-size: 13px; line-height: 1.45; }
  .state { padding: 24px 16px; max-width: 720px; }
  .bar { display: flex; flex-wrap: wrap; gap: 6px 14px; align-items: baseline; padding: 8px 16px; border-bottom: 1px solid var(--border); }
  .bar .from { flex: 1 1 260px; text-align: right; }
  .counts { margin: 0; font-variant-numeric: tabular-nums; }
  .switch { font: inherit; font-size: 12.5px; color: var(--accent); background: none; border: 0; padding: 0; cursor: pointer; }
  .switch:hover { text-decoration: underline; }
  .map-frame { flex: 1 1 auto; width: 100%; min-height: 0; border: 0; display: block; background: var(--bg); }
  .table-pane { position: absolute; inset: 0; overflow-x: hidden; overflow-y: auto; padding: 18px 16px 40px; display: grid; grid-template-columns: minmax(0, 1fr); align-content: start; gap: 12px; }
  .table-pane.carded { padding-right: 412px; }
  .table-head { display: flex; flex-wrap: wrap; gap: 6px 14px; align-items: baseline; }
  .card-pane { position: fixed; right: 12px; top: 120px; bottom: 12px; width: 384px; display: flex; flex-direction: column; z-index: 5; }
  .small { font-size: 12px; }
  @media (max-width: 820px) {
    .table-pane.carded { padding-right: 16px; padding-bottom: 60%; }
    .table-pane { padding: 12px 12px 40px; }
    .card-pane { left: 0; right: 0; top: auto; width: auto; height: 55%; bottom: 0; }
    .bar .from { text-align: left; }
  }
</style>
