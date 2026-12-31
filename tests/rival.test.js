// Tests for web/rival.js. Run with: node --test tests/*.test.js
const test = require("node:test");
const assert = require("node:assert");
const { teamLines, compareTeams } = require("../web/rival.js");

// A team from a list of player ids: the first 11 start, the rest are on the bench
const team = (ids, captain = ids[0]) =>
  ids.map((id, i) => ({ player_id: id, slot: i + 1, captain: id === captain, vice: false }));
const range = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const ids = (list) => list.map((player) => player.id);

const mine = team(range(1, 15), 10);

test("rival: players are split into both, only mine and only theirs", () => {
  const theirs = team([...range(1, 9), 20, 21, 12, 13, 14, 22]);
  const { both, onlyMine, onlyTheirs } = compareTeams(mine, theirs);
  assert.deepStrictEqual(ids(both), [...range(1, 9), 12, 13, 14]);
  assert.deepStrictEqual(onlyMine, [{ id: 10, starts: true }, { id: 11, starts: true }, { id: 15, starts: false }]);
  assert.deepStrictEqual(onlyTheirs, [{ id: 20, starts: true }, { id: 21, starts: true }, { id: 22, starts: false }]);
});

test("rival: a shared player can start for one team and be on the other's bench", () => {
  const theirs = team([...range(1, 10), 12, 11, 13, 14, 15]); // 12 starts, 11 is on the bench
  const { both, onlyMine, onlyTheirs } = compareTeams(mine, theirs);
  assert.strictEqual(both.length, 15);
  assert.deepStrictEqual([onlyMine, onlyTheirs], [[], []]);
  assert.deepStrictEqual(both.find((p) => p.id === 11), { id: 11, mineStarts: true, theirsStarts: false });
  assert.deepStrictEqual(both.find((p) => p.id === 12), { id: 12, mineStarts: false, theirsStarts: true });
});

test("rival: the captains are compared", () => {
  assert.deepStrictEqual(compareTeams(mine, team(range(1, 15), 9)).captains, { mine: 10, theirs: 9, same: false });
  assert.deepStrictEqual(compareTeams(mine, team(range(1, 15), 10)).captains, { mine: 10, theirs: 10, same: true });
});

test("rival: two teams without a captain do not have the same captain", () => {
  const nobody = team([1, 2], 99);
  assert.deepStrictEqual(compareTeams(nobody, nobody).captains, { mine: null, theirs: null, same: false });
});

test("rival: the pitch has the starting 11 in lines and the bench in order", () => {
  const position = (id) => (id === 1 || id === 12 ? "GKP" : id <= 5 ? "DEF" : id <= 9 ? "MID" : "FWD");
  const shuffled = [...mine].reverse(); // FPL's order must not matter
  const lines = teamLines(shuffled, position);
  const players = Object.fromEntries(Object.entries(lines).map(([line, picks]) => [line, picks.map((p) => p.player_id)]));
  assert.deepStrictEqual(players, { GKP: [1], DEF: [2, 3, 4, 5], MID: [6, 7, 8, 9], FWD: [10, 11], bench: [12, 13, 14, 15] });
  assert.strictEqual(shuffled[0].player_id, 15); // the team passed in is not changed
});

test("rival: a player we don't know is left out instead of breaking the pitch", () => {
  const lines = teamLines(team([1, 2]), (id) => (id === 1 ? "GKP" : undefined));
  assert.deepStrictEqual(lines.GKP.length + lines.DEF.length + lines.MID.length + lines.FWD.length, 1);
});
