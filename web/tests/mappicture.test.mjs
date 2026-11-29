// The rule for marks fainter than a file can hold (lib/map/picture.js): drawn at the faintest or
// left out, by a fixed rule on their number, so that as many are drawn as give the same light.

import assert from "node:assert/strict";
import { faint } from "../src/lib/map/picture.js";

for (const floor of [0.004, 0.012]) {
  // A mark the file can hold is drawn as it is.
  assert.equal(faint(0.5, 3, floor), 0.5);
  assert.equal(faint(floor, 7, floor), floor);
  assert.equal(faint(1.7, 1, floor), 1);
  // Fainter marks: each drawn at the floor or not at all, the same each time.
  for (const share of [0.05, 0.25, 0.5, 0.9]) {
    const a = share * floor, n = 20000;
    let light = 0;
    for (let k = 0; k < n; k++) {
      const got = faint(a, k, floor);
      assert.ok(got === 0 || got === floor);
      assert.equal(got, faint(a, k, floor));
      light += got;
    }
    // As many are drawn as give the same light, to within a hundredth.
    assert.ok(Math.abs(light - n * a) / (n * a) < 0.01, `${floor} at ${share}: ${light} for ${n * a}`);
  }
}
console.log("mappicture.test.mjs: ok");
