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
        "expected_goals_conceded_per_90": "1.0",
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
