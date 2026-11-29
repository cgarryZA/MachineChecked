<script>
  // The card of the declaration chosen on the map: its Lean text, where it is, what it uses and
  // what uses it, and the highlights the map can draw from it. Every string comes from the atlas
  // and is shown as text.
  import { AUDIT } from "../lib/data.js";
  import { moduleSourceUrl, sourceLabel, sourceTitle } from "../lib/issue.js";
  import StatusChip from "./StatusChip.svelte";
  import { ROLES } from "../lib/map/claims.js";
  import { paragraphs } from "../lib/map/doc.js";
  let { A, index, text, textError, i, act, setAct, hrefOf, swatch, basis, go, close, table = false, join = null, claimHref, edgesGot = 0, change = null, claimLink = () => null, sinceRelease = null, library = null } = $props();

  const fmt = (n) => Number(n).toLocaleString("en-US");
  const plural = (n, one, many = one + "s") => `${fmt(n)} ${n === 1 ? one : many}`;
  const t = $derived(text ? text.of(i) : null);
  // A map in parts has its dependencies only once a list or a highlight asks for them
  // (`edgesGot` counts their arrival); until then the counts come from its columns.
  const hasUses = $derived(edgesGot >= 0 && A.hasUses), hasUsedBy = $derived(edgesGot >= 0 && A.hasUsedBy);
  const uses = $derived(hasUses ? A.uses(i) : []);
  const users = $derived(hasUsedBy ? A.usedBy(i) : []);
  const inStatement = $derived(hasUses ? A.statementUses(i) : new Set());
  const usesN = $derived(hasUses ? uses.length : A.column("direct_uses", i));
  const usersN = $derived(hasUsedBy ? users.length : A.column("users", i));
  // Whether the half of the dependencies the chosen list walks is here.
  const edges = $derived(!act || (A.constructor.HALF[act] === "uses" ? hasUses : hasUsedBy));
  const steps = $derived(A.steps[i]);
  const lines = $derived(A.lines(i));
  const cluster = $derived(A.clusterOf(i));
  // With other libraries' maps beside this one, everything it depends on and everything that
  // depends on it are counted across the maps shown.
  const dependsOn = $derived(A.libraries ? A.reach(i, false).list.length : A.column("depends_on", i));
  const dependedOnBy = $derived(A.libraries ? A.reach(i, true).list.length : A.column("depended_on_by", i));
  const isMain = $derived(A.mainSet.has(i));
  const hl = $derived(act && edges ? A.highlight(act, i) : null);
  // The claims that name it, each with its status as the claim's page shows it; for another
  // declaration, the claims whose declarations rest on it.
  const named = $derived(join ? join.of(i) : []);
  const usedByClaims = $derived(join && !named.length ? join.usedBy(i) : []);
  const words = (roles) => roles.map((r) => ROLES[r] || r).join(", ");
  // A neighbour's declaration: whose map it is from, and which revision of it.
  const libraryLine = $derived.by(() => {
    if (!library) return "";
    const made = library.project?.commit ? String(library.project.commit) : null, pinned = library.pinned || null, by = library.pinnedBy || "this project";
    const same = made && pinned && (made.startsWith(pinned) || pinned.startsWith(made));
    const repo = library.project?.repository ? `, ${library.project.repository}` : "";
    const which = made && pinned && !same ? `, made from another commit of it (${made.slice(0, 7)}) than the one ${by} was built against (${pinned.slice(0, 7)})`
      : same ? ` at commit ${made.slice(0, 7)}, the one ${by} was built against`
      : made ? ` at commit ${made.slice(0, 7)}; the revision of it ${by} was built against is not recorded` : "";
    return `In the map of ${library.name}${repo}${which}: outside this audit's project, it carries none of this audit's claims or statuses.`;
  });
  // The source at the commit the map was computed from; none outside Git, without a repository,
  // or for a private repository in a published audit.
  const project = $derived({ ...index, project: { ...(index.project || {}), commit: A.doc.project?.commit || null } });
  // A declaration of a neighbouring library's map links to no source here: its own site does.
  const source = $derived(library || (AUDIT && index.project?.repository_private) ? null : moduleSourceUrl(project, A.moduleOf(i), A.column("line", i)));
  // Docstring text: paragraphs, with `code`, **strong** and *emphasis* drawn as such, as text.
  const docParagraphs = $derived(paragraphs(t?.doc));
  const actions = $derived([
    ["uses", "What it uses", usesN == null ? "" : !usesN ? "none" : hasUses ? `${fmt(usesN)} · ${fmt(inStatement.size)} in its statement` : fmt(usesN), usesN === 0],
    ["users", "What uses it", usersN == null ? "" : usersN ? fmt(usersN) : "none", usersN === 0],
    ["chain", "Shortest chain from a main result", steps == null ? "none" : plural(steps, "step"), !(steps > 0)],
    ["depends", "Everything it depends on", dependsOn ? fmt(dependsOn) : "none", !dependsOn],
    ["dependents", "Everything that depends on it", dependedOnBy ? fmt(dependedOnBy) : "none", !dependedOnBy],
  ]);
  const LIST_MAX = 400;
  const listed = $derived.by(() => {
    if (!hl) return [];
    const xs = hl.ordered ? hl.list : hl.list.slice().sort((a, b) => A.usedByCount[b] - A.usedByCount[a] || (A.name[a] < A.name[b] ? -1 : 1));
    return xs.slice(0, LIST_MAX);
  });
  const ACT_NOTE = {
    chain: "From the main result down to this declaration, each using the next.",
    dependents: "What a change to it could reach, through uses; not what would break.",
  };
