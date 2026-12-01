"""Night Constellation — Windows Screensaver (.scr), Live Wallpaper & Desktop Music Skin."""

from __future__ import annotations

import argparse
import json
import logging
from logging.handlers import RotatingFileHandler
import os
import shutil
import subprocess
import sys
import threading
import time
from pathlib import Path
from typing import Any, Dict

import webview

from backend.audio_reactive import AudioReactiveAnalyzer
from backend.eco_monitor import is_fullscreen_app_active
from backend.history_log import ListeningHistory
from backend.lyrics_client import LyricsClient
from backend.media_smtc import WindowsMediaMonitor
from backend.telemetry import SystemTelemetry
from backend.i18n import detect_windows_locale
from backend.themes import load_themes
from backend.updater import UpdateChecker
from version import APP_VERSION
from backend.tray_manager import TrayManager
from backend.weather import WeatherService
from backend.win_wallpaper import attach_as_wallpaper, get_normalized_cursor, get_screen_bounds, start_global_hotkey, strip_window_chrome


def get_base_dir() -> Path:
    if getattr(sys, "frozen", False) and hasattr(sys, "_MEIPASS"):
        return Path(sys._MEIPASS)  # type: ignore[attr-defined]
    return Path(__file__).resolve().parent


DEFAULT_CONFIG: Dict[str, Any] = {
    "locale": "tr-TR",
    "hour_24": True,
    "theme": "adaptive",
    "clock_style": "macbook",
    "clock_size": 88,
    "particle_mode": "stars",
    "custom_motto": "",
    "vinyl_spin": True,
    "ambient_blur": True,
    "orbital_rings": True,
    "night_amber": False,
    "show_aurora": True,
    "show_equalizer": True,
    "show_weather": True,
    "show_pomodoro": False,
    "show_hud": True,
    "show_nebula": True,
    "magnetic_particles": True,
    "auto_translate": False,
    "auto_eco": True,
    "show_settings": False,
    "multi_monitor": False,
    "paused_visuals": False,
    "show_media_card": True,
    "show_radial_visualizer": True,
    "edge_glow_intensity": 1.0,
    "smoky_waves_opacity": 0.65,
    "auto_demo_when_idle": False,
    "screensaver_mouse_deadzone_px": 18,
    "lyrics_offset_ms": 0,
    "weather_auto_location": True,
    "weather_city": "Konya",
    "weather_lat": 37.8715,
    "weather_lon": 32.4846,
    "fps_limit": 60,
    "battery_saver": True,
    "quality": "auto",
    "gl_background": True,
    "fluid": True,
    "fluid_intensity": 0.6,
    "parallax": True,
    "parallax_strength": 1.0,
    "real_sky": True,
    "sky_time_scale": 1.0,
    "sky_debug": False,
    "sky_day_mode": "dim",
    "weather_fx": True,
    "drop_effects": True,
    "shooting_stars": True,
    "audio_device": "auto",
    "check_updates": False,
}


def get_user_data_dir() -> Path:
    data_dir = Path.home() / ".night-constellation"
    data_dir.mkdir(parents=True, exist_ok=True)
    return data_dir


def get_config_path(base_dir: Path) -> Path:
    user_cfg = get_user_data_dir() / "config.json"
    if not user_cfg.exists():
        bundled_cfg = base_dir / "config.json"
        if bundled_cfg.exists():
            try:
                shutil.copy2(bundled_cfg, user_cfg)
            except Exception:
                pass
        else:
            try:
                user_cfg.write_text(
                    json.dumps(DEFAULT_CONFIG, indent=2, ensure_ascii=False),
                    encoding="utf-8",
                )
            except Exception:
                pass
    return user_cfg


def load_config(cfg_path: Path) -> Dict[str, Any]:
    merged = dict(DEFAULT_CONFIG)
    loaded = {}
    try:
        parsed = json.loads(cfg_path.read_text(encoding="utf-8"))
        if isinstance(parsed, dict):
            loaded = parsed
            merged.update(loaded)
    except Exception:
        pass
    if not loaded.get("locale"):
        merged["locale"] = detect_windows_locale()
    return merged


