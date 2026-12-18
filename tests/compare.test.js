// Tests for the Compare page rules (web/compare.js). Run with: node --test tests/
const test = require("node:test");
const assert = require("node:assert");
const { bestIndexes } = require("../web/compare.js");

test("more is better: the highest value is best", () => {
  assert.deepStrictEqual(bestIndexes([24.5, 21.8, 22.5], "high"), [0]);
});

test("less is better: the cheapest price is best", () => {
  assert.deepStrictEqual(bestIndexes([8.0, 8.1, 11.7], "low"), [0]);
});

test("a tie for best makes both bold", () => {
  assert.deepStrictEqual(bestIndexes([1260, 1231, 1260], "high"), [0, 2]);
});

test("when everyone is equal, nobody is best", () => {
  assert.deepStrictEqual(bestIndexes([3, 3], "high"), []);
});

test("a missing value is skipped, and one player alone has no best", () => {
  assert.deepStrictEqual(bestIndexes([null, 90, 79], "high"), [1]);
  assert.deepStrictEqual(bestIndexes([null, 90], "high"), []);
});
