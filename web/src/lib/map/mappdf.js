// The whole map as it is now (arrangement, colouring, look, what is highlighted) as a one-page
// PDF drawn as geometry: every thread a line and every declaration a disc, so it is sharp at any
// size. The page is the map at 8 points to a unit, with the caption of the presentation view.
// It is written here, with no library: one compressed content stream, a graphics state for each
// opacity (adding light, by the Screen blend, in the dark look), a radial shading for the ground,
// and the standard Helvetica and Times faces, which every PDF reader has. Those faces hold the
// Latin characters only: any other character is written as "?" (the guide says so).

import { gainsAt, TUNED_AT } from "./scene.js";
import { markShape } from "./changemarks.js";
import { CHANGE_MARKS, parseColor } from "./colours.js";

const U = 8, LEFT = 60, TOP = 60, BOTTOM = 104;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const n = (v) => +v.toFixed(2);
const rgb = (c) => `${n(c[0] / 255)} ${n(c[1] / 255)} ${n(c[2] / 255)}`;
const mix = (a, b, t) => a.map((x, k) => Math.round(x * (1 - t) + b[k] * t));

// Helvetica's widths for the printable ASCII characters, in thousandths of the type size.
const HELVETICA = ("278 278 355 556 556 889 667 191 333 333 389 584 278 333 278 278 556 556 556 556 556 556 556 556 556 556 " +
  "278 278 584 584 584 556 1015 667 667 722 722 667 611 778 722 278 500 667 556 833 722 778 667 778 722 667 611 722 667 944 " +
  "667 667 611 278 278 278 469 556 333 556 556 500 556 556 278 556 556 222 222 500 222 833 556 556 556 556 333 500 278 556 " +
  "500 722 500 500 500 334 260 334 584").split(" ").map(Number);
// The characters outside ASCII that WinAnsiEncoding holds at other places than Latin-1's.
const WIN = { "·": 0xB7, "…": 0x85, "–": 0x96, "—": 0x97, "‘": 0x91, "’": 0x92, "“": 0x93, "”": 0x94, "•": 0x95 };

// A PDF string in WinAnsiEncoding; a character it cannot hold becomes "?".
export function pdfString(s) {
  let out = "";
  for (const ch of String(s)) {
    const c = ch.codePointAt(0), b = c >= 0x20 && c < 0x7F ? c : WIN[ch] || (c >= 0xA0 && c <= 0xFF ? c : 0x3F);
    out += (b === 0x28 || b === 0x29 || b === 0x5C ? "\\" : "") + String.fromCharCode(b);
  }
  return "(" + out + ")";
}
const helvetica = (s, size, gap) =>
  [...s].reduce((w, ch) => w + ((HELVETICA[ch.codePointAt(0) - 32] || (ch === "…" ? 1000 : ch === "·" ? 278 : 556)) * size) / 1000 + gap, 0);
// Text for the document's information: UTF-16, so that any name is kept there whole.
const textString = (s) => "<FEFF" + [...String(s)].map((ch) => {
  const c = ch.codePointAt(0);
  return c > 0xFFFF ? [0xD800 + ((c - 0x10000) >> 10), 0xDC00 + ((c - 0x10000) & 0x3FF)].map((x) => x.toString(16).padStart(4, "0")).join("")
    : c.toString(16).padStart(4, "0");
}).join("") + ">";

