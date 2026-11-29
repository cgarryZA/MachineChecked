// What changed since an earlier release, as the engine compared the two releases' maps
// (`machinechecked/atlas-changes@1`, docs/DATA_MODEL.md): the marks the map draws and the words
// it says them in. The engine computed every mark: a mark is the change report's words for a
// declaration, or a plain difference of the two maps. Nothing here is a status or assesses one;
// a declaration that depends on a change is what the change could affect, not what it broke.

export const CHANGES_SCHEMA = "machinechecked/atlas-changes@1";

// The words for each kind of change (contract §5's suggestions).
const CHANGE_WORDS = {
  statement: "its statement changed",
  proof: "only its proof changed",
  source: "only its source text changed",
};
export const changeWords = (c) => CHANGE_WORDS[c] || null;

// The marks' kinds, in the order the legend names them.
export const MARK_KINDS = ["added", "changed", "moved", "removed", "reached"];

export class Changes {
  // `doc` is the comparison; `A` the later map (lib/map/atlas.js) it refers to by number;
  // `release` the release the reader shows. Throws when the document is not of this map.
  constructor(doc, A, release) {
    if (!doc || doc.schema !== CHANGES_SCHEMA) throw new Error("This comparison is in a form this reader does not read.");
    if (doc.release !== release) {
      throw new Error(`This comparison is of release ${doc.release ?? "none"}, not of this map's release ${release}, so it is not shown.`);
    }
    this.doc = doc;
    this.from = doc.from?.release ?? "";
    this.counts = doc.counts || {};
    this.note = typeof doc.note === "string" ? doc.note : "";
    this.claims = Array.isArray(doc.claims_reopened) ? doc.claims_reopened : [];
    this.removed = Array.isArray(doc.removed) ? doc.removed : [];
    const n = A.n, ok = (i) => Number.isInteger(i) && i >= 0 && i < n;
    // Each declaration's mark: {kind, words, claims}.
    this.marks = new Map();
    for (const i of doc.added || []) if (ok(i)) this.marks.set(i, { kind: "added", words: `added since ${this.from}`, claims: [] });
    for (const c of doc.changed || []) {
      if (ok(c.i)) this.marks.set(c.i, { kind: "changed", change: c.change, words: changeWords(c.change) || "changed", claims: c.claims_reopened || [] });
    }
    for (const m of doc.moved || []) {
      if (!ok(m.i)) continue;
      const also = changeWords(m.change);
      this.marks.set(m.i, { kind: "moved", change: m.change, words: `moved from ${m.from_module}` + (also ? `; ${also}` : ""), claims: [] });
    }
    // The claims a moved and changed declaration reopens are listed with the whole comparison;
    // a changed one names its own.
    this.reached = new Set((doc.reached || []).filter((i) => ok(i) && !this.marks.has(i)));
    this.byCluster = new Map((doc.clusters || []).map((c) => [c.label, c]));
    // Each cluster something changed in, in the comparison's order (the later map's clusters,
    // then those only the earlier map had), with whether the later map still has it.
    const later = new Set(A.clusters.map((c) => c.label));
    this.clusterRows = (doc.clusters || []).map((c) => ({ label: c.label, gone: !later.has(c.label), words: this.clusterWords(c.label) }))
      .filter((r) => r.words);
  }

  of(i) {
    const m = this.marks.get(i);
    if (m) return m;
    return this.reached.has(i) ? { kind: "reached", words: "depends on a change", claims: [] } : null;
  }

  // A cluster's counts in words, or null when nothing changed in it.
  clusterWords(label) {
    const c = this.byCluster.get(label);
    if (!c) return null;
    const out = [["added", c.added], ["removed", c.removed], ["moved", c.moved], ["changed", c.changed]]
      .filter(([, k]) => k > 0).map(([w, k]) => `${k} ${w}`);
    return out.length ? out.join(", ") : null;
  }
}
