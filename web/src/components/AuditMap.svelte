<script>
  // The map of one listed audit, under that audit's line of the paper panel, as the site's plain
  // page shows it. machinechecked.org gives it on the audit's registry entry (`map`): read from
  // the audit's descriptor and checked against the map document it names. Shown: the counts as
  // the audit records them, linked to the audit's Map view, and, when the map's outside part
  // (`map.outside`, checked by the site too) names libraries it builds on, a link that opens the
  // Map view with them shown (each at the release of its map when the site knows it), and each
  // library as the site gives it. A map or an outside part the site could not show is said with
  // why; an audit without a map shows nothing here. Nothing is fetched.
  let { audit } = $props();

  const https = (u) => typeof u === "string" && /^https:\/\/[^\s"'<>]+$/.test(u);
  const text = (v) => (typeof v === "string" && v ? v : null);
  const count = (n) => Number.isInteger(n) && n >= 0;
  const m = $derived(audit?.map && typeof audit.map === "object" ? audit.map : null);
  const shown = $derived(m && m.state === "loaded" && https(audit.url) && text(m.release) && count(m.declarations) && count(m.dependencies) ? m : null);
  const part = $derived(shown?.outside && typeof shown.outside === "object" ? shown.outside : null);
  // A library is named by the first component of its modules' names.
  const libs = $derived(part?.state === "loaded" && Array.isArray(part.neighbours)
    ? part.neighbours.filter((nb) => nb && /^[^\s,@.]+$/.test(String(nb.library ?? ""))) : []);
  const fmt = (n) => n.toLocaleString("en-US");
  const plural = (n, one, many) => `${fmt(n)} ${n === 1 ? one : many}`;
  function view(withLibs) {
    // Each library at the release of its map when the site gives it (`ToyBase@r-1`).
    const q = withLibs?.length ? "?" + new URLSearchParams({ with: withLibs.map((nb) => (text(nb.release) ? `${nb.library}@${nb.release}` : nb.library)).join(",") }) : "";
    return "/read/?audit=" + encodeURIComponent(audit.url) + "#/r/" + encodeURIComponent(shown.release) + "/map" + q;
  }
  // A library as the site gives it: the revision this project was built against, and how many
  // of its declarations the project uses.
  function about(nb) {
    const pinned = text(nb.commit) ? `this project was built against commit ${String(nb.commit).slice(0, 12)}${text(nb.url) ? ` of ${nb.url}` : ""}`
      : "the revision this project was built against is not recorded";
    const uses = Number.isInteger(nb.declarations) ? `; it uses ${plural(nb.declarations, "declaration", "declarations")} of it` : "";
    const rel = text(nb.release) ? `; its map at release ${nb.release}` : "";
    return `${pinned}${uses}${rel}.`;
  }
</script>

{#if shown}
  <div class="map small" data-map={audit.url}>
    <p><a href={view()} data-map-view>{`Map: ${plural(shown.declarations, "declaration", "declarations")}, ${plural(shown.dependencies, "dependency", "dependencies")}`}</a></p>
    {#if libs.length}
      <p data-map-with><a href={view(libs)}>{`With what it builds on: ${libs.map((nb) => nb.library).join(", ")}`}</a></p>
      <ul class="neighbours">
        {#each libs as nb (nb.library)}<li data-neighbour={nb.library}><strong>{nb.library}</strong>: {about(nb)}</li>{/each}
      </ul>
    {:else if part && text(part.state) && part.state !== "loaded"}
      <p class="muted" data-outside-state={part.state}>{`What it builds on is not shown (${part.state}): ${text(part.detail) || ""}`}</p>
    {/if}
    <p class="muted">What each declaration's Lean uses, as the audit records it; not evidence about the paper.</p>
  </div>
{:else if m && text(m.state) && m.state !== "loaded"}
  <p class="small muted map-state" data-map-state={m.state}>{`Map ${m.state}: ${text(m.detail) || ""}`}</p>
{/if}

<style>
  .map p { margin: 2px 0; }
  .map { margin: 4px 0; overflow-wrap: anywhere; }
  .map-state { overflow-wrap: anywhere; }
  .neighbours { margin: 2px 0; padding-left: 18px; }
</style>
