# Betting odds (source data)

These CSV files come from **[football-data.co.uk](https://www.football-data.co.uk/)**, a free source of
football results and betting odds. Thank you to football-data.co.uk for making them available.

| File | What it is |
|---|---|
| `premier_league_<season>.csv` | Every Premier League match played this season, exactly as published (e.g. `2627` = 2026/27) |
| `upcoming_fixtures.csv` | Upcoming matches with odds: the Premier League rows (`E0`) of their `fixtures.csv` |

The daily refresh downloads them again and commits the new versions, so Git history shows how they changed.

Columns xPts uses (football-data's notes explain all of them):

| Column | Meaning |
|---|---|
| `HomeTeam`, `AwayTeam` | Team names (5 are spelled differently from FPL, see `TEAM_NAMES` in `src/odds/fetch_odds.py`) |
| `AvgH`, `AvgD`, `AvgA` | Average odds for home win, draw, away win, collected **before kickoff** |
| `Avg>2.5`, `Avg<2.5` | Average odds for over / under 2.5 goals |

The odds are used **only as information** to predict goals for xPts. This project does not give betting
advice and does not link to betting sites.
