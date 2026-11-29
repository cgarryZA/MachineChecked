<script>
  // The map of one listed audit, under that audit's line of the paper panel, as the site's plain
  // page shows it. machinechecked.org gives it on the audit's registry entry (`map`): read from
  // the audit's descriptor and checked against the map document it names. Shown: the counts as
  // the audit records them, linked to the audit's Map view, and, when the map's outside part
  // names libraries it builds on (`neighbours`), a link that opens the Map view with them shown,
  // each library attributed as the site gives it. A map the site could not show is said with
  // why, and nothing else; an audit without a map shows nothing here. Nothing is fetched.
  let { audit } = $props();

  const https = (u) => typeof u === "string" && /^https:\/\/[^\s"'<>]+$/.test(u);
  const text = (v) => (typeof v === "string" && v ? v : null);
  const count = (n) => Number.isInteger(n) && n >= 0;
  const m = $derived(audit?.map && typeof audit.map === "object" ? audit.map : null);
  const shown = $derived(m && m.state === "loaded" && https(audit.url) && text(m.release) && count(m.declarations) && count(m.dependencies) ? m : null);
  // A library is named by the first component of its modules' names.
  const libs = $derived(Array.isArray(shown?.neighbours)
    ? shown.neighbours.filter((nb) => nb && /^[^\s,@.]+$/.test(String(nb.library ?? ""))) : []);
  const fmt = (n) => n.toLocaleString("en-US");
  const plural = (n, one, many) => `${fmt(n)} ${n === 1 ? one : many}`;
  function view(withLibs) {
    const q = withLibs?.length ? "?" + new URLSearchParams({ with: withLibs.map((nb) => nb.library).join(",") }) : "";
    return "/read/?audit=" + encodeURIComponent(audit.url) + "#/r/" + encodeURIComponent(shown.release) + "/map" + q;
  }
  // Where the site says a library comes from: its package, and the revision the project pins.
  function from(nb) {
    const parts = [text(nb.package) ? `package ${nb.package}` : null, text(nb.commit) ? `commit ${String(nb.commit).slice(0, 12)}` : null].filter(Boolean);
    return parts.length ? ` (${parts.join(", ")})` : "";
  }
</script>

{#if shown}
  <div class="map small" data-map={audit.url}>
    <p><a href={view()} data-map-view>{`Map: ${plural(shown.declarations, "declaration", "declarations")}, ${plural(shown.dependencies, "dependency", "dependencies")}`}</a></p>
    {#if libs.length}
      <p data-map-with><a href={view(libs)}>With what it builds on</a>: {libs.map((nb) => `${nb.library}${from(nb)}`).join("; ")}</p>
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
</style>
