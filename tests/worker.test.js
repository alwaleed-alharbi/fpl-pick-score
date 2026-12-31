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

async function askWorker(answers) {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const answer = answers[url.split("/api/")[1]];
    return { ok: Boolean(answer), status: answer ? 200 : 503, json: async () => answer };
  };
  try {
    const response = await (await loadWorker()).fetch(new Request("https://helper.test/api/team/7"));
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
