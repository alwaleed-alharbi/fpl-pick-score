// "Plan ahead" rules (issue #80) that do not need the page, so they can be tested on their own
// (tests/plan.test.js runs them with Node's built-in test runner).

// The page loads rules.js and chips.js first; the tests load them here. Same club and formation rules as My Team.
const planRules = typeof require !== "undefined" ? require("./rules.js") : { clubIsFull, LINE_LIMITS };
const planChips = typeof require !== "undefined" ? require("./chips.js") : { FREE_TRANSFER_CHIPS };

// ---------- free transfers and hits ----------
const MAX_FREE_TRANSFERS = 5; // FPL lets you save up to 5
const HIT_COST = 4; // points you lose for each transfer above your free ones

// What each week's transfers cost.
// made: how many transfers you make each week, e.g. [2, 0, 1]; startFree: free transfers in the first week.
// Returns one row per week: { free, made, extra, cost, left }.
//   free: free transfers you have that week     extra: transfers you must pay for
//   cost: points lost (4 per extra)             left:  free transfers you did not use
// Unused free transfers move to the next week, and every new week adds 1 (never more than 5).
// chips: the chip played each week, e.g. [null, "wildcard", null]. With a Wildcard or Free Hit every transfer
// is free, and you go to the next week with the same number of free transfers (none used, none added).
function transferCosts(made, startFree, chips = []) {
  let free = Math.min(Math.max(startFree, 0), MAX_FREE_TRANSFERS);
  return made.map((count, i) => {
    if (planChips.FREE_TRANSFER_CHIPS.includes(chips[i])) return { free, made: count, extra: 0, cost: 0, left: free };
    const extra = Math.max(count - free, 0);
    const left = Math.max(free - count, 0);
    const week = { free, made: count, extra, cost: extra * HIT_COST, left };
    free = Math.min(left + 1, MAX_FREE_TRANSFERS);
    return week;
  });
}

// ---------- the squad after each week ----------
// Here a squad is a list of player ids, and a transfer is { out: playerId, in: playerId }.
// playersById: { playerId: { name, position, team_id, price } }; budget: the most the squad may cost, in £m.

// Make one week's transfers. Like FPL, the budget and the clubs are checked once ALL of the week's
// transfers are in, so a cheap swap can pay for an expensive one whatever the order.
// Returns { ok: true, squad } or { ok: false, reason }. The squad passed in is never changed.
function applyTransfers(squad, transfers, playersById, budget) {
  const fail = (reason) => ({ ok: false, reason });
  const result = [...squad];
  for (const transfer of transfers) {
    const leaving = playersById[transfer.out];
    const coming = playersById[transfer.in];
    if (!leaving || !coming) return fail("Pick one player to sell and one to buy.");
    if (squad.includes(transfer.in)) return fail(`${coming.name} is already in your squad.`);
    if (result.includes(transfer.in)) return fail(`You can't buy ${coming.name} twice.`);
    const spot = result.indexOf(transfer.out);
    if (!squad.includes(transfer.out) || spot === -1) return fail(`${leaving.name} is not in your squad this week.`);
    if (leaving.position !== coming.position) return fail(`${coming.name} (${coming.position}) can't replace ${leaving.name} (${leaving.position}).`);
    result[spot] = transfer.in;
  }
  for (const transfer of transfers) {
    const coming = playersById[transfer.in];
    if (planRules.clubIsFull(result, playersById, coming, String(result.indexOf(transfer.in)))) {
      return fail(`${coming.name} would be your 4th player from the same club.`);
    }
  }
  const over = squadCost(result, playersById) - budget;
  if (transfers.length && over > 0.05) return fail(`You are £${over.toFixed(1)}m over the budget.`); // 0.05: ignore tiny rounding errors
  return { ok: true, squad: result };
}

function squadCost(squad, playersById) {
  return squad.reduce((sum, id) => sum + (playersById[id]?.price ?? 0), 0);
}

// Your squad in every week of the plan. weeks: one list of transfers per week, e.g. [[{ out: 1, in: 9 }], [], []].
// Each week starts from the squad of the week before. A week that breaks a rule gets a `reason`,
// and its transfers are left out, so the weeks after it still work.
// chips: the chip played each week. A Free Hit squad is for that week only: the week after starts from the old one.
function squadsByWeek(squad, weeks, playersById, budget, chips = []) {
  let current = [...squad];
  return weeks.map((transfers, i) => {
    const result = applyTransfers(current, transfers, playersById, budget);
    if (result.ok && chips[i] === "freehit") return { squad: result.squad, reason: null };
    if (result.ok) current = result.squad;
    return { squad: current, reason: result.ok ? null : result.reason };
  });
}

