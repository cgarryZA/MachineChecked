<script>
  // The card of the declaration chosen in the map's table: its Lean text, where it is, what it
  // uses and what uses it, and the lists that follow its dependencies. Every string comes from
  // the atlas and is shown as text.
  import { AUDIT } from "../lib/data.js";
  import { moduleSourceUrl, sourceLabel, sourceTitle } from "../lib/issue.js";
  import { paragraphs } from "../lib/map/doc.js";
  // `textVersion` counts the chunks of Lean text a map in parts has fetched.
  let { A, index, text, textError, textVersion = 0, i, act, setAct, hrefOf, basis, go, close } = $props();

  const fmt = (n) => Number(n).toLocaleString("en-US");
  const plural = (n, one, many = one + "s") => `${fmt(n)} ${n === 1 ? one : many}`;
  const t = $derived(textVersion >= 0 && text ? text.of(i) : null);
  const hasUses = $derived(A.hasUses), hasUsedBy = $derived(A.hasUsedBy);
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
  const dependsOn = $derived(A.column("depends_on", i));
  const dependedOnBy = $derived(A.column("depended_on_by", i));
  const isMain = $derived(A.mainSet.has(i));
  const hl = $derived(act && edges ? A.highlight(act, i) : null);
  // The source at the commit the map was computed from; none outside Git, without a repository,
  // or for a private repository in a published audit.
  const project = $derived({ ...index, project: { ...(index.project || {}), commit: A.doc.project?.commit || null } });
  const source = $derived(AUDIT && index.project?.repository_private ? null : moduleSourceUrl(project, A.moduleOf(i), A.column("line", i)));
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
    {#if cluster}<span class="chip">cluster {cluster.label}</span>{/if}
    {#if source}<a class="src" href={source} target="_blank" rel="noopener" title={sourceTitle(project)}>{sourceLabel(project)}</a>{/if}
  </div>
  <dl class="stats">
    <div><dt>uses</dt><dd>{usesN == null ? "–" : fmt(usesN)}</dd></div>
    <div><dt>used by</dt><dd>{usersN == null ? "–" : fmt(usersN)}</dd></div>
    <div><dt>steps from a main result</dt><dd>{steps == null ? "–" : fmt(steps)}</dd></div>
    <div><dt>depth</dt><dd>{fmt(A.depth[i])}</dd></div>
  </dl>
  <div class="acts" role="group" aria-label="List">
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
          <a href={hrefOf(j)} onclick={(e) => { e.preventDefault(); go(j); }} title={A.name[j]}>{A.short[j]}</a>
          {#if act === "uses" && inStatement.has(j)}<small>in its statement</small>{/if}
          {#if j === i}<small>this one</small>{/if}
        </li>
      {/each}
    </ul>
    {#if hl.list.length > LIST_MAX}<p class="faint small">and {fmt(hl.list.length - LIST_MAX)} more</p>{/if}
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
  .src { font-weight: 500; }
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
  .list a { font: 12px/1.35 var(--mono); overflow-wrap: anywhere; min-width: 0; }
  .list small { color: var(--faint); font-size: 10.5px; white-space: nowrap; }
  .foot { margin: 12px 0 0; padding-top: 10px; border-top: 1px solid var(--border); color: var(--faint); font-size: 11.5px; }
</style>
