# Python data preparation and query guide

The website reads prepared data. It does not perform spatial joins, choose examples,
calculate nearby counts, or create geographic buffers in JavaScript.

## What each tool does

- **Python** runs the steps, checks results, and writes the exports.
- **DuckDB + SQL** reads CSVs, joins recipient IDs, sums integer cents, sorts losses,
  groups neighborhoods, and stores a local database you can query again.
- **DuckDB Spatial** joins points to full NTA polygons, creates half-mile buffers,
  counts nearby records, and prepares proposed nearest-neighbor connections.
- **GeoPandas** reads the original tract shapefile and dissolves it into NTAs.
  Shapely geometry is used through GeoPandas. Display simplification occurs only
  after the full-resolution analytical geography is built.
- **JavaScript / MapLibre** draws the exported layers, handles scrolling and clicks,
  and animates heights and colors. Those animation calculations are presentation,
  not a second data-analysis pipeline.

## Starting inputs

This pipeline begins with the **previously audited eligible transactions**, not
unfiltered USAspending downloads. It retains those earlier inclusion decisions.
It checks the existing integer cents against transaction obligation amounts and
checks federal fiscal years against action dates. It never adds award summaries
or subawards to transaction totals.

It reuses the saved Census batch-geocoder response. It does **not** contact the
geocoder again or treat every automated match as a verified venue entrance.
Historical recipient names and NTA assignments come from the existing location
accounting table. The independent full-polygon spatial join is kept as an audit;
it does not silently overwrite historical assignments.

Required files:

1. `eligible_transactions.csv`, `organization_locations.csv`,
   `census_geocoder_response.csv`, and `observed_organization_year_cents.csv`.
2. Original `dcp_ct2020_wi.shp` and its `.dbf`, `.shx`, and `.prj` companions.
3. Raw `DCLA_Cultural_Organizations_20261022.csv`.
4. Editable chapter writing in `content/chapters.json`.

## Run locally

From the `GIS_NEA` folder:

```sh
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r processing/requirements.txt
python processing/pipeline.py --config processing/config.local.json
```

A local configuration file is set up on this computer. It is ignored by Git
because it contains local file paths. For a different computer, copy
`config.example.json` to `config.local.json` and update its three paths.
Relative paths are resolved from the configuration file's folder.

The first run downloads DuckDB's official spatial extension. Later runs reuse it.
Source data is read without modification. Validation finishes before web exports
are replaced. A failed validation leaves the previous web exports in place.

## Use the query tool

The pipeline builds `processing/build/analysis.duckdb`. The query helper opens it
in read-only mode. The database and extension cache are ignored by Git.

```sh
python processing/query.py --sql "SELECT * FROM accounting"
python processing/query.py --file processing/sql/research_questions.sql
python processing/query.py --sql "SELECT * FROM nearby_counts" --csv processing/build/nearby.csv
```

For example, this query answers which neighborhoods have the largest dollar
losses. A zero or negative FY2024 baseline produces no percentage estimate:

```python
import duckdb
con = duckdb.connect("processing/build/analysis.duckdb", read_only=True)
con.sql("""
    SELECT name,
           cents2024 / 100.0 AS fy2024_usd,
           cents2025 / 100.0 AS fy2025_usd,
           (cents2025-cents2024) / 100.0 AS change_usd,
           CASE WHEN cents2024 > 0 THEN 100.0*(cents2025-cents2024)/cents2024 END AS change_percent
    FROM nta_funding
    ORDER BY change_usd
""").show()
con.close()
```

Use `workflow.ipynb` directly in VS Code with the local `.venv` Python kernel.
All explanations are `#` comments inside Python code cells. Its final cells query
the resulting database directly.

## Important tables

| Table | One row represents |
|---|---|
| `transactions` | One audited eligible transaction, with signed integer cents |
| `annual_funding` | One recipient's FY2024 and FY2025 net funding |
| `recipients` | Recipient funding joined to historical location accounting |
| `accounting` | Annual totals split into located/unlocated amounts |
| `ntas` | A full-resolution neighborhood polygon in EPSG:2263 |
| `nta_assignment_audit` | A comparison of recorded and newly joined NTA codes |
| `nta_funding` | Signed funding totals grouped by recorded NTA |
| `directory_all` / `directory` | Raw directory records / coordinate-valid records |
| `directory_nta_candidates` | Directory records spatially joined to NTA polygons |
| `anchors` | Twelve mapped decline examples, one per rounded coordinate |
| `nearby_counts` | Number of directory records within each example's half-mile |
| `proposal_links` | Illustrative nearest-neighbor pairs, not observed partnerships |

## Geographic rules and checks

- Analysis uses EPSG:2263 in **US survey feet**. Half a mile is 2,640 feet.
- Point coordinates are interpreted as longitude, latitude using `always_xy`.
- The polygon join uses `ST_Covers`, so points on boundaries remain inspectable.
  All candidates are retained in the audit, including any multiple matches.
- Nearby counts use `ST_DWithin`; a spatial index is available on directory points.
  This replaces Python loops comparing every point pair.
