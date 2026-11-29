// Browser tests of the Map view, on a synthetic atlas of the toy example
// (fixtures/make_atlas.mjs), run by reader.test.mjs with its server and browser. `site` is the
// toy's site with the atlas written into it, served at `${origin}/${dir}/`.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import zlib from "node:zlib";
import { pathToFileURL } from "node:url";
import { exposureOf } from "../src/lib/review.js";
import { writeAtlas } from "./fixtures/make_atlas.mjs";

export async function mapTests({ check, origin, root, dir, atlas, text, release, python, frames, claims: TOYCLAIMS, browserPath }) {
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
  // Opens one of the panels under the map's tools (it stays open if it is).
  const panel = async (pg, name) => {
    const b = pg.getByRole("button", { name, exact: true });
    if ((await b.getAttribute("aria-expanded")) !== "true") await b.click();
  };
  const findBox = async (pg) => { await panel(pg, "Find a declaration"); return pg.getByRole("combobox", { name: "Find a declaration on the map" }); };
  // A place on the map with no point under it and no panel over it.
  const emptySpot = async (pg) => {
    const m = await pg.locator(".map-canvas").boundingBox();
    const panels = await pg.locator(".col .title, .col .pop, .col .card, .map-card").evaluateAll((es) => es.map((e) => e.getBoundingClientRect().toJSON()));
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
    const mapFiles = (u) => /MapView-[\w-]+\.(js|css)$|\/data\/atlas(-text)?\.json$/.test(u);
    assert.ok(!asked.some(mapFiles), "the first load asks for no map: " + asked.filter(mapFiles));
    await pg.getByRole("link", { name: "Map", exact: true }).click();
    await pg.waitForFunction(() => document.querySelector(".map-canvas")?.__scene);
    assert.ok(asked.some((u) => /\/assets\/MapView-[\w-]+\.js$/.test(u)), "the map's chunk");
    assert.ok(asked.some((u) => /\/assets\/MapView-[\w-]+\.css$/.test(u)), "the map's styles");
    assert.ok(asked.some((u) => u.endsWith("/data/atlas.json")), "the atlas");
    assert.ok(!asked.some((u) => u.endsWith("/data/atlas-text.json")), "no Lean text before a card opens");
    await clickPoint(pg, "Toy.Acceptance.thm_bound");
    await card(pg).waitFor();
    await pg.waitForFunction(() => document.querySelector(".map-card .statement"));
    assert.ok(asked.some((u) => u.endsWith("/data/atlas-text.json")), "the Lean text once a card opens");
    assert.deepEqual(asked.filter((u) => !u.startsWith(base)), [], "nothing outside the site");
    assert.match(await pg.locator(".counts").textContent(), new RegExp(`${atlas.counts.declarations} declarations · ${atlas.counts.dependencies} dependencies`));
  });

  await check("map search lists the most used first and flies to the declaration chosen", 1300, async (pg) => {
    await open(pg);
    const box = await findBox(pg);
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
    await open(pg, `?decl=${encodeURIComponent(N[marked])}`);
    await pg.waitForFunction((n) => document.querySelector(".map-card")?.dataset.decl === n && document.querySelector(".map-card .doc"), N[marked]);
    // Its marks are drawn, and the rest is its text: the tags are shown, not read.
    assert.equal(await card(pg).locator(".doc").textContent(), text.doc[marked].replace(/\*\*|\*|`/g, ""));
    assert.equal(await card(pg).locator(".doc img, .doc b").count(), 0);
    assert.deepEqual(await card(pg).locator(".doc strong, .doc em, .doc code").evaluateAll((es) => es.map((e) => [e.tagName, e.textContent])),
      [["STRONG", "strong"], ["EM", "emphasis"], ["CODE", "code"]]);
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
    await panel(pg, "Colours and layers");
    await pg.getByLabel("Longest chain").check();
    assert.deepEqual(await scene(pg, (s) => s.state.highlight.nodes.slice()), atlas.chain);
    // The highlights name main results relative to which a declaration is unused.
    await panel(pg, "Clusters");
    const unused = await pg.locator("[data-unused]").textContent();
    assert.equal(unused, `${atlas.counts.unused} declarations used by none of the 1 main result (the proofs of accepted claims)`);
    assert.doesNotMatch(await pg.locator(".map-view").textContent(), /\bdead\b/i);
    // Beside the clusters: what an edge is and is not, with the guide; every count of use by the
    // main results names them.
    const note = pg.locator(".legend [data-map-note]");
    assert.equal((await note.textContent()).replace(/\s+/g, " ").trim(), "A dependency means Lean's term for one declaration mentions the other. It does not show that a declaration states what the paper states: that takes a reviewer. What the map shows ↗");
    assert.match(await note.getByRole("link").getAttribute("href"), /docs\/GETTING_STARTED\.md#see-the-formalisation-as-a-map$/);
    const mains = "the 1 main result (the proofs of accepted claims)";
    assert.match(await pg.locator("[data-cluster-note]").textContent(), new RegExp(`how many of them ${mains.replace(/[()]/g, "\\$&")} uses`));
    for (const row of await pg.locator(".clusters em").allTextContents()) assert.ok(row.includes(` used by ${mains}`), row);
    await panel(pg, "Colours and layers");
    await pg.getByRole("button", { name: "Steps", exact: true }).click();
    assert.ok((await pg.locator("[data-ramp=steps]").textContent()).includes(`used by none of ${mains}`));
  });

  await check("the map's three colourings each have a legend and a link", 1300, async (pg) => {
    await open(pg);
    const colours = () => scene(pg, (s) => Array.from(s.colors));
    const byCluster = await colours();
    const unreached = N.findIndex((_, k) => atlas.declarations.steps[k] == null);
    await panel(pg, "Colours and layers");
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
        assert.match(await pg.locator("[data-ramp=steps]").textContent(), /used by none of the 1 main result \(the proofs of accepted claims\)/);
      }
    }
    assert.deepEqual(await colours(), byCluster);
    // A small cluster's label does not hide its points.
    await frames(pg, 2);
    const hidden = await scene(pg, (s) => s.A.clusters.flatMap((c, k) => {
      const b = s.clusterBoxes[k];
      if (!b || c.size > 24) return [];
      return s.A.name.filter((_, i) => { if (s.A.cluster[i] !== k) return false; const [x, y] = s.toScreen(i); return x > b.l && x < b.r && y > b.t && y < b.b; });
    }));
    assert.deepEqual(hidden, []);
    // Labels are type over the map, each a text node.
    assert.ok(await pg.locator(".map-labels .l-cluster").count() > 0);
    assert.equal(await pg.locator(".map-labels span *").count(), 0);
    // Choosing a cluster brings it forward.
    await panel(pg, "Clusters");
    await pg.locator(".clusters button").first().click();
    assert.equal(await scene(pg, (s) => s.state.focus), 0);
  });

  await check("a link to a declaration opens the map there, with its colouring and highlight", 1300, async (pg) => {
    await open(pg, "?decl=Toy.Acceptance.thm_bound&hl=uses&color=depth");
    await card(pg).waitFor();
    assert.equal(await card(pg).locator("h2").textContent(), "thm_bound");
    assert.equal(await card(pg).locator("[data-act=uses]").getAttribute("aria-pressed"), "true");
    await panel(pg, "Colours and layers");
    assert.equal(await pg.getByRole("button", { name: "Depth", exact: true }).getAttribute("aria-pressed"), "true");
    // Following a name in the list is a step of the history; Back returns.
    const first = card(pg).locator("[data-list=uses] a").first();
    const target = await first.getAttribute("title");
    await first.click();
    await pg.waitForFunction((n) => document.querySelector(".map-card")?.dataset.decl === n, target);
    assert.match(await pg.evaluate(() => location.hash), new RegExp(`decl=${target.replace(/\./g, "\\.")}`));
    // The link is pinned to the release, like the reader's other links.
    assert.ok((await pg.evaluate(() => location.hash)).startsWith(`#/r/${release}/map?`));
    await pg.goBack();
    await pg.waitForFunction(() => document.querySelector(".map-card")?.dataset.decl === "Toy.Acceptance.thm_bound");
    // A name the map does not have opens it with no card.
    await open(pg, "?decl=No.Such.declaration");
    assert.equal(await card(pg).count(), 0);
  });

  // Records where the map is between its arrangements at every frame until it rests.
  const recordMove = (pg) => pg.evaluate(() => new Promise((done) => {
    const s = document.querySelector(".map-canvas").__scene, out = [], t0 = performance.now();
    const step = () => {
      out.push({ t: performance.now() - t0, mix: s.mixT, web: s.webShown });
      if (performance.now() - t0 > 4000 || (out.length > 3 && !s.anim)) done(out); else requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }));

  await check("E moves the map between its two arrangements, each cluster as one piece", 1300, async (pg) => {
    await open(pg);
    const tool = pg.getByRole("button", { name: "Spread the clusters apart" });
    assert.equal(await tool.getAttribute("aria-pressed"), "false");
    assert.equal(await scene(pg, (s) => s.mixT), 0);
    const rec = recordMove(pg);
    await pg.keyboard.press("e");
    // A frame in the middle: every declaration is the same share of the way, so each cluster
    // has moved as one piece.
    await pg.waitForFunction(() => { const m = document.querySelector(".map-canvas").__scene.mixT; return m > 0.3 && m < 0.7; });
    const mid = await scene(pg, (s) => {
      const [a, b] = s.A.at, m = s.mixT;
      let worst = 0;
      for (let i = 0; i < s.A.n; i++) worst = Math.max(worst, Math.abs(s.X[i] - (a.x[i] + (b.x[i] - a.x[i]) * m)), Math.abs(s.Y[i] - (a.y[i] + (b.y[i] - a.y[i]) * m)));
      return { m, worst };
    });
    assert.ok(mid.worst < 1e-3, JSON.stringify(mid));
    const frames = await rec;
    // Its start, its middle and its end, on one clock of about 1.3 seconds.
    assert.ok(frames[0].mix < 0.1, "starts together: " + frames[0].mix);
    assert.ok(frames.some((f) => f.mix > 0.2 && f.mix < 0.8), "passes through the middle");
    assert.ok(frames.every((f, k) => !k || f.mix >= frames[k - 1].mix), "moves one way: " + frames.map((f) => f.mix.toFixed(3)).join(" "));
    assert.ok(frames.some((f) => f.web === 0), "the threads between clusters fade out on the way");
    const end = frames[frames.length - 1];
    assert.equal(end.mix, 1);
    assert.equal(end.web, 1);
    assert.ok(end.t > 1000 && end.t < 2500, "takes about 1.3 s: " + end.t);
    // Apart, every declaration is where the atlas document puts it.
    const [x, y] = await scene(pg, (s, k) => [s.X[k], s.Y[k]], thmBound);
    assert.ok(Math.abs(x - atlas.declarations.apart_x[thmBound]) < 1e-4 && Math.abs(y - atlas.declarations.apart_y[thmBound]) < 1e-4);
    assert.equal(await scene(pg, (s, k) => s.pick(...s.toScreen(k)), thmBound), thmBound);
    const back = pg.getByRole("button", { name: "Bring the clusters together" });
    assert.equal(await back.getAttribute("aria-pressed"), "true");
    assert.match(await pg.evaluate(() => location.hash), /[?&]view=apart/);
    await back.click();
    await pg.waitForFunction(() => { const s = document.querySelector(".map-canvas").__scene; return s.mixT === 0 && !s.anim; });
    assert.doesNotMatch(await pg.evaluate(() => location.hash), /view=apart/);
  });

  // The PDF the page writes, read back with pdf.js (the reader's own PDF renderer).
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const fmtN = (v) => Number(v).toLocaleString("en-US");
  for (const look of ["dark", "light"]) for (const view of ["together", "apart"]) {
    await check(`the map saves itself as a one-page PDF, ${look}, ${view}`, 1300, async (pg) => {
      await open(pg, `?theme=${look}${view === "apart" ? "&view=apart" : ""}&decl=Toy.Acceptance.thm_bound&hl=uses`);
      await card(pg).waitFor();
      const [dl] = await Promise.all([pg.waitForEvent("download"), pg.getByRole("button", { name: "Save the map as a PDF" }).click()]);
      const slug = atlas.project.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
      assert.equal(dl.suggestedFilename(), `${slug}-atlas${view === "apart" ? "-apart" : ""}${look === "light" ? "-light" : ""}.pdf`);
      const bytes = fs.readFileSync(await dl.path());
      assert.equal(bytes.toString("latin1", 0, 8), "%PDF-1.4");
      assert.match(bytes.toString("latin1"), /\/Filter \/FlateDecode/, "one compressed content stream");
      const doc = await pdfjs.getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, verbosity: 0 }).promise;
      assert.equal(doc.numPages, 1);
      const page = await doc.getPage(1);
      // The page is the map of that arrangement at 8 points to a unit, with room for the caption.
      const D = atlas.declarations, xs = view === "apart" ? D.apart_x : D.x, ys = view === "apart" ? D.apart_y : D.y;
      const w = Math.ceil((Math.max(...xs) - Math.min(...xs)) * 8 + 120), h = Math.ceil((Math.max(...ys) - Math.min(...ys)) * 8 + 164);
      // (Wider when the caption is wider than the map.)
      assert.ok(page.view[2] >= w - 1 && Math.abs(page.view[3] - h) <= 1, `${page.view} against ${w} × ${h}`);
      const items = (await page.getTextContent()).items;
      for (const t of items) assert.ok(t.transform[4] >= 0 && t.transform[4] + t.width <= page.view[2] + 0.5, `on the page: ${t.str}`);
      // Spaced capitals come back a letter at a time: the text is compared without its spaces.
      const words = (await page.getTextContent()).items.map((t) => t.str).join("").replace(/\s+/g, "");
      assert.ok(words.includes(atlas.project.name.replace(/\s+/g, "")), words);
      assert.ok(words.includes(`${fmtN(atlas.counts.declarations)}DECLARATIONS·${fmtN(atlas.counts.dependencies)}DEPENDENCIES`), words);
      const { info } = await doc.getMetadata();
      assert.equal(info.Custom?.MachineCheckedRelease, release);
      if (atlas.project.commit) assert.equal(info.Custom?.MachineCheckedCommit, atlas.project.commit);
      // In the dark look the light of the main results' glow adds up (Screen); on paper it does not.
      const at = bytes.indexOf("stream\n") + 7, length = +/\/Length (\d+)/.exec(bytes.toString("latin1"))[1];
      const raw = zlib.inflateSync(bytes.subarray(at, at + length)).toString("latin1");
      assert.equal(/\/BM \/Screen/.test(bytes.toString("latin1")), look === "dark");
      assert.match(raw, /\/Bg sh/, "the ground is a radial shading");
      await doc.destroy();
    });
  }

  await check("the PDF and the image are not offered where the map is shown inside another page", 1300, async (pg) => {
    await pg.setContent(`<iframe src="${mapHref()}" style="width:1200px;height:800px"></iframe>`);
    const f = pg.frames().find((x) => x !== pg.mainFrame());
    await f.waitForFunction(() => document.querySelector(".map-canvas")?.__scene);
    assert.equal(await f.locator(".pdf-btn, .png-btn").count(), 0);
    await open(pg);
    assert.equal(await pg.locator(".pdf-btn").count(), 1);
    assert.equal(await pg.locator(".png-btn").count(), 1);
  });

  // The image the page paints (lib/map/mappng.js), from the same description as the PDF.
  const pngText = (b) => {
    const out = {};
    for (let at = 8; at < b.length;) {
      const n = b.readUInt32BE(at), kind = b.toString("latin1", at + 4, at + 8);
      if (kind === "tEXt") { const [k, v] = b.toString("latin1", at + 8, at + 8 + n).split("\0"); out[k] = v; }
      at += 12 + n;
    }
    return out;
  };
  const caption = `${atlas.project.name.replace(/\s+/g, "")}`;
  for (const look of ["dark", "light"]) for (const view of ["together", "apart"]) {
    await check(`the map saves itself as an image with its caption, ${look}, ${view}`, 1300, async (pg) => {
      await open(pg, `?theme=${look}${view === "apart" ? "&view=apart" : ""}`);
      const [dl] = await Promise.all([pg.waitForEvent("download"), pg.getByRole("button", { name: "Save the map as an image" }).click()]);
      const slug = atlas.project.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
      assert.equal(dl.suggestedFilename(), `${slug}-atlas${view === "apart" ? "-apart" : ""}${look === "light" ? "-light" : ""}.png`);
      const bytes = fs.readFileSync(await dl.path());
      assert.equal(bytes.toString("latin1", 1, 4), "PNG");
      const [w, h] = [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
      const made = await pg.evaluate(() => { const p = document.querySelector(".map-canvas").__picture; return { kind: p.kind, W: p.picture.W, H: p.picture.H, width: p.width, height: p.height, texts: p.picture.texts.map((t) => t.s) }; });
      assert.equal(made.kind, "png");
      // Three pixels to a point, or as many as keep it under nine million pixels.
      const f = Math.min(3, Math.sqrt(9e6 / (made.W * made.H)));
      assert.deepEqual([w, h], [Math.round(made.W * f), Math.round(made.H * f)]);
      assert.ok(w * h <= 9e6 + 2 * (w + h), `${w} × ${h}`);
      // The caption: in the description, and in the image's text with the release and commit.
      assert.ok(made.texts.includes(atlas.project.name));
      const counts = `${atlas.counts.declarations.toLocaleString("en-US")} DECLARATIONS · ${atlas.counts.dependencies.toLocaleString("en-US")} DEPENDENCIES`;
      assert.ok(made.texts.some((t) => t.startsWith(counts)), made.texts.join(" | "));
      const text = pngText(bytes);
      assert.equal(text["machinechecked:release"], release);
      assert.equal(text["machinechecked:commit"], atlas.project.commit);
      assert.ok(text.Description.startsWith(`${atlas.counts.declarations} declarations · ${atlas.counts.dependencies} dependencies`), text.Description);
      // Not blank: the opened image has its ground and many other colours, light on dark or
      // dark on light as the look is.
      const seen = await pg.evaluate(async (b64) => {
        const img = new Image(); img.src = "data:image/png;base64," + b64; await img.decode();
        const c = document.createElement("canvas"); c.width = img.width; c.height = img.height;
        const x = c.getContext("2d"); x.drawImage(img, 0, 0);
        const d = x.getImageData(0, 0, c.width, c.height).data, colours = new Set();
        let lo = 255, hi = 0;
        for (let k = 0; k < d.length; k += 16) { const l = 0.2126 * d[k] + 0.7152 * d[k + 1] + 0.0722 * d[k + 2]; lo = Math.min(lo, l); hi = Math.max(hi, l); colours.add((d[k] << 16) | (d[k + 1] << 8) | d[k + 2]); }
        const corner = 0.2126 * d[0] + 0.7152 * d[1] + 0.0722 * d[2];
        return { w: img.width, h: img.height, colours: colours.size, lo, hi, corner };
      }, bytes.toString("base64"));
      assert.deepEqual([seen.w, seen.h], [w, h]);
      assert.ok(seen.colours > 200, `colours: ${seen.colours}`);
      assert.ok(seen.hi - seen.lo > 120, `contrast: ${seen.lo}–${seen.hi}`);
      assert.ok(look === "dark" ? seen.corner < 40 : seen.corner > 200, `ground: ${seen.corner}`);
    });
  }

  await check("the PDF and the image are written from one description: the same counts, the same labels in the same places", 1300, async (pg) => {
    await open(pg, "?decl=Toy.Acceptance.thm_bound&hl=uses");
    await card(pg).waitFor();
    const save = async (name) => {
      const [dl] = await Promise.all([pg.waitForEvent("download"), pg.getByRole("button", { name }).click()]);
      return { bytes: fs.readFileSync(await dl.path()), made: await pg.evaluate(() => document.querySelector(".map-canvas").__picture.picture) };
    };
    const pdf = await save("Save the map as a PDF"), png = await save("Save the map as an image");
    const place = (P) => ({ W: P.W, H: P.H, texts: P.texts.map((t) => [t.s, Math.round(t.x * 100), Math.round(t.y * 100), t.face, t.size]) });
    assert.deepEqual(place(png.made), place(pdf.made), "one description");
    // The PDF says what the description says, where it says it.
    const doc = await pdfjs.getDocument({ data: new Uint8Array(pdf.bytes), isEvalSupported: false, verbosity: 0 }).promise;
    const items = (await (await doc.getPage(1)).getTextContent()).items.filter((t) => t.str.trim());
    const H = pdf.made.H, at = new Map();
    for (const t of items) { const k = `${Math.round(t.transform[4])}|${Math.round(H - t.transform[5])}`; at.set(k, (at.get(k) || "") + t.str); }
    for (const t of pdf.made.texts) {
      const k = `${Math.round(t.x)}|${Math.round(t.y + 0.34 * t.size)}`;
      assert.ok(at.has(k), `${t.s} at ${k}`);
      // (A label is written twice: its edge of the ground's colour, then itself.)
      const one = t.s.replace(/\s+/g, "").replace(/[^\x20-\xff]/g, "");
      assert.equal(at.get(k).replace(/\s+/g, "").replace(/\?/g, ""), t.edge ? one + one : one, t.s);
    }
    // And the image names the same counts.
    const said = pngText(png.bytes).Description;
    assert.ok(pdf.made.texts.some((t) => t.s === said.toUpperCase()), said);
    await doc.destroy();
  });

  await check("?view=apart opens the map apart, and a chosen declaration stays in the middle as it moves", 1300, async (pg) => {
    await open(pg, "?view=apart");
    assert.equal(await scene(pg, (s) => s.mixT), 1);
    await open(pg, "?decl=Toy.Acceptance.thm_bound&view=apart");
    await card(pg).waitFor();
    const rest = () => pg.waitForFunction(() => !document.querySelector(".map-canvas").__scene.anim);
    await rest();
    const before = await scene(pg, (s, k) => [s.toScreen(k), s.view.scale / s.base], thmBound);
    await pg.keyboard.press("e");
    await pg.waitForFunction(() => document.querySelector(".map-canvas").__scene.mixT === 0);
    await rest();
    const after = await scene(pg, (s, k) => [s.toScreen(k), s.view.scale / s.base], thmBound);
    assert.ok(Math.hypot(after[0][0] - before[0][0], after[0][1] - before[0][1]) < 2, JSON.stringify([before, after]));
    assert.ok(Math.abs(after[1] - before[1]) < 1e-6, "at the closeness it had");
    assert.equal(await card(pg).getAttribute("data-decl"), "Toy.Acceptance.thm_bound");
  });

  await check("while the map is open the reader's header takes its look, and leaving gives the theme back", 1300, async (pg) => {
    const ink = () => pg.locator(".shell-top").evaluate((e) => getComputedStyle(e).color);
    const ground = () => pg.locator(".top").evaluate((e) => getComputedStyle(e).backgroundColor);
    await pg.goto(`${base}#/r/${release}/read/T/${encodeURIComponent("T:thm:bound")}`);
    await pg.waitForSelector(".claim-view h1");
    const own = [await ink(), await ground()];
    await pg.getByRole("link", { name: "Map", exact: true }).click();
    await pg.waitForFunction(() => document.querySelector(".map-canvas")?.__scene);
    assert.deepEqual([await ink(), await ground()], ["rgb(233, 238, 247)", "rgb(17, 27, 47)"], "the night sky's");
    await pg.getByRole("button", { name: "Draw the map light, on paper" }).click();
    assert.deepEqual([await ink(), await ground()], ["rgb(20, 26, 39)", "rgb(255, 255, 255)"], "the paper's");
    await pg.getByRole("button", { name: "Draw the map dark, as a night sky" }).click();
    await pg.goBack();
    await pg.waitForSelector(".claim-view h1");
    assert.deepEqual([await ink(), await ground()], own);
  });

  await check("a label on the map is whole, and none lies under the title and its tools", 1300, async (pg) => {
    await open(pg);
    await pg.locator(".map-canvas").focus();
    for (let k = 0; k < 5; k++) await pg.keyboard.press("+");
    let seen = 0;
    for (const key of ["ArrowRight", "ArrowDown", "ArrowRight", "ArrowDown", "ArrowRight", "ArrowDown"]) {
      await pg.keyboard.press(key);
      await frames(pg, 30);
      const got = await pg.evaluate(() => {
        const box = (e) => e.getBoundingClientRect();
        const m = box(document.querySelector(".map-view")), t = box(document.querySelector(".col .title"));
        return [...document.querySelectorAll(".map-labels span")].filter((e) => e.textContent).map((e) => {
          const b = box(e);
          return { text: e.textContent, whole: b.left >= m.left && b.right <= m.right && b.top >= m.top && b.bottom <= m.bottom,
                   under: b.left < t.right && b.right > t.left && b.top < t.bottom && b.bottom > t.top };
        });
      });
      seen += got.length;
      for (const l of got) assert.ok(l.whole && !l.under, `${key}: ${JSON.stringify(l)}`);
    }
    assert.ok(seen > 0, "labels were shown");
  });

  await check("on a phone the map's tools open their panels on request and the card is a bottom sheet", 390, async (pg) => {
    await open(pg);
    assert.equal(await pg.locator(".col .pop").count(), 0, "no panel until asked for");
    const colours = pg.getByRole("button", { name: "Colours and layers", exact: true });
    await colours.click();
    assert.equal(await colours.getAttribute("aria-expanded"), "true");
    assert.ok(await pg.getByRole("button", { name: "Depth", exact: true }).isVisible());
    const p = await pg.locator(".col .pop").boundingBox();
    assert.ok(p.x >= 0 && p.x + p.width <= 390, "the panel fits the screen");
    await pg.keyboard.press("Escape");
    await pg.locator(".col .pop").waitFor({ state: "detached" });
    await open(pg, "?decl=Toy.Acceptance.thm_bound");
    await card(pg).waitFor();
    await pg.waitForTimeout(900);
    const c = await card(pg).boundingBox(), vh = pg.viewportSize().height, m = await pg.locator(".map-canvas").boundingBox();
    assert.ok(c.y + c.height > vh - 20 && c.width > 340, `a sheet at the bottom: ${JSON.stringify(c)}`);
    assert.ok(c.height < 0.6 * m.height + 1, "it leaves the map room");
    const [, y] = await scene(pg, (s, n) => s.toScreen(s.A.find(n)), "Toy.Acceptance.thm_bound");
    assert.ok(m.y + y < c.y && m.y + y > (await pg.locator(".left").boundingBox()).y, "the declaration shows above the sheet");
    assert.ok(await pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "no sideways scroll");
    // Every cluster label drawn is whole on the narrow screen.
    const boxes = await scene(pg, (s) => [s.w, s.clusterBoxes.filter(Boolean)]);
    for (const b of boxes[1]) assert.ok(b.l >= 0 && b.r <= boxes[0], `a cluster label inside the map: ${JSON.stringify(b)}`);
  }, 800);

  await check("the map reads an audit published elsewhere, from its own directory", 1300, async (pg) => {
    const asked = [];
    pg.on("request", (r) => asked.push(r.url()));
    await pg.goto(`${origin}/toy/?audit=${encodeURIComponent(base)}#/r/${release}/map?decl=Toy.Acceptance.thm_bound`);
    await card(pg).waitFor();
    await pg.waitForFunction(() => document.querySelector(".map-card .statement"));
    assert.ok(asked.some((u) => u === `${base}data/atlas.json`));
    assert.ok(asked.some((u) => /\/toy\/assets\/MapView-[\w-]+\.js$/.test(u)), "the reader's own chunk");
  });

  // The join to the audit (#818).
  const named = new Map();
  for (const c of atlas.claims) for (const [i] of c.declarations) named.set(i, [...(named.get(i) || []), c.id]);
  const chipOf = async (loc) => ({ code: await loc.getAttribute("data-status"), words: (await loc.textContent()).trim() });

  await check("a status on the map is exactly the one the claim's page shows", 1300, async (pg) => {
    for (const c of atlas.claims) {
      const i = c.declarations[0][0];
      await open(pg, `?decl=${encodeURIComponent(N[i])}`);
      await card(pg).waitFor();
      const onMap = await chipOf(card(pg).locator(`li[data-claim="${c.id}"] [data-status]`));
      // The claim's page: the status code its header carries, and the chip of its audit details.
      await pg.goto(`${base}#/r/${release}/claim/${encodeURIComponent(c.id)}`);
      const head = pg.locator(".passport .chipbtn [data-status]").first();
      await head.waitFor();
      assert.equal(onMap.code, await head.getAttribute("data-status"), c.id);
      await head.click();
      const chip = pg.locator(".passport .details .chip[data-status]").first();
      await chip.waitFor();
      assert.deepEqual(onMap, await chipOf(chip), c.id);
    }
  });

  await check("the claim colouring draws a claim's status, two claims' declarations as such, and support as used by", 1300, async (pg) => {
    await open(pg, "?color=claim&decl=Toy.triangle");
    await card(pg).waitFor();
    // Named by two claims, it shows both, with their statuses.
    const ids = await card(pg).locator("li[data-claim]").evaluateAll((ls) => ls.map((l) => l.dataset.claim));
    assert.deepEqual(new Set(ids), new Set(named.get(idx("Toy.triangle"))));
    assert.equal(await card(pg).locator("li[data-claim] [data-status]").count(), 2);
    // Its point is drawn as named by claims of different statuses; thm_bound's in its status colour.
    const colour = (n) => scene(pg, (s, n) => { const i = s.A.find(n); return Array.from(s.colors.slice(4 * i, 4 * i + 3)); }, n);
    const css = (v) => pg.evaluate((v) => { const e = document.createElement("i"); e.style.color = `var(${v})`; document.querySelector(".map-view").append(e); const c = getComputedStyle(e).color; e.remove(); return c.match(/\d+/g).slice(0, 3).map(Number); }, v);
    assert.deepEqual(await colour("Toy.triangle"), await css("--text"));
    const bound = TOYCLAIMS.find((c) => c.id === "T:thm:bound");
    assert.deepEqual(await colour("Toy.Acceptance.thm_bound"), await css(`--st-${bound.class}`));
    // At overview, a declaration a claim names is drawn at least 9 pixels across, above the rest.
    await pg.keyboard.press("Escape");
    await scene(pg, (s) => s.fit(false));
    await frames(pg, 2);
    const top = await scene(pg, (s, n) => {
      const i = s.A.find(n), [x, y] = s.toScreen(i), d = s.dpr;
      return { r: s.pxRadius(i), px: Array.from(s.ctx.getImageData(Math.round(x * d), Math.round(y * d), 1, 1).data.slice(0, 3)) };
    }, "Toy.Acceptance.thm_bound");
    assert.ok(top.r >= 4.5, `radius ${top.r}`);
    assert.deepEqual(top.px, await css(`--st-${bound.class}`), "drawn above the other points");
    // A declaration the claims' Lean rests on, named by none: used by them, with no status.
    const support = N.findIndex((_, i) => !named.has(i) && usesOf(thmBound).includes(i));
    await open(pg, `?color=claim&decl=${encodeURIComponent(N[support])}`);
    await card(pg).waitFor();
    assert.match(await card(pg).locator("[data-used-by]").textContent(), /^Used by .*Theorem 2\.5/);
    assert.equal(await card(pg).locator("[data-status]").count(), 0, "no status on a supporting declaration");
    await panel(pg, "Colours and layers");
    const legend = await pg.locator("[data-ramp=claim]").textContent();
    assert.match(legend, /used by the declarations of a claim/);
    assert.equal(await pg.locator("[data-ramp=claim] [data-status]").count(), new Set(atlas.claims.map((c) => TOYCLAIMS.find((t) => t.id === c.id).status_code)).size);
    // Each cluster says how many claims have declarations in it.
    const k = atlas.clusters.list.findIndex((c) => c.label === "PaperSpec");
    const inPaperSpec = atlas.claims.filter((c) => c.declarations.some(([i]) => atlas.declarations.cluster[i] === k)).length;
    await panel(pg, "Clusters");
    assert.match(await pg.locator(".clusters li", { hasText: "PaperSpec" }).textContent(), new RegExp(`· ${inPaperSpec} claims`));
  });

  await check("Show on the map opens the map on a claim's declarations and what they depend on", 1300, async (pg) => {
    await pg.goto(`${base}#/r/${release}/read/T/${encodeURIComponent("T:thm:bound")}`);
    await pg.waitForSelector(".claim-view h1");
    await pg.getByRole("button", { name: "More" }).click();
    await pg.getByRole("link", { name: "Show on the map" }).click();
    await pg.locator(".claim-focus[data-claim='T:thm:bound']").waitFor();
    assert.match(await pg.evaluate(() => location.hash), /map\?for=T%3Athm%3Abound$/);
    await pg.waitForFunction(() => document.querySelector(".map-canvas")?.__scene);
    const decls = atlas.claims.find((c) => c.id === "T:thm:bound").declarations.map(([i]) => i);
    const want = new Set(decls), q = [...decls];
    for (let k = 0; k < q.length; k++) for (const w of usesOf(q[k])) if (!want.has(w)) { want.add(w); q.push(w); }
    await pg.waitForFunction(() => document.querySelector(".map-canvas").__scene.state.highlight);
    assert.deepEqual(new Set(await scene(pg, (s) => s.state.highlight.nodes.slice())), want);
    assert.match(await pg.locator(".claim-focus").textContent(), new RegExp(`the ${want.size - decls.length} declarations they depend on`));
    assert.equal(await pg.locator(".claim-focus [data-status]").count(), 1);
  });

  await check("without claims the map offers no claim colouring", 1300, async (pg) => {
    const bare = path.join(root, `${dir}-noclaims`);
    fs.cpSync(path.join(root, dir), bare, { recursive: true });
    fs.writeFileSync(path.join(bare, "data/atlas.json"), JSON.stringify({ ...atlas, claims: [] }));
    await pg.goto(`${origin}/${dir}-noclaims/#/r/${release}/map?color=claim`);
    await pg.waitForFunction(() => document.querySelector(".map-canvas")?.__scene);
    await panel(pg, "Colours and layers");
    assert.equal(await pg.getByRole("button", { name: "Claim", exact: true }).count(), 0);
    assert.equal(await pg.getByRole("button", { name: "Cluster", exact: true }).getAttribute("aria-pressed"), "true");
  });

  // An independent review in this browser (#819): the toy's site with a review queue of two units.
  const reviewDir = `${dir}-review`;
  fs.cpSync(path.join(root, dir), path.join(root, reviewDir), { recursive: true });
  {
    const ix = JSON.parse(fs.readFileSync(path.join(root, reviewDir, "data/index.json"), "utf8"));
    ix.review_queue = "data/review-queue.json";
    fs.writeFileSync(path.join(root, reviewDir, "data/index.json"), JSON.stringify(ix));
  }
  const reviewUnits = ["T:thm:bound", "T:thm:even-add"].map((id) => ({ id: `spec:${id}`, kind: "spec", name: id, state: "pending",
    reason: "Synthetic review", fingerprint: `fp-${id}`, claims: [{ id }], papers: ["T"], paper: "T", section: "2", reveals: { lean: [], author: [] }, author_review: [] }));
  fs.writeFileSync(path.join(root, reviewDir, "data/review-queue.json"), JSON.stringify({ authors: [], needs_statement: [], units: reviewUnits }));
  const reviewBase = `${origin}/${reviewDir}/`;
  const REVIEWER = { kind: "human", name: "Reviewer", id: "human:Reviewer", sameFamily: "no" };
  // The work a static copy keeps in this browser, with a verdict recorded for the units given.
  const reviewWork = (done) => ({ reviewer: REVIEWER, drafts: Object.fromEntries(done.map((id) => [`spec:${id}`, { stage: "author", verdict: "agrees" }])),
    reports: [], skipped: [], exported: 0, exposure: [] });
  const keepWork = (pg, work) => pg.addInitScript(([w]) => { if (!sessionStorage.getItem("kept")) { localStorage.setItem("prooflens-review:toy-paper", w); sessionStorage.setItem("kept", "1"); } }, [JSON.stringify(work)]);
  const statementOf = (name) => text.statement[idx(name)];

  await check("in an independent review whose queue is not done the map is closed, and none of it is fetched", 1300, async (pg) => {
    await keepWork(pg, reviewWork(["T:thm:bound"]));
    const asked = [];
    pg.on("request", (r) => asked.push(r.url()));
    await pg.goto(`${reviewBase}#/r/${release}/read/T/${encodeURIComponent("T:thm:even-add")}`);
    await pg.waitForSelector(".claim-view h1");
    await pg.waitForLoadState("networkidle");
    assert.equal(await pg.getByRole("link", { name: "Map", exact: true }).count(), 0, "no Map link");
    await pg.getByRole("button", { name: "More" }).click();
    assert.equal(await pg.getByRole("link", { name: "Show on the map" }).count(), 0, "no Show on the map");
    await pg.goto(`${reviewBase}#/r/${release}/map?decl=Toy.Acceptance.thm_even_add&color=claim`);
    await pg.locator("[data-map-closed]").waitFor();
    assert.match(await pg.locator("[data-map-closed]").textContent(), /1 unit of its queue has no verdict yet/);
    await pg.waitForLoadState("networkidle");
    assert.ok(!asked.some((u) => /MapView-[\w-]+\.(js|css)$|\/data\/atlas(-text)?\.json$/.test(u)), "nothing of the map fetched: " + asked.filter((u) => /atlas|MapView/.test(u)));
    const page = await pg.locator("body").textContent();
    assert.ok(!page.includes(statementOf("Toy.Acceptance.thm_even_add")), "no statement of the unit without a verdict");
    assert.ok(!page.includes(statementOf("Toy.Acceptance.thm_bound")));
  });

  await check("once every unit has a verdict the map opens, and a card records what the reviewer saw through it", 1300, async (pg) => {
    await keepWork(pg, reviewWork(["T:thm:bound", "T:thm:even-add"]));
    await pg.goto(`${reviewBase}#/r/${release}/map?decl=Toy.Acceptance.thm_bound`);
    await pg.waitForFunction(() => document.querySelector(".map-card .statement"));
    assert.equal(await pg.getByRole("link", { name: "Map", exact: true }).count(), 1);
    const work = await pg.evaluate(() => JSON.parse(localStorage.getItem("prooflens-review:toy-paper")));
    assert.deepEqual(work.exposure.map(({ what, claims, how }) => ({ what, claims, how })), [{ what: ["Lean"], claims: ["T:thm:bound"], how: "map" }]);
    // The report names it as it names other exposures.
    assert.deepEqual(exposureOf(work, reviewUnits[0]), [{ unit: "review page (map)", what: "Lean" }]);
    assert.deepEqual(exposureOf(work, reviewUnits[1]), []);
  });

  await check("under view the engine's review work decides, and exposure through the map is sent to it", 1300, async (pg) => {
    let state = { workspace: { id: "w1", mode: "independent" }, drafts: {}, reports: [], exposure: [], editable: true };
    const posts = [];
    await pg.route(`${reviewBase}data/index.json`, async (route) => {
      const r = await route.fetch();
      await route.fulfill({ response: r, json: { ...(await r.json()), editable: true } });
    });
    await pg.route(/\/api\/review(\?|$)/, async (route) => {
      if (route.request().method() === "POST") posts.push(JSON.parse(route.request().postData()));
      await route.fulfill({ json: state });
    });
    await keepWork(pg, { reviewer: REVIEWER });
    await pg.goto(`${reviewBase}#/r/${release}/map`);
    await pg.locator("[data-map-closed]").waitFor();
    assert.match(await pg.locator("[data-map-closed]").textContent(), /2 units of its queue have no verdict yet/);
    state = { ...state, reports: reviewUnits.map((u) => ({ unit: { id: u.id }, pins: { fingerprint: u.fingerprint } })) };
    // The review was finished elsewhere (a terminal): the map opens when the reader comes back to it.
    await pg.evaluate(() => dispatchEvent(new Event("focus")));
    await pg.locator("[data-map-closed]").waitFor({ state: "detached" });
    await pg.evaluate((h) => { location.hash = h; }, `#/r/${release}/map?decl=Toy.Acceptance.thm_even_add`);
    await pg.waitForFunction(() => document.querySelector(".map-card .statement"));
    for (let k = 0; k < 40 && !posts.length; k++) await pg.waitForTimeout(50);
    assert.deepEqual(posts.map(({ action, claims, what, how, reviewer }) => ({ action, claims, what, how, reviewer })),
      [{ action: "expose", claims: ["T:thm:even-add"], what: ["Lean"], how: "map", reviewer: "human:Reviewer" }]);
  });

  // The presentation view (#827): the map and a caption, from a key, a button or the address.
  const visibleControls = (pg) => pg.evaluate(() => [...document.querySelectorAll("button, a[href], input, select, textarea, [tabindex]:not(.map-canvas)")]
    .filter((e) => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 2 && r.height > 2 && s.visibility !== "hidden" && +s.opacity > 0.05; })
    .map((e) => e.outerHTML.slice(0, 60)));
  const CAPTION = `${atlas.project.name} · ${atlas.counts.declarations} declarations · ${atlas.counts.dependencies} dependencies · ${atlas.project.repository}`;

  await check("the map's presentation view shows only the map and its caption, from a key, a button or the address", 1300, async (pg) => {
    await open(pg);
    // From the keyboard: P presents, and Esc leaves, back on the Present button.
    await pg.locator(".map-canvas").focus();
    await pg.keyboard.press("p");
    await pg.locator("[data-caption]").waitFor();
    assert.match(await pg.evaluate(() => location.hash), new RegExp(`^#/r/${release}/map\\?present=$`));
    const caption = await pg.locator("[data-caption]").evaluate((c) => [...c.children].map((e) => e.textContent.trim()).join(" · "));
    assert.equal(caption, CAPTION);
    assert.deepEqual(await visibleControls(pg), [], "no control in view");
    assert.equal(await pg.locator(".top").isVisible(), false, "no header");
    await pg.keyboard.press("Escape");
    await pg.locator("[data-caption]").waitFor({ state: "detached" });
    assert.equal(await pg.evaluate(() => document.activeElement.classList.contains("present-btn")), true);
    // The button, and the leave control reached with Tab, seen only while it has the focus.
    await pg.getByRole("button", { name: /^Present/ }).click();
    await pg.locator("[data-caption]").waitFor();
    await pg.keyboard.press("Tab");
    const leave = pg.getByRole("button", { name: "Leave the presentation (Esc)" });
    for (let k = 0; k < 5 && !(await leave.evaluate((e) => e === document.activeElement)); k++) await pg.keyboard.press("Tab");
    assert.equal(await leave.evaluate((e) => +getComputedStyle(e).opacity), 1, "seen while focused");
    await pg.keyboard.press("Enter");
    await pg.locator("[data-caption]").waitFor({ state: "detached" });
    // The address, with and without the caption.
    await open(pg, "?present=bare");
    assert.equal(await pg.locator("[data-caption]").count(), 0);
    assert.deepEqual(await visibleControls(pg), []);
  });

  // The drawing against the prototype's (#817): the same synthetic document of 5,000
  // declarations, drawn alone in each look at a laptop's width and a phone's, measured as the
  // reference was (fixtures/map-reference.json says how it was made).
  const REF = JSON.parse(fs.readFileSync(new URL("./fixtures/map-reference.json", import.meta.url), "utf8"));
  const skyDir = `${dir}-sky`;
  fs.cpSync(path.join(root, dir), path.join(root, skyDir), { recursive: true });
  writeAtlas(path.join(root, skyDir), { declarations: REF.declarations, seed: REF.seed });
  for (const look of ["dark", "light"]) for (const size of Object.keys(REF.sizes)) {
    const [w, h] = REF.sizes[size];
    await check(`the map's drawing matches the prototype's, ${look}, at ${w} px`, w, async (pg) => {
      await pg.goto(`${origin}/${skyDir}/#/r/${release}/map?present=bare&theme=${look}`);
      await pg.waitForSelector(".map-canvas[data-drawn]");
      await pg.addStyleTag({ content: ".map-labels{display:none!important}" });
      await pg.waitForTimeout(800);
      const png = await pg.screenshot();
      const got = await pg.evaluate(async (b64) => {
        const img = new Image(); img.src = "data:image/png;base64," + b64; await img.decode();
        const c = document.createElement("canvas"); c.width = img.width; c.height = img.height;
        const x = c.getContext("2d"); x.drawImage(img, 0, 0);
        const d = x.getImageData(0, 0, c.width, c.height).data, W = c.width, H = c.height;
        const lum = (k) => 0.2126 * d[k] + 0.7152 * d[k + 1] + 0.0722 * d[k + 2];
        const regions = [];
        for (let ry = 0; ry < 3; ry++) for (let rx = 0; rx < 3; rx++) {
          const ls = [];
          for (let y = Math.floor(ry * H / 3); y < Math.floor((ry + 1) * H / 3); y += 2) for (let xx = Math.floor(rx * W / 3); xx < Math.floor((rx + 1) * W / 3); xx += 2) ls.push(lum(4 * (y * W + xx)));
          ls.sort((a, b) => a - b);
          regions.push({ mean: ls.reduce((s, v) => s + v, 0) / ls.length, peak: ls[Math.floor(0.995 * (ls.length - 1))] });
        }
        let sat = 0, all = 0;
        for (let k = 0; k < d.length; k += 8) { all++; if (d[k] >= 250 || d[k + 1] >= 250 || d[k + 2] >= 250) sat++; }
        return { ground: [d[0], d[1], d[2]], regions, saturated: sat / all };
      }, png.toString("base64"));
      const ref = REF.stats[`${look}-${size}`];
      ref.ground.forEach((v, k) => assert.ok(Math.abs(got.ground[k] - v) <= 2, `ground ${got.ground} against ${ref.ground}`));
      // Mean brightness within 2 levels or 5%, the brightest within 8%, in each ninth of the page.
      ref.regions.forEach((r, k) => {
        const g = got.regions[k];
        assert.ok(Math.abs(g.mean - r.mean) <= Math.max(2, 0.05 * Math.abs(r.mean - ref.regions[2].mean)), `region ${k} mean ${g.mean.toFixed(2)} against ${r.mean}`);
        assert.ok(Math.abs(g.peak - r.peak) <= Math.max(6, 0.08 * r.peak), `region ${k} peak ${g.peak.toFixed(1)} against ${r.peak}`);
      });
      assert.ok(Math.abs(got.saturated - ref.saturated) <= Math.max(0.0015, 0.3 * ref.saturated), `saturated share ${got.saturated} against ${ref.saturated}`);
      // At a phone's width the middle is not burnt out.
      if (w < 500) assert.ok(got.regions[4].peak < 250 || look === "light", `middle peak ${got.regions[4].peak}`);
    }, h);
  }

  // A browser without WebGL: every canvas refuses a WebGL context.
  const withoutWebGL = (pg) => pg.addInitScript(() => {
    const get = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...rest) { return /webgl/.test(type) ? null : get.call(this, type, ...rest); };
  });
  // Presses Tab until the focused element passes `test` (a function of it, run in the page).
  const tabTo = async (pg, test, arg, most = 80) => {
    for (let k = 0; k < most; k++) {
      await pg.keyboard.press("Tab");
      if (await pg.evaluate(([src, a]) => new Function("e", "a", `return (${src})(e, a)`)(document.activeElement, a), [test.toString(), arg])) return;
    }
    throw new Error("Tab never reached " + test.toString());
  };

  await check("without WebGL the map is a table, and the keyboard alone walks from a declaration to what it uses", 1300, async (pg) => {
    await withoutWebGL(pg);
    await pg.goto(mapHref());
    await pg.locator(".map-table").waitFor();
    assert.equal(await pg.locator(".map-canvas, canvas").count(), 0, "no canvas");
    assert.match(await pg.locator(".table-pane").textContent(), /This browser cannot draw the map \(WebGL is not available\)/);
    assert.equal(await pg.getByRole("button", { name: "Show the map" }).count(), 0);
    // Find thm_bound, open its card, follow what it uses to triangle, and read triangle's facts.
    await tabTo(pg, (e) => e.placeholder === "Part of a name");
    await pg.keyboard.type("thm_bound");
    await tabTo(pg, (e) => e.tagName === "A" && e.closest("tr")?.dataset.decl === "Toy.Acceptance.thm_bound");
    await pg.keyboard.press("Enter");
    await pg.waitForFunction(() => document.activeElement?.matches(".map-card h2") && document.activeElement.textContent === "thm_bound");
    await tabTo(pg, (e) => e.dataset?.act === "uses");
    await pg.keyboard.press("Enter");
    await tabTo(pg, (e) => e.tagName === "A" && e.title === "Toy.triangle");
    await pg.keyboard.press("Enter");
    await pg.waitForFunction(() => document.activeElement?.matches(".map-card h2") && document.activeElement.textContent === "triangle");
    const t = idx("Toy.triangle");
    const stats = await card(pg).locator(".stats div").evaluateAll((ds) => Object.fromEntries(ds.map((d) => [d.querySelector("dt").textContent, d.querySelector("dd").textContent])));
    assert.equal(stats.depth, String(atlas.declarations.depth[t]));
    assert.equal(stats["used by"], String(usersOf(t).length));
    await tabTo(pg, (e) => e.dataset?.act === "users");
    await pg.keyboard.press("Enter");
    const users = await card(pg).locator("[data-list=users] a").evaluateAll((as) => as.map((a) => a.title));
    assert.deepEqual(new Set(users), new Set(usersOf(t).map((j) => N[j])));
    assert.ok(users.includes("Toy.Acceptance.thm_bound"));
    assert.match(await card(pg).textContent(), /cluster Defs/, "the cluster is named, not only coloured");
  });

  await check("the map's table sorts and filters the atlas's facts, and the map links to it", 1300, async (pg) => {
    await open(pg);
    await pg.getByRole("button", { name: "Show as a table" }).click();
    await pg.locator(".map-table").waitFor();
    assert.match(await pg.evaluate(() => location.hash), /as=table/);
    const order = (key) => pg.locator("tbody tr").evaluateAll((rs) => rs.map((r) => r.dataset.decl));
    // Sorted by users, most first, by default; then by depth, deepest first, then shallowest.
    const byUsers = N.map((_, i) => i).sort((a, b) => usersOf(b).length - usersOf(a).length || a - b).map((i) => N[i]);
    assert.deepEqual(await order(), byUsers);
    const depthHead = pg.getByRole("columnheader", { name: /^Depth/ });
    await depthHead.getByRole("button").click();
    assert.equal(await depthHead.getAttribute("aria-sort"), "descending");
    const D = atlas.declarations.depth;
    assert.deepEqual(await order(), N.map((_, i) => i).sort((a, b) => D[b] - D[a] || a - b).map((i) => N[i]));
    await depthHead.getByRole("button").click();
    assert.equal(await depthHead.getAttribute("aria-sort"), "ascending");
    // Every column of a row is the atlas's.
    const i = thmBound;
    const cells = await pg.locator(`tr[data-decl="${N[i]}"] td`).allTextContents();
    const d = atlas.declarations;
    assert.deepEqual(cells.map((c) => c.trim()), [atlas.kinds[d.kind[i]], atlas.clusters.list[d.cluster[i]].label, String(usesOf(i).length),
      String(usersOf(i).length), String(d.depth[i]), String(d.steps[i] ?? "–"), String(d.depends_on[i]), String(d.depended_on_by[i])]);
    // Filters: a cluster, and part of a name.
    await pg.getByLabel("Cluster").selectOption({ label: `Defs (${atlas.clusters.list.find((c) => c.label === "Defs").size})` });
    assert.deepEqual(new Set(await order()), new Set(N.filter((_, k) => atlas.clusters.list[d.cluster[k]].label === "Defs")));
    await pg.getByLabel("Cluster").selectOption({ label: "Every cluster" });
    await pg.getByLabel("Find").fill("acceptance thm");
    assert.deepEqual(new Set(await order()), new Set(N.filter((n) => /Acceptance/.test(n) && /thm/.test(n))));
    // With a card open, every column stays reachable beside it: the table scrolls in its own box.
    await pg.locator(`tr[data-decl="${N[i]}"] th a`).click();
    await card(pg).waitFor();
    const box = await pg.locator(".map-table .scroll").boundingBox(), c = await card(pg).boundingBox();
    assert.ok(box.x + box.width <= c.x, `the table ends before the card: ${box.x + box.width} > ${c.x}`);
    await pg.locator(".map-table .scroll").evaluate((e) => { e.scrollLeft = e.scrollWidth; });
    const last = await pg.getByRole("columnheader", { name: "Depended on by" }).boundingBox();
    assert.ok(last.x + last.width <= c.x + 1, "the last column can be brought into view");
    await card(pg).getByRole("button", { name: "Close the card" }).click();
    // Back to the map, at the same link otherwise.
    await pg.getByRole("button", { name: "Show the map" }).click();
    await pg.waitForFunction(() => document.querySelector(".map-canvas")?.__scene);
    assert.doesNotMatch(await pg.evaluate(() => location.hash), /as=table/);
  });

  await check("on a phone the map's table and its card keep the page from scrolling sideways", 390, async (pg) => {
    await pg.goto(mapHref("?as=table&decl=Toy.Acceptance.thm_bound"));
    await pg.locator(".map-table").waitFor();
    await card(pg).waitFor();
    const fits = () => pg.evaluate(() => ({ page: document.documentElement.scrollWidth <= innerWidth + 1,
      pane: (() => { const p = document.querySelector(".table-pane"); return p.scrollWidth <= p.clientWidth + 1; })() }));
    assert.deepEqual(await fits(), { page: true, pane: true });
    const s = await pg.locator(".map-table .scroll").boundingBox();
    assert.ok(s.x >= 0 && s.x + s.width <= 390, "the table's box is inside the screen");
    await pg.locator(".map-table .scroll").evaluate((e) => { e.scrollLeft = e.scrollWidth; });
    const last = await pg.getByRole("columnheader", { name: "Depended on by" }).boundingBox();
    assert.ok(last.x + last.width <= 391, "its last column scrolls into view");
    assert.deepEqual(await fits(), { page: true, pane: true });
  }, 800);

  await check("the focused map moves, zooms and steps through the declarations in view with keys", 1300, async (pg) => {
    await open(pg);
    await tabTo(pg, (e) => e.classList.contains("map-canvas"));
    const view = () => scene(pg, (s) => ({ ...s.view }));
    const v0 = await view();
    await pg.keyboard.press("ArrowRight");
    const v1 = await view();
    assert.ok(v1.cx > v0.cx && v1.cy === v0.cy, "right looks further right");
    await pg.keyboard.press("ArrowDown");
    assert.ok((await view()).cy > v1.cy, "down looks further down");
    await pg.keyboard.press("+");
    assert.ok((await view()).scale > v1.scale, "+ zooms in");
    await pg.keyboard.press("-");
    await pg.keyboard.press("-");
    assert.ok((await view()).scale < v1.scale, "- zooms out");
    await pg.keyboard.press("0");
    // 0 flies back to the whole map; the declarations in view are read once it is there.
    const still = () => scene(pg, (s) => JSON.stringify(s.view));
    for (let a = await still(), k = 0; k < 40; k++) { await frames(pg, 4); const b = await still(); if (a === b) break; a = b; }
    await pg.keyboard.press("n");
    await card(pg).waitFor();
    const first = await card(pg).getAttribute("data-decl");
    const want = await scene(pg, (s) => s.A.name[s.nextInView(-1, false)]);
    assert.equal(first, want, "N chooses the first declaration in view");
    assert.match(await pg.locator(".sr-only[aria-live]").first().textContent(), new RegExp(`^${short(first)}: `));
    await pg.keyboard.press("n");
    await pg.waitForFunction((f) => document.querySelector(".map-card")?.dataset.decl !== f, first);
    await pg.keyboard.press("Shift+N");
    await pg.waitForFunction((f) => document.querySelector(".map-card")?.dataset.decl === f, first);
    assert.equal(await pg.evaluate(() => document.activeElement.classList.contains("map-canvas")), true, "the focus stays on the map");
    await pg.keyboard.press("Escape");
    await card(pg).waitFor({ state: "detached" });
  });

  await check("Esc closes an open panel whatever control in it has the focus, then the card; typing in the search box is text", 1300, async (pg) => {
    await open(pg);
    const tool = (name) => pg.getByRole("button", { name, exact: true });
    const focusedTool = () => pg.evaluate(() => document.activeElement?.getAttribute("aria-controls"));
    // A checkbox ticked with the space bar.
    await panel(pg, "Colours and layers");
    const labels = pg.getByLabel("Labels", { exact: true });
    await labels.focus();
    const was = await labels.isChecked();
    await pg.keyboard.press(" ");
    assert.equal(await labels.isChecked(), !was);
    // A letter on it is not a command.
    await pg.keyboard.press("p");
    assert.equal(await pg.locator("[data-caption]").count(), 0, "P on a checkbox does not present the map");
    await pg.keyboard.press("Escape");
    await pg.locator("#pop-colours").waitFor({ state: "detached" });
    assert.equal(await focusedTool(), "pop-colours", "back on the tool that opened it");
    // A choice of colouring, a button of the group.
    await tool("Colours and layers").click();
    await pg.locator("#pop-colours button", { hasText: "Depth" }).focus();
    await pg.keyboard.press("Enter");
    await pg.keyboard.press("Escape");
    await pg.locator("#pop-colours").waitFor({ state: "detached" });
    assert.equal(await focusedTool(), "pop-colours");
    // The search box: letters are text, Esc clears it as before and leaves its panel open.
    const box = await findBox(pg);
    await box.fill("");
    await box.type("pe");
    assert.equal(await box.inputValue(), "pe");
    assert.equal(await pg.locator("[data-caption]").count(), 0, "letters in the search box are text");
    await pg.keyboard.press("Escape");
    assert.equal(await box.inputValue(), "");
    assert.equal(await pg.locator("#pop-find").count(), 1);
    // A card, then a panel over it: Esc closes the panel, then the card.
    await box.fill("triangle");
    await box.press("Enter");
    await card(pg).waitFor();
    await panel(pg, "Colours and layers");
    await pg.getByLabel("Labels", { exact: true }).focus();
    await pg.keyboard.press("Escape");
    await pg.locator("#pop-colours").waitFor({ state: "detached" });
    assert.equal(await card(pg).count(), 1, "the panel first");
    await pg.keyboard.press("Escape");
    await card(pg).waitFor({ state: "detached" });
  });

  await check("with reduced motion the map jumps to a declaration, and between its arrangements, instead of moving", 1300, async (pg) => {
    await pg.emulateMedia({ reducedMotion: "reduce" });
    await open(pg);
    const box = await findBox(pg);
    await box.fill("triangle");
    await box.press("Enter");
    await card(pg).waitFor();
    await frames(pg, 2);
    const a = await scene(pg, (s) => ({ ...s.view }));
    await frames(pg, 3);
    assert.deepEqual(await scene(pg, (s) => ({ ...s.view })), a, "no motion after the jump");
    const [x, y] = await scene(pg, (s, n) => s.toScreen(s.A.find(n)), "Toy.triangle");
    assert.ok(x > 0 && y > 0, "it is in view");
    // Spreading the clusters apart is a jump too.
    await pg.getByRole("button", { name: "Spread the clusters apart" }).click();
    assert.equal(await scene(pg, (s) => s.mixT), 1);
    await frames(pg, 3);
    assert.equal(await scene(pg, (s) => s.anim), 0);
  });

  // A one-file bundle opened from disk: the map's code comes from the page itself.
  const bundled = path.join(root, `${dir}-bundle.html`);
  const made = spawnSync(python, ["-c", "import sys; from pathlib import Path; from prooflens.bundle import bundle; bundle(Path(sys.argv[1]), Path(sys.argv[2]))",
    path.join(root, dir), bundled], { encoding: "utf8" });
  if (made.status !== 0) throw new Error("the engine could not bundle the map's site:\n" + made.stderr);
  // The ordinary views of the same bundle, then the map, in one page: the reader's own script
  // runs from memory in a bundle, and the pdf.js worker from the page's own code.
  await check("a one-file bundle of the toy example works from disk: overview, comparison, PDF and map", 1300, async (pg) => {
    const asked = [];
    pg.on("request", (r) => { if (!/^(file|data|blob):/.test(r.url())) asked.push(r.url()); });
    const page = pathToFileURL(bundled).href;
    await pg.goto(page + `#/r/${release}/overview`);
    await pg.locator(".coverage .claims li").first().waitFor();
    // A claim's comparison: the paper's passage beside its Lean.
    await pg.evaluate((h) => { location.hash = h; }, `#/r/${release}/read/T/${encodeURIComponent("T:thm:bound")}`);
    await pg.waitForSelector(".claim-view h1");
    await pg.locator(".claim-view section.paper").first().waitFor();
    assert.match(await pg.locator(".claim-view section.paper").first().textContent(), /\S/, "the paper's passage");
    await pg.locator(".claim-view .lean .block").first().waitFor();
    assert.match(await pg.locator(".claim-view .lean").first().textContent(), /thm_bound/, "its Lean");
    // The paper's PDF: a page drawn, and its text read by the worker.
    await pg.evaluate((h) => { location.hash = h; }, `#/r/${release}/read/T`);
    await pg.locator(".pdf [data-page] .textLayer span").first().waitFor({ timeout: 15000 });
    const drawn = await pg.locator(".pdf [data-page] canvas").first().evaluate((c) => {
      const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
      for (let k = 0; k < d.length; k += 4) if (d[k] < 200 || d[k + 1] < 200 || d[k + 2] < 200) return true;
      return false;
    });
    assert.ok(drawn, "a page of the PDF is drawn");
    // Then the map, in the same page.
    await pg.getByRole("link", { name: "Map", exact: true }).click();
    await pg.waitForFunction(() => document.querySelector(".map-canvas")?.__scene, null, { timeout: 15000 });
    await clickPoint(pg, "Toy.Acceptance.thm_bound");
    await pg.waitForFunction(() => document.querySelector(".map-card .statement"));
    assert.deepEqual(asked, []);
  });

  await check("a one-file bundle opens the map with no request", 1300, async (pg) => {
    const asked = [];
    pg.on("request", (r) => { if (!/^(file|data|blob):/.test(r.url())) asked.push(r.url()); });
    await pg.goto(pathToFileURL(bundled).href + `#/r/${release}/map?decl=Toy.Acceptance.thm_bound`);
    await pg.waitForFunction(() => document.querySelector(".map-canvas")?.__scene, null, { timeout: 15000 });
    await pg.waitForFunction(() => document.querySelector(".map-card .statement"));
    assert.equal(await card(pg).locator("h2").textContent(), "thm_bound");
    assert.deepEqual(asked, []);
  });

  await check("machinechecked image saves the toy example's map, with its release and no control in it", 1300, async () => {
    const out = path.join(root, `${dir}-map.png`);
    const made = spawnSync(python, ["-m", "prooflens", "image", "--site", path.join(root, dir), "--out", out,
      "--width", "800", "--height", "450", "--scale", "1", "--theme", "light"], { encoding: "utf8", env: { ...process.env, CHROMIUM: browserPath } });
    assert.equal(made.status, 0, made.stderr);
    assert.match(made.stdout, new RegExp(`800 × 450, the map of release ${release}`));
    const png = fs.readFileSync(out);
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [800, 450]);
    const text = {};
    for (let at = 8; at < png.length;) {
      const n = png.readUInt32BE(at), kind = png.toString("latin1", at + 4, at + 8);
      if (kind === "tEXt") { const [k, v] = png.toString("latin1", at + 8, at + 8 + n).split("\0"); text[k] = v; }
      at += 12 + n;
    }
    assert.equal(text["machinechecked:release"], release);
    assert.equal(text["machinechecked:commit"], atlas.project.commit);
    assert.equal(text.Description, CAPTION, "the caption's counts are the atlas's");
    // The look asked for is the one drawn: the first pixel of the first row is the ground.
    const corner = (file) => {
      const b = fs.readFileSync(file), idat = [];
      for (let at = 8; at < b.length;) { const n = b.readUInt32BE(at); if (b.toString("latin1", at + 4, at + 8) === "IDAT") idat.push(b.subarray(at + 8, at + 8 + n)); at += 12 + n; }
      const raw = zlib.inflateSync(Buffer.concat(idat));
      return (raw[1] + raw[2] + raw[3]) / 3;
    };
    assert.ok(corner(out) > 200, "light: " + corner(out));
    const apartOut = path.join(root, `${dir}-map-apart.png`);
    const apartMade = spawnSync(python, ["-m", "prooflens", "image", "--site", path.join(root, dir), "--out", apartOut,
      "--width", "800", "--height", "450", "--scale", "1", "--view", "apart"], { encoding: "utf8", env: { ...process.env, CHROMIUM: browserPath } });
    assert.equal(apartMade.status, 0, apartMade.stderr);
    assert.ok(corner(apartOut) < 40, "dark: " + corner(apartOut));
    // Without a browser, it says what it needs and makes no picture.
    const none = spawnSync(python, ["-m", "prooflens", "image", "--site", path.join(root, dir), "--out", out + ".none.png"],
      { encoding: "utf8", env: { ...process.env, CHROMIUM: path.join(root, "no-such-browser") } });
    assert.equal(none.status, 2);
    assert.match(none.stderr, /needs Chrome or Chromium/);
    assert.ok(!fs.existsSync(out + ".none.png"));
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

  // ---- many main results (#881) ------------------------------------------------------------
  // A map of 4,000 declarations with 80 main results, 60 packed as an audit's acceptance theorems
  // and statements are (fixtures/stars_site.py): at overview each star is at most a share of the
  // distance to its nearest neighbour, or a small point; the first keeps its star and its name.
  const STARS = (() => {
    const site = path.join(root, `${dir}-stars`);
    fs.cpSync(path.join(root, dir), site, { recursive: true });
    const made = spawnSync(python, [new URL("./fixtures/stars_site.py", import.meta.url).pathname, site],
      { encoding: "utf8", env: { ...process.env, PYTHONPATH: path.resolve(new URL("../../engine/python", import.meta.url).pathname) }, maxBuffer: 1 << 26 });
    assert.equal(made.status, 0, made.stderr);
    return JSON.parse(made.stdout);
  })();
  const goldShare = async (pg, box) => {
    // The share of a box of the canvas drawn in the stars' gold.
    const shot = (await pg.locator(".map-canvas").screenshot()).toString("base64");
    return pg.evaluate(async ([b64, b]) => {
      const img = new Image();
      img.src = "data:image/png;base64," + b64;
      await img.decode();
      const c = document.createElement("canvas");
      c.width = img.width; c.height = img.height;
      const x = c.getContext("2d");
      x.drawImage(img, 0, 0);
      const g = document.querySelector(".map-canvas").__scene.T.goldRgb;
      const d = x.getImageData(Math.round(b.l), Math.round(b.t), Math.max(1, Math.round(b.r - b.l)), Math.max(1, Math.round(b.b - b.t))).data;
      let gold = 0, all = 0;
      for (let k = 0; k < d.length; k += 4) { all++; if (Math.abs(d[k] - g[0]) + Math.abs(d[k + 1] - g[1]) + Math.abs(d[k + 2] - g[2]) < 60) gold++; }
      return gold / all;
    }, [shot, box]);
  };
  for (const look of ["dark", "light"]) {
    await check(`dozens of main results are drawn without merging: no two stars overlap, the first keeps its name, ${look}`, 1440, async (pg) => {
      await pg.goto(`${origin}/${dir}-stars/#/r/${release}/map?theme=${look}`);
      await pg.waitForSelector(".map-canvas[data-drawn]");
      await pg.waitForFunction(() => !document.querySelector(".map-canvas").__scene.anim);
      await frames(pg, 2);
      const got = await scene(pg, (s) => ({ main: s.A.main.map((i) => s.A.name[i]), at: s.A.main.map((i) => s.toScreen(i)),
        marks: s.starMarks, first: s.A.main.indexOf(s.A.star) }));
      // Which declarations are main results, and their order, are unchanged.
      assert.deepEqual(got.main, STARS.main);
      assert.equal(got.marks[got.first].kind, "star");
      assert.equal(got.marks[got.first].r, 8);
      // No two stars overlap by more than a sliver of the smaller; a main result too close for a
      // star of its own is a small point, drawn over whatever it lies on.
      for (let a = 0; a < got.at.length; a++) for (let b = a + 1; b < got.at.length; b++) {
        if (got.marks[a].kind !== "star" || got.marks[b].kind !== "star") continue;
        const d = Math.hypot(got.at[a][0] - got.at[b][0], got.at[a][1] - got.at[b][1]);
        const over = got.marks[a].r + got.marks[b].r - d;
        assert.ok(over <= 0.2 * Math.min(got.marks[a].r, got.marks[b].r),
          `${got.main[a]} and ${got.main[b]} overlap by ${over.toFixed(2)} px`);
      }
      assert.ok(got.marks.every((m) => m.kind === "star" || m.r <= 1.8), "a point is small");
      assert.ok(got.marks.filter((m) => m.kind === "dot").length < 20, "most are still stars");
      // The packed group stays a group of marks over its cluster, not a blob: the gold covers well
      // under half of the box around the 30 acceptance theorems.
      const xs = got.at.slice(0, 30).map((p) => p[0]), ys = got.at.slice(0, 30).map((p) => p[1]);
      const box = { l: Math.min(...xs), r: Math.max(...xs), t: Math.min(...ys), b: Math.max(...ys) };
      const share = await goldShare(pg, box);
      assert.ok(share < 0.35, `gold covers ${(share * 100).toFixed(0)}% of the group's box`);
      // The first is still the one named.
      await frames(pg, 2);
      assert.equal(await pg.locator(".map-labels .l-star").textContent(), STARS.main[0].split(".").pop());
      // The files draw the same marks.
      const [dl] = await Promise.all([pg.waitForEvent("download"), pg.getByRole("button", { name: "Save the map as an image" }).click()]);
      await dl.path();
      const P = await pg.evaluate(() => document.querySelector(".map-canvas").__picture.picture);
      const stars = P.layers.filter((L) => L.shape === "star").flatMap((L) => L.groups.flatMap((g) => g.items));
      const dots = P.layers.filter((L) => L.shape === "disc" && L.groups.some((g) => g.a === 1)).flatMap((L) => L.groups.filter((g) => g.a === 1).flatMap((g) => g.items));
      assert.equal(stars.length + dots.length >= STARS.main.length, true);
      assert.ok(stars.every((st) => st[2] <= 8), "no star larger than the first's");
    });
  }

  // ---- other libraries' maps beside this one (#849) ---------------------------------------
  // Two synthetic libraries, written by the engine's own code (fixtures/libraries_site.py): a
  // project `Own` and a library `ToyBase` it builds on, published at its own address.
  // The ring's band at overview: its mean difference from the ground between RING_BAND[0] and
  // RING_BAND[1] of the map's middle third's; across a gap between libraries, at most RING_GAP of
  // the band's.
  const RING_BAND = [0.4, 0.6], RING_GAP = 0.25;
  const ENGINE = path.resolve(new URL("../../engine/python", import.meta.url).pathname);
  const LIB = (() => {
    const own = path.join(root, `${dir}-libs`), base = path.join(root, "lib-base"), core = path.join(root, "lib-core");
    fs.cpSync(path.join(root, dir), own, { recursive: true });
    const made = spawnSync(python, [new URL("./fixtures/libraries_site.py", import.meta.url).pathname, own, base, `${origin}/lib-base/data/atlas.json`, core, `${origin}/lib-core/data/atlas.json`, path.join(root, "lib-lakes")],
      { encoding: "utf8", env: { ...process.env, PYTHONPATH: ENGINE }, maxBuffer: 1 << 26 });
    assert.equal(made.status, 0, made.stderr);
    return { ownDir: own, baseDir: base, ...JSON.parse(made.stdout) };
  })();
  // A variant: copies of both sites, the neighbour's map changed by `change` (or `null` to leave
  // it out), and the project's part naming it at its new address.
  const libVariant = (name, change) => {
    const own = path.join(root, `${dir}-libs-${name}`), base = path.join(root, `lib-base-${name}`);
    fs.cpSync(LIB.ownDir, own, { recursive: true });
    fs.cpSync(LIB.baseDir, base, { recursive: true });
    const f = path.join(base, "data/atlas.json");
    if (change === null) fs.rmSync(f);
    else if (change) fs.writeFileSync(f, JSON.stringify(change(JSON.parse(fs.readFileSync(f, "utf8")))));
    const pf = path.join(own, "data/atlas-outside.json"), part = JSON.parse(fs.readFileSync(pf, "utf8"));
    part.neighbours[0].atlas = `${origin}/lib-base-${name}/data/atlas.json`;
    fs.writeFileSync(pf, JSON.stringify(part));
    return `${origin}/${dir}-libs-${name}/#/r/${release}/map`;
  };
  const libHref = (q = "") => `${origin}/${dir}-libs/#/r/${release}/map${q}`;
  const showLibrary = async (pg, name) => {
    await panel(pg, "Libraries");
    await pg.locator(`#pop-libraries li[data-library="${name}"] button`).click();
  };
  const ownN = LIB.own.names.length, baseN = LIB.base.names.length;

  await check("the libraries control lists this map and its neighbours, and nothing of them is fetched before it opens", 1300, async (pg) => {
    const asked = [];
    pg.on("request", (r) => asked.push(new URL(r.url()).pathname));
    await pg.goto(libHref());
    await pg.waitForSelector(".map-canvas[data-drawn]");
    await pg.waitForLoadState("networkidle");
    assert.ok(!asked.some((u) => u.endsWith("/atlas-outside.json") || u.startsWith("/lib-base/")), "nothing before the control opens");
    await panel(pg, "Libraries");
    await pg.locator('#pop-libraries li[data-library="ToyBase"]').waitFor();
    assert.ok(asked.some((u) => u.endsWith("/data/atlas-outside.json")));
    assert.ok(!asked.some((u) => u.startsWith("/lib-base/")), "no neighbour's map before it is asked for");
    const rows = await pg.locator("#pop-libraries li[data-library]").evaluateAll((ls) => ls.map((l) => [l.dataset.library, l.querySelector("button").getAttribute("aria-pressed"), l.querySelector("button").disabled]));
    assert.deepEqual(rows, [["Own", "true", true], ["ToyBase", "false", false]]);
  });

  await check("a neighbour's map is drawn beside this one, clear of it, and hiding it gives this map back as it was", 1300, async (pg) => {
    await pg.goto(libHref());
    await pg.waitForSelector(".map-canvas[data-drawn]");
    const before = await scene(pg, (s) => ({ n: s.A.n, x: Array.from(s.A.x), y: Array.from(s.A.y), ax: Array.from(s.A.at[1].x), size: Array.from(s.size) }));
    assert.equal(before.n, ownN);
    await showLibrary(pg, "ToyBase");
    await pg.waitForFunction((n) => document.querySelector(".map-canvas").__scene?.A.n === n, ownN + baseN);
    const both = await scene(pg, (s) => ({ x: Array.from(s.A.x), y: Array.from(s.A.y), ax: Array.from(s.A.at[1].x), lib: Array.from(s.A.lib), size: Array.from(s.size),
      names: s.A.name.slice(), libraries: s.A.libraries.map((L) => [L.name, L.title, L.from, L.to]) }));
    // This map stays where it was, and looks the same: its points are the same size.
    assert.deepEqual(both.x.slice(0, ownN), before.x);
    assert.deepEqual(both.ax.slice(0, ownN), before.ax);
    assert.deepEqual(both.size.slice(0, ownN), before.size);
    assert.deepEqual(both.libraries, [["Own", atlas.project.name, 0, ownN], ["ToyBase", LIB.base.project.name, ownN, ownN + baseN]]);
    assert.deepEqual(new Set(both.names.slice(ownN)), new Set(LIB.base.names));
    // The neighbour's map is clear of this one: every point of it outside this map's circle.
    const cx = (Math.min(...before.x) + Math.max(...before.x)) / 2, cy = (Math.min(...before.y.slice(0, ownN)) + Math.max(...before.y.slice(0, ownN))) / 2;
    const r = Math.max(...before.x.map((x, i) => Math.hypot(x - cx, before.y[i] - cy)));
    for (let i = ownN; i < ownN + baseN; i++) assert.ok(Math.hypot(both.x[i] - cx, both.y[i] - cy) > r, "outside this map's circle");
    // Each map has its title.
    await frames(pg, 3);
    assert.deepEqual(new Set(await pg.locator(".map-labels .l-title").allTextContents()), new Set([atlas.project.name, LIB.base.project.name]));
    // A neighbour's card names its own library, repository and commit, and none of this audit's claims.
    const box = await findBox(pg);
    await box.fill(LIB.base.names[3]);
    await box.press("Enter");
    await card(pg).waitFor();
    const said = await card(pg).locator("[data-outside-library]").textContent();
    assert.ok(said.includes("ToyBase") && said.includes(LIB.base.project.repository) && said.includes(LIB.base.project.commit.slice(0, 7)), said);
    assert.match(said, /carries none of this audit's claims or statuses/);
    assert.equal(await card(pg).locator("[data-status], [data-used-by]").count(), 0);
    await card(pg).locator("pre.statement").waitFor();
    // Hidden again: this map as it was.
    await showLibrary(pg, "ToyBase");
    await pg.waitForFunction((n) => document.querySelector(".map-canvas").__scene?.A.n === n, ownN);
    const after = await scene(pg, (s) => ({ n: s.A.n, x: Array.from(s.A.x), y: Array.from(s.A.y), ax: Array.from(s.A.at[1].x), size: Array.from(s.size) }));
    assert.deepEqual(after, before);
    assert.equal(await pg.locator(".map-labels .l-title").count(), 0);
  });

  await check("a thread joins every use from one library to the other, and the counts go across", 1300, async (pg) => {
    await pg.goto(libHref());
    await pg.waitForSelector(".map-canvas[data-drawn]");
    await showLibrary(pg, "ToyBase");
    await pg.waitForFunction((n) => document.querySelector(".map-canvas").__scene?.A.n === n, ownN + baseN);
    await frames(pg, 3);
    // Every use of ToyBase the part names, found on ToyBase's map, is a thread from the user to
    // the declaration of that name; the one name its map does not have is not.
    const part = LIB.outside, names = part.declarations.name, want = new Set(), lost = new Set();
    let lostUses = 0;
    for (let i = 0; i < ownN; i++) for (let e = part.uses.offsets[i]; e < part.uses.offsets[i + 1]; e++) {
      const nm = names[part.uses.targets[e]];
      if (!nm.startsWith("ToyBase.")) continue;
      if (LIB.base.names.includes(nm)) want.add(`${LIB.own.names[i]}>${nm}`); else { lost.add(nm); lostUses++; }
    }
    // The name not found has two users here: the uses are counted as well as the names.
    assert.ok(lostUses > lost.size, `${lostUses} uses of ${lost.size} names`);
    const got = await scene(pg, (s) => { const out = []; for (let k = 0; k < s.bridgePairs.length; k += 2) out.push(`${s.A.name[s.bridgePairs[k]]}>${s.A.name[s.bridgePairs[k + 1]]}`); return out; });
    assert.ok(want.size > 0);
    assert.deepEqual(new Set(got), want);
    // Far fainter than a thread within a map.
    const faint = await scene(pg, (s) => s.bridgeFade.every((f) => f <= 1));
    assert.ok(faint);
    // The name not found is counted, with both maps' commits.
    await panel(pg, "Libraries");
    const nf = await pg.locator('[data-not-found="ToyBase"]').textContent();
    // (The project was built against the commit the map was made from: the name is not found all the same.)
    assert.ok(nf.startsWith(`The map of ToyBase was made from the commit ${atlas.project.name} was built against (${LIB.base.project.commit.slice(0, 7)}), but ${lost.size} name${lost.size === 1 ? "" : "s"} that ${atlas.project.name} uses ${lostUses} time${lostUses === 1 ? "" : "s"} ${lost.size === 1 ? "was" : "were"} not found on it`), nf);
    for (const nm of lost) assert.ok(nf.includes(nm), nf);
    // Steps from this audit's main results reach into ToyBase: what they use there is lit, the
    // rest is greyed when unused declarations are.
    const st = await scene(pg, (s) => ({ steps: Array.from({ length: s.A.n }, (_, i) => s.A.steps[i]), main: s.A.main }));
    const reached = st.steps.slice(ownN).filter((x) => x != null).length;
    assert.ok(reached > 0 && reached < baseN, `${reached} of ${baseN} reached`);
    // What a declaration uses, counted across: an Own declaration that uses ToyBase.
    const user = [...want][0].split(">")[0];
    const box = await findBox(pg);
    await box.fill(user);
    await box.press("Enter");
    await card(pg).waitFor();
    const usesAcross = await scene(pg, (s, n) => { const i = s.A.find(n); return [s.A.uses(i).length, s.A.uses(i).some((j) => s.A.lib[j] === 1)]; }, user);
    assert.ok(usesAcross[1], "it uses a declaration of ToyBase");
    assert.equal((await card(pg).locator("[data-act=uses] em").textContent()).split(" ")[0], String(usesAcross[0]));
  });

  await check("a neighbour may name neighbours of its own, and the libraries shown are kept in the address", 1300, async (pg) => {
    await pg.goto(libHref());
    await pg.waitForSelector(".map-canvas[data-drawn]");
    await showLibrary(pg, "ToyBase");
    // ToyBase's map names its own part, which names ToyCore: offered once ToyBase is shown.
    await pg.locator('#pop-libraries li[data-library="ToyCore"]').waitFor();
    assert.match(await pg.locator('#pop-libraries li[data-library="ToyCore"]').textContent(), /built on by ToyBase/);
    await showLibrary(pg, "ToyCore");
    const coreN = LIB.core.names.length;
    await pg.waitForFunction((n) => document.querySelector(".map-canvas").__scene?.A.n === n, ownN + baseN + coreN);
    // ToyBase's uses of ToyCore are threads too.
    const across = await scene(pg, (s) => { let k2 = 0; for (let k = 0; k < s.bridgePairs.length; k += 2) if (s.A.lib[s.bridgePairs[k]] === 1 && s.A.lib[s.bridgePairs[k + 1]] === 2) k2++; return k2; });
    assert.ok(across > 0, "threads from ToyBase to ToyCore");
    // Three maps, each clear of the others.
    const libsAt = await scene(pg, (s) => s.A.libraries.map((L) => [L.name, L.from, L.to]));
    assert.deepEqual(libsAt.map((x) => x[0]), ["Own", "ToyBase", "ToyCore"]);
    // The address names each library with the release of the map shown.
    const withOf = () => pg.evaluate(() => new URLSearchParams(location.hash.split("?")[1] || "").get("with"));
    assert.equal(await withOf(), `ToyBase@${LIB.base.release},ToyCore@${LIB.core.release}`);
    // A permanent link opens them again, saying nothing of their releases while they are the same.
    const link = await pg.evaluate(() => location.href);
    await pg.goto("about:blank");
    await pg.goto(link);
    await pg.waitForFunction((n) => document.querySelector(".map-canvas")?.__scene?.A.n === n, ownN + baseN + coreN, { timeout: 20000 });
    assert.equal(await pg.locator("[data-library-release]").count(), 0);
  });

  await check("a link made with another release of a library's map shows the map published now, and says so", 1300, async (pg) => {
    await pg.goto(libHref(`?with=${encodeURIComponent("ToyBase@r-toybase-0000")}`));
    await pg.waitForFunction((n) => document.querySelector(".map-canvas")?.__scene?.A.n === n, ownN + baseN, { timeout: 20000 });
    await pg.locator('[data-library-release="ToyBase"]').waitFor();
    assert.equal(await pg.locator('[data-library-release="ToyBase"]').textContent(),
      `The map of ToyBase is now of release ${LIB.base.release}, not r-toybase-0000 as this link was made with.`);
    // The address now names the release shown.
    assert.equal(await pg.evaluate(() => new URLSearchParams(location.hash.split("?")[1] || "").get("with")), `ToyBase@${LIB.base.release}`);
    // A library named without a release, as in an older link, is shown as it is, with nothing said.
    await pg.goto("about:blank");
    await pg.goto(libHref("?with=ToyBase"));
    await pg.waitForFunction((n) => document.querySelector(".map-canvas")?.__scene?.A.n === n, ownN + baseN, { timeout: 20000 });
    assert.equal(await pg.locator("[data-library-release]").count(), 0);
  });

  await check("a neighbour of another revision: the names its map does not have are counted, with both commits", 1300, async (pg) => {
    // ToyBase at another commit, where two declarations Own uses were renamed.
    const used = [...new Set(LIB.outside.declarations.name.filter((n) => LIB.base.names.includes(n)))].slice(0, 2);
    const href = libVariant("revision", (d) => ({ ...d, project: { ...d.project, commit: "c".repeat(40) },
      declarations: { ...d.declarations, name: d.declarations.name.map((n) => (used.includes(n) ? n + "_renamed" : n)) } }));
    await pg.goto(href);
    await pg.waitForSelector(".map-canvas[data-drawn]");
    await showLibrary(pg, "ToyBase");
    const nf = pg.locator('[data-not-found="ToyBase"]');
    await nf.waitFor();
    const said = await nf.textContent();
    // In the words #845 uses for a map of another revision.
    const part = LIB.outside, gone = new Set([...used, "ToyBase.Order.not_on_its_map"]);
    let times = 0;
    for (let i = 0; i < ownN; i++) for (let e = part.uses.offsets[i]; e < part.uses.offsets[i + 1]; e++) if (gone.has(part.declarations.name[part.uses.targets[e]])) times++;
    assert.ok(said.startsWith(`The map of ToyBase was made from another commit of it (ccccccc) than the one ${atlas.project.name} was built against (bbbbbbb): 3 names that ${atlas.project.name} uses ${times} times were not found on it`), said);
    for (const n of used) assert.ok(said.includes(n), said);
  });

  // The outer ring (#848): the outside declarations of the libraries not shown as maps.
  await check("the outer ring is a layer, off until asked for, whose file is fetched only then", 1300, async (pg) => {
    const asked = [];
    pg.on("request", (r) => asked.push(new URL(r.url()).pathname));
    await pg.goto(libHref());
    await pg.waitForSelector(".map-canvas[data-drawn]");
    await panel(pg, "Colours and layers");
    const layer = pg.getByLabel("Outside the project");
    assert.equal(await layer.isChecked(), false, "off by default");
    await pg.waitForLoadState("networkidle");
    assert.ok(!asked.some((u) => u.endsWith("/atlas-outside.json")), "nothing before the layer is on");
    await layer.check();
    await pg.waitForFunction(() => document.querySelector(".map-canvas").__scene.state.ring?.on.length > 0);
    assert.equal(asked.filter((u) => u.endsWith("/atlas-outside.json")).length, 1);
    const part = LIB.outside, d = part.declarations;
    const ringNames = await scene(pg, (s) => s.state.ring.on.map((j) => j));
    assert.deepEqual(new Set(ringNames.map((j) => d.name[j])), new Set(d.name.filter((n, j) => d.x[j] != null)));
    assert.equal(ringNames.length, part.counts.ring);
    // A chosen declaration's links to the ring, and only its.
    const user = [...Array(ownN).keys()].find((i) => { for (let e = part.uses.offsets[i]; e < part.uses.offsets[i + 1]; e++) if (d.x[part.uses.targets[e]] != null) return true; return false; });
    const want = []; for (let e = part.uses.offsets[user]; e < part.uses.offsets[user + 1]; e++) if (d.x[part.uses.targets[e]] != null) want.push(part.uses.targets[e]);
    await pg.goto(libHref(`?decl=${encodeURIComponent(LIB.own.names[user])}`));
    await card(pg).waitFor();
    await panel(pg, "Colours and layers");
    await pg.getByLabel("Outside the project").check();
    await pg.waitForFunction(() => document.querySelector(".map-canvas").__scene.state.ring?.on.length > 0);
    assert.deepEqual(await scene(pg, (s) => s.state.ring.links.map(([, j]) => j).sort()), want.slice().sort());
  });

  await check("a point of the ring opens a card that says it is outside the project, with what uses it", 1300, async (pg) => {
    await pg.goto(libHref());
    await pg.waitForSelector(".map-canvas[data-drawn]");
    await panel(pg, "Colours and layers");
    await pg.getByLabel("Outside the project").check();
    await pg.waitForFunction(() => document.querySelector(".map-canvas").__scene.state.ring?.on.length > 0);
    await pg.keyboard.press("Escape");
    // The whole map is shown again, the ring with it.
    await frames(pg, 2);
    await pg.waitForFunction(() => !document.querySelector(".map-canvas").__scene.anim);
    const part = LIB.outside, d = part.declarations;
    const j = d.name.findIndex((n) => n.startsWith("Dep."));
    const at = await scene(pg, (s, k) => s.ringAt(s.state.ring, k), j);
    const size = await pg.locator(".map-canvas").boundingBox();
    assert.ok(at[0] > 0 && at[1] > 0 && at[0] < size.width && at[1] < size.height, `the ring is in view: ${at}`);
    const box = await pg.locator(".map-canvas").boundingBox();
    await pg.mouse.click(box.x + at[0], box.y + at[1]);
    const c = pg.locator(".ring-card");
    await c.waitFor();
    assert.equal(await c.getAttribute("data-ring"), d.name[j]);
    assert.match(await c.locator("[data-ring-says]").textContent(), /of the library Dep: outside the project, and not part of this audit\./);
    const users = []; for (let e = part.used_by.offsets[j]; e < part.used_by.offsets[j + 1]; e++) users.push(LIB.own.names[part.used_by.targets[e]]);
    assert.deepEqual(new Set(await c.locator("[data-ring-users] a").evaluateAll((as) => as.map((a) => a.title))), new Set(users));
    // Its links go to what uses it.
    assert.equal(await scene(pg, (s) => s.state.ring.links.length), users.length);
  });

  await check("the PDF and the image show the maps that are shown, each with its title, and the threads across", 1300, async (pg) => {
    await pg.goto(libHref("?with=ToyBase"));
    await pg.waitForFunction((n) => document.querySelector(".map-canvas")?.__scene?.A.n === n, ownN + baseN, { timeout: 20000 });
    const saveAs = async (name) => {
      const [dl] = await Promise.all([pg.waitForEvent("download"), pg.getByRole("button", { name }).click()]);
      return { bytes: fs.readFileSync(await dl.path()), P: await pg.evaluate(() => document.querySelector(".map-canvas").__picture.picture) };
    };
    const pdf = await saveAs("Save the map as a PDF"), png = await saveAs("Save the map as an image");
    for (const { P } of [pdf, png]) {
      const texts = P.texts.map((t) => t.s);
      assert.ok(texts.includes(atlas.project.name) && texts.includes(LIB.base.project.name), texts.join(" | "));
      // Every point of both maps is drawn (the points layer), and the threads across.
      const discs = P.layers.filter((L) => L.shape === "disc").map((L) => L.groups.reduce((s, g) => s + g.items.length, 0));
      assert.ok(discs.includes(ownN + baseN), `points: ${discs}`);
    }
    const doc = await pdfjs.getDocument({ data: new Uint8Array(pdf.bytes), isEvalSupported: false, verbosity: 0 }).promise;
    const words = (await (await doc.getPage(1)).getTextContent()).items.map((t) => t.str).join("");
    assert.ok(words.includes(LIB.base.project.name), words.slice(0, 200));
    await doc.destroy();
  });

  // Under this audit's title its own counts; every other map named with its own, never a total.
  const ownDoc = JSON.parse(fs.readFileSync(path.join(LIB.ownDir, "data/atlas.json"), "utf8"));
  const baseDoc = JSON.parse(fs.readFileSync(path.join(LIB.baseDir, "data/atlas.json"), "utf8"));
  const besideSaid = `Beside it: ToyBase (${fmtN(baseDoc.counts.declarations)} declarations, ${fmtN(baseDoc.counts.dependencies)} dependencies, commit ${LIB.base.project.commit.slice(0, 7)})`;
  await check("with a neighbour shown, the header, the panel, the caption and the files keep each map's own counts", 1300, async (pg) => {
    await pg.goto(libHref("?with=ToyBase"));
    await pg.waitForFunction((n) => document.querySelector(".map-canvas")?.__scene?.A.n === n, ownN + baseN, { timeout: 20000 });
    const own = `${fmtN(ownDoc.counts.declarations)} declarations · ${fmtN(ownDoc.counts.dependencies)} dependencies`;
    assert.equal((await pg.locator("header.title .counts").textContent()).trim(), own);
    await panel(pg, "Libraries");
    const made = await pg.locator("#pop-libraries [data-library-made]").allTextContents();
    assert.equal(made[0], `This audit's map: ${fmtN(ownDoc.counts.declarations)} declarations, ${fmtN(ownDoc.counts.dependencies)} dependencies.`);
    assert.equal(made[1], `Its own map, of ${LIB.base.project.repository} at commit ${LIB.base.project.commit.slice(0, 7)}, release ${LIB.base.release}: ${fmtN(baseDoc.counts.declarations)} declarations, ${fmtN(baseDoc.counts.dependencies)} dependencies. It carries none of this audit's claims or statuses.`);
    // The threads between the pair, labelled, as many as are drawn.
    const drawn = await scene(pg, (s) => s.bridgePairs.length / 2);
    const plural = (n, w) => `${fmtN(n)} ${w}${n === 1 ? "" : "s"}`;
    assert.equal(await pg.locator('#pop-libraries [data-threads="ToyBase"]').textContent(),
      `${plural(drawn, "thread")} from ${ownDoc.project.name} to ToyBase: ${drawn === 1 ? "a use" : "uses"} of ToyBase's declarations.`);
    // The card's sentence has its spaces.
    const box = await findBox(pg);
    await box.fill(LIB.base.names[3]);
    await box.press("Enter");
    await card(pg).waitFor();
    assert.equal(await card(pg).locator("[data-outside-library]").textContent(),
      `In the map of ToyBase, ${LIB.base.project.repository} at commit ${LIB.base.project.commit.slice(0, 7)}, the one ${ownDoc.project.name} was built against: outside this audit's project, it carries none of this audit's claims or statuses.`);
    // The presentation caption: this audit's counts, then the other map with its own.
    await pg.goto(libHref("?with=ToyBase&present"));
    await pg.waitForFunction((n) => document.querySelector(".map-canvas")?.__scene?.A.n === n, ownN + baseN, { timeout: 20000 });
    const spans = await pg.locator("[data-caption] > span").allTextContents();
    assert.ok(spans.some((t) => t.startsWith(own)), spans.join(" | "));
    assert.equal(await pg.locator("[data-caption-beside]").textContent(), besideSaid);
    // The files: this audit's release and commit, the neighbour named with its commit.
    await pg.goto(libHref("?with=ToyBase"));
    await pg.waitForFunction((n) => document.querySelector(".map-canvas")?.__scene?.A.n === n, ownN + baseN, { timeout: 20000 });
    const save = async (name) => { const [dl] = await Promise.all([pg.waitForEvent("download"), pg.getByRole("button", { name }).click()]); return fs.readFileSync(await dl.path()); };
    const png = pngText(await save("Save the map as an image"));
    assert.equal(png["machinechecked:release"], release);
    assert.equal(png["machinechecked:commit"], ownDoc.project.commit);
    assert.equal(png["machinechecked:neighbours"], `ToyBase ${LIB.base.project.commit}`);
    assert.equal(png.Description, `${own}${ownDoc.project.repository ? ` · ${ownDoc.project.repository}` : ""}. ${besideSaid}`);
    const doc = await pdfjs.getDocument({ data: new Uint8Array(await save("Save the map as a PDF")), isEvalSupported: false, verbosity: 0 }).promise;
    const { info } = await doc.getMetadata();
    assert.equal(info.Custom?.MachineCheckedRelease, release);
    assert.equal(info.Custom?.MachineCheckedCommit, ownDoc.project.commit);
    assert.equal(info.Custom?.MachineCheckedNeighbours, `ToyBase ${LIB.base.project.commit}`);
    const words = (await (await doc.getPage(1)).getTextContent()).items.map((t) => t.str).join("").replace(/\s+/g, "");
    assert.ok(words.includes(besideSaid.replace(/\s+/g, "")), words);
    await doc.destroy();
  });

  // Every map shown is fitted in the room the title, the tools and an open panel leave, and no
  // map's title covers them.
  for (const width of [1440, 390]) {
    await check(`with neighbours shown, every map is in the free room and its title clear of the interface, ${width} wide`, width, async (pg) => {
      await pg.goto(libHref("?with=ToyBase,ToyCore"));
      await pg.waitForFunction((n) => document.querySelector(".map-canvas")?.__scene?.A.n === n, ownN + baseN + LIB.core.names.length, { timeout: 20000 });
      await panel(pg, "Libraries");
      await frames(pg, 3);
      await pg.waitForFunction(() => !document.querySelector(".map-canvas").__scene.anim);
      await frames(pg, 2);
      const c = await pg.locator(".map-canvas").boundingBox();
      const rel = (b) => ({ l: b.x - c.x, t: b.y - c.y, r: b.x + b.width - c.x, b: b.y + b.height - c.y });
      const ui = [];
      for (const sel of ["header.title h1", "header.title .eyebrow", "header.title .counts", "header.title .tools", "#pop-libraries"]) {
        const b = await pg.locator(sel).first().boundingBox();
        if (b) ui.push([sel, rel(b)]);
      }
      const meets = (a, b) => a.l < b.r && a.r > b.l && a.t < b.b && a.b > b.t;
      const titles = await pg.locator(".map-labels .l-title").evaluateAll((ls) => ls.map((l) => { const b = l.getBoundingClientRect(); return [l.textContent, b.x, b.y, b.width, b.height]; }));
      for (const [text, x, y, w, h] of titles) for (const [sel, u] of ui) assert.ok(!meets(rel({ x, y, width: w, height: h }), u), `${text} is under ${sel}`);
      // The free room: right of the title block and the panel, or below them.
      const lb = ui.reduce((u, [, b]) => ({ r: Math.max(u.r, b.r), b: Math.max(u.b, b.b) }), { r: 0, b: 0 });
      const centres = await scene(pg, (s) => s.A.libraries.map((L) => {
        let x = 0, y = 0;
        for (let i = L.from; i < L.to; i++) { const [px, py] = s.toScreen(i); x += px; y += py; }
        return [L.name, x / (L.to - L.from), y / (L.to - L.from)];
      }));
      for (const [name, x, y] of centres) {
        assert.ok(x > 0 && y > 0 && x < c.width && y < c.height, `${name} is on the screen: ${x}, ${y}`);
        assert.ok(x > lb.r || y > lb.b, `${name}'s centre (${x}, ${y}) is clear of the title, the tools and the panel (${lb.r}, ${lb.b})`);
      }
    });
  }

  await check("the outer ring names its libraries and modules, and its row says how much it shows", 1300, async (pg) => {
    await pg.goto(libHref());
    await pg.waitForSelector(".map-canvas[data-drawn]");
    await panel(pg, "Colours and layers");
    await pg.getByLabel("Outside the project").check();
    await pg.waitForFunction(() => document.querySelector(".map-canvas").__scene.state.ring?.on.length > 0);
    const part = LIB.outside, others = part.libraries.filter((L) => !L.neighbour);
    const plural = (n, one, many) => `${fmtN(n)} ${n === 1 ? one : many}`;
    assert.equal((await pg.locator("[data-ring-layer]").textContent()).trim(),
      `Outside the project: ${plural(part.counts.ring, "declaration", "declarations")} of ${plural(others.length, "library", "libraries")}`);
    await pg.keyboard.press("Escape");
    await frames(pg, 2);
    await pg.waitForFunction(() => !document.querySelector(".map-canvas").__scene.anim);
    await frames(pg, 2);
    const named = await pg.locator(".map-labels .l-ring").allTextContents();
    const groups = new Set(others.flatMap((L) => [L.name, ...(L.modules.length > 1 ? L.modules.map((m) => m.name) : [])]));
    assert.ok(named.length > 0, "the ring's groups are named");
    for (const t of named) assert.ok(groups.has(t), `${t} is a library or module of the ring`);
    // Dimmer than the clusters' names.
    const [ring, cluster] = await pg.evaluate(() => [".l-ring", ".l-cluster"].map((s) => getComputedStyle(document.querySelector(`.map-labels ${s}`)).color));
    assert.notEqual(ring, cluster);
  });

  // A ring at scale: a map of 600 declarations with 3,000 outside it, of five libraries, one of
  // them nine tenths of the ring (fixtures/ring_site.py).
  const WIDE = (() => {
    const site = path.join(root, `${dir}-ring`);
    fs.cpSync(path.join(root, dir), site, { recursive: true });
    const made = spawnSync(python, [new URL("./fixtures/ring_site.py", import.meta.url).pathname, site],
      { encoding: "utf8", env: { ...process.env, PYTHONPATH: ENGINE }, maxBuffer: 1 << 26 });
    assert.equal(made.status, 0, made.stderr);
    const part = JSON.parse(made.stdout);
    // The same part without the middles of the arcs: the reader finds them from the order.
    const bare = path.join(root, `${dir}-ring-bare`);
    fs.cpSync(site, bare, { recursive: true });
    const strip = (o) => { for (const k of ["x", "y", "apart_x", "apart_y"]) delete o[k]; };
    const p2 = JSON.parse(JSON.stringify(part));
    for (const L of p2.libraries) { strip(L); for (const m of L.modules) strip(m); }
    fs.writeFileSync(path.join(bare, "data/atlas-outside.json"), JSON.stringify(p2));
    return { part, n: JSON.parse(fs.readFileSync(path.join(site, "data/atlas.json"), "utf8")).declarations.name.length };
  })();
  const ringOn = async (pg, href) => {
    await pg.goto(href);
    await pg.waitForSelector(".map-canvas[data-drawn]");
    await panel(pg, "Colours and layers");
    await pg.getByLabel("Outside the project").check();
    await pg.waitForFunction(() => document.querySelector(".map-canvas").__scene.state.ring?.on.length > 0);
    await pg.keyboard.press("Escape");
    await frames(pg, 2);
    await pg.waitForFunction(() => !document.querySelector(".map-canvas").__scene.anim);
    await frames(pg, 2);
  };

  for (const look of ["dark", "light"]) {
    await check(`at overview the ring is a quiet band, below the map and clear of the ground, with its gaps, ${look}`, 1440, async (pg) => {
      await ringOn(pg, `${origin}/${dir}-ring/#/r/${release}/map?theme=${look}`);
      const geo = await scene(pg, (s, n) => {
        const R = s.state.ring, o = s.toScreenXY ? s.toScreenXY(0, 0) : [(0 - s.view.cx) * s.view.scale + s.w / 2, (0 - s.view.cy) * s.view.scale + s.h / 2];
        let rin = Infinity, rout = 0, rmap = 0;
        for (const j of R.on) { const [x, y] = s.ringAt(R, j), d = Math.hypot(x - o[0], y - o[1]); rin = Math.min(rin, d); rout = Math.max(rout, d); }
        for (let i = 0; i < n; i++) { const [x, y] = s.toScreen(i); rmap = Math.max(rmap, Math.hypot(x - o[0], y - o[1])); }
        // The middle of each gap between two libraries' arcs.
        // (An arc's points are in rows outwards: its ends are its points furthest round.)
        const gaps = [], libs = R.groups.filter((g) => !g.module), at = (j) => Math.atan2(R.y[j], R.x[j]);
        const wrap = (t) => Math.atan2(Math.sin(t), Math.cos(t));
        const ends = libs.map((g) => {
          const m = at(g.items[g.items.length >> 1]);
          let lo = 0, hi = 0;
          for (const j of g.items) { const t = wrap(at(j) - m); lo = Math.min(lo, t); hi = Math.max(hi, t); }
          return [m + lo, m + hi];
        });
        for (let k = 0; k + 1 < libs.length; k++) {
          const a = ends[k][1], b = ends[k + 1][0];
          gaps.push(a + wrap(b - a) / 2);
        }
        return { o, rin, rout, rmap, gaps };
      }, WIDE.n);
      // The picture of the canvas alone: no names, no panels.
      await pg.addStyleTag({ content: ".map-labels, .hud, .col { visibility: hidden !important }" });
      await frames(pg, 2);
      const shot = (await pg.locator(".map-canvas").screenshot()).toString("base64");
      const L = await pg.evaluate(async ([b64, g]) => {
        const img = new Image();
        img.src = "data:image/png;base64," + b64;
        await img.decode();
        const c = document.createElement("canvas");
        c.width = img.width; c.height = img.height;
        const x = c.getContext("2d");
        x.drawImage(img, 0, 0);
        const d = x.getImageData(0, 0, c.width, c.height).data, lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
        const sum = { band: [0, 0], middle: [0, 0], ground: [0, 0], gap: [0, 0] };
        const inGap = (px, py, r) => { const t = Math.atan2(py - g.o[1], px - g.o[0]); return g.gaps.some((a) => Math.abs(Math.atan2(Math.sin(t - a), Math.cos(t - a))) * r <= 3); };
        for (let py = 0; py < c.height; py++) for (let px = 0; px < c.width; px++) {
          const r = Math.hypot(px - g.o[0], py - g.o[1]);
          const where = r >= g.rin && r <= g.rout ? (inGap(px, py, r) ? "gap" : "band") : r <= g.rmap / 3 ? "middle" : (r >= g.rout + 6 && r <= g.rout + 14) || (r >= g.rin - 14 && r <= g.rin - 6) ? "ground" : null;
          if (!where) continue;
          const k = 4 * (py * c.width + px);
          sum[where][0] += 0.2126 * lin(d[k]) + 0.7152 * lin(d[k + 1]) + 0.0722 * lin(d[k + 2]); sum[where][1]++;
        }
        return Object.fromEntries(Object.entries(sum).map(([k, [v, n]]) => [k, v / n]));
      }, [shot, geo]);
      // Measured as each region's difference from the ground just inside and outside the band (the
      // ground is shaded, so it is taken where the band is): light on the dark look, dark on paper.
      const lift = (v) => Math.abs(v - L.ground), band = lift(L.band), middle = lift(L.middle), gap = lift(L.gap);
      console.log(`  ${look}: band ${band.toFixed(5)} (${(band / middle).toFixed(2)} of the middle ${middle.toFixed(5)}), gaps ${gap.toFixed(5)}, ground ${L.ground.toFixed(4)}`);
      assert.ok(band >= RING_BAND[0] * middle && band <= RING_BAND[1] * middle,
        `the band (${band.toFixed(5)}) is between ${RING_BAND[0]} and ${RING_BAND[1]} of the map's middle third (${middle.toFixed(5)})`);
      assert.ok(geo.gaps.length === 4, `${geo.gaps.length} gaps`);
      assert.ok(gap <= RING_GAP * band, `across the gaps between libraries (${gap.toFixed(5)}) the band falls to the ground (band ${band.toFixed(5)})`);
    });
  }

  for (const [which, sub] of [["the middles the part gives", ""], ["middles found from the order", "-bare"]]) {
    await check(`at scale the ring names every library outside it, none over another, modules only beside their libraries (${which})`, 1300, async (pg) => {
      await ringOn(pg, `${origin}/${dir}-ring${sub}/#/r/${release}/map`);
      const libsOf = WIDE.part.libraries.filter((L) => !L.neighbour);
      const boxes = await pg.locator(".map-labels .l-ring, .map-labels .l-cluster").evaluateAll((ls) => ls.map((l) => { const b = l.getBoundingClientRect(); return { text: l.textContent, ring: l.classList.contains("l-ring"), module: l.classList.contains("l-ring-module"), l: b.left, r: b.right, t: b.top, b: b.bottom }; }));
      const ring = boxes.filter((b) => b.ring);
      assert.deepEqual(new Set(ring.filter((b) => !b.module).map((b) => b.text)), new Set(libsOf.map((L) => L.name)), "every library is named");
      const meets = (a, b) => a.l < b.r && a.r > b.l && a.t < b.b && a.b > b.t;
      for (const a of ring) for (const b of boxes) if (a !== b) assert.ok(!meets(a, b), `${a.text} meets ${b.text}`);
      // A module is named only beside its library, and outside the ring.
      const modules = new Map(libsOf.flatMap((L) => L.modules.map((m) => [m.name, L.name])));
      for (const b of ring.filter((x) => x.module)) assert.ok(modules.has(b.text), b.text);
      const geo = await scene(pg, (s) => { const R = s.state.ring, o = [(0 - s.view.cx) * s.view.scale + s.w / 2, (0 - s.view.cy) * s.view.scale + s.h / 2], c = document.querySelector(".map-canvas").getBoundingClientRect();
        let rout = 0; for (const j of R.on) { const [x, y] = s.ringAt(R, j); rout = Math.max(rout, Math.hypot(x - o[0], y - o[1])); } return { ox: o[0] + c.left, oy: o[1] + c.top, rout }; });
      for (const b of ring) {
        const nx = Math.max(b.l, Math.min(geo.ox, b.r)), ny = Math.max(b.t, Math.min(geo.oy, b.b));
        assert.ok(Math.hypot(nx - geo.ox, ny - geo.oy) >= geo.rout - 1, `${b.text} is outside the ring`);
      }
      // The library that is nine tenths of the ring is named near the middle of its arc.
      const vast = libsOf.find((L) => L.name === "Vast");
      const want = await scene(pg, (s, f) => { const R = s.state.ring, mid = f; return Math.atan2(R.y[mid], R.x[mid]); }, vast.from + (vast.size >> 1));
      const vb = ring.find((b) => b.text === "Vast"), got = Math.atan2((vb.t + vb.b) / 2 - geo.oy, (vb.l + vb.r) / 2 - geo.ox);
      assert.ok(Math.abs(Math.atan2(Math.sin(got - want), Math.cos(got - want))) < 0.35, `Vast at ${got.toFixed(2)}, its arc's middle at ${want.toFixed(2)}`);
      // The files show the same names.
      const [dl] = await Promise.all([pg.waitForEvent("download"), pg.getByRole("button", { name: "Save the map as an image" }).click()]);
      await dl.path();
      const texts = await pg.evaluate(() => document.querySelector(".map-canvas").__picture.picture.texts.map((t) => t.s));
      for (const L of libsOf) assert.ok(texts.includes(L.name.toUpperCase()), `${L.name} in the image: ${texts.join(" | ")}`);
    });
  }

  await check("the outer ring is in the files when it is drawn", 1300, async (pg) => {
    await pg.goto(libHref());
    await pg.waitForSelector(".map-canvas[data-drawn]");
    await panel(pg, "Colours and layers");
    await pg.getByLabel("Outside the project").check();
    await pg.waitForFunction(() => document.querySelector(".map-canvas").__scene.state.ring?.on.length > 0);
    const [dl] = await Promise.all([pg.waitForEvent("download"), pg.getByRole("button", { name: "Save the map as an image" }).click()]);
    await dl.path();
    const rings = await pg.evaluate(() => document.querySelector(".map-canvas").__picture.picture.layers
      .filter((L) => L.shape === "disc").flatMap((L) => L.groups).filter((g) => g.ring).reduce((s, g) => s + g.items.length, 0));
    assert.equal(rings, LIB.outside.counts.ring);
  });

  await check("with a neighbour shown, the release comparison marks this audit's map only", 1300, async (pg) => {
    const cmp = LIB.own.changes;
    await pg.goto(libHref(`?with=ToyBase&since=${cmp.from.release}`));
    await pg.waitForFunction((n) => document.querySelector(".map-canvas")?.__scene?.A.n === n, ownN + baseN, { timeout: 20000 });
    await pg.waitForSelector(".map-view[data-changes=on]");
    const marks = await scene(pg, (s) => [...s.state.changes.marks].map(([i, m]) => [s.A.name[i], m.kind, s.A.lib[i]]));
    assert.ok(marks.length > 0);
    assert.ok(marks.every(([, , lib]) => lib === 0), "marks on this map only");
    assert.deepEqual(new Set(marks.filter(([, k]) => k === "added").map(([n]) => n)), new Set(cmp.added.map((i) => LIB.own.names[i])));
  });

  for (const [name, change, said] of [
    ["missing", null, "could not be shown: " ],
    ["schema", (d) => ({ ...d, declarations: { ...d.declarations, x: d.declarations.x.slice(1) } }), "does not match the atlas document's schema: its column x is not as an atlas document has it"],
    ["form", (d) => ({ ...d, schema: "something/else@9" }), "does not match the atlas document's schema"],
  ]) {
    await check(`a neighbour's map that ${name === "missing" ? "cannot be fetched" : "does not match the schema"} is said, and nothing of it is drawn (${name})`, 1300, async (pg) => {
      await pg.goto(libVariant(name, change));
      await pg.waitForSelector(".map-canvas[data-drawn]");
      await showLibrary(pg, "ToyBase");
      const err = pg.locator('#pop-libraries li[data-library="ToyBase"] [data-library-error]');
      await err.waitFor();
      const text = await err.textContent();
      assert.ok(text.startsWith("The map of ToyBase could not be shown: ") && text.includes(said) && text.endsWith("Nothing of it is drawn."), text);
      assert.equal(await scene(pg, (s) => s.A.n), ownN);
      assert.equal(await pg.locator('#pop-libraries li[data-library="ToyBase"] button').getAttribute("aria-pressed"), "false");
    });
  }

  await check("in an independent review a neighbour's map is Lean like this audit's own: nothing of it before the queue is done", 1300, async (pg) => {
    const own = path.join(root, `${dir}-libs-review`);
    fs.cpSync(path.join(root, reviewDir), own, { recursive: true });
    for (const f of ["data/atlas.json", "data/atlas-text.json", "data/atlas-outside.json", "data/atlas-changes/0.json"]) {
      fs.mkdirSync(path.dirname(path.join(own, f)), { recursive: true });
      fs.copyFileSync(path.join(LIB.ownDir, f), path.join(own, f));
    }
    const ix = JSON.parse(fs.readFileSync(path.join(own, "data/index.json"), "utf8"));
    ix.atlas_outside = "data/atlas-outside.json";
    fs.writeFileSync(path.join(own, "data/index.json"), JSON.stringify(ix));
    const asked = [];
    pg.on("request", (r) => asked.push(new URL(r.url()).pathname));
    await keepWork(pg, reviewWork(["T:thm:bound"]));
    await pg.goto(`${origin}/${dir}-libs-review/#/r/${release}/map?with=ToyBase`);
    await pg.locator("[data-map-closed]").waitFor();
    await pg.waitForLoadState("networkidle");
    const mapped = (u) => /\/data\/atlas|^\/lib-(base|core)\//.test(u);
    assert.ok(!asked.some(mapped), "nothing of any map: " + asked.filter(mapped));
    // With a verdict for every unit the maps open, the neighbour's with them.
    await pg.evaluate((w) => localStorage.setItem("prooflens-review:toy-paper", w), JSON.stringify(reviewWork(["T:thm:bound", "T:thm:even-add"])));
    await pg.reload();
    await pg.waitForFunction((n) => document.querySelector(".map-canvas")?.__scene?.A.n === n, ownN + baseN, { timeout: 20000 });
  });

  await check("a neighbour's map stored in parts is read part by part from its own site, and joined", 1300, async (pg) => {
    // ToyBase's map in parts, split by the engine's own writer, chunks of eight.
    const href = libVariant("split", undefined);
    const base = path.join(root, "lib-base-split");
    const made = spawnSync(python, ["-c", `
import json, sys
from pathlib import Path
from prooflens import atlas
from prooflens.util import write_json
site = Path(sys.argv[1]); data = site / "data"
doc = json.loads((data / "atlas.json").read_text()); text = json.loads((data / "atlas-text.json").read_text())
first, index, parts = atlas.split(doc, text, 8)
for p, part in parts.items():
    write_json(site / p, part, indent=None)
write_json(data / "atlas.json", first, indent=None)
write_json(data / "atlas-text.json", index, indent=None)
`, base], { encoding: "utf8", env: { ...process.env, PYTHONPATH: ENGINE } });
    assert.equal(made.status, 0, made.stderr);
    const asked = [];
    pg.on("request", (r) => asked.push(new URL(r.url()).pathname));
    await pg.goto(href);
    await pg.waitForSelector(".map-canvas[data-drawn]");
    await showLibrary(pg, "ToyBase");
    await pg.waitForFunction((n) => document.querySelector(".map-canvas").__scene?.A.n === n, ownN + baseN);
    // Every chunk of its names was fetched, each from its own site.
    const chunks = Math.ceil(baseN / 8);
    assert.equal(asked.filter((u) => u.startsWith("/lib-base-split/data/atlas/names/")).length, chunks);
    assert.deepEqual(new Set(await scene(pg, (s, n) => s.A.name.slice(n), ownN)), new Set(LIB.base.names));
    // The threads join it as before.
    assert.ok(await scene(pg, (s) => s.bridgePairs.length > 0));
    // A card of it fetches one chunk of its statements.
    const box = await findBox(pg);
    await box.fill(LIB.base.names[20]);
    await box.press("Enter");
    await card(pg).locator("pre.statement").waitFor();
    assert.equal(asked.filter((u) => u.startsWith("/lib-base-split/data/atlas/text/")).length, 1);
  });

  await check("a part of a neighbour's map from another build is refused, and nothing of it is drawn", 1300, async (pg) => {
    const href = libVariant("split-stale", undefined);
    const base = path.join(root, "lib-base-split-stale");
    const made = spawnSync(python, ["-c", `
import json, sys
from pathlib import Path
from prooflens import atlas
from prooflens.util import write_json
site = Path(sys.argv[1]); data = site / "data"
doc = json.loads((data / "atlas.json").read_text()); text = json.loads((data / "atlas-text.json").read_text())
first, index, parts = atlas.split(doc, text, 8)
for p, part in parts.items():
    write_json(site / p, {**part, "release": "r-another-build"} if p.endswith("names/1.json") else part, indent=None)
write_json(data / "atlas.json", first, indent=None)
write_json(data / "atlas-text.json", index, indent=None)
`, base], { encoding: "utf8", env: { ...process.env, PYTHONPATH: ENGINE } });
    assert.equal(made.status, 0, made.stderr);
    await pg.goto(href);
    await pg.waitForSelector(".map-canvas[data-drawn]");
    await showLibrary(pg, "ToyBase");
    const err = pg.locator('#pop-libraries li[data-library="ToyBase"] [data-library-error]');
    await err.waitFor();
    assert.match(await err.textContent(), /release r-another-build, not to this map's release r-toybase-0001/);
    assert.equal(await scene(pg, (s) => s.A.n), ownN);
  });

  await check("a neighbour's declarations carry no status of this audit, and no count of its claims includes them", 1300, async (pg) => {
    await pg.goto(libHref("?with=ToyBase&color=claim"));
    await pg.waitForFunction((n) => document.querySelector(".map-canvas")?.__scene?.A.n === n, ownN + baseN, { timeout: 20000 });
    // This audit's two claims name declarations of its own map; ToyBase's are at most used by them.
    const kinds = await scene(pg, (s) => Array.from({ length: s.A.n }, (_, i) => s.state.claimKind?.[i] ?? null));
    assert.ok(kinds.slice(0, ownN).some((k) => k && k !== "support"), "this audit's claims are drawn");
    assert.ok(kinds.slice(ownN).every((k) => k == null || k === "support"), `a neighbour's declaration has a claim's status: ${kinds.slice(ownN)}`);
    // Each cluster's count of claims: this audit's clusters only.
    await panel(pg, "Clusters");
    const rows = await pg.locator(".clusters li").evaluateAll((ls) => ls.map((l) => l.textContent));
    assert.ok(rows.some((t) => /· \d+ claims?/.test(t)), "this audit's clusters count its claims");
    const theirs = rows.filter((t) => LIB.base.clusters.some((c) => t.includes(c)));
    assert.ok(theirs.length > 0);
    for (const t of theirs) assert.ok(!/· \d+ claims?/.test(t), `a ToyBase cluster counts this audit's claims: ${t}`);
    // A declaration of ToyBase that a claim's declaration uses: no status and no claim on its card.
    const used = await scene(pg, (s, n) => { const i = s.A.find("Own.Bounds.d4"); return s.A.uses(i).filter((j) => j >= n).map((j) => s.A.name[j]); }, ownN);
    assert.ok(used.length > 0);
    await pg.keyboard.press("Escape");
    const box = await findBox(pg);
    await box.fill(used[0]);
    await box.press("Enter");
    await card(pg).waitFor();
    assert.equal(await card(pg).locator("[data-status], [data-claim]").count(), 0);
  });

  await check("the ring's strings are shown as text, never as markup", 1300, async (pg) => {
    // A library's name is short markup, so that its name fits beside the ring at this width in any
    // font; the declaration's name, on its card, is the longer one that would run a script.
    const lib = "<b>Dep</b>", html = '<img src="x" onerror="window.__pwned = 1"><b>bold</b>';
    const own = path.join(root, `${dir}-libs-ringhtml`);
    fs.cpSync(LIB.ownDir, own, { recursive: true });
    const pf = path.join(own, "data/atlas-outside.json"), part = JSON.parse(fs.readFileSync(pf, "utf8"));
    const L = part.libraries.find((x) => x.name === "Dep"), j = L.from;
    L.name = lib;
    part.declarations.name[j] = html;
    fs.writeFileSync(pf, JSON.stringify(part));
    await pg.goto(`${origin}/${dir}-libs-ringhtml/#/r/${release}/map`);
    await pg.waitForSelector(".map-canvas[data-drawn]");
    await panel(pg, "Colours and layers");
    await pg.getByLabel("Outside the project").check();
    await pg.waitForFunction(() => document.querySelector(".map-canvas").__scene.state.ring?.on.length > 0);
    // The panel is closed, so that nothing of the interface covers the ring where its names go.
    await pg.getByRole("button", { name: "Colours and layers" }).click();
    await pg.locator("#pop-colours").waitFor({ state: "detached" });
    await pg.waitForFunction(() => !document.querySelector(".map-canvas").__scene.anim);
    // The ring's names are placed once the view has settled: wait for them, not for a time.
    await pg.waitForFunction((t) => [...document.querySelectorAll(".map-labels .l-ring")].some((l) => l.textContent === t), lib);
    const at = await scene(pg, (s, k) => s.ringAt(s.state.ring, k), j);
    const b = await pg.locator(".map-canvas").boundingBox();
    await pg.mouse.click(b.x + at[0], b.y + at[1]);
    const c = pg.locator(".ring-card");
    await c.waitFor();
    assert.equal(await c.getAttribute("data-ring"), html);
    const said = await c.textContent();
    assert.ok(said.includes(html) && said.includes(`of the library ${lib}`), said);
    assert.equal(await pg.locator(".map-labels img, .map-labels b, .ring-card img, .ring-card b").count(), 0);
    assert.equal(await pg.evaluate(() => window.__pwned), undefined);
  });

  await check("a neighbour's strings are shown as text, never as markup", 1300, async (pg) => {
    const html = '<img src="x" onerror="window.__pwned = 1"><b>bold</b>';
    await pg.goto(libVariant("html", (d) => ({ ...d, project: { ...d.project, name: html, repository: html },
      clusters: { ...d.clusters, list: d.clusters.list.map((c, k) => (k ? c : { ...c, label: html })) } })));
    await pg.waitForSelector(".map-canvas[data-drawn]");
    await showLibrary(pg, "ToyBase");
    await pg.waitForFunction((n) => document.querySelector(".map-canvas").__scene?.A.n === n, ownN + baseN);
    await frames(pg, 3);
    assert.ok((await pg.locator(".map-labels .l-title").allTextContents()).includes(html), "the title, as text");
    assert.equal(await pg.locator(".map-labels img, .map-labels b, #pop-libraries img, #pop-libraries b").count(), 0);
    assert.ok((await pg.locator('#pop-libraries li[data-library="ToyBase"] [data-library-made]').textContent()).includes(html));
    assert.equal(await pg.evaluate(() => window.__pwned), undefined);
  });

  // ---- what changed since an earlier release (#825) --------------------------------------
  // The map and its comparison, made by the engine's own code (fixtures/changes_site.py) from a
  // seeded synthetic project at two releases, into a copy of the toy's site.
  const changesSite = (name, chunk) => {
    const to = path.join(root, `${dir}-${name}`);
    fs.cpSync(path.join(root, dir), to, { recursive: true });
    const made = spawnSync(python, [new URL("./fixtures/changes_site.py", import.meta.url).pathname, to, String(chunk), "7"],
      { encoding: "utf8", env: process.env, maxBuffer: 1 << 26 });
    assert.equal(made.status, 0, made.stderr);
    const out = JSON.parse(made.stdout);
    const read = (p) => JSON.parse(fs.readFileSync(path.join(to, p), "utf8"));
    const first = read("data/atlas.json");
    const names = first.form === "split" ? first.parts.names.flatMap((p) => read(p).name) : first.declarations.name;
    return { to, cmp: out.comparison, older: out.older, names, index: read("data/index.json") };
  };
  const CH = changesSite("changes", 0);
  const chHref = (q = "") => `${origin}/${dir}-changes/#/r/${release}/map${q}`;
  const FROM = CH.cmp.from.release;
  const WORDS = { statement: "its statement changed", proof: "only its proof changed", source: "only its source text changed" };

  await check("the map compares itself with an earlier release chosen from those the engine compared", 1300, async (pg) => {
    const asked = [];
    pg.on("request", (r) => asked.push(new URL(r.url()).pathname));
    await pg.goto(chHref());
    await pg.waitForSelector(".map-canvas[data-drawn]");
    await pg.waitForLoadState("networkidle");
    assert.ok(!asked.some((u) => u.includes("/data/atlas-changes/")), "nothing of a comparison before one is chosen");
    await panel(pg, "What changed");
    // The releases, newest first; one the map cannot be compared with says why.
    assert.deepEqual(await pg.locator("#pop-changes [data-since]").evaluateAll((bs) => bs.map((b) => [b.dataset.since, b.disabled])),
      CH.index.atlas_changes.map((e) => [e.from, !e.path]));
    assert.equal(CH.index.atlas_changes.length, 3);
    assert.equal((await pg.locator("#pop-changes [data-unavailable]").textContent()).trim(), CH.index.atlas_changes.find((e) => e.unavailable).unavailable);
    await pg.locator(`#pop-changes [data-since="${FROM}"]`).click();
    await pg.waitForSelector(".map-view[data-changes=on]");
    assert.deepEqual(asked.filter((u) => u.includes("/data/atlas-changes/")).map((u) => u.split("/data/")[1]), ["atlas-changes/0.json"], "one file");
    assert.match(await pg.evaluate(() => location.hash), new RegExp(`^#/r/${release}/map\\?.*since=${FROM}`));
    // Every mark the comparison gives is drawn, each kind with its own shape in the legend.
    const drawn = await scene(pg, (s) => ({ marks: [...s.state.changes.marks].map(([i, m]) => [i, m.kind]), reached: s.state.changes.reached.size, removed: s.state.changes.removed.length }));
    const want = [...CH.cmp.added.map((i) => [i, "added"]), ...CH.cmp.changed.map((c) => [c.i, "changed"]), ...CH.cmp.moved.map((m) => [m.i, "moved"])];
    assert.deepEqual(new Set(drawn.marks.map(String)), new Set(want.map(String)));
    assert.equal(drawn.removed, CH.cmp.removed.length);
    assert.equal(drawn.reached, CH.cmp.reached.filter((i) => !want.some(([j]) => j === i)).length);
    const icons = await pg.locator("[data-changes-legend] path").evaluateAll((ps) => ps.map((p) => p.getAttribute("d")));
    assert.equal(new Set(icons).size, 5, "five marks, five shapes");
    assert.equal((await pg.locator("[data-changes-note]").textContent()).trim(), CH.cmp.note);
    // The claims a change reopens, each a link to the claim.
    const claimLinks = await pg.locator("[data-changes-claims] a").evaluateAll((as) => as.map((a) => a.getAttribute("href")));
    assert.deepEqual(claimLinks, CH.cmp.claims_reopened.map((id) => { const c = CH.index.claims.find((x) => x.id === id); return `#/r/${release}/read/${encodeURIComponent(c.paper)}/${encodeURIComponent(id)}`; }));
    // Removed declarations are listed by their own names.
    assert.deepEqual(await pg.locator("[data-changes-removed] code").allTextContents(), CH.cmp.removed.map((r) => r.name));
    // A count per cluster in the comparison's own order, a cluster only the earlier map had
    // among them, marked as no longer in the map.
    const later = new Set((await scene(pg, (s) => s.A.clusters.map((c) => c.label))));
    const rows = await pg.locator("[data-changes-clusters] li").evaluateAll((ls) => ls.map((l) => [l.querySelector("span").textContent, l.hasAttribute("data-gone"), l.textContent]));
    assert.deepEqual(rows.map(([label, gone]) => [label, gone]), CH.cmp.clusters.map((c) => [c.label, !later.has(c.label)]));
    assert.ok(rows.some(([, gone]) => gone), "the fixture removes a whole cluster");
    for (const [, gone, t] of rows) assert.equal(t.includes("(no longer in the map)"), gone);
    const goneRow = CH.cmp.clusters.find((c) => !later.has(c.label));
    assert.ok(rows.find(([l]) => l === goneRow.label)[2].includes(`${goneRow.removed} removed`));
    // And in the map's clusters panel, for the clusters it has.
    await panel(pg, "Clusters");
    const per = await pg.locator(".clusters li").evaluateAll((ls) => ls.map((l) => [l.querySelector("button > span").textContent, l.querySelector("[data-cluster-changes]")?.textContent ?? null]));
    for (const c of CH.cmp.clusters) {
      const row = per.find(([label]) => label === c.label);
      if (!row) continue;   // a cluster only the earlier map had
      for (const [w, k] of [["added", c.added], ["removed", c.removed], ["moved", c.moved], ["changed", c.changed]]) if (k) assert.ok(row[1].includes(`${k} ${w}`), `${c.label}: ${row[1]}`);
    }
    const text = await pg.locator(".map-view").textContent();
    assert.ok(!/broken|dead/i.test(text), "never broken, never dead");
    // The release before that: its own file, its own counts, and the address follows.
    await panel(pg, "What changed");
    const OLDER = CH.index.atlas_changes[1].from;
    await pg.locator(`#pop-changes [data-since="${OLDER}"]`).click();
    await pg.waitForFunction((r) => document.querySelector("[data-changes-counts]")?.textContent.includes(`release ${r}`), OLDER);
    assert.deepEqual(asked.filter((u) => u.includes("/data/atlas-changes/")).map((u) => u.split("/data/")[1]), ["atlas-changes/0.json", "atlas-changes/1.json"]);
    assert.equal(await scene(pg, (s) => s.state.changes.counts.added), CH.older.counts.added);
    assert.match(await pg.evaluate(() => location.hash), new RegExp(`since=${OLDER}`));
    assert.equal(await pg.locator(`#pop-changes [data-since="${OLDER}"]`).getAttribute("aria-pressed"), "true");
  });

  await check("a changed or moved declaration's card says what changed, and names the claims it reopens", 1300, async (pg) => {
    const reopen = CH.cmp.changed.find((c) => c.claims_reopened.length);
    await pg.goto(chHref(`?decl=${encodeURIComponent(CH.names[reopen.i])}&since=${FROM}`));
    await card(pg).waitFor();
    const said = card(pg).locator("[data-change]");
    await said.waitFor();
    assert.equal(await said.getAttribute("data-change"), "changed");
    assert.match(await said.textContent(), new RegExp(`^Since release ${FROM}: ${WORDS[reopen.change]}\\. The change reopens the evidence of ${reopen.claims_reopened[0]}\\.$`));
    assert.equal(await said.locator("a").count(), reopen.claims_reopened.length);
    const moved = CH.cmp.moved[0];
    await pg.goto("about:blank");
    await pg.goto(chHref(`?decl=${encodeURIComponent(CH.names[moved.i])}&since=${FROM}`));
    await card(pg).locator("[data-change=moved]").waitFor();
    const movedSaid = await card(pg).locator("[data-change]").textContent();
    assert.match(movedSaid, new RegExp(`moved from ${moved.from_module.replace(/\./g, "\\.")}; ${WORDS[moved.change]}\\.`));
    // A moved declaration that also changed names the claims it reopens, as a changed one does.
    assert.ok(moved.claims_reopened.length, "the fixture's moved declaration reopens a claim");
    assert.deepEqual(await card(pg).locator("[data-change] a").allTextContents(), moved.claims_reopened);
  });

  await check("a comparison shows in the table, the presentation view, the PDF and the image", 1300, async (pg) => {
    await pg.goto(chHref(`?as=table&since=${FROM}`));
    await pg.locator(".map-table").waitFor();
    const head = pg.locator(".map-table thead th", { hasText: `Since release ${FROM}` });
    await head.waitFor();
    const c = CH.cmp.changed[0];
    await pg.locator(".table-pane input[placeholder='Part of a name']").fill(CH.names[c.i]);
    await pg.waitForFunction((n) => document.querySelector(`.map-table tr[data-decl="${n}"] [data-change-cell]`)?.textContent, CH.names[c.i]);
    assert.equal((await pg.locator(`.map-table tr[data-decl="${CH.names[c.i]}"] [data-change-cell]`).textContent()).trim(), WORDS[c.change]);
    await pg.goto("about:blank");
    await pg.goto(chHref(`?present&since=${FROM}`));
    await pg.waitForSelector(".map-view[data-changes=on]");
    await pg.goto("about:blank");
    await pg.goto(chHref(`?since=${FROM}`));
    await pg.waitForSelector(".map-view[data-changes=on]");
    const [dl] = await Promise.all([pg.waitForEvent("download"), pg.getByRole("button", { name: "Save the map as a PDF" }).click()]);
    const bytes = fs.readFileSync(await dl.path());
    const at = bytes.indexOf("stream\n") + 7, length = +/\/Length (\d+)/.exec(bytes.toString("latin1"))[1];
    const raw = zlib.inflateSync(bytes.subarray(at, at + length)).toString("latin1");
    // The added mark's colour (the dark look's) strokes its rings.
    assert.match(raw, /0\.37 0\.82 0\.69 RG/, "the marks are in the PDF");
    const pdfPicture = await pg.evaluate(() => document.querySelector(".map-canvas").__picture.picture);
    // The image shows them too, from the same description: its marks are the PDF's, and they
    // change its pixels.
    const saveImage = async () => {
      const [d] = await Promise.all([pg.waitForEvent("download"), pg.getByRole("button", { name: "Save the map as an image" }).click()]);
      return { b64: fs.readFileSync(await d.path()).toString("base64"), picture: await pg.evaluate(() => document.querySelector(".map-canvas").__picture.picture) };
    };
    const marked = await saveImage();
    const marks = (P) => P.layers.filter((L) => L.shape === "mark").flatMap((L) => L.groups.flatMap((g) => g.items.map((q) => q.join())));
    assert.deepEqual(marks(marked.picture), marks(pdfPicture));
    assert.equal(marks(pdfPicture).length, CH.cmp.added.length + CH.cmp.changed.length + CH.cmp.moved.length + CH.cmp.removed.length +
      CH.cmp.reached.filter((i) => !CH.cmp.added.includes(i) && !CH.cmp.changed.some((c) => c.i === i) && !CH.cmp.moved.some((m) => m.i === i)).length);
    await pg.goto("about:blank");
    await pg.goto(chHref());
    await pg.waitForSelector(".map-canvas[data-drawn]");
    const plain = await saveImage();
    assert.equal(marks(plain.picture).length, 0);
    const near = (b64) => pg.evaluate(async (src) => {
      const img = new Image(); img.src = "data:image/png;base64," + src; await img.decode();
      const c = document.createElement("canvas"); c.width = img.width; c.height = img.height;
      const x = c.getContext("2d"); x.drawImage(img, 0, 0);
      const d = x.getImageData(0, 0, c.width, c.height).data;
      let k = 0;
      for (let p = 0; p < d.length; p += 4) if (Math.abs(d[p] - 95) + Math.abs(d[p + 1] - 208) + Math.abs(d[p + 2] - 176) < 24) k++;
      return k;
    }, b64);
    assert.ok(await near(marked.b64) > (await near(plain.b64)) + 50, "the added marks are painted in the image");
    // The image too; one the map cannot be compared with is refused with the reason.
    const out = path.join(root, "changes-map.png");
    const made = spawnSync(python, ["-m", "prooflens", "image", "--site", CH.to, "--out", out, "--width", "800", "--height", "450", "--scale", "1", "--since", FROM],
      { encoding: "utf8", env: { ...process.env, CHROMIUM: browserPath } });
    assert.equal(made.status, 0, made.stderr);
    const gone = CH.index.atlas_changes.find((e) => e.unavailable);
    const none = spawnSync(python, ["-m", "prooflens", "image", "--site", CH.to, "--out", out + ".none.png", "--since", gone.from],
      { encoding: "utf8", env: { ...process.env, CHROMIUM: browserPath } });
    assert.equal(none.status, 2);
    assert.ok(none.stderr.includes(gone.unavailable), none.stderr);
  });

  // #825's own example: the toy example built at two releases, `Toy.IsEven`'s body changed
  // between them (fixtures/toychanges, made by make_toychanges.py and kept current by
  // tests/contracts/test_toychanges_fixture.py): the map's marks are the change report's
  // (`changes --json`, committed beside the site data) for the same pair.
  await check("the map's marks on the toy example are those of changes --json for the same two releases", 1300, async (pg) => {
    const fixture = new URL("./fixtures/toychanges/", import.meta.url).pathname;
    const report = JSON.parse(fs.readFileSync(path.join(fixture, "changes.json"), "utf8"));
    const served = path.join(root, "toy-changes-site");
    fs.cpSync(path.join(root, dir), served, { recursive: true, filter: (src) => !src.startsWith(path.join(root, dir, "data")) && !src.endsWith("audit.json") });
    fs.cpSync(path.join(fixture, "data"), path.join(served, "data"), { recursive: true });
    const ix = JSON.parse(fs.readFileSync(path.join(served, "data/index.json"), "utf8"));
    const from = report.from.release;
    assert.equal(ix.atlas_changes[0].from, from);
    assert.equal(ix.release, report.to.release);
    await pg.goto(`${origin}/toy-changes-site/#/r/${ix.release}/map?since=${from}`);
    await pg.waitForSelector(".map-view[data-changes=on]");
    const marks = await scene(pg, (s) => [...s.state.changes.marks].map(([i, m]) => [s.A.name[i], m.kind, m.change ?? null, m.claims]));
    const byName = new Map(marks.map(([n, ...rest]) => [n, rest]));
    const listed = report.declarations.filter((d) => d.change === "statement" || d.change === "proof");
    assert.ok(listed.length > 0, "the report lists a change");
    for (const d of listed) {
      const m = byName.get(d.name);
      assert.ok(m, `${d.name} is marked`);
      assert.equal(m[1], d.change, d.name);
    }
    assert.ok(byName.has("Toy.IsEven"), "the definition whose body changed");
    // Its card says the report's words, and names the claims the report reopens by it.
    await pg.goto(`${origin}/toy-changes-site/#/r/${ix.release}/map?decl=Toy.IsEven&since=${from}`);
    const said = card(pg).locator("[data-change]");
    await said.waitFor();
    const isEven = listed.find((d) => d.name === "Toy.IsEven");
    assert.match(await said.textContent(), new RegExp(WORDS[isEven.change]));
    const reopened = report.claims.filter((c) => (c.evidence || []).some((e) => ["reopened", "dropped"].includes(e.outcome) &&
      (e.name === "Toy.IsEven" || (e.because || []).some((b) => b.dependency === "lean" && b.name === "Toy.IsEven")))).map((c) => c.claim);
    assert.ok(reopened.length > 0, "the report reopens claims by it");
    assert.deepEqual(new Set(await said.locator("a").allTextContents()), new Set(reopened));
  });

  await check("without compared releases the map offers no comparison", 1300, async (pg) => {
    await open(pg);
    assert.equal(await pg.getByRole("button", { name: "What changed", exact: true }).count(), 0);
  });

  await check("a map in parts is compared too, its removed declarations by their own names", 1300, async (pg) => {
    const SP = changesSite("changes-split", 7);
    await pg.goto(`${origin}/${dir}-changes-split/#/r/${release}/map?since=${FROM}`);
    await pg.waitForSelector(".map-view[data-changes=on]");
    await panel(pg, "What changed");
    assert.deepEqual(await pg.locator("[data-changes-removed] code").allTextContents(), SP.cmp.removed.map((r) => r.name));
    const c = SP.cmp.changed[0];
    await pg.goto(`${origin}/${dir}-changes-split/#/r/${release}/map?decl=${encodeURIComponent(SP.names[c.i])}&since=${FROM}`);
    await card(pg).locator("[data-change=changed]").waitFor();
    assert.match(await card(pg).locator("[data-change]").textContent(), new RegExp(WORDS[c.change]));
  });

  // ---- a map that is not this audit's (#845) ----------------------------------------------
  const otherMap = (name, change) => {
    const to = path.join(root, `${dir}-${name}`);
    fs.cpSync(path.join(root, dir), to, { recursive: true });
    const f = path.join(to, "data/atlas.json"), doc = JSON.parse(fs.readFileSync(f, "utf8"));
    fs.writeFileSync(f, JSON.stringify(change(doc)));
    return to;
  };
  const shortCommit = atlas.project.commit.slice(0, 7);
  for (const [name, change, said] of [
    ["release", (d) => ({ ...d, release: "r-another-build" }), `This map was made for another release (r-another-build) than this audit (${release}), so it is not shown.`],
    ["commit", (d) => ({ ...d, project: { ...d.project, commit: "def5678".padEnd(40, "0") } }), `This map was made from another commit of the project (def5678) than this audit (${shortCommit}), so it is not shown.`],
    ["repository", (d) => ({ ...d, project: { ...d.project, repository: "someone/else" } }), "This map was made from another repository (someone/else) than this audit (example/toy), so it is not shown."],
  ]) {
    await check(`a map made from another ${name} than the audit's is not shown, and the reader says why`, 1300, async (pg) => {
      const site = otherMap(`other-${name}`, change);
      const at = `${origin}/${path.basename(site)}/#/r/${release}`;
      for (const q of ["", "?as=table", "?present", "?decl=Toy.Acceptance.thm_bound"]) {
        await pg.goto("about:blank");
        await pg.goto(`${at}/map${q}`);
        const alert = pg.locator("[data-map-refused]");
        await alert.waitFor();
        assert.equal(await alert.getAttribute("role"), "alert");
        assert.equal((await alert.textContent()).trim(), said);
        if (name === "commit") assert.match(said, /another (project )?commit/);
        assert.equal(await pg.locator(".map-canvas, .table-pane, .map-card").count(), 0, q);
        assert.equal(await pg.getByRole("button", { name: "Save the map as a PDF" }).count(), 0);
      }
      // The Map button stays, and the rest of the audit works.
      await pg.goto(`${at}/read/T/${encodeURIComponent("T:thm:bound")}`);
      await pg.waitForSelector(".claim-view h1");
      assert.equal(await pg.getByRole("link", { name: "Map", exact: true }).count(), 1);
      // The image command refuses it too, with the same words, and saves nothing.
      const out = path.join(root, `${name}-refused.png`);
      const made = spawnSync(python, ["-m", "prooflens", "image", "--site", site, "--out", out], { encoding: "utf8", env: { ...process.env, CHROMIUM: browserPath } });
      assert.equal(made.status, 2);
      assert.ok(made.stderr.includes(said), made.stderr);
      assert.ok(!fs.existsSync(out));
    });
  }

  await check("read from elsewhere, an audit's descriptor decides whose map it is", 1300, async (pg) => {
    const site = otherMap("descriptor", (d) => d);
    const desc = JSON.parse(fs.readFileSync(path.join(site, "audit.json"), "utf8"));
    fs.writeFileSync(path.join(site, "audit.json"), JSON.stringify({ ...desc, release, formalisation: { repository: "example/toy", commit: "abc1234".padEnd(40, "0") } }));
    await pg.goto(`${origin}/toy/?audit=${encodeURIComponent(`${origin}/${path.basename(site)}/`)}#/r/${release}/map`);
    const alert = pg.locator("[data-map-refused]");
    await alert.waitFor();
    assert.equal((await alert.textContent()).trim(), `This map was made from another commit of the project (${shortCommit}) than this audit (abc1234), so it is not shown.`);
    assert.equal(await pg.locator(".map-canvas").count(), 0);
  });

  await check("a map that names no commit, of a project outside Git, is drawn", 1300, async (pg) => {
    const site = otherMap("no-commit", (d) => ({ ...d, project: { ...d.project, commit: null } }));
    await pg.goto(`${origin}/${path.basename(site)}/#/r/${release}/map`);
    await pg.waitForSelector(".map-canvas[data-drawn]");
    assert.equal(await pg.locator("[data-map-refused]").count(), 0);
  });

  // ---- a map stored in parts (the split form) ----------------------------------------------
  // Written by the engine's own writer (fixtures/split_site.py: `atlas.document`, then
  // `atlas.split`) from a seeded synthetic project, into a copy of the toy's site. `stale`
  // names parts to rewrite as if left from another build.
  const splitSite = (name, { declarations, uses = 3, chunk = 4096, seed = 7, stale = [], from = dir }) => {
    const to = path.join(root, `${dir}-${name}`);
    fs.cpSync(path.join(root, from), to, { recursive: true });
    const made = spawnSync(python, [new URL("./fixtures/split_site.py", import.meta.url).pathname, to, String(declarations), String(uses), String(chunk), String(seed)],
      { encoding: "utf8", env: process.env, maxBuffer: 1 << 26 });
    assert.equal(made.status, 0, made.stderr);
    for (const p of stale) {
      const f = path.join(to, p), part = JSON.parse(fs.readFileSync(f, "utf8"));
      fs.writeFileSync(f, JSON.stringify({ ...part, release: "r-another-build" }));
    }
    const read = (p) => JSON.parse(fs.readFileSync(path.join(to, p), "utf8"));
    const first = read("data/atlas.json");
    const names = first.parts.names.flatMap((p) => read(p).name);
    return { first, made: JSON.parse(made.stdout), atlas: { ...first, declarations: { ...first.declarations, name: names } } };
  };
  const SMALL = splitSite("split-small", { declarations: 48, chunk: 7 });
  const smallHref = (q = "") => `${origin}/${dir}-split-small/#/r/${release}/map${q}`;
  const smallStar = SMALL.atlas.main_results.star;

  await check("a map in parts is drawn, named, searched and opened like a map in one file", 1300, async (pg) => {
    const asked = [];
    pg.on("request", (r) => asked.push(new URL(r.url()).pathname));
    await pg.goto(smallHref());
    await pg.waitForSelector(".map-canvas[data-drawn]");
    // The names arrive in chunks, and the main result is named on the map.
    await pg.locator(".l-star").filter({ hasText: SMALL.atlas.declarations.name[smallStar].split(".").pop() }).waitFor();
    assert.equal(asked.filter((u) => u.includes("/data/atlas/names/")).length, SMALL.first.parts.names.length);
    // Within the edge budget every use is drawn.
    await panel(pg, "Colours and layers");
    assert.equal(await pg.getByLabel("Every use").isDisabled(), false);
    await pg.waitForFunction(() => document.querySelector(".map-canvas").__scene.webPairs.length > 0);
    // Search, and the card with its statement and what it uses.
    const sought = SMALL.atlas.declarations.name[47];
    const box = await findBox(pg);
    await box.fill(sought);
    await box.press("Enter");
    await card(pg).waitFor();
    assert.equal(await card(pg).getAttribute("data-decl"), sought);
    await card(pg).locator("pre.statement").waitFor();
    // A link, the table, and the presentation view.
    // A link to a declaration in the last chunk of names.
    const last = SMALL.atlas.declarations.name[44];
    await pg.goto(smallHref(`?decl=${encodeURIComponent(last)}`));
    await pg.waitForFunction((n) => document.querySelector(".map-card")?.dataset.decl === n, last);
    await pg.getByRole("button", { name: "Show as a table", exact: true }).click();
    await pg.locator(".table-pane tbody tr").first().waitFor();
    assert.ok(await pg.locator(".table-pane tbody tr").count() > 0);
    await pg.goto("about:blank");
    await pg.goto(smallHref("?present"));
    await pg.waitForSelector(".map-canvas[data-drawn]");
    assert.match(await pg.locator("[data-caption]").textContent(), new RegExp(`${SMALL.atlas.counts.declarations} declarations`));
  });

  await check("a map in parts saves itself as a PDF, its main results named", 1300, async (pg) => {
    await pg.goto(smallHref());
    await pg.waitForSelector(".map-canvas[data-drawn]");
    const [dl] = await Promise.all([pg.waitForEvent("download"), pg.getByRole("button", { name: "Save the map as a PDF" }).click()]);
    const doc = await pdfjs.getDocument({ data: new Uint8Array(fs.readFileSync(await dl.path())), isEvalSupported: false, verbosity: 0 }).promise;
    assert.equal(doc.numPages, 1);
    const words = (await (await doc.getPage(1)).getTextContent()).items.map((t) => t.str).join("").replace(/\s+/g, "");
    assert.ok(words.includes(SMALL.atlas.declarations.name[smallStar].split(".").pop()), words);
    await doc.destroy();
  });

  await check("a part left from another build is refused, and the map says why", 1300, async (pg) => {
    splitSite("split-stale", { declarations: 48, chunk: 7, stale: ["data/atlas/names/1.json"] });
    await pg.goto(`${origin}/${dir}-split-stale/#/r/${release}/map`);
    await pg.waitForSelector(".map-canvas[data-drawn]");
    const alert = pg.locator(".part-error[role=alert]");
    await alert.waitFor();
    const said = await alert.textContent();
    assert.match(said, /data\/atlas\/names\/1\.json/);
    assert.match(said, new RegExp(`release r-another-build, not to this map's release ${release}`));
    assert.match(said, /left from another build/);
  });

  await check("in an independent review a map in parts is not fetched, not one part, until every unit has a verdict", 1300, async (pg) => {
    const site = splitSite("review-split", { declarations: 48, chunk: 7, from: reviewDir });
    const base = `${origin}/${dir}-review-split/`;
    await keepWork(pg, reviewWork(["T:thm:bound"]));
    const asked = [];
    pg.on("request", (r) => asked.push(new URL(r.url()).pathname));
    await pg.goto(`${base}#/r/${release}/map`);
    await pg.locator("[data-map-closed]").waitFor();
    await pg.waitForLoadState("networkidle");
    const mapped = () => asked.filter((u) => /\/data\/atlas(-text)?\.json$|\/data\/atlas\//.test(u));
    assert.deepEqual(mapped(), [], "nothing of the map before the queue is done");
    // With a verdict for every unit, the map opens and its parts are fetched.
    await pg.evaluate((w) => localStorage.setItem("prooflens-review:toy-paper", w), JSON.stringify(reviewWork(["T:thm:bound", "T:thm:even-add"])));
    await pg.reload();
    await pg.waitForSelector(".map-canvas[data-drawn]");
    await pg.locator(".l-star").waitFor();
    assert.ok(mapped().some((u) => u.endsWith("/data/atlas.json")));
    assert.equal(mapped().filter((u) => u.includes("/data/atlas/names/")).length, site.first.parts.names.length);
  });

  await check("on a map in parts the keyboard alone reaches a declaration from the table and opens its card", 1300, async (pg) => {
    const asked = [];
    pg.on("request", (r) => asked.push(new URL(r.url()).pathname));
    await pg.goto(smallHref("?as=table"));
    await pg.locator(".map-table").waitFor();
    // One that something uses, out of the first chunk.
    const k = SMALL.first.declarations.users.findIndex((u, j) => j >= 14 && u > 0 && u < 10);
    const sought = SMALL.atlas.declarations.name[k], short = sought.split(".").pop();
    await tabTo(pg, (e) => e.placeholder === "Part of a name");
    await pg.keyboard.type(sought);
    await tabTo(pg, (e, n) => e.tagName === "A" && e.closest("tr")?.dataset.decl === n, sought);
    await pg.keyboard.press("Enter");
    await pg.waitForFunction((s) => document.activeElement?.matches(".map-card h2") && document.activeElement.textContent === s, short);
    // Its chunk of names, and its own chunk of statements, were fetched.
    assert.ok(asked.some((u) => u.endsWith(`/data/atlas/names/${Math.floor(k / 7)}.json`)));
    assert.ok(asked.some((u) => u.endsWith(`/data/atlas/text/${Math.floor(k / 7)}.json`)));
    await card(pg).locator("pre.statement").waitFor();
    // What uses it, by keyboard too.
    const users = SMALL.first.declarations.users[k];
    {
      await tabTo(pg, (e) => e.dataset?.act === "users");
      await pg.keyboard.press("Enter");
      assert.equal(await card(pg).locator("[data-list=users] a").count(), users);
    }
  });

  // 100,000 declarations, written by the engine from a seeded project with ten uses each (never
  // committed): their dependencies are above the budget for drawing every one at once.
  const BIG = splitSite("split-big", { declarations: 100000, uses: 10, seed: 11 });
  console.log(`the engine wrote 100,000 declarations in parts: ${BIG.made.seconds} s, ${BIG.made.peak_MB} MB at most`);
  assert.ok(BIG.first.counts.dependencies > BIG.first.edge_budget.all_edges_limit, "above the budget");
  const OPENS_WITHIN = 10000;
  await check(`a map of 100,000 declarations in parts opens within ${OPENS_WITHIN / 1000} s, and a card fetches one chunk of statements and no dependency`, 1300, async (pg) => {
    const asked = [];
    pg.on("request", (r) => asked.push(new URL(r.url()).pathname));
    const t0 = Date.now();
    await pg.goto(`${origin}/${dir}-split-big/#/r/${release}/map`);
    await pg.waitForSelector(".map-canvas[data-drawn]", { timeout: OPENS_WITHIN });
    const opened = Date.now() - t0;
    assert.ok(opened < OPENS_WITHIN, `opened in ${opened} ms`);
    // Above the budget, every use is refused with the reason, and no dependency is fetched yet.
    await panel(pg, "Colours and layers");
    assert.equal(await pg.getByLabel("Every use").isDisabled(), true);
    assert.equal((await pg.locator("[data-edge-budget]").textContent()).trim(), BIG.first.edge_budget.reason);
    assert.ok(!asked.some((u) => /\/data\/atlas\/(uses|used-by)\.json$/.test(u)), "no dependency before it is needed");
    assert.ok(!asked.some((u) => u.includes("/data/atlas/text/")), "no statement before a card");
    // Choosing a declaration fetches exactly one chunk of statements: its own.
    await pg.keyboard.press("Escape");
    const [i, x, y] = await scene(pg, (s) => {
      const c = s.inView().filter((j) => s.A.usedByCount[j] > 0 && s.A.usedByCount[j] < 400), k = c[Math.floor(c.length / 2)], [px, py] = s.toScreen(k);
      return [s.pick(px, py), px, py];
    });
    const before = asked.length, box = await pg.locator(".map-canvas").boundingBox();
    await pg.mouse.click(box.x + x, box.y + y);
    await card(pg).waitFor({ timeout: 20000 });
    assert.equal(await card(pg).getAttribute("data-decl"), BIG.atlas.declarations.name[i]);
    const texts = asked.slice(before).filter((u) => u.includes("/data/atlas/text/"));
    assert.deepEqual(texts.map((u) => u.split("/").pop()), [`${Math.floor(i / 4096)}.json`]);
    // The card fetches no dependency: its counts come from the map's columns.
    const deps = () => asked.filter((u) => /\/data\/atlas\/(uses|used-by)\.json$/.test(u)).map((u) => u.split("/").pop());
    assert.deepEqual(deps(), []);
    const users = BIG.first.declarations.users[i];
    assert.equal((await card(pg).locator("[data-act=users] em").textContent()).trim(), users ? users.toLocaleString("en-US") : "none");
    // Opening what uses it fetches that half of the dependencies, once, and lists them.
    assert.ok(users > 0, "a declaration something uses");
    {
      await card(pg).locator("[data-act=users]").click();
      await card(pg).locator("[data-list=users] li").first().waitFor({ timeout: 20000 });
      assert.equal(await card(pg).locator("[data-list=users] li").count(), Math.min(users, 400));
      assert.deepEqual(deps(), ["used-by.json"]);
      await pg.waitForFunction(() => document.querySelector(".map-canvas").__scene.state.highlight?.nodes?.length);
    }
  });
}

// The Map view on the engine's own document: the site data `machinechecked build` writes for the
// toy example (fixtures/toymap, made by fixtures/make_toymap.py).
export async function toyMapTests({ check, origin, root, reader }) {
  const dir = "toymap";
  fs.cpSync(reader, path.join(root, dir), { recursive: true });
  fs.cpSync(new URL("./fixtures/toymap/data", import.meta.url), path.join(root, dir, "data"), { recursive: true });
  const index = JSON.parse(fs.readFileSync(path.join(root, dir, "data/index.json"), "utf8"));
  const atlas = JSON.parse(fs.readFileSync(path.join(root, dir, index.atlas), "utf8"));
  const text = JSON.parse(fs.readFileSync(path.join(root, dir, atlas.text), "utf8"));
  const base = `${origin}/${dir}/#/r/${index.release}`;
  const N = atlas.declarations.name;
  const short = (n) => n.slice(n.lastIndexOf(".") + 1);
  const card = (pg) => pg.locator(".map-card");
  const panel = async (pg, name) => {
    const b = pg.getByRole("button", { name, exact: true });
    if ((await b.getAttribute("aria-expanded")) !== "true") await b.click();
  };
  const findBox = async (pg) => { await panel(pg, "Find a declaration"); return pg.getByRole("combobox", { name: "Find a declaration on the map" }); };

  await check("the toy example's own map opens with what build wrote, and its search and card read it", 1300, async (pg) => {
    const outside = [];
    pg.on("request", (r) => { if (!r.url().startsWith(`${origin}/${dir}/`)) outside.push(r.url()); });
    await pg.goto(`${base}/map`);
    await pg.waitForSelector(".map-canvas[data-drawn]");
    assert.match((await pg.locator(".counts").textContent()).replace(/\s+/g, " "),
      new RegExp(`${atlas.counts.declarations.toLocaleString("en-US")} declarations · ${atlas.counts.dependencies.toLocaleString("en-US")} dependencies`));
    await panel(pg, "Clusters");
    assert.deepEqual(await pg.locator(".clusters li button > span").allTextContents(), atlas.clusters.list.map((c) => c.label));
    if (atlas.main_results.star != null) assert.equal(await pg.locator(".map-labels .l-star").textContent(), short(N[atlas.main_results.star]));
    const box = await findBox(pg);
    await box.fill("thm_bound");
    await pg.locator(".hits li").first().waitFor();
    const want = N.findIndex((n) => n === "Toy.Acceptance.thm_bound");
    const k = (await pg.locator(".hits small").allTextContents()).findIndex((t) => t.startsWith("Toy.Acceptance "));
    for (let j = 0; j < k; j++) await box.press("ArrowDown");
    await box.press("Enter");
    await pg.waitForFunction((n) => document.querySelector(".map-card")?.dataset.decl === n && document.querySelector(".map-card .statement"), N[want]);
    assert.equal(await card(pg).locator(".statement").textContent(), text.statement[want]);
    assert.deepEqual(outside, []);
  });

  await check("at 400 px wide the middle of the toy example's own map is not burnt out", 400, async (pg) => {
    await pg.goto(`${base}/map?present=bare&theme=dark`);
    await pg.waitForSelector(".map-canvas[data-drawn]");
    await pg.addStyleTag({ content: ".map-labels{display:none!important}" });
    await pg.waitForTimeout(500);
    const png = await pg.screenshot();
    const got = await pg.evaluate(async (b64) => {
      const img = new Image(); img.src = "data:image/png;base64," + b64; await img.decode();
      const c = document.createElement("canvas"); c.width = img.width; c.height = img.height;
      const x = c.getContext("2d"); x.drawImage(img, 0, 0);
      // The middle third of the picture, each way: its share of white; and the brightest pixel
      // of the whole, to show the map is drawn.
      const lum = (d, k) => 0.2126 * d[k] + 0.7152 * d[k + 1] + 0.0722 * d[k + 2];
      const w = Math.floor(c.width / 3), h = Math.floor(c.height / 3), mid = x.getImageData(w, h, w, h).data;
      const all = x.getImageData(0, 0, c.width, c.height).data;
      let peak = 0, white = 0;
      for (let k = 0; k < all.length; k += 4) peak = Math.max(peak, lum(all, k));
      for (let k = 0; k < mid.length; k += 4) if (lum(mid, k) > 250) white++;
      return { peak, white: white / (mid.length / 4) };
    }, png.toString("base64"));
    assert.ok(got.white < 0.002, `burnt out: ${JSON.stringify(got)}`);
    assert.ok(got.peak > 20, `something is drawn: ${JSON.stringify(got)}`);
  });

  await check("on the toy example's own map, a status is exactly the one the claim's page shows", 1300, async (pg) => {
    for (const c of atlas.claims) {
      const i = c.declarations[0][0];
      await pg.goto(`${base}/map?decl=${encodeURIComponent(N[i])}`);
      const chip = card(pg).locator(`li[data-claim="${c.id}"] [data-status]`);
      await chip.waitFor();
      const onMap = { code: await chip.getAttribute("data-status"), words: (await chip.textContent()).trim() };
      assert.equal(onMap.code, index.claims.find((x) => x.id === c.id).status_code, c.id);
      await pg.goto(`${base}/claim/${encodeURIComponent(c.id)}`);
      const head = pg.locator(".passport .chipbtn [data-status]").first();
      await head.waitFor();
      assert.equal(onMap.code, await head.getAttribute("data-status"), c.id);
      await head.click();
      const page = pg.locator(".passport .details .chip[data-status]").first();
      await page.waitFor();
      assert.deepEqual(onMap, { code: await page.getAttribute("data-status"), words: (await page.textContent()).trim() }, c.id);
    }
  });
}
