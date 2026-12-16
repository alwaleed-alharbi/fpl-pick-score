"""Collect press-conference, injury and leak news from OPEN sources.

Sources: news RSS feeds, the r/FantasyPL subreddit and the official FPL `news` field.
No logins and no scraping of sites that forbid it (X and Instagram are not used).

Every item gets a reliability label (confirmed / likely / unverified) and a short
"why" sentence, so the website can show how much to trust it.

Run on its own with:  python src/news/collect_news.py
"""

import hashlib
import html
import json
import re
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
RAW_DIR = ROOT / "data" / "raw"
OUT_PATH = ROOT / "web" / "data" / "news.json"
HEADERS = {"User-Agent": "Mozilla/5.0 (fpl-pick-score learning project)"}
KEEP_DAYS = 7
MAX_ITEMS = 200

# trust: 3 = official, 2 = established news outlet, 1 = community / anonymous
SOURCES = [
    {"name": "BBC Sport", "kind": "rss", "url": "https://feeds.bbci.co.uk/sport/football/rss.xml", "trust": 2},
    {"name": "Sky Sports", "kind": "rss", "url": "https://www.skysports.com/rss/12040", "trust": 2},
    {"name": "The Guardian", "kind": "rss", "url": "https://www.theguardian.com/football/rss", "trust": 2},
    {"name": "r/FantasyPL", "kind": "reddit", "url": "https://www.reddit.com/r/FantasyPL/hot.json?limit=60", "trust": 1},
]

CATEGORY_WORDS = {
    "injury": [
        "injur", "knock", "ruled out", "doubt", "fitness", "hamstring", "ankle", "calf", "groin",
        "muscle", "suspend", "suspension", "red card", "return from", "back in training", "illness",
        "scan", "surgery", "sidelined", "unavailable", "fit again", "late test",
    ],
    "press": [
        "press conference", "told reporters", "said the manager", "manager said", "boss said",
        "speaking ahead", "pre-match", "team news", "says he", "confirmed that", "confirmed the",
        "told the media", "revealed that",
    ],
    "leak": [
        "reportedly", "rumour", "rumor", "leak", "linked", "set to", "close to", "bid", "interested",
        "transfer", "price change", "price rise", "price fall", "expected to start", "could start",
        "line-up", "lineup", "predicted", "sources",
    ],
}
RUMOUR_WORDS = ["reportedly", "rumour", "rumor", "leak", "linked", "could", "may ", "might", "sources", "set to", "close to"]

# Words that are also ordinary English: a player with this surname must be backed by a team or full name
COMMON_NAMES = {"king", "hall", "young", "green", "white", "cook", "long", "gray", "grey", "watts", "wood", "page", "bell", "gill"}

TEAM_ALIASES = {
    "Man City": ["manchester city", "man city"],
    "Man Utd": ["manchester united", "man utd", "man united"],
    "Spurs": ["tottenham", "spurs"],
    "Nott'm Forest": ["nottingham forest", "forest"],
    "Wolves": ["wolverhampton", "wolves"],
    "Leeds": ["leeds"],
    "Newcastle": ["newcastle"],
    "Brighton": ["brighton"],
    "Hull City": ["hull"],
    "Ipswich Town": ["ipswich"],
    "Coventry City": ["coventry"],
}


# ---------- small helpers ----------
def clean(text):
    text = re.sub(r"<[^>]+>", " ", text or "")
    return re.sub(r"\s+", " ", html.unescape(text)).strip()


def http_get(url):
    request = urllib.request.Request(url, headers=HEADERS)
    with urllib.request.urlopen(request, timeout=20) as response:
        return response.read()


def parse_date(value):
    try:
        dt = parsedate_to_datetime(value)
    except (TypeError, ValueError):
        try:
            dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
        except (AttributeError, ValueError):
            return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


# ---------- classification and reliability (pure functions, unit tested) ----------
def classify(text):
    """Return injury / press / leak, or None when the text is about something else."""
    lowered = text.lower()
    for category in ("injury", "press", "leak"):
        if any(word in lowered for word in CATEGORY_WORDS[category]):
            return category
    return None


def is_rumour(text):
    lowered = text.lower() + " "
    return any(word in lowered for word in RUMOUR_WORDS)


def find_teams(text, teams):
    lowered = text.lower()
    found = []
    for team in teams:
        names = [team["name"].lower()] + TEAM_ALIASES.get(team["name"], [])
        if any(re.search(r"\b" + re.escape(n) + r"\b", lowered) for n in names):
            found.append(team["id"])
    return found


def find_players(text, players, teams_in_text):
    lowered = text.lower()
    found = []
    for p in players:
        full = f'{p["first_name"]} {p["second_name"]}'.lower()
        if re.search(r"\b" + re.escape(full) + r"\b", lowered):
            found.append(p["id"])
            continue
        name = p["web_name"].lower()
        if len(name) < 4 or not re.search(r"\b" + re.escape(name) + r"\b", lowered):
            continue
        if name in COMMON_NAMES and p["team"] not in teams_in_text:
            continue
        found.append(p["id"])
    return found


def score_reliability(trust, rumour, corroborating_sources):
    """Trust points: source trust, +1 if another source agrees, -1 for rumour wording."""
    points = trust + (1 if corroborating_sources >= 1 else 0) - (1 if rumour else 0)
    points = max(1, min(3, points))
    return {3: "confirmed", 2: "likely", 1: "unverified"}[points]


