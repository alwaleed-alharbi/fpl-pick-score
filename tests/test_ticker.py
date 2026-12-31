import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from ticker import build_ticker as bt  # noqa: E402


def event(gw, is_next=False):
    return {"id": gw, "is_next": is_next}


def keeper(team, xg, xgc):
    """One player per team is enough: his xG is the team's attack, his xGC its defence."""
    return {"team": team, "element_type": 1, "minutes": 900,
            "expected_goals": str(xg), "expected_goals_conceded_per_90": xgc}


def game(gw, home, away, kickoff="2027-01-01T15:00:00Z"):
    return {"event": gw, "team_h": home, "team_a": away, "finished": False,
            "kickoff_time": kickoff, "team_h_difficulty": 2, "team_a_difficulty": 4}


# Team 1 is strong, team 2 is average, team 3 is weak
BOOT = {
    "events": [event(gw, is_next=gw == 5) for gw in range(1, 39)],
    "teams": [{"id": 1}, {"id": 2}, {"id": 3}],
    "elements": [keeper(1, 2.0, 0.8), keeper(2, 1.4, 1.4), keeper(3, 0.8, 2.0)],
}


def games_of(result, team):
    return next(t["fixtures"] for t in result["teams"] if t["team_id"] == team)


def test_levels_go_from_1_to_5():
    assert [bt.level(r) for r in (0.5, 0.8, 1.0, 1.2, 1.5)] == [1, 2, 3, 4, 5]


def test_window_is_8_gameweeks_from_the_next_one():
    assert bt.next_gameweeks(BOOT["events"]) == [5, 6, 7, 8, 9, 10, 11, 12]


def test_window_stops_at_the_last_gameweek_and_is_empty_after_the_season():
    assert bt.next_gameweeks([event(gw, gw == 36) for gw in range(1, 39)]) == [36, 37, 38]
    assert bt.next_gameweeks([event(gw) for gw in range(1, 39)]) == []


def test_games_outside_the_window_or_without_a_date_are_left_out():
    result = bt.build_ticker(BOOT, [game(4, 1, 2), game(5, 1, 3), game(13, 1, 2), game(None, 1, 2)])
    assert [g["gw"] for g in games_of(result, 1)] == [5]


def test_both_teams_get_the_game_with_their_own_overall_difficulty():
    result = bt.build_ticker(BOOT, [game(5, 1, 3)])
    home, away = games_of(result, 1)[0], games_of(result, 3)[0]
    assert (home["opp"], home["home"], home["diff"]) == (3, True, 2)
    assert (away["opp"], away["home"], away["diff"]) == (1, False, 4)


def test_double_gameweek_has_two_games_in_order_and_blank_has_none():
    late = game(5, 1, 2, "2027-01-05T20:00:00Z")
    early = game(5, 3, 1, "2027-01-02T15:00:00Z")
    result = bt.build_ticker(BOOT, [late, early, game(6, 2, 3)])
    assert [(g["gw"], g["opp"]) for g in games_of(result, 1)] == [(5, 3), (5, 2)]


def test_a_strong_opponent_is_harder_than_a_weak_one():
    result = bt.build_ticker(BOOT, [game(5, 2, 1), game(6, 2, 3)])
    strong, weak = games_of(result, 2)
    assert strong["att"] > weak["att"]
    assert strong["def"] > weak["def"]


def test_attack_and_defence_are_rated_separately():
    # the opponent creates a lot (hard to keep a clean sheet) but also concedes a lot (easy to score)
    opponent = {"attack": 2.0, "defence": 2.0}
    att, dfn = bt.difficulty(opponent, True, avg_att=1.4, avg_def=1.4)
    assert (att, dfn) == (1, 4)


def test_playing_away_is_harder_than_at_home():
    average = {"attack": 1.4, "defence": 1.4}
    home = bt.difficulty(average, True, 1.4, 1.4)
    away = bt.difficulty(average, False, 1.4, 1.4)
    assert away[0] > home[0] and away[1] >= home[1]
