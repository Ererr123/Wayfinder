#!/usr/bin/env python3
"""Offline builder for the full confirmed Solar System natural satellites catalog.

Parses the structured table from Wikipedia's 'List of natural satellites' (compiled from
NASA/JPL Solar System Dynamics, MPC, and Scott Sheppard's surveys) and writes a compact
bundle to public/data/systems/moons.json for Earth, Mars, Jupiter, Saturn, Uranus, Neptune,
and Pluto. Only real announced moons with real orbital data are emitted.
"""

from __future__ import annotations

import json
import math
import pathlib
import re
import sys
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parents[2]
OUT_DIR = ROOT / "public" / "data" / "systems"
OUT_JSON = OUT_DIR / "moons.json"
API_URL = "https://en.wikipedia.org/w/api.php?action=parse&page=List_of_natural_satellites&prop=wikitext&format=json"

PARENTS = {"earth", "mars", "jupiter", "saturn", "uranus", "neptune", "pluto"}

MAJOR_IDS = {
    "moon", "phobos", "deimos",
    "io", "europa", "ganymede", "callisto", "amalthea", "metis", "himalia",
    "pan", "janus", "mimas", "enceladus", "tethys", "dione", "rhea", "titan", "hyperion", "iapetus", "phoebe",
    "puck", "miranda", "ariel", "umbriel", "titania", "oberon",
    "larissa", "proteus", "triton", "nereid",
    "charon", "styx", "nix", "kerberos", "hydra",
}

REF_RE = re.compile(r"<ref[^>]*>.*?</ref>|<ref[^/]*/>", re.S)
COMMENT_RE = re.compile(r"<!--.*?-->", re.S)
STYLE_RE = re.compile(r"^\s*(?:style|class|data-sort-value|align|rowspan|colspan|width)\s*=[^|]*\|", re.I)
LINK_RE = re.compile(r"\[\[(?:[^|\]]*\|)?([^\]]+)\]\]")
VAL_RE = re.compile(r"\{\{\s*(?:val|nts)\s*\|([^|}]+)", re.I)
SORT_RE = re.compile(r"\{\{\s*sort\s*\|[^|]*\|([^}]+)\}\}", re.I)
TEMPLATE_RE = re.compile(r"\{\{[^}]*\}\}")
HTML_RE = re.compile(r"<[^>]+>")
NUM_RE = re.compile(r"[-–−]?\d[\d,\s\u00a0]*(?:\.\d+)?")


def strip_markup(s: str) -> str:
    s = COMMENT_RE.sub("", s)
    s = REF_RE.sub("", s)
    s = SORT_RE.sub(r"\1", s)
    # Extract numeric value from {{val|...}} / {{nts|...}}
    def _val(m: re.Match) -> str:
        return m.group(1)
    s = VAL_RE.sub(_val, s)
    s = LINK_RE.sub(r"\1", s)
    s = TEMPLATE_RE.sub("", s)
    s = HTML_RE.sub("", s)
    s = s.replace("'''", "").replace("''", "").replace("&nbsp;", " ").replace("\u00a0", " ")
    s = s.replace("−", "-").replace("–", "-").replace("—", "")
    return s.strip()


def split_cells(row_text: str) -> list[str]:
    # Split on '||' or newline '|'
    lines = []
    for raw_line in row_text.splitlines():
        line = raw_line.strip()
        if not line or line.startswith("!"):
            continue
        if line.startswith("|"):
            line = line[1:]
        ## A "||" inside a template, as in {{val|48300||}}, is an empty argument and not a new cell.
        held = TEMPLATE_RE.sub(lambda m: m.group(0).replace("||", "\0"), line)
        parts = [p.replace("\0", "||") for p in held.split("||")]
        for p in parts:
            lines.append(p.strip())
    return lines


def parse_num(raw: str) -> float | None:
    s = strip_markup(raw)
    if not s:
        return None
    # Strip uncertainty ±... or (...)
    s = re.split(r"[±(]", s)[0]
    m = NUM_RE.search(s)
    if not m:
        return None
    txt = m.group(0).replace(",", "").replace(" ", "")
    try:
        v = float(txt)
    except ValueError:
        return None
    return v if math.isfinite(v) else None


def parse_period(raw: str) -> float | None:
    s = strip_markup(raw).lower()
    if not s:
        return None
    retro = "(r)" in s or " r" in s or s.endswith("r") or s.startswith("-")
    val = parse_num(raw)
    if val is None or val == 0:
        return None
    val = abs(val)
    return -val if retro else val


def parse_year(raw: str) -> int | None:
    s = strip_markup(raw)
    if not s:
        return None
    if "prehistor" in s.lower():
        return None
    m = re.search(r"\b(1[6-9]\d{2}|20\d{2})\b", s)
    return int(m.group(1)) if m else None


