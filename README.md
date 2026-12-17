# Alliance Protocol

This project is an interactive map of National Endowment for the Arts (NEA) funding in New York City. It compares federal fiscal years 2024 and 2025 using signed obligations from a filtered USAspending transaction extract. It also models how a hypothetical neighborhood reserve could supplement FY2025 support. Neighborhoods are grouped by NYC's 2020 Neighborhood Tabulation Areas (NTAs).

## Where to start

| I want to | Open |
| --- | --- |
| Find original sources, input files, record definitions, and exported data | [Data guide](data/README.md) |
| Follow each transformation from input to output | [Processing guide](processing/README.md) |
| Rebuild the data | [Pipeline entry point](processing/pipeline.py) and [example configuration](processing/config.example.json) |
| Follow the workflow in VS Code | [Processing notebook](processing/workflow.ipynb) |
| Change the reserve assumptions | [Scenario settings](processing/scenario-settings.json) |
| Edit chapter text | [Chapter content](content/chapters.json), then run the pipeline to regenerate [website text](data/chapters.json) |
| Trace a map or chart interaction | [Story controls](js/story.js), [scenario controls](js/scenario.js), and [site styles](css/site.css) |

## How the chapters use the data

| Chapter | What it displays | Where the data comes from |
| --- | --- | --- |
| 1 | DCLA directory locations colored by recorded discipline | The coordinate filter in `02_spatial.sql` and the directory export in `pipeline.py` |
| 2–3 | FY2024 and FY2025 recipient funding | Signed sums from `01_funding.sql`, with positive values used for column heights |
| 4–5 | Funding and recipient gains or losses grouped by NTA | Recorded NTA assignments in `02_spatial.sql` and change stacks in `pipeline.py` |
| 6 | FY2024 baseline bars and FY2025 support gaps for the FY2024-positive cohort | `04_support_gaps.sql` and the cohort export in `reserve_scenario.py` |
| 7 | Simulated FY2022–FY2024 contributions and neighborhood reserves | `05_reserve_contributions.sql` |
| 8 | Simulated FY2025 transfers and support before and after redistribution | Allocations and chart values prepared by `reserve_scenario.py` |

## Preview the website

Run this command from the repository root and open [the local preview](http://127.0.0.1:8000/).

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

The preview uses the checked-in JSON and GeoJSON files. The browser loads MapLibre from a CDN. Python and DuckDB are used when rebuilding or querying the data.
