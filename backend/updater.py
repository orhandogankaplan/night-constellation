"""Opt-in GitHub release update checker (no auto-download/install)."""

from __future__ import annotations

import json
import logging
import re
import threading
import time
import urllib.request
from pathlib import Path
from typing import Dict, Optional, Tuple

from version import APP_VERSION

logger = logging.getLogger(__name__)

GITHUB_LATEST_RELEASE_URL = "https://api.github.com/repos/orhandogankaplan/night-constellation/releases/latest"
FALLBACK_RELEASES_URL = "https://github.com/orhandogankaplan/night-constellation/releases/latest"
CHECK_INTERVAL_SEC = 86400
REQUEST_TIMEOUT_SEC = 4


def parse_version(tag: str) -> Tuple[int, ...]:
    cleaned = str(tag or "").strip().lstrip("vV")
    core = cleaned.split("-", 1)[0].split("+", 1)[0]
    nums = [int(n) for n in re.findall(r"\d+", core)]
    return tuple(nums) if nums else (0,)


def is_newer_version(remote_tag: str, local_version: str = APP_VERSION) -> bool:
    r = parse_version(remote_tag)
    l = parse_version(local_version)
    width = max(len(r), len(l))
    r_pad = r + (0,) * (width - len(r))
    l_pad = l + (0,) * (width - len(l))
    return r_pad > l_pad


class UpdateChecker:
    """Checks GitHub Releases at most once per day when opted in."""

    def __init__(self, cache_path: Path) -> None:
        self._cache_path = cache_path
        self._lock = threading.Lock()
        self._checking = False
        self._available_update: Optional[Dict[str, str]] = None

    def get_available_update(self) -> Optional[Dict[str, str]]:
        with self._lock:
            return dict(self._available_update) if self._available_update else None

    def clear(self) -> None:
        with self._lock:
            self._available_update = None

    def check_async(self, enabled: bool) -> None:
        if not enabled:
            return
        with self._lock:
            if self._checking:
                return
            self._checking = True
        threading.Thread(target=self._check_worker, daemon=True).start()

    def _read_cache(self) -> Dict[str, object]:
        if not self._cache_path.exists():
            return {}
        try:
            data = json.loads(self._cache_path.read_text(encoding="utf-8"))
            return data if isinstance(data, dict) else {}
        except Exception as exc:
            logger.warning("Failed to read update cache: %s", exc)
            return {}

    def _write_cache(self, payload: Dict[str, object]) -> None:
        try:
            self._cache_path.parent.mkdir(parents=True, exist_ok=True)
            self._cache_path.write_text(json.dumps(payload, indent=2), encoding="utf-8")
        except Exception as exc:
            logger.warning("Failed to write update cache: %s", exc)

    def _apply_tag(self, tag_name: str, html_url: str) -> None:
        safe_url = (
            html_url
            if html_url.startswith("https://github.com/orhandogankaplan/night-constellation/")
            else FALLBACK_RELEASES_URL
        )
        if tag_name and is_newer_version(tag_name, APP_VERSION):
            with self._lock:
                self._available_update = {"tag": tag_name, "url": safe_url}
            logger.info("New version available: %s (local %s)", tag_name, APP_VERSION)
        else:
            with self._lock:
                self._available_update = None

    def _check_worker(self) -> None:
        try:
            now = time.time()
            cache = self._read_cache()
            last_ts = float(cache.get("last_check_ts") or 0.0)
            if now - last_ts < CHECK_INTERVAL_SEC:
                self._apply_tag(str(cache.get("latest_tag") or ""), str(cache.get("html_url") or FALLBACK_RELEASES_URL))
                return

            req = urllib.request.Request(
                GITHUB_LATEST_RELEASE_URL,
                headers={
                    "User-Agent": f"NightConstellation/{APP_VERSION}",
                    "Accept": "application/vnd.github+json",
                },
            )
            with urllib.request.urlopen(req, timeout=REQUEST_TIMEOUT_SEC) as resp:
                data = json.loads(resp.read().decode("utf-8"))

            tag_name = str(data.get("tag_name") or "").strip()
            html_url = str(data.get("html_url") or FALLBACK_RELEASES_URL).strip()
            self._write_cache({
                "last_check_ts": now,
                "latest_tag": tag_name,
                "html_url": html_url,
            })
            self._apply_tag(tag_name, html_url)
        except Exception as exc:
            logger.warning("Update check failed: %s", exc)
        finally:
            with self._lock:
                self._checking = False
