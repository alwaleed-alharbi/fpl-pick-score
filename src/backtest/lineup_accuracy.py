"""How good are the predicted lineups? Predict every past game with only the games before it.

It compares our rule with the simplest guess: "the same 11 as in the last game".
FPL does not keep old injury news, so this test does not use it. With injury news
the real predictions may be a bit better than these numbers. One check on 20 lineups
(FPL data saved on 10 December 2026) gave 9.15 right with injury news and 9.00 without.

Run with:  python src/backtest/lineup_accuracy.py [first game to test, default 6]
"""

import json
import sys
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from lineups import predict_lineups as rule  # noqa: E402

RAW_DIR = Path(__file__).resolve().parents[2] / "data" / "raw"
POSITIONS = {1: "GKP", 2: "DEF", 3: "MID", 4: "FWD"}


def newest(name):
    return json.loads(sorted(RAW_DIR.glob(f"{name}_*.json"))[-1].read_text(encoding="utf-8"))


def backtest(teams, positions, first_game=6):
    """Returns (games, and per game how many starters are in: our 11, our 11 + 9 subs, the last 11),
    and {sure: [players, how many started]}. Form is not in this table, because it needs goals."""
    games = ours = squad = same = 0
    groups = defaultdict(lambda: [0, 0])
    for all_games in teams.values():
        oldest_first = all_games[::-1]
        for number in range(first_game - 1, len(oldest_first)):
            started = {p for p, (start, _) in oldest_first[number].items() if start}
            before = oldest_first[:number][::-1]
            scores = rule.start_scores(before)
            eleven = rule.pick_eleven(scores, positions)
            games += 1
            ours += len(started & set(eleven))
            same += len(started & {p for p, (start, _) in before[0].items() if start})
            subs = rule.pick_subs(scores, positions, eleven)
            squad += len(started & set(eleven + subs))
            labels = [(p, rule.how_sure(scores[p])) for p in eleven] + [(p, rule.sub_chance(scores[p], False)) for p in subs]
            for player, label in labels:
                groups[label][0] += 1
                groups[label][1] += player in started
    return games, ours / games, squad / games, same / games, dict(groups)


def main():
    first_game = int(sys.argv[1]) if len(sys.argv) > 1 else 6
    positions = {e["id"]: POSITIONS[e["element_type"]] for e in newest("bootstrap_static")["elements"]}
    teams = rule.games_by_team(newest("history"), newest("fixtures"))
    games, ours, squad, same, groups = backtest(teams, positions, first_game)
    print(f"{games} lineups, from game {first_game} of every club")
    print(f"  our rule:              {ours:.2f} of 11 right")
    print(f"  our 11 and 9 subs:     {squad:.2f} of 11 starters are in the list")
    print(f"  same 11 as last game:  {same:.2f} of 11 right")
    for label in [label for _, label in rule.SURE] + ["could", "bench"]:
        players, started = groups.get(label, (0, 0))
        if players:
            print(f"  {label:<9} {started / players:.0%} really started ({players} players)")


if __name__ == "__main__":
    main()
