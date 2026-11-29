// The map itself: the points and their tree links drawn with WebGL (lib/map/gl.js), and above
// them, on a 2D canvas, what is few and must be crisp: the chain being shown, the selection, the
// main results' stars and the labels. Every label is drawn as text on the canvas, never as HTML.
//
// The scene draws what it is told (`set`), and tells its owner what the reader chose
// (`onSelect`), what is under the pointer (`onHover`) and that the view moved (`onView`).

import { GL } from "./gl.js";
import { clusterPalette, rampTable, parseColor, css, MARKS } from "./colours.js";

const MIN_PX = 1.5, MAX_PX = 9;
// The least radius, in pixels, of a declaration a claim names, in the claim colouring.
const CLAIM_PX = 4.5;
// Names appear once the reader has zoomed in this far past the whole map (a factor of 2^k).
const NAMES_AT = 1.7;
const MAX_NAMES = 60;
// A cluster this small has its label beside its points, not over them.
const SMALL = 24;

export class NoWebGL extends Error {}

export function createScene(host, atlas, callbacks = {}) {
  return new Scene(host, atlas, callbacks);
}

class Scene {
  constructor(host, atlas, cb) {
    this.host = host;
    this.A = atlas;
    this.cb = cb;
    this.canvas = document.createElement("canvas");
    this.canvas.className = "map-gl";
    this.canvas.setAttribute("aria-hidden", "true");
    this.overlay = document.createElement("canvas");
    this.overlay.className = "map-overlay";
    this.overlay.setAttribute("aria-hidden", "true");
    host.append(this.canvas, this.overlay);
    this.gl = GL.create(this.canvas);
    if (!this.gl) {
      this.canvas.remove(); this.overlay.remove();
      throw new NoWebGL("This browser cannot draw the map (WebGL is not available).");
    }
    this.ctx = this.overlay.getContext("2d");
    this.on(this.canvas, "webglcontextlost", (e) => { e.preventDefault(); this.lost = true; this.cb.onLost?.(); });
    this.state = { mode: "cluster", labels: true, edges: false, grey: false, focus: -1, selected: -1, highlight: null };
    this.pad = { l: 16, r: 16, t: 16, b: 16 };
    this.view = { cx: 0, cy: 0, scale: 1 };
    this.base = 1;
    this.moved = false;
    this.dirty = true;
    this.mark = new Uint8Array(atlas.n);
    this.buildGeometry();
    this.readTheme();
    this.resize();
    this.fit(false);
    this.bind();
    this.ro = new ResizeObserver(() => { this.resize(); if (!this.moved) this.fit(false); this.request(); });
    this.ro.observe(host);
    this.request();
  }

  // ---- geometry and colour ------------------------------------------------------------------

  buildGeometry() {
    const A = this.A, n = A.n;
    this.pos = new Float32Array(2 * n);
    this.size = new Float32Array(n);
    this.unit = spacing(A);
    for (let i = 0; i < n; i++) {
      this.pos[2 * i] = A.x[i]; this.pos[2 * i + 1] = A.y[i];
      this.size[i] = this.radius(i);
    }
    this.colors = new Uint8Array(4 * n);
    this.base_rgb = new Uint8Array(3 * n);
    const tree = [];
    for (let i = 0; i < n; i++) if (A.tree[i] >= 0) tree.push(i, A.tree[i]);
    this.treePairs = Uint32Array.from(tree);
    this.treePos = this.pairPositions(this.treePairs);
    this.gl.setPoints(this.pos, this.size, this.colors);
    // Spatial index for picking: a grid of cells holding the declarations whose points lie in them.
    const b = A.bounds, w = Math.max(1e-6, b.x1 - b.x0), h = Math.max(1e-6, b.y1 - b.y0);
    const cell = Math.max(0.05, Math.sqrt((w * h) / Math.max(1, n)) * 2);
    const gx = Math.max(1, Math.ceil(w / cell) + 1), gy = Math.max(1, Math.ceil(h / cell) + 1);
    const counts = new Int32Array(gx * gy + 1);
    const cellOf = (i) => Math.floor((A.x[i] - b.x0) / cell) + gx * Math.floor((A.y[i] - b.y0) / cell);
    for (let i = 0; i < n; i++) counts[cellOf(i) + 1]++;
    for (let k = 0; k < gx * gy; k++) counts[k + 1] += counts[k];
    const items = new Int32Array(n), fill = counts.slice(0, gx * gy);
    for (let i = 0; i < n; i++) items[fill[cellOf(i)]++] = i;
    this.grid = { cell, gx, gy, x0: b.x0, y0: b.y0, start: counts, items };
    // The members of each small cluster, whose label must not hide them.
    this.small = A.clusters.map((c) => (c.size <= SMALL ? [] : null));
    for (let i = 0; i < n; i++) this.small[A.cluster[i]]?.push(i);
  }

