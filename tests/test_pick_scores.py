from pathlib import Path

import duckdb
import pytest

DB_PATH = Path(__file__).resolve().parents[1] / "data" / "processed" / "fpl.duckdb"


@pytest.fixture(scope="module")
def con():
    connection = duckdb.connect(str(DB_PATH), read_only=True)
    yield connection
    connection.close()


def test_scores_are_between_0_and_100(con):
    bad = con.execute(
        "SELECT COUNT(*) FROM pick_scores WHERE pick_score < 0 OR pick_score > 100"
    ).fetchone()[0]
    assert bad == 0


def test_unavailable_players_score_zero(con):
    bad = con.execute(
        "SELECT COUNT(*) FROM pick_scores WHERE availability = 0 AND pick_score <> 0"
    ).fetchone()[0]
    assert bad == 0


def test_penalty_never_raises_score(con):
    bad = con.execute(
        "SELECT COUNT(*) FROM pick_scores WHERE pick_score > raw_score"
    ).fetchone()[0]
    assert bad == 0


def test_all_positions_present(con):
    rows = con.execute("SELECT DISTINCT position FROM pick_scores").fetchall()
    assert {r[0] for r in rows} == {"GKP", "DEF", "MID", "FWD"}