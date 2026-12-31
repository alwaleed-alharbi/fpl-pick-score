"""Local web server: serves the website in web/ and fetches FPL teams and leagues by ID.

Run with:  python src/server/serve.py
Then open: http://localhost:8000
"""
import json
import re
import socket
import sys
import urllib.error
import urllib.request
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

WEB_DIR = Path(__file__).resolve().parents[2] / "web"
FPL_API = "https://fantasy.premierleague.com/api"
HEADERS = {"User-Agent": "Mozilla/5.0 (fpl-pick-score learning project)"}
PORT = 8000


def fpl_get(path):
    request = urllib.request.Request(f"{FPL_API}/{path}", headers=HEADERS)
    with urllib.request.urlopen(request, timeout=15) as response:
        return json.load(response)


def load_chips(team_id):
    """Chips the manager has played: [{"name": "wildcard", "event": 4}], or None if FPL does not answer.

    A problem here must not stop the team from loading, so None means "we don't know".
    """
    try:
        history = fpl_get(f"entry/{team_id}/history/")
        return [{"name": chip["name"], "event": chip["event"]} for chip in history["chips"]]
    except Exception:
        return None


def pick_rows(picks):
    return [
        {
            "player_id": pick["element"],
            "slot": pick["position"],
            "captain": pick["is_captain"],
            "vice": pick["is_vice_captain"],
        }
        for pick in picks["picks"]
    ]


def load_team(team_id):
    """Fetch a manager's squad and leagues. Public data, no login needed."""
    entry = fpl_get(f"entry/{team_id}/")
    gameweek = entry.get("current_event")
    picks = fpl_get(f"entry/{team_id}/event/{gameweek}/picks/")

    def league_rows(rows):
        return [
            {
                "id": row["id"],
                "name": row["name"],
                "type": row.get("league_type"),
                "rank": row.get("entry_rank"),
                "last_rank": row.get("entry_last_rank"),
            }
            for row in rows
        ]

    return {
        "team_id": team_id,
        "team_name": entry["name"],
        "manager": f'{entry["player_first_name"]} {entry["player_last_name"]}',
        "overall_rank": entry.get("summary_overall_rank"),
        "overall_points": entry.get("summary_overall_points"),
        "gameweek": gameweek,
        "picks": pick_rows(picks),
        "chips": load_chips(team_id),
        "leagues": {
            "classic": league_rows(entry["leagues"]["classic"]),
            "h2h": league_rows(entry["leagues"]["h2h"]),
        },
    }


def load_league(league_id):
    """The first 50 managers of a classic league (one page of FPL's table, so one request)."""
    league = fpl_get(f"leagues-classic/{league_id}/standings/")
    return {
        "league_id": league_id,
        "name": league["league"]["name"],
        "has_more": league["standings"]["has_next"],
        "managers": [
            {
                "team_id": row["entry"],
                "team_name": row["entry_name"],
                "manager": row["player_name"],
                "rank": row["rank"],
                "last_rank": row["last_rank"],
                "gameweek_points": row["event_total"],
                "total_points": row["total"],
            }
            for row in league["standings"]["results"]
        ],
    }


def load_rival(team_id):
    """Another manager's squad in the last gameweek that started (FPL hides newer picks until the deadline)."""
    entry = fpl_get(f"entry/{team_id}/")
    gameweek = entry.get("current_event")
    picks = fpl_get(f"entry/{team_id}/event/{gameweek}/picks/")
    return {
        "team_id": team_id,
        "team_name": entry["name"],
        "manager": f'{entry["player_first_name"]} {entry["player_last_name"]}',
        "overall_rank": entry.get("summary_overall_rank"),
        "gameweek": gameweek,
        "points": picks["entry_history"]["points"],
        "transfers_cost": picks["entry_history"]["event_transfers_cost"],
        "total_points": picks["entry_history"]["total_points"],
        "chip": picks["active_chip"],
        "picks": pick_rows(picks),
    }


