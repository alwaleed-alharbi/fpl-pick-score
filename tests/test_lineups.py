import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from backtest.lineup_accuracy import backtest  # noqa: E402
from lineups import predict_lineups as rule  # noqa: E402

# A squad of 15: ids 1-2 goalkeepers, 3-7 defenders, 8-12 midfielders, 13-15 forwards
POSITIONS = {i: "GKP" if i < 3 else "DEF" if i < 8 else "MID" if i < 13 else "FWD" for i in range(1, 16)}
USUAL = [1, 3, 4, 5, 6, 8, 9, 10, 11, 13, 14]


def game(starters, subs=()):
    return {**{p: (1, 90) for p in starters}, **{p: (0, 20) for p in subs}}


def squad(**availability):
    return {p: {"position": pos, "availability": availability.get(f"p{p}", 1.0)} for p, pos in POSITIONS.items()}


def ids(eleven):
    return sorted(p["player_id"] for p in eleven)


def test_the_usual_eleven_starts_again():
    eleven = rule.predict([game(USUAL, [15])] * 3, squad())
    assert ids(eleven) == USUAL
    assert {p["sure"] for p in eleven} == {"likely"}


def test_the_newest_game_counts_most():
    changed = [p for p in USUAL if p != 14] + [15]
    scores = rule.start_scores([game(changed), game(USUAL), game([p for p in USUAL if p != 14])])
    assert scores[15] > scores[14] > 0


def test_an_injured_player_is_replaced_and_a_doubtful_one_is_less_sure():
    games = [game(USUAL, [15])] * 3
    eleven = rule.predict(games, squad(p14=0.0, p13=0.75))
    assert 14 not in ids(eleven) and 15 in ids(eleven)
    assert next(p for p in eleven if p["player_id"] == 13)["sure"] == "probably"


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
    games, ours, same, groups = backtest({10: [game(other), game(USUAL), game(USUAL)]}, POSITIONS, first_game=2)
    shared = len(set(USUAL) & set(other))
    assert games == 2
    assert ours == same == (11 + shared) / 2
    assert groups["likely"][0] == 22
