// Rules for the live table of a mini-league (issue #94). They do not need the page, so they are tested on
// their own (tests/liverank.test.js).
//
// managers: the league table from the helper, [{ team_id, total_points, ... }]
// teams:    Map(team_id -> a team from the helper: { gameweek, points, transfers_cost, total_points, chip, picks })
// totals:   the live points of every player, from livePoints() in web/live.js

const liveRules = typeof require !== "undefined" ? require("./live.js") : { teamLivePoints };

// A manager's points before this gameweek. FPL's total can already hold a part of this gameweek, and the cost
// of transfers is already taken off it. So we take the gameweek out, and nothing is counted twice.
const pointsBefore = (team) => team.total_points - team.points + team.transfers_cost;

// Give everyone a rank by points, most first. The same points give the same rank: 1, 2, 2, 4.
const rankOf = (points, all) => 1 + all.filter((other) => other > points).length;

// The live table, best first: [{ ...manager, known, live, total, rank, move }]
//   live:  his points in this gameweek so far, after the cost of transfers
//   move:  places won (+) or lost (-) since the start of the gameweek
//   known: false when we could not load his team for this gameweek. He keeps FPL's total, and live and move are null.
function liveTable(managers, teams, totals, gameweek) {
  const rows = managers.map((manager) => {
    const team = teams.get(manager.team_id);
    if (!team || team.gameweek !== gameweek) {
      return { ...manager, known: false, live: null, before: manager.total_points, total: manager.total_points };
    }
    const before = pointsBefore(team);
    const live = liveRules.teamLivePoints(team, totals) - team.transfers_cost;
    return { ...manager, known: true, live, before, total: before + live };
  });
  const nowPoints = rows.map((row) => row.total);
  const oldPoints = rows.map((row) => row.before);
  return rows
    .map(({ before, ...row }) => {
      const rank = rankOf(row.total, nowPoints);
      return { ...row, rank, move: row.known ? rankOf(before, oldPoints) - rank : null };
    })
    .sort((a, b) => b.total - a.total); // equal points keep the order of FPL's table
}

// Where I stand: { me, leader, toLeader, above, toAbove, below, toBelow }, or null when I am not in the table.
// above and below are the nearest managers with more and with fewer points (null when there is nobody).
function myGaps(table, teamId) {
  const me = table.find((row) => row.team_id === teamId);
  if (!me) return null;
  const leader = table[0];
  const above = table.filter((row) => row.total > me.total).at(-1) ?? null;
  const below = table.find((row) => row.total < me.total) ?? null;
  return {
    me, leader, toLeader: leader.total - me.total,
    above, toAbove: above ? above.total - me.total : 0,
    below, toBelow: below ? me.total - below.total : 0,
  };
}

// ---------- when and how to load ----------
// Is there something to estimate? Only from the first kickoff until FPL has confirmed every game.
// After that FPL's own table is right, and before it nothing has changed.
const isLeagueLive = (games) => games.some((game) => game.started) && !games.every((game) => game.confirmed);

const AT_ONCE = 4; // ask for a few teams at the same time, so FPL does not get 50 questions in one second
const GIVE_UP_AFTER = 3; // this many failures in a row: the helper or FPL is probably down, so stop asking

// Load the teams of a league: Map(team_id -> team). A team that fails is left out, and the others still count.
//   ids:   the managers we need
//   saved: teams we already have, { team_id: team }. Nobody can change his team after the deadline, so a team
//          from this gameweek is never asked again.
//   ask:   async (team_id) => team
//   onProgress: called with (how many are ready, how many we need)
async function loadTeams({ ids, gameweek, saved = {}, ask, onProgress = () => {} }) {
  const teams = new Map();
  const waiting = [];
  for (const id of ids) {
    if (saved[id]?.gameweek === gameweek) teams.set(id, saved[id]);
    else waiting.push(id);
  }
  let failures = 0;
  async function worker() {
    while (waiting.length && failures < GIVE_UP_AFTER) {
      const id = waiting.shift();
      try {
        teams.set(id, await ask(id));
        failures = 0;
      } catch (error) {
        failures += 1;
      }
      onProgress(teams.size, ids.length);
    }
  }
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
  return teams;
}

if (typeof module !== "undefined") {
  module.exports = { AT_ONCE, pointsBefore, liveTable, myGaps, isLeagueLive, loadTeams };
}
