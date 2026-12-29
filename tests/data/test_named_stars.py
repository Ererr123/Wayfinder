import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts" / "data"))

from build_named_stars import build  # noqa: E402

CSV = ROOT / "data" / "hyg_v42.csv"


class NamedStarsTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.first = Path(cls.tmp.name) / "a.json"
        cls.second = Path(cls.tmp.name) / "b.json"
        cls.result = build(CSV, cls.first)
        build(CSV, cls.second)
        data = json.loads(cls.first.read_text(encoding="utf-8"))
        cls.columns = data["columns"]
        cls.rows = [dict(zip(cls.columns, row)) for row in data["rows"]]
        cls.by_name = {row["name"]: row for row in cls.rows}

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def test_builds_are_byte_identical(self):
        self.assertEqual(self.first.read_bytes(), self.second.read_bytes())

    def test_committed_file_is_current(self):
        committed = ROOT / "public" / "data" / "named-stars.json"
        self.assertEqual(committed.read_bytes(), self.first.read_bytes())

    def test_encoding_is_utf8_lf_without_bom(self):
        raw = self.first.read_bytes()
        self.assertFalse(raw.startswith(b"\xef\xbb\xbf"))
        self.assertNotIn(b"\r", raw)
        self.assertTrue(raw.endswith(b"}\n"))
        self.assertIn("Bélénos".encode("utf-8"), raw)

    def test_row_count_without_sol(self):
        self.assertEqual(self.result, {"rows": 498})
        self.assertEqual(len(self.rows), 498)
        self.assertNotIn("Sol", self.by_name)

    def test_known_values(self):
        self.assertEqual(self.by_name["Sirius"]["dist_pc"], 2.6371)
        self.assertEqual(self.by_name["Betelgeuse"]["hip"], 27989)

    def test_no_distance_sentinel(self):
        for row in self.rows:
            self.assertNotIn(100000, row.values())

    def test_sorted_by_magnitude(self):
        mags = [row["mag"] for row in self.rows]
        self.assertEqual(mags, sorted(mags))

    def test_missing_column_raises(self):
        bad = Path(self.tmp.name) / "bad.csv"
        bad.write_text("id,proper,ra,dec,dist,spect,hip\n1,X,0,0,1,A,1\n", encoding="utf-8")
        with self.assertRaises(ValueError):
            build(bad, Path(self.tmp.name) / "bad.json")


if __name__ == "__main__":
    unittest.main()
