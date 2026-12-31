// Tests for the "Plan ahead" rules (web/plan.js). Run with: node --test tests/*.test.js
const test = require("node:test");
const assert = require("node:assert");
const { transferCosts, applyTransfers, squadsByWeek, bestEleven, evaluatePlan, suggestTransfers } = require("../web/plan.js");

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

// ---------- the best 11 ----------
// A full squad: ids 1-2 keepers, 11-15 defenders, 21-25 midfielders, 31-33 forwards, all from different clubs.
const fullSquad = [1, 2, 11, 12, 13, 14, 15, 21, 22, 23, 24, 25, 31, 32, 33];
const lineOf = (id) => (id < 10 ? "GKP" : id < 20 ? "DEF" : id < 30 ? "MID" : "FWD");
const squadPlayers = Object.fromEntries([...fullSquad, 26].map((id) => [id, player(`P${id}`, lineOf(id), id, 5)]));
// everyone is expected to score 2, except the players given here
const points = (special) => (id) => special[id] ?? 2;

test("plan: the best 11 is a legal team with one goalkeeper, the better one", () => {
  const best = bestEleven(fullSquad, squadPlayers, points({ 2: 5 }));
  assert.strictEqual(best.eleven.length, 11);
  assert.ok(best.eleven.includes(2) && !best.eleven.includes(1));
  assert.strictEqual(best.xpts, 25); // 5 + 10 x 2
});

test("plan: the formation follows the best players", () => {
  const strongMid = { 21: 6, 22: 6, 23: 6, 24: 6, 25: 6 };
  assert.match(bestEleven(fullSquad, squadPlayers, points(strongMid)).formation, /^\d-5-\d$/);
  const strongAttack = { 31: 9, 32: 9, 33: 9, 21: 6, 22: 6, 23: 6, 24: 6 };
  assert.strictEqual(bestEleven(fullSquad, squadPlayers, points(strongAttack)).formation, "3-4-3");
});

test("plan: at least 3 defenders and 1 forward play, even when they are weak", () => {
  const weak = { 11: 0, 12: 0, 13: 0, 14: 0, 15: 0, 31: 0, 32: 0, 33: 0 };
  const best = bestEleven(fullSquad, squadPlayers, points(weak));
  const count = (line) => best.eleven.filter((id) => lineOf(id) === line).length;
  assert.ok(count("DEF") >= 3 && count("FWD") >= 1);
});

test("plan: a squad that can't fill 11 legal places has no best 11", () => {
  assert.strictEqual(bestEleven([1, 11, 21], squadPlayers, points({})), null);
});

// ---------- the whole plan ----------
const basePlan = {
  squad: fullSquad, startFree: 1, gameweeks: [19, 20], playersById: squadPlayers, budget: 100,
  xptsOf: (id, gw) => (id === 26 ? (gw === 19 ? 3 : 8) : 2), // player 26 is great in GW20
};

test("plan: the total adds up both weeks", () => {
  const plan = evaluatePlan({ ...basePlan, weeks: [[], []] });
  assert.deepStrictEqual(plan.weeks.map((week) => week.net), [22, 22]);
  assert.strictEqual(plan.total, 44);
});

test("plan: a new player counts from the week he comes in", () => {
  const early = evaluatePlan({ ...basePlan, weeks: [[{ out: 25, in: 26 }], []] });
  const late = evaluatePlan({ ...basePlan, weeks: [[], [{ out: 25, in: 26 }]] });
  assert.deepStrictEqual(early.weeks.map((week) => week.net), [23, 28]);
  assert.deepStrictEqual(late.weeks.map((week) => week.net), [22, 28]);
});

test("plan: extra transfers are taken off that week's points", () => {
  const plan = evaluatePlan({ ...basePlan, startFree: 0, weeks: [[{ out: 25, in: 26 }], []] });
  assert.strictEqual(plan.weeks[0].cost, 4);
  assert.strictEqual(plan.weeks[0].net, 19); // 23 - 4
});

