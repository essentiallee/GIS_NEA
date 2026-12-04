# Alliance Protocol

A local MapLibre story about recorded NYC NEA funding and a clearly labeled
neighborhood reserve scenario. Figma design:
[GIS_Final](https://www.figma.com/design/PaYGMeDTtFoZWBah2SaZfV/GIS_Final).

## Preview locally

From this folder:

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

Open [the local preview](http://127.0.0.1:8000/). Serve over HTTP rather than
opening `index.html` directly, because the site fetches local JSON files.
MapLibre's library and style are loaded from unpkg, so internet access is needed.

## Inspect and rebuild the data

- Native VS Code notebook: [processing/workflow.ipynb](processing/workflow.ipynb)
- Assumptions: [processing/scenario-settings.json](processing/scenario-settings.json)
- Python/SQL explanation: [processing/README.md](processing/README.md)
- Editable writing: [content/chapters.json](content/chapters.json)
- Source notes and limitations: [data/README.md](data/README.md)

Select `.venv/bin/python` as the notebook kernel. Existing local source paths
are in ignored `processing/config.local.json`; see the example configuration
and processing guide when setting up another computer. VS Code's task menu
includes rebuild, query, and accounting-test tasks.

```sh
.venv/bin/python processing/pipeline.py
.venv/bin/python -m unittest discover -s processing -p 'test_*.py'
.venv/bin/python processing/query.py --file processing/sql/scenario_questions.sql
```

The pipeline preserves signed observed funding, performs financial and spatial
processing in Python/DuckDB, and exports website data plus audit reports.
Chapter 6 links map points to recipient-level floor gaps. Chapters 7–8 animate
accumulation and transfers automatically over five seconds when each chapter becomes active.
Reduced-motion settings show the final state. Neighborhood tabs compare Fort
Greene, the Red Hook-area NTA, Midtown–Times Square, and Flatbush.

## Original data sources

- [USAspending](https://www.usaspending.gov/): audited NEA recipient transactions,
  FY2022–FY2025. Obligations are not outlays or institutional operating budgets.
- [DCLA Cultural Organizations / NYC Open Data](https://data.cityofnewyork.us/d/u35m-9t32):
  supplied file dated October 22, 2026; used for the broader directory context.
- [NYC Department of City Planning / Census geography](https://data.cityofnewyork.us/City-Government/2020-Neighborhood-Tabulation-Areas-NTAs-/9nt8-h7nd):
  2020 NTA reference geography. Project boundaries are dissolved from the supplied 2020 tract shapefile, using its NTA codes and the historical assignments.
- [U.S. Census Geocoder](https://geocoding.geo.census.gov/):
  preserved batch response; no new geocoding is performed.
- [NEA FY2026 Congressional Budget Request](https://www.arts.gov/sites/default/files/NEA-FY26-Congressional-Budget-Request.pdf):
  policy context, separate from the NYC transaction comparisons.

An assumed $25,000 support floor is not a survival budget. The scenario does not
establish institutional survival, actual savings, verified partnerships, or a
causal explanation for changes in recorded funding.
