// Tests for the player page rules in web/player.js. Run with: node --test tests/*.test.js
const test = require("node:test");
const assert = require("node:assert");
const { playerGames, formSummary, formChart, barPath, trendLine } = require("../web/player.js");

const row = (gw, points, xpts, minutes = 90) => ({ gw, games: [[2, 1]], points, xpts, minutes });

test("player: reads the rows of the file by the names of its columns", () => {
  const file = { columns: ["gw", "points"], players: { 7: [[17, 3], [18, 9]] } };
  assert.deepStrictEqual(playerGames(file, 7), [{ gw: 17, points: 3 }, { gw: 18, points: 9 }]);
  assert.deepStrictEqual(playerGames(file, 8), []);
  assert.deepStrictEqual(playerGames(null, 7), []);
});

test("player: compares real and expected points, also for games he missed", () => {
  const summary = formSummary([row(16, 10, 4), row(17, 0, 3, 0)]);
  assert.deepStrictEqual(summary, { gameweeks: 2, played: 1, points: 10, expected: 7, perGame: 1.5, verdict: "better" });
  assert.strictEqual(formSummary([row(16, 2, 4)]).verdict, "worse");
  assert.strictEqual(formSummary([row(16, 4, 4.4)]).verdict, "same");
  assert.strictEqual(formSummary([row(16, 4, null)]), null);
  assert.strictEqual(formSummary([]), null);
});

test("player: bars and line use the same scale and stay inside the chart", () => {
  const rows = [row(14, 2, 4), row(15, 16, 5), row(16, 4, 4)];
  const { bars, line, zero, ticks, best } = formChart(rows, 340, 220);
  assert.strictEqual(best, 1);
  assert.ok(Math.abs(bars[2].y - line[2][1]) < 0.001); // 4 points is as high as 4 xPts
  assert.deepStrictEqual(ticks.map((t) => t.value), [0, 5, 10, 15, 20]);
  for (const bar of bars) {
    assert.ok(bar.x >= 0 && bar.x + bar.width <= 340 && bar.y >= 0 && Math.abs(bar.y + bar.height - zero) < 0.001);
    assert.ok(bar.width <= 24);
  }
});

test("player: points below zero hang under the zero line", () => {
  const { bars, zero, ticks, best } = formChart([row(17, -2, 3), row(18, 0, 3)], 340, 220);
  assert.ok(ticks[0].value < 0 && bars[0].y === zero && bars[0].height > 0);
  assert.strictEqual(bars[1].height, 0);
  assert.strictEqual(best, -1);
  assert.ok(!barPath(bars[0], true).includes("NaN"));
});

test("player: a trend goes up when the value goes up, and a small change looks small", () => {
  const prices = [{ price: 7.2 }, { price: 7.8 }, { price: 8.1 }];
  const up = trendLine(prices, "price", 200, 60, 0.5);
  assert.deepStrictEqual([up.first, up.last, up.change], [7.2, 8.1, 0.9]);
  assert.ok(up.points[0][1] > up.points[2][1]); // y counts down from the top
  const small = trendLine([{ price: 7.5 }, { price: 7.6 }], "price", 200, 60, 1);
  assert.ok(small.points[0][1] - small.points[1][1] < 10);
  const flat = trendLine([{ price: 5 }, { price: 5 }], "price", 200, 60, 1);
  assert.deepStrictEqual(flat.points.map((p) => p[1]), [30, 30]);
});

test("player: a trend needs two known values", () => {
  assert.strictEqual(trendLine([{ owned: 5 }, { owned: null }], "owned", 200, 60, 5), null);
});
