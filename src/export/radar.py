"""The 8 corners of the Compare page radar chart (issue #63).

For each player: the real value of 8 stats ("raw") and a 0-100 score per stat ("score"),
where 100 = the best player of the same position on that stat. Only regulars (450+ minutes,
about 5 full games) can set the 100, so a player who scored once in 10 minutes cannot.
"""

RADAR_MIN_MINUTES = 450
RECENT_GAMES = 5
STATS = ["xpts", "goals", "chances", "bonus", "minutes", "form", "defence", "value"]


def per90(total, minutes):
    return total / minutes * 90 if minutes else 0.0


def radar_stats(element, rows, xp5, price):
    """The 8 raw numbers for one player.

    element: the player in FPL's bootstrap data; rows: his game-by-game history;
    xp5: xPts for the next 5 games; price: in £m.
    """
    last = sorted(rows, key=lambda r: r["round"])[-RECENT_GAMES:]
    return {
        "xpts": xp5,                                                        # next 5 games
        "goals": float(element.get("expected_goals_per_90") or 0),         # xG per 90
        "chances": float(element.get("expected_assists_per_90") or 0),     # xA per 90
        "bonus": per90(element.get("bonus", 0), element.get("minutes", 0)),
        "minutes": sum(r["minutes"] for r in last) / len(last) if last else 0.0,    # last 5 games
        "form": sum(r["total_points"] for r in last) / len(last) if last else 0.0,  # points, last 5
        "defence": float(element.get("defensive_contribution_per_90") or 0),
        "value": xp5 / price if price else 0.0,                            # xPts per £m
    }


def best_by_position(players):
    """{position: {stat: best value}}, counting only players with RADAR_MIN_MINUTES+."""
    best = {}
    for p in players:
        if p["minutes"] < RADAR_MIN_MINUTES:
            continue
        top = best.setdefault(p["position"], {s: 0.0 for s in STATS})
        for s in STATS:
            top[s] = max(top[s], p["radar_raw"][s])
    return best


def scale(value, best):
    """0-100 against the best; a non-regular above the best is capped at 100."""
    if best <= 0:
        return 0
    return max(0, min(100, round(100 * value / best)))


def add_radar(players, elements, history):
    """Give every player a "radar" field: [raw values, 0-100 scores], each in STATS order.

    Lists, not {"xpts": ...}, so the 8 names are written once (players.json "radar_stats")
    instead of 16 times for every one of ~700 players (about 120 KB less to download).

    players: the website players (need player_id, position, price, minutes, xp);
    elements: {player_id: FPL bootstrap element}; history: {player_id (str): game rows}.
    """
    for p in players:
        xp5 = sum(p.get("xp") or [])
        p["radar_raw"] = radar_stats(elements.get(p["player_id"], {}),
                                     history.get(str(p["player_id"]), []), xp5, p["price"])
    best = best_by_position(players)
    for p in players:
        raw = p.pop("radar_raw")
        top = best.get(p["position"], {})
        p["radar"] = [
            [round(raw[s], 2) for s in STATS],
            [scale(raw[s], top.get(s, 0)) for s in STATS],
        ]
    return players
