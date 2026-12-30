#!/usr/bin/env python3
"""Offline builder for confirmed exoplanet systems from the NASA Exoplanet Archive.

Fetches the full confirmed Planetary Systems Composite Parameters table (pscomppars)
via the IPAC TAP API, cross-matches host stars to Wayfinder's HYG star catalog
(core.bin + deep.bin) by HIP number, HD number, or proper name, and writes a compact
JSON bundle to public/data/systems/exoplanets.json.

Only real, confirmed catalog rows are written. No simulated or imputed planets.
"""

from __future__ import annotations

import json
import math
import pathlib
import re
import struct
import sys
import urllib.parse
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parents[2]
STARS_DIR = ROOT / "public" / "data" / "stars"
OUT_DIR = ROOT / "public" / "data" / "systems"
OUT_JSON = OUT_DIR / "exoplanets.json"
OUT_LICENSE = OUT_DIR / "LICENSE.txt"

TAP_URL = "https://exoplanetarchive.ipac.caltech.edu/TAP/sync"
ADQL = (
    "select hostname,pl_name,pl_letter,ra,dec,sy_dist,"
    "pl_orbper,pl_orbsmax,pl_orbeccen,pl_orbincl,"
    "pl_rade,pl_bmasse,pl_eqt,"
    "st_teff,st_rad,st_mass,st_lum,"
    "hip_name,hd_name,disc_year,discoverymethod "
    "from pscomppars "
    "order by hostname,pl_orbsmax,pl_orbper"
)

# Exact column layout from src/js/data/star-format.js (40 bytes/row, little-endian SoA)
COLUMNS = [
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
]
RECORD_BYTES = sum(sz for _, _, sz in COLUMNS)

NUM_RE = re.compile(r"(\d+)")


def parse_cat_num(val: object) -> int | None:
    if not val:
        return None
    m = NUM_RE.search(str(val))
    return int(m.group(1)) if m else None


def norm_name(s: object) -> str:
    if not s:
        return ""
    return re.sub(r"[^a-z0-9]+", "", str(s).lower())


def clean_num(v: object, digits: int = 4) -> float | int | None:
    if v is None:
        return None
    try:
        x = float(v)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(x):
        return None
    if digits == 0:
        return int(round(x))
    return round(x, digits)


def read_hyg_index():
    manifest = json.loads((STARS_DIR / "manifest.json").read_text(encoding="utf-8"))
    by_hip: dict[int, int] = {}
    by_hd: dict[int, int] = {}
    by_name: dict[str, int] = {}
    offset = 0

    for tier_name in ("core", "deep"):
        file_info = manifest["files"][tier_name]
        raw = (STARS_DIR / file_info["bin"]).read_bytes()
        count = sum(file_info["segments"].values())
        assert len(raw) == count * RECORD_BYTES, (
            f"{file_info['bin']}: expected {count * RECORD_BYTES} bytes, got {len(raw)}"
        )

        # Compute byte offset for hip, hd, mag within SoA buffer
        col_off = {}
        cur = 0
        for cname, fmt, sz in COLUMNS:
            col_off[cname] = (cur, fmt, sz)
            cur += count * sz

        hip_arr = struct.unpack_from(f"<{count}I", raw, col_off["hip"][0])
        hd_arr = struct.unpack_from(f"<{count}I", raw, col_off["hd"][0])
        mag_arr = struct.unpack_from(f"<{count}h", raw, col_off["mag"][0])

        for row in range(count):
            gidx = offset + row
            hip = hip_arr[row]
            hd = hd_arr[row]
            mag = mag_arr[row]
            if hip:
                prev = by_hip.get(hip)
                if prev is None or mag < (by_hip_mag := by_hip_mags.get(hip, 99999)):
                    by_hip[hip] = gidx
                    by_hip_mags[hip] = mag
            if hd:
                prev = by_hd.get(hd)
                if prev is None or mag < by_hd_mags.get(hd, 99999):
                    by_hd[hd] = gidx
                    by_hd_mags[hd] = mag

        if tier_name == "core":
            meta = json.loads((STARS_DIR / file_info["meta"]).read_text(encoding="utf-8"))
            for row, proper in meta.get("proper", []):
                key = norm_name(proper)
                if key and key not in by_name:
                    by_name[key] = offset + row

        offset += count

    return by_hip, by_hd, by_name


