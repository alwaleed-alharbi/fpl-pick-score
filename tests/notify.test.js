// Tests for the alert rules in web/notify.js. Run with: node --test tests/*.test.js
const test = require("node:test");
const assert = require("node:assert");
const { ALERT_TYPES, takeSnapshot, findAlerts, lineupAlerts, cleanChoices, chosenAlerts, alertText } = require("../web/notify.js");

const MINE = [1, 2];
// A live answer with one game. events: { goals_scored: [[playerId, count]], ... }
function live(minutes, events = {}, id = 10) {
  const names = Object.values(ALERT_TYPES).map(([name]) => name).filter(Boolean);
  const rows = (name) => (events[name] || []).map(([player_id, count]) => ({ player_id, count }));
  return { games: [{ id, minutes, events: Object.fromEntries(names.map((name) => [name, { home: rows(name), away: [] }])) }] };
}
const snap = (...args) => takeSnapshot(live(...args), MINE);
const short = (alerts) => alerts.map((a) => `${a.type} ${a.player_id} ${a.total}`);

test("notify: a new goal by my player is an alert, and only once", () => {
  const first = findAlerts(snap(20), snap(21, { goals_scored: [[1, 1]] }));
  assert.deepStrictEqual(first.alerts, [{ type: "goal", player_id: 1, game_id: 10, total: 1 }]);
  const second = findAlerts(first.snapshot, snap(22, { goals_scored: [[1, 1]] }));
  assert.deepStrictEqual(second.alerts, []);
});

test("notify: other managers' players give no alerts", () => {
  assert.deepStrictEqual(findAlerts(snap(20), snap(21, { goals_scored: [[99, 1]] })).alerts, []);
});

test("notify: no alerts for old goals when the page opens, or for a game we see for the first time", () => {
  const now = snap(60, { goals_scored: [[1, 2]] });
  assert.deepStrictEqual(findAlerts(null, now).alerts, []);
  assert.deepStrictEqual(findAlerts(snap(60, {}, 77), now).alerts, []);
  assert.deepStrictEqual(short(findAlerts(now, snap(70, { goals_scored: [[1, 3]] })).alerts), ["goal 1 3"]);
});

test("notify: two goals at once are two alerts, and goals come before cards", () => {
  const { alerts } = findAlerts(snap(20), snap(25, { red_cards: [[2, 1]], goals_scored: [[1, 2]], assists: [[2, 1]] }));
  assert.deepStrictEqual(short(alerts), ["goal 1 1", "goal 1 2", "assist 2 1", "red_card 2 1"]);
});

test("notify: an older answer that arrives late does not repeat an alert", () => {
  const known = findAlerts(snap(20), snap(21, { goals_scored: [[1, 1]] })).snapshot;
  const late = findAlerts(known, snap(20));
  assert.deepStrictEqual(findAlerts(late.snapshot, snap(22, { goals_scored: [[1, 1]] })).alerts, []);
});

test("notify: after a cancelled goal (VAR), his next goal is an alert again", () => {
  const cancelled = findAlerts(snap(21, { goals_scored: [[1, 1]] }), snap(23));
  assert.deepStrictEqual(cancelled.alerts, []);
  assert.deepStrictEqual(short(findAlerts(cancelled.snapshot, snap(40, { goals_scored: [[1, 1]] })).alerts), ["goal 1 1"]);
});

test("notify: tells me who is not starting, but only when we are sure", () => {
  const player = (id) => ({ id, name: `Player ${id}` });
  const lineup = { rows: [[player(5)], [player(1)]], subs: [], bench: [player(2)] };
  const ids = (list, mine) => lineupAlerts(10, list, mine).map((a) => [a.player_id, a.on_bench]);
  assert.deepStrictEqual(ids(lineup, [1, 2, 3]), [[2, true], [3, false]]);
  const unknown = { ...lineup, rows: [[player(5)], [player(1), { id: null, name: "Somebody" }]] };
  assert.deepStrictEqual(ids(unknown, [1, 2, 3]), [[2, true]]); // player 3 could be "Somebody"
  assert.deepStrictEqual(lineupAlerts(10, null, [1]), []); // not announced yet
});

test("notify: only the kinds I switched on", () => {
  const alerts = [{ type: "goal" }, { type: "assist" }, { type: "red_card" }];
  assert.deepStrictEqual(chosenAlerts(alerts, { assist: false }).map((a) => a.type), ["goal", "red_card"]);
});

test("notify: alerts start switched off, and broken saved choices are repaired", () => {
  const fresh = cleanChoices(null);
  assert.strictEqual(fresh.on, false);
  assert.deepStrictEqual(Object.keys(fresh.types), Object.keys(ALERT_TYPES));
  assert.ok(Object.values(fresh.types).every((value) => value === true));
  const saved = cleanChoices({ on: true, types: { assist: false, something_old: true } });
  assert.deepStrictEqual([saved.on, saved.types.assist, saved.types.goal, "something_old" in saved.types], [true, false, true, false]);
  assert.strictEqual(cleanChoices({ on: "yes", types: 5 }).on, false);
});

test("notify: the text of an alert", () => {
  assert.strictEqual(alertText({ type: "goal", total: 1 }, "Saka"), "Goal: Saka");
  assert.strictEqual(alertText({ type: "goal", total: 2 }, "Saka"), "Goal number 2: Saka");
  assert.strictEqual(alertText({ type: "not_starting", on_bench: true }, "Saka"), "On the bench: Saka");
  assert.strictEqual(alertText({ type: "not_starting", on_bench: false }, "Saka"), "Not in the squad: Saka");
});
