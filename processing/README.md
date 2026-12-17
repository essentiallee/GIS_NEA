# Processing guide

Run commands from the repository root. Start with the [data guide](../data/README.md) for the source files and upstream selection rules.

## Set up and run

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r processing/requirements.txt
cp -n processing/config.example.json processing/config.local.json
```

Edit `processing/config.local.json`. Set `source_dir` to the folder containing the four upstream CSVs, `tracts` to the tract shapefile, and `directory_csv` to the directory snapshot. Relative paths resolve from the configuration file's folder. Keep the tract shapefile sidecars together.

```sh
.venv/bin/python processing/pipeline.py
```

The pipeline can download the DuckDB Spatial extension on its first run. It stages the build, checks the accounting, and then writes website exports to `data/`, reports to `processing/build/reports/`, and the query database to `processing/build/analysis.duckdb`. Use `--config` for a different input configuration or `--output-dir` for a different website export folder. The database and reports still go to `processing/build/` when using `--output-dir`.

In VS Code, open [workflow.ipynb](workflow.ipynb), select the local `.venv` kernel, and run the cells in order to inspect the same workflow.

## Follow the processing steps

| Step | Code | What it does | Where to inspect the result |
| --- | --- | --- | --- |
| 1. Load inputs | [pipeline.py](pipeline.py), `load_config` and `run_pipeline` | Resolve paths, read the upstream inputs, parse the headerless geocoder response, and load DuckDB Spatial. | `processing-manifest.json` gives input hashes and the DuckDB version. |
| 2. Calculate observed funding | [01_funding.sql](sql/01_funding.sql) | Sum signed transaction cents per UEI for FY2024 and FY2025. Calculate change as FY2025 minus FY2024. Join names, recorded NTAs, and cached coordinates by UEI. Keep Census matches within the project coordinate bounds. | `annual_funding.parquet`, `accounting.csv`, `unlocated_recipients.csv` |
| 3. Build and check geography | [pipeline.py](pipeline.py) and [02_spatial.sql](sql/02_spatial.sql) | Project tracts and points to EPSG:2263 in US survey feet. Repair invalid tract geometry if needed, dissolve tracts by `nta2020`, and audit matches with `ST_Covers` using full polygons. Sum funding by recorded NTA. | `nta_assignment_audit.csv`, `nta_funding.csv` and `.parquet` |
| 4. Prepare directory points and exploratory proximity data | [02_spatial.sql](sql/02_spatial.sql) | Filter directory coordinates, retain source row identity, and record NTA candidates. Select up to 12 mapped recipient declines by dollar change, with one record per coordinate rounded to five decimals. Count directory rows within 2,640 US survey feet using `ST_DWithin` and prepare nearest-anchor links. | `nearby_counts.csv`, tables `directory_nta_candidates`, `anchors`, `buffers`, and `proposal_links` |
| 5. Prepare Chapters 1–5 | [pipeline.py](pipeline.py), `export_web` and `export_change_chart` | Simplify NTA display boundaries by 35 feet and export WGS84 geometry. Prepare recipient columns and NTA change stacks. Sum decreases and increases separately so gains minus losses equals the signed NTA change. | `nta_change_stacks.csv`, `funding.json`, `map-sources.json`, and the GeoJSON exports |
| 6. Build the four-year ledger | [03_recipient_years.sql](sql/03_recipient_years.sql) | Create one row per recipient and year for FY2022–FY2025. Store signed net obligations, transaction count, and modeled support as separate fields. A year without a record in the extract has zero obligations and zero transactions. | `recipient_years.csv` |
| 7. Set eligibility and measure gaps | [04_support_gaps.sql](sql/04_support_gaps.sql) | Fix eligibility at positive FY2024 net obligations. Measure each eligible recipient's FY2025 modeled support gap to the assumed floor. | `support_gaps.csv` |
| 8. Build neighborhood reserves | [05_reserve_contributions.sql](sql/05_reserve_contributions.sql) | Calculate annual amounts saved and retained per recipient, then sum contributions and eligible need by recorded NTA. | `reserve_contributions.csv`, `nta_reserve_history.csv`, `nta_scenario_budget.csv` |
| 9. Allocate and export | [reserve_scenario.py](reserve_scenario.py), `allocate_topups` and `build_scenario` | Allocate each NTA's available reserve across eligible shortfalls, check totals, and prepare cohort groups, paired chart values, map points, and animation paths. | `scenario_allocations.csv` and `.parquet`, [scenario.json](../data/scenario.json) |

Report filenames above are relative to `processing/build/reports/` unless linked or identified as website exports. The NTA audit retains every polygon candidate, including boundary matches. The historical NTA code remains the grouping key for observed funding and the reserve scenario. Nearby counts include co-located directory rows. The buffer and nearest-anchor outputs support exploratory analysis. Chapters 6–8 use the reserve scenario.

## Reserve calculations

The defaults in [scenario-settings.json](scenario-settings.json) are a $25,000 assumed support floor and a 30% set-aside in FY2022–FY2024.

1. **Modeled support** is the larger of zero and the recipient's signed net obligations for the year. The signed value stays in the observed ledger.
2. **Contributions** are 30% of modeled support, rounded half up to a cent for each recipient and contribution year. Retained support is modeled support minus the contribution. A contributor can have positive support in FY2022 or FY2023 and still fall outside the FY2024 recipient cohort.
3. **Eligible need** is the larger of zero and $25,000 minus FY2025 modeled support for a recipient with positive FY2024 net obligations.
4. **Available funds** are the smaller of the NTA reserve and its total eligible need. Each eligible recipient receives the same fraction of their positive shortfall. Leftover cents go to the largest fractional remainders, with recipient UEI resolving ties.
5. **After-transfer support** adds the transfer to FY2025 modeled support. The Chapter 8 NTA comparison sums support across all recorded recipients in the area, while transfers go to the eligible subset.

Recipients coded `UNMAPPED` remain in the ledger and receive zero neighborhood transfers. Pools use recorded NTA codes and stay within each NTA. The simulation assumes a fixed address and excludes interest, fees, other revenues, and payment timing. The floor is an assumed grant-support benchmark. Transfer paths show the model's allocation.

## Trace what the website displays

- **Chapter 6** groups all 434 FY2024-positive recipients. The bar shows FY2024 support in the NTA color against the assumed floor, with any gap in gray. The map shades and group counts show FY2025 gaps. These are different measures prepared in `reserve_scenario.py`.
- **Chapter 7** shows contributing recipients and reserve accumulation across FY2022–FY2024. The year ledger also counts recipients whose retained support falls below the floor after saving.
- **Chapter 8** shows FY2025 support, top-ups, and remaining gaps for the FY2024-positive cohort. Its NTA comparison uses a common dollar scale and displays 91 NTAs with assigned records. The three shortcuts and default area are read from the scenario settings. [Scenario display code](../js/scenario.js)

## Check the build

The pipeline checks unique transaction, location, and geocoder IDs, agreement between dollar amounts and integer cents, fiscal year labels, and annual totals against the accepted series. It checks that located plus unlocated funding equals the observed total and that recorded NTA totals reconcile. The reserve checks reconcile contributions, retained support, available funds, and recipient transfers.

```sh
.venv/bin/python processing/query.py --sql "SELECT * FROM accounting"
.venv/bin/python processing/query.py --file processing/sql/research_questions.sql
.venv/bin/python processing/query.py --file processing/sql/scenario_questions.sql
.venv/bin/python -m unittest discover -s processing -p 'test_*.py'
```

The [query tool](query.py) opens the built database read-only and accepts `--csv path.csv` to save a result.

## Rebuild the basemap separately

[basemap.py](basemap.py) combines the borough and water sources into display geometry. It writes `data/basemap.geojson` and its source manifest. Run the first command to use cached inputs or the second to download the sources again. The cache lives in `processing/build/basemap-cache/`.

```sh
.venv/bin/python processing/basemap.py
.venv/bin/python processing/basemap.py --refresh
```
