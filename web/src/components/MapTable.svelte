<script>
  // The map's declarations as a table: the same facts the map draws, sortable and filterable,
  // each row opening the same card. It is the view where WebGL is not available.
  let { A, selected, hrefOf, choose, swatch, hasMain, changes = null } = $props();

  const PAGE = 200;
  const fmt = (n) => Number(n).toLocaleString("en-US");
  const uses = (i) => A.usesOff[i + 1] - A.usesOff[i];
  // Each column: its key, heading, value of a row, and whether it is a number.
  const COLUMNS = [
    ["name", "Declaration", (i) => A.name[i], false],
    ["kind", "Kind", (i) => A.kindOf(i), false],
    ["cluster", "Cluster", (i) => A.clusterOf(i)?.label ?? "", false],
    ["uses", "Uses", uses, true],
    ["users", "Used by", (i) => A.usedByCount[i], true],
    ["depth", "Depth", (i) => A.depth[i], true],
    ["steps", "Steps from a main result", (i) => A.steps[i], true],
    ["depends", "Depends on", (i) => A.column("depends_on", i), true],
    ["dependents", "Depended on by", (i) => A.column("depended_on_by", i), true],
  ];
  // With a comparison, what changed since the earlier release, in its words.
  const changeWords = (i) => changes?.of(i)?.words ?? "";
  const columns = $derived([...(hasMain ? COLUMNS : COLUMNS.filter((c) => c[0] !== "steps")),
    ...(changes ? [["change", `Since release ${changes.from}`, changeWords, false]] : [])]);

  let q = $state(""), cluster = $state(""), sortBy = $state("users"), desc = $state(true), page = $state(0);
  const rows = $derived.by(() => {
    const words = q.toLowerCase().trim().split(/\s+/).filter(Boolean);
    const k = cluster === "" ? -1 : Number(cluster);
    const out = [];
    for (let i = 0; i < A.n; i++) {
      if (k >= 0 && A.cluster[i] !== k) continue;
      if (words.length && !words.every((w) => A.lower[i].includes(w))) continue;
      out.push(i);
    }
    const col = columns.find((c) => c[0] === sortBy) || COLUMNS[0], value = col[2], numeric = col[3];
    // Absent values (no main result reaches it) come last whichever the order.
    out.sort((a, b) => {
      const x = value(a), y = value(b);
      if (x == null || y == null) return (x == null) - (y == null) || a - b;
      const d = numeric ? x - y : x < y ? -1 : x > y ? 1 : 0;
      return (desc ? -d : d) || a - b;
    });
    return out;
  });
  $effect(() => { q; cluster; sortBy; desc; page = 0; });
  const pages = $derived(Math.max(1, Math.ceil(rows.length / PAGE)));
  const shown = $derived(rows.slice(page * PAGE, (page + 1) * PAGE));
  function sort(key, numeric) {
    if (sortBy === key) desc = !desc;
    else { sortBy = key; desc = numeric; }
  }
</script>