// ---------- the best 11 ----------
// The 11 players with the most expected points, in a legal formation (1 goalkeeper, 3-5 defenders,
// 2-5 midfielders, 1-3 forwards). xptsOf(playerId) -> his expected points that week.
// Inside one formation the best choice is simply the top players of each position,
// so we only have to compare the 8 legal formations.
// Returns { eleven: [ids], formation: "4-4-2", xpts }, or null if the squad can't fill a legal 11.
function bestEleven(squad, playersById, xptsOf) {
  const lines = { GKP: [], DEF: [], MID: [], FWD: [] };
  for (const id of squad) lines[playersById[id].position].push({ id, xpts: xptsOf(id) });
  for (const line of Object.values(lines)) line.sort((a, b) => b.xpts - a.xpts);

  const { DEF, MID, FWD } = planRules.LINE_LIMITS;
  let best = null;
  for (let d = DEF[0]; d <= DEF[1]; d++) {
    for (let m = MID[0]; m <= MID[1]; m++) {
      const f = 10 - d - m;
      if (f < FWD[0] || f > FWD[1]) continue;
      if (!lines.GKP.length || lines.DEF.length < d || lines.MID.length < m || lines.FWD.length < f) continue;
      const chosen = [lines.GKP[0], ...lines.DEF.slice(0, d), ...lines.MID.slice(0, m), ...lines.FWD.slice(0, f)];
      const xpts = chosen.reduce((sum, player) => sum + player.xpts, 0);
      if (!best || xpts > best.xpts) best = { eleven: chosen.map((player) => player.id), formation: `${d}-${m}-${f}`, xpts };
    }
  }
  return best;
}

// ---------- Bench Boost and Triple Captain ----------
// The points these two chips add on top of your best 11. Returns { chipXpts, captain }.
//   Bench Boost: the 4 players on the bench count too.
//   Triple Captain: your captain counts 3 times instead of 2, so the chip adds his points once more.
//     captain = the player of your best 11 with the most xPts, the same choice as "Best captain".
// The other chips add nothing by themselves: their points come from the transfers you make.
function chipBonus(chip, squad, eleven, xptsOf) {
  if (chip === "bboost") {
    const bench = squad.filter((id) => !eleven.includes(id));
    return { chipXpts: bench.reduce((sum, id) => sum + xptsOf(id), 0), captain: null };
  }
  if (chip === "3xc" && eleven.length) {
    const captain = eleven.reduce((best, id) => (xptsOf(id) > xptsOf(best) ? id : best));
    return { chipXpts: xptsOf(captain), captain };
  }
  return { chipXpts: 0, captain: null };
}

// ---------- the whole plan ----------
// Puts the three parts together: squads, free transfers and best 11s.
// plan: { squad, weeks, chips, startFree, gameweeks, playersById, budget, xptsOf }, where weeks[i] are the
// transfers of gameweeks[i], chips[i] is the chip played that week (or null) and xptsOf(playerId, gameweek) -> expected points.
// Returns { weeks: [{ gw, chip, squad, reason, free, made, extra, cost, left, eleven, formation, xpts,
//   chipXpts, captain, net }], total }.
//   net: the week's xPts plus what the chip adds, minus the cost of its extra transfers      total: all the nets added up
function evaluatePlan({ squad, weeks, chips = [], startFree, gameweeks, playersById, budget, xptsOf }) {
  const squads = squadsByWeek(squad, weeks, playersById, budget, chips);
  // transfers that were refused did not happen, so they don't use a free transfer or cost points
  const costs = transferCosts(weeks.map((transfers, i) => (squads[i].reason ? 0 : transfers.length)), startFree, chips);
  const rows = gameweeks.map((gw, i) => {
    const thisWeek = (id) => xptsOf(id, gw);
    const best = bestEleven(squads[i].squad, playersById, thisWeek) || { eleven: [], formation: null, xpts: 0 };
    const bonus = chipBonus(chips[i], squads[i].squad, best.eleven, thisWeek);
    const net = best.xpts + bonus.chipXpts - costs[i].cost;
    return { gw, chip: chips[i] || null, ...squads[i], ...costs[i], ...best, ...bonus, net };
  });
  return { weeks: rows, total: rows.reduce((sum, week) => sum + week.net, 0) };
}

