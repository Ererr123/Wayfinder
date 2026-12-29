## Fetches comet and asteroid data from JPL: physical parameters (SBDB), osculating element sets and
## heliocentric reference positions (Horizons), and observer positions for the tests. Run by hand,
## then run build_small_bodies.mjs. One request at a time (JPL SSD API fair use). Answers are kept in
## --cache; the script stops after --budget seconds and continues where it left off when run again.
##
## Reuse terms, from https://ssd.jpl.nasa.gov/faq.html (read 2026-12-29): "No permissions are
## needed. The data provided on this site are considered public domain." JPL asks for a citation
## and that use not imply NASA/Caltech/JPL endorsement. Its fair-use policy also asks for contact
## details in the User-Agent; none are sent here unless given with --user-agent.
import argparse
import csv
import datetime
import hashlib
import json
import pathlib
import sys
import time
import urllib.parse
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parents[2]
SOURCE_DIR = ROOT / 'data' / 'sources' / 'small-bodies'
FIXTURE = ROOT / 'tests' / 'fixtures' / 'small-bodies.json'
HORIZONS = 'https://ssd.jpl.nasa.gov/api/horizons.api'
SBDB = 'https://ssd-api.jpl.nasa.gov/sbdb.api'
## A round-number site that is nobody's home: east longitude, latitude, km.
SITE = (-105, 40, 0)

## id, designation, type, how the element epochs are chosen
BODIES = [
    ('ceres', '1', 'asteroid', 'biennial'),
    ('pallas', '2', 'asteroid', 'biennial'),
    ('juno', '3', 'asteroid', 'biennial'),
    ('vesta', '4', 'asteroid', 'biennial'),
    ('1p', '1P', 'comet', ['1910-07-01', '1986-01-01', '2061-07-01']),
    ('2p', '2P', 'comet', 'every perihelion'),
    ('12p', '12P', 'comet', 'every perihelion'),
    ('67p', '67P', 'comet', 'every perihelion'),
    ('c1995o1', 'C/1995 O1', 'comet', ['1997-04-01']),
    ('c2020f3', 'C/2020 F3', 'comet', ['2020-07-01']),
    ('c2023a3', 'C/2023 A3', 'comet', ['2024-10-01']),
]
FIRST_JD, LAST_JD = 2447892.5, 2466519.5  # 1990-01-01 to 2041-01-01
## Days after the element epoch at which the tests compare observer positions.
TEST_OFFSETS = (0, 365.25, 1826.25)
TEST_BODIES = {'ceres': 2460676.5, 'vesta': 2460676.5, '2p': None, '67p': None, 'c1995o1': None,
               'c2020f3': None, 'c2023a3': None}


def jd(date):
    t = datetime.datetime.strptime(date, '%Y-%m-%d').replace(tzinfo=datetime.timezone.utc)
    return 2440587.5 + t.timestamp() / 86400


class Budget(Exception):
    pass


class Fetcher:
    def __init__(self, cache, agent, seconds):
        self.cache, self.agent = cache, agent
        self.deadline = time.monotonic() + seconds
        cache.mkdir(parents=True, exist_ok=True)

    def get(self, base, params):
        url = base + '?' + urllib.parse.urlencode(params)
        path = self.cache / (hashlib.sha256(url.encode()).hexdigest()[:24] + '.txt')
        if path.exists():
            return path.read_text(encoding='utf-8')
        if time.monotonic() > self.deadline:
            raise Budget
        request = urllib.request.Request(url, headers={'User-Agent': self.agent})
        with urllib.request.urlopen(request, timeout=30) as response:
            text = response.read().decode('utf-8')
        if base == HORIZONS and '$$SOE' not in text:
            raise SystemExit(f'Horizons gave no table for {params["COMMAND"]}:\n{text[:1500]}')
        path.write_text(text, encoding='utf-8')
        time.sleep(1)
        return text


def command(designation, kind):
    if kind == 'asteroid':
        return f"'{designation};'"
    ## The apparition nearest before the date asked for, never a fragment.
    closest = 'CAP;' if designation.endswith('P') else ''
    return f"'DES={designation};NOFRAG;{closest}'"


def table(text):
    lines = text.splitlines()
    start, end = lines.index('$$SOE'), lines.index('$$EOE')
    names = next(line for line in reversed(lines[:start]) if line.count(',') > 3)
    names = [n.strip() for n in next(csv.reader([names]))]
    return [{n: v.strip() for n, v in zip(names, values) if n} for values in csv.reader(lines[start + 1:end])]


def heliocentric(designation, kind, **extra):
    q = lambda v: f"'{v}'"
    return {'format': 'text', 'COMMAND': command(designation, kind), 'OBJ_DATA': q('NO'), 'CENTER': q('500@10'),
            'REF_PLANE': q('ECLIPTIC'), 'OUT_UNITS': q('AU-D'), 'CSV_FORMAT': q('YES'), **extra}


def elements(fetcher, designation, kind, instants):
    times = ' '.join(f"'{t:.6f}'" for t in instants)
    text = fetcher.get(HORIZONS, heliocentric(designation, kind, EPHEM_TYPE="'ELEMENTS'", TLIST=times,
                                              TLIST_TYPE="'JD'"))
    return [{'epochJd': float(r['JDTDB']), 'e': float(r['EC']), 'q': float(r['QR']), 'i': float(r['IN']),
             'node': float(r['OM']), 'peri': float(r['W']), 'tpJd': float(r['Tp'])} for r in table(text)]


