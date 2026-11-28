// The map's colours: a palette for its clusters, and two ramps (steps from a main result, depth),
// light and dark. Cluster hues step round by the golden angle, with lightness and chroma in turn,
// so that neighbours in the list stay apart. Ramps run from warm to cool.

export function oklch(l, c, h) {
  const a = c * Math.cos((h * Math.PI) / 180), b = c * Math.sin((h * Math.PI) / 180);
  const l_ = l + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = l - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = l - 0.0894841775 * a - 1.291485548 * b;
  const [l3, m3, s3] = [l_ ** 3, m_ ** 3, s_ ** 3];
  const lin = [4.0767416621 * l3 - 3.3077115913 * m3 + 0.2309699292 * s3,
    -1.2684380046 * l3 + 2.6097574011 * m3 - 0.3413193965 * s3,
    -0.0041960863 * l3 - 0.7034186147 * m3 + 1.707614701 * s3];
  return lin.map((u) => {
    u = Math.max(0, Math.min(1, u));
    u = u <= 0.0031308 ? 12.92 * u : 1.055 * u ** (1 / 2.4) - 0.055;
    return Math.round(255 * Math.max(0, Math.min(1, u)));
  });
}

export function clusterPalette(k, dark) {
  const out = [];
  for (let i = 0; i < k; i++) {
    const hue = (28 + i * 137.508) % 360;
    out.push(dark ? oklch([0.8, 0.72, 0.86][i % 3], [0.15, 0.17, 0.12][i % 3], hue)
                  : oklch([0.62, 0.52, 0.7][i % 3], [0.19, 0.17, 0.15][i % 3], hue));
  }
  return out;
}

const hex = (h) => [1, 3, 5].map((k) => parseInt(h.slice(k, k + 2), 16));
export const RAMPS = {
  steps: { light: ["#f2b33d", "#ee7a45", "#d9476b", "#a43392", "#5d2f9d", "#1e2a6c"],
           dark: ["#ffe08a", "#fdb25b", "#f57c6b", "#d55aa0", "#9a6be0", "#6f8df5"] },
  depth: { light: ["#9fdcd6", "#56bcc4", "#2b97b8", "#2a6ea9", "#2d478f", "#241f5d"],
           dark: ["#3f5873", "#3d7ba4", "#3fa3bd", "#58c7c4", "#93e2c9", "#d6f7d5"] },
};
export function rampStops(mode, dark) { return RAMPS[mode][dark ? "dark" : "light"]; }
export function ramp(mode, dark, t) {
  const stops = RAMPS[mode][dark ? "dark" : "light"].map(hex);
  const u = Math.max(0, Math.min(1, t)) * (stops.length - 1), a = Math.floor(u), b = Math.min(stops.length - 1, a + 1), f = u - a;
  return [0, 1, 2].map((k) => Math.round(stops[a][k] + (stops[b][k] - stops[a][k]) * f));
}

// The ramp sampled at 256 places, for colouring many points at once.
const tables = new Map();
export function rampTable(mode, dark) {
  const key = mode + dark;
  if (!tables.has(key)) tables.set(key, Array.from({ length: 256 }, (_, k) => ramp(mode, dark, k / 255)));
  return tables.get(key);
}

// A CSS colour (as getComputedStyle gives it: #rgb, #rrggbb or rgb()) as bytes.
export function parseColor(s) {
  s = String(s || "").trim();
  if (/^#[0-9a-f]{3}$/i.test(s)) s = "#" + [...s.slice(1)].map((c) => c + c).join("");
  if (/^#[0-9a-f]{6}/i.test(s)) return hex(s);
  const m = s.match(/rgba?\(\s*([\d.]+)[ ,]+([\d.]+)[ ,]+([\d.]+)/);
  return m ? [+m[1], +m[2], +m[3]].map(Math.round) : [128, 128, 128];
}
export const css = (rgb, a = 1) => `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${a})`;