// ---------- suggest a plan ----------
// Transfers to make THIS week, one suggestion for each player you could sell, so you can compare them.
// Ranked by the total xPts of your best 11 over all the gameweeks, minus 4 points for each extra transfer.
//
// The player coming in must fit your squad (position, budget, 3 per club) and be expected to score more
// than the player going out. He should also have easier games: isEasier(outId, inId) -> true or false.
// If nobody with easier games fits, we take the best of the others and mark the swap `easier: false`.
//
// position: "all", or only sell players of one position ("GKP", "DEF", "MID", "FWD"), in pairs too;
// candidates: ids of the players you could buy; pairCount: how many pairs at most;
// the other fields are the same as in evaluatePlan.
// Returns { one: [...], two: [...] }, best first, each option { transfers: [{ out, in, easier }], cost, gain }.
//   one: the best swap for each player, with up to 2 more in `others`     two: pairs of swaps; a player is sold in one pair only
// Options that add nothing to your best 11 are left out.
function suggestTransfers({
  squad, candidates, startFree, gameweeks, playersById, budget, xptsOf, isEasier, position = "all", pairCount = 5,
}) {
  const points = {}; // { playerId: [xPts of each week] }, worked out once
  for (const id of [...squad, ...candidates]) points[id] = gameweeks.map((gw) => xptsOf(id, gw));
  const sum = (values) => values.reduce((a, b) => a + b, 0);
  const total = (ids) => sum(gameweeks.map((_, week) =>
    bestEleven(ids, playersById, (id) => points[id][week])?.xpts ?? 0));
  const withSwaps = (swaps) => squad.map((id) => swaps.find((swap) => swap.out === id)?.in ?? id);
  const isLegal = (swaps) => applyTransfers(squad, swaps, playersById, budget).ok;
  const base = total(squad);
  const option = (transfers, gain) => {
    const { cost } = transferCosts([transfers.length], startFree)[0];
    return { transfers, cost, gain: gain - cost };
  };
  const isUseful = ({ gain }) => gain > 0.05; // anything smaller shows as +0.0

  const owned = new Set(squad);
  const one = [];
  const pairSwaps = [];
  for (const out of squad) {
    if (position !== "all" && playersById[out].position !== position) continue;
    const swaps = candidates
      .filter((id) => !owned.has(id) && playersById[id].position === playersById[out].position)
      .filter((id) => sum(points[id]) > sum(points[out]))
      .map((id) => {
        const swap = { out, in: id, easier: isEasier(out, id) };
        // the most this swap can ever add: his extra xPts in the weeks he is better
        const limit = sum(points[id].map((value, week) => Math.max(value - points[out][week], 0)));
        return { swap, limit, gain: total(withSwaps([swap])) - base };
      })
      .sort((a, b) => b.gain - a.gain);
    const easier = swaps.filter((s) => s.swap.easier);
    // easier games first, then the rest; the first 3 that fit the squad and add points
    const [best, ...others] = [...easier, ...swaps.filter((s) => !s.swap.easier)]
      .filter((s) => isUseful(option([s.swap], s.gain)) && isLegal([s.swap]))
      .slice(0, 3)
      .map((s) => option([s.swap], s.gain));
    if (best) one.push({ ...best, others });
    pairSwaps.push(...(easier.length ? easier : swaps));
  }

  // The best pair first, then the best pair that sells two other players, and so on.
  pairSwaps.sort((a, b) => b.gain - a.gain);
  const two = [];
  const sold = new Set();
  while (two.length < pairCount) {
    const best = bestPair(pairSwaps.filter((s) => !sold.has(s.swap.out)));
    if (!best || !isUseful(option(best.pair, best.gain))) break;
    two.push(option(best.pair, best.gain));
    best.pair.forEach((swap) => sold.add(swap.out));
  }
  return { one: one.sort((a, b) => b.gain - a.gain), two };

  // There can be very many pairs, too many to try one by one. A pair can never add more than the gain of
  // one swap plus the `limit` of the other. If that is not above the best pair so far, we skip it,
  // and the answer is still exact.
  function bestPair(swaps) {
    let best = null;
    const toBeat = () => best?.gain ?? 0;
    const highestLimit = Math.max(0, ...swaps.map((s) => s.limit));
    for (let i = 0; i < swaps.length && swaps[i].gain + highestLimit > toBeat(); i++) {
      for (let j = i + 1; j < swaps.length; j++) {
        const [a, b] = [swaps[i], swaps[j]];
        if (Math.min(a.gain + b.limit, b.gain + a.limit) <= toBeat()) continue;
        if (a.swap.out === b.swap.out || a.swap.in === b.swap.in) continue;
        const pair = [a.swap, b.swap];
        if (!isLegal(pair)) continue;
        const gain = total(withSwaps(pair)) - base;
        if (gain > toBeat()) best = { pair, gain };
      }
    }
    return best;
  }
}

if (typeof module !== "undefined") {
  module.exports = {
    MAX_FREE_TRANSFERS, HIT_COST, transferCosts, applyTransfers, squadCost, squadsByWeek, bestEleven, evaluatePlan,
    suggestTransfers,
  };
}
