import sys
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from odds import fetch_odds  # noqa: E402


def test_team_names_are_translated_to_fpl():
    assert fetch_odds.fpl_name("Man United") == "Man Utd"
    assert fetch_odds.fpl_name("Tottenham") == "Spurs"
    assert fetch_odds.fpl_name("Arsenal") == "Arsenal"  # same in both sources


def test_season_code_changes_in_july():
    assert fetch_odds.season_code(date(2026, 12, 18)) == "2627"
    assert fetch_odds.season_code(date(2027, 3, 1)) == "2627"
    assert fetch_odds.season_code(date(2027, 8, 1)) == "2728"
