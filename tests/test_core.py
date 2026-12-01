"""Offline core tests for Night Constellation CI."""

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from backend.themes import validate_theme
from backend.updater import is_newer_version, parse_version
from version import APP_VERSION


def test_version_format() -> None:
    parts = parse_version(APP_VERSION)
    assert len(parts) >= 2


def test_update_comparison() -> None:
    assert is_newer_version("v99.0.0", APP_VERSION) is True
    assert is_newer_version(f"v{APP_VERSION}", APP_VERSION) is False
    assert is_newer_version("v0.1.0", APP_VERSION) is False


def test_theme_validation() -> None:
    valid = validate_theme({
        "name": "Test Theme",
        "palette": ["#05070e", "#1e2a4a", "#78aaff", "#e0f2ff"],
        "glow": 1.1,
    }, "test_theme")
    assert valid is not None
    assert valid["name"] == "Test Theme"
    assert validate_theme({"name": "Bad", "palette": ["not-a-hex"]}, "bad_theme") is None
