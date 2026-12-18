"""Should xPts get a correction factor per position? Learn it on some weeks, test it on others.

Train/test split: the factors are learned on GW6-10 only ("train") and then checked on
GW11-15 ("test"), weeks they have never seen. If a correction only looks good on the
weeks it was learned from, it is "overfitting" and should not be used.

factor = real points / predicted points, per position, on the train weeks.
Run with:  python src/backtest/calibration.py   (after replay.py)
"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from backtest import metrics  # noqa: E402

TRAIN_GWS = range(6, 11)   # GW6-10
TEST_GWS = range(11, 16)   # GW11-15
POSITIONS = ("GKP", "DEF", "MID", "FWD")


def learn_factors(rows):
    """Real points divided by predicted points, for each position."""
    factors = {}
    for position in POSITIONS:
        group = [r for r in rows if r["position"] == position]
        factors[position] = sum(r["actual"] for r in group) / sum(r["predicted"] for r in group)
    return factors


def apply_factors(rows, factors):
    return [{**r, "predicted": r["predicted"] * factors[r["position"]]} for r in rows]


def scores(rows):
    correlation, hit_rate = metrics.ranking_scores(rows, "predicted")
    return {"error": metrics.mae(rows, "predicted"), "bias": metrics.bias(rows, "predicted"),
            "rank": correlation, "top10": hit_rate}


def main():
    regulars = [r for r in metrics.load() if metrics.is_regular(r)]
    train = [r for r in regulars if r["gw"] in TRAIN_GWS]
    test = [r for r in regulars if r["gw"] in TEST_GWS]

    factors = learn_factors(train)
    print("Factors learned on GW6-10:", {p: round(f, 3) for p, f in factors.items()})
    print("\nBias per position on the TEST weeks (GW11-15), without -> with the factor:")
    for position in POSITIONS:
        group = [r for r in test if r["position"] == position]
        before = metrics.bias(group, "predicted")
        after = metrics.bias(apply_factors(group, factors), "predicted")
        print(f"  {position}: {before:+.2f} -> {after:+.2f}")

    print("\nTEST weeks, all regulars:")
    for label, rows in (("without factors", test), ("with factors", apply_factors(test, factors))):
        s = scores(rows)
        print(f"  {label:16} error {s['error']:.3f}  bias {s['bias']:+.3f}  "
              f"rank {s['rank']:.3f}  top-10 hit {s['top10']:.0%}")


if __name__ == "__main__":
    main()
