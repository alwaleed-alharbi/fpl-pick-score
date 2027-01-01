import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from backtest.lineup_accuracy import backtest  # noqa: E402
from lineups import build_lineups as build  # noqa: E402
from lineups import predict_lineups as rule  # noqa: E402

# A squad of 15: ids 1-2 goalkeepers, 3-7 defenders, 8-12 midfielders, 13-15 forwards
POSITIONS = {i: "GKP" if i < 3 else "DEF" if i < 8 else "MID" if i < 13 else "FWD" for i in range(1, 16)}
USUAL = [1, 3, 4, 5, 6, 8, 9, 10, 11, 13, 14]


def game(starters, subs=()):
    return {**{p: (1, 90) for p in starters}, **{p: (0, 20) for p in subs}}


def squad(**availability):
    return {p: {"position": pos, "availability": availability.get(f"p{p}", 1.0)} for p, pos in POSITIONS.items()}


def ids(predicted, part="eleven"):
    return sorted(p["player_id"] for p in predicted[part])


def test_the_usual_eleven_starts_again():
    eleven = rule.predict([game(USUAL, [15])] * 3, squad())
    assert ids(eleven) == USUAL
    assert {p["sure"] for p in eleven["eleven"]} == {"likely"}
    assert ids(eleven, "subs") == [15]


def test_the_newest_game_counts_most():
    changed = [p for p in USUAL if p != 14] + [15]
    scores = rule.start_scores([game(changed), game(USUAL), game([p for p in USUAL if p != 14])])
    assert scores[15] > scores[14] > 0


def test_an_injured_player_is_replaced_and_a_doubtful_one_is_less_sure():
    games = [game(USUAL, [15])] * 3
    eleven = rule.predict(games, squad(p14=0.0, p13=0.75))
    assert 14 not in ids(eleven) and 15 in ids(eleven)
    assert next(p for p in eleven["eleven"] if p["player_id"] == 13)["sure"] == "probably"


def test_a_player_who_left_the_club_is_not_predicted():
    players = squad()
    del players[14]
    assert 14 not in ids(rule.predict([game(USUAL, [15])] * 3, players))


def test_the_eleven_is_always_a_possible_team():
    scores = {p: 1 - p / 100 for p in POSITIONS}  # the goalkeepers and defenders have the best scores
    eleven = rule.pick_eleven(scores, POSITIONS)
    count = [sum(POSITIONS[p] == pos for p in eleven) for pos in ("GKP", "DEF", "MID", "FWD")]
    assert count == [1, 5, 4, 1]


def test_games_are_grouped_by_club_with_the_newest_first():
    fixtures = [{"id": 1, "team_h": 10, "team_a": 20, "kickoff_time": "2026-08-01T15:00:00Z"},
                {"id": 2, "team_h": 20, "team_a": 10, "kickoff_time": "2026-08-08T15:00:00Z"},
                {"id": 3, "team_h": 10, "team_a": 20, "kickoff_time": "2026-08-15T15:00:00Z"}]
    row = lambda fixture, home, starts, minutes: {"fixture": fixture, "was_home": home, "starts": starts, "minutes": minutes}  # noqa: E731
    history = {"7": [row(1, True, 1, 90), row(2, False, 1, 45), row(3, True, 0, 0)]}
    assert rule.games_by_team(history, fixtures) == {10: [{7: (1, 45)}, {7: (1, 90)}]}


def test_the_backtest_only_uses_games_from_before():
    other = [2, 4, 5, 6, 7, 9, 10, 11, 12, 14, 15]
    games, ours, squad_, same, groups = backtest({10: [game(other), game(USUAL), game(USUAL)]}, POSITIONS, first_game=2)
    shared = len(set(USUAL) & set(other))
    assert games == 2
    assert ours == same == (11 + shared) / 2
    assert groups["likely"][0] == 22
    assert squad_ >= ours


def fpl_data(chance=None, finished=True):
    """Club 10 with the squad above and one played game. Club 20 has no players."""
    codes = {"GKP": 1, "DEF": 2, "MID": 3, "FWD": 4}
    elements = [{"id": p, "team": 10, "element_type": codes[pos],
                 "chance_of_playing_next_round": chance if p == 14 else None} for p, pos in POSITIONS.items()]
    bootstrap = {"events": [{"id": 4, "is_next": False}, {"id": 5, "is_next": True}],
                 "teams": [{"id": 10}, {"id": 20}], "elements": elements}
    fixtures = [{"id": 1, "team_h": 10, "team_a": 20, "kickoff_time": "2026-08-01T15:00:00Z", "finished": finished}]
    history = {str(p): [{"fixture": 1, "was_home": True, "starts": int(p in USUAL), "minutes": 90 if p in USUAL else 20,
                         "kickoff_time": "2026-08-01T15:00:00Z", "goals_scored": 2 if p == 15 else 0, "assists": 0}]
               for p in POSITIONS}
    return bootstrap, fixtures, history


def test_the_file_has_the_next_gameweek_and_only_full_teams():
    result = build.build_lineups(*fpl_data())
    assert result["gameweek"] == 5
    assert list(result["teams"]) == [10]
    assert ids(result["teams"][10]) == USUAL


def test_fpl_news_takes_an_injured_player_out():
    assert 14 not in ids(build.build_lineups(*fpl_data(chance=0))["teams"][10])


def test_old_history_stops_instead_of_making_an_old_prediction():
    bootstrap, fixtures, history = fpl_data()
    fixtures.append({**fixtures[0], "id": 2, "kickoff_time": "2026-08-08T15:00:00Z"})
    with pytest.raises(ValueError, match="too old"):
        build.build_lineups(bootstrap, fixtures, history)


def test_no_prediction_after_the_last_gameweek():
    bootstrap, fixtures, history = fpl_data()
    bootstrap["events"][1]["is_next"] = False
    with pytest.raises(ValueError, match="no next gameweek"):
        build.build_lineups(bootstrap, fixtures, history)


def test_the_subs_have_one_goalkeeper_and_at_most_nine_players():
    scores = {p: 0.5 for p in POSITIONS} | {2: 0.0}
    eleven = rule.pick_eleven(scores, POSITIONS)
    subs = rule.pick_subs(scores, POSITIONS, eleven)
    assert set(subs) == set(POSITIONS) - set(eleven)
    assert subs[-1] == 2  # the second goalkeeper is there, also when he never plays
    many = {p: 0.5 for p in range(100, 130)}
    assert len(rule.pick_subs(many, {p: "MID" for p in many}, [])) == 9


def test_an_injured_player_is_not_a_sub():
    assert ids(rule.predict([game(USUAL, [15, 12])] * 3, squad(p15=0.0)), "subs") == [12]


def test_a_sub_who_scores_a_lot_is_in_form_and_could_start():
    sub = build.build_lineups(*fpl_data())["teams"][10]["subs"]
    hot = next(p for p in sub if p["player_id"] == 15)
    cold = next(p for p in sub if p["player_id"] == 12)
    assert (hot["in_form"], hot["sure"]) == (True, "could")
    assert (cold["in_form"], cold["sure"]) == (False, "bench")
    assert hot["last"] == [{"started": False, "minutes": 20, "goals": 2, "assists": 0}]