def element_sets(fetcher, designation, kind, choice):
    if choice == 'biennial':
        return elements(fetcher, designation, kind, [jd(f'{y}-01-01') for y in range(2000, 2051, 2)])
    if choice == 'every perihelion':
        probes = elements(fetcher, designation, kind, [jd(f'{y}-01-01') for y in range(1990, 2042)])
        perihelia = []
        for tp in sorted(s['tpJd'] for s in probes):
            ## Probes of one apparition give nearly the same time.
            if not perihelia or tp - perihelia[-1] > 200:
                perihelia.append(tp)
        perihelia = [tp for tp in perihelia if FIRST_JD <= tp <= LAST_JD]
    else:
        perihelia = [elements(fetcher, designation, kind, [jd(date)])[0]['tpJd'] for date in choice]
    return elements(fetcher, designation, kind, perihelia)


def physical(fetcher, designation):
    data = json.loads(fetcher.get(SBDB, {'sstr': designation, 'phys-par': '1'}))
    values = {p['name']: p['value'] for p in data.get('phys_par', [])}
    number = lambda name: float(values[name]) if values.get(name) not in (None, '') else None
    return data['object']['fullname'].strip(), {name: number(name) for name in ('H', 'G', 'M1', 'K1')}


def reference(fetcher, designation, kind, sets):
    """Heliocentric ecliptic positions every 30 days, ten years around the sets, twenty after."""
    start = min(s['epochJd'] for s in sets) - 3660
    stop = max(s['epochJd'] for s in sets) + (7350 if kind == 'comet' else 3660)
    text = fetcher.get(HORIZONS, heliocentric(designation, kind, EPHEM_TYPE="'VECTORS'", VEC_TABLE="'1'",
                                              START_TIME=f"'JD{start:.1f}'", STOP_TIME=f"'JD{stop:.1f}'",
                                              STEP_SIZE="'30 d'"))
    return [[float(r['JDTDB']), *(round(float(r[k]), 7) for k in 'XYZ')] for r in table(text)]


def observer(fetcher, designation, kind, instants):
    q = lambda v: f"'{v}'"
    text = fetcher.get(HORIZONS, {
        'format': 'text', 'COMMAND': command(designation, kind), 'OBJ_DATA': q('NO'), 'EPHEM_TYPE': q('OBSERVER'),
        'CENTER': q('coord@399'), 'COORD_TYPE': q('GEODETIC'), 'SITE_COORD': q(','.join(map(str, SITE))),
        'TLIST': ' '.join(q(f'{t:.6f}') for t in instants), 'TLIST_TYPE': q('JD'), 'TIME_TYPE': q('UT'),
        'ANG_FORMAT': q('DEG'), 'EXTRA_PREC': q('YES'), 'CSV_FORMAT': q('YES'), 'QUANTITIES': q('1,9,20')})
    rows = []
    for t, r in zip(instants, table(text)):
        mag = r.get('APmag', r.get('T-mag'))
        rows.append({'jdUt': round(t, 6), 'raDeg': float(r['R.A.___(ICRF)']), 'decDeg': float(r['DEC____(ICRF)']),
                     'mag': None if mag in (None, 'n.a.') else float(mag), 'distAu': float(r['delta'])})
    return rows


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--cache', type=pathlib.Path, required=True)
    parser.add_argument('--user-agent', default='planetarium-fixture-fetcher/1.0')
    parser.add_argument('--budget', type=float, default=50)
    args = parser.parse_args()
    fetcher = Fetcher(args.cache, args.user_agent, args.budget)

    bodies, vectors, checks = [], {}, []
    try:
        for ident, designation, kind, choice in BODIES:
            name, phys = physical(fetcher, designation)
            sets = element_sets(fetcher, designation, kind, choice)
            bodies.append({'id': ident, 'designation': designation, 'name': name, 'type': kind, **phys, 'sets': sets})
            vectors[ident] = reference(fetcher, designation, kind, sets)
            if ident in TEST_BODIES:
                wanted = TEST_BODIES[ident]
                ## The set nearest 2015 for periodic comets, so that five years on is still known.
                base = min(sets, key=lambda s: abs(s['epochJd'] - (wanted or 2457023.5)))
                instants = [base['epochJd'] + d for d in TEST_OFFSETS]
                checks.append({'id': ident, 'epochJd': base['epochJd'],
                               'rows': observer(fetcher, designation, kind, instants)})
            print(ident, len(sets), len(vectors[ident]), file=sys.stderr)
    except Budget:
        raise SystemExit('time budget reached; run again to continue')

    retrieved = datetime.date.today().isoformat()
    head = {'source': 'NASA/JPL Solar System Dynamics: SBDB and Horizons APIs', 'urls': [SBDB, HORIZONS],
            'terms': 'Public domain per https://ssd.jpl.nasa.gov/faq.html; no endorsement implied.',
            'retrieved': retrieved}
    compact = lambda v: json.dumps(v, ensure_ascii=False, separators=(',', ':'))
    lines = lambda rows: ',\n'.join(compact(r) for r in rows)
    SOURCE_DIR.mkdir(parents=True, exist_ok=True)
    (SOURCE_DIR / 'horizons.json').write_bytes(
        f'{compact(head)[:-1]},"bodies":[\n{lines(bodies)}\n]}}\n'.encode('utf-8'))
    (SOURCE_DIR / 'reference.json').write_bytes(
        (compact(head)[:-1] + ',"columns":["jdTdb","x","y","z"],"vectors":{\n'
         + ',\n'.join(f'{compact(k)}:{compact(v)}' for k, v in vectors.items()) + '\n}}\n').encode('utf-8'))
    FIXTURE.write_bytes(
        f'{compact({**head, "site": {"lonDeg": SITE[0], "latDeg": SITE[1]}})[:-1]},"records":[\n{lines(checks)}\n]}}\n'
        .encode('utf-8'))


if __name__ == '__main__':
    main()
