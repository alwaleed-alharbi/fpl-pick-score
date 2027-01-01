// Rules for the Differentials page (issue #91): good players that few managers own.
// They do not need the page, so they are tested on their own (tests/differentials.test.js).

const MAX_OWNED = 10; // in percent of all FPL managers; "under 10%" is the usual meaning of a differential
const WILL_START = ["likely", "probably"]; // the answers of startLabel (web/rate.js) we trust enough

// Ownership is a string in FPL's data and can be missing in an old file, so unknown is not the same as 0%
const isDifferential = (player) => typeof player.owned === "number" && player.owned < MAX_OWNED;

// The differentials, most expected points first: [{ player, points, start }].
//   pointsOf(id): expected points over the next gameweeks. They already know how hard the games are,
//                 so the fixtures are not counted a second time here.
//   startOf(id):  will he start? A key of START_CHANCE in web/rate.js
//   position:     "DEF", ... or null for all
//   maxPrice:     in millions, or null for all
function findDifferentials({ players, pointsOf, startOf, position = null, maxPrice = null }) {
  return players
    .filter((player) => isDifferential(player) && (!position || player.position === position) &&
      (maxPrice === null || player.price <= maxPrice))
    .map((player) => ({ player, points: pointsOf(player.player_id), start: startOf(player.player_id) }))
    .filter(({ points, start }) => points > 0 && WILL_START.includes(start))
    // the same points: the player fewer managers own is the better differential
    .sort((a, b) => b.points - a.points || a.player.owned - b.player.owned);
}

if (typeof module !== "undefined") {
  module.exports = { MAX_OWNED, isDifferential, findDifferentials };
}
