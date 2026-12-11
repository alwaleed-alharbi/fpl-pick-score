# FPL Pick Score ⚽📊

A data-driven decision tool for **Fantasy Premier League** managers. It collects player stats, injury and suspension status, and fixture difficulty, then calculates a **position-aware Pick Score** to help with transfer and captaincy decisions.

## Who it's for
FPL managers who want one clean dashboard to compare players, spot hidden value, and check injury or rotation risk, without scrolling social media on deadline day.

## How it works
1. **Ingest:** pull raw data from the official FPL API
2. **Transform:** clean it into SQL tables (DuckDB locally, Databricks later)
3. **Score:** calculate a Pick Score weighted differently for GKP, DEF, MID and FWD
4. **Display:** show results in a Streamlit dashboard

## Project structure
| Folder | Purpose |
|---|---|
| `data/raw` | Raw API data, never edited (not tracked in Git) |
| `data/processed` | DuckDB database with cleaned tables (not tracked in Git) |
| `src/ingestion` | Scripts that pull data from the FPL API |
| `src/transform` | Scripts that clean data and load SQL tables |
| `src/scoring` | Pick Score logic |
| `sql` | SQL queries |
| `tests` | Automated tests |
| `app` | Streamlit dashboard |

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
python -m pytest -v                        # check the score rules
```


## Tech stack 
Python · SQL · DuckDB · Databricks · Streamlit

## Status
- ✅ Milestone 1: repo setup and raw FPL API ingestion
- ✅ Milestone 2: cleaned DuckDB tables
- ✅ Milestone 3: position-aware Pick Score, with automated tests
- ⏳ Milestone 4: Databricks pipeline and Streamlit dashboard
- 🔜 Milestone 5: news and press-conference signals