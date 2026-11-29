// The map itself, a night sky (or, in the light look, paper): every declaration a point of light
// and every use a thread, drawn with WebGL (lib/map/gl.js); above them, on a 2D canvas, what is
// few and must be crisp (the chain being shown, the selection, the main results' gold stars);
// and above that, the labels as type laid over the map, each a text node, never HTML.
//
// The scene draws what it is told (`set`), and tells its owner what the reader chose
// (`onSelect`), what is under the pointer (`onHover`) and that the view moved (`onView`).

import { starMarks } from "./stars.js";
import { GL } from "./gl.js";
import { ringGeometry, ringMarks, placeRingNames } from "./ring.js";
import { clusterPalette, rampTable, parseColor, css, MARKS, CHANGE_MARKS } from "./colours.js";
import { drawMark } from "./changemarks.js";

// A point's radius in pixels: never under MIN_PX; at most 2.6 at overview, growing to 7 as the
// reader zooms in.
const MIN_PX = 0.55, MAX_PX = 7;
const maxPx = (zin) => Math.min(MAX_PX, 2.6 + 1.3 * zin);
// The least radius, in pixels, of a declaration a claim names, in the claim colouring.
const CLAIM_PX = 4.5;
// Names appear once the reader has zoomed in this far past the whole map (a factor of 2^k).
const NAMES_AT = 2;
const MAX_NAMES = 70;
// The opacities were chosen with the map at about TUNED_AT pixels to a unit. Further off, the
// same marks share fewer pixels and their light piles up, so each kind is dimmed by how much it
// crowds: threads (which shorten) in proportion, points (which do not shrink below a visible
// size) faster, their halos faster still. Each is a pass's opacity: zooming recomputes nothing.
export const TUNED_AT = 7.5;
// A WebGL line is one pixel wide: a thread drawn thinner is drawn at that share of its opacity.
const TREE_W = 0.7, WEB_W = 0.6;
// A thread from one library's map to another's is long and one of thousands: it is drawn at
// BRIDGE of a thread within a map in apart, by its length and the use of the declaration it ends
// at, far below one step of a colour's opacity, so its colour holds FINE times its opacity and
// the layer divides it out again.
export const BRIDGE = 0.7, FINE = 40;
// The move between the two arrangements, and how the threads between clusters fade out and back
// in during it (they are redrawn once, for the arrangement the map is going to, while hidden).
const MOVE_MS = 1300, FADE = 0.3;
const ease = (u) => (u < 0.5 ? 4 * u * u * u : 1 - (-2 * u + 2) ** 3 / 2);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
// A pass's opacity is applied as its 2.2nd root, as the prototype's drawing library applies a
// layer's opacity, so that the same numbers give the same picture.
const shown = (g) => g ** (1 / 2.2);
export function gainsAt(k) {
  return { thread: shown(clamp(k ** 1.2, 0.08, 1.15)), marked: shown(clamp(k, 0.45, 1.35)),
           point: shown(clamp(k ** 1.6, 0.12, 1)), halo: (zin) => shown(clamp(k * k, 0.05, 1) / (1 + 0.35 * zin)) };
}
// A cluster this small has its name under its points, never over them.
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
    this.labelBox = document.createElement("div");
    this.labelBox.className = "map-labels";
    this.labelBox.setAttribute("aria-hidden", "true");
    host.append(this.labelBox);
    this.labelEls = new Map();
    this.on(this.canvas, "webglcontextlost", (e) => { e.preventDefault(); this.lost = true; this.cb.onLost?.(); });
    this.state = { mode: "cluster", labels: true, edges: true, grey: false, focus: -1, selected: -1, highlight: null };
    this.pad = { l: 16, r: 16, t: 16, b: 16 };
    this.view = { cx: 0, cy: 0, scale: 1 };
    this.base = 1;
    this.moved = false;
    this.dirty = true;
    this.mark = new Uint8Array(atlas.n);
    // Where the map is between its arrangements: 0 together, 1 apart. `apart` is where it is
    // going; the threads between clusters are drawn for arrangement `webAt`, at `webShown`.
    this.apart = false;
    this.mixT = 0;
    this.webAt = 0;
    this.webShown = 1;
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
    this.X = Float32Array.from(A.x);
    this.Y = Float32Array.from(A.y);
    this.pos = new Float32Array(2 * n);
    this.size = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      this.pos[2 * i] = A.x[i]; this.pos[2 * i + 1] = A.y[i];
      this.size[i] = this.radius(i);
    }
    this.colors = new Uint8Array(4 * n);
    this.base_rgb = new Uint8Array(3 * n);
    // Each declaration's thread to the one it hangs from draws the bursts; every other use is a
    // fainter thread.
    const tree = [];
    for (let i = 0; i < n; i++) if (A.tree[i] >= 0) tree.push(i, A.tree[i]);
    this.treePairs = Uint32Array.from(tree);
    this.treePos = this.pairPositions(this.treePairs);
    this.webBuilt = false;
    this.webPairs = new Uint32Array(0);
    this.webFade = new Float32Array(0);
    this.bridgePairs = new Uint32Array(0);
    this.bridgeFade = new Float32Array(0);
    this.gl.setPoints(this.pos, this.size, this.colors);
    // Spatial index for picking, one for each arrangement: a grid of cells holding the
    // declarations whose points lie in them.
    this.grids = A.at.map(({ x, y, bounds: b }) => {
      const w = Math.max(1e-6, b.x1 - b.x0), h = Math.max(1e-6, b.y1 - b.y0);
      const cell = Math.max(0.05, Math.sqrt((w * h) / Math.max(1, n)) * 2);
      const gx = Math.max(1, Math.ceil(w / cell) + 1), gy = Math.max(1, Math.ceil(h / cell) + 1);
      const counts = new Int32Array(gx * gy + 1);
      const cellOf = (i) => Math.floor((x[i] - b.x0) / cell) + gx * Math.floor((y[i] - b.y0) / cell);
      for (let i = 0; i < n; i++) counts[cellOf(i) + 1]++;
      for (let k = 0; k < gx * gy; k++) counts[k + 1] += counts[k];
      const items = new Int32Array(n), fill = counts.slice(0, gx * gy);
      for (let i = 0; i < n; i++) items[fill[cellOf(i)]++] = i;
      return { cell, gx, gy, x0: b.x0, y0: b.y0, start: counts, items };
    });
    // The members of each small cluster, whose label must not hide them.
    this.small = A.clusters.map((c) => (c.size <= SMALL ? [] : null));
    for (let i = 0; i < n; i++) this.small[A.cluster[i]]?.push(i);
  }

  // Every use that is not a tree link: a thread each, once the map has its dependencies (a map
  // in parts fetches them later, lib/map/parts.js).
  webThreads() {
    const A = this.A, web = [], bridge = [];
    this.webBuilt = true;
    if (A.hasUses) {
      for (let i = 0; i < A.n; i++) {
        for (let e = A.usesOff[i]; e < A.usesOff[i + 1]; e++) {
          const j = A.usesTo[e];
          if (A.lib && A.lib[i] !== A.lib[j]) bridge.push(i, j);
          else if (A.tree[j] !== i) web.push(i, j);
        }
      }
    }
    this.webPairs = Uint32Array.from(web);
    this.bridgePairs = Uint32Array.from(bridge);
    // In *apart* a long thread, or one that ends at a much-used declaration, is fainter, so that
    // hubs do not become searchlights. Within a map, its uses are those of its own library, so
    // that a map looks the same with another beside it.
    const ap = A.at[1], within = A.within || A.usedByCount;
    const fade = (i, j, used) => Math.min(1, 9 / (Math.hypot(ap.x[i] - ap.x[j], ap.y[i] - ap.y[j]) + 3)) / (1 + 0.12 * Math.sqrt(used));
    this.webFade = new Float32Array(web.length / 2);
    for (let k = 0; k < web.length; k += 2) this.webFade[k / 2] = fade(web[k], web[k + 1], within[web[k + 1]]);
    this.bridgeFade = new Float32Array(bridge.length / 2);
    for (let k = 0; k < bridge.length; k += 2) this.bridgeFade[k / 2] = fade(bridge[k], bridge[k + 1], A.usedByCount[bridge[k + 1]]);
  }

  // What a map in parts has just received: its dependencies (which size the points and give the
  // threads between them), or its names (which the labels show).
  partArrived(what) {
    if (what === "used_by") {
      // The count of each declaration's users sizes its point (when the first part had none).
      for (let i = 0; i < this.A.n; i++) this.size[i] = this.radius(i);
      this.gl.setPoints(this.pos, this.size, this.colors);
      this.webBuilt = false;
      this.recolor();
    } else if (what === "uses") {
      this.webBuilt = false;
      this.recolor();
    } else if (what === "names") {
      // Only the labels change: placed again, without drawing the map again.
      if (!this.labelFrame && !this.frame) this.labelFrame = requestAnimationFrame(() => { this.labelFrame = 0; this.placeLabels(); });
    }
  }

  // A point's radius in map units (the layout's units, #815): by how many declarations use it.
  radius(i) {
    // (With other maps beside it, what its own library's declarations use.)
    const used = this.A.within ? this.A.within[i] : this.A.usedByCount[i];
    return 0.085 + 0.032 * Math.sqrt(Math.min(used, 140)) + (this.A.mainSet.has(i) ? 0.1 : 0);
  }

  // The ends of the given pairs of declarations, where they are drawn now (or in arrangement `at`).
  pairPositions(pairs, at = null) {
    const X = at == null ? this.X : this.A.at[at].x, Y = at == null ? this.Y : this.A.at[at].y;
    const out = new Float32Array(2 * pairs.length);
    for (let k = 0; k < pairs.length; k++) { out[2 * k] = X[pairs[k]]; out[2 * k + 1] = Y[pairs[k]]; }
    return out;
  }

  // Puts every declaration at `mix` between the arrangements (0 together, 1 apart): each cluster
  // moves as one piece. The points and the threads of the bursts move with it.
  placeAt(mix) {
    const A = this.A, [a, b] = A.at, n = A.n;
    this.mixT = mix;
    for (let i = 0; i < n; i++) {
      this.X[i] = a.x[i] + (b.x[i] - a.x[i]) * mix; this.Y[i] = a.y[i] + (b.y[i] - a.y[i]) * mix;
      this.pos[2 * i] = this.X[i]; this.pos[2 * i + 1] = this.Y[i];
    }
    this.gl.setPointPositions(this.pos);
    this.treePos = this.pairPositions(this.treePairs);
    this.gl.setLinePositions("tree", this.treePos);
    if (this.hlPairs) this.gl.setLinePositions("hl", this.pairPositions(this.hlPairs));
  }

  // Where cluster `k`'s centre is drawn now.
  centreOf(k) {
    const [a, b] = this.A.at, t = this.mixT;
    return [a.cx[k] + (b.cx[k] - a.cx[k]) * t, a.cy[k] + (b.cy[k] - a.cy[k]) * t];
  }

  readTheme() {
    const cs = getComputedStyle(this.host);
    const v = (name) => cs.getPropertyValue(name).trim();
    this.dark = this.host.closest("[data-look]")?.dataset.look !== "light";
    const marks = MARKS[this.dark ? "dark" : "light"];
    this.fonts = { sans: v("--sans") || "system-ui, sans-serif", mono: v("--mono") || "monospace", serif: v("--serif") || "serif" };
    this.T = {
      text: parseColor(v("--map-ink") || v("--text")), sky: parseColor(v("--map-sky") || v("--bg")),
      dim: parseColor(marks.dim), gold: marks.star, goldRgb: parseColor(marks.star),
      sky2: parseColor(v("--map-sky-2") || v("--map-sky") || v("--bg")),
      palette: clusterPalette(this.A.clusters, this.A.doc.clusters?.families, this.dark),
      // The reader's status colours (theme.css), for the claim colouring; each is drawn beside
      // its status's words in the legend and on the card.
      status: Object.fromEntries(["accepted", "proved", "refuted", "open", "malformed", "unspecified", "out-of-scope"]
        .map((k) => [k, parseColor(v(`--st-${k}`))]).concat([["declared", parseColor(v("--accent"))], ["caution", parseColor(v("--tier-warning"))]])),
    };
    // What a claim's declarations rest on: between the ink and the sky, apart from both.
    this.T.support = mix(this.T.text, this.T.sky, 0.45);
    for (const el of this.labelEls.values()) el.remove();
    this.labelEls.clear();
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

  // How strongly a declaration is drawn: all of it when highlighted, a trace of it when something
  // else is.
  presence(i) {
    const s = this.state;
    if (s.highlight) return this.mark[i] ? 1 : 0.1;
    if (s.focus >= 0 && this.A.cluster[i] !== s.focus) return 0.12;
    return 1;
  }

  recolor() {
    const A = this.A, n = A.n, s = this.state, hl = s.highlight, c = this.colors;
    const mark = this.mark;
    mark.fill(0);
    if (hl) { for (const j of hl.nodes) mark[j] = 1; if (s.selected >= 0) mark[s.selected] = 1; }
    this.pres = this.pres || new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const rgb = this.baseColor(i), p = this.presence(i);
      this.pres[i] = p;
      this.base_rgb[3 * i] = rgb[0]; this.base_rgb[3 * i + 1] = rgb[1]; this.base_rgb[3 * i + 2] = rgb[2];
      c[4 * i] = rgb[0]; c[4 * i + 1] = rgb[1]; c[4 * i + 2] = rgb[2]; c[4 * i + 3] = Math.round(255 * p);
    }
    this.gl.setPointColors(c);
    // Threads take the colour of the declaration they leave: those of the bursts at 23% (58 of 255
    // in the dark, a little more on paper), drawn 0.7 px wide; every other use far fainter, 0.6 px.
    const lines = (pairs, alpha) => {
      const out = new Uint8Array(4 * pairs.length);
      for (let k = 0; k < pairs.length; k += 2) {
        const i = pairs[k], a = Math.round(alpha(i, pairs[k + 1]));
        for (const e of [k, k + 1]) { out[4 * e] = this.base_rgb[3 * i]; out[4 * e + 1] = this.base_rgb[3 * i + 1]; out[4 * e + 2] = this.base_rgb[3 * i + 2]; out[4 * e + 3] = a; }
      }
      return out;
    };
    if (!hl) {
      const t = this.dark ? 58 : 70;
      this.gl.setLines("tree", this.pairPositions(this.treePairs), lines(this.treePairs, (i) => TREE_W * t * this.pres[i]));
    } else this.gl.clearLines("tree");
    if (s.edges && !hl && this.A.hasUses && !this.webBuilt) this.webThreads();
    if (s.edges && !hl) {
      // Together, an even 3.5% (9 of 255 in the dark); apart, brighter but fading with length
      // and with how much the far end is used.
      const apart = this.webAt === 1, w = apart ? (this.dark ? 34 : 40) : this.dark ? 9 : 12;
      let e = 0;
      const pos = this.pairPositions(this.webPairs, this.webAt);
      this.gl.setLines("web", pos, lines(this.webPairs, (i, j) => WEB_W * w * (apart ? this.webFade[e++] : 1) * this.pres[i] * this.pres[j]));
    } else this.gl.clearLines("web");
    if (s.edges && !hl && this.bridgePairs?.length) {
      let e = 0;
      const w = this.dark ? 34 : 40;
      this.gl.setLines("bridge", this.pairPositions(this.bridgePairs, this.webAt),
        lines(this.bridgePairs, (i, j) => Math.min(255, FINE * w * this.bridgeFade[e++] * this.pres[i] * this.pres[j])));
    } else this.gl.clearLines("bridge");
    if (hl && hl.edges.length && !hl.thick) {
      const pairs = Uint32Array.from(hl.edges), a = pairs.length > 3000 ? 70 : 150;
      const pc = new Uint8Array(4 * pairs.length);
      for (let k = 0; k < pairs.length; k += 2) {
        const j = pairs[k + 1];
        for (const e of [k, k + 1]) { pc[4 * e] = this.base_rgb[3 * j]; pc[4 * e + 1] = this.base_rgb[3 * j + 1]; pc[4 * e + 2] = this.base_rgb[3 * j + 2]; pc[4 * e + 3] = Math.round(0.8 * a); }
      }
      this.hlPairs = pairs;
      this.gl.setLines("hl", this.pairPositions(pairs), pc);
    } else { this.hlPairs = null; this.gl.clearLines("hl"); }
    this.request();
  }

  // ---- state from the owner ------------------------------------------------------------------

  set(next) {
    const before = this.state;
    this.state = { ...before, ...next };
    const keys = ["mode", "grey", "focus", "highlight", "edges", "selected", "claimKind"];
    // (A comparison is drawn on the overlay: it needs no new colours.)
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
    const own = this.A.at[this.apart ? 1 : 0].bounds, p = this.pad;
    // With the outer ring drawn, the whole map is the ring too.
    const R = this.state.ring, b = { ...own };
    if (R) for (const j of R.on) {
      const x = this.apart ? R.apart_x[j] : R.x[j], y = this.apart ? R.apart_y[j] : R.y[j];
      b.x0 = Math.min(b.x0, x); b.x1 = Math.max(b.x1, x); b.y0 = Math.min(b.y0, y); b.y1 = Math.max(b.y1, y);
    }
    // (and room outside it for its names).
    const nameW = R ? Math.min(90, 0.12 * this.w) : 0, nameH = R ? 26 : 0;
    const fw = Math.max(120, this.w - p.l - p.r - 2 * nameW), fh = Math.max(120, this.h - p.t - p.b - 2 * nameH);
    const scale = Math.min(fw / Math.max(1e-3, b.x1 - b.x0), fh / Math.max(1e-3, b.y1 - b.y0));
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

  // Moves the view to `target`, and the map to the arrangement it is going to (`this.apart`), on
  // one clock: points, threads, labels and view together, a frame at a time.
  go(target, animate = true, dur = 650) {
    // A move under way goes on from where it is, on this clock.
    cancelAnimationFrame(this.anim);
    this.anim = 0;
    const to = this.apart ? 1 : 0;
    if (!animate || this.reduced()) { this.view = { ...target }; this.settle(); this.changed(); return; }
    const from = { ...this.view, mix: this.mixT }, t0 = performance.now(), moving = from.mix !== to;
    const step = (t) => {
      // A frame's time can be a little before the move began.
      const u = clamp((t - t0) / dur, 0, 1), e = ease(u);
      const ls = Math.log(from.scale) + (Math.log(target.scale) - Math.log(from.scale)) * e;
      this.view = { cx: from.cx + (target.cx - from.cx) * e, cy: from.cy + (target.cy - from.cy) * e, scale: Math.exp(ls) };
      if (moving) {
        this.placeAt(from.mix + (to - from.mix) * e);
        // The threads between clusters fade out, are redrawn for where the map is going, and
        // fade back in.
        this.webShown = u < FADE ? 1 - u / FADE : u < 1 - FADE ? 0 : (u - (1 - FADE)) / FADE;
        if (u >= FADE && this.webAt !== to) { this.webAt = to; this.recolor(); }
      }
      if (u < 1) { this.anim = requestAnimationFrame(step); this.changed(); }
      else { this.anim = 0; this.settle(); this.changed(); }
    };
    this.anim = requestAnimationFrame(step);
  }

  // Stops a move under way; the map ends in the arrangement it was going to.
  stop() {
    cancelAnimationFrame(this.anim);
    this.anim = 0;
    this.settle();
  }
  settle() {
    const to = this.apart ? 1 : 0;
    if (this.mixT !== to) this.placeAt(to);
    const web = this.webAt !== to;
    this.webAt = to;
    this.webShown = 1;
    if (web) this.recolor(); else this.request();
  }

  // Together or apart. The map moves between them in 1.3 seconds; a chosen declaration stays in
  // the middle at the closeness it had, else the whole map is shown.
  setApart(on, animate = true) {
    if (this.apart === on) return;
    const closeness = this.view.scale / this.base, keep = this.state.selected >= 0 && this.moved;
    this.apart = on;
    const f = this.fitted();
    this.base = f.scale;
    let target = f;
    if (keep) {
      const p = this.pad, at = this.A.at[on ? 1 : 0], i = this.state.selected, scale = f.scale * closeness;
      target = { cx: at.x[i] - (p.l - p.r) / 2 / scale, cy: at.y[i] - (p.t - p.b) / 2 / scale, scale };
    } else this.moved = false;
    this.go(target, animate, MOVE_MS);
  }

  // Fits the declarations given in the room the panels leave, no closer than names are shown.
  fitTo(nodes) {
    if (!nodes.length) return;
    const A = this.A, p = this.pad;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    const at = A.at[this.apart ? 1 : 0];
    for (const i of nodes) { x0 = Math.min(x0, at.x[i]); x1 = Math.max(x1, at.x[i]); y0 = Math.min(y0, at.y[i]); y1 = Math.max(y1, at.y[i]); }
    const fw = Math.max(120, this.w - p.l - p.r), fh = Math.max(120, this.h - p.t - p.b);
    const scale = Math.min(this.base * 2 ** (NAMES_AT + 0.7), Math.max(this.base, 0.85 * Math.min(fw / Math.max(1e-3, x1 - x0), fh / Math.max(1e-3, y1 - y0))));
    this.moved = true;
    this.go({ cx: (x0 + x1) / 2 - (p.l - p.r) / 2 / scale, cy: (y0 + y1) / 2 - (p.t - p.b) / 2 / scale, scale });
  }

  // Centres declaration `i`, zoomed in far enough to read names, in the room the panels leave.
  flyTo(i) {
    const p = this.pad;
    const scale = Math.max(this.view.scale, this.base * 2 ** (NAMES_AT + 0.7));
    const at = this.A.at[this.apart ? 1 : 0];
    const cx = at.x[i] - (p.l - p.r) / 2 / scale, cy = at.y[i] - (p.t - p.b) / 2 / scale;
    this.moved = true;
    this.go({ cx, cy, scale });
  }

  zoomBy(f, px = this.w / 2, py = this.h / 2) {
    this.stop();
    const v = this.view;
    const scale = Math.min(this.base * 2 ** 8, Math.max(this.base / 3, v.scale * f));
    const wx = v.cx + (px - this.w / 2) / v.scale, wy = v.cy + (py - this.h / 2) / v.scale;
    this.view = { cx: wx - (px - this.w / 2) / scale, cy: wy - (py - this.h / 2) / scale, scale };
    this.moved = true;
    this.changed();
  }

  panBy(dx, dy) {
    this.stop();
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
    return [(this.X[i] - v.cx) * v.scale + this.w / 2, (this.Y[i] - v.cy) * v.scale + this.h / 2];
  }
  zin() { return Math.max(0, Math.log2(this.view.scale / this.base)); }
  pxRadius(i) {
    const r = Math.max(MIN_PX, Math.min(maxPx(this.zin()), this.size[i] * this.view.scale));
    const k = this.state.mode === "claim" ? this.state.claimKind?.[i] : null;
    return k && k !== "support" ? Math.max(CLAIM_PX, r) : r;
  }

  // The declaration under a point of the canvas, within a few pixels; -1 when none is.
  pick(px, py) {
    const v = this.view, A = this.A, X = this.X, Y = this.Y;
    const wx = v.cx + (px - this.w / 2) / v.scale, wy = v.cy + (py - this.h / 2) / v.scale;
    // Between the arrangements no grid holds the points where they are: every one is looked at.
    if (this.mixT !== 0 && this.mixT !== 1) {
      let best = -1, bestD = Infinity;
      for (let i = 0; i < A.n; i++) {
        const d = Math.hypot((X[i] - wx) * v.scale, (Y[i] - wy) * v.scale);
        if (d <= this.pxRadius(i) + 5 && d < bestD) { bestD = d; best = i; }
      }
      return best;
    }
    const g = this.grids[this.mixT];
    const reach = (MAX_PX + CLAIM_PX + 5) / v.scale;
    const c0 = Math.max(0, Math.floor((wx - reach - g.x0) / g.cell)), c1 = Math.min(g.gx - 1, Math.floor((wx + reach - g.x0) / g.cell));
    const r0 = Math.max(0, Math.floor((wy - reach - g.y0) / g.cell)), r1 = Math.min(g.gy - 1, Math.floor((wy + reach - g.y0) / g.cell));
    let best = -1, bestD = Infinity;
    if ((c1 - c0 + 1) * (r1 - r0 + 1) > 40000) return -1;
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
      const cell = c + g.gx * r;
      for (let k = g.start[cell]; k < g.start[cell + 1]; k++) {
        const i = g.items[k];
        // The nearest centre among the points within a few pixels of the pointer.
        const d = Math.hypot((X[i] - wx) * v.scale, (Y[i] - wy) * v.scale);
        if (d <= this.pxRadius(i) + 5 && d < bestD) { bestD = d; best = i; }
      }
    }
    return best;
  }

  // The declarations whose points are in view.
  inView() {
    const v = this.view, A = this.A, hw = this.w / 2 / v.scale, hh = this.h / 2 / v.scale, out = [];
    for (let i = 0; i < A.n; i++) if (Math.abs(this.X[i] - v.cx) < hw && Math.abs(this.Y[i] - v.cy) < hh) out.push(i);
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
      this.stop();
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
        const i = this.pick(x, y), j = i < 0 && this.state.ring ? this.pickRing(x, y) : -1;
        if (j >= 0) this.cb.onRing?.(j); else this.cb.onSelect?.(i);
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
    const s = this.state, hl = s.highlight, dark = this.dark;
    const zin = this.zin(), G = gainsAt(this.view.scale / TUNED_AT), lit = dark ? 1 : 0.8;
    const passes = [{ lines: "web", gain: G.thread * this.webShown }, { lines: "bridge", gain: (G.thread * this.webShown * BRIDGE) / FINE },
      { lines: "tree", gain: G.thread }, { lines: "hl", gain: G.marked }];
    // A soft halo under each point, in the dark: 3.4 times its radius, at 6%.
    if (dark) passes.push({ points: true, sizeMul: 3.4, px: [1.6, 9 + 1.5 * zin], alpha: 15 / 255, floor: 0, gain: G.halo(zin) });
    passes.push({ points: true, sizeMul: 1, px: [MIN_PX, maxPx(zin)], alpha: (165 / 255) * lit, floor: 0.14, gain: G.point });
    this.gl.draw(this.view, passes, dark);
    const ctx = this.ctx, dpr = this.dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, this.w, this.h);
    if (hl?.thick) this.drawChain(hl.nodes, G.marked);
    if (s.selected >= 0) {
      const [x, y] = this.toScreen(s.selected);
      ctx.beginPath(); ctx.arc(x, y, Math.max(6, this.pxRadius(s.selected) + 2), 0, 2 * Math.PI);
      ctx.lineWidth = 1; ctx.strokeStyle = css(this.T.text, 0.86); ctx.stroke();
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
        ctx.lineWidth = 1.5; ctx.strokeStyle = css(this.T.sky); ctx.stroke();
        ctx.beginPath(); ctx.arc(x, y, r + 3, 0, 2 * Math.PI);
        ctx.lineWidth = 1.5; ctx.strokeStyle = css(c, 0.8); ctx.stroke();
      }
    }
    // A comparison with an earlier release: what depends on a change quietly, then each
    // declaration added, changed or moved, and each removed one where the earlier map had it.
    if (s.changes) this.drawChanges(s.changes);
    if (s.ring) this.drawRing(s.ring);
    // The main results: gold stars, the first larger, with a faint glow in the dark; where they
    // crowd at this scale each is smaller, or a small gold point (lib/map/stars.js).
    const mains = this.A.main, at = mains.map((m) => this.toScreen(m));
    const marks = starMarks(at, mains.indexOf(this.A.star));
    this.starMarks = marks;
    mains.forEach((m, k) => {
      const mk = marks[k], [x, y] = at[k];
      if (dark && mk.glow) {
        ctx.globalCompositeOperation = "lighter";
        ctx.beginPath(); ctx.arc(x, y, mk.glow, 0, 2 * Math.PI);
        ctx.fillStyle = css(parseColor(this.T.gold), 26 / 255); ctx.fill();
        ctx.globalCompositeOperation = "source-over";
      }
      if (mk.kind === "star") this.drawStar(m, mk.r);
      else if (x > -4 && y > -4 && x < this.w + 4 && y < this.h + 4) {
        ctx.beginPath(); ctx.arc(x, y, mk.r, 0, 2 * Math.PI);
        ctx.fillStyle = this.T.gold; ctx.fill();
      }
    });
    this.placeLabels();
    // Drawn at least once: a still image may be taken (`machinechecked image`).
    if (!this.host.dataset.drawn) this.host.dataset.drawn = "1";
  }

  drawChanges(C) {
    const ctx = this.ctx, col = CHANGE_MARKS[this.dark ? "dark" : "light"], on = (x, y) => x > -10 && y > -10 && x < this.w + 10 && y < this.h + 10;
    ctx.globalAlpha = 0.45;
    for (const i of C.reached) { const [x, y] = this.toScreen(i); if (on(x, y)) drawMark(ctx, "reached", x, y, col.reached); }
    ctx.globalAlpha = 1;
    for (const [i, m] of C.marks) { const [x, y] = this.toScreen(i); if (on(x, y)) drawMark(ctx, m.kind, x, y, col[m.kind]); }
    const v = this.view, t = this.mixT;
    for (const r of C.removed) {
      const wx = r.x + (r.apart_x - r.x) * t, wy = r.y + (r.apart_y - r.y) * t;
      const x = (wx - v.cx) * v.scale + this.w / 2, y = (wy - v.cy) * v.scale + this.h / 2;
      if (on(x, y)) drawMark(ctx, "removed", x, y, col.removed);
    }
  }

  // The outer ring (#848): the declarations outside the project its declarations use, of the
  // libraries not shown as maps, dimmer than the project's own; the links of the declaration
  // chosen only. `ring`: {x, y, apart_x, apart_y, on (the ones drawn), chosen (a ring point or
  // -1), links ([project declaration, ring point] pairs)}.
  ringAt(R, j) {
    const t = this.mixT, v = this.view;
    const wx = R.x[j] + (R.apart_x[j] - R.x[j]) * t, wy = R.y[j] + (R.apart_y[j] - R.y[j]) * t;
    return [(wx - v.cx) * v.scale + this.w / 2, (wy - v.cy) * v.scale + this.h / 2];
  }
  drawRing(R) {
    const ctx = this.ctx, ink = this.T.text, on = (x, y) => x > -10 && y > -10 && x < this.w + 10 && y < this.h + 10;
    ctx.lineWidth = 1;
    ctx.strokeStyle = css(ink, 0.35);
    for (const [i, j] of R.links) {
      const [x0, y0] = this.toScreen(i), [x1, y1] = this.ringAt(R, j);
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
    }
    // Small points, as bright as their crowding allows at this scale, in one path: no halo.
    const m = ringMarks(R, this.view.scale, this.dark);
    ctx.fillStyle = css(ink, m.a);
    ctx.beginPath();
    for (const j of R.on) {
      const [x, y] = this.ringAt(R, j);
      if (!on(x, y)) continue;
      ctx.moveTo(x + m.r, y); ctx.arc(x, y, m.r, 0, 2 * Math.PI);
    }
    ctx.fill();
    if (R.chosen >= 0) {
      const [x, y] = this.ringAt(R, R.chosen);
      ctx.beginPath(); ctx.arc(x, y, 6, 0, 2 * Math.PI); ctx.lineWidth = 1; ctx.strokeStyle = css(ink, 0.86); ctx.stroke();
    }
  }
  pickRing(px, py) {
    const R = this.state.ring;
    let best = -1, bestD = 7;
    for (const j of R.on) { const [x, y] = this.ringAt(R, j), d = Math.hypot(x - px, y - py); if (d < bestD) { bestD = d; best = j; } }
    return best;
  }

  drawChain(nodes, gain) {
    const ctx = this.ctx;
    ctx.lineCap = "round"; ctx.lineJoin = "round";
    ctx.lineWidth = 1.6;
    if (this.dark) ctx.globalCompositeOperation = "lighter";
    for (let k = 1; k < nodes.length; k++) {
      const [x0, y0] = this.toScreen(nodes[k - 1]), [x1, y1] = this.toScreen(nodes[k]);
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1);
      ctx.strokeStyle = css(this.baseColor(nodes[k]), Math.min(1, (150 / 255) * gain)); ctx.stroke();
    }
    ctx.globalCompositeOperation = "source-over";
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
    ctx.fillStyle = this.T.gold; ctx.fill();
  }

  // ---- labels --------------------------------------------------------------------------------
  // Type laid over the map, placed in order of importance: the starred theorem, then clusters by
  // size, then (once the reader has zoomed in) declarations by use. One that would cover another,
  // or a panel, waits for a closer view. Each label is a span whose text is set as text.

  measure(text, font, spacing = 0) {
    this.ctx.font = font;
    return this.ctx.measureText(text).width + spacing * text.length;
  }

  // A label's box at (x, y), anchored at its middle, start or end; null when it would cover one
  // already placed (unless forced) or lies off the map.
  place(w, h, x, y, anchor, force) {
    let left = anchor === "middle" ? x - w / 2 : anchor === "end" ? x - w : x;
    // A centred label (a cluster's) is moved along its line to stay whole on a narrow screen.
    if (anchor === "middle" && w < this.w - 8) left = Math.max(4, Math.min(this.w - 4 - w, left));
    const box = { l: left, r: left + w, t: y - h / 2, b: y + h / 2 };
    // A label is whole on the map or waits for another view.
    if (box.l < 2 || box.r > this.w - 2 || box.t < 2 || box.b > this.h - 2) return null;
    if (!force && this.placed.some((p) => box.l < p.r + 6 && box.r > p.l - 6 && box.t < p.b + 4 && box.b > p.t - 4)) return null;
    this.placed.push(box);
    return box;
  }

  placeLabels() {
    const s = this.state, A = this.A, v = this.view, zin = this.zin();
    this.placed = (this.obstacles || []).map((b) => ({ ...b }));
    this.clusterBoxes = [];
    const out = [];
    if (s.labels) {
      // The starred main result, to the right of its star; on the left when the right would run
      // off the map or under a panel.
      if (A.star != null && A.name[A.star] != null) {
        const i = A.star, [x, y] = this.toScreen(i), font = `600 13.5px ${this.fonts.serif}`;
        const w = this.measure(A.short[i], font) + 2, h = 16;
        const free = (l) => l >= 4 && l + w <= this.w - 4 &&
          !(this.obstacles || []).some((b) => l < b.r && l + w > b.l && y - h / 2 < b.b && y + h / 2 > b.t);
        // It goes over other labels, never under a panel: covered either side, it waits.
        const right = free(x + 13) || !free(x - 13 - w);
        const box = free(right ? x + 13 : x - 13 - w) ? this.place(w, h, right ? x + 13 : x - 13, y, right ? "start" : "end", true) : null;
        this.starLabel = box;
        if (box) out.push({ key: "s", kind: "l-star", text: A.short[i], box });
      }
      // Cluster names under their bursts, fewer when the map is small on the screen.
      const b = A.at[this.apart ? 1 : 0].bounds, across = Math.min(this.w, (b.x1 - b.x0) * v.scale);
      const most = Math.round(clamp(across / 130, 3, 10) + 10 * zin);
      // With other maps beside it, every library gets its largest clusters named, and each map
      // its title above it.
      const order = A.libraries
        ? A.clusters.map((c, k) => k).sort((a, c) => (A.clusters[a].rank ?? 0) - (A.clusters[c].rank ?? 0) || A.clusters[c].size - A.clusters[a].size || a - c)
        : A.clusters.map((c, k) => k).sort((a, c) => A.clusters[c].size - A.clusters[a].size || a - c);
      if (A.libraries && A.libraries.length > 1) {
        A.libraries.forEach((L, k) => {
          const t = this.mixT, x = L.top[0][0] + (L.top[1][0] - L.top[0][0]) * t, y = L.top[0][1] + (L.top[1][1] - L.top[0][1]) * t;
          const text = String(L.title), font = `400 15px ${this.fonts.serif}`, w = this.measure(text, font) + 2;
          // (A title, like every label, never covers the title, the tools, a panel or the card.)
          const box = this.place(w, 18, (x - v.cx) * v.scale + this.w / 2, (y - v.cy) * v.scale + this.h / 2, "middle", false);
          if (box) out.push({ key: "t" + k, kind: "l-title", text, box });
        });
      }
      let shown = 0;
      for (const k of order) {
        if (s.focus >= 0 ? k !== s.focus : shown >= most) continue;
        const c = A.clusters[k], text = String(c.label).toUpperCase(), font = `500 9px ${this.fonts.sans}`;
        const w = this.measure(text, font, 0.9) + 2, h = 11;
        const [ccx, ccy] = this.centreOf(k);
        let x = (ccx - v.cx) * v.scale + this.w / 2, y = (ccy + 0.7 * c.r - v.cy) * v.scale + this.h / 2;
        // Over a small cluster's points the name would hide them: it goes under them instead.
        const members = this.small[k];
        if (members?.length) {
          let bottom = -Infinity, l = Infinity, r = -Infinity, covers = false;
          for (const i of members) {
            const [px, py] = this.toScreen(i), pr = this.pxRadius(i);
            bottom = Math.max(bottom, py + pr); l = Math.min(l, px); r = Math.max(r, px);
            if (Math.abs(px - x) < w / 2 + pr && Math.abs(py - y) < h / 2 + pr) covers = true;
          }
          if (covers) { x = (l + r) / 2; y = bottom + 9; }
        }
        const box = this.place(w, h, x, y, "middle", false);
        if (!box) continue;
        shown++;
        this.clusterBoxes[k] = box;
        out.push({ key: "c" + k, kind: "l-cluster", text: c.label, box, color: css(mix(this.T.palette[k], this.T.text, this.dark ? 0.5 : 0.7)) });
      }
      // The outer ring's names, outside it and dimmer than the clusters': every library, then
      // the top-level modules whose names fit their arcs (lib/map/ring.js).
      if (s.ring?.groups?.length) {
        const R = s.ring, fonts = [`500 8.5px ${this.fonts.sans}`, `500 7.5px ${this.fonts.sans}`];
        const outer = ringGeometry(R).outer, t = this.mixT, rw = outer[0] + (outer[1] - outer[0]) * t;
        const names = placeRingNames(R, t > 0.5, v.scale, {
          at: (a) => { const c = Math.cos(a), sn = Math.sin(a); return [(rw * c - v.cx) * v.scale + this.w / 2, (rw * sn - v.cy) * v.scale + this.h / 2, c, sn]; },
          size: (text, mod) => [this.measure(text.toUpperCase(), fonts[mod ? 1 : 0], mod ? 0.6 : 0.85) + 2, mod ? 10 : 11],
          put: (box) => {
            if (box.l < 2 || box.r > this.w - 2 || box.t < 2 || box.b > this.h - 2) return false;
            if (this.placed.some((p) => box.l < p.r + 6 && box.r > p.l - 6 && box.t < p.b + 4 && box.b > p.t - 4)) return false;
            this.placed.push(box);
            return true;
          } });
        for (const p of names) out.push({ key: "r" + p.key, kind: p.module ? "l-ring l-ring-module" : "l-ring", text: p.name, box: p.box });
      }
      // Declarations' names once the reader has zoomed in two levels (or a highlight is shown):
      // the highlighted first, then main results, then the most used.
      if (zin >= NAMES_AT || s.highlight) {
        const mark = this.mark, hl = s.highlight;
        let seen = this.inView();
        if (hl && zin < NAMES_AT) seen = seen.filter((i) => mark[i]);
        seen.sort((a, c) => (c === s.selected) - (a === s.selected) || (hl ? mark[c] - mark[a] : 0) ||
          A.mainSet.has(c) - A.mainSet.has(a) || A.usedByCount[c] - A.usedByCount[a] || a - c);
        let names = 0;
        const font = `400 9.5px ${this.fonts.mono}`;
        for (const i of seen) {
          if (names >= MAX_NAMES) break;
          if (i === A.star || A.name[i] == null) continue;
          const [x, y] = this.toScreen(i), r = this.pxRadius(i) + 5, w = this.measure(A.short[i], font) + 2;
          // To the right of its point; on the left when that runs off the map or under a panel.
          const right = x + r + w <= this.w - 4 && !(this.obstacles || []).some((o) => x + r < o.r && x + r + w > o.l && y - 7 < o.b && y + 7 > o.t);
          const box = this.place(w, 12, right ? x + r : x - r, y, right ? "start" : "end", false);
          if (!box) continue;
          names++;
          out.push({ key: "n" + i, kind: "l-name", text: A.short[i], box, quiet: hl && !mark[i] });
        }
      }
    }
    // The spans: made once for each label, moved with every change of view.
    const keep = new Set(out.map((l) => l.key));
    for (const [key, el] of this.labelEls) if (!keep.has(key)) { el.remove(); this.labelEls.delete(key); }
    for (const l of out) {
      let el = this.labelEls.get(l.key);
      if (!el) {
        el = document.createElement("span");
        el.className = l.kind;
        el.textContent = l.text;
        if (l.color) el.style.color = l.color;
        this.labelBox.append(el);
        this.labelEls.set(l.key, el);
      }
      el.classList.toggle("quiet", !!l.quiet);
      el.style.transform = `translate(${l.box.l.toFixed(1)}px, ${l.box.t.toFixed(1)}px)`;
    }
    this.labelBox.classList.toggle("quiet", !!s.highlight);
  }

  destroy() {
    cancelAnimationFrame(this.frame); cancelAnimationFrame(this.anim); cancelAnimationFrame(this.labelFrame);
    this.ro.disconnect();
    for (const off of this.offs || []) off();
    this.gl.destroy();
    this.canvas.remove(); this.overlay.remove(); this.labelBox.remove();
  }
}

const mix = (a, b, t) => a.map((x, k) => Math.round(x * t + b[k] * (1 - t)));

