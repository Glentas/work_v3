"""Optional Streamlit viewer for the same database as the atlas API."""
from contextlib import closing
import sqlite3

import pandas as pd
import plotly.express as px
import streamlit as st

from belstat_backend.belstat_backend.main import database_path

st.set_page_config(page_title="Статистика преступности Беларуси", layout="wide")
st.title("Статистика преступности Беларуси")


def read(query, params=()):
    with closing(sqlite3.connect(database_path().as_uri() + "?mode=ro", uri=True)) as db:
        return pd.read_sql_query(query, db, params=params)


try:
    places = read("SELECT geo_code, name_ru FROM territories ORDER BY level, name_ru").set_index("geo_code")
    indicators = read("SELECT indicator_code, name_ru FROM indicators ORDER BY indicator_code").set_index("indicator_code")
    if places.empty or indicators.empty:
        st.info("В базе пока нет показателей или территорий.")
        st.stop()
    geo = st.sidebar.selectbox("Территория", places.index, format_func=places.name_ru.get)
    ind = st.sidebar.selectbox("Показатель", indicators.index, format_func=indicators.name_ru.get)
    data = read("""SELECT year, breakdown_value_ru, value, unit_name_ru FROM facts
        WHERE geo_code=? AND indicator_code=? ORDER BY year, breakdown_key""", (geo, ind))
    if data.empty:
        st.info("Для выбранного сочетания нет наблюдений.")
    else:
        data["breakdown_value_ru"] = data["breakdown_value_ru"].fillna("Всего")
        st.plotly_chart(px.line(data, x="year", y="value", color="breakdown_value_ru",
                                title=f"{indicators.at[ind, 'name_ru']} · {places.at[geo, 'name_ru']}"))
        st.dataframe(data)
except (sqlite3.Error, pd.errors.DatabaseError) as exc:
    st.error(f"Ошибка чтения базы: {exc}")