  radius(i) {
    const used = Math.min(this.A.usedByCount[i], 120);
    return this.unit * (0.16 + 0.07 * Math.sqrt(used) + (this.A.mainSet.has(i) ? 0.2 : 0));
  }

  pairPositions(pairs) {
    const out = new Float32Array(2 * pairs.length);
    for (let k = 0; k < pairs.length; k++) { out[2 * k] = this.A.x[pairs[k]]; out[2 * k + 1] = this.A.y[pairs[k]]; }
    return out;
  }

  readTheme() {
    const cs = getComputedStyle(this.host);
    const v = (name) => cs.getPropertyValue(name).trim();
    this.dark = cs.getPropertyValue("color-scheme").includes("dark");
    const marks = MARKS[this.dark ? "dark" : "light"];
    this.T = {
      text: parseColor(v("--text")), surface: parseColor(v("--surface")), dim: parseColor(marks.dim),
      star: marks.star, starEdge: marks.starEdge,
      sans: v("--sans") || "system-ui, sans-serif", mono: v("--mono") || "monospace", serif: v("--serif") || "serif",
      palette: clusterPalette(this.A.clusters.length, this.dark),
      // The reader's status colours (theme.css), for the claim colouring; each is drawn beside
      // its status's words in the legend and on the card.
      status: Object.fromEntries(["accepted", "proved", "refuted", "open", "malformed", "unspecified", "out-of-scope"]
        .map((k) => [k, parseColor(v(`--st-${k}`))]).concat([["declared", parseColor(v("--accent"))], ["caution", parseColor(v("--tier-warning"))]])),
      // What a claim's declarations rest on: between the text and the page, apart from both.
      support: mix(parseColor(v("--text")), parseColor(v("--bg")), 0.45),
    };
    this.recolor();
  }

  // The colour of a declaration in the colouring chosen, before dimming.
  baseColor(i) {
    const A = this.A, s = this.state, T = this.T;
    const at = (v, max) => Math.round((255 * Math.min(v, max)) / Math.max(1, max));
    if (s.mode === "claim") {
      const k = s.claimKind?.[i];
      return !k ? T.dim : k === "support" ? T.support : k === "several" ? T.text : T.status[k] || T.dim;
    }
    if (s.mode === "steps") return A.steps[i] == null ? T.dim : rampTable("steps", this.dark)[at(A.steps[i], A.doc.counts.max_steps)];
    if (s.grey && A.steps[i] == null) return T.dim;
    if (s.mode === "depth") return rampTable("depth", this.dark)[at(A.depth[i], A.doc.counts.max_depth)];
    return T.palette[A.cluster[i]] || T.dim;
  }

