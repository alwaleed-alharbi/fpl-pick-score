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

// Where a radar corner value goes on the chart. Corner i of n starts at the top (12 o'clock)
// and goes clockwise; score 0 is the centre, 100 is the outer ring (radius r).
function radarPoint(i, n, score, cx, cy, r) {
  const angle = (-90 + (i * 360) / n) * (Math.PI / 180);
  const length = (r * Math.max(0, Math.min(100, score))) / 100;
  return [
    Math.round((cx + length * Math.cos(angle)) * 10) / 10,
    Math.round((cy + length * Math.sin(angle)) * 10) / 10,
  ];
}

// The "x,y x,y ..." text an SVG <polygon> needs for a list of 0-100 scores.
function radarPolygon(scores, cx, cy, r) {
  return scores.map((s, i) => radarPoint(i, scores.length, s, cx, cy, r).join(",")).join(" ");
}

if (typeof module !== "undefined") module.exports = { bestIndexes, radarPoint, radarPolygon };
