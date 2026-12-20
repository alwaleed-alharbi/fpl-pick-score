"""Draw the captain backtest (issue #76) as a line chart (an SVG image) for the README.

Reads data/processed/captain_backtest.json (made by captain.py) and writes
docs/captain_backtest.svg: captain points added up week by week, one line per rule.
SVG is just text, so no extra library is needed and GitHub shows it in the README.

Run with:  python src/backtest/captain_chart.py   (after captain.py)
"""

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
IN_PATH = ROOT / "data" / "processed" / "captain_backtest.json"
OUT_PATH = ROOT / "docs" / "captain_backtest.svg"

# rule -> (name on the chart, colour, dash). The 3 rules get checked colour-blind-safe colours;
# the 2 reference lines (random pick and the impossible best) are grey and dashed or dotted.
STYLES = {
    "hindsight": ("Perfect hindsight", "#5b6a62", "2 4"),
    "xpts": ("xPts (our model)", "#257de0", ""),
    "form": ("Form", "#f47230", ""),
    "average": ("Average pick", "#8f9c95", "7 5"),
    "ppg": ("Points per game", "#00b894", ""),
}
W, H = 720, 370
LEFT, RIGHT, TOP, BOTTOM = 56, 170, 70, 340  # plot area; room on the right for the line names


def cumulative(results, rule):
    """Running total of captain points for one rule: [6, 19, 27, ...]."""
    totals, running = [], 0.0
    for week in results:
        running += week[rule]
        totals.append(round(running, 1))
    return totals


def spread_labels(ys, gap=16):
    """Move line-end labels apart so they never overlap (keeps their order top to bottom)."""
    order = sorted(range(len(ys)), key=lambda i: ys[i])
    placed = list(ys)
    for before, i in zip(order, order[1:]):
        placed[i] = max(placed[i], placed[before] + gap)
    return placed


def chart_svg(results):
    gws = [week["gw"] for week in results]
    lines = {rule: cumulative(results, rule) for rule in STYLES}
    top = max(max(v) for v in lines.values())
    step = 20
    y_max = step * (int(top // step) + 1)

    def x(i):
        return LEFT + (W - LEFT - RIGHT) * i / (len(gws) - 1)

    def y(value):
        return BOTTOM - (BOTTOM - TOP) * value / y_max

    parts = [
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" '
        'font-family="Manrope, Helvetica, Arial, sans-serif" font-size="12" role="img" '
        'aria-label="Captain points added up from GW6 to GW15 for each captain rule">',
        f'<rect width="{W}" height="{H}" fill="#ffffff"/>',
        f'<text x="{LEFT}" y="26" font-size="16" font-weight="700" fill="#0e1b15">'
        'Captain points added up, week by week (higher is better)</text>',
        f'<text x="{LEFT}" y="46" fill="#5b6a62">Captain backtest GW{gws[0]} to GW{gws[-1]}: '
        'each rule picks from the same top 15 by points per game</text>',
    ]
    for value in range(0, y_max + 1, step):  # light grid with the numbers on the left
        parts.append(f'<line x1="{LEFT}" y1="{y(value):.1f}" x2="{W - RIGHT}" y2="{y(value):.1f}" '
                     f'stroke="{"#c9d1cc" if value == 0 else "#e1e7e1"}"/>')
        parts.append(f'<text x="{LEFT - 8}" y="{y(value) + 4:.1f}" text-anchor="end" fill="#5b6a62">{value}</text>')
    for i, gw in enumerate(gws):
        parts.append(f'<text x="{x(i):.1f}" y="{BOTTOM + 20}" text-anchor="middle" fill="#5b6a62">GW{gw}</text>')

    for rule, (_, color, dash) in STYLES.items():
        points = " ".join(f"{x(i):.1f},{y(v):.1f}" for i, v in enumerate(lines[rule]))
        width = 3 if rule == "xpts" else 2
        parts.append(f'<polyline points="{points}" fill="none" stroke="{color}" stroke-width="{width}" '
                     f'stroke-dasharray="{dash}" stroke-linejoin="round" stroke-linecap="round"/>')
        parts.append(f'<circle cx="{x(len(gws) - 1):.1f}" cy="{y(lines[rule][-1]):.1f}" r="4" '
                     f'fill="{color}" stroke="#ffffff" stroke-width="2"/>')

    # names and totals at the end of each line, in dark text (the coloured line next to it shows which)
    rules = list(STYLES)
    label_ys = spread_labels([y(lines[rule][-1]) for rule in rules])
    for rule, label_y in zip(rules, label_ys):
        name, color, dash = STYLES[rule]
        lx = W - RIGHT + 12
        parts.append(f'<line x1="{lx}" y1="{label_y:.1f}" x2="{lx + 16}" y2="{label_y:.1f}" stroke="{color}" '
                     f'stroke-width="3" stroke-dasharray="{dash}"/>')
        weight = "700" if rule == "xpts" else "400"
        parts.append(f'<text x="{lx + 22}" y="{label_y + 4:.1f}" font-weight="{weight}" fill="#0e1b15">'
                     f'{name} {lines[rule][-1]:g}</text>')
    parts.append("</svg>")
    return "\n".join(parts) + "\n"


def main():
    data = json.loads(IN_PATH.read_text(encoding="utf-8"))
    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUT_PATH.write_text(chart_svg(data["weeks"]), encoding="utf-8")
    print(f"Saved chart -> {OUT_PATH.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
