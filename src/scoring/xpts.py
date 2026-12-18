"""Expected points (xPts) model.

For every player and each of the next 5 games we estimate the FPL points they will
score. The idea: a swap is only good if the new player is expected to score MORE
points than the current one, whatever their price or total so far.

Ingredients (all from the official FPL data):
  * playing time: chance of playing, how often they start, minutes per start
  * attack: goals and assists per 90 (xG, xA), scaled by how weak the opponent defence is
  * defence: clean-sheet chance and goals-conceded penalty from team strength and the opponent
  * bonus: each player's own bonus rate (a BPS-based version was tested and dropped)
  * defensive contribution: how often he reaches 10 (DEF) or 12 (MID/FWD) defensive actions
  * minus points: cards, own goals and missed penalties (+ saved penalties for keepers)
  * small samples are pulled towards the position average (shrinkage) so a few good games
    cannot make a nobody look like a star.
This is a model, not a promise: it will be wrong sometimes, but every number is explainable.
"""

import json
import math
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from odds import odds_to_goals  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
RAW_DIR = ROOT / "data" / "raw"

HORIZON = 5                  # games ahead
HOME_ATTACK = 1.10           # home teams score a bit more, away teams a bit less
AWAY_ATTACK = 0.90
SHRINK = 5.0                 # strength of the pull towards the position average, in "90 minutes"
GOAL_PTS = {"GKP": 6, "DEF": 6, "MID": 5, "FWD": 4}
CS_PTS = {"GKP": 4, "DEF": 4, "MID": 1, "FWD": 0}
POSITIONS = {1: "GKP", 2: "DEF", 3: "MID", 4: "FWD"}
RECENT_GAMES = 5             # "recent form" = the player's last 5 team games
RECENT_WEIGHT = 0.7          # how much those count against the whole season (chosen on GW6-10 only)
# Defensive contribution: 2 points when a player reaches this many defensive actions in a game
# (DEF: clearances, blocks, interceptions, tackles; MID/FWD: the same plus recoveries)
DC_THRESHOLD = {"DEF": 10, "MID": 12, "FWD": 12}
DC_POINTS = 2
# Bookmaker odds (src/odds): how much the odds count against the team-strength model for a
# match's expected goals (chosen on GW6-10 only)
ODDS_WEIGHT = 0.75


def expected_floor_half(lam):
    """E[floor(G/2)] for goals conceded G ~ Poisson(lam): the 'every 2 goals = -1' rule."""
    return lam / 2 - (1 - math.exp(-2 * lam)) / 4


def expected_floor(lam, n):
    """E[floor(X/n)] for X ~ Poisson(lam): FPL gives 1 point per FULL n saves (n=3), so
    4 saves = 1 point, not 1.33. Sum of the chances of reaching n, 2n, 3n, ... events."""
    total, k = 0.0, n
    while k < lam + 10 * math.sqrt(lam + 1) + n:
        below = sum(math.exp(-lam) * lam ** i / math.factorial(i) for i in range(k))
        total += 1 - below  # chance of at least k events
        k += n
    return total


def shrink(total, mins90, prior, k=SHRINK):
    """Rate per 90 pulled towards the prior when the player has few minutes."""
    return (total + k * prior) / (mins90 + k)


