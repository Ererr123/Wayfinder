## Copies the OpenNGC rows we ship, unchanged, into data/sources/openngc at a pinned commit.
## Run once, by hand. `--from DIR` uses files already downloaded (flat names).
import argparse
import datetime
import hashlib
import json
import pathlib
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parents[2]
OUT = ROOT / 'data' / 'sources' / 'openngc'
REPOSITORY = 'https://github.com/mattiaverga/OpenNGC'
COMMIT = 'd839b002484f4de9b3c3ead060df2bf12bc1e072'
FILES = ('database_files/NGC.csv', 'database_files/addendum.csv', 'NGC_guide.txt',
         'LICENSES/CC-BY-SA-4.0.txt')


def raw_url(path):
    return f'https://raw.githubusercontent.com/mattiaverga/OpenNGC/{COMMIT}/{path}'


def load(path, directory):
    if directory:
        return (directory / path.split('/')[-1]).read_bytes()
    request = urllib.request.Request(raw_url(path), headers={'User-Agent': 'planetarium-fixture-fetcher/1.0'})
    with urllib.request.urlopen(request, timeout=30) as response:
        return response.read()


def select(data, selection):
    """Header and wanted lines, verbatim."""
    lines = data.decode('utf-8').splitlines()
    header = lines[0].split(';')
    name, messier = header.index('Name'), header.index('M')
    wanted = set(selection['ids']) | set(selection['messierRows'].values())
    kept = []
    for line in lines[1:]:
        cells = line.split(';')
        if cells[name] in wanted or cells[messier]:
            kept.append(line)
    return lines[0], kept


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--from', dest='directory', type=pathlib.Path)
    args = parser.parse_args()
    selection = json.loads((OUT / 'selection.json').read_text(encoding='utf-8'))
    data = {path: load(path, args.directory) for path in FILES}
    header, rows = select(data['database_files/NGC.csv'], selection)
    other_header, more = select(data['database_files/addendum.csv'], selection)
    if header != other_header:
        raise SystemExit('the two files have different columns')
    out = ('\n'.join([header, *rows, *more]) + '\n').encode('utf-8')
    (OUT / 'rows.csv').write_bytes(out)
    (OUT / 'LICENSE').write_bytes(data['LICENSES/CC-BY-SA-4.0.txt'])
    (OUT / 'SOURCE.json').write_text(json.dumps({
        'name': 'OpenNGC',
        'repository': REPOSITORY,
        'commit': COMMIT,
        'retrieved': datetime.date.today().isoformat(),
        'license': 'CC BY-SA 4.0',
        'attribution': 'Mattia Verga and contributors',
        'changes': 'rows.csv holds only the rows shipped, each unchanged.',
        'files': {path: {'url': raw_url(path), 'sha256': hashlib.sha256(d).hexdigest()} for path, d in data.items()},
        'rowsSha256Lf': hashlib.sha256(out).hexdigest(),
    }, indent=1) + '\n', encoding='utf-8', newline='\n')
    print(len(rows) + len(more), 'rows')


if __name__ == '__main__':
    main()
