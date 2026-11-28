// A docstring's inline marks on the map's card (lib/map/doc.js): runs of text, never HTML.
import assert from "node:assert/strict";
import { runs, paragraphs } from "../src/lib/map/doc.js";

const R = (t) => runs(t).map((r) => [r.mark, r.text]);
assert.deepEqual(R("a **b** and *c*"), [[null, "a "], ["strong", "b"], [null, " and "], ["em", "c"]]);
assert.deepEqual(R("`x * y` and `**z**`"), [["code", "x * y"], [null, " and "], ["code", "**z**"]]);
assert.deepEqual(R("2 * 3 * 4"), [[null, "2 * 3 * 4"]], "a product is not emphasis");
assert.deepEqual(R("<b>bold</b> **x**"), [[null, "<b>bold</b> "], ["strong", "x"]], "a tag stays text");
assert.deepEqual(paragraphs("one\n\ntwo").map((p) => p.map((r) => r.text).join("")), ["one", "two"]);
console.log("mapdoc.test.mjs: ok");
