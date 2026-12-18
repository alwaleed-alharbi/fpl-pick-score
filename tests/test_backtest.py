import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from backtest import baselines, compare, metrics, replay, save_ep_next  # noqa: E402


def game(rnd, points, minutes=90, fixture=None, home=True, **stats):
    row = {stat: 0 for stat in replay.SUMMED_STATS}
    row["defensive_contribution"] = 0
    row.update({"round": rnd, "total_points": points, "minutes": minutes, "starts": int(minutes >= 60),
                "fixture": fixture or rnd, "was_home": home, **stats})
    return row


# ---------- the no-leakage rule ----------
def test_player_before_ignores_the_gameweek_itself_and_later():
    rows = [game(1, 2), game(2, 6), game(3, 15), game(4, 20)]
    player = replay.player_before({"id": 1, "element_type": 2}, rows, gw=3)
    assert player["total_points"] == 8  # only GW1 + GW2
    assert player["minutes"] == 180


def test_changing_future_games_does_not_change_the_prediction():
    element = {"id": 1, "team": 1, "element_type": 4, "web_name": "A"}
    other = {"id": 2, "team": 2, "element_type": 1, "web_name": "B"}
    bootstrap = {"teams": [{"id": 1}, {"id": 2}], "elements": [element, other]}
    fixtures = [{"id": i, "event": i, "team_h": 1, "team_a": 2, "finished": True,
                 "kickoff_time": f"2026-08-{i:02d}T12:00:00Z"} for i in range(1, 6)]
    past = [game(r, 5, expected_goals=0.5) for r in (1, 2, 3)]
    keeper = [game(r, 2, home=False) for r in (1, 2, 3, 4, 5)]

    def predict(future_points):
        history = {"1": past + [game(4, 3), game(5, future_points, expected_goals=9)], "2": keeper}
        return replay.predict_gameweek(bootstrap, fixtures, history, gw=4)

    assert predict(2) == predict(25)  # GW5 is in the future of GW4, so it must not matter


# ---------- baselines ----------
def test_points_per_game_counts_only_games_played_before():
    rows = [game(1, 6), game(2, 0, minutes=0), game(3, 2), game(4, 10)]
    assert baselines.points_per_game(rows, gw=4) == 4  # (6 + 2) / 2 games played


def test_form_is_the_average_of_the_last_four_gameweeks():
    rows = [game(r, r) for r in range(1, 9)]  # GW r scores r points
    assert baselines.form(rows, gw=7) == (3 + 4 + 5 + 6) / 4  # GW3 to GW6


# ---------- metrics ----------
def test_mae_and_bias():
    rows = [{"predicted": 3, "actual": 1}, {"predicted": 1, "actual": 2}]
    assert metrics.mae(rows, "predicted") == 1.5  # (2 + 1) / 2
    assert metrics.bias(rows, "predicted") == 0.5  # (2 - 1) / 2: a bit too optimistic


def test_rank_correlation():
    assert metrics.rank_correlation([1, 2, 3, 4], [10, 20, 30, 40]) == 1  # same order
    assert metrics.rank_correlation([1, 2, 3, 4], [40, 30, 20, 10]) == -1  # opposite order
    assert metrics.ranks([5, 1, 5]) == [2.5, 1, 2.5]  # ties share the average position


def test_regular_means_sixty_minutes_a_gameweek_before():
    assert metrics.is_regular({"gw": 6, "minutes_before": 300})  # 5 GWs x 60
    assert not metrics.is_regular({"gw": 6, "minutes_before": 299})


# ---------- ep_next log ----------
def test_ep_next_log_keeps_old_weeks_and_replaces_the_next_one(tmp_path):
    log = tmp_path / "log.csv"

    def bootstrap(gw, ep):
        return {"events": [{"id": gw, "is_next": True}], "elements": [{"id": 1, "ep_next": ep}]}

    save_ep_next.record(bootstrap(5, "2.0"), log)
    save_ep_next.record(bootstrap(6, "3.0"), log)
    save_ep_next.record(bootstrap(6, "4.5"), log)  # a later day before the GW6 deadline
    assert log.read_text().splitlines() == ["gw,player_id,ep_next", "5,1,2.0", "6,1,4.5"]


def test_five_week_totals_only_count_players_in_all_five_weeks():
    def row(pid, gw, predicted, actual):
        return {"player_id": pid, "gw": gw, "predicted": predicted, "actual": actual, "minutes_before": 90 * gw}
    rows = [row(1, gw, 3, 4) for gw in range(11, 16)] + [row(2, gw, 2, 1) for gw in range(11, 16)]
    rows += [row(3, 11, 9, 0)]  # only one week: left out
    players, rank, error = compare.five_week_totals(rows)
    assert players == 2 and rank == 1.0 and error == 1.0  # both off by 5 points over 5 games
