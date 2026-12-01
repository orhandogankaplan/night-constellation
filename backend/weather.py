"""Lightweight weather badge & FX data fetcher using Open-Meteo (no API key required)."""

from __future__ import annotations

import logging
import threading
import time
from typing import Dict

import requests

logger = logging.getLogger(__name__)


def classify_wmo(code: int) -> tuple[str, str, str, str]:
    """Return (kind, tr_desc, day_icon, night_icon) for WMO weather code."""
    if code == 0:
        return ("clear", "Açık", "☀", "🌙")
    if code in (1, 2, 3):
        labels = {1: "Az Bulutlu", 2: "Parçalı Bulutlu", 3: "Bulutlu"}
        day_ic = "🌤" if code == 1 else ("⛅" if code == 2 else "☁")
        night_ic = "🌙" if code == 1 else "☁"
        return ("cloud", labels[code], day_ic, night_ic)
    if code in (45, 48):
        return ("fog", "Sisli", "🌫", "🌫")
    if (51 <= code <= 57) or (61 <= code <= 67) or (80 <= code <= 82):
        desc = "Çiseleme" if code <= 57 else ("Sağanak" if code >= 80 else "Yağmurlu")
        ic = "🌦" if code <= 57 or code >= 80 else "🌧"
        return ("rain", desc, ic, "🌧")
    if (71 <= code <= 77) or (85 <= code <= 86):
        return ("snow", "Karlı", "❄", "❄")
    if 95 <= code <= 99:
        return ("storm", "Fırtına", "⛈", "⛈")
    return ("clear", "Açık", "☀", "🌙")


class WeatherService:
    """Polls Open-Meteo every 15 minutes on a background thread."""

    def __init__(
        self,
        auto_location: bool = True,
        city: str = "Konya",
        lat: float = 37.8715,
        lon: float = 32.4846,
    ) -> None:
        self._lock = threading.Lock()
        self._data: Dict = {
            "ready": False,
            "temp": None,
            "desc": "",
            "icon": "",
            "city": "",
            "kind": "clear",
            "intensity": 0.0,
            "wind": 0.0,
        }
        self._auto_location = bool(auto_location)
        self._lat = float(lat)
        self._lon = float(lon)
        self._city = str(city or "Konya")
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None

    def start(self) -> None:
        if self._thread is not None:
            return
        self._thread = threading.Thread(target=self._loop, daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()

    def get(self) -> Dict:
        with self._lock:
            return dict(self._data)

    def update_location(self, auto_location: bool, city: str, lat: float, lon: float) -> None:
        with self._lock:
            self._auto_location = bool(auto_location)
            self._city = str(city or self._city)
            self._lat = float(lat)
            self._lon = float(lon)

    def get_location(self) -> Dict:
        with self._lock:
            return {"lat": self._lat, "lon": self._lon}

    def _detect_location(self) -> None:
        try:
            r = requests.get("https://ipapi.co/json/", timeout=4.0)
            if r.status_code == 200:
                j = r.json()
                if j.get("latitude") and j.get("longitude"):
                    self._lat = float(j["latitude"])
                    self._lon = float(j["longitude"])
                    self._city = str(j.get("city") or self._city)
        except Exception as exc:
            logger.warning("Weather IP geolocation failed: %s", exc)

    def _loop(self) -> None:
        if self._auto_location:
            self._detect_location()
        while not self._stop.is_set():
            try:
                r = requests.get(
                    "https://api.open-meteo.com/v1/forecast",
                    params={
                        "latitude": self._lat,
                        "longitude": self._lon,
                        "current": "temperature_2m,weather_code,is_day,precipitation,wind_speed_10m",
                    },
                    timeout=5.0,
                )
                if r.status_code == 200:
                    cur = r.json().get("current", {})
                    temp = cur.get("temperature_2m")
                    code = int(cur.get("weather_code", 0))
                    is_day = int(cur.get("is_day", 1)) == 1
                    precip = float(cur.get("precipitation") or 0.0)
                    wind = float(cur.get("wind_speed_10m") or 0.0)
                    kind, desc, day_ic, night_ic = classify_wmo(code)

                    if kind in ("rain", "snow", "storm"):
                        intensity = min(1.0, max(0.3, precip / 5.0))
                    elif kind == "fog":
                        intensity = 0.55
                    elif kind == "cloud":
                        intensity = 0.35
                    else:
                        intensity = 0.0

                    with self._lock:
                        self._data = {
                            "ready": temp is not None,
                            "temp": round(float(temp)) if temp is not None else None,
                            "desc": desc,
                            "icon": day_ic if is_day else night_ic,
                            "city": self._city,
                            "kind": kind,
                            "intensity": round(intensity, 2),
                            "wind": round(wind, 1),
                        }
            except Exception as exc:
                logger.warning("Weather forecast fetch failed: %s", exc)
            for _ in range(90):
                if self._stop.is_set():
                    return
                time.sleep(10)
