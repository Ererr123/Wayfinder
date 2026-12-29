## Writes public/data/constellations/boundaries.json: each IAU boundary edge once, in B1875 hours
## and degrees, from the edge block of the stored Stellarium index. Offline and deterministic.
## Optional argument: the path of CDS VI/49 constbnd.dat, to compare the two. That catalogue states
## no redistribution licence, so no copy of it is kept here.
import collections
import hashlib
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
STELLARIUM = ROOT / 'data' / 'sources' / 'stellarium' / 'index.json'
OUT_DIR = ROOT / 'public' / 'data' / 'constellations'

## The catalogue's spellings; both halves of Serpens are one constellation.
CODE_FIXES = {'Cra': 'CrA', 'Ser1': 'Ser', 'Ser2': 'Ser'}
DAY_S = 86400


def point(ra_hours, dec_deg):
    """A corner as whole seconds of time and of arc, so that the two copies of an edge match."""
    return round(float(ra_hours) * 3600) % DAY_S, round(float(dec_deg) * 3600)


def constellation_codes(index):
    """Upper-case code as the edge block writes it -> IAU abbreviation."""
    codes = {c['id'].split()[-1].upper(): c['id'].split()[-1] for c in index['constellations']}
    codes['SER1'] = codes['SER2'] = codes['SER']
    ## The source's own spelling is "Tra".
    codes['TRA'] = 'TrA'
    return codes


def stellarium_edges(index):
    """{edge: the constellations on its two sides}, from lines like
    "001:002 M+ 22:52:00 +34:30:00 22:52:00 +52:30:00 AND LAC"."""
    def seconds(text):
        sign = -1 if text[0] == '-' else 1
        h, m, s = text.lstrip('+-').split(':')
        return sign * (int(h) * 3600 + int(m) * 60 + int(s))

    codes = constellation_codes(index)
    sides = {}
    for entry in index['edges']:
        p = entry.split()
        a = (seconds(p[2]) % DAY_S, seconds(p[3]))
        b = (seconds(p[4]) % DAY_S, seconds(p[5]))
        if a == b or (a[0] != b[0] and a[1] != b[1]):
            raise ValueError(f'{p[0]}: neither a meridian nor a parallel')
        cons = [codes[p[6]], codes[p[7]]]
        edge = frozenset((a, b))
        if edge in sides or cons[0] == cons[1]:
            raise ValueError(f'{p[0]}: repeated edge or one constellation on both sides')
        sides[edge] = cons
    check_closed(sides)
    return sides


def check_closed(sides):
    """A closed outline reaches each of its corners an even number of times."""
    degree = collections.Counter((con, corner) for edge, cons in sides.items() for con in cons for corner in edge)
    open_cons = sorted({con for (con, _), n in degree.items() if n % 2})
    if open_cons:
        raise ValueError(f'boundary does not close: {", ".join(open_cons)}')


def vi49_edges(path):
    """Edges of constbnd.dat: RA hours, Dec degrees and constellation per corner, loop by loop."""
    loops = collections.defaultdict(list)
    for line in Path(path).read_text(encoding='ascii').splitlines():
        parts = line.split()
        if parts:
            loops[parts[2]].append(point(parts[0], parts[1]))
    return {frozenset(pair) for corners in loops.values() for pair in zip(corners, corners[1:])}


def unmatched(edges, others):
    """Edges with no partner within 2 seconds, since the two sources round differently."""
    def close(a, b):
        return min((a[0] - b[0]) % DAY_S, (b[0] - a[0]) % DAY_S) <= 2 and abs(a[1] - b[1]) <= 2

    def matches(edge, other):
        a, b = sorted(edge)
        c, d = sorted(other)
        return (close(a, c) and close(b, d)) or (close(a, d) and close(b, c))

    return [e for e in edges if e not in others and not any(matches(e, o) for o in others)]


def oriented(edge):
    """Meridians south to north, parallels towards increasing right ascension (the shorter way)."""
    a, b = sorted(edge, key=lambda p: (p[1], p[0]))
    if a[1] == b[1] and (b[0] - a[0]) % DAY_S > DAY_S / 2:
        a, b = b, a
    return a, b


def build(stellarium=STELLARIUM, out_dir=OUT_DIR, vi49=None):
    out_dir = Path(out_dir)
    data = Path(stellarium).read_bytes().replace(b'\r\n', b'\n')
    index = json.loads(data.decode('utf-8'))
    sides = stellarium_edges(index)
    if vi49:
        theirs = vi49_edges(vi49)
        ours_only, theirs_only = unmatched(set(sides), theirs), unmatched(theirs, set(sides))
        if ours_only or theirs_only:
            raise ValueError(f'sources differ: Stellarium only {ours_only}, VI/49 only {theirs_only}')

    rows = []
    for edge, cons in sides.items():
        (ra1, dec1), (ra2, dec2) = oriented(edge)
        rows.append([round(ra1 / 3600, 6), round(dec1 / 3600, 6), round(ra2 / 3600, 6),
                     round(dec2 / 3600, 6), *sorted(cons)])
    rows.sort()
    source = json.loads((Path(stellarium).parent / 'SOURCE.json').read_text(encoding='utf-8'))
    header = {
        'name': 'Stellarium sky cultures, western: boundary edges',
        'url': source['repository'],
        'commit': source['commit'],
        'license': 'CC BY-SA (version not stated)',
        'sha256': hashlib.sha256(data).hexdigest(),
    }
    compact = lambda v: json.dumps(v, ensure_ascii=False, separators=(',', ':'))
    body = ',\n'.join(compact(r) for r in rows)
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / 'boundaries.json').write_bytes(
        f'{{"format":1,"epoch":"B1875","source":{compact(header)},"edges":[\n{body}\n]}}\n'.encode('utf-8'))
    return rows


if __name__ == '__main__':
    try:
        print(len(build(vi49=sys.argv[1] if len(sys.argv) > 1 else None)), 'edges')
    except ValueError as exc:
        print(exc, file=sys.stderr)
        raise SystemExit(1)