class ApiBridge:
    """Exposed to JavaScript via window.pywebview.api."""

    def __init__(
        self,
        media: WindowsMediaMonitor,
        lyrics: LyricsClient,
        audio: AudioReactiveAnalyzer,
        telemetry: SystemTelemetry,
        history: ListeningHistory,
        weather: WeatherService,
        config: Dict[str, Any],
        cfg_path: Path,
        screensaver_mode: bool,
        wallpaper_mode: bool,
        demo_mode: bool,
        themes: Dict[str, Any] | None = None,
        updater: UpdateChecker | None = None,
    ) -> None:
        self._media = media
        self._lyrics = lyrics
        self._audio = audio
        self._telemetry = telemetry
        self._history = history
        self._weather = weather
        self._config = config
        self._cfg_path = cfg_path
        self._screensaver_mode = screensaver_mode
        self._wallpaper_mode = wallpaper_mode
        self._demo_mode = demo_mode
        self._themes = themes or {}
        self._updater = updater
        self._window: webview.Window | None = None
        self._tray: TrayManager | None = None
        self._stopped = False
        self._last_track_id = ""
        self._cached_lyrics: list = []
        self._lyrics_loading = False
        self._last_tel_ts = 0.0
        self._cached_tel = {"cpu": 0, "ram": 0, "battery": None, "charging": False}
        self._last_eco_ts = 0.0
        self._eco_sleep = False
        self._last_cursor_x = 0.5
        self._last_cursor_y = 0.5
        self._last_cursor_ts = time.monotonic()
        self._recent_cache = self._history.get_recent_with_thumbs(6)
        self._stats_cache = self._history.get_stats()
        self._lock = threading.Lock()

    def attach_window(self, window: webview.Window) -> None:
        self._window = window

    def log_warning(self, message: str) -> None:
        logging.getLogger("frontend").warning("%s", message)

    def open_log_folder(self) -> None:
        if self._tray:
            self._tray._open_log_folder(None, None)

    def open_themes_folder(self) -> None:
        if self._tray:
            self._tray._open_themes_folder(None, None)

    def attach_tray(self, tray: TrayManager | None) -> None:
        self._tray = tray

    def stop_services(self) -> None:
        with self._lock:
            if self._stopped:
                return
            self._stopped = True
        for svc in (self._tray, self._weather, self._media, self._audio):
            if svc is not None:
                try:
                    svc.stop()
                except Exception:
                    pass

    def get_config_copy(self) -> Dict[str, Any]:
        with self._lock:
            return dict(self._config)

    def update_config(self, updates: Dict[str, Any]) -> Dict[str, Any]:
        with self._lock:
            self._config.update(updates)
            snapshot = dict(self._config)
        try:
            self._cfg_path.parent.mkdir(parents=True, exist_ok=True)
            self._cfg_path.write_text(json.dumps(snapshot, indent=2, ensure_ascii=False), encoding="utf-8")
        except Exception:
            pass
        if any(k in updates for k in ("weather_auto_location", "weather_city", "weather_lat", "weather_lon")):
            cfg_now = self.get_config_copy()
            self._weather.update_location(
                bool(cfg_now.get("weather_auto_location", True)),
                str(cfg_now.get("weather_city", "Konya")),
                float(cfg_now.get("weather_lat", 37.8715)),
                float(cfg_now.get("weather_lon", 32.4846)),
            )
            if cfg_now.get("show_weather", True):
                self._weather.start()
        if "audio_device" in updates:
            self._audio.set_device(str(updates["audio_device"] or "auto"))
        return snapshot

    def toggle_paused_visuals(self) -> None:
        cur = bool(self.get_config_copy().get("paused_visuals", False))
        self.update_config({"paused_visuals": not cur})

    def get_init_config(self) -> Dict[str, Any]:
        return {
            "config": self.get_config_copy(),
            "screensaver_mode": self._screensaver_mode,
            "wallpaper_mode": self._wallpaper_mode,
            "demo_mode": self._demo_mode,
            "recent_tracks": self._recent_cache,
            "stats": self._stats_cache,
            "themes": self._themes,
            "app_version": APP_VERSION,
        }

    def get_state(self) -> Dict[str, Any]:
        media_state = self._media.get_state()
        audio_state = self._audio.get_spectrum()

        now = time.monotonic()
        if now - self._last_tel_ts > 1.0:
            self._last_tel_ts = now
            self._cached_tel = self._telemetry.read()

        if now - self._last_eco_ts > 1.2:
            self._last_eco_ts = now
            auto_eco = bool(self.get_config_copy().get("auto_eco", True))
            self._eco_sleep = auto_eco and self._wallpaper_mode and is_fullscreen_app_active()

        track_id = media_state.get("track_id", "")
        if track_id and media_state.get("playing"):
            prev_logged = self._history._last_logged_id
            self._history.record(
                track_id,
                media_state.get("title", ""),
                media_state.get("artist", ""),
                int(audio_state.get("bpm", 0)),
                media_state.get("thumbnail", ""),
            )
            if track_id != prev_logged:
                self._recent_cache = self._history.get_recent_with_thumbs(6)
                self._stats_cache = self._history.get_stats()

        translate_tr = bool(self.get_config_copy().get("auto_translate", False))
        if track_id != self._last_track_id:
            self._audio.reset()
        if track_id and track_id != self._last_track_id and not self._lyrics_loading:
            self._last_track_id = track_id
            self._cached_lyrics = []
            self._lyrics_loading = True
            threading.Thread(
                target=self._fetch_lyrics_bg,
                args=(
                    media_state.get("title", ""),
                    media_state.get("artist", ""),
                    media_state.get("album", ""),
                    media_state.get("duration_ms", 0),
                    track_id,
                    translate_tr,
                ),
                daemon=True,
            ).start()
        elif not track_id:
            self._last_track_id = ""
            self._cached_lyrics = []

        with self._lock:
            lyrics_copy = list(self._cached_lyrics)
            cfg_copy = dict(self._config)

        if self._wallpaper_mode:
            cx, cy = get_normalized_cursor(
                multi_monitor=bool(self.get_config_copy().get("multi_monitor", False))
            )
            dt_c = max(0.001, now - self._last_cursor_ts)
            vx = (cx - self._last_cursor_x) / dt_c
            vy = (cy - self._last_cursor_y) / dt_c
            self._last_cursor_x = cx
            self._last_cursor_y = cy
            self._last_cursor_ts = now
        else:
            cx, cy, vx, vy = 0.5, 0.5, 0.0, 0.0

        return {
            "media": media_state,
            "audio": audio_state,
            "lyrics": lyrics_copy,
            "telemetry": self._cached_tel,
            "weather": self._weather.get(),
            "location": self._weather.get_location(),
            "recent_tracks": self._recent_cache,
            "stats": self._stats_cache,
            "eco_sleep": self._eco_sleep,
            "cursor": {"x": cx, "y": cy, "vx": vx, "vy": vy},
            "config": cfg_copy,
        }

    def _fetch_lyrics_bg(
        self,
        title: str,
        artist: str,
        album: str,
        duration_ms: int,
        track_id: str,
        translate_tr: bool,
    ) -> None:
        try:
            lines = self._lyrics.get_lyrics(title, artist, album, duration_ms, translate_tr=translate_tr)
            with self._lock:
                if self._last_track_id == track_id:
                    self._cached_lyrics = lines
        finally:
            self._lyrics_loading = False

    def play_pause(self) -> bool:
        return self._media.play_pause()

    def next_track(self) -> bool:
        return self._media.next_track()

    def previous_track(self) -> bool:
        return self._media.previous_track()

    def toggle_fullscreen(self) -> None:
        if self._window:
            self._window.toggle_fullscreen()

    def quit_app(self) -> None:
        self.stop_services()
        if self._window:
            try:
                self._window.destroy()
            except Exception:
                pass


