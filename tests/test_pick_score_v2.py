from pathlib import Path

import duckdb
import pytest

DB_PATH = Path(__file__).resolve().parents[1] / "data" / "processed" / "fpl.duckdb"


@pytest.fixture(scope="module")
def con():
    connection = duckdb.connect(str(DB_PATH), read_only=True)
    yield connection
    connection.close()


def test_scores_have_a_real_spread(con):
    low, high = con.execute(
        "SELECT MIN(raw_score), MAX(raw_score) FROM pick_scores WHERE availability = 1"
    ).fetchone()
    assert high - low > 50


def test_top_players_are_in_better_form_than_average(con):
    top_form = con.execute(
        "SELECT AVG(form) FROM ("
        "  SELECT pl.form FROM pick_scores s JOIN players pl USING (player_id)"
        "  ORDER BY s.raw_score DESC LIMIT 20)"
    ).fetchone()[0]
    all_form = con.execute(
        "SELECT AVG(pl.form) FROM pick_scores s JOIN players pl USING (player_id)"
    ).fetchone()[0]
    assert top_form > all_form


def test_every_scored_player_has_ids_for_the_website(con):
    bad = con.execute(
        "SELECT COUNT(*) FROM pick_scores "
        "WHERE player_id IS NULL OR player_code IS NULL OR team_id IS NULL"
    ).fetchone()[0]
    assert bad == 0
