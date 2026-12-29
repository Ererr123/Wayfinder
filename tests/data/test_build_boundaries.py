import json
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts' / 'data'))

import build_boundaries as build  # noqa: E402


class BuildBoundaries(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp)

    def test_committed_output_is_reproduced_(self):
        rows = build.build(out_dir=self.tmp)
        self.assertEqual(len(rows), 781)
        self.assertEqual(len({r[4] for r in rows} | {r[5] for r in rows}), 88)
        self.assertEqual((self.tmp / 'boundaries.json').read_bytes(),
                         (build.OUT_DIR / 'boundaries.json').read_bytes())

    def index(self):
        return json.loads(build.STELLARIUM.read_text(encoding='utf-8'))

    def test_open_outline_fails(self):
        index = self.index()
        entry = next(e for e in index['edges'] if e.split()[6] == 'CRU')
        index['edges'].remove(entry)
        with self.assertRaisesRegex(ValueError, 'does not close.*Cru'):
            build.stellarium_edges(index)

    def test_a_differing_comparison_file_fails(self):
        path = self.tmp / 'constbnd.dat'
        path.write_text('1.0 0.0 AND\n1.0 10.0 AND\n', encoding='ascii')
        with self.assertRaisesRegex(ValueError, 'sources differ'):
            build.build(out_dir=self.tmp, vi49=path)


if __name__ == '__main__':
    unittest.main()
