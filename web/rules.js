// FPL team rules that do not need the page, so they can be tested on their own
// (tests/rules.test.js runs them with Node's built-in test runner).

const MAX_PER_CLUB = 3; // FPL allows at most 3 players from the same club

// How many players of club `teamId` are in the squad, not counting the one in `ignoreSlot`.
// squad: { slotId: playerId }; playersById: { playerId: { team_id, ... } }.
function clubCount(squad, playersById, teamId, ignoreSlot) {
  return Object.entries(squad).filter(([slot, id]) =>
    slot !== ignoreSlot && playersById[id] && playersById[id].team_id === teamId).length;
}

// Would putting `player` into `slotId` give his club a 4th player?
// The player already in that slot leaves, so replacing one Arsenal player with another is fine.
function clubIsFull(squad, playersById, player, slotId) {
  return clubCount(squad, playersById, player.team_id, slotId) >= MAX_PER_CLUB;
}

// ---------- substitutions (issue #70) ----------
// FPL's starting 11: 1 goalkeeper and between these numbers of outfield players.
const LINE_LIMITS = { DEF: [3, 5], MID: [2, 5], FWD: [1, 3] };
const LINE_NAMES = { DEF: "defenders", MID: "midfielders", FWD: "forwards" };

// The starter spots of a formation [DEF, MID, FWD], e.g. [4, 4, 2] -> { DEF: ["DEF-0", ..., "DEF-3"], ... }.
function starterSlots([defenders, midfielders, forwards]) {
  const spots = (position, count) => Array.from({ length: count }, (_, i) => `${position}-${i}`);
  return { GKP: spots("GKP", 1), DEF: spots("DEF", defenders), MID: spots("MID", midfielders), FWD: spots("FWD", forwards) };
}

// Swap the player on bench spot `benchSlot` with the starter on `starterSlot`.
// squad: { slotId: playerId }; positionOf(playerId) -> "GKP" | "DEF" | "MID" | "FWD"; formation: [DEF, MID, FWD].
// Returns { ok: true, squad, formation } with the starters moved into the new formation's spots,
// or { ok: false, reason } when FPL would not allow it. The squad passed in is never changed.
function substitute(squad, positionOf, formation, benchSlot, starterSlot) {
  const fail = (reason) => ({ ok: false, reason });
  if (!benchSlot.startsWith("BEN-") || starterSlot.startsWith("BEN-")) return fail("Pick one substitute and one starter.");
  const inId = squad[benchSlot];
  const outId = squad[starterSlot];
  if (inId == null || outId == null) return fail("Both spots need a player.");
  const inPos = positionOf(inId);
  const outPos = positionOf(outId);
  if ((inPos === "GKP") !== (outPos === "GKP")) return fail("A goalkeeper can only swap with a goalkeeper.");

  // the new number of players in each line
  const counts = { GKP: 1, DEF: formation[0], MID: formation[1], FWD: formation[2] };
  counts[outPos] -= 1;
  counts[inPos] += 1;
  for (const [position, [min, max]] of Object.entries(LINE_LIMITS)) {
    if (counts[position] < min) return fail(`You need at least ${min} ${LINE_NAMES[position]}.`);
    if (counts[position] > max) return fail(`You can play at most ${max} ${LINE_NAMES[position]}.`);
  }

  // the starters of each line, in their current order: the one leaving out, the one coming in last
  const oldSlots = starterSlots(formation);
  const lines = {};
  for (const position of Object.keys(oldSlots)) {
    lines[position] = oldSlots[position].map((slot) => squad[slot]).filter((id) => id != null && id !== outId);
  }
  lines[inPos].push(inId);

  const result = { ...squad };
  Object.values(oldSlots).flat().forEach((slot) => delete result[slot]);
  const newFormation = [counts.DEF, counts.MID, counts.FWD];
  const newSlots = starterSlots(newFormation);
  // safety: a player hidden by a hand-picked formation must never be overwritten (and lost)
  const hidden = Object.values(newSlots).flat().filter((slot) => result[slot] != null);
  if (hidden.length) return fail("One of your players is hidden by the formation menu. Pick a formation that shows him first.");
  for (const position of Object.keys(newSlots)) {
    lines[position].forEach((id, i) => { result[newSlots[position][i]] = id; });
  }
  result[benchSlot] = outId; // the starter goes to the substitute's bench spot
  return { ok: true, squad: result, formation: newFormation.join("-") };
}

// ---------- formation menu (issue #70, step 3b) ----------
// Starters packed to the left of each line: DEF-0, DEF-2, DEF-3 become DEF-0, DEF-1, DEF-2.
// Then "how many players in a line" is all a formation needs to show every one of them.
function compactStarters(squad) {
  const result = {};
  const lines = {};
  for (const [slot, id] of Object.entries(squad)) {
    if (id == null) continue;
    const [line, index] = slot.split("-");
    if (line === "BEN") { result[slot] = id; continue; }
    (lines[line] = lines[line] || []).push([Number(index), id]);
  }
  for (const [line, entries] of Object.entries(lines)) {
    entries.sort((a, b) => a[0] - b[0]).forEach(([, id], i) => { result[`${line}-${i}`] = id; });
  }
  return result;
}

// The formations that show every starter: each line has at least as many spots as players.
// With a full starting 11 that is exactly one formation; with empty spots there are more.
function fittingFormations(squad, formations) {
  const count = { DEF: 0, MID: 0, FWD: 0 };
  for (const slot of Object.keys(compactStarters(squad))) {
    const line = slot.split("-")[0];
    if (line in count) count[line] += 1;
  }
  return Object.keys(formations).filter((name) => {
    const [d, m, f] = formations[name];
    return d >= count.DEF && m >= count.MID && f >= count.FWD;
  });
}

if (typeof module !== "undefined") {
  module.exports = {
    MAX_PER_CLUB, clubCount, clubIsFull, LINE_LIMITS, starterSlots, substitute, compactStarters, fittingFormations,
  };
}
