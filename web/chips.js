// Chip rules (issue #82) that do not need the page, so they can be tested on their own
// (tests/chips.test.js runs them with Node's built-in test runner).

// The names are the ones FPL uses in its data.
const CHIPS = {
  wildcard: "Wildcard",
  freehit: "Free Hit",
  bboost: "Bench Boost",
  "3xc": "Triple Captain",
};

// Each set has all 4 chips, once. A chip you do not use in its set is lost.
const CHIP_SETS = [
  { number: 1, from: 1, to: 19 },
  { number: 2, from: 20, to: 38 },
];
const NOT_IN_GAMEWEEK_1 = ["wildcard", "freehit"]; // transfers are already free before the season starts

const FREE_TRANSFER_CHIPS = ["wildcard", "freehit"]; // transfers cost no points in the week you play one

const chipSet = (gw) => CHIP_SETS.find((set) => gw >= set.from && gw <= set.to) || null;

// Why you can't play this chip in this gameweek, or null if you can.
// used: every other chip you have played or planned, [{ name, event }] (event = the gameweek, like FPL's data).
function chipProblem(name, gw, used) {
  const set = chipSet(gw);
  if (!CHIPS[name] || !set) return "This chip does not exist.";
  if (gw === 1 && NOT_IN_GAMEWEEK_1.includes(name)) return `You can't play ${CHIPS[name]} in GW1.`;
  const sameWeek = used.find((chip) => chip.event === gw);
  if (sameWeek) return `Only one chip per gameweek: GW${gw} already has ${CHIPS[sameWeek.name]}.`;
  const before = used.find((chip) => chip.name === name && chipSet(chip.event) === set);
  if (before) return `${CHIPS[name]} is already used in GW${before.event}.`;
  // Only possible around the change of sets: the first Free Hit in GW19 and the second in GW20
  if (name === "freehit") {
    const nextTo = used.find((chip) => chip.name === name && Math.abs(chip.event - gw) === 1);
    if (nextTo) return `You can't play Free Hit two weeks in a row (GW${Math.min(gw, nextTo.event)} and GW${Math.max(gw, nextTo.event)}).`;
  }
  return null;
}

// The chips you can still play in this gameweek, e.g. ["bboost"].
const chipsFor = (gw, used) => Object.keys(CHIPS).filter((name) => !chipProblem(name, gw, used));

// Checks the chips you planned, week by week. planned: { gameweek: name }, e.g. { 21: "3xc" };
// used: the chips you have really played. Returns { chips: { gw: name }, problems: { gw: reason } }:
// a chip that breaks a rule (for example because you have played it since) goes to `problems`.
function checkPlannedChips(planned, gameweeks, used) {
  const accepted = [...used];
  const result = { chips: {}, problems: {} };
  for (const gw of gameweeks) {
    const name = planned[gw];
    if (!name) continue;
    const problem = chipProblem(name, gw, accepted);
    if (problem) {
      result.problems[gw] = problem;
    } else {
      result.chips[gw] = name;
      accepted.push({ name, event: gw });
    }
  }
  return result;
}

// Chips you will lose soon: their set ends during these gameweeks and they are not used or planned.
// used: played AND planned chips. Returns { names, lastGw } or null.
function chipsToLose(gameweeks, used) {
  const set = chipSet(gameweeks[0]);
  if (!set || !gameweeks.includes(set.to)) return null;
  const names = Object.keys(CHIPS).filter((name) => !used.some((chip) => chip.name === name && chipSet(chip.event) === set));
  return names.length ? { names, lastGw: set.to } : null;
}

// One sentence about the chips you have left in this gameweek's set.
// used: the chips you have played, or null when we don't know them.
function chipsLeftText(gw, used) {
  const set = chipSet(gw);
  if (!used || !set) return "";
  const usedInSet = used.filter((chip) => chipSet(chip.event) === set).map((chip) => chip.name);
  const left = Object.keys(CHIPS).filter((name) => !usedInSet.includes(name));
  if (!left.length) return `No chips left until GW${set.to}.`;
  return `Chips left until GW${set.to}: ${left.map((name) => CHIPS[name]).join(", ")}.`;
}

if (typeof module !== "undefined") {
  module.exports = { CHIPS, CHIP_SETS, FREE_TRANSFER_CHIPS, chipSet, chipProblem, chipsFor, checkPlannedChips, chipsToLose, chipsLeftText };
}
