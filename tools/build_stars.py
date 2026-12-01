"""
One-time builder for Night Constellation Real Sky catalog (Yale Bright Star Catalog V/50).
Source URL: https://cdsarc.cds.unistra.fr/ftp/cats/V/50/catalog.gz

Usage:
  py tools/build_stars.py                      # Downloads catalog.gz automatically
  py tools/build_stars.py path/to/catalog.gz   # Or reads a local catalog / catalog.gz file
"""

from __future__ import annotations

import gzip
import json
import sys
import urllib.request
from pathlib import Path

CATALOG_URL = "https://cdsarc.cds.unistra.fr/ftp/cats/V/50/catalog.gz"


def read_catalog_lines(src_path: Path | None) -> list[str]:
    if src_path is not None and src_path.exists():
        raw = src_path.read_bytes()
        if src_path.suffix == ".gz" or raw[:2] == b"\x1f\x8b":
            text = gzip.decompress(raw).decode("ascii", errors="replace")
        else:
            text = raw.decode("ascii", errors="replace")
        return text.splitlines()

    print(f"Downloading Yale Bright Star Catalog (V/50) from {CATALOG_URL} ...")
    req = urllib.request.Request(CATALOG_URL, headers={"User-Agent": "NightConstellation/2.0"})
    with urllib.request.urlopen(req, timeout=30) as resp:
        raw = resp.read()
    text = gzip.decompress(raw).decode("ascii", errors="replace")
    return text.splitlines()


def parse_bsc5(lines: list[str], mag_limit: float = 5.0) -> list[list]:
    """Parse V/50 fixed-width lines (1-based bytes converted to 0-based slices)."""
    stars: list[list] = []
    for line in lines:
        if len(line) < 114:
            continue
        try:
            hr = int(line[0:4].strip())
            name = " ".join(line[4:14].split())
            ra_h_s = line[75:77].strip()
            ra_m_s = line[77:79].strip()
            ra_s_s = line[79:83].strip()
            de_sign = line[83:84]
            de_d_s = line[84:86].strip()
            de_m_s = line[86:88].strip()
            de_s_s = line[88:90].strip()
            vmag_s = line[102:107].strip()
            bv_s = line[109:114].strip()

            if not (ra_h_s and ra_m_s and ra_s_s and de_d_s and vmag_s):
                continue

            vmag = float(vmag_s)
            if vmag >= mag_limit:
                continue

            ra_deg = (int(ra_h_s) + int(ra_m_s) / 60.0 + float(ra_s_s) / 3600.0) * 15.0
            dec_abs = int(de_d_s) + int(de_m_s or 0) / 60.0 + int(de_s_s or 0) / 3600.0
            dec_deg = -dec_abs if de_sign == "-" else dec_abs
            bv = float(bv_s) if bv_s else 0.0

            stars.append([
                round(ra_deg, 4),
                round(dec_deg, 4),
                round(vmag, 2),
                round(bv, 2),
                name,
                hr,
            ])
        except Exception:
            continue
    return stars


def main() -> None:
    src = Path(sys.argv[1]) if len(sys.argv) > 1 else None
    lines = read_catalog_lines(src)
    stars = parse_bsc5(lines, mag_limit=5.0)
    out_path = Path(__file__).resolve().parent.parent / "frontend" / "data" / "stars.js"
    out_path.parent.mkdir(parents=True, exist_ok=True)
    payload = "window.NC_STARS = " + json.dumps(stars, ensure_ascii=False, separators=(",", ":")) + ";\n"
    out_path.write_text(payload, encoding="utf-8")
    print(f"Wrote {len(stars)} stars (V < 5.0) to {out_path}")


if __name__ == "__main__":
    main()
