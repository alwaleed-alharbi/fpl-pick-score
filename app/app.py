from pathlib import Path

import duckdb
import streamlit as st

DB_PATH = Path(__file__).resolve().parents[1] / "data" / "processed" / "fpl.duckdb"

st.set_page_config(page_title="FPL Pick Score", page_icon="⚽", layout="wide")
st.markdown(
    """
    <style>
    h1, h2, h3 { font-weight: 800; letter-spacing: -0.02em; }
    .hero {
        background: linear-gradient(135deg, #0B3D2E 0%, #14573F 60%, #1D7050 100%);
        border-radius: 28px;
        padding: 44px 48px;
        margin-bottom: 24px;
    }
    .hero h1 { color: #FFFFFF; font-size: 3.4rem; margin: 0; line-height: 1.05; }
    .hero p { color: #CFE3D8; margin: 14px 0 0 0; font-size: 1.1rem; }
    .pill {
        display: inline-block;
        background: rgba(255, 255, 255, 0.15);
        color: #FFFFFF;
        border-radius: 999px;
        padding: 6px 16px;
        margin: 20px 8px 0 0;
        font-size: 0.9rem;
    }
    </style>
    <div class="hero">
        <h1>Pick smarter.</h1>
        <p>Every FPL player scored from 0 to 100 against their own position.</p>
        <span class="pill">Position-aware</span>
        <span class="pill">Injury-adjusted</span>
        <span class="pill">Updated every gameweek</span>
    </div>
    """,
    unsafe_allow_html=True,
)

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
