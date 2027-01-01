import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from export import export_web_data  # noqa: E402


def test_ownership_is_a_number():
    assert export_web_data.owned_percent({"selected_by_percent": "38.4"}) == 38.4
    assert export_web_data.owned_percent({"selected_by_percent": "0.0"}) == 0


def test_unknown_ownership_is_not_zero():
    assert export_web_data.owned_percent({}) is None
    assert export_web_data.owned_percent({"selected_by_percent": None}) is None