# What FPL counts in a game, and who did it. FPL does not say in which minute.
GAME_EVENTS = (
    "goals_scored", "assists", "own_goals", "penalties_saved", "penalties_missed",
    "yellow_cards", "red_cards", "saves", "bonus", "bps",
)


def game_row(game):
    counts = {stat["identifier"]: stat for stat in game["stats"]}

    def who(name, side):
        rows = counts.get(name, {}).get(side, [])
        return [{"player_id": row["element"], "count": row["value"]} for row in rows]

    return {
        "id": game["id"],
        "kickoff": game["kickoff_time"],
        "started": bool(game["started"]),
        "finished": game["finished_provisional"],  # the game is over
        "confirmed": game["finished"],  # FPL has checked the points and added the bonus
        "minutes": game["minutes"],
        "home": {"team_id": game["team_h"], "score": game["team_h_score"]},
        "away": {"team_id": game["team_a"], "score": game["team_a_score"]},
        "events": {name: {"home": who(name, "h"), "away": who(name, "a")} for name in GAME_EVENTS},
    }


def player_rows(player):
    """One row for each game this player has played in: [{player_id, game_id, minutes, started, points}]."""
    rows = []
    for game in player["explain"]:
        minutes = sum(stat["value"] for stat in game["stats"] if stat["identifier"] == "minutes")
        if any(stat["value"] for stat in game["stats"]):
            points = sum(stat["points"] for stat in game["stats"])
            rows.append({
                "player_id": player["id"], "game_id": game["fixture"], "minutes": minutes, "points": points,
            })
    # FPL counts starts for the whole gameweek. With 2 games and 1 start we can't know which one: None.
    starts = player["stats"]["starts"]
    started = False if starts == 0 else True if starts >= len(rows) else None
    return [{**row, "started": started} for row in rows]


def load_live(gameweek):
    """All games of a gameweek with the score and who did what, and every player who has played so far."""
    live = fpl_get(f"event/{gameweek}/live/")
    games = fpl_get(f"fixtures/?event={gameweek}")
    return {
        "gameweek": gameweek,
        "games": [game_row(game) for game in games],
        "players": [row for player in live["elements"] for row in player_rows(player)],
    }


# The questions the page can ask: /api/<name>/<id>. Each one has a function and a name for the error message.
QUESTIONS = {
    "team": (load_team, "Team"),
    "league": (load_league, "League"),
    "rival": (load_rival, "Team"),
    "live": (load_live, "Gameweek"),
}


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(WEB_DIR), **kwargs)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def send_json(self, status, payload):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        match = re.fullmatch(r"/api/(team|league|rival|live)/(\d{1,9})", self.path.split("?")[0])
        if not match:
            return super().do_GET()
        load, label = QUESTIONS[match.group(1)]
        try:
            self.send_json(200, load(int(match.group(2))))
        except urllib.error.HTTPError as error:
            message = f"{label} not found" if error.code == 404 else f"FPL answered {error.code}"
            self.send_json(error.code if error.code in (404, 429) else 502, {"error": message})
        except Exception as error:  # network problems, unexpected data
            self.send_json(502, {"error": f"Could not reach FPL: {error}"})


if __name__ == "__main__":
    # --lan lets a phone on the same Wi-Fi open the site (use only on a network you trust)
    lan = "--lan" in sys.argv
    server = ThreadingHTTPServer(("0.0.0.0" if lan else "127.0.0.1", PORT), Handler)
    print(f"Serving {WEB_DIR} at http://localhost:{PORT}  (Ctrl+C to stop)")
    if lan:
        probe = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        try:
            probe.connect(("8.8.8.8", 80))  # no data is sent; this only finds your Wi-Fi address
            print(f"On your phone (same Wi-Fi) open: http://{probe.getsockname()[0]}:{PORT}")
        except OSError:
            print("Could not detect your Wi-Fi address. Find it in System Settings > Wi-Fi > Details.")
        finally:
            probe.close()
    server.serve_forever()
