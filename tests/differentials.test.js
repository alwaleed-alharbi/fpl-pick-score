// Tests for the differentials rules in web/differentials.js. Run with: node --test tests/*.test.js
const test = require("node:test");
const assert = require("node:assert");
const { isDifferential, findDifferentials } = require("../web/differentials.js");

const player = (player_id, owned, position = "MID", price = 6) => ({ player_id, owned, position, price });
const find = (players, points, options = {}) => findDifferentials({
  players, pointsOf: (id) => points[id], startOf: () => "likely", ...options,
}).map((row) => row.player.player_id);

test("differentials: under 10%, and exactly 10% is too many", () => {
  assert.ok(isDifferential(player(1, 9.9)));
  assert.ok(isDifferential(player(1, 0)));
  assert.ok(!isDifferential(player(1, 10)));
});

test("differentials: unknown ownership is not 0%", () => {
  assert.ok(!isDifferential(player(1, null)));
  assert.ok(!isDifferential({ player_id: 1 }));
});

test("differentials: most expected points first, then the one fewer managers own", () => {
  const players = [player(1, 5), player(2, 8), player(3, 2), player(4, 40)];
  assert.deepStrictEqual(find(players, { 1: 20, 2: 25, 3: 20, 4: 30 }), [2, 3, 1]);
});

test("differentials: only players who will probably start", () => {
  const players = [1, 2, 3, 4, 5, 6].map((id) => player(id, 3));
  const labels = { 1: "likely", 2: "probably", 3: "unsure", 4: "could", 5: "bench", 6: "out" };
  const points = { 1: 9, 2: 8, 3: 20, 4: 20, 5: 20, 6: 20 };
  assert.deepStrictEqual(find(players, points, { startOf: (id) => labels[id] }), [1, 2]);
});

test("differentials: nobody without expected points", () => {
  assert.deepStrictEqual(find([player(1, 3), player(2, 3)], { 1: 0, 2: 4 }), [2]);
});

test("differentials: filters for position and price", () => {
  const players = [player(1, 3, "DEF", 4.5), player(2, 3, "DEF", 5.5), player(3, 3, "FWD", 4.5)];
  const points = { 1: 10, 2: 12, 3: 14 };
  assert.deepStrictEqual(find(players, points, { position: "DEF" }), [2, 1]);
  assert.deepStrictEqual(find(players, points, { maxPrice: 4.5 }), [3, 1]);
  assert.deepStrictEqual(find(players, points, { position: "DEF", maxPrice: 4.5 }), [1]);
});
