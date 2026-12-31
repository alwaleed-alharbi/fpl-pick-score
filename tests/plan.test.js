// Tests for the "Plan ahead" rules (web/plan.js). Run with: node --test tests/*.test.js
const test = require("node:test");
const assert = require("node:assert");
const { transferCosts } = require("../web/plan.js");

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
