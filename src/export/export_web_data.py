import json
from datetime import datetime, timezone
from pathlib import Path

import duckdb

ROOT = Path(__file__).resolve().parents[2]
DB_PATH = ROOT / "data" / "processed" / "fpl.duckdb"
OUT_PATH = ROOT / "web" / "data" / "players.json"


def rows_as_dicts(con, sql):
    cursor = con.execute(sql)
    names = [column[0] for column in cursor.description]
    return [dict(zip(names, row)) for row in cursor.fetchall()]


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
        "SELECT player_id, player_code, team_id, position, player AS name, price, "
        "total_points, status, availability, raw_score, pick_score "
        "FROM pick_scores ORDER BY pick_score DESC",
    )
    con.close()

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
        "teams": teams,
        "players": players,
    }
    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUT_PATH.write_text(json.dumps(data, default=str), encoding="utf-8")
    print(f"Wrote {OUT_PATH.relative_to(ROOT)}: {len(players)} players, "
          f"{len(teams)} teams, {len(fixtures)} fixtures")


if __name__ == "__main__":
    main()
