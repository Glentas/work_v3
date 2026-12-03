"""Build the bundled atlas from the pinned source files listed in SOURCES.md."""
import argparse
import hashlib
from dataclasses import dataclass
from itertools import combinations
import json
import re
import shutil
from uuid import uuid4
import sqlite3
import subprocess
import sys
import tempfile
from pathlib import Path

import pandas as pd
from shapely.affinity import scale
from shapely.geometry import shape

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "belstat_crime_dataset"))
from belstat_dataset.storage import write_sqlite

YEARS = tuple(range(2015, 2026))


@dataclass(frozen=True)
class Edition:
    year: int
    digest: str
    url: str
    section: int
    columns: tuple[int, ...]
    include_years: tuple[int, ...]


EDITIONS = (
    Edition(2018, "101aac5bb4b9fa860eb22dcc1dc118cf6a0c97d6c438d4738c8500f7a03c3a51",
            "https://web.archive.org/web/20200813115829id_/https://belstat.gov.by/upload/iblock/38e/38eb38be875c63bbb2cc350772689036.rar",
            9, tuple(range(2010, 2018)), (2016, 2017)),
    Edition(2024, "d5117616af2fe1448a9167d6c86245fd6bd79873018237a1955ad36e50f85aa3",
            "https://web.archive.org/web/20261017214239id_/https://www.belstat.gov.by/upload/iblock/bbb/n8x0ogexl0yf511cgmew6om3bv0wgr6g.pdf",
            12, (2015, *range(2018, 2024)), (2015, *range(2018, 2024))),
    Edition(2026, "217a26066b30b5f1f6dc61885c081728938a500206df2cd0c5b51b154dd5df09",
            "https://web.archive.org/web/20261019213513id_/https://www.belstat.gov.by/upload/iblock/580/ak5bwg5igfux0yggz5orfuqi5lvyhywm.pdf",
            12, (2015, *range(2020, 2026)), (2024, 2025)),
)
METRICS = (
    ("10108000001", "Число зарегистрированных преступлений", "случаев"),
    ("10108000002", "Уровень преступности на 100 000 человек населения", "на 100 тыс. жителей"),
)


def norm(name):
    return name.lower().replace("ё", "е").replace("район", "").replace(" ", "").strip()


def gazetteer(config):
    root = next(d for d in config["indicatorStructure"]["dimensions"] if d["code"] == "razrez_594")["nodes"][0]
    places = {}

    def visit(node, level, parent=None, region=None):
        code, name = node["code"], node["name"].strip()
        if level == 1:
            region = node
        key = norm(name)
        if key in places:
            raise ValueError(f"Ambiguous name: {name}")
        places[key] = dict(geo_code=code, name_ru=name, level=level, parent_code=parent,
                           region_code=region["code"] if region else None,
                           region_name_ru=region["name"] if region else None)
        if level < 2:
            for child in node["childrens"]:
                visit(child, level + 1, code, region)

    visit(root, 0)
    return places


def build_facts(text, places, edition):
    facts = []
    for table, (code, name, unit) in enumerate(METRICS, start=2):
        start = text.rindex(f"{edition.section}.{table}. Число зарегистрированных преступлений")
        end = text.index(f"{edition.section}.{table + 1}. ", start + 5)
        seen = set()
        for line in text[start:end].splitlines():
            fields = re.split(r"\s{2,}", line.strip())
            if len(fields) != len(edition.columns) + 1 or not re.fullmatch(r"[\d ]+", fields[-1]):
                continue
            place = places[norm(fields[0])]
            geo = place["geo_code"]
            if geo in seen:
                raise ValueError(f"Duplicate row: {geo}")
            seen.add(geo)
            for year, raw in zip(edition.columns, fields[1:]):
                if year not in edition.include_years:
                    continue
                value = int(raw.replace(" ", ""))
                facts.append(dict(fact_id=f"book-{code}-{geo}-{year}", indicator_code=code,
                                  indicator_name_ru=name, year=year, time_period=str(year), geo_code=geo,
                                  geo_name_ru=place["name_ru"], geo_level=place["level"],
                                  region_code=place["region_code"], region_name_ru=place["region_name_ru"],
                                  breakdown_key="priznak_460=517667" if table == 2 else "",
                                  breakdown_value_ru="Всего", unit_name_ru=unit, value=value,
                                  value_raw=str(value),
                                  source_window=f"Издание {edition.year}, таблица {edition.section}.{table}"))
        if len(seen) != 136:
            raise ValueError(f"Incomplete table {table} from {edition.year}: {len(seen)} rows")
    return facts