def make_id(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")


def main() -> int:
    ## With a path: the saved wikitext of the page, so that a snapshot can be rebuilt offline.
    if len(sys.argv) > 1:
        wt = pathlib.Path(sys.argv[1]).read_text(encoding="utf-8")
    else:
        print("Fetching full natural satellites table...", flush=True)
        req = urllib.request.Request(API_URL, headers={"User-Agent": "Mozilla/5.0 (offline catalog build)"})
        payload = json.loads(urllib.request.urlopen(req, timeout=45).read().decode("utf-8"))
        wt = payload["parse"]["wikitext"]["*"]

    idx = wt.find("== List ==")
    if idx < 0:
        raise RuntimeError("Could not find '== List ==' section")
    table_start = wt.find('{| class="wikitable sortable"', idx)
    table_end = wt.find("\n|}", table_start)
    table_txt = wt[table_start:table_end]

    rows = re.split(r"\n\|-[^\n]*\n", table_txt)
    by_parent: dict[str, list[dict]] = {p: [] for p in sorted(PARENTS)}
    seen: set[tuple[str, str]] = set()

    for r in rows[1:]:
        cells = split_cells(r)
        if len(cells) < 8:
            continue
        # Remove optional leading style attribute on cell text
        clean_cells = [STYLE_RE.sub("", c).strip() for c in cells]
        name = strip_markup(clean_cells[0])
        parent_raw = strip_markup(clean_cells[2]).lower().split()[0] if len(clean_cells) > 2 else ""
        if parent_raw not in PARENTS:
            continue
        if not name or len(name) > 40:
            continue
        # Clean stray footnote markers from name
        name = re.sub(r"\s+", " ", name).strip()
        key = (parent_raw, name.lower())
        if key in seen:
            continue
        seen.add(key)

        numeral = strip_markup(clean_cells[3]) if len(clean_cells) > 3 else ""
        radius_km = parse_num(clean_cells[4]) if len(clean_cells) > 4 else None
        sma_km = parse_num(clean_cells[6]) if len(clean_cells) > 6 else None
        period_d = parse_period(clean_cells[7]) if len(clean_cells) > 7 else None
        disc_year = parse_year(clean_cells[8]) if len(clean_cells) > 8 else None
        ann_year = parse_year(clean_cells[9]) if len(clean_cells) > 9 else None

        if sma_km is None or sma_km <= 0:
            continue

        mid = make_id(name)
        is_major = mid in MAJOR_IDS or (radius_km is not None and radius_km >= 120)
        entry = {
            "id": mid,
            "n": name,
            "r": round(radius_km, 2) if radius_km is not None else None,
            "a": round(sma_km, 1),
            "p": round(period_d, 4) if period_d is not None else None,
            "y": disc_year or ann_year,
            "num": numeral or None,
            "m": 1 if is_major else 0,
        }
        by_parent[parent_raw].append(entry)

    # Sort each planet's moons by semi-major axis
    for p in by_parent:
        by_parent[p].sort(key=lambda x: (x["a"], x["n"]))

    total = sum(len(v) for v in by_parent.values())
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    bundle = {
        "source": "Wikipedia List of natural satellites (compiled from NASA/JPL SSD, MPC & Scott Sheppard)",
        "url": "https://en.wikipedia.org/wiki/List_of_natural_satellites",
        "license": "CC BY-SA 4.0",
        "totalMoons": total,
        "counts": {p: len(v) for p, v in by_parent.items()},
        "planets": by_parent,
    }
    text = json.dumps(bundle, separators=(",", ":"), ensure_ascii=True)
    OUT_JSON.write_text(text, encoding="utf-8")

    lic = OUT_DIR / "LICENSE.txt"
    existing = lic.read_text(encoding="utf-8") if lic.exists() else ""
    if "List_of_natural_satellites" not in existing:
        lic.write_text(
            existing.rstrip()
            + "\n\nSolar System Natural Satellites Catalog (moons.json)\n"
            + "Source: https://en.wikipedia.org/wiki/List_of_natural_satellites\n"
            + "Upstream data: NASA/JPL Solar System Dynamics, Minor Planet Center, Scott Sheppard.\n"
            + "License: Creative Commons Attribution-ShareAlike 4.0 (CC BY-SA 4.0)\n"
            + "Reproduce: python scripts/data/build_moons.py\n"
            + f"Snapshot: {total} confirmed moons ({bundle['counts']}).\n",
            encoding="utf-8",
        )

    print(f"Wrote {OUT_JSON} ({len(text.encode('utf-8'))/1024:.1f} KB): {total} total confirmed moons")
    for p, v in by_parent.items():
        maj = sum(1 for m in v if m["m"])
        print(f"  {p:8s}: {len(v):3d} moons ({maj} major/labeled)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
