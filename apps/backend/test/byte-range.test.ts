import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseByteRange } from "../src/utils/byte-range.js";

describe("parseByteRange", () => {
  it("returns null when the body should be sent whole", () => {
    assert.equal(parseByteRange(undefined, 100), null);
    assert.equal(parseByteRange("items=0-5", 100), null);
    assert.equal(parseByteRange("bytes=0-1,4-5", 100), null);
    assert.equal(parseByteRange("bytes=5-2", 100), null);
    assert.equal(parseByteRange("bytes=-", 100), null);
  });

  it("parses start-end, open-ended, and suffix ranges", () => {
    assert.deepEqual(parseByteRange("bytes=0-9", 100), { start: 0, end: 9 });
    assert.deepEqual(parseByteRange("bytes=10-", 100), { start: 10, end: 99 });
    assert.deepEqual(parseByteRange("bytes=-10", 100), { start: 90, end: 99 });
  });

  it("clamps an end past the last byte", () => {
    assert.deepEqual(parseByteRange("bytes=90-500", 100), { start: 90, end: 99 });
    assert.deepEqual(parseByteRange("bytes=-500", 100), { start: 0, end: 99 });
  });

  it("marks ranges outside the body as unsatisfiable", () => {
    assert.equal(parseByteRange("bytes=100-", 100), "unsatisfiable");
    assert.equal(parseByteRange("bytes=-0", 100), "unsatisfiable");
    assert.equal(parseByteRange("bytes=0-0", 0), "unsatisfiable");
  });
});
