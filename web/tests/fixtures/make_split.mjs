// A synthetic atlas in the split form (docs/DATA_MODEL.md: a map stored in parts), made from the
// single form of make_atlas.mjs as the engine splits one: the first part keeps the columns drawn
// first; the names and the Lean text go in chunks, the other columns and each half of the
// dependencies in a file each, every part naming the release. Nothing is committed: the tests
// make it when they run.
//
//   node web/tests/fixtures/make_split.mjs <site dir> [declarations] [chunk]

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { makeAtlas } from "./make_atlas.mjs";

const DRAWN = ["x", "y", "apart_x", "apart_y", "cluster", "kind", "tree", "depended_on_by", "steps", "depth"];
const COLUMNS = ["module", "line", "end_line", "depends_on", "external", "folded", "sorry"];
const PARTS = "data/atlas";

export const ALL_EDGES_LIMIT = 200000;
export const EDGE_BUDGET_REASON = "Above 200,000 dependencies the reader draws the tree links and the selection's dependencies only: drawing every dependency at once would make the map too slow to move.";

// The split form of a single-form document and its text: the first part, the text's index of its
// chunks, and the parts by path.
export function split(doc, text, chunk = 4096, { limit = ALL_EDGES_LIMIT } = {}) {
  const d = doc.declarations, n = d.x.length, rel = doc.release, parts = {};
  const names = [];
  for (let a = 0; a < n; a += chunk) {
    const p = `${PARTS}/names/${a / chunk}.json`;
    names.push(p);
    parts[p] = { release: rel, from: a, name: d.name.slice(a, a + chunk), private: d.private ? d.private.slice(a, a + chunk) : d.name.slice(a, a + chunk).map(() => 0) };
  }
  parts[`${PARTS}/columns.json`] = { release: rel, ...Object.fromEntries(COLUMNS.map((k) => [k, d[k]])) };
  parts[`${PARTS}/uses.json`] = { release: rel, ...doc.edges.uses };
  parts[`${PARTS}/used-by.json`] = { release: rel, ...doc.edges.used_by };
  const { edges, ...rest } = doc;
  // How many declarations use each one directly, and how many it uses directly.
  const count = (off) => Array.from({ length: n }, (_, i) => off[i + 1] - off[i]);
  parts[`${PARTS}/columns.json`].direct_uses = count(doc.edges.uses.offsets);
  const first = {
    ...rest, form: "split", declarations: { ...Object.fromEntries(DRAWN.map((k) => [k, d[k]])), users: count(doc.edges.used_by.offsets) },
    parts: { chunk, columns: `${PARTS}/columns.json`, names, uses: `${PARTS}/uses.json`, used_by: `${PARTS}/used-by.json` },
    edge_budget: { all_edges_limit: limit, reason: EDGE_BUDGET_REASON },
  };
  const files = [];
  for (let a = 0; a < n; a += chunk) {
    const p = `${PARTS}/text/${a / chunk}.json`;
    files.push(p);
    parts[p] = { release: rel, from: a, statement: text.statement.slice(a, a + chunk), statement_cut: text.statement_cut.slice(a, a + chunk), doc: text.doc.slice(a, a + chunk) };
  }
  const textIndex = { schema: "machinechecked/atlas-text@1", form: "split", release: text.release, chunk, files };
  return { first, textIndex, parts };
}

// Writes a split atlas into a site directory and names it in the site's index. `stale` names
// parts to write as if from another build (another release).
export function writeSplitAtlas(site, { declarations = 100000, seed = 11, chunk = 4096, limit, stale = [] } = {}) {
  const idxPath = path.join(site, "data", "index.json");
  const index = JSON.parse(fs.readFileSync(idxPath, "utf8"));
  const { atlas, text } = makeAtlas({ declarations, seed, release: index.release });
  const { first, textIndex, parts } = split(atlas, text, chunk, limit ? { limit } : {});
  const put = (p, v) => { fs.mkdirSync(path.dirname(path.join(site, p)), { recursive: true }); fs.writeFileSync(path.join(site, p), JSON.stringify(v)); };
  fs.rmSync(path.join(site, PARTS), { recursive: true, force: true });
  put("data/atlas.json", first);
  put("data/atlas-text.json", textIndex);
  for (const [p, v] of Object.entries(parts)) put(p, stale.includes(p) ? { ...v, release: "r-another-build" } : v);
  index.atlas = "data/atlas.json";
  delete index.atlas_unavailable;
  fs.writeFileSync(idxPath, JSON.stringify(index));
  return { atlas, text, first, textIndex, parts, index };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [site, size, chunk] = process.argv.slice(2);
  if (!site) { console.error("usage: node make_split.mjs <site dir> [declarations] [chunk]"); process.exit(2); }
  const t = Date.now();
  const { atlas, first } = writeSplitAtlas(site, { declarations: Number(size || 100000), chunk: Number(chunk || 4096) });
  console.log(`${atlas.counts.declarations} declarations in ${first.parts.names.length} chunks of names (${Date.now() - t} ms)`);
}