by_hip_mags: dict[int, int] = {}
by_hd_mags: dict[int, int] = {}


def fetch_nasa_pscomppars() -> list[dict]:
    params = urllib.parse.urlencode({"query": ADQL, "format": "json"})
    url = f"{TAP_URL}?{params}"
    print(f"Fetching NASA Exoplanet Archive pscomppars ({len(ADQL)} chars ADQL)...", flush=True)
    req = urllib.request.Request(
        url,
        headers={"User-Agent": "Wayfinder-Planetarium/2.0 (offline catalog build)"},
    )
    with urllib.request.urlopen(req, timeout=120) as resp:
        payload = resp.read().decode("utf-8")
    rows = json.loads(payload)
    if not isinstance(rows, list) or len(rows) < 4000:
        raise RuntimeError(f"Unexpected NASA TAP response length: {len(rows) if isinstance(rows, list) else type(rows)}")
    print(f"Fetched {len(rows)} confirmed exoplanet rows.", flush=True)
    return rows


def main() -> int:
    by_hip, by_hd, by_name = read_hyg_index()
    print(f"Indexed HYG: {len(by_hip)} HIP, {len(by_hd)} HD, {len(by_name)} proper names.")

    rows = fetch_nasa_pscomppars()

    # Group rows by hostname
    hosts: dict[str, dict] = {}
    for r in rows:
        hostname = (r.get("hostname") or "").strip()
        pl_name = (r.get("pl_name") or "").strip()
        if not hostname or not pl_name:
            continue

        h = hosts.get(hostname)
        if h is None:
            hip = parse_cat_num(r.get("hip_name"))
            hd = parse_cat_num(r.get("hd_name"))
            # Resolve star match in HYG by HIP, then HD, then proper name
            hyg_idx = None
            match_by = None
            if hip and hip in by_hip:
                hyg_idx = by_hip[hip]
                match_by = "hip"
            elif hd and hd in by_hd:
                hyg_idx = by_hd[hd]
                match_by = "hd"
            else:
                nk = norm_name(hostname)
                if nk in by_name:
                    hyg_idx = by_name[nk]
                    match_by = "name"

            # st_lum in pscomppars is log10(L / L_sun)
            lum_log = clean_num(r.get("st_lum"), 4)
            lum_solar = round(10 ** lum_log, 5) if isinstance(lum_log, (int, float)) and -6 <= lum_log <= 6 else None

            h = {
                "name": hostname,
                "hip": hip,
                "hd": hd,
                "match": match_by,
                "hygIdx": hyg_idx,
                "ra": clean_num(r.get("ra"), 5),
                "dec": clean_num(r.get("dec"), 5),
                "dist": clean_num(r.get("sy_dist"), 3),
                "teff": clean_num(r.get("st_teff"), 0),
                "rad": clean_num(r.get("st_rad"), 3),
                "mass": clean_num(r.get("st_mass"), 3),
                "lum": lum_solar,
                "planets": [],
            }
            hosts[hostname] = h

        # Compact planet tuple:
        # [letter, periodDays, smaAu, ecc, inclDeg, radEarth, massEarth, eqTempK, discYear, methodCode]
        method = (r.get("discoverymethod") or "").strip()
        letter = (r.get("pl_letter") or pl_name.replace(hostname, "").strip() or pl_name).strip()
        h["planets"].append([
            letter,
            clean_num(r.get("pl_orbper"), 4),
            clean_num(r.get("pl_orbsmax"), 5),
            clean_num(r.get("pl_orbeccen"), 4),
            clean_num(r.get("pl_orbincl"), 2),
            clean_num(r.get("pl_rade"), 3),
            clean_num(r.get("pl_bmasse"), 3),
            clean_num(r.get("pl_eqt"), 0),
            clean_num(r.get("disc_year"), 0),
            method,
        ])

    # Keep ALL confirmed hosts in a lean schema keyed by integer method table so zero
    # confirmed planets are lost — both HYG-matched stars AND famous non-HYG hosts (like TRAPPIST-1)!
    method_list: list[str] = []
    method_idx: dict[str, int] = {}

    def m_code(name: str) -> int | None:
        if not name:
            return None
        if name not in method_idx:
            method_idx[name] = len(method_list)
            method_list.append(name)
        return method_idx[name]

    compact_hosts = []
    matched_hosts = 0
    matched_planets = 0
    total_planets = 0

    for h in sorted(hosts.values(), key=lambda x: x["name"].lower()):
        if h["hygIdx"] is not None:
            matched_hosts += 1
            matched_planets += len(h["planets"])
        total_planets += len(h["planets"])

        planets_out = []
        for p in h["planets"]:
            planets_out.append([
                p[0], p[1], p[2], p[3], p[4], p[5], p[6], p[7], p[8], m_code(p[9])
            ])
        # Sort by semi-major axis if present, else orbital period
        planets_out.sort(key=lambda p: (
            p[2] if p[2] is not None else 1e9,
            p[1] if p[1] is not None else 1e9,
            p[0],
        ))

        entry = {
            "n": h["name"],
            "p": planets_out,
        }
        if h["hip"]:
            entry["hip"] = h["hip"]
        if h["hd"]:
            entry["hd"] = h["hd"]
        if h["ra"] is not None and h["dec"] is not None:
            entry["ra"] = h["ra"]
            entry["dec"] = h["dec"]
        if h["dist"] is not None and h["dist"] > 0:
            entry["d"] = h["dist"]
        if h["teff"] is not None:
            entry["t"] = h["teff"]
        if h["rad"] is not None:
            entry["r"] = h["rad"]
        if h["mass"] is not None:
            entry["m"] = h["mass"]
        if h["lum"] is not None:
            entry["l"] = h["lum"]
        compact_hosts.append(entry)

    bundle = {
        "source": "NASA Exoplanet Archive (pscomppars)",
        "url": "https://exoplanetarchive.ipac.caltech.edu/",
        "hostCount": len(compact_hosts),
        "planetCount": total_planets,
        "matchedHyghosts": matched_hosts,
        "matchedHygPlanets": matched_planets,
        "methods": method_list,
        "planetFields": [
            "letter", "periodDays", "smaAu", "ecc", "inclDeg",
            "radEarth", "massEarth", "eqTempK", "discYear", "methodIdx",
        ],
        "hosts": compact_hosts,
    }

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    text = json.dumps(bundle, separators=(",", ":"), ensure_ascii=True)
    OUT_JSON.write_text(text, encoding="utf-8")

    OUT_LICENSE.write_text(
        "NASA Exoplanet Archive — Planetary Systems Composite Parameters (pscomppars)\n"
        "Source: https://exoplanetarchive.ipac.caltech.edu/\n"
        "Operator: NASA Exoplanet Science Institute (Caltech/IPAC)\n"
        "Citation: NASA Exoplanet Archive, IPAC/Caltech (DOI: 10.26133/NEA13)\n"
        "Data Policy: Publicly accessible scientific catalog for research and educational use.\n"
        "Reproduce: python scripts/data/build_exoplanets.py\n"
        f"Snapshot: {len(compact_hosts)} host systems, {total_planets} confirmed exoplanets "
        f"({matched_hosts} hosts / {matched_planets} planets cross-matched to HYG v4.2).\n",
        encoding="utf-8",
    )

    size_kb = len(text.encode("utf-8")) / 1024
    print(f"Wrote {OUT_JSON} ({size_kb:.1f} KB): {len(compact_hosts)} hosts, {total_planets} confirmed planets.")
    print(f"HYG cross-match: {matched_hosts} hosts, {matched_planets} planets.")

    spot_checks = ["TRAPPIST-1", "51 Peg", "Proxima Cen", "tau Cet", "eps Eri", "HD 209458", "Kepler-186", "GJ 581", "55 Cnc", "beta Pic"]
    by_n = {h["name"].lower(): h for h in hosts.values()}
    print("Spot checks:")
    for sc in spot_checks:
        h = by_n.get(sc.lower())
        if h:
            print(f"  {sc}: {len(h['planets'])} planets, hip={h['hip']}, hd={h['hd']}, hygMatch={h['match']}")
        else:
            print(f"  {sc}: NOT FOUND")
    return 0


if __name__ == "__main__":
    sys.exit(main())
