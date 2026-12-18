// Rules for the Compare page that do not need the page itself, so they can be tested on their own
// (tests/compare.test.js runs them with Node's built-in test runner).

// Which of the compared values are "best"? Returns the positions (0, 1, 2) to show in bold.
// better = "high" (more is better, e.g. xPts) or "low" (less is better, e.g. price, fixture difficulty).
// Ties are all bold; when every player has the same value, nobody is best, so nothing is bold.
function bestIndexes(values, better) {
  const known = values.filter((v) => v != null && !Number.isNaN(v));
  if (known.length < 2) return [];
  const best = better === "low" ? Math.min(...known) : Math.max(...known);
  if (known.every((v) => v === best)) return [];
  return values.map((v, i) => (v === best ? i : -1)).filter((i) => i >= 0);
}

if (typeof module !== "undefined") module.exports = { bestIndexes };
