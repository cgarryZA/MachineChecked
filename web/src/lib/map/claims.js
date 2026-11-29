// The map joined to the audit: the claims whose clauses name declarations of the map (the
// atlas's `claims`, docs/DATA_MODEL.md), with each claim's record as the claim's page shows it
// (`record(id)`, from index.json). The map computes no status: a declaration a claim names takes
// that claim's status, as the engine wrote it; a declaration they rest on is only "used by" it.

// The words for the clause fields that name a declaration (`claims[].declarations` roles).
export const ROLES = {
  spec: "its statement in Lean",
  accept: "its proof",
  refute: "a refutation",
  witness: "a witness",
  accept_from: "a proof from other propositions",
  def: "a definition it is mapped to",
  link: "its linked Lean",
};

export class ClaimJoin {
  constructor(A, record) {
    this.A = A;
    this.claims = [];
    this.byDecl = new Map();
    for (const c of A.doc.claims || []) {
      const rec = record(c.id);
      if (!rec || !c.declarations?.length) continue;
      const decls = [...new Set(c.declarations.map(([i]) => i))];
      const entry = { id: c.id, record: rec, decls, roles: c.declarations };
      this.claims.push(entry);
      for (const [i, role] of c.declarations) {
        const xs = this.byDecl.get(i) || [];
        let e = xs.find((x) => x.claim === entry);
        if (!e) { e = { claim: entry, roles: [] }; xs.push(e); }
        if (!e.roles.includes(role)) e.roles.push(role);
        this.byDecl.set(i, xs);
      }
    }
    // Each declaration's class in the claim colouring: the status class of the claims that name
    // it when they agree, "several" when they do not, "support" when one of their declarations
    // rests on it, null otherwise.
    const n = A.n;
    this.kind = new Array(n).fill(null);
    for (const [i, xs] of this.byDecl) {
      const classes = new Set(xs.map((x) => x.claim.record.class));
      this.kind[i] = classes.size === 1 ? [...classes][0] : "several";
    }
    // (A map in parts knows what they rest on once it has its dependencies.)
    const seen = new Uint8Array(n), q = [];
    if (A.hasUses) for (const i of this.byDecl.keys()) { seen[i] = 1; q.push(i); }
    for (let k = 0; k < q.length; k++) {
      const v = q[k];
      for (let e = A.usesOff[v]; e < A.usesOff[v + 1]; e++) {
        const w = A.usesTo[e];
        // (A declaration of another library's map shown beside this one is never marked.)
        if (A.lib && A.lib[w] !== 0) continue;
        if (!seen[w]) { seen[w] = 1; q.push(w); if (this.kind[w] == null) this.kind[w] = "support"; }
      }
    }
  }

  get any() { return this.claims.length > 0; }
  of(i) { return this.byDecl.get(i) || []; }
  find(id) { return this.claims.find((c) => c.id === id) || null; }

  // The claims whose declarations rest on declaration `i` (it is among what they use), in the
  // index's order.
  usedBy(i) {
    const A = this.A, seen = new Uint8Array(A.n), q = A.hasUsedBy && !(A.lib && A.lib[i] !== 0) ? [i] : [], found = new Set();
    seen[i] = 1;
    for (let k = 0; k < q.length; k++) {
      const v = q[k];
      for (let e = A.byOff[v]; e < A.byOff[v + 1]; e++) {
        const w = A.byTo[e];
        if (seen[w]) continue;
        seen[w] = 1; q.push(w);
        for (const x of this.of(w)) found.add(x.claim);
      }
    }
    return this.claims.filter((c) => found.has(c));
  }

  // The highlight of a claim: its declarations and everything they depend on.
  highlight(id) {
    const c = this.find(id);
    if (!c) return null;
    const A = this.A, seen = new Uint8Array(A.n), q = [...c.decls], edges = [];
    for (const i of q) seen[i] = 1;
    for (let k = 0; A.hasUses && k < q.length; k++) {
      const v = q[k];
      for (let e = A.usesOff[v]; e < A.usesOff[v + 1]; e++) {
        const w = A.usesTo[e];
        if (!seen[w]) { seen[w] = 1; q.push(w); edges.push(v, w); }
      }
    }
    return { nodes: q, edges, list: q, claim: c };
  }

  // How many claims have declarations in each cluster.
  perCluster() {
    const out = new Array(this.A.clusters.length).fill(0);
    for (const c of this.claims) for (const k of new Set(c.decls.map((i) => this.A.cluster[i]))) out[k]++;
    return out;
  }

  // The declarations of each class in the claim colouring.
  counts() {
    const out = new Map();
    for (const k of this.kind) if (k != null) out.set(k, (out.get(k) || 0) + 1);
    return out;
  }
}
