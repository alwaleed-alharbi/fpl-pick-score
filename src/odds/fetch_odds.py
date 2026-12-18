"""Download free Premier League betting odds from football-data.co.uk and save them to data/raw/.

Why odds? Bookmaker odds are the most accurate public prediction of a match: they already
include injuries, line-ups and form. We only use them as information for xPts, never to bet.
Data: football-data.co.uk (free CSV files), please credit them when you share results.

Two files:
  * this season's matches (results, xG and the odds published BEFORE kickoff)
  * upcoming fixtures with odds (updated by the site about twice a week)

Run with:  python src/odds/fetch_odds.py
"""

import csv
import io
import json
from datetime import date, datetime
from pathlib import Path

import requests

BASE_URL = "https://www.football-data.co.uk"
RAW_DIR = Path(__file__).resolve().parents[2] / "data" / "raw"
# A copy of the original CSV files is kept in Git, so anyone can check the source and
# re-run the backtest exactly, even if the website changes its files later.
SOURCE_DIR = Path(__file__).resolve().parents[2] / "data" / "odds"
HEADERS = {"User-Agent": "fpl-pick-score/0.1"}
LEAGUE = "E0"  # football-data's code for the Premier League

# football-data and FPL write 5 team names differently. Same team, different spelling:
# this "translation table" lets us join the two sources.
TEAM_NAMES = {
    "Coventry": "Coventry City",
    "Hull": "Hull City",
    "Ipswich": "Ipswich Town",
    "Man United": "Man Utd",
    "Tottenham": "Spurs",
}


def fpl_name(name):
    """The FPL spelling of a football-data team name (most names are already the same)."""
    return TEAM_NAMES.get(name, name)


def season_code(today=None):
    """'2627' for the 2026/27 season. A new season starts in July."""
    today = today or date.today()
    start = today.year if today.month >= 7 else today.year - 1
    return f"{start % 100:02d}{(start + 1) % 100:02d}"


def download_text(path):
    """Download one CSV file as text."""
    response = requests.get(BASE_URL + path, headers=HEADERS, timeout=30)
    response.raise_for_status()
    return response.content.decode("utf-8-sig")  # "-sig" drops an invisible marker at the start


def rows_of(text):
    """CSV text -> a list of dicts (one per match)."""
    return list(csv.DictReader(io.StringIO(text)))


def keep_source(name, text):
    """Save the CSV exactly as football-data published it, in the tracked data/odds/ folder."""
    SOURCE_DIR.mkdir(parents=True, exist_ok=True)
    path = SOURCE_DIR / name
    path.write_text(text, encoding="utf-8")
    return path


def league_only(text):
    """The upcoming-fixtures file has many leagues: keep the header and Premier League rows."""
    lines = text.splitlines(keepends=True)
    return lines[0] + "".join(line for line in lines[1:] if line.startswith(LEAGUE + ","))


def save(name, rows):
    RAW_DIR.mkdir(parents=True, exist_ok=True)
    timestamp = datetime.now().strftime("%Y-%m-%d_%H%M")
    path = RAW_DIR / f"{name}_{timestamp}.json"
    path.write_text(json.dumps(rows), encoding="utf-8")
    return path


def main():
    season_text = download_text(f"/mmz4281/{season_code()}/{LEAGUE}.csv")
    upcoming_text = league_only(download_text("/fixtures.csv"))
    print(f"Source copy -> {keep_source(f'premier_league_{season_code()}.csv', season_text)}")
    print(f"Source copy -> {keep_source('upcoming_fixtures.csv', upcoming_text)}")
    season = [r for r in rows_of(season_text) if r.get("HomeTeam")]
    upcoming = [r for r in rows_of(upcoming_text) if r.get("Div") == LEAGUE]
    for rows in (season, upcoming):
        for r in rows:  # translate the names once, here, so the rest of the code uses FPL names
            r["HomeTeam"], r["AwayTeam"] = fpl_name(r["HomeTeam"]), fpl_name(r["AwayTeam"])
    print(f"Saved {len(season)} played matches -> {save('odds_season', season)}")
    print(f"Saved {len(upcoming)} upcoming matches -> {save('odds_upcoming', upcoming)}")


if __name__ == "__main__":
    main()
