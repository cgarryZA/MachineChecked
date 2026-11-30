// Browser tests of the Map tab, run by reader.test.mjs with its server and browser, on what
// `machinechecked build` writes of the map for a copy of the toy example that imports Lean and a
// synthetic neighbour, ToyBase (fixtures/toymap, made by fixtures/make_toymap.py): the reference
// map tool's page (`map/index.html`), its data, and the atlas document derived from it.
//
// The page loads its drawing library and its typefaces from other sites. The tests refuse those
// requests, so that they run offline: the page then says, in its own words, that its drawing
// library could not be loaded, after it has read its data. (A page framed from its text, in a
// bundle, makes those requests where they cannot be refused; with the network it draws the map
// and hides its status.) What the page draws is the reference's, byte for byte, and is checked
// there.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const FIXTURE = new URL("./fixtures/toymap/", import.meta.url);
const ELSEWHERE = /^https:\/\/(cdn\.jsdelivr\.net|fonts\.googleapis\.com|fonts\.gstatic\.com)\//;
const NO_LIBRARY = "The map library could not be loaded.";
const SANDBOX = "allow-scripts allow-popups allow-popups-to-escape-sandbox";

export async function mapTests({ check, origin, root, reader, python }) {
  const dir = "toymap";
  fs.cpSync(reader, path.join(root, dir), { recursive: true });
  for (const d of ["data", "map"]) fs.cpSync(new URL(d, FIXTURE), path.join(root, dir, d), { recursive: true });
  const index = JSON.parse(fs.readFileSync(path.join(root, dir, "data/index.json"), "utf8"));
  const atlas = JSON.parse(fs.readFileSync(path.join(root, dir, index.atlas), "utf8"));
  const text = JSON.parse(fs.readFileSync(path.join(root, dir, atlas.text), "utf8"));
  const pageBytes = fs.readFileSync(path.join(root, dir, "map/index.html"));
  const release = index.release;
  const N = atlas.declarations.name;
  const at = (name) => N.indexOf(name);
  const mapOf = (d, q = "") => `${origin}/${d}/#/r/${release}/map${q}`;
  const card = (pg) => pg.locator(".map-card");
  // A copy of the site in `name`, with `change` made to its index and `atlas` to its atlas.
  const variant = (name, { change = {}, atlasChange = null } = {}) => {
    fs.cpSync(path.join(root, dir), path.join(root, name), { recursive: true });
    fs.writeFileSync(path.join(root, name, "data/index.json"), JSON.stringify({ ...index, ...change }));
    if (atlasChange) fs.writeFileSync(path.join(root, name, index.atlas), JSON.stringify({ ...atlas, ...atlasChange }));
    return name;
  };
  // The page's requests to other sites are refused, and ToyBase's map is served from its own
  // address, as its site would serve it to any origin.
  const offline = async (pg) => {
    await pg.route(ELSEWHERE, (r) => r.abort());
    await pg.route("https://toybase.example/**", (r) => r.fulfill({
      path: new URL("./toybase/map/atlas-data.json", FIXTURE).pathname,
      contentType: "application/json", headers: { "access-control-allow-origin": "*" } }));
  };
  const framed = async (pg) => {
    const el = pg.locator("iframe[data-map-frame]");
    await el.waitFor();
    const f = await (await el.elementHandle()).contentFrame();
    await f.waitForFunction((t) => { const s = document.getElementById("status"); return s && (s.hidden || s.textContent === t); }, NO_LIBRARY, { timeout: 30000 });
    return f;
  };

  await check("the map's code, data and page are fetched only when the Map tab opens", 1300, async (pg) => {
    await offline(pg);
    const asked = [];
    pg.on("request", (r) => asked.push(r.url()));
    await pg.goto(`${origin}/${dir}/#/r/${release}/overview`);
    await pg.locator(".coverage").waitFor();
    await pg.waitForLoadState("networkidle");
    const mapFiles = (u) => /MapView-[\w-]+\.(js|css)$|\/data\/atlas(-text)?\.json$|\/map\//.test(u);
    assert.deepEqual(asked.filter(mapFiles), [], "the first load asks for nothing of the map");
    await pg.getByRole("link", { name: "Map", exact: true }).click();
    await framed(pg);
    assert.ok(asked.some((u) => /\/assets\/MapView-[\w-]+\.js$/.test(u)), "the view's chunk");
    assert.ok(asked.some((u) => u.endsWith("/data/atlas.json")), "the atlas document, checked before the page opens");
    assert.ok(asked.includes(`${origin}/${dir}/map/index.html`), "the reference's page");
    assert.ok(!asked.some((u) => u.endsWith("/data/atlas-text.json")), "no Lean text for the page: its data is inline");
    assert.ok(!asked.some((u) => u.endsWith("/map/atlas-data.json")), "nor its data file");
  });

  await check("the Map tab frames the build's page, byte for byte, in a sandbox without the reader's origin", 1300, async (pg) => {
    await offline(pg);
    const served = pg.waitForResponse((r) => r.url().endsWith("/map/index.html"));
    await pg.addInitScript(() => { try { localStorage.setItem("reader-secret", "kept here"); } catch { /* none */ } });
    await pg.goto(mapOf(dir));
    const f = await framed(pg);
    assert.ok((await (await served).body()).equals(pageBytes), "the page is the build's");
    const el = pg.locator("iframe[data-map-frame]");
    assert.equal(await el.getAttribute("sandbox"), SANDBOX);
    assert.equal(await el.getAttribute("src"), "map/index.html");
    assert.equal(await el.getAttribute("referrerpolicy"), "no-referrer");
    assert.equal(await el.getAttribute("title"), "The map of toy-paper");
    // Inside the frame: an opaque origin, which reaches neither the reader's page nor its storage.
    const inside = await f.evaluate(() => {
      const tries = (fn) => { try { fn(); return "reached"; } catch (e) { return e.name; } };
      return { origin: self.origin, parent: tries(() => parent.document.title), top: tries(() => top.location.href),
        storage: tries(() => localStorage.getItem("reader-secret")), cookie: tries(() => document.cookie) };
    });
    assert.deepEqual(inside, { origin: "null", parent: "SecurityError", top: "SecurityError", storage: "SecurityError", cookie: "SecurityError" });
    // The reader's own storage is as it was.
    assert.equal(await pg.evaluate(() => localStorage.getItem("reader-secret")), "kept here");
    // The page's PDF and image buttons are hidden in a frame of another origin; it opens on its own page.
    assert.deepEqual(await f.evaluate(() => [document.getElementById("pdf").hidden, document.getElementById("png").hidden]), [true, true]);
    const own = pg.locator("a[data-map-page]");
    assert.equal(await own.textContent(), "Open the map on its own page");
    assert.equal(await own.getAttribute("href"), "map/index.html");
    assert.equal(await own.getAttribute("rel"), "noopener noreferrer");
    assert.match((await pg.locator(".map-view .counts").textContent()).replace(/\s+/g, " "),
      new RegExp(`^${atlas.counts.declarations} declarations · ${atlas.counts.dependencies} dependencies$`));
    assert.equal((await pg.locator("[data-map-reference]").textContent()).replace(/\s+/g, " "),
      `Drawn by the reference map tool of ${atlas.reference.repository} at commit ${atlas.reference.commit.slice(0, 7)}`);
  });

  await check("the reader's address options reach the page: star, the libraries beside it, apart, its look, the presentation", 1300, async (pg) => {
    await offline(pg);
    await pg.goto(mapOf(dir, "?star&with=ToyBase@r-toybase-0001&view=apart&theme=light&present=bare"));
    const f = await framed(pg);
    const want = "map/index.html?star&with=ToyBase&view=apart&theme=light&present=bare";
    assert.equal(await pg.locator("iframe[data-map-frame]").getAttribute("src"), want);
    assert.equal(await pg.locator("a[data-map-page]").getAttribute("href"), want);
    assert.deepEqual(await f.evaluate(() => [document.documentElement.dataset.theme, document.body.className]), ["light", "present bare"]);
  });

  await check("a neighbour's map is fetched by the framed page from its own site, as an opaque origin", 1300, async (pg) => {
    await offline(pg);
    const asked = [];
    pg.on("request", (r) => { if (r.url().startsWith("https://toybase.example/")) asked.push([r.url(), r.headers().origin]); });
    await pg.goto(mapOf(dir, "?with=ToyBase"));
    await framed(pg);
    assert.deepEqual(asked, [["https://toybase.example/map/atlas-data.json", "null"]]);
  });

  await check("the table lists the atlas's declarations and opens a card with their Lean text", 1300, async (pg) => {
    await offline(pg);
    const asked = [];
    pg.on("request", (r) => asked.push(r.url()));
    await pg.goto(mapOf(dir));
    await framed(pg);
    await pg.getByRole("button", { name: "Show as a table" }).click();
    await pg.locator(".map-table tbody tr").first().waitFor();
    assert.equal(await pg.locator("iframe[data-map-frame]").count(), 0, "the table instead of the page");
    assert.match(pg.url(), /\/map\?as=table$/);
    const rows = await pg.locator(".map-table tbody tr").evaluateAll((rs) => rs.map((r) => r.dataset.decl));
    assert.deepEqual([...rows].sort(), [...N].sort(), "every declaration of the map, and none outside it");
    // Sorting by name.
    await pg.getByRole("button", { name: "Declaration", exact: true }).click();
    const sorted = await pg.locator(".map-table tbody tr").evaluateAll((rs) => rs.map((r) => r.dataset.decl));
    assert.deepEqual(sorted, [...N].sort());
    // A row's card: its statement from the atlas's text, and what it uses.
    const i = at("Toy.double_mono");
    await pg.locator(`.map-table tr[data-decl="Toy.double_mono"] th a`).click();
    await pg.waitForFunction(() => document.querySelector(".map-card .statement"));
    assert.equal(await card(pg).locator(".statement").textContent(), text.statement[i]);
    assert.match(pg.url(), /\/map\?decl=Toy\.double_mono&as=table$/);
    await card(pg).locator('[data-act="uses"]').click();
    assert.deepEqual(await card(pg).locator('[data-list="uses"] a').allTextContents(), ["double"]);
    assert.ok(asked.some((u) => u.endsWith("/data/atlas-text.json")), "the Lean text, for the card");
    // A link to the card opens it again.
    await pg.goto(mapOf(dir, "?decl=Toy.double&as=table"));
    await pg.waitForFunction(() => document.querySelector(".map-card")?.dataset.decl === "Toy.double");
    await pg.getByRole("button", { name: "Show the map" }).click();
    await framed(pg);
  });

  // The same map stored in parts, with the engine's own writer.
  const splitDir = variant(`${dir}-split`);
  {
    const made = spawnSync(python, ["-c", [
      "import json, sys; from pathlib import Path; from prooflens import atlas; from prooflens.util import write_json",
      "site = Path(sys.argv[1]); doc = json.loads((site / 'data/atlas.json').read_text()); text = json.loads((site / 'data/atlas-text.json').read_text())",
      "first, ti, parts = atlas.split(doc, text, 5)",
      "[write_json(site / p, part, indent=None) for p, part in parts.items()]",
      "write_json(site / 'data/atlas.json', first, indent=None); write_json(site / 'data/atlas-text.json', ti, indent=None)",
    ].join("\n"), path.join(root, splitDir)], { encoding: "utf8" });
    if (made.status !== 0) throw new Error("the engine could not split the map:\n" + made.stderr);
  }
  await check("a map in parts opens its page, and its table reads the parts", 1300, async (pg) => {
    await offline(pg);
    await pg.goto(mapOf(splitDir));
    await framed(pg);
    await pg.goto(mapOf(splitDir, "?decl=Toy.double_mono&as=table"));
    await pg.locator(".map-table tbody tr").first().waitFor();
    assert.equal(await pg.locator(".map-table tbody tr").count(), N.length);
    await pg.waitForFunction(() => document.querySelector(".map-card .statement"));
    assert.equal(await card(pg).locator(".statement").textContent(), text.statement[at("Toy.double_mono")]);
  });

  // An independent review in this browser (#819): the site with a review queue of two units.
  const reviewDir = variant(`${dir}-review`, { change: { review_queue: "data/review-queue.json" } });
  const reviewUnits = ["T:thm:bound", "T:thm:even-add"].map((id) => ({ id: `spec:${id}`, kind: "spec", name: id, state: "pending",
    reason: "Synthetic review", fingerprint: `fp-${id}`, claims: [{ id }], papers: ["T"], paper: "T", section: "2", reveals: { lean: [], author: [] }, author_review: [] }));
  fs.writeFileSync(path.join(root, reviewDir, "data/review-queue.json"), JSON.stringify({ authors: [], needs_statement: [], units: reviewUnits }));
  const REVIEWER = { kind: "human", name: "Reviewer", id: "human:Reviewer", sameFamily: "no" };
  const reviewWork = (done) => ({ reviewer: REVIEWER, drafts: Object.fromEntries(done.map((id) => [`spec:${id}`, { stage: "author", verdict: "agrees" }])),
    reports: [], skipped: [], exported: 0, exposure: [] });
  // (The script runs in the framed page too, which has no storage: there it does nothing.)
  const keepWork = (pg, work) => pg.addInitScript(([w]) => { if (window === top && !sessionStorage.getItem("kept")) { localStorage.setItem("prooflens-review:toy-paper", w); sessionStorage.setItem("kept", "1"); } }, [JSON.stringify(work)]);

  await check("in an independent review whose queue is not done the map is closed, and nothing of it is fetched", 1300, async (pg) => {
    await offline(pg);
    await keepWork(pg, reviewWork(["T:thm:bound"]));
    const asked = [];
    pg.on("request", (r) => asked.push(r.url()));
    await pg.goto(`${origin}/${reviewDir}/#/r/${release}/overview`);
    await pg.locator(".coverage").waitFor();
    assert.equal(await pg.getByRole("link", { name: "Map", exact: true }).count(), 0, "no Map tab");
    await pg.goto(mapOf(reviewDir, "?decl=Toy.double&as=table"));
    await pg.locator("[data-map-closed]").waitFor();
    assert.match(await pg.locator("[data-map-closed]").textContent(), /1 unit of its queue has no verdict yet\. The map shows every declaration's Lean statement/);
    await pg.waitForLoadState("networkidle");
    assert.deepEqual(asked.filter((u) => /MapView-[\w-]+\.(js|css)$|\/data\/atlas|\/map\/|toybase/.test(u)), [], "nothing of the map");
  });

  await check("once every unit has a verdict the map opens", 1300, async (pg) => {
    await offline(pg);
    await keepWork(pg, reviewWork(["T:thm:bound", "T:thm:even-add"]));
    await pg.goto(mapOf(reviewDir));
    await framed(pg);
    assert.equal(await pg.getByRole("link", { name: "Map", exact: true }).count(), 1);
  });

  for (const [what, change, atlasChange, said] of [
    ["release", {}, { release: "r-other" }, `This map was made for another release (r-other) than this audit (${release}), so it is not shown.`],
    ["commit", { project: { ...index.project, commit: "a".repeat(40) } }, { project: { ...atlas.project, commit: "b".repeat(40) } },
      "This map was made from another commit of the project (bbbbbbb) than this audit (aaaaaaa), so it is not shown."],
    ["repository", { project: { ...index.project, repository: "example/toy" } }, { project: { ...atlas.project, repository: "someone/else" } },
      "This map was made from another repository (someone/else) than this audit (example/toy), so it is not shown."],
  ]) {
    const name = variant(`${dir}-other-${what}`, { change, atlasChange });
    await check(`a map made from another ${what} than the audit's is refused before its page opens, and the reader says why`, 1300, async (pg) => {
      await offline(pg);
      const asked = [];
      pg.on("request", (r) => asked.push(r.url()));
      await pg.goto(mapOf(name));
      await pg.locator("[data-map-refused]").waitFor();
      assert.equal(await pg.locator("[data-map-refused]").textContent(), said);
      await pg.goto(mapOf(name, "?as=table"));
      await pg.locator("[data-map-refused]").waitFor();
      assert.equal(await pg.locator(".map-table, iframe").count(), 0);
      assert.deepEqual(asked.filter((u) => /\/map\/|atlas-text/.test(u)), [], "neither the page nor its text");
    });
  }

  await check("a map that names no commit, of a project outside Git, is shown", 1300, async (pg) => {
    assert.equal(atlas.project.commit, null);
    await offline(pg);
    await pg.goto(mapOf(dir));
    await framed(pg);
  });

  // A map published by a release before the reference tool: an atlas document without
  // `reference`, and no `map/` folder.
  {
    const name = variant(`${dir}-earlier`, { atlasChange: { reference: undefined } });
    fs.rmSync(path.join(root, name, "map"), { recursive: true });
    await check("a map made by a release before the reference tool frames nothing, says so, and opens as a table", 1300, async (pg) => {
      await offline(pg);
      const asked = [];
      pg.on("request", (r) => asked.push(r.url()));
      await pg.goto(mapOf(name));
      await pg.locator("[data-map-earlier]").waitFor();
      assert.match(await pg.locator("[data-map-earlier]").textContent(),
        /^This map was made by an earlier release of MachineChecked,\s+which published no map page with it\. Show as a table to see its declarations\.$/);
      assert.equal(await pg.locator("iframe").count(), 0, "no frame");
      assert.equal(await pg.locator("a[data-map-page], [data-map-reference]").count(), 0, "no page to open, no reference named");
      assert.deepEqual(asked.filter((u) => /\/map\//.test(u)), [], "nothing of map/ is asked for");
      await pg.getByRole("button", { name: "Show as a table" }).click();
      await pg.locator(".map-table tbody tr").first().waitFor();
      assert.equal(await pg.locator(".map-table tbody tr").count(), N.length);
    });
  }

  // The toy example as it ships: at the pinned commit the reference's probe needs a project that
  // imports Lean, which the toy does not, so its build writes no map and says why
  // (fixtures/toymap/shipped.json, from make_toymap.py).
  const shipped = JSON.parse(fs.readFileSync(new URL("shipped.json", FIXTURE), "utf8"));
  {
    fs.cpSync(path.join(root, "toy"), path.join(root, "toy-shipped"), { recursive: true });
    const ix = JSON.parse(fs.readFileSync(path.join(root, "toy-shipped/data/index.json"), "utf8"));
    delete ix.atlas;
    fs.writeFileSync(path.join(root, "toy-shipped/data/index.json"), JSON.stringify({ ...ix, ...shipped }));
  }
  await check("the toy example as it ships has no Map tab, and its map page says why, in the build's words", 1300, async (pg) => {
    assert.match(shipped.atlas_unavailable, /^The map was not made: the reference map tool's Lean probe/);
    const ix = JSON.parse(fs.readFileSync(path.join(root, "toy-shipped/data/index.json"), "utf8"));
    await pg.goto(`${origin}/toy-shipped/#/r/${ix.release}/overview`);
    await pg.locator(".coverage").waitFor();
    assert.equal(await pg.getByRole("link", { name: "Map", exact: true }).count(), 0);
    await pg.goto(`${origin}/toy-shipped/#/r/${ix.release}/map`);
    await pg.getByText(shipped.atlas_unavailable, { exact: true }).waitFor();
  });

  // A one-file bundle opened from disk: the page is carried as text and framed from it.
  const bundled = path.join(root, `${dir}-bundle.html`);
  const made = spawnSync(python, ["-c", "import sys; from pathlib import Path; from prooflens.bundle import bundle; bundle(Path(sys.argv[1]), Path(sys.argv[2]))",
    path.join(root, dir), bundled], { encoding: "utf8" });
  if (made.status !== 0) throw new Error("the engine could not bundle the map's site:\n" + made.stderr);
  await check("a one-file bundle frames the map from its own text, in the same sandbox, asking only for the page's library", 1300, async (pg) => {
    await offline(pg);
    const asked = [];
    pg.on("request", (r) => { if (!/^(file|data|blob|about):/.test(r.url())) asked.push(r.url()); });
    await pg.goto(pathToFileURL(bundled).href + `#/r/${release}/map`);
    const f = await framed(pg);
    const el = pg.locator("iframe[data-map-frame]");
    assert.equal(await el.getAttribute("sandbox"), SANDBOX);
    assert.equal(await el.getAttribute("srcdoc"), pageBytes.toString("utf8"));
    assert.equal(await pg.locator("a[data-map-page]").count(), 0, "no page of its own to open");
    assert.deepEqual(await f.evaluate(() => { try { parent.document.title; return "reached"; } catch (e) { return e.name; } }), "SecurityError");
    assert.deepEqual(asked.filter((u) => !ELSEWHERE.test(u)), [], "nothing but the page's library and typefaces");
    // Its table, from the bundle's data.
    await pg.getByRole("button", { name: "Show as a table" }).click();
    await pg.locator(".map-table tbody tr").first().waitFor();
    assert.equal(await pg.locator(".map-table tbody tr").count(), N.length);
  });
}
