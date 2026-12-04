# Веб-приложение

[Быстрый старт](../README.md)

## Локальная языковая модель

Из каталога `belstat_crime_dataset` на Windows:

```powershell
.\setup_assistant.ps1
python .\run_web.py
```

Скрипт загружает Qwen3 4B Instruct (около 2,5 ГБ) и сервер llama.cpp в каталог `.llm` внутри проекта. Для установки на компьютере без Vulkan можно передать скрипту параметр `-Cpu`. При штатном запуске атлас автоматически поднимает локальный сервер модели на порту 8087 и останавливает его вместе с приложением.

Для уже запущенного совместимого сервера llama.cpp задайте `BELSTAT_LLM_URL` (адрес до `/v1`) и при необходимости `BELSTAT_LLM_MODEL` (по умолчанию `qwen3`). Модель получает текст вопроса, контекст и список территорий. Она возвращает параметры запроса в JSON. Статистика, формулы и данные карты обрабатываются кодом атласа. [Qwen3 4B Instruct](https://ollama.com/library/qwen3:4b-instruct-2507-q4_K_M) · [Документация llama.cpp](https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md)

## Обновление из портала Белстата

Из каталога сборщика:

```sh
cd belstat_crime_dataset/belstat_crime_dataset
python -m pip install -r requirements.txt
python -m belstat_dataset collect --indicator 10108000001 --indicator 10108000002 --no-cache --out data --db data/belstat_crime.sqlite
```

Для выгрузки всего раздела опустите оба параметра `--indicator`. Команда обращается к внешнему порталу. После успешного сбора обновите страницу атласа. Если сервер Белстата недоступен, комплектный атлас продолжает работать.

API сначала использует файл из переменной окружения `BELSTAT_DB`, затем проверяет пути сборщика и прежние пути приложения, затем открывает комплектную базу `resources/archive.sqlite`. Для новой выгрузки используйте отдельный файл. При явном указании несуществующей или повреждённой базы API возвращает ошибку 503. Пустая выборка возвращает пустые данные. Карта группирует наблюдения только по коду территории, индикатору и году среди годовых итогов; пропуски и неоднозначные значения остаются пустыми.

## Проверка

Из корня:

```sh
python -m pip install -r belstat_crime_dataset/belstat_backend/requirements.txt -r belstat_crime_dataset/belstat_crime_dataset/requirements.txt pytest httpx
python -m pytest -q belstat_crime_dataset
cd belstat_crime_dataset/web_app
npm ci
npm run lint
npm run build
```

FastAPI обслуживает `/api/atlas`, `/api/health`, `/api/facts`, `/api/territories`, `/api/indicators`, `/api/search` и `/api/stats/summary`. Next.js проксирует запросы к API по тому же адресу, что и страница. Для отдельного развёртывания задайте `BELSTAT_API_URL` до сборки Next.js. Параметры `limit` и `offset` позволяют читать большие выборки по частям.

Для дополнительного интерфейса Streamlit установите `streamlit`, `plotly`, `pandas` и зависимости API, затем выполните `python -m streamlit run belstat_crime_dataset/app.py` из корня.