  recolor() {
    const A = this.A, n = A.n, s = this.state, hl = s.highlight, c = this.colors;
    const mark = this.mark;
    mark.fill(0);
    if (hl) { for (const j of hl.nodes) mark[j] = 1; if (s.selected >= 0) mark[s.selected] = 1; }
    for (let i = 0; i < n; i++) {
      const rgb = this.baseColor(i);
      this.base_rgb[3 * i] = rgb[0]; this.base_rgb[3 * i + 1] = rgb[1]; this.base_rgb[3 * i + 2] = rgb[2];
      let a = 235;
      if (hl) a = mark[i] ? 255 : 26;
      else if (s.focus >= 0 && A.cluster[i] !== s.focus) a = 30;
      c[4 * i] = rgb[0]; c[4 * i + 1] = rgb[1]; c[4 * i + 2] = rgb[2]; c[4 * i + 3] = a;
    }
    this.gl.setPointColors(c);
    // Tree links take the colour of the declaration that hangs from them, faintly.
    const tp = this.treePairs, tc = new Uint8Array(4 * tp.length);
    const ta = hl ? 10 : this.dark ? 120 : 105;
    for (let k = 0; k < tp.length; k += 2) {
      const i = tp[k], a = s.focus >= 0 && A.cluster[i] !== s.focus ? 14 : ta;
      for (const e of [k, k + 1]) {
        tc[4 * e] = this.base_rgb[3 * i]; tc[4 * e + 1] = this.base_rgb[3 * i + 1]; tc[4 * e + 2] = this.base_rgb[3 * i + 2]; tc[4 * e + 3] = a;
      }
    }
    this.gl.setLines("tree", this.treePos, tc);
    if (s.edges && !hl) this.allEdges(); else this.gl.clearLines("all");
    if (hl && hl.edges.length && !hl.thick) {
      const pairs = Uint32Array.from(hl.edges), pc = new Uint8Array(4 * pairs.length);
      const a = pairs.length > 3000 ? 90 : 170;
      for (let k = 0; k < pairs.length; k += 2) {
        const j = pairs[k + 1];
        for (const e of [k, k + 1]) { pc[4 * e] = this.base_rgb[3 * j]; pc[4 * e + 1] = this.base_rgb[3 * j + 1]; pc[4 * e + 2] = this.base_rgb[3 * j + 2]; pc[4 * e + 3] = a; }
      }
      this.gl.setLines("hl", this.pairPositions(pairs), pc);
    } else this.gl.clearLines("hl");
    this.request();
  }

  // Every use, faintly: built once, coloured by the user.
  allEdges() {
    const A = this.A;
    if (!this.allPos) {
      const pairs = new Uint32Array(2 * A.usesTo.length);
      for (let i = 0, k = 0; i < A.n; i++) for (let e = A.usesOff[i]; e < A.usesOff[i + 1]; e++) { pairs[k++] = i; pairs[k++] = A.usesTo[e]; }
      this.allPairs = pairs;
      this.allPos = this.pairPositions(pairs);
    }
    const p = this.allPairs, c = new Uint8Array(4 * p.length), a = this.dark ? 34 : 30;
    for (let k = 0; k < p.length; k += 2) {
      const i = p[k];
      for (const e of [k, k + 1]) { c[4 * e] = this.base_rgb[3 * i]; c[4 * e + 1] = this.base_rgb[3 * i + 1]; c[4 * e + 2] = this.base_rgb[3 * i + 2]; c[4 * e + 3] = a; }
    }
    this.gl.setLines("all", this.allPos, c);
  }

  // ---- state from the owner ------------------------------------------------------------------

  set(next) {
    const before = this.state;
    this.state = { ...before, ...next };
    const keys = ["mode", "grey", "focus", "highlight", "edges", "selected", "claimKind"];
    if (keys.some((k) => before[k] !== this.state[k])) this.recolor();
    else this.request();
  }

  setPadding(pad) {
    this.pad = { ...this.pad, ...pad };
  }

  // Boxes (in the canvas's pixels) that the owner's panels cover: no label is drawn under them.
  setObstacles(boxes) {
    this.obstacles = boxes;
    this.request();
  }

  // ---- the view ------------------------------------------------------------------------------

  resize() {
    const r = this.host.getBoundingClientRect();
    this.w = Math.max(1, r.width); this.h = Math.max(1, r.height);
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.gl.resize(this.w, this.h, this.dpr);
    const W = Math.round(this.w * this.dpr), H = Math.round(this.h * this.dpr);
    if (this.overlay.width !== W || this.overlay.height !== H) { this.overlay.width = W; this.overlay.height = H; }
  }

