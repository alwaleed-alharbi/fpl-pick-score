"""Score the backtest: how close were xPts and the two baselines to the real points?

Reads data/processed/backtest_predictions.csv (made by replay.py) and measures:
  * MAE (mean absolute error): on average, how many points off a prediction is. Lower is better.
  * bias: average prediction minus average real points. Above 0 means too optimistic.
  * rank correlation: do the players a method ranks highest really score the most?
    1 = perfect order, 0 = no better than random. This matters most for picking players.
  * top-N hit rate: of a method's N best picks each gameweek, how many were in the real top N
    (N = 10, or 3 for goalkeepers and forwards, who have only about 15 regulars a week).
We look at "regulars" (players who averaged 60+ minutes per gameweek BEFORE the gameweek)
because those are the players people actually choose between.

Run with:  python src/backtest/metrics.py
"""

import csv
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
IN_PATH = ROOT / "data" / "processed" / "backtest_predictions.csv"
OUT_PATH = ROOT / "data" / "processed" / "backtest_metrics.json"
METHODS = {"predicted": "xPts", "ppg": "Points per game", "form": "Form"}
REGULAR_MINUTES = 60  # average minutes per gameweek before the GW to count as a regular
TOP_N = 10
TOP_N_SMALL = 3  # for groups with few players a week, where a top 10 would be too easy


def mae(rows, method):
    return sum(abs(r[method] - r["actual"]) for r in rows) / len(rows)


def bias(rows, method):
    return sum(r[method] - r["actual"] for r in rows) / len(rows)


def ranks(values):
    """Turn numbers into positions (1 = smallest). Ties share the average position."""
    order = sorted(range(len(values)), key=lambda i: values[i])
    result = [0.0] * len(values)
    i = 0
    while i < len(order):
        j = i
        while j + 1 < len(order) and values[order[j + 1]] == values[order[i]]:
            j += 1
        for k in range(i, j + 1):
            result[order[k]] = (i + j) / 2 + 1
        i = j + 1
    return result


def rank_correlation(xs, ys):
    """Spearman correlation: the normal correlation, but calculated on the positions."""
    rx, ry = ranks(xs), ranks(ys)
    n = len(xs)
    mx, my = sum(rx) / n, sum(ry) / n
    cov = sum((a - mx) * (b - my) for a, b in zip(rx, ry))
    spread = (sum((a - mx) ** 2 for a in rx) * sum((b - my) ** 2 for b in ry)) ** 0.5
    return cov / spread if spread else 0.0


def by_gameweek(rows):
    weeks = {}
    for r in rows:
        weeks.setdefault(r["gw"], []).append(r)
    return weeks


def ranking_scores(rows, method, top_n=TOP_N):
    """Average, over the gameweeks, of the rank correlation and the top-N hit rate."""
    correlations, hits = [], []
    for week in by_gameweek(rows).values():
        correlations.append(rank_correlation([r[method] for r in week], [r["actual"] for r in week]))
        # ties at the cut-off are broken by player_id, so the result is always the same
        best = lambda key: {r["player_id"] for r in sorted(week, key=lambda r: (-r[key], r["player_id"]))[:top_n]}
        hits.append(len(best(method) & best("actual")) / top_n)
    return sum(correlations) / len(correlations), sum(hits) / len(hits)


def summarise(rows, top_n=TOP_N):
    """All the numbers for one group of rows, for every method."""
    result = {"top_n": top_n}
    for method, label in METHODS.items():
        correlation, hit_rate = ranking_scores(rows, method, top_n)
        result[label] = {
            "mae": round(mae(rows, method), 2),
            "bias": round(bias(rows, method), 2),
            "rank_correlation": round(correlation, 3),
            "top_hit_rate": round(hit_rate, 3),
        }
    return result


def load(path=IN_PATH):
    rows = list(csv.DictReader(path.open(encoding="utf-8")))
    for r in rows:
        for key in ("gw", "player_id", "minutes_before", "actual", "actual_minutes"):
            r[key] = int(r[key])
        for key in METHODS:
            r[key] = float(r[key])
    return rows


def is_regular(row):
    """Averaged 60+ minutes per gameweek before this one (known in advance, so no leakage)."""
    return row["minutes_before"] >= REGULAR_MINUTES * (row["gw"] - 1)


def main():
    rows = load()
    regulars = [r for r in rows if is_regular(r)]
    groups = {"All players": rows, "Regulars": regulars,
              # train/test split: settings were chosen on GW6-10, so GW11-15 is the fair check
              "Regulars GW6-10": [r for r in regulars if r["gw"] <= 10],
              "Regulars GW11-15": [r for r in regulars if r["gw"] >= 11]}
    for position in ("GKP", "DEF", "MID", "FWD"):
        groups[f"Regulars {position}"] = [r for r in regulars if r["position"] == position]

    report = {}
    for name, group in groups.items():
        small = name.endswith(("GKP", "FWD"))
        report[name] = {"rows": len(group), **summarise(group, TOP_N_SMALL if small else TOP_N)}
    print(f"{'Group':16} {'Method':16} {'MAE':>5} {'Bias':>6} {'Rank corr':>9} {'Top-N hit':>10}")
    for name, numbers in report.items():
        for label in METHODS.values():
            m = numbers[label]
            print(f"{name:16} {label:16} {m['mae']:5.2f} {m['bias']:+6.2f} "
                  f"{m['rank_correlation']:9.3f} {m['top_hit_rate']:6.0%} of {numbers['top_n']}")
        print()
    OUT_PATH.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(f"Saved -> {OUT_PATH.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
