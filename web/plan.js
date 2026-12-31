// "Plan ahead" rules (issue #80) that do not need the page, so they can be tested on their own
// (tests/plan.test.js runs them with Node's built-in test runner).

// ---------- free transfers and hits ----------
const MAX_FREE_TRANSFERS = 5; // FPL lets you save up to 5
const HIT_COST = 4; // points you lose for each transfer above your free ones

// What each week's transfers cost.
// made: how many transfers you make each week, e.g. [2, 0, 1]; startFree: free transfers in the first week.
// Returns one row per week: { free, made, extra, cost, left }.
//   free: free transfers you have that week     extra: transfers you must pay for
//   cost: points lost (4 per extra)             left:  free transfers you did not use
// Unused free transfers move to the next week, and every new week adds 1 (never more than 5).
function transferCosts(made, startFree) {
  let free = Math.min(Math.max(startFree, 0), MAX_FREE_TRANSFERS);
  return made.map((count) => {
    const extra = Math.max(count - free, 0);
    const left = Math.max(free - count, 0);
    const week = { free, made: count, extra, cost: extra * HIT_COST, left };
    free = Math.min(left + 1, MAX_FREE_TRANSFERS);
    return week;
  });
}

if (typeof module !== "undefined") {
  module.exports = { MAX_FREE_TRANSFERS, HIT_COST, transferCosts };
}