- Anchor selection sorts by dollar decline, then name and ID; one example is
  retained per coordinate rounded to five decimal places. It is not random.
- DCLA duplicates and co-located records remain included. A count is a count of
  records, potentially including the anchor itself, not verified unique open venues.
- Projection is a documented change from the first web prototype's spherical
  distance. In the current inputs, Lincoln Center's nearby count changes from
  60 to 59. The other eleven counts agree.
- The export includes 82 NTAs with nonzero net funding in either year. The earlier 81-NTA graphic omitted Astoria (North)–Ditmars–Steinway, which has $0 in FY2024 and a −$5,000 FY2025 net adjustment. Including that NTA changes the displayed count, not the overall annual totals.
- Negative funding is retained. It is never converted to zero in analysis;
  upward map columns encode positive values and popups retain signed amounts.

Checks reject duplicate transaction/location/geocoder identifiers, missing
location-accounting records, mismatched dollar/cents or fiscal-year values,
differences from the accepted annual series, and unreconciled funding totals.
Unlocated recipients stay in the accounting. No location is invented.

## Exports

- `data/funding.json`: signed amounts, recipient metadata, selected examples, statistics.
- `data/map-sources.json`: ready-to-draw footprints, buffers, points, and proposal lines.
- `data/story-ntas.geojson`, `data/nyc-ntas.geojson`: display geography, simplified 35 feet.
- `data/dcla-organizations.geojson`: cleaned directory points.
- `data/chapters.json`: draft writing with key quantitative metrics refreshed.
- `data/processing-manifest.json`: counts, method, versions, input hashes, and audit summary.
- `processing/build/reports/`: accounting, NTA audit, unlocated records, nearby counts,
  neighborhood summaries, and columnar Parquet summaries.

The private local build database contains intermediate tables. GitHub Pages only
needs the public JSON/GeoJSON exports, not Python, DuckDB, or a database server.

## What is still outside this pipeline

It does not verify 2019–2025 institutional closures, establish a policy cause for
funding changes, join poverty estimates, measure visitor journeys, match DCLA
disciplines to NEA recipients, or calculate redistribution/survival outcomes.
Those remain explicit research or scenario steps.

## Documentation

- DuckDB Python API: https://duckdb.org/docs/1.4/clients/python/overview
- DuckDB Spatial: https://duckdb.org/docs/1.4/core_extensions/spatial/overview
- DuckDB Spatial functions: https://duckdb.org/docs/1.4/core_extensions/spatial/functions
- GeoPandas dissolve: https://geopandas.org/en/stable/docs/user_guide/aggregation_with_dissolve.html
- Census geocoder: https://geocoding.geo.census.gov/



## Venue rings and discipline colors (Chapters 1 and 7)

All 2,268 geolocated DCLA records are drawn as equal-size, single-outline rings. Color comes from the recorded DCLA discipline field, with 21 categories including Not recorded. The Python export supplies type colors and category record counts. Ring size changes only with zoom for legibility; it never represents funding, distance, density, or importance. Co-located records remain at their original coordinates and can overlap. There is no clustering, jitter, or invented venue location. The earlier ornamental concentric rings and squares have been removed from Chapter 1 and from the public data exports.

The website and Figma use the same type palette in Chapters 1 and 7. The full category key shows record counts, not a historical count of open venues and not discipline-specific NEA funding. The directory-to-NEA discipline linkage remains pending.

## Chapters 6–8: observed gaps and the reserve scenario

The new study replaces the earlier Chapter 6 buffer story and Chapter 7 directory
story. Those spatial tables remain available as historical exploratory work.
Chapters 1–5 keep their existing observations and visualizations.

### Follow the files in order

1. `sql/03_recipient_years.sql` creates one row per recipient and fiscal year,
   FY2022–FY2025. It sums signed transactions and records transaction counts.
   The accepted historical annual series is checked for all four years.
2. `sql/04_support_gaps.sql` fixes eligibility using positive FY2024 net funding.
   It keeps signed FY2025 amounts, creates a separate nonnegative modeled
   support column, and calculates a shortfall to the assumed floor.
3. `sql/05_reserve_contributions.sql` creates recipient-year contributions,
   retained support, annual NTA totals, cumulative reserves, and NTA budgets.
   Saving is rounded half up to a cent per recipient-year.
4. `reserve_scenario.py` assigns top-ups proportional to eligible shortfalls.
   It distributes leftover pennies by largest fractional remainders, breaking
   exact ties by recipient ID. It caps transfers at need and at each NTA pool.
5. The pipeline exports `data/scenario.json`, a self-contained DuckDB database,
   and CSV/Parquet reports. `js/scenario.js` displays prepared amounts, paths,
   and chart fractions. Its five-second animations interpolate presentation
   states; they do not run a second financial model.

### Explicit assumptions

Settings live in `processing/scenario-settings.json`. The default floor is
$25,000 and the set-aside is 30%. This study fixes contribution years to
FY2022–FY2024, the eligibility year to FY2024, and the shock year to FY2025.

- Observed signed obligations are never overwritten. For the scenario only,
  modeled support is `max(0, annual net obligations)`. Negative adjustments
  are not interpreted as operating debt or a verified deficit.
