"""JSON Theme Loader & Validator for Night Constellation (pure data only)."""

from __future__ import annotations

import json
import logging
import re
from pathlib import Path
from typing import Any, Dict

logger = logging.getLogger(__name__)

HEX_RE = re.compile(r"^#[0-9A-Fa-f]{6}$")
VALID_CLOCK_STYLES = {"macbook", "serif", "neon"}
VALID_PARTICLE_MODES = {"stars", "snow", "matrix"}
VALID_SKY_DAY_MODES = {"dim", "off", "full"}


def get_user_themes_dir() -> Path:
    d = Path.home() / ".night-constellation" / "themes"
    d.mkdir(parents=True, exist_ok=True)
    return d


def validate_theme(raw: Any, fallback_id: str) -> Dict[str, Any] | None:
    if not isinstance(raw, dict):
        return None

    name = str(raw.get("name") or fallback_id).strip()[:40]
    author = str(raw.get("author") or "Unknown").strip()[:40]
    version = str(raw.get("version") or "1.0.0").strip()[:20]

    pal = raw.get("palette")
    if not isinstance(pal, list) or len(pal) != 4:
        return None
    clean_pal = []
    for col in pal:
        if not isinstance(col, str) or not HEX_RE.match(col.strip()):
            return None
        clean_pal.append(col.strip().upper())

    clock_style = str(raw.get("clock_style") or "macbook")
    if clock_style not in VALID_CLOCK_STYLES:
        clock_style = "macbook"

    particle_mode = str(raw.get("particle_mode") or "stars")
    if particle_mode not in VALID_PARTICLE_MODES:
        particle_mode = "stars"

    sky_day_mode = str(raw.get("sky_day_mode") or "dim")
    if sky_day_mode not in VALID_SKY_DAY_MODES:
        sky_day_mode = "dim"

    try:
        glow = max(0.2, min(1.8, float(raw.get("glow", 1.0))))
    except (TypeError, ValueError):
        glow = 1.0

    try:
        fluid_intensity = max(0.0, min(1.5, float(raw.get("fluid_intensity", 0.6))))
    except (TypeError, ValueError):
        fluid_intensity = 0.6

    bloom = bool(raw.get("bloom", True))

    return {
        "name": name,
        "author": author,
        "version": version,
        "palette": clean_pal,
        "clock_style": clock_style,
        "particle_mode": particle_mode,
        "glow": round(glow, 2),
        "bloom": bloom,
        "fluid_intensity": round(fluid_intensity, 2),
        "sky_day_mode": sky_day_mode,
    }


def load_themes(base_dir: Path) -> Dict[str, Dict[str, Any]]:
    """Load built-in themes/ then user ~/.night-constellation/themes/ (user overrides same ID)."""
    themes: Dict[str, Dict[str, Any]] = {}
    dirs = [base_dir / "themes", get_user_themes_dir()]
    for folder in dirs:
        if not folder.exists():
            continue
        for fp in sorted(folder.glob("*.json")):
            theme_id = fp.stem.strip()
            if not theme_id or theme_id == "adaptive":
                continue
            try:
                raw = json.loads(fp.read_text(encoding="utf-8"))
                validated = validate_theme(raw, theme_id)
                if validated is None:
                    logger.warning("Invalid theme schema skipped: %s", fp)
                    continue
                themes[theme_id] = validated
            except Exception as exc:
                logger.warning("Failed to load theme %s: %s", fp, exc)
    return themes
