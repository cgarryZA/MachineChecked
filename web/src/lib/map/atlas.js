// The atlas document (`machinechecked/atlas@1`, docs/DATA_MODEL.md) as the Map view reads it:
// columns by declaration number, the two adjacency lists, and the walks the card offers. Nothing
// here is a status: an edge says that Lean's term for one declaration mentions another.
//
// This module imports nothing, so that it ships in the map's own chunk (lib/map/atlasmap.js).

export const SCHEMA = "machinechecked/atlas@1";

export class AtlasError extends Error {}

// Why a map is not this audit's, in plain words, or null when it is: its release must be the
// index's, and the project commit and repository it was made from the audit's (the descriptor's
// when the audit is read from elsewhere, else the index's). A map that names no commit (a project
// outside Git) is drawn. A status is joined to a point by claim id, so a map of another build
// would put this audit's statuses on declarations it never assessed in that form.
export function mapMismatch(doc, index, descriptor) {
  const short = (c) => String(c).slice(0, 7);
  const audit = descriptor?.formalisation || index?.project || {};
  const mine = doc?.project || {};
  if (doc?.release !== index?.release) {
    return `This map was made for another release (${doc?.release ?? "none"}) than this audit (${index?.release ?? "none"}), so it is not shown.`;
  }
  const sameCommit = (a, b) => typeof a === "string" && typeof b === "string" && a.length >= 7 && b.length >= 7 &&
    (a.toLowerCase().startsWith(b.toLowerCase()) || b.toLowerCase().startsWith(a.toLowerCase()));
  if (mine.commit && !sameCommit(mine.commit, audit.commit)) {
    return `This map was made from another commit of the project (${short(mine.commit)}) than this audit (${audit.commit ? short(audit.commit) : "none"}), so it is not shown.`;
  }
  if (mine.repository && String(mine.repository).toLowerCase() !== String(audit.repository || "").toLowerCase()) {
    return `This map was made from another repository (${mine.repository}) than this audit (${audit.repository || "none"}), so it is not shown.`;
  }
  return null;
}

