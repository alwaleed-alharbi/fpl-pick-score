import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from export import radar  # noqa: E402


def game(rnd, minutes, points):
    return {"round": rnd, "minutes": minutes, "total_points": points}


def test_scale_is_0_to_100_against_the_best():
    assert radar.scale(5, 10) == 50
    assert radar.scale(10, 10) == 100
    assert radar.scale(12, 10) == 100   # a player above the best regular is capped
    assert radar.scale(3, 0) == 0       # nobody has this stat (e.g. keepers' goals)


def test_minutes_and_form_use_only_the_last_5_games():
    rows = [game(1, 0, 0)] + [game(r, 90, 6) for r in range(2, 7)]  # 6 games, the first one benched
    stats = radar.radar_stats({}, rows, xp5=20.0, price=8.0)
    assert stats["minutes"] == 90 and stats["form"] == 6
    assert stats["value"] == 2.5  # 20 xPts / £8.0m


def test_bonus_is_per_90_minutes():
    stats = radar.radar_stats({"bonus": 10, "minutes": 900}, [], xp5=0, price=5)
    assert stats["bonus"] == 1.0


def test_only_regulars_set_the_100_and_each_position_has_its_own_best():
    def player(pid, position, minutes, xp):
        return {"player_id": pid, "position": position, "price": 5.0, "minutes": minutes, "xp": [xp]}
    players = [player(1, "MID", 900, 10), player(2, "MID", 900, 5),
               player(3, "MID", 30, 40),    # 30 minutes only: may not be the "best"
               player(4, "FWD", 900, 2)]
    radar.add_radar(players, {}, {})
    xpts = radar.STATS.index("xpts")
    scores = {p["player_id"]: p["radar"][1][xpts] for p in players}
    assert scores == {1: 100, 2: 50, 3: 100, 4: 100}  # 3 is capped; the FWD is the best FWD
