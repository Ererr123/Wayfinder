## Builds public/data/constellations/figures.json from the stored Stellarium "western" sky culture.
## Offline and deterministic. `--import DIR` first refreshes the stored copy from a download of the
## two upstream files at the pinned commit; only the fields the build and the boundary check read
## are kept, so no illustration reference reaches the repository.
import argparse
import hashlib
import json
import struct
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SOURCE_DIR = ROOT / 'data' / 'sources' / 'stellarium'
STARS_DIR = ROOT / 'public' / 'data' / 'stars'
OUT_DIR = ROOT / 'public' / 'data' / 'constellations'

REPOSITORY = 'https://github.com/Stellarium/stellarium-skycultures'
COMMIT = '106e11d6213f2449e85c49d7b4f337bd7acc03ac'
RETRIEVED = '2026-12-29'
UPSTREAM = {
    'index.json': 'a861accd345249a185a5ecfc2a516f34291c0aa52f4bb8d8337ffc53e9cef6b9',
    'description.md': 'dfac2bb33ce1bbd0082601b2fad90182c085b15bbdeeb3b49490dc7ad7b804e1',
}
NAME = 'Stellarium Sky Cultures, "western"'
## The exact sentence of description.md. No version is stated, so none is added.
LICENCE_SENTENCE = 'Text and data: CC BY-SA'
ATTRIBUTION = "Stellarium's team"
## Upstream spells one code differently from the IAU and our catalog.
CODE_FIXES = {'Tra': 'TrA'}
PARTS = {'Ser': ['Serpens Caput', 'Serpens Cauda']}
EDGE_KEYS = ('edges_type', 'edges_source', 'edges_epoch', 'edges')


def sha256_lf(data):
    return hashlib.sha256(data.replace(b'\r\n', b'\n')).hexdigest()


def raw_url(name):
    return f'https://raw.githubusercontent.com/Stellarium/stellarium-skycultures/{COMMIT}/western/{name}'


def compact(value):
    return json.dumps(value, ensure_ascii=False, separators=(',', ':'))


def write(path, text):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(text.encode('utf-8'))


def trim(index):
    """Keep what is read; one item per line so that changes show in a diff."""
    figures = [{k: c[k] for k in ('id', 'iau', 'common_name', 'lines')} for c in index['constellations']]
    lines = ['{', f'"id":{compact(index["id"])},', '"constellations":[']
    lines.append(',\n'.join(compact(f) for f in figures))
    lines.append('],')
    lines += [f'"{k}":{compact(index[k])},' for k in EDGE_KEYS[:-1]]
    lines.append('"edges":[')
    lines.append(',\n'.join(compact(e) for e in index['edges']))
    lines += [']', '}']
    return '\n'.join(lines) + '\n'


def import_upstream(download_dir, source_dir=SOURCE_DIR):
    raw = {}
    for name, expected in UPSTREAM.items():
        raw[name] = (Path(download_dir) / name).read_bytes()
        found = hashlib.sha256(raw[name]).hexdigest()
        if found != expected:
            raise ValueError(f'{name}: SHA-256 {found} is not the pinned {expected}')
    if LICENCE_SENTENCE not in raw['description.md'].decode('utf-8').splitlines():
        raise ValueError('licence sentence not found in description.md')
    stored = {
        'index.json': trim(json.loads(raw['index.json'])).encode('utf-8'),
        'description.md': raw['description.md'],
    }
    changes = {
        'index.json': 'Trimmed: kept id, the edges block and each constellation\'s id, iau, '
                      'common_name and lines. Image references, asterisms and all else removed.',
        'description.md': 'Unchanged.',
    }
    for name, data in stored.items():
        write(source_dir / name, data.decode('utf-8'))
    write(source_dir / 'SOURCE.json', json.dumps({
        'name': NAME,
        'repository': REPOSITORY,
        'commit': COMMIT,
        'retrieved': RETRIEVED,
        'license': LICENCE_SENTENCE,
        'licenseNote': 'Version not stated by the source. Illustrations are under the Free Art '
                       'License and none are copied.',
        'attribution': ATTRIBUTION,
        'files': {
            name: {
                'url': raw_url(name),
                'upstreamSha256': UPSTREAM[name],
                'storedSha256Lf': sha256_lf(data),
                'changes': changes[name],
            }
            for name, data in stored.items()
        },
    }, indent=1) + '\n')


def startup_hips(stars_dir):
    """HIP numbers of the file loaded at startup, and of the deep tier for the error report."""
    manifest = json.loads((stars_dir / 'manifest.json').read_text(encoding='utf-8'))
    record = manifest['recordBytes']

    def hips(tier):
        data = (stars_dir / manifest['files'][tier]['bin']).read_bytes()
        n = len(data) // record
        ## The hip column follows six 4-byte columns.
        return set(struct.unpack_from(f'<{n}I', data, 24 * n)) - {0}

    return hips('core'), hips('deep'), manifest['constellations']


