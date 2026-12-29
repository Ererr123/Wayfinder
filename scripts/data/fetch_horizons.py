## Fetches the JPL Horizons reference positions that the ephemeris tests read. Run once, by hand;
## the tests never touch the network. Requests are sent one at a time (JPL SSD/CNEOS API fair use).
##
## Reuse terms, from https://ssd.jpl.nasa.gov/faq.html (read 2026-12-29): "No permissions are
## needed. The data provided on this site are considered public domain." JPL asks for a citation
## and that use not imply NASA/Caltech/JPL endorsement.
## The API fair-use policy (https://ssd-api.jpl.nasa.gov/doc/index.php) also asks for contact details
## in the User-Agent. None are sent here; set --user-agent if you want to add your own.
import argparse
import csv
import datetime
import json
import pathlib
import time
import urllib.parse
import urllib.request

API = 'https://ssd.jpl.nasa.gov/api/horizons.api'
OUT = pathlib.Path(__file__).resolve().parents[2] / 'tests' / 'fixtures' / 'horizons.json'

## Quantity numbers checked against https://ssd.jpl.nasa.gov/horizons/manual.html
## 1 astrometric RA/Dec, 2 apparent, 9 magnitude, 10 illuminated %, 13 angular diameter,
## 14 sub-observer lon/lat, 16 sub-solar position angle, 17 north pole position angle,
## 20 range, 23 elongation.
QUANTITIES = '1,2,9,10,13,14,16,17,20,23'
## A round-number site that is nobody's home: east longitude, latitude, km.
SITE = (-105, 40, 0)
## Dallas, for the 2024 total solar eclipse of the ticket.
DALLAS = (-96.797, 32.7767, 0)
BODIES = {
    'sun': '10', 'moon': '301', 'mercury': '199', 'venus': '299', 'mars': '499', 'jupiter': '599',
    'saturn': '699', 'uranus': '799', 'neptune': '899', 'pluto': '999',
    'io': '501', 'europa': '502', 'ganymede': '503', 'callisto': '504',
}
DATES = ['1950-01-01 06:00', '2025-03-14 06:00', '2040-07-01 06:00']
## (name, site, UT, bodies). Instants come from the NASA pages cited in the tests.
EVENTS = [
    ('solarEclipseDallas', DALLAS, ['2024-04-08 18:42'], ['sun', 'moon']),
    ('mercuryTransit', SITE, ['2019-11-11 15:20'], ['sun', 'mercury']),
    ('greatConjunction', SITE, ['2020-12-21 18:00'], ['jupiter', 'saturn']),
    ('jupiterOpposition', SITE, ['2026-01-10 09:00'], ['jupiter']),
]


def julian(ut):
    t = datetime.datetime.strptime(ut, '%Y-%m-%d %H:%M').replace(tzinfo=datetime.timezone.utc)
    return 2440587.5 + t.timestamp() / 86400


def query_for(body, site, instants):
    q = lambda v: f"'{v}'"
    return {
        'format': 'text', 'COMMAND': q(BODIES[body]), 'OBJ_DATA': q('NO'), 'MAKE_EPHEM': q('YES'),
        'EPHEM_TYPE': q('OBSERVER'), 'CENTER': q('coord@399'), 'COORD_TYPE': q('GEODETIC'),
        'SITE_COORD': q(','.join(str(v) for v in site)),
        'TLIST': ' '.join(q(f'{julian(t):.6f}') for t in instants), 'TLIST_TYPE': q('JD'),
        'TIME_TYPE': q('UT'), 'ANG_FORMAT': q('DEG'), 'EXTRA_PREC': q('YES'),
        'CSV_FORMAT': q('YES'), 'QUANTITIES': q(QUANTITIES),
    }


def parse(text):
    lines = text.splitlines()
    start, end = lines.index('$$SOE'), lines.index('$$EOE')
    ## The column names are the last comma-separated line above the data.
    names = next(line for line in reversed(lines[:start]) if line.count(',') > 3)
    names = [n.strip() for n in next(csv.reader([names]))]
    rows = []
    for values in csv.reader(lines[start + 1:end]):
        ## Blank names are the Sun and Moon presence flags.
        rows.append({n: v.strip() for n, v in zip(names, values) if n})
    header = [line.rstrip() for line in lines[:start] if line.strip() and not line.startswith('*')]
    return header, rows


def fetch(query, agent):
    url = API + '?' + urllib.parse.urlencode(query)
    request = urllib.request.Request(url, headers={'User-Agent': agent})
    with urllib.request.urlopen(request, timeout=30) as response:
        return response.read().decode('utf-8')


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--user-agent', default='planetarium-fixture-fetcher/1.0')
    parser.add_argument('--out', type=pathlib.Path, default=OUT)
    args = parser.parse_args()

    jobs = [('dates', SITE, DATES, body) for body in BODIES]
    jobs += [(name, site, instants, body) for name, site, instants, bodies in EVENTS for body in bodies]
    records = []
    for group, site, instants, body in jobs:
        query = query_for(body, site, instants)
        header, rows = parse(fetch(query, args.user_agent))
        if len(rows) != len(instants):
            raise SystemExit(f'{group}/{body}: expected {len(instants)} rows, got {len(rows)}')
        records.append({
            'group': group, 'body': body, 'site': {'lonDeg': site[0], 'latDeg': site[1]},
            'utc': [t.replace(' ', 'T') + 'Z' for t in instants],
            'query': query, 'header': header, 'rows': rows,
        })
        print(group, body, len(rows))
        time.sleep(1)

    args.out.write_text(json.dumps({
        'source': 'NASA/JPL Solar System Dynamics, Horizons API. ' + API,
        'retrieved': datetime.date.today().isoformat(),
        'terms': 'Public domain per https://ssd.jpl.nasa.gov/faq.html; no endorsement implied.',
        'records': records,
    }, indent=1) + '\n', encoding='utf-8')


if __name__ == '__main__':
    main()
