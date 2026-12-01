"""Real-time Windows WASAPI Loopback audio spectrum, spectral-flux beat & autocorrelation BPM analyzer."""

from __future__ import annotations

import logging
import sys
import threading
import time
from collections import deque
from typing import List, Tuple

import numpy as np

logger = logging.getLogger(__name__)

AUDIO_AVAILABLE = False
if sys.platform == "win32":
    try:
        import pyaudiowpatch as pyaudio

        AUDIO_AVAILABLE = True
    except Exception as exc:
        logger.warning("WASAPI loopback audio unavailable: %s", exc)
        AUDIO_AVAILABLE = False


class BeatBpmAnalyzer:
    """Pure numpy FFT + positive spectral flux + 8s autocorrelation BPM analyzer (no WASAPI dependency)."""

    def __init__(self, num_bands: int = 32) -> None:
        self.num_bands = num_bands
        self._running_peak = 0.25
        self._prev_bands = np.zeros(num_bands, dtype=np.float32)
        self._flux_win: deque[Tuple[float, float]] = deque()
        self._onset_win: deque[Tuple[float, float]] = deque()
        self._drop_win: deque[Tuple[float, float, float]] = deque()
        self._low_since: float = -1.0
        self._base_energy: float = 0.0
        self._base_bass: float = 0.0
        self._rise_since: float = -1.0
        self._last_drop_ts: float = -10.0
        self._bpm_hist: deque[float] = deque(maxlen=5)
        self._bpm_ema = 0.0
        self._last_beat_ts = -1.0
        self._last_bpm_calc_ts = -1.0
        self._cached_window: np.ndarray | None = None
        self._cached_chunk = 0
        self._cached_edges: np.ndarray | None = None
        self._cached_freqs: np.ndarray | None = None
        self._cached_rate = 0

        self.bands: List[float] = [0.0] * num_bands
        self.waveform: List[float] = [0.0] * 32
        self.bass = 0.0
        self.energy = 0.0
        self.flux = 0.0
        self.bpm = 0
        self.bpm_confidence = 0.0
        self.beat_pending = False
        self.drop_pending = False
        self.buildup = 0.0

    def reset(self) -> None:
        self._prev_bands.fill(0.0)
        self._flux_win.clear()
        self._onset_win.clear()
        self._bpm_hist.clear()
        self._bpm_ema = 0.0
        self._last_beat_ts = -1.0
        self._last_bpm_calc_ts = -1.0
        self.flux = 0.0
        self.bpm = 0
        self.bpm_confidence = 0.0
        self.beat_pending = False
        self.drop_pending = False
        self.buildup = 0.0
        self._drop_win.clear()
        self._low_since = -1.0
        self._rise_since = -1.0
        self._base_energy = 0.0
        self._base_bass = 0.0
        self._last_drop_ts = -10.0

    def _ensure_tables(self, chunk: int, rate: int) -> None:
        if self._cached_chunk != chunk:
            self._cached_window = np.hanning(chunk).astype(np.float32)
            self._cached_chunk = chunk
        if self._cached_rate != rate or self._cached_edges is None or self._cached_freqs is None:
            self._cached_freqs = np.fft.rfftfreq(chunk, 1.0 / rate)
            self._cached_edges = np.geomspace(35, min(12000, rate / 2 - 1), self.num_bands + 1)
            self._cached_rate = rate

    def _estimate_bpm_autocorr(self, now: float) -> Tuple[int, float]:
        if len(self._onset_win) < 20:
            return 0, 0.0
        span = 8.0
        dt_bin = 0.02  # 50 Hz uniform onset envelope over last 8 seconds
        n_bins = int(span / dt_bin)
        t_start = now - span
        env = np.zeros(n_bins, dtype=np.float32)
        for ts, val in self._onset_win:
            idx = int((ts - t_start) / dt_bin)
            if 0 <= idx < n_bins:
                env[idx] += val

        env -= float(np.mean(env))
        energy = float(np.dot(env, env))
        if energy <= 1e-8:
            return 0, 0.0

        # Lags corresponding to 55..210 BPM so octave folding can check extremes cleanly
        min_lag = max(1, int(round((60.0 / 210.0) / dt_bin)))
        max_lag = min(n_bins // 2, int(round((60.0 / 55.0) / dt_bin)))
        if max_lag <= min_lag:
            return 0, 0.0

        best_lag = min_lag
        best_corr = -1.0
        scores = []
        for lag in range(min_lag, max_lag + 1):
            c = float(np.dot(env[:-lag], env[lag:])) / energy
            scores.append(c)
            if c > best_corr:
                best_corr = c
                best_lag = lag

        if best_corr <= 0.05:
            return 0, 0.0

        raw_bpm = 60.0 / (best_lag * dt_bin)
        # Octave correction into 70..180 BPM
        while raw_bpm < 70.0:
            raw_bpm *= 2.0
        while raw_bpm > 180.0:
            raw_bpm *= 0.5

        self._bpm_hist.append(raw_bpm)
        med_bpm = float(np.median(list(self._bpm_hist)))
        if self._bpm_ema <= 0.0:
            self._bpm_ema = med_bpm
        else:
            self._bpm_ema = self._bpm_ema * 0.7 + med_bpm * 0.3

        med_score = float(np.median(scores)) if scores else 0.0
        conf = max(0.0, min(1.0, (best_corr - med_score) * 2.2))
        return int(round(self._bpm_ema)), round(conf, 3)

    def process_samples(self, norm_samples: np.ndarray, rate: int, now: float) -> None:
        chunk = len(norm_samples)
        if chunk < 32:
            return
        self._ensure_tables(chunk, rate)

        step = max(1, chunk // 32)
        wave_pts = [float(np.clip(norm_samples[i * step] * 2.5, -1.0, 1.0)) for i in range(32)]

        fft = np.abs(np.fft.rfft(norm_samples * self._cached_window))
        freqs = self._cached_freqs
        edges = self._cached_edges

        raw_bands = np.zeros(self.num_bands, dtype=np.float32)
        for i in range(self.num_bands):
            mask = (freqs >= edges[i]) & (freqs < edges[i + 1])
            raw_bands[i] = float(np.mean(fft[mask])) if np.any(mask) else 0.0

        frame_peak = float(np.max(raw_bands))
        if frame_peak > self._running_peak:
            self._running_peak = self._running_peak * 0.4 + frame_peak * 0.6
        else:
            self._running_peak = max(0.08, self._running_peak * 0.992)

        new_bands = np.clip(np.sqrt(raw_bands / self._running_peak), 0.0, 1.0)

        # (1) Positive spectral flux
        diff = new_bands - self._prev_bands
        flux = float(np.sum(np.maximum(0.0, diff)))
        self._prev_bands = new_bands

        # (2) Adaptive threshold over ~1 second window
        self._flux_win.append((now, flux))
        while self._flux_win and (now - self._flux_win[0][0]) > 1.0:
            self._flux_win.popleft()

        flux_vals = np.array([v for _, v in self._flux_win], dtype=np.float32)
        adaptive_thresh = float(np.mean(flux_vals) + 1.5 * np.std(flux_vals))
        is_beat = flux > max(0.12, adaptive_thresh) and (now - self._last_beat_ts) > 0.25
        if is_beat:
            self._last_beat_ts = now
            self.beat_pending = True

        # (3) Store 8-second onset envelope for autocorrelation
        onset_val = max(0.0, flux - float(np.mean(flux_vals)))
        self._onset_win.append((now, onset_val))
        while self._onset_win and (now - self._onset_win[0][0]) > 8.0:
            self._onset_win.popleft()

        if now - self._last_bpm_calc_ts >= 0.4:
            self._last_bpm_calc_ts = now
            bpm_est, conf = self._estimate_bpm_autocorr(now)
            if bpm_est > 0:
                self.bpm = bpm_est
                self.bpm_confidence = conf

        bass_raw = float(np.max(new_bands[:6]))
        energy = float(np.mean(new_bands))

        for i in range(self.num_bands):
            self.bands[i] = self.bands[i] * 0.35 + float(new_bands[i]) * 0.65
        self.waveform = wave_pts
        self.flux = round(flux, 4)
        if bass_raw > self.bass:
            self.bass = self.bass * 0.25 + bass_raw * 0.75
        else:
            self.bass = self.bass * 0.72 + bass_raw * 0.28
        self.energy = self.energy * 0.45 + energy * 0.55

        # Drop & buildup detection (~4s sliding window)
        self._drop_win.append((now, self.bass, self.energy))
        while self._drop_win and (now - self._drop_win[0][0]) > 4.0:
            self._drop_win.popleft()

        if len(self._drop_win) >= 12:
            avg_e = float(np.mean([e for _, _, e in self._drop_win]))
            if self.energy <= max(0.08, avg_e * 0.60):
                if self._low_since < 0:
                    self._low_since = now
                if (now - self._low_since) >= 1.5:
                    self._base_energy = max(0.06, self.energy)
                    self._base_bass = max(0.08, self.bass)
                    self._rise_since = -1.0
            else:
                if self._base_energy > 0.0 and self.energy > self._base_energy * 1.12:
                    if self._rise_since < 0:
                        self._rise_since = now
                    gain = (self.energy / self._base_energy - 1.0) / 0.80
                    self.buildup = max(0.0, min(1.0, gain))
                    if (
                        (now - self._rise_since) <= 1.0
                        and self.energy >= self._base_energy * 1.80
                        and self.bass >= self._base_bass * 1.80
                        and (now - self._last_drop_ts) >= 8.0
                    ):
                        self.drop_pending = True
                        self._last_drop_ts = now
                        self.buildup = 0.0
                        self._low_since = -1.0
                        self._rise_since = -1.0
                        self._base_energy = 0.0
                else:
                    self._low_since = -1.0
                    self.buildup *= 0.9


_PA_LOCK = threading.Lock()


class AudioReactiveAnalyzer:
    """Captures system loopback audio on Windows with hot-swap & reconnect, delegating analysis to BeatBpmAnalyzer."""

    def __init__(self, num_bands: int = 32, preferred_device: str = "auto") -> None:
        self.num_bands = num_bands
        self._lock = threading.Lock()
        self._analyzer = BeatBpmAnalyzer(num_bands=num_bands)
        self._active = False
        self._preferred_device = (preferred_device or "auto").strip()
        self._device_dirty = False
        self._cached_devices: List[str] = []
        self._stop_event = threading.Event()
        self._thread: threading.Thread | None = None

    def start(self) -> None:
        if not AUDIO_AVAILABLE or self._thread is not None:
            return
        self._thread = threading.Thread(target=self._capture_loop, daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop_event.set()

    def reset(self) -> None:
        with self._lock:
            self._analyzer.reset()

    def set_device(self, device_name: str) -> None:
        with self._lock:
            self._preferred_device = (device_name or "auto").strip()
            self._device_dirty = True

    def list_loopback_devices(self) -> List[str]:
        with self._lock:
            return list(self._cached_devices)

    @staticmethod
    def _collect_loopback_names(p) -> List[str]:
        names: List[str] = []
        try:
            for lb in p.get_loopback_device_info_generator():
                n = str(lb.get("name") or "").strip()
                if n and n not in names:
                    names.append(n)
        except Exception as exc:
            logger.warning("Failed to enumerate loopback devices: %s", exc)
        return names

    @staticmethod
    def _resolve_target_device(p, preferred: str) -> tuple[dict | None, str]:
        wasapi_info = p.get_host_api_info_by_type(pyaudio.paWASAPI)
        def_idx = int(wasapi_info.get("defaultOutputDevice", -1))
        dev_count = int(p.get_device_count())
        default_speakers = p.get_device_info_by_index(def_idx) if 0 <= def_idx < dev_count else {}
        default_name = str(default_speakers.get("name") or "")

        loopbacks = list(p.get_loopback_device_info_generator())

        if preferred and preferred.lower() != "auto":
            for lb in loopbacks:
                if str(lb.get("name") or "").strip() == preferred:
                    return lb, default_name

        if default_speakers.get("isLoopbackDevice", False):
            return default_speakers, default_name

        for lb in loopbacks:
            if default_name and default_name in str(lb.get("name") or ""):
                return lb, default_name

        if hasattr(p, "get_default_wasapi_loopback"):
            try:
                lb_def = p.get_default_wasapi_loopback()
                if lb_def:
                    return lb_def, default_name
            except Exception:
                pass

        if loopbacks:
            return loopbacks[0], default_name
        return None, default_name

    def _capture_loop(self) -> None:
        backoff = 1.0
        chunk = 1024
        while not self._stop_event.is_set():
            p = None
            stream = None
            errored = False
            try:
                with _PA_LOCK:
                    p = pyaudio.PyAudio()
                with self._lock:
                    self._cached_devices = self._collect_loopback_names(p)
                    pref = self._preferred_device
                    self._device_dirty = False
                target_dev, active_default_name = self._resolve_target_device(p, pref)
                if not target_dev:
                    raise RuntimeError("No matching WASAPI loopback device found")

                rate = int(target_dev["defaultSampleRate"])
                channels = max(1, int(target_dev["maxInputChannels"]))
                stream = p.open(
                    format=pyaudio.paInt16,
                    channels=channels,
                    rate=rate,
                    frames_per_buffer=chunk,
                    input=True,
                    input_device_index=target_dev["index"],
                )
                with self._lock:
                    self._active = True
                backoff = 1.0
                last_dev_check = time.monotonic()

                while not self._stop_event.is_set():
                    now = time.monotonic()
                    if now - last_dev_check >= 2.0:
                        last_dev_check = now
                        with self._lock:
                            dirty = self._device_dirty
                            cur_pref = self._preferred_device
                        if dirty:
                            break
                        if not cur_pref or cur_pref.lower() == "auto":
                            try:
                                w_info = p.get_host_api_info_by_type(pyaudio.paWASAPI)
                                d_idx = int(w_info.get("defaultOutputDevice", -1))
                                if 0 <= d_idx < int(p.get_device_count()):
                                    def_info = p.get_device_info_by_index(d_idx)
                                    cur_default_name = str(def_info.get("name") or "")
                                    if cur_default_name and cur_default_name != active_default_name:
                                        logger.info("Default audio output changed (%s -> %s), reconnecting", active_default_name, cur_default_name)
                                        break
                            except Exception as exc:
                                logger.warning("Default audio device check failed: %s", exc)

                    raw = stream.read(chunk, exception_on_overflow=False)
                    samples = np.frombuffer(raw, dtype=np.int16).astype(np.float32)
                    if channels > 1:
                        samples = samples.reshape(-1, channels).mean(axis=1)
                    if len(samples) != chunk:
                        continue
                    norm_samples = samples / 32768.0
                    with self._lock:
                        self._analyzer.process_samples(norm_samples, rate, time.monotonic())
            except Exception as exc:
                errored = True
                with self._lock:
                    self._active = False
                logger.warning("Audio stream error (retrying in %.1fs): %s", backoff, exc)
            finally:
                with self._lock:
                    if errored:
                        self._active = False
                if stream is not None:
                    try:
                        stream.stop_stream()
                        stream.close()
                    except Exception:
                        pass
                if p is not None:
                    with _PA_LOCK:
                        try:
                            p.terminate()
                        except Exception:
                            pass

            if errored and not self._stop_event.is_set():
                self._stop_event.wait(backoff)
                backoff = min(10.0, backoff * 2.0)

    def get_spectrum(self) -> dict:
        with self._lock:
            beat_fired = self._analyzer.beat_pending
            self._analyzer.beat_pending = False
            drop_fired = self._analyzer.drop_pending
            self._analyzer.drop_pending = False
            return {
                "live": self._active,
                "bands": list(self._analyzer.bands),
                "waveform": list(self._analyzer.waveform),
                "bass": self._analyzer.bass,
                "energy": self._analyzer.energy,
                "beat": beat_fired,
                "bpm": self._analyzer.bpm,
                "flux": self._analyzer.flux,
                "bpm_confidence": self._analyzer.bpm_confidence,
                "drop": drop_fired,
                "buildup": round(self._analyzer.buildup, 3),
            }
