// Rules for alerts about my own players (issue #89). They do not need the page, so they are tested on
// their own (tests/notify.test.js). Showing the alerts is the page's job (web/app.js).
//
// The idea: take a "snapshot" of what my players have done, and compare it with the one from a minute ago.
// Everything that is new is an alert.
//
// live:  { gameweek, games, players } from /api/live/<gameweek>
// alert: { type, player_id, game_id, total }. total is how many he has now, so 2 means his second goal.

// The kinds of alerts: [name in FPL's data, text for the page]. The order is also the order of the alerts.
const ALERT_TYPES = {
  goal: ["goals_scored", "Goal"],
  assist: ["assists", "Assist"],
  penalty_saved: ["penalties_saved", "Penalty saved"],
  penalty_missed: ["penalties_missed", "Penalty missed"],
  own_goal: ["own_goals", "Own goal"],
  red_card: ["red_cards", "Red card"],
  not_starting: [null, "Not in the lineup"], // from the real lineups, see lineupAlerts
};

// What my players have done so far: Map(game id -> { minutes, counts: Map("goal/346" -> 2) })
function takeSnapshot(live, myIds) {
  const mine = new Set(myIds);
  return new Map(live.games.map((game) => {
    const counts = new Map();
    for (const [type, [name]] of Object.entries(ALERT_TYPES)) {
      if (!name) continue;
      for (const row of [...game.events[name].home, ...game.events[name].away]) {
        if (mine.has(row.player_id)) counts.set(`${type}/${row.player_id}`, row.count);
      }
    }
    return [game.id, { minutes: game.minutes, counts }];
  }));
}

// Compare two snapshots: { alerts, snapshot }. Keep the snapshot for the next time.
// before is null when the page has just opened: then there are no alerts, because nothing is new to compare.
function findAlerts(before, now) {
  if (!before) return { alerts: [], snapshot: now };
  const alerts = [];
  const snapshot = new Map(now);
  for (const [gameId, game] of now) {
    const old = before.get(gameId);
    if (!old) continue; // a game we have not seen before, for example in another gameweek
    if (game.minutes < old.minutes) {
      // an older answer arrived late: keep what we know, or the same goal would give two alerts
      snapshot.set(gameId, old);
      continue;
    }
    for (const [key, total] of game.counts) {
      const [type, id] = key.split("/");
      // two goals in one minute are two alerts: his first and his second
      for (let count = (old.counts.get(key) ?? 0) + 1; count <= total; count++) {
        alerts.push({ type, player_id: Number(id), game_id: gameId, total: count });
      }
    }
  }
  const order = Object.keys(ALERT_TYPES);
  alerts.sort((a, b) => order.indexOf(a.type) - order.indexOf(b.type));
  return { alerts, snapshot };
}

// My players who are not in the real 11 of their club. lineup: from espnLineup (web/espn.js), or null.
// clubIds: my players of this club. We only say it when we are sure: he is on the bench, or every name
// in the lineup is known and he is not one of them.
function lineupAlerts(gameId, lineup, clubIds) {
  if (!lineup) return [];
  const starters = lineup.rows.flat();
  const bench = [...lineup.subs, ...lineup.bench];
  const has = (list, id) => list.some((player) => player.id === id);
  const allKnown = [...starters, ...bench].every((player) => player.id !== null);
  return clubIds
    .filter((id) => !has(starters, id) && (has(bench, id) || allKnown))
    .map((id) => ({ type: "not_starting", player_id: id, game_id: gameId, total: 1, on_bench: has(bench, id) }));
}

// My choices as they were saved in the browser. They start switched off, with every kind ticked.
// Saved data can be old or broken, so we build a clean answer: { on, types: { goal: true, ... } }
function cleanChoices(saved) {
  const types = Object.keys(ALERT_TYPES).map((type) => [type, saved?.types?.[type] !== false]);
  return { on: saved?.on === true, types: Object.fromEntries(types) };
}

// Only the kinds I have switched on. choices: { goal: true, assist: false, ... }; a missing kind is on.
const chosenAlerts = (alerts, choices) => alerts.filter((alert) => choices[alert.type] !== false);

// "Goal: Calvert-Lewin", "Goal number 2: Calvert-Lewin", "On the bench: Saka"
function alertText(alert, name) {
  if (alert.type === "not_starting") return `${alert.on_bench ? "On the bench" : "Not in the squad"}: ${name}`;
  const label = ALERT_TYPES[alert.type][1];
  return `${label}${alert.total > 1 ? ` number ${alert.total}` : ""}: ${name}`;
}

if (typeof module !== "undefined") {
  module.exports = { ALERT_TYPES, takeSnapshot, findAlerts, lineupAlerts, cleanChoices, chosenAlerts, alertText };
}
