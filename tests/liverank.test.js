// Tests for the live league table in web/liverank.js. Run with: node --test tests/*.test.js
const test = require("node:test");
const assert = require("node:assert");
const { AT_ONCE, pointsBefore, liveTable, myGaps, isLeagueLive, loadTeams } = require("../web/liverank.js");

const GW = 19;
const totals = new Map([[1, { points: 10 }], [2, { points: 3 }], [3, { points: 6 }]]);
// A small team: player 1 is the captain, player 2 starts, player 3 is on the bench
const team = (total_points, options = {}) => ({
  gameweek: GW, points: 0, transfers_cost: 0, chip: null, total_points,
  picks: [{ player_id: 1, slot: 1, captain: true }, { player_id: 2, slot: 2 }, { player_id: 3, slot: 12 }], ...options,
});
const manager = (team_id, total_points) => ({ team_id, total_points });
const table = (managers, teams) => liveTable(managers, new Map(Object.entries(teams).map(([id, t]) => [Number(id), t])), totals, GW);

test("live rank: this gameweek is taken out of FPL's total, so it is not counted twice", () => {
  // 1000 before, then 30 points and a hit of 4: FPL already shows 1026
  assert.strictEqual(pointsBefore(team(1026, { points: 30, transfers_cost: 4 })), 1000);
  const before = table([manager(7, 1000)], { 7: team(1000) });
  const halfway = table([manager(7, 1012)], { 7: team(1012, { points: 12 }) });
  assert.deepStrictEqual([before[0].total, halfway[0].total], [1023, 1023]); // 2 x 10 + 3
});

test("live rank: transfers cost points", () => {
  const [row] = table([manager(7, 992)], { 7: team(992, { transfers_cost: 8 }) });
  assert.deepStrictEqual([row.live, row.total], [15, 1015]); // 23 - 8, on top of 1000
});

test("live rank: Triple Captain and Bench Boost count", () => {
  const live = (chip) => table([manager(7, 1000)], { 7: team(1000, { chip }) })[0].live;
  assert.deepStrictEqual([live(null), live("3xc"), live("bboost")], [23, 33, 29]);
});

test("live rank: best first, the same points share a rank, and move shows who climbs", () => {
  const noCaptain = { picks: [{ player_id: 2, slot: 1 }] }; // 3 points
  const result = table(
    [manager(1, 1010), manager(2, 1007), manager(3, 990), manager(4, 900)],
    { 1: team(1010, noCaptain), 2: team(1007), 3: team(990), 4: team(900) });
  assert.deepStrictEqual(result.map((r) => [r.team_id, r.total, r.rank, r.move]),
    [[2, 1030, 1, 1], [1, 1013, 2, -1], [3, 1013, 2, 1], [4, 923, 4, 0]]);
});

test("live rank: a team we could not load, or from another gameweek, keeps FPL's total", () => {
  const result = table([manager(1, 1100), manager(2, 1000)], { 2: team(1000, { gameweek: 18 }) });
  assert.deepStrictEqual(result.map((r) => [r.known, r.live, r.total, r.move]),
    [[false, null, 1100, null], [false, null, 1000, null]]);
});

test("live rank: my gaps to the leader, the manager above and the one below", () => {
  const rows = [[1, 100], [2, 90], [3, 80], [4, 80], [5, 70]].map(([team_id, total]) => ({ team_id, total }));
  const gaps = myGaps(rows, 4);
  assert.deepStrictEqual([gaps.toLeader, gaps.above.team_id, gaps.toAbove, gaps.below.team_id, gaps.toBelow], [20, 2, 10, 5, 10]);
  const first = myGaps(rows, 1);
  assert.deepStrictEqual([first.toLeader, first.above, first.toBelow], [0, null, 10]);
  assert.strictEqual(myGaps(rows, 5).below, null);
  assert.strictEqual(myGaps(rows, 99), null);
});

test("live rank: only between the first kickoff and FPL's last check", () => {
  const game = (started, confirmed) => ({ started, confirmed });
  assert.ok(!isLeagueLive([game(false, false), game(false, false)])); // before the gameweek
  assert.ok(isLeagueLive([game(true, false), game(false, false)]));
  assert.ok(isLeagueLive([game(true, true), game(false, false)])); // Friday is done, Saturday is still to come
  assert.ok(!isLeagueLive([game(true, true), game(true, true)])); // FPL's own table is right now
  assert.ok(!isLeagueLive([]));
});

test("load teams: a saved team is not asked again, but one from an old gameweek is", async () => {
  const asked = [];
  const saved = { 1: { gameweek: 19, name: "saved" }, 2: { gameweek: 18 } };
  const ask = async (id) => { asked.push(id); return { gameweek: 19, name: "new" }; };
  const teams = await loadTeams({ ids: [1, 2, 3], gameweek: 19, saved, ask });
  assert.deepStrictEqual(asked, [2, 3]);
  assert.deepStrictEqual([teams.get(1).name, teams.get(2).name, teams.size], ["saved", "new", 3]);
});

test("load teams: never more than a few at once", async () => {
  let now = 0;
  let most = 0;
  const ask = async () => {
    most = Math.max(most, ++now);
    await new Promise((done) => setTimeout(done, 1));
    now -= 1;
    return { gameweek: 19 };
  };
  const ids = Array.from({ length: 50 }, (_, i) => i + 1);
  const progress = [];
  const teams = await loadTeams({ ids, gameweek: 19, ask, onProgress: (ready) => progress.push(ready) });
  assert.strictEqual(most, AT_ONCE);
  assert.deepStrictEqual([teams.size, progress.at(-1)], [50, 50]);
});

test("load teams: one failure is left out, and the others still count", async () => {
  const ask = async (id) => { if (id === 2) throw new Error("no team"); return { gameweek: 19 }; };
  const teams = await loadTeams({ ids: [1, 2, 3, 4], gameweek: 19, ask });
  assert.deepStrictEqual([...teams.keys()].sort(), [1, 3, 4]);
});

test("load teams: stops asking when everything fails", async () => {
  let asked = 0;
  const ask = async () => { asked += 1; throw new Error("down"); };
  const teams = await loadTeams({ ids: Array.from({ length: 50 }, (_, i) => i), gameweek: 19, ask });
  assert.strictEqual(teams.size, 0);
  assert.ok(asked <= AT_ONCE + 3);
});
