"""Download every player's game-by-game history from the official FPL API.

The backtest needs to know what each player did in every past gameweek
(minutes, points, xG, xA ...), so it can rebuild the model "as it was" before
each gameweek. The saved file goes to data/raw/ like the other raw data.

Run with:  python src/backtest/fetch_history.py
"""

import json
import time
from datetime import datetime
from pathlib import Path

import requests

BASE_URL = "https://fantasy.premierleague.com/api"
# This file is in src/backtest/, so go up 2 folders to reach the project root
RAW_DIR = Path(__file__).resolve().parents[2] / "data" / "raw"
HEADERS = {"User-Agent": "fpl-pick-score/0.1"}
PAUSE = 0.2  # seconds between requests, to be polite to the FPL servers


def fetch(path, tries=3):
    """Download one API page and return the JSON. Waits and tries again if FPL is busy."""
    for attempt in range(1, tries + 1):
        response = requests.get(BASE_URL + path, headers=HEADERS, timeout=30)
        if response.status_code == 429 and attempt < tries:  # 429 = "too many requests"
            time.sleep(5 * attempt)
            continue
        response.raise_for_status()  # stop with an error if the API says something went wrong
        return response.json()


def players_who_played(bootstrap):
    """Only players with at least one minute: the others have no history to learn from."""
    return [p["id"] for p in bootstrap["elements"] if p["minutes"] > 0]


def main():
    bootstrap = fetch("/bootstrap-static/")
    ids = players_who_played(bootstrap)
    print(f"Downloading history for {len(ids)} players (about {len(ids) * PAUSE / 60:.0f} min)...")

    history = {}
    for number, player_id in enumerate(ids, start=1):
        history[player_id] = fetch(f"/element-summary/{player_id}/")["history"]
        if number % 100 == 0:
            print(f"  {number}/{len(ids)}")
        time.sleep(PAUSE)

    RAW_DIR.mkdir(parents=True, exist_ok=True)
    timestamp = datetime.now().strftime("%Y-%m-%d_%H%M")
    path = RAW_DIR / f"history_{timestamp}.json"
    path.write_text(json.dumps(history), encoding="utf-8")
    games = sum(len(rows) for rows in history.values())
    print(f"Saved {games} player-games -> {path}")


if __name__ == "__main__":
    main()
