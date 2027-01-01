// "Rate my team" rules (issue #92): one score out of 100 for a squad, made of five checks.
// They do not need the page, so they are tested on their own (tests/rate.test.js).
// The weights are our own opinion, and the page says so.

const rateRules = typeof require !== "undefined" ? require("./plan.js") : { bestEleven };
const rateLimits = typeof require !== "undefined" ? require("./rules.js") : { LINE_LIMITS };

// How many of the 100 points each check can give. Together they are 100.
const WEIGHTS = { eleven: 35, playing: 20, future: 20, bench: 15, captain: 10 };

// How often players with each label really started, from our test on 260 old lineups (issue #89).
// "out" is for players who are not in the predicted squad at all: a careful guess, not from the test.
const START_CHANCE = { likely: 0.87, probably: 0.72, unsure: 0.59, could: 0.4, bench: 0.19, out: 0.05 };
const SURE = START_CHANCE.likely; // nobody is safer than "likely", so this counts as 100%

// A team with half the points of the best team gets 0, and the best team gets 100
const HALF = 0.5;
const MISSING_COST = 25; // what one starter who will not play costs in the "playing" check

const clamp = (value) => Math.max(0, Math.min(100, value));
const shareToScore = (mine, best) => (best > 0 ? clamp((100 * (mine / best - HALF)) / (1 - HALF)) : 0);
const total = (ids, valueOf) => ids.reduce((sum, id) => sum + valueOf(id), 0);

// How sure we are that a player starts: a key of START_CHANCE. file: web/data/lineups.json, or null.
// Without a prediction for this gameweek we only know FPL's injury news.
function startLabel(player, file, gameweek) {
  const { availability } = player;
  if (!availability) return "out";
  const club = file?.gameweek === gameweek ? file.teams?.[player.team_id] : null;
  if (club) return [...club.eleven, ...club.subs].find((row) => row.player_id === player.player_id)?.sure ?? "out";
  return availability >= 1 ? "likely" : availability >= 0.75 ? "probably" : availability >= 0.5 ? "unsure" : "could";
}

// ---------- the best team for the same money ----------
// A very good 11 for a budget, to compare with: { eleven, points }. Max 3 players per club, like in FPL.
// Trying every possible team would take far too long. Instead we give money a "price in points" and take the
// players who are worth it. We try many prices, keep the best team that fits for every formation, and then spend
// the money that is left on better players. It is close to the best, not exact.
function strongEleven(players, budget, pointsOf) {
  const { DEF, MID, FWD } = rateLimits.LINE_LIMITS;
  const pool = players.map((p) => ({ p, points: pointsOf(p.player_id) }));
  const bestOf = {}; // the best team of each formation
  for (let step = 0; step <= 60; step++) {
    const pointPrice = step * 0.05; // points per £1m
    const worth = (row) => row.points - pointPrice * row.p.price;
    const ranked = [...pool].sort((a, b) => worth(b) - worth(a));
    for (let d = DEF[0]; d <= DEF[1]; d++) {
      for (let m = MID[0]; m <= MID[1]; m++) {
        const f = 10 - d - m;
        if (f < FWD[0] || f > FWD[1]) continue;
        const places = { GKP: 1, DEF: d, MID: m, FWD: f };
        const clubs = {};
        const chosen = [];
        for (const row of ranked) {
          const { position, team_id: club } = row.p;
          if (!places[position] || (clubs[club] || 0) >= 3) continue;
          places[position]--;
          clubs[club] = (clubs[club] || 0) + 1;
          chosen.push(row);
          if (chosen.length === 11) break;
        }
        if (chosen.length < 11 || teamCost(chosen) > budget + 0.001) continue;
        if (!bestOf[d + "-" + m] || teamPoints(chosen) > teamPoints(bestOf[d + "-" + m])) bestOf[d + "-" + m] = chosen;
      }
    }
  }
  const teams = Object.values(bestOf).map((team) => spendTheRest(team, pool, budget));
  const best = teams.sort((a, b) => teamPoints(b) - teamPoints(a))[0] || [];
  return { eleven: best.map((row) => row.p.player_id), points: teamPoints(best) };
}

