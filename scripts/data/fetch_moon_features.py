## Writes the Gazetteer entries behind src/js/data/moon-features.js to tests/fixtures. Run once, by
## hand. Source: USGS Gazetteer of Planetary Nomenclature (https://planetarynames.wr.usgs.gov/),
## centre-point shapefile of the Moon, described by its metadata as public domain. The archive is
## read in memory and never extracted. Only its .dbf attribute table is used (stdlib only).
import argparse
import datetime
import io
import json
import pathlib
import struct
import urllib.request
import zipfile

URL = 'https://asc-planetarynames-data.s3.us-west-2.amazonaws.com/MOON_nomenclature_center_pts.zip'
OUT = pathlib.Path(__file__).resolve().parents[2] / 'tests' / 'fixtures' / 'moon-features.json'

NAMES = [
    'Mare Imbrium', 'Mare Serenitatis', 'Mare Tranquillitatis', 'Mare Crisium', 'Mare Fecunditatis',
    'Mare Nectaris', 'Mare Nubium', 'Mare Humorum', 'Mare Cognitum', 'Mare Insularum',
    'Mare Vaporum', 'Sinus Medii', 'Mare Frigoris', 'Sinus Iridum', 'Sinus Roris',
    'Lacus Somniorum', 'Mare Humboldtianum', 'Mare Marginis', 'Mare Smythii', 'Mare Undarum',
    'Mare Orientale', 'Oceanus Procellarum', 'Tycho', 'Copernicus', 'Kepler', 'Aristarchus',
    'Proclus', 'Langrenus', 'Plato', 'Grimaldi',
]


def read_dbf(data):
    count, header_size, record_size = struct.unpack('<IHH', data[4:12])
    fields, pos = [], 32
    while data[pos] != 0x0D:
        name = data[pos:pos + 11].split(b'\0')[0].decode('ascii')
        fields.append((name, data[pos + 16]))
        pos += 32
    for i in range(count):
        at = header_size + i * record_size + 1
        row = {}
        for name, length in fields:
            row[name] = data[at:at + length].decode('utf-8', 'replace').strip()
            at += length
        yield row


def feature(row):
    east = lambda lon: round((float(lon) + 180) % 360 - 180, 4)
    return {
        'name': row['clean_name'],
        'lon': east(row['center_lon']),
        'lat': round(float(row['center_lat']), 4),
        'diameterKm': float(row['diameter']),
        ## Bounding box in degrees; its width is in longitude, not arc.
        'box': {
            'lonWidth': round((float(row['max_lon']) - float(row['min_lon'])) % 360, 4),
            'latHeight': round(float(row['max_lat']) - float(row['min_lat']), 4),
        },
        'link': row.get('link', ''),
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--zip', type=pathlib.Path, help='use a downloaded copy of the archive')
    args = parser.parse_args()
    if args.zip:
        raw = args.zip.read_bytes()
    else:
        request = urllib.request.Request(URL, headers={'User-Agent': 'planetarium-fixture-fetcher/1.0'})
        with urllib.request.urlopen(request, timeout=30) as response:
            raw = response.read()
    with zipfile.ZipFile(io.BytesIO(raw)) as archive:
        name = next(n for n in archive.namelist() if n.lower().endswith('.dbf'))
        rows = {row['clean_name']: row for row in read_dbf(archive.read(name)) if row['clean_name'] in NAMES}
    missing = [n for n in NAMES if n not in rows]
    if missing:
        raise SystemExit(f'not found: {missing}')
    OUT.write_text(json.dumps({
        'source': 'USGS Gazetteer of Planetary Nomenclature, ' + URL,
        'retrieved': datetime.date.today().isoformat(),
        'datum': 'Moon 2000, sphere of 1737.4 km; longitude east positive',
        'features': [feature(rows[n]) for n in NAMES],
    }, indent=1) + '\n', encoding='utf-8')


if __name__ == '__main__':
    main()
