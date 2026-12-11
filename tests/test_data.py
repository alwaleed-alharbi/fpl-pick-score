from pathlib import Path

import duckdb
import pytest

DB_PATH = Path(__file__).resolve().parents[1] / "data" / "processed" / "fpl.duckdb"


@pytest.fixture(scope="module")
def con():
    connection = duckdb.connect(str(DB_PATH), read_only=True)
    yield connection
    connection.close()


def test_every_player_has_photo_and_team_code(con):
    bad = con.execute(
        "SELECT COUNT(*) FROM players p LEFT JOIN teams t USING (team_id) "
        "WHERE p.player_code IS NULL OR t.team_code IS NULL"
    ).fetchone()[0]
    assert bad == 0


def test_every_team_has_upcoming_games(con):
    teams = con.execute(
        "SELECT COUNT(DISTINCT team_id) FROM upcoming_fixtures"
    ).fetchone()[0]
    most = con.execute(
        "SELECT MAX(game_no) FROM upcoming_fixtures"
    ).fetchone()[0]
    assert teams == 20
    assert most <= 5


def test_fixture_difficulty_is_1_to_5(con):
    bad = con.execute(
        "SELECT COUNT(*) FROM upcoming_fixtures WHERE difficulty NOT BETWEEN 1 AND 5"
    ).fetchone()[0]
    assert bad == 0