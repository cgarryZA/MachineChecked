<script>
  // The Map view: every declaration of the formalisation a point, drawn from the atlas document
  // (`index.atlas`). Its code and its data are fetched only when the view opens
  // (lib/mapload.js, lib/data.js). The map is a display: it shows no status of its own.
  import { untrack, tick } from "svelte";
  import { loadAtlas, loadAtlasText } from "../lib/data.js";
  import { loadMapCode } from "../lib/mapload.js";
  import { route, href } from "../lib/route.svelte.js";
  import MapCard from "./MapCard.svelte";
  let { index } = $props();

  const MODES = [["cluster", "Cluster"], ["steps", "Steps"], ["depth", "Depth"]];
  const ACTS = ["uses", "users", "chain", "depends", "dependents"];

  let code = $state.raw(null), A = $state.raw(null), text = $state.raw(null), textError = $state(null);
  let error = $state(null), noGL = $state(null);
  let host = $state(), left = $state(), right = $state(), bar = $state();
  let scene = $state.raw(null);
  let mode = $state(["steps", "depth"].includes(route.color) ? route.color : "cluster");
  let labels = $state(true), edges = $state(false), grey = $state(false), chain = $state(false);
  let focus = $state(-1), selected = $state(-1), act = $state(null), open = $state(false);
  let q = $state(""), cursor = $state(0), hover = $state(null);
  let dark = $state(matchMedia("(prefers-color-scheme: dark)").matches);
  let phone = $state(matchMedia("(max-width: 820px)").matches);
  const fmt = (n) => Number(n).toLocaleString("en-US");
  const plural = (n, one, many = one + "s") => `${fmt(n)} ${n === 1 ? one : many}`;

  Promise.all([loadMapCode(), loadAtlas(index)]).then(([m, doc]) => {
    code = m;
    A = new m.Atlas(doc);
  }).catch((e) => { error = String(e.message || e); });

  // The colours follow the reader's theme and width.
  $effect(() => {
    const scheme = matchMedia("(prefers-color-scheme: dark)"), narrow = matchMedia("(max-width: 820px)");
    const s = () => { dark = scheme.matches; scene?.readTheme(); };
    const w = () => { phone = narrow.matches; };
    scheme.addEventListener("change", s); narrow.addEventListener("change", w);
    return () => { scheme.removeEventListener("change", s); narrow.removeEventListener("change", w); };
  });

  $effect(() => {
    if (!host || !A || !code) return;
    let s;
    try {
      s = code.createScene(host, A, {
        onSelect: (i) => select(i, false),
        onHover: (i, x, y) => { hover = i >= 0 ? { i, x, y } : null; },
      });
    } catch (e) {
      if (e instanceof code.NoWebGL) noGL = e.message; else error = String(e.message || e);
      return;
    }
    scene = s;
    // The browser tests find points through it (web/tests/map.test.mjs).
    host.__scene = s;
    untrack(() => { pad(); if (selected >= 0) flyTo(selected); });
    return () => { s.destroy(); scene = null; };
  });

  const highlight = $derived(A && selected >= 0 && act ? A.highlight(act, selected) : A && chain ? A.longestChain() : null);
  $effect(() => { scene?.set({ mode, labels, edges, grey, focus, selected, highlight }); });

  // A declaration chosen by its link (or by Back and Forward).
  $effect(() => {
    const d = route.decl, m = route.mod;
    if (!A) return;
    untrack(() => {
      const i = d ? A.find(d, m) : -1;
      if (i === selected) return;
      selected = i;
      act = i >= 0 && ACTS.includes(route.hl) ? route.hl : null;
      if (i >= 0) { open = false; flyTo(i); }
    });
  });

  // The statements and docstrings, once a card first opens.
  $effect(() => {
    if (!A || selected < 0 || text || textError) return;
    untrack(() => loadAtlasText(A.doc).then((t) => { text = t ? new code.AtlasText(t, A.n) : null; textError = t ? null : "This map does not carry the Lean text."; },
                                             (e) => { textError = String(e.message || e); }));
  });

  // The room the panels leave the map, so that it is fitted and flown to inside it.
  function pad() {
    if (!scene || !host) return;
    const h = host.getBoundingClientRect();
    const l = left?.getBoundingClientRect(), r = right?.getBoundingClientRect();
    if (phone) scene.setPadding({ l: 12, r: 12, t: bar ? bar.getBoundingClientRect().bottom - h.top + 8 : 12, b: r && selected >= 0 ? h.bottom - r.top + 8 : 12 });
    else scene.setPadding({ l: l ? l.right - h.left + 12 : 16, r: r && selected >= 0 ? h.right - r.left + 12 : 24, t: 20, b: 20 });
    const boxes = [...(left?.children || []), ...(right?.children || [])].map((e) => e.getBoundingClientRect())
      .filter((b) => b.width && b.height).map((b) => ({ l: b.left - h.left, r: b.right - h.left, t: b.top - h.top, b: b.bottom - h.top }));
    scene.setObstacles(boxes);
  }
  $effect(() => {
    if (!left || !right || !scene) return;
    selected >= 0; open;
    const ro = new ResizeObserver(() => pad());
    ro.observe(left); ro.observe(right);
    for (const e of [...left.children, ...right.children]) ro.observe(e);
    return () => ro.disconnect();
  });
  $effect(() => { selected; phone; open; requestAnimationFrame(pad); });

  function link(i, a = act, m = mode) {
    const query = new URLSearchParams();
    if (i >= 0) { query.set("decl", A.name[i]); if (A.ambiguous(i)) query.set("mod", A.moduleOf(i)); }
    if (m !== "cluster") query.set("color", m);
    if (i >= 0 && a) query.set("hl", a);
    const s = query.toString();
    return href(index.release, "map") + (s ? "?" + s : "");
  }
  // Choosing a declaration is a step of the reader's history; a colouring or a highlight only
  // changes the link of the step.
  function select(i, fly) {
    if (i !== selected) act = null;
    selected = i;
    if (i >= 0) open = false;
    if (location.hash !== link(i)) location.hash = link(i);
    if (i >= 0 && fly) flyTo(i);
  }
  // Flies once the card is drawn, so that the declaration lands in the room it leaves.
  function flyTo(i) { tick().then(() => { pad(); scene?.flyTo(i); }); }
  function remember() { if (A) history.replaceState(history.state, "", link(selected)); }
  function setMode(m) { mode = m; remember(); }
  function setAct(a) { act = act === a ? null : a; remember(); }
  const hrefOf = (j) => link(j, null);

  const hits = $derived(A && q.trim().length >= 2 ? A.search(q, 40) : []);
  $effect(() => { hits; cursor = 0; });
  function key(e) {
    if (!hits.length) { if (e.key === "Escape") q = ""; return; }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      cursor = (cursor + (e.key === "ArrowDown" ? 1 : hits.length - 1)) % hits.length;
      requestAnimationFrame(() => document.getElementById(`map-hit-${cursor}`)?.scrollIntoView({ block: "nearest" }));
    } else if (e.key === "Enter") { e.preventDefault(); pick(hits[cursor]); }
    else if (e.key === "Escape") { e.preventDefault(); q = ""; }
  }
  function pick(i) { q = ""; select(i, true); }

  const palette = $derived(code && A ? code.clusterPalette(A.clusters.length, dark) : []);
  const swatch = (k) => (palette[k] ? `rgb(${palette[k].join(",")})` : "var(--faint)");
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
  const unusedLabel = $derived(A ? `${plural(counts.unused, "declaration")} used by none of the ${plural(A.main.length, "main result")} (${basis})` : "");
  const ramp = $derived(code && mode !== "cluster" ? code.rampStops(mode, dark) : null);
  const pinned = $derived(A?.doc.project?.commit ? A.doc.project.commit.slice(0, 12) : null);
