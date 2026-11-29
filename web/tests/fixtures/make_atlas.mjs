// A synthetic atlas document (`machinechecked/atlas@1`, single form) for the reader's browser
// tests, made deterministically from a seed: the toy example's declarations (so that its claims
// name points of the map) and as many invented lemmas as asked, in invented modules. Nothing in it
// comes from a real project.
//
//   node web/tests/fixtures/make_atlas.mjs <site dir> [declarations]
//
// writes `data/atlas.json` and `data/atlas-text.json` into a site directory and names them in its
// `data/index.json`. The default size is the tests' (a few dozen declarations); 5000 and 100000
// check that the map stays smooth.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// A small deterministic generator (mulberry32).
function random(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const WORDS = ["Bound", "Order", "Sum", "Limit", "Measure", "Filter", "Norm", "Series", "Group", "Ring",
  "Field", "Module", "Basis", "Rank", "Trace", "Kernel", "Image", "Cover", "Chain", "Graph", "Path",
  "Cycle", "Tree", "Flow", "Cut", "Match", "Prime", "Divisor", "Parity", "Index"];
const VERBS = ["le", "lt", "eq", "pos", "nonneg", "mono", "add", "mul", "sub", "comm", "assoc", "succ",
  "zero", "one", "inj", "surj", "mem", "subset", "sup", "inf"];

// The toy example's own declarations, in its modules, with the uses its Lean has.
const TOY = [
  ["Toy.IsEven", "Toy.Defs", "def", [], [], "A natural number is even when it is twice another."],
  ["Toy.triangle", "Toy.Defs", "def", [], [], "The `n`-th triangular number."],
  ["Toy.PaperSpec.thm_even_add", "Toy.PaperSpec", "def", ["Toy.IsEven"], [], "Theorem 2.1: the sum of two even numbers is even."],
  ["Toy.PaperSpec.thm_triangle", "Toy.PaperSpec", "def", ["Toy.triangle"], [], null],
  ["Toy.PaperSpec.prop_pred", "Toy.PaperSpec", "def", [], [], null],
  ["Toy.PaperSpec.prop_pred_pos", "Toy.PaperSpec", "def", [], [], null],
  ["Toy.PaperSpec.thm_bound", "Toy.PaperSpec", "def", ["Toy.triangle"], [], "Theorem 2.5, as the paper states it."],
  ["Toy.PaperSpec.cor_even_triangle", "Toy.PaperSpec", "def", ["Toy.IsEven", "Toy.triangle"], [], null],
  ["Toy.Acceptance.thm_even_add", "Toy.Acceptance", "theorem", ["Toy.PaperSpec.thm_even_add"], ["Toy.IsEven"], null],
  ["Toy.Acceptance.thm_even_add_hypotheses", "Toy.Acceptance", "theorem", ["Toy.IsEven"], [], null],
  ["Toy.Acceptance.thm_triangle", "Toy.Acceptance", "theorem", ["Toy.PaperSpec.thm_triangle"], ["Toy.triangle"], null],
  ["Toy.Acceptance.prop_pred", "Toy.Acceptance", "theorem", ["Toy.PaperSpec.prop_pred"], [], null],
  ["Toy.Acceptance.prop_pred_pos", "Toy.Acceptance", "theorem", ["Toy.PaperSpec.prop_pred_pos"], [], null],
  ["Toy.Acceptance.thm_bound", "Toy.Acceptance", "theorem", ["Toy.PaperSpec.thm_bound"], ["Toy.triangle"], null],
];
// The claims of the toy example's index, with the declarations their clauses name.
const CLAIMS = [
  ["T:def:even", [["Toy.IsEven", "def"], ["Toy.triangle", "def"]]],
  ["T:thm:even-add", [["Toy.PaperSpec.thm_even_add", "spec"], ["Toy.Acceptance.thm_even_add", "accept"], ["Toy.Acceptance.thm_even_add_hypotheses", "witness"]]],
  ["T:thm:triangle", [["Toy.PaperSpec.thm_triangle", "spec"], ["Toy.Acceptance.thm_triangle", "accept"]]],
  ["T:prop:pred", [["Toy.PaperSpec.prop_pred", "spec"], ["Toy.Acceptance.prop_pred", "refute"], ["Toy.PaperSpec.prop_pred_pos", "spec"], ["Toy.Acceptance.prop_pred_pos", "accept"]]],
  ["T:thm:bound", [["Toy.PaperSpec.thm_bound", "spec"], ["Toy.Acceptance.thm_bound", "accept"]]],
  ["T:cor:even-triangle", [["Toy.PaperSpec.cor_even_triangle", "spec"], ["Toy.triangle", "def"]]],
];

export function makeAtlas({ declarations = 48, seed = 7, release = "r-46b17c226b67" } = {}) {
  const rnd = random(seed);
  const pick = (xs) => xs[Math.floor(rnd() * xs.length)];
  // Invented modules: a few directories of a few files each, more for a larger project.
  const extra = Math.max(0, declarations - TOY.length);
  const dirs = Math.max(2, Math.min(30, Math.round(Math.sqrt(extra / 12))));
  const modules = new Set(["Toy.Defs", "Toy.PaperSpec", "Toy.Acceptance"]);
  const synth = [];
  for (let d = 0; d < dirs; d++) {
    const files = 1 + Math.floor(rnd() * Math.max(2, Math.sqrt(extra / 400)));
    for (let f = 0; f < files; f++) synth.push(`Toy.${WORDS[d % WORDS.length]}${d >= WORDS.length ? d : ""}.${pick(WORDS)}${pick(WORDS)}`);
  }
  synth.forEach((m) => modules.add(m));
  // Declarations: the toy's, then invented lemmas, each module's in a block.
  const decls = TOY.map(([name, module, kind, st, val, doc]) => ({ name, module, kind, st, val, doc }));
  const names = new Set(decls.map((d) => d.name));
  for (let k = 0; k < extra; k++) {
    const module = synth[Math.floor((k / extra) * synth.length)];
    let name;
    do name = `${module}.${pick(WORDS).toLowerCase()}_${pick(VERBS)}_${k}`; while (names.has(name));
    names.add(name);
    const kind = rnd() < 0.78 ? "theorem" : rnd() < 0.7 ? "def" : pick(["abbrev", "instance", "structure", "class", "inductive"]);
    decls.push({ name, module, kind, st: [], val: [], doc: rnd() < 0.3 ? `A ${pick(WORDS).toLowerCase()} lemma about ${pick(WORDS).toLowerCase()}s.` : null });
  }
  // One docstring with markup in it, which the reader must show as text.
  if (decls.length > TOY.length) decls[TOY.length].doc = "Markup is text here: <img src=x onerror=\"window.__atlasInjected = 1\"> and <b>bold</b>, with **strong** words and *emphasis* in `code`.";
  // Order by module, then line, then name, as the engine orders them; lines in module order.
  const modList = [...modules].sort();
  const byModule = new Map(modList.map((m) => [m, []]));
  decls.forEach((d) => byModule.get(d.module).push(d));
  const order = [];
  for (const m of modList) {
    let line = 8;
    for (const d of byModule.get(m)) {
      d.line = line; d.end_line = line + (d.kind === "theorem" ? 2 + Math.floor(rnd() * 14) : Math.floor(rnd() * 3));
      line = d.end_line + 2;
      order.push(d);
    }
  }
  order.sort((a, b) => (a.module < b.module ? -1 : a.module > b.module ? 1 : a.line - b.line || (a.name < b.name ? -1 : 1)));
  const n = order.length;
  const index = new Map(order.map((d, i) => [d.name, i]));
  // Uses: the toy's as given; an invented lemma uses a few declarations before it, mostly of its
  // own module or directory, and the toy's acceptance theorems rest on some of them.
  const uses = order.map(() => new Map());
  const dirOf = (m) => m.split(".").slice(0, 2).join(".");
  const bySynthModule = new Map();
  order.forEach((d, i) => { if (!TOY.some((t) => t[0] === d.name)) { const k = d.module; if (!bySynthModule.has(k)) bySynthModule.set(k, []); bySynthModule.get(k).push(i); } });
  order.forEach((d, i) => {
    for (const s of d.st) uses[i].set(index.get(s), 1);
    for (const v of d.val) if (!uses[i].has(index.get(v))) uses[i].set(index.get(v), 0);
  });
  const synthIdx = [...bySynthModule.values()].flat();
  const pos = new Map(synthIdx.map((i, k) => [i, k]));
  for (const i of synthIdx) {
    const k = pos.get(i);
    if (k === 0) continue;
    const count = rnd() < 0.12 ? 0 : 1 + Math.floor(rnd() * rnd() * 7);
    for (let c = 0; c < count; c++) {
      let j;
      const r = rnd();
      if (r < 0.7) j = synthIdx[Math.max(0, k - 1 - Math.floor(rnd() * rnd() * 40))];
      else if (r < 0.9) j = synthIdx[Math.floor(rnd() * k)];
      else j = index.get(pick(["Toy.IsEven", "Toy.triangle"]));
      if (j !== i && !uses[i].has(j)) uses[i].set(j, rnd() < 0.3 ? 1 : 0);
    }
  }
  for (const t of ["Toy.Acceptance.thm_bound", "Toy.Acceptance.thm_even_add", "Toy.Acceptance.thm_triangle"]) {
    const i = index.get(t);
    for (let c = 0; c < Math.min(6, synthIdx.length); c++) {
      const j = synthIdx[Math.floor(rnd() * synthIdx.length)];
      if (!uses[i].has(j)) uses[i].set(j, 0);
    }
  }
  // Compressed adjacency, sorted.
  const usesL = uses.map((m) => [...m.keys()].sort((a, b) => a - b));
  const usedBy = order.map(() => []);
  usesL.forEach((js, i) => js.forEach((j) => usedBy[j].push(i)));
  usedBy.forEach((xs) => xs.sort((a, b) => a - b));
  const csr = (lists, stmt) => {
    const offsets = [0], targets = [], statement = [];
    lists.forEach((xs, i) => { for (const j of xs) { targets.push(j); if (stmt) statement.push(uses[i].get(j)); } offsets.push(targets.length); });
    return stmt ? { offsets, targets, statement } : { offsets, targets };
  };
  // The graph is acyclic (an invented lemma uses only earlier ones), so depth is the longest
  // chain of uses beneath each declaration.
  const depth = new Array(n).fill(-1);
  const depthOf = (i) => {
    const stack = [[i, 0]];
    while (stack.length) {
      const [v, k] = stack[stack.length - 1];
      if (depth[v] >= 0) { stack.pop(); continue; }
      if (k < usesL[v].length) { stack[stack.length - 1][1]++; const w = usesL[v][k]; if (depth[w] < 0) stack.push([w, 0]); continue; }
      depth[v] = usesL[v].reduce((m, w) => Math.max(m, depth[w] + 1), 0);
      stack.pop();
    }
    return depth[i];
  };
  for (let i = 0; i < n; i++) depthOf(i);
  // Main results: the proofs of the clauses of accepted formal claims (the toy's Theorem 2.1),
  // and the theorem of the invented project that rests on the most.
  const mains = [index.get("Toy.Acceptance.thm_even_add")];
  const steps = new Array(n).fill(null);
  const q = [];
  for (const m of mains) { steps[m] = 0; q.push(m); }
  for (let k = 0; k < q.length; k++) for (const w of usesL[q[k]]) if (steps[w] == null) { steps[w] = steps[q[k]] + 1; q.push(w); }
  // Transitive counts, in batches of 32 declarations a pass.
  const dependsOn = new Array(n).fill(0), dependedOnBy = new Array(n).fill(0);
  const topo = [...Array(n).keys()].sort((a, b) => depth[a] - depth[b]);
  const mask = new Uint32Array(n);
  for (let base = 0; base < n; base += 32) {
    mask.fill(0);
    // depends_on: bits of the batch's declarations reachable through uses.
    for (const v of topo) {
      let m = 0;
      for (const w of usesL[v]) { m |= mask[w]; if (w >= base && w < base + 32) m |= 1 << (w - base); }
      mask[v] = m;
    }
    for (let v = 0; v < n; v++) dependsOn[v] += popcount(mask[v]);
    mask.fill(0);
    for (let t = n - 1; t >= 0; t--) {
      const v = topo[t];
      let m = 0;
      for (const w of usedBy[v]) { m |= mask[w]; if (w >= base && w < base + 32) m |= 1 << (w - base); }
      mask[v] = m;
    }
    for (let v = 0; v < n; v++) dependedOnBy[v] += popcount(mask[v]);
  }
  // Clusters: a module, labelled by its directory and file name ("Bound · SumOrder"; a file at
  // the top level by its name); its family is the directory, or "(top level)" (contract §2.3.1).
  const parts = (m) => m.split(".").slice(1);
  const labelOf = (m) => parts(m).join(" · ");
  const familyOf = (m) => (parts(m).length > 1 ? parts(m)[0] : "(top level)");
  const groups = new Map();
  order.forEach((d, i) => { const l = labelOf(d.module); if (!groups.has(l)) groups.set(l, { members: [], family: familyOf(d.module), modules: new Set() }); groups.get(l).members.push(i); groups.get(l).modules.add(d.module); });
  const clusterList = [...groups.entries()].sort((a, b) => b[1].members.length - a[1].members.length || (a[0] < b[0] ? -1 : 1));
  const cluster = new Array(n);
  clusterList.forEach(([, g], c) => g.members.forEach((i) => (cluster[i] = c)));
  const famNames = [...new Set(clusterList.map(([, g]) => g.family))];
  const famSize = (f) => clusterList.filter(([, g]) => g.family === f).reduce((t, [, g]) => t + g.members.length, 0);
  famNames.sort((a, b) => famSize(b) - famSize(a) || (a < b ? -1 : 1));
  const families = famNames.map((f) => ({ name: f, size: famSize(f), clusters: clusterList.map(([, g], c) => (g.family === f ? c : -1)).filter((c) => c >= 0) }));
  // Layout (#815): each declaration hangs from the declaration of its cluster that uses it most
  // immediately; the roots fill a disc, the head, and what they rest on fans out as rays.
  const tree = new Array(n).fill(-1);
  for (let v = 0; v < n; v++) {
    const same = usedBy[v].filter((u) => cluster[u] === cluster[v] && depth[u] > depth[v]);
    if (same.length) tree[v] = same.reduce((a, b) => (depth[a] < depth[b] || (depth[a] === depth[b] && usedBy[a].length < usedBy[b].length) || (depth[a] === depth[b] && usedBy[a].length === usedBy[b].length && a < b) ? a : b));
  }
  const kids = order.map(() => []);
  tree.forEach((p, v) => { if (p >= 0) kids[p].push(v); });
  const size = new Array(n).fill(1);
  for (const v of topo) if (tree[v] >= 0) size[tree[v]] += size[v];
  const x = new Array(n).fill(0), y = new Array(n).fill(0);
  const golden = Math.PI * (3 - Math.sqrt(5));
  const radius = [], turns = [];
  clusterList.forEach(([, g]) => {
    const members = g.members;
    const roots = members.filter((v) => tree[v] < 0).sort((a, b) => size[a] - size[b] || a - b);
    const spin = 2 * Math.PI * rnd();
    const stack = [];
    roots.forEach((r, k) => {
      const at = (k * golden) % (2 * Math.PI), rad = 0.42 * Math.sqrt(k + 0.35);
      x[r] = rad * Math.cos(spin + at); y[r] = rad * Math.sin(spin + at);
      stack.push([r, spin + 0.5 * at]);
    });
    while (stack.length) {
      const [p, dir] = stack.pop();
      const ks = kids[p].slice().sort((a, b) => size[b] - size[a] || a - b);
      const k = ks.length;
      const cone = k === 1 ? 0 : Math.min(1.3, 0.22 + 0.2 * Math.sqrt(k));
      const slots = [...Array(k).keys()].sort((a, b) => Math.abs(a - (k - 1) / 2) - Math.abs(b - (k - 1) / 2));
      ks.forEach((v, r) => {
        const off = k === 1 ? (rnd() - 0.5) * 0.3 : cone * (slots[r] / (k - 1) - 0.5);
        const a = dir + off;
        const len = k === 1 ? 0.55 : 0.75 + 0.5 * Math.log1p(size[v]);
        x[v] = x[p] + len * Math.cos(a); y[v] = y[p] + len * Math.sin(a);
        stack.push([v, a]);
      });
    }
    // Centred on its centre of mass, turned by its own angle; its extent the 95th percentile.
    const mx = members.reduce((t, v) => t + x[v], 0) / members.length, my = members.reduce((t, v) => t + y[v], 0) / members.length;
    const turn = 2 * Math.PI * rnd(), c = Math.cos(turn), s2 = Math.sin(turn);
    for (const v of members) { const dx = x[v] - mx, dy = y[v] - my; x[v] = c * dx - s2 * dy; y[v] = s2 * dx + c * dy; }
    const rs = members.map((v) => Math.hypot(x[v], y[v])).sort((a, b) => a - b);
    radius.push(Math.max(1.5, rs[Math.floor(0.95 * (rs.length - 1))] || 0));
    turns.push(turn);
  });
  // Cluster centres, twice: together (clusters that use one another close) and apart (no two
  // discs overlap), by a small simulation over the clusters only.
  const K = radius.length;
  const link = new Map();
  usesL.forEach((js, i) => js.forEach((j) => { if (cluster[i] !== cluster[j]) { const key = Math.min(cluster[i], cluster[j]) * K + Math.max(cluster[i], cluster[j]); link.set(key, (link.get(key) || 0) + 1); } }));
  const settle = (cx, cy, spacing, pull, attract, steps) => {
    const top = Math.max(1, ...link.values());
    for (let step = 0; step < steps; step++) {
      const cool = 1 - step / steps;
      for (const [key, w] of link) {
        const a = Math.floor(key / K), b = key % K, dx = cx[b] - cx[a], dy = cy[b] - cy[a], d = Math.hypot(dx, dy) || 1e-9;
        const f = attract * Math.sqrt(w / top) * Math.max(0, d - (radius[a] + radius[b])) * cool;
        cx[a] += f * dx / d; cy[a] += f * dy / d; cx[b] -= f * dx / d; cy[b] -= f * dy / d;
      }
      for (let a = 0; a < K; a++) { cx[a] -= pull[0] * cx[a]; cy[a] -= pull[1] * cy[a]; }
      for (let a = 0; a < K; a++) for (let b = a + 1; b < K; b++) {
        const dx = cx[b] - cx[a], dy = cy[b] - cy[a], d = Math.hypot(dx, dy) || 1e-9, gap = spacing * (radius[a] + radius[b]) - d;
        if (gap > 0) { cx[a] -= 0.5 * gap * dx / d; cy[a] -= 0.5 * gap * dy / d; cx[b] += 0.5 * gap * dx / d; cy[b] += 0.5 * gap * dy / d; }
      }
    }
    return [cx, cy];
  };
  const scale = radius.reduce((a, b) => a + b, 0) / Math.max(1, K);
  const spiral = (c) => 1.9 * scale * Math.sqrt(c);
  const [tx, ty] = settle(radius.map((_, c) => spiral(c) * Math.cos(c * golden)), radius.map((_, c) => spiral(c) * Math.sin(c * golden)), 1.3, [0.003, 0.0055], 0.02, 300);
  // Apart: from together pushed outwards by 1.35, then until no two discs overlap.
  const [ax, ay] = settle(tx.map((v) => v * 1.35), ty.map((v) => v * 1.35), 1.5, [0.0025, 0.0045], 0.006, 300);
  for (let pass = 0; pass < 50; pass++) {
    let moved = false;
    for (let a = 0; a < K; a++) for (let b = a + 1; b < K; b++) {
      const dx = ax[b] - ax[a], dy = ay[b] - ay[a], d = Math.hypot(dx, dy) || 1e-9, gap = 1.02 * (radius[a] + radius[b]) - d;
      if (gap > 0) { moved = true; ax[a] -= 0.5 * gap * dx / d; ay[a] -= 0.5 * gap * dy / d; ax[b] += 0.5 * gap * dx / d; ay[b] += 0.5 * gap * dy / d; }
    }
    if (!moved) break;
  }
  const r2 = (v) => Math.round(v * 100) / 100;
  const apartX = new Array(n), apartY = new Array(n);
  for (let v = 0; v < n; v++) {
    const c = cluster[v], lx = x[v], ly = y[v];
    x[v] = r2(lx + tx[c]); y[v] = r2(ly + ty[c]);
    apartX[v] = r2(lx + ax[c]); apartY[v] = r2(ly + ay[c]);
  }
  // The longest chain beneath the star.
  const star = mains[0];
  const chain = [star];
  while (usesL[chain[chain.length - 1]].length) {
    const v = chain[chain.length - 1];
    chain.push(usesL[v].reduce((a, b) => (depth[b] > depth[a] ? b : a)));
  }
  const kinds = [...new Set(order.map((d) => d.kind))].sort();
  const used = steps.filter((s) => s != null).length;
  const stmtUses = usesL.reduce((s, js, i) => s + js.filter((j) => uses[i].get(j) === 1).length, 0);
  const atlas = {
    schema: "machinechecked/atlas@1", form: "single", release,
    project: { name: "toy-paper", commit: "0123456789abcdef0123456789abcdef01234567", dirty: false, repository: "example/toy" },
    tool: { name: "machinechecked", version: "0.0.0" },
    lean: { version: "4.32.0", text: true }, text: "data/atlas-text.json",
    layout: { version: "atlas-layout@3", arrangements: ["together", "apart"] }, closures: { method: n <= 20000 ? "bitsets" : "batched", ...(n > 20000 ? { batch: 4096 } : {}) },
    counts: { constants: n + Math.floor(n / 2), generated: Math.floor(n / 2), declarations: n, dependencies: usesL.reduce((s, x) => s + x.length, 0),
      statement_dependencies: stmtUses, used, unused: n - used, max_depth: Math.max(...depth), max_steps: Math.max(0, ...steps.filter((s) => s != null)) },
    main_results: { basis: "accepted-clauses", rule: "the proofs of the clauses of accepted formal claims", problems: [], note: null,
      declarations: mains, claims_of: [["T:thm:even-add"]], left_out: [], star },
    chain,
    kinds, modules: modList,
    clusters: { source: "modules", rule: "from module names: directories, then the words of a file name", unmatched_modules: [],
      list: clusterList.map(([label, g], c) => ({ label, size: g.members.length, used: g.members.filter((v) => steps[v] != null).length,
        x: r2(tx[c]), y: r2(ty[c]), apart_x: r2(ax[c]), apart_y: r2(ay[c]), r: r2(radius[c]),
        family: famNames.indexOf(g.family), turn: r2(turns[c]), prefixes: [...g.modules].sort() })),
      families },
    declarations: {
      name: order.map((d) => d.name), private: order.map(() => 0), kind: order.map((d) => kinds.indexOf(d.kind)),
      module: order.map((d) => modList.indexOf(d.module)), line: order.map((d) => d.line), end_line: order.map((d) => d.end_line),
      cluster, x, y, apart_x: apartX, apart_y: apartY, tree, depth, steps, depends_on: dependsOn, depended_on_by: dependedOnBy,
      external: order.map(() => Math.floor(rnd() * 9)), folded: order.map(() => (rnd() < 0.2 ? 1 + Math.floor(rnd() * 4) : 0)),
      sorry: order.map(() => 0),
    },
    edges: { uses: csr(usesL, true), used_by: csr(usedBy, false) },
    claims: CLAIMS.map(([id, ds]) => ({ id, declarations: ds.filter(([nm]) => index.has(nm)).map(([nm, role]) => [index.get(nm), role]) })),
  };
  const text = {
    schema: "machinechecked/atlas-text@1", release, form: "single",
    statement: order.map((d) => (d.kind === "theorem" ? `(n : ℕ) (h : 0 < n) : ${d.name.split(".").pop()} n ≤ n * n` : "ℕ → ℕ")),
    statement_cut: order.map(() => 0),
    doc: order.map((d) => d.doc),
  };
  return { atlas, text };
}

function popcount(m) {
  m -= (m >>> 1) & 0x55555555;
  m = (m & 0x33333333) + ((m >>> 2) & 0x33333333);
  return (((m + (m >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

// Writes the atlas into a site directory and names it in the site's index.
export function writeAtlas(site, options = {}) {
  const idxPath = path.join(site, "data", "index.json");
  const index = JSON.parse(fs.readFileSync(idxPath, "utf8"));
  const { atlas, text } = makeAtlas({ release: index.release, ...options });
  fs.writeFileSync(path.join(site, "data", "atlas.json"), JSON.stringify(atlas));
  fs.writeFileSync(path.join(site, "data", "atlas-text.json"), JSON.stringify(text));
  index.atlas = "data/atlas.json";
  delete index.atlas_unavailable;
  fs.writeFileSync(idxPath, JSON.stringify(index));
  return { atlas, text, index };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [site, size] = process.argv.slice(2);
  if (!site) { console.error("usage: node make_atlas.mjs <site dir> [declarations]"); process.exit(2); }
  const t = Date.now();
  const { atlas } = writeAtlas(site, size ? { declarations: Number(size) } : {});
  console.log(`${atlas.counts.declarations} declarations, ${atlas.counts.dependencies} uses, ${atlas.clusters.list.length} clusters (${Date.now() - t} ms)`);
}
