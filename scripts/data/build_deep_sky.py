## Packs the deep-sky objects into public/data/deep-sky/objects.json. Offline and deterministic.
## Inputs: data/sources/openngc (rows.csv, selection.json, overrides.json) and data/hyg_v42.csv.
## A value that is missing stays null. The one exception is deep_sky_distances.json: approximate
## distances without a recorded source, marked 'approximate' in the output.
import csv
import hashlib
import json
import math
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SOURCE_DIR = ROOT / 'data' / 'sources' / 'openngc'
STARS = ROOT / 'data' / 'hyg_v42.csv'
OUT_DIR = ROOT / 'public' / 'data' / 'deep-sky'
APPROXIMATE_PC = json.loads(
    (Path(__file__).parent / 'deep_sky_distances.json').read_text(encoding='utf-8'))['parsecs']

REST_LIMITS = (6.5, 8.5)
PARALLAX_TYPES = {'OCl', '*Ass', 'PN'}
MIN_PARALLAX_MAS = 0.5
FIXED_TYPES = {
    'GCl': 'globular', 'OCl': 'open', '*Ass': 'open', 'HII': 'nebula', 'Neb': 'nebula', 'EmN': 'nebula',
    'RfN': 'reflection', 'PN': 'planetary', 'SNR': 'remnant', 'DrkN': 'dark', '**': 'stars', 'Other': 'stars',
}
NUMERIC = {'MajAx', 'MinAx', 'PosAng', 'B-Mag', 'V-Mag'}


def number(text):
    return float(text) if text not in (None, '') else None


def output_id(name):
    match = re.fullmatch(r'(NGC|IC|C|B)0*(\d+)', name)
    return match[1] + match[2] if match else name


def sexagesimal(text):
    sign = -1 if text.startswith('-') else 1
    whole, minutes, seconds = text.lstrip('+-').split(':')
    return sign * (int(whole) + int(minutes) / 60 + float(seconds) / 3600)


def spaced(name):
    match = re.fullmatch(r'(NGC|IC)0*(\d+)(.*)', name)
    return f'{match[1]} {match[2]}{match[3]}' if match else name


def object_type(row, sources):
    kind = row['Type']
    if kind == 'G':
        if row['Hubble'].startswith('S0'):
            return 'lenticular'
        return 'elliptical' if row['Hubble'].startswith('E') else 'spiral'
    if kind == 'Cl+N':
        ## Source 9 is the nebula catalogue: then the axes are the nebula's.
        return 'nebula' if sources.get('MajAx') == '9' else 'open'
    if kind not in FIXED_TYPES:
        raise ValueError(f'{row["Name"]}: unknown type {kind}')
    return FIXED_TYPES[kind]


def load_rows(source_dir):
    source = json.loads((source_dir / 'SOURCE.json').read_text(encoding='utf-8'))
    data = (source_dir / 'rows.csv').read_bytes().replace(b'\r\n', b'\n')
    if hashlib.sha256(data).hexdigest() != source['rowsSha256Lf']:
        raise ValueError('rows.csv does not match SOURCE.json')
    return source, list(csv.DictReader(data.decode('utf-8').splitlines(), delimiter=';'))


def choose(rows, selection):
    """(id, row) for every object: Messier numbers in order, then the listed others."""
    by_name = {r['Name']: r for r in rows}
    messier = {int(n): by_name[name] for n, name in selection['messierRows'].items()}
    for row in rows:
        if row['M'] and row['Type'] != 'Dup':
            messier.setdefault(int(row['M']), row)
    aliased = {int(a[1:]) for names in selection['aliases'].values() for a in names if re.fullmatch(r'M\d+', a)}
    missing = [n for n in range(1, 111) if n not in messier and n not in aliased]
    if missing:
        raise ValueError(f'Messier numbers missing: {missing}')
    chosen = [(f'M{n}', messier[n]) for n in sorted(messier) if n not in aliased]
    for name in selection['ids']:
        if name not in by_name:
            raise ValueError(f'{name} is not in rows.csv')
        chosen.append((output_id(name), by_name[name]))
    return chosen


def apply_overrides(chosen, overrides):
    rows = {oid: dict(row) for oid, row in chosen}
    seen = set()
    for entry in overrides:
        key = (entry['id'], entry['field'])
        if entry['id'] not in rows or entry['field'] not in NUMERIC or key in seen:
            raise ValueError(f'bad override {key}')
        for required in ('reason', 'source', 'url', 'retrieved'):
            if not entry.get(required):
                raise ValueError(f'override {key} has no {required}')
        seen.add(key)
        rows[entry['id']][entry['field']] = '' if entry['value'] is None else str(entry['value'])
    return [(oid, rows[oid]) for oid, _ in chosen]


