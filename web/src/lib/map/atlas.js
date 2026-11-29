// The atlas document (`machinechecked/atlas@1`, docs/DATA_MODEL.md) as the Map view reads it:
// columns by declaration number, the two adjacency lists, and the walks the card offers. Nothing
// here is a status: an edge says that Lean's term for one declaration mentions another.
//
// This module imports nothing, so that it ships in the map's own chunk (lib/map/atlasmap.js).

export const SCHEMA = "machinechecked/atlas@1";

export class AtlasError extends Error {}

export class Atlas {
  constructor(doc) {
    if (!doc || doc.schema !== SCHEMA) throw new AtlasError("This map was written by another version of MachineChecked: rebuild it with the current version.");
    if (doc.form !== "single") throw new AtlasError("This map is stored in parts, which this reader does not read: open it with a newer MachineChecked.");
    const d = doc.declarations;
    this.doc = doc;
    this.n = d.name.length;
    this.name = d.name;
    this.x = Float32Array.from(d.x);
    this.y = Float32Array.from(d.y);
    this.cluster = Int32Array.from(d.cluster);
    this.kind = d.kind;
    this.module = d.module;
    this.tree = Int32Array.from(d.tree);
    this.depth = d.depth;
    this.steps = d.steps;
    this.short = d.name.map(shortName);
    this.namespace = d.name.map((nm, i) => nm.slice(0, Math.max(0, nm.length - this.short[i].length - 1)));
    this.lower = d.name.map((nm) => nm.toLowerCase());
    this.lowerShort = this.short.map((nm) => nm.toLowerCase());
    const u = doc.edges.uses, b = doc.edges.used_by;
    this.usesOff = Int32Array.from(u.offsets);
    this.usesTo = Int32Array.from(u.targets);
    this.inStmt = Uint8Array.from(u.statement);
    this.byOff = Int32Array.from(b.offsets);
    this.byTo = Int32Array.from(b.targets);
    this.usedByCount = new Int32Array(this.n);
    for (let i = 0; i < this.n; i++) this.usedByCount[i] = this.byOff[i + 1] - this.byOff[i];
    this.main = doc.main_results?.declarations || [];
    this.mainSet = new Set(this.main);
    this.star = doc.main_results?.star ?? null;
    this.clusters = doc.clusters?.list || [];
    this.chain = doc.chain || [];
    this.byName = new Map();
    d.name.forEach((nm, i) => { const xs = this.byName.get(nm); if (xs) xs.push(i); else this.byName.set(nm, [i]); });
    // Each declaration's predecessor on one shortest chain of uses from a main result.
    this.prev = new Int32Array(this.n).fill(-1);
    const seen = new Uint8Array(this.n), q = [];
    for (const m of this.main) if (!seen[m]) { seen[m] = 1; q.push(m); }
    for (let k = 0; k < q.length; k++) {
      const v = q[k];
      for (let e = this.usesOff[v]; e < this.usesOff[v + 1]; e++) {
        const w = this.usesTo[e];
        if (!seen[w]) { seen[w] = 1; this.prev[w] = v; q.push(w); }
      }
    }
    // The two arrangements (#815): together (the picture) and apart (every cluster has room).
    // A map without the second has one arrangement, used for both.
    const apart = Array.isArray(d.apart_x) && d.apart_x.length === this.n && Array.isArray(d.apart_y);
    this.at = [
      { x: this.x, y: this.y, cx: this.clusters.map((c) => c.x), cy: this.clusters.map((c) => c.y) },
      apart ? { x: Float32Array.from(d.apart_x), y: Float32Array.from(d.apart_y),
                cx: this.clusters.map((c) => c.apart_x ?? c.x), cy: this.clusters.map((c) => c.apart_y ?? c.y) } : null,
    ];
    this.at[1] ||= this.at[0];
    this.hasApart = apart;
    for (const a of this.at) a.bounds = boundsOf(a.x, a.y, this.n);
    this.bounds = this.at[0].bounds;
  }

  uses(i) { return Array.from(this.usesTo.subarray(this.usesOff[i], this.usesOff[i + 1])); }
  usedBy(i) { return Array.from(this.byTo.subarray(this.byOff[i], this.byOff[i + 1])); }
  // The declarations `i` mentions in its statement (the others are in its value: a proof or a body).
  statementUses(i) {
    const out = new Set();
    for (let e = this.usesOff[i]; e < this.usesOff[i + 1]; e++) if (this.inStmt[e]) out.add(this.usesTo[e]);
    return out;
  }
  kindOf(i) { return this.doc.kinds[this.kind[i]]; }
  moduleOf(i) { return this.doc.modules[this.module[i]]; }
  clusterOf(i) { return this.clusters[this.cluster[i]]; }
  lines(i) {
    const a = this.doc.declarations.line[i], b = this.doc.declarations.end_line[i];
    return a != null && b != null ? b - a + 1 : null;
  }
  column(key, i) { return this.doc.declarations[key]?.[i] ?? null; }

