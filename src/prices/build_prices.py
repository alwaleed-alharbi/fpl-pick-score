"""Build web/data/prices.json: who might rise or fall in price soon.

The official FPL price algorithm is secret. This is a PREDICTION from public data:
net transfers this gameweek (transfers in minus out) as a share of all managers.
Strong, one-sided transfer pressure usually comes before a price change, but it is
not a guarantee, so every item carries a label that says how strong the signal is.
"""

import json
import sys
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

ROOT = Path(__file__).resolve().parents[2]
RAW_DIR = ROOT / "data" / "raw"
OUT_PATH = ROOT / "web" / "data" / "prices.json"

# Net transfers as a % of ALL managers (pressure), and the label each level gets
LIKELY_PRESSURE = 0.40
WATCH_PRESSURE = 0.15
MIN_OWNERSHIP = 0.5  # ignore players owned by under 0.5% of managers (too noisy)
MAX_ITEMS = 40  # per direction


def classify(pressure):
    """Return (direction, label) for a pressure value, or (None, None) if too weak."""
    size = abs(pressure)
    if size < WATCH_PRESSURE:
        return None, None
    direction = "rise" if pressure > 0 else "fall"
    return direction, ("likely" if size >= LIKELY_PRESSURE else "unverified")


def build_prices(bootstrap):
    """Turn a bootstrap-static dict into the prices.json structure."""
    total = max(int(bootstrap.get("total_players") or 0), 1)
    items = []
    for p in bootstrap["elements"]:
        if p.get("status") == "u":  # left the club or unavailable for selection
            continue
        owned = float(p.get("selected_by_percent") or 0)
        if owned < MIN_OWNERSHIP:
            continue
        net = p["transfers_in_event"] - p["transfers_out_event"]
        pressure = net / total * 100
        direction, label = classify(pressure)
        if direction is None:
            continue
        items.append(
            {
                "player_id": p["id"],
                "direction": direction,
                "label": label,
                "pressure": round(pressure, 3),
                "net_transfers": net,
                "transfers_in": p["transfers_in_event"],
                "transfers_out": p["transfers_out_event"],
                "owned_pct": owned,
                "price": p["now_cost"] / 10,
                "changed_this_gw": p["cost_change_event"] / 10,
            }
        )
    rises = sorted((i for i in items if i["direction"] == "rise"), key=lambda i: -i["pressure"])
    falls = sorted((i for i in items if i["direction"] == "fall"), key=lambda i: i["pressure"])
    return {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "total_managers": total,
        "items": rises[:MAX_ITEMS] + falls[:MAX_ITEMS],
    }


def latest_bootstrap():
    files = sorted(RAW_DIR.glob("bootstrap_static_*.json"))
    if not files:
        raise FileNotFoundError("No bootstrap_static files in data/raw. Run fetch_fpl.py first.")
    return files[-1]


def main():
    path = latest_bootstrap()
    result = build_prices(json.loads(path.read_text(encoding="utf-8")))
    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUT_PATH.write_text(json.dumps(result), encoding="utf-8")
    rises = sum(1 for i in result["items"] if i["direction"] == "rise")
    print(f"Wrote {OUT_PATH.relative_to(ROOT)}: {rises} risers, "
          f"{len(result['items']) - rises} fallers")


if __name__ == "__main__":
    main()
