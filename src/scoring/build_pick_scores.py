"""Build the pick_scores table in DuckDB from the scoring SQL."""

from pathlib import Path

import duckdb

ROOT = Path(__file__).resolve().parents[2]
DB_PATH = ROOT / "data" / "processed" / "fpl.duckdb"
SQL_PATH = ROOT / "sql" / "pick_score_step4.sql"


def build_pick_scores(con):
    query = SQL_PATH.read_text().strip()
    con.execute(f"CREATE OR REPLACE TABLE pick_scores AS\n{query}")
    return con.execute("SELECT COUNT(*) FROM pick_scores").fetchone()[0]
def main():
    con = duckdb.connect(str(DB_PATH))
    rows = build_pick_scores(con)
    print(f"pick_scores table built: {rows} players")
    con.close()


if __name__ == "__main__":
    main()