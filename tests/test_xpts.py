import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from scoring import xpts  # noqa: E402


def player(pid, team, pos=2, minutes=1350, starts=15, xg=0.5, xa=0.5, status="a", chance=None, **kw):
    base = {
        "id": pid, "team": team, "element_type": pos, "web_name": f"P{pid}", "minutes": minutes,
        "starts": starts, "expected_goals": str(xg), "expected_assists": str(xa), "saves": 0,
        "total_points": 60, "goals_scored": 1, "assists": 1, "clean_sheets": 5, "goals_conceded": 15,
        "penalties_saved": 0, "penalties_missed": 0, "yellow_cards": 1, "red_cards": 0, "own_goals": 0,
        "chance_of_playing_next_round": chance, "status": status,
        "expected_goals_conceded_per_90": "1.0", "bonus": 5,
    }
    base.update(kw)
    return base


def keeper(pid, team, xgc90):
    return player(pid, team, pos=1, expected_goals_conceded_per_90=str(xgc90), xg=0, xa=0, goals_scored=0, assists=0)


def finished(h, a):
    return {"event": 1, "team_h": h, "team_a": a, "finished": True, "kickoff_time": "2026-08-01T10:00:00Z"}


def upcoming(event, h, a):
    return {"event": event, "team_h": h, "team_a": a, "finished": False, "kickoff_time": f"2026-09-0{event}T10:00:00Z"}


# Team 1 = strong defence, team 2 = leaky defence, team 3 = weak attack/defence opponent, team 4 = strong opponent
def world(players):
    teams = [{"id": i} for i in (1, 2, 3, 4)]
    elements = [keeper(100, 1, 0.8), keeper(101, 2, 1.8), keeper(102, 3, 1.9), keeper(103, 4, 0.7)] + players
    fixtures = [finished(1, 2), finished(3, 4), finished(2, 1), finished(4, 3),
                upcoming(2, 1, 3), upcoming(3, 2, 4)]
    return {"teams": teams, "elements": elements}, fixtures


def run(players):
    boot, fixtures = world(players)
    return xpts.build_xpts(boot, fixtures)


def test_floor_half_is_sensible():
    assert xpts.expected_floor_half(0) == 0
    assert xpts.expected_floor_half(3) > xpts.expected_floor_half(1) > 0


def test_unavailable_player_scores_nothing():
    out = run([player(1, 1, status="i", chance=0)])
    assert out[1]["xp"][0] == 0


def test_strong_defence_beats_leaky_defence():
    out = run([player(1, 1), player(2, 2)])  # same stats, different teams
    assert out[1]["cs"][0] > out[2]["cs"][0]
    assert out[1]["xp"][0] > out[2]["xp"][0]


def test_small_sample_is_pulled_to_the_average():
    steady = player(1, 1, minutes=1800, starts=20, xg=3.0)
    lucky = player(2, 1, pos=4, minutes=90, starts=1, xg=2.0, goals_scored=2)
    rate_steady = xpts.shrink(3.0, 1800 / 90, 0.1)
    rate_lucky = xpts.shrink(2.0, 1.0, 0.1)
    assert rate_lucky < 2.0 and rate_steady < rate_lucky  # pulled down hard, but still ranked
    out = run([steady, lucky])
    assert len(out[1]["xp"]) == 1 and len(out[2]["xp"]) == 1


def test_each_upcoming_game_gets_a_value():
    out = run([player(1, 1)])
    assert len(out[1]["xp"]) == 1 and all(v >= 0 for v in out[1]["xp"])


# ---- recent form (issue #57) ----
def game(rnd, minutes, actions=0):
    return {"round": rnd, "minutes": minutes, "defensive_contribution": actions}


