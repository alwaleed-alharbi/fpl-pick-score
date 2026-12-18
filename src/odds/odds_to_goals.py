"""Turn bookmaker odds into expected goals for each team in a match.

Step 1, remove the margin: odds of 1.95 mean a probability of 1 / 1.95 = 51%. Add up home,
draw and away and you get about 105%, not 100%: the extra 5% is the bookmaker's profit
(the "margin"). Dividing each probability by the total gives fair probabilities.

Step 2, find the goals: the model already treats goals as Poisson (random events with an
average). We look for the two averages (home goals, away goals) that give the same chances as
the odds: the over/under 2.5 odds fix the TOTAL goals, the home/away odds fix how that total
is SPLIT between the teams.
"""

import math

MAX_GOALS = 12  # enough: the chance of a team scoring more than 12 is practically zero


def fair_probabilities(*odds):
    """Bookmaker odds -> probabilities that add up to 1 (margin removed)."""
    raw = [1 / o for o in odds]
    total = sum(raw)
    return [p / total for p in raw]


def poisson(k, lam):
    """Chance of exactly k goals when the average is lam."""
    return math.exp(-lam) * lam ** k / math.factorial(k)


def match_chances(home_goals, away_goals):
    """(home win, draw, away win, over 2.5 goals) for two Poisson averages."""
    home = [poisson(k, home_goals) for k in range(MAX_GOALS)]
    away = [poisson(k, away_goals) for k in range(MAX_GOALS)]
    win = sum(home[i] * away[j] for i in range(MAX_GOALS) for j in range(i))
    lose = sum(home[i] * away[j] for j in range(MAX_GOALS) for i in range(j))
    total = home_goals + away_goals
    over = 1 - sum(poisson(k, total) for k in range(3))  # 3 or more goals
    return win, 1 - win - lose, lose, over


def solve(target, low, high, chance):
    """Find x between low and high where chance(x) = target, by halving the range 40 times.
    Works because each chance only goes up as x goes up."""
    for _ in range(40):
        middle = (low + high) / 2
        if chance(middle) < target:
            low = middle
        else:
            high = middle
    return (low + high) / 2


def expected_goals(home_odds, draw_odds, away_odds, over_odds, under_odds):
    """Bookmaker odds -> (expected home goals, expected away goals)."""
    p_home, _p_draw, p_away = fair_probabilities(home_odds, draw_odds, away_odds)
    p_over, _p_under = fair_probabilities(over_odds, under_odds)
    # 1) total goals: the average that gives the same chance of 3+ goals as the odds
    total = solve(p_over, 0.2, 8.0, lambda t: match_chances(t / 2, t / 2)[3])
    # 2) the split: the home share of that total that gives the same home-minus-away chance
    gap = p_home - p_away
    share = solve(gap, 0.02, 0.98, lambda s: (lambda c: c[0] - c[2])(match_chances(s * total, (1 - s) * total)))
    return share * total, (1 - share) * total


def from_row(row):
    """Expected goals from one football-data row, using the average pre-match odds.
    Returns None when a match has no odds (then xPts falls back to team strength)."""
    try:
        odds = [float(row[c]) for c in ("AvgH", "AvgD", "AvgA", "Avg>2.5", "Avg<2.5")]
    except (KeyError, ValueError):
        return None
    return expected_goals(*odds)


def goals_by_match(rows, fpl_teams):
    """{(home team id, away team id): (home goals, away goals)} for every match with odds.

    In one Premier League season each team hosts each other team once, so the pair of
    FPL team ids is enough to find a match. Names were translated to FPL names on download.
    """
    team_id = {t["name"]: t["id"] for t in fpl_teams}
    out = {}
    for row in rows:
        goals = from_row(row)
        home, away = team_id.get(row.get("HomeTeam")), team_id.get(row.get("AwayTeam"))
        if goals and home and away:
            out[(home, away)] = goals
    return out