def parse_mode(argv: list[str]) -> tuple[str, bool]:
    """Handle Windows screensaver CLI flags (/s, /c, /p), --wallpaper, and --desktop."""
    lowered = [a.lower() for a in argv]
    for arg in lowered:
        if arg.startswith("/p") or arg.startswith("-p"):
            return ("preview", False)
        if arg.startswith("/c") or arg.startswith("-c"):
            return ("config", False)
        if arg.startswith("/s") or arg.startswith("-s"):
            return ("screensaver", False)

    parser = argparse.ArgumentParser(description="Night Constellation")
    parser.add_argument("--desktop", action="store_true", help="Run in interactive desktop mode")
    parser.add_argument("--wallpaper", action="store_true", help="Attach behind Windows desktop icons as live wallpaper")
    parser.add_argument("--demo", action="store_true", help="Start with built-in lyric constellation demo")
    args, _ = parser.parse_known_args(argv)
    if args.wallpaper:
        return ("wallpaper", args.demo)
    return ("desktop", args.demo)


def setup_logging() -> None:
    log_path = get_user_data_dir() / "app.log"
    root_logger = logging.getLogger()
    if root_logger.handlers:
        return
    root_logger.setLevel(logging.INFO)
    handler = RotatingFileHandler(
        log_path, maxBytes=512 * 1024, backupCount=3, encoding="utf-8"
    )
    handler.setFormatter(logging.Formatter("%(asctime)s [%(levelname)s] %(name)s: %(message)s"))
    root_logger.addHandler(handler)


