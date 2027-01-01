// Tests for the "Rate my team" rules in web/rate.js. Run with: node --test tests/*.test.js
const test = require("node:test");
const assert = require("node:assert");
const { WEIGHTS, startLabel, strongEleven, cheapestBench, rateTeam, findFixes } = require("../web/rate.js");

// 40 players: 5 goalkeepers, 15 defenders, 15 midfielders, 5 forwards, two in each club.
// A player's price is 4 to 8, and he is expected to score exactly his price, so more money is more points.
const LINES = ["GKP", "DEF", "DEF", "DEF", "MID", "MID", "MID", "FWD"];
const players = Array.from({ length: 40 }, (_, i) => ({
  player_id: i + 1, position: LINES[i % 8], team_id: Math.floor(i / 2), price: 4 + Math.floor(i / 8),
}));
const playersById = Object.fromEntries(players.map((p) => [p.player_id, p]));
const price = (id) => playersById[id].price;
const take = (position, count, from) => players
  .filter((p) => p.position === position && p.price === from).slice(0, count).map((p) => p.player_id);
const eleven = [...take("GKP", 1, 8), ...take("DEF", 3, 8), ...take("DEF", 1, 7), ...take("MID", 3, 8), ...take("MID", 1, 7), ...take("FWD", 1, 8), ...take("FWD", 1, 7)];
const bench = [...take("GKP", 1, 4), ...take("DEF", 1, 4), ...take("MID", 1, 4), ...take("FWD", 1, 4)];
const perfect = {
  eleven, bench, captain: eleven[0], players, playersById, budget: 1000, gameweeks: [19, 20], xptsOf: price, labelOf: () => "likely",
};
const check = (result, name) => result.checks.find((c) => c.name === name);

test("rate: the weights are 100 together", () => {
  assert.strictEqual(Object.values(WEIGHTS).reduce((a, b) => a + b), 100);
});

test("rate: a perfect team gets 100", () => {
  const result = rateTeam(perfect);
  assert.strictEqual(result.score, 100);
  assert.deepStrictEqual(result.checks.map((c) => Math.round(c.score)), [100, 100, 100, 100, 100]);
});

test("rate: the best 11 stays inside the budget, with at most 3 players per club", () => {
  const { eleven: ids, points } = strongEleven(players, 60, price);
  assert.strictEqual(ids.length, 11);
  assert.ok(points <= 60 && points >= 57, `${points}`);
  const oneClub = players.map((p) => ({ ...p, team_id: p.price === 8 ? 99 : p.team_id }));
  const strong = strongEleven(oneClub, 1000, price).eleven;
  assert.strictEqual(strong.filter((id) => price(id) === 8).length, 3);
  assert.strictEqual(strongEleven(players, 10, price).eleven.length, 0); // no team for £10m
});

test("rate: the cheapest bench is one goalkeeper and three others", () => {
  assert.strictEqual(cheapestBench(players), 16);
});

test("rate: starters who will not play cost points and are named", () => {
  const out = new Set(eleven.slice(0, 2));
  const playing = check(rateTeam({ ...perfect, labelOf: (id) => (out.has(id) ? "out" : "likely") }), "playing");
  assert.ok(playing.score > 50 && playing.score < 55, `${playing.score}`);
  assert.deepStrictEqual(playing.risky, [...out]);
});

test("rate: a bench that does not play gets a low score", () => {
  const isBench = new Set(bench);
  const result = check(rateTeam({ ...perfect, labelOf: (id) => (isBench.has(id) ? "out" : "likely") }), "bench");
  assert.ok(result.score < 10);
  assert.deepStrictEqual(result.ready, []);
});

test("rate: the points of the checks add up to the score", () => {
  const result = rateTeam({ ...perfect, budget: 75, labelOf: (id) => (id % 3 ? "probably" : "bench") });
  assert.ok(result.score < 100);
  assert.strictEqual(result.checks.reduce((sum, c) => sum + c.points, 0), result.score);
});