def team_strengths(bootstrap, fixtures):
    """Per team: games played, attack (xG per game) and defence (xGC per game)."""
    played = {}
    for f in fixtures:
        if f.get("finished"):
            for side in ("team_h", "team_a"):
                played[f[side]] = played.get(f[side], 0) + 1
    teams = {t["id"]: {"games": max(played.get(t["id"], 0), 1), "xg": 0.0, "gk_min": 0, "xgc90": None}
             for t in bootstrap["teams"]}
    for p in bootstrap["elements"]:
        team = teams[p["team"]]
        team["xg"] += float(p["expected_goals"] or 0)
        if p["element_type"] == 1 and p["minutes"] > team["gk_min"]:  # the main goalkeeper
            team["gk_min"] = p["minutes"]
            team["xgc90"] = float(p["expected_goals_conceded_per_90"] or 0)
    attacks = [t["xg"] / t["games"] for t in teams.values()]
    defences = [t["xgc90"] for t in teams.values() if t["xgc90"]]
    avg_att = sum(attacks) / len(attacks) if attacks else 1.3
    avg_def = sum(defences) / len(defences) if defences else 1.3
    for t in teams.values():
        t["attack"] = max(t["xg"] / t["games"], 0.3 * avg_att)
        t["defence"] = t["xgc90"] or avg_def
    return teams, avg_att, avg_def


def upcoming(fixtures):
    """Next HORIZON unfinished games for each team: (event, opponent, is_home)."""
    games = {}
    for f in sorted((f for f in fixtures if not f.get("finished") and f.get("event")),
                    key=lambda f: (f["event"], f.get("kickoff_time") or "")):
        games.setdefault(f["team_h"], []).append((f["event"], f["team_a"], True))
        games.setdefault(f["team_a"], []).append((f["event"], f["team_h"], False))
    return {team: g[:HORIZON] for team, g in games.items()}


def match_goals(team, opp, home, teams, avg_att, avg_def):
    """Expected goals for and against for `team` against `opp` (a Poisson-style estimate)."""
    mine, theirs = teams[team], teams[opp]
    f_home, a_home = (HOME_ATTACK, AWAY_ATTACK) if home else (AWAY_ATTACK, HOME_ATTACK)
    goals_for = avg_att * (mine["attack"] / avg_att) * (theirs["defence"] / avg_def) * f_home
    goals_against = avg_att * (theirs["attack"] / avg_att) * (mine["defence"] / avg_def) * a_home
    return goals_for, goals_against


def position_priors(bootstrap):
    """Average per-90 rates by position, used as the shrinkage target."""
    sums = {}
    for p in bootstrap["elements"]:
        if p["minutes"] < 450:
            continue
        pos = POSITIONS[p["element_type"]]
        s = sums.setdefault(pos, {"m": 0.0, "xg": 0.0, "xa": 0.0, "minus": 0.0, "saves": 0.0,
                                  "bonus": 0.0, "dc_hits": 0, "dc_games": 0})
        m = p["minutes"] / 90
        s["m"] += m
        s["xg"] += float(p["expected_goals"] or 0)
        s["xa"] += float(p["expected_assists"] or 0)
        s["minus"] += minus_points(p)
        s["saves"] += p["saves"]
        s["bonus"] += p["bonus"]
        s["dc_hits"] += p.get("dc_hits", 0)
        s["dc_games"] += p.get("dc_games", 0)
    priors = {pos: {k: (v / s["m"] if k != "m" else v) for k, v in s.items()} for pos, s in sums.items()}
    for pos, s in sums.items():  # share of 60-minute games that reach the threshold
        priors[pos]["dc_rate"] = s["dc_hits"] / s["dc_games"] if s["dc_games"] else 0.0
    return priors


def minus_points(p):
    """Cards, own goals and penalties: yellow -1, red -3, own goal -2, missed penalty -2,
    and +5 for a saved penalty (goalkeepers). Mostly small minus numbers."""
    return (-p["yellow_cards"] - 3 * p["red_cards"] - 2 * p["own_goals"]
            - 2 * p["penalties_missed"] + 5 * p["penalties_saved"])


