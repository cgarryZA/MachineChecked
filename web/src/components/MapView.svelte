<script>
  // The Map view: every declaration of the formalisation a point, drawn from the atlas document
  // (`index.atlas`). The view, its code and its data are fetched only when it opens
  // (lib/mapload.js, lib/data.js). The map is a display: it shows no status of its own.
  import { untrack, tick } from "svelte";
  import { loadAtlas, loadAtlasText, shownClaim } from "../lib/data.js";
  import { recordMapExposure } from "../lib/mapgate.svelte.js";
  import * as mapCode from "../lib/map/atlasmap.js";
  import { route, href } from "../lib/route.svelte.js";
  import MapCard from "./MapCard.svelte";
  import MapTable from "./MapTable.svelte";
  import StatusChip from "./StatusChip.svelte";
  let { index } = $props();

  // What an edge is and is not, beside the clusters and the table; the guide says the rest.
  const EDGE_NOTE = "An edge means Lean's term for one declaration mentions the other. It does not show that a declaration states what the paper states: that takes a reviewer.";
  const GUIDE = "https://github.com/cgarryZA/MachineChecked/blob/main/docs/GETTING_STARTED.md#see-the-formalisation-as-a-map";
  const ALL_MODES = [["cluster", "Cluster"], ["steps", "Steps"], ["depth", "Depth"], ["claim", "Claim"]];
  const ACTS = ["uses", "users", "chain", "depends", "dependents"];

  const code = mapCode;
  let A = $state.raw(null), text = $state.raw(null), textError = $state(null);
  let error = $state(null), noGL = $state(null);
  let host = $state(), left = $state(), right = $state(), bar = $state();
  let scene = $state.raw(null);
  let mode = $state(["steps", "depth", "claim"].includes(route.color) ? route.color : "cluster");
  let labels = $state(true), edges = $state(true), grey = $state(false), chain = $state(false);
  let focus = $state(-1), selected = $state(-1), act = $state(null), open = $state(false);
  let q = $state(""), cursor = $state(0), hover = $state(null), said = $state("");
  // The table instead of the drawing: chosen, or where WebGL is not available.
  let asTable = $state(route.as === "table");
  const table = $derived(asTable || !!noGL);
  // The presentation view: nothing but the map, with a caption unless it is bare (`&present`).
  const present = $derived(table ? null : route.present);
  let caption = $state();
  // The map's look: a night sky by default, whatever the reader's theme; the address's `theme`
  // wins, else the viewer's last choice, kept in this browser when it can be.
  const LOOK_KEY = "machinechecked-map-look";
  const storedLook = () => { try { const v = localStorage.getItem(LOOK_KEY); return v === "light" || v === "dark" ? v : null; } catch { return null; } };
  let look = $state(route.look || storedLook() || "dark");
  $effect(() => { if (route.look) look = route.look; });
  const dark = $derived(look === "dark");
  function setLook(l) {
    look = l;
    try { localStorage.setItem(LOOK_KEY, l); } catch { /* the choice is not kept */ }
    remember();
  }
  $effect(() => { look; untrack(() => tick().then(() => scene?.readTheme())); });
  let phone = $state(matchMedia("(max-width: 820px)").matches);
  const fmt = (n) => Number(n).toLocaleString("en-US");
  const plural = (n, one, many = one + "s") => `${fmt(n)} ${n === 1 ? one : many}`;

  loadAtlas(untrack(() => index)).then((doc) => { A = new code.Atlas(doc); }).catch((e) => { error = String(e.message || e); });

  // The colours follow the reader's theme and width.
  $effect(() => {
    const narrow = matchMedia("(max-width: 820px)");
    const w = () => { phone = narrow.matches; };
    narrow.addEventListener("change", w);
    return () => narrow.removeEventListener("change", w);
  });

  $effect(() => {
    if (!host || !A || !code) return;
    let s;
    try {
      s = code.createScene(host, A, {
        onSelect: (i) => select(i, false),
        onHover: (i, x, y) => { hover = i >= 0 ? { i, x, y } : null; },
        onKey: mapKey,
        onLost: () => { noGL = "The browser stopped drawing the map, so its declarations are listed instead."; },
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

  // The claims that name declarations of the map, each with its record as the claim's page shows
  // it. With none, the claim colouring is not offered.
  const join = $derived(A ? new code.ClaimJoin(A, (id) => { const c = index.claims?.find((x) => x.id === id); return c ? shownClaim(c) : null; }) : null);
  const MODES = $derived(ALL_MODES.filter(([m]) => m !== "claim" || join?.any));
  $effect(() => { if (join && !join.any && mode === "claim") mode = "cluster"; });
  // A claim whose declarations and everything they depend on are shown (`?for=`).
  let claimFor = $state(route.forClaim);
  $effect(() => { claimFor = route.forClaim; });
  const focusClaim = $derived(join && claimFor ? join.highlight(claimFor) : null);
  const highlight = $derived(A && selected >= 0 && act ? A.highlight(act, selected) : focusClaim ? focusClaim : A && chain ? A.longestChain() : null);
  $effect(() => { scene?.set({ mode, labels, edges, grey, focus, selected, highlight, claimKind: join?.kind }); });
  // Opened for a claim, the map fits what it shows.
  let flownFor = null;
  $effect(() => {
    const f = focusClaim;
    if (!f || !scene || flownFor === f.claim.id || selected >= 0) return;
    flownFor = f.claim.id;
    untrack(() => tick().then(() => { pad(); scene?.fitTo(f.nodes); }));
  });
  const claimWord = (c) => c.record.number || c.id;
  const claimHref = (c) => href(index.release, "read", c.record.paper, c.id);
  // The statuses the claim colouring shows, each once, with how many claims have it.
  const statuses = $derived.by(() => {
    if (!join) return [];
    const out = new Map();
    for (const c of join.claims) {
      const k = c.record.status_code;
      if (!out.has(k)) out.set(k, { record: c.record, claims: 0 });
      out.get(k).claims++;
    }
    return [...out.values()];
  });
  const kindCounts = $derived(join ? join.counts() : new Map());
  const perCluster = $derived(join?.any ? join.perCluster() : null);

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

  // A card opened in a review session records that the reviewer saw the Lean of the claims that
  // name its declaration (lib/mapgate.svelte.js).
  const exposed = new Set();
  $effect(() => {
    if (!join || selected < 0) return;
    const ids = join.of(selected).map((x) => x.claim.id).filter((id) => !exposed.has(id));
    if (!ids.length) return;
    ids.forEach((id) => exposed.add(id));
    untrack(() => recordMapExposure(ids));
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
    if (present) {
      const c = caption?.getBoundingClientRect();
      scene.setPadding({ l: 40, r: 40, t: 40, b: c ? h.bottom - c.top + 16 : 40 });
      scene.setObstacles(c ? [{ l: c.left - h.left, r: c.right - h.left, t: c.top - h.top, b: c.bottom - h.top }] : []);
      return;
    }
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
  // Entering or leaving the presentation shows the whole map again, unless the reader has moved it.
  $effect(() => {
    present;
    untrack(() => tick().then(() => { pad(); if (scene && !scene.moved) scene.fit(false); }));
  });
  function setPresent(on, bare = false) {
    const to = link(selected, act, mode, on ? (bare ? "bare" : "caption") : null);
    if (location.hash !== to) location.hash = to;
  }
  // Leaving the presentation puts the focus back on the button that opens it.
  let wasPresent = false;
  $effect(() => {
    const now = !!present;
    if (wasPresent && !now) tick().then(() => document.querySelector(".map-view .present-btn")?.focus());
    wasPresent = now;
  });
  // P presents the map (or leaves), Esc leaves; not while typing.
  $effect(() => {
    const onKey = (e) => {
      if (e.altKey || e.ctrlKey || e.metaKey || table) return;
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || "")) return;
      if (e.key === "p" || e.key === "P") { e.preventDefault(); setPresent(!present); }
      else if (e.key === "Escape" && present) { e.preventDefault(); e.stopPropagation(); setPresent(false); }
    };
    addEventListener("keydown", onKey, true);
    return () => removeEventListener("keydown", onKey, true);
  });

  function link(i, a = act, m = mode, p = present) {
    const query = new URLSearchParams();
    if (i >= 0) { query.set("decl", A.name[i]); if (A.ambiguous(i)) query.set("mod", A.moduleOf(i)); }
    if (m !== "cluster") query.set("color", m);
    if (i >= 0 && a) query.set("hl", a);
    if (asTable) query.set("as", "table");
    if (claimFor) query.set("for", claimFor);
    if (p) query.set("present", p === "bare" ? "bare" : "");
    if (route.look) query.set("theme", look);
    const s = query.toString();
    return href(index.release, "map") + (s ? "?" + s : "");
  }
  // Choosing a declaration is a step of the reader's history; a colouring or a highlight only
  // changes the link of the step.
  function select(i, fly, focusCard = false) {
    if (i !== selected) act = null;
    selected = i;
    if (i >= 0) { open = false; said = `${A.short[i]}: ${A.kindOf(i)} in cluster ${A.clusterOf(i)?.label ?? ""}`; }
    if (location.hash !== link(i)) location.hash = link(i);
    if (i >= 0 && fly && !table) flyTo(i);
    // Chosen from a list, the card takes the focus, so that the keyboard goes on from there.
    if (i >= 0 && focusCard) tick().then(() => document.querySelector(".map-card h2")?.focus());
  }
  function showTable(on) { asTable = on; remember(); }
  // The map's keys, while it has the focus: those of the scene, then N for the next declaration in
  // view (Shift+N the one before) and Esc to close the card.
  function mapKey(e) {
    if (!scene || e.altKey || e.ctrlKey || e.metaKey) return;
    if (scene.key(e)) { e.preventDefault(); return; }
    if (e.key === "n" || e.key === "N") {
      const j = scene.nextInView(selected, e.shiftKey);
      if (j >= 0) select(j, false);
      e.preventDefault();
    } else if (e.key === "Escape" && selected >= 0) { select(-1, false); e.preventDefault(); }
  }
  // Flies once the card is drawn, so that the declaration lands in the room it leaves.
  function flyTo(i) { tick().then(() => { pad(); scene?.flyTo(i); }); }
  function remember() { if (A) history.replaceState(history.state, "", link(selected)); }
  function setMode(m) { mode = m; remember(); }
  // A highlight chosen on the card is shown whole: the map fits what it draws.
  function setAct(a) {
    act = act === a ? null : a;
    remember();
    if (act && selected >= 0 && !table) tick().then(() => { if (highlight?.nodes?.length) scene?.fitTo([selected, ...highlight.nodes]); });
  }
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

  const palette = $derived(code && A ? code.clusterPalette(A.clusters, A.doc.clusters?.families, dark) : []);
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
  // The main results "used" and "unused" are relative to, named wherever either is counted.
  const mainsPhrase = $derived(A ? `the ${plural(A.main.length, "main result")} (${basis})` : "");
  const unusedLabel = $derived(A ? `${plural(counts.unused, "declaration")} used by none of ${mainsPhrase}` : "");
  const ramp = $derived(code && (mode === "steps" || mode === "depth") ? code.rampStops(mode, dark) : null);
  const pinned = $derived(A?.doc.project?.commit ? A.doc.project.commit.slice(0, 12) : null);
</script>

<div class="map-view" class:phone data-look={look}>
  {#if error}
    <p class="state" role="alert">The map could not be shown: {error}</p>
  {:else if !A}
    <p class="state muted">Loading the map…</p>
  {:else}
    <p class="sr-only" aria-live="polite">{said}</p>
    {#if table}
      <div class="table-pane" class:carded={selected >= 0}>
        <header class="table-head">
          <h1>{A.doc.project?.name || "Map"}</h1>
          <p class="counts"><b>{fmt(counts.declarations)}</b> declarations · <b>{fmt(counts.dependencies)}</b> uses between them{hasMain ? " · " + unusedLabel : ""}</p>
          {#if noGL}<p class="nogl" role="status">{noGL}</p>
          {:else}<button class="switch" type="button" onclick={() => showTable(false)}>Show the map</button>{/if}
        </header>
        <MapTable {A} {selected} {hrefOf} {swatch} {hasMain} choose={(i) => select(i, false, true)} />
        <p class="note" data-map-note>{EDGE_NOTE} <a href={GUIDE} target="_blank" rel="noopener">What the map shows ↗</a></p>
      </div>
    {:else}
    <!-- The map takes a tab stop and its own keys (an application, to a screen reader); its
         content is in the table and the card, which are reached without it. -->
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <div class="map-canvas" bind:this={host} tabindex="0" role="application" aria-roledescription="map"
      aria-label={`Map of ${fmt(counts.declarations)} declarations. Arrow keys move it, plus and minus zoom, 0 shows it all, N chooses the next declaration in view.`}></div>
    {/if}
    {#if present}
      {#if present !== "bare"}
        <div class="caption" bind:this={caption} data-caption>
          <b>{A.doc.project?.name || "Map"}</b>
          <span>{plural(counts.declarations, "declaration")} · {plural(counts.dependencies, "dependency", "dependencies")}{A.doc.project?.repository ? ` · ${A.doc.project.repository}` : ""}</span>
        </div>
      {/if}
      <button class="leave" type="button" onclick={() => setPresent(false)}>Leave the presentation (Esc)</button>
    {/if}
    {#if !table && !present && hover && hover.i !== selected}
      <div class="tip" style:left={`${Math.min(hover.x + 14, (host?.clientWidth || 400) - 260)}px`} style:top={`${hover.y + 14}px`}>
        {A.short[hover.i]}<small>{A.kindOf(hover.i)} · {A.clusterOf(hover.i)?.label}</small>
      </div>
    {/if}

    {#if !table && !present}
    <div class="col left" class:open bind:this={left}>
      <section class="card head-card" bind:this={bar}>
        <div class="head">
          <h1>{A.doc.project?.name || "Map"}</h1>
          <button class="icon-btn more" type="button" aria-expanded={open} aria-label="Show the map's options" onclick={() => (open = !open)}>
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11" /></svg>
          </button>
        </div>
        <p class="counts"><b>{fmt(counts.declarations)}</b> declarations · <b>{fmt(counts.dependencies)}</b> uses between them</p>
        <div class="switches">
          <button class="switch" type="button" onclick={() => showTable(true)}>Show as a table</button>
          <button class="switch look-btn" type="button" aria-pressed={!dark} onclick={() => setLook(dark ? "light" : "dark")} title="Draw the map dark, as a night sky, or light, on paper">{dark ? "Light" : "Dark"}</button>
          <button class="switch present-btn" type="button" onclick={() => setPresent(true)} title="Only the map and a caption, for a talk or a picture; Esc leaves">Present <kbd>P</kbd></button>
        </div>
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
          <div class="seg" role="group" aria-label="Colour the map by" style:grid-template-columns={`repeat(${MODES.length}, 1fr)`}>
            {#each MODES as [m, label]}
              <button type="button" aria-pressed={mode === m} disabled={m === "steps" && !hasMain} onclick={() => setMode(m)}>{label}</button>
            {/each}
          </div>
          {#if mode === "claim"}
            <div class="claim-legend" data-ramp="claim">
              <p class="small muted">A declaration a claim names takes the claim's status, as its page shows it. What they rest on is marked as used by them.</p>
              <ul>
                {#each statuses as s (s.record.status_code)}
                  <li><StatusChip record={s.record} small /><em>{plural(s.claims, "claim")}</em></li>
                {/each}
                {#if kindCounts.get("several")}<li><i style:background="var(--text)" aria-hidden="true"></i><span>named by claims with different statuses</span><em>{fmt(kindCounts.get("several"))}</em></li>{/if}
                <li><i style:background="color-mix(in srgb, var(--text) 45%, var(--bg))" aria-hidden="true"></i><span>used by the declarations of a claim</span><em>{fmt(kindCounts.get("support") || 0)}</em></li>
                <li><i style:background={code.MARKS[dark ? "dark" : "light"].dim} aria-hidden="true"></i><span>neither</span></li>
              </ul>
            </div>
          {/if}
          {#if ramp}
            <div class="ramp" data-ramp={mode}>
              <i style:background={`linear-gradient(90deg, ${ramp.join(",")})`}></i>
              {#if mode === "steps"}
                <div><span>a main result</span><span>{plural(counts.max_steps, "step")} from one</span></div>
                <div class="unreached"><i style:background={code.MARKS[dark ? "dark" : "light"].dim}></i><span>used by none of {mainsPhrase}</span></div>
              {:else}
                <div><span>rests on nothing in the project</span><span>a chain of {fmt(counts.max_depth)} beneath it</span></div>
              {/if}
            </div>
          {/if}
          <p class="eyebrow">Show</p>
          <div class="checks">
            <label><input type="checkbox" bind:checked={labels} /> Labels</label>
            <label><input type="checkbox" bind:checked={edges} /> Every use</label>
            <label><input type="checkbox" bind:checked={chain} disabled={!A.chain.length} onchange={() => { if (chain) tick().then(() => scene?.fitTo(A.chain)); }} /> Longest chain</label>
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
          <p class="small muted keys">With the map focused: arrow keys move it, <kbd>+</kbd> and <kbd>−</kbd> zoom, <kbd>0</kbd> shows it all, <kbd>N</kbd> chooses the next declaration in view (<kbd>Shift</kbd>+<kbd>N</kbd> the one before) and <kbd>Esc</kbd> closes its card.</p>
        </div>
      </section>
      <section class="card legend fold">
        <p class="eyebrow first">Clusters</p>
        <p class="small muted" data-cluster-note>Declarations in each cluster{hasMain ? `, and how many of them ${mainsPhrase} ${A.main.length === 1 ? "uses" : "use"}` : ""}. Choose one to bring it forward.</p>
        <ul class="clusters">
          {#each A.clusters as c, k}
            <li><button type="button" aria-pressed={focus === k} title={c.label} onclick={() => (focus = focus === k ? -1 : k)}>
              <i style:background={swatch(k)} aria-hidden="true"></i><span>{c.label}</span><em>{fmt(c.size)}{#if hasMain}{" · " + fmt(c.used) + " used"}<span class="sr-only">{" by " + mainsPhrase}</span>{/if}{perCluster?.[k] ? ` · ${plural(perCluster[k], "claim")}` : ""}</em>
            </button></li>
          {/each}
        </ul>
        {#if hasMain}<p class="unused" data-unused>{unusedLabel}</p>{/if}
        <p class="note" data-map-note>{EDGE_NOTE} <a href={GUIDE} target="_blank" rel="noopener">What the map shows ↗</a></p>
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
    {/if}

    <div class="col right" class:gone={!!present} bind:this={right}>
      {#if selected >= 0}
        <MapCard {A} {index} {text} {textError} i={selected} {act} {setAct} {hrefOf} {swatch} {basis} {join} {claimHref}
          {table} go={(j) => select(j, true, true)} close={() => select(-1, false)} />
      {:else if claimFor}
        <section class="card claim-focus" aria-label="Claim shown on the map" data-claim={claimFor}>
          {#if focusClaim}
            {@const c = focusClaim.claim}
            <div class="cf-top"><h2><a href={claimHref(c)}>{claimWord(c)}</a></h2>
              <button class="close" type="button" aria-label="Stop showing the claim" onclick={() => { claimFor = null; remember(); }}>×</button></div>
            <StatusChip record={c.record} />
            <p class="small muted">Its declarations, and the {plural(focusClaim.nodes.length - c.decls.length, "declaration")} they depend on, are drawn on the map.</p>
            <ul class="cf-decls">
              {#each c.roles as [j, role]}
                <li><a href={hrefOf(j)} onclick={(e) => { e.preventDefault(); select(j, true, true); }} title={A.name[j]}>{A.name[j]}</a> <small>{code.ROLES[role] || role}</small></li>
              {/each}
            </ul>
            <p class="small"><a href={claimHref(c)}>Open its comparison</a></p>
          {:else}
            <p class="small">The claim <code>{claimFor}</code> names no declaration of this map.</p>
            <button class="switch" type="button" onclick={() => { claimFor = null; remember(); }}>Close</button>
          {/if}
        </section>
      {/if}
    </div>
  {/if}
</div>

<style>
  /* The map has its own look, dark (a night sky) or light (paper), whatever the reader's theme:
     inside it the reader's colour variables take the look's values, so that its panels, cards
     and status chips are drawn for it. */
  .map-view {
    position: relative; height: 100%; min-height: 420px; overflow: hidden; font-size: 13px; line-height: 1.45;
    background: var(--map-sky); color: var(--text);
  }
  .map-view[data-look="dark"] {
    --map-sky: #0a1222; --map-sky-2: #0f1a31; --map-ink: #e9eef7; --map-ink-2: #a9b5c9; --map-ink-3: #6d7b93; --map-gold: #e9c46a;
    --map-shadow: 0 18px 50px rgba(0, 0, 0, .45);
    --bg: #0a1222; --surface: #111b2f; --surface-2: #17233b; --text: #e9eef7; --muted: #a9b5c9; --faint: #98a4b8;
    --border: #26344d; --accent: #e9c46a; --on-accent: #1a1405; --accent-soft: rgba(233, 196, 106, .16); --focus: #e9c46a;
    --st-accepted: #5cbf86; --st-proved: #6f9fdc; --st-refuted: #b38ad8; --st-open: #e0a84a; --st-malformed: #e07070;
    --st-unspecified: #8d8a82; --st-out-of-scope: #4a4e4c; --tier-violation: #e07070; --tier-warning: #e0a84a; --tier-obligation: #6f9fdc;
    color-scheme: dark;
  }
  .map-view[data-look="light"] {
    --map-sky: #f6f4ee; --map-sky-2: #fbfaf6; --map-ink: #141a27; --map-ink-2: #4c5567; --map-ink-3: #8a909d; --map-gold: #946300;
    --map-shadow: 0 14px 40px rgba(20, 30, 52, .14);
    --bg: #f6f4ee; --surface: #ffffff; --surface-2: #f0ede6; --text: #141a27; --muted: #4c5567; --faint: #5f6573;
    --border: #dcd8ce; --accent: #946300; --on-accent: #ffffff; --accent-soft: rgba(148, 99, 0, .12); --focus: #946300;
    --st-accepted: #2e7d4f; --st-proved: #2f5f9e; --st-refuted: #7a4ea3; --st-open: #b7791f; --st-malformed: #b33a3a;
    --st-unspecified: #8d8a82; --st-out-of-scope: #c9c5bb; --tier-violation: #b33a3a; --tier-warning: #8a5b14; --tier-obligation: #2f5f9e;
    color-scheme: light;
  }
  .map-canvas {
    position: absolute; inset: 0; touch-action: none;
    background: radial-gradient(120% 90% at 55% 45%, var(--map-sky-2), var(--map-sky) 70%);
  }
  .map-canvas :global(.map-labels) { position: absolute; inset: 0; overflow: hidden; pointer-events: none; }
  .map-canvas :global(.map-labels span) {
    position: absolute; left: 0; top: 0; white-space: nowrap; will-change: transform;
    text-shadow: 0 0 2px var(--map-sky), 0 0 5px var(--map-sky), 0 0 10px var(--map-sky);
  }
  .map-canvas :global(.l-cluster) { font: 500 9px/11px var(--sans); letter-spacing: .1em; text-transform: uppercase; }
  .map-canvas :global(.l-star) { font: 600 13.5px/16px var(--serif); color: var(--map-gold); letter-spacing: .005em; }
  .map-canvas :global(.l-name) { font: 400 9.5px/12px var(--mono); color: var(--map-ink-2); }
  .map-canvas :global(.map-labels.quiet .l-cluster), .map-canvas :global(.l-name.quiet) { opacity: .45; }
  .map-canvas :global(canvas) { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
  .map-canvas :global(.map-overlay) { cursor: grab; }
  .state { position: absolute; inset: 0; display: grid; place-items: center; margin: 0; padding: 16px; text-align: center; }
  .nogl { color: var(--muted); margin: 0; }
  .map-canvas:focus-visible { outline: 2px solid var(--focus); outline-offset: -3px; }
  .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
  .switch { justify-self: start; border: 1px solid var(--border); border-radius: var(--radius); background: var(--surface); color: var(--text); padding: 3px 10px; min-height: 30px; font-size: 12.5px; cursor: pointer; margin: 0 0 10px; }
  .switch:hover { border-color: var(--faint); }
  .col.gone { display: none; }
  .switches { display: flex; flex-wrap: wrap; gap: 6px; }
  .switch kbd { font: 10.5px var(--mono); padding: 0 4px; border: 1px solid var(--border); border-radius: 3px; margin-left: 4px; color: var(--muted); }
  .caption { position: absolute; left: 32px; bottom: 26px; pointer-events: none; z-index: 2; }
  .caption b { display: block; font: 400 22px/1.2 var(--serif); }
  .caption span { display: block; margin-top: 6px; font: 500 10.5px/1.4 var(--mono); letter-spacing: .12em; text-transform: uppercase; color: var(--muted); }
  /* Reached from the keyboard; seen only while it has the focus, so that no control is in a picture. */
  .leave { position: absolute; top: 12px; right: 12px; z-index: 3; opacity: 0; pointer-events: none; padding: 4px 10px; border: 1px solid var(--border); border-radius: var(--radius); background: var(--surface); color: var(--text); }
  .leave:focus-visible { opacity: 1; pointer-events: auto; }
  .table-pane { position: absolute; inset: 0; overflow-x: hidden; overflow-y: auto; padding: 18px 16px 40px; display: grid; grid-template-columns: minmax(0, 1fr); align-content: start; gap: 12px; }
  .table-pane.carded { padding-right: 412px; }
  .table-head { display: grid; gap: 4px; }
  .table-head .counts { margin: 0; }
  .claim-legend ul { list-style: none; margin: 6px 0 0; padding: 0; display: grid; gap: 4px; }
  .claim-legend li { display: flex; gap: 8px; align-items: center; font-size: 12px; color: var(--muted); }
  .claim-legend li > i { width: 10px; height: 10px; border-radius: 50%; flex: none; }
  .claim-legend em { margin-left: auto; font-style: normal; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .claim-legend .small { margin: 8px 0 0; }
  .claim-focus { display: grid; gap: 8px; justify-items: start; }
  .cf-top { display: flex; justify-content: space-between; width: 100%; align-items: flex-start; }
  .cf-top h2 { font: 600 17px/1.3 var(--serif); }
  .claim-focus .close { border: 0; background: none; color: var(--muted); font-size: 20px; width: 32px; min-height: 32px; cursor: pointer; }
  .cf-decls { list-style: none; margin: 0; padding: 0; display: grid; gap: 3px; }
  .cf-decls a { font: 12.5px var(--mono); overflow-wrap: anywhere; }
  .cf-decls small { color: var(--faint); }
  .keys kbd { font: 11px var(--mono); padding: 0 4px; border: 1px solid var(--border); border-radius: 3px; background: var(--surface-2); }
  .keys { margin-top: 10px; }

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
  .ramp .unreached i { width: 10px; height: 10px; border-radius: 2px; }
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
    .table-pane.carded { padding-right: 12px; padding-bottom: 60%; }
    .table-pane { padding: 12px 12px 40px; }
  }
</style>
