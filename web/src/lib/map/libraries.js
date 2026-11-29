// Maps side by side (#849): the map of this audit's project and the maps of libraries it builds on
// that the reader asks for, drawn as one, each where it stays clear of the others, with a thread
// for every use from one library to another, joined by name (docs/DATA_MODEL.md, the part of
// what the project uses outside it).
//
// A neighbour's map comes from wherever its own site publishes it. It is untrusted data: it is
// fetched without credentials, checked against the atlas document's shape before any of it is
// used, and every string of it is shown as text. None of it is ever run, and none of it carries
// this audit's claims or statuses.

import { SCHEMA } from "./atlas.js";

export const OUTSIDE_SCHEMA = "machinechecked/atlas-outside@1";

// ---- checking an atlas document from elsewhere -------------------------------------------------

const isInt = (v) => Number.isInteger(v);
const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const isStr = (v) => typeof v === "string";
const opt = (test) => (v) => v == null || test(v);

// What is wrong with `doc` as an atlas document in the single form, in a plain sentence, or
// null. Every column the reader draws or counts is checked: its length, its kind of value, and
// that every declaration number it holds is one of the map's.
export function atlasProblem(doc) {
  if (!doc || typeof doc !== "object") return "it is not a JSON object";
  if (doc.schema !== SCHEMA) return `it is not a map of this version (schema ${JSON.stringify(String(doc.schema ?? "none")).slice(0, 60)})`;
  if (doc.form !== "single") return "it is stored in parts, which a map shown beside another is not read in yet";
  const d = doc.declarations, e = doc.edges;
  if (!d || typeof d !== "object" || !Array.isArray(d.name)) return "it has no declarations";
  const n = d.name.length;
  const col = (key, test) => (Array.isArray(d[key]) && d[key].length === n && d[key].every(test) ? null : `its column ${key} is not as an atlas document has it`);
  const kinds = Array.isArray(doc.kinds) && doc.kinds.every(isStr) ? doc.kinds.length : -1;
  const modules = Array.isArray(doc.modules) && doc.modules.every(isStr) ? doc.modules.length : -1;
  const clusters = doc.clusters?.list;
  if (kinds < 0 || modules < 0) return "its kinds or modules are not lists of names";
  if (!Array.isArray(clusters) || !clusters.every((c) => c && isStr(c.label) && [c.x, c.y, c.r].every(isNum) && opt(isNum)(c.apart_x) && opt(isNum)(c.apart_y) && opt(isInt)(c.family))) {
    return "its clusters are not as an atlas document has them";
  }
  const decl = (v) => isInt(v) && v >= 0 && v < n;
  const problem = col("name", isStr) || col("x", isNum) || col("y", isNum) || col("apart_x", isNum) || col("apart_y", isNum)
    || col("cluster", (v) => isInt(v) && v >= 0 && v < clusters.length) || col("kind", (v) => isInt(v) && v >= 0 && v < kinds)
    || col("module", (v) => isInt(v) && v >= 0 && v < modules) || col("tree", (v) => v === -1 || decl(v))
    || col("depth", (v) => isInt(v) && v >= 0) || col("steps", opt((v) => isInt(v) && v >= 0));
  if (problem) return problem;
  for (const key of ["private", "line", "end_line", "depends_on", "depended_on_by", "external", "folded", "sorry"]) {
    if (d[key] !== undefined && col(key, opt(isInt))) return col(key, opt(isInt));
  }
  const csr = (c, stmt) => c && Array.isArray(c.offsets) && c.offsets.length === n + 1 && Array.isArray(c.targets)
    && c.offsets.every((v, k) => isInt(v) && v >= 0 && v <= c.targets.length && (k === 0 ? v === 0 : v >= c.offsets[k - 1]))
    && c.offsets[n] === c.targets.length && c.targets.every(decl)
    && (!stmt || (Array.isArray(c.statement) && c.statement.length === c.targets.length));
  if (!e || !csr(e.uses, true) || !csr(e.used_by, false)) return "its dependencies are not as an atlas document has them";
  const m = doc.main_results;
  if (m && (!Array.isArray(m.declarations) || !m.declarations.every(decl) || !opt(decl)(m.star))) return "its main results are not declarations of it";
  if (doc.chain && (!Array.isArray(doc.chain) || !doc.chain.every(decl))) return "its longest chain is not of declarations of it";
  const p = doc.project;
  if (p && (typeof p !== "object" || !opt(isStr)(p.name) || !opt(isStr)(p.commit) || !opt(isStr)(p.repository))) return "its project is not named as an atlas document names it";
  if (!opt(isStr)(doc.release)) return "its release is not named";
  if (doc.text != null && !isStr(doc.text)) return "its Lean text is not named as an atlas document names it";
  return null;
}

