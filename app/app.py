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
        "SELECT position, player, price, total_points, status, availability, "
        "raw_score, pick_score FROM pick_scores ORDER BY pick_score DESC"
    ).df()
    con.close()
    return df


scores = load_scores()

st.sidebar.header("Filters")
positions = st.sidebar.multiselect(
    "Position", ["GKP", "DEF", "MID", "FWD"], default=["GKP", "DEF", "MID", "FWD"]
)
min_price = float(scores["price"].min())
max_price = float(scores["price"].max())
price_limit = st.sidebar.slider("Max price (£m)", min_price, max_price, max_price, step=0.1)
min_score = st.sidebar.slider("Minimum Pick Score", 0, 100, 0)
hide_unavailable = st.sidebar.checkbox("Hide injured / unavailable players", value=True)

filtered = scores[
    scores["position"].isin(positions)
    & (scores["price"] <= price_limit)
    & (scores["pick_score"] >= min_score)
]
if hide_unavailable:
    filtered = filtered[filtered["availability"] > 0]

st.write(f"{len(filtered)} players")
st.dataframe(filtered, hide_index=True)