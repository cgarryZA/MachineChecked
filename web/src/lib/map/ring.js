// The outer ring (#848): how bright its points are at the scale drawn, and where its names go.
// One description for the screen (scene.js) and the files (picture.js).
//
// A ring `R` is {x, y, apart_x, apart_y, on, groups}: the outside part's positions, the ring
// points drawn, and their groups ({name, items, module, x?, y?, apart_x?, apart_y?}: a library,
// or one of its top-level modules, with the middle of its arc when the part gives it).

const geometry = new WeakMap();

// The ring's extent about the map's centre (the origin), in each arrangement, and the usual
// distance between its points (the median distance between points next to each other).
export function ringGeometry(R) {
  const key = R.x, seen = geometry.get(key);
  if (seen && seen.n === R.on.length) return seen;
  const out = (xs, ys) => R.on.reduce((m, j) => Math.max(m, Math.hypot(xs[j], ys[j])), 0);
  const d = [];
  for (let k = 1; k < R.on.length; k++) {
    const a = R.on[k - 1], b = R.on[k], g = Math.hypot(R.x[a] - R.x[b], R.y[a] - R.y[b]);
    if (g > 0) d.push(g);
  }
  d.sort((p, q) => p - q);
  const g = { n: R.on.length, outer: [out(R.x, R.y), out(R.apart_x, R.apart_y)], spacing: d.length ? d[d.length >> 1] : 0.5 };
  geometry.set(key, g);
  return g;
}

// A ring point's radius and opacity at `scale` pixels (or page units) to a unit of the map. The
// points are small, and as they crowd their opacity falls with the share of the band they
// cover, so that their light does not pile up: at overview the band is a quiet tone, well below
// the map's own points, and brightens a little as the reader comes closer.
export function ringMarks(R, scale, dark) {
  const sp = Math.max(1e-6, ringGeometry(R).spacing * scale);
  const r = Math.max(0.45, Math.min(1.5, 0.28 * sp));
  const cover = (Math.PI * r * r) / (sp * sp);
  const a = (dark ? 0.36 : 0.26) * Math.min(1, 0.16 / cover);
  return { r, a: Math.max(dark ? 0.085 : 0.053, Math.min(dark ? 0.6 : 0.34, a)) };
}

const wrap = (t) => Math.atan2(Math.sin(t), Math.cos(t));
const angleOf = (xs, ys, j) => Math.atan2(ys[j], xs[j]);

// The names to place, in order: every library, largest first; then the libraries' top-level
// modules, largest first. Each has the angle of the middle of its arc and the arc's span, in
// radians, in the arrangement drawn.
export function ringNames(R, apart) {
  const xs = apart ? R.apart_x : R.x, ys = apart ? R.apart_y : R.y;
  const plan = R.groups.map((g, k) => {
    const mx = apart ? g.apart_x : g.x, my = apart ? g.apart_y : g.y;
    const am = Number.isFinite(mx) && Number.isFinite(my) ? Math.atan2(my, mx) : angleOf(xs, ys, g.items[g.items.length >> 1]);
    // An arc's points are laid in rows outwards, so its ends are its points furthest round.
    let lo = 0, hi = 0;
    for (const j of g.items) { const t = wrap(angleOf(xs, ys, j) - am); lo = Math.min(lo, t); hi = Math.max(hi, t); }
    const span = hi - lo;
    return { key: k, name: String(g.name), module: !!g.module, library: g.library ?? g.name, size: g.items.length, angle: am, span };
  });
  const libs = plan.filter((p) => !p.module).sort((a, b) => b.size - a.size || a.key - b.key);
  const mods = plan.filter((p) => p.module).sort((a, b) => b.size - a.size || a.key - b.key);
  return [...libs, ...mods];
}

// Places the ring's names outside it. `at(angle)` gives the point of the ring's outer edge at
// that angle in the target's units and the outward direction ([x, y, ux, uy]); `scale` is the
// target's units to a unit of the map; `size(name, module)` a name's [width, height];
// `put(box)` places a box ({l, r, t, b}) when nothing is under it and returns whether it did.
// A library's name is nudged along the ring until it is clear; a module's is named only where
// it fits its own arc, beside the ring, and touches no other name; a module of a library not
// named is not named.
export function placeRingNames(R, apart, scale, { at, size, put }) {
  const out = [], named = new Set(), rOut = ringGeometry(R).outer[apart ? 1 : 0] * scale;
  const boxAt = (angle, w, h, off) => {
    const [x, y, ux, uy] = at(angle), d = off + Math.abs(ux) * w / 2 + Math.abs(uy) * h / 2;
    const cx = x + ux * d, cy = y + uy * d;
    return { l: cx - w / 2, r: cx + w / 2, t: cy - h / 2, b: cy + h / 2 };
  };
  for (const p of ringNames(R, apart)) {
    const [w, h] = size(p.name, p.module);
    if (!p.module) {
      // Each step along the ring is a little more than a line of type.
      const step = (1.25 * h) / Math.max(1, rOut + 14);
      for (let t = 0; t < 61; t++) {
        const angle = p.angle + (t % 2 ? 1 : -1) * Math.ceil(t / 2) * step;
        const box = boxAt(angle, w, h, h + 10);
        if (put(box)) { out.push({ ...p, box }); named.add(p.name); break; }
      }
    } else if (named.has(p.library) && w <= 0.9 * p.span * rOut) {
      const box = boxAt(p.angle, w, h, 3);
      if (put(box)) out.push({ ...p, box });
    }
  }
  return out;
}