// What is wrong with the first part of an atlas document stored in parts (docs/DATA_MODEL.md,
// the split form), or null: its drawn columns and the paths of its parts. The parts themselves
// are checked as they arrive (lib/map/parts.js), and the map joined from them as a whole.
export function splitProblem(doc) {
  if (!doc || typeof doc !== "object" || doc.schema !== SCHEMA || doc.form !== "split") return "it is not a map stored in parts";
  const d = doc.declarations, p = doc.parts;
  if (!d || !Array.isArray(d.x)) return "it has no declarations";
  const n = d.x.length;
  for (const key of ["y", "apart_x", "apart_y", "cluster", "kind", "tree", "depth", "steps"]) {
    if (!Array.isArray(d[key]) || d[key].length !== n) return `its column ${key} is not as an atlas document has it`;
  }
  const rel = (v) => typeof v === "string" && v && !/^[a-z][\w+.-]*:|^\/|(^|\/)\.\.(\/|$)/i.test(v);
  if (!p || !isInt(p.chunk) || p.chunk < 1 || !Array.isArray(p.names) || !p.names.every(rel) || p.names.length !== Math.ceil(n / p.chunk)
      || !rel(p.columns) || !rel(p.uses) || !rel(p.used_by)) return "its parts are not named as an atlas document names them";
  if (!isStr(doc.release)) return "its release is not named";
  return null;
}

// What is wrong with the outside part (`atlas-outside.json`), or null.
export function outsideProblem(part, n) {
  if (!part || part.schema !== OUTSIDE_SCHEMA) return "it is not the part of a map that names what its project uses outside it";
  const d = part.declarations;
  if (!d || !Array.isArray(d.name) || !d.name.every(isStr)) return "it names no declarations";
  const m = d.name.length;
  const csr = (c, count, bound) => c && Array.isArray(c.offsets) && c.offsets.length === count + 1 && Array.isArray(c.targets)
    && c.offsets[count] === c.targets.length && c.targets.every((v) => isInt(v) && v >= 0 && v < bound)
    && Array.isArray(c.statement) && c.statement.length === c.targets.length;
  if (!csr(part.uses, n, m) || !csr(part.used_by, m, n)) return "its uses are not as the part has them";
  if (!Array.isArray(part.neighbours) || !part.neighbours.every((nb) => nb && isStr(nb.library) && isStr(nb.atlas))) return "its neighbours are not named as the part names them";
  if (!Array.isArray(part.libraries)) return "its libraries are not listed";
  return null;
}

// ---- fetching from elsewhere ---------------------------------------------------------------------

// A JSON document from another site, as untrusted data: no credentials, no referrer, nothing of
// it run. Throws an error whose message says why, in plain words.
export async function fetchUntrusted(url) {
  let u;
  try { u = new URL(url, location.href); } catch { throw new Error(`its address (${String(url).slice(0, 80)}) is not an address`); }
  if (u.protocol !== "https:" && u.protocol !== "http:" && u.protocol !== "file:") throw new Error(`its address is not a web address (${u.protocol})`);
  let r;
  try { r = await fetch(u.href, { credentials: "omit", referrerPolicy: "no-referrer", redirect: "follow", cache: "no-cache" }); }
  catch { throw new Error(`it could not be fetched from ${u.href}`); }
  if (!r.ok) throw new Error(`${u.href} answered ${r.status}`);
  try { return await r.json(); } catch { throw new Error(`${u.href} is not JSON`); }
}

// ---- placing and joining -----------------------------------------------------------------------

