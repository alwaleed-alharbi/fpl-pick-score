// Tests for the FPL team rules (web/rules.js). Run with: node --test tests/*.test.js
const test = require("node:test");
const assert = require("node:assert");
const { clubCount, clubIsFull } = require("../web/rules.js");

// players 1-4 play for club 10 (think Arsenal), player 5 for club 20
const playersById = { 1: { team_id: 10 }, 2: { team_id: 10 }, 3: { team_id: 10 }, 4: { team_id: 10 }, 5: { team_id: 20 } };
const squad = { "DEF-0": 1, "MID-0": 2, "FWD-0": 3, "MID-1": 5 };

test("counts the players of one club in the squad", () => {
  assert.strictEqual(clubCount(squad, playersById, 10), 3);
  assert.strictEqual(clubCount(squad, playersById, 20), 1);
});

test("a 4th player from the same club is not allowed in an empty slot", () => {
  assert.strictEqual(clubIsFull(squad, playersById, playersById[4], "DEF-1"), true);
});

test("replacing a player of that club with another one is allowed", () => {
  assert.strictEqual(clubIsFull(squad, playersById, playersById[4], "FWD-0"), false);
});

test("a club with fewer than 3 players is never full", () => {
  assert.strictEqual(clubIsFull(squad, playersById, playersById[5], "DEF-1"), false);
});

test("an empty squad has room for everyone", () => {
  assert.strictEqual(clubIsFull({}, playersById, playersById[1], "GKP-0"), false);
});
