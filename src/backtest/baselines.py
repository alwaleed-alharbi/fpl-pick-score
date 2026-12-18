"""Two simple predictions to compare xPts with (the "baselines").

A model is only useful if it beats simple rules that anyone could use. We use the
two numbers FPL players look at most:
  * points per game: his average points in the games he played so far,
  * form: his average points over the last 4 gameweeks.
Both use only rounds before the gameweek being predicted, just like the replay.
"""

FORM_GAMEWEEKS = 4  # FPL's own "form" is roughly the last 30 days, about 4 gameweeks


def points_per_game(rows, gw):
    """Average points per game played before `gw` (games where he got at least one minute)."""
    played = [r for r in rows if r["round"] < gw and r["minutes"] > 0]
    return sum(r["total_points"] for r in played) / len(played) if played else 0.0


def form(rows, gw, gameweeks=FORM_GAMEWEEKS):
    """Average points per gameweek over the last few gameweeks before `gw` (0 if he did not play)."""
    recent = [r for r in rows if gw - gameweeks <= r["round"] < gw]
    return sum(r["total_points"] for r in recent) / gameweeks