// The circle a map's points fill, in each arrangement.
function ringOf(d) {
  return [[d.x, d.y], [d.apart_x ?? d.x, d.apart_y ?? d.y]].map(([xs, ys]) => {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, r = 0;
    for (let i = 0; i < xs.length; i++) { x0 = Math.min(x0, xs[i]); x1 = Math.max(x1, xs[i]); y0 = Math.min(y0, ys[i]); y1 = Math.max(y1, ys[i]); }
    if (!xs.length) { x0 = x1 = y0 = y1 = 0; }
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    for (let i = 0; i < xs.length; i++) r = Math.max(r, Math.hypot(xs[i] - cx, ys[i] - cy));
    return { cx, cy, r, top: y0 };
  });
}
const gapOf = (a, b) => 2 + 0.1 * Math.min(a, b);
// Where a further map's centre goes, in each arrangement: against a map that is there, clear of
// the others, as near the first as there is room; the first stays where it is.
function seat(placed, rings) {
  if (!placed.length) return rings.map((g) => [g.cx, g.cy]);
  let best = null;
  for (const P of placed) for (let k = 0; k < 12; k++) {
    const ang = Math.PI + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * Math.PI / 6;
    const at = [0, 1].map((a) => { const dd = P.ring[a].r + rings[a].r + gapOf(P.ring[a].r, rings[a].r);
      return [P.at[a][0] + dd * Math.cos(ang), P.at[a][1] + dd * Math.sin(ang)]; });
    const clear = [0, 1].every((a) => placed.every((Q) =>
      Math.hypot(at[a][0] - Q.at[a][0], at[a][1] - Q.at[a][1]) >= Q.ring[a].r + rings[a].r + gapOf(Q.ring[a].r, rings[a].r) - 1e-6));
    const far = Math.hypot(at[1][0] - placed[0].at[1][0], at[1][1] - placed[0].at[1][1]);
    if (clear && (!best || far < best.far - 1e-6)) best = { at, far };
  }
  if (best) return best.at;
  const reach = [0, 1].map((a) => Math.max(...placed.map((Q) => Math.abs(Q.at[a][0] - placed[0].at[a][0]) + Q.ring[a].r)));
  return [0, 1].map((a) => [placed[0].at[a][0] - reach[a] - rings[a].r - gapOf(rings[a].r, rings[a].r), placed[0].at[a][1]]);
}

const csrOf = (lists) => {
  const offsets = [0], targets = [], statement = [];
  for (const l of lists) { for (const [j, s] of l) { targets.push(j); statement.push(s); } offsets.push(targets.length); }
  return { offsets, targets, statement };
};

