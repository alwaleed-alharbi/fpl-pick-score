"""Local web server: serves the website in web/ and fetches an FPL team by ID.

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
        "picks": [
            {
                "player_id": pick["element"],
                "slot": pick["position"],
                "captain": pick["is_captain"],
                "vice": pick["is_vice_captain"],
            }
            for pick in picks["picks"]
        ],
        "chips": load_chips(team_id),
        "leagues": {
            "classic": league_rows(entry["leagues"]["classic"]),
            "h2h": league_rows(entry["leagues"]["h2h"]),
        },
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
        match = re.fullmatch(r"/api/team/(\d{1,9})", self.path.split("?")[0])
        if not match:
            return super().do_GET()
        try:
            self.send_json(200, load_team(int(match.group(1))))
        except urllib.error.HTTPError as error:
            message = "Team not found" if error.code == 404 else f"FPL answered {error.code}"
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
