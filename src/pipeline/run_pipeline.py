"""Run the whole data pipeline in one go.

Steps: download FPL data -> build DuckDB tables -> build Pick Scores -> export
web/data/players.json. If any step fails the script stops with an error, so a
broken download never overwrites the website data with old information.
"""

import json
import sys
from pathlib import Path

import duckdb

# Make "import ingestion" etc. work when this file is run directly
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from backtest import fetch_history, save_ep_next  # noqa: E402
from export import export_web_data, player_games  # noqa: E402
from ingestion import fetch_fpl  # noqa: E402
from lineups import build_lineups  # noqa: E402
from news import collect_news  # noqa: E402
from odds import fetch_odds  # noqa: E402
from prices import build_prices  # noqa: E402
from scoring import build_pick_scores  # noqa: E402
from ticker import build_ticker  # noqa: E402
from transform import load_duckdb  # noqa: E402


def download():
    """Download every endpoint. Unlike fetch_fpl.main(), this raises on failure."""
    for name, endpoint in fetch_fpl.ENDPOINTS.items():
        data = fetch_fpl.fetch(endpoint)
        path = fetch_fpl.save(name, data)
        print(f"Saved {name} -> {path}")


def build_database():
    load_duckdb.DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    with duckdb.connect(str(load_duckdb.DB_PATH)) as con:
        load_duckdb.build_tables(
            con,
            load_duckdb.latest_file("bootstrap_static"),
            load_duckdb.latest_file("fixtures"),
        )
        rows = build_pick_scores.build_pick_scores(con)
        print(f"pick_scores table built: {rows} players")


def main():
    print("1/5 Downloading FPL data...")
    download()
    print("   + game-by-game history for recent form (optional: without it xPts uses season numbers)...")
    try:
        fetch_history.main()
    except Exception as error:
        print(f"History step skipped: {error}")
    print("   + bookmaker odds from football-data.co.uk (optional: without them xPts uses team strength)...")
    try:
        fetch_odds.main()
    except Exception as error:
        print(f"Odds step skipped: {error}")
    print("2/5 Building tables and Pick Scores...")
    build_database()
    print("3/5 Exporting website data...")
    export_web_data.main()
    print("4/5 Collecting news (optional: a failure here does not stop the pipeline)...")
    try:
        collect_news.main()
    except Exception as error:
        print(f"News step skipped: {error}")
    print("5/5 Building price change predictions (optional too)...")
    try:
        build_prices.main()
    except Exception as error:
        print(f"Prices step skipped: {error}")
    print("   + fixture ticker (optional too)...")
    try:
        build_ticker.main()
    except Exception as error:
        print(f"Ticker step skipped: {error}")
    print("   + predicted lineups (optional too)...")
    try:
        build_lineups.main()
    except Exception as error:
        print(f"Lineups step skipped: {error}")
    print("   + last games of every player for his page (optional too)...")
    try:
        player_games.main()
    except Exception as error:
        print(f"Player games step skipped: {error}")
    print("Extra: saving FPL's ep_next for the backtest (optional)...")
    try:
        bootstrap = json.loads(Path(load_duckdb.latest_file("bootstrap_static")).read_text(encoding="utf-8"))
        gw = save_ep_next.record(bootstrap)
        print(f"ep_next saved for GW{gw}")
    except Exception as error:
        print(f"ep_next step skipped: {error}")
    print("Pipeline finished.")


if __name__ == "__main__":
    main()