// The maps shown, as one atlas document in the single form, which the map draws as it draws
// one: `maps` the documents in order (this audit's project first, never moved), each
// `{doc, name, title, address, outside}`, where `outside` is the part naming what that map's
// declarations use outside it, if known. A use of another map's declaration becomes a thread when
// that map is shown, joined by name; a name that map does not have is counted, never guessed.
// Steps are counted from this audit's main results, across the maps; the sizes of points count
// the uses within each library, so a map looks the same with another beside it.
export function compose(maps) {
  const first = maps[0].doc, out = { ...first, form: "single" };
  const placed = [], libraries = [];
  const D = { name: [], private: [], kind: [], module: [], line: [], end_line: [], cluster: [], x: [], y: [], apart_x: [], apart_y: [],
              tree: [], depth: [], steps: [], depends_on: [], depended_on_by: [], external: [], folded: [], sorry: [], lib: [] };
  const kinds = [], modules = [], clusters = [], families = [];
  const kindOf = (k) => { const q = kinds.indexOf(k); return q < 0 ? kinds.push(k) - 1 : q; };
  const uses = [];
  maps.forEach((M, k) => {
    const d = M.doc.declarations, n = d.name.length, o = D.name.length;
    const rings = ringOf(d), at = seat(placed, rings), off = rings.map((g, a) => [at[a][0] - g.cx, at[a][1] - g.cy]);
    placed.push({ ring: rings, at });
    const kind = M.doc.kinds.map(kindOf), mo = modules.length, co = clusters.length, fo = families.length;
    modules.push(...M.doc.modules);
    for (const f of M.doc.clusters.families || []) families.push({ ...f, clusters: (f.clusters || []).map((c) => c + co) });
    M.doc.clusters.list.forEach((c, r) => clusters.push({ ...c, lib: k, rank: r, family: c.family == null ? null : c.family + fo,
      x: c.x + off[0][0], y: c.y + off[0][1], apart_x: (c.apart_x ?? c.x) + off[1][0], apart_y: (c.apart_y ?? c.y) + off[1][1] }));
    for (let i = 0; i < n; i++) {
      D.name.push(d.name[i]); D.private.push(d.private?.[i] ?? 0); D.kind.push(kind[d.kind[i]]); D.module.push(d.module[i] + mo);
      D.line.push(d.line?.[i] ?? null); D.end_line.push(d.end_line?.[i] ?? null); D.cluster.push(d.cluster[i] + co);
      D.x.push(d.x[i] + off[0][0]); D.y.push(d.y[i] + off[0][1]);
      D.apart_x.push((d.apart_x ?? d.x)[i] + off[1][0]); D.apart_y.push((d.apart_y ?? d.y)[i] + off[1][1]);
      D.tree.push(d.tree[i] < 0 ? -1 : d.tree[i] + o); D.depth.push(d.depth[i]);
      for (const key of ["depends_on", "depended_on_by", "external", "folded", "sorry"]) D[key].push(d[key]?.[i] ?? null);
      D.lib.push(k);
      const u = M.doc.edges.uses, list = [];
      for (let e = u.offsets[i]; e < u.offsets[i + 1]; e++) list.push([u.targets[e] + o, u.statement[e] ? 1 : 0]);
      uses.push(list);
    }
    const top = rings.map((g, a) => [at[a][0], g.top + off[a][1] - 2.5]);
    libraries.push({ name: M.name, title: M.title, address: M.address ?? null, from: o, to: o + n, top,
      release: M.doc.release ?? null, project: M.doc.project ?? {}, text: M.text ?? null, notFound: [] });
  });
  // The uses from one library to another, by name, for every pair shown.
  const byName = new Map();
  D.name.forEach((nm, i) => { if (!byName.has(nm)) byName.set(nm, i); });
  let cross = 0;
  maps.forEach((M, k) => {
    const part = M.outside, L = libraries[k];
    if (!part) return;
    const shown = new Set(libraries.filter((_, q) => q !== k).map((Q) => Q.name));
    const names = part.declarations.name, lib = (j) => { const nm = names[j]; return nm.split(".")[0]; };
    const missing = new Set(), missingUses = new Map();
    for (let i = 0; i < L.to - L.from; i++) {
      for (let e = part.uses.offsets[i]; e < part.uses.offsets[i + 1]; e++) {
        const j = part.uses.targets[e];
        if (!shown.has(lib(j))) continue;
        const t = byName.get(names[j]);
        if (t == null || D.lib[t] === k) { missing.add(names[j]); missingUses.set(names[j], (missingUses.get(names[j]) || 0) + 1); continue; }
        uses[L.from + i].push([t, part.uses.statement[e] ? 1 : 0]);
        cross++;
      }
    }
    // Each shown library a name was looked for in, with the names it does not have.
    for (const Q of libraries) if (Q !== L) {
      const lost = [...missing].filter((nm) => nm.split(".")[0] === Q.name).sort();
      // (With the revision of it this map's project was built against, when its part says.)
      const pinned = (part.neighbours || []).find((nb) => nb.library === Q.name)?.commit ?? null;
      // (Each with how many of this map's declarations use it.)
      const times = lost.reduce((s, nm) => s + missingUses.get(nm), 0);
      if (lost.length) L.notFound.push({ library: Q.name, names: lost, uses: times, pinned: typeof pinned === "string" ? pinned : null });
    }
  });
  // The revision of each library the map that builds on it was built against, as that map's
  // part names it (`neighbours[].commit`), when it does.
  for (const Q of libraries) {
    for (const M of maps) {
      const nb = (M.outside?.neighbours || []).find((x) => x.library === Q.name);
      if (nb) { Q.pinned = typeof nb.commit === "string" ? nb.commit : null; Q.pinnedBy = M.title; break; }
    }
  }
  for (const l of uses) l.sort((a, b) => a[0] - b[0]);
  const n = D.name.length, by = Array.from({ length: n }, () => []), within = new Array(n).fill(0);
  uses.forEach((l, i) => { for (const [j] of l) { by[j].push([i, 0]); if (D.lib[i] === D.lib[j]) within[j]++; } });
  // Steps from this audit's main results, across the maps shown.
  const mains = first.main_results?.declarations || [];
  const steps = new Array(n).fill(null), q = [];
  for (const m of mains) if (steps[m] == null) { steps[m] = 0; q.push(m); }
  for (let h = 0; h < q.length; h++) for (const [w] of uses[q[h]]) if (steps[w] == null) { steps[w] = steps[q[h]] + 1; q.push(w); }
  D.steps = steps;
  D.within_users = within;
  out.declarations = D;
  out.kinds = kinds; out.modules = modules;
  out.clusters = { ...first.clusters, list: clusters, families };
  out.edges = { uses: csrOf(uses), used_by: csrOf(by) };
  out.libraries = libraries;
  out.counts = { ...first.counts, declarations: n, dependencies: uses.reduce((s, l) => s + l.length, 0), across: cross,
    max_steps: Math.max(0, ...steps.filter((s) => s != null)), max_depth: Math.max(0, ...D.depth),
    used: steps.filter((s) => s != null).length, unused: steps.filter((s) => s == null).length };
  return out;
}
