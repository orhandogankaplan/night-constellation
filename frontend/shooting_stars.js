/**
 * Night Constellation — Shooting Stars & Meteor Shower Engine
 * Classic script (file:// safe). Exposes window.NC_METEOR_SHOWERS and window.NC_ShootingStars.
 * Radiant coordinates (J2000) sourced from Wikipedia / IMO:
 *   Quadrantids (~Jan 3):  RA 15h 28m (232.0 deg), Dec +50.0 deg
 *   Perseids    (~Aug 12): RA 03h 13m (48.25 deg), Dec +58.0 deg
 *   Leonids     (~Nov 17): RA 10h 17m (154.25 deg), Dec +21.6 deg
 *   Geminids    (~Dec 14): RA 07h 28m (112.0 deg), Dec +32.0 deg
 */
(function () {
  const METEOR_SHOWERS = [
    { key: "quadrantids", name_tr: "Quadrantid", name_en: "Quadrantid", month: 1, day: 3, windowDays: 1, raDeg: 232.0, decDeg: 50.0 },
    { key: "perseids",    name_tr: "Perseid",    name_en: "Perseid",    month: 8, day: 12, windowDays: 1, raDeg: 48.25, decDeg: 58.0 },
    { key: "leonids",     name_tr: "Leonid",     name_en: "Leonid",     month: 11, day: 17, windowDays: 1, raDeg: 154.25, decDeg: 21.6 },
    { key: "geminids",    name_tr: "Geminid",    name_en: "Geminid",    month: 12, day: 14, windowDays: 1, raDeg: 112.0, decDeg: 32.0 },
  ];

  function dayDistance(date, month, day) {
    const y = date.getFullYear();
    const cur = Date.UTC(y, date.getMonth(), date.getDate());
    let best = 999;
    for (const yr of [y - 1, y, y + 1]) {
      const peak = Date.UTC(yr, month - 1, day);
      const diff = Math.abs(cur - peak) / 86400000;
      if (diff < best) best = diff;
    }
    return best;
  }

  function findPeakShower(date) {
    const d = date instanceof Date ? date : new Date();
    for (const sh of METEOR_SHOWERS) {
      if (dayDistance(d, sh.month, sh.day) <= sh.windowDays) {
        return sh;
      }
    }
    return null;
  }

  class ShootingStarsEngine {
    constructor() {
      this.meteors = [];
      this.idleTimer = 8 + Math.random() * 12;
      this.musicCooldown = 14 + Math.random() * 14;
    }

    _spawn(w, h, opts) {
      const rgb = Array.isArray(opts.paletteRGB) && opts.paletteRGB.length >= 3
        ? opts.paletteRGB
        : [140, 220, 255];

      let sx = 0, sy = 0, vx = 0, vy = 0;
      const speed = 580 + Math.random() * 620;

      if (opts.realSky && opts.activeShower && Number.isFinite(opts.activeShower.radiantX)) {
        const rx = opts.activeShower.radiantX;
        const ry = opts.activeShower.radiantY;
        const maxR = Math.min(w, h) * 0.45;
        let placed = false;

        for (let attempt = 0; attempt < 6; attempt++) {
          const theta = Math.random() * Math.PI * 2;
          const dist = 32 + Math.random() * maxR;
          const candX = rx + Math.cos(theta) * dist;
          const candY = ry + Math.sin(theta) * dist;
          if (candX >= -40 && candX <= w + 40 && candY >= -40 && candY <= h * 0.82) {
            const scatter = theta + (Math.random() - 0.5) * 0.14;
            sx = candX;
            sy = candY;
            vx = Math.cos(scatter) * speed;
            vy = Math.sin(scatter) * speed;
            placed = true;
            break;
          }
        }
        if (!placed) {
          const baseTheta = Math.atan2(h * 0.4 - ry, w * 0.5 - rx) + (Math.random() - 0.5) * 0.9;
          sx = w * (0.15 + Math.random() * 0.7);
          sy = h * (0.08 + Math.random() * 0.45);
          vx = Math.cos(baseTheta) * speed;
          vy = Math.sin(baseTheta) * speed;
        }
      } else {
        sx = w * (0.08 + Math.random() * 0.84);
        sy = h * (0.05 + Math.random() * 0.55);
        const theta = Math.random() * Math.PI * 2;
        vx = Math.cos(theta) * speed;
        vy = Math.sin(theta) * speed;
      }

      if (this.meteors.length >= 14) {
        this.meteors.shift();
      }
      this.meteors.push({
        x: sx,
        y: sy,
        vx,
        vy,
        age: 0,
        life: 0.42 + Math.random() * 0.48,
        length: 75 + Math.random() * 115,
        width: 1.4 + Math.random() * 1.4,
        r: Math.round(rgb[0]),
        g: Math.round(rgb[1]),
        b: Math.round(rgb[2]),
      });
    }

    updateAndRender(ctx, w, h, dt, opts) {
      if (!opts || !opts.enabled) {
        if (this.meteors.length) this.meteors.length = 0;
        return;
      }

      const stepDt = Math.min(0.1, Math.max(0.001, dt || 0.016));
      const freqMult = opts.realSky && opts.activeShower ? 4.0 : 1.0;

      if (!opts.isPlaying) {
        this.idleTimer -= stepDt * freqMult;
        if (this.idleTimer <= 0) {
          this._spawn(w, h, opts);
          this.idleTimer = 8 + Math.random() * 12;
        }
      } else {
        this.musicCooldown -= stepDt * freqMult;
        if ((this.musicCooldown <= 0 && opts.beat) || this.musicCooldown < -14) {
          this._spawn(w, h, opts);
          this.musicCooldown = 16 + Math.random() * 16;
        }
      }

      if (!this.meteors.length) return;

      ctx.save();
      ctx.globalCompositeOperation = "screen";
      ctx.lineCap = "round";

      for (let i = this.meteors.length - 1; i >= 0; i--) {
        const m = this.meteors[i];
        m.age += stepDt;
        const p = m.age / m.life;
        if (p >= 1) {
          this.meteors.splice(i, 1);
          continue;
        }

        m.x += m.vx * stepDt;
        m.y += m.vy * stepDt;

        const env = p < 0.15 ? p / 0.15 : Math.pow(1 - (p - 0.15) / 0.85, 1.45);
        const spd = Math.hypot(m.vx, m.vy) || 1;
        const ux = m.vx / spd;
        const uy = m.vy / spd;
        const tailLen = m.length * (0.45 + 0.55 * (1 - p * 0.5));
        const tx = m.x - ux * tailLen;
        const ty = m.y - uy * tailLen;

        const grad = ctx.createLinearGradient(tx, ty, m.x, m.y);
        grad.addColorStop(0.0, `rgba(${m.r}, ${m.g}, ${m.b}, 0)`);
        grad.addColorStop(0.55, `rgba(${m.r}, ${m.g}, ${m.b}, ${(0.45 * env).toFixed(3)})`);
        grad.addColorStop(1.0, `rgba(255, 255, 255, ${(0.95 * env).toFixed(3)})`);

        ctx.strokeStyle = grad;
        ctx.lineWidth = m.width;
        ctx.beginPath();
        ctx.moveTo(tx, ty);
        ctx.lineTo(m.x, m.y);
        ctx.stroke();

        ctx.fillStyle = `rgba(255, 255, 255, ${(0.9 * env).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(m.x, m.y, m.width * 0.95, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.restore();
    }
  }

  window.NC_METEOR_SHOWERS = {
    SHOWERS: METEOR_SHOWERS,
    findPeakShower,
  };
  window.NC_ShootingStars = ShootingStarsEngine;
})();
