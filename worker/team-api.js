// Cloudflare Worker: the online version of the Team ID helper (src/server/serve.py).
// It only passes through PUBLIC FPL data for a Team ID. No logins, no passwords, no storage.

const FPL = "https://fantasy.premierleague.com/api";
const HEADERS = { "User-Agent": "Mozilla/5.0 (fpl-pick-score learning project)" };
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Content-Type": "application/json",
};

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: CORS });

async function fpl(path) {
  const response = await fetch(`${FPL}/${path}`, { headers: HEADERS });
  if (!response.ok) throw { status: response.status };
  return response.json();
}

const leagueRows = (rows) =>
  rows.map((r) => ({
    id: r.id,
    name: r.name,
    type: r.league_type,
    rank: r.entry_rank,
    last_rank: r.entry_last_rank,
  }));

// Chips the manager has played: [{ name: "wildcard", event: 4 }], or null if FPL does not answer.
// A problem here must not stop the team from loading, so null means "we don't know".
async function loadChips(teamId) {
  try {
    const history = await fpl(`entry/${teamId}/history/`);
    return history.chips.map((chip) => ({ name: chip.name, event: chip.event }));
  } catch (error) {
    return null;
  }
}

export default {
  async fetch(request) {
    if (request.method === "OPTIONS") return new Response(null, { headers: CORS });
    const match = new URL(request.url).pathname.match(/^\/api\/team\/(\d{1,9})$/);
    if (!match) return json(404, { error: "Not found" });
    const teamId = Number(match[1]);
    try {
      const entry = await fpl(`entry/${teamId}/`);
      const gameweek = entry.current_event;
      const picks = await fpl(`entry/${teamId}/event/${gameweek}/picks/`);
      return json(200, {
        team_id: teamId,
        team_name: entry.name,
        manager: `${entry.player_first_name} ${entry.player_last_name}`,
        overall_rank: entry.summary_overall_rank,
        overall_points: entry.summary_overall_points,
        gameweek,
        picks: picks.picks.map((p) => ({
          player_id: p.element,
          slot: p.position,
          captain: p.is_captain,
          vice: p.is_vice_captain,
        })),
        chips: await loadChips(teamId),
        leagues: {
          classic: leagueRows(entry.leagues.classic),
          h2h: leagueRows(entry.leagues.h2h),
        },
      });
    } catch (error) {
      const status = error.status;
      const message = status === 404 ? "Team not found" : status ? `FPL answered ${status}` : "Could not reach FPL";
      return json(status === 404 || status === 429 ? status : 502, { error: message });
    }
  },
};
