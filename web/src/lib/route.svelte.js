// Hash routes. Every route may carry the release it was made for, `#/r/<release>/...`, so a
// link names one snapshot of the evidence and never silently resolves to a later one.
//
//   #/                       the first paper
//   #/read/<paper>[/<claim>] the paper, or a claim's comparison in its place; `?show=<claim>`
//                            shows the paper at that claim's place, marked
//   #/overview               every claim, with its correspondence, basis, review and status;
//                            `?set=&unit=&coverage=&basis=&review=&finding=&finding_currency=&status=&clause=`
//                            choose the readings shown and filter the claims
//   #/claim/<claim>          the passport alone
//   #/changes                what changed between releases
//   #/map                    the map of the formalisation; `?decl=<name>` (with `&mod=<module>`
//                            when several modules declare the name) chooses a declaration,
//                            `&color=steps|depth` a colouring and `&hl=<action>` its card's
//                            highlight (lib/map/atlas.js `highlight`); `&as=table` lists the
//                            declarations in a table instead of drawing them; `&for=<claim>`
//                            highlights a claim's declarations and everything they depend on;
//                            `&present` shows only the map and a caption, `&present=bare` only the map;
//                            `&theme=dark|light` chooses its look; `&view=apart` spreads the clusters apart; `&since=<release>` marks what changed since that release; `&with=<libraries>` shows their maps beside it
//   #/review                 the review queue; `?unit=<unit id>` or `?claim=<claim>` opens it at
//                            that unit, or at the first unit of that claim
//
// A claim's inspections are in the query of its route: `?inspect=<token>…&at=<row>`
// (lib/inspect.svelte.js); `?at=<declaration>::top` alone opens the claim at that declaration's
// block of its comparison. A `?compare=1` in older links is ignored: a claim always opens
// into its comparison.

export const OVERVIEW_FILTERS = ["set", "unit", "coverage", "basis", "review", "finding", "finding_currency", "status", "clause"];

function parse(hash) {
  const [path, query = ""] = hash.split("?");
  const params = new URLSearchParams(query);
  const state = { inspection: params.getAll("inspect"), at: params.get("at"), target: params.get("claim"), unit: params.get("unit"), show: params.get("show"), readerSeen: params.get("seen") === "lean",
    decl: params.get("decl"), mod: params.get("mod"), color: params.get("color"), hl: params.get("hl"), as: params.get("as"), forClaim: params.get("for"),
    look: ["dark", "light"].includes(params.get("theme")) ? params.get("theme") : null, apart: params.get("view") === "apart", since: params.get("since"), with: (params.get("with") || "").split(",").filter(Boolean),
    present: params.has("present") ? (params.get("present") === "bare" ? "bare" : "caption") : null,
    filters: Object.fromEntries(OVERVIEW_FILTERS.map((k) => [k, params.get(k)])) };
  let parts = path.replace(/^#\/?/, "").split("/").map((s) => { try { return decodeURIComponent(s); } catch { return s; } });
  let release = null;
  if (parts[0] === "r" && parts.length > 1) {
    release = parts[1];
    parts = parts.slice(2);
  }
  const [view, ...rest] = parts;
  if (view === "read") return { ...state, release, view: "read", paper: rest[0], claim: rest.slice(1).join("/") || null };
  if (view === "claim") return { ...state, release, view: "claim", claim: rest.join("/") };
  if (view === "changes") return { ...state, release, view: "changes" };
  if (view === "review") return { ...state, release, view: "review" };
  if (view === "map") return { ...state, release, view: "map" };
  if (view === "overview" || view === "coverage") return { ...state, release, view: "coverage" };
  return { ...state, release, view: "read", paper: null, claim: null };
}

export const route = $state(parse(location.hash));

// Only what changed is written, so that a view of the same claim (whose inspections the query
// holds) is not drawn again from the start.
// `follow` reads the address now: a view that changes the address itself calls it at once, so
// that the route never lags the address (a Back pressed before the change was heard would
// otherwise find the route already where Back leads, and change nothing).
export function follow() {
  const next = { paper: null, claim: null, ...parse(location.hash) };
  for (const [k, v] of Object.entries(next)) if (JSON.stringify(route[k]) !== JSON.stringify(v)) route[k] = v;
}
window.addEventListener("hashchange", follow);

export function href(release, view, ...args) {
  const tail = args.filter((a) => a != null && a !== "").map(encodeURIComponent).join("/");
  const name = view === "coverage" ? "overview" : view;
  const base = name + (tail ? "/" + tail : "");
  return `#/r/${encodeURIComponent(release)}/${base}`;
}

export function go(url) {
  if (location.hash !== url) location.hash = url;
}

export function withQuery(url, values) {
  const [path, query = ""] = url.split("?");
  const params = new URLSearchParams(query);
  for (const [key, value] of Object.entries(values)) {
    params.delete(key);
    for (const item of Array.isArray(value) ? value : [value]) {
      if (item != null && item !== false) params.append(key, String(item));
    }
  }
  return path + (params.size ? "?" + params : "");
}
