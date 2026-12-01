/**
 * Night Constellation — Real-Time Astronomical Sky (Sun, Moon, Twilight, Stars & Stereographic Projection)
 * Classic script (file:// safe). Exposes window.NC_Sky and window.NC_SKY_SELFTEST().
 */
(function () {
  const DEG2RAD = Math.PI / 180;
  const RAD2DEG = 180 / Math.PI;

  function julianDate(date) {
    return date.getTime() / 86400000.0 + 2440587.5;
  }

  function normDeg(d) {
    return ((d % 360) + 360) % 360;
  }

  function gmstDeg(jd) {
    const T = (jd - 2451545.0) / 36525.0;
    return normDeg(
      280.46061837 + 360.98564736629 * (jd - 2451545.0) + 0.000387933 * T * T - (T * T * T) / 38710000.0
    );
  }

  function raDecToAltAz(raDeg, decDeg, lstDeg, latDeg) {
    const haRad = (lstDeg - raDeg) * DEG2RAD;
    const decRad = decDeg * DEG2RAD;
    const latRad = latDeg * DEG2RAD;
    const sinAlt = Math.sin(decRad) * Math.sin(latRad) + Math.cos(decRad) * Math.cos(latRad) * Math.cos(haRad);
    const altRad = Math.asin(Math.max(-1, Math.min(1, sinAlt)));
    const azRad = Math.atan2(
      -Math.cos(decRad) * Math.sin(haRad),
      Math.sin(decRad) * Math.cos(latRad) - Math.cos(decRad) * Math.sin(latRad) * Math.cos(haRad)
    );
    return { altRad, altDeg: altRad * RAD2DEG, azRad };
  }

  function computeSunEcliptic(jd) {
    const n = jd - 2451545.0;
    const L = normDeg(280.460 + 0.9856474 * n);
    const g = normDeg(357.528 + 0.9856003 * n) * DEG2RAD;
    const lon = normDeg(L + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g));
    const eps = (23.439 - 0.0000004 * n) * DEG2RAD;
    const lonRad = lon * DEG2RAD;
    const ra = normDeg(Math.atan2(Math.cos(eps) * Math.sin(lonRad), Math.cos(lonRad)) * RAD2DEG);
    const dec = Math.asin(Math.sin(eps) * Math.sin(lonRad)) * RAD2DEG;
    const eqTimeMin = 4.0 * ((L - ra + 540) % 360 - 180);
    return { lonDeg: lon, raDeg: ra, decDeg: dec, eqTimeMin };
  }

  function computeMoonEcliptic(jd) {
    const d = jd - 2451545.0;
    const L0 = normDeg(218.316 + 13.176396 * d);
    const M = normDeg(134.963 + 13.064993 * d) * DEG2RAD;
    const F = normDeg(93.272 + 13.229350 * d) * DEG2RAD;
    const lon = normDeg(L0 + 6.289 * Math.sin(M));
    const lat = 5.128 * Math.sin(F);
    const eps = (23.439 - 0.0000004 * d) * DEG2RAD;
    const lonR = lon * DEG2RAD;
    const latR = lat * DEG2RAD;
    const ra = normDeg(
      Math.atan2(Math.sin(lonR) * Math.cos(eps) - Math.tan(latR) * Math.sin(eps), Math.cos(lonR)) * RAD2DEG
    );
    const dec = Math.asin(Math.sin(latR) * Math.cos(eps) + Math.cos(latR) * Math.sin(eps) * Math.sin(lonR)) * RAD2DEG;
    return { lonDeg: lon, raDeg: ra, decDeg: dec };
  }

  function getTwilightPhase(sunAltDeg) {
    if (sunAltDeg >= 0) return "gündüz";
    if (sunAltDeg >= -6) return "sivil alacakaranlık";
    if (sunAltDeg >= -12) return "nautik alacakaranlık";
    if (sunAltDeg >= -18) return "astronomik alacakaranlık";
    return "gece";
  }

  function getMoonPhaseInfo(sunLonDeg, moonLonDeg) {
    const elong = normDeg(moonLonDeg - sunLonDeg);
    const illum = 0.5 * (1 - Math.cos(elong * DEG2RAD));
    let name = "Hilal";
    if (elong < 22.5 || elong >= 337.5) name = "Yeni Ay";
    else if (elong < 67.5) name = "Hilal";
    else if (elong < 112.5) name = "İlk Dördün";
    else if (elong < 157.5) name = "Şişkin Ay";
    else if (elong < 202.5) name = "Dolunay";
    else if (elong < 247.5) name = "Şişkin Ay";
    else if (elong < 292.5) name = "Son Dördün";
    else name = "Hilal";
    return { elongDeg: elong, illum, name, waxing: elong < 180 };
  }

  function formatSunEvent(simDate, latDeg, lonDeg, sun) {
    const latR = latDeg * DEG2RAD;
    const decR = sun.decDeg * DEG2RAD;
    const cosH0 = (Math.sin(-0.833 * DEG2RAD) - Math.sin(latR) * Math.sin(decR)) / (Math.cos(latR) * Math.cos(decR));
    if (cosH0 < -1 || cosH0 > 1) return "";
    const ha0Deg = Math.acos(cosH0) * RAD2DEG;
    const tzOffsetMin = -simDate.getTimezoneOffset();
    const solarNoonMin = 720 - 4 * lonDeg - sun.eqTimeMin + tzOffsetMin;
    const sunriseMin = ((solarNoonMin - ha0Deg * 4) % 1440 + 1440) % 1440;
    const sunsetMin = ((solarNoonMin + ha0Deg * 4) % 1440 + 1440) % 1440;
    const nowMin = simDate.getHours() * 60 + simDate.getMinutes();
    const fmt = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(Math.floor(m % 60)).padStart(2, "0")}`;
    if (nowMin >= sunriseMin && nowMin < sunsetMin) {
      return `Gün batımı ${fmt(sunsetMin)}`;
    }
    return `Gün doğumu ${fmt(sunriseMin)}`;
  }

  function bvToColor(bv) {
    const c = Math.max(-0.35, Math.min(1.6, Number(bv || 0)));
    if (c < 0.0) {
      const t = (c + 0.35) / 0.35;
      return [Math.round(165 + 75 * t), Math.round(200 + 45 * t), 255];
    }
    if (c < 0.55) {
      const t = c / 0.55;
      return [255, Math.round(248 - 10 * t), Math.round(255 - 45 * t)];
    }
    const t = Math.min(1.0, (c - 0.55) / 1.05);
    return [255, Math.round(238 - 78 * t), Math.round(210 - 110 * t)];
  }

  class RealSkyEngine {
    constructor() {
      this._startPerf = performance.now();
      this._startEpoch = Date.now();
      this.infoText = "";
      this.visibleConstellations = [];
      this.activeShower = null;
    }

    getVisibleConstellations() {
      return this.visibleConstellations || [];
    }

    _project(altRad, azRad, cx, cy, domeRadius) {
      const r = domeRadius * Math.tan((Math.PI * 0.5 - altRad) * 0.5);
      return { x: cx + r * Math.sin(azRad), y: cy - r * Math.cos(azRad) };
    }

    _drawSkyGradient(ctx, w, h, sunAltDeg, dayMode) {
      if (dayMode === "off" || sunAltDeg < -18) return;
      const g = ctx.createLinearGradient(0, 0, 0, h);
      if (sunAltDeg >= 0) {
        if (dayMode === "full") {
          g.addColorStop(0, "rgba(22, 62, 128, 0.78)");
          g.addColorStop(1, "rgba(58, 120, 194, 0.72)");
        } else {
          // "dim": dark deep blue so clock & media card remain legible
          g.addColorStop(0, "rgba(6, 16, 36, 0.48)");
          g.addColorStop(1, "rgba(18, 44, 84, 0.42)");
        }
      } else {
        // Twilight (-18..0): purple top -> warm orange/amber horizon
        const t = (sunAltDeg + 18) / 18;
        const aTop = (0.12 + t * 0.25).toFixed(2);
        const aBot = (0.16 + t * 0.34).toFixed(2);
        g.addColorStop(0, `rgba(28, 18, 56, ${aTop})`);
        g.addColorStop(0.65, `rgba(74, 34, 78, ${aTop})`);
        g.addColorStop(1, `rgba(196, 92, 48, ${aBot})`);
      }
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    }

    _drawMoon(ctx, mx, my, sunX, sunY, moonInfo) {
      const mr = 16;
      ctx.save();
      // Atmospheric glow
      const glow = ctx.createRadialGradient(mx, my, mr * 0.4, mx, my, mr * 3.2);
      glow.addColorStop(0, "rgba(248, 244, 224, 0.32)");
      glow.addColorStop(1, "rgba(248, 244, 224, 0)");
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(mx, my, mr * 3.2, 0, Math.PI * 2);
      ctx.fill();

      // Dark unlit disc
      ctx.fillStyle = "rgba(18, 22, 34, 0.85)";
      ctx.beginPath();
      ctx.arc(mx, my, mr, 0, Math.PI * 2);
      ctx.fill();

      // Clip to moon disc & orient bright limb toward the Sun
      ctx.beginPath();
      ctx.arc(mx, my, mr, 0, Math.PI * 2);
      ctx.clip();

      const angToSun = Math.atan2(sunY - my, sunX - mx);
      ctx.translate(mx, my);
      ctx.rotate(angToSun);

      // Lit hemisphere (+X side points toward Sun)
      ctx.fillStyle = "rgba(252, 248, 232, 0.94)";
      ctx.beginPath();
      ctx.arc(0, 0, mr, -Math.PI * 0.5, Math.PI * 0.5);
      const termRx = Math.abs(Math.cos(moonInfo.elongDeg * DEG2RAD)) * mr;
      const ccw = moonInfo.illum < 0.5;
      ctx.ellipse(0, 0, Math.max(0.5, termRx), mr, 0, Math.PI * 0.5, -Math.PI * 0.5, ccw);
      ctx.closePath();
      ctx.fill();

      // Subtle mare texture spots
      ctx.fillStyle = "rgba(120, 125, 140, 0.22)";
      ctx.beginPath();
      ctx.arc(3, -4, 4.2, 0, Math.PI * 2);
      ctx.arc(-2, 5, 3.1, 0, Math.PI * 2);
      ctx.arc(5, 3, 2.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    render(ctx, w, h, nowSec, location, config) {
      const latDeg = Number(location?.lat ?? 37.8715);
      const lonDeg = Number(location?.lon ?? 32.4846);
      const timeScale = Number(config?.sky_time_scale ?? 1.0);
      const elapsedMs = (performance.now() - this._startPerf) * timeScale;
      const simDate = new Date(this._startEpoch + elapsedMs);
      const jd = julianDate(simDate);
      const lstDeg = normDeg(gmstDeg(jd) + lonDeg);

      const sun = computeSunEcliptic(jd);
      const sunPos = raDecToAltAz(sun.raDeg, sun.decDeg, lstDeg, latDeg);
      const moon = computeMoonEcliptic(jd);
      const moonPos = raDecToAltAz(moon.raDeg, moon.decDeg, lstDeg, latDeg);
      const moonInfo = getMoonPhaseInfo(sun.lonDeg, moon.lonDeg);

      const sunEvt = formatSunEvent(simDate, latDeg, lonDeg, sun);
      const phaseName = getTwilightPhase(sunPos.altDeg);
      this.infoText = sunPos.altDeg >= 0
        ? `${phaseName.charAt(0).toUpperCase() + phaseName.slice(1)}${sunEvt ? " · " + sunEvt : ""}`
        : `${moonInfo.name}${sunEvt ? " · " + sunEvt : ""}`;

      const dayMode = config?.sky_day_mode || "dim";
      ctx.save();
      this._drawSkyGradient(ctx, w, h, sunPos.altDeg, dayMode);

      const starVis = sunPos.altDeg >= 0
        ? (dayMode === "full" ? 0.0 : dayMode === "dim" ? 0.25 : 1.0)
        : (sunPos.altDeg > -12 ? 0.45 : 1.0);

      const cx = w * 0.5;
      const cy = h * 0.5;
      const domeRadius = Math.min(w, h) * 0.48;
      const sunProj = this._project(sunPos.altRad, sunPos.azRad, cx, cy, domeRadius);

      this.activeShower = null;
      if (window.NC_METEOR_SHOWERS && window.NC_METEOR_SHOWERS.findPeakShower) {
        const peak = window.NC_METEOR_SHOWERS.findPeakShower(simDate);
        if (peak) {
          const radPos = raDecToAltAz(peak.raDeg, peak.decDeg, lstDeg, latDeg);
          const radProj = this._project(radPos.altRad, radPos.azRad, cx, cy, domeRadius);
          this.activeShower = {
            ...peak,
            radiantX: radProj.x,
            radiantY: radProj.y,
            altDeg: radPos.altDeg,
          };
        }
      }

      if (moonPos.altDeg > -2) {
        const moonProj = this._project(moonPos.altRad, moonPos.azRad, cx, cy, domeRadius);
        this._drawMoon(ctx, moonProj.x, moonProj.y, sunProj.x, sunProj.y, moonInfo);
      }

      const stars = window.NC_STARS || [];
      if (!stars.length || starVis <= 0.01) {
        ctx.restore();
        return;
      }

      const debugOn = Boolean(config?.sky_debug);
      const projectedByHr = new Map();

      for (let i = 0; i < stars.length; i++) {
        const st = stars[i];
        const pos = raDecToAltAz(st[0], st[1], lstDeg, latDeg);
        if (pos.altDeg <= 0) continue;

        const pt = this._project(pos.altRad, pos.azRad, cx, cy, domeRadius);
        const mag = st[2];
        const bv = st[3];
        const name = st[4] || "";
        const hr = st[5];

        if (hr !== undefined) {
          projectedByHr.set(hr, { x: pt.x, y: pt.y, name, mag });
        }

        const twinkle = 0.84 + 0.16 * Math.sin(nowSec * (1.8 + (i % 7) * 0.35) + i);
        const magNorm = Math.max(0.15, Math.min(1.0, (5.2 - mag) / 5.5));
        const alpha = Math.min(0.98, (0.25 + magNorm * 0.75) * twinkle * starVis);
        const radius = 0.65 + magNorm * 2.1;
        const [cr, cg, cb] = bvToColor(bv);

        ctx.fillStyle = `rgba(${cr}, ${cg}, ${cb}, ${alpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, radius, 0, Math.PI * 2);
        ctx.fill();

        if (debugOn && (mag < 2.8 || name)) {
          ctx.font = '10px "Consolas", monospace';
          ctx.fillStyle = "rgba(130, 220, 255, 0.75)";
          ctx.fillText(`HR${hr || "?"}${name ? " " + name : ""}`, pt.x + 5, pt.y - 3);
        }
      }

      this.visibleConstellations = [];
      const constellations = window.NC_CONSTELLATIONS || [];
      if (constellations.length) {
        ctx.lineWidth = debugOn ? 1.2 : 0.75;
        ctx.strokeStyle = debugOn ? "rgba(130, 220, 255, 0.48)" : `rgba(255, 255, 255, ${(0.16 * starVis).toFixed(3)})`;
        for (const con of constellations) {
          let labelX = 0, labelY = 0, count = 0;
          ctx.beginPath();
          for (const [h1, h2] of con.lines) {
            const p1 = projectedByHr.get(h1);
            const p2 = projectedByHr.get(h2);
            if (!p1 || !p2) continue;
            ctx.moveTo(p1.x, p1.y);
            ctx.lineTo(p2.x, p2.y);
            labelX += p1.x + p2.x;
            labelY += p1.y + p2.y;
            count += 2;
          }
          ctx.stroke();
          const uniqStars = [];
          const seenHr = new Set();
          for (const [h1, h2] of con.lines) {
            for (const h of [h1, h2]) {
              if (!seenHr.has(h)) {
                const sp = projectedByHr.get(h);
                if (sp && sp.x > 40 && sp.x < w - 40 && sp.y > 60 && sp.y < h - 90) {
                  seenHr.add(h);
                  uniqStars.push({ hr: h, x: sp.x, y: sp.y, name: sp.name, mag: sp.mag });
                }
              }
            }
          }
          if (uniqStars.length >= 3) {
            this.visibleConstellations.push({ name: con.name, stars: uniqStars, lines: con.lines });
          }
          if (debugOn && count > 0) {
            ctx.font = '600 11px "Segoe UI", sans-serif';
            ctx.fillStyle = "rgba(245, 196, 81, 0.85)";
            ctx.fillText(con.name, labelX / count, labelY / count);
          }
        }
      }
      ctx.restore();
    }
  }

  window.NC_Sky = RealSkyEngine;

  window.NC_SKY_SELFTEST = function () {
    // Ankara (39.9334 N, 32.8597 E), Dec 21 solar noon (~09:30 UTC) and midnight (~21:30 UTC)
    const lat = 39.9334;
    const lon = 32.8597;
    const noonDate = new Date("2025-12-21T09:30:00Z");
    const midDate = new Date("2025-12-21T21:30:00Z");

    const checkAt = (d) => {
      const jd = julianDate(d);
      const lst = normDeg(gmstDeg(jd) + lon);
      const sun = computeSunEcliptic(jd);
      const pos = raDecToAltAz(sun.raDeg, sun.decDeg, lst, lat);
      return { altDeg: Number(pos.altDeg.toFixed(2)), phase: getTwilightPhase(pos.altDeg) };
    };

    const noon = checkAt(noonDate);
    const midnight = checkAt(midDate);
    const ok = noon.altDeg > 22 && noon.altDeg < 30 && midnight.altDeg < -60;
    const result = { ok, city: "Ankara", date: "21 Aralık", noon, midnight };
    console.log("[NC_SKY_SELFTEST]", result);
    return result;
  };
})();
