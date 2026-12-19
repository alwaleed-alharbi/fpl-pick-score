// Tests for the FPL team rules (web/rules.js). Run with: node --test tests/*.test.js
const test = require("node:test");
const assert = require("node:assert");
const { clubCount, clubIsFull, substitute, compactStarters, fittingFormations } = require("../web/rules.js");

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

// ---------- substitutions (issue #70) ----------
// A 4-4-2 team: ids 1-11 start, 12-15 on the bench. The id says the position:
const POS = { 1: "GKP", 2: "DEF", 3: "DEF", 4: "DEF", 5: "DEF", 6: "MID", 7: "MID", 8: "MID", 9: "MID",
  10: "FWD", 11: "FWD", 12: "GKP", 13: "DEF", 14: "MID", 15: "FWD" };
const positionOf = (id) => POS[id];
const team442 = {
  "GKP-0": 1, "DEF-0": 2, "DEF-1": 3, "DEF-2": 4, "DEF-3": 5, "MID-0": 6, "MID-1": 7, "MID-2": 8, "MID-3": 9,
  "FWD-0": 10, "FWD-1": 11, "BEN-0": 12, "BEN-1": 13, "BEN-2": 14, "BEN-3": 15,
};

test("sub: same position, the formation stays and the two players change places", () => {
  const r = substitute(team442, positionOf, [4, 4, 2], "BEN-2", "MID-1"); // midfielder 14 for 7
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.formation, "4-4-2");
  assert.deepStrictEqual([r.squad["MID-0"], r.squad["MID-1"], r.squad["MID-2"], r.squad["MID-3"]], [6, 8, 9, 14]);
  assert.strictEqual(r.squad["BEN-2"], 7);
});

test("sub: a midfielder on for a defender turns 4-4-2 into 3-5-2", () => {
  const r = substitute(team442, positionOf, [4, 4, 2], "BEN-2", "DEF-0"); // midfielder 14 for defender 2
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.formation, "3-5-2");
  assert.deepStrictEqual([r.squad["DEF-0"], r.squad["DEF-1"], r.squad["DEF-2"]], [3, 4, 5]);
  assert.strictEqual(r.squad["DEF-3"], undefined);
  assert.strictEqual(r.squad["MID-4"], 14);
  assert.strictEqual(r.squad["BEN-2"], 2);
});

test("sub: a forward on for a midfielder turns 4-4-2 into 4-3-3", () => {
  assert.strictEqual(substitute(team442, positionOf, [4, 4, 2], "BEN-3", "MID-0").formation, "4-3-3");
});

test("sub: goalkeepers only swap with goalkeepers", () => {
  assert.strictEqual(substitute(team442, positionOf, [4, 4, 2], "BEN-0", "GKP-0").ok, true);
  const r = substitute(team442, positionOf, [4, 4, 2], "BEN-0", "DEF-0");
  assert.deepStrictEqual(r, { ok: false, reason: "A goalkeeper can only swap with a goalkeeper." });
});

test("sub: never fewer than 3 defenders", () => {
  const team352 = substitute(team442, positionOf, [4, 4, 2], "BEN-2", "DEF-0").squad; // now 3-5-2, defender 2 on the bench
  const r = substitute(team352, positionOf, [3, 5, 2], "BEN-3", "DEF-0"); // forward 15 for a defender
  assert.deepStrictEqual(r, { ok: false, reason: "You need at least 3 defenders." });
});

test("sub: never more than 3 forwards", () => {
  const team433 = substitute(team442, positionOf, [4, 4, 2], "BEN-3", "MID-0").squad; // 4-3-3, midfielder 6 on the bench
  const back = substitute(team433, positionOf, [4, 3, 3], "BEN-3", "FWD-0"); // midfielder back on for a forward: fine
  assert.strictEqual(back.formation, "4-4-2");
  const team = { ...team433, "BEN-1": 99 };
  const r = substitute(team, (id) => (id === 99 ? "FWD" : POS[id]), [4, 3, 3], "BEN-1", "MID-0");
  assert.deepStrictEqual(r, { ok: false, reason: "You can play at most 3 forwards." });
});

test("sub: needs a substitute and a starter, both filled, and never changes the team passed in", () => {
  assert.strictEqual(substitute(team442, positionOf, [4, 4, 2], "MID-0", "MID-1").ok, false);
  assert.strictEqual(substitute({ ...team442, "BEN-2": undefined }, positionOf, [4, 4, 2], "BEN-2", "MID-1").ok, false);
  substitute(team442, positionOf, [4, 4, 2], "BEN-2", "DEF-0");
  assert.strictEqual(team442["DEF-0"], 2);
});

test("sub: never overwrites a player hidden by a hand-picked formation", () => {
  // 4-4-2 on screen, but an old third forward still sits in FWD-2 (hidden): bringing on a forward would land there
  const team = { ...team442, "FWD-2": 98 };
  const r = substitute(team, (id) => (id === 98 ? "FWD" : POS[id]), [4, 4, 2], "BEN-3", "MID-0");
  assert.strictEqual(r.ok, false);
  assert.match(r.reason, /hidden by the formation menu/);
});

// ---------- formation menu (step 3b) ----------
const FORMATIONS = { "5-4-1": [5, 4, 1], "4-4-2": [4, 4, 2], "4-3-3": [4, 3, 3], "3-5-2": [3, 5, 2], "3-4-3": [3, 4, 3] };

test("formation menu: a full starting 11 fits exactly one formation", () => {
  assert.deepStrictEqual(fittingFormations(team442, FORMATIONS), ["4-4-2"]);
});

test("formation menu: with empty spots, every formation with room for all starters is offered", () => {
  const sevenStarters = { "GKP-0": 1, "DEF-0": 2, "DEF-1": 3, "DEF-2": 4, "MID-0": 6, "MID-1": 7, "FWD-0": 10 };
  assert.deepStrictEqual(fittingFormations(sevenStarters, FORMATIONS), Object.keys(FORMATIONS));
  const twoForwards = { ...sevenStarters, "FWD-1": 11 };
  assert.deepStrictEqual(fittingFormations(twoForwards, FORMATIONS), ["4-4-2", "4-3-3", "3-5-2", "3-4-3"]);
});

test("formation menu: starters are packed to the left, the bench stays as it is", () => {
  const gaps = { "DEF-0": 2, "DEF-2": 3, "DEF-3": 4, "BEN-2": 14 };
  assert.deepStrictEqual(compactStarters(gaps), { "DEF-0": 2, "DEF-1": 3, "DEF-2": 4, "BEN-2": 14 });
});
