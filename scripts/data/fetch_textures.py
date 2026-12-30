#!/usr/bin/env python3
"""Offline downloader for CC BY 4.0 2K equirectangular Solar System maps.

Source: Solar System Scope (https://www.solarsystemscope.com/textures/)
License: Creative Commons Attribution 4.0 International (CC BY 4.0)
Downloads offline into public/textures/ so Wayfinder makes zero runtime network calls.
Converts Earth normal & specular TIFF maps into web-ready JPGs if Pillow is available.
"""

from __future__ import annotations

import pathlib
import sys
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parents[2]
OUT_DIR = ROOT / "public" / "textures"
LICENSE = OUT_DIR / "LICENSE.txt"

BASE = "https://www.solarsystemscope.com/textures/download/"

FILES = [
    ("2k_mercury.jpg", "mercury.jpg"),
    ("2k_venus_surface.jpg", "venus_surface.jpg"),
    ("2k_venus_atmosphere.jpg", "venus_clouds.jpg"),
    ("2k_earth_daymap.jpg", "earth_day.jpg"),
    ("2k_earth_nightmap.jpg", "earth_night.jpg"),
    ("2k_earth_clouds.jpg", "earth_clouds.jpg"),
    ("2k_mars.jpg", "mars.jpg"),
    ("2k_jupiter.jpg", "jupiter.jpg"),
    ("2k_saturn.jpg", "saturn.jpg"),
    ("2k_saturn_ring_alpha.png", "saturn_ring.png"),
    ("2k_uranus.jpg", "uranus.jpg"),
    ("2k_neptune.jpg", "neptune.jpg"),
    ("2k_moon.jpg", "moon.jpg"),
    ("2k_ceres_fictional.jpg", "ceres.jpg"),
]

TIF_FILES = [
    ("2k_earth_normal_map.tif", "earth_normal.jpg"),
    ("2k_earth_specular_map.tif", "earth_specular.jpg"),
]


def download(url: str, dest: pathlib.Path) -> int:
    req = urllib.request.Request(url, headers={"User-Agent": "Wayfinder-Planetarium/2.0"})
    with urllib.request.urlopen(req, timeout=60) as resp:
        data = resp.read()
    dest.write_bytes(data)
    return len(data)


def main() -> int:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    total = 0
    for remote, local in FILES:
        dest = OUT_DIR / local
        sz = download(BASE + remote, dest)
        total += sz
        print(f"  {local:22s} {sz/1024:7.1f} KB", flush=True)

    # Convert Earth normal/specular TIFFs to web JPG using Pillow if available
    try:
        from PIL import Image  # type: ignore
        import io
        for remote, local in TIF_FILES:
            req = urllib.request.Request(BASE + remote, headers={"User-Agent": "Wayfinder-Planetarium/2.0"})
            with urllib.request.urlopen(req, timeout=60) as resp:
                raw = resp.read()
            img = Image.open(io.BytesIO(raw)).convert("RGB")
            dest = OUT_DIR / local
            img.save(dest, "JPEG", quality=88, optimize=True)
            sz = dest.stat().st_size
            total += sz
            print(f"  {local:22s} {sz/1024:7.1f} KB (converted from TIF)", flush=True)
    except Exception as exc:
        print(f"  Skipping TIF normal/specular maps ({exc})")

    LICENSE.write_text(
        "Solar System Equirectangular Texture Pack (2K)\n"
        "Source: Solar System Scope — https://www.solarsystemscope.com/textures/\n"
        "License: Creative Commons Attribution 4.0 International (CC BY 4.0)\n"
        "https://creativecommons.org/licenses/by/4.0/\n"
        "Derived from NASA/JPL-Caltech/USGS public-domain planetary imagery.\n"
        "Reproduce: python scripts/data/fetch_textures.py\n",
        encoding="utf-8",
    )
    print(f"Total textures downloaded: {total/1024/1024:.2f} MB in {OUT_DIR}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
