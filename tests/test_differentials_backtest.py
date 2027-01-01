import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from backtest import differentials, replay  # noqa: E402


def game(rnd, points, home=True, **stats):
    row = {stat: 0 for stat in replay.SUMMED_STATS}
    row.update({"round": rnd, "fixture": rnd, "was_home": home, "total_points": points, "minutes": 90, "starts": 1,
                "defensive_contribution": 0, "expected_goals": 1, "expected_goals_conceded": 1,
                "selected": 20, "value": 55, **stats})
    return row


def league(future_points):
    """Two clubs, 12 gameweeks. The points from gameweek 8 on can be changed."""
    bootstrap = {"teams": [{"id": 1}, {"id": 2}],
                 "elements": [{"id": 1, "team": 1, "element_type": 4, "web_name": "A"},
                              {"id": 2, "team": 2, "element_type": 1, "web_name": "B"}]}
    fixtures = [{"id": gw, "event": gw, "team_h": 1, "team_a": 2, "finished": True,
                 "kickoff_time": f"2026-08-{gw:02d}T12:00:00Z"} for gw in range(1, 13)]
    points = [3 if gw < 8 else future_points for gw in range(1, 13)]
    history = {"1": [game(gw, p, goals_scored=p // 4) for gw, p in enumerate(points, 1)],
               "2": [game(gw, 2, home=False) for gw in range(1, 13)]}
    return bootstrap, fixtures, history


def test_five_gameweeks_are_added_up():
    one = replay.predict_gameweek(*league(6), gw=8)[0]
    five = replay.predict_gameweek(*league(6), gw=8, weeks=5)[0]
    assert (one["actual"], five["actual"]) == (6, 30)
    assert five["predicted"] > 4 * one["predicted"]


def test_the_prediction_for_five_gameweeks_does_not_see_the_future():
    def predicted(points):
        return [r["predicted"] for r in replay.predict_gameweek(*league(points), gw=8, weeks=5)]
    assert predicted(0) == predicted(20)


def test_ownership_and_price_are_from_the_deadline_of_that_gameweek():
    history = {"1": [game(7, 2, selected=10, value=50), game(8, 2, selected=30, value=52)], "2": [game(7, 2)]}
    assert differentials.at_deadline(history, 200, 8) == ({1: 15}, {1: 5.2})


def test_our_picks_are_compared_with_the_others(monkeypatch):
    monkeypatch.setattr(differentials, "PICKS", 1)
    monkeypatch.setattr(differentials, "SIMILAR", 1)

    def row(player, predicted, actual):
        return {"player_id": player, "position": "MID", "predicted": predicted, "actual": actual, "ppg": 0, "form": 0}
    rows = [row(1, 30, 25), row(2, 20, 10), row(3, 10, 20), row(4, 40, 50), row(5, 50, 50)]
    owned = {1: 3, 2: 3, 3: 3, 4: 60, 5: 3}  # 4 is popular, and 5 will not start
    price = {1: 5.0, 2: 9.0, 3: 5.5, 4: 10, 5: 5}
    groups, chosen = differentials.compare_groups(rows, owned, price, starters={1, 2, 3, 4})
    assert chosen == {1}
    assert groups["ours"] == 5
    assert groups["average"] == pytest.approx(3)
    assert groups["similar"] == 4  # player 3 has the closest price
    assert groups["popular"] == 10
