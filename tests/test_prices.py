import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from prices import build_prices as bp  # noqa: E402


def player(pid, tin, tout, owned=10.0, status="a"):
    return {"id": pid, "transfers_in_event": tin, "transfers_out_event": tout,
            "selected_by_percent": str(owned), "status": status,
            "now_cost": 75, "cost_change_event": 0}


BOOT = {"total_players": 1_000_000, "elements": [
    player(1, 500_000, 50_000),             # +450k net = 45% -> likely rise
    player(2, 200_000, 20_000, owned=5),    # 18% -> still huge, likely rise
    player(3, 30_000, 200_000),             # -17% -> likely fall
    player(4, 2_000, 1_000),                # tiny -> ignored
    player(5, 500_000, 0, status="u"),      # unavailable -> ignored
    player(6, 500_000, 0, owned=0.1),       # almost nobody owns -> ignored
]}


def test_classify_levels():
    assert bp.classify(0.5) == ("rise", "likely")
    assert bp.classify(0.2) == ("rise", "unverified")
    assert bp.classify(-0.5) == ("fall", "likely")
    assert bp.classify(0.05) == (None, None)


def test_build_prices_filters_and_orders():
    result = bp.build_prices(BOOT)
    ids = [i["player_id"] for i in result["items"]]
    assert ids == [1, 2, 3]
    assert result["items"][0]["direction"] == "rise"
    assert result["items"][2]["direction"] == "fall"
    assert result["items"][0]["price"] == 7.5


def test_weak_signal_is_unverified():
    boot = {"total_players": 10_000_000, "elements": [player(1, 30_000, 0)]}
    item = bp.build_prices(boot)["items"][0]
    assert item["direction"] == "rise"
    assert item["label"] == "unverified"
