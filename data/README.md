# Data sources and exports

## Input files

Set the input paths in [the processing configuration](../processing/config.example.json). The pipeline expects the first four files below in `source_dir`.

| Input | Source and role |
| --- | --- |
| `eligible_transactions.csv` | Filtered NEA assistance prime-award transactions with recipient UEI, action date, federal fiscal year, and signed obligation in cents. [USAspending](https://www.usaspending.gov/) |
| `organization_locations.csv` | One row per recipient UEI with the recipient name, first recorded address, and historical NTA assignment from the upstream preparation. [SMT Sandbox preparation script](https://github.com/essentiallee/SMT_Sandbox/blob/main/prepare.py) |
| `census_geocoder_response.csv` | Saved Census batch results keyed by recipient UEI. Contains match status and coordinates where available. The pipeline reuses this response. [U.S. Census Geocoder](https://geocoding.geo.census.gov/) |
| `observed_organization_year_cents.csv` | Accepted FY2022–FY2025 recipient totals in integer cents. Used to check the rebuilt annual totals against the upstream preparation. |
| `dcp_ct2020_wi.shp` and its shapefile sidecars | NYC DCP 2020 census tracts with `nta2020`, `ntaname`, and `boroname`. GeoPandas dissolves tracts sharing an NTA code into one area. Set the shapefile path in `tracts`. [NYC DCP census geography](https://www.nyc.gov/content/planning/pages/resources/datasets/census-tracts) |
| `DCLA_Cultural_Organizations_20261022.csv` | Supplied cultural organization directory snapshot. The filename records its October 22, 2026 date. Chapter 1 uses the recorded organization name, discipline, and coordinates. Set the path in `directory_csv`. [NYC Open Data dataset u35m-9t32](https://data.cityofnewyork.us/d/u35m-9t32) |

## How records were selected

The upstream `SMT_Sandbox/prepare.py` selected Assistance Listing 45.024 transactions in federal FY2022–FY2025 using the **recipient county**. The county FIPS codes are 36005, 36047, 36061, 36081, and 36085. It required a recipient UEI and excluded the placeholder name `MULTIPLE RECIPIENTS`. It picked the first transaction for each recipient by action date, using transaction ID to resolve ties, and held that address fixed across years. It used cached Census matches and the full tract boundaries to retain a single unambiguous NTA code where possible. [Upstream preparation](https://github.com/essentiallee/SMT_Sandbox/blob/main/prepare.py)

GIS_NEA starts with those prepared files. It uses one record per UEI for recipient comparisons and counts awards with signed obligation adjustments included. Federal fiscal years run from October 1 through September 30. Obligations measure recorded funding commitments. The Census coordinates locate recipient addresses. The directory is a separate dataset and its discipline categories describe directory records.

## What the current data contains

The build manifest records 2,139 transactions and 738 recipients. Signed net funding is $15,415,348.31 in FY2024 and $6,465,444.37 in FY2025. Those totals include $235,000.00 and $109,948.80 respectively for recipients without drawable coordinates. A missing point and a missing NTA are tracked separately. The 434 FY2024-positive recipients form the scenario cohort. [Build manifest](processing-manifest.json)

The DCLA snapshot contains 2,535 directory rows. The export keeps 2,268 rows whose longitude is between −74.3 and −73.6 and latitude is between 40.4 and 41.0. Rows are kept individually, including records that share a location. [Spatial SQL](../processing/sql/02_spatial.sql)

## Website files

| File | Contents and producer |
| --- | --- |
| [funding.json](funding.json) | Recipient and NTA funding, signed changes, summary counts, and change chart segments. Written by `pipeline.py`. |
| [story-ntas.geojson](story-ntas.geojson), [nyc-ntas.geojson](nyc-ntas.geojson) | The same 262 display NTA features with funding attributes and palette colors. Written by `pipeline.py` after 35-foot simplification and conversion to WGS84. |
| [dcla-organizations.geojson](dcla-organizations.geojson) | Directory points with row ID, name, and discipline. Written by `pipeline.py`. |
| [map-sources.json](map-sources.json) | Prepared map geometry, including funding footprints and earlier exploratory buffers and nearest-neighbor links. Written by `pipeline.py`. |
| [scenario.json](scenario.json) | Recipient-year contributions, eligibility, gaps, transfers, neighborhood totals, and map animation paths. Written by `reserve_scenario.py`. Money fields with a `_cents` suffix use integer cents. |
| [chapters.json](chapters.json) | Website copy derived from [chapter content](../content/chapters.json) with computed metrics refreshed by the build. |
| [processing-manifest.json](processing-manifest.json) | Build timestamp, input hashes, counts, totals, and assumptions at build time. Current website defaults are in `scenario.json` under `settings`. |
| [basemap.geojson](basemap.geojson), [basemap-sources.json](basemap-sources.json) | Water and borough outlines with source URLs and hashes. Written separately by `basemap.py`. |

The basemap combines NYC borough boundaries, NYC planimetric hydrography, surrounding land from 2024 Census county cartographic boundaries at 1:500,000, and a USGS National Hydrography Dataset Hudson estuary feature. These layers provide geographic context. [Basemap source records](basemap-sources.json)

The [processing guide](../processing/README.md) links each output to its calculation and local audit report.
