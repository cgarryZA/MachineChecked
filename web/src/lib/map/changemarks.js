// The shapes of a comparison's marks, drawn on a 2D canvas (the map's overlay) and described for
// the legend: added a ring, changed a diamond, moved a square, removed a cross where the earlier
// map had it, and what depends on a change a small faint ring.

export const MARK_SIZE = { added: 6, changed: 6.5, moved: 5.5, removed: 4.5, reached: 4 };

// The outline of a mark around (x, y), as a list of polylines (each a list of points) or a
// circle `{circle: r}`.
export function markShape(kind, x, y) {
  const r = MARK_SIZE[kind] || 5;
  if (kind === "added" || kind === "reached") return { circle: r };
  if (kind === "changed") return { lines: [[[x, y - r], [x + r, y], [x, y + r], [x - r, y], [x, y - r]]] };
  if (kind === "moved") return { lines: [[[x - r, y - r], [x + r, y - r], [x + r, y + r], [x - r, y + r], [x - r, y - r]]] };
  return { lines: [[[x - r, y - r], [x + r, y + r]], [[x - r, y + r], [x + r, y - r]]] };
}

export function drawMark(ctx, kind, x, y, colour) {
  const s = markShape(kind, x, y);
  ctx.beginPath();
  if (s.circle) ctx.arc(x, y, s.circle, 0, 2 * Math.PI);
  else for (const pl of s.lines) { ctx.moveTo(...pl[0]); for (const p of pl.slice(1)) ctx.lineTo(...p); }
  ctx.strokeStyle = colour;
  ctx.lineWidth = kind === "reached" ? 1 : 1.6;
  ctx.stroke();
}

// The legend's small picture of a mark, as SVG path data in a 16-unit box.
export function markIcon(kind) {
  const s = markShape(kind, 8, 8);
  if (s.circle) return `M ${8 - s.circle} 8 a ${s.circle} ${s.circle} 0 1 0 ${2 * s.circle} 0 a ${s.circle} ${s.circle} 0 1 0 ${-2 * s.circle} 0`;
  return s.lines.map((pl) => "M " + pl.map((p) => p.join(" ")).join(" L ")).join(" ");
}
