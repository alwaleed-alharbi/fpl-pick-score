from pathlib import Path

import duckdb
import streamlit as st

DB_PATH = Path(__file__).resolve().parents[1] / "data" / "processed" / "fpl.duckdb"

st.set_page_config(page_title="FPL Pick Score", page_icon="⚽", layout="wide")
st.title("FPL Pick Score ⚽")
st.caption("Position-aware scores from 0 to 100. Higher is a better pick.")


@st.cache_data
def load_scores():
    con = duckdb.connect(str(DB_PATH), read_only=True)
    df = con.execute(
        "SELECT position, player, status, availability, raw_score, pick_score "
        "FROM pick_scores ORDER BY pick_score DESC"
    ).df()
    con.close()
    return df


scores = load_scores()
st.dataframe(scores, hide_index=True)