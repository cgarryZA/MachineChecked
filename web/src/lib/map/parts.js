// The parts of a map stored in the split form (docs/DATA_MODEL.md): the names in chunks, the
// other columns, the two halves of the dependencies and the Lean text in chunks, each fetched
// once, when first needed, and joined to the atlas (lib/map/atlas.js). Every part names the
// release it belongs to; one of another release (a file left from another build) is refused.
//
// `get(path)` fetches one of the site's files (lib/data.js, which keeps it inside the audit's
// directory). A single-form map needs none of this: everything is in its one document.

import { AtlasError } from "./atlas.js";

export class Parts {
  constructor(A, get, onChange = () => {}) {
    this.A = A;
    this.get = get;
    this.onChange = onChange;
    this.release = A.doc.release;
    this.pending = new Map();
    this.split = A.split;
  }

  // One file, fetched once; refused when it belongs to another release.
  part(path, what) {
    if (!this.pending.has(path)) {
      const p = this.get(path).then((doc) => {
        if (!doc || doc.release !== this.release) {
          throw new AtlasError(`The map's ${what} (${path}) belong to release ${doc?.release ?? "unknown"}, not to this map's release ${this.release}: they were left from another build. Build the site again.`);
        }
        return doc;
      });
      p.catch(() => this.pending.delete(path));
      this.pending.set(path, p);
    }
    return this.pending.get(path);
  }

  // Every name, a chunk at a time; the map is told as each chunk arrives.
  names() {
    if (!this.split || this.A.hasNames) return Promise.resolve();
    return (this.allNames ||= (async () => {
      const files = this.A.doc.parts.names, size = 4;
      for (let k = 0; k < files.length; k += size) {
        await Promise.all(files.slice(k, k + size).map((f) => this.part(f, "names").then((d) => {
          this.A.setNames(d.from, d.name);
          if (d.private) { const pv = (this.A.cols.private ||= new Array(this.A.n).fill(0)); d.private.forEach((v, j) => { pv[d.from + j] = v; }); }
          this.onChange("names");
        })));
      }
    })());
  }
  // The chunk of names that holds declaration `i`.
  nameOf(i) {
    if (!this.split || this.A.name[i] != null) return Promise.resolve();
    const k = Math.floor(i / this.A.doc.parts.chunk);
    return this.part(this.A.doc.parts.names[k], "names").then((d) => { this.A.setNames(d.from, d.name); this.onChange("names"); });
  }

  columns() {
    if (!this.split || this.A.hasColumns) return Promise.resolve();
    return this.part(this.A.doc.parts.columns, "columns").then((d) => {
      const { release, ...cols } = d;
      this.A.setColumns(cols);
      this.onChange("columns");
    });
  }

  // One half of the dependencies (`uses` or `used_by`), or both.
  half(which) {
    const A = this.A;
    if (!this.split || (which === "uses" ? A.hasUses : A.hasUsedBy)) return Promise.resolve();
    return this.part(A.doc.parts[which], "dependencies").then((d) => {
      if (which === "uses" && !A.hasUses) { A.setUses(d); this.onChange("uses"); }
      if (which === "used_by" && !A.hasUsedBy) { A.setUsedBy(d); this.onChange("used_by"); }
    });
  }
  edges() { return Promise.all([this.half("uses"), this.half("used_by")]); }

  // The Lean text of declaration `i`: one chunk of statements and docstrings.
  text(T, i) {
    if (!T?.split || T.has(i)) return Promise.resolve();
    const k = T.chunkOf(i), file = T.index.files[k];
    return this.part(file, "statements").then((d) => { T.fill(k, d); this.onChange("text"); });
  }

  // Whether drawing every dependency at once is within the map's budget, and why not.
  get edgeBudget() {
    const b = this.A.doc.edge_budget;
    if (!this.split || !b) return { all: true };
    return this.A.doc.counts.dependencies <= b.all_edges_limit ? { all: true } : { all: false, reason: b.reason };
  }
}
