// "Rate my team" rules (issue #92): one score out of 100 for a squad, made of five checks.
// They do not need the page, so they are tested on their own (tests/rate.test.js).
// The weights are our own opinion, and the page says so.

const rateRules = typeof require !== "undefined" ? require("./plan.js") : { bestEleven, applyTransfers };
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

// The points of a very strong 11 in the next gameweek (best) and in all the gameweeks (bestAll)
function strongTeams({ players, budget, gameweeks, xptsOf }) {
  const money = budget - cheapestBench(players);
  return {
    best: strongEleven(players, money, (id) => xptsOf(id, gameweeks[0])).points,
    bestAll: strongEleven(players, money, (id) => gameweeks.reduce((sum, gw) => sum + xptsOf(id, gw), 0)).points,
  };
}

// ---------- the score ----------
// team: { eleven: [ids], bench: [ids], captain: id or null }, all 15 players
// players: everybody you could buy; budget: the money of the whole squad; gameweeks: the next ones, soonest first
// xptsOf(id, gameweek) -> expected points; labelOf(id) -> a key of START_CHANCE
// Returns { score, checks: [{ name, weight, points, score, ...numbers for the reason }] }, or null for a squad that isn't full.
// strong: what the very strong teams score, from strongTeams(). Give it to rate many squads quickly.
function rateTeam(team) {
  const { eleven, bench, captain, playersById, gameweeks, xptsOf, labelOf } = team;
  if (eleven.length !== 11 || bench.length !== 4) return null;
  const next = (id) => xptsOf(id, gameweeks[0]);
  const chance = (id) => Math.min(1, START_CHANCE[labelOf(id)] / SURE);
  const { best, bestAll } = team.strong || strongTeams(team);

  const mine = total(eleven, next);
  const squad = [...eleven, ...bench];
  const mineAll = gameweeks.reduce((sum, gw) =>
    sum + (rateRules.bestEleven(squad, playersById, (id) => xptsOf(id, gw))?.xpts ?? 0), 0);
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

// ---------- weak spots, and how to fix them ----------
const MIN_FIX = 2; // a smaller gain is not worth your time
const TRIES = 12; // for each player you could sell, try the 12 best players you can buy

// Up to `most` fixes, each the best one that is left. We try a change, rate the new team, and see how much the
// score goes up. The free ones come first: your 11, then your captain, then transfers.
// They follow each other: every fix starts from the team with the fixes before it.
// team: as in rateTeam; buyable: ids of the players you could buy
// Returns [{ type: "swap" | "captain" | "transfer", out, in, gain }], gain in points of the score.
function findFixes(team, buyable, most = 3) {
  const strong = strongTeams(team);
  const rate = (t) => rateTeam({ ...t, strong })?.score ?? 0;
  const fixes = [];
  let current = team;
  const take = (type, options) => {
    const start = rate(current);
    const rated = options(current).map((option) => ({ ...option, gain: rate(option.team) - start }));
    const best = rated.sort((a, b) => b.gain - a.gain || b.more - a.more)[0];
    if (!best || best.gain < MIN_FIX || fixes.length >= most) return false;
    fixes.push({ type, out: best.out, in: best.in, gain: best.gain });
    current = best.team;
    return true;
  };
  if (!rate(team)) return [];
  take("swap", swapOptions);
  take("captain", captainOptions);
  while (take("transfer", (t) => transferOptions(t, buyable))); // stops when nothing helps, or at `most`
  return fixes;
}

const replaceIn = (ids, out, coming) => ids.map((id) => (id === out ? coming : id));

// Every legal swap of a substitute and a starter that does not lose expected points
function swapOptions(team) {
  const { eleven, bench, captain, playersById, xptsOf, gameweeks } = team;
  const next = (id) => xptsOf(id, gameweeks[0]);
  const isLegal = (ids) => {
    const count = (position) => ids.filter((id) => playersById[id].position === position).length;
    return count("GKP") === 1 && Object.entries(rateLimits.LINE_LIMITS).every(([line, [min, max]]) => count(line) >= min && count(line) <= max);
  };
  return bench.flatMap((coming) => eleven
    .filter((out) => out !== captain && next(coming) > next(out) && isLegal(replaceIn(eleven, out, coming)))
    .map((out) => ({
      out, in: coming, more: next(coming) - next(out),
      team: { ...team, eleven: replaceIn(eleven, out, coming), bench: replaceIn(bench, coming, out) },
    })));
}

function captainOptions(team) {
  const next = (id) => team.xptsOf(id, team.gameweeks[0]);
  const top = team.eleven.reduce((a, b) => (next(b) > next(a) ? b : a));
  return top === team.captain ? [] : [{ out: team.captain, in: top, more: 0, team: { ...team, captain: top } }];
}

// One transfer that fits the budget and the clubs, for a player with more expected points over all the gameweeks
function transferOptions(team, buyable) {
  const { eleven, bench, captain, playersById, budget, gameweeks, xptsOf } = team;
  const squad = [...eleven, ...bench];
  const allWeeks = new Map([...squad, ...buyable].map((id) => [id, gameweeks.reduce((sum, gw) => sum + xptsOf(id, gw), 0)]));
  const ranked = [...buyable].sort((a, b) => allWeeks.get(b) - allWeeks.get(a));
  return squad.filter((out) => out !== captain).flatMap((out) => ranked
    .filter((id) => playersById[id].position === playersById[out].position && allWeeks.get(id) > allWeeks.get(out))
    .filter((id) => rateRules.applyTransfers(squad, [{ out, in: id }], playersById, budget).ok)
    .slice(0, TRIES)
    .map((id) => ({
      out, in: id, more: allWeeks.get(id) - allWeeks.get(out),
      team: { ...team, eleven: replaceIn(eleven, out, id), bench: replaceIn(bench, out, id) },
    })));
}

if (typeof module !== "undefined") {
  module.exports = { WEIGHTS, START_CHANCE, startLabel, strongEleven, cheapestBench, rateTeam, findFixes };
}
