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

// ---------- captain mode, issue #72 ----------
// A player's expected points for ONE gameweek. xp has one number per upcoming game, in the same
// order as the team's fixtures, so we add up the games in that gameweek: 2 games in a double
// gameweek, 0 in a blank one.
function gameweekXpts(xp, fixtures, gw) {
  return fixtures.reduce((sum, f, i) => (f.gw === gw ? sum + (xp[i] ?? 0) : sum), 0);
}

const ROTATION_MINUTES = 60; // under this many minutes a game (average of last 5) = may be benched

// Rank 2-3 players from any position for next gameweek's captaincy.
// Each candidate: { id, xp, fixtures: [{ gw, home, diff, oppName }], availability, minutes, form }.
// Returns the same players, best first, each with { xpts, games, role: "C" | "V" | null, reasons }.
// xp already includes the chance of playing, so we do NOT multiply by availability again;
// it only shows up as a warning.
function captainPicks(candidates, gw) {
  const ranked = candidates
    .map((p) => {
      const games = p.fixtures.filter((f) => f.gw === gw);
      return { ...p, games: games.length, gameList: games, xpts: gameweekXpts(p.xp, p.fixtures, gw) };
    })
    // most xPts first; on a tie the safer player (more likely to play, more minutes) goes first
    .sort((a, b) => b.xpts - a.xpts || b.availability - a.availability || (b.minutes ?? 0) - (a.minutes ?? 0));

  const roles = ["C", "V"];
  return ranked.map((p) => {
    const role = p.xpts > 0 ? roles.shift() ?? null : null; // a player with no game can't wear the armband
    return { ...p, role, reasons: captainReasons(p, role) };
  });
}

// Short, plain reasons shown under each player.
function captainReasons(p, role) {
  const reasons = [];
  if (role === "C") reasons.push(`Highest xPts next gameweek: ${p.xpts.toFixed(1)}`);
  if (role === "V") reasons.push(`Second highest xPts: ${p.xpts.toFixed(1)}`);
  if (p.games === 0) reasons.push("No game next gameweek (blank)");
  if (p.games >= 2) reasons.push(`Double gameweek: ${p.games} games`);
  for (const f of p.gameList) {
    const ease = f.diff <= 2 ? "easy" : f.diff >= 4 ? "hard" : "medium";
    reasons.push(`${f.home ? "Home" : "Away"} vs ${f.oppName} (${ease})`);
  }
  if (p.availability === 0) reasons.push("⚠ Not expected to play");
  else if (p.availability < 1) reasons.push(`⚠ ${Math.round(p.availability * 100)}% chance to play`);
  if (p.minutes != null && p.minutes < ROTATION_MINUTES) reasons.push(`⚠ Rotation risk: ${Math.round(p.minutes)} min a game lately`);
  return reasons;
}

if (typeof module !== "undefined") {
  module.exports = { bestIndexes, radarPoint, radarPolygon, gameweekXpts, captainPicks };
}
