// Browser tests of the Map view, on a synthetic atlas of the toy example
// (fixtures/make_atlas.mjs), run by reader.test.mjs with its server and browser. `site` is the
// toy's site with the atlas written into it, served at `${origin}/${dir}/`.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

export async function mapTests({ check, origin, root, dir, atlas, text, release, python }) {
  const base = `${origin}/${dir}/`;
  const N = atlas.declarations.name;
  const idx = (name) => N.indexOf(name);
  const short = (name) => name.slice(name.lastIndexOf(".") + 1);
  const E = atlas.edges;
  const usesOf = (i) => E.uses.targets.slice(E.uses.offsets[i], E.uses.offsets[i + 1]);
  const usersOf = (i) => E.used_by.targets.slice(E.used_by.offsets[i], E.used_by.offsets[i + 1]);
  const mapHref = (q = "") => `${base}#/r/${release}/map${q}`;
  const open = async (pg, q = "") => {
    await pg.goto(mapHref(q));
    await pg.waitForFunction(() => document.querySelector(".map-canvas")?.__scene);
  };
  const scene = (pg, fn, arg) => pg.$eval(".map-canvas", (h, [src, a]) => new Function("s", "a", `return (${src})(s, a)`)(h.__scene, a), [fn.toString(), arg]);
  // Clicks the point of a declaration, as a reader would.
  const clickPoint = async (pg, name) => {
    const [x, y] = await scene(pg, (s, n) => s.toScreen(s.A.find(n)), name);
    const box = await pg.locator(".map-canvas").boundingBox();
    await pg.mouse.click(box.x + x, box.y + y);
  };
  const card = (pg) => pg.locator(".map-card");
  // A place on the map with no point under it and no panel over it.
  const emptySpot = async (pg) => {
    const m = await pg.locator(".map-canvas").boundingBox();
    const panels = await pg.locator(".col .card, .map-card").evaluateAll((es) => es.map((e) => e.getBoundingClientRect().toJSON()));
    const free = await scene(pg, (s, [w, h]) => { const out = []; for (let y = 20; y < h - 20; y += 23) for (let x = 20; x < w - 20; x += 29) if (s.pick(x, y) < 0) out.push([x, y]); return out; }, [m.width, m.height]);
    const spot = free.find(([x, y]) => !panels.some((b) => m.x + x > b.left - 4 && m.x + x < b.right + 4 && m.y + y > b.top - 4 && m.y + y < b.bottom + 4));
    return [m.x + spot[0], m.y + spot[1]];
  };
  const thmBound = idx("Toy.Acceptance.thm_bound");

  await check("the map's code and data are fetched only when the Map view opens, from the site itself", 1300, async (pg) => {
    const asked = [];
    pg.on("request", (r) => asked.push(r.url()));
    await pg.goto(`${base}#/r/${release}/read/T/${encodeURIComponent("T:thm:bound")}`);
    await pg.waitForSelector(".claim-view h1");
    await pg.waitForLoadState("networkidle");
    const mapFiles = (u) => /atlasmap-[\w-]+\.js$|\/data\/atlas(-text)?\.json$/.test(u);
    assert.ok(!asked.some(mapFiles), "the first load asks for no map: " + asked.filter(mapFiles));
    await pg.getByRole("link", { name: "Map", exact: true }).click();
    await pg.waitForFunction(() => document.querySelector(".map-canvas")?.__scene);
    assert.ok(asked.some((u) => /\/assets\/atlasmap-[\w-]+\.js$/.test(u)), "the map's chunk");
    assert.ok(asked.some((u) => u.endsWith("/data/atlas.json")), "the atlas");
    assert.ok(!asked.some((u) => u.endsWith("/data/atlas-text.json")), "no Lean text before a card opens");
    await clickPoint(pg, "Toy.Acceptance.thm_bound");
    await card(pg).waitFor();
    await pg.waitForFunction(() => document.querySelector(".map-card .statement"));
    assert.ok(asked.some((u) => u.endsWith("/data/atlas-text.json")), "the Lean text once a card opens");
    assert.deepEqual(asked.filter((u) => !u.startsWith(base)), [], "nothing outside the site");
    assert.match(await pg.locator(".counts").textContent(), new RegExp(`${atlas.counts.declarations} declarations · ${atlas.counts.dependencies} uses`));
  });

  await check("map search lists the most used first and flies to the declaration chosen", 1300, async (pg) => {
    await open(pg);
    const box = pg.getByRole("combobox", { name: "Find a declaration on the map" });
    await box.fill("thm_");
    const names = await pg.locator(".hits .nm").allTextContents();
    const want = N.map((n, i) => i).filter((i) => short(N[i]).startsWith("thm_"))
      .sort((a, b) => usersOf(b).length - usersOf(a).length || N[a].length - N[b].length || a - b).map((i) => short(N[i]));
    assert.deepEqual(names, want);
    await box.fill("thm_bou");
    assert.deepEqual(await pg.locator(".hits small").allTextContents(), [
      `Toy.PaperSpec · def · used by ${usersOf(idx("Toy.PaperSpec.thm_bound")).length}`,
      `Toy.Acceptance · theorem · used by ${usersOf(thmBound).length}`]);
    await box.press("ArrowDown");
    await box.press("Enter");
    await card(pg).waitFor();
    assert.equal(await card(pg).locator("h2").textContent(), "thm_bound");
    assert.equal(await card(pg).locator(".ns").textContent(), "Toy.Acceptance");
    assert.match(await pg.evaluate(() => location.hash), new RegExp(`^#/r/${release}/map\\?decl=Toy.Acceptance.thm_bound$`));
    // The view has flown to it: it is in view and left of the card.
    await pg.waitForTimeout(900);
    const [x, y] = await scene(pg, (s, n) => s.toScreen(s.A.find(n)), "Toy.Acceptance.thm_bound");
    const c = await card(pg).boundingBox(), m = await pg.locator(".map-canvas").boundingBox();
    assert.ok(x > 0 && y > 0 && m.x + x < c.x && y < m.height, `at ${x}, ${y}`);
  });

  await check("choosing a point on the map opens its card with what the atlas says of it, as text", 1300, async (pg) => {
    await open(pg);
    await clickPoint(pg, "Toy.Acceptance.thm_bound");
    await card(pg).waitFor();
    await pg.waitForFunction(() => document.querySelector(".map-card .statement"));
    const words = (await card(pg).textContent()).replace(/\s+/g, " ");
    const i = thmBound;
    assert.equal(await card(pg).locator(".statement").textContent(), text.statement[i]);
    assert.match(words, /theorem · \d+ lines/);
    assert.match(words, /module Toy\.Acceptance/);
    const st = await card(pg).locator(".stats dd").allTextContents();
    assert.deepEqual(st, [String(usesOf(i).length), String(usersOf(i).length), String(atlas.declarations.steps[i] ?? "–"), String(atlas.declarations.depth[i])]);
    // The source, at the commit the map was computed from.
    const line = atlas.declarations.line[i];
    assert.equal(await card(pg).getByRole("link", { name: /Lean source/ }).getAttribute("href"),
      `https://github.com/example/toy/blob/${atlas.project.commit}/Toy/Acceptance.lean#L${line}`);
    // A docstring with markup in it is shown as its text.
    const marked = N.findIndex((_, k) => (text.doc[k] || "").includes("<img"));
    await clickPoint(pg, N[marked]);
    await pg.waitForFunction((n) => document.querySelector(".map-card")?.dataset.decl === n, N[marked]);
    assert.equal(await card(pg).locator(".doc").textContent(), text.doc[marked]);
    assert.equal(await card(pg).locator(".doc img, .doc b").count(), 0);
    assert.equal(await pg.evaluate(() => window.__atlasInjected), undefined);
    // Clicking empty paper closes the card.
    await pg.mouse.click(...(await emptySpot(pg)));
    await card(pg).waitFor({ state: "detached" });
    assert.doesNotMatch(await pg.evaluate(() => location.hash), /decl=/);
  });

  await check("each of the map card's highlights draws and lists what the atlas's edges give", 1300, async (pg) => {
    await open(pg, "?decl=Toy.Acceptance.thm_bound");
    await card(pg).waitFor();
    const i = thmBound;
    const reach = (start, next) => { const seen = new Set([start]), q = [start]; for (let k = 0; k < q.length; k++) for (const w of next(q[k])) if (!seen.has(w)) { seen.add(w); q.push(w); } seen.delete(start); return seen; };
    const want = {
      uses: new Set(usesOf(i)), users: new Set(usersOf(i)),
      depends: reach(i, usesOf), dependents: reach(i, usersOf),
    };
    assert.equal(want.depends.size, atlas.declarations.depends_on[i], "the fixture's closure");
    for (const [act, set] of Object.entries(want)) {
      const button = card(pg).locator(`[data-act=${act}]`);
      if (!set.size) { assert.ok(await button.isDisabled(), act); continue; }
      await button.click();
      assert.equal(await button.getAttribute("aria-pressed"), "true", act);
      const listed = await card(pg).locator(`[data-list=${act}] a`).evaluateAll((as) => as.map((a) => a.title));
      assert.deepEqual(new Set(listed), new Set([...set].map((j) => N[j])), act);
      const drawn = await scene(pg, (s) => s.state.highlight.nodes.slice());
      assert.deepEqual(new Set(drawn), set, act + " drawn");
      assert.match(await pg.evaluate(() => location.hash), new RegExp(`hl=${act}`));
      if (act === "uses") {
        const inStmt = await card(pg).locator("[data-list=uses] li:has(small)").evaluateAll((ls) => ls.map((l) => l.querySelector("a").title));
        const k0 = E.uses.offsets[i];
        assert.deepEqual(new Set(inStmt), new Set(usesOf(i).filter((_, k) => E.uses.statement[k0 + k]).map((j) => N[j])));
      }
    }
    // The shortest chain from a main result, for a declaration one reaches.
    const reached = N.findIndex((_, k) => atlas.declarations.steps[k] >= 2);
    await open(pg, `?decl=${encodeURIComponent(N[reached])}`);
    await card(pg).locator("[data-act=chain]").click();
    const chain = await card(pg).locator("[data-list=chain] a").evaluateAll((as) => as.map((a) => a.title));
    assert.equal(chain.length, atlas.declarations.steps[reached] + 1);
    assert.ok(atlas.main_results.declarations.includes(idx(chain[0])), "starts at a main result");
    assert.equal(chain.at(-1), N[reached]);
    for (let k = 1; k < chain.length; k++) assert.ok(usesOf(idx(chain[k - 1])).includes(idx(chain[k])), "each uses the next");
    // The longest chain beneath the star, from the options.
    await card(pg).locator("[data-act=chain]").click();
    await card(pg).getByRole("button", { name: "Close the card" }).click();
    await pg.getByLabel("Longest chain").check();
    assert.deepEqual(await scene(pg, (s) => s.state.highlight.nodes.slice()), atlas.chain);
    // The highlights name main results relative to which a declaration is unused.
    const unused = await pg.locator("[data-unused]").textContent();
    assert.equal(unused, `${atlas.counts.unused} declarations used by none of the 1 main result (the proofs of accepted claims)`);
    assert.doesNotMatch(await pg.locator(".map-view").textContent(), /\bdead\b/i);
  });

  await check("the map's three colourings each have a legend and a link", 1300, async (pg) => {
    await open(pg);
    const colours = () => scene(pg, (s) => Array.from(s.colors));
    const byCluster = await colours();
    const unreached = N.findIndex((_, k) => atlas.declarations.steps[k] == null);
    for (const [label, mode] of [["Steps", "steps"], ["Depth", "depth"], ["Cluster", "cluster"]]) {
      await pg.getByRole("button", { name: label, exact: true }).click();
      assert.equal(await pg.getByRole("button", { name: label, exact: true }).getAttribute("aria-pressed"), "true");
      assert.equal(await scene(pg, (s) => s.state.mode), mode);
      assert.equal(await pg.locator(`[data-ramp=${mode}]`).count(), mode === "cluster" ? 0 : 1, label);
      if (mode === "cluster") assert.doesNotMatch(await pg.evaluate(() => location.hash), /color=/);
      else assert.match(await pg.evaluate(() => location.hash), new RegExp(`color=${mode}`));
      const now = await colours();
      if (mode !== "cluster") assert.notDeepEqual(now, byCluster, label);
      if (mode === "steps") {
        const dim = await scene(pg, (s, k) => [s.T.dim, Array.from(s.colors.slice(4 * k, 4 * k + 3))], unreached);
        assert.deepEqual(dim[1], dim[0], "what no main result reaches is grey");
        assert.match(await pg.locator("[data-ramp=steps]").textContent(), /used by none of the main results/);
      }
    }
    assert.deepEqual(await colours(), byCluster);
    // Choosing a cluster brings it forward.
    await pg.locator(".clusters button").first().click();
    assert.equal(await scene(pg, (s) => s.state.focus), 0);
  });

  await check("a link to a declaration opens the map there, with its colouring and highlight", 1300, async (pg) => {
    await open(pg, "?decl=Toy.Acceptance.thm_bound&hl=uses&color=depth");
    await card(pg).waitFor();
    assert.equal(await card(pg).locator("h2").textContent(), "thm_bound");
    assert.equal(await card(pg).locator("[data-act=uses]").getAttribute("aria-pressed"), "true");
    assert.equal(await pg.getByRole("button", { name: "Depth", exact: true }).getAttribute("aria-pressed"), "true");
    // Following a name in the list is a step of the history; Back returns.
    const first = card(pg).locator("[data-list=uses] a").first();
    const target = await first.getAttribute("title");
    await first.click();
    await pg.waitForFunction((n) => document.querySelector(".map-card")?.dataset.decl === n, target);
    assert.match(await pg.evaluate(() => location.hash), new RegExp(`decl=${target.replace(/\./g, "\\.")}`));
    await pg.goBack();
    await pg.waitForFunction(() => document.querySelector(".map-card")?.dataset.decl === "Toy.Acceptance.thm_bound");
    // A name the map does not have opens it with no card.
    await open(pg, "?decl=No.Such.declaration");
    assert.equal(await card(pg).count(), 0);
  });

  await check("on a phone the map's options fold into a bar and the card is a bottom sheet", 390, async (pg) => {
    await open(pg);
    assert.equal(await pg.locator(".left .fold").first().isVisible(), false, "options folded");
    const more = pg.getByRole("button", { name: "Show the map's options" });
    await more.click();
    assert.equal(await more.getAttribute("aria-expanded"), "true");
    assert.ok(await pg.getByRole("button", { name: "Depth", exact: true }).isVisible());
    await more.click();
    await open(pg, "?decl=Toy.Acceptance.thm_bound");
    await card(pg).waitFor();
    await pg.waitForTimeout(900);
    const c = await card(pg).boundingBox(), vh = pg.viewportSize().height, m = await pg.locator(".map-canvas").boundingBox();
    assert.ok(c.y + c.height > vh - 20 && c.width > 340, `a sheet at the bottom: ${JSON.stringify(c)}`);
    assert.ok(c.height < 0.6 * m.height + 1, "it leaves the map room");
    const [, y] = await scene(pg, (s, n) => s.toScreen(s.A.find(n)), "Toy.Acceptance.thm_bound");
    assert.ok(m.y + y < c.y && m.y + y > (await pg.locator(".left").boundingBox()).y, "the declaration shows above the sheet");
    assert.ok(await pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "no sideways scroll");
  }, 800);

  await check("the map reads an audit published elsewhere, from its own directory", 1300, async (pg) => {
    const asked = [];
    pg.on("request", (r) => asked.push(r.url()));
    await pg.goto(`${origin}/toy/?audit=${encodeURIComponent(base)}#/r/${release}/map?decl=Toy.Acceptance.thm_bound`);
    await card(pg).waitFor();
    await pg.waitForFunction(() => document.querySelector(".map-card .statement"));
    assert.ok(asked.some((u) => u === `${base}data/atlas.json`));
    assert.ok(asked.some((u) => /\/toy\/assets\/atlasmap-[\w-]+\.js$/.test(u)), "the reader's own chunk");
  });

  // A one-file bundle opened from disk: the map's code comes from the page itself.
  const bundled = path.join(root, `${dir}-bundle.html`);
  const made = spawnSync(python, ["-c", "import sys; from pathlib import Path; from prooflens.bundle import bundle; bundle(Path(sys.argv[1]), Path(sys.argv[2]))",
    path.join(root, dir), bundled], { encoding: "utf8" });
  if (made.status !== 0) throw new Error("the engine could not bundle the map's site:\n" + made.stderr);
  await check("a one-file bundle opens the map with no request", 1300, async (pg) => {
    const asked = [];
    pg.on("request", (r) => { if (!/^(file|data|blob):/.test(r.url())) asked.push(r.url()); });
    await pg.goto(pathToFileURL(bundled).href + `#/r/${release}/map?decl=Toy.Acceptance.thm_bound`);
    await pg.waitForFunction(() => document.querySelector(".map-canvas")?.__scene, null, { timeout: 15000 });
    await pg.waitForFunction(() => document.querySelector(".map-card .statement"));
    assert.equal(await card(pg).locator("h2").textContent(), "thm_bound");
    assert.deepEqual(asked, []);
  });

  await check("a site without a map offers no Map view, and says why when the engine said so", 1300, async (pg) => {
    const plain = path.join(root, `${dir}-none`);
    fs.cpSync(path.join(root, dir), plain, { recursive: true });
    const index = JSON.parse(fs.readFileSync(path.join(plain, "data/index.json"), "utf8"));
    delete index.atlas;
    index.atlas_unavailable = "This audit does not publish its Lean, so it has no map.";
    fs.writeFileSync(path.join(plain, "data/index.json"), JSON.stringify(index));
    await pg.goto(`${origin}/${dir}-none/#/r/${release}/read/T`);
    await pg.waitForSelector(".top");
    assert.equal(await pg.getByRole("link", { name: "Map", exact: true }).count(), 0);
    await pg.goto(`${origin}/${dir}-none/#/r/${release}/map`);
    await pg.getByText(index.atlas_unavailable).waitFor();
  });
}
