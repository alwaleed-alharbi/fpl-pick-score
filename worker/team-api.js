// Cloudflare Worker: the online version of the helper in src/server/serve.py. Both must give the same answers.
// It only passes through PUBLIC FPL data. No logins, no passwords, no storage.
//   /api/team/<id>    your team, when you import it
//   /api/league/<id>  the first 50 managers of a classic league
//   /api/rival/<id>   another manager's team in the last gameweek that started

const FPL = "https://fantasy.premierleague.com/api";
const HEADERS = { "User-Agent": "Mozilla/5.0 (fpl-pick-score learning project)" };
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Content-Type": "application/json",
};
// Cloudflare remembers FPL's answer for 5 minutes, so friends who open the same league don't ask FPL again
const REMEMBER = { cf: { cacheTtlByStatus: { "200-299": 300 }, cacheEverything: true } };

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: CORS });

async function fpl(path, options = {}) {
  const response = await fetch(`${FPL}/${path}`, { headers: HEADERS, ...options });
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

const pickRows = (picks) =>
  picks.picks.map((p) => ({
    player_id: p.element,
    slot: p.position,
    captain: p.is_captain,
    vice: p.is_vice_captain,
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

async function loadTeam(teamId) {
  const entry = await fpl(`entry/${teamId}/`);
  const gameweek = entry.current_event;
  const picks = await fpl(`entry/${teamId}/event/${gameweek}/picks/`);
  return {
    team_id: teamId,
    team_name: entry.name,
    manager: `${entry.player_first_name} ${entry.player_last_name}`,
    overall_rank: entry.summary_overall_rank,
    overall_points: entry.summary_overall_points,
    gameweek,
    picks: pickRows(picks),
    chips: await loadChips(teamId),
    leagues: {
      classic: leagueRows(entry.leagues.classic),
      h2h: leagueRows(entry.leagues.h2h),
    },
  };
}

// The first 50 managers of a classic league (one page of FPL's table, so one request)
async function loadLeague(leagueId) {
  const league = await fpl(`leagues-classic/${leagueId}/standings/`, REMEMBER);
  return {
    league_id: leagueId,
    name: league.league.name,
    has_more: league.standings.has_next,
    managers: league.standings.results.map((row) => ({
      team_id: row.entry,
      team_name: row.entry_name,
      manager: row.player_name,
      rank: row.rank,
      last_rank: row.last_rank,
      gameweek_points: row.event_total,
      total_points: row.total,
    })),
  };
}

// Another manager's squad in the last gameweek that started (FPL hides newer picks until the deadline)
async function loadRival(teamId) {
  const entry = await fpl(`entry/${teamId}/`, REMEMBER);
  const gameweek = entry.current_event;
  const picks = await fpl(`entry/${teamId}/event/${gameweek}/picks/`, REMEMBER);
  return {
    team_id: teamId,
    team_name: entry.name,
    manager: `${entry.player_first_name} ${entry.player_last_name}`,
    overall_rank: entry.summary_overall_rank,
    gameweek,
    points: picks.entry_history.points,
    transfers_cost: picks.entry_history.event_transfers_cost,
    total_points: picks.entry_history.total_points,
    chip: picks.active_chip,
    picks: pickRows(picks),
  };
}

// The questions the page can ask. Each one has a function and a name for the error message.
const QUESTIONS = {
  team: { load: loadTeam, label: "Team" },
  league: { load: loadLeague, label: "League" },
  rival: { load: loadRival, label: "Team" },
};

export default {
  async fetch(request) {
    if (request.method === "OPTIONS") return new Response(null, { headers: CORS });
    const match = new URL(request.url).pathname.match(/^\/api\/(team|league|rival)\/(\d{1,9})$/);
    if (!match) return json(404, { error: "Not found" });
    const { load, label } = QUESTIONS[match[1]];
    try {
      return json(200, await load(Number(match[2])));
    } catch (error) {
      const status = error.status;
      const message = status === 404 ? `${label} not found` : status ? `FPL answered ${status}` : "Could not reach FPL";
      return json(status === 404 || status === 429 ? status : 502, { error: message });
    }
  },
};
