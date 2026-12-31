// Tests for web/chips.js. Run with: node --test tests/*.test.js
const test = require("node:test");
const assert = require("node:assert");
const { CHIPS, chipSet, chipProblem, chipsFor, checkPlannedChips, chipsToLose, chipsLeftText } = require("../web/chips.js");

const ALL = Object.keys(CHIPS);
const chip = (name, event) => ({ name, event });

test("chips: the first set ends in GW19 and the second starts in GW20", () => {
  assert.deepStrictEqual([1, 19, 20, 38].map((gw) => chipSet(gw).number), [1, 1, 2, 2]);
  assert.strictEqual(chipSet(39), null);
});

test("chips: a used chip is gone until the end of its set, then all 4 come back", () => {
  const used = [chip("3xc", 3), chip("wildcard", 4), chip("freehit", 14)];
  assert.deepStrictEqual(chipsFor(19, used), ["bboost"]);
  assert.deepStrictEqual(chipsFor(20, used), ALL);
});

test("chips: a chip you did not use in the first set is not added to the second", () => {
  const used = [chip("bboost", 21)]; // nothing used before GW20
  assert.ok(!chipsFor(25, used).includes("bboost"));
});

test("chips: only one chip per gameweek", () => {
  assert.deepStrictEqual(chipsFor(21, [chip("bboost", 21)]), []);
  assert.match(chipProblem("wildcard", 21, [chip("bboost", 21)]), /Only one chip.*Bench Boost/);
});

test("chips: a chip planned for a later week can't be used earlier in the same set", () => {
  assert.match(chipProblem("wildcard", 21, [chip("wildcard", 23)]), /already used in GW23/);
});

test("chips: Free Hit can't be played in GW19 and GW20, in either order of planning", () => {
  assert.match(chipProblem("freehit", 20, [chip("freehit", 19)]), /two weeks in a row \(GW19 and GW20\)/);
  assert.match(chipProblem("freehit", 19, [chip("freehit", 20)]), /two weeks in a row \(GW19 and GW20\)/);
  assert.strictEqual(chipProblem("freehit", 21, [chip("freehit", 19)]), null);
  assert.strictEqual(chipProblem("bboost", 20, [chip("bboost", 19)]), null); // the other chips can
});

test("chips: no Wildcard or Free Hit in GW1", () => {
  assert.deepStrictEqual(chipsFor(1, []), ["bboost", "3xc"]);
  assert.deepStrictEqual(chipsFor(2, []), ALL);
});

test("chips: an unknown chip or gameweek is refused", () => {
  assert.ok(chipProblem("magic", 20, []));
  assert.deepStrictEqual(chipsFor(39, []), []);
});

test("chips: the sentence says what is left in this set only", () => {
  const used = [chip("3xc", 3), chip("wildcard", 4), chip("freehit", 14)];
  assert.strictEqual(chipsLeftText(19, used), "Chips left until GW19: Bench Boost.");
  assert.strictEqual(chipsLeftText(20, used), "Chips left until GW38: Wildcard, Free Hit, Bench Boost, Triple Captain.");
  assert.strictEqual(chipsLeftText(19, [...used, chip("bboost", 18)]), "No chips left until GW19.");
});

test("chips: when we don't know the used chips, we say nothing instead of guessing", () => {
  assert.strictEqual(chipsLeftText(19, null), "");
  assert.strictEqual(chipsLeftText(19, undefined), ""); // a team saved before this feature
});

const WEEKS = [19, 20, 21, 22, 23];

test("chips: a planned chip that breaks a rule is refused with the reason", () => {
  const used = [chip("3xc", 3)];
  const { chips, problems } = checkPlannedChips({ 19: "3xc", 20: "3xc", 22: "3xc", 23: "bboost" }, WEEKS, used);
  assert.deepStrictEqual(chips, { 20: "3xc", 23: "bboost" });
  assert.match(problems[19], /already used in GW3/);
  assert.match(problems[22], /already used in GW20/);
});

test("chips: planned chips of past gameweeks are ignored", () => {
  assert.deepStrictEqual(checkPlannedChips({ 18: "bboost" }, WEEKS, []), { chips: {}, problems: {} });
});

test("chips: you are warned about chips you will lose, until you use or plan them", () => {
  const used = [chip("3xc", 3), chip("wildcard", 4), chip("freehit", 14)];
  assert.deepStrictEqual(chipsToLose(WEEKS, used), { names: ["bboost"], lastGw: 19 });
  assert.strictEqual(chipsToLose(WEEKS, [...used, chip("bboost", 19)]), null);
  assert.deepStrictEqual(chipsToLose(WEEKS, [...used, chip("bboost", 20)]).names, ["bboost"]); // that is the new one
  assert.strictEqual(chipsToLose([20, 21, 22, 23, 24], used), null); // the second set ends in GW38
  assert.strictEqual(chipsToLose([35, 36, 37, 38], []).names.length, 4);
});
