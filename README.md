# FPL Pick Score ⚽📊

A data-driven decision tool for **Fantasy Premier League** managers. It collects player stats, injury and suspension status, and fixture difficulty, then calculates a **position-aware Pick Score** to help with transfer and captaincy decisions.

**Live site:** <https://alwaleed-alharbi.github.io/fpl-pick-score/>

## Who it's for
FPL managers who want one clean dashboard to compare players, spot hidden value, and check injury or rotation risk, without scrolling social media on deadline day.

## How it works
1. **Ingest:** pull raw data from the official FPL API
2. **Transform:** clean it into SQL tables (DuckDB locally, Databricks later)
3. **Score:** calculate a Pick Score weighted differently for GKP, DEF, MID and FWD
4. **News:** collect press conferences, injury updates and leaks from open sources and label how reliable each one is
5. **Display:** a website with your team on a pitch, player cards, a Compare page, a Fixtures page, a Live page for the games, transfer planner, a 5-gameweek "Plan ahead" view, league tables with your rivals' teams, and a News page

## Project structure
| Folder | Purpose |
|---|---|
| `data/raw` | Raw API data, never edited (not tracked in Git) |
| `data/processed` | DuckDB database with cleaned tables (not tracked in Git) |
| `data/odds` | Betting odds CSV files from football-data.co.uk, kept in Git as the source of the odds |
| `src/ingestion` | Scripts that pull data from the FPL API |
| `src/transform` | Scripts that clean data and load SQL tables |
| `src/scoring` | Pick Score logic |
| `sql` | SQL queries |
| `tests` | Automated tests |
| `app` and `.streamlit` | First Streamlit data explorer |
| `src/export` | Writes the data the website reads (`web/data/players.json`), including the radar chart scores, and the last 10 gameweeks of every player (`web/data/games.json`) |
| `src/server` | Small local server for the website and the FPL team import (`--lan` opens it on your phone over Wi-Fi) |
| `src/prices` | Predicts price rises and falls from transfer trends (`web/data/prices.json`) |
| `src/ticker` | Rates how hard every team's next 8 gameweeks are (`web/data/ticker.json`) |
| `src/scoring/xpts.py` | Expected points (xPts) model that powers the transfer planner |
| `src/backtest` | Tests how accurate xPts is on past gameweeks, logs FPL's own prediction daily, and tests the differentials rule |
| `src/odds` | Downloads betting odds and turns them into expected goals per team |
| `src/news` | Collects news from open sources and labels its reliability (`web/data/news.json`) |
| `src/pipeline` | One command that runs the whole data pipeline |
| `worker` | Cloudflare Worker for importing a Team ID when the site is online |
| `.github/workflows` | Daily data refresh and website publishing |
| `web` | The website (HTML, CSS, JavaScript) |

## How to run
Requires Git and Python 3.

```bash
git clone https://github.com/alwaleed-alharbi/fpl-pick-score.git
cd fpl-pick-score
python -m venv .venv
source .venv/bin/activate        # Windows PowerShell: .venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
```

Then run the pipeline in order:

```bash
python src/ingestion/fetch_fpl.py          # download raw data from the FPL API
python src/transform/load_duckdb.py        # build the cleaned tables
python src/scoring/build_pick_scores.py    # build the pick_scores table
python src/export/export_web_data.py       # write the data file for the website
python src/export/player_games.py          # write the last 10 gameweeks of every player (after src/backtest/fetch_history.py)
python -m pytest -v                        # check the score rules
node --test tests/*.test.js                # check the website rules (Compare page, team rules, fixture ticker, Plan ahead, chips)
```

Or run all four steps at once:

```bash
python src/pipeline/run_pipeline.py
```

The News page data comes from `python src/news/collect_news.py` (it also runs as the last step of the pipeline).

The same script runs automatically every day at 03:00 UTC through GitHub Actions (`.github/workflows/daily-refresh.yml`) and commits the fresh `web/data/players.json`. The website shows a "Data last updated" time at the bottom.

Then start the website and open <http://localhost:8000>:

```bash
python src/server/serve.py
```

To import your own team, enter your FPL Team ID (the number after `entry/` in the address of your Points page on the FPL site). No password is ever needed.


## Tech stack 
Python · SQL · DuckDB · Databricks · Streamlit

## How the Pick Score works
Each player is ranked only against players in the **same position**, so a defender is never compared with a forward. Players with 450 minutes or fewer are not scored yet.

Each stat is turned into a percentile (0 = worst in the position, 1 = best):
- **Points per 90 minutes**
- **Attacking threat:** (xG + xA) per 90 minutes
- **Value:** points per £m
- **Form:** FPL's own recent-form figure
- **Fixtures:** how easy the team's next 5 games are
- **Creativity** per 90 minutes (stands in for chances created)
- **Defensive contribution** per 90 minutes (stands in for duels won)
- **Clean sheets** per 90 minutes

The percentiles are blended with weights that depend on the position:

| Position | Points/90 | xG+xA | Value | Form | Fixtures | Creativity | Defence | Clean sheets |
|---|---|---|---|---|---|---|---|---|
| GKP | 30% | 0% | 20% | 20% | 15% | 0% | 0% | 15% |
| DEF | 25% | 10% | 15% | 20% | 10% | 0% | 20% | 0% |
| MID | 20% | 25% | 10% | 20% | 10% | 15% | 0% | 0% |
| FWD | 20% | 30% | 5% | 20% | 10% | 15% | 0% | 0% |