- All recipients with positive modeled support in a contribution year may
  contribute, including donors who are not in the FY2024 recipient cohort.
  Continued ability to contribute is assumed; historical operating status is
  not independently verified.
- Eligibility for top-ups requires positive FY2024 net funding. FY2025 entrants
  are not added retrospectively to this cohort.
- NTA assignments remain the historical recorded assignments. We do not model
  relocations, reassign donors over time, or treat a recipient address as the
  location of every public program.
- No interest, earlier withdrawals, administrative fees, other revenue,
  inflation adjustment, grant-payment timing, or cross-NTA transfers are
  modeled. The scenario is not evidence that actual awards could be banked or
  redistributed under grant terms.
- Unassigned NTAs never share a single generic pool. Their modeled
  contributions and shortfalls are reported separately and receive no
  neighborhood transfers. Assigned recipients without drawable coordinates
  remain in their NTA's accounting but cannot appear as map points.
- An assumed support floor is not a verified survival cost. We have no complete
  operating budgets or institutional closure data. A missing transaction-year
  means no record in this extract, not proof of no funding from other sources.

### Why these three core examples?

Midtown–Times Square has the largest signed dollar decline among the compared
NTA funding series. Carroll Gardens–Cobble Hill–Gowanus–Red Hook has a pool that
barely covers modeled floor gaps; its result cannot be attributed to Red Hook
alone. Flatbush illustrates an insufficient reserve. These are purposive,
contrasting cases, not a random sample or a citywide causal finding.

With the current inputs and defaults:

| NTA | Reserve | Eligible floor gaps | Covered |
|---|---:|---:|---:|
| Carroll Gardens–Cobble Hill–Gowanus–Red Hook | $521,389.50 | $510,000 | 100% |
| Midtown–Times Square | $1,564,330.20 | $675,000 | 100% |
| Flatbush | $15,000 | $50,000 | 30% |

### Display selection is separate from the complete model

Chapter 6 includes all 434 cohort records in expandable NTA groups, with eight unassigned records kept separately. Count clusters link map selections to chart groups. Bars stop at the assumed floor; detail cards retain full amounts.

Chapter 7 represents every contributor with positive simulated savings in FY2022–24. Chapter 8 lists every FY2024-positive cohort recipient, including those already above the floor. Mapped records receive numbered points; shared addresses use grouped labels and a popup selector. Unlocated records remain in the model. No display sample cap is applied. Motion paths are schematic allocation links, not travel routes or verified partnerships. The pool anchor is an NTA representative point, not a bank address.

Chapter 6's comparison bars use FY2024 support: green is positive net support, gray is the remaining gap to the assumed floor, and labels retain the full support amount / floor. FY2025 support, shortfall, map shades and group counts remain explicitly labeled as FY2025. Changing the baseline bar display does not change the FY2025 allocation model.

### Accounting checks and saved reports

The pipeline checks all four observed years against the accepted series;
contribution + retained support = modeled support; every transfer is between
zero and recipient need; NTA transfers equal available amounts; and no
ineligible or unassigned recipient receives a top-up. Source hashes and settings
are recorded in `data/processing-manifest.json`.

Reports in `processing/build/reports` include `recipient_years.csv`,
`support_gaps.csv`, `reserve_contributions.csv`, `nta_reserve_history.csv`,
`nta_scenario_budget.csv`, and `scenario_allocations.csv` / `.parquet`.
Saving's earlier cost is visible in the notebook and Chapter 7: recipients at
or above the assumed floor before contributing may fall below it afterward.

Run the allocator tests and a read-only comparison query:

```sh
.venv/bin/python -m unittest discover -s processing -p 'test_*.py'
.venv/bin/python processing/query.py --file processing/sql/scenario_questions.sql
```

`workflow.ipynb` is a native VS Code notebook. All explanations use `#`
comments. Open it with the local `.venv` kernel and run the cells in order.

Chapter 6 exports `cohort_groups`: every FY2024-positive recipient, grouped by NTA with DuckDB counts. Python prepares the Chapter 5 NTA hue, dark below-floor color, light sufficient-support color, and sorted recipient IDs. All 434 records stay in the chart, including eight in a separate unassigned group. The browser only expands groups, renders prepared bars, and zooms to existing coordinates; it does not recalculate financial amounts or assign neighborhoods.

Chapter 6 count markers use fixed NTA groups, polygon-interior anchor coordinates, and full NTA bounds prepared by DuckDB/Python. They total 426 assigned cohort recipients across 80 NTAs; eight unassigned records stay in the chart. Screen-space label separation adds anchor links without changing any data coordinates. Selecting a count opens its NTA chart group and fits the map to the neighborhood; chart headings perform the same zoom.

Chapters 7–8 offer every one of the 262 boundary NTAs through a citywide polygon map and an accessible NTA selector. Midtown–Times Square, the Red Hook-area NTA, and Flatbush remain the core shortcuts. Other historical cases, including Fort Greene, use the same rules. NTAs with no assigned NEA records receive explicit zero-record cases and no inferred transfers. The chart uses one common dollar scale across all selectable examples.
