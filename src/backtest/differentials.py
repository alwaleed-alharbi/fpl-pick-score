"""Do the differentials of our rule (issue #91) really score more? A test on past gameweeks.

Before every old gameweek we pick like the website does: owned by under 10%, will probably start, most xPts
over the next 5 gameweeks. Then we count what the 10 picks really scored in those 5 gameweeks, and compare:
  ours      the 10 with the most xPts
  average   all the other players who pass the same rule (what a random pick gives)
  similar   for each of our picks, the 5 others in his position with the closest price (so money is not the reason)
  ppg, form the 10 with the best points per game so far, or the best last 4 gameweeks
  popular   the 10 players most managers own (not differentials, only to compare)

Only games before the gameweek are used, and ownership at its deadline. Old injury news is not available.

Run with:  python src/backtest/differentials.py   (after fetch_history.py)
"""

import sys
from pathlib import Path
from statistics import mean

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from backtest import replay  # noqa: E402
from lineups import predict_lineups as lineup_rule  # noqa: E402
from scoring import xpts  # noqa: E402

MAX_OWNED = 10  # the same numbers as in web/differentials.js
WILL_START = {"likely", "probably"}
WEEKS = 5
PICKS = 10
SIMILAR = 5


def at_deadline(history, managers, gw):
    """Two dicts by player_id: percent of managers who owned him at the deadline of gw, and his price."""
    owned, price = {}, {}
    for player_id, rows in history.items():
        row = next((r for r in rows if r["round"] == gw), None)
        if row:
            owned[int(player_id)] = 100 * row["selected"] / managers
            price[int(player_id)] = row["value"] / 10
    return owned, price


def probable_starters(bootstrap, fixtures, history, gw):
    """The players our lineup rule expects to start, from the games before gw."""
    positions = {e["id"]: xpts.POSITIONS[e["element_type"]] for e in bootstrap["elements"]}
    before = {player: [r for r in rows if r["round"] < gw] for player, rows in history.items()}
    starters = set()
    for games in lineup_rule.games_by_team(before, fixtures).values():
        scores = lineup_rule.start_scores(games)
        starters |= {p for p in lineup_rule.pick_eleven(scores, positions) if lineup_rule.how_sure(scores[p]) in WILL_START}
    return starters


def compare_groups(rows, owned, price, starters):
    """Average real points per player and gameweek of each group, and the ids of our picks."""
    def best(players, key):
        return sorted(players, key=key, reverse=True)[:PICKS]

    def points(players):
        return mean(r["actual"] for r in players) / WEEKS

    rows = [r for r in rows if r["player_id"] in owned]
    pool = [r for r in rows if owned[r["player_id"]] < MAX_OWNED and r["player_id"] in starters]
    ours = best(pool, lambda r: r["predicted"])
    chosen = {r["player_id"] for r in ours}
    others = [r for r in pool if r["player_id"] not in chosen]

    def similar(pick):
        same_position = [r for r in others if r["position"] == pick["position"]]
        return sorted(same_position, key=lambda r: abs(price[r["player_id"]] - price[pick["player_id"]]))[:SIMILAR]

    return {
        "ours": points(ours),
        "average": points(others),
        "similar": mean(points(similar(pick)) for pick in ours),
        "ppg": points(best(pool, lambda r: r["ppg"])),
        "form": points(best(pool, lambda r: r["form"])),
        "popular": points(best(rows, lambda r: owned[r["player_id"]])),
    }, chosen


def main():
    bootstrap, fixtures, history = (xpts.latest_raw(n) for n in ("bootstrap_static", "fixtures", "history"))
    try:
        odds_rows = xpts.latest_raw("odds_season")
    except FileNotFoundError:
        odds_rows = None
    managers = {e["id"]: e["ranked_count"] for e in bootstrap["events"]}
    last_gw = max(e["id"] for e in bootstrap["events"] if e["finished"])

    results, all_picks = {}, set()
    for gw in range(replay.FIRST_GW, last_gw - WEEKS + 2):
        rows = replay.predict_gameweek(bootstrap, fixtures, history, gw, odds_rows, weeks=WEEKS)
        owned, price = at_deadline(history, managers[gw], gw)
        results[gw], chosen = compare_groups(rows, owned, price, probable_starters(bootstrap, fixtures, history, gw))
        all_picks |= chosen

    names = ["ours", "average", "similar", "ppg", "form", "popular"]
    print("Real points per player and gameweek, over 5 gameweeks")
    print("from GW  " + "".join(f"{name:>9}" for name in names))
    for gw, groups in results.items():
        print(f"{gw:<9}" + "".join(f"{groups[name]:>9.2f}" for name in names))
    print("mean     " + "".join(f"{mean(g[name] for g in results.values()):>9.2f}" for name in names))
    for name in names[1:]:
        wins = sum(g["ours"] > g[name] for g in results.values())
        print(f"ours beats {name}: {wins} of {len(results)} times")
    print(f"Careful: the periods overlap, and the {PICKS * len(results)} picks are only {len(all_picks)} different players")


if __name__ == "__main__":
    main()
