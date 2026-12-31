"""Tests for src/server/serve.py, the Team ID helper on this computer, with a pretend FPL (no internet needed)."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from server import serve  # noqa: E402

FPL_ANSWERS = {
    "entry/7/": {
        "name": "My FC", "player_first_name": "A", "player_last_name": "B", "current_event": 18,
        "leagues": {"classic": [], "h2h": []},
    },
    "entry/7/event/18/picks/": {
        "picks": [{"element": 5, "position": 1, "is_captain": True, "is_vice_captain": False}],
    },
    "entry/7/history/": {"chips": [{"name": "wildcard", "time": "2026-09-07T22:40:58Z", "event": 4}]},
}


def test_team_comes_with_used_chips(monkeypatch):
    monkeypatch.setattr(serve, "fpl_get", FPL_ANSWERS.__getitem__)
    team = serve.load_team(7)
    assert team["picks"][0]["player_id"] == 5
    assert team["chips"] == [{"name": "wildcard", "event": 4}]


def test_team_still_loads_without_chips(monkeypatch):
    answers = {path: data for path, data in FPL_ANSWERS.items() if "history" not in path}
    monkeypatch.setattr(serve, "fpl_get", answers.__getitem__)  # asking for the chips raises an error
    team = serve.load_team(7)
    assert team["team_name"] == "My FC"
    assert team["chips"] is None
