import sys
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from odds import fetch_odds, odds_to_goals  # noqa: E402


def test_team_names_are_translated_to_fpl():
    assert fetch_odds.fpl_name("Man United") == "Man Utd"
    assert fetch_odds.fpl_name("Tottenham") == "Spurs"
    assert fetch_odds.fpl_name("Arsenal") == "Arsenal"  # same in both sources


def test_season_code_changes_in_july():
    assert fetch_odds.season_code(date(2026, 12, 18)) == "2627"
    assert fetch_odds.season_code(date(2027, 3, 1)) == "2627"
    assert fetch_odds.season_code(date(2027, 8, 1)) == "2728"


def test_margin_is_removed():
    probs = odds_to_goals.fair_probabilities(1.95, 3.76, 3.56)  # raw chances add up to 106%
    assert abs(sum(probs) - 1) < 1e-9
    assert probs[0] > probs[2] > 0  # home is the favourite


def test_goals_found_from_odds_give_back_the_same_odds():
    home_goals, away_goals = 1.8, 0.9  # a made-up match
    win, draw, lose, over = odds_to_goals.match_chances(home_goals, away_goals)
    odds = [1 / win, 1 / draw, 1 / lose, 1 / over, 1 / (1 - over)]  # fair odds, no margin
    found = odds_to_goals.expected_goals(*odds)
    assert abs(found[0] - home_goals) < 0.05 and abs(found[1] - away_goals) < 0.05


def test_missing_odds_give_none():
    assert odds_to_goals.from_row({"AvgH": ""}) is None


def test_only_premier_league_rows_are_kept():
    text = "Div,HomeTeam\nE0,Arsenal\nE2,Barnsley\nE0,Spurs\n"
    assert fetch_odds.league_only(text) == "Div,HomeTeam\nE0,Arsenal\nE0,Spurs\n"
