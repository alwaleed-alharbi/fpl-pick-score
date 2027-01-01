import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from backtest import replay  # noqa: E402
from export import player_games  # noqa: E402

COLUMN = {name: i for i, name in enumerate(player_games.COLUMNS)}


def game(rnd, points=2, home=True, selected=50, value=75, minutes=90, fixture=None, **stats):
    row = {stat: 0 for stat in replay.SUMMED_STATS}
    row.update({"expected_goals": 1, "expected_goals_conceded": 1})  # the model needs teams that can score
    row.update({"round": rnd, "fixture": fixture or rnd, "was_home": home, "opponent_team": 2 if home else 1,
                "kickoff_time": f"2026-08-{rnd:02d}T12:00:00Z", "total_points": points, "minutes": minutes,
                "starts": 1, "defensive_contribution": 0, "selected": selected, "value": value, **stats})
    return row


def fpl_data(rounds=20, last_finished=18):
    """Two clubs that play each other every gameweek, with one player each."""
    bootstrap = {
        "teams": [{"id": 1}, {"id": 2}],
        "elements": [{"id": 1, "team": 1, "element_type": 4, "web_name": "A"},
                     {"id": 2, "team": 2, "element_type": 1, "web_name": "B"}],
        "events": [{"id": gw, "ranked_count": 200} for gw in range(1, rounds + 1)],
    }
    fixtures = [{"id": gw, "event": gw, "team_h": 1, "team_a": 2, "finished": gw <= last_finished,
                 "kickoff_time": f"2026-08-{gw:02d}T12:00:00Z"} for gw in range(1, rounds + 1)]
    history = {"1": [game(gw) for gw in range(1, last_finished + 1)],
               "2": [game(gw, home=False) for gw in range(1, last_finished + 1)]}
    return bootstrap, fixtures, history


def column(result, player_id, name):
    return [row[COLUMN[name]] for row in result["players"][player_id]]


def test_only_the_last_ten_finished_gameweeks():
    bootstrap, fixtures, history = fpl_data()
    history["1"].append(game(19, points=9))  # a game in a gameweek that is not over yet
    result = player_games.build(bootstrap, fixtures, history)
    assert result["gameweeks"] == list(range(9, 19))
    assert column(result, 1, "gw") == list(range(9, 19))


def test_a_row_has_what_he_did_his_price_and_how_many_own_him():
    bootstrap, fixtures, history = fpl_data()
    history["1"][-1] = game(18, points=12, goals_scored=2, assists=1, bonus=3, clean_sheets=1, selected=25, value=81)
    row = player_games.build(bootstrap, fixtures, history)["players"][1][-1]
    assert row[COLUMN["xpts"]] > 0
    del row[COLUMN["xpts"]]
    assert row == [18, [[2, 1]], 12, 90, 2, 1, 1, 3, 8.1, 12.5]


def test_two_games_in_one_gameweek_are_one_row():
    rows = [game(18, points=5, selected=40), game(18, points=7, home=False, fixture=99, goals_scored=1, selected=40)]
    row = player_games.player_row(18, rows, 6.5, 200)
    assert row[:5] == [18, [[2, 1], [1, 0]], 12, 6.5, 180]
    assert row[COLUMN["owned"]] == 20.0  # not counted twice


def test_the_expected_points_do_not_know_the_result():
    def expected_in_last(points):
        bootstrap, fixtures, history = fpl_data()
        history["1"][-1] = game(18, points=points, goals_scored=points // 4, expected_goals=points / 5)
        return column(player_games.build(bootstrap, fixtures, history), 1, "xpts")[-1]
    assert expected_in_last(2) == expected_in_last(20)


def test_a_player_without_games_has_no_rows():
    bootstrap, fixtures, history = fpl_data()
    bootstrap["elements"].append({"id": 3, "team": 1, "element_type": 2, "web_name": "New"})
    assert 3 not in player_games.build(bootstrap, fixtures, history)["players"]
