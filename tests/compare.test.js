// Tests for the Compare page rules (web/compare.js). Run with: node --test tests/
const test = require("node:test");
const assert = require("node:assert");
const { bestIndexes, radarPoint, radarPolygon, gameweekXpts, captainPicks } = require("../web/compare.js");

test("more is better: the highest value is best", () => {
  assert.deepStrictEqual(bestIndexes([24.5, 21.8, 22.5], "high"), [0]);
});

test("less is better: the cheapest price is best", () => {
  assert.deepStrictEqual(bestIndexes([8.0, 8.1, 11.7], "low"), [0]);
});

test("a tie for best makes both bold", () => {
  assert.deepStrictEqual(bestIndexes([1260, 1231, 1260], "high"), [0, 2]);
});

test("when everyone is equal, nobody is best", () => {
  assert.deepStrictEqual(bestIndexes([3, 3], "high"), []);
});

test("a missing value is skipped, and one player alone has no best", () => {
  assert.deepStrictEqual(bestIndexes([null, 90, 79], "high"), [1]);
  assert.deepStrictEqual(bestIndexes([null, 90], "high"), []);
});

test("radar: the first corner is straight up, score 100 reaches the outer ring", () => {
  assert.deepStrictEqual(radarPoint(0, 8, 100, 300, 300, 200), [300, 100]);
});

test("radar: corners go clockwise, a quarter turn per 2 of 8 corners", () => {
  assert.deepStrictEqual(radarPoint(2, 8, 100, 300, 300, 200), [500, 300]); // 3 o'clock
  assert.deepStrictEqual(radarPoint(4, 8, 50, 300, 300, 200), [300, 400]);  // 6 o'clock, halfway out
});

test("radar: score 0 is the centre, and scores are kept between 0 and 100", () => {
  assert.deepStrictEqual(radarPoint(3, 8, 0, 300, 300, 200), [300, 300]);
  assert.deepStrictEqual(radarPoint(0, 8, 150, 300, 300, 200), [300, 100]);
});

test("radar: the polygon text lists one x,y pair per corner", () => {
  assert.strictEqual(radarPolygon([100, 100, 100, 100], 0, 0, 10), "0,-10 10,0 0,10 -10,0");
});

// ---------- captain mode, issue #72 ----------
// A small helper so each test only writes what matters to it.
function player(id, xp, fixtures, extra = {}) {
  return { id, xp, fixtures, availability: 1, minutes: 85, form: 30, ...extra };
}
const home = (gw, diff = 2) => ({ gw, home: true, diff, oppName: "SUN" });
const away = (gw, diff = 4) => ({ gw, home: false, diff, oppName: "ARS" });

test("gameweek xPts: one game counts once", () => {
  assert.strictEqual(gameweekXpts([6.2, 4.0], [home(17), away(18)], 17), 6.2);
});

test("gameweek xPts: a double gameweek adds both games, a blank gameweek is 0", () => {
  assert.strictEqual(gameweekXpts([5, 4, 3], [home(17), away(17), home(18)], 17), 9);
  assert.strictEqual(gameweekXpts([5], [home(18)], 17), 0);
});

test("captain: highest next-gameweek xPts is captain, second is vice, from any position", () => {
  const picks = captainPicks([
    player("defender", [4.1], [home(17)]),
    player("striker", [8.4], [home(17)]),
    player("midfielder", [6.0], [away(17)]),
  ], 17);
  assert.deepStrictEqual(picks.map((p) => [p.id, p.role]),
    [["striker", "C"], ["midfielder", "V"], ["defender", null]]);
  assert.ok(picks[0].reasons.includes("Highest xPts next gameweek: 8.4"));
  assert.ok(picks[0].reasons.includes("Home vs SUN (easy)"));
});

test("captain: a double gameweek can beat a better single game", () => {
  const picks = captainPicks([
    player("single", [7.0], [home(17)]),
    player("double", [4.5, 4.0], [home(17), away(17)]),
  ], 17);
  assert.strictEqual(picks[0].id, "double");
  assert.ok(picks[0].reasons.includes("Double gameweek: 2 games"));
});

test("captain: a player with a blank gameweek never gets the armband", () => {
  const picks = captainPicks([
    player("blank", [9.0], [home(18)]),
    player("plays", [3.0], [home(17)]),
  ], 17);
  assert.deepStrictEqual(picks.map((p) => [p.id, p.role]), [["plays", "C"], ["blank", null]]);
  assert.ok(picks[1].reasons.includes("No game next gameweek (blank)"));
});

test("captain: chance of playing and low minutes show as warnings", () => {
  const [p] = captainPicks([player("doubt", [5.0], [home(17)], { availability: 0.75, minutes: 42 })], 17);
  assert.ok(p.reasons.includes("⚠ 75% chance to play"));
  assert.ok(p.reasons.includes("⚠ Rotation risk: 42 min a game lately"));
});

test("captain: unknown minutes give no rotation warning", () => {
  const [p] = captainPicks([player("new", [5.0], [home(17)], { minutes: null })], 17);
  assert.ok(!p.reasons.some((r) => r.includes("Rotation")));
});

test("captain: on equal xPts the safer player is captain", () => {
  const picks = captainPicks([
    player("doubt", [6.0], [home(17)], { availability: 0.5 }),
    player("fit", [6.0], [home(17)]),
  ], 17);
  assert.deepStrictEqual(picks.map((p) => p.id), ["fit", "doubt"]);
});

// My Team (issue #74) ranks a whole starting 11 with the same rule
test("captain: in a starting 11 only one captain and one vice are chosen", () => {
  const eleven = Array.from({ length: 11 }, (_, i) => player(`p${i}`, [i + 1], [home(17)]));
  const picks = captainPicks(eleven, 17);
  assert.deepStrictEqual(picks.filter((p) => p.role).map((p) => [p.id, p.role]), [["p10", "C"], ["p9", "V"]]);
  assert.strictEqual(picks.length, 11);
});

test("captain: in a starting 11 with blanks, only players with a game can be captain or vice", () => {
  const eleven = Array.from({ length: 11 }, (_, i) => player(`p${i}`, [9], [home(18)])); // all blank in GW17
  eleven[3] = player("plays", [2.5], [home(17)]);
  const roles = captainPicks(eleven, 17).filter((p) => p.role);
  assert.deepStrictEqual(roles.map((p) => [p.id, p.role]), [["plays", "C"]]);
});
