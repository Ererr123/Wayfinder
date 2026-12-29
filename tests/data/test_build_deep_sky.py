import json
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts' / 'data'))
import build_deep_sky as build  # noqa: E402


class BuildDeepSky(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp)

    def test_output_is_reproducible(self):
        build.build(out_dir=self.tmp)
        for name in ('objects.json', 'LICENSE.txt'):
            committed = (build.OUT_DIR / name).read_bytes()
            self.assertEqual((self.tmp / name).read_bytes(), committed, name)

    def test_a_bad_colour_without_an_override_fails(self):
        source = self.tmp / 'source'
        shutil.copytree(build.SOURCE_DIR, source)
        path = source / 'overrides.json'
        data = json.loads(path.read_text(encoding='utf-8'))
        data['overrides'] = [o for o in data['overrides'] if o['id'] != 'NGC253']
        path.write_text(json.dumps(data), encoding='utf-8')
        with self.assertRaisesRegex(ValueError, 'NGC253'):
            build.build(source, out_dir=self.tmp / 'out')

    def test_edited_rows_are_refused(self):
        source = self.tmp / 'source'
        shutil.copytree(build.SOURCE_DIR, source)
        with (source / 'rows.csv').open('a', encoding='utf-8') as fh:
            fh.write('x\n')
        with self.assertRaisesRegex(ValueError, 'does not match'):
            build.build(source, out_dir=self.tmp / 'out')

    def test_the_rest_of_a_cluster(self):
        star = (*build.unit(1, 0), 5.0)
        ## The only star is the whole cluster, so nothing is left.
        self.assertEqual(build.rest_magnitudes(5.0, 1, 0, 10, [star]), [None, None])
        self.assertEqual(build.rest_magnitudes(5.0, 2, 0, 10, [star]), [5.0, 5.0])


if __name__ == '__main__':
    unittest.main()
