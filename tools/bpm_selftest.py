"""Offline self-test for BeatBpmAnalyzer using a synthetic 120 BPM click train."""

from __future__ import annotations

import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from backend.audio_reactive import BeatBpmAnalyzer


def main() -> None:
    rate = 44100
    chunk = 1024
    dur_sec = 10.0
    total_samples = int(rate * dur_sec)

    # Generate 120 BPM click train (one sharp percussive click every 0.5 seconds)
    signal = np.zeros(total_samples, dtype=np.float32)
    click_len = int(rate * 0.03)
    t_click = np.arange(click_len, dtype=np.float32) / rate
    click_wave = (np.sin(2.0 * np.pi * 140.0 * t_click) * np.exp(-t_click * 90.0)).astype(np.float32)

    beat_interval = 0.5  # 120 BPM
    pos_sec = 0.1
    while pos_sec < dur_sec - 0.1:
        idx = int(pos_sec * rate)
        end = min(total_samples, idx + click_len)
        signal[idx:end] += click_wave[: end - idx]
        pos_sec += beat_interval

    analyzer = BeatBpmAnalyzer(num_bands=32)
    for start in range(0, total_samples - chunk, chunk):
        now_sec = start / rate
        analyzer.process_samples(signal[start : start + chunk], rate, now_sec)

    print(f"Detected BPM: {analyzer.bpm}, Confidence: {analyzer.bpm_confidence}, Flux: {analyzer.flux}")
    assert abs(analyzer.bpm - 120) <= 3, f"Expected 120 +/- 3 BPM, got {analyzer.bpm}"
    assert analyzer.bpm_confidence > 0.0, "Expected positive bpm_confidence"
    print("PASS: 120 BPM synthetic click train verified within +/- 3 BPM!")


if __name__ == "__main__":
    main()
