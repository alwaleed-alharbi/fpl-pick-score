"""Save the last 10 gameweeks of every player for his page on the website (issue #93).

One row per player and gameweek: what he really did, and the points we would have expected (xPts).
We did not save the xPts of old gameweeks, so the backtest works them out again. It uses only games
from before that gameweek (src/backtest/replay.py), so the comparison is fair. It does not know the
injury news of that time.

Run with:  python src/export/player_games.py   (after fetch_history.py)
"""

import json
import sys
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from backtest import replay  # noqa: E402
from scoring import xpts  # noqa: E402

OUT_PATH = Path(__file__).resolve().parents[2] / "web" / "data" / "games.json"
GAMEWEEKS = 10
# The order of the values in each row. games: [[opponent team id, 1 at home or 0 away], ...]
COLUMNS = ["gw", "games", "points", "xpts", "minutes", "goals", "assists", "clean_sheets", "bonus", "price", "owned"]


def finished_gameweeks(fixtures):
    """Gameweeks where every game is finished, oldest first. A postponed game has no gameweek in FPL."""
    by_gw = {}
    for game in fixtures:
        if game["event"]:
            by_gw.setdefault(game["event"], []).append(game["finished"])
    return sorted(gw for gw, done in by_gw.items() if all(done))


def player_row(gw, rows, expected, managers):
    """One gameweek of one player. rows: his games in it (two in a double gameweek)."""
    def add(name):
        return sum(r[name] for r in rows)
    first = rows[0]  # price and ownership are fixed at the deadline, so they are the same in every row
    owned = round(100 * first["selected"] / managers, 1) if managers else None
    return [gw, [[r["opponent_team"], int(r["was_home"])] for r in rows], add("total_points"), expected,
            add("minutes"), add("goals_scored"), add("assists"), add("clean_sheets"), add("bonus"),
            first["value"] / 10, owned]


def build(bootstrap, fixtures, history, odds_rows=None):
    """The content of web/data/games.json."""
    gameweeks = [gw for gw in finished_gameweeks(fixtures) if gw >= replay.FIRST_GW][-GAMEWEEKS:]
    managers = {event["id"]: event.get("ranked_count") for event in bootstrap["events"]}
    expected = {}
    for gw in gameweeks:
        for row in replay.predict_gameweek(bootstrap, fixtures, history, gw, odds_rows):
            expected[gw, row["player_id"]] = round(row["predicted"], 1)

    players = {}
    for element in bootstrap["elements"]:
        by_gw = {}
        for row in sorted(history.get(str(element["id"]), []), key=lambda r: r["kickoff_time"]):
            by_gw.setdefault(row["round"], []).append(row)
        rows = [player_row(gw, by_gw[gw], expected.get((gw, element["id"])), managers.get(gw))
                for gw in gameweeks if gw in by_gw]
        if rows:
            players[element["id"]] = rows
    return {"generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "columns": COLUMNS, "gameweeks": gameweeks, "players": players}


def main():
    try:
        odds_rows = xpts.latest_raw("odds_season")
    except FileNotFoundError:
        odds_rows = None
    result = build(xpts.latest_raw("bootstrap_static"), xpts.latest_raw("fixtures"), xpts.latest_raw("history"), odds_rows)
    OUT_PATH.write_text(json.dumps(result, separators=(",", ":")), encoding="utf-8")
    print(f"Wrote {OUT_PATH.name}: {len(result['players'])} players, gameweeks {result['gameweeks']}")


if __name__ == "__main__":
    main()
