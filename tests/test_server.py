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


LEAGUE_ANSWER = {
    "league": {"id": 5, "name": "Friends"},
    "standings": {
        "has_next": True,
        "results": [{
            "entry": 7, "entry_name": "My FC", "player_name": "A B", "rank": 1, "last_rank": 3,
            "event_total": 61, "total": 900,
        }],
    },
}


def test_league_table_uses_one_request(monkeypatch):
    asked = []
    monkeypatch.setattr(serve, "fpl_get", lambda path: asked.append(path) or LEAGUE_ANSWER)
    league = serve.load_league(5)
    assert league["name"] == "Friends"
    assert league["has_more"] is True
    assert league["managers"] == [{
        "team_id": 7, "team_name": "My FC", "manager": "A B", "rank": 1, "last_rank": 3,
        "gameweek_points": 61, "total_points": 900,
    }]
    assert asked == ["leagues-classic/5/standings/"]  # only the first 50 managers


def test_rival_team_with_captain_chip_and_points(monkeypatch):
    picks = {
        "active_chip": "bboost",
        "entry_history": {"points": 61, "total_points": 900, "event_transfers_cost": 4},
        "picks": [{"element": 5, "position": 1, "is_captain": True, "is_vice_captain": False}],
    }
    answers = {"entry/7/": FPL_ANSWERS["entry/7/"], "entry/7/event/18/picks/": picks}
    monkeypatch.setattr(serve, "fpl_get", answers.__getitem__)
    rival = serve.load_rival(7)
    assert (rival["team_name"], rival["gameweek"], rival["chip"]) == ("My FC", 18, "bboost")
    assert (rival["points"], rival["transfers_cost"], rival["total_points"]) == (61, 4, 900)
    assert rival["picks"] == [{"player_id": 5, "slot": 1, "captain": True, "vice": False}]


def ask(monkeypatch, path, fpl_get):
    """Send one question to the helper without opening a real server; returns (status, answer)."""
    monkeypatch.setattr(serve, "fpl_get", fpl_get)
    handler = serve.Handler.__new__(serve.Handler)
    handler.path = path
    sent = []
    handler.send_json = lambda status, payload: sent.append((status, payload))
    handler.do_GET()
    return sent[0]


def test_unknown_league_gives_a_clear_message(monkeypatch):
    def not_found(path):
        raise serve.urllib.error.HTTPError(path, 404, "Not Found", {}, None)

    assert ask(monkeypatch, "/api/league/5", not_found) == (404, {"error": "League not found"})
    assert ask(monkeypatch, "/api/rival/7", not_found) == (404, {"error": "Team not found"})


def test_league_address_gives_the_league(monkeypatch):
    status, answer = ask(monkeypatch, "/api/league/5", lambda path: LEAGUE_ANSWER)
    assert (status, answer["name"]) == (200, "Friends")


# A pretend gameweek: game 100 is on, game 101 has not started. Player 5 started and scored,
# player 6 came on, player 8 has two games but only one start, player 9 has not played.
def minutes(value, points):
    return {"identifier": "minutes", "value": value, "points": points}


LIVE_ANSWERS = {
    "fixtures/?event=19": [
        {
            "id": 100, "kickoff_time": "2027-01-01T20:00:00Z", "started": True, "finished": False,
            "finished_provisional": False, "minutes": 60, "team_h": 1, "team_a": 2, "team_h_score": 1, "team_a_score": 0,
            "stats": [
                {"identifier": "goals_scored", "h": [{"element": 5, "value": 1}], "a": []},
                {"identifier": "yellow_cards", "h": [], "a": [{"element": 8, "value": 1}]},
            ],
        },
        {
            "id": 101, "kickoff_time": "2027-01-02T15:00:00Z", "started": False, "finished": False,
            "finished_provisional": False, "minutes": 0, "team_h": 3, "team_a": 2, "team_h_score": None,
            "team_a_score": None, "stats": [],
        },
    ],
    "event/19/live/": {
        "elements": [
            {"id": 5, "stats": {"starts": 1}, "explain": [
                {"fixture": 100, "stats": [minutes(60, 2), {"identifier": "goals_scored", "value": 1, "points": 4}]},
            ]},
            {"id": 6, "stats": {"starts": 0}, "explain": [{"fixture": 100, "stats": [minutes(10, 1)]}]},
            {"id": 8, "stats": {"starts": 1}, "explain": [
                {"fixture": 100, "stats": [minutes(60, 2)]}, {"fixture": 102, "stats": [minutes(20, 1)]},
            ]},
            {"id": 9, "stats": {"starts": 0}, "explain": [{"fixture": 100, "stats": [minutes(0, 0)]}]},
        ],
    },
}


def test_live_games_with_score_and_who_did_what(monkeypatch):
    status, answer = ask(monkeypatch, "/api/live/19", LIVE_ANSWERS.__getitem__)
    playing, later = answer["games"]
    assert (status, answer["gameweek"]) == (200, 19)
    assert (playing["started"], playing["finished"], playing["minutes"]) == (True, False, 60)
    assert playing["home"] == {"team_id": 1, "score": 1}
    assert playing["events"]["goals_scored"] == {"home": [{"player_id": 5, "count": 1}], "away": []}
    assert playing["events"]["yellow_cards"]["away"] == [{"player_id": 8, "count": 1}]
    assert playing["events"]["red_cards"] == {"home": [], "away": []}
    assert (later["started"], later["home"]["score"]) == (False, None)


def test_live_players_have_points_for_each_game(monkeypatch):
    _, answer = ask(monkeypatch, "/api/live/19", LIVE_ANSWERS.__getitem__)
    rows = [(p["player_id"], p["game_id"], p["minutes"], p["points"], p["started"]) for p in answer["players"]]
    assert rows == [
        (5, 100, 60, 6, True),
        (6, 100, 10, 1, False),
        (8, 100, 60, 2, None),  # 2 games, 1 start: we don't know which one
        (8, 102, 20, 1, None),
    ]
