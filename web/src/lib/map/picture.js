// What is on a page of the map as it is now (arrangement, colouring, look, what is highlighted),
// worked out once for both files the page writes: the PDF (lib/map/mappdf.js) and the image
// (lib/map/mappng.js). The page is the map at 8 points to a unit with the caption of the
// presentation view. From the back: layers of lines, discs and stars, each in groups of one
// colour and opacity, then the type with its places. Lengths are in points and y runs down.

import { gainsAt, TUNED_AT, BRIDGE } from "./scene.js";
import { CHANGE_MARKS, parseColor } from "./colours.js";
import { starMarks } from "./stars.js";
import { ringGeometry, ringMarks, placeRingNames } from "./ring.js";

export const U = 8;
const LEFT = 60, TOP = 60, BOTTOM = 104;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const mix = (a, b, t) => a.map((x, k) => Math.round(x * (1 - t) + b[k] * t));

// Helvetica's widths for the printable ASCII characters, in thousandths of the type size: the
// widths a label is placed by, in both files.
const HELVETICA = ("278 278 355 556 556 889 667 191 333 333 389 584 278 333 278 278 556 556 556 556 556 556 556 556 556 556 " +
  "278 278 584 584 584 556 1015 667 667 722 722 667 611 778 722 278 500 667 556 833 722 778 667 778 722 667 611 722 667 944 " +
  "667 667 611 278 278 278 469 556 333 556 556 500 556 556 278 556 556 222 222 500 222 833 556 556 556 556 333 500 278 556 " +
  "500 722 500 500 500 334 260 334 584").split(" ").map(Number);
export const helvetica = (s, size, gap) =>
  [...s].reduce((w, ch) => w + ((HELVETICA[ch.codePointAt(0) - 32] || (ch === "…" ? 1000 : ch === "·" ? 278 : 556)) * size) / 1000 + gap, 0);

// A mark fainter than `floor`, the faintest the file can hold, is drawn at `floor` or left out,
// by a fixed rule on its number, so that as many are drawn as give the same light: the k-th is
// kept when the golden-ratio sequence's k-th value falls below its share of `floor`.
export function faint(alpha, k, floor) {
  const a = Math.min(1, alpha);
  if (a >= floor) return a;
  return (k * 0.6180339887) % 1 < a / floor ? floor : 0;
}

