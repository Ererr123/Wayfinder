"""Offline builder for the HYG v4.2 binary star catalog used by Wayfinder."""

from __future__ import annotations

import csv
import hashlib
import json
import math
import struct
import sys
from pathlib import Path
from typing import Any

## Anchored here so the output does not depend on the working directory.
REPO_ROOT = Path(__file__).resolve().parents[2]

FORMAT = 1
EPOCH = "J2000.0"
FRAME = "equatorial J2000, HYG RA/Dec"
ENDIANNESS = "little"
RECORD_BYTES = 40

CORE_MAG_LIMIT = 6.5
DEEP_MAG_LIMIT = 8.5

DIST_UNKNOWN_SENTINEL_PC = 100000.0
DIST_MISSING = 0xFFFFFFFF
CI_MISSING = -32768
SPECT_MISSING = 0xFFFF
CON_MISSING = 0xFF
FLAG_PM_CAPPED = 1
PM_CAP_THRESHOLD = 9999.99

RA_WRAP = 24_000_000
EXPECTED_CONSTELLATIONS = 88

SOURCE_NAME = "HYG Database v4.2"
SOURCE_ATTRIBUTION = "David Nash (astronexus)"
SOURCE_LICENSE = "CC BY-SA (version not confirmed)"
SOURCE_URL = "https://github.com/astronexus/HYG-Database"

REQUIRED_COLUMNS = (
    "id",
    "hip",
    "hd",
    "hr",
    "gl",
    "proper",
    "ra",
    "dec",
    "dist",
    "pmra",
    "pmdec",
    "rv",
    "mag",
    "spect",
    "ci",
    "bayer",
    "flam",
    "con",
    "var",
    "var_min",
    "var_max",
)

## Column order matches the typed-array offsets in the browser loader.
COLUMNS = [
    {"name": "ra", "type": "uint32", "scale": 1e-6, "unit": "hour", "missing": None},
    {"name": "dec", "type": "int32", "scale": 1e-6, "unit": "deg", "missing": None},
    {"name": "pmra", "type": "int32", "scale": 1e-2, "unit": "mas/yr", "missing": 0},
    {"name": "pmdec", "type": "int32", "scale": 1e-2, "unit": "mas/yr", "missing": 0},
    {"name": "dist", "type": "uint32", "scale": 1e-4, "unit": "pc", "missing": DIST_MISSING},
    {"name": "id", "type": "uint32", "scale": 1, "unit": "id", "missing": None},
    {"name": "hip", "type": "uint32", "scale": 1, "unit": "hip", "missing": 0},
    {"name": "hd", "type": "uint32", "scale": 1, "unit": "hd", "missing": 0},
    {"name": "mag", "type": "int16", "scale": 1e-3, "unit": "mag", "missing": None},
    {"name": "ci", "type": "int16", "scale": 1e-3, "unit": "B-V", "missing": CI_MISSING},
    {"name": "spect", "type": "uint16", "scale": 1, "unit": "index", "missing": SPECT_MISSING},
    {"name": "con", "type": "uint8", "scale": 1, "unit": "index", "missing": CON_MISSING},
    {"name": "flags", "type": "uint8", "scale": 1, "unit": "bitfield", "missing": 0},
]

_INT32_MIN = -(1 << 31)
_INT32_MAX = (1 << 31) - 1
_UINT32_MAX = (1 << 32) - 1
_INT16_MIN = -(1 << 15)
_INT16_MAX = (1 << 15) - 1


def _parse_float(raw: str, row_id: str, field: str) -> float:
    try:
        value = float(raw)
    except ValueError as exc:
        raise ValueError(f"row id={row_id}: invalid float in {field}: {raw!r}") from exc
    if not math.isfinite(value):
        raise ValueError(f"row id={row_id}: non-finite value in {field}: {raw!r}")
    return value


def _parse_int(raw: str, row_id: str, field: str, minimum: int, maximum: int) -> int:
    try:
        value = int(raw)
    except ValueError as exc:
        raise ValueError(f"row id={row_id}: invalid integer in {field}: {raw!r}") from exc
    if value < minimum or value > maximum:
        raise ValueError(
            f"row id={row_id}: {field}={value} out of range [{minimum}, {maximum}]"
        )
    return value


def _quantise(
    raw: str,
    scale: float,
    row_id: str,
    field: str,
    minimum: int,
    maximum: int,
) -> int:
    q = round(_parse_float(raw, row_id, field) * scale)
    if q < minimum or q > maximum:
        raise ValueError(
            f"row id={row_id}: quantised {field}={q} out of range [{minimum}, {maximum}]"
        )
    return q


