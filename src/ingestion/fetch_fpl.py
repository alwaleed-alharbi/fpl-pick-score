"""Download raw data from the official FPL API and save it to data/raw/."""

import json
from datetime import datetime
from pathlib import Path

import requests

BASE_URL = "https://fantasy.premierleague.com/api"
ENDPOINTS = {
    "bootstrap_static": "/bootstrap-static/",
    "fixtures": "/fixtures/",
}
# This file is in src/ingestion/, so go up 2 folders to reach the project root
RAW_DIR = Path(__file__).resolve().parents[2] / "data" / "raw"
HEADERS = {"User-Agent": "fpl-pick-score/0.1"}


def fetch(endpoint):
    """Download one API endpoint and return the JSON data."""
    url = BASE_URL + endpoint
    response = requests.get(url, headers=HEADERS, timeout=30)
    response.raise_for_status()  # stop with an error if the API says something went wrong
    return response.json()


def save(name, data):
    """Save data as a timestamped JSON file in data/raw/."""
    RAW_DIR.mkdir(parents=True, exist_ok=True)
    timestamp = datetime.now().strftime("%Y-%m-%d_%H%M")
    path = RAW_DIR / f"{name}_{timestamp}.json"
    path.write_text(json.dumps(data), encoding="utf-8")
    return path


def main():
    for name, endpoint in ENDPOINTS.items():
        try:
            data = fetch(endpoint)
        except requests.RequestException as error:
            print(f"Failed to download {name}: {error}")
            continue
        path = save(name, data)
        print(f"Saved {name} -> {path}")


if __name__ == "__main__":
    main()