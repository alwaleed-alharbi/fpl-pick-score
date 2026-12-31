// Tests for the fixture ticker rules (web/ticker.js). Run with: node --test tests/*.test.js
const test = require("node:test");
const assert = require("node:assert");
const { gamesByGameweek, runEase, tickerRows } = require("../web/ticker.js");

const game = (gw, diff, att = diff, def = diff) => ({ gw, opp: 9, home: true, diff, att, def });
const order = (rows) => rows.map((row) => row.team_id);

test("ticker: one cell per gameweek, two games in a double, none in a blank", () => {
  const cells = gamesByGameweek([game(5, 2), game(5, 4), game(7, 3)], [5, 6, 7]);
  assert.deepStrictEqual(cells.map((cell) => cell.length), [2, 0, 1]);
});

test("ticker: an easy game is worth more than a hard one", () => {
  assert.strictEqual(runEase([[game(5, 1)]], "diff"), 5);
  assert.strictEqual(runEase([[game(5, 5)]], "diff"), 1);
});

test("ticker: a double gameweek counts twice and a blank gives 0", () => {
  assert.strictEqual(runEase([[game(5, 3), game(5, 3)], []], "diff"), 6);
});

test("ticker: teams are sorted by the easiest run", () => {
  const ticker = { gameweeks: [5, 6], teams: [
    { team_id: 1, fixtures: [game(5, 5), game(6, 4)] },
    { team_id: 2, fixtures: [game(5, 2), game(6, 2)] },
    { team_id: 3, fixtures: [game(5, 1)] }, // one very easy game, then a blank
  ] };
  assert.deepStrictEqual(order(tickerRows(ticker, "diff", 2)), [2, 3, 1]);
});

test("ticker: overall, attack and defence can give a different order", () => {
  const ticker = { gameweeks: [5], teams: [
    { team_id: 1, fixtures: [game(5, 3, 1, 5)] },
    { team_id: 2, fixtures: [game(5, 2, 4, 2)] },
  ] };
  assert.deepStrictEqual(order(tickerRows(ticker, "diff", 1)), [2, 1]);
  assert.deepStrictEqual(order(tickerRows(ticker, "att", 1)), [1, 2]);
  assert.deepStrictEqual(order(tickerRows(ticker, "def", 1)), [2, 1]);
});

test("ticker: only the chosen number of gameweeks is shown and counted", () => {
  const ticker = { gameweeks: [5, 6], teams: [
    { team_id: 1, fixtures: [game(5, 1), game(6, 5)] },
    { team_id: 2, fixtures: [game(5, 2), game(6, 1)] },
  ] };
  assert.deepStrictEqual(order(tickerRows(ticker, "diff", 1)), [1, 2]);
  assert.deepStrictEqual(order(tickerRows(ticker, "diff", 2)), [2, 1]);
  assert.strictEqual(tickerRows(ticker, "diff", 1)[0].cells.length, 1);
});

test("ticker: equal runs keep their order, and the data is never changed", () => {
  const ticker = { gameweeks: [5], teams: [
    { team_id: 1, fixtures: [game(5, 3)] }, { team_id: 2, fixtures: [game(5, 3)] }, { team_id: 3, fixtures: [game(5, 1)] },
  ] };
  const before = structuredClone(ticker);
  assert.deepStrictEqual(order(tickerRows(ticker, "diff", 1)), [3, 1, 2]);
  assert.deepStrictEqual(ticker, before);
});