def load_labels(source_dir):
    data = json.loads((source_dir / 'labels.json').read_text(encoding='utf-8'))
    for entry in [*data['names'], *data['types']]:
        if entry['source'] != 'openngc' and entry['source'] not in data['sources']:
            raise ValueError(f'{entry["id"]}: unknown source {entry["source"]}')
    return {'names': {e['id']: e for e in data['names']}, 'types': {e['id']: e['type'] for e in data['types']}}


def load_stars(path):
    """Unit vector and magnitude of every star to the deeper limit, Sun excluded."""
    stars = []
    with path.open(newline='', encoding='utf-8') as fh:
        for row in csv.DictReader(fh):
            mag = float(row['mag'])
            if row['id'] == '0' or mag > REST_LIMITS[-1]:
                continue
            stars.append((*unit(float(row['ra']), float(row['dec'])), mag))
    return stars


def unit(ra_hours, dec_deg):
    ra, dec = math.radians(ra_hours * 15), math.radians(dec_deg)
    return math.cos(dec) * math.cos(ra), math.cos(dec) * math.sin(ra), math.sin(dec)


def rest_magnitudes(v, ra, dec, radius_arcmin, stars):
    """Magnitude of the light left once the catalog stars inside the cluster are taken out."""
    x, y, z = unit(ra, dec)
    edge = math.cos(math.radians(radius_arcmin / 60))
    inside = [mag for sx, sy, sz, mag in stars if sx * x + sy * y + sz * z >= edge]
    out = []
    for limit in REST_LIMITS:
        left = 10 ** (-0.4 * v) - sum(10 ** (-0.4 * m) for m in inside if m <= limit)
        out.append(round(-2.5 * math.log10(left), 2) if left > 0 else None)
    return out


def names_of(oid, row, selection, label):
    common = [n.strip() for n in row['Common names'].split(',') if n.strip()]
    if label:
        common = list(dict.fromkeys([label['name'], *label['aliases'], *common]))
    aliases = list(selection['aliases'].get(oid, []))
    name = row['Name']
    if re.match(r'(NGC|IC)\d', name) and oid.startswith('M'):
        aliases.append(spaced(name))
    for column, prefix in (('NGC', 'NGC'), ('IC', 'IC')):
        aliases += [spaced(prefix + n) for n in row[column].split(',') if n]
    caldwell = re.findall(r'(?:^|,)C 0*(\d+)(?=,|$)', row['Identifiers'])
    if re.fullmatch(r'C\d{3}', name):
        caldwell.append(str(int(name[1:])))
    caldwell += re.findall(r'Caldwell (\d+) refers to both', row['OpenNGC notes'])
    aliases += [f'C {n}' for n in caldwell]
    aliases += common[1:]
    own = {oid, spaced(oid)}
    return (common[0] if common else None), [a for a in dict.fromkeys(aliases) if a not in own]


def pack(oid, row, selection, labels, stars):
    sources = dict(part.split(':', 1) for part in row['Sources'].split('|') if ':' in part)
    kind = labels['types'].get(oid) or object_type(row, sources)
    ra, dec = sexagesimal(row['RA']), sexagesimal(row['Dec'])
    maj, minor, pa = number(row['MajAx']), number(row['MinAx']), number(row['PosAng'])
    if maj is not None and minor is None:
        minor = maj
    if maj is None:
        minor = None
    ## A pair given the wrong way round in the source would turn the ellipse by 90 degrees.
    if maj is not None and (maj <= 0 or minor <= 0 or minor > maj):
        raise ValueError(f'{oid}: bad axes {maj} x {minor}')
    if pa is not None:
        pa = pa % 180
    b, v = number(row['B-Mag']), number(row['V-Mag'])
    if v is not None:
        if b is not None and not -0.5 <= round(b - v, 3) <= 2.0:
            raise ValueError(f'{oid}: B-V = {b - v:.2f}; it needs an override')
        mag, band, estimate = v, 'V', v
    elif b is not None:
        mag, band = b, 'B'
        estimate = round(b - 0.8, 2) if kind in ('spiral', 'elliptical', 'lenticular') else b
    else:
        mag = band = estimate = None
    rest = None
    if kind in ('open', 'globular'):
        rest = [None, None]
        if v is not None and maj is not None:
            rest = rest_magnitudes(v, ra, dec, math.sqrt(maj * minor) / 2, stars)
    parallax = number(row['Pax'])
    distance = None
    if kind != 'stars' and row['Type'] in PARALLAX_TYPES and parallax is not None and parallax >= MIN_PARALLAX_MAS:
        distance = round(1000 / parallax, 1)
    ## Without a parallax, an approximate value; the app must not say where it comes from.
    measured = distance is not None
    if not measured:
        distance = APPROXIMATE_PC.get(oid)
    name, aliases = names_of(oid, row, selection, labels['names'].get(oid))
    con = 'Ser' if row['Const'] in ('Se1', 'Se2') else row['Const']
    glow = 'none' if oid in selection['glowNone'] or kind in ('dark', 'stars', 'starcloud') else 'disc'
    values = [ra, dec, maj, minor, pa, mag, estimate, distance]
    if any(x is not None and not math.isfinite(x) for x in values):
        raise ValueError(f'{oid}: a value is not finite')
    return {
        'id': oid, 'name': name, 'aliases': aliases, 'type': kind, 'con': con,
        'ra': round(ra, 6), 'dec': round(dec, 5), 'maj': maj, 'min': minor, 'pa': pa,
        'mag': mag, 'band': band, 'vEst': estimate, 'rest': rest, 'distPc': distance,
        'distFrom': None if distance is None else 'parallax' if measured else 'approximate', 'glow': glow,
    }