def explain(item, corroborating_sources):
    reasons = {3: "official source", 2: "established news outlet", 1: "community post, not verified"}[item["trust"]]
    if corroborating_sources:
        reasons += f", also reported by {corroborating_sources} other source{'s' if corroborating_sources > 1 else ''}"
    if item["rumour"]:
        reasons += ", wording is a rumour (reportedly, linked, could...)"
    return reasons[0].upper() + reasons[1:]


def apply_reliability(items):
    """Label every item. Corroboration = another source reports the same player and category."""
    index = {}
    for item in items:
        for pid in item["players"]:
            index.setdefault((pid, item["category"]), set()).add(item["source"])
    for item in items:
        others = set()
        for pid in item["players"]:
            others |= index.get((pid, item["category"]), set())
        others.discard(item["source"])
        item["reliability"] = score_reliability(item["trust"], item["rumour"], len(others))
        item["why"] = explain(item, len(others))
    return items


# ---------- readers ----------
def make_item(title, summary, url, source, trust, published, players, teams):
    text = f"{title}. {summary}"
    category = classify(text)
    if not category or not (players or teams):
        return None
    return {
        "id": hashlib.sha1(url.encode("utf-8")).hexdigest()[:12],
        "title": title[:200],
        "summary": summary[:260],
        "url": url,
        "source": source,
        "trust": trust,
        "published": published.isoformat(),
        "category": category,
        "rumour": is_rumour(text),
        "players": players,
        "teams": teams,
    }


def read_rss(source, players, teams):
    root = ET.fromstring(http_get(source["url"]))
    items = []
    for node in root.iter("item"):
        title = clean(node.findtext("title"))
        summary = clean(node.findtext("description"))
        link = (node.findtext("link") or "").strip()
        published = parse_date(node.findtext("pubDate") or "")
        if not (title and link and published):
            continue
        in_teams = find_teams(f"{title} {summary}", teams)
        in_players = find_players(f"{title} {summary}", players, in_teams)
        item = make_item(title, summary, link, source["name"], source["trust"], published, in_players, in_teams)
        if item:
            items.append(item)
    return items


def read_reddit(source, players, teams):
    data = json.loads(http_get(source["url"]))
    items = []
    for child in data["data"]["children"]:
        post = child["data"]
        title = clean(post.get("title"))
        summary = clean(post.get("selftext"))
        link = "https://www.reddit.com" + post.get("permalink", "")
        published = datetime.fromtimestamp(post.get("created_utc", 0), tz=timezone.utc)
        in_teams = find_teams(f"{title} {summary}", teams)
        in_players = find_players(f"{title} {summary}", players, in_teams)
        item = make_item(title, summary, link, source["name"], source["trust"], published, in_players, in_teams)
        if item:
            items.append(item)
    return items


def read_fpl_news(bootstrap):
    """The official FPL `news` field: always trusted, always an availability item."""
    items = []
    for p in bootstrap["elements"]:
        if not p.get("news"):
            continue
        published = parse_date(p.get("news_added") or "") or datetime.now(timezone.utc)
        items.append({
            "id": hashlib.sha1(f'fpl-{p["id"]}-{p["news_added"]}'.encode("utf-8")).hexdigest()[:12],
            "title": f'{p["web_name"]}: {p["news"]}',
            "summary": "",
            "url": "https://fantasy.premierleague.com/",
            "source": "Official FPL",
            "trust": 3,
            "published": published.isoformat(),
            "category": "injury",
            "rumour": False,
            "players": [p["id"]],
            "teams": [p["team"]],
        })
    return items


# ---------- main ----------
def latest_bootstrap():
    files = sorted(RAW_DIR.glob("bootstrap_static_*.json"))
    if not files:
        raise FileNotFoundError("No bootstrap_static file. Run the pipeline first.")
    return json.loads(files[-1].read_text(encoding="utf-8"))


def main():
    bootstrap = latest_bootstrap()
    players = bootstrap["elements"]
    teams = bootstrap["teams"]
    items = read_fpl_news(bootstrap)
    print(f"  Official FPL: {len(items)} items")
    worked = 0
    for source in SOURCES:
        reader = read_rss if source["kind"] == "rss" else read_reddit
        try:
            found = reader(source, players, teams)
        except Exception as error:  # one broken source must not stop the others
            print(f'  skipped {source["name"]}: {error}')
            continue
        worked += 1
        items += found
        print(f'  {source["name"]}: {len(found)} relevant items')

    # Merge with older items so the page keeps a week of history
    old = []
    if OUT_PATH.exists():
        old = json.loads(OUT_PATH.read_text(encoding="utf-8")).get("items", [])
    merged = {item["id"]: item for item in old}
    merged.update({item["id"]: item for item in items})
    cutoff = datetime.now(timezone.utc) - timedelta(days=KEEP_DAYS)
    kept = [i for i in merged.values() if parse_date(i["published"]) >= cutoff]
    kept.sort(key=lambda i: i["published"], reverse=True)
    kept = apply_reliability(kept[:MAX_ITEMS])

    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUT_PATH.write_text(
        json.dumps({"generated_at": datetime.now(timezone.utc).isoformat(), "items": kept}),
        encoding="utf-8",
    )
    print(f"Wrote {OUT_PATH.relative_to(ROOT)}: {len(kept)} items ({worked}/{len(SOURCES)} outside sources reachable)")


if __name__ == "__main__":
    main()
