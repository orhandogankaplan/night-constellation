"""Windows System Tray icon & startup registry manager."""

from __future__ import annotations

import logging
import os
import subprocess
import sys
import threading
import webbrowser
from pathlib import Path
from typing import Callable, Dict, Any

from backend.i18n import tr

TRAY_AVAILABLE = False
try:
    import pystray
    from PIL import Image, ImageDraw

    TRAY_AVAILABLE = True
except Exception:
    TRAY_AVAILABLE = False

if sys.platform == "win32":
    import winreg


logger = logging.getLogger(__name__)

RUN_KEY = r"Software\Microsoft\Windows\CurrentVersion\Run"
APP_REG_NAME = "NightConstellation"


def is_startup_enabled() -> bool:
    if sys.platform != "win32":
        return False
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, RUN_KEY, 0, winreg.KEY_READ) as key:
            winreg.QueryValueEx(key, APP_REG_NAME)
            return True
    except OSError:
        return False


def set_startup_enabled(enabled: bool, base_dir: Path) -> bool:
    if sys.platform != "win32":
        return False
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, RUN_KEY, 0, winreg.KEY_SET_VALUE) as key:
            if enabled:
                if getattr(sys, "frozen", False):
                    cmd = f'"{sys.executable}" --wallpaper'
                else:
                    pyw = Path(sys.executable).with_name("pythonw.exe")
                    exe = str(pyw if pyw.exists() else Path(sys.executable))
                    cmd = f'"{exe}" "{base_dir / "main.py"}" --wallpaper'
                winreg.SetValueEx(key, APP_REG_NAME, 0, winreg.REG_SZ, cmd)
            else:
                try:
                    winreg.DeleteValue(key, APP_REG_NAME)
                except FileNotFoundError:
                    pass
        return True
    except OSError:
        return False


def _create_tray_icon() -> "Image.Image":
    img = Image.new("RGBA", (64, 64), (8, 8, 12, 255))
    draw = ImageDraw.Draw(img)
    pts = [(16, 44), (28, 22), (44, 34), (50, 14)]
    draw.line(pts, fill=(235, 240, 255, 210), width=2)
    for x, y in pts:
        draw.ellipse((x - 3, y - 3, x + 3, y + 3), fill=(255, 252, 244, 255))
    draw.ellipse((22, 16, 34, 28), outline=(255, 255, 255, 230), width=2)
    return img


