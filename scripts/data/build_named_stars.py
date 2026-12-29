"""Build public/data/named-stars.json from the HYG catalog (stdlib only)."""

import csv
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
REQUIRED = ("id", "proper", "ra", "dec", "mag", "dist", "spect", "hip")
COLUMNS = ["name", "ra", "dec", "mag", "dist_pc", "spect", "hip"]
## HYG writes 100000 pc when the parallax is missing or unusable
UNKNOWN_DIST_PC = 100000


def build(csv_path: Path, out_path: Path) -> dict:
    keyed = []
    ## newline='' lets the csv module handle the file's CRLF endings and quoted fields
    with open(csv_path, encoding="utf-8-sig", newline="") as src:
        reader = csv.DictReader(src)
        missing = [c for c in REQUIRED if c not in (reader.fieldnames or [])]
        if missing:
            raise ValueError(f"{csv_path}: missing columns: {', '.join(missing)}")

        for row in reader:
            ## id 0 is the Sun, which is computed from the ephemeris instead
            if not row["proper"] or row["id"] == "0":
                continue
            dist = float(row["dist"]) if row["dist"] else None
            if dist is not None and dist >= UNKNOWN_DIST_PC:
                dist = None
            mag = float(row["mag"])
            record = [
                row["proper"],
                float(row["ra"]),
                float(row["dec"]),
                mag,
                dist,
                row["spect"] or None,
                int(row["hip"]) if row["hip"] else None,
            ]
            keyed.append(((mag, int(row["id"])), record))

    rows = [record for _, record in sorted(keyed, key=lambda item: item[0])]
    text = json.dumps(
        {"format": 1, "columns": COLUMNS, "rows": rows},
        ensure_ascii=False,
        separators=(",", ":"),
        allow_nan=False,
    )
    out_path.parent.mkdir(parents=True, exist_ok=True)
    ## Bytes, not text mode: Windows would otherwise rewrite the newline
    out_path.write_bytes((text + "\n").encode("utf-8"))
    return {"rows": len(rows)}


def main() -> int:
    try:
        result = build(ROOT / "data" / "hyg_v42.csv", ROOT / "public" / "data" / "named-stars.json")
    except (OSError, ValueError) as err:
        print(f"error: {err}", file=sys.stderr)
        return 1
    print(f"wrote {result['rows']} stars")
    return 0


if __name__ == "__main__":
    sys.exit(main())