def _sha256_lf(path: Path) -> str:
    ## Normalise CRLF so the hash matches regardless of Git checkout line endings.
    normalised = path.read_bytes().replace(b"\r\n", b"\n")
    return hashlib.sha256(normalised).hexdigest()


def _source_file_label(csv_path: Path) -> str:
    try:
        return csv_path.resolve().relative_to(REPO_ROOT).as_posix()
    except ValueError:
        return csv_path.name


def _write_json(path: Path, payload: dict[str, Any]) -> None:
    text = json.dumps(payload, ensure_ascii=False, separators=(",", ":")) + "\n"
    with path.open("w", encoding="utf-8", newline="\n") as fh:
        fh.write(text)


def _pack_tier(
    rows: list[dict[str, str]],
    con_index: dict[str, int],
    include_core_meta: bool,
) -> tuple[bytes, dict[str, Any], dict[str, int]]:
    n = len(rows)
    spect_table = sorted({r["spect"].strip() for r in rows if r["spect"].strip()})
    if len(spect_table) >= SPECT_MISSING:
        raise ValueError(f"spectral table overflow: {len(spect_table)} entries")
    spect_index = {s: i for i, s in enumerate(spect_table)}

    ra_col: list[int] = []
    dec_col: list[int] = []
    pmra_col: list[int] = []
    pmdec_col: list[int] = []
    dist_col: list[int] = []
    id_col: list[int] = []
    hip_col: list[int] = []
    hd_col: list[int] = []
    mag_col: list[int] = []
    ci_col: list[int] = []
    spect_col: list[int] = []
    con_col: list[int] = []
    flags_col: list[int] = []

    proper_meta: list[list[Any]] = []
    bayer_meta: list[list[Any]] = []
    flam_meta: list[list[Any]] = []
    gl_meta: list[list[Any]] = []
    hr_meta: list[list[Any]] = []
    rv_meta: list[list[Any]] = []
    var_meta: list[list[Any]] = []

    pm_capped = 0
    dist_unknown = 0
    ci_missing = 0

    for idx, row in enumerate(rows):
        row_id_str = row["id"].strip()
        row_id = _parse_int(row_id_str, row_id_str, "id", 1, _UINT32_MAX)

        ra_q = round(_parse_float(row["ra"].strip(), row_id_str, "ra") * 1_000_000)
        ## Right ascension wraps at 24h; values slightly below 24h can round to it.
        if ra_q == RA_WRAP:
            ra_q = 0
        if ra_q < 0 or ra_q >= RA_WRAP:
            raise ValueError(f"row id={row_id_str}: quantised ra={ra_q} out of range [0, {RA_WRAP})")

        dec_q = _quantise(row["dec"].strip(), 1_000_000, row_id_str, "dec", -90_000_000, 90_000_000)

        pmra_raw = row["pmra"].strip()
        pmdec_raw = row["pmdec"].strip()
        pmra_val = _parse_float(pmra_raw, row_id_str, "pmra") if pmra_raw else 0.0
        pmdec_val = _parse_float(pmdec_raw, row_id_str, "pmdec") if pmdec_raw else 0.0
        pmra_q = round(pmra_val * 100)
        pmdec_q = round(pmdec_val * 100)
        if pmra_q < _INT32_MIN or pmra_q > _INT32_MAX:
            raise ValueError(f"row id={row_id_str}: quantised pmra={pmra_q} out of int32 range")
        if pmdec_q < _INT32_MIN or pmdec_q > _INT32_MAX:
            raise ValueError(f"row id={row_id_str}: quantised pmdec={pmdec_q} out of int32 range")

        flags = 0
        if abs(pmra_val) >= PM_CAP_THRESHOLD or abs(pmdec_val) >= PM_CAP_THRESHOLD:
            flags |= FLAG_PM_CAPPED
            pm_capped += 1

        dist_raw = row["dist"].strip()
        if not dist_raw:
            dist_q = DIST_MISSING
            dist_unknown += 1
        else:
            dist_val = _parse_float(dist_raw, row_id_str, "dist")
            ## HYG stores 100000 pc as a sentinel for unknown parallax/distance.
            if dist_val <= 0.0 or dist_val >= DIST_UNKNOWN_SENTINEL_PC:
                dist_q = DIST_MISSING
                dist_unknown += 1
            else:
                dist_q = round(dist_val * 10_000)
                if dist_q < 0 or dist_q >= DIST_MISSING:
                    raise ValueError(f"row id={row_id_str}: quantised dist={dist_q} out of uint32 range")

        hip_raw = row["hip"].strip()
        hd_raw = row["hd"].strip()
        hip_val = _parse_int(hip_raw, row_id_str, "hip", 0, _UINT32_MAX) if hip_raw else 0
        hd_val = _parse_int(hd_raw, row_id_str, "hd", 0, _UINT32_MAX) if hd_raw else 0

        mag_q = _quantise(row["mag"].strip(), 1_000, row_id_str, "mag", _INT16_MIN, _INT16_MAX)

        ci_raw = row["ci"].strip()
        if not ci_raw:
            ci_q = CI_MISSING
            ci_missing += 1
        else:
            ## Reserve -32768 for missing B-V so valid values never collide with the sentinel.
            ci_q = _quantise(ci_raw, 1_000, row_id_str, "ci", _INT16_MIN + 1, _INT16_MAX)

        spect_raw = row["spect"].strip()
        spect_q = spect_index[spect_raw] if spect_raw else SPECT_MISSING

        con_raw = row["con"].strip()
        if not con_raw:
            raise ValueError(f"row id={row_id_str}: missing constellation abbreviation")
        con_q = con_index[con_raw]

        ra_col.append(ra_q)
        dec_col.append(dec_q)
        pmra_col.append(pmra_q)
        pmdec_col.append(pmdec_q)
        dist_col.append(dist_q)
        id_col.append(row_id)
        hip_col.append(hip_val)
        hd_col.append(hd_val)
        mag_col.append(mag_q)
        ci_col.append(ci_q)
        spect_col.append(spect_q)
        con_col.append(con_q)
        flags_col.append(flags)

        if include_core_meta:
            proper_raw = row["proper"].strip()
            if proper_raw:
                proper_meta.append([idx, proper_raw])

            bayer_raw = row["bayer"].strip()
            if bayer_raw:
                bayer_meta.append([idx, bayer_raw])

            flam_raw = row["flam"].strip()
            if flam_raw:
                flam_meta.append([idx, _parse_int(flam_raw, row_id_str, "flam", 0, _INT32_MAX)])

            gl_raw = row["gl"].strip()
            if gl_raw:
                gl_meta.append([idx, gl_raw])

            hr_raw = row["hr"].strip()
            if hr_raw:
                hr_meta.append([idx, _parse_int(hr_raw, row_id_str, "hr", 0, _INT32_MAX)])

            rv_raw = row["rv"].strip()
            if rv_raw:
                rv_val = _parse_float(rv_raw, row_id_str, "rv")
                ## HYG encodes unknown radial velocity as exactly 0.0.
                if rv_val != 0.0:
                    rv_meta.append([idx, rv_val])

            var_raw = row["var"].strip()
            if var_raw:
                vmin_raw = row["var_min"].strip()
                vmax_raw = row["var_max"].strip()
                vmin_val = _parse_float(vmin_raw, row_id_str, "var_min") if vmin_raw else None
                vmax_val = _parse_float(vmax_raw, row_id_str, "var_max") if vmax_raw else None
                ## HYG labels var_min/var_max by brightness rather than numeric magnitude.
                if vmin_val is not None and vmax_val is not None and vmin_val > vmax_val:
                    brightest, faintest = vmax_val, vmin_val
                else:
                    brightest, faintest = vmin_val, vmax_val
                var_meta.append([idx, var_raw, brightest, faintest])

    chunks = (
        struct.pack(f"<{n}I", *ra_col),
        struct.pack(f"<{n}i", *dec_col),
        struct.pack(f"<{n}i", *pmra_col),
        struct.pack(f"<{n}i", *pmdec_col),
        struct.pack(f"<{n}I", *dist_col),
        struct.pack(f"<{n}I", *id_col),
        struct.pack(f"<{n}I", *hip_col),
        struct.pack(f"<{n}I", *hd_col),
        struct.pack(f"<{n}h", *mag_col),
        struct.pack(f"<{n}h", *ci_col),
        struct.pack(f"<{n}H", *spect_col),
        struct.pack(f"<{n}B", *con_col),
        struct.pack(f"<{n}B", *flags_col),
    )
    binary = b"".join(chunks)

    if len(binary) != n * RECORD_BYTES:
        raise ValueError(f"unexpected binary size {len(binary)} for {n} rows")

    meta: dict[str, Any] = {"format": FORMAT, "spect": spect_table}
    if include_core_meta:
        meta.update(
            {
                "proper": proper_meta,
                "bayer": bayer_meta,
                "flam": flam_meta,
                "gl": gl_meta,
                "hr": hr_meta,
                "rv": rv_meta,
                "var": var_meta,
            }
        )

    report = {
        "pmCapped": pm_capped,
        "distUnknown": dist_unknown,
        "ciMissing": ci_missing,
    }
    return binary, meta, report


