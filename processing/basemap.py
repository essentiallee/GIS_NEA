"""Prepare display-only borough outlines and shoreline water shading.

This does not alter analytical NTAs, recipient assignments, or funding.
Run with --refresh to download source snapshots; later runs use the cache.
"""
import argparse
import hashlib
import json
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

import geopandas as gpd
import pyproj
from shapely.geometry import box, mapping, Point
from shapely.ops import unary_union
from shapely import make_valid, union_all, intersection, difference

pyproj.network.set_network_enabled(False)
ROOT = Path(__file__).resolve().parents[1]
SOURCES = {
    'boroughs.geojson': 'https://data.cityofnewyork.us/resource/gthc-hcne.geojson?$limit=10',
    'hydrography.geojson': 'https://data.cityofnewyork.us/resource/pjs3-c3z5.geojson?$select=the_geom,name&$limit=5000',
    'estuary.geojson': 'https://hydro.nationalmap.gov/arcgis/rest/services/nhd/MapServer/12/query?f=geojson&where=1%3D1&outFields=GNIS_NAME%2CFTYPE&outSR=4326&geometry=-74.02%2C40.75&geometryType=esriGeometryPoint&inSR=4326&spatialRel=esriSpatialRelIntersects&geometryPrecision=6&maxAllowableOffset=3e-05',
    'counties.zip': 'https://www2.census.gov/geo/tiger/GENZ2024/shp/cb_2024_us_county_500k.zip'
}
EXTENT = [-75.0, 39.9, -72.6, 41.7]


def prepare_basemap(cache, destination, refresh=False):
    cache.mkdir(parents=True, exist_ok=True)
    for name, url in SOURCES.items():
        path = cache / name
        if refresh:
            urllib.request.urlretrieve(url, path)
        if not path.exists():
            raise FileNotFoundError(f'Missing {path}. Run this script with --refresh once.')

    # DCP boroughs exclude water, unlike the analytical tract source.
    boroughs = gpd.read_file(cache / 'boroughs.geojson').to_crs(2263)
    expected = {'Manhattan','Bronx','Brooklyn','Queens','Staten Island'}
    assert len(boroughs) == 5 and set(boroughs['boroname']) == expected
    boroughs.geometry = boroughs.geometry.make_valid().simplify(20, preserve_topology=True)

    # Nearby counties prevent New Jersey and Long Island from becoming "water".
    # Exclude Census's five NYC counties: use DCP's finer shoreline there instead.
    context = gpd.read_file('zip://' + str((cache / 'counties.zip').resolve()), bbox=tuple(EXTENT))
    context = context[~context['GEOID'].isin(['36005','36047','36061','36081','36085'])].to_crs(2263)
    context.geometry = context.geometry.make_valid().simplify(80, preserve_topology=True)
    region = gpd.GeoSeries([box(*EXTENT)],crs=4326).to_crs(2263).iloc[0]
    land = intersection(union_all(list(context.geometry) + list(boroughs.geometry),grid_size=1),region,grid_size=1)
    hydro = gpd.read_file(cache / 'hydrography.geojson').to_crs(2263)
    assert len(hydro) < 5000, 'Hydrography API limit reached; paginate before exporting.'
    hydro.geometry = hydro.geometry.make_valid().simplify(20, preserve_topology=True)
    estuary = gpd.read_file(cache / 'estuary.geojson').to_crs(2263)
    assert len(estuary) > 0, 'The Hudson estuary query returned no polygon.'
    estuary.geometry = estuary.geometry.make_valid().simplify(20,preserve_topology=True)
    # Explicit city water includes inland lakes and river areas omitted by
    # the generalized county coastline.
    water = union_all([difference(region,land,grid_size=1), intersection(union_all(list(hydro.geometry)+list(estuary.geometry),grid_size=1),region,grid_size=1)],grid_size=1)
    assert not water.is_empty and water.is_valid

    water_wgs = gpd.GeoSeries([water],crs=2263).to_crs(4326).iloc[0]
    water_wgs = make_valid(water_wgs).intersection(box(*EXTENT))
    if water_wgs.geom_type == 'GeometryCollection':
        water_wgs = unary_union([g for g in water_wgs.geoms if g.geom_type in ['Polygon','MultiPolygon']])
    # Geographic sanity checks, not financial or institutional analysis.
    for name, coords in [('Hudson River',(-74.02,40.75)),('Narrows',(-74.04,40.61))]:
        assert water_wgs.covers(Point(coords)), name + ' should be shaded water.'
    for name, coords in [('Times Square',(-73.9855,40.758)),('Fort Greene',(-73.9775,40.690)),
                         ('Newark',(-74.17,40.735)),('Hempstead',(-73.62,40.71))]:
        assert not water_wgs.covers(Point(coords)), name + ' should remain land.'

    features = [{
        'type':'Feature','geometry':mapping(water_wgs),
        'properties':{'kind':'water','name':'Shoreline water / regional display extent'}
    }]
    for row in boroughs.to_crs(4326).itertuples():
        features.append({
            'type':'Feature','geometry':mapping(row.geometry),
            'properties':{'kind':'borough','name':row.boroname}
        })
    destination.mkdir(parents=True,exist_ok=True)
    (destination / 'basemap.geojson').write_text(json.dumps(
        {'type':'FeatureCollection','features':features},separators=(',',':'),allow_nan=False))
    metadata = {
        'created_utc': datetime.now(timezone.utc).isoformat(),
        'purpose': 'Display only: no change to analytical NTAs, recipient assignments or dollars.',
        'water_method': 'Regional coastal water from DCP boroughs and Census context, augmented by NYC planimetric hydrography and the USGS Hudson estuary polygon. Context outside NYC is generalized.',
        'extent_wgs84': EXTENT,
        'overlay_precision_us_survey_feet': 1,
        'simplification_us_survey_feet': {'DCP_boroughs':20,'NYC_hydrography':20,'USGS_estuary':20,'Census_context':80},
        'sources': [{'url':url,'file':name,'sha256':hashlib.sha256((cache/name).read_bytes()).hexdigest()}
                    for name,url in SOURCES.items()]
    }
    (destination / 'basemap-sources.json').write_text(json.dumps(metadata,indent=2)+'\n')
    print('Prepared five boroughs and a shoreline water mask.')
    return metadata


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--cache',type=Path,default=ROOT/'processing/build/basemap-cache')
    parser.add_argument('--output-dir',type=Path,default=ROOT/'data')
    parser.add_argument('--refresh',action='store_true',help='Download fresh official source snapshots.')
    args=parser.parse_args()
    prepare_basemap(args.cache,args.output_dir,args.refresh)
