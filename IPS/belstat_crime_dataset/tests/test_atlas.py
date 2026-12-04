"""Regression checks for the bundled source and partial official updates."""
import json
import sys
from io import BytesIO
from pathlib import Path

import pandas as pd
from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "belstat_crime_dataset"))
from belstat_dataset.storage import read_sqlite, write_sqlite
sys.path.insert(0, str(ROOT / "belstat_backend"))
from belstat_backend.main import ARCHIVE, app
from belstat_backend import assistant


def test_assistant_regional_ranking_preserves_level_order_and_limit(monkeypatch):
    ranking = {"level": "regions", "order": "highest", "limit": 5}
    previous = {"intent": "rank", "year": 2023, "metric": "rate", "scope": "all",
                "direction": None, "ranking": ranking}

    def complete(request, timeout):
        body = json.loads(request.data)
        assert json.dumps(previous, ensure_ascii=False) in body["messages"][-1]["content"]
        plan = dict(previous, year=2024, evidence="в следующем году", clarification=None)
        return BytesIO(json.dumps({"choices": [{"message": {"content": json.dumps(plan)}}]}).encode())

    monkeypatch.setattr(assistant, "urlopen", complete)
    response = TestClient(app).post("/api/assistant/interpret", json={
        "text": "А в следующем году?", "year": 2025, "metric": "count", "previous": previous,
    })
    assert response.status_code == 200
    assert response.json() == dict(previous, year=2024, clarification=None)


def test_bundled_atlas_coverage_and_values(monkeypatch):
    monkeypatch.setenv("BELSTAT_DB", str(ARCHIVE))
    client = TestClient(app)
    response = client.get("/api/atlas")
    assert response.status_code == 200
    data = response.json()
    shapes = json.loads((ROOT / "web_app/public/districts.json").read_text(encoding="utf-8"))
    mapped = {item["code"] for item in shapes}
    assert len(shapes) == len(mapped) == 119
    neighbors = {item["code"]: set(item["neighbors"]) for item in shapes}
    assert not neighbors["919071"]
    assert "919187" in neighbors["919193"]  # Смолевичский и Минский районы
    assert "919217" in neighbors["919191"]  # Соседи из разных областей
    for code, adjacent in neighbors.items():
        assert adjacent <= mapped - {code, "919071"}
        assert all(code in neighbors[other] for other in adjacent)
    codes = {territory["code"] for territory in data["territories"]}
    assert len(codes) == 136 and mapped <= codes
    by_key = {(row["code"], row["year"]): row for row in data["observations"]}
    years = set(range(2015, 2026))
    assert set(by_key) == {(code, year) for code in codes for year in years}
    assert all(by_key[code, year]["rate"] is not None and by_key[code, year]["count"] is not None
               for code in codes for year in years)
    assert {year for book in data["source"]["publications"] for year in book["years"]} == years
    assert by_key["699961", 2016]["count"] == 92943
    assert by_key["699961", 2017]["rate"] == 909
    assert by_key["699961", 2023]["count"] == 85374
    assert by_key["699961", 2023]["rate"] == 930
    assert by_key["919217", 2023]["rate"] == 1463
    assert by_key["699961", 2024]["count"] == 73270
    assert by_key["699961", 2025]["count"] == 63929
    assert by_key["699961", 2025]["rate"] == 704
    assert client.get("/api/facts", params={"year": 2014}).json() == {"data": [], "count": 0}
    assert client.get("/api/facts", params={"limit": -1}).status_code == 422


def test_partial_replacement_preserves_other_years_and_levels(tmp_path):
    path = tmp_path / "test.sqlite"

    def fact(fact_id, year, level, value):
        return dict(fact_id=fact_id, indicator_code="metric", time_period=str(year),
                    year=year, geo_level=level, value=value)

    write_sqlite({"facts": pd.DataFrame([
        fact("old", 2022, 2, 10), fact("revised", 2023, 2, 20),
        fact("removed", 2023, 2, 99), fact("oblast", 2023, 1, 50),
    ])}, path)
    for _ in range(2):
        write_sqlite({"facts": pd.DataFrame([fact("revised", 2023, 2, 25)])}, path,
                     replace_indicator_codes=["metric"], year_from=2023, year_to=2023, geo_levels=[2])
    result = read_sqlite(path, "SELECT fact_id, value FROM facts ORDER BY fact_id")
    assert dict(zip(result.fact_id, result.value)) == {"old": 10, "revised": 25, "oblast": 50}
