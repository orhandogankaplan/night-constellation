/**
 * Night Constellation — 48x48 K-Means (k=4, 8 iter) Album Cover Palette Extractor
 * Classic script (file:// safe). Exposes window.NC_Palette.
 */
(function () {
  const DEFAULT_NIGHT_PALETTE = [
    [18, 28, 56],
    [48, 82, 148],
    [102, 174, 248],
    [245, 206, 128],
  ];

  const FIXED_PALETTES = {
    champagne: [
      [34, 30, 26],
      [110, 96, 78],
      [212, 194, 162],
      [255, 248, 228],
    ],
    cyber_ice: [
      [12, 32, 54],
      [36, 98, 148],
      [84, 186, 240],
      [176, 234, 255],
    ],
    crimson_night: [
      [42, 14, 26],
      [124, 34, 62],
      [214, 72, 114],
      [255, 142, 174],
    ],
  };

  function rgbToHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    let h = 0, s = 0;
    const l = (max + min) * 0.5;
    if (max !== min) {
      const d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
      else if (max === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h /= 6;
    }
    return [h, s, l];
  }

  function hslToRgb(h, s, l) {
    if (s === 0) {
      const v = Math.round(l * 255);
      return [v, v, v];
    }
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    const hue2rgb = (t) => {
      if (t < 0) t += 1;
      if (t > 1) t -= 1;
      if (t < 1 / 6) return p + (q - p) * 6 * t;
      if (t < 1 / 2) return q;
      if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
      return p;
    };
    return [
      Math.round(hue2rgb(h + 1 / 3) * 255),
      Math.round(hue2rgb(h) * 255),
      Math.round(hue2rgb(h - 1 / 3) * 255),
    ];
  }

  function clonePalette(pal) {
    return pal.map((c) => [c[0], c[1], c[2]]);
  }

  function kmeans4(pixels) {
    if (!pixels || pixels.length < 4) return clonePalette(DEFAULT_NIGHT_PALETTE);
    const k = 4;
    const centroids = [];
    for (let i = 0; i < k; i++) {
      const idx = Math.min(pixels.length - 1, Math.floor(((i + 0.5) / k) * pixels.length));
      centroids.push([pixels[idx][0], pixels[idx][1], pixels[idx][2]]);
    }

    const sums = [
      [0, 0, 0, 0],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
    ];

    for (let iter = 0; iter < 8; iter++) {
      for (let c = 0; c < k; c++) sums[c][0] = sums[c][1] = sums[c][2] = sums[c][3] = 0;
      for (let i = 0; i < pixels.length; i++) {
        const px = pixels[i];
        let bestC = 0;
        let bestD = Infinity;
        for (let c = 0; c < k; c++) {
          const dr = px[0] - centroids[c][0];
          const dg = px[1] - centroids[c][1];
          const db = px[2] - centroids[c][2];
          const d = dr * dr + dg * dg + db * db;
          if (d < bestD) {
            bestD = d;
            bestC = c;
          }
        }
        sums[bestC][0] += px[0];
        sums[bestC][1] += px[1];
        sums[bestC][2] += px[2];
        sums[bestC][3] += 1;
      }
      for (let c = 0; c < k; c++) {
        if (sums[c][3] > 0) {
          centroids[c][0] = sums[c][0] / sums[c][3];
          centroids[c][1] = sums[c][1] / sums[c][3];
          centroids[c][2] = sums[c][2] / sums[c][3];
        }
      }
    }

    // Clamp HSL lightness to [0.35, 0.70] for night readability and sort dark -> bright
    const adjusted = centroids.map((c) => {
      const [h, s, l] = rgbToHsl(c[0], c[1], c[2]);
      const clampedL = Math.max(0.35, Math.min(0.7, l));
      const boostedS = Math.max(0.28, Math.min(0.9, s));
      const rgb = hslToRgb(h, boostedS, clampedL);
      return { rgb, lum: clampedL };
    });
    adjusted.sort((a, b) => a.lum - b.lum);
    return adjusted.map((item) => item.rgb);
  }

  class AlbumPaletteEngine {
    constructor() {
      this.cache = new Map();
      this.current = clonePalette(DEFAULT_NIGHT_PALETTE);
      this.fromPal = clonePalette(DEFAULT_NIGHT_PALETTE);
      this.targetPal = clonePalette(DEFAULT_NIGHT_PALETTE);
      this.adaptivePal = clonePalette(DEFAULT_NIGHT_PALETTE);
      this.lerpT = 1.0;
      this.lastThumb = "";
      this.lastTheme = "adaptive";
      this._canvas = document.createElement("canvas");
      this._canvas.width = 48;
      this._canvas.height = 48;
      this._ctx = this._canvas.getContext("2d", { willReadFrequently: true });
      this.customThemes = {};
      this._applyCSS();
    }

    setThemes(themesMap) {
      this.customThemes = themesMap || {};
      const cur = this.lastTheme;
      if (cur !== "adaptive" && this.customThemes[cur]) {
        this._beginTransition(this._hexListToRgb(this.customThemes[cur].palette));
      }
    }

    _hexListToRgb(hexList) {
      if (!Array.isArray(hexList) || hexList.length !== 4) return clonePalette(DEFAULT_NIGHT_PALETTE);
      return hexList.map((hx) => {
        const s = String(hx || "").replace("#", "");
        if (s.length !== 6) return [120, 160, 220];
        return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16)];
      });
    }

    _beginTransition(nextPal) {
      this.fromPal = clonePalette(this.current);
      this.targetPal = clonePalette(nextPal);
      this.lerpT = 0.0;
    }

    setThumbnail(dataUri) {
      const uri = dataUri || "";
      if (uri === this.lastThumb) return;
      this.lastThumb = uri;

      if (!uri) {
        this.adaptivePal = clonePalette(DEFAULT_NIGHT_PALETTE);
        if (this.lastTheme === "adaptive") this._beginTransition(this.adaptivePal);
        return;
      }

      if (this.cache.has(uri)) {
        this.adaptivePal = clonePalette(this.cache.get(uri));
        if (this.lastTheme === "adaptive") this._beginTransition(this.adaptivePal);
        return;
      }

      const img = new Image();
      img.onload = () => {
        try {
          if (!this._ctx) return;
          this._ctx.clearRect(0, 0, 48, 48);
          this._ctx.drawImage(img, 0, 0, 48, 48);
          const data = this._ctx.getImageData(0, 0, 48, 48).data;
          const filtered = [];
          const fallback = [];
          for (let i = 0; i < data.length; i += 4) {
            if (data[i + 3] < 128) continue;
            const r = data[i], g = data[i + 1], b = data[i + 2];
            const [_, s, l] = rgbToHsl(r, g, b);
            fallback.push([r, g, b]);
            // Filter out very dark and very pale/desaturated pixels
            if (l >= 0.12 && l <= 0.88 && s >= 0.14) {
              filtered.push([r, g, b]);
            }
          }
          const pal = kmeans4(filtered.length >= 16 ? filtered : fallback);
          if (this.cache.size > 40) {
            const oldest = this.cache.keys().next().value;
            this.cache.delete(oldest);
          }
          this.cache.set(uri, pal);
          if (this.lastThumb === uri) {
            this.adaptivePal = clonePalette(pal);
            if (this.lastTheme === "adaptive") this._beginTransition(this.adaptivePal);
          }
        } catch (_) {
          this.adaptivePal = clonePalette(DEFAULT_NIGHT_PALETTE);
          if (this.lastTheme === "adaptive") this._beginTransition(this.adaptivePal);
        }
      };
      img.onerror = () => {
        if (this.lastThumb === uri) {
          this.adaptivePal = clonePalette(DEFAULT_NIGHT_PALETTE);
          if (this.lastTheme === "adaptive") this._beginTransition(this.adaptivePal);
        }
      };
      img.src = uri;
    }

    update(dt, themeName) {
      const theme = themeName || "adaptive";
      if (theme !== this.lastTheme) {
        this.lastTheme = theme;
        let desired = DEFAULT_NIGHT_PALETTE;
        if (theme === "adaptive") desired = this.adaptivePal;
        else if (this.customThemes && this.customThemes[theme]) desired = this._hexListToRgb(this.customThemes[theme].palette);
        else if (FIXED_PALETTES[theme]) desired = FIXED_PALETTES[theme];
        this._beginTransition(desired);
      }

      if (this.lerpT < 1.0) {
        this.lerpT = Math.min(1.0, this.lerpT + Math.max(0.001, dt) / 1.2);
        const t = this.lerpT * this.lerpT * (3 - 2 * this.lerpT);
        for (let i = 0; i < 4; i++) {
          for (let c = 0; c < 3; c++) {
            this.current[i][c] = Math.round(
              this.fromPal[i][c] + (this.targetPal[i][c] - this.fromPal[i][c]) * t
            );
          }
        }
        this._applyCSS();
      }
    }

    _applyCSS() {
      const rootStyle = document.documentElement.style;
      for (let i = 0; i < 4; i++) {
        const [r, g, b] = this.current[i];
        rootStyle.setProperty(`--c${i + 1}`, `rgb(${r}, ${g}, ${b})`);
      }
    }

    getGLPalette() {
      return this.current.map((c) => [c[0] / 255, c[1] / 255, c[2] / 255]);
    }

    getAccentRGB() {
      return [this.current[2][0], this.current[2][1], this.current[2][2]];
    }
  }

  window.NC_Palette = AlbumPaletteEngine;
})();
