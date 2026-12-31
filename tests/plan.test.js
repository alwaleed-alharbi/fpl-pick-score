// Tests for the "Plan ahead" rules (web/plan.js). Run with: node --test tests/*.test.js
const test = require("node:test");
const assert = require("node:assert");
const { transferCosts, applyTransfers, squadsByWeek } = require("../web/plan.js");

const column = (rows, name) => rows.map((row) => row[name]);

test("plan: one transfer a week with one free transfer costs nothing", () => {
  const weeks = transferCosts([1, 1, 1], 1);
  assert.deepStrictEqual(column(weeks, "free"), [1, 1, 1]);
  assert.deepStrictEqual(column(weeks, "cost"), [0, 0, 0]);
});

test("plan: every transfer above the free ones costs 4 points", () => {
  assert.deepStrictEqual(transferCosts([3], 1), [{ free: 1, made: 3, extra: 2, cost: 8, left: 0 }]);
});

test("plan: an unused free transfer is saved for the next week", () => {
  const weeks = transferCosts([0, 2], 1);
  assert.strictEqual(weeks[1].free, 2);
  assert.strictEqual(weeks[1].cost, 0);
});

test("plan: you can never save more than 5 free transfers", () => {
  assert.deepStrictEqual(column(transferCosts([0, 0, 0], 4), "free"), [4, 5, 5]);
});

test("plan: using some of your saved transfers keeps the rest", () => {
  const weeks = transferCosts([2, 0], 5);
  assert.strictEqual(weeks[0].left, 3);
  assert.strictEqual(weeks[1].free, 4);
});

test("plan: after paying for extra transfers you start the next week with 1 free", () => {
  assert.strictEqual(transferCosts([4, 0], 2)[1].free, 1);
});

test("plan: a wrong starting number is kept between 0 and 5", () => {
  assert.strictEqual(transferCosts([0], 9)[0].free, 5);
  assert.strictEqual(transferCosts([1], -2)[0].cost, 4);
});

// ---------- the squad after each week ----------
const player = (name, position, team_id, price) => ({ name, position, team_id, price });
const players = {
  1: player("Saka", "MID", 10, 10), 2: player("Rice", "MID", 10, 7), 3: player("Gabriel", "DEF", 10, 6),
  4: player("Palmer", "MID", 20, 10), 5: player("Cheap", "MID", 30, 5), 6: player("Odegaard", "MID", 10, 8),
  7: player("Isak", "FWD", 40, 9), 8: player("Star", "MID", 50, 12),
};
const mySquad = [1, 2, 3, 4]; // costs 33; three Arsenal players (club 10)

test("plan: a transfer swaps the two players and never changes the squad passed in", () => {
  assert.deepStrictEqual(applyTransfers(mySquad, [{ out: 4, in: 5 }], players, 33), { ok: true, squad: [1, 2, 3, 5] });
  assert.deepStrictEqual(mySquad, [1, 2, 3, 4]);
});

test("plan: only a player of the same position can come in", () => {
  assert.match(applyTransfers(mySquad, [{ out: 4, in: 7 }], players, 99).reason, /can't replace/);
});

test("plan: a 4th player from one club is refused, replacing one of the three is fine", () => {
  assert.match(applyTransfers(mySquad, [{ out: 4, in: 6 }], players, 99).reason, /4th player/);
  assert.strictEqual(applyTransfers(mySquad, [{ out: 1, in: 6 }], players, 99).ok, true);
});

test("plan: going over the budget is refused and says by how much", () => {
  assert.match(applyTransfers(mySquad, [{ out: 4, in: 8 }], players, 33).reason, /£2\.0m over/);
});

test("plan: a cheap swap can pay for an expensive one, in any order", () => {
  const swaps = [{ out: 4, in: 8 }, { out: 2, in: 5 }]; // +2, then -2
  assert.strictEqual(applyTransfers(mySquad, swaps, players, 33).ok, true);
  assert.strictEqual(applyTransfers(mySquad, [...swaps].reverse(), players, 33).ok, true);
});

test("plan: you can't buy a player you have, buy one twice, or sell one you don't have", () => {
  assert.match(applyTransfers(mySquad, [{ out: 4, in: 2 }], players, 99).reason, /already in your squad/);
  assert.match(applyTransfers(mySquad, [{ out: 4, in: 5 }, { out: 2, in: 5 }], players, 99).reason, /twice/);
  assert.match(applyTransfers(mySquad, [{ out: 5, in: 8 }], players, 99).reason, /not in your squad/);
  assert.match(applyTransfers(mySquad, [{ out: 4, in: 5 }, { out: 4, in: 8 }], players, 99).reason, /not in your squad/);
});

test("plan: prices with decimals that add up to exactly the budget are allowed", () => {
  const list = { 1: player("A", "MID", 1, 0.1), 2: player("B", "MID", 2, 0.2), 3: player("C", "MID", 3, 0.1) };
  assert.strictEqual(applyTransfers([1, 3], [{ out: 3, in: 2 }], list, 0.3).ok, true);
});

test("plan: each week starts from the squad of the week before", () => {
  const weeks = squadsByWeek(mySquad, [[{ out: 4, in: 5 }], [], [{ out: 5, in: 8 }]], players, 40);
  assert.deepStrictEqual(weeks.map((week) => week.squad), [[1, 2, 3, 5], [1, 2, 3, 5], [1, 2, 3, 8]]);
});

test("plan: a week that breaks a rule is left out, and the next weeks still work", () => {
  const weeks = squadsByWeek(mySquad, [[{ out: 4, in: 7 }], [{ out: 4, in: 5 }]], players, 40);
  assert.match(weeks[0].reason, /can't replace/);
  assert.deepStrictEqual(weeks[0].squad, mySquad);
  assert.deepStrictEqual(weeks[1], { squad: [1, 2, 3, 5], reason: null });
});
