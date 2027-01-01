"""Build web/data/lineups.json: the predicted 11 and the subs of every club for the next gameweek.

It runs every day with the data refresh. An old prediction is worse than none, so:
  * the file says which gameweek it is for, and the page must check that
  * without the club's newest game we stop with an error, and the old file stays as it was
"""

import json
import sys
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from lineups import predict_lineups as rule  # noqa: E402
from scoring import xpts  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
OUT_PATH = ROOT / "web" / "data" / "lineups.json"
POSITIONS = {1: "GKP", 2: "DEF", 3: "MID", 4: "FWD"}


def availability(element):
    """FPL's chance of playing from 0 to 1. No number means there is no news about him."""
    chance = element["chance_of_playing_next_round"]
    return 1.0 if chance is None else chance / 100


def last_games(rows):
    """A player's last games, the newest first: [{started, minutes, goals, assists}]."""
    newest = sorted(rows, key=lambda r: r["kickoff_time"], reverse=True)[:rule.GAMES]
    return [{"started": bool(r["starts"]), "minutes": r["minutes"], "goals": r["goals_scored"],
             "assists": r["assists"]} for r in newest]


def check_history_is_new(history, fixtures):
    """Stop when a finished game is missing from the history: then the last lineups are not in it."""
    known = {row["fixture"] for rows in history.values() for row in rows}
    missing = [f["id"] for f in fixtures if f["finished"] and f["id"] not in known]
    if missing:
        raise ValueError(f"The history is too old: {len(missing)} finished games are not in it")


def build_lineups(bootstrap, fixtures, history):
    upcoming = [e["id"] for e in bootstrap["events"] if e["is_next"]]
    if not upcoming:
        raise ValueError("There is no next gameweek")
    check_history_is_new(history, fixtures)
    games = rule.games_by_team(history, fixtures)
    teams = {}
    for team in bootstrap["teams"]:
        squad = {e["id"]: {"position": POSITIONS[e["element_type"]], "availability": availability(e),
                           "last": last_games(history.get(str(e["id"]), []))}
                 for e in bootstrap["elements"] if e["team"] == team["id"] and e["element_type"] in POSITIONS}
        predicted = rule.predict(games.get(team["id"], []), squad)
        if len(predicted["eleven"]) == 11:  # show nothing rather than half a team
            teams[team["id"]] = predicted
    return {"generated_at": datetime.now(timezone.utc).isoformat(), "gameweek": upcoming[0], "teams": teams}


def main():
    result = build_lineups(*(xpts.latest_raw(name) for name in ("bootstrap_static", "fixtures", "history")))
    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUT_PATH.write_text(json.dumps(result), encoding="utf-8")
    print(f"Wrote {OUT_PATH.relative_to(ROOT)}: GW{result['gameweek']}, {len(result['teams'])} predicted lineups")


if __name__ == "__main__":
    main()
