// Rules for looking at a rival's team (issue #84) that do not need the page, so they can be tested on
// their own (tests/rival.test.js runs them with Node's built-in test runner).
//
// picks: a team as the helper sends it, [{ player_id, slot, captain, vice }].
// Slots 1-11 are the starting 11, slots 12-15 are the bench in order.

const STARTERS = 11;
const isStarter = (pick) => pick.slot <= STARTERS;
const bySlot = (a, b) => a.slot - b.slot;

// The team as it stands on the pitch: { GKP: [picks], DEF, MID, FWD, bench }.
// positionOf(playerId) -> "GKP", "DEF", "MID" or "FWD", or undefined for a player we don't know.
function teamLines(picks, positionOf) {
  const lines = { GKP: [], DEF: [], MID: [], FWD: [], bench: [] };
  for (const pick of [...picks].sort(bySlot)) {
    if (!isStarter(pick)) lines.bench.push(pick);
    else lines[positionOf(pick.player_id)]?.push(pick);
  }
  return lines;
}

// My team against a rival's team.
// Returns { both, onlyMine, onlyTheirs, captains: { mine, theirs, same } }.
//   onlyMine, onlyTheirs: [{ id, starts }]     starts: is he in the starting 11?
//   both: [{ id, mineStarts, theirsStarts }], because one of you may have him on the bench
//   captains: player ids, or null when a team has no captain
// The lists keep the order of the team: starting 11 first, then the bench.
function compareTeams(mine, theirs) {
  const find = (picks, id) => picks.find((pick) => pick.player_id === id);
  const only = (picks, others) => [...picks].sort(bySlot)
    .filter((pick) => !find(others, pick.player_id))
    .map((pick) => ({ id: pick.player_id, starts: isStarter(pick) }));
  const both = [...mine].sort(bySlot)
    .filter((pick) => find(theirs, pick.player_id))
    .map((pick) => ({
      id: pick.player_id, mineStarts: isStarter(pick), theirsStarts: isStarter(find(theirs, pick.player_id)),
    }));
  const captainOf = (picks) => picks.find((pick) => pick.captain)?.player_id ?? null;
  const captains = { mine: captainOf(mine), theirs: captainOf(theirs) };
  return {
    both,
    onlyMine: only(mine, theirs),
    onlyTheirs: only(theirs, mine),
    captains: { ...captains, same: captains.mine !== null && captains.mine === captains.theirs },
  };
}

if (typeof module !== "undefined") {
  module.exports = { teamLines, compareTeams };
}
