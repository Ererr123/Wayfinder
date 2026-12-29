import json
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts' / 'data'))

import build_constellations as build  # noqa: E402


class BuildConstellations(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp)
        self.source = self.tmp / 'source'
        shutil.copytree(build.SOURCE_DIR, self.source)

    def rewrite_index(self, change):
        path = self.source / 'index.json'
        index = json.loads(path.read_text(encoding='utf-8'))
        change(index)
        data = build.trim(index).encode('utf-8')
        path.write_bytes(data)
        record = self.source / 'SOURCE.json'
        source = json.loads(record.read_text(encoding='utf-8'))
        source['files']['index.json']['storedSha256Lf'] = build.sha256_lf(data)
        record.write_text(json.dumps(source), encoding='utf-8')

    def run_build(self):
        return build.build(self.source, build.STARS_DIR, self.tmp / 'out')

    def test_committed_output_is_reproduced(self):
        self.assertEqual(len(self.run_build()), 88)
        for name in ('figures.json', 'LICENSE.txt'):
            made = (self.tmp / 'out' / name).read_bytes()
            self.assertEqual(made, (build.OUT_DIR / name).read_bytes(), name)

    def test_licence_is_recorded_as_worded(self):
        self.run_build()
        lines = (self.tmp / 'out' / 'LICENSE.txt').read_text(encoding='utf-8').splitlines()
        self.assertIn('Text and data: CC BY-SA', lines)

    def test_stored_copy_holds_no_illustration_reference(self):
        text = (build.SOURCE_DIR / 'index.json').read_text(encoding='utf-8')
        for word in ('"image"', 'illustrations/', '.webp', '.png'):
            self.assertNotIn(word, text)

    def test_no_duplicate_segments(self):
        for figure in self.run_build():
            pairs = [frozenset(p) for c in figure['chains'] for p in zip(c['stars'], c['stars'][1:])]
            self.assertEqual(len(pairs), len(set(pairs)), figure['con'])

    def test_unknown_star_fails(self):
        self.rewrite_index(lambda i: i['constellations'][0]['lines'].append([999999, 32349]))
        with self.assertRaisesRegex(ValueError, '999999'):
            self.run_build()

    def test_short_chain_fails(self):
        self.rewrite_index(lambda i: i['constellations'][0]['lines'].append([32349]))
        with self.assertRaisesRegex(ValueError, 'bad chain'):
            self.run_build()

    def test_missing_constellation_fails(self):
        self.rewrite_index(lambda i: i['constellations'].pop())
        with self.assertRaisesRegex(ValueError, '88'):
            self.run_build()

    def test_edited_source_is_refused(self):
        with (self.source / 'index.json').open('ab') as fh:
            fh.write(b' ')
        with self.assertRaisesRegex(ValueError, 'SOURCE.json'):
            self.run_build()


if __name__ == '__main__':
    unittest.main()
