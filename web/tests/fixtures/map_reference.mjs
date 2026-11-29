// Remakes fixtures/map-reference.json: the drawing statistics of the second prototype's page
// (`tools/atlas/viewer.html` of cgarryZA/LevyStochCalc, which loads deck.gl from its CDN) for the
// synthetic atlas the browser test draws. Run by hand, never by the tests:
//
//   node web/tests/fixtures/map_reference.mjs PATH/TO/viewer.html
//
// It converts the synthetic document (make_atlas.mjs, 5,000 declarations, seed 7) into the
// prototype's own data, opens the page with ?present=bare in each look, at 1300 × 860 and at
// 400 × 800 and a device scale of 1, hides its labels, and measures the picture as
// map.test.mjs measures the reader's.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { makeAtlas } from "./make_atlas.mjs";
import { clusterPalette } from "../../src/lib/map/colours.js";

const [viewer] = process.argv.slice(2);
if (!viewer) { console.error("usage: node map_reference.mjs PATH/TO/viewer.html"); process.exit(2); }
const DECLARATIONS = 5000, SEED = 7;
const { atlas: a, text: t } = makeAtlas({ declarations: DECLARATIONS, seed: SEED });
const d = a.declarations, n = d.name.length, E = a.edges.uses;
const uses = [...Array(n).keys()].map((i) => E.targets.slice(E.offsets[i], E.offsets[i + 1]));
const hex = (c) => "#" + c.map((v) => v.toString(16).padStart(2, "0")).join("");
const pal = (dark) => clusterPalette(a.clusters.list, a.clusters.families, dark).map(hex);
const D = {
  schema: "atlas-prototype@1", title: a.project.name, project: a.project.name, repo: { url: "", sha: "" },
  counts: { declarations: n, dependencies: a.counts.dependencies, constants: a.counts.constants, used: a.counts.used,
    unused: a.counts.unused, max_height: a.counts.max_depth, max_dist: a.counts.max_steps },
  headline: a.main_results.declarations, star: a.main_results.star, chain: a.chain,
  kinds: a.kinds, modules: a.modules, sources: a.modules.map((m) => m.replaceAll(".", "/") + ".lean"),
  clusters: a.clusters.list.map((c) => ({ label: c.label, size: c.size, used: c.used, lx: c.x, ly: c.y, lx2: c.apart_x, ly2: c.apart_y, r: c.r })),
  palette: { light: pal(false), dark: pal(true) },
  name: d.name, private: d.private, kind: d.kind, module: d.module, line: d.line, end: d.end_line, cluster: d.cluster,
  x: d.x, y: d.y, x2: d.apart_x, y2: d.apart_y, height: d.depth, dist: d.steps.map((s) => (s == null ? -1 : s)),
  needs: d.depends_on, breaks: d.depended_on_by, external: d.external, sorry: [], tree: d.tree, uses,
  statement_uses: uses.map((js, i) => js.filter((_, k) => E.statement[E.offsets[i] + k])), sig: t.statement, doc: t.doc,
};
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mc-map-reference-"));
fs.writeFileSync(path.join(dir, "index.html"), fs.readFileSync(viewer, "utf8").replace("/*ATLAS_DATA*/null", JSON.stringify(D)));
const server = http.createServer((req, res) => { res.writeHead(200, { "content-type": "text/html" }); fs.createReadStream(path.join(dir, "index.html")).pipe(res); }).listen(0);
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined });
const SIZES = { 1300: [1300, 860], 400: [400, 800] };
const stats = {};
for (const look of ["dark", "light"]) for (const [size, [w, h]] of Object.entries(SIZES)) {
  const pg = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
  await pg.goto(`http://127.0.0.1:${server.address().port}/?present=bare&theme=${look}`);
  await pg.waitForFunction(() => document.querySelector("#status")?.hidden, null, { timeout: 60000 });
  await pg.waitForTimeout(1500);
  await pg.addStyleTag({ content: "#labels{display:none!important}" });
  await pg.waitForTimeout(600);
  const png = await pg.screenshot();
  stats[`${look}-${size}`] = await pg.evaluate(async (b64) => {
    const img = new Image(); img.src = "data:image/png;base64," + b64; await img.decode();
    const c = document.createElement("canvas"); c.width = img.width; c.height = img.height;
    const x = c.getContext("2d"); x.drawImage(img, 0, 0);
    const px = x.getImageData(0, 0, c.width, c.height).data, W = c.width, H = c.height;
    const lum = (k) => 0.2126 * px[k] + 0.7152 * px[k + 1] + 0.0722 * px[k + 2];
    const regions = [];
    for (let ry = 0; ry < 3; ry++) for (let rx = 0; rx < 3; rx++) {
      const ls = [];
      for (let y = Math.floor(ry * H / 3); y < Math.floor((ry + 1) * H / 3); y += 2) for (let xx = Math.floor(rx * W / 3); xx < Math.floor((rx + 1) * W / 3); xx += 2) ls.push(lum(4 * (y * W + xx)));
      ls.sort((p, q) => p - q);
      regions.push({ mean: +(ls.reduce((s, v) => s + v, 0) / ls.length).toFixed(2), peak: +ls[Math.floor(0.995 * (ls.length - 1))].toFixed(1) });
    }
    let sat = 0, all = 0;
    for (let k = 0; k < px.length; k += 8) { all++; if (px[k] >= 250 || px[k + 1] >= 250 || px[k + 2] >= 250) sat++; }
    return { ground: [px[0], px[1], px[2]], regions, saturated: +(sat / all).toFixed(5) };
  }, png.toString("base64"));
  await pg.close();
}
await browser.close();
server.close();
fs.rmSync(dir, { recursive: true, force: true });
const out = path.join(path.dirname(fileURLToPath(import.meta.url)), "map-reference.json");
const how = JSON.parse(fs.readFileSync(out, "utf8"))._how;
fs.writeFileSync(out, JSON.stringify({ _how: how, declarations: DECLARATIONS, seed: SEED, sizes: SIZES, stats }, null, 1) + "\n");
console.log(`wrote ${out}`);
