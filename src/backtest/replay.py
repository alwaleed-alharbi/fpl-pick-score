"""Replay past gameweeks with the xPts model, using only what was known at the time.

For every past gameweek (GW) we pretend it is the day before that GW:
  1. add up each player's stats from the games BEFORE it (never the GW itself or later),
  2. run the normal xPts model on those totals,
  3. store the prediction next to the points the player really scored.

Using later games by mistake is called "data leakage" and would make the model look
better than it really is, so every step below only looks at rounds before the GW.

Run with:  python src/backtest/replay.py   (after fetch_history.py)
"""

import csv
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from backtest import baselines  # noqa: E402
from odds import odds_to_goals  # noqa: E402
from scoring import xpts  # noqa: E402  (the same model the website uses)

ROOT = Path(__file__).resolve().parents[2]
OUT_PATH = ROOT / "data" / "processed" / "backtest_predictions.csv"
FIRST_GW = 6  # from GW6 every regular has 450+ minutes, so the position averages exist

# The season totals the model reads, and the matching column in each game row.
SUMMED_STATS = [
    "minutes", "starts", "total_points", "goals_scored", "assists", "clean_sheets",
    "goals_conceded", "saves", "penalties_saved", "penalties_missed", "yellow_cards",
    "red_cards", "own_goals", "expected_goals", "expected_assists", "expected_goals_conceded",
    "bonus",
]


def team_of(row, fixtures_by_id):
    """Which team the player played for in this game (players can change club mid-season)."""
    fixture = fixtures_by_id[row["fixture"]]
    return fixture["team_h"] if row["was_home"] else fixture["team_a"]


def player_before(element, rows, gw):
    """The player as the model would have seen him before `gw`: totals of earlier rounds only."""
    earlier = [r for r in rows if r["round"] < gw]  # <-- the no-leakage rule
    totals = {stat: sum(float(r[stat]) for r in earlier) for stat in SUMMED_STATS}
    mins90 = totals["minutes"] / 90
    return {
        **element,
        **{stat: int(value) for stat, value in totals.items() if not stat.startswith("expected")},
        "expected_goals": totals["expected_goals"],
        "expected_assists": totals["expected_assists"],
        "expected_goals_conceded_per_90": totals["expected_goals_conceded"] / mins90 if mins90 else 0,
        "chance_of_playing_next_round": None,  # past injury news is not available
        "status": "a",
        **xpts.defensive_summary(rows, xpts.POSITIONS[element["element_type"]], before_round=gw),
    }


def gameweek_odds(odds_rows, bootstrap, fixtures, gw):
    """Odds goals for the matches of this gameweek only. These are the average odds that
    football-data collected BEFORE kickoff (not the closing odds, not the result)."""
    if not odds_rows:
        return None
    this_gw = {(f["team_h"], f["team_a"]) for f in fixtures if f["event"] == gw}
    goals = odds_to_goals.goals_by_match(odds_rows, bootstrap["teams"])
    return {match: g for match, g in goals.items() if match in this_gw}


def predict_gameweek(bootstrap, fixtures, history, gw, odds_rows=None, weeks=1):
    """Predict every player who was at a club in `gw`, and pair it with what really happened.

    weeks=5 predicts the sum of `gw` and the 4 gameweeks after it, still with only what was known before `gw`.
    The model looks at most 5 games ahead."""
    weeks_ahead = range(gw, gw + weeks)
    fixtures_by_id = {f["id"]: f for f in fixtures}
    # Games before the GW count as played; the GW itself and later are still to come.
    fixtures_then = [{**f, "finished": f["event"] is not None and f["event"] < gw} for f in fixtures]

    elements, actual = [], {}
    for element in bootstrap["elements"]:
        rows = history.get(str(element["id"]), [])
        this_gw = [r for r in rows if r["round"] == gw]
        if not this_gw:
            continue  # not at a Premier League club that week, or his team did not play
        player = player_before(element, rows, gw)
        player["team"] = team_of(this_gw[0], fixtures_by_id)
        elements.append(player)
        played = [r for r in rows if r["round"] in weeks_ahead]
        actual[element["id"]] = {
            "points": sum(r["total_points"] for r in played),
            "minutes": sum(r["minutes"] for r in played),
            # the two simple predictions, times the number of games he plays this GW
            "ppg": baselines.points_per_game(rows, gw) * len(played),
            "form": baselines.form(rows, gw) * len(played),
        }

    snapshot = {"teams": bootstrap["teams"], "elements": elements}
    teams, avg_att, avg_def = xpts.team_strengths(snapshot, fixtures_then)
    games = xpts.upcoming(fixtures_then)
    priors = xpts.position_priors(snapshot)
    odds = gameweek_odds(odds_rows, bootstrap, fixtures, gw)

    results = []
    for player in elements:
        team_games = games.get(player["team"], [])
        recent = xpts.recent_form(history.get(str(player["id"]), []), before_round=gw)  # earlier rounds only
        xp, _ = xpts.player_xpts(player, team_games, teams, avg_att, avg_def, priors, recent, odds)
        predicted = sum(p for p, (event, _opp, _home) in zip(xp, team_games) if event in weeks_ahead)
        results.append({
            "gw": gw,
            "player_id": player["id"],
            "name": player["web_name"],
            "position": xpts.POSITIONS[player["element_type"]],
            "minutes_before": player["minutes"],
            "predicted": round(predicted, 2),
            "ppg": round(actual[player["id"]]["ppg"], 2),
            "form": round(actual[player["id"]]["form"], 2),
            "actual": actual[player["id"]]["points"],
            "actual_minutes": actual[player["id"]]["minutes"],
        })
    return results


def main():
    bootstrap = xpts.latest_raw("bootstrap_static")
    fixtures = xpts.latest_raw("fixtures")
    history = xpts.latest_raw("history")
    try:
        odds_rows = xpts.latest_raw("odds_season")  # from src/odds/fetch_odds.py
    except FileNotFoundError:
        odds_rows = None
        print("No odds downloaded: the backtest uses team strength only")
    last_gw = max(f["event"] for f in fixtures if f["finished"])

    rows = []
    for gw in range(FIRST_GW, last_gw + 1):
        results = predict_gameweek(bootstrap, fixtures, history, gw, odds_rows)
        rows.extend(results)
        print(f"GW{gw}: {len(results)} players predicted")

    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    with OUT_PATH.open("w", newline="", encoding="utf-8") as file:
        writer = csv.DictWriter(file, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)
    print(f"Saved {len(rows)} predictions -> {OUT_PATH.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