def build(source_dir=SOURCE_DIR, stars=STARS, out_dir=OUT_DIR):
    source_dir, out_dir = Path(source_dir), Path(out_dir)
    source, rows = load_rows(source_dir)
    selection = json.loads((source_dir / 'selection.json').read_text(encoding='utf-8'))
    overrides = json.loads((source_dir / 'overrides.json').read_text(encoding='utf-8'))['overrides']
    labels = load_labels(source_dir)
    catalogue = load_stars(Path(stars))
    objects = [pack(oid, row, selection, labels, catalogue)
               for oid, row in apply_overrides(choose(rows, selection), overrides)]
    if len({o['id'] for o in objects}) != len(objects):
        raise ValueError('duplicate id')
    header = {
        'name': source['name'],
        'commit': source['commit'],
        'sha256': source['rowsSha256Lf'],
        'license': source['license'],
        'url': source['repository'],
        'attribution': source['attribution'],
    }
    compact = lambda v: json.dumps(v, ensure_ascii=False, separators=(',', ':'), allow_nan=False)
    body = ',\n'.join(compact(o) for o in objects)
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / 'objects.json').write_bytes(
        f'{{"format":1,"source":{compact(header)},"objects":[\n{body}\n]}}\n'.encode('utf-8'))
    (out_dir / 'LICENSE.txt').write_bytes('\n'.join([
        'objects.json: deep-sky objects',
        '',
        f'Source: OpenNGC, {source["repository"]}, commit {source["commit"]}',
        f'Attribution: {source["attribution"]}',
        'Licence: CC BY-SA 4.0, https://creativecommons.org/licenses/by-sa/4.0/',
        'This file is offered under the same licence.',
        '',
        'Names: some display names are those listed in Wikipedia ("Messier object", "Caldwell',
        'catalogue", "Brocchi\'s Cluster"; CC BY-SA 4.0); revisions in data/sources/openngc/labels.json.',
        '',
        'Changes: a selection of objects, reformatted. Some magnitudes and sizes are replaced or',
        'removed after comparison with the secondary sources below, read through NASA HEASARC on',
        '2026-12-29. Only single values are taken, no text or layout; every change is listed with its',
        'source in data/sources/openngc/overrides.json. The terms are as found on the table pages.',
        '',
        'GLOBCLUST: W. E. Harris, Catalog of Parameters for Milky Way Globular Clusters',
        '  https://heasarc.gsfc.nasa.gov/W3Browse/star-catalog/globclust.html',
        '  "Supplied free of charge to all users. Any third party who supplies this catalog in turn to',
        '  other users must refer to the original source, which is the website',
        '  http://physwww.mcmaster.ca/~harris/Databases.html and must do so without charge of any fee."',
        '  Reference: Harris, W.E. 1996, AJ, 112, 1487.',
        '',
        'RC3: de Vaucouleurs et al. 1991, Third Reference Catalogue of Bright Galaxies',
        '  https://heasarc.gsfc.nasa.gov/W3Browse/galaxy-catalog/rc3.html',
        '  The printed edition is copyright Springer-Verlag New York; individual values are cited',
        '  here. The authors ask to be acknowledged.',
        '',
        'MESSIER  https://heasarc.gsfc.nasa.gov/W3Browse/all/messier.html',
        'LYNGACLUST (G. Lynga, Catalog of Open Cluster Data)',
        '  https://heasarc.gsfc.nasa.gov/W3Browse/star-catalog/lyngaclust.html',
        'MWSC (Kharchenko et al. 2013)  https://heasarc.gsfc.nasa.gov/W3Browse/star-catalog/mwsc.html',
        '  No terms of use are stated on these three pages.',
        '',
    ]).encode('utf-8'))
    return objects


if __name__ == '__main__':
    try:
        made = build()
    except ValueError as exc:
        print(exc, file=sys.stderr)
        raise SystemExit(1)
    print(len(made), 'objects')
    print('clusters with no light left:', [o['id'] for o in made if o['rest'] and o['mag'] is not None and o['rest'][0] is None])
    print('no magnitude:', [o['id'] for o in made if o['mag'] is None])
    print('no size:', [o['id'] for o in made if o['maj'] is None])