</script>

<section class="card map-card" aria-label={`Declaration ${A.name[i]}`} data-decl={A.name[i]}>
  <div class="top">
    <div class="names">
      <h2 tabindex="-1">{A.short[i]}</h2>
      {#if A.namespace[i]}<div class="ns">{A.namespace[i]}</div>{/if}
    </div>
    <button class="close" type="button" aria-label="Close the card" onclick={close}>×</button>
  </div>
  {#if t?.doc}
    <div class="doc">
      {#each docParagraphs as runs}
        <p>{#each runs as r}{#if r.mark === "code"}<code>{r.text}</code>{:else if r.mark === "strong"}<strong>{r.text}</strong>{:else if r.mark === "em"}<em>{r.text}</em>{:else}{r.text}{/if}{/each}</p>
      {/each}
    </div>
  {/if}
  {#if t?.statement}
    <pre class="statement">{t.statement}</pre>
    {#if t.cut}<p class="faint small">The statement is cut at 4,000 characters.</p>{/if}
  {:else if !text && !textError}
    <p class="faint small">Loading its statement…</p>
  {:else if textError}
    <p class="faint small">{textError}</p>
  {/if}
  <div class="facts">
    <span>{A.kindOf(i)}{A.column("private", i) ? " (private)" : ""}{lines != null ? ` · ${plural(lines, "line")}` : ""}{isMain ? " · a main result" : ""}{i === A.star ? " ★" : ""}</span>
    {#if steps == null && A.main.length}<span>Used by none of the main results ({basis})</span>{/if}
    <span>module <code>{A.moduleOf(i)}</code></span>
    {#if cluster}<span class="chip"><i style:background={swatch(A.cluster[i])} aria-hidden="true"></i>cluster {cluster.label}</span>{/if}
    {#if source}<a class="src" href={source} target="_blank" rel="noopener" title={sourceTitle(project)}>{sourceLabel(project)}</a>{/if}
  </div>
  {#if named.length}
    <section class="claims" aria-label="Claims that name it">
      <h3>Claims that name it</h3>
      <ul>
        {#each named as x (x.claim.id)}
          <li data-claim={x.claim.id}>
            <a href={claimHref(x.claim)}>{x.claim.record.number || x.claim.id}</a><span class="roles">{words(x.roles)}</span>
            <StatusChip record={x.claim.record} small />
          </li>
        {/each}
      </ul>
    </section>
  {:else if usedByClaims.length}
    <p class="usedby" data-used-by>Used by {#each usedByClaims as c, k (c.id)}{k ? ", " : ""}<a href={claimHref(c)}>{c.record.number || c.id}</a>{/each}<span class="faint">: their Lean rests on it.</span></p>
  {/if}
  {#if library}
    <p class="small" data-outside-library>{libraryLine}</p>
  {/if}
  {#if change}
    <p class="change small" data-change={change.kind}>Since release {sinceRelease}: {change.words}.{#if change.claims?.length}{" "}The change reopens the evidence of{" "}{#each change.claims as id, k (id)}{k ? ", " : ""}{#if claimLink(id)}<a href={claimLink(id)}>{id}</a>{:else}{id}{/if}{/each}.{/if}</p>
  {/if}
  <dl class="stats">
    <div><dt>uses</dt><dd>{usesN == null ? "–" : fmt(usesN)}</dd></div>
    <div><dt>used by</dt><dd>{usersN == null ? "–" : fmt(usersN)}</dd></div>
    <div><dt>steps from a main result</dt><dd>{steps == null ? "–" : fmt(steps)}</dd></div>
    <div><dt>depth</dt><dd>{fmt(A.depth[i])}</dd></div>
  </dl>
  <div class="acts" role="group" aria-label={table ? "List" : "Show on the map"}>
    {#each actions as [key, label, count, off]}
      <button type="button" data-act={key} aria-pressed={act === key} disabled={off} onclick={() => setAct(key)}><span>{label}</span><em>{count}</em></button>
    {/each}
  </div>
  {#if act && !edges}
    <p class="faint small" role="status" data-loading-edges>Loading the map's dependencies, to list them…</p>
  {:else if hl}
    {#if ACT_NOTE[act]}<p class="faint small">{ACT_NOTE[act]}</p>{/if}
    <ul class="list" data-list={act}>
      {#each listed as j (j)}
        <li>
          <i style:background={swatch(A.cluster[j])} aria-hidden="true"></i>
          <a href={hrefOf(j)} onclick={(e) => { e.preventDefault(); go(j); }} title={A.name[j]}>{A.short[j]}</a>
          {#if act === "uses" && inStatement.has(j)}<small>in its statement</small>{/if}
          {#if j === i}<small>this one</small>{/if}
        </li>
      {/each}
    </ul>
    {#if hl.list.length > LIST_MAX}<p class="faint small">and {fmt(hl.list.length - LIST_MAX)} more{table ? "" : ", drawn on the map"}</p>{/if}
  {/if}
  <div class="foot">
    <span>{plural(A.column("external", i) || 0, "constant")} outside the project{A.column("folded", i) ? ` · ${plural(A.column("folded", i), "generated constant")} folded in` : ""}{#if A.column("sorry", i)}{" · mentions "}<code>sorryAx</code>{/if}</span>
  </div>
</section>

<style>
  .map-card { pointer-events: auto; background: var(--map-glass, var(--surface)); border: 1px solid var(--map-line, var(--border)); border-radius: 8px; box-shadow: var(--map-shadow);
    -webkit-backdrop-filter: blur(14px); backdrop-filter: blur(14px); padding: 17px 18px; min-height: 0; overflow-y: auto; flex: 0 1 auto; }
  .top { display: flex; gap: 8px; align-items: flex-start; justify-content: space-between; }
  .names { min-width: 0; }
  h2 { font: 600 15px/1.3 var(--mono); overflow-wrap: anywhere; }
  h2:focus { outline: none; }
  h2:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
  .ns { font: 11.5px var(--mono); color: var(--faint); overflow-wrap: anywhere; margin-top: 2px; }
  .close { flex: none; border: 0; background: none; color: var(--muted); font-size: 20px; line-height: 1; width: 32px; min-height: 32px; cursor: pointer; border-radius: var(--radius); }
  .close:hover { background: var(--surface-2); color: var(--text); }
  .doc { font: 15px/1.5 var(--serif); margin: 10px 0 0; overflow-wrap: anywhere; max-height: 13.5em; overflow-y: auto; }
  .doc p { margin: 0 0 6px; }
  .doc code { font-size: 12.5px; background: var(--surface-2); padding: 1px 4px; border-radius: 3px; }
  .statement { font: 11.5px/1.5 var(--mono); background: var(--surface-2); border-radius: 4px; padding: 8px 10px; margin: 10px 0 0; white-space: pre-wrap; overflow-wrap: anywhere; max-height: 170px; overflow-y: auto; }
  .small { font-size: 12px; margin: 6px 0 0; }
  .facts { margin: 10px 0 0; display: grid; gap: 3px; color: var(--muted); font-size: 12.5px; }
  .facts code { color: var(--text); overflow-wrap: anywhere; }
  .chip { display: inline-flex; gap: 7px; align-items: center; font: 12px var(--mono); color: var(--text); }
  .chip i { width: 9px; height: 9px; border-radius: 2px; flex: none; }
  .src { font-weight: 500; }
  .claims { margin: 12px 0 0; }
  .claims h3 { font: 500 10.5px/1 var(--mono); letter-spacing: .09em; text-transform: uppercase; color: var(--faint); margin: 0 0 6px; }
  .claims ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; }
  .claims li { display: flex; flex-wrap: wrap; gap: 4px 8px; align-items: center; font-size: 13px; }
  .claims .roles { color: var(--muted); font-size: 12px; }
  .usedby { margin: 10px 0 0; font-size: 12.5px; }
  .stats { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin: 12px 0 0; padding: 12px 0; border-block: 1px solid var(--border); }
  .stats div { display: flex; flex-direction: column-reverse; justify-content: flex-end; }
  .stats dd { margin: 0; font: 500 18px/1.1 var(--mono); font-variant-numeric: tabular-nums; }
  .stats dt { font-size: 11px; line-height: 1.25; color: var(--muted); margin-top: 4px; }
  .acts { display: grid; gap: 6px; margin-top: 12px; }
  .acts button { all: unset; box-sizing: border-box; display: flex; justify-content: space-between; gap: 10px; align-items: baseline; padding: 7px 10px; border: 1px solid var(--border); border-radius: 4px; cursor: pointer; font-weight: 500; font-size: 13px; }
  .acts button em { font: 11.5px var(--mono); color: var(--muted); font-style: normal; white-space: nowrap; }
  .acts button:hover { border-color: var(--faint); }
  .acts button[aria-pressed="true"] { background: var(--accent-soft); border-color: var(--accent); }
  .acts button[aria-pressed="true"] em { color: var(--text); }
  .acts button:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
  .acts button:disabled { opacity: .45; cursor: default; }
  .list { list-style: none; margin: 8px 0 0; padding: 0; display: grid; gap: 3px; max-height: 190px; overflow-y: auto; }
  .list li { display: flex; gap: 7px; align-items: baseline; min-width: 0; }
  .list i { flex: none; width: 7px; height: 7px; border-radius: 50%; }
  .list a { font: 12px/1.35 var(--mono); overflow-wrap: anywhere; min-width: 0; }
  .list small { color: var(--faint); font-size: 10.5px; white-space: nowrap; }
  .foot { margin: 12px 0 0; padding-top: 10px; border-top: 1px solid var(--border); color: var(--faint); font-size: 11.5px; }
</style>