def main() -> None:
    setup_logging()
    base_dir = get_base_dir()
    mode, demo_mode = parse_mode(sys.argv[1:])

    if mode == "preview":
        return

    cfg_path = get_config_path(base_dir)
    if mode == "config":
        if sys.platform == "win32" and cfg_path.exists():
            subprocess.Popen(["notepad.exe", str(cfg_path)])
        return

    config = load_config(cfg_path)
    themes = load_themes(base_dir)
    screensaver_mode = mode == "screensaver"
    wallpaper_mode = mode == "wallpaper"

    media = WindowsMediaMonitor()
    lyrics_dir = get_user_data_dir() / "lyrics"
    lyrics_dir.mkdir(parents=True, exist_ok=True)
    lyrics = LyricsClient(local_dir=lyrics_dir)
    audio = AudioReactiveAnalyzer(preferred_device=str(config.get("audio_device", "auto")))
    telemetry = SystemTelemetry()
    history = ListeningHistory()
    weather = WeatherService(
        auto_location=bool(config.get("weather_auto_location", True)),
        city=str(config.get("weather_city", "Konya")),
        lat=float(config.get("weather_lat", 37.8715)),
        lon=float(config.get("weather_lon", 32.4846)),
    )

    media.start()
    audio.start()
    has_loc = bool(config.get("weather_auto_location", True)) or (config.get("weather_lat") is not None and config.get("weather_lon") is not None)
    if config.get("show_weather", True) and has_loc:
        weather.start()

    updater = UpdateChecker(get_user_data_dir() / "update_cache.json")
    if config.get("check_updates", False):
        updater.check_async(True)

    bridge = ApiBridge(
        media=media,
        lyrics=lyrics,
        audio=audio,
        telemetry=telemetry,
        history=history,
        weather=weather,
        config=config,
        cfg_path=cfg_path,
        screensaver_mode=screensaver_mode,
        wallpaper_mode=wallpaper_mode,
        demo_mode=demo_mode,
        themes=themes,
        updater=updater,
    )

    tray = None
    if not screensaver_mode:
        tray = TrayManager(
            base_dir=base_dir,
            get_config=bridge.get_config_copy,
            update_config=bridge.update_config,
            on_quit=bridge.quit_app,
            get_audio_devices=audio.list_loopback_devices,
            get_themes=lambda: themes,
            get_update_info=updater.get_available_update,
        )
        bridge.attach_tray(tray)
        tray.start()
        start_global_hotkey(bridge.toggle_paused_visuals)

    logger = logging.getLogger(__name__)
    window_title = "Night Constellation"
    html_path = (base_dir / "frontend" / "index.html").as_uri()
    logger.info("Launching mode=%s html=%s", mode, html_path)
    sx, sy, sw, sh = get_screen_bounds(bool(config.get("multi_monitor", False)))
    win_kwargs: Dict[str, Any] = {
        "title": window_title,
        "url": html_path,
        "fullscreen": not wallpaper_mode,
        "frameless": True,
        "on_top": screensaver_mode,
        "background_color": "#040406",
        "js_api": bridge,
    }
    if wallpaper_mode:
        win_kwargs.update({"x": sx, "y": sy, "width": sw, "height": sh})
    window = webview.create_window(**win_kwargs)
    bridge.attach_window(window)

    def _on_start() -> None:
        logger.info("_on_start entered (wallpaper_mode=%s)", wallpaper_mode)
        if wallpaper_mode:
            ok = attach_as_wallpaper(window_title, multi_monitor=bool(config.get("multi_monitor", False)))
            logger.info("attach_as_wallpaper returned %s", ok)
        else:
            ok = strip_window_chrome(window_title)
            logger.info("strip_window_chrome returned %s", ok)

    try:
        logger.info("Calling webview.start()")
        webview.start(func=_on_start, debug=False)
        logger.info("webview.start() exited cleanly")
    except Exception:
        logger.exception("webview.start() crashed")
        raise
    finally:
        bridge.stop_services()


if __name__ == "__main__":
    try:
        main()
    except Exception:
        setup_logging()
        logging.getLogger(__name__).exception("Fatal startup error")
        raise