  // The view that shows the whole map inside the padding the owner's panels leave.
  fitted() {
    const b = this.A.bounds, p = this.pad;
    const fw = Math.max(120, this.w - p.l - p.r), fh = Math.max(120, this.h - p.t - p.b);
    const scale = Math.min(fw / Math.max(1e-3, b.x1 - b.x0), fh / Math.max(1e-3, b.y1 - b.y0)) * 0.94;
    const cx = (b.x0 + b.x1) / 2 - (p.l - p.r) / 2 / scale, cy = (b.y0 + b.y1) / 2 - (p.t - p.b) / 2 / scale;
    return { cx, cy, scale };
  }

  fit(animate = true) {
    const v = this.fitted();
    this.base = v.scale;
    this.moved = false;
    this.go(v, animate);
  }

  reduced() { return matchMedia("(prefers-reduced-motion: reduce)").matches; }

  go(target, animate = true) {
    cancelAnimationFrame(this.anim);
    if (!animate || this.reduced()) { this.view = { ...target }; this.changed(); return; }
    const from = { ...this.view }, t0 = performance.now(), dur = 650;
    const step = (t) => {
      const u = Math.min(1, (t - t0) / dur), e = u < 0.5 ? 4 * u * u * u : 1 - (-2 * u + 2) ** 3 / 2;
      const ls = Math.log(from.scale) + (Math.log(target.scale) - Math.log(from.scale)) * e;
      this.view = { cx: from.cx + (target.cx - from.cx) * e, cy: from.cy + (target.cy - from.cy) * e, scale: Math.exp(ls) };
      this.changed();
      if (u < 1) this.anim = requestAnimationFrame(step);
    };
    this.anim = requestAnimationFrame(step);
  }

