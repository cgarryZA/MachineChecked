// The map's colours, checked for the common colour-vision deficiencies in both themes: protanopia,
// deuteranopia and tritanopia, simulated with the matrices of Machado, Oliveira and Fernandes
// (2009) at full severity, and compared in OKLab.
//
// Cluster colours cannot all be told apart by colour alone, by anyone, once there are dozens:
// clusters are named on the map, on the card and in the table. What colour alone must carry is
// checked here: the order of each ramp, the grey of what the main results do not use, and every
// point against the page.

import assert from "node:assert/strict";
import fs from "node:fs";
import { clusterPalette, rampTable, MARKS } from "../src/lib/map/colours.js";

const SIGHT = {
  typical: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
  protanopia: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  deuteranopia: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
  tritanopia: [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.3039]],
};
const hex = (h) => [1, 3, 5].map((k) => parseInt(h.slice(k, k + 2), 16));
const linear = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
function seen(rgb, sight) {
  const v = rgb.map(linear), m = SIGHT[sight];
  const [r, g, b] = m.map((row) => Math.max(0, Math.min(1, row[0] * v[0] + row[1] * v[1] + row[2] * v[2])));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const mm = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * mm - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * mm + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * mm - 0.808675766 * s];
}
const dE = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

// The map's ground in each look, from the Map view's styles.
const view = fs.readFileSync(new URL("../src/components/MapView.svelte", import.meta.url), "utf8");
const BG = Object.fromEntries(["dark", "light"].map((l) => [l, view.match(new RegExp(`\\[data-look="${l}"\\][^}]*--map-sky:\\s*(#[0-9a-f]{6})`, "i"))[1]]));
// Forty-eight clusters in twelve families of four.
const CLUSTERS = Array.from({ length: 48 }, () => ({}));
const FAMILIES = Array.from({ length: 12 }, (_, f) => ({ clusters: [0, 1, 2, 3].map((j) => 4 * f + j) }));

for (const name of ["light", "dark"]) {
  const dark = name === "dark";
  for (const sight of Object.keys(SIGHT)) {
    const at = `${name}, ${sight}`;
    const bg = seen(hex(BG[name]), sight), dim = seen(hex(MARKS[name].dim), sight);
    for (const mode of ["steps", "depth"]) {
      const ramp = rampTable(mode, dark).map((c) => seen(c, sight));
      const L = ramp.filter((_, k) => k % 15 === 0 || k === 255).map((c) => c[0]);
      const rising = L[1] > L[0];
      for (let k = 1; k < L.length; k++) assert.ok(rising ? L[k] > L[k - 1] : L[k] < L[k - 1], `${mode} ramp keeps its order in lightness (${at})`);
      assert.ok(Math.abs(L.at(-1) - L[0]) >= 0.3, `${mode} ramp spans enough lightness (${at})`);
      for (const c of ramp) {
        assert.ok(dE(c, dim) >= 0.08, `${mode} ramp stays apart from the grey (${at})`);
        assert.ok(dE(c, bg) >= 0.12, `${mode} ramp stands out from the page (${at})`);
      }
    }
    for (const c of clusterPalette(CLUSTERS, FAMILIES, dark).map((c) => seen(c, sight))) {
      assert.ok(dE(c, dim) >= 0.08, `a cluster colour stays apart from the grey (${at})`);
      assert.ok(dE(c, bg) >= 0.12, `a cluster colour stands out from the page (${at})`);
    }
    assert.ok(dE(dim, bg) >= 0.04, `the grey is still seen on the page (${at})`);
  }
}
console.log("mappalette.test.mjs: ok");
