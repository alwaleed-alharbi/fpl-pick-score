"""Compare two backtest runs side by side: the model before a change and after it.

Usage:  python src/backtest/compare.py data/processed/backtest_predictions_before.csv
(the "after" file is the current data/processed/backtest_predictions.csv)

The check that counts is GW11-15: those weeks were not used to choose any setting.
"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from backtest import metrics  # noqa: E402

GROUPS = {
    "All regulars GW6-15": lambda r: True,
    "Test weeks GW11-15": lambda r: r["gw"] >= 11,
    "  GKP (test)": lambda r: r["gw"] >= 11 and r["position"] == "GKP",
    "  DEF (test)": lambda r: r["gw"] >= 11 and r["position"] == "DEF",
    "  MID (test)": lambda r: r["gw"] >= 11 and r["position"] == "MID",
    "  FWD (test)": lambda r: r["gw"] >= 11 and r["position"] == "FWD",
}


def numbers(rows, top_n):
    correlation, hit_rate = metrics.ranking_scores(rows, "predicted", top_n)
    return metrics.mae(rows, "predicted"), metrics.bias(rows, "predicted"), correlation, hit_rate


def main(before_path):
    runs = {"before": metrics.load(Path(before_path)), "after": metrics.load()}
    print(f"{'Group':22} {'Run':7} {'Error':>6} {'Bias':>6} {'Rank':>6} {'Top-N':>6}")
    for name, keep in GROUPS.items():
        small = "GKP" in name or "FWD" in name
        for label, rows in runs.items():
            group = [r for r in rows if metrics.is_regular(r) and keep(r)]
            error, bias, rank, hit = numbers(group, metrics.TOP_N_SMALL if small else metrics.TOP_N)
            print(f"{name if label == 'before' else '':22} {label:7} {error:6.2f} {bias:+6.2f} {rank:6.3f} {hit:6.0%}")


if __name__ == "__main__":
    main(sys.argv[1])