def defensive_summary(rows, position, before_round=None):
    """How often the player reached the defensive contribution threshold (earlier rounds only).

    dc_games = games where he played 60+ minutes, dc_hits = how many of those reached the
    threshold, dc_points = all defensive contribution points he has earned so far.
    """
    threshold = DC_THRESHOLD.get(position)
    earlier = [r for r in rows if before_round is None or r["round"] < before_round]
    if threshold is None:  # goalkeepers do not get these points
        return {"dc_points": 0, "dc_hits": 0, "dc_games": 0}
    hit = [r["minutes"] > 0 and r["defensive_contribution"] >= threshold for r in earlier]
    full = [r["minutes"] >= 60 for r in earlier]
    return {
        "dc_points": DC_POINTS * sum(hit),
        "dc_hits": sum(h and f for h, f in zip(hit, full)),
        "dc_games": sum(full),
    }


def recent_form(rows, before_round=None):
    """Playing time in the player's last few team games (only rounds before `before_round`).

    A regular who was benched in his last games is a rotation risk, even if he started
    most games before that. Returns None when there are no games yet.
    """
    earlier = [r for r in rows if before_round is None or r["round"] < before_round]
    last = sorted(earlier, key=lambda r: r["round"])[-RECENT_GAMES:]
    if not last:
        return None
    return {
        "minutes": sum(r["minutes"] for r in last) / len(last),        # average minutes
        "played": sum(r["minutes"] > 0 for r in last) / len(last),     # share of games he played
        "sixty": sum(r["minutes"] >= 60 for r in last) / len(last),    # share with 60+ minutes
    }


def player_xpts(p, games, teams, avg_att, avg_def, priors, recent=None, odds=None):
    """Return (xpts per upcoming game, clean-sheet chance per game) for one player."""
    pos = POSITIONS[p["element_type"]]
    prior = priors.get(pos, {"xg": 0.1, "xa": 0.1, "minus": -0.1, "saves": 0.0, "bonus": 0.2})
    mins90 = p["minutes"] / 90
    team = teams[p["team"]]
    start_rate = min((p["starts"] or 0) / team["games"], 1.0)
    per_start = p["minutes"] / max(p["starts"] or 0, 1) if p["starts"] else 20
    per_start = min(per_start, 90)
    chance = p["chance_of_playing_next_round"]
    availability = 1.0 if chance is None else chance / 100
    if p["status"] in ("u", "n"):
        availability = 0.0
    exp_min = min(90.0, start_rate * per_start + (1 - start_rate) * 15)
    p60 = start_rate * (1.0 if per_start >= 60 else 0.6)
    p_play = 1.0 if exp_min > 0 else 0.0
    if recent:  # blend the whole season with recent form
        w = RECENT_WEIGHT
        exp_min = w * recent["minutes"] + (1 - w) * exp_min
        p60 = w * recent["sixty"] + (1 - w) * p60
        p_play = w * recent["played"] + (1 - w) * p_play
    exp_min, p60, p_play = availability * exp_min, availability * p60, availability * p_play

    xg90 = shrink(float(p["expected_goals"] or 0), mins90, prior["xg"])
    xa90 = shrink(float(p["expected_assists"] or 0), mins90, prior["xa"])
    minus90 = shrink(minus_points(p), mins90, prior["minus"])
    saves90 = shrink(p["saves"], mins90, prior["saves"]) if pos == "GKP" else 0.0
    # Bonus: his own bonus per 90, pulled towards his position's average. (Predicting it from
    # BPS and the match looked better on GW6-10 but not on the unseen GW11-15, so it was dropped.)
    bonus90 = shrink(p["bonus"], mins90, prior["bonus"])
    # Defensive contribution: his hit rate in 60-minute games, pulled towards his position's rate
    dc_chance = 0.0
    if pos in DC_THRESHOLD and "dc_games" in p:
        dc_chance = (p["dc_hits"] + SHRINK * prior.get("dc_rate", 0)) / (p["dc_games"] + SHRINK)
    elif pos in DC_THRESHOLD:  # no history downloaded: estimate from his season average per 90
        rate = float(p.get("defensive_contribution_per_90") or 0)
        dc_chance = expected_floor(rate, DC_THRESHOLD[pos]) if rate else 0.0  # ~ chance of reaching it
    base_attack = max(team["attack"], 0.1)

    xps, cs_list = [], []
    for _event, opp, home in games:
        gf, ga = match_goals(p["team"], opp, home, teams, avg_att, avg_def)
        match = (p["team"], opp) if home else (opp, p["team"])  # (home id, away id)
        if odds and match in odds:  # the bookmakers' view of this match, mixed in
            home_goals, away_goals = odds[match]
            odds_for, odds_against = (home_goals, away_goals) if home else (away_goals, home_goals)
            gf = ODDS_WEIGHT * odds_for + (1 - ODDS_WEIGHT) * gf
            ga = ODDS_WEIGHT * odds_against + (1 - ODDS_WEIGHT) * ga
        att_mult = gf / base_attack
        cs = math.exp(-ga)
        frac = exp_min / 90
        points = (
            p_play + p60  # 1 point for playing, 1 more for 60+ minutes
            + xg90 * frac * att_mult * GOAL_PTS[pos]
            + xa90 * frac * att_mult * 3
            + cs * p60 * CS_PTS[pos]
            + (-expected_floor_half(ga) * p60 if pos in ("GKP", "DEF") else 0)
            + (expected_floor(saves90 * frac * (ga / max(team["defence"], 0.1)), 3) if pos == "GKP" else 0)
            + minus90 * frac
            # more bonus in games where he is likely to score (attackers) or keep a clean sheet (defence)
            + bonus90 * frac
            + DC_POINTS * dc_chance * p60
        )
        xps.append(round(max(points, 0.0), 2))
        cs_list.append(round(cs, 3) if pos != "FWD" else 0.0)
    return xps, cs_list


