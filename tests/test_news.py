import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from news import collect_news as cn  # noqa: E402

TEAMS = [{"id": 1, "name": "Arsenal"}, {"id": 2, "name": "Man City"}, {"id": 3, "name": "Fulham"}]
PLAYERS = [
    {"id": 10, "web_name": "Saka", "first_name": "Bukayo", "second_name": "Saka", "team": 1},
    {"id": 11, "web_name": "Haaland", "first_name": "Erling", "second_name": "Haaland", "team": 2},
    {"id": 12, "web_name": "King", "first_name": "Joshua", "second_name": "King", "team": 3},
]


def test_classify_categories():
    assert cn.classify("Saka ruled out with a hamstring injury") == "injury"
    assert cn.classify("Arteta told reporters in his press conference") == "press"
    assert cn.classify("Haaland reportedly close to a new deal") == "leak"
    assert cn.classify("Match report: a quiet afternoon") is None


def test_players_and_teams_are_found():
    text = "Arsenal winger Saka doubtful, Man City hope Haaland starts"
    teams = cn.find_teams(text, TEAMS)
    assert set(teams) == {1, 2}
    assert set(cn.find_players(text, PLAYERS, teams)) == {10, 11}


def test_common_word_surname_needs_team_or_full_name():
    assert cn.find_players("The King is back in training", PLAYERS, []) == []
    assert cn.find_players("Fulham say King is fit", PLAYERS, [3]) == [12]


def test_reliability_levels():
    assert cn.score_reliability(3, False, 0) == "confirmed"      # official
    assert cn.score_reliability(2, False, 0) == "likely"          # news outlet
    assert cn.score_reliability(2, True, 0) == "unverified"       # rumour wording
    assert cn.score_reliability(1, False, 0) == "unverified"      # community post
    assert cn.score_reliability(2, False, 1) == "confirmed"       # two outlets agree


def test_corroboration_raises_label():
    base = {"players": [10], "category": "injury", "rumour": False}
    items = [
        dict(base, source="BBC Sport", trust=2),
        dict(base, source="Sky Sports", trust=2),
        dict(base, source="r/FantasyPL", trust=1),
    ]
    labelled = cn.apply_reliability(items)
    assert labelled[0]["reliability"] == "confirmed"
    assert labelled[2]["reliability"] == "likely"
    assert "also reported" in labelled[0]["why"]