</script>

<div class="map-view" class:phone>
  {#if error}
    <p class="state" role="alert">The map could not be shown: {error}</p>
  {:else if !A}
    <p class="state muted">Loading the map…</p>
  {:else}
    <div class="map-canvas" bind:this={host}></div>
    {#if noGL}
      <p class="state nogl" role="alert">{noGL}</p>
    {/if}
    {#if hover && hover.i !== selected}
      <div class="tip" style:left={`${Math.min(hover.x + 14, (host?.clientWidth || 400) - 260)}px`} style:top={`${hover.y + 14}px`}>
        {A.short[hover.i]}<small>{A.kindOf(hover.i)} · {A.clusterOf(hover.i)?.label}</small>
      </div>
    {/if}

    <div class="col left" class:open bind:this={left}>
      <section class="card head-card" bind:this={bar}>
        <div class="head">
          <h1>{A.doc.project?.name || "Map"}</h1>
          <button class="icon-btn more" type="button" aria-expanded={open} aria-label="Show the map's options" onclick={() => (open = !open)}>
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11" /></svg>
          </button>
        </div>
        <p class="counts"><b>{fmt(counts.declarations)}</b> declarations · <b>{fmt(counts.dependencies)}</b> uses between them</p>
        <div class="search">
          <input type="search" bind:value={q} onkeydown={key} autocomplete="off" spellcheck="false" placeholder="Find a declaration"
            aria-label="Find a declaration on the map" role="combobox" aria-expanded={hits.length > 0} aria-controls="map-hits"
            aria-activedescendant={hits.length ? `map-hit-${cursor}` : undefined} />
          {#if hits.length}
            <ul id="map-hits" class="hits" role="listbox" aria-label="Declarations found">
              {#each hits as i, k (i)}
                <li id={`map-hit-${k}`} role="option" aria-selected={k === cursor}>
                  <button type="button" tabindex="-1" onmousedown={(e) => { e.preventDefault(); pick(i); }}>
                    <span class="nm">{A.short[i]}</span><small>{A.namespace[i]} · {A.kindOf(i)} · used by {fmt(A.usedByCount[i])}</small>
                  </button>
                </li>
              {/each}
            </ul>
          {/if}
        </div>
        <div class="fold">
          <p class="eyebrow">Colour by</p>
          <div class="seg" role="group" aria-label="Colour the map by">
            {#each MODES as [m, label]}
              <button type="button" aria-pressed={mode === m} disabled={m === "steps" && !hasMain} onclick={() => setMode(m)}>{label}</button>
            {/each}
          </div>
          {#if ramp}
            <div class="ramp" data-ramp={mode}>
              <i style:background={`linear-gradient(90deg, ${ramp.join(",")})`}></i>
              {#if mode === "steps"}
                <div><span>a main result</span><span>{plural(counts.max_steps, "step")} from one</span></div>
                <div class="unreached"><i></i><span>used by none of the main results</span></div>
              {:else}
                <div><span>rests on nothing in the project</span><span>a chain of {fmt(counts.max_depth)} beneath it</span></div>
              {/if}
            </div>
          {/if}
          <p class="eyebrow">Show</p>
          <div class="checks">
            <label><input type="checkbox" bind:checked={labels} /> Labels</label>
            <label><input type="checkbox" bind:checked={edges} /> Every use</label>
            <label><input type="checkbox" bind:checked={chain} disabled={!A.chain.length} /> Longest chain</label>
            <label><input type="checkbox" bind:checked={grey} disabled={!hasMain} /> Grey what the main results do not use</label>
          </div>
          <p class="eyebrow">Main results</p>
          {#if hasMain}
            <ul class="mains">
              {#each A.main as m (m)}
                <li><a href={hrefOf(m)} onclick={(e) => { e.preventDefault(); select(m, true); }}>{A.short[m]}</a>{#if m === A.star}<span class="star" title="The first main result, starred on the map"> ★</span>{/if}</li>
              {/each}
            </ul>
            <p class="small muted basis">Main results: {basis}.</p>
          {:else}
            <p class="small muted">No main results are named, so no declaration is measured from them.</p>
          {/if}
        </div>
      </section>
      <section class="card legend fold">
        <p class="eyebrow first">Clusters</p>
        <p class="small muted">Declarations in each cluster, and how many of them the main results use. Choose one to bring it forward.</p>
        <ul class="clusters">
          {#each A.clusters as c, k}
            <li><button type="button" aria-pressed={focus === k} title={c.label} onclick={() => (focus = focus === k ? -1 : k)}>
              <i style:background={swatch(k)} aria-hidden="true"></i><span>{c.label}</span><em>{fmt(c.size)}{hasMain ? ` · ${fmt(c.used)} used` : ""}</em>
            </button></li>
          {/each}
        </ul>
        {#if hasMain}<p class="unused" data-unused>{unusedLabel}</p>{/if}
        <p class="note">An edge means that Lean's term for one declaration mentions the other, in its statement or in its value. It does not show that a declaration states what the paper states: that takes a reviewer.</p>
        <details class="about">
          <summary>About this map</summary>
          <ul>
            <li>Lean project {A.doc.project?.name}{#if pinned} at commit <code>{pinned}</code>{/if}{#if A.doc.project?.dirty}, with uncommitted changes{/if}</li>
            <li>Clusters: {A.doc.clusters?.rule}</li>
            {#if mains?.rule}<li>Main results: {mains.rule}</li>{/if}
            {#if mains?.basis === "saved"}<li>Main results saved{mains.workspace ? ` in workspace ${mains.workspace}` : ""}{mains.by ? ` by ${mains.by}` : ""}{mains.at ? ` at ${mains.at}` : ""}</li>{/if}
            {#if mains?.note}<li>{mains.note}</li>{/if}
            {#if mains?.left_out?.length}<li>Named as main results with no declaration on the map: {mains.left_out.join(", ")}</li>{/if}
            <li>{fmt(counts.generated)} of {fmt(counts.constants)} constants are generated by Lean and folded into the declarations they belong to</li>
            <li>Written by {A.doc.tool?.name} {A.doc.tool?.version} with Lean {A.doc.lean?.version}; layout {A.doc.layout?.version}</li>
          </ul>
        </details>
      </section>
    </div>

    <div class="col right" bind:this={right}>
      {#if selected >= 0}
        <MapCard {A} {index} {text} {textError} i={selected} {act} {setAct} {hrefOf} {swatch} {basis}
          go={(j) => select(j, true)} close={() => select(-1, false)} />
      {/if}
    </div>
  {/if}
</div>

<style>
  .map-view {
    --map-dim: #c4cad2; --map-star: #74d13c; --map-star-edge: #17451f;
    --map-grid: color-mix(in srgb, var(--border) 45%, var(--bg));
    --map-grid-strong: color-mix(in srgb, var(--border) 80%, var(--bg));
    --map-shadow: 0 1px 2px rgba(20, 20, 18, .06), 0 8px 28px rgba(20, 20, 18, .08);
    position: relative; height: 100%; min-height: 420px; overflow: hidden; font-size: 13px; line-height: 1.45;
  }
  @media (prefers-color-scheme: dark) {
    :global(:root:not([data-theme="light"])) .map-view { --map-dim: #3d4442; --map-star: #7fdc45; --map-star-edge: #0e2a14; --map-shadow: 0 1px 2px rgba(0,0,0,.3), 0 10px 30px rgba(0,0,0,.35); }
  }
  :global(:root[data-theme="dark"]) .map-view { --map-dim: #3d4442; --map-star: #7fdc45; --map-star-edge: #0e2a14; --map-shadow: 0 1px 2px rgba(0,0,0,.3), 0 10px 30px rgba(0,0,0,.35); }
  .map-canvas {
    position: absolute; inset: 0; touch-action: none;
    background-color: var(--bg);
    background-image: linear-gradient(var(--map-grid-strong) 1px, transparent 1px), linear-gradient(90deg, var(--map-grid-strong) 1px, transparent 1px),
      linear-gradient(var(--map-grid) 1px, transparent 1px), linear-gradient(90deg, var(--map-grid) 1px, transparent 1px);
    background-size: 120px 120px, 120px 120px, 24px 24px, 24px 24px;
  }
  .map-canvas :global(canvas) { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
  .map-canvas :global(.map-overlay) { cursor: grab; }
  .state { position: absolute; inset: 0; display: grid; place-items: center; margin: 0; padding: 16px; text-align: center; }
  .nogl { pointer-events: none; color: var(--muted); }

  .col { position: absolute; top: 16px; bottom: 16px; display: flex; flex-direction: column; gap: 12px; pointer-events: none; z-index: 2; }
  .left { left: 16px; width: 340px; }
  .right { right: 16px; width: 380px; }
  .card { pointer-events: auto; background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); box-shadow: var(--map-shadow); padding: 14px 16px; min-height: 0; }
  .head-card { flex: none; }
  .legend { overflow-y: auto; flex: 0 1 auto; }
  .head { display: flex; gap: 10px; align-items: flex-start; justify-content: space-between; }
  h1 { font: 600 24px/1.15 var(--serif); overflow-wrap: anywhere; }
  .counts { margin: 6px 0 10px; color: var(--muted); font-variant-numeric: tabular-nums; }
  .counts b { color: var(--text); font-weight: 600; }
  .eyebrow { font: 500 10.5px/1 var(--mono); letter-spacing: .09em; text-transform: uppercase; color: var(--faint); margin: 14px 0 7px; }
  .eyebrow.first { margin-top: 0; }
  .small { font-size: 12.5px; margin: 0 0 8px; }
  .icon-btn { flex: none; width: 32px; min-height: 32px; height: 32px; border: 1px solid var(--border); border-radius: var(--radius); background: var(--surface); color: var(--muted); cursor: pointer; display: grid; place-items: center; padding: 0; }
  .icon-btn:hover { color: var(--text); border-color: var(--faint); }
  .more { display: none; }

  .search { position: relative; }
  .search input { width: 100%; font: 13px var(--mono); padding: 7px 10px; border: 1px solid var(--border); border-radius: var(--radius); }
  .hits { position: absolute; z-index: 5; left: 0; right: 0; top: calc(100% + 4px); margin: 0; padding: 4px; list-style: none; background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); box-shadow: var(--map-shadow); max-height: 320px; overflow-y: auto; }
  .hits button { all: unset; box-sizing: border-box; display: block; width: 100%; padding: 5px 8px; border-radius: 4px; cursor: pointer; }
  .hits .nm { font: 12.5px var(--mono); overflow-wrap: anywhere; }
  .hits small { display: block; color: var(--faint); font-size: 11px; overflow-wrap: anywhere; }
  .hits li[aria-selected="true"] button, .hits button:hover { background: var(--accent-soft); }

  .seg { display: grid; grid-template-columns: repeat(3, 1fr); padding: 2px; gap: 2px; border: 1px solid var(--border); border-radius: var(--radius); background: var(--surface-2); }
  .seg button { border: 0; background: none; color: var(--muted); font-weight: 500; font-size: 12.5px; min-height: 30px; border-radius: 4px; cursor: pointer; }
  .seg button[aria-pressed="true"] { background: var(--accent-soft); color: var(--text); }
  .seg button:disabled { opacity: .45; }
  .ramp { margin-top: 8px; font-size: 11.5px; color: var(--muted); }
  .ramp > i { display: block; height: 8px; border-radius: 2px; margin-bottom: 4px; }
  .ramp div { display: flex; justify-content: space-between; gap: 8px; }
  .ramp .unreached { justify-content: flex-start; align-items: center; margin-top: 4px; }
  .ramp .unreached i { width: 10px; height: 10px; border-radius: 2px; background: var(--map-dim); }
  .checks { display: flex; flex-wrap: wrap; gap: 4px 14px; }
  .checks label { display: inline-flex; gap: 6px; align-items: center; color: var(--muted); cursor: pointer; }
  .checks input { accent-color: var(--accent); margin: 0; min-height: 0; }
  .mains { list-style: none; margin: 0 0 6px; padding: 0; display: grid; gap: 3px; }
  .mains a { font: 12px/1.35 var(--mono); overflow-wrap: anywhere; }
  .star { color: var(--text); }
  .basis { margin: 0; }

  .clusters { list-style: none; margin: 0; padding: 0; display: grid; gap: 1px; }
  .clusters button { all: unset; box-sizing: border-box; width: 100%; display: grid; grid-template-columns: 12px minmax(0, 1fr) auto; gap: 9px; align-items: center; padding: 3px 4px; border-radius: 4px; cursor: pointer; font: 12px var(--mono); }
  .clusters button:hover, .clusters button[aria-pressed="true"] { background: var(--surface-2); }
  .clusters button:focus-visible { outline: 2px solid var(--focus); }
  .clusters i { width: 11px; height: 11px; border-radius: 2px; }
  .clusters span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .clusters em { font-style: normal; color: var(--muted); font-variant-numeric: tabular-nums; white-space: nowrap; }
  .unused { margin: 10px 0 0; padding-top: 10px; border-top: 1px solid var(--border); color: var(--muted); font-variant-numeric: tabular-nums; }
  .note { color: var(--faint); font-size: 11.5px; line-height: 1.45; margin: 12px 0 0; }
  .about { margin-top: 10px; font-size: 11.5px; color: var(--muted); }
  .about summary { cursor: pointer; }
  .about ul { margin: 6px 0 0; padding-left: 16px; display: grid; gap: 3px; }
  .about code { overflow-wrap: anywhere; }

  .tip { position: absolute; z-index: 6; pointer-events: none; background: var(--text); color: var(--bg); font: 11.5px var(--mono); padding: 5px 8px; border-radius: 4px; max-width: 260px; overflow-wrap: anywhere; }
  .tip small { display: block; font: 11px var(--sans); opacity: .8; }

  @media (max-width: 820px) {
    .col { top: 10px; bottom: auto; }
    .left { left: 12px; right: 12px; width: auto; max-height: calc(100% - 20px); }
    .left .card { padding: 10px 12px; }
    h1 { font-size: 19px; }
    .counts { margin: 2px 0 8px; font-size: 12px; }
    .more { display: grid; }
    .left:not(.open) .fold { display: none; }
    .left.open .legend { max-height: 40vh; }
    .right { top: auto; bottom: 10px; left: 12px; right: 12px; width: auto; max-height: 58%; }
  }
</style>
