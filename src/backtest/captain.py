"""Captain backtest, issue #76: would the xPts captain have beaten simple rules?

For every replayed gameweek (data/processed/backtest_predictions.csv, made by replay.py):
  1. build a captain pool: the top 15 players by points per game so far (450+ minutes before
     that gameweek), the "premium" players most managers think about captaining,
  2. let each rule pick ONE captain from that same pool,
  3. score the rule with the captain's real points (the captain bonus = his points once more).

Every rule except "hindsight" may only look at what was known before the gameweek
(predicted, ppg, form). Looking at "actual" would be data leakage; the tests check it.

Run with:  python src/backtest/captain.py   (after replay.py)
"""

import csv
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
IN_PATH = ROOT / "data" / "processed" / "backtest_predictions.csv"

POOL_SIZE = 15
MIN_MINUTES = 450  # about 5 full games before the gameweek

# rule name -> the column it ranks by (all known BEFORE the gameweek)
RULES = {"xpts": "predicted", "ppg": "ppg", "form": "form"}
NUMBER_COLUMNS = ["gw", "player_id", "minutes_before", "predicted", "ppg", "form", "actual", "actual_minutes"]


def load_rows(path=IN_PATH):
    """Read the replay CSV, turning the number columns into numbers."""
    with open(path, newline="", encoding="utf-8") as file:
        rows = list(csv.DictReader(file))
    for row in rows:
        for column in NUMBER_COLUMNS:
            row[column] = float(row[column])
        row["gw"] = int(row["gw"])
        row["player_id"] = int(row["player_id"])
    return rows


def captain_pool(rows, size=POOL_SIZE, min_minutes=MIN_MINUTES):
    """The shortlist for ONE gameweek: top `size` players by points per game, 450+ minutes.

    Ties are broken by player_id so the pool is always the same for the same data.
    (ppg in the CSV is per game times the games he plays that week, so a double gameweek
    player ranks higher, just as a real manager would look at him.)
    """
    regulars = [r for r in rows if r["minutes_before"] >= min_minutes]
    return sorted(regulars, key=lambda r: (-r["ppg"], r["player_id"]))[:size]


def pick_captain(pool, rule):
    """The player a rule would captain. rule = "xpts", "ppg", "form" or "hindsight".

    Only "hindsight" looks at the real points, as the impossible best case.
    On a tie the higher ppg wins, then the lower player_id, so a pick is never random.
    """
    if not pool:
        return None
    column = "actual" if rule == "hindsight" else RULES[rule]
    return max(pool, key=lambda r: (r[column], r["ppg"], -r["player_id"]))


def gameweek_result(pool):
    """Captain points for each rule in one gameweek, plus the pool average (a random captain)."""
    result = {rule: pick_captain(pool, rule)["actual"] for rule in [*RULES, "hindsight"]}
    result["average"] = sum(r["actual"] for r in pool) / len(pool)
    return result


def run_backtest(rows):
    """One result per gameweek, in order: {"gw": 6, "xpts": 12.0, "ppg": 2.0, ...}."""
    gameweeks = sorted({r["gw"] for r in rows})
    results = []
    for gw in gameweeks:
        pool = captain_pool([r for r in rows if r["gw"] == gw])
        if pool:
            results.append({"gw": gw, **gameweek_result(pool)})
    return results