const teamCost = (team) => team.reduce((sum, row) => sum + row.p.price, 0);
const teamPoints = (team) => team.reduce((sum, row) => sum + row.points, 0);

// Swap one player at a time for a better one of the same position, as long as it fits the budget and the clubs
function spendTheRest(team, pool, budget) {
  const current = [...team];
  for (;;) {
    const left = budget - teamCost(current);
    let swap = null;
    current.forEach((old, i) => {
      for (const row of pool) {
        const gain = row.points - old.points;
        if (gain <= (swap?.gain ?? 0.001) || row.p.position !== old.p.position) continue;
        if (row.p.price - old.p.price > left + 0.001 || current.includes(row)) continue;
        if (current.filter((r, j) => j !== i && r.p.team_id === row.p.team_id).length >= 3) continue;
        swap = { i, row, gain };
      }
    });
    if (!swap) return current;
    current[swap.i] = swap.row;
  }
}

// The cheapest bench: a goalkeeper and 3 others. This money can't be used for the 11.
function cheapestBench(players) {
  const prices = (isKeeper) => players.filter((p) => (p.position === "GKP") === isKeeper).map((p) => p.price).sort((a, b) => a - b);
  return [...prices(true).slice(0, 1), ...prices(false).slice(0, 3)].reduce((sum, price) => sum + price, 0);
}

// ---------- the score ----------
// team: { eleven: [ids], bench: [ids], captain: id or null }, all 15 players
// players: everybody you could buy; budget: the money of the whole squad; gameweeks: the next ones, soonest first
// xptsOf(id, gameweek) -> expected points; labelOf(id) -> a key of START_CHANCE
// Returns { score, checks: [{ name, weight, points, score, ...numbers for the reason }] }, or null for a squad that isn't full.
function rateTeam({ eleven, bench, captain, players, playersById, budget, gameweeks, xptsOf, labelOf }) {
  if (eleven.length !== 11 || bench.length !== 4) return null;
  const next = (id) => xptsOf(id, gameweeks[0]);
  const allWeeks = (id) => gameweeks.reduce((sum, gw) => sum + xptsOf(id, gw), 0);
  const chance = (id) => Math.min(1, START_CHANCE[labelOf(id)] / SURE);
  const money = budget - cheapestBench(players);

  const mine = total(eleven, next);
  const best = strongEleven(players, money, next).points;
  const squad = [...eleven, ...bench];
  const mineAll = gameweeks.reduce((sum, gw) =>
    sum + (rateRules.bestEleven(squad, playersById, (id) => xptsOf(id, gw))?.xpts ?? 0), 0);
  const bestAll = strongEleven(players, money, allWeeks).points;
  const top = eleven.reduce((a, b) => (next(b) > next(a) ? b : a));
  const isStarter = eleven.includes(captain);

  const scores = {
    eleven: { score: shareToScore(mine, best), mine, best },
    playing: {
      score: clamp(100 - MISSING_COST * total(eleven, (id) => 1 - chance(id))),
      risky: eleven.filter((id) => START_CHANCE[labelOf(id)] < START_CHANCE.probably),
    },
    future: { score: shareToScore(mineAll, bestAll), mine: mineAll, best: bestAll },
    bench: {
      score: clamp((100 * total(bench, chance)) / bench.length),
      ready: bench.filter((id) => START_CHANCE[labelOf(id)] >= START_CHANCE.probably),
    },
    captain: { score: isStarter ? shareToScore(next(captain), next(top)) : 0, captain: isStarter ? captain : null, top },
  };
  // whole points for each check, so you can add them up yourself and get the score
  const checks = Object.entries(WEIGHTS).map(([name, weight]) =>
    ({ name, weight, points: Math.round((scores[name].score * weight) / 100), ...scores[name] }));
  return { score: checks.reduce((sum, check) => sum + check.points, 0), checks };
}

if (typeof module !== "undefined") {
  module.exports = { WEIGHTS, START_CHANCE, startLabel, strongEleven, cheapestBench, rateTeam };
}