class TrayManager:
    """Runs pystray icon on a daemon thread for live theme, visual toggles, eco, and quit."""

    def __init__(
        self,
        base_dir: Path,
        get_config: Callable[[], Dict[str, Any]],
        update_config: Callable[[Dict[str, Any]], None],
        on_quit: Callable[[], None],
        get_audio_devices: Callable[[], list[str]] | None = None,
        get_themes: Callable[[], Dict[str, Any]] | None = None,
        get_update_info: Callable[[], Dict[str, str] | None] | None = None,
    ) -> None:
        self.base_dir = base_dir
        self.get_config = get_config
        self.update_config = update_config
        self.on_quit = on_quit
        self.get_audio_devices = get_audio_devices
        self.get_themes = get_themes
        self.get_update_info = get_update_info
        self._icon = None

    def start(self) -> None:
        if not TRAY_AVAILABLE:
            return
        threading.Thread(target=self._run, daemon=True).start()

    def stop(self) -> None:
        if self._icon is not None:
            try:
                self._icon.stop()
            except Exception:
                pass

    def _set_theme(self, theme: str):
        def _handler(_icon, _item):
            self.update_config({"theme": theme})

        return _handler

    def _is_theme(self, theme: str):
        return lambda _item: self.get_config().get("theme", "adaptive") == theme

    def _toggle_bool(self, key: str, default: bool = True):
        def _handler(_icon, _item):
            cur = bool(self.get_config().get(key, default))
            self.update_config({key: not cur})

        return _handler

    def _is_bool(self, key: str, default: bool = True):
        return lambda _item: bool(self.get_config().get(key, default))

    def _adjust_offset(self, delta: int | None):
        def _handler(_icon, _item):
            cur = int(self.get_config().get("lyrics_offset_ms", 0))
            new_val = 0 if delta is None else cur + delta
            self.update_config({"lyrics_offset_ms": new_val})

        return _handler

    def _set_audio_device(self, dev_name: str):
        def _handler(_icon, _item):
            self.update_config({"audio_device": dev_name})

        return _handler

    def _is_audio_device(self, dev_name: str):
        return lambda _item: str(self.get_config().get("audio_device", "auto")) == dev_name

    def _build_audio_menu(self):
        items = [
            pystray.MenuItem(
                self._t("audio_auto"),
                self._set_audio_device("auto"),
                checked=self._is_audio_device("auto"),
            )
        ]
        if self.get_audio_devices:
            for dev in self.get_audio_devices():
                items.append(
                    pystray.MenuItem(
                        dev[:46],
                        self._set_audio_device(dev),
                        checked=self._is_audio_device(dev),
                    )
                )
        return items

    def _set_fps(self, fps: int):
        def _handler(_icon, _item):
            self.update_config({"fps_limit": fps})

        return _handler

    def _is_fps(self, fps: int):
        return lambda _item: int(self.get_config().get("fps_limit", 60)) == fps

    def _t(self, key: str) -> str:
        return tr(str(self.get_config().get("locale", "tr-TR")), key)

    def _build_theme_menu(self):
        items = [
            pystray.MenuItem(
                self._t("theme_auto"),
                self._set_theme("adaptive"),
                checked=self._is_theme("adaptive"),
            )
        ]
        themes = self.get_themes() if self.get_themes else {}
        for tid, tdata in themes.items():
            items.append(
                pystray.MenuItem(
                    str(tdata.get("name") or tid),
                    self._set_theme(tid),
                    checked=self._is_theme(tid),
                )
            )
        return items

    def _open_themes_folder(self, _icon, _item) -> None:
        tdir = Path.home() / ".night-constellation" / "themes"
        tdir.mkdir(parents=True, exist_ok=True)
        try:
            if sys.platform == "win32":
                os.startfile(str(tdir))  # type: ignore[attr-defined]
            else:
                subprocess.Popen(["xdg-open", str(tdir)])
        except Exception as exc:
            logger.warning("Failed to open themes folder: %s", exc)

    def _open_log_folder(self, _icon, _item) -> None:
        log_dir = Path.home() / ".night-constellation"
        log_dir.mkdir(parents=True, exist_ok=True)
        try:
            if sys.platform == "win32":
                os.startfile(str(log_dir))  # type: ignore[attr-defined]
            else:
                subprocess.Popen(["xdg-open", str(log_dir)])
        except Exception as exc:
            logger.warning("Failed to open log folder: %s", exc)

    def _toggle_startup(self, _icon, _item) -> None:
        set_startup_enabled(not is_startup_enabled(), self.base_dir)

    def _has_update(self, _item) -> bool:
        return bool(self.get_update_info and self.get_update_info())

    def _update_label(self, _item) -> str:
        info = self.get_update_info() if self.get_update_info else None
        tag = info.get("tag", "") if info else ""
        return self._t("update_available").format(tag=tag)

    def _open_release_page(self, _icon, _item) -> None:
        info = self.get_update_info() if self.get_update_info else None
        url = (info or {}).get("url") or "https://github.com/orhandogankaplan/night-constellation/releases/latest"
        try:
            webbrowser.open(url)
        except Exception as exc:
            logger.warning("Failed to open release page: %s", exc)

    def _quit_clicked(self, _icon, _item) -> None:
        self.stop()
        self.on_quit()

    def _run(self) -> None:
        theme_menu = pystray.Menu(self._build_theme_menu)
        offset_menu = pystray.Menu(
            pystray.MenuItem(self._t("sync_early"), self._adjust_offset(-250)),
            pystray.MenuItem(self._t("sync_reset"), self._adjust_offset(None)),
            pystray.MenuItem(self._t("sync_late"), self._adjust_offset(250)),
        )
        fps_menu = pystray.Menu(
            pystray.MenuItem("30 FPS", self._set_fps(30), checked=self._is_fps(30)),
            pystray.MenuItem("60 FPS", self._set_fps(60), checked=self._is_fps(60)),
            pystray.MenuItem("90 FPS", self._set_fps(90), checked=self._is_fps(90)),
            pystray.MenuItem(self._t("fps_unlimited"), self._set_fps(0), checked=self._is_fps(0)),
        )
        menu = pystray.Menu(
            pystray.MenuItem(self._t("settings"), self._toggle_bool("show_settings", False), checked=self._is_bool("show_settings", False)),
            pystray.MenuItem(self._t("theme"), theme_menu),
            pystray.MenuItem(self._t("fps"), fps_menu),
            pystray.MenuItem(self._t("audio_dev"), pystray.Menu(self._build_audio_menu)),
            pystray.MenuItem(self._t("sync"), offset_menu),
            pystray.MenuItem(self._t("aurora"), self._toggle_bool("show_aurora", True), checked=self._is_bool("show_aurora", True)),
            pystray.MenuItem(self._t("eq"), self._toggle_bool("show_equalizer", True), checked=self._is_bool("show_equalizer", True)),
            pystray.MenuItem(self._t("weather"), self._toggle_bool("show_weather", True), checked=self._is_bool("show_weather", True)),
            pystray.MenuItem(self._t("pomo"), self._toggle_bool("show_pomodoro", False), checked=self._is_bool("show_pomodoro", False)),
            pystray.MenuItem(self._t("translate"), self._toggle_bool("auto_translate", False), checked=self._is_bool("auto_translate", False)),
            pystray.MenuItem(self._t("hud"), self._toggle_bool("show_hud", True), checked=self._is_bool("show_hud", True)),
            pystray.MenuItem(self._t("nebula"), self._toggle_bool("show_nebula", True), checked=self._is_bool("show_nebula", True)),
            pystray.MenuItem(self._t("magnetic"), self._toggle_bool("magnetic_particles", True), checked=self._is_bool("magnetic_particles", True)),
            pystray.MenuItem(self._t("battery_saver"), self._toggle_bool("battery_saver", True), checked=self._is_bool("battery_saver", True)),
            pystray.MenuItem(self._t("auto_eco"), self._toggle_bool("auto_eco", True), checked=self._is_bool("auto_eco", True)),
            pystray.MenuItem(self._t("pause"), self._toggle_bool("paused_visuals", False), checked=self._is_bool("paused_visuals", False)),
            pystray.MenuItem(self._t("multimon"), self._toggle_bool("multi_monitor", False), checked=self._is_bool("multi_monitor", False)),
            pystray.MenuItem(self._t("startup"), self._toggle_startup, checked=lambda _item: is_startup_enabled()),
            pystray.MenuItem(self._t("open_themes"), self._open_themes_folder),
            pystray.MenuItem(self._t("open_logs"), self._open_log_folder),
            pystray.Menu.SEPARATOR,
            pystray.MenuItem(self._update_label, self._open_release_page, visible=self._has_update),
            pystray.MenuItem(self._t("quit"), self._quit_clicked),
        )
        self._icon = pystray.Icon("NightConstellation", _create_tray_icon(), "Night Constellation", menu)
        self._icon.run()
