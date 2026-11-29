// The whole map as it is now as a PNG image, painted from the same description of the page as the
// PDF (lib/map/picture.js): three pixels to a point, or as many as keep the picture under nine
// million pixels, which every browser can make, a phone's among them. In the dark look every
// thread and every disc is painted by itself with light that adds up, as on the screen; the
// type is in the reader's own faces, on a soft edge of the ground's colour, so any character the
// reader can show is written. The image names the release and the project's commit in its text
// chunks, as `machinechecked image` does.

import { picture } from "./picture.js";
import { markShape } from "./changemarks.js";

export const MAX_PIXELS = 9e6;

// The image's scale, in pixels to a point, for a page of `W` × `H` points.
export const pixelsPerPoint = (W, H) => Math.min(3, Math.sqrt(MAX_PIXELS / (W * H)));

// `scene` is the map's scene as drawn now; `meta` as for the PDF (lib/map/mappdf.js). Returns the
// file's bytes, its size in pixels and the description of the page it was painted from.
export async function mapPng(scene, meta) {
  // An 8-bit canvas loses a colour fainter than about one part in eighty.
  const P = picture(scene, meta, 0.012), { W, H } = P;
  const f = pixelsPerPoint(W, H);
  const cv = document.createElement("canvas");
  cv.width = Math.round(W * f); cv.height = Math.round(H * f);
  const g = cv.getContext("2d");
  const css = (c, a = 1) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
  g.scale(cv.width / W, cv.height / H);
  g.fillStyle = css(P.ground); g.fillRect(0, 0, W, H);
  const ground = g.createRadialGradient(0.55 * W, 0.45 * H, 0, 0.55 * W, 0.45 * H, 0.62 * Math.max(W, H));
  ground.addColorStop(0, css(P.ground2)); ground.addColorStop(1, css(P.ground));
  g.fillStyle = ground; g.fillRect(0, 0, W, H);
  g.lineCap = g.lineJoin = "round";
  for (const L of P.layers) {
    g.globalCompositeOperation = L.glow ? "lighter" : "source-over";
    if (L.shape === "line" || L.shape === "mark") g.lineWidth = L.width;
    for (const grp of L.groups) {
      g.strokeStyle = g.fillStyle = css(grp.col, grp.a);
      for (const q of grp.items) {
        g.beginPath();
        if (L.shape === "line") { g.moveTo(q[0], q[1]); g.lineTo(q[2], q[3]); g.stroke(); }
        else if (L.shape === "disc") { g.arc(q[0], q[1], q[2], 0, 2 * Math.PI); g.fill(); }
        else if (L.shape === "mark") {
          const sh = markShape(q[0], q[1], q[2]);
          if (sh.circle) g.arc(q[1], q[2], sh.circle, 0, 2 * Math.PI);
          else for (const pl of sh.lines) { g.moveTo(...pl[0]); for (const p of pl.slice(1)) g.lineTo(...p); }
          g.stroke();
        }
        else {
          for (let k = 0; k < 10; k++) { const a = -Math.PI / 2 + (k * Math.PI) / 5, r = k % 2 ? 0.45 * q[2] : q[2]; g.lineTo(q[0] + r * Math.cos(a), q[1] + r * Math.sin(a)); }
          g.closePath(); g.fill();
        }
      }
    }
  }
  g.globalCompositeOperation = "source-over";
  const F = scene.fonts;
  const face = { label: `500 SIZEpx ${F.sans}`, mono: `500 SIZEpx ${F.mono}`, serif: `400 SIZEpx ${F.serif}`, bold: `600 SIZEpx ${F.serif}` };
  for (const t of P.texts) {
    g.font = face[t.face].replace("SIZE", t.size);
    if ("letterSpacing" in g) g.letterSpacing = `${t.gap}px`;
    g.textAlign = t.centred ? "center" : "left";
    const x = t.centred ? t.x + t.w / 2 : t.x, y = t.y + 0.34 * t.size;
    if (t.edge) {
      g.fillStyle = g.shadowColor = css(P.ground);
      for (const blur of [2, 5, 10]) { g.shadowBlur = blur * f; g.fillText(t.s, x, y); }
      g.shadowBlur = 0; g.shadowColor = "transparent";
    }
    g.fillStyle = css(t.colour, t.alpha); g.fillText(t.s, x, y);
  }
  const png = new Uint8Array(await (await new Promise((done) => cv.toBlob(done, "image/png"))).arrayBuffer());
  const text = {
    Title: meta.title, Software: meta.software, Source: `release ${meta.release}`,
    "machinechecked:release": meta.release, Description: meta.beside ? `${meta.counts}. ${meta.beside}` : meta.counts,
    ...(meta.commit ? { "machinechecked:commit": meta.commit } : {}),
    ...(meta.neighbours ? { "machinechecked:neighbours": meta.neighbours } : {}),
  };
  return { bytes: withText(png, text), width: cv.width, height: cv.height, picture: P };
}

// The PNG with `tEXt` chunks (Latin-1 keywords and text) after its header chunk; a character
// Latin-1 does not hold is written as "?".
export function withText(png, text) {
  const latin = (s) => Uint8Array.from([...String(s)].map((ch) => { const c = ch.codePointAt(0); return c < 256 ? c : 0x3F; }));
  const chunks = [];
  for (const [k, v] of Object.entries(text)) {
    const kw = latin(k), tv = latin(v), data = new Uint8Array(kw.length + 1 + tv.length);
    data.set(kw, 0); data.set(tv, kw.length + 1);
    const type = latin("tEXt"), body = new Uint8Array(4 + data.length);
    body.set(type, 0); body.set(data, 4);
    const out = new Uint8Array(12 + data.length), dv = new DataView(out.buffer);
    dv.setUint32(0, data.length); out.set(body, 4); dv.setUint32(8 + data.length, crc32(body));
    chunks.push(out);
  }
  const ihdrEnd = 8 + 8 + new DataView(png.buffer, png.byteOffset).getUint32(8) + 4;
  const size = png.length + chunks.reduce((n, c) => n + c.length, 0), out = new Uint8Array(size);
  out.set(png.subarray(0, ihdrEnd), 0);
  let at = ihdrEnd;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  out.set(png.subarray(ihdrEnd), at);
  return out;
}

let table = null;
function crc32(bytes) {
  if (!table) {
    table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; table[n] = c >>> 0; }
  }
  let c = 0xFFFFFFFF;
  for (const b of bytes) c = table[(c ^ b) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}