def project(lon, lat):
    return round((lon - 23.1) * 62, 1), round((56.25 - lat) * 104, 1)


def paths(geojson, names, places):
    result = []
    boundaries = {}
    for feature in geojson["features"]:
        place = names[feature["properties"]["id"]]
        record = places[norm(place["ru"])]
        geom = shape(feature["geometry"])
        if record["level"] == 2:
            boundaries[record["geo_code"]] = scale(geom.boundary, xfact=66, yfact=111, origin=(0, 0))
        polygons = geom.geoms if geom.geom_type == "MultiPolygon" else [geom]
        rings = []
        for polygon in polygons:
            for ring in [polygon.exterior, *polygon.interiors]:
                points = [project(x, y) for x, y in ring.coords]
                rings.append("M" + " ".join(f"{x:g},{y:g}" for x, y in points[:-1]) + "Z")
        result.append(dict(code=record["geo_code"], name=place["ru"], region=record["region_name_ru"],
                           path="".join(rings), neighbors=[]))
    if len({item["code"] for item in result}) != 119:
        raise ValueError("Incomplete district geometry")
    by_code = {item["code"]: item for item in result}
    buffered = {code: boundary.buffer(0.3) for code, boundary in boundaries.items()}
    # Distances are approximately in km. Tolerance accommodates generalized outlines.
    for (a, first), (b, second) in combinations(sorted(boundaries.items()), 2):
        if (first.distance(second) <= 0.3
                and first.intersection(buffered[b]).length >= 2
                and second.intersection(buffered[a]).length >= 2):
            by_code[a]["neighbors"].append(b)
            by_code[b]["neighbors"].append(a)
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ("pdf", "codes", "geometry", "names"):
        parser.add_argument(key, type=Path)
    parser.add_argument("--pdf-2018", type=Path, required=True)
    parser.add_argument("--pdf-2026", type=Path, required=True)
    args = parser.parse_args()
    sources = tuple(zip(EDITIONS, (args.pdf_2018, args.pdf, args.pdf_2026)))
    for edition, pdf in sources:
        if hashlib.sha256(pdf.read_bytes()).hexdigest() != edition.digest:
            raise ValueError(f"Expected the {edition.year} edition, volume 1: {pdf}")
    def load(path):
        return json.loads(path.read_text(encoding="utf-8-sig"))
    places = gazetteer(load(args.codes))
    geometry = paths(load(args.geometry), load(args.names)["territories"], places)
    with tempfile.TemporaryDirectory(dir=ROOT / "resources") as tmp:
        txt = Path(tmp) / "regions.txt"
        facts = []
        for edition, pdf in sources:
            subprocess.run(["pdftotext", "-layout", "-enc", "UTF-8", str(pdf), str(txt)], check=True)
            facts.extend(build_facts(txt.read_text(encoding="utf-8"), places, edition))
        used = {row["geo_code"] for row in facts}
        expected = {(code, year, geo) for code, _, _ in METRICS for year in YEARS for geo in used}
        actual = {(row["indicator_code"], row["year"], row["geo_code"]) for row in facts}
        if len(used) != 136 or actual != expected or len(facts) != len(expected):
            raise ValueError("Expected both indicators for all 136 territories in every year from 2015 to 2025")
        indicators = [
            dict(indicator_code=code, name_ru=name, year_min=min(YEARS), year_max=max(YEARS),
                 n_years_available=len(YEARS), n_facts=len(used) * len(YEARS),
                 portal_page=EDITIONS[-1].url)
            for code, name, _ in METRICS
        ]
        publications = [
            dict(title=f"Регионы Республики Беларусь, {edition.year} · Том 1",
                 url=edition.url, years=edition.include_years)
            for edition in EDITIONS
        ]
        territories = [place for place in places.values() if place["geo_code"] in used]
        db = Path(tmp) / "archive.sqlite"
        write_sqlite({k: pd.DataFrame(v) for k, v in dict(facts=facts, indicators=indicators,
                     territories=territories).items()}, db, meta={"publications": publications})
        with sqlite3.connect(db) as con:
            con.execute("PRAGMA journal_mode=DELETE")
        con.close()
        # Create the published file in its destination directory to inherit its ACL.
        published = ROOT / "resources" / f"{uuid4().hex}.tmp"
        try:
            shutil.copyfile(db, published)
            published.replace(ROOT / "resources/archive.sqlite")
        finally:
            published.unlink(missing_ok=True)
    (ROOT / "web_app/public/districts.json").write_text(json.dumps(geometry, ensure_ascii=False,
            separators=(",", ":")), encoding="utf-8")


if __name__ == "__main__":
    main()
