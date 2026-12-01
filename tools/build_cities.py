"""
One-time helper to populate all 81 Turkish province center coordinates into frontend/data/cities.js
from https://github.com/AEKHer/il-ilce-koordinat (OpenStreetMap Nominatim data).
Usage: py tools/build_cities.py
"""

from __future__ import annotations

import json
import urllib.request
from pathlib import Path

SOURCE_URL = "https://raw.githubusercontent.com/AEKHer/il-ilce-koordinat/main/cities.json"


def main() -> None:
    req = urllib.request.Request(SOURCE_URL, headers={"User-Agent": "NightConstellation/2.0"})
    with urllib.request.urlopen(req, timeout=20) as resp:
        data = json.loads(resp.read().decode("utf-8"))

    provinces = []
    seen = set()
    items = data if isinstance(data, list) else data.values()
    for row in items:
        if not isinstance(row, dict):
            continue
        name = str(row.get("il") or row.get("name") or row.get("province") or "").strip()
        lat = row.get("lat") or row.get("latitude")
        lon = row.get("lon") or row.get("lng") or row.get("longitude")
        if name and lat is not None and lon is not None and name not in seen:
            seen.add(name)
            provinces.append({"name": name, "lat": round(float(lat), 4), "lon": round(float(lon), 4)})

    provinces.sort(key=lambda x: x["name"])
    out_path = Path(__file__).resolve().parent.parent / "frontend" / "data" / "cities.js"
    out_path.write_text(
        "window.NC_CITIES = " + json.dumps(provinces, ensure_ascii=False, indent=2) + ";\n",
        encoding="utf-8",
    )
    print(f"Wrote {len(provinces)} provinces to {out_path}")


if __name__ == "__main__":
    main()
