// Tests for web/espn.js, with small pretend answers in the same shape as ESPN's.
// Run with: node --test tests/*.test.js
const test = require("node:test");
const assert = require("node:assert");
const { espnGameId, findPlayer, espnEvents, espnStats, espnGoals, espnLineup } = require("../web/espn.js");

const people = (...names) => names.map((name, i) => ({ player_id: i + 1, name }));
const event = (type, team, minute, names = [], scoringPlay = false) => ({
  type: { type }, team: { id: team }, clock: { displayValue: minute }, scoringPlay,
  participants: names.map((displayName) => ({ athlete: { displayName } })),
});
const summary = (keyEvents) => ({
  header: { competitions: [{ competitors: [{ homeAway: "home", team: { id: "1" } }, { homeAway: "away", team: { id: "2" } }] }] },
  keyEvents,
});

test("espn: finds the game, also for the two teams with another short name", () => {
  const game = (id, home, away) => ({ id, competitions: [{ competitors: [
    { homeAway: "away", team: { abbreviation: away } }, { homeAway: "home", team: { abbreviation: home } }] }] });
  const list = { events: [game("7", "HUL", "LEE"), game("8", "MAN", "MNC")] };
  assert.strictEqual(espnGameId(list, "HUL", "LEE"), "7");
  assert.strictEqual(espnGameId(list, "MUN", "MCI"), "8");
  assert.strictEqual(espnGameId(list, "LEE", "HUL"), null); // home and away matter
  assert.strictEqual(espnGameId({ code: 400 }, "HUL", "LEE"), null);
});

test("espn: matches full names to FPL's short names", () => {
  const found = (name, ...names) => findPlayer(name, people(...names))?.name ?? null;
  assert.strictEqual(found("Bruno Fernandes", "B.Fernandes", "Bruno G."), "B.Fernandes");
  assert.strictEqual(found("Martin Odegaard", "Ødegaard"), "Ødegaard");
  assert.strictEqual(found("Brandon Thomas-Asante", "Thomas", "Thomas-Asante"), "Thomas-Asante");
  assert.strictEqual(found("Junior Kroupi", "Kluivert"), null);
  assert.strictEqual(found("Junior Kroupi", "Kroupi.Jr"), "Kroupi.Jr");
  assert.strictEqual(found("Jacob Murphy", "Murphy", "J.Murphy"), "J.Murphy");
  assert.strictEqual(found("James Justin", "James", "Justin"), "Justin"); // the last name decides
  assert.strictEqual(found("Daniel James", "James", "Justin"), "James");
  assert.strictEqual(found("Alex Smith", "Smith", "Smith"), null); // two equally good matches: not sure
});

test("espn: events have a minute, a team, a scorer and an assist", () => {
  const playersOf = (side) => (side === "home" ? people("Saka") : [{ player_id: 9, name: "Elvedi" }, { player_id: 8, name: "Longstaff" }]);
  const events = espnEvents(summary([
    event("kickoff", undefined, ""),
    event("penalty---scored", "1", "5'", ["Bukayo Saka"], true),
    event("goal---header", "2", "45'+4'", ["Nico Elvedi", "Sean Longstaff"], true),
    event("own-goal", "1", "60'", ["Nico Elvedi"], true),
    event("red-card", "2", "70'", ["Somebody New"]),
    event("substitution", "2", "71'", ["Nico Elvedi", "Sean Longstaff"]),
  ]), playersOf);
  assert.deepStrictEqual(events.map((e) => [e.kind, e.minute, e.side, e.player.id, e.assist?.id ?? null]), [
    ["penalty", "5'", "home", 1, null],
    ["goal", "45+4'", "away", 9, 8],
    ["own_goal", "60'", "home", 9, null], // an Elvedi own goal counts for the home team
    ["red_card", "70'", "away", null, null],
  ]);
  assert.strictEqual(events[3].player.name, "Somebody New"); // not in FPL: ESPN's name
  assert.strictEqual(espnGoals(events, "home", 2).length, 2);
  assert.strictEqual(espnGoals(events, "home", 3), null); // FPL already has a goal that ESPN does not
});

test("espn: stats only when both teams have them", () => {
  const team = (homeAway, stats) => ({ homeAway, statistics: Object.entries(stats).map(([name, displayValue]) => ({ name, displayValue })) });
  const answer = { boxscore: { teams: [
    team("away", { possessionPct: "71.1", totalShots: "20", wonCorners: "5" }), team("home", { possessionPct: "28.9", totalShots: "0" })] } };
  assert.deepStrictEqual(espnStats(answer), [
    { label: "Possession", unit: "%", home: 28.9, away: 71.1 }, { label: "Shots", unit: "", home: 0, away: 20 },
  ]);
});

// 11 starters with their positions, and two players on the bench
const POSITIONS = {
  "4-2-3-1": "F AM-L AM AM-R LM RM LB CD-L CD-R RB G", "3-1-4-2": "G CD CD-L CD-R SW LM CM-L CM-R RM CF-L CF-R",
};
const roster = (formation) => ({ homeAway: "home", formation, roster: [
  ...POSITIONS[formation].split(" ").map((abbreviation) => ({ starter: true, position: { abbreviation }, athlete: { id: abbreviation, displayName: `Mr ${abbreviation}` } })),
  { starter: false, athlete: { id: "s1", displayName: "Bukayo Saka" } }, { starter: false, athlete: { id: "s2", displayName: "Someone Else" } }] });

test("espn: the lineup stands in the real formation, with the team's right side on your left", () => {
  const rows = (formation) => espnLineup({ rosters: [roster(formation)] }, "home", []).rows.map((row) => row.map((p) => p.name.slice(3)));
  assert.deepStrictEqual(rows("4-2-3-1"), [["G"], ["RB", "CD-R", "CD-L", "LB"], ["RM", "LM"], ["AM-R", "AM", "AM-L"], ["F"]]);
  assert.deepStrictEqual(rows("3-1-4-2"), [["G"], ["CD-R", "CD", "CD-L"], ["SW"], ["RM", "CM-R", "CM-L", "LM"], ["CF-R", "CF-L"]]);
});

test("espn: substitutions have a minute and the player who went off", () => {
  const swap = { ...event("substitution", "1", "58'"), participants: [
    { athlete: { id: "s1", displayName: "Bukayo Saka" } }, { athlete: { id: "F", displayName: "Mr F" } }] };
  const lineup = espnLineup({ rosters: [roster("4-2-3-1")], keyEvents: [swap] }, "home", [{ player_id: 7, name: "Saka" }]);
  assert.deepStrictEqual(lineup.subs, [{ id: 7, name: "Saka", off: null, on: "58'", replaced: "Mr F" }]);
  assert.strictEqual(lineup.rows[4][0].off, "58'");
  assert.deepStrictEqual(lineup.bench.map((p) => p.name), ["Someone Else"]);
});

test("espn: no lineup when it is not announced or not complete", () => {
  const short = roster("4-2-3-1");
  short.roster.shift();
  for (const rosters of [undefined, [], [{ homeAway: "home" }], [short], [{ ...roster("4-2-3-1"), formation: undefined }]]) {
    assert.strictEqual(espnLineup({ rosters }, "home", []), null);
  }
});

test("espn: an empty or strange answer gives empty lists, not an error", () => {
  for (const answer of [null, {}, { keyEvents: [{}] }, { boxscore: {} }]) {
    assert.deepStrictEqual(espnEvents(answer, () => []), []);
    assert.deepStrictEqual(espnStats(answer), []);
  }
});