  // The declaration a link names: by its name, and by its module when several share the name.
  find(name, module) {
    const xs = this.byName.get(name) || [];
    if (xs.length <= 1 || !module) return xs.length ? xs[0] : -1;
    return xs.find((i) => this.moduleOf(i) === module) ?? -1;
  }
  ambiguous(i) { return (this.byName.get(this.name[i]) || []).length > 1; }

  // Declarations whose name contains `q`: those whose last component starts with it first, then
  // those whose last component contains it, then the rest; within each, the most used first.
  search(q, limit = 40) {
    q = q.trim().toLowerCase();
    if (!q) return [];
    const a = [], b = [], c = [];
    for (let i = 0; i < this.n; i++) {
      if (this.lower[i].indexOf(q) < 0) continue;
      const l = this.lowerShort[i];
      (l.startsWith(q) ? a : l.includes(q) ? b : c).push(i);
    }
    const rank = (x, y) => this.usedByCount[y] - this.usedByCount[x] || this.name[x].length - this.name[y].length || x - y;
    const out = [];
    for (const xs of [a, b, c]) {
      if (out.length >= limit) break;
      out.push(...xs.sort(rank).slice(0, limit - out.length));
    }
    return out;
  }

  // One shortest chain of uses from a main result down to `i`, main result first; null when no
  // main result reaches it.
  chainTo(i) {
    if (this.steps[i] == null) return null;
    const p = [i];
    while (this.prev[p[p.length - 1]] >= 0) p.push(this.prev[p[p.length - 1]]);
    return p.reverse();
  }

  // Everything reachable from `i` through uses (`down`) or through users (`up`), with the edge
  // by which the walk first reached each one.
  reach(i, up) {
    const off = up ? this.byOff : this.usesOff, to = up ? this.byTo : this.usesTo;
    const seen = new Uint8Array(this.n), list = [], edges = [];
    seen[i] = 1;
    const q = [i];
    for (let k = 0; k < q.length; k++) {
      const v = q[k];
      for (let e = off[v]; e < off[v + 1]; e++) {
        const w = to[e];
        if (seen[w]) continue;
        seen[w] = 1; q.push(w); list.push(w);
        edges.push(up ? w : v, up ? v : w);
      }
    }
    return { list, edges };
  }

  // The highlight a card's action draws: the declarations it names (besides `i`), the uses that
  // join them (as pairs user, used), whether the line is a chain to draw thick, and the list the
  // card shows.
  highlight(kind, i) {
    if (kind === "uses") {
      const list = this.uses(i);
      return { nodes: list, edges: list.flatMap((j) => [i, j]), list };
    }
    if (kind === "users") {
      const list = this.usedBy(i);
      return { nodes: list, edges: list.flatMap((j) => [j, i]), list };
    }
    if (kind === "chain") {
      const p = this.chainTo(i) || [i];
      return { nodes: p, edges: p.slice(1).flatMap((v, k) => [p[k], v]), list: p, ordered: true, thick: true };
    }
    if (kind === "depends") {
      const r = this.reach(i, false);
      return { nodes: r.list, edges: r.edges, list: r.list };
    }
    if (kind === "dependents") {
      const r = this.reach(i, true);
      return { nodes: r.list, edges: r.edges, list: r.list };
    }
    return null;
  }

  longestChain() {
    const p = this.chain;
    return p.length ? { nodes: p, edges: p.slice(1).flatMap((v, k) => [p[k], v]), list: p, ordered: true, thick: true } : null;
  }
}

// A declaration's last component, as the map labels it: `Toy.Defs.triangle` is `triangle`. A
// component in «guillemets» may hold dots.
export function shortName(name) {
  const g = name.match(/«[^»]*»$/);
  if (g) return g[0];
  const k = name.lastIndexOf(".");
  return k >= 0 && k < name.length - 1 ? name.slice(k + 1) : name;
}

// The Lean text of the declarations (`atlas-text.json`): statements and docstrings.
export class AtlasText {
  constructor(doc, n) {
    if (!doc || doc.schema !== "machinechecked/atlas-text@1" || doc.form !== "single") throw new AtlasError("The map's Lean text is in a form this reader does not read.");
    this.statement = doc.statement || [];
    this.cut = doc.statement_cut || [];
    this.doc = doc.doc || [];
    this.n = n;
  }
  of(i) {
    return { statement: this.statement[i] ?? null, cut: !!this.cut[i], doc: this.doc[i] ?? null };
  }
}

function boundsOf(xs, ys, n) {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (let i = 0; i < n; i++) {
    if (xs[i] < x0) x0 = xs[i]; if (xs[i] > x1) x1 = xs[i];
    if (ys[i] < y0) y0 = ys[i]; if (ys[i] > y1) y1 = ys[i];
  }
  return n ? { x0, x1, y0, y1 } : { x0: -1, x1: 1, y0: -1, y1: 1 };
}