def clean_chains(con, lines):
    """Chains without duplicate segments, each tagged with the upstream chain it came from."""
    parsed = []
    for chain in lines:
        secondary = bool(chain) and chain[0] == 'thin'
        stars = chain[1:] if secondary else chain
        if len(stars) < 2 or not all(type(s) is int for s in stars):
            raise ValueError(f'{con}: bad chain {chain}')
        parsed.append((stars, secondary))
    primary = {frozenset(p) for stars, secondary in parsed if not secondary for p in zip(stars, stars[1:])}
    seen, out = set(), []
    for origin, (stars, secondary) in enumerate(parsed):
        run = [stars[0]]
        for a, b in zip(stars, stars[1:]):
            key = frozenset((a, b))
            if a == b or key in seen or (secondary and key in primary):
                if len(run) > 1:
                    out.append((origin, run, secondary))
                run = [b]
            else:
                seen.add(key)
                run.append(b)
        if len(run) > 1:
            out.append((origin, run, secondary))
    return out


def build(source_dir=SOURCE_DIR, stars_dir=STARS_DIR, out_dir=OUT_DIR):
    source_dir, stars_dir, out_dir = Path(source_dir), Path(stars_dir), Path(out_dir)
    source = json.loads((source_dir / 'SOURCE.json').read_text(encoding='utf-8'))
    for name, entry in source['files'].items():
        if sha256_lf((source_dir / name).read_bytes()) != entry['storedSha256Lf']:
            raise ValueError(f'{name} does not match SOURCE.json')
    index = json.loads((source_dir / 'index.json').read_text(encoding='utf-8'))
    core, deep, codes = startup_hips(stars_dir)

    by_code = {CODE_FIXES.get(c['iau'], c['iau']): c for c in index['constellations']}
    if len(index['constellations']) != 88 or sorted(by_code) != sorted(codes):
        raise ValueError('figure codes are not the catalog\'s 88 constellations')

    figures, missing = [], []
    for con in sorted(codes):
        entry = by_code[con]
        chains = clean_chains(con, entry['lines'])
        for _, stars, _ in chains:
            missing += [(con, hip, 'deep tier only' if hip in deep else 'absent')
                        for hip in stars if hip not in core]
        parts = None
        if con in PARTS:
            parts = [{'name': name, 'chains': [i for i, c in enumerate(chains) if c[0] == n]}
                     for n, name in enumerate(PARTS[con])]
        figures.append({
            'con': con,
            'english': entry['common_name']['english'],
            'chains': [{'stars': stars, 'secondary': secondary} for _, stars, secondary in chains],
            'parts': parts,
        })
    if missing:
        raise ValueError(f'HIP numbers not in the startup star file: {sorted(set(missing))}')

    header = {
        'name': NAME,
        'url': REPOSITORY,
        'commit': source['commit'],
        'sha256': source['files']['index.json']['upstreamSha256'],
        'license': 'CC BY-SA (version not stated by the source)',
        'attribution': source['attribution'],
    }
    body = ',\n'.join(compact(f) for f in figures)
    write(out_dir / 'figures.json', f'{{"format":1,"source":{compact(header)},"figures":[\n{body}\n]}}\n')
    write(out_dir / 'LICENSE.txt', '\n'.join([
        'figures.json: constellation figures',
        'boundaries.json: IAU boundary edges, equator and equinox B1875, from the same source',
        '',
        f'Source: {NAME}, {REPOSITORY}',
        f'Commit: {source["commit"]}',
        f'Attribution: {source["attribution"]}',
        'Licence, as worded by the source (no version is stated):',
        '',
        LICENCE_SENTENCE,
        '',
        'Changes: reduced to chains of Hipparcos numbers and English names; duplicate segments',
        'removed; the code "Tra" written "TrA". Boundary edges: coordinates in hours and degrees,',
        'meridians written south to north and parallels eastward.',
        '',
    ]))
    return figures


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--import', dest='download', metavar='DIR', help='refresh the stored copy first')
    args = parser.parse_args()
    try:
        if args.download:
            import_upstream(args.download)
        figures = build()
    except ValueError as exc:
        print(exc, file=sys.stderr)
        return 1
    chains = [c for f in figures for c in f['chains']]
    print(len(figures), 'figures,', len(chains), 'chains,',
          sum(len(c['stars']) - 1 for c in chains), 'segments,',
          len({s for c in chains for s in c['stars']}), 'stars')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