The result, times 100, is the raw score. It is then multiplied by the player's **availability** (`chance_next_round / 100`, with no flag counting as 100%), so an injured player scores 0 and a 50% doubt halves the score.

The weights are a reasoned first estimate. The SQL is in `sql/pick_score_v2.sql`.


## How the transfer planner predicts points (xPts)

Pick Score tells you how good a player is compared with others in his position, partly relative to his price. That is not the same as how many points he will score next. The planner therefore uses a separate **expected points (xPts)** model (`src/scoring/xpts.py`) with official FPL data:

- **Playing time:** chance of playing, how often he starts, minutes per start.
- **Attack:** goals and assists per 90 (xG, xA), scaled by how weak the opponent defence is and by home or away.
- **Defence:** clean-sheet chance and goals-conceded penalty, from both teams' strength in each game.
- **Extras:** bonus and defensive-contribution points, learned from what each player really scores.
- **Small samples:** players with few minutes are pulled towards the position average, so a lucky few games cannot make someone look like a star. Players with under 270 minutes are not suggested.

Swaps are ranked by total xPts over the next 1, 3 or 5 games, with a short reason for each. Price and past points are not counted. It is a model, so it can be wrong, so we measure how wrong (below).

## Model accuracy (backtest)

To check xPts honestly, we replayed GW6 to GW15. For each gameweek the model was rebuilt using **only the games before it** (no data leakage, checked by tests), then its prediction was compared with the points each player really scored. It was compared with two simple rules: **points per game** so far and **form** (average of the last 4 gameweeks).

![Average error by position](docs/backtest_accuracy.svg)

Results for regular players (60+ minutes per gameweek before the gameweek), 1,617 predictions:

| Method | Rank correlation | Top-10 picks in real top 10 | Average error (points) | Bias |
|---|---|---|---|---|
| **xPts** | **0.23** | **15%** | **2.52** | +0.25 |
| Points per game | 0.15 | 10% | 2.69 | +0.54 |
| Form | 0.18 | 11% | 2.65 | +0.31 |
| Everyone gets 2 points | 0 (cannot rank) | – | 2.26 | –1.25 |

**Read the ranking first.** The app uses xPts to put the best players on top, so the rank correlation
(does the order match the real order?) matters most. The average error is misleading here: most weeks a
regular scores 1 or 2 points and sometimes 10+, so "everyone gets 2" has the smallest error while being
useless (it cannot tell a star from a bench player). Bias says whether predictions are too high on average.

Over **5 gameweeks** (how the transfer planner is used), xPts is much more reliable: on GW11-15, for the
141 players who were regulars all 5 weeks, the rank correlation is **0.44** (0.21 for one gameweek) and the
error is **1.18 points per game** (2.51 for one gameweek). Luck evens out over several games.

What it means:
- xPts ranks players better than the simple rules and finds more of the real top scorers. By position it has the smallest error everywhere.
- One single gameweek is hard for every method: one goal changes everything. Use xPts most for plans over several games.
- Past injury news is not available, so the backtest model did not know who was injured. The real app does.

### Improving the model (issue #57)

The first backtest showed xPts was too optimistic (+0.34 points), most for midfielders (+0.52) and defenders (+0.40). Looking closer, the extra points came almost only from **regular players who then did not play** (injury, rotation): for players who did play, the model was right on average. So the fix was to predict **playing time** better, not to cut everyone's points.

Two changes were tested. Settings were chosen on **GW6-10 only** and checked on **GW11-15**, weeks they were never tuned on (a train/test split, to avoid overfitting):

1. **Recent form (kept):** playing time now mixes the whole season (30%) with the **last 5 games** (70%): average minutes, how often he played and how often he played 60+ minutes. Appearance points now use the real chance of playing and of reaching 60 minutes.
2. **A correction factor per position (rejected):** learned on GW6-10, it lowered the error on GW11-15 a little but overcorrected midfielders (+0.16 to -0.35) and cut the top-10 hit rate from 14% to 8%. Worse picks, so it is not used. See `src/backtest/calibration.py`.

Before and after recent form, on the test weeks GW11-15 (regular players):

| | Average error | Bias | Rank correlation | Top-10 hit rate |
|---|---|---|---|---|
| Before | 2.58 | +0.37 | 0.13 | 14% |
| **After** | **2.50** | **+0.17** | **0.18** | 14% |

Midfielders improved the most (bias +0.38 to +0.16, rank correlation 0.07 to 0.18). Not everything improved: the top-10 hit rate stayed the same, goalkeepers did not change (they almost always play), and the simple form rule still ranks slightly better on these 5 weeks (0.21). The model stays a little optimistic, mostly because the backtest has no injury news.

### Every scoring rule on its own (issue #59)

Rebuilding every player's score in every game from the per-game stats matches FPL's totals exactly (4,626 player-games), so each rule can be predicted on its own. Before, bonus, defensive contribution and cards were mixed into one "extra" number. Now xPts has a separate part for each:

| Part | How it is predicted | Verdict on the test weeks GW11-15 |
|---|---|---|
| Bonus from BPS, scaled by the match | His BPS against his position's average | **Dropped**: better on GW6-10, slightly worse on GW11-15. Bonus now uses his own bonus rate |
| Defensive contribution (10 actions DEF, 12 MID/FWD = 2 pts) | His hit rate in 60-minute games, pulled to his position's rate | **Kept**: same accuracy, but explainable |
| Minus points (cards, own goals, missed penalties) and exact saves (1 point per full 3) | His own rates, and Poisson maths for the saves | **Kept**: fixes the goalkeepers and improves the ranking |

Old model (#57) against the new one, on the test weeks GW11-15 (regular players):

| | Average error | Bias | Rank correlation | Top-10 hit rate | Goalkeeper bias |
|---|---|---|---|---|---|
| Before (#57) | 2.50 | +0.17 | 0.18 | 14% | -0.41 |
| **After (#59)** | 2.52 | +0.23 | **0.20** | 12% | **-0.10** |

What it means:
- **Goalkeepers are fixed.** The old model gave 1.33 points for 4 saves instead of 1, and a rough formula then took too much away. The top-3 goalkeeper hit rate went from 20% to 33%.
- **The ranking is better** (0.18 to 0.20), and the top picks by position improved for goalkeepers, defenders and midfielders.
- **The error and bias are slightly worse.** The old "extra" number was negative for every position: a hidden blanket correction that pulled every prediction down. Removing it shows the model's real optimism, which comes from regulars who suddenly miss a game (the backtest has no injury news). A blanket correction like that was already tested and rejected in #57, because it made the picks worse.
- The overall top-10 hit rate fell from 14% to 12%: that is one player out of 50 picks, within the noise.
- Separating a number into parts does not make a model more accurate by itself: it needs new information. Here the gain came from fixing the rules, not from the split.

### Bookmaker odds (issue #61)

Bookmaker odds are the most accurate public prediction of a match. From the free odds of
[football-data.co.uk](https://www.football-data.co.uk/) (see `data/odds`), xPts now works out the goals each
team is expected to score in a match:

1. **Remove the margin**: home, draw and away odds add up to about 105% chance, not 100%. The extra is the
   bookmaker's profit, so each chance is divided by the total.
2. **Find the goals**: the over/under 2.5 goals odds give the total goals, the home/away odds split it
   between the teams (Poisson maths, `src/odds/odds_to_goals.py`). Example: Brentford v Newcastle,
   odds 1.95 / 3.76 / 3.56 and 1.58 for over 2.5, gives 1.79 - 1.28 goals.
3. **Mix them in**: a match's expected goals are 75% odds and 25% the team-strength model (75% was chosen on
   GW6-10 only). They feed clean sheets, goals conceded and attacking points. A match without odds uses the
   team-strength model as before.

The backtest only uses the odds collected **before kickoff** for each gameweek's own matches (not closing
odds, not results). Result on the test weeks GW11-15 (regular players):

| | Rank correlation | Top-10 hit rate | Average error | Bias | 5-gameweek rank |
|---|---|---|---|---|---|
| Before (#59) | 0.201 | 12% | 2.52 | +0.23 | 0.453 |
| **With odds** | **0.211** | 12% | **2.51** | **+0.22** | 0.441 |

A small gain for one gameweek: every number is the same or better, most for forwards (rank 0.36 to 0.41).
Over 5 gameweeks the ranking is slightly lower (0.44 vs 0.45, within the noise for 141 players). In the app
the odds only exist for the next gameweek's matches, so the one-gameweek test is the one that counts; they
were kept. Odds are used only as information, never for betting.

FPL does not keep its own past predictions (`ep_next`), so the daily refresh now saves them to `data/ep_next_log.csv`, to compare with xPts in future weeks.

To run it yourself (the download takes a few minutes):

```bash
python src/backtest/fetch_history.py   # game-by-game history from the FPL API
python src/backtest/replay.py          # predictions for past gameweeks
python src/backtest/metrics.py         # the accuracy table
python src/backtest/chart.py           # the chart above
python src/backtest/calibration.py     # the per-position factor test (train/test split)
python src/odds/fetch_odds.py          # bookmaker odds (optional, used by replay.py if present)
python src/backtest/compare.py data/processed/backtest_predictions_before.csv   # before vs after a change
```

To compare a change, copy `backtest_predictions.csv` to `backtest_predictions_before.csv` before you change the model, then re-run `replay.py`.

### Captain backtest (issue #76)

**Question:** if you had always captained the player with the highest xPts, would you have scored more captain
points than with the simple rules most managers use?

**Method.** For every replayed gameweek (GW6 to GW15) we take a fair shortlist: the **top 15 players by points
per game so far** (450+ minutes before that gameweek). Each rule picks one captain from that same shortlist, using
only what was known before the gameweek, and scores the captain's real points (the captain bonus = his points once more).

![Captain points added up, week by week](docs/captain_backtest.svg)

| Rule | Captain points | Per GW | Picked the best | Lost vs perfect |
|---|---|---|---|---|
| **xPts (our model)** | **55** | **5.5** | 2 of 10 | 44 |
| Form (last 4 GWs) | 39 | 3.9 | 2 of 10 | 60 |
| Average pick (a random captain from the shortlist) | 35.5 | 3.6 | 0 of 10 | 63.5 |
| Points per game | 15 | 1.5 | 1 of 10 | 84 |
| Perfect hindsight (impossible, the ceiling) | 99 | 9.9 | 10 of 10 | 0 |

**Result in plain words:** captaining by xPts gave the most captain points: 16 more than form, about 20 more than
a random pick from the shortlist and 40 more than points per game. Even so it missed 44 points against perfect
hindsight; nobody picks the best captain every week.

**Why points per game did worse than random:** João Pedro had the best points per game (7.83) but was injured
after GW9. Points per game only counts games he played, so it stayed at 7.83 and the rule captained him for six
weeks in a row for 0 points (the flat green line). xPts includes the chance of playing, so it dropped him at once.

**Limits, read before trusting it:**
- **Small sample.** 10 gameweeks only; Haaland's 13 in GW7 alone is a quarter of the xPts total. Another season could change the order.
- **No injury news in the data.** A real manager would not captain an injured player, so the points per game rule looks worse here than it would in real life.
- **The shortlist is a choice.** A different pool (say the 10 most owned players) could give different numbers.

Run it yourself (after `replay.py`):

```bash
python src/backtest/captain.py         # picks per gameweek + the table, saved to data/processed/captain_backtest.json
python src/backtest/captain_chart.py   # the chart above, saved to docs/captain_backtest.svg
```

The rules are in `src/backtest/captain.py`, tested in `tests/test_captain_backtest.py` (including a check that the
real points can never change the xPts, points per game or form pick).

## Team rules (issue #68)

Like the real game, a squad can have **at most 3 players from the same club**. In the player picker, players from
a club you already have 3 of are faded, cannot be picked and say "3 from Arsenal already". Replacing a player with
another from the same club is still allowed, because the one leaving does not count. "Better options" and the
transfer planner never suggest a 4th player from one club. The rule lives in one place, `web/rules.js`
(`MAX_PER_CLUB`), and is tested in `tests/rules.test.js`.

### Substitutes (issue #70)

You can swap a substitute with a starter, like the real game. Tap a player, then **"Bring into the starting 11"**
(for a sub) or **"Swap with a substitute"** (for a starter). The players he can swap with get a green ring, the
others fade, and tapping a faded one says why (for example "You need at least 3 defenders"). Cancel, Esc or tapping
the same player again ends swap mode.

- **The FPL rules:** 1 goalkeeper, 3-5 defenders, 2-5 midfielders and 1-3 forwards. A goalkeeper only swaps with a goalkeeper.
- **The formation follows the swap:** a midfielder on for a defender turns 4-4-2 into 3-5-2.
- **Captain:** if the captain goes to the bench, the vice-captain takes the armband.
- **The formation menu** only offers shapes that show every starter, so it can never hide a player.
  With a full starting 11 that is one shape: change it with swaps.

The rules are `substitute()` and `fittingFormations()` in `web/rules.js`, tested in `tests/rules.test.js`.

## How the Compare page works

Open **Compare** in the menu, choose a position (GKP, DEF, MID or FWD) and search for 2 or 3 players by name or
team. Only players of the same position can be compared, so switching position clears the picks. The table shows
team, price, the next 5 fixtures, xPts for the next 5 games, Pick Score, points per game, minutes and last gameweek
points side by side. The best value in each row is **bold**: more is better, except price and fixture difficulty
where less is better. Ties are all bold, and when everyone is equal nothing is bold. The rule lives in
`web/compare.js` and is tested in `tests/compare.test.js` (`node --test tests/*.test.js`, no installs needed).

**Radar chart (issue #63).** Under the search, a radar ("diamond") chart draws each player as a coloured layer
on the same 8 corners, so you can see at a glance where each one is stronger:

| Corner | What it measures |
|---|---|
| xPts | expected points in the next 5 games (the transfer planner's model) |
| Goals | expected goals (xG) per 90 minutes |
| Chances | expected assists (xA) per 90 minutes |
| Bonus | bonus points per 90 minutes |
| Minutes | average minutes in the last 5 games |
| Form | average points in the last 5 games |
| Defence | defensive contributions (tackles, blocks, interceptions, recoveries) per 90 minutes |
| Value | xPts for the next 5 games per £1m of price |

Each corner is a 0-100 score: **100 = the best player of the same position** on that stat. Only players with
450+ minutes (about 5 full games) can set the 100, so a lucky cameo cannot; anyone above it is capped at 100.
The scores are worked out in Python (`src/export/radar.py`, tested in `tests/test_radar.py`) and saved in
`players.json` as two short lists per player, with the 8 names written once (`radar_stats`) to keep the file small.
Each player also has their own line style (solid, dashed, dotted), so the layers can be told apart without colour.
Tap a player to hide or show their layer; the table under the chart shows the real numbers, best in bold.
Keepers have almost nothing on Goals, Chances and Defence; different corners per position can come later.

**Captain mode (issue #72).** The fifth button, **Captain**, compares 2 or 3 players from **any position**
(for example Haaland vs a midfielder vs a defender) to choose next gameweek's captain. A card on top ranks them by
**expected points (xPts) for the next gameweek**, so a double gameweek adds both games and a blank gameweek is 0.
The highest gets the **C** badge and the second the **V** (vice-captain); a player with no game never gets one.
Each player shows the reasons: the fixture (home or away, easy, medium or hard), form (average points per game in
the last 5) and warnings for a **chance of playing** under 100% or a **rotation risk** (under 60 minutes a game
lately). On equal xPts the safer player goes first. xPts already includes the chance of playing, so it is not
counted twice. The radar is hidden in this mode, because its 0-100 scale only compares players of one position.
The rule is `captainPicks()` in `web/compare.js`, tested in `tests/compare.test.js`.

**Best captain on My Team (issue #74).** The "Best captain" tile above the pitch uses the **same rule** for your
11 starters, so both pages always name the same captain. It shows **C** and **V** with their next-gameweek xPts
and the same reasons (fixture, double or blank gameweek, chance of playing, rotation risk); **Use suggestion**
gives them the armbands. (Before #74 this tile used a Pick Score based captain score, which has been removed.)

## How the Fixtures page works (issue #78)
A grid of all 20 teams over the next 5 or 8 gameweeks, coloured from very easy to very hard, with the **easiest run at the top**. It starts from the next gameweek you can still change your team for.

Each game has three difficulty levels from 1 (very easy) to 5 (very hard):

| Switch | What it means | Where it comes from |
|---|---|---|
| **Overall** | How hard the game is in general | FPL's own difficulty rating |
| **Attack** | How hard it is to score | Expected goals the opponent concedes per game, against the league average |
| **Defence** | How hard it is to keep a clean sheet | Expected goals the opponent creates per game, against the league average |

FPL's own attack and defence ratings are all 0 this season, so those two use the team strengths of the xPts model, including its home and away effect. An average game is 1.0: under 0.75 is level 1, 0.75-0.9 is 2, 0.9-1.1 is 3, 1.1-1.3 is 4 and above that is 5.

**Sorting:** a level 1 game gives a team 5 points, down to 1 point for level 5, and the highest total is the easiest run. So a **double gameweek** counts twice, and a **blank gameweek** gives 0.

The levels are built by `src/ticker/build_ticker.py` (tested in `tests/test_ticker.py`), which runs in the daily refresh. The sorting is in `web/ticker.js` (tested in `tests/ticker.test.js`).

## How Plan ahead works (issue #80)
**Plan ahead** on My Team lets you try transfers for the next 5 gameweeks and compare the result with making none. Your real squad does not change, and the plan is saved in your browser.

- **Free transfers:** you get 1 a week and can save up to 5. Every extra transfer costs 4 points.
- **Points:** each week counts the expected points (xPts) of your **best 11** in a legal formation. The captain's double points are not counted.
- **Rules:** same position, your budget and max 3 players per club. A planned transfer that breaks a rule is marked "Not counted" with the reason.

**Suggest a plan** compares transfers for the coming gameweek:

| Tab | What it shows |
|---|---|
| **1 transfer** | One suggestion for each player you could sell, with up to 2 other replacements |
| **2 transfers** | Up to 5 pairs. Each player is sold in one pair only, so the pairs are really different |

- The new player must be expected to score more than the old one. Players with **easier games** (lower average FPL difficulty) come first; if none fits, the best other player is shown as "Games not easier".
- Suggestions are ranked by the xPts they add to your best 11 over the 5 gameweeks, after any points cost. Swaps that add nothing are left out.
- A menu shows one position only. In "2 transfers", both transfers are then in that position.

### Chips (issue #82)
Each gameweek in Plan ahead has a chip menu that shows how many xPts every chip adds to your plan.

| Chip | What the plan does |
|---|---|
| **Wildcard** | Transfers that week cost no points, and the new squad stays |
| **Free Hit** | Transfers that week cost no points, and the old squad comes back the week after |
| **Bench Boost** | The 4 players on the bench count too |
| **Triple Captain** | The best player of your 11 counts once more (3 times instead of 2) |

- There are **two sets** of all 4 chips: one until GW19 and one from GW20 to GW38. A chip you do not use in its set is lost, and the page warns you before that happens.
- Only one chip per gameweek, no Wildcard or Free Hit in GW1, and no Free Hit in GW19 and GW20 together.
- After a Wildcard or Free Hit you keep the same number of free transfers.
- Chips you have already played come with your Team ID. If FPL does not send them, your team still loads and the page asks you to import again.

The chip rules are in `web/chips.js` (tested in `tests/chips.test.js`).

### Limits
xPts is a prediction. The planner uses today's prices for buying and selling, does not build a Wildcard team for you, and only suggests transfers for the coming gameweek, not the best order over all 5 weeks.

The rules are in `web/plan.js` (tested in `tests/plan.test.js`).

## How rivals' teams work (issue #84)

On the **Leagues** page, click a league to see its table, then click a manager to see their team. You only need your public Team ID, never a login.

- **League table:** rank, movement, team, manager, gameweek points and total points. Your row is highlighted.
- **Rival's team:** their players on a pitch with captain, vice-captain and bench, plus their points and the chip they played that gameweek.
- **You against them:** the points gap, both captains, and the players only they have, only you have, and both of you have. Players you do not have are marked on the pitch.

**Limits**
- FPL shows a team only after the gameweek's deadline, so you see the last gameweek that started, not the next one.
- Only the first 50 managers of a league are loaded, so we do not send FPL too many requests. If you are not in the first 50, your rank is shown above the table.
- Classic leagues only. Head-to-head leagues are listed but cannot be opened yet.
- The page and the online helper keep answers for about 5 minutes, so points can be a few minutes old during live games. Player points under each shirt come from the daily refresh.

The comparison rules are in `web/rival.js` (tested in `tests/rival.test.js`). The data comes through the helper: `src/server/serve.py` on your computer, `worker/team-api.js` on Cloudflare.

## How the live league table works (issue #94)

Open a league on **Leagues**. From the first kickoff of a gameweek until FPL has confirmed every game, you see our own live table: your live rank, the gap to the manager above you, to the leader and to the one below you. It updates every minute while a game is on. Before and after that you see FPL's own table.

**How a manager's total is worked out**

`FPL's total - his points this gameweek + cost of transfers` gives his points before the gameweek. Then we add the live points of his team (with Triple Captain and Bench Boost) and take the cost of transfers off again. FPL's total can already hold a part of the gameweek, so adding live points to it would count them twice.

Managers with the same points share a rank. The arrows compare with the start of the gameweek.

**How we ask FPL politely:** nobody can change his team after the deadline, so each team is asked once per gameweek and then kept in your browser. We ask for 4 teams at a time and stop when several fail in a row.

**Check:** after gameweek 18 we compared the table with FPL's for a league of 23 managers. All 23 totals, ranks and moves were the same.

**Limits**
- It is an estimate. FPL makes automatic substitutions, and gives the armband to the vice-captain, only after the gameweek.
- Bonus points are our own estimate until FPL confirms them.
- Only the first 50 managers of a league are counted.
- When a team can't load, that manager shows "–" and keeps FPL's total.

The rules are in `web/liverank.js` (tested in `tests/liverank.test.js`).

## How the Live page works (issue #86)

The **Live** page shows every game of a gameweek with the score and the scorers. Click a game to open it.

- **Scoreboard:** score, minute and scorers, in the colours of both clubs.
- **Match stats:** possession, shots, shots on target and corners.
- **What happened:** goals, cards and missed penalties with their minute, then assists and saves.
- **Lineups:** the real formation, who came on for whom and when, and the bench. Every player has his FPL points. Before kickoff the lineups show when the clubs announce them, about an hour before the game.
- **Bonus points so far:** FPL adds the bonus after the game. Before that we work it out from the bonus score (BPS): the best 3 players get 3, 2 and 1, and equal players get the same.
- **Best player:** the highest bonus score in the game. This is not the official Man of the Match.
- **My points:** with an imported team you see your points so far, and your players are marked in every game.

The page updates by itself every minute while a game is on, waits for the next kickoff, and stops when no game is left. It does not ask for data while the tab is hidden. If an update fails, the page keeps the last data and says what time it is from.

**Limits**
- Minutes, match stats and formations come from ESPN. This data is free but not official, so it can change or stop any day. The page then hides these parts, says so, and shows the lineups from FPL by position.
- FPL decides the score, assists and points. FPL gives more assists than ESPN, for example for winning a penalty.
- ESPN and FPL write names differently ("Bruno Fernandes" and "B.Fernandes"). The page matches them. A player it can't match shows without points.
- The exact position of the ball is not in any free data.
- Automatic substitutions and the change to the vice-captain are counted when FPL makes them, after the gameweek.
- In old gameweeks, players who have changed club since then are missing from the lineup.

The rules are in `web/live.js` and `web/espn.js` (tested in `tests/live.test.js` and `tests/espn.test.js`). FPL's data comes through the helper: `/api/live/<gameweek>`. The page asks ESPN directly, so the helper does not need it.

## How predicted lineups work (issue #89)

Before a game, the game page shows who will **probably** start. This is a guess, and the page says so. The real lineup replaces it when the club announces it, about an hour before kickoff.

1. Every player gets a score from his club's last 3 games: did he start, and how long did he play? The newest game counts most.
2. The score goes down when FPL says he is injured, suspended or doubtful.
3. The best 11 that make a possible team are the prediction. Every player is **Likely**, **Probably** or **Not sure**.
4. Up to 9 more players are the predicted subs: **Could start** or **Probably bench**, with what they did in their last games. A sub with 2 or more goals and assists in his last 2 games is marked **In form**.

**How good is it?** `src/backtest/lineup_accuracy.py` predicts past games with only the games before them:

| Lineups | Our rule | Same 11 as the last game |
| --- | --- | --- |
| All, from every club's 6th game (260) | 8.83 of 11 right | 8.80 of 11 right |
| Only the newest, not used to choose the rule (60) | 8.62 of 11 right | 8.57 of 11 right |

So the rule is **not really better** than repeating the last lineup. What it adds is how sure we are: of the "Likely" players 87% really started, of "Probably" 72% and of "Not sure" 59%.

**Look at the subs too.** The 11 and the subs together have 10.78 of the 11 real starters. Of the "Could start" subs 40% really started, of "Probably bench" 19%. Subs in form started 16 of 26 times: a small number, but a reason to show them. Adding goals to the score itself did not make the 11 better (8.84 at best), so the rule does not use them.

**Limits**
- FPL does not keep old injury news, so the table does not use it. One check on 20 lineups gave 9.15 right with injury news and 9.00 without. That is too few to be sure.
- The rule does not know about rest before a cup game, a new signing or what the coach said.
- Players stand in their FPL position, not in the club's real formation.

The rule is in `src/lineups/predict_lineups.py` (tested in `tests/test_lineups.py`). The daily refresh saves the predictions in `web/data/lineups.json`. When the newest games are missing, it keeps the old file, and the page does not show predictions for another gameweek.

## How alerts work (issue #89)

On the **Live** page you can switch on alerts for the players in your team: goal, assist, penalty saved, penalty missed, own goal, red card, and not in the lineup. They start switched off.

1. While a game is on, the app asks for new data every minute, on every page. It compares your players with the minute before, and everything new is an alert.
2. Opening the app in the middle of a game gives no alerts for old goals, and the same goal gives only one alert.
3. From 90 minutes before kickoff it looks for the real lineups every 5 minutes, and tells you once when your player is not in the first 11. It only says so when it is sure.
4. You see a message inside the app. When you allow notifications, you also get a real one when you are using something else.

**Install the app on a phone:** open the live site, then iPhone: Safari → Share → Add to Home Screen. Android: Chrome → ⋮ → Install app. On an iPhone, import your team again inside the installed app.

**Limits**
- Alerts work only while the app is open. A phone usually pauses it when the phone is locked or you use another app, so alerts can be late or missing there. Alerts for a closed app need a server that sends them (not built).
- They can come a minute or more after the real moment, because they wait for FPL's data.
- There is no alert when VAR cancels a goal.
- Your choices are saved in each browser, so a phone and a computer have their own.

The rules are in `web/notify.js` (tested in `tests/notify.test.js`), and `web/sw.js` shows notifications on phones. It saves no files, so you always see the newest version of the app.

## How Rate my team works (issue #92)

On **My Team** you get one score out of 100 for your squad, made of five checks. The weights are our own opinion, and the page says so.

| Check | Points | What it compares |
| --- | --- | --- |
| Best 11 | 35 | The expected points of your 11 next gameweek, against a very strong 11 for the same money |
| Who will play | 20 | How often players with the same label in our predicted lineups really started |
| Next 5 games | 20 | Your best 11s in the next 5 gameweeks, against a very strong 11 for the same money |
| Bench | 15 | How likely your 4 substitutes are to start for their club |
| Captain | 10 | Your captain against the player with the most expected points in your 11 |

In "Best 11", "Next 5 games" and "Captain", half of the best possible points gives 0, and the best gives everything. Money in the bank is only a note, because saving it can be a good plan.

**Weak spots:** the app tries every legal swap, captain and transfer, rates the new team, and shows up to 3 changes that make the score clearly better. Free changes come first. A transfer opens in Plan ahead, where you see its cost.

**Does the score mean anything?** We rated the 23 teams of one mini-league after gameweek 18 and compared the score with their points this season. The correlation is 0.78 for all teams, but only 0.43 for the top 16, so a few weak teams at the bottom make it look better than it is. It is not proof: the score looks at the next games, and the season points are from the past.

**Limits**
- It depends on our expected points and predicted lineups, and both are guesses.
- A higher score is not always more points: a better bench helps the score, but it only gives points with a Bench Boost or when a starter misses his game.
- The "very strong 11" is close to the best possible team, not exactly the best.
- It does not know your real bank or the price FPL gives you when you sell.

The rules are in `web/rate.js` (tested in `tests/rate.test.js`).

## How the player page works (issue #93)

Click a player anywhere, then **See his form and last games**. Every player has his own address, for example `#/player/366`.

| Part | What it shows |
| --- | --- |
| Points and expected points | His last 10 finished gameweeks: bars for real points, a line for xPts, both on the same scale |
| Next games | If he will probably start, and his next 5 games with difficulty and xPts |
| Price and ownership | How both changed, at the deadline of each gameweek |
| Every gameweek | Points, xPts, minutes, goals, assists, clean sheets and bonus |

**Better or worse than expected?** We compare all his points with all his xPts, also for the gameweeks he missed. Half a point per gameweek or more apart counts as better or worse. Less than that is "about as expected".

**Limits**
- We did not save the xPts of old gameweeks. The backtest works them out again, using only the games before each gameweek, but without the injury news of that time.
- A double gameweek is one bar: the two games are added together.
- Ownership is the share of all managers at the deadline, so FPL's number today can be different.
- Ten gameweeks is a small sample. One big game can make a player look better than he is.

`src/export/player_games.py` writes `web/data/games.json` in the daily refresh (tested in `tests/test_player_games.py`). The rules and the sizes of the charts are in `web/player.js` (tested in `tests/player.test.js`).

## How the Differentials page works (issue #91)

A differential is a good player that few managers own. When he scores, you pass most of the other managers.

**The rule**
1. Owned by under 10% of all FPL managers.
2. We think he will start: "likely" or "probably" in our predicted lineups.
3. Most xPts over the next 5 gameweeks first. xPts already include how hard each game is, so the fixtures are shown but not counted again.

You can filter by position and price, and players in your squad are marked. Ownership is also on the player cards, in the list where you choose a player, on Compare and on the player page.

**Does it work?** `src/backtest/differentials.py` picks the top 10 before each of the gameweeks 6 to 14, using only what was known then, and counts their real points over 5 gameweeks.

| Group | Real points per player and gameweek |
| --- | --- |
| Our top 10 differentials | 4.46 |
| The 10 most popular players | 3.74 |
| Top 10 differentials by form | 3.62 |
| Top 10 differentials by points per game | 3.45 |
| Other differentials with the same position and a similar price | 2.85 |
| All other differentials | 2.72 |

Our top 10 was better than the other differentials in 9 of 9 tests, and better than the popular players in 6 of 9.

**Limits**
- The 9 tests overlap, so they are worth about 2 or 3 separate ones, and the 90 picks are only 34 different players.
- It is half of one season, and the xPts model was improved on some of the same gameweeks. Expect weaker results in the future.
- Old injury news is not in the test.
- Ownership is for all FPL managers, not for your mini-league.

The rule is in `web/differentials.js` (tested in `tests/differentials.test.js`), and the backtest is tested in `tests/test_differentials_backtest.py`.

## How the Price Changes page works

FPL's real price algorithm is secret, so this page is a **prediction**, not a fact. `src/prices/build_prices.py` reads the official FPL data (net transfers this gameweek, ownership, price) and ranks players by net transfers as a share of all managers. Strong one-sided pressure is labelled **Likely**; a weaker signal is **Unverified**. Players owned by under 0.5% of managers or unavailable are skipped. It runs in the daily refresh and can be run alone with `python src/prices/build_prices.py`.

## How the News page works
The daily job reads **open sources only**: the official FPL `news` field, BBC Sport, Sky Sports and The Guardian (RSS feeds) and the r/FantasyPL subreddit. X (Twitter) and Instagram are not used because they block automatic reading.

Each item is matched to players and teams, sorted into **Injuries**, **Press conferences** or **Leaks and rumours**, and given a label:

| Label | Meaning |
|---|---|
| **Confirmed** | Official FPL data, or an outlet's story that another source also reports |
| **Likely** | One established news outlet |
| **Unverified** | Rumour wording ("reportedly", "linked", "could") or a community post |

**Arabic view:** the News page has an `English | العربية` switch. The Arabic view reads Arabic outlets directly (Al Jazeera, BBC Arabic and a Google News feed for the Premier League), so nothing is machine-translated. Arabic items are matched to clubs, not to individual players, because FPL has no Arabic player names. The interface phrases come from `web/i18n/news-ui.json`; the `ar` values must be written by a human translator (until then the English text shows).

The label is a rule-based score (source trust, plus one if another source agrees, minus one for rumour wording). It is **not a fact check**, so treat leaks with care. Every card shows the reason for its label.

## Data sources
| Source | What we use | Where |
|---|---|---|
| [Official FPL API](https://fantasy.premierleague.com/) | Players, teams, fixtures, game-by-game stats (Opta data), FPL's own prediction `ep_next` | `data/raw` (downloaded daily, not tracked) |
| [football-data.co.uk](https://www.football-data.co.uk/) | Premier League betting odds, before kickoff | `data/odds` (CSV files tracked in Git, see its README) |
| Open news sources | Injury and team news | `web/data/news.json` |

Thank you to football-data.co.uk for the free odds data. The odds are used only as information to
predict goals; this project gives no betting advice and links to no betting sites.

## Data limits
The official FPL API does not provide some stats we would like, such as **chances created** and **duels won**. We use stand-ins: `creativity` (FPL's own index) for chances created and `defensive_contribution` for duels won.

## Status
- ✅ Milestone 1: repo setup and raw FPL API ingestion
- ✅ Milestone 2: cleaned DuckDB tables
- ✅ Milestone 3: position-aware Pick Score, with automated tests
- ✅ Website: team on a pitch, player cards, compare and swap, captain picks, transfer planner (expected-points xPts model, 1/3/5-game window), FPL team import, league tables, rivals' teams and live games
- ✅ Pick Score v2: form, fixtures, creativity and defence
- ✅ Daily auto-refresh with GitHub Actions
- ✅ Your team name replaces "My Team" after import, and your team is remembered in the browser (with a "Forget my team" button)
- ✅ Mobile layout: works on phone-sized screens
- ✅ Price Changes page: players likely to rise or fall, from transfer trends (a prediction, not a guarantee)
- ✅ News page: press conferences, injuries and leaks from open sources, each marked Confirmed, Likely or Unverified (rule-based, not a fact check)
- ✅ Professional redesign: app bar, type system, colour-coded Pick Score badges
- ✅ Site online for free: GitHub Pages, with a Cloudflare Worker for Team ID import
- ✅ Backtest: xPts measured against past gameweeks and simple baselines
- ✅ Compare page: 2 or 3 players of the same position side by side, best value in bold
- ✅ Radar chart on the Compare page: each player as a layer on 8 corners, scored 0-100 against the best in the position
- ✅ FPL rule: at most 3 players from the same club
- ✅ Substitutes: swap a sub into the starting 11, the formation follows, and the formation menu never hides a player
- ✅ Captain mode on the Compare page: players from any position, captain and vice-captain by next-gameweek xPts, with reasons
- ✅ My Team "Best captain" tile uses the same next-gameweek xPts rule as Compare, with C, V and reasons
- ✅ Captain backtest: the xPts captain beat form, points per game and a random pick over GW6-GW15 (small sample, see limits)
- ✅ Plan ahead: try transfers over 5 gameweeks with free transfers and -4 hits, and get suggestions for 1 or 2 transfers
- ✅ Chips in Plan ahead: Wildcard, Free Hit, Bench Boost and Triple Captain, with the xPts each one adds and a warning before you lose one
