"""Rebuild the compact public-domain geographic input. Optional: uv run --with shapely prepare.py."""
import gzip
import hashlib
import json
from pathlib import Path
from urllib.request import Request, urlopen
from shapely.geometry import box, mapping, shape
from shapely import set_precision

ROOT = Path(__file__).resolve().parent
REV = 'f1890d9f152c896d250a77557a5751a93d494776'
BASE = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/' + REV + '/geojson/'
SHA256 = {
    'ne_10m_land.geojson': '1ac90796408bc6ad6911d69448485d3c4dbf2190370080368a09976e1c9f7416',
    'ne_10m_populated_places_simple.geojson': 'fd3fa867a320cbd5c5b6bb5bc550afeec2939fb2cef688e508007282a55ac42f',
}

def fetch(name):
    req = Request(BASE + name, headers={'User-Agent':'Folio instructional geography'})
    with urlopen(req, timeout=60) as response:
        value = response.read()
    if value.startswith(b'\x1f\x8b'):
        value = gzip.decompress(value)
    digest = hashlib.sha256(value).hexdigest()
    if digest != SHA256[name]:
        raise ValueError(f'Unexpected SHA-256 for {name}: {digest}')
    return json.loads(value), digest

def main():
    land, digest = fetch('ne_10m_land.geojson')
    area = box(17.5, 55.5, 32.5, 64.5)
    shapes = []
    for feature in land['features']:
        region = shape(feature['geometry']).intersection(area)
        if not region.is_empty:
            simple = set_precision(region.simplify(.001, preserve_topology=True), .0001)
            shapes.append({'type':'Feature','properties':{},'geometry':mapping(simple)})
    cities, city_digest = fetch('ne_10m_populated_places_simple.geojson')
    points = {f['properties']['name']:f['geometry']['coordinates'] for f in cities['features']
              if f['properties']['name'] in ('Tallinn','Helsinki') and f['properties'].get('adm0name') in ('Finland','Estonia')}
    if set(points) != {'Tallinn','Helsinki'}:
        raise ValueError('Expected the two named Natural Earth reference points')
    (ROOT / 'land.geojson').write_text(json.dumps({'type':'FeatureCollection','features':shapes},separators=(',',':'))+'\n')
    (ROOT/'geography.json').write_text(json.dumps({'revision':REV,'landSource':BASE+'ne_10m_land.geojson',
        'landSHA256':digest,'citiesSource':BASE+'ne_10m_populated_places_simple.geojson','citiesSHA256':city_digest,
        'cityCoordinates':points, 'landClipDegrees':[17.5,55.5,32.5,64.5],
        'simplificationDegrees':.001,'roundingDegrees':.0001},indent=2)+'\n')
if __name__ == '__main__':
    main()
