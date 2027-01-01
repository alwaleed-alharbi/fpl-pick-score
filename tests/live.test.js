// Tests for web/live.js. Run with: node --test tests/*.test.js
const test = require("node:test");
const assert = require("node:assert");
const {
  gameState, nextRefresh, lineupsMayBeOut, gameBonus, livePoints, teamLivePoints, bestPlayers, gameLineups, predictedRows, lastGamesText, formText,
} = require("../web/live.js");

const NAMES = ["goals_scored", "assists", "own_goals", "penalties_saved", "penalties_missed",
  "yellow_cards", "red_cards", "saves", "bonus", "bps"];
const row = ([player_id, count]) => ({ player_id, count });

// A game with only what the test needs. home and away: { goals_scored: [[playerId, count]], ... }
function makeGame({ home = {}, away = {}, ...rest } = {}) {
  const events = Object.fromEntries(NAMES.map((name) => [name, {
    home: (home[name] || []).map(row), away: (away[name] || []).map(row),
  }]));
  return { id: 1, kickoff: "2027-01-01T20:00:00Z", started: false, finished: false, confirmed: false, minutes: 0, events, ...rest };
}
const kickoff = Date.parse("2027-01-01T20:00:00Z");
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

test("live: a game is soon, live or over", () => {
  assert.strictEqual(gameState(makeGame()), "soon");
  assert.strictEqual(gameState(makeGame({ started: true })), "live");
  assert.strictEqual(gameState(makeGame({ started: true, finished: true })), "over");
});

test("live: the page asks every minute during a game and waits for the next kickoff", () => {
  const over = makeGame({ started: true, finished: true });
  assert.strictEqual(nextRefresh([over, makeGame({ started: true })], kickoff), MINUTE);
  assert.strictEqual(nextRefresh([over, makeGame()], kickoff - 2 * HOUR), 2 * HOUR);
  assert.strictEqual(nextRefresh([makeGame()], kickoff + 5 * MINUTE), MINUTE); // a few minutes late
});

test("live: a game page also comes back for the lineups before kickoff", () => {
  const wait = (before) => nextRefresh([makeGame()], kickoff - before, true);
  assert.strictEqual(wait(5 * HOUR), 3.5 * HOUR); // 90 minutes before kickoff
  assert.strictEqual(wait(60 * MINUTE), 5 * MINUTE);
  assert.strictEqual(wait(2 * MINUTE), 2 * MINUTE);
  assert.strictEqual(lineupsMayBeOut(makeGame(), kickoff - 2 * HOUR), false);
  assert.strictEqual(lineupsMayBeOut(makeGame(), kickoff - HOUR), true);
  assert.strictEqual(lineupsMayBeOut(makeGame({ kickoff: null }), kickoff), false);
  assert.strictEqual(lineupsMayBeOut(makeGame({ started: true }), kickoff), true);
});

test("live: the page stops asking when no game is left", () => {
  assert.strictEqual(nextRefresh([makeGame({ started: true, finished: true })], kickoff), null);
  assert.strictEqual(nextRefresh([makeGame()], kickoff + 4 * HOUR), null); // probably postponed
  assert.strictEqual(nextRefresh([makeGame({ kickoff: null })], kickoff), null); // no date yet
  assert.strictEqual(nextRefresh([], kickoff), null);
});

test("live: bonus so far goes to the 3 best bonus scores", () => {
  const bonus = gameBonus(makeGame({ started: true, home: { bps: [[1, 40], [2, 20]] }, away: { bps: [[3, 30], [4, 10]] } }));
  assert.strictEqual(bonus.confirmed, false);
  assert.deepStrictEqual([...bonus.points], [[1, 3], [2, 1], [3, 2]]);
});

test("live: players with the same bonus score share the bonus", () => {
  const points = (bps) => [...gameBonus(makeGame({ started: true, home: { bps } })).points];
  assert.deepStrictEqual(points([[1, 40], [2, 40], [3, 30], [4, 20]]), [[1, 3], [2, 3], [3, 1]]);
  assert.deepStrictEqual(points([[1, 40], [2, 30], [3, 30], [4, 20]]), [[1, 3], [2, 2], [3, 2]]);
  assert.deepStrictEqual(points([[1, 40], [2, 30], [3, 20], [4, 20]]), [[1, 3], [2, 2], [3, 1], [4, 1]]);
});

test("live: FPL's real bonus is used when it is there, and not counted twice", () => {
  const game = makeGame({ started: true, finished: true, home: { bps: [[1, 40]], bonus: [[1, 3]] } });
  assert.strictEqual(gameBonus(game).confirmed, true);
  const totals = livePoints({ games: [game], players: [{ player_id: 1, game_id: 1, minutes: 90, points: 9 }] });
  assert.deepStrictEqual(totals.get(1), { points: 9, bonus: 0, minutes: 90 });
});

