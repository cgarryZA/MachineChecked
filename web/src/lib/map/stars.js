// How the main results are drawn when they crowd (#881), on the screen and in the files alike.
//
// A main result is a gold star (`STAR` across its points, the first one `FIRST`). With dozens of
// them, many in the same clusters, stars of that size overlap into solid blobs that hide the
// clusters under them. So each star is at most `ROOM` of the distance to the nearest other main
// result at the scale drawn (and keeps clear of the first one's star): two stars never overlap.
// One that would be smaller than `MIN_STAR`, where a star no longer reads as one, is a small gold
// point instead, no larger than the same share of that distance. The first main result keeps its
// size and its name. Which declarations are main results, and their order, are not changed: only
// how they are drawn.

export const STAR = 5;
export const FIRST = 8;
export const MIN_STAR = 2.6;
export const DOT = 1.8;
export const ROOM = 0.42;
// The glow under a star in the dark look, as a share of its radius (13 for the first, 8 for the
// others before #881).
export const GLOW = 1.6;

// For each of the points `pts` ([x, y] at the scale drawn, the main results in order) and the
// index of the first (`first`, or -1), the mark drawn: `{kind: "star" | "dot", r, glow}`.
export function starMarks(pts, first = -1) {
  const n = pts.length, out = new Array(n);
  for (let k = 0; k < n; k++) {
    if (k === first) { out[k] = { kind: "star", r: FIRST, glow: FIRST * GLOW }; continue; }
    let cap = STAR;
    for (let j = 0; j < n; j++) {
      if (j === k) continue;
      const d = Math.hypot(pts[j][0] - pts[k][0], pts[j][1] - pts[k][1]);
      // Clear of the first one's star, and no more than its share of the way to any other.
      cap = Math.min(cap, j === first ? Math.max(0, d - FIRST - 1) : ROOM * d);
    }
    out[k] = cap >= MIN_STAR ? { kind: "star", r: cap, glow: cap * GLOW }
      : { kind: "dot", r: Math.max(0.9, Math.min(DOT, cap)), glow: 0 };
  }
  return out;
}
