import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def test_pipeline_script_imports():
    import sys

    sys.path.insert(0, str(ROOT / "src"))
    from pipeline import run_pipeline

    assert callable(run_pipeline.main)


def test_players_json_has_timestamp_and_players():
    data = json.loads((ROOT / "web" / "data" / "players.json").read_text(encoding="utf-8"))
    assert data["generated_at"]
    assert len(data["players"]) > 500