def test_recent_form_uses_only_the_last_five_earlier_games():
    rows = [game(r, 90) for r in range(1, 6)] + [game(r, 0) for r in range(6, 9)] + [game(9, 90)]
    form = xpts.recent_form(rows, before_round=9)  # round 9 and later must be ignored
    assert form["played"] == 2 / 5        # rounds 4-8: played 4 and 5, benched 6, 7, 8
    assert form["minutes"] == 180 / 5
    assert xpts.recent_form(rows, before_round=1) is None  # no earlier games


def test_benched_lately_means_fewer_points():
    boot, fixtures = world([player(1, 1)])
    regular = [game(r, 90) for r in range(1, 6)]
    benched = [game(1, 90), game(2, 90), game(3, 0), game(4, 0), game(5, 0)]
    out_regular = xpts.build_xpts(boot, fixtures, {"1": regular})
    out_benched = xpts.build_xpts(boot, fixtures, {"1": benched})
    assert out_benched[1]["xp"][0] < out_regular[1]["xp"][0]


def test_no_history_still_works():
    boot, fixtures = world([player(1, 1)])
    assert xpts.build_xpts(boot, fixtures)[1]["xp"][0] > 0


# ---- scoring rules (issue #59) ----
def test_more_bonus_so_far_means_more_points():
    out = run([player(1, 1, bonus=2), player(2, 1, bonus=12)])  # same player, different bonus
    assert out[2]["xp"][0] > out[1]["xp"][0]


def test_defensive_contribution_counts_only_earlier_full_games():
    rows = [game(1, 90, 12), game(2, 90, 3), game(3, 30, 11), game(4, 90, 15)]
    dc = xpts.defensive_summary(rows, "DEF", before_round=4)  # round 4 is ignored
    assert dc == {"dc_points": 4, "dc_hits": 1, "dc_games": 2}  # 30-min game earns points but is not a full game
    assert xpts.defensive_summary(rows, "GKP")["dc_points"] == 0  # keepers never get them


def test_defender_who_often_reaches_the_threshold_scores_more():
    boot, fixtures = world([player(1, 1), player(2, 1)])  # two identical defenders
    busy = [game(r, 90, 14) for r in range(1, 6)]
    quiet = [game(r, 90, 3) for r in range(1, 6)]
    out = xpts.build_xpts(boot, fixtures, {"1": busy, "2": quiet})
    assert out[1]["xp"][0] > out[2]["xp"][0]


def test_saves_only_count_in_full_threes():
    assert xpts.expected_floor(0, 3) == 0
    # with about 3 saves a game, the average is well under 1 point (2 saves = 0 points)
    assert 0.5 < xpts.expected_floor(3, 3) < 0.8
    assert abs(xpts.expected_floor(1.2, 2) - xpts.expected_floor_half(1.2)) < 0.01  # same as the goals rule


def test_minus_points_follow_fpl_rules():
    p = player(1, 1, yellow_cards=2, red_cards=1, own_goals=1, penalties_missed=0, penalties_saved=1)
    assert xpts.minus_points(p) == -2 - 3 - 2 + 5


# ---- bookmaker odds (issue #61) ----
def test_odds_change_the_clean_sheet_chance():
    boot, fixtures = world([player(1, 1)])  # team 1 plays at home against team 3 next
    tight = xpts.build_xpts(boot, fixtures, odds={(1, 3): (1.0, 0.2)})  # bookies: team 3 hardly scores
    open_game = xpts.build_xpts(boot, fixtures, odds={(1, 3): (1.5, 2.5)})  # bookies: team 3 scores a lot
    assert tight[1]["cs"][0] > open_game[1]["cs"][0]
    assert tight[1]["xp"][0] > open_game[1]["xp"][0]  # a defender: clean sheets matter


def test_matches_without_odds_use_team_strength():
    boot, fixtures = world([player(1, 1)])
    other_match = {(4, 1): (2.0, 1.0)}  # odds for a game that is not in the fixtures
    assert xpts.build_xpts(boot, fixtures, odds=other_match) == xpts.build_xpts(boot, fixtures)
