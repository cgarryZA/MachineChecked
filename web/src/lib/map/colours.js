// The map's colours: a few families of jewel tones for its clusters, and two ramps (steps from a
// main result, depth), in a dark look (the night sky) and a light one (paper).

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

// Hues of cut stones: sapphire, teal, amethyst, emerald, garnet, topaz, rose, lapis, peridot,
// amber, violet, aquamarine.
const JEWELS = [255, 195, 305, 155, 25, 80, 350, 230, 125, 55, 285, 175];

// A colour for each cluster. The k-th family (in the document's palette order) takes the k-th
// stone's hue; its clusters, in their listed order, differ from it by small steps of hue (8°) and
// three depths, so that the map has a few families of colour, not a rainbow. Without families,
// each cluster is a family of its own.
export function clusterPalette(clusters, families, dark) {
  const out = new Array(clusters.length);
  const fams = families?.length ? families : clusters.map((_, k) => ({ clusters: [k] }));
  fams.forEach((f, fi) => f.clusters.forEach((k, j) => {
    const hue = (JEWELS[fi % JEWELS.length] + (((j * 2) % 5) - 2) * 8 + 360) % 360;
    out[k] = dark ? oklch([0.78, 0.7, 0.85][j % 3], [0.105, 0.12, 0.08][j % 3], hue)
                  : oklch([0.55, 0.46, 0.63][j % 3], [0.12, 0.13, 0.1][j % 3], hue);
  }));
  for (let k = 0; k < out.length; k++) if (!out[k]) out[k] = dark ? [120, 132, 152] : [140, 146, 156];
  return out;
}

const hex = (h) => [1, 3, 5].map((k) => parseInt(h.slice(k, k + 2), 16));
// The ramps: steps from a main result (warm near one, cooler further), and depth (the chain
// beneath a declaration, from short to long).
export const RAMPS = {
  steps: { dark: ["#f6e3a1", "#f2b872", "#e58a78", "#c96aa5", "#8160c6", "#3b5bb9"],
           light: ["#d6962e", "#d2623a", "#bd3f63", "#8f3690", "#5a3a9c", "#1c276b"] },
  depth: { dark: ["#34506e", "#3c7498", "#4a9bb0", "#69bfb8", "#a3dcc0", "#e2f5d3"],
           light: ["#8ccfc8", "#4fb0b8", "#2f8aa9", "#2c669b", "#2c4585", "#221f5a"] },
};
// The grey of what the main results do not use, and the main results' gold.
export const MARKS = {
  dark: { dim: "#262d3e", star: "#e9c46a" },
  light: { dim: "#e2e4e8", star: "#946300" },
};
// The marks of a comparison with an earlier release (lib/map/changes.js). Each has a shape of
// its own as well as a hue (lib/map/changemarks.js), so that none is told by colour alone.
export const CHANGE_MARKS = {
  dark: { added: "#5fd0b0", changed: "#f0a35e", moved: "#b79cf5", removed: "#e9eef7", reached: "#e9eef7" },
  light: { added: "#147a62", changed: "#a8500c", moved: "#6a3fc0", removed: "#141a27", reached: "#141a27" },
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
