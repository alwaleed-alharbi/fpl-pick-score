"""Draw the backtest result as a simple bar chart (an SVG image) for the README.

Reads data/processed/backtest_metrics.json (made by metrics.py) and writes
docs/backtest_accuracy.svg: the average error of each method, overall and by position.
SVG is just text, so no extra library is needed and GitHub shows it in the README.

Run with:  python src/backtest/chart.py
"""

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
IN_PATH = ROOT / "data" / "processed" / "backtest_metrics.json"
OUT_PATH = ROOT / "docs" / "backtest_accuracy.svg"
GROUPS = {"Regulars": "All regulars", "Regulars GKP": "GKP", "Regulars DEF": "DEF",
          "Regulars MID": "MID", "Regulars FWD": "FWD"}
# xPts in the app's dark green; the two simple rules in greys so xPts stands out
METHODS = {"xPts": "#0b3d2e", "Points per game": "#8f9c95", "Form": "#c9d1cc"}


def bar_chart(report):
    width, height, left, top, bottom = 720, 360, 56, 64, 300
    group_width = (width - left - 16) / len(GROUPS)
    bar = 30
    biggest = max(report[g][m]["mae"] for g in GROUPS for m in METHODS)
    scale = (bottom - top) / (biggest * 1.15)

    parts = [
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width} {height}" '
        f'font-family="Manrope, Helvetica, Arial, sans-serif" font-size="12">',
        f'<rect width="{width}" height="{height}" fill="#ffffff"/>',
        f'<text x="{left}" y="26" font-size="16" font-weight="700" fill="#0e1b15">'
        f'Average error per player per gameweek (lower is better)</text>',
        f'<text x="{left}" y="46" fill="#5b6a62">Regular players, GW6 to GW15 backtest</text>',
        f'<line x1="{left}" y1="{bottom}" x2="{width - 16}" y2="{bottom}" stroke="#e1e7e1"/>',
    ]
    for i, (key, label) in enumerate(GROUPS.items()):
        x0 = left + i * group_width + (group_width - bar * len(METHODS)) / 2
        for j, (method, colour) in enumerate(METHODS.items()):
            value = report[key][method]["mae"]
            x, h = x0 + j * bar, value * scale
            parts.append(f'<rect x="{x:.1f}" y="{bottom - h:.1f}" width="{bar - 4}" height="{h:.1f}" '
                         f'rx="3" fill="{colour}"/>')
            parts.append(f'<text x="{x + (bar - 4) / 2:.1f}" y="{bottom - h - 6:.1f}" text-anchor="middle" '
                         f'fill="#0e1b15">{value:.2f}</text>')
        parts.append(f'<text x="{left + i * group_width + group_width / 2:.1f}" y="{bottom + 20}" '
                     f'text-anchor="middle" font-weight="700" fill="#0e1b15">{label}</text>')
    for j, (method, colour) in enumerate(METHODS.items()):  # legend
        x = left + j * 150
        parts.append(f'<rect x="{x}" y="{height - 24}" width="12" height="12" rx="2" fill="{colour}"/>')
        parts.append(f'<text x="{x + 18}" y="{height - 14}" fill="#0e1b15">{method}</text>')
    parts.append("</svg>")
    return "\n".join(parts)


def main():
    report = json.loads(IN_PATH.read_text(encoding="utf-8"))
    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUT_PATH.write_text(bar_chart(report), encoding="utf-8")
    print(f"Saved -> {OUT_PATH.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
