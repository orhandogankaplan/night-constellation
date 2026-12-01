"""Bilingual (tr-TR / en-US) dictionary for TrayManager & Windows UI language detection."""

from __future__ import annotations

import ctypes
import sys
from typing import Dict

TRAY_STRINGS: Dict[str, Dict[str, str]] = {
    "tr-TR": {
        "settings": "Ayarlar Paneli (S)",
        "theme": "Tema",
        "theme_auto": "Otomatik (Albüm Rengi)",
        "fps": "FPS",
        "fps_unlimited": "Sınırsız (0)",
        "audio_dev": "Ses Cihazı",
        "audio_auto": "Otomatik (Varsayılan)",
        "sync": "Söz Senkronu",
        "sync_early": "Erken (-250 ms)",
        "sync_reset": "Sıfırla (0 ms)",
        "sync_late": "Geç (+250 ms)",
        "aurora": "Aurora Kuzey Işıkları",
        "eq": "Alt Cam Ekolayzır",
        "weather": "Hava Durumu Rozeti",
        "pomo": "Odak / Pomodoro (P)",
        "translate": "Türkçe Söz Çevirisi",
        "hud": "HUD Telemetri (H)",
        "nebula": "3D Galaksi (N)",
        "magnetic": "Manyetik Parçacık Fiziği",
        "battery_saver": "Pil Tasarrufu (Oto 30 FPS)",
        "auto_eco": "Auto-Eco (Oyun Modu)",
        "pause": "Efektleri Duraklat (Ctrl+Alt+N)",
        "multimon": "Çoklu Monitör (Yeniden Başlat)",
        "startup": "Windows ile Başlat",
        "open_themes": "Temalar Klasörünü Aç",
        "open_logs": "Log Klasörünü Aç",
        "update_available": "Yeni sürüm var: {tag}",
        "quit": "Çıkış",
    },
    "en-US": {
        "settings": "Settings Panel (S)",
        "theme": "Theme",
        "theme_auto": "Auto (Album Color)",
        "fps": "FPS",
        "fps_unlimited": "Unlimited (0)",
        "audio_dev": "Audio Device",
        "audio_auto": "Auto (Default)",
        "sync": "Lyrics Sync",
        "sync_early": "Early (-250 ms)",
        "sync_reset": "Reset (0 ms)",
        "sync_late": "Late (+250 ms)",
        "aurora": "Aurora Borealis",
        "eq": "Bottom Glass Equalizer",
        "weather": "Weather Badge",
        "pomo": "Focus / Pomodoro (P)",
        "translate": "Turkish Lyrics Translation",
        "hud": "HUD Telemetry (H)",
        "nebula": "3D Galaxy (Nebula)",
        "magnetic": "Magnetic Particle Physics",
        "battery_saver": "Battery Saver (Auto 30 FPS)",
        "auto_eco": "Auto-Eco (Fullscreen Pause)",
        "pause": "Pause Visuals (Ctrl+Alt+N)",
        "multimon": "Multi-Monitor (Restart)",
        "startup": "Start with Windows",
        "open_themes": "Open Themes Folder",
        "open_logs": "Open Log Folder",
        "update_available": "Update available: {tag}",
        "quit": "Quit",
    },
}


def detect_windows_locale() -> str:
    if sys.platform == "win32":
        try:
            lang_id = ctypes.windll.kernel32.GetUserDefaultUILanguage()
            if (lang_id & 0x3FF) == 0x1F:  # LANG_TURKISH
                return "tr-TR"
            return "en-US"
        except Exception:
            pass
    return "tr-TR"


def tr(locale: str, key: str) -> str:
    loc = "en-US" if str(locale).lower().startswith("en") else "tr-TR"
    return TRAY_STRINGS[loc].get(key, TRAY_STRINGS["tr-TR"].get(key, key))
