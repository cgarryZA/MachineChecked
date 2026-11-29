// A claim written with its repeated parts once (`shared_terms.py`) is read back by the reader
// exactly as the engine computed it, from the fixture tests/contracts/test_claim_size.py checks
// the engine writes; one in a format the reader does not know is refused plainly.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { expandClaim, SHARED } from "../src/lib/shared.js";

const dir = new URL("../../tests/fixtures/shared-terms/", import.meta.url);
const encoded = JSON.parse(readFileSync(new URL("encoded.json", dir), "utf8"));
const plain = JSON.parse(readFileSync(new URL("plain.json", dir), "utf8"));

assert.equal(encoded.shared.schema, SHARED);
assert.deepEqual(expandClaim(encoded), plain);
assert.equal(expandClaim(plain), plain, "a claim without the table is returned as it is");
const newer = { ...encoded, shared: { ...encoded.shared, schema: "machinechecked/shared-terms@2" } };
assert.throws(() => expandClaim(newer), /written by a newer MachineChecked .*update MachineChecked/);
const broken = { ...encoded, shared: { ...encoded.shared, terms: [] } };
assert.throws(() => expandClaim(broken), /malformed/);
