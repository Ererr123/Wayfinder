"""Unit tests for scripts/data/build_stars.py."""

from __future__ import annotations

import csv
import importlib.util
import json
import math
import struct
import tempfile
import unittest
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[2]
CSV_PATH = REPO_ROOT / "data" / "hyg_v42.csv"
BUILDER_PATH = REPO_ROOT / "scripts" / "data" / "build_stars.py"

_SPEC = importlib.util.spec_from_file_location("build_stars", BUILDER_PATH)
assert _SPEC and _SPEC.loader
build_stars = importlib.util.module_from_spec(_SPEC)
_SPEC.loader.exec_module(build_stars)


def _decode_columns(data: bytes, n: int) -> dict[str, tuple[Any, ...]]:
    """Unpack a columnar tier buffer using the section 3.1 layout."""
    specs = (
        ("ra", "I", 4),
        ("dec", "i", 4),
        ("pmra", "i", 4),
        ("pmdec", "i", 4),
        ("dist", "I", 4),
        ("id", "I", 4),
        ("hip", "I", 4),
        ("hd", "I", 4),
        ("mag", "h", 2),
        ("ci", "h", 2),
        ("spect", "H", 2),
        ("con", "B", 1),
        ("flags", "B", 1),
    )
    cols: dict[str, tuple[Any, ...]] = {}
    offset = 0
    for name, fmt, width in specs:
        size = n * width
        cols[name] = struct.unpack_from(f"<{n}{fmt}", data, offset)
        offset += size
    if offset != len(data):
        raise AssertionError(f"unexpected buffer length: {len(data)} != {offset}")
    return cols


class BuildStarsTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls._tmp = tempfile.TemporaryDirectory()
        cls.out_dir = Path(cls._tmp.name) / "build_a"
        cls.out_dir_b = Path(cls._tmp.name) / "build_b"

        cls.manifest = build_stars.build(CSV_PATH, cls.out_dir)
        cls.core_bytes = (cls.out_dir / "core.bin").read_bytes()
        cls.deep_bytes = (cls.out_dir / "deep.bin").read_bytes()
        cls.core_meta = json.loads((cls.out_dir / "core-meta.json").read_text(encoding="utf-8"))
        cls.deep_meta = json.loads((cls.out_dir / "deep-meta.json").read_text(encoding="utf-8"))
        cls.manifest_disk = json.loads((cls.out_dir / "manifest.json").read_text(encoding="utf-8"))

        core_segs = cls.manifest["files"]["core"]["segments"]
        cls.core_count = core_segs["core"]
        cls.named_count = core_segs["named"]
        cls.startup_count = cls.core_count + cls.named_count
        cls.deep_count = cls.manifest["files"]["deep"]["segments"]["deep"]

        cls.core_cols = _decode_columns(cls.core_bytes, cls.startup_count)
        cls.deep_cols = _decode_columns(cls.deep_bytes, cls.deep_count)

        ## Load the CSV once so assertions compute expected values independently.
        cls.csv_by_id: dict[int, dict[str, str]] = {}
        cls.expected_core = 0
        cls.expected_named = 0
        cls.expected_deep = 0
        cls.expected_pm_capped = 0
        cls.expected_dist_unknown = 0
        cls.expected_ci_missing = 0
        cls.expected_total_rows = 0

        with CSV_PATH.open("r", newline="", encoding="utf-8") as fh:
            for row in csv.DictReader(fh):
                cls.expected_total_rows += 1
                sid = int(row["id"])
                cls.csv_by_id[sid] = row
                if sid == 0:
                    continue
                mag = float(row["mag"])
                proper = row["proper"].strip()
                if mag <= 6.5:
                    cls.expected_core += 1
                elif proper:
                    cls.expected_named += 1
                elif mag <= 8.5:
                    cls.expected_deep += 1
                else:
                    continue

                pmra = float(row["pmra"]) if row["pmra"].strip() else 0.0
                pmdec = float(row["pmdec"]) if row["pmdec"].strip() else 0.0
                if abs(pmra) >= 9999.99 or abs(pmdec) >= 9999.99:
                    cls.expected_pm_capped += 1

                dist_raw = row["dist"].strip()
                if not dist_raw or float(dist_raw) <= 0.0 or float(dist_raw) >= 100000.0:
                    cls.expected_dist_unknown += 1

                if not row["ci"].strip():
                    cls.expected_ci_missing += 1

    @classmethod
    def tearDownClass(cls) -> None:
        cls._tmp.cleanup()

    def test_reproducible_byte_identical_builds(self) -> None:
        build_stars.build(CSV_PATH, self.out_dir_b)
        for name in ("core.bin", "deep.bin", "core-meta.json", "deep-meta.json", "manifest.json"):
            a = (self.out_dir / name).read_bytes()
            b = (self.out_dir_b / name).read_bytes()
            self.assertEqual(a, b, f"{name} differs between identical builds")

    def test_segment_counts_match_independent_csv_count(self) -> None:
        self.assertEqual(self.core_count, self.expected_core)
        self.assertEqual(self.named_count, self.expected_named)
        self.assertEqual(self.deep_count, self.expected_deep)
        self.assertEqual(self.manifest["source"]["rows"], self.expected_total_rows)

    def test_manifest_report_matches_independent_csv_count(self) -> None:
        report = self.manifest["report"]
        self.assertEqual(report["pmCapped"], 1)
        self.assertEqual(report["pmCapped"], self.expected_pm_capped)
        self.assertEqual(report["distUnknown"], self.expected_dist_unknown)
        self.assertEqual(report["ciMissing"], self.expected_ci_missing)
        self.assertEqual(self.manifest, self.manifest_disk)

    def test_ids_unique_and_no_sol(self) -> None:
        all_ids = list(self.core_cols["id"]) + list(self.deep_cols["id"])
        self.assertNotIn(0, all_ids)
        self.assertEqual(len(all_ids), len(set(all_ids)))

    def test_segment_rules_and_sort_order_row_by_row(self) -> None:
        proper_map = dict(self.core_meta["proper"])

        prev_key = None
        for i in range(self.core_count):
            mag = self.core_cols["mag"][i] / 1000.0
            sid = self.core_cols["id"][i]
            self.assertLessEqual(mag, 6.5)
            key = (float(self.csv_by_id[sid]["mag"]), sid)
            if prev_key is not None:
                self.assertLessEqual(prev_key, key)
            prev_key = key

        prev_key = None
        for i in range(self.core_count, self.startup_count):
            mag = self.core_cols["mag"][i] / 1000.0
            sid = self.core_cols["id"][i]
            self.assertGreater(mag, 6.5)
            self.assertIn(i, proper_map)
            self.assertTrue(self.csv_by_id[sid]["proper"].strip())
            key = (float(self.csv_by_id[sid]["mag"]), sid)
            if prev_key is not None:
                self.assertLessEqual(prev_key, key)
            prev_key = key

        prev_key = None
        for i in range(self.deep_count):
            mag = self.deep_cols["mag"][i] / 1000.0
            sid = self.deep_cols["id"][i]
            self.assertGreater(mag, 6.5)
            self.assertLessEqual(mag, 8.5)
            self.assertEqual(self.csv_by_id[sid]["proper"].strip(), "")
            key = (float(self.csv_by_id[sid]["mag"]), sid)
            if prev_key is not None:
                self.assertLessEqual(prev_key, key)
            prev_key = key

    def test_column_ranges_and_constellations(self) -> None:
        cons = self.manifest["constellations"]
        self.assertEqual(len(cons), 88)
        self.assertEqual(cons, sorted(cons))
        self.assertEqual(len(set(cons)), 88)

        for cols, meta in ((self.core_cols, self.core_meta), (self.deep_cols, self.deep_meta)):
            spect_len = len(meta["spect"])
            for ra in cols["ra"]:
                self.assertGreaterEqual(ra, 0)
                self.assertLess(ra, 24_000_000)
            for dec in cols["dec"]:
                self.assertGreaterEqual(dec, -90_000_000)
                self.assertLessEqual(dec, 90_000_000)
            for spect in cols["spect"]:
                self.assertTrue(spect == 0xFFFF or 0 <= spect < spect_len)
            for con in cols["con"]:
                self.assertGreaterEqual(con, 0)
                self.assertLess(con, 88)
            for flag in cols["flags"]:
                self.assertIn(flag, (0, 1))

    def test_file_sizes_and_budgets(self) -> None:
        self.assertEqual(len(self.core_bytes), self.startup_count * 40)
        self.assertEqual(len(self.deep_bytes), self.deep_count * 40)
        self.assertEqual(self.manifest["files"]["core"]["bytes"], len(self.core_bytes))
        self.assertEqual(self.manifest["files"]["deep"]["bytes"], len(self.deep_bytes))

        startup_total = (
            (self.out_dir / "manifest.json").stat().st_size
            + (self.out_dir / "core.bin").stat().st_size
            + (self.out_dir / "core-meta.json").stat().st_size
        )
        deep_total = (
            (self.out_dir / "deep.bin").stat().st_size
            + (self.out_dir / "deep-meta.json").stat().st_size
        )
        self.assertLessEqual(startup_total, 1_500_000)
        self.assertLessEqual(deep_total, 2_500_000)

    def test_derived_absmag_and_lum_match_csv_for_core(self) -> None:
        for i in range(self.startup_count):
            dist_q = self.core_cols["dist"][i]
            if dist_q == 0xFFFFFFFF:
                continue
            sid = self.core_cols["id"][i]
            row = self.csv_by_id[sid]
            mag = self.core_cols["mag"][i] / 1000.0
            dist_pc = dist_q / 10_000.0
            derived_absmag = mag - 5.0 * math.log10(dist_pc / 10.0)
            derived_lum = 10.0 ** (0.4 * (4.85 - derived_absmag))

            csv_absmag = float(row["absmag"])
            csv_lum = float(row["lum"])
            self.assertLessEqual(
                abs(derived_absmag - csv_absmag),
                0.01,
                f"id={sid} absmag mismatch: {derived_absmag} vs {csv_absmag}",
            )
            rel_err = abs(derived_lum - csv_lum) / csv_lum
            self.assertLessEqual(
                rel_err,
                0.01,
                f"id={sid} lum relative error {rel_err}: {derived_lum} vs {csv_lum}",
            )

    def test_missing_required_column_raises(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            bad_csv = Path(tmp) / "bad.csv"
            bad_out = Path(tmp) / "out"
            with CSV_PATH.open("r", newline="", encoding="utf-8") as src:
                reader = csv.DictReader(src)
                assert reader.fieldnames is not None
                kept = [f for f in reader.fieldnames if f != "spect"]
                with bad_csv.open("w", newline="", encoding="utf-8") as dst:
                    writer = csv.DictWriter(dst, fieldnames=kept)
                    writer.writeheader()
                    first = next(reader)
                    writer.writerow({k: first[k] for k in kept})
            with self.assertRaises(ValueError):
                build_stars.build(bad_csv, bad_out)


if __name__ == "__main__":
    unittest.main()
