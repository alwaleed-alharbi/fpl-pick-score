// Tests for the Compare page rules (web/compare.js). Run with: node --test tests/
const test = require("node:test");
const assert = require("node:assert");
const { bestIndexes, radarPoint, radarPolygon } = require("../web/compare.js");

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

test("radar: the first corner is straight up, score 100 reaches the outer ring", () => {
  assert.deepStrictEqual(radarPoint(0, 8, 100, 300, 300, 200), [300, 100]);
});

test("radar: corners go clockwise, a quarter turn per 2 of 8 corners", () => {
  assert.deepStrictEqual(radarPoint(2, 8, 100, 300, 300, 200), [500, 300]); // 3 o'clock
  assert.deepStrictEqual(radarPoint(4, 8, 50, 300, 300, 200), [300, 400]);  // 6 o'clock, halfway out
});

test("radar: score 0 is the centre, and scores are kept between 0 and 100", () => {
  assert.deepStrictEqual(radarPoint(3, 8, 0, 300, 300, 200), [300, 300]);
  assert.deepStrictEqual(radarPoint(0, 8, 150, 300, 300, 200), [300, 100]);
});

test("radar: the polygon text lists one x,y pair per corner", () => {
  assert.strictEqual(radarPolygon([100, 100, 100, 100], 0, 0, 10), "0,-10 10,0 0,10 -10,0");
});