def build(csv_path: Path, out_dir: Path) -> dict[str, Any]:
    """Read HYG CSV, write the five catalog files to out_dir, and return the manifest."""
    csv_path = Path(csv_path)
    out_dir = Path(out_dir)

    core_rows: list[dict[str, str]] = []
    named_rows: list[dict[str, str]] = []
    deep_rows: list[dict[str, str]] = []
    seen_ids: set[int] = set()
    total_rows = 0

    with csv_path.open("r", newline="", encoding="utf-8") as fh:
        reader = csv.DictReader(fh)
        fieldnames = reader.fieldnames or []
        missing = [col for col in REQUIRED_COLUMNS if col not in fieldnames]
        if missing:
            raise ValueError(f"missing required CSV column(s): {', '.join(missing)}")

        for row in reader:
            total_rows += 1
            row_id_str = row["id"].strip()
            row_id = _parse_int(row_id_str, row_id_str, "id", 0, _UINT32_MAX)
            if row_id == 0:
                continue

            mag = _parse_float(row["mag"].strip(), row_id_str, "mag")
            proper = row["proper"].strip()

            if mag <= CORE_MAG_LIMIT:
                segment = core_rows
            elif proper:
                segment = named_rows
            elif mag <= DEEP_MAG_LIMIT:
                segment = deep_rows
            else:
                continue

            if row_id in seen_ids:
                raise ValueError(f"duplicate row id={row_id}")
            seen_ids.add(row_id)
            segment.append(row)

    sort_key = lambda r: (float(r["mag"].strip()), int(r["id"].strip()))
    core_rows.sort(key=sort_key)
    named_rows.sort(key=sort_key)
    deep_rows.sort(key=sort_key)

    startup_rows = core_rows + named_rows
    all_packed = startup_rows + deep_rows

    constellations = sorted({r["con"].strip() for r in all_packed if r["con"].strip()})
    missing_con_row = next((r["id"].strip() for r in all_packed if not r["con"].strip()), None)
    if missing_con_row is not None:
        raise ValueError(f"row id={missing_con_row}: missing constellation abbreviation")
    if len(constellations) != EXPECTED_CONSTELLATIONS:
        raise ValueError(
            f"expected {EXPECTED_CONSTELLATIONS} constellations, found {len(constellations)}"
        )
    con_index = {con: i for i, con in enumerate(constellations)}

    core_bin, core_meta, core_report = _pack_tier(startup_rows, con_index, include_core_meta=True)
    deep_bin, deep_meta, deep_report = _pack_tier(deep_rows, con_index, include_core_meta=False)

    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "core.bin").write_bytes(core_bin)
    (out_dir / "deep.bin").write_bytes(deep_bin)
    _write_json(out_dir / "core-meta.json", core_meta)
    _write_json(out_dir / "deep-meta.json", deep_meta)

    manifest: dict[str, Any] = {
        "format": FORMAT,
        "epoch": EPOCH,
        "frame": FRAME,
        "endianness": ENDIANNESS,
        "recordBytes": RECORD_BYTES,
        "columns": COLUMNS,
        "constellations": constellations,
        "files": {
            "core": {
                "bin": "core.bin",
                "meta": "core-meta.json",
                "bytes": len(core_bin),
                "segments": {
                    "core": len(core_rows),
                    "named": len(named_rows),
                },
            },
            "deep": {
                "bin": "deep.bin",
                "meta": "deep-meta.json",
                "bytes": len(deep_bin),
                "segments": {
                    "deep": len(deep_rows),
                },
            },
        },
        "magLimits": {
            "core": CORE_MAG_LIMIT,
            "deep": DEEP_MAG_LIMIT,
        },
        "report": {
            "pmCapped": core_report["pmCapped"] + deep_report["pmCapped"],
            "distUnknown": core_report["distUnknown"] + deep_report["distUnknown"],
            "ciMissing": core_report["ciMissing"] + deep_report["ciMissing"],
        },
        "source": {
            "file": _source_file_label(csv_path),
            "sha256Lf": _sha256_lf(csv_path),
            "rows": total_rows,
            "name": SOURCE_NAME,
            "attribution": SOURCE_ATTRIBUTION,
            "license": SOURCE_LICENSE,
            "url": SOURCE_URL,
        },
    }
    _write_json(out_dir / "manifest.json", manifest)
    return manifest


def main() -> int:
    try:
        build(REPO_ROOT / "data" / "hyg_v42.csv", REPO_ROOT / "public" / "data" / "stars")
    except ValueError as exc:
        print(exc, file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
