// The whole map as it is now (arrangement, colouring, look, what is highlighted) as a one-page
// PDF drawn as geometry: every thread a line and every declaration a disc, so it is sharp at any
// size. The page is the map at 8 points to a unit, with the caption of the presentation view.
// It is written here, with no library: one compressed content stream, a graphics state for each
// opacity (adding light, by the Screen blend, in the dark look), a radial shading for the ground,
// and the standard Helvetica and Times faces, which every PDF reader has. Those faces hold the
// Latin characters only: any other character is written as "?" (the guide says so).

import { picture } from "./picture.js";
import { markShape } from "./changemarks.js";

const n = (v) => +v.toFixed(2);
const rgb = (c) => `${n(c[0] / 255)} ${n(c[1] / 255)} ${n(c[2] / 255)}`;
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
// Text for the document's information: UTF-16, so that any name is kept there whole.
const textString = (s) => "<FEFF" + [...String(s)].map((ch) => {
  const c = ch.codePointAt(0);
  return c > 0xFFFF ? [0xD800 + ((c - 0x10000) >> 10), 0xDC00 + ((c - 0x10000) & 0x3FF)].map((x) => x.toString(16).padStart(4, "0")).join("")
    : c.toString(16).padStart(4, "0");
}).join("") + ">";

// `scene` is the map's scene as drawn now; `meta` names what it was made from:
// {title, counts (the caption's words), release, commit, software}. Returns the file's bytes and
// the description of the page it was written from (lib/map/picture.js).
export async function mapPdf(scene, meta) {
  // A PDF graphics state holds an opacity to one part in 250.
  const P = picture(scene, meta, 0.004), { W, H } = P, up = (y) => H - y;   // a PDF's y axis points up
  // Graphics states: one for each opacity used, adding light in the dark look.
  const states = new Map();
  const state = (alpha, glow) => {
    const a = Math.max(0.004, Math.round(Math.min(1, alpha) * 250) / 250), key = (glow ? "S" : "N") + a;
    if (!states.has(key)) states.set(key, { name: "G" + states.size, a, glow });
    return `/${states.get(key).name} gs\n`;
  };
  const shapes = {
    // A comparison's mark: its outline, stroked.
    mark: ([kind, x, y0]) => {
      const y = up(y0), sh = markShape(kind, x, y);
      if (sh.circle) {
        const r = sh.circle, k = 0.5523 * r;
        return `${n(x + r)} ${n(y)} m ${n(x + r)} ${n(y + k)} ${n(x + k)} ${n(y + r)} ${n(x)} ${n(y + r)} c ${n(x - k)} ${n(y + r)} ${n(x - r)} ${n(y + k)} ${n(x - r)} ${n(y)} c ` +
          `${n(x - r)} ${n(y - k)} ${n(x - k)} ${n(y - r)} ${n(x)} ${n(y - r)} c ${n(x + k)} ${n(y - r)} ${n(x + r)} ${n(y - k)} ${n(x + r)} ${n(y)} c S\n`;
      }
      return sh.lines.map((pl) => pl.map((p, k) => `${n(p[0])} ${n(p[1])} ${k ? "l" : "m"}`).join(" ") + " S\n").join("");
    },
    line: (q) => `${n(q[0])} ${n(up(q[1]))} m ${n(q[2])} ${n(up(q[3]))} l S\n`,
    disc: ([x, y0, r]) => {
      const k = 0.5523 * r, y = up(y0);
      return `${n(x + r)} ${n(y)} m ${n(x + r)} ${n(y + k)} ${n(x + k)} ${n(y + r)} ${n(x)} ${n(y + r)} c ` +
        `${n(x - k)} ${n(y + r)} ${n(x - r)} ${n(y + k)} ${n(x - r)} ${n(y)} c ${n(x - r)} ${n(y - k)} ${n(x - k)} ${n(y - r)} ${n(x)} ${n(y - r)} c ` +
        `${n(x + k)} ${n(y - r)} ${n(x + r)} ${n(y - k)} ${n(x + r)} ${n(y)} c f\n`;
    },
    star: ([x, y, R]) => Array.from({ length: 10 }, (_, k) => {
      const a = Math.PI / 2 + (k * Math.PI) / 5, r = k % 2 ? 0.45 * R : R;
      return `${n(x + r * Math.cos(a))} ${n(up(y) + r * Math.sin(a))} ${k ? "l" : "m"}`;
    }).join(" ") + " h f\n",
  };
  let c = `${rgb(P.ground)} rg 0 0 ${W} ${H} re f\n/Bg sh\n1 J 1 j\n`;
  for (const L of P.layers) {
    const stroked = L.shape === "line" || L.shape === "mark";
    if (stroked) c += `${L.width} w\n`;
    for (const g of L.groups) c += state(g.a, L.glow) + rgb(g.col) + (stroked ? " RG\n" : " rg\n") + g.items.map(shapes[L.shape]).join("");
  }
  // Type in the standard faces, each label on a thin edge of the ground's colour.
  const font = { label: "Fh", mono: "Fh", serif: "Fr", bold: "Fb" };
  for (const t of P.texts) {
    const at = `1 0 0 1 ${n(t.x)} ${n(up(t.y) - 0.34 * t.size)} Tm`, str = pdfString(t.s);
    c += `BT /${font[t.face]} ${t.size} Tf ${t.gap} Tc ${at} ` +
      (t.edge ? `${state(0.8, false).trim()} 1 Tr 2.2 w ${rgb(P.ground)} RG ${str} Tj ${at} ` : "") +
      `${state(t.alpha, false).trim()} 0 Tr ${rgb(t.colour)} rg ${str} Tj ET\n`;
  }
  const T = { sky: P.ground, sky2: P.ground2 };

  // The file.
  const bytes = (str) => Uint8Array.from(str, (ch) => ch.charCodeAt(0) & 255);
  let body = bytes(c), filter = "";
  if (typeof CompressionStream === "function") {
    body = new Uint8Array(await new Response(new Blob([body]).stream().pipeThrough(new CompressionStream("deflate"))).arrayBuffer());
    filter = " /Filter /FlateDecode";
  }
  const gstates = [...states.values()].map((g) => `/${g.name} << /CA ${g.a} /ca ${g.a} /BM /${g.glow ? "Screen" : "Normal"} >>`).join(" ");
  const fonts = [["Fh", "Helvetica"], ["Fr", "Times-Roman"], ["Fb", "Times-Bold"]];
  const sky2 = T.sky2;
  const shade = `/Bg << /ShadingType 3 /ColorSpace /DeviceRGB /Coords [${n(0.55 * W)} ${n(0.55 * H)} 0 ${n(0.55 * W)} ${n(0.55 * H)} ${n(0.62 * Math.max(W, H))}] ` +
    `/Function << /FunctionType 2 /Domain [0 1] /C0 [${rgb(sky2)}] /C1 [${rgb(T.sky)}] /N 1 >> /Extend [true true] >>`;
  const info = [`/Title ${textString(meta.title)}`, `/Subject ${textString(meta.counts)}`, `/Creator ${textString(meta.software)}`,
    `/Producer ${textString(meta.software)}`, `/MachineCheckedRelease ${textString(meta.release)}`]
    .concat(meta.neighbours ? [`/MachineCheckedNeighbours ${textString(meta.neighbours)}`] : [])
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
  return { bytes: out, width: W, height: H, picture: P };
}
