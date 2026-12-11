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
st.markdown(
    """
<style>
.cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(210px, 1fr)); gap: 18px; }
.card { background: #FFFFFF; border-radius: 22px; padding: 18px; box-shadow: 0 2px 10px rgba(11, 61, 46, 0.08); position: relative; }
.card .score { position: absolute; top: 14px; right: 14px; background: #0B3D2E; color: #FFFFFF; border-radius: 999px; padding: 4px 12px; font-weight: 800; }
.card .photo { width: 110px; height: 140px; display: block; margin: 8px auto 0 auto; background-repeat: no-repeat; background-position: center; background-size: contain, contain, 70%; }
.card .name { font-weight: 800; font-size: 1.1rem; margin-top: 10px; }
.card .meta { display: flex; align-items: center; gap: 8px; color: #4A5A52; font-size: 0.9rem; margin-top: 6px; }
.card .shirt { width: 26px; height: auto; }
.card .price { margin-left: auto; font-weight: 700; color: #0B3D2E; }
</style>
""",
    unsafe_allow_html=True,
)


@st.cache_data
def load_scores():
    con = duckdb.connect(str(DB_PATH), read_only=True)
    df = con.execute(
        "SELECT p.player_id, p.player_code, p.position, p.player, p.price, "
        "p.total_points, p.status, p.availability, p.raw_score, p.pick_score, "
        "t.team_short, t.team_code "
        "FROM pick_scores p JOIN teams t ON p.team_id = t.team_id "
        "ORDER BY p.pick_score DESC"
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

PHOTO = "https://resources.premierleague.com/premierleague25/photos/players/110x140/{}.png"
OLD_PHOTO = "https://resources.premierleague.com/premierleague/photos/players/110x140/p{}.png"
SHIRT = "https://fantasy.premierleague.com/dist/img/shirts/standard/shirt_{}-110.png"

st.subheader("Top picks")
cards_html = '<div class="cards">'
for row in filtered.head(12).itertuples():
    cards_html += (
        f'<div class="card">'
        f'<div class="score">{row.pick_score:.0f}</div>'
        f'<div class="photo" style="background-image: url({PHOTO.format(row.player_code)}), url({OLD_PHOTO.format(row.player_code)}), url({SHIRT.format(row.team_code)});"></div>'
        f'<div class="name">{row.player}</div>'
        f'<div class="meta"><img class="shirt" src="{SHIRT.format(row.team_code)}">'
        f'{row.team_short} · {row.position}'
        f'<span class="price">£{row.price:.1f}m</span></div>'
        f'</div>'
    )
cards_html += "</div>"
st.markdown(cards_html, unsafe_allow_html=True)

with st.expander("Show full table"):
    st.dataframe(filtered, hide_index=True)
