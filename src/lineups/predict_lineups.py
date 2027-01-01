"""Predict who starts for every club in its next game (issue #89).

The idea is simple: who started the last 3 games will probably start again.
  1. Every player gets a score from 0 to 1 from the club's last 3 games. The newest game counts most.
  2. The score goes down when FPL says he is injured, suspended or doubtful.
  3. The best scores make the 11, with a formation that FPL's positions allow.
  4. The next 9 are the subs. Most starters we miss are in that list, so it matters too.

This is a guess, not news from the club. src/backtest/lineup_accuracy.py measures how often it is right.
"""

from collections import defaultdict

GAMES = 3  # how many of the club's last games to look at
OLDER = 0.6  # every game further back counts 0.6 times the one after it
MINUTES_SHARE = 0.3  # 70% of the score is "did he start?", 30% is "how long did he play?"
# FPL position: (fewest, most) players in the 11
LIMITS = {"GKP": (1, 1), "DEF": (3, 5), "MID": (2, 5), "FWD": (1, 3)}
# How sure we are, from the score. The backtest shows how often each group really starts.
SURE = [(0.9, "likely"), (0.6, "probably"), (0.0, "unsure")]
SUBS = 9  # a Premier League bench has 9 players
COULD_START = 0.3  # a sub with this score, or in form, starts clearly more often than the others
IN_FORM = 2  # this many goals and assists in his last 2 games


def games_by_team(history, fixtures):
    """{team_id: [{player_id: (started, minutes)}, ...]}, the newest game first.

    history: {player_id: his game rows} from FPL. fixtures: FPL's list of games.
    """
    fixtures = {f["id"]: f for f in fixtures}
    games = defaultdict(dict)
    for player_id, rows in history.items():
        for row in rows:
            fixture = fixtures[row["fixture"]]
            team_id = fixture["team_h"] if row["was_home"] else fixture["team_a"]
            games[(team_id, row["fixture"])][int(player_id)] = (row["starts"], row["minutes"])
    teams = defaultdict(list)
    for (team_id, fixture_id), players in games.items():
        if any(started for started, _ in players.values()):  # skip games that have not been played
            teams[team_id].append((fixtures[fixture_id]["kickoff_time"], players))
    return {team: [players for _, players in sorted(list_, key=lambda g: g[0], reverse=True)]
            for team, list_ in teams.items()}


def start_scores(games):
    """{player_id: score from 0 to 1} from a club's games, the newest first."""
    recent = games[:GAMES]
    weights = [OLDER ** i for i in range(len(recent))]
    scores = defaultdict(float)
    for weight, players in zip(weights, recent):
        for player_id, (started, minutes) in players.items():
            game = (1 - MINUTES_SHARE) * started + MINUTES_SHARE * min(minutes, 90) / 90
            scores[player_id] += weight / sum(weights) * game
    return dict(scores)


def pick_eleven(scores, positions):
    """The 11 best scores that make a possible team. positions: {player_id: "GKP", "DEF", ...}."""
    best = sorted((p for p in scores if p in positions and scores[p] > 0), key=lambda p: (-scores[p], p))
    eleven = []
    for position, (fewest, _) in LIMITS.items():
        eleven += [p for p in best if positions[p] == position][:fewest]
    for player in best:
        if len(eleven) == 11:
            break
        same = sum(positions[p] == positions[player] for p in eleven)
        if player not in eleven and same < LIMITS[positions[player]][1]:
            eleven.append(player)
    return sorted(eleven, key=lambda p: (list(LIMITS).index(positions[p]), -scores[p]))


def pick_subs(scores, positions, eleven):
    """The 9 best scores outside the 11. One of them is a goalkeeper when we know one."""
    others = sorted((p for p in scores if p in positions and p not in eleven), key=lambda p: (-scores[p], p))
    keeper = [p for p in others if positions[p] == "GKP"][:1]
    players = [p for p in others if positions[p] != "GKP" and scores[p] > 0][:SUBS - len(keeper)]
    return players + keeper


def is_in_form(last):
    """last: his last games, the newest first, as [{"goals", "assists", ...}]."""
    return sum(game["goals"] + game["assists"] for game in last[:2]) >= IN_FORM


def sub_chance(score, in_form):
    return "could" if score >= COULD_START or in_form else "bench"


def how_sure(score):
    return next(label for limit, label in SURE if score >= limit)


def predict(games, players):
    """The predicted squad of one club: {"eleven": [{player_id, score, sure}], "subs": [...]}.

    players: {player_id: {"position", "availability", "last"}} of the club today, so players who left are out.
    availability is FPL's chance of playing from 0 to 1. last: his last games, for the subs.
    """
    scores = {p: s * players[p]["availability"] for p, s in start_scores(games).items() if p in players}
    positions = {p: info["position"] for p, info in players.items()}
    eleven = pick_eleven(scores, positions)
    subs = []
    for p in pick_subs({p: s for p, s in scores.items() if players[p]["availability"] > 0}, positions, eleven):
        last = players[p].get("last", [])
        subs.append({"player_id": p, "score": round(scores[p], 2), "sure": sub_chance(scores[p], is_in_form(last)),
                     "in_form": is_in_form(last), "availability": players[p]["availability"], "last": last})
    return {"eleven": [{"player_id": p, "score": round(scores[p], 2), "sure": how_sure(scores[p])} for p in eleven],
            "subs": subs}