  // Fits the declarations given in the room the panels leave, no closer than names are shown.
  fitTo(nodes) {
    if (!nodes.length) return;
    const A = this.A, p = this.pad;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const i of nodes) { x0 = Math.min(x0, A.x[i]); x1 = Math.max(x1, A.x[i]); y0 = Math.min(y0, A.y[i]); y1 = Math.max(y1, A.y[i]); }
    const fw = Math.max(120, this.w - p.l - p.r), fh = Math.max(120, this.h - p.t - p.b);
    const scale = Math.min(this.base * 2 ** (NAMES_AT + 0.7), Math.max(this.base, 0.85 * Math.min(fw / Math.max(1e-3, x1 - x0), fh / Math.max(1e-3, y1 - y0))));
    this.moved = true;
    this.go({ cx: (x0 + x1) / 2 - (p.l - p.r) / 2 / scale, cy: (y0 + y1) / 2 - (p.t - p.b) / 2 / scale, scale });
  }

  // Centres declaration `i`, zoomed in far enough to read names, in the room the panels leave.
  flyTo(i) {
    const p = this.pad;
    const scale = Math.max(this.view.scale, this.base * 2 ** (NAMES_AT + 0.7));
    const cx = this.A.x[i] - (p.l - p.r) / 2 / scale, cy = this.A.y[i] - (p.t - p.b) / 2 / scale;
    this.moved = true;
    this.go({ cx, cy, scale });
  }

  zoomBy(f, px = this.w / 2, py = this.h / 2) {
    const v = this.view;
    const scale = Math.min(this.base * 2 ** 8, Math.max(this.base / 3, v.scale * f));
    const wx = v.cx + (px - this.w / 2) / v.scale, wy = v.cy + (py - this.h / 2) / v.scale;
    this.view = { cx: wx - (px - this.w / 2) / scale, cy: wy - (py - this.h / 2) / scale, scale };
    this.moved = true;
    this.changed();
  }

  panBy(dx, dy) {
    this.view = { ...this.view, cx: this.view.cx - dx / this.view.scale, cy: this.view.cy - dy / this.view.scale };
    this.moved = true;
    this.changed();
  }

  changed() {
    this.request();
    this.cb.onView?.(this.view);
  }

  toScreen(i) {
    const v = this.view;
    return [(this.A.x[i] - v.cx) * v.scale + this.w / 2, (this.A.y[i] - v.cy) * v.scale + this.h / 2];
  }
  pxRadius(i) {
    const r = Math.max(MIN_PX, Math.min(MAX_PX, this.size[i] * this.view.scale));
    const k = this.state.mode === "claim" ? this.state.claimKind?.[i] : null;
    return k && k !== "support" ? Math.max(CLAIM_PX, r) : r;
  }

  // The declaration under a point of the canvas, within a few pixels; -1 when none is.
  pick(px, py) {
    const v = this.view, g = this.grid, A = this.A;
    const wx = v.cx + (px - this.w / 2) / v.scale, wy = v.cy + (py - this.h / 2) / v.scale;
    const reach = (MAX_PX + 5) / v.scale;
    const c0 = Math.max(0, Math.floor((wx - reach - g.x0) / g.cell)), c1 = Math.min(g.gx - 1, Math.floor((wx + reach - g.x0) / g.cell));
    const r0 = Math.max(0, Math.floor((wy - reach - g.y0) / g.cell)), r1 = Math.min(g.gy - 1, Math.floor((wy + reach - g.y0) / g.cell));
    let best = -1, bestD = Infinity;
    if ((c1 - c0 + 1) * (r1 - r0 + 1) > 40000) return -1;
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
      const cell = c + g.gx * r;
      for (let k = g.start[cell]; k < g.start[cell + 1]; k++) {
        const i = g.items[k];
        const d = Math.hypot((A.x[i] - wx) * v.scale, (A.y[i] - wy) * v.scale) - this.pxRadius(i);
        if (d < bestD) { bestD = d; best = i; }
      }
    }
    return bestD <= 5 ? best : -1;
  }

  // The declarations whose points are in view.
  inView() {
    const v = this.view, A = this.A, hw = this.w / 2 / v.scale, hh = this.h / 2 / v.scale, out = [];
    for (let i = 0; i < A.n; i++) if (Math.abs(A.x[i] - v.cx) < hw && Math.abs(A.y[i] - v.cy) < hh) out.push(i);
    return out;
  }

  // The declaration after `from` (before it, with `back`) among those in view, in reading order:
  // rows of the screen from the top, each from the left.
  nextInView(from, back) {
    const row = 24, xs = this.inView().map((i) => { const [x, y] = this.toScreen(i); return [Math.floor(y / row), x, i]; });
    if (!xs.length) return -1;
    xs.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
    const k = xs.findIndex((e) => e[2] === from);
    const next = k < 0 ? (back ? xs.length - 1 : 0) : (k + (back ? xs.length - 1 : 1)) % xs.length;
    return xs[next][2];
  }

  // Keys of the focused map: arrows move it (Shift moves further), + and - zoom, 0 shows it all.
  // Returns whether the key was the map's.
  key(e) {
    const step = e.shiftKey ? 240 : 60;
    const moves = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };
    if (moves[e.key]) { this.panBy(...moves[e.key]); return true; }
    if (e.key === "+" || e.key === "=") { this.zoomBy(1.5); return true; }
    if (e.key === "-" || e.key === "_") { this.zoomBy(1 / 1.5); return true; }
    if (e.key === "0") { this.fit(); return true; }
    return false;
  }

  // ---- input ---------------------------------------------------------------------------------

  bind() {
    const el = this.overlay;
    const pts = new Map();
    let down = null, pinch = null;
    const local = (e) => { const r = this.host.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    this.on(el, "pointerdown", (e) => {
      el.setPointerCapture?.(e.pointerId);
      pts.set(e.pointerId, local(e));
      if (pts.size === 1) down = { at: local(e), moved: 0 };
      if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]) }; }
      cancelAnimationFrame(this.anim);
    });
    this.on(el, "pointermove", (e) => {
      const p = local(e);
      if (!pts.has(e.pointerId)) { this.hover(p); return; }
      const prev = pts.get(e.pointerId);
      pts.set(e.pointerId, p);
      if (pts.size === 2 && pinch) {
        const [a, b] = [...pts.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]);
        if (pinch.d > 0) this.zoomBy(d / pinch.d, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
        pinch.d = d;
        if (down) down.moved = 99;
        return;
      }
      if (down) down.moved += Math.abs(p[0] - prev[0]) + Math.abs(p[1] - prev[1]);
      this.panBy(p[0] - prev[0], p[1] - prev[1]);
      this.overlay.style.cursor = "grabbing";
      this.cb.onHover?.(-1);
    });
    const up = (e) => {
      const was = pts.has(e.pointerId);
      pts.delete(e.pointerId);
      if (pts.size < 2) pinch = null;
      this.overlay.style.cursor = "";
      if (was && pts.size === 0 && down && down.moved < 6 && e.type === "pointerup") {
        const [x, y] = local(e);
        this.cb.onSelect?.(this.pick(x, y));
      }
      if (pts.size === 0) down = null;
    };
    this.on(el, "pointerup", up);
    this.on(el, "pointercancel", up);
    this.on(el, "pointerleave", () => { if (!pts.size) this.cb.onHover?.(-1); });
    this.on(el, "wheel", (e) => {
      e.preventDefault();
      const [x, y] = local(e);
      const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      this.zoomBy(Math.exp(-dy * (e.ctrlKey ? 0.01 : 0.0022)), x, y);
    }, { passive: false });
    this.on(this.host, "keydown", (e) => this.cb.onKey?.(e));
    this.on(el, "dblclick", (e) => { const [x, y] = local(e); this.zoomBy(2, x, y); });
  }

  hover([x, y]) {
    const i = this.pick(x, y);
    this.overlay.style.cursor = i >= 0 ? "pointer" : "";
    this.cb.onHover?.(i, x, y);
  }

  on(el, type, fn, opts) {
    el.addEventListener(type, fn, opts);
    (this.offs ||= []).push(() => el.removeEventListener(type, fn, opts));
  }

  // ---- drawing -------------------------------------------------------------------------------

  request() {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => { this.frame = 0; this.render(); });
  }

  render() {
    if (this.lost) return;
    const s = this.state, hl = s.highlight;
    this.gl.draw(this.view, ["tree", "all", "hl"], [MIN_PX, MAX_PX]);
    const ctx = this.ctx, dpr = this.dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, this.w, this.h);
    if (hl?.thick) this.drawChain(hl.nodes);
    if (s.selected >= 0) {
      const [x, y] = this.toScreen(s.selected);
      ctx.beginPath(); ctx.arc(x, y, this.pxRadius(s.selected) + 3.5, 0, 2 * Math.PI);
      ctx.lineWidth = 2; ctx.strokeStyle = css(this.T.text); ctx.stroke();
    }
    // In the claim colouring the few declarations claims name are what the reader looks for: they
    // are drawn again above every other point, at least CLAIM_PX across at any zoom, and ringed.
    if (s.mode === "claim" && s.claimKind) {
      for (let i = 0; i < this.A.n; i++) {
        const k = s.claimKind[i];
        if (!k || k === "support" || (hl && !this.mark[i])) continue;
        const [x, y] = this.toScreen(i);
        if (x < -20 || y < -20 || x > this.w + 20 || y > this.h + 20) continue;
        const r = Math.max(CLAIM_PX, this.pxRadius(i)), c = this.baseColor(i);
        ctx.beginPath(); ctx.arc(x, y, r, 0, 2 * Math.PI);
        ctx.fillStyle = css(c); ctx.fill();
        ctx.lineWidth = 1.5; ctx.strokeStyle = css(this.T.surface); ctx.stroke();
        ctx.beginPath(); ctx.arc(x, y, r + 3, 0, 2 * Math.PI);
        ctx.lineWidth = 1.5; ctx.strokeStyle = css(c, 0.8); ctx.stroke();
      }
    }
    for (const m of this.A.main) this.drawStar(m, m === this.A.star ? 15 : 8);
    this.placed = (this.obstacles || []).map((b) => ({ ...b }));
    if (s.labels) {
      if (this.A.star != null) this.drawStarLabel(this.A.star);
      this.drawClusterLabels();
      this.drawNames();
    }
    this.drawGrid();
    // Drawn at least once: a still image may be taken (`machinechecked image`).
    if (!this.host.dataset.drawn) this.host.dataset.drawn = "1";
  }

  drawChain(nodes) {
    const ctx = this.ctx;
    ctx.lineCap = "round"; ctx.lineJoin = "round";
    for (const [w, a] of [[5, 0.25], [2.4, 0.95]]) {
      ctx.beginPath();
      nodes.forEach((i, k) => { const [x, y] = this.toScreen(i); if (k) ctx.lineTo(x, y); else ctx.moveTo(x, y); });
      ctx.lineWidth = w;
      ctx.strokeStyle = a < 0.5 ? css(this.T.surface, 0.9) : css(this.T.text, 0.85);
      ctx.stroke();
    }
  }

  drawStar(i, r) {
    const ctx = this.ctx, [x, y] = this.toScreen(i);
    if (x < -r || y < -r || x > this.w + r || y > this.h + r) return;
    ctx.beginPath();
    for (let k = 0; k < 10; k++) {
      const a = -Math.PI / 2 + (k * Math.PI) / 5, rr = k % 2 ? r * 0.45 : r;
      ctx.lineTo(x + rr * Math.cos(a), y + rr * Math.sin(a));
    }
    ctx.closePath();
    ctx.fillStyle = this.T.star; ctx.fill();
    ctx.lineWidth = r > 10 ? 1.6 : 1.1; ctx.strokeStyle = this.T.starEdge; ctx.lineJoin = "round"; ctx.stroke();
  }

  // A label in a box, unless it would cover one already placed. Returns its box, or null.
  label(text, x, y, { font, size, anchor = "middle", pad = [6, 3], alpha = 1, bg = 0.88, force = false }) {
    const ctx = this.ctx;
    ctx.font = `${font}`;
    const w = ctx.measureText(text).width + 2 * pad[0], h = size + 2 * pad[1];
    let left = anchor === "middle" ? x - w / 2 : anchor === "end" ? x - w : x;
    // A centred label (a cluster's) is moved along its line to stay whole on a narrow screen.
    if (anchor === "middle" && w < this.w - 8) left = Math.max(4, Math.min(this.w - 4 - w, left));
    x = anchor === "middle" ? left + w / 2 : x;
    const box = { l: left, r: left + w, t: y - h / 2, b: y + h / 2 };
    if (box.r < 0 || box.l > this.w || box.b < 0 || box.t > this.h) return null;
    if (!force && this.placed.some((p) => box.l < p.r + 3 && box.r > p.l - 3 && box.t < p.b + 2 && box.b > p.t - 2)) return null;
    this.placed.push(box);
    ctx.fillStyle = css(this.T.surface, bg * alpha);
    roundRect(ctx, box.l, box.t, w, h, 4); ctx.fill();
    ctx.fillStyle = css(this.T.text, alpha);
    ctx.textBaseline = "middle"; ctx.textAlign = "left";
    ctx.fillText(text, left + pad[0], y + 0.5);
    return box;
  }

  // Cluster labels, the largest cluster first; one that would cover a label already placed waits
  // until the reader zooms in.
  drawClusterLabels() {
    const s = this.state, v = this.view, alpha = s.highlight ? 0.55 : 1;
    this.clusterBoxes = [];
    const order = this.A.clusters.map((c, k) => k).sort((a, b) => this.A.clusters[b].size - this.A.clusters[a].size || a - b);
    for (const k of order) {
      if (s.focus >= 0 && k !== s.focus) continue;
      const c = this.A.clusters[k], font = `500 12.5px ${this.T.sans}`;
      let x = (c.x - v.cx) * v.scale + this.w / 2, y = (c.y - v.cy) * v.scale + this.h / 2;
      const members = this.small[k];
      if (members?.length) {
        // Over a small cluster's points the label would hide them: it goes above them instead.
        this.ctx.font = font;
        const hw = this.ctx.measureText(String(c.label)).width / 2 + 10, hh = 14;
        let top = Infinity, l = Infinity, r = -Infinity, covers = false;
        for (const i of members) {
          const [px, py] = this.toScreen(i), pr = this.pxRadius(i);
          top = Math.min(top, py - pr); l = Math.min(l, px); r = Math.max(r, px);
          if (Math.abs(px - x) < hw + pr && Math.abs(py - y) < hh + pr) covers = true;
        }
        if (covers) { x = (l + r) / 2; y = top - 14; }
      }
      const box = this.label(String(c.label), x, y, { font, size: 12.5, alpha });
      if (box) this.clusterBoxes[k] = box;
    }
  }

  // The starred main result's name, to the right of its star; on the left when the right would
  // run off the map or under a panel.
  drawStarLabel(i) {
    const [x, y] = this.toScreen(i), font = `600 19px ${this.T.serif}`;
    this.ctx.font = font;
    const w = this.ctx.measureText(this.A.short[i]).width + 14, h = 25;
    const free = (l) => l >= 4 && l + w <= this.w - 4 &&
      !(this.obstacles || []).some((b) => l < b.r && l + w > b.l && y - h / 2 < b.b && y + h / 2 > b.t);
    const right = free(x + 20) || !free(x - 20 - w);
    this.starLabel = this.label(this.A.short[i], right ? x + 20 : x - 20, y, { font, size: 19, anchor: right ? "start" : "end", pad: [7, 3], force: true });
  }

  // Once the reader has zoomed in: the names of the declarations in view, the highlighted and
  // the most used first, as many as fit without covering one another.
  drawNames() {
    const s = this.state, hl = s.highlight;
    if (this.view.scale < this.base * 2 ** NAMES_AT && !hl) return;
    const A = this.A, mark = this.mark;
    let seen = this.inView();
    // With a highlight, only what it names.
    if (hl) seen = seen.filter((i) => mark[i]);
    seen.sort((a, b) => (b === s.selected) - (a === s.selected) || A.usedByCount[b] - A.usedByCount[a] || a - b);
    let shown = 0;
    for (const i of seen) {
      if (shown >= MAX_NAMES) break;
      if (i === A.star) continue;
      const [x, y] = this.toScreen(i), r = this.pxRadius(i) + 5;
      const opts = { font: `500 11px ${this.T.mono}`, size: 11, pad: [4, 2], bg: 0.8 };
      // To the right of its point; on the left when that runs off the map or under a panel.
      this.ctx.font = opts.font;
      const w = this.ctx.measureText(A.short[i]).width + 8;
      const right = x + r + w <= this.w - 4 && !(this.obstacles || []).some((b) => x + r < b.r && x + r + w > b.l && y - 9 < b.b && y + 9 > b.t);
      if (this.label(A.short[i], right ? x + r : x - r, y, { ...opts, anchor: right ? "start" : "end" })) shown++;
    }
  }

  // The squared paper moves and scales with the map, its squares between one size and twice it.
  drawGrid() {
    const v = this.view, z = Math.log2(v.scale / this.base), f = z - Math.floor(z);
    const minor = 24 * 2 ** f, major = minor * 5;
    const ox = (this.w / 2 - v.cx * v.scale), oy = (this.h / 2 - v.cy * v.scale);
    const st = this.host.style;
    st.backgroundSize = `${major}px ${major}px, ${major}px ${major}px, ${minor}px ${minor}px, ${minor}px ${minor}px`;
    st.backgroundPosition = [major, major, minor, minor].map((m) => `${mod(ox, m)}px ${mod(oy, m)}px`).join(", ");
  }

  destroy() {
    cancelAnimationFrame(this.frame); cancelAnimationFrame(this.anim);
    this.ro.disconnect();
    for (const off of this.offs || []) off();
    this.gl.destroy();
    this.canvas.remove(); this.overlay.remove();
  }
}

// The map's own unit of length: the median length of a tree link, or, with none, the side of the
// square each declaration would have if they were spread evenly. Points are sized in it, so
// that their size does not depend on the units the layout chose.
function spacing(A) {
  const ls = [];
  for (let i = 0; i < A.n && ls.length < 20000; i++) {
    const p = A.tree[i];
    if (p >= 0) ls.push(Math.hypot(A.x[i] - A.x[p], A.y[i] - A.y[p]));
  }
  ls.sort((a, b) => a - b);
  const b = A.bounds, even = Math.sqrt(Math.max(1e-6, (b.x1 - b.x0) * (b.y1 - b.y0)) / Math.max(1, A.n));
  return ls.length >= 8 ? ls[ls.length >> 1] : even;
}

const mix = (a, b, t) => a.map((x, k) => Math.round(x * t + b[k] * (1 - t)));
const mod = (a, m) => ((a % m) + m) % m;
function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