// `scene` is the map's scene as drawn now; `meta` names it: {title, counts (the caption's
// words)}. Returns {W, H, layers, texts}: each layer {shape: "line"|"disc"|"star", glow,
// width, groups: [{col, a, items}]} (a line [x0, y0, x1, y1], a disc or a star [x, y, r], a
// comparison's mark [kind, x, y]), each
// text {face: "label"|"mono"|"serif"|"bold", size, gap, colour, alpha, x, y, s, w, centred,
// edge} (`x` its left end, `y` the middle of its line, `w` its width in Helvetica's measure).
export function picture(scene, meta, floor) {
  const A = scene.A, s = scene.state, T = scene.T, dark = scene.dark, hl = s.highlight;
  const at = A.at[scene.apart ? 1 : 0], B = { ...at.bounds };
  // The page holds the outer ring too, when it is drawn.
  if (s.ring) for (const j of s.ring.on) {
    const x = scene.apart ? s.ring.apart_x[j] : s.ring.x[j], y = scene.apart ? s.ring.apart_y[j] : s.ring.y[j];
    B.x0 = Math.min(B.x0, x); B.x1 = Math.max(B.x1, x); B.y0 = Math.min(B.y0, y); B.y1 = Math.max(B.y1, y);
  }
  // With room outside the ring for its names.
  if (s.ring && s.labels) { B.x0 -= 90 / U; B.x1 += 90 / U; B.y0 -= 24 / U; B.y1 += 24 / U; }
  // The page is as wide as the map, or as its caption when that is wider; the map is centred.
  const captionW = Math.max(helvetica(meta.counts.toUpperCase(), 7.5, 0.9), 0.5 * 19 * [...String(meta.title)].length,
    meta.beside ? helvetica(meta.beside, 7.5, 0) : 0);
  const mapW = (B.x1 - B.x0) * U + 2 * LEFT;
  const W = Math.ceil(Math.max(mapW, LEFT - 26 + captionW + 40)), H = Math.ceil((B.y1 - B.y0) * U + TOP + BOTTOM);
  const left = LEFT + (W - mapW) / 2;
  const wx = (x) => left + (x - B.x0) * U, wy = (y) => TOP + (y - B.y0) * U;
  const X = (i) => wx(at.x[i]), Y = (i) => wy(at.y[i]);
  const G = gainsAt(U / TUNED_AT);
  const colour = (i) => scene.baseColor(i), pres = (i) => scene.pres[i];

  // Marks of one colour and opacity go together.
  const grouped = (count, colourOf, alphaOf, shape) => {
    const groups = new Map();
    for (let k = 0; k < count; k++) {
      const a = faint(alphaOf(k), k, floor);
      if (!a) continue;
      const col = colourOf(k), key = col.join() + "|" + Math.round(a * 250);
      if (!groups.has(key)) groups.set(key, { col, a, items: [] });
      groups.get(key).items.push(shape(k));
    }
    return [...groups.values()];
  };
  const layers = [], add = (shape, glow, width, groups) => { if (groups.length) layers.push({ shape, glow, width, groups }); };
  const line = (i, j) => [X(i), Y(i), X(j), Y(j)];
  const web = scene.webPairs, tree = scene.treePairs, apart = scene.apart;
  if (s.edges && !hl) {
    add("line", dark, 0.6, grouped(web.length / 2, (k) => colour(web[2 * k]),
      (k) => ((apart ? (dark ? 34 : 40) * scene.webFade[k] : dark ? 9 : 12) / 255) * pres(web[2 * k]) * pres(web[2 * k + 1]) * G.thread,
      (k) => line(web[2 * k], web[2 * k + 1])));
    // Threads from one library's map to another's: far fainter, by the faint-mark rule.
    const br = scene.bridgePairs || [];
    if (br.length) add("line", dark, 0.6, grouped(br.length / 2, (k) => colour(br[2 * k]),
      (k) => (((dark ? 34 : 40) * scene.bridgeFade[k]) / 255) * pres(br[2 * k]) * pres(br[2 * k + 1]) * BRIDGE * G.thread,
      (k) => line(br[2 * k], br[2 * k + 1])));
  }
  if (!hl) {
    add("line", dark, 0.7, grouped(tree.length / 2, (k) => colour(tree[2 * k]), (k) => ((dark ? 58 : 70) / 255) * pres(tree[2 * k]) * G.thread,
      (k) => line(tree[2 * k], tree[2 * k + 1])));
  }
  if (hl?.thick && hl.nodes.length > 1) {
    const p = hl.nodes;
    add("line", dark, 1.6, grouped(p.length - 1, (k) => colour(p[k + 1]), () => (150 / 255) * G.marked, (k) => line(p[k], p[k + 1])));
  } else if (hl?.edges?.length) {
    const e = hl.edges, m = e.length / 2;
    add("line", dark, 0.8, grouped(m, (k) => colour(e[2 * k + 1]), () => ((m > 1500 ? 70 : 150) / 255) * 0.8 * G.marked, (k) => line(e[2 * k], e[2 * k + 1])));
  }
  const N = A.n;
  if (dark) add("disc", true, 0, grouped(N, colour, (i) => (15 / 255) * pres(i) * G.halo(0), (i) => [X(i), Y(i), clamp(scene.size[i] * 3.4 * U, 1.6, 9)]));
  add("disc", dark, 0, grouped(N, colour, (i) => (165 / 255) * (dark ? 1 : 0.8) * Math.max(pres(i), 0.14) * G.point,
    (i) => [X(i), Y(i), clamp(scene.size[i] * U, 0.55, 2.6)]));
  // In the claim colouring the declarations claims name are drawn again, larger, above the rest.
  if (s.mode === "claim" && s.claimKind) {
    const named = [];
    for (let i = 0; i < N; i++) { const k = s.claimKind[i]; if (k && k !== "support" && (!hl || scene.mark[i])) named.push(i); }
    add("disc", false, 0, grouped(named.length, (k) => colour(named[k]), () => 1, (k) => [X(named[k]), Y(named[k]), 3.2]));
  }
  // A comparison with an earlier release (lib/map/changes.js): what depends on a change quietly,
  // then each declaration added, changed or moved, and each removed one where the earlier map
  // had it, each kind in its own shape (lib/map/changemarks.js).
  // The outer ring (#848), when it is drawn: its points, dimmer than the project's, and the links
  // of the declaration chosen.
  if (s.ring) {
    const R = s.ring, rx = (j) => wx(scene.apart ? R.apart_x[j] : R.x[j]), ry = (j) => wy(scene.apart ? R.apart_y[j] : R.y[j]);
    if (R.links.length) add("line", false, 0.8, [{ col: T.text, a: 0.35, items: R.links.map(([i, j]) => [X(i), Y(i), rx(j), ry(j)]) }]);
    const m = ringMarks(R, U, dark);
    add("disc", false, 0, [{ col: T.text, a: m.a, ring: true, items: R.on.map((j) => [rx(j), ry(j), m.r]) }].filter((g) => g.items.length));
  }
  if (s.changes) {
    const C = s.changes, col = (k) => parseColor(CHANGE_MARKS[dark ? "dark" : "light"][k]);
    add("mark", false, 1, [{ col: col("reached"), a: 0.45, items: [...C.reached].map((i) => ["reached", X(i), Y(i)]) }].filter((g) => g.items.length));
    const groups = ["added", "changed", "moved"].map((kind) => ({ col: col(kind), a: 1,
      items: [...C.marks].filter(([, m]) => m.kind === kind).map(([i]) => [kind, X(i), Y(i)]) }));
    groups.push({ col: col("removed"), a: 1, items: C.removed.map((r) => ["removed", wx(scene.apart ? r.apart_x : r.x), wy(scene.apart ? r.apart_y : r.y)]) });
    add("mark", false, 1.6, groups.filter((g) => g.items.length));
  }
  // The main results: a glow in the dark, then a gold star.
  const gold = T.goldRgb;
  // Where they crowd on the page each is smaller, or a small gold point (lib/map/stars.js).
  const marks = starMarks(A.main.map((i) => [X(i), Y(i)]), A.main.indexOf(A.star));
  const glows = A.main.map((i, k) => [X(i), Y(i), marks[k].glow]).filter((g) => g[2] > 0);
  if (dark && glows.length) add("disc", true, 0, [{ col: gold, a: 26 / 255, items: glows }]);
  const starred = A.main.map((i, k) => [X(i), Y(i), marks[k].r, marks[k].kind]);
  if (starred.some((s) => s[3] === "star")) add("star", false, 0, [{ col: gold, a: 1, items: starred.filter((s) => s[3] === "star").map((s) => s.slice(0, 3)) }]);
  if (starred.some((s) => s[3] === "dot")) add("disc", false, 0, [{ col: gold, a: 1, items: starred.filter((s) => s[3] === "dot").map((s) => s.slice(0, 3)) }]);

  // Type, placed in order of importance as on the page, each label with a thin edge of the ground.
  const texts = [], placed = [];
  const free = (x, y, w, h) => !placed.some((p) => Math.abs(p.x - x) < (p.w + w) / 2 + 6 && Math.abs(p.y - y) < (p.h + h) / 2 + 4);
  const say = (face, size, gap, col, x, y, str, alpha, w, centred, edge) => texts.push({ face, size, gap, colour: col, alpha, x, y, s: str, w, centred, edge });
  if (s.labels) {
    placed.push({ x: LEFT - 26 + captionW / 2, y: H - 45, w: captionW + 12, h: 40 });   // the caption's room
    const mains = A.star == null ? A.main : [A.star, ...A.main.filter((m) => m !== A.star)];
    for (const i of mains) {
      if (A.name[i] == null) continue;
      const big = i === A.star, size = big ? 13 : 9.5, w = A.short[i].length * size * 0.5, x = X(i) + (big ? 12 : 9) + w / 2;
      if (!big && !free(x, Y(i), w, size + 2)) continue;
      placed.push({ x, y: Y(i), w, h: size + 2 });
      say(big ? "bold" : "serif", size, 0, mix(gold, T.text, big ? 0 : 0.25), X(i) + (big ? 12 : 9), Y(i), A.short[i], 1, w, false, true);
    }
    A.clusters.forEach((cl, k) => {
      if (s.focus >= 0 && k !== s.focus) return;
      const str = String(cl.label).toUpperCase(), w = helvetica(str, 8.5, 0.85);
      const x = wx(at.cx[k]), y = wy(at.cy[k] + 0.7 * cl.r);
      if (!free(x, y, w, 11)) return;
      placed.push({ x, y, w, h: 11 });
      say("label", 8.5, 0.85, mix(T.palette[k] || T.text, T.text, dark ? 0.5 : 0.3), x - w / 2, y, str, hl ? 0.45 : 1, w, true, true);
    });
  }
  // The outer ring's names, as the screen places them: every library, then the modules whose
  // names fit their arcs, outside the ring and dimmer than the clusters'.
  if (s.labels && s.ring?.groups?.length) {
    const R = s.ring, rw = ringGeometry(R).outer[scene.apart ? 1 : 0], ink = mix(T.text, T.sky, 0.45);
    const names = placeRingNames(R, scene.apart, U, {
      at: (a) => [wx(rw * Math.cos(a)), wy(rw * Math.sin(a)), Math.cos(a), Math.sin(a)],
      size: (str, mod) => [helvetica(str.toUpperCase(), mod ? 7.5 : 8.5, mod ? 0.6 : 0.85), mod ? 10 : 11],
      put: (b) => {
        const x = (b.l + b.r) / 2, y = (b.t + b.b) / 2, w = b.r - b.l, h = b.b - b.t;
        if (b.l < 2 || b.r > W - 2 || b.t < 2 || b.b > H - 2 || !free(x, y, w, h)) return false;
        placed.push({ x, y, w, h });
        return true;
      } });
    for (const p of names) {
      const str = p.name.toUpperCase(), w = p.box.r - p.box.l;
      say("label", p.module ? 7.5 : 8.5, p.module ? 0.6 : 0.85, ink, p.box.l, (p.box.t + p.box.b) / 2, str, p.module ? 0.8 : 1, w, true, true);
    }
  }
  // With other libraries' maps beside this one, each map's title above it.
  if (s.labels && A.libraries && A.libraries.length > 1) {
    for (const L of A.libraries) {
      const t = L.top[scene.apart ? 1 : 0], str = String(L.title), w = 0.5 * 15 * [...str].length;
      say("serif", 15, 0, mix(T.text, T.sky, 0.3), wx(t[0]) - w / 2, wy(t[1]), str, 1, w, true, true);
    }
  }
  // The caption: the title, and under it the counts in spaced capitals.
  say("serif", 19, 0, T.text, LEFT - 26, H - 52 - 0.34 * 19, meta.title, 1, 0.5 * 19 * [...String(meta.title)].length, false, false);
  const counts = meta.counts.toUpperCase();
  say("mono", 7.5, 0.9, mix(T.text, T.sky, 0.5), LEFT - 26, H - 34 - 0.34 * 7.5, counts, 1, helvetica(counts, 7.5, 0.9), false, false);
  // The other maps shown, each named with its own counts and commit: never a total under this
  // audit's name.
  if (meta.beside) say("label", 7.5, 0, mix(T.text, T.sky, 0.5), LEFT - 26, H - 20 - 0.34 * 7.5, meta.beside, 1, helvetica(meta.beside, 7.5, 0), false, false);
  return { W, H, layers, texts, ground: T.sky, ground2: T.sky2 || T.sky, dark };
}
