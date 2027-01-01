// Rules for live games (issue #86) that do not need the page, so they can be tested on their own
// (tests/live.test.js runs them with Node's built-in test runner).
//
// game:   { id, kickoff, started, finished, confirmed, minutes, home, away, events } from /api/live/<gameweek>
// player: { player_id, game_id, minutes, points, started }, one row for each game he played in
// now:    a time in milliseconds, like Date.now()

const LIVE_REFRESH = 60 * 1000; // ask again every minute while a game is on
const LATE_START = 3 * 60 * 60 * 1000; // a game this late is probably postponed, so stop waiting for it

// "soon" (not started), "live" or "over"
function gameState(game) {
  if (game.finished) return "over";
  return game.started ? "live" : "soon";
}

const LINEUPS_FROM = 90 * 60 * 1000; // clubs announce their lineups about 75 minutes before kickoff
const LINEUPS_REFRESH = 5 * 60 * 1000; // before kickoff, look for them every 5 minutes

// Is it time to look for the lineups of this game?
const lineupsMayBeOut = (game, now) =>
  gameState(game) !== "soon" || (Boolean(game.kickoff) && Date.parse(game.kickoff) - now <= LINEUPS_FROM);

// How long to wait before asking for new data, in milliseconds. null: no game left, so stop asking.
// wantLineups: also come back before kickoff to look for the lineups
function nextRefresh(games, now, wantLineups = false) {
  if (games.some((game) => gameState(game) === "live")) return LIVE_REFRESH;
  const waits = games
    .filter((game) => gameState(game) === "soon" && game.kickoff)
    .map((game) => Date.parse(game.kickoff) - now)
    .filter((wait) => wait > -LATE_START);
  if (!waits.length) return null;
  const kickoffIn = Math.min(...waits);
  if (wantLineups && kickoffIn > LINEUPS_FROM) return kickoffIn - LINEUPS_FROM;
  if (wantLineups && kickoffIn > LINEUPS_REFRESH) return LINEUPS_REFRESH;
  return Math.max(LIVE_REFRESH, kickoffIn);
}

// Bonus points of a game: { confirmed, points: Map(player_id -> 1, 2 or 3) }.
// FPL adds the real bonus after the game. Before that we work it out from the bonus score (BPS):
// the best 3 players get 3, 2 and 1. Players with the same BPS get the same bonus and use up the places
// below them: 2 players in first place get 3 each, and the next player gets 1.
function gameBonus(game) {
  const all = (name) => [...game.events[name].home, ...game.events[name].away];
  const real = all("bonus");
  if (real.length || game.confirmed) {
    return { confirmed: true, points: new Map(real.map((row) => [row.player_id, row.count])) };
  }
  const scores = all("bps").filter((row) => row.count > 0);
  const points = new Map();
  for (const row of scores) {
    const better = scores.filter((other) => other.count > row.count).length;
    if (better < 3) points.set(row.player_id, 3 - better);
  }
  return { confirmed: false, points };
}

// Points of every player so far: Map(player_id -> { points, bonus, minutes }).
// bonus is only the part FPL has not added yet, and it is already counted in points.
function livePoints({ games, players }) {
  const totals = new Map();
  const add = (id, points, bonus, minutes) => {
    const old = totals.get(id) || { points: 0, bonus: 0, minutes: 0 };
    totals.set(id, { points: old.points + points, bonus: old.bonus + bonus, minutes: old.minutes + minutes });
  };
  for (const row of players) add(row.player_id, row.points, 0, row.minutes);
  for (const game of games) {
    const bonus = gameBonus(game);
    if (!bonus.confirmed) bonus.points.forEach((points, id) => add(id, points, points, 0));
  }
  return totals;
}

// How many times a player's points count: 0 on the bench, 2 for the captain, 3 with Triple Captain
function pickMultiplier(pick, chip) {
  if (pick.captain) return chip === "3xc" ? 3 : 2;
  return pick.slot <= 11 || chip === "bboost" ? 1 : 0;
}

// The points of a whole team so far, before the cost of transfers. team: { picks, chip }.
// FPL makes automatic substitutions (and gives the vice-captain the armband) only when the gameweek
// is over, so they are not counted here before that.
function teamLivePoints(team, totals) {
  return team.picks.reduce(
    (sum, pick) => sum + (totals.get(pick.player_id)?.points ?? 0) * pickMultiplier(pick, team.chip), 0);
}

// The best player of a game so far: everyone with the highest bonus score (BPS), usually one player.
// This is FPL's score, not the official Player of the Match award.
function bestPlayers(game) {
  const scores = [...game.events.bps.home, ...game.events.bps.away].filter((row) => row.count > 0);
  const best = Math.max(...scores.map((row) => row.count));
  return scores.filter((row) => row.count === best);
}

// Who played for both teams: { home, away }, each { GKP, DEF, MID, FWD, subs }, lists of player rows.
// subs came on during the game, most minutes first. teamOf and positionOf take a player id.
function gameLineups(game, players, teamOf, positionOf) {
  const lineup = (teamId) => {
    const team = { GKP: [], DEF: [], MID: [], FWD: [], subs: [] };
    for (const row of players) {
      if (row.game_id !== game.id || teamOf(row.player_id) !== teamId) continue;
      // started is null when FPL can't tell (2 games in one gameweek): then long minutes mean he started
      const started = row.started ?? row.minutes >= 60;
      (started ? team[positionOf(row.player_id)] : team.subs)?.push(row);
    }
    team.subs.sort((a, b) => b.minutes - a.minutes);
    return team;
  };
  return { home: lineup(game.home.team_id), away: lineup(game.away.team_id) };
}

// The predicted 11 of a club from data/lineups.json, as rows of [{ player_id, sure }], goalkeeper first.
// null when there is no prediction for this gameweek, or when we don't know one of the players.
function predictedRows(file, gameweek, teamId, positionOf) {
  const eleven = file?.gameweek === gameweek ? file.teams?.[teamId]?.eleven : null;
  if (!eleven || eleven.some((player) => !positionOf(player.player_id))) return null;
  return ["GKP", "DEF", "MID", "FWD"].map((line) => eleven.filter((player) => positionOf(player.player_id) === line));
}

// What a predicted sub did lately: "Sub 10', started 65', sub 28'". last: his last games, the newest first.
function lastGamesText(last) {
  const text = last.map(({ started, minutes }) =>
    (started ? `started ${minutes}'` : minutes ? `sub ${minutes}'` : "didn't play")).join(", ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

// "4 goals, 1 assist in the last 2 games", or "" without goals and assists
function formText(last) {
  const sum = (name) => last.slice(0, 2).reduce((total, game) => total + game[name], 0);
  const part = (count, word) => (count ? `${count} ${word}${count > 1 ? "s" : ""}` : "");
  const text = [part(sum("goals"), "goal"), part(sum("assists"), "assist")].filter(Boolean).join(", ");
  return text && `${text} in the last 2 games`;
}

if (typeof module !== "undefined") {
  module.exports = { gameState, nextRefresh, lineupsMayBeOut, gameBonus, livePoints, pickMultiplier, teamLivePoints, bestPlayers, gameLineups, predictedRows, lastGamesText, formText };
}
