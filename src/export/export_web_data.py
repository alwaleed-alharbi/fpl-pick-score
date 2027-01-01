import json
import sys
from datetime import datetime, timezone
from pathlib import Path

import duckdb

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from export import radar  # noqa: E402
from scoring import xpts  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
DB_PATH = ROOT / "data" / "processed" / "fpl.duckdb"
OUT_PATH = ROOT / "web" / "data" / "players.json"


def rows_as_dicts(con, sql):
    cursor = con.execute(sql)
    names = [column[0] for column in cursor.description]
    return [dict(zip(names, row)) for row in cursor.fetchall()]


def current_gameweek():
    """The gameweek that the last_gw_points column belongs to (from the newest raw file)."""
    files = sorted((ROOT / "data" / "raw").glob("bootstrap_static_*.json"))
    if not files:
        return None
    events = json.loads(files[-1].read_text(encoding="utf-8"))["events"]
    current = [e["id"] for e in events if e["is_current"]]
    return current[0] if current else None


def owned_percent(element):
    """How many percent of all managers own a player. FPL sends it as text. None when it is missing."""
    value = element.get("selected_by_percent")
    return None if value is None else float(value)


def main():
    con = duckdb.connect(str(DB_PATH), read_only=True)

    teams = rows_as_dicts(
        con, "SELECT team_id, team_name, team_short, team_code FROM teams ORDER BY team_id"
    )
    fixtures = rows_as_dicts(
        con,
        "SELECT team_id, game_no, gameweek, is_home, difficulty, opponent_id "
        "FROM upcoming_fixtures ORDER BY team_id, game_no",
    )
    players = rows_as_dicts(
        con,
        "SELECT p.player_id, p.player_code, p.team_id, p.position, p.player AS name, "
        "p.price, p.total_points, p.points_per_game, p.last_gw_points, p.minutes, p.status, "
        "COALESCE(p.chance_next_round, 100) / 100.0 AS availability, "
        "s.raw_score, s.pick_score "
        "FROM players p LEFT JOIN pick_scores s ON s.player_id = p.player_id "
        "ORDER BY s.pick_score DESC NULLS LAST, p.total_points DESC",
    )
    con.close()

    model = xpts.load_and_build()
    for p in players:
        extra = model.get(p["player_id"], {"xp": [], "cs": []})
        p["xp"] = extra["xp"]
        p["cs"] = extra["cs"]

    # the 8 corners of the Compare page radar chart (issue #63)
    bootstrap = xpts.latest_raw("bootstrap_static")
    try:
        history = xpts.latest_raw("history")
    except FileNotFoundError:
        history = {}  # no history yet: recent minutes and form count as 0
    elements = {e["id"]: e for e in bootstrap["elements"]}
    radar.add_radar(players, elements, history)
    for p in players:
        p["owned"] = owned_percent(elements.get(p["player_id"], {}))

    fixtures_by_team = {}
    for f in fixtures:
        fixtures_by_team.setdefault(f["team_id"], []).append(
            {
                "gw": f["gameweek"],
                "opp": f["opponent_id"],
                "home": bool(f["is_home"]),
                "diff": f["difficulty"],
            }
        )
    for team in teams:
        team["fixtures"] = fixtures_by_team.get(team["team_id"], [])

    data = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "last_gameweek": current_gameweek(),
        "teams": teams,
        "players": players,
        "radar_stats": radar.STATS,
    }
    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUT_PATH.write_text(json.dumps(data, default=str), encoding="utf-8")
    print(f"Wrote {OUT_PATH.relative_to(ROOT)}: {len(players)} players, "
          f"{len(teams)} teams, {len(fixtures)} fixtures")


if __name__ == "__main__":
    main()
