/**
 * Night Constellation — Live Weather Atmospheric Overlay (rain, snow, fog, storm)
 * Classic script (file:// safe). Exposes window.NC_WeatherFX.
 */
(function () {
  class WeatherFXRenderer {
    constructor() {
      this.drops = [];
      this.flakes = [];
      for (let i = 0; i < 85; i++) {
        this.drops.push({ x: Math.random(), y: Math.random(), len: 10 + Math.random() * 14, sp: 0.55 + Math.random() * 0.45 });
      }
      for (let i = 0; i < 55; i++) {
        this.flakes.push({
          x: Math.random(),
          y: Math.random(),
          r: 1.4 + Math.random() * 2.2,
          sp: 0.03 + Math.random() * 0.04,
          ph: Math.random() * Math.PI * 2,
        });
      }
      this.lightningAlpha = 0.0;
      this.nextFlashAt = 6.0;
    }

    render(ctx, w, h, dt, nowSec, weather, isPlaying, quality) {
      if (!weather || !weather.ready) return;
      const kind = weather.kind || "clear";
      if (kind === "clear" || kind === "cloud") return;

      const intensity = Math.max(0.2, Math.min(1.0, Number(weather.intensity ?? 0.5)));
      const wind = Number(weather.wind || 0);
      const musicMult = isPlaying ? 0.5 : 1.0;
      const step = quality === "low" ? 3 : quality === "medium" ? 2 : 1;

      ctx.save();

      if (kind === "rain" || kind === "storm") {
        const tilt = Math.max(-0.45, Math.min(0.45, wind * 0.012));
        const count = Math.floor(this.drops.length * (0.45 + intensity * 0.55));
        ctx.strokeStyle = `rgba(186, 224, 255, ${(0.28 * musicMult).toFixed(3)})`;
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        for (let i = 0; i < count; i += step) {
          const d = this.drops[i];
          d.y = (d.y + d.sp * (0.8 + intensity * 0.5) * dt) % 1.05;
          d.x = ((d.x + tilt * d.sp * dt) % 1 + 1) % 1;
          const px = d.x * w;
          const py = d.y * h;
          ctx.moveTo(px, py);
          ctx.lineTo(px + tilt * d.len * 1.4, py + d.len);
        }
        ctx.stroke();

        if (kind === "storm") {
          if (nowSec > this.nextFlashAt) {
            this.lightningAlpha = 0.28 * musicMult;
            this.nextFlashAt = nowSec + 5.0 + Math.random() * 9.0;
          }
          if (this.lightningAlpha > 0.005) {
            ctx.fillStyle = `rgba(225, 240, 255, ${this.lightningAlpha.toFixed(3)})`;
            ctx.fillRect(0, 0, w, h);
            this.lightningAlpha *= Math.exp(-14.0 * dt);
          }
        }
      } else if (kind === "snow") {
        const windDrift = Math.max(-0.08, Math.min(0.08, wind * 0.002));
        const count = Math.floor(this.flakes.length * (0.45 + intensity * 0.55));
        ctx.fillStyle = `rgba(240, 248, 255, ${(0.45 * musicMult).toFixed(3)})`;
        for (let i = 0; i < count; i += step) {
          const f = this.flakes[i];
          f.y = (f.y + f.sp * (0.7 + intensity * 0.5) * dt) % 1.02;
          f.x = ((f.x + (windDrift + Math.sin(nowSec * 1.1 + f.ph) * 0.012) * dt) % 1 + 1) % 1;
          ctx.beginPath();
          ctx.arc(f.x * w, f.y * h, f.r, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (kind === "fog") {
        const a = 0.14 * intensity * musicMult;
        const drift = Math.sin(nowSec * 0.18) * w * 0.04;
        const g = ctx.createLinearGradient(0, h * 0.35, 0, h);
        g.addColorStop(0, "rgba(200, 215, 235, 0)");
        g.addColorStop(0.55, `rgba(200, 215, 235, ${a.toFixed(3)})`);
        g.addColorStop(1, `rgba(180, 200, 225, ${(a * 1.4).toFixed(3)})`);
        ctx.fillStyle = g;
        ctx.fillRect(drift - 60, h * 0.35, w + 120, h * 0.65);
      }

      ctx.restore();
    }
  }

  window.NC_WeatherFX = WeatherFXRenderer;
})();
