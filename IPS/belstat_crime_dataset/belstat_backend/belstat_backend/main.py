"""Read-only API for the Belarus crime atlas and the full collector catalogue."""
import json
import os
import sqlite3
from pathlib import Path
from typing import Optional

from fastapi import Depends, FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from .assistant import router as assistant_router

ROOT = Path(__file__).resolve().parents[2]
ARCHIVE = ROOT / "resources/archive.sqlite"
COUNT, RATE = "10108000001", "10108000002"
BOOK = "https://web.archive.org/web/20261017214239id_/https://www.belstat.gov.by/upload/iblock/bbb/n8x0ogexl0yf511cgmew6om3bv0wgr6g.pdf"
app = FastAPI(title="Атлас преступности Беларуси", version="3.0")
app.include_router(assistant_router)
app.add_middleware(CORSMiddleware, allow_origins=["http://localhost:3000", "http://127.0.0.1:3000"],
                   allow_methods=["GET", "POST"], allow_headers=["*"])


def database_path():
    if custom := os.environ.get("BELSTAT_DB"):
        return Path(custom).expanduser().resolve()
    for path in (ROOT / "belstat_crime_dataset/data/belstat_crime.sqlite",
                 ROOT / "data/belstat_crime.sqlite", ROOT / "belstat_backend/data/belstat_crime.sqlite",
                 Path("data/belstat_crime.sqlite"), Path("belstat_crime.sqlite")):
        if path.is_file():
            return path.resolve()
    return ARCHIVE


def database():
    path = database_path()
    db = None
    try:
        db = sqlite3.connect(path.as_uri() + "?mode=ro", uri=True, check_same_thread=False)
        db.row_factory = sqlite3.Row
        db.create_function("fold", 1, lambda s: (s or "").casefold().replace("ё", "е"))
        db.execute("BEGIN")
        yield db
    except sqlite3.Error as exc:
        raise HTTPException(503, "Не удалось прочитать базу статистики.") from exc
    finally:
        if db is not None:
            db.close()


def rows(db, sql, params=()):
    return [dict(row) for row in db.execute(sql, params)]


def listing(data):
    return {"data": data, "count": len(data)}


@app.get("/api/health")
def health(db=Depends(database)):
    db.execute("SELECT indicator_code, geo_code, value FROM facts LIMIT 1").fetchone()
    return {"status": "healthy", "database": "archive" if database_path() == ARCHIVE else "connected"}


@app.get("/api/stats/summary")
def summary(db=Depends(database)):
    facts, first, last = db.execute("SELECT count(*), min(year), max(year) FROM facts").fetchone()
    return {"data": {"total_observations": facts, "indicators_count": db.execute("SELECT count(*) FROM indicators").fetchone()[0],
                     "territories_count": db.execute("SELECT count(*) FROM territories").fetchone()[0],
                     "years_range": {"min": first, "max": last},
                     "top_indicators": rows(db, "SELECT indicator_code, name_ru, n_facts FROM indicators ORDER BY n_facts DESC LIMIT 5")}}


@app.get("/api/indicators")
def indicators(db=Depends(database)):
    return listing(rows(db, "SELECT * FROM indicators ORDER BY indicator_code"))


@app.get("/api/territories")
def territories(level: Optional[int] = None, db=Depends(database)):
    return listing(rows(db, "SELECT * FROM territories WHERE (? IS NULL OR level=?) ORDER BY level, name_ru", (level, level)))


@app.get("/api/facts")
def facts(indicator_code: Optional[str] = None, geo_code: Optional[str] = None,
          year: Optional[int] = None, limit: int = Query(200, ge=1, le=5000),
          offset: int = Query(0, ge=0), db=Depends(database)):
    return listing(rows(db, """SELECT * FROM facts
        WHERE (? IS NULL OR indicator_code=?) AND (? IS NULL OR geo_code=?) AND (? IS NULL OR year=?)
        ORDER BY year, geo_code, indicator_code, breakdown_key, fact_id LIMIT ? OFFSET ?""",
        (indicator_code, indicator_code, geo_code, geo_code, year, year, limit, offset)))


@app.get("/api/search")
def search(q: str = Query(min_length=1, max_length=150), db=Depends(database)):
    term = q.strip().casefold().replace("ё", "е")
    result = {}
    for table, code, columns in (("indicators", "indicator_code", "indicator_code AS code, name_ru"),
                                 ("territories", "geo_code", "geo_code, name_ru, level")):
        result[table] = rows(db, f"SELECT {columns} FROM {table} WHERE instr(fold(name_ru), ?) OR instr({code}, ?) ORDER BY name_ru LIMIT 10",
                             (term, term)) if term else []
    return {"data": result, "count": sum(map(len, result.values()))}


@app.get("/api/atlas")
def atlas(db=Depends(database)):
    # Do not sum categories, repeated units, or subannual periods into yearly totals.
    data = rows(db, """SELECT geo_code AS code, year,
          CASE WHEN COUNT(CASE WHEN indicator_code=? THEN 1 END)=1
               THEN MAX(CASE WHEN indicator_code=? THEN value END) END AS count,
          CASE WHEN COUNT(CASE WHEN indicator_code=? THEN 1 END)=1
               THEN MAX(CASE WHEN indicator_code=? THEN value END) END AS rate
        FROM facts WHERE time_period=CAST(year AS TEXT) AND geo_level IN (0,1,2)
          AND indicator_code IN (?,?) AND COALESCE(breakdown_key,'') IN ('','priznak_460=517667')
        GROUP BY geo_code, year ORDER BY geo_code, year""", (COUNT, COUNT, RATE, RATE, COUNT, RATE))
    archive = database_path() == ARCHIVE
    publications = []
    if archive:
        metadata = db.execute("SELECT value FROM meta WHERE key='publications'").fetchone()
        if metadata:
            publications = json.loads(metadata["value"])
    return {"observations": data, "territories": rows(db, """SELECT geo_code AS code, name_ru AS name,
            level, region_code AS region FROM territories WHERE level IN (0,1,2) ORDER BY name_ru"""),
            "source": {"title": "Регионы Республики Беларусь" if archive else "Портал открытых данных Белстата",
                       "url": (publications[-1]["url"] if publications else BOOK) if archive
                       else "https://dataportal.belstat.gov.by/osids/indicator-info/" + COUNT,
                       "archive": archive, "publications": publications}}