export class Atlas {
  constructor(doc) {
    if (!doc || doc.schema !== SCHEMA) throw new AtlasError("This map was written by another version of MachineChecked: rebuild it with the current version.");
    if (doc.form !== "single" && doc.form !== "split") throw new AtlasError("This map is stored in a form this reader does not read: open it with a newer MachineChecked.");
    const d = doc.declarations;
    this.doc = doc;
    // A large map is stored in parts (docs/DATA_MODEL.md, the split form): its first part holds
    // what is drawn; the names, the other columns, the dependencies and the Lean text are
    // fetched when needed (lib/map/parts.js) and joined here as they arrive.
    this.split = doc.form === "split";
    this.n = d.x.length;
    this.x = Float32Array.from(d.x);
    this.y = Float32Array.from(d.y);
    this.cluster = Int32Array.from(d.cluster);
    this.kind = d.kind;
    this.tree = Int32Array.from(d.tree);
    this.depth = d.depth;
    this.steps = d.steps;
    this.cols = this.split ? { depended_on_by: d.depended_on_by } : d;
    // Maps shown side by side (lib/map/libraries.js): each declaration's library, the libraries,
    // and how many declarations of its own library use each one, which sizes its point.
    this.lib = Array.isArray(d.lib) ? Int32Array.from(d.lib) : null;
    this.libraries = Array.isArray(doc.libraries) ? doc.libraries : null;
    this.within = Array.isArray(d.within_users) ? Int32Array.from(d.within_users) : null;
    this.module = this.split ? null : d.module;
    this.name = new Array(this.n).fill(null);
    this.short = new Array(this.n).fill("");
    this.namespace = new Array(this.n).fill("");
    this.lower = new Array(this.n).fill(null);
    this.lowerShort = new Array(this.n).fill("");
    this.byName = new Map();
    this.namesKnown = 0;
    this.main = doc.main_results?.declarations || [];
    this.mainSet = new Set(this.main);
    this.star = doc.main_results?.star ?? null;
    this.clusters = doc.clusters?.list || [];
    this.chain = doc.chain || [];
    this.usedByCount = new Int32Array(this.n);
    // How many declarations use each one directly sizes its point; the split form's first part
    // may carry it (`users`), else it is known with the dependencies.
    if (Array.isArray(d.users) && d.users.length === this.n) { this.usedByCount.set(d.users); this.cols.users = d.users; }
    this.prev = new Int32Array(this.n).fill(-1);
    this.hasUses = false;
    this.hasUsedBy = false;
    if (!this.split) {
      this.setNames(0, d.name);
      this.setEdges(doc.edges.uses, doc.edges.used_by);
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

  // The names of declarations `from`, `from + 1`, … (all of them, in the single form).
  setNames(from, names) {
    for (let k = 0; k < names.length; k++) {
      const i = from + k, nm = names[k];
      if (i >= this.n || this.name[i] != null) continue;
      this.name[i] = nm;
      this.short[i] = shortName(nm);
      this.namespace[i] = nm.slice(0, Math.max(0, nm.length - this.short[i].length - 1));
      this.lower[i] = nm.toLowerCase();
      this.lowerShort[i] = this.short[i].toLowerCase();
      const xs = this.byName.get(nm);
      if (xs) xs.push(i); else this.byName.set(nm, [i]);
      this.namesKnown++;
    }
  }
  get hasNames() { return this.namesKnown === this.n; }

  // The columns stored apart from the first part (the split form's `columns.json`).
  setColumns(cols) {
    this.cols = { ...this.cols, ...cols };
    this.module = cols.module;
  }
  get hasColumns() { return !!this.module; }

  // The two halves of the dependencies, and what is read from them; a map in parts may have one
  // half before the other.
  setEdges(u, b) { this.setUses(u); this.setUsedBy(b); }
  setUses(u) {
    this.usesOff = Int32Array.from(u.offsets);
    this.usesTo = Int32Array.from(u.targets);
    this.inStmt = Uint8Array.from(u.statement);
    // Each declaration's predecessor on one shortest chain of uses from a main result.
    this.prev.fill(-1);
    const seen = new Uint8Array(this.n), q = [];
    for (const m of this.main) if (!seen[m]) { seen[m] = 1; q.push(m); }
    for (let k = 0; k < q.length; k++) {
      const v = q[k];
      for (let e = this.usesOff[v]; e < this.usesOff[v + 1]; e++) {
        const w = this.usesTo[e];
        if (!seen[w]) { seen[w] = 1; this.prev[w] = v; q.push(w); }
      }
    }
    this.hasUses = true;
  }
  setUsedBy(b) {
    this.byOff = Int32Array.from(b.offsets);
    this.byTo = Int32Array.from(b.targets);
    for (let i = 0; i < this.n; i++) this.usedByCount[i] = this.byOff[i + 1] - this.byOff[i];
    this.hasUsedBy = true;
  }
  get hasEdges() { return this.hasUses && this.hasUsedBy; }
  // The half of the dependencies a card's list or highlight walks.
  static HALF = { uses: "uses", chain: "uses", depends: "uses", users: "used_by", dependents: "used_by" };

  uses(i) { return this.hasUses ? Array.from(this.usesTo.subarray(this.usesOff[i], this.usesOff[i + 1])) : []; }
  usedBy(i) { return this.hasUsedBy ? Array.from(this.byTo.subarray(this.byOff[i], this.byOff[i + 1])) : []; }
  // The declarations `i` mentions in its statement (the others are in its value: a proof or a body).
  statementUses(i) {
    const out = new Set();
    if (!this.hasUses) return out;
    for (let e = this.usesOff[i]; e < this.usesOff[i + 1]; e++) if (this.inStmt[e]) out.add(this.usesTo[e]);
    return out;
  }
  kindOf(i) { return this.doc.kinds[this.kind[i]]; }
  moduleOf(i) { return this.module ? this.doc.modules[this.module[i]] : null; }
  clusterOf(i) { return this.clusters[this.cluster[i]]; }
  lines(i) {
    const a = this.column("line", i), b = this.column("end_line", i);
    return a != null && b != null ? b - a + 1 : null;
  }
  column(key, i) {
    if (key === "users" && !this.cols.users && (this.hasUsedBy || !this.split)) return this.usedByCount[i];
    return this.cols[key]?.[i] ?? null;
  }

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
      if (this.lower[i] == null || this.lower[i].indexOf(q) < 0) continue;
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

// The Lean text of the declarations (`atlas-text.json`): statements and docstrings. In the split
// form it is filled a chunk at a time (`fill`), and `has(i)` says whether `i`'s chunk is here.
export class AtlasText {
  constructor(doc, n) {
    if (!doc || doc.schema !== "machinechecked/atlas-text@1" || (doc.form !== "single" && doc.form !== "split")) throw new AtlasError("The map's Lean text is in a form this reader does not read.");
    this.split = doc.form === "split";
    this.index = doc;
    if (this.split) {
      this.statement = new Array(n).fill(null);
      this.cut = new Uint8Array(n);
      this.doc = new Array(n).fill(null);
      this.loaded = new Set();
      this.n = n;
      return;
    }
    this.statement = doc.statement || [];
    this.cut = doc.statement_cut || [];
    this.doc = doc.doc || [];
    this.n = n;
  }
  of(i) {
    return { statement: this.statement[i] ?? null, cut: !!this.cut[i], doc: this.doc[i] ?? null };
  }
  chunkOf(i) { return this.split ? Math.floor(i / this.index.chunk) : 0; }
  has(i) { return !this.split || this.loaded.has(this.chunkOf(i)); }
  fill(k, part) {
    const from = part.from;
    for (let j = 0; j < (part.statement || []).length; j++) {
      this.statement[from + j] = part.statement[j];
      this.cut[from + j] = part.statement_cut?.[j] ? 1 : 0;
      this.doc[from + j] = part.doc?.[j] ?? null;
    }
    this.loaded.add(k);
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
