<script>
  // The Map view: every declaration of the formalisation a point, drawn from the atlas document
  // (`index.atlas`). The view, its code and its data are fetched only when it opens
  // (lib/mapload.js, lib/data.js). The map is a display: it shows no status of its own.
  import { untrack, tick } from "svelte";
  import { loadAtlas, loadAtlasPart, shownClaim, auditInfo } from "../lib/data.js";
  import { recordMapExposure } from "../lib/mapgate.svelte.js";
  import * as mapCode from "../lib/map/atlasmap.js";
  import { route, href, follow } from "../lib/route.svelte.js";
  import MapCard from "./MapCard.svelte";
  import MapTable from "./MapTable.svelte";
  import StatusChip from "./StatusChip.svelte";
  let { index } = $props();

  // What an edge is and is not, beside the clusters and the table; the guide says the rest.
  const EDGE_NOTE = "A dependency means Lean's term for one declaration mentions the other. It does not show that a declaration states what the paper states: that takes a reviewer.";
  const GUIDE = "https://github.com/cgarryZA/MachineChecked/blob/main/docs/GETTING_STARTED.md#see-the-formalisation-as-a-map";
  const ALL_MODES = [["cluster", "Cluster"], ["steps", "Steps"], ["depth", "Depth"], ["claim", "Claim"]];
  const ACTS = ["uses", "users", "chain", "depends", "dependents"];

  const code = mapCode;
  let A = $state.raw(null), text = $state.raw(null), textError = $state(null);
  let error = $state(null), noGL = $state(null);
  let host = $state(), left = $state(), right = $state(), bar = $state(), findBox = $state();
  let scene = $state.raw(null);
  let mode = $state(["steps", "depth", "claim"].includes(route.color) ? route.color : "cluster");
  let labels = $state(true), edges = $state(true), grey = $state(false), chain = $state(false);
  let focus = $state(-1), selected = $state(-1), act = $state(null);
  // The panel open under the tools, if any: "find", "colours" (colours and layers) or "clusters".
  let pop = $state(null);
  function togglePop(name) {
    pop = pop === name ? null : name;
    if (pop === "find") tick().then(() => findBox?.focus());
  }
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
  // Together (the picture) or apart (every cluster has room); the map moves between them.
  let apart = $state(route.apart);
  function setApart(on) {
    if (!A?.hasApart || on === apart) return;
    apart = on;
    scene?.setApart(on);
    remember();
  }
  // The address changing (Back, or a link) brings its arrangement; nothing else does.
  let routeApart = route.apart;
  $effect(() => { const r = route.apart; if (r !== routeApart) { routeApart = r; untrack(() => setApart(r)); } });

  // The map as it is now, saved as a one-page vector PDF written in the page (lib/map/mappdf.js).
  // A page shown inside another page may not be allowed to save a file, so it is not offered there.
  const framed = (() => { try { return window.top !== window.self; } catch { return true; } })();
  let saving = $state(false);
  // Both files are written from one description of the page (lib/map/picture.js): the PDF
  // (lib/map/mappdf.js) and the image (lib/map/mappng.js).
  async function saveFile(kind) {
    if (!scene || saving) return;
    saving = true;
    try {
      const project = A.doc.project || {};
      const words = `${plural(counts.declarations, "declaration")} · ${plural(counts.dependencies, "dependency", "dependencies")}` +
        (project.repository ? ` · ${project.repository}` : "");
      if (parts) await Promise.all(A.main.map((m) => parts.nameOf(m)));
      if (kind === "png") await document.fonts.ready;
      const meta = { title: project.name || "Map", counts: words, release: index.release,
        commit: project.commit || null, software: `MachineChecked ${A.doc.tool?.version || ""}`.trim(), beside: besideWords,
        neighbours: libs.filter((r) => r.on && r.doc).map((r) => `${r.library} ${r.doc.project?.commit || "(no commit)"}`).join(", ") };
      const made = await (kind === "png" ? code.mapPng : code.mapPdf)(scene, meta);
      // The browser tests read the description each file was written from.
      host.__picture = { kind, picture: made.picture, width: made.width, height: made.height };
      const url = URL.createObjectURL(new Blob([made.bytes], { type: kind === "png" ? "image/png" : "application/pdf" }));
      const a = document.createElement("a");
      const slug = String(project.name || "map").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "map";
      a.href = url;
      a.download = `${slug}-atlas${apart ? "-apart" : ""}${dark ? "" : "-light"}.${kind}`;
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } finally {
      saving = false;
    }
  }
  $effect(() => {
    const root = document.documentElement;
    root.dataset.mapLook = look;
    return () => { delete root.dataset.mapLook; };
  });
  let phone = $state(matchMedia("(max-width: 820px)").matches);
  const fmt = (n) => Number(n).toLocaleString("en-US");
  const plural = (n, one, many = one + "s") => `${fmt(n)} ${n === 1 ? one : many}`;

  // A large map comes in parts (lib/map/parts.js): its first part is drawn at once; the names
  // follow in chunks, and the rest is fetched when first needed. `got` counts what has arrived.
  let parts = null, got = $state(0), gotEdges = $state(0), partError = $state(null);
  // This audit's own map; `A` is it, or it with other libraries' maps beside it.
  let baseA = $state.raw(null);
  const edgesGot = $derived(gotEdges);
  const partFailed = (e) => { partError = String(e.message || e); };
  // A map that is not this audit's (another release, commit or repository) is not drawn, and the
  // view says which differs.
  let refused = $state(null);
  loadAtlas(untrack(() => index)).then((doc) => {
    const why = code.mapMismatch(doc, untrack(() => index), auditInfo);
    if (why) { refused = why; return; }
    const a = new code.Atlas(doc);
    if (a.split) {
      parts = new code.Parts(a, loadAtlasPart, (what) => { if (what === "uses" || what === "used_by") gotEdges++; else got++; scene?.partArrived(what); });
      parts.names().catch(partFailed);
      // Within the budget every use is drawn, which needs the uses; above it they wait.
      if (!parts.edgeBudget.all) edges = false;
      else parts.half("uses").catch(partFailed);
      loadAtlasPart(doc.text).then((t) => {
        if (t && t.release !== doc.release) throw new Error(`The map's Lean text belongs to release ${t.release}, not to this map's release ${doc.release}: it was left from another build. Build the site again.`);
        text = t ? new code.AtlasText(t, a.n) : null; textError = t ? null : "This map does not carry the Lean text.";
      }).catch((e) => { textError = String(e.message || e); });
    }
    A = a;
    baseA = a;
  }).catch((e) => { error = String(e.message || e); });
  // Everything a card shows about declaration `i`: in a map in parts, its chunk of names and of
  // Lean text, the other columns and the dependencies.
  const readyFor = (i) => (!parts || i < 0 ? Promise.resolve()
    : Promise.all([parts.nameOf(i), parts.columns(), text ? parts.text(text, i) : null]));
  const budget = $derived(parts ? parts.edgeBudget : { all: true });

  // ---- other libraries' maps beside this one (#849) --------------------------------------
  // The part naming what the project uses outside it (`index.atlas_outside`), fetched when the
  // libraries control is first opened; then each neighbour's map, from where its own site
  // publishes it, as untrusted data (lib/map/libraries.js), when the reader asks for it.
  const hasOutside = $derived(typeof index.atlas_outside === "string" || typeof index.atlas_outside_unavailable === "string");
  let outside = $state.raw(null), outsideError = $state(null);
  let libs = $state([]);            // the neighbours: {library, address, on, state, error, doc, outside, by}
  let outsideAsked = null;
  function loadOutside() {
    if (outsideAsked) return outsideAsked;
    if (typeof index.atlas_outside !== "string") { outsideError = index.atlas_outside_unavailable || "This map names nothing its project uses outside it."; return (outsideAsked = Promise.resolve()); }
    return (outsideAsked = loadAtlasPart(index.atlas_outside).then((part) => {
      if (part?.release !== index.release) throw new Error(`The part naming what the project uses outside it belongs to release ${part?.release ?? "none"}, not to this map's release ${index.release}: it was left from another build. Build the site again.`);
      const why = code.outsideProblem(part, baseA.n);
      if (why) throw new Error(`The part naming what the project uses outside it cannot be read: ${why}.`);
      outside = part;
      libs = part.neighbours.map((nb) => ({ library: nb.library, address: nb.atlas, by: null, on: false, state: "idle", error: null, doc: null, outside: null }));
    }).catch((e) => { outsideError = String(e.message || e); }));
  }
  $effect(() => { if (pop === "libraries" && baseA) untrack(() => loadOutside()); });
  // `&with=` names the libraries shown beside this map: a permanent link opens them, a
  // neighbour's own neighbours once it has named them.
  let withDone = false;
  $effect(() => {
    if (!baseA || withDone || !route.with?.length) return;
    withDone = true;
    untrack(async () => {
      await loadOutside();
      // Each named with the release of its map the link was made with (`ToyBase@r-1`), or, in
      // an older link, without one.
      for (const item of route.with) {
        const at = item.lastIndexOf("@"), name = at > 0 ? item.slice(0, at) : item, rel = at > 0 ? item.slice(at + 1) : null;
        const k = libs.findIndex((r) => r.library === name);
        if (k >= 0 && !libs[k].on) await toggleLibrary(k);
        const r = libs[k];
        if (r?.doc && rel && r.doc.release !== rel) libs[k] = { ...r, linkRelease: rel };
      }
    });
  });
  // A neighbour's own neighbours: its atlas document names the part that lists them
  // (`outside`), on its own site; a neighbour without one names none.
  const siteOf = (address) => new URL("..", new URL(address, location.href));
  async function neighboursOf(row) {
    if (typeof row.doc.outside !== "string") return null;
    try {
      const part = await code.fetchUntrusted(new URL(row.doc.outside, siteOf(row.address)).href);
      return !code.outsideProblem(part, row.doc.declarations.name.length) && part.release === row.doc.release ? part : null;
    } catch { return null; }
  }
  async function toggleLibrary(k) {
    const row = libs[k];
    if (row.on) { libs[k] = { ...row, on: false }; return recompose(); }
    if (!row.doc) {
      libs[k] = { ...row, state: "loading", error: null };
      try {
        let doc = await code.fetchUntrusted(row.address);
        // A neighbour's map in parts: its first part is checked, then every chunk of its names
        // and its other parts are fetched from its own site (each of its release), and the map
        // joined from them is checked as one.
        if (doc?.form === "split") {
          const why = code.splitProblem(doc);
          if (why) throw new Error(`it does not match the atlas document's schema: ${why}`);
          libs[k] = { ...row, state: "loading", note: "loading its names" };
          const a = new code.Atlas(doc), site = siteOf(row.address);
          const p = new code.Parts(a, (path) => code.fetchUntrusted(new URL(path, site).href));
          await Promise.all([p.names(), p.columns(), p.edges()]);
          doc = singleOf(a);
        }
        const why = code.atlasProblem(doc);
        if (why) throw new Error(`it does not match the atlas document's schema: ${why}`);
        const own = await neighboursOf({ ...row, doc });
        libs[k] = { ...row, state: "loaded", doc, outside: own, on: true };
        // A neighbour may name neighbours of its own, which are offered too.
        for (const nb of own?.neighbours || []) {
          if (nb.library !== baseLibrary && !libs.some((x) => x.library === nb.library)) {
            libs.push({ library: nb.library, address: new URL(nb.atlas, new URL(row.address, location.href)).href, by: row.library, on: false, state: "idle", error: null, doc: null, outside: null });
          }
        }
      } catch (e) {
        libs[k] = { ...row, state: "error", on: false, error: `The map of ${row.library} could not be shown: ${String(e.message || e)}. Nothing of it is drawn.` };
        return;
      }
    } else libs[k] = { ...row, on: true };
    return recompose();
  }
  // This audit's library: the first component of its declarations' names.
  const baseLibrary = $derived(baseA?.name?.[0] ? String(baseA.name[0]).split(".")[0] : (baseA?.doc.project?.name || ""));
  function singleOf(a) {
    if (!a.split) return a.doc;
    const d = a.doc.declarations;
    return { ...a.doc, form: "single", declarations: { ...a.cols, ...d, name: a.name, module: a.module, private: a.cols.private || new Array(a.n).fill(0) },
      edges: { uses: { offsets: Array.from(a.usesOff), targets: Array.from(a.usesTo), statement: Array.from(a.inStmt) },
               used_by: { offsets: Array.from(a.byOff), targets: Array.from(a.byTo) } } };
  }
  // A neighbour's statements and docstrings, from its own site, when one of its cards opens.
  let libraryTexts = new Map(), libraryTextsGot = $state(0);
  // (A neighbour whose text is stored in parts gives a chunk at a time, from its own site.)
  const clean = (xs) => (Array.isArray(xs) ? xs.map((x) => (typeof x === "string" ? x : null)) : []);
  async function textOfLibrary(L, i) {
    const row = libs.find((r) => r.library === L.name);
    if (!row?.doc?.text) return;
    if (!libraryTexts.has(L.name)) {
      libraryTexts.set(L.name, null);
      try {
        const t = await code.fetchUntrusted(new URL(row.doc.text, siteOf(row.address)).href);
        if (t?.schema !== "machinechecked/atlas-text@1" || t.release !== row.doc.release) return;
        if (t.form === "single" && Array.isArray(t.statement)) {
          libraryTexts.set(L.name, { T: new code.AtlasText({ ...t, statement: clean(t.statement), doc: clean(t.doc) }, L.to - L.from), parts: null });
        } else if (t.form === "split" && Number.isInteger(t.chunk) && Array.isArray(t.files) && t.files.every((f) => typeof f === "string")) {
          const site = siteOf(row.address);
          const p = new code.Parts({ doc: row.doc, split: true }, (path) => code.fetchUntrusted(new URL(path, site).href));
          libraryTexts.set(L.name, { T: new code.AtlasText(t, L.to - L.from), parts: p });
        }
        libraryTextsGot++;
      } catch { return; }
    }
    const got = libraryTexts.get(L.name);
    if (got?.parts && !got.T.has(i)) {
      try { await got.parts.text(got.T, i); libraryTextsGot++; } catch { /* the card says it is loading */ }
    }
  }
  // The Lean text a card shows: this audit's own, or a neighbour's, by library.
  const cardText = $derived(!A?.libraries ? text : {
    v: libraryTextsGot,
    of: (i) => {
      const L = libraryOf(i);
      if (!L || A.lib[i] === 0) return text ? text.of(i) : { statement: null, cut: false, doc: null };
      const got = libraryTexts.get(L.name);
      return got && got.T.has(i - L.from) ? got.T.of(i - L.from) : { statement: null, cut: false, doc: null };
    },
  });
  $effect(() => { const L = selected >= 0 ? libraryOf(selected) : null; if (L && A.lib[selected] > 0) untrack(() => textOfLibrary(L, selected - L.from)); });
  async function recompose() {
    const shown = libs.filter((r) => r.on && r.doc);
    if (!shown.length) { setLibraries(baseA); return; }
    if (parts) await Promise.all([parts.names(), parts.columns(), parts.edges()]);
    const maps = [{ doc: singleOf(baseA), name: baseLibrary, title: baseA.doc.project?.name || baseLibrary, outside }];
    for (const r of shown) maps.push({ doc: r.doc, name: r.library, title: r.doc.project?.name || r.library, address: r.address, outside: r.outside });
    setLibraries(new code.Atlas(code.compose(maps)));
  }
  // A new set of maps keeps the declaration chosen, when it is still shown.
  function setLibraries(next) {
    const keep = selected >= 0 && A ? A.name[selected] : null;
    A = next;
    if (keep != null) { const i = A.find(keep); if (i < 0) select(-1, false); else selected = i; }
    remember();
  }
  const libraryOf = (i) => (A?.libraries && A.lib ? A.libraries[A.lib[i]] : null);
  // A neighbour's map, in a sentence: whose it is, of which commit and release, with its own counts.
  function madeLine(r) {
    const p = r.doc.project || {}, c = r.doc.counts || {};
    const of = p.repository || p.name || r.library, at = p.commit ? ` at commit ${String(p.commit).slice(0, 7)}` : "";
    const sizes = Number.isInteger(c.declarations) ? `: ${plural(c.declarations, "declaration")}, ${plural(c.dependencies ?? 0, "dependency", "dependencies")}` : "";
    return `Its own map, of ${of}${at}, release ${r.doc.release ?? "not named"}${sizes}. It carries none of this audit's claims or statuses.`;
  }
  // A library the link names with the release of its map then, now published at another.
  const releaseMoved = (r) => `The map of ${r.library} is now of release ${r.doc.release ?? "not named"}, not ${r.linkRelease} as this link was made with.`;
  const LIBRARIES_NOTE = "These are the maps of libraries this project builds on, as their own sites publish them. "
    + "A thread between two maps means that Lean's term for a declaration of one mentions a declaration of the other; "
    + "it is not evidence about either library.";

  // ---- the outer ring (#848) --------------------------------------------------------------
  // A layer, off by default: the declarations outside the project its declarations use, of the
  // libraries not shown as maps, where the outside part places them. The part is fetched when the
  // layer is first switched on.
  let ringOn = $state(false), ringChosen = $state(-1);
  $effect(() => { if (ringOn && baseA) untrack(() => loadOutside()); });
  // The ring drawn or put away, the whole map is shown again, unless the reader has moved it.
  let ringShown = false;
  $effect(() => {
    const has = !!ring;
    if (has === ringShown) return;
    ringShown = has;
    untrack(() => tick().then(() => { if (scene && !scene.moved) scene.fit(); }));
  });
  const outsideLibraryOf = (j) => outside?.libraries.find((L) => j >= L.from && j < L.from + L.size) || null;
  const ring = $derived.by(() => {
    if (!ringOn || !outside) return null;
    const d = outside.declarations, shownNames = new Set(libs.filter((r) => r.on).map((r) => r.library));
    const on = [];
    for (const L of outside.libraries) {
      if (shownNames.has(L.name)) continue;
      for (let j = L.from; j < L.from + L.size; j++) if (d.x[j] != null) on.push(j);
    }
    const isOn = new Set(on), links = [], u = outside.uses, b = outside.used_by;
    if (selected >= 0 && selected < baseA.n && !(A.lib && A.lib[selected] !== 0)) {
      for (let e = u.offsets[selected]; e < u.offsets[selected + 1]; e++) if (isOn.has(u.targets[e])) links.push([selected, u.targets[e]]);
    }
    if (ringChosen >= 0) for (let e = b.offsets[ringChosen]; e < b.offsets[ringChosen + 1]; e++) links.push([b.targets[e], ringChosen]);
    // Its groups: each library, then its top-level modules when it has several.
    const groups = [];
    for (const L of outside.libraries) {
      if (shownNames.has(L.name)) continue;
      const items = on.filter((j) => j >= L.from && j < L.from + L.size);
      if (!items.length) continue;
      // The middle of each arc, where the part gives it.
      const mid = (o) => (Number.isFinite(o.x) && Number.isFinite(o.y) && Number.isFinite(o.apart_x) && Number.isFinite(o.apart_y)
        ? { x: o.x, y: o.y, apart_x: o.apart_x, apart_y: o.apart_y } : {});
      groups.push({ name: L.name, items, ...mid(L) });
      if (L.modules.length > 1) for (const m of L.modules) {
        const mi = items.filter((j) => j >= m.from && j < m.from + m.size);
        if (mi.length) groups.push({ name: m.name, library: L.name, items: mi, module: true, ...mid(m) });
      }
    }
    return { x: d.x, y: d.y, apart_x: d.apart_x, apart_y: d.apart_y, on, chosen: ringChosen, links, groups };
  });
  // The layer's row: what it shows, and how much, once the part is here.
  const ringWords = $derived.by(() => {
    if (!outside) return "Outside the project";
    const libsOn = outside.libraries.filter((L) => !L.neighbour);
    return `Outside the project: ${plural(outside.counts.ring, "declaration")} of ${plural(libsOn.length, "library", "libraries")}`;
  });
  // A ring point's card: what is known of it, and the project's declarations that use it.
  const ringCard = $derived.by(() => {
    if (ringChosen < 0 || !outside) return null;
    const d = outside.declarations, b = outside.used_by, j = ringChosen;
    const users = [];
    for (let e = b.offsets[j]; e < b.offsets[j + 1]; e++) users.push({ i: b.targets[e], statement: !!b.statement[e] });
    return { name: d.name[j], kind: outside.kinds[d.kind[j]], module: outside.modules[d.module[j]], library: outsideLibraryOf(j)?.name ?? "", users };
  });
  // The names a map uses of another that the other's map does not have, with both maps' commits:
  // the maps may be of different revisions.
  const notFound = $derived(A?.libraries ? A.libraries.flatMap((L) => L.notFound.map((nf) => {
    const Q = A.libraries.find((x) => x.name === nf.library), short = (c) => String(c).slice(0, 7);
    const made = Q?.project?.commit ? String(Q.project.commit) : null, pinned = nf.pinned;
    const lost = `${plural(nf.names.length, "name")} that ${L.title} uses ${plural(nf.uses, "time")} ${nf.names.length === 1 ? "was" : "were"} not found on it`;
    const which = `${nf.names.length === 1 ? "it has" : "they have"} no thread: ${nf.names.slice(0, 5).join(", ")}${nf.names.length > 5 ? ", …" : ""}.`;
    const same = made && pinned && (made.startsWith(pinned) || pinned.startsWith(made));
    const words = made && pinned && !same
      ? `The map of ${nf.library} was made from another commit of it (${short(made)}) than the one ${L.title} was built against (${short(pinned)}): ${lost}, and ${which}`
      : made && pinned
        ? `The map of ${nf.library} was made from the commit ${L.title} was built against (${short(made)}), but ${lost}, and ${which}`
        : `The map of ${nf.library} was made from ${made ? `commit ${short(made)}` : "a commit it does not name"}; the revision of it ${L.title} was built against is not recorded. ${lost[0].toUpperCase() + lost.slice(1)}, and ${which}`;
    return { from: L.name, library: nf.library, names: nf.names, words };
  })) : []);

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
        onSelect: (i) => { ringChosen = -1; select(i, false); },
        onRing: (j) => { ringChosen = j; select(-1, false); },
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
    untrack(() => { pad(); if (apart && A.hasApart) s.setApart(true, false); if (selected >= 0) flyTo(selected); else s.fit(false); });
    return () => { s.destroy(); scene = null; };
  });

  // The claims that name declarations of the map, each with its record as the claim's page shows
  // it. With none, the claim colouring is not offered.
  // (A map in parts fetches its dependencies when the claim colouring or a claim is shown, to
  // mark what the claims' declarations rest on.)
  $effect(() => {
    if (!A || !parts) return;
    const want = act ? [code.Atlas.HALF[act]] : mode === "claim" || claimFor ? ["uses", "used_by"] : [];
    untrack(() => Promise.all(want.map((h) => parts.half(h))).catch(partFailed));
  });
  const join = $derived(A && gotEdges >= 0 ? new code.ClaimJoin(A, (id) => { const c = index.claims?.find((x) => x.id === id); return c ? shownClaim(c) : null; }) : null);
  const MODES = $derived(ALL_MODES.filter(([m]) => m !== "claim" || join?.any));
  $effect(() => { if (join && !join.any && mode === "claim") mode = "cluster"; });
  // A claim whose declarations and everything they depend on are shown (`?for=`).
  let claimFor = $state(route.forClaim);
  $effect(() => { claimFor = route.forClaim; });
  const focusClaim = $derived(join && claimFor ? join.highlight(claimFor) : null);
  const highlight = $derived(gotEdges >= 0 && A && selected >= 0 && act ? A.highlight(act, selected) : focusClaim ? focusClaim : A && chain ? A.longestChain() : null);
  $effect(() => { scene?.set({ mode, labels, edges, grey, focus, selected, highlight, claimKind: join?.kind, changes: cmp, ring }); });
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
  // A claim of this audit by its id, and its link; null for one the audit does not list.
  const claimById = (id) => (index.claims || []).find((x) => x.id === id) || null;
  const claimLink = (id) => { const c = claimById(id); return c ? href(index.release, "read", c.paper, id) : null; };

  // What changed since an earlier release (lib/map/changes.js): the releases the engine compared
  // this map with, newest first (`index.atlas_changes`), and the one chosen (`&since=`). Nothing
  // of a comparison is fetched before one is chosen, and then its one file.
  const changesList = $derived((Array.isArray(index.atlas_changes) ? index.atlas_changes : [])
    .filter((e) => e && typeof e.from === "string" && (typeof e.path === "string" || typeof e.unavailable === "string")));
  let since = $state(route.since || null);
  let routeSince = route.since || null;
  $effect(() => { const r = route.since || null; if (r !== routeSince) { routeSince = r; untrack(() => { since = r; }); } });
  let cmp = $state.raw(null), cmpError = $state(null);
  $effect(() => {
    const entry = since ? changesList.find((e) => e.from === since) : null;
    if (!A) return;
    untrack(() => {
      cmp = null; cmpError = null;
      if (!since) return;
      if (!entry) { cmpError = `This map is not compared with release ${since}.`; return; }
      if (entry.unavailable) { cmpError = entry.unavailable; return; }
      const asked = since;
      loadAtlasPart(entry.path).then((d) => { if (since === asked) cmp = new code.Changes(d, A, index.release); },
        (e) => { if (since === asked) cmpError = String(e.message || e); });
    });
  });
  function setSince(r) { since = r; remember(); }
  // The legend's words for each mark.
  const MARK_WORDS = { added: "added", changed: "changed", moved: "moved to another module", removed: "removed (where it was)", reached: "depends on a change" };
  const changeOf = $derived(cmp && selected >= 0 ? cmp.of(selected) : null);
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
    got;   // a map in parts finds a name once its chunk has arrived
    if (!A) return;
    untrack(() => {
      const i = d ? A.find(d, m) : -1;
      if (i === selected || (d && i < 0 && parts && !A.hasNames)) return;
      const open = () => {
        if (route.decl !== d) return;
        selected = i;
        act = i >= 0 && ACTS.includes(route.hl) ? route.hl : null;
        if (i >= 0) { if (phone) pop = null; flyTo(i); }
      };
      if (i >= 0 && parts) readyFor(i).then(open, partFailed); else open();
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
    if (!A || selected < 0 || text || textError || A.split) return;
    untrack(() => loadAtlasPart(A.doc.text).then((t) => { text = t ? new code.AtlasText(t, A.n) : null; textError = t ? null : "This map does not carry the Lean text."; },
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
    const several = !!(A?.libraries && A.libraries.length > 1);
    // With several maps shown, all of them are fitted in the room free of the title, the tools
    // and an open panel: to the right of them or below them, whichever is larger.
    const lb = [...(left?.children || [])].map((e) => e.getBoundingClientRect()).filter((b) => b.width && b.height)
      .reduce((u, b) => ({ r: Math.max(u.r, b.right - h.left), b: Math.max(u.b, b.bottom - h.top) }), { r: 0, b: 0 });
    if (phone) scene.setPadding({ l: 12, r: 12, t: several ? lb.b + 8 : bar ? bar.getBoundingClientRect().bottom - h.top + 8 : 12, b: r && selected >= 0 ? h.bottom - r.top + 8 : 12 });
    else {
      const cardRoom = r && selected >= 0 ? h.right - r.left + 12 : 40;
      // The map runs under the title, as the prototype's does; labels keep clear of it.
      let room = { l: 60, r: cardRoom, t: 40, b: 30 };
      if (several) {
        const beside = { l: lb.r + 16, r: cardRoom, t: 40, b: 30 }, below = { l: 60, r: cardRoom, t: lb.b + 12, b: 30 };
        const area = (p) => Math.max(0, h.width - p.l - p.r) * Math.max(0, h.height - p.t - p.b);
        room = area(beside) >= area(below) ? beside : below;
      }
      scene.setPadding(room);
    }
    if (several && !scene.moved) scene.fit(false);
    const boxes = [...(left?.children || []), ...(right?.children || [])].map((e) => e.getBoundingClientRect())
      .filter((b) => b.width && b.height).map((b) => ({ l: b.left - h.left, r: b.right - h.left, t: b.top - h.top, b: b.bottom - h.top }));
    scene.setObstacles(boxes);
  }
  $effect(() => {
    if (!left || !right || !scene) return;
    selected >= 0; pop;
    const ro = new ResizeObserver(() => pad());
    ro.observe(left); ro.observe(right);
    for (const e of [...left.children, ...right.children]) ro.observe(e);
    return () => ro.disconnect();
  });
  $effect(() => { selected; phone; pop; requestAnimationFrame(pad); });
  // Entering or leaving the presentation shows the whole map again, unless the reader has moved it.
  $effect(() => {
    present;
    untrack(() => tick().then(() => { pad(); if (scene && !scene.moved) scene.fit(false); }));
  });
  function setPresent(on, bare = false) {
    const to = link(selected, act, mode, on ? (bare ? "bare" : "caption") : null);
    if (location.hash !== to) { location.hash = to; follow(); }
  }
  // Leaving the presentation puts the focus back on the button that opens it.
  let wasPresent = false;
  $effect(() => {
    const now = !!present;
    if (wasPresent && !now) tick().then(() => document.querySelector(".map-view .present-btn")?.focus());
    wasPresent = now;
  });
  // A field that takes typed text: there, keys are text, never commands (the search box keeps
  // its own Esc). A checkbox, a radio button or a list is not one.
  const TYPED = new Set(["text", "search", "email", "url", "tel", "password", "number"]);
  const typing = (el) => !!el && (el.isContentEditable || el.tagName === "TEXTAREA" ||
    (el.tagName === "INPUT" && TYPED.has((el.getAttribute("type") || "text").toLowerCase())));
  // P presents the map (or leaves); Esc leaves it, then closes an open panel (back to the tool that
  // opened it), then the card, whatever control has the focus outside a text field.
  $effect(() => {
    const onKey = (e) => {
      if (e.altKey || e.ctrlKey || e.metaKey || table) return;
      if (typing(document.activeElement)) return;
      const field = /^(INPUT|SELECT)$/.test(document.activeElement?.tagName || "");
      if ((e.key === "p" || e.key === "P") && !field) { e.preventDefault(); setPresent(!present); }
      else if ((e.key === "e" || e.key === "E") && !field) { if (A?.hasApart) { e.preventDefault(); setApart(!apart); } }
      else if (e.key === "/" && !present && !field) { e.preventDefault(); pop = "find"; tick().then(() => findBox?.focus()); }
      else if (e.key === "Escape" && present) { e.preventDefault(); e.stopPropagation(); setPresent(false); }
      else if (e.key === "Escape" && pop) {
        e.preventDefault(); e.stopPropagation();
        const was = pop;
        pop = null;
        tick().then(() => document.querySelector(`.map-view [aria-controls="pop-${was}"]`)?.focus());
      } else if (e.key === "Escape" && selected >= 0 && !present) { e.preventDefault(); e.stopPropagation(); select(-1, false); }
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
    if (apart && A.hasApart) query.set("view", "apart");
    if (since) query.set("since", since);
    const shownLibs = libs.filter((r) => r.on).map((r) => (typeof r.doc?.release === "string" ? `${r.library}@${r.doc.release}` : r.library));
    if (shownLibs.length) query.set("with", shownLibs.join(","));
    const s = query.toString();
    return href(index.release, "map") + (s ? "?" + s : "");
  }
  // Choosing a declaration is a step of the reader's history; a colouring or a highlight only
  // changes the link of the step.
  let asked = 0;
  function select(i, fly, focusCard = false) {
    // A map in parts first fetches what the card shows; the latest choice wins.
    if (parts && A === baseA && i >= 0 && !(A.name[i] != null && A.hasColumns && (!text || text.has(i)))) {
      const mine = ++asked;
      said = "Loading the declaration…";
      readyFor(i).then(() => { if (mine === asked) select(i, fly, focusCard); }, partFailed);
      return;
    }
    asked++;
    if (i !== selected) act = null;
    selected = i;
    if (i >= 0) { if (phone) pop = null; said = `${A.short[i]}: ${A.kindOf(i)} in cluster ${A.clusterOf(i)?.label ?? ""}`; }
    if (location.hash !== link(i)) { location.hash = link(i); follow(); }
    if (i >= 0 && fly && !table) flyTo(i);
    // Chosen from a list, the card takes the focus, so that the keyboard goes on from there.
    if (i >= 0 && focusCard) tick().then(() => document.querySelector(".map-card h2")?.focus());
  }
  function showTable(on) { asTable = on; remember(); }
  // The table lists every declaration with its names, columns and dependencies.
  const tableReady = $derived(got + gotEdges >= 0 && A && (!A.split || (A.hasNames && A.hasColumns && A.hasEdges)));
  $effect(() => { if (table && A && parts) untrack(() => Promise.all([parts.names(), parts.columns(), parts.edges()]).catch(partFailed)); });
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
    const fit = () => { if (act && highlight?.nodes?.length) scene?.fitTo([selected, ...highlight.nodes]); };
    // (A map in parts fetches its dependencies first, and fits once they are here.)
    if (act && selected >= 0 && !table) (parts ? parts.half(code.Atlas.HALF[act]) : Promise.resolve()).then(() => tick()).then(fit, partFailed);
  }
  const hrefOf = (j) => link(j, null);

  const hits = $derived(got >= 0 && A && q.trim().length >= 2 ? A.search(q, 40) : []);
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
  function pick(i) { q = ""; pop = null; select(i, true); }

  const palette = $derived(code && A ? code.clusterPalette(A.clusters, A.doc.clusters?.families, dark) : []);
  const swatch = (k) => (palette[k] ? `rgb(${palette[k].join(",")})` : "var(--faint)");
  // Under this audit's title the counts are always its own map's, whatever is shown beside it.
  const counts = $derived(baseA?.doc.counts);
  // The other maps shown, each named with its own counts and commit: in the caption and the files.
  const besideWords = $derived(A?.libraries && A.libraries.length > 1
    ? "Beside it: " + libs.filter((r) => r.on && r.doc).map((r) => {
        const c = r.doc.counts || {}, at = r.doc.project?.commit ? `, commit ${String(r.doc.project.commit).slice(0, 7)}` : "";
        return `${r.library} (${plural(c.declarations ?? r.doc.declarations.name.length, "declaration")}, ${plural(c.dependencies ?? 0, "dependency", "dependencies")}${at})`;
      }).join("; ")
    : "");
  // The threads between each pair of maps shown, each pair named.
  const threadsBetween = $derived.by(() => {
    if (!A?.libraries || A.libraries.length < 2) return [];
    const k = new Map();
    for (let i = 0; i < A.n; i++) for (let e = A.usesOff[i]; e < A.usesOff[i + 1]; e++) {
      const a = A.lib[i], b = A.lib[A.usesTo[e]];
      if (a !== b) k.set(`${a}>${b}`, (k.get(`${a}>${b}`) || 0) + 1);
    }
    return [...k].map(([key, n]) => { const [a, b] = key.split(">").map(Number); return { from: A.libraries[a].title, to: A.libraries[b].name, n }; });
  });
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

<div class="map-view" class:phone data-look={look} data-changes={cmp ? "on" : cmpError ? "error" : since ? "loading" : null} data-changes-said={cmpError}>
  {#if refused}
    <p class="state" role="alert" data-map-refused>{refused}</p>
  {:else if error}
    <p class="state" role="alert">The map could not be shown: {error}</p>
  {:else if !A}
    <p class="state muted">Loading the map…</p>
  {:else}
    <p class="sr-only" aria-live="polite">{said}</p>
    {#if partError}<p class="part-error" role="alert">{partError}</p>{/if}
    {#if table}
      <div class="table-pane" class:carded={selected >= 0}>
        <header class="table-head">
          <h1>{A.doc.project?.name || "Map"}</h1>
          <p class="counts"><b>{fmt(counts.declarations)}</b> declarations · <b>{fmt(counts.dependencies)}</b> dependencies{hasMain ? " · " + unusedLabel : ""}</p>
          {#if noGL}<p class="nogl" role="status">{noGL}</p>
          {:else}<button class="switch" type="button" onclick={() => showTable(false)}>Show the map</button>{/if}
        </header>
        {#if tableReady}
          <MapTable {A} {selected} {hrefOf} {swatch} {hasMain} changes={cmp} choose={(i) => select(i, false, true)} />
        {:else}
          <p class="muted" role="status">Loading the names and dependencies of {fmt(counts.declarations)} declarations…</p>
        {/if}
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
          {#if besideWords}<span data-caption-beside>{besideWords}</span>{/if}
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
    <div class="col left hud" bind:this={left}>
      <header class="title" bind:this={bar}>
        <p class="eyebrow first">Atlas</p>
        <h1>{A.doc.project?.name || "Map"}</h1>
        <p class="counts"><b>{fmt(counts.declarations)}</b> declarations · <b>{fmt(counts.dependencies)}</b> dependencies</p>
        {#each libs.filter((r) => r.on && r.linkRelease) as r (r.library)}<p class="small" role="status" data-library-release={r.library}>{releaseMoved(r)}</p>{/each}
        <div class="tools" role="toolbar" aria-label="Map tools">
          <button class="tool" type="button" aria-label="Find a declaration" title="Find a declaration ( / )" aria-expanded={pop === "find"} aria-controls="pop-find" onclick={() => togglePop("find")}>
            <svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="4.6" /><path d="M10.5 10.5 14 14" /></svg></button>
          <button class="tool" type="button" aria-label="Colours and layers" title="Colours and layers" aria-expanded={pop === "colours"} aria-controls="pop-colours" onclick={() => togglePop("colours")}>
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 4.5h11M2.5 11.5h11" /><circle cx="6" cy="4.5" r="1.6" /><circle cx="10.5" cy="11.5" r="1.6" /></svg></button>
          <button class="tool" type="button" aria-label="Clusters" title="Clusters" aria-expanded={pop === "clusters"} aria-controls="pop-clusters" onclick={() => togglePop("clusters")}>
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 4h7.5M6 8h7.5M6 12h7.5" /><circle cx="3" cy="4" r=".6" /><circle cx="3" cy="8" r=".6" /><circle cx="3" cy="12" r=".6" /></svg></button>
          {#if hasOutside}
          <button class="tool libraries-btn" type="button" aria-label="Libraries" title="The libraries it builds on" aria-expanded={pop === "libraries"} aria-controls="pop-libraries" onclick={() => togglePop("libraries")}>
            <svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="5.5" cy="8" r="3.5" /><circle cx="11.5" cy="8" r="2.5" /><path d="M9 8h0" /></svg></button>
          {/if}
          {#if changesList.length}
          <button class="tool changes-btn" type="button" aria-label="What changed" title="What changed since an earlier release" aria-expanded={pop === "changes"} aria-controls="pop-changes" aria-pressed={!!since} onclick={() => togglePop("changes")}>
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 13.5h11M4 10.5l3-3 2 2 3.5-5" /><circle cx="12.5" cy="4.5" r="1.2" /></svg></button>
          {/if}
          {#if A.hasApart}
          <button class="tool" type="button" aria-label={apart ? "Bring the clusters together" : "Spread the clusters apart"} title={(apart ? "Bring the clusters together" : "Spread the clusters apart") + " ( E )"} aria-pressed={apart} onclick={() => setApart(!apart)}>
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 6 2.5 2.5M2.5 5.2V2.5h2.7M10 6l3.5-3.5M10.8 2.5h2.7v2.7M6 10l-3.5 3.5M2.5 10.8v2.7h2.7M10 10l3.5 3.5M13.5 10.8v2.7h-2.7" /></svg></button>
          {/if}
          {#if !framed && scene}
          <button class="tool pdf-btn" type="button" aria-label="Save the map as a PDF" title="Save the map as it is now as a PDF" disabled={saving} onclick={() => saveFile("pdf")}>
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.5v7.5M4.8 7 8 10.2 11.2 7M3 12.5v1h10v-1" /></svg></button>
          <button class="tool png-btn" type="button" aria-label="Save the map as an image" title="Save the map as it is now as a PNG image" disabled={saving} onclick={() => saveFile("png")}>
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 3.5h11v9h-11z" /><path d="M2.5 10.5 6 7.5l3 2.5 2-1.5 2.5 2" /><circle cx="10.5" cy="6" r="1" /></svg></button>
          {/if}
          <button class="tool" type="button" aria-label="Show as a table" title="Show as a table" onclick={() => showTable(true)}>
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 3.5h11v9h-11zM2.5 6.5h11M2.5 9.5h11M6.5 3.5v9" /></svg></button>
          <button class="tool present-btn" type="button" aria-label="Present: only the map and its caption" title="Show only the map ( P ); Esc brings the tools back" onclick={() => setPresent(true)}>
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10" /></svg></button>
          <button class="tool look-btn" type="button" aria-label={dark ? "Draw the map light, on paper" : "Draw the map dark, as a night sky"} title={dark ? "Light" : "Dark"} aria-pressed={!dark} onclick={() => setLook(dark ? "light" : "dark")}>
            <svg viewBox="0 0 16 16" aria-hidden="true">{#if dark}<path d="M13.2 9.6A5.6 5.6 0 0 1 6.4 2.8a5.6 5.6 0 1 0 6.8 6.8Z" />{:else}<circle cx="8" cy="8" r="3" /><path d="M8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M3.4 12.6l1.1-1.1M11.5 4.5l1.1-1.1" />{/if}</svg></button>
        </div>
      </header>
      {#if pop === "find"}
        <section class="pop" id="pop-find" aria-label="Find a declaration">
          <div class="search">
            <input type="search" bind:this={findBox} bind:value={q} onkeydown={key} autocomplete="off" spellcheck="false" placeholder="Find a declaration"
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
        </section>
      {/if}
      {#if pop === "colours"}
        <section class="pop" id="pop-colours" aria-label="Colours and layers">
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
            <label><input type="checkbox" bind:checked={edges} disabled={!budget.all} /> Every use</label>
            {#if hasOutside}<label data-ring-layer><input type="checkbox" bind:checked={ringOn} /> {ringWords}</label>{/if}
            {#if !budget.all}<p class="small muted" data-edge-budget>{budget.reason}</p>{/if}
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
          <p class="small muted keys">With the map focused: arrow keys move it, <kbd>+</kbd> and <kbd>−</kbd> zoom, <kbd>0</kbd> shows it all, <kbd>N</kbd> chooses the next declaration in view (<kbd>Shift</kbd>+<kbd>N</kbd> the one before) and <kbd>Esc</kbd> closes its card. <kbd>/</kbd> finds, <kbd>P</kbd> shows only the map.</p>
        </section>
      {/if}
      {#if pop === "libraries"}
        <section class="pop legend" id="pop-libraries" aria-label="Libraries">
          <p class="eyebrow">Maps shown</p>
          {#if outsideError}<p class="small" role="status" data-outside-error>{outsideError}</p>{/if}
          <ul class="libraries">
            <li data-library={baseLibrary}><button type="button" aria-pressed="true" disabled>{baseA?.doc.project?.name || baseLibrary}</button>
              <span class="small muted">this audit's map</span>
              {#if counts}<p class="small" data-library-made>{`This audit's map: ${plural(counts.declarations, "declaration")}, ${plural(counts.dependencies, "dependency", "dependencies")}.`}</p>{/if}</li>
            {#each libs as r, k (r.library)}
              <li data-library={r.library}>
                <button type="button" aria-pressed={r.on} disabled={r.state === "loading"} onclick={() => toggleLibrary(k)}>{r.library}</button>
                <span class="small muted" data-library-state>{r.state === "loading" ? `${r.note || "loading"}…` : r.by ? `built on by ${r.by}` : "built on"}</span>
                {#if r.on && r.doc}
                  <p class="small" data-library-made>{madeLine(r)}</p>
                {/if}
                {#if r.error}<p class="small" role="status" data-library-error>{r.error}</p>{/if}
              </li>
            {/each}
          </ul>
          {#each threadsBetween as t (t.from + t.to)}
            <p class="small" data-threads={t.to}>{`${plural(t.n, "thread")} from ${t.from} to ${t.to}: ${t.n === 1 ? "a use" : "uses"} of ${t.to}'s declarations.`}</p>
          {/each}
          {#each notFound as nf (nf.from + nf.library)}
            <p class="small" role="status" data-not-found={nf.library}>{nf.words}</p>
          {/each}
          {#if outside}<p class="note small" data-libraries-note>{LIBRARIES_NOTE}</p>{/if}
        </section>
      {/if}
      {#if pop === "changes"}
        <section class="pop legend" id="pop-changes" aria-label="What changed">
          <p class="eyebrow">Compare with</p>
          <ul class="releases">
            <li><button type="button" aria-pressed={!since} onclick={() => setSince(null)}>No comparison</button></li>
            {#each changesList as e (e.from)}
              <li>
                {#if e.path}
                  <button type="button" aria-pressed={since === e.from} data-since={e.from} onclick={() => setSince(e.from)}>Release {e.from}</button>
                {:else}
                  <button type="button" disabled data-since={e.from}>Release {e.from}</button>
                  <p class="small muted" data-unavailable>{e.unavailable}</p>
                {/if}
              </li>
            {/each}
          </ul>
          {#if cmpError}<p class="small" role="status" data-changes-error>{cmpError}</p>{/if}
          {#if cmp}
            <p class="small" data-changes-counts>Since release {cmp.from}: {plural(cmp.counts.added || 0, "declaration")} added, {fmt(cmp.counts.removed || 0)} removed, {fmt(cmp.counts.moved || 0)} moved, {fmt(cmp.counts.changed || 0)} changed; {plural(cmp.counts.reached || 0, "declaration depends", "declarations depend")} on a change.</p>
            <ul class="marks" data-changes-legend>
              {#each code.MARK_KINDS as kind}
                <li><svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d={code.markIcon(kind)} fill="none" stroke={code.CHANGE_MARKS[dark ? "dark" : "light"][kind]} stroke-width="1.6" /></svg>
                  <span>{MARK_WORDS[kind]}</span><em>{fmt(kind === "reached" ? cmp.counts.reached || 0 : cmp.counts[kind] || 0)}</em></li>
              {/each}
            </ul>
            {#if cmp.clusterRows.length}
              <p class="small">Where it changed, by cluster:</p>
              <ul class="small" data-changes-clusters>
                {#each cmp.clusterRows as r (r.label)}<li data-gone={r.gone ? "" : null}><span>{r.label}</span>{#if r.gone}<span class="muted"> (no longer in the map)</span>{/if}: {r.words}</li>{/each}
              </ul>
            {/if}
            {#if cmp.claims.length}
              <p class="small">The claims whose evidence a change reopens:</p>
              <ul class="small" data-changes-claims>
                {#each cmp.claims as id (id)}<li>{#if claimLink(id)}<a href={claimLink(id)}>{claimById(id)?.number || id}</a>{:else}{id}{/if}</li>{/each}
              </ul>
            {/if}
            {#if cmp.removed.length}
              <details class="small" data-changes-removed><summary>Removed since release {cmp.from}</summary>
                <ul>{#each cmp.removed.slice(0, 200) as r (r.name)}<li><code>{r.name}</code> <span class="muted">in {r.module}</span></li>{/each}</ul>
                {#if cmp.removed.length > 200}<p class="muted">and {fmt(cmp.removed.length - 200)} more</p>{/if}
              </details>
            {/if}
            {#if cmp.note}<p class="note" data-changes-note>{cmp.note}</p>{/if}
          {/if}
        </section>
      {/if}
      {#if pop === "clusters"}
      <section class="pop legend" id="pop-clusters" aria-label="Clusters">
        <p class="eyebrow first">Clusters</p>
        <p class="small muted" data-cluster-note>Declarations in each cluster{hasMain ? `, and how many of them ${mainsPhrase} ${A.main.length === 1 ? "uses" : "use"}` : ""}. Choose one to bring it forward.</p>
        <ul class="clusters">
          {#each A.clusters as c, k}
            <li><button type="button" aria-pressed={focus === k} title={c.label} onclick={() => (focus = focus === k ? -1 : k)}>
              <i style:background={swatch(k)} aria-hidden="true"></i><span>{c.label}</span><em>{fmt(c.size)}{#if hasMain}{" · " + fmt(c.used) + " used"}<span class="sr-only">{" by " + mainsPhrase}</span>{/if}{perCluster?.[k] ? ` · ${plural(perCluster[k], "claim")}` : ""}{#if cmp?.clusterWords(c.label)}<span data-cluster-changes> · {cmp.clusterWords(c.label)}</span>{/if}</em>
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
      {/if}
    </div>
    {/if}

    <div class="col right" class:gone={!!present} bind:this={right}>
      {#if selected >= 0}
        <MapCard {A} {index} text={cardText} {textError} library={selected >= 0 && A.lib && A.lib[selected] > 0 ? libraryOf(selected) : null} i={selected} {act} {setAct} {hrefOf} {swatch} {basis} {join} {claimHref} {edgesGot} change={changeOf} {claimLink} sinceRelease={cmp?.from}
          {table} go={(j) => select(j, true, true)} close={() => select(-1, false)} />
      {:else if ringCard}
        <section class="card map-card ring-card" aria-label={`Declaration ${ringCard.name}`} data-ring={ringCard.name}>
          <div class="cf-top"><h2>{ringCard.name.slice(ringCard.name.lastIndexOf(".") + 1)}</h2>
            <button class="close" type="button" aria-label="Close" onclick={() => (ringChosen = -1)}>×</button></div>
          <div class="ns">{ringCard.name}</div>
          <p class="small" data-ring-says>{ringCard.kind} in {ringCard.module}, of the library {ringCard.library}: outside the project, and not part of this audit.</p>
          <p class="small">Used by {plural(ringCard.users.length, "declaration")} of the project:</p>
          <ul class="list" data-ring-users>
            {#each ringCard.users as u (u.i)}
              <li><a href={hrefOf(u.i)} onclick={(e) => { e.preventDefault(); ringChosen = -1; select(u.i, true, true); }} title={A.name[u.i]}>{A.short[u.i]}</a>{#if u.statement}<small>in its statement</small>{/if}</li>
            {/each}
          </ul>
        </section>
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
  /* While the map is open the reader's header and notices take its look, so the page reads as
     one; MapView marks the root with it and unmarks it when it closes. */
  :global(:root[data-map-look] .shell-top) { color: var(--text); }
  .map-view[data-look="dark"], :global(:root[data-map-look="dark"] .shell-top) {
    --map-sky: #0a1222; --map-sky-2: #0f1a31; --map-ink: #e9eef7; --map-ink-2: #a9b5c9; --map-ink-3: #6d7b93; --map-gold: #e9c46a;
    --map-shadow: 0 18px 50px rgba(0, 0, 0, .45);
    --map-glass: rgba(12, 20, 37, .80); --map-line: rgba(160, 182, 220, .16); --map-wash: rgba(255, 255, 255, .05);
    --bg: #0a1222; --surface: #111b2f; --surface-2: #17233b; --text: #e9eef7; --muted: #a9b5c9; --faint: #98a4b8;
    --border: #26344d; --accent: #e9c46a; --on-accent: #1a1405; --accent-soft: rgba(233, 196, 106, .16); --focus: #e9c46a;
    --st-accepted: #5cbf86; --st-proved: #6f9fdc; --st-refuted: #b38ad8; --st-open: #e0a84a; --st-malformed: #e07070;
    --st-unspecified: #8d8a82; --st-out-of-scope: #4a4e4c; --tier-violation: #e07070; --tier-warning: #e0a84a; --tier-obligation: #6f9fdc;
    color-scheme: dark;
  }
  .map-view[data-look="light"], :global(:root[data-map-look="light"] .shell-top) {
    --map-sky: #f6f4ee; --map-sky-2: #fbfaf6; --map-ink: #141a27; --map-ink-2: #4c5567; --map-ink-3: #8a909d; --map-gold: #946300;
    --map-shadow: 0 14px 40px rgba(20, 30, 52, .14);
    --map-glass: rgba(255, 255, 255, .88); --map-line: rgba(20, 30, 52, .12); --map-wash: rgba(20, 30, 52, .045);
    --bg: #f6f4ee; --surface: #ffffff; --surface-2: #f0ede6; --text: #141a27; --muted: #4c5567; --faint: #5f6573;
    --border: #dcd8ce; --accent: #946300; --on-accent: #ffffff; --accent-soft: rgba(148, 99, 0, .12); --focus: #946300;
    --st-accepted: #2e7d4f; --st-proved: #2f5f9e; --st-refuted: #7a4ea3; --st-open: #b7791f; --st-malformed: #b33a3a;
    --st-unspecified: #8d8a82; --st-out-of-scope: #c9c5bb; --tier-violation: #b33a3a; --tier-warning: #8a5b14; --tier-obligation: #2f5f9e;
    color-scheme: light;
  }
  .ring-card .ns { font: 11.5px var(--mono); color: var(--faint); overflow-wrap: anywhere; margin-top: 2px; }
  .part-error { position: absolute; left: 50%; bottom: 20px; transform: translateX(-50%); z-index: 4; max-width: min(640px, calc(100% - 32px));
    margin: 0; padding: 8px 12px; border-radius: 6px; background: var(--map-glass); border: 1px solid var(--st-malformed); color: var(--text); }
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
  .map-canvas :global(.l-ring) { font: 500 8.5px/11px var(--sans); letter-spacing: .1em; text-transform: uppercase; color: var(--map-ink-3); }
  .map-canvas :global(.l-ring-module) { font-size: 7.5px; line-height: 10px; letter-spacing: .06em; opacity: .8; }
  .map-canvas :global(.l-title) { font: 400 15px/18px var(--serif); color: var(--map-ink-2); }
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

  .col { position: absolute; top: 22px; bottom: 22px; display: flex; flex-direction: column; gap: 8px; pointer-events: none; z-index: 2; }
  .left { left: 26px; width: 300px; }
  .right { right: 22px; width: 340px; }
  /* The title sits on the map with no frame; a panel opens under the tools only when asked. */
  .title { pointer-events: auto; flex: none; align-self: flex-start; text-shadow: 0 0 6px var(--map-sky), 0 0 14px var(--map-sky); }
  .title .eyebrow { font-size: 9.5px; letter-spacing: .16em; margin: 0 0 9px; }
  h1 { font: 400 23px/1.14 var(--serif); letter-spacing: -.005em; overflow-wrap: anywhere; text-wrap: balance; }
  .counts { margin: 7px 0 0; color: var(--map-ink-3); font-size: 11.5px; font-variant-numeric: tabular-nums; }
  .counts b { color: var(--map-ink-2); font-weight: 500; }
  .tools { display: flex; gap: 4px; margin: 12px 0 0 -7px; text-shadow: none; }
  .tool { width: 30px; height: 30px; min-height: 30px; padding: 0; border: 0; border-radius: 50%; background: none; color: var(--map-ink-3); cursor: pointer; display: grid; place-items: center; }
  .tool svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; }
  .tool:hover, .tool[aria-expanded="true"] { color: var(--map-ink); background: var(--map-wash); }
  .tool[aria-pressed="true"] { color: var(--map-gold); }
  .pop, .card { pointer-events: auto; background: var(--map-glass); border: 1px solid var(--map-line); border-radius: 8px; box-shadow: var(--map-shadow);
    -webkit-backdrop-filter: blur(14px); backdrop-filter: blur(14px); padding: 14px 15px; min-height: 0; }
  .pop { overflow-y: auto; flex: 0 1 auto; }
  .eyebrow { font: 500 10.5px/1 var(--mono); letter-spacing: .09em; text-transform: uppercase; color: var(--faint); margin: 14px 0 7px; }
  .eyebrow.first { margin-top: 0; }
  .small { font-size: 12.5px; margin: 0 0 8px; }


  .search { position: relative; }
  .search input { width: 100%; font: 12px var(--mono); padding: 8px 10px; border: 1px solid var(--map-line); border-radius: 5px; background: var(--map-wash); color: var(--text); }
  .hits { margin: 8px 0 0; padding: 0; list-style: none; max-height: 300px; overflow-y: auto; }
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
    .col { top: 14px; bottom: auto; }
    .left { left: 16px; right: 16px; width: auto; max-height: calc(100% - 28px); }
    h1 { font-size: 19px; }
    .counts { margin: 4px 0 0; }
    .tools { margin-top: 8px; }
    .pop { max-height: 55vh; }
    .right { top: auto; bottom: 10px; left: 12px; right: 12px; width: auto; max-height: 58%; }
    .table-pane.carded { padding-right: 12px; padding-bottom: 60%; }
    .table-pane { padding: 12px 12px 40px; }
  }
</style>