test("plan: a refused transfer costs nothing and does not use a free transfer", () => {
  const plan = evaluatePlan({ ...basePlan, weeks: [[{ out: 11, in: 26 }], []] });
  assert.match(plan.weeks[0].reason, /can't replace/);
  assert.strictEqual(plan.weeks[0].cost, 0);
  assert.strictEqual(plan.weeks[1].free, 2);
});

// ---------- Wildcard and Free Hit ----------
const swap25 = [{ out: 25, in: 26 }];

test("plan: transfers cost nothing in a Wildcard or Free Hit week", () => {
  for (const chip of ["wildcard", "freehit"]) {
    const [week] = transferCosts([8], 1, [chip]);
    assert.deepStrictEqual([week.extra, week.cost], [0, 0]);
  }
  assert.strictEqual(transferCosts([8], 1, ["bboost"])[0].cost, 28); // the other chips do not change transfers
});

test("plan: you keep your saved free transfers after a Wildcard or Free Hit, without a new one", () => {
  assert.deepStrictEqual(column(transferCosts([8, 0, 0], 4, ["freehit"]), "free"), [4, 4, 5]);
  assert.deepStrictEqual(column(transferCosts([0, 8, 0], 1, [null, "wildcard"]), "free"), [1, 2, 2]);
});

test("plan: the old squad comes back the week after a Free Hit", () => {
  const plan = evaluatePlan({ ...basePlan, weeks: [swap25, []], chips: ["freehit", null] });
  assert.ok(plan.weeks[0].squad.includes(26) && !plan.weeks[0].squad.includes(25));
  assert.deepStrictEqual(plan.weeks[1].squad, basePlan.squad);
  assert.strictEqual(plan.weeks[0].chip, "freehit");
});

test("plan: a Wildcard squad stays", () => {
  const plan = evaluatePlan({ ...basePlan, startFree: 0, weeks: [swap25, []], chips: ["wildcard", null] });
  assert.ok(plan.weeks[1].squad.includes(26));
  assert.strictEqual(plan.weeks[0].cost, 0);
});

test("plan: a Free Hit still has to follow the squad rules", () => {
  const plan = evaluatePlan({ ...basePlan, weeks: [[{ out: 11, in: 26 }], []], chips: ["freehit", null] });
  assert.ok(plan.weeks[0].reason);
  assert.deepStrictEqual(plan.weeks[0].squad, basePlan.squad);
});

test("plan: transfers after a Free Hit start from the old squad", () => {
  const plan = evaluatePlan({ ...basePlan, weeks: [swap25, swap25], chips: ["freehit", null] });
  assert.strictEqual(plan.weeks[1].reason, null); // 25 is back, so he can be sold again
  assert.ok(plan.weeks[1].squad.includes(26));
});

// ---------- Bench Boost and Triple Captain ----------
test("plan: Bench Boost counts all 15 players, in that week only", () => {
  const xptsOf = (id) => (id === 31 ? 7 : 2);
  const plan = evaluatePlan({ ...basePlan, xptsOf, weeks: [[], []], chips: ["bboost", null] });
  assert.strictEqual(plan.weeks[0].chipXpts, 8); // 4 on the bench x 2
  assert.strictEqual(plan.weeks[0].net, 7 + 14 * 2); // everybody
  assert.strictEqual(plan.weeks[1].net, 7 + 10 * 2); // the best 11 again
});

test("plan: Triple Captain adds the captain's points once more", () => {
  const xptsOf = (id, gw) => (id === 31 && gw === 19 ? 7 : id === 21 && gw === 20 ? 9 : 2);
  const first = evaluatePlan({ ...basePlan, xptsOf, weeks: [[], []], chips: ["3xc", null] });
  assert.deepStrictEqual([first.weeks[0].captain, first.weeks[0].chipXpts], [31, 7]);
  const second = evaluatePlan({ ...basePlan, xptsOf, weeks: [[], []], chips: [null, "3xc"] });
  assert.deepStrictEqual([second.weeks[1].captain, second.weeks[1].chipXpts], [21, 9]); // the best player of that week
  assert.strictEqual(second.total - first.total, 2);
});

test("plan: Bench Boost and Triple Captain do not make transfers free", () => {
  const plan = evaluatePlan({ ...basePlan, startFree: 0, weeks: [swap25, []], chips: ["bboost", null] });
  assert.strictEqual(plan.weeks[0].cost, 4);
  assert.strictEqual(plan.weeks[0].net, plan.weeks[0].xpts + plan.weeks[0].chipXpts - 4);
});

test("plan: without a chip, or with a Wildcard or Free Hit, no extra points are added", () => {
  for (const chip of [null, "wildcard", "freehit"]) {
    const plan = evaluatePlan({ ...basePlan, weeks: [[], []], chips: [chip, null] });
    assert.deepStrictEqual([plan.weeks[0].chipXpts, plan.weeks[0].captain], [0, null]);
    assert.strictEqual(plan.total, evaluatePlan({ ...basePlan, weeks: [[], []] }).total);
  }
});

// ---------- suggest a plan ----------
// Extra players who could come in. Everyone in the squad scores 2 a week and costs 5.
const market = {
  ...squadPlayers,
  41: player("Good mid", "MID", 41, 5), 42: player("Great mid", "MID", 42, 8), 43: player("Good fwd", "FWD", 43, 5),
  44: player("Cheap def", "DEF", 44, 2),
};
const suggest = (scores, options = {}) => suggestTransfers({
  squad: fullSquad, candidates: [41, 42, 43, 44], startFree: 1, gameweeks: [19, 20], playersById: market, budget: 75,
  xptsOf: points(scores), isEasier: () => true, ...options,
});
const buys = (idea) => idea.transfers.map((t) => t.in).sort();
const sells = (idea) => idea.transfers.map((t) => t.out).sort();

test("plan: every player gets at most one suggestion, the best one first", () => {
  const { one } = suggest({ 41: 4, 42: 3, 43: 5 }, { budget: 99 });
  const sold = one.map((option) => option.transfers[0].out);
  assert.strictEqual(new Set(sold).size, sold.length); // nobody is listed twice
  assert.deepStrictEqual(sold.slice().sort(), [21, 22, 23, 24, 25, 31, 32, 33]); // all midfielders and forwards
  assert.deepStrictEqual(buys(one[0]), [43]);
  assert.strictEqual(one[0].gain, 6); // (5 - 2) x 2 weeks
  assert.ok(one.filter((option) => sells(option)[0] < 30).every((option) => buys(option)[0] === 41)); // 41 beats 42
});

test("plan: the new player must be expected to score more than the one he replaces", () => {
  const { one } = suggest({ 41: 4, 21: 5 });
  assert.ok(!one.some((option) => sells(option)[0] === 21)); // 21 already scores more than 41
  assert.ok(one.some((option) => sells(option)[0] === 22));
});

test("plan: a player with easier games is chosen first, even if another scores a bit more", () => {
  const isEasier = (out, id) => id === 42;
  const { one } = suggest({ 41: 5, 42: 4 }, { budget: 99, isEasier });
  assert.deepStrictEqual(one[0].transfers[0].in, 42);
  assert.strictEqual(one[0].transfers[0].easier, true);
});

test("plan: when nobody with easier games fits, the best other player is shown and marked", () => {
  const isEasier = (out, id) => id === 42; // costs too much
  const { one } = suggest({ 41: 4, 42: 6 }, { isEasier });
  assert.deepStrictEqual([one[0].transfers[0].in, one[0].transfers[0].easier], [41, false]);
});

test("plan: each player also gets up to 2 other replacements to compare, all of them legal", () => {
  const { one } = suggest({ 41: 4, 42: 5 }, { budget: 99 });
  assert.deepStrictEqual([buys(one[0]), one[0].others.map(buys)], [[42], [[41]]]);
  const [cheap] = suggest({ 41: 4, 42: 5 }).one; // now 42 is too expensive
  assert.deepStrictEqual([buys(cheap), cheap.others], [[41], []]);
});

test("plan: a second transfer above your free ones has its 4 points taken off", () => {
  const [best] = suggest({ 41: 4, 43: 5 }).two;
  assert.deepStrictEqual(buys(best), [41, 43]);
  assert.strictEqual(best.cost, 4);
  assert.strictEqual(best.gain, 6); // 6 + 4 - 4
  assert.strictEqual(suggest({ 41: 4, 43: 5 }, { startFree: 2 }).two[0].gain, 10);
});

test("plan: a pair that does not earn back its 4 points is not suggested", () => {
  assert.deepStrictEqual(suggest({ 41: 3, 43: 2.5 }).two, []); // +2 and +1 over two weeks
});

test("plan: a cheaper player can pay for a great one you could not afford alone", () => {
  const { one, two } = suggest({ 42: 9, 44: 2.5 }); // 42 costs 3 more than we have, 44 saves 3
  assert.ok(!one.some((option) => buys(option)[0] === 42));
  assert.deepStrictEqual(buys(two[0]), [42, 44]);
});

test("plan: a player who would only sit on the bench is not worth a transfer", () => {
  assert.deepStrictEqual(suggest({ 41: 2, 43: 1 }), { one: [], two: [] });
});

test("plan: a player is sold in one pair only", () => {
  const { two } = suggest({ 41: 6, 42: 6, 43: 6, 44: 6 }, { startFree: 2, budget: 99 });
  const sold = two.flatMap(sells);
  assert.ok(two.length > 1);
  assert.strictEqual(new Set(sold).size, sold.length);
  assert.strictEqual(suggest({ 41: 6, 42: 6, 43: 6, 44: 6 }, { startFree: 2, budget: 99, pairCount: 1 }).two.length, 1);
});

test("plan: the gain is the same as putting the option in the plan", () => {
  const scores = { 41: 4, 42: 6, 43: 5, 44: 3 };
  const plan = (first) => evaluatePlan({
    squad: fullSquad, weeks: [first, []], startFree: 1, gameweeks: [19, 20], playersById: market, budget: 75, xptsOf: points(scores),
  }).total;
  const { one, two } = suggest(scores);
  assert.ok(one.length && two.length);
  for (const option of [...one, ...two]) {
    assert.ok(Math.abs(plan(option.transfers) - plan([]) - option.gain) < 1e-9);
  }
});

test("plan: the first pair is the true best one (checked by trying every pair)", () => {
  const scores = { 41: 4, 42: 6, 43: 5, 44: 3, 21: 1, 31: 0, 11: 1 };
  const setup = { squad: fullSquad, startFree: 2, gameweeks: [19, 20], playersById: market, budget: 76, xptsOf: points(scores) };
  const total = (first) => evaluatePlan({ ...setup, weeks: [first, []] });
  const swaps = fullSquad.flatMap((out) => [41, 42, 43, 44]
    .filter((id) => market[id].position === market[out].position && points(scores)(id) > points(scores)(out))
    .map((id) => ({ out, in: id })));
  let best = 0;
  for (const a of swaps) {
    for (const b of swaps) {
      const plan = total([a, b]);
      if (!plan.weeks[0].reason) best = Math.max(best, plan.total - total([]).total);
    }
  }
  assert.ok(best > 0);
  assert.strictEqual(suggest(scores, { startFree: 2, budget: 76 }).two[0].gain, best);
});

test("plan: choosing a position gives suggestions for that position only, in pairs too", () => {
  const scores = { 41: 4, 42: 4, 43: 9, 44: 3 };
  const setup = { startFree: 2, budget: 99 };
  const positionsSold = (options) => [...new Set(options.flatMap(sells).map((id) => market[id].position))];
  const mids = suggest(scores, { ...setup, position: "MID" });
  assert.deepStrictEqual([positionsSold(mids.one), positionsSold(mids.two)], [["MID"], ["MID"]]);
  assert.deepStrictEqual(buys(mids.two[0]), [41, 42]);
  assert.strictEqual(suggest(scores, setup).one.length, 13); // all: 5 DEF + 5 MID + 3 FWD
});

test("plan: a position where nobody better can come in gives an empty list", () => {
  assert.deepStrictEqual(suggest({ 41: 4 }, { position: "GKP" }), { one: [], two: [] });
});
