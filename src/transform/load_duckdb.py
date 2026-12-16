"""Load the latest raw FPL JSON files into clean DuckDB tables."""

from pathlib import Path

import duckdb

# This file is in src/transform/, so go up 2 folders to reach the project root
ROOT = Path(__file__).resolve().parents[2]
RAW_DIR = ROOT / "data" / "raw"
DB_PATH = ROOT / "data" / "processed" / "fpl.duckdb"


def latest_file(prefix):
    """Return the newest raw file whose name starts with prefix."""
    files = sorted(RAW_DIR.glob(f"{prefix}_*.json"))
    if not files:
        raise FileNotFoundError(f"No {prefix} files in {RAW_DIR}. Run fetch_fpl.py first.")
    return files[-1].as_posix()  # newest, because names end with the date and time


def build_tables(con, bootstrap, fixtures):
    """Create (or re-create) the teams, players and fixtures tables."""
    con.execute(f"""
        CREATE OR REPLACE TABLE teams AS
        SELECT
        t.id         AS team_id,
        t.name       AS team_name,
        t.short_name AS team_short,
        t.code       AS team_code
        FROM (SELECT unnest(teams) AS t FROM read_json_auto('{bootstrap}'))
    """)

    con.execute(f"""
        CREATE OR REPLACE TABLE players AS
        SELECT
            p.id         AS player_id,
            p.code       AS player_code,
            p.web_name   AS player,
            p.team       AS team_id,
            CASE p.element_type
                WHEN 1 THEN 'GKP' WHEN 2 THEN 'DEF'
                WHEN 3 THEN 'MID' WHEN 4 THEN 'FWD'
                ELSE 'OTHER'
            END          AS position,
            p.now_cost / 10 AS price,
            p.total_points,
            p.event_points AS last_gw_points,
            p.minutes,
            p.starts,
            p.goals_scored,
            p.assists,
            CAST(p.expected_goals   AS DOUBLE) AS xg,
            CAST(p.expected_assists AS DOUBLE) AS xa,
            CAST(p.creativity       AS DOUBLE) AS creativity,
            p.clean_sheets,
            p.clearances_blocks_interceptions AS cbi,
            p.tackles,
            p.recoveries,
            p.defensive_contribution,
            CAST(p.form            AS DOUBLE) AS form,
            CAST(p.points_per_game AS DOUBLE) AS points_per_game,
            p.yellow_cards,
            p.red_cards,
            p.status,
            p.chance_of_playing_next_round AS chance_next_round,
            p.news
        FROM (SELECT unnest(elements) AS p FROM read_json_auto('{bootstrap}'))
    """)

    con.execute(f"""
        CREATE OR REPLACE TABLE fixtures AS
        SELECT
            id                AS fixture_id,
            event             AS gameweek,
            team_h            AS home_team_id,
            team_a            AS away_team_id,
            team_h_difficulty AS home_difficulty,
            team_a_difficulty AS away_difficulty,
            kickoff_time,
            finished,
            team_h_score      AS home_score,
            team_a_score      AS away_score
        FROM read_json_auto('{fixtures}')
    """)

    con.execute("""
        CREATE OR REPLACE TABLE upcoming_fixtures AS
        WITH team_games AS (
            SELECT home_team_id AS team_id, away_team_id AS opponent_id,
                   TRUE AS is_home, home_difficulty AS difficulty,
                   gameweek, kickoff_time
            FROM fixtures
            WHERE NOT finished AND gameweek IS NOT NULL
            UNION ALL
            SELECT away_team_id, home_team_id,
                   FALSE, away_difficulty,
                   gameweek, kickoff_time
            FROM fixtures
            WHERE NOT finished AND gameweek IS NOT NULL
        ),
        numbered AS (
            SELECT *,
                   ROW_NUMBER() OVER (
                       PARTITION BY team_id ORDER BY gameweek, kickoff_time
                   ) AS game_no
            FROM team_games
        )
        SELECT n.team_id, n.game_no, n.gameweek, n.kickoff_time,
               n.is_home, n.difficulty, n.opponent_id,
               o.team_short AS opponent
        FROM numbered n
        JOIN teams o ON o.team_id = n.opponent_id
        WHERE n.game_no <= 5
    """)


def main():
    bootstrap = latest_file("bootstrap_static")
    fixtures = latest_file("fixtures")
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)

    with duckdb.connect(str(DB_PATH)) as con:
        build_tables(con, bootstrap, fixtures)
        for table in ["teams", "players", "fixtures", "upcoming_fixtures"]:
            count = con.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]
            print(f"{table}: {count} rows")

    print(f"Database saved -> {DB_PATH}")


if __name__ == "__main__":
    main()