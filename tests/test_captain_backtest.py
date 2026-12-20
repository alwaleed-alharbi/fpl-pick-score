"""Tests for the captain backtest (src/backtest/captain.py), issue #76."""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from backtest import captain, captain_chart  # noqa: E402


def player(pid, ppg, predicted=0.0, form=0.0, actual=0, minutes_before=900, gw=6):
    return {"gw": gw, "player_id": pid, "name": f"P{pid}", "minutes_before": minutes_before,
            "predicted": predicted, "ppg": ppg, "form": form, "actual": actual}


# ---------- the pool ----------
def test_pool_is_the_top_players_by_ppg():
    rows = [player(i, ppg=i) for i in range(1, 21)]
    pool = captain.captain_pool(rows, size=15)
    assert len(pool) == 15
    assert [p["player_id"] for p in pool[:3]] == [20, 19, 18]
    assert 5 not in [p["player_id"] for p in pool]


def test_pool_leaves_out_players_under_450_minutes():
    rows = [player(1, ppg=12, minutes_before=200), player(2, ppg=6)]
    assert [p["player_id"] for p in captain.captain_pool(rows)] == [2]


# ---------- the picks ----------
def test_each_rule_picks_its_own_highest_value():
    pool = [player(1, ppg=7, predicted=5, form=9, actual=2),
            player(2, ppg=6, predicted=8, form=4, actual=13),
            player(3, ppg=8, predicted=6, form=5, actual=6)]
    assert captain.pick_captain(pool, "xpts")["player_id"] == 2
    assert captain.pick_captain(pool, "ppg")["player_id"] == 3
    assert captain.pick_captain(pool, "form")["player_id"] == 1
    assert captain.pick_captain(pool, "hindsight")["player_id"] == 2


def test_a_tie_is_broken_the_same_way_every_time():
    pool = [player(9, ppg=5, predicted=7), player(4, ppg=6, predicted=7)]
    assert captain.pick_captain(pool, "xpts")["player_id"] == 4  # higher ppg wins the tie


# ---------- no data leakage ----------
def test_real_points_never_change_the_xpts_ppg_or_form_pick():
    pool = [player(1, ppg=7, predicted=5, form=9, actual=2),
            player(2, ppg=6, predicted=8, form=4, actual=13)]
    before = {rule: captain.pick_captain(pool, rule)["player_id"] for rule in captain.RULES}
    changed = [{**p, "actual": 100 - p["actual"]} for p in pool]  # flip who really scored
    after = {rule: captain.pick_captain(changed, rule)["player_id"] for rule in captain.RULES}
    assert before == after


# ---------- the scores ----------
def test_gameweek_result_scores_real_points_and_the_pool_average():
    pool = [player(1, ppg=7, predicted=5, form=9, actual=2),
            player(2, ppg=6, predicted=8, form=4, actual=13),
            player(3, ppg=8, predicted=6, form=5, actual=6)]
    result = captain.gameweek_result(pool)
    assert result == {"xpts": 13, "ppg": 6, "form": 2, "hindsight": 13, "average": 7}


def test_summary_adds_up_points_best_picks_and_points_lost():
    results = [{"gw": 6, "xpts": 13, "ppg": 6, "form": 2, "hindsight": 13, "average": 7},
               {"gw": 7, "xpts": 4, "ppg": 10, "form": 10, "hindsight": 10, "average": 5}]
    table = captain.summarize(results)
    assert table["xpts"] == {"total": 17, "per_gw": 8.5, "best_picks": 1, "lost": 6}
    assert table["form"] == {"total": 12, "per_gw": 6.0, "best_picks": 1, "lost": 11}
    assert table["hindsight"]["lost"] == 0 and table["hindsight"]["best_picks"] == 2


# ---------- the chart ----------
def test_chart_lines_add_up_week_by_week():
    results = [{"gw": 6, "xpts": 6}, {"gw": 7, "xpts": 13}, {"gw": 8, "xpts": 0}]
    assert captain_chart.cumulative(results, "xpts") == [6, 19, 19]


def test_line_names_never_overlap_and_keep_their_order():
    placed = captain_chart.spread_labels([100, 104, 300, 102], gap=16)
    assert sorted(placed) == [100, 116, 132, 300]
    assert placed[0] < placed[3] < placed[1]  # 100 < 102 < 104 stays in that order


def test_hindsight_is_never_beaten():
    rows = [player(i, ppg=i % 7 + 3, predicted=i % 5, form=i % 4, actual=(i * 7) % 11, gw=6 + i % 3)
            for i in range(1, 60)]
    for week in captain.run_backtest(rows):
        assert all(week[rule] <= week["hindsight"] for rule in [*captain.RULES, "average"])