<div class="map-table">
  <div class="filters">
    <label class="find"><span>Find</span><input type="search" bind:value={q} placeholder="Part of a name" autocomplete="off" spellcheck="false" /></label>
    <label class="in"><span>Cluster</span>
      <select bind:value={cluster}>
        <option value="">Every cluster</option>
        {#each A.clusters as c, k}<option value={String(k)}>{c.label} ({fmt(c.size)})</option>{/each}
      </select>
    </label>
    <p class="count" aria-live="polite">{rows.length === A.n ? `${fmt(A.n)} declarations` : `${fmt(rows.length)} of ${fmt(A.n)} declarations`}{pages > 1 ? `; ${fmt(page * PAGE + 1)}–${fmt(Math.min(rows.length, (page + 1) * PAGE))} shown` : ""}</p>
  </div>
  <div class="scroll">
    <table>
      <caption class="sr-only">Declarations of the map, {COLUMNS.find((c) => c[0] === sortBy)[1].toLowerCase()} {desc ? "largest" : "smallest"} first</caption>
      <thead>
        <tr>
          {#each columns as [key, label, , numeric]}
            <th scope="col" class:num={numeric} aria-sort={sortBy === key ? (desc ? "descending" : "ascending") : "none"}>
              <button type="button" onclick={() => sort(key, numeric)}>{label}{#if sortBy === key}<span aria-hidden="true">{desc ? " ↓" : " ↑"}</span>{/if}</button>
            </th>
          {/each}
        </tr>
      </thead>
      <tbody>
        {#each shown as i (i)}
          <tr class:on={i === selected} data-decl={A.name[i]}>
            <th scope="row">
              <a href={hrefOf(i)} onclick={(e) => { e.preventDefault(); choose(i); }}>{A.short[i]}</a>
              {#if A.namespace[i]}<small>{A.namespace[i]}</small>{/if}
              {#if A.mainSet.has(i)}<small class="main">a main result{i === A.star ? " ★" : ""}</small>{/if}
            </th>
            <td>{A.kindOf(i)}</td>
            <td class="cl"><i style:background={swatch(A.cluster[i])} aria-hidden="true"></i>{A.clusterOf(i)?.label}</td>
            <td class="num">{fmt(uses(i))}</td>
            <td class="num">{fmt(A.usedByCount[i])}</td>
            <td class="num">{fmt(A.depth[i])}</td>
            {#if hasMain}<td class="num">{A.steps[i] == null ? "–" : fmt(A.steps[i])}</td>{/if}
            <td class="num">{fmt(A.column("depends_on", i) ?? 0)}</td>
            <td class="num">{fmt(A.column("depended_on_by", i) ?? 0)}</td>
            {#if changes}<td data-change-cell>{changeWords(i)}</td>{/if}
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
  {#if pages > 1}
    <nav class="pager" aria-label="Pages of the table">
      <button type="button" disabled={page === 0} onclick={() => (page -= 1)}>Previous {PAGE}</button>
      <span>Page {page + 1} of {pages}</span>
      <button type="button" disabled={page >= pages - 1} onclick={() => (page += 1)}>Next {PAGE}</button>
    </nav>
  {/if}
</div>

<style>
  /* The table scrolls sideways inside its own box, never the page. */
  .map-table { display: grid; grid-template-columns: minmax(0, 1fr); gap: 10px; min-width: 0; }
  .filters { display: flex; flex-wrap: wrap; gap: 8px 14px; align-items: end; }
  .filters label { display: grid; gap: 3px; font-size: 12px; color: var(--muted); }
  .filters input, .filters select { font: 13px var(--sans); padding: 5px 8px; border: 1px solid var(--border); border-radius: var(--radius); }
  .find input { font-family: var(--mono); width: min(320px, 100%); }
  .filters label { min-width: 0; max-width: 100%; }
  .in select { max-width: min(320px, 80vw); }
  .count { margin: 0 0 8px; color: var(--muted); font-size: 12.5px; font-variant-numeric: tabular-nums; }
  .scroll { min-width: 0; overflow-x: auto; border: 1px solid var(--border); border-radius: var(--radius); background: var(--surface); }
  table { border-collapse: collapse; width: 100%; font-size: 12.5px; }
  th, td { padding: 5px 9px; border-bottom: 1px solid var(--border); text-align: left; vertical-align: baseline; }
  thead th { position: sticky; top: 0; background: var(--surface-2); font-weight: 500; padding: 0; vertical-align: bottom; }
  thead th.num { max-width: 6.5em; }
  thead th button { all: unset; box-sizing: border-box; display: block; width: 100%; padding: 7px 9px; cursor: pointer; }
  thead th button:focus-visible { outline: 2px solid var(--focus); outline-offset: -2px; }
  th.num, td.num, thead th.num button { text-align: right; font-variant-numeric: tabular-nums; }
  tbody th { font-weight: 400; min-width: 150px; }
  tbody th a { font: 12.5px var(--mono); overflow-wrap: anywhere; }
  tbody th small { display: block; color: var(--faint); font: 11px var(--mono); overflow-wrap: anywhere; }
  tbody th small.main { font-family: var(--sans); color: var(--muted); }
  tr.on { background: var(--accent-soft); }
  .cl { white-space: nowrap; }
  .cl i { display: inline-block; width: 9px; height: 9px; border-radius: 2px; margin-right: 6px; }
  .pager { display: flex; gap: 12px; align-items: center; font-size: 13px; color: var(--muted); }
  .pager button { padding: 4px 10px; border: 1px solid var(--border); border-radius: var(--radius); background: var(--surface); cursor: pointer; }
  .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
</style>
