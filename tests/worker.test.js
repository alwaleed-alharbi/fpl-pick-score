// Tests for worker/team-api.js, the online Team ID helper, with a pretend FPL (no internet needed).
// Run with: node --test tests/*.test.js
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

// Cloudflare reads this file as a module, so we load it the same way
const code = fs.readFileSync(path.join(__dirname, "../worker/team-api.js"), "utf8");
const loadWorker = async () => (await import(`data:text/javascript,${encodeURIComponent(code)}`)).default;

const FPL_ANSWERS = {
  "entry/7/": {
    name: "My FC", player_first_name: "A", player_last_name: "B", current_event: 18,
    summary_overall_rank: 10, summary_overall_points: 900, leagues: { classic: [], h2h: [] },
  },
  "entry/7/event/18/picks/": { picks: [{ element: 5, position: 1, is_captain: true, is_vice_captain: false }] },
  "entry/7/history/": { chips: [{ name: "wildcard", time: "2026-09-07T22:40:58Z", event: 4 }] },
};

async function askWorker(answers, address = "team/7", missingStatus = 503) {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const answer = answers[url.split("/api/")[1]];
    return { ok: Boolean(answer), status: answer ? 200 : missingStatus, json: async () => answer };
  };
  try {
    const response = await (await loadWorker()).fetch(new Request(`https://helper.test/api/${address}`));
    return { status: response.status, body: await response.json() };
  } finally {
    globalThis.fetch = realFetch;
  }
}

test("worker: a team comes with the chips it has used", async () => {
  const { status, body } = await askWorker(FPL_ANSWERS);
  assert.strictEqual(status, 200);
  assert.strictEqual(body.picks[0].player_id, 5);
  assert.deepStrictEqual(body.chips, [{ name: "wildcard", event: 4 }]);
});

test("worker: the team still loads when FPL does not send the chips", async () => {
  const { status, body } = await askWorker({ ...FPL_ANSWERS, "entry/7/history/": undefined });
  assert.strictEqual(status, 200);
  assert.strictEqual(body.team_name, "My FC");
  assert.strictEqual(body.chips, null);
});

const LEAGUE = {
  league: { id: 5, name: "Friends" },
  standings: {
    has_next: true,
    results: [{ entry: 7, entry_name: "My FC", player_name: "A B", rank: 1, last_rank: 3, event_total: 61, total: 900 }],
  },
};

test("worker: a league gives its first 50 managers", async () => {
  const { status, body } = await askWorker({ "leagues-classic/5/standings/": LEAGUE }, "league/5");
  assert.strictEqual(status, 200);
  assert.deepStrictEqual(body, {
    league_id: 5, name: "Friends", has_more: true,
    managers: [{
      team_id: 7, team_name: "My FC", manager: "A B", rank: 1, last_rank: 3, gameweek_points: 61, total_points: 900,
    }],
  });
});

test("worker: a rival's team comes with captain, chip and points", async () => {
  const picks = {
    active_chip: "bboost",
    entry_history: { points: 61, total_points: 900, event_transfers_cost: 4 },
    picks: [{ element: 5, position: 1, is_captain: true, is_vice_captain: false }],
  };
  const { body } = await askWorker({ ...FPL_ANSWERS, "entry/7/event/18/picks/": picks }, "rival/7");
  assert.deepStrictEqual(body, {
    team_id: 7, team_name: "My FC", manager: "A B", overall_rank: 10, gameweek: 18,
    points: 61, transfers_cost: 4, total_points: 900, chip: "bboost",
    picks: [{ player_id: 5, slot: 1, captain: true, vice: false }],
  });
});

test("worker: clear messages when something is not found", async () => {
  assert.deepStrictEqual(await askWorker({}, "league/5", 404), { status: 404, body: { error: "League not found" } });
  assert.deepStrictEqual(await askWorker({}, "rival/7", 404), { status: 404, body: { error: "Team not found" } });
  assert.deepStrictEqual(await askWorker({}, "secrets/7"), { status: 404, body: { error: "Not found" } });
  assert.deepStrictEqual(await askWorker({}, "league/5"), { status: 502, body: { error: "FPL answered 503" } });
});

// The same pretend gameweek as in tests/test_server.py
const minutes = (value, points) => ({ identifier: "minutes", value, points });
const LIVE = {
  "fixtures/?event=19": [{
    id: 100, kickoff_time: "2027-01-01T20:00:00Z", started: true, finished: false, finished_provisional: false,
    minutes: 60, team_h: 1, team_a: 2, team_h_score: 1, team_a_score: 0,
    stats: [{ identifier: "goals_scored", h: [{ element: 5, value: 1 }], a: [] }],
  }],
  "event/19/live/": {
    elements: [
      { id: 5, stats: { starts: 1 }, explain: [{ fixture: 100, stats: [minutes(60, 2), { identifier: "goals_scored", value: 1, points: 4 }] }] },
      { id: 6, stats: { starts: 0 }, explain: [{ fixture: 100, stats: [minutes(10, 1)] }] },
      { id: 8, stats: { starts: 1 }, explain: [{ fixture: 100, stats: [minutes(60, 2)] }, { fixture: 102, stats: [minutes(20, 1)] }] },
      { id: 9, stats: { starts: 0 }, explain: [{ fixture: 100, stats: [minutes(0, 0)] }] },
    ],
  },
};

test("worker: live games come with the score and who did what", async () => {
  const { status, body } = await askWorker(LIVE, "live/19");
  const [game] = body.games;
  assert.strictEqual(status, 200);
  assert.deepStrictEqual([game.started, game.finished, game.minutes, game.home.score, game.away.score], [true, false, 60, 1, 0]);
  assert.deepStrictEqual(game.events.goals_scored, { home: [{ player_id: 5, count: 1 }], away: [] });
  assert.deepStrictEqual(game.events.red_cards, { home: [], away: [] });
});

test("worker: live players have points for each game", async () => {
  const { body } = await askWorker(LIVE, "live/19");
  assert.deepStrictEqual(
    body.players.map((p) => [p.player_id, p.game_id, p.minutes, p.points, p.started]),
    [[5, 100, 60, 6, true], [6, 100, 10, 1, false], [8, 100, 60, 2, null], [8, 102, 20, 1, null]],
  );
});

test("worker: a gameweek that does not exist gives a clear message", async () => {
  assert.deepStrictEqual(await askWorker({}, "live/39", 404), { status: 404, body: { error: "Gameweek not found" } });
});
