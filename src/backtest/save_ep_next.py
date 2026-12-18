"""Keep a log of FPL's own prediction (ep_next) for every gameweek.

FPL only shows ep_next for the NEXT gameweek and never keeps old values, so we
cannot backtest it for past weeks. The daily refresh calls this to save today's
values; later the backtest can compare xPts with FPL's prediction week by week.
Each day overwrites the rows for the upcoming gameweek, so what stays is the last
prediction before the deadline.
"""

import csv
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
LOG_PATH = ROOT / "data" / "ep_next_log.csv"  # committed by the daily refresh


def next_gameweek(bootstrap):
    return next((e["id"] for e in bootstrap["events"] if e["is_next"]), None)


def record(bootstrap, path=LOG_PATH):
    """Replace the log's rows for the next gameweek with today's ep_next values."""
    gw = next_gameweek(bootstrap)
    if gw is None:
        return 0  # the season is over
    rows = []
    if path.exists():
        rows = [r for r in csv.DictReader(path.open(encoding="utf-8")) if int(r["gw"]) != gw]
    rows += [{"gw": gw, "player_id": p["id"], "ep_next": p["ep_next"]} for p in bootstrap["elements"]]
    rows.sort(key=lambda r: (int(r["gw"]), int(r["player_id"])))
    with path.open("w", newline="", encoding="utf-8") as file:
        writer = csv.DictWriter(file, fieldnames=["gw", "player_id", "ep_next"])
        writer.writeheader()
        writer.writerows(rows)
    return gw