test("live: bonus so far is added to the points, and two games are added together", () => {
  const games = [makeGame({ started: true, home: { bps: [[1, 40]] } }), makeGame({ id: 2, started: true })];
  const players = [
    { player_id: 1, game_id: 1, minutes: 90, points: 6 }, { player_id: 1, game_id: 2, minutes: 30, points: 1 },
  ];
  assert.deepStrictEqual(livePoints({ games, players }).get(1), { points: 10, bonus: 3, minutes: 120 });
});

test("live: my points count the captain twice and leave out the bench, unless a chip changes it", () => {
  const picks = [
    { player_id: 1, slot: 1, captain: true }, { player_id: 2, slot: 2, captain: false },
    { player_id: 3, slot: 12, captain: false }, { player_id: 4, slot: 3, captain: false }, // 4 has not played yet
  ];
  const totals = new Map([[1, { points: 5 }], [2, { points: 2 }], [3, { points: 7 }]]);
  assert.strictEqual(teamLivePoints({ picks, chip: null }, totals), 12);
  assert.strictEqual(teamLivePoints({ picks, chip: "3xc" }, totals), 17);
  assert.strictEqual(teamLivePoints({ picks, chip: "bboost" }, totals), 19);
});

test("live: the best player has the highest bonus score, and equal players share it", () => {
  const best = (home, away) => bestPlayers(makeGame({ home: { bps: home }, away: { bps: away } })).map((p) => p.player_id);
  assert.deepStrictEqual(best([[1, 30], [2, 12]], [[3, 41]]), [3]);
  assert.deepStrictEqual(best([[1, 41]], [[3, 41]]), [1, 3]);
  assert.deepStrictEqual(best([], []), []); // the game has not started
});

test("live: lineups have the starters by position and the players who came on", () => {
  const game = makeGame({ id: 1, started: true, home: {}, away: {} });
  Object.assign(game, { home: { team_id: 10, score: 0 }, away: { team_id: 20, score: 0 } });
  const played = (player_id, minutes, started, game_id = 1) => ({ player_id, game_id, minutes, points: 1, started });
  const players = [
    played(1, 90, true), played(2, 70, true), played(3, 5, false), played(4, 20, false),
    played(5, 90, null), played(6, 90, true, 2), played(7, 90, true),
  ];
  const teamOf = (id) => (id === 7 ? 20 : 10);
  const positionOf = (id) => ({ 1: "GKP", 2: "MID", 5: "DEF", 7: "FWD" })[id];
  const { home, away } = gameLineups(game, players, teamOf, positionOf);
  const ids = (list) => list.map((p) => p.player_id);
  assert.deepStrictEqual([ids(home.GKP), ids(home.DEF), ids(home.MID), ids(home.FWD)], [[1], [5], [2], []]);
  assert.deepStrictEqual(ids(home.subs), [4, 3]); // most minutes first
  assert.deepStrictEqual(ids(away.FWD), [7]);
});

test("live: a predicted lineup is only used for its own gameweek and with known players", () => {
  const player = (player_id) => ({ player_id, score: 0.9, sure: "likely" });
  const file = { gameweek: 19, teams: { 10: { eleven: [player(1), player(2), player(3)], subs: [] } } };
  const positionOf = (id) => ({ 1: "GKP", 2: "MID", 3: "DEF" })[id];
  const ids = (rows) => rows.map((row) => row.map((p) => p.player_id));
  assert.deepStrictEqual(ids(predictedRows(file, 19, 10, positionOf)), [[1], [3], [2], []]);
  assert.strictEqual(predictedRows(file, 20, 10, positionOf), null); // an old prediction
  assert.strictEqual(predictedRows(file, 19, 20, positionOf), null); // no prediction for this club
  assert.strictEqual(predictedRows(file, 19, 10, (id) => (id === 2 ? undefined : "DEF")), null);
  assert.strictEqual(predictedRows(null, 19, 10, positionOf), null);
});

test("live: a predicted sub has a short text about his last games", () => {
  const last = [
    { started: false, minutes: 10, goals: 1, assists: 0 }, { started: true, minutes: 65, goals: 3, assists: 1 },
    { started: false, minutes: 0, goals: 0, assists: 0 }];
  assert.strictEqual(lastGamesText(last), "Sub 10', started 65', didn't play");
  assert.strictEqual(formText(last), "4 goals, 1 assist in the last 2 games");
  assert.strictEqual(formText(last.slice(2)), "");
  assert.strictEqual(lastGamesText([]), "");
});
