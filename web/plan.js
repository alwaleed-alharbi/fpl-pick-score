// "Plan ahead" rules (issue #80) that do not need the page, so they can be tested on their own
// (tests/plan.test.js runs them with Node's built-in test runner).

// The page loads rules.js first; the tests load it here. Same club and formation rules as My Team.
const planRules = typeof require !== "undefined" ? require("./rules.js") : { clubIsFull, LINE_LIMITS };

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
function squadsByWeek(squad, weeks, playersById, budget) {
  let current = [...squad];
  return weeks.map((transfers) => {
    const result = applyTransfers(current, transfers, playersById, budget);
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

// ---------- the whole plan ----------
// Puts the three parts together: squads, free transfers and best 11s.
// plan: { squad, weeks, startFree, gameweeks, playersById, budget, xptsOf }, where weeks[i] are the
// transfers of gameweeks[i] and xptsOf(playerId, gameweek) -> expected points.
// Returns { weeks: [{ gw, squad, reason, free, made, extra, cost, left, eleven, formation, xpts, net }], total }.
//   net: the week's xPts minus the cost of its extra transfers      total: all the nets added up
function evaluatePlan({ squad, weeks, startFree, gameweeks, playersById, budget, xptsOf }) {
  const squads = squadsByWeek(squad, weeks, playersById, budget);
  // transfers that were refused did not happen, so they don't use a free transfer or cost points
  const costs = transferCosts(weeks.map((transfers, i) => (squads[i].reason ? 0 : transfers.length)), startFree);
  const rows = gameweeks.map((gw, i) => {
    const best = bestEleven(squads[i].squad, playersById, (id) => xptsOf(id, gw)) || { eleven: [], formation: null, xpts: 0 };
    return { gw, ...squads[i], ...costs[i], ...best, net: best.xpts - costs[i].cost };
  });
  return { weeks: rows, total: rows.reduce((sum, week) => sum + week.net, 0) };
}

if (typeof module !== "undefined") {
  module.exports = {
    MAX_FREE_TRANSFERS, HIT_COST, transferCosts, applyTransfers, squadCost, squadsByWeek, bestEleven, evaluatePlan,
  };
}