def build_xpts(bootstrap, fixtures, history=None, odds=None):
    """Return {player_id: {"xp": [...], "cs": [...]}} for every player.

    `history` (game-by-game rows per player, from src/backtest/fetch_history.py) adds
    recent form; without it the model uses the whole season only. `odds`
    ({(home id, away id): (home goals, away goals)}, from src/odds) adds the bookmakers' view.
    """
    teams, avg_att, avg_def = team_strengths(bootstrap, fixtures)
    games = upcoming(fixtures)
    elements = bootstrap["elements"]
    if history:  # add each player's defensive contribution record
        elements = [{**p, **defensive_summary(history.get(str(p["id"]), []), POSITIONS[p["element_type"]])}
                    for p in elements]
    priors = position_priors({**bootstrap, "elements": elements})
    out = {}
    for p in elements:
        recent = recent_form(history.get(str(p["id"]), [])) if history else None
        xp, cs = player_xpts(p, games.get(p["team"], []), teams, avg_att, avg_def, priors, recent, odds)
        out[p["id"]] = {"xp": xp, "cs": cs}
    return out


def latest_raw(prefix):
    files = sorted(RAW_DIR.glob(f"{prefix}_*.json"))
    if not files:
        raise FileNotFoundError(f"No {prefix} files in data/raw. Run fetch_fpl.py first.")
    return json.loads(files[-1].read_text(encoding="utf-8"))


def recent_odds(bootstrap, max_age_days=7):
    """Odds for the upcoming matches, if a fresh download exists (else None: team strength only).
    Old files are ignored so last season's odds can never be used for this season's games."""
    files = sorted(RAW_DIR.glob("odds_upcoming_*.json"))
    if not files or time.time() - files[-1].stat().st_mtime > max_age_days * 86400:
        return None
    rows = json.loads(files[-1].read_text(encoding="utf-8"))
    return odds_to_goals.goals_by_match(rows, bootstrap["teams"])


def load_and_build():
    try:
        history = latest_raw("history")
    except FileNotFoundError:
        history = None  # no history downloaded yet: season numbers only
    bootstrap = latest_raw("bootstrap_static")
    return build_xpts(bootstrap, latest_raw("fixtures"), history, recent_odds(bootstrap))
