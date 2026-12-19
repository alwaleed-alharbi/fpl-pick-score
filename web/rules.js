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

if (typeof module !== "undefined") module.exports = { MAX_PER_CLUB, clubCount, clubIsFull };
