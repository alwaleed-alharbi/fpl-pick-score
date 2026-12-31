"""Build web/data/ticker.json: how hard every team's next 8 gameweeks are.

Each game gets three difficulty levels from 1 (easy) to 5 (hard):
  * diff: FPL's own overall difficulty
  * att:  how hard it is to SCORE (does the opponent give away few chances?)
  * def:  how hard it is to keep a CLEAN SHEET (does the opponent create many chances?)

FPL's own attack and defence ratings are all 0 this season, so att and def come from
the expected goals (xG) team strengths that the xPts model already uses.
"""

import json
import sys
from bisect import bisect_right
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from scoring import xpts  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
OUT_PATH = ROOT / "web" / "data" / "ticker.json"

GAMEWEEKS = 8
# 1.0 = an average game. Below 0.75 is level 1, 0.75-0.9 is 2, 0.9-1.1 is 3, 1.1-1.3 is 4, then 5
LEVEL_LIMITS = [0.75, 0.90, 1.10, 1.30]


def level(ratio):
    """Turn a ratio (1.0 = average, higher = harder) into a level from 1 to 5."""
    return 1 + bisect_right(LEVEL_LIMITS, ratio)


def next_gameweeks(events, count=GAMEWEEKS):
    """The next `count` gameweeks, starting from the one you can still change your team for."""
    start = next((e["id"] for e in events if e["is_next"]), None)
    if start is None:  # the season is over
        return []
    return [e["id"] for e in events if start <= e["id"] < start + count]


def difficulty(opponent, home, avg_att, avg_def):
    """Attack and defence levels against `opponent` (its xG and xGC per game)."""
    my_boost, their_boost = (
        (xpts.HOME_ATTACK, xpts.AWAY_ATTACK) if home else (xpts.AWAY_ATTACK, xpts.HOME_ATTACK)
    )
    chances_for_me = opponent["defence"] / avg_def * my_boost
    chances_for_them = opponent["attack"] / avg_att * their_boost
    return level(1 / chances_for_me), level(chances_for_them)


def build_ticker(bootstrap, fixtures):
    """Every team's games in the next gameweeks. A double gameweek gives two games with the
    same gw, and a blank gameweek gives none."""
    gameweeks = next_gameweeks(bootstrap["events"])
    strengths, avg_att, avg_def = xpts.team_strengths(bootstrap, fixtures)
    games = {t["id"]: [] for t in bootstrap["teams"]}
    in_window = [f for f in fixtures if f["event"] in gameweeks]
    for f in sorted(in_window, key=lambda f: (f["event"], f["kickoff_time"] or "")):
        sides = [(f["team_h"], f["team_a"], True, f["team_h_difficulty"]),
                 (f["team_a"], f["team_h"], False, f["team_a_difficulty"])]
        for team, opponent, home, overall in sides:
            att, dfn = difficulty(strengths[opponent], home, avg_att, avg_def)
            games[team].append({"gw": f["event"], "opp": opponent, "home": home,
                                "diff": overall, "att": att, "def": dfn})
    return {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "gameweeks": gameweeks,
        "teams": [{"team_id": team, "fixtures": rows} for team, rows in games.items()],
    }


def main():
    result = build_ticker(xpts.latest_raw("bootstrap_static"), xpts.latest_raw("fixtures"))
    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUT_PATH.write_text(json.dumps(result), encoding="utf-8")
    games = sum(len(t["fixtures"]) for t in result["teams"]) // 2
    print(f"Wrote {OUT_PATH.relative_to(ROOT)}: {len(result['teams'])} teams, "
          f"{len(result['gameweeks'])} gameweeks, {games} games")


if __name__ == "__main__":
    main()