// `scene` is the map's scene as drawn now; `meta` names what it was made from:
// {title, counts (the caption's words), release, commit, software}. Returns the file's bytes.
export async function mapPdf(scene, meta) {
  const A = scene.A, s = scene.state, T = scene.T, dark = scene.dark, hl = s.highlight;
  const at = A.at[scene.apart ? 1 : 0], B = at.bounds;
  // The page is as wide as the map, or as its caption when that is wider; the map is centred.
  const captionW = Math.max(helvetica(meta.counts.toUpperCase(), 7.5, 0.9), 0.5 * 19 * [...String(meta.title)].length);
  const mapW = (B.x1 - B.x0) * U + 2 * LEFT;
  const W = Math.ceil(Math.max(mapW, LEFT - 26 + captionW + 40)), H = Math.ceil((B.y1 - B.y0) * U + TOP + BOTTOM);
  const left = LEFT + (W - mapW) / 2;
  const wx = (x) => left + (x - B.x0) * U, wy = (y) => H - TOP - (y - B.y0) * U;   // a PDF's y axis points up
  const X = (i) => wx(at.x[i]), Y = (i) => wy(at.y[i]);
  const G = gainsAt(U / TUNED_AT);
  const colour = (i) => scene.baseColor(i), pres = (i) => scene.pres[i];

  // Graphics states: one for each opacity used, adding light in the dark look.
  const states = new Map();
  const state = (alpha, glow) => {
    const a = Math.max(0.004, Math.round(Math.min(1, alpha) * 250) / 250), key = (glow ? "S" : "N") + a;
    if (!states.has(key)) states.set(key, { name: "G" + states.size, a, glow });
    return `/${states.get(key).name} gs\n`;
  };
  // Marks of one colour and opacity are written together.
  const grouped = (count, colourOf, alphaOf, draw, paint) => {
    const groups = new Map();
    for (let k = 0; k < count; k++) {
      const a = alphaOf(k);
      if (a < 0.003) continue;
      const col = rgb(colourOf(k)), key = col + "|" + Math.round(a * 250);
      if (!groups.has(key)) groups.set(key, { col, a, out: [] });
      groups.get(key).out.push(draw(k));
    }
    let out = "";
    for (const g of groups.values()) out += state(g.a, dark) + g.col + " " + paint + "\n" + g.out.join("");
    return out;
  };
  const line = (i, j) => `${n(X(i))} ${n(Y(i))} m ${n(X(j))} ${n(Y(j))} l S\n`;
  const disc = (x, y, r) => {
    const k = 0.5523 * r;
    return `${n(x + r)} ${n(y)} m ${n(x + r)} ${n(y + k)} ${n(x + k)} ${n(y + r)} ${n(x)} ${n(y + r)} c ` +
      `${n(x - k)} ${n(y + r)} ${n(x - r)} ${n(y + k)} ${n(x - r)} ${n(y)} c ${n(x - r)} ${n(y - k)} ${n(x - k)} ${n(y - r)} ${n(x)} ${n(y - r)} c ` +
      `${n(x + k)} ${n(y - r)} ${n(x + r)} ${n(y - k)} ${n(x + r)} ${n(y)} c f\n`;
  };

  let c = `${rgb(T.sky)} rg 0 0 ${W} ${H} re f\n/Bg sh\n1 J 1 j\n`;
  const web = scene.webPairs, tree = scene.treePairs, apart = scene.apart;
  if (s.edges && !hl) {
    c += "0.6 w\n" + grouped(web.length / 2, (k) => colour(web[2 * k]),
      (k) => ((apart ? (dark ? 34 : 40) * scene.webFade[k] : dark ? 9 : 12) / 255) * pres(web[2 * k]) * pres(web[2 * k + 1]) * G.thread,
      (k) => line(web[2 * k], web[2 * k + 1]), "RG");
  }
  if (!hl) {
    c += "0.7 w\n" + grouped(tree.length / 2, (k) => colour(tree[2 * k]), (k) => ((dark ? 58 : 70) / 255) * pres(tree[2 * k]) * G.thread,
      (k) => line(tree[2 * k], tree[2 * k + 1]), "RG");
  }
  if (hl?.thick && hl.nodes.length > 1) {
    const p = hl.nodes;
    c += "1.6 w\n" + grouped(p.length - 1, (k) => colour(p[k + 1]), () => (150 / 255) * G.marked, (k) => line(p[k], p[k + 1]), "RG");
  } else if (hl?.edges?.length) {
    const e = hl.edges, m = e.length / 2;
    c += "0.8 w\n" + grouped(m, (k) => colour(e[2 * k + 1]), () => ((m > 1500 ? 70 : 150) / 255) * 0.8 * G.marked, (k) => line(e[2 * k], e[2 * k + 1]), "RG");
  }
  const N = A.n;
  if (dark) c += grouped(N, colour, (i) => (15 / 255) * pres(i) * G.halo(0), (i) => disc(X(i), Y(i), clamp(scene.size[i] * 3.4 * U, 1.6, 9)), "rg");
  c += grouped(N, colour, (i) => (165 / 255) * (dark ? 1 : 0.8) * Math.max(pres(i), 0.14) * G.point,
    (i) => disc(X(i), Y(i), clamp(scene.size[i] * U, 0.55, 2.6)), "rg");
  // In the claim colouring the declarations claims name are drawn again, larger, above the rest.
  if (s.mode === "claim" && s.claimKind) {
    const named = [];
    for (let i = 0; i < N; i++) { const k = s.claimKind[i]; if (k && k !== "support" && (!hl || scene.mark[i])) named.push(i); }
    c += state(1, false) + named.map((i) => `${rgb(colour(i))} rg ` + disc(X(i), Y(i), 3.2)).join("");
  }
  // A comparison with an earlier release: its marks, as on the screen.
  if (s.changes) {
    const C = s.changes, col = CHANGE_MARKS[dark ? "dark" : "light"];
    const path = (kind, x, y) => {
      const sh = markShape(kind, x, y);
      if (sh.circle) { const r = sh.circle, k = 0.5523 * r;
        return `${n(x + r)} ${n(y)} m ${n(x + r)} ${n(y + k)} ${n(x + k)} ${n(y + r)} ${n(x)} ${n(y + r)} c ${n(x - k)} ${n(y + r)} ${n(x - r)} ${n(y + k)} ${n(x - r)} ${n(y)} c ` +
          `${n(x - r)} ${n(y - k)} ${n(x - k)} ${n(y - r)} ${n(x)} ${n(y - r)} c ${n(x + k)} ${n(y - r)} ${n(x + r)} ${n(y - k)} ${n(x + r)} ${n(y)} c S\n`; }
      return sh.lines.map((pl) => pl.map((p, k) => `${n(p[0])} ${n(p[1])} ${k ? "l" : "m"}`).join(" ") + " S\n").join("");
    };
    c += "1 w\n" + state(0.45, false) + rgb(parseColor(col.reached)) + " RG\n" + [...C.reached].map((i) => path("reached", X(i), Y(i))).join("");
    c += "1.6 w\n" + state(1, false);
    for (const kind of ["added", "changed", "moved"]) {
      const xs = [...C.marks].filter(([, m]) => m.kind === kind);
      if (xs.length) c += rgb(parseColor(col[kind])) + " RG\n" + xs.map(([i]) => path(kind, X(i), Y(i))).join("");
    }
    if (C.removed.length) c += rgb(parseColor(col.removed)) + " RG\n" + C.removed.map((r) => path("removed", wx(scene.apart ? r.apart_x : r.x), wy(scene.apart ? r.apart_y : r.y))).join("");
  }
  // The main results: a glow in the dark, then a gold star.
  const gold = T.goldRgb;
  if (dark && A.main.length) c += state(26 / 255, true) + rgb(gold) + " rg\n" + A.main.map((i) => disc(X(i), Y(i), i === A.star ? 13 : 8)).join("");
  c += state(1, false) + rgb(gold) + " rg\n" + A.main.map((i) => {
    const R = i === A.star ? 8 : 5;
    return Array.from({ length: 10 }, (_, k) => {
      const a = Math.PI / 2 + (k * Math.PI) / 5, r = k % 2 ? 0.45 * R : R;
      return `${n(X(i) + r * Math.cos(a))} ${n(Y(i) + r * Math.sin(a))} ${k ? "l" : "m"}`;
    }).join(" ") + " h f\n";
  }).join("");

  // Type, placed in order of importance as on the page, each with a thin edge of the ground.
  const placed = [];
  const free = (x, y, w, h) => !placed.some((p) => Math.abs(p.x - x) < (p.w + w) / 2 + 6 && Math.abs(p.y - y) < (p.h + h) / 2 + 4);
  const type = (font, size, gap, col, x, y, str, alpha) =>
    `BT /${font} ${size} Tf ${gap} Tc 1 0 0 1 ${n(x)} ${n(y - 0.34 * size)} Tm ` +
    `${state(0.8, false).trim()} 1 Tr 2.2 w ${rgb(T.sky)} RG ${pdfString(str)} Tj ` +
    `${state(alpha, false).trim()} 0 Tr ${rgb(col)} rg 1 0 0 1 ${n(x)} ${n(y - 0.34 * size)} Tm ${pdfString(str)} Tj ET\n`;
  let text = "";
  if (s.labels) {
    placed.push({ x: LEFT - 26 + captionW / 2, y: 45, w: captionW + 12, h: 40 });   // the caption's room
    const mains = A.star == null ? A.main : [A.star, ...A.main.filter((m) => m !== A.star)];
    for (const i of mains) {
      const big = i === A.star, size = big ? 13 : 9.5, w = A.short[i].length * size * 0.5, x = X(i) + (big ? 12 : 9) + w / 2;
      if (!big && !free(x, Y(i), w, size + 2)) continue;
      placed.push({ x, y: Y(i), w, h: size + 2 });
      text += type(big ? "Fb" : "Fr", size, 0, mix(gold, T.text, big ? 0 : 0.25), X(i) + (big ? 12 : 9), Y(i), A.short[i], 1);
    }
    A.clusters.forEach((cl, k) => {
      if (s.focus >= 0 && k !== s.focus) return;
      const str = String(cl.label).toUpperCase(), w = helvetica(str, 8.5, 0.85);
      const x = wx(at.cx[k]), y = wy(at.cy[k] + 0.7 * cl.r);
      if (!free(x, y, w, 11)) return;
      placed.push({ x, y, w, h: 11 });
      text += type("Fh", 8.5, 0.85, mix(T.palette[k] || T.text, T.text, dark ? 0.5 : 0.3), x - w / 2, y, str, hl ? 0.45 : 1);
    });
  }
  text += `BT ${state(1, false).trim()} 0 Tr /Fr 19 Tf 0 Tc ${rgb(T.text)} rg 1 0 0 1 ${LEFT - 26} 52 Tm ${pdfString(meta.title)} Tj ` +
    `/Fh 7.5 Tf 0.9 Tc ${rgb(mix(T.text, T.sky, 0.5))} rg 1 0 0 1 ${LEFT - 26} 34 Tm ${pdfString(meta.counts.toUpperCase())} Tj ET\n`;
  c += text;

  // The file.
  const bytes = (str) => Uint8Array.from(str, (ch) => ch.charCodeAt(0) & 255);
  let body = bytes(c), filter = "";
  if (typeof CompressionStream === "function") {
    body = new Uint8Array(await new Response(new Blob([body]).stream().pipeThrough(new CompressionStream("deflate"))).arrayBuffer());
    filter = " /Filter /FlateDecode";
  }
  const gstates = [...states.values()].map((g) => `/${g.name} << /CA ${g.a} /ca ${g.a} /BM /${g.glow ? "Screen" : "Normal"} >>`).join(" ");
  const fonts = [["Fh", "Helvetica"], ["Fr", "Times-Roman"], ["Fb", "Times-Bold"]];
  const sky2 = T.sky2 || T.sky;
  const shade = `/Bg << /ShadingType 3 /ColorSpace /DeviceRGB /Coords [${n(0.55 * W)} ${n(0.55 * H)} 0 ${n(0.55 * W)} ${n(0.55 * H)} ${n(0.62 * Math.max(W, H))}] ` +
    `/Function << /FunctionType 2 /Domain [0 1] /C0 [${rgb(sky2)}] /C1 [${rgb(T.sky)}] /N 1 >> /Extend [true true] >>`;
  const info = [`/Title ${textString(meta.title)}`, `/Subject ${textString(meta.counts)}`, `/Creator ${textString(meta.software)}`,
    `/Producer ${textString(meta.software)}`, `/MachineCheckedRelease ${textString(meta.release)}`]
    .concat(meta.commit ? [`/MachineCheckedCommit ${textString(meta.commit)}`] : []);
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Contents 4 0 R /Group << /S /Transparency /CS /DeviceRGB >> ` +
      `/Resources << /ExtGState << ${gstates} >> /Shading << ${shade} >> /Font << ${fonts.map(([k], j) => `/${k} ${5 + j} 0 R`).join(" ")} >> >> >>`,
    [`<< /Length ${body.length}${filter} >>\nstream\n`, body, "\nendstream"],
    ...fonts.map(([, name]) => `<< /Type /Font /Subtype /Type1 /BaseFont /${name} /Encoding /WinAnsiEncoding >>`),
    `<< ${info.join(" ")} >>`,
  ];
  const parts = [bytes("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n")], offsets = [];
  let size = parts[0].length;
  const put = (piece) => { const b = typeof piece === "string" ? bytes(piece) : piece; parts.push(b); size += b.length; };
  objects.forEach((o, k) => {
    offsets.push(size);
    put(`${k + 1} 0 obj\n`);
    for (const piece of Array.isArray(o) ? o : [o]) put(piece);
    put("\nendobj\n");
  });
  const xref = size;
  put(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n` + offsets.map((o) => String(o).padStart(10, "0") + " 00000 n \n").join("") +
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info ${objects.length} 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const out = new Uint8Array(size);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return { bytes: out, width: W, height: H };
}