test("rate: the captain is compared with the best player of the 11", () => {
  const weak = eleven.find((id) => price(id) === 7);
  const result = check(rateTeam({ ...perfect, captain: weak }), "captain");
  assert.strictEqual(Math.round(result.score), 75); // 7 of 8 points, and half would be 0
  assert.strictEqual(price(result.top), 8);
  assert.strictEqual(check(rateTeam({ ...perfect, captain: null }), "captain").score, 0);
  assert.strictEqual(check(rateTeam({ ...perfect, captain: bench[0] }), "captain").score, 0);
});

test("rate: no score for a squad that is not full, and no crash without expected points", () => {
  assert.strictEqual(rateTeam({ ...perfect, bench: bench.slice(1) }), null);
  assert.strictEqual(check(rateTeam({ ...perfect, xptsOf: () => 0 }), "eleven").score, 0);
});

test("rate: who starts comes from the predicted lineups, or from the injury news without them", () => {
  const file = { gameweek: 19, teams: { 7: { eleven: [{ player_id: 1, sure: "likely" }], subs: [{ player_id: 2, sure: "could" }] } } };
  const player = (player_id, availability, team_id = 7) => ({ player_id, availability, team_id });
  assert.strictEqual(startLabel(player(1, 1), file, 19), "likely");
  assert.strictEqual(startLabel(player(2, 1), file, 19), "could");
  assert.strictEqual(startLabel(player(3, 1), file, 19), "out"); // not in the predicted squad
  assert.strictEqual(startLabel(player(1, 0), file, 19), "out"); // injured after the prediction was made
  for (const args of [[file, 20], [null, 19]]) assert.strictEqual(startLabel(player(3, 1), ...args), "likely");
  assert.strictEqual(startLabel(player(3, 0.5), null, 19), "unsure");
  assert.strictEqual(startLabel(player(3, 1, 8), file, 19), "likely"); // a club without a prediction
});

// The perfect team, but with one weak thing in it
const everybody = players.map((p) => p.player_id);
const swapIn = (ids, out, coming) => ids.map((id) => (id === out ? coming : id));

test("rate: a perfect team needs no fixes", () => {
  assert.deepStrictEqual(findFixes(perfect, everybody), []);
});

test("rate: first the free fixes, and every fix makes the score better by its gain", () => {
  const strong = eleven.find((id) => playersById[id].position === "MID");
  const weak = bench.find((id) => playersById[id].position === "MID");
  const team = { ...perfect, eleven: swapIn(eleven, strong, weak), bench: swapIn(bench, weak, strong), captain: eleven.at(-1) };
  const fixes = findFixes(team, []);
  assert.deepStrictEqual(fixes.map((f) => [f.type, f.in]), [["swap", strong], ["captain", eleven[0]]]);
  const fixed = rateTeam({ ...team, captain: eleven[0], eleven: swapIn(team.eleven, fixes[0].out, strong), bench: swapIn(team.bench, strong, fixes[0].out) });
  assert.strictEqual(fixed.score, rateTeam(team).score + fixes[0].gain + fixes[1].gain);
});

test("rate: a transfer fixes a bench player who never plays, inside the budget", () => {
  const broken = bench.find((id) => playersById[id].position === "DEF");
  const team = { ...perfect, labelOf: (id) => (id === broken ? "out" : "likely") };
  const cost = [...eleven, ...bench].reduce((sum, id) => sum + price(id), 0);
  const [fix, ...rest] = findFixes({ ...team, budget: cost + 1 }, everybody);
  assert.deepStrictEqual([fix.type, fix.out, rest.length], ["transfer", broken, 0]);
  assert.ok(price(fix.in) <= 5 && playersById[fix.in].position === "DEF");
  assert.deepStrictEqual(findFixes({ ...team, budget: cost }, everybody), []); // nobody better costs the same here
});

test("rate: never more fixes than asked for, and none for a squad that is not full", () => {
  const team = { ...perfect, labelOf: (id) => (bench.includes(id) ? "out" : "likely") };
  assert.strictEqual(findFixes(team, everybody, 2).length, 2);
  assert.deepStrictEqual(findFixes({ ...team, bench: [] }, everybody), []);
});
