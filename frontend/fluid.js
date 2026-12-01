/**
 * Night Constellation — WebGL2 Stam Stable Fluids Simulation
 * Classic script (file:// safe). Exposes window.NC_Fluid.
 * Requires EXT_color_buffer_float; auto-disables and logs if unsupported.
 */
(function () {
  const BASE_VS = `#version 300 es
  precision highp float;
  out vec2 v_uv;
  void main() {
    vec2 pos = vec2((gl_VertexID == 1) ? 3.0 : -1.0, (gl_VertexID == 2) ? 3.0 : -1.0);
    v_uv = pos * 0.5 + 0.5;
    gl_Position = vec4(pos, 0.0, 1.0);
  }`;

  const ADVECT_FS = `#version 300 es
  precision highp float;
  in vec2 v_uv;
  out vec4 fragColor;
  uniform sampler2D u_vel;
  uniform sampler2D u_src;
  uniform vec2 u_texel;
  uniform float u_dt;
  uniform float u_dissipate;

  void main() {
    vec2 vel = texture(u_vel, v_uv).xy;
    vec2 coord = v_uv - u_dt * vel * u_texel;
    fragColor = texture(u_src, clamp(coord, 0.001, 0.999)) * u_dissipate;
  }`;

  const SPLAT_FS = `#version 300 es
  precision highp float;
  in vec2 v_uv;
  out vec4 fragColor;
  uniform sampler2D u_target;
  uniform vec2 u_point;
  uniform vec3 u_value;
  uniform float u_radius;
  uniform float u_aspect;
  uniform int u_radial;

  void main() {
    vec4 base = texture(u_target, v_uv);
    vec2 d = v_uv - u_point;
    d.x *= u_aspect;
    float dist2 = dot(d, d);
    float splat = exp(-dist2 / max(0.00001, u_radius));
    if (u_radial == 1) {
      vec2 dir = normalize(d + vec2(0.0001));
      fragColor = base + vec4(dir * u_value.x * splat, 0.0, 0.0);
    } else {
      fragColor = base + vec4(u_value * splat, 0.0);
    }
  }`;

  const DIV_FS = `#version 300 es
  precision highp float;
  in vec2 v_uv;
  out vec4 fragColor;
  uniform sampler2D u_vel;
  uniform vec2 u_texel;

  void main() {
    float L = texture(u_vel, v_uv - vec2(u_texel.x, 0.0)).x;
    float R = texture(u_vel, v_uv + vec2(u_texel.x, 0.0)).x;
    float B = texture(u_vel, v_uv - vec2(0.0, u_texel.y)).y;
    float T = texture(u_vel, v_uv + vec2(0.0, u_texel.y)).y;
    float div = 0.5 * (R - L + T - B);
    fragColor = vec4(div, 0.0, 0.0, 1.0);
  }`;

  const JACOBI_FS = `#version 300 es
  precision highp float;
  in vec2 v_uv;
  out vec4 fragColor;
  uniform sampler2D u_pressure;
  uniform sampler2D u_div;
  uniform vec2 u_texel;

  void main() {
    float L = texture(u_pressure, v_uv - vec2(u_texel.x, 0.0)).x;
    float R = texture(u_pressure, v_uv + vec2(u_texel.x, 0.0)).x;
    float B = texture(u_pressure, v_uv - vec2(0.0, u_texel.y)).x;
    float T = texture(u_pressure, v_uv + vec2(0.0, u_texel.y)).x;
    float div = texture(u_div, v_uv).x;
    float p = (L + R + B + T - div) * 0.25;
    fragColor = vec4(p, 0.0, 0.0, 1.0);
  }`;

  const GRAD_FS = `#version 300 es
  precision highp float;
  in vec2 v_uv;
  out vec4 fragColor;
  uniform sampler2D u_pressure;
  uniform sampler2D u_vel;
  uniform vec2 u_texel;

  void main() {
    float L = texture(u_pressure, v_uv - vec2(u_texel.x, 0.0)).x;
    float R = texture(u_pressure, v_uv + vec2(u_texel.x, 0.0)).x;
    float B = texture(u_pressure, v_uv - vec2(0.0, u_texel.y)).x;
    float T = texture(u_pressure, v_uv + vec2(0.0, u_texel.y)).x;
    vec2 vel = texture(u_vel, v_uv).xy - 0.5 * vec2(R - L, T - B);
    fragColor = vec4(vel, 0.0, 1.0);
  }`;

  const DISPLAY_FS = `#version 300 es
  precision highp float;
  in vec2 v_uv;
  out vec4 fragColor;
  uniform sampler2D u_dye;
  uniform float u_intensity;

  void main() {
    vec3 col = max(vec3(0.0), texture(u_dye, v_uv).rgb) * u_intensity;
    float a = clamp(max(col.r, max(col.g, col.b)), 0.0, 1.0);
    fragColor = vec4(col, a);
  }`;

  class FluidSimulation {
    constructor(canvas) {
      this.canvas = canvas;
      this.supported = false;
      this.gl = null;
      this.simRes = 128;
      this.dyeRes = 512;
      this.quality = "high";
      this._lastMouseX = 0.5;
      this._lastMouseY = 0.5;
      this._colorIdx = 0;

      if (!canvas) return;
      try {
        const gl = canvas.getContext("webgl2", {
          alpha: true,
          premultipliedAlpha: true,
          antialias: false,
          depth: false,
          stencil: false,
          powerPreference: "low-power",
        });
        if (!gl) {
          this._disable("Fluid disabled: WebGL2 unavailable");
          return;
        }
        const floatExt = gl.getExtension("EXT_color_buffer_float");
        if (!floatExt) {
          this._disable("Fluid disabled: EXT_color_buffer_float unsupported");
          return;
        }
        this.gl = gl;
        this.vao = gl.createVertexArray();
        this.pAdvect = this._link(BASE_VS, ADVECT_FS);
        this.pSplat = this._link(BASE_VS, SPLAT_FS);
        this.pDiv = this._link(BASE_VS, DIV_FS);
        this.pJacobi = this._link(BASE_VS, JACOBI_FS);
        this.pGrad = this._link(BASE_VS, GRAD_FS);
        this.pDisplay = this._link(BASE_VS, DISPLAY_FS);
        if (!this.pAdvect || !this.pSplat || !this.pDiv || !this.pJacobi || !this.pGrad || !this.pDisplay) {
          this._disable("Fluid disabled: shader compile/link failed");
          return;
        }
        this._initTargets("high");
        this.supported = true;
      } catch (err) {
        this._disable("Fluid init error: " + (err && err.message ? err.message : String(err)));
      }
    }

    _disable(reason) {
      this.supported = false;
      console.warn("[NightConstellation]", reason);
      try {
        window.pywebview?.api?.log_warning?.(reason);
      } catch (_) {}
    }

    _compile(type, src) {
      const gl = this.gl;
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
        console.warn("[Fluid Shader]", gl.getShaderInfoLog(s));
        gl.deleteShader(s);
        return null;
      }
      return s;
    }

    _link(vsSrc, fsSrc) {
      const gl = this.gl;
      const vs = this._compile(gl.VERTEX_SHADER, vsSrc);
      const fs = this._compile(gl.FRAGMENT_SHADER, fsSrc);
      if (!vs || !fs) return null;
      const p = gl.createProgram();
      gl.attachShader(p, vs);
      gl.attachShader(p, fs);
      gl.linkProgram(p);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
        gl.deleteProgram(p);
        return null;
      }
      return p;
    }

    _makeFBO(w, h) {
      const gl = this.gl;
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      const fbo = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      return { fbo, tex, w, h };
    }

    _makeDouble(w, h) {
      return {
        read: this._makeFBO(w, h),
        write: this._makeFBO(w, h),
        swap() {
          const tmp = this.read;
          this.read = this.write;
          this.write = tmp;
        },
      };
    }

    _freeFBO(o) {
      if (!o || !this.gl) return;
      this.gl.deleteFramebuffer(o.fbo);
      this.gl.deleteTexture(o.tex);
    }

    _initTargets(quality) {
      const q = quality === "medium" ? "medium" : "high";
      this.quality = q;
      this.simRes = q === "medium" ? 96 : 128;
      this.dyeRes = q === "medium" ? 320 : 512;

      if (this.vel) { this._freeFBO(this.vel.read); this._freeFBO(this.vel.write); }
      if (this.dye) { this._freeFBO(this.dye.read); this._freeFBO(this.dye.write); }
      if (this.div) { this._freeFBO(this.div); }
      if (this.press) { this._freeFBO(this.press.read); this._freeFBO(this.press.write); }

      const aspect = Math.max(0.5, window.innerWidth / Math.max(1, window.innerHeight));
      const sw = Math.round(this.simRes * aspect);
      const sh = this.simRes;
      const dw = Math.round(this.dyeRes * aspect);
      const dh = this.dyeRes;

      this.vel = this._makeDouble(sw, sh);
      this.dye = this._makeDouble(dw, dh);
      this.div = this._makeFBO(sw, sh);
      this.press = this._makeDouble(sw, sh);
    }

    _blit(targetFbo) {
      const gl = this.gl;
      if (targetFbo) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, targetFbo.fbo);
        gl.viewport(0, 0, targetFbo.w, targetFbo.h);
      } else {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, this.canvas.width, this.canvas.height);
      }
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    _splat(targetDouble, x, y, val3, radius, aspect, radial) {
      const gl = this.gl;
      gl.useProgram(this.pSplat);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, targetDouble.read.tex);
      gl.uniform1i(gl.getUniformLocation(this.pSplat, "u_target"), 0);
      gl.uniform2f(gl.getUniformLocation(this.pSplat, "u_point"), x, y);
      gl.uniform3f(gl.getUniformLocation(this.pSplat, "u_value"), val3[0], val3[1], val3[2]);
      gl.uniform1f(gl.getUniformLocation(this.pSplat, "u_radius"), radius);
      gl.uniform1f(gl.getUniformLocation(this.pSplat, "u_aspect"), aspect);
      gl.uniform1i(gl.getUniformLocation(this.pSplat, "u_radial"), radial ? 1 : 0);
      this._blit(targetDouble.write);
      targetDouble.swap();
    }

    step(dt, cursor, beatFired, palette4, intensity, quality, dropFired = false) {
      if (!this.supported || !this.gl) return;
      const q = quality === "medium" ? "medium" : "high";
      if (q !== this.quality) this._initTargets(q);

      const cssW = window.innerWidth;
      const cssH = window.innerHeight;
      const dispW = Math.max(2, Math.floor(cssW * (q === "medium" ? 0.75 : 1.0)));
      const dispH = Math.max(2, Math.floor(cssH * (q === "medium" ? 0.75 : 1.0)));
      if (this.canvas.width !== dispW || this.canvas.height !== dispH) {
        this.canvas.width = dispW;
        this.canvas.height = dispH;
        this.canvas.style.width = `${cssW}px`;
        this.canvas.style.height = `${cssH}px`;
      }

      const gl = this.gl;
      gl.bindVertexArray(this.vao);
      const aspect = cssW / Math.max(1, cssH);
      const stepDt = Math.min(0.033, Math.max(0.004, dt));

      // 1. Cursor splat (from Step 10 cursor velocity or position delta)
      const cx = Math.max(0, Math.min(1, Number(cursor?.x ?? 0.5)));
      const cy = 1.0 - Math.max(0, Math.min(1, Number(cursor?.y ?? 0.5)));
      let vx = Number(cursor?.vx ?? 0);
      let vy = -Number(cursor?.vy ?? 0);
      if (vx === 0 && vy === 0) {
        vx = (cx - this._lastMouseX) / stepDt;
        vy = (cy - this._lastMouseY) / stepDt;
      }
      this._lastMouseX = cx;
      this._lastMouseY = cy;

      const speed = Math.hypot(vx, vy);
      if (speed > 0.04) {
        const col = palette4[(this._colorIdx++) % palette4.length] || [0.4, 0.7, 1.0];
        const forceScale = 12.0;
        this._splat(this.vel, cx, cy, [vx * forceScale, vy * forceScale, 0], 0.0018, aspect, false);
        const dyeAmt = Math.min(0.9, speed * 0.45);
        this._splat(this.dye, cx, cy, [col[0] * dyeAmt, col[1] * dyeAmt, col[2] * dyeAmt], 0.0022, aspect, false);
      }

      // 2. Beat & Drop radial shockwaves + dye bursts from center
      if (dropFired) {
        const colA = palette4[(this._colorIdx++) % palette4.length] || [0.95, 0.75, 0.35];
        const colB = palette4[(this._colorIdx++) % palette4.length] || [0.4, 0.8, 1.0];
        this._splat(this.vel, 0.5, 0.5, [68.0, 0, 0], 0.048, aspect, true);
        this._splat(this.dye, 0.5, 0.5, [colA[0] * 1.25, colA[1] * 1.25, colA[2] * 1.25], 0.022, aspect, false);
        this._splat(this.dye, 0.5, 0.5, [colB[0] * 0.9, colB[1] * 0.9, colB[2] * 0.9], 0.012, aspect, false);
      } else if (beatFired) {
        const col = palette4[(this._colorIdx++) % palette4.length] || [0.95, 0.75, 0.35];
        this._splat(this.vel, 0.5, 0.5, [28.0, 0, 0], 0.018, aspect, true);
        this._splat(this.dye, 0.5, 0.5, [col[0] * 0.75, col[1] * 0.75, col[2] * 0.75], 0.008, aspect, false);
      }

      // 3. Advect velocity
      gl.useProgram(this.pAdvect);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.vel.read.tex);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.vel.read.tex);
      gl.uniform1i(gl.getUniformLocation(this.pAdvect, "u_vel"), 0);
      gl.uniform1i(gl.getUniformLocation(this.pAdvect, "u_src"), 1);
      gl.uniform2f(gl.getUniformLocation(this.pAdvect, "u_texel"), 1.0 / this.vel.read.w, 1.0 / this.vel.read.h);
      gl.uniform1f(gl.getUniformLocation(this.pAdvect, "u_dt"), stepDt);
      gl.uniform1f(gl.getUniformLocation(this.pAdvect, "u_dissipate"), 0.985);
      this._blit(this.vel.write);
      this.vel.swap();

      // 4. Divergence
      gl.useProgram(this.pDiv);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.vel.read.tex);
      gl.uniform1i(gl.getUniformLocation(this.pDiv, "u_vel"), 0);
      gl.uniform2f(gl.getUniformLocation(this.pDiv, "u_texel"), 1.0 / this.vel.read.w, 1.0 / this.vel.read.h);
      this._blit(this.div);

      // 5. Jacobi pressure solver (10 iter on medium, 20 iter on high)
      const jacobiIters = q === "medium" ? 10 : 20;
      gl.useProgram(this.pJacobi);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.div.tex);
      gl.uniform1i(gl.getUniformLocation(this.pJacobi, "u_div"), 1);
      gl.uniform2f(gl.getUniformLocation(this.pJacobi, "u_texel"), 1.0 / this.press.read.w, 1.0 / this.press.read.h);
      for (let i = 0; i < jacobiIters; i++) {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, this.press.read.tex);
        gl.uniform1i(gl.getUniformLocation(this.pJacobi, "u_pressure"), 0);
        this._blit(this.press.write);
        this.press.swap();
      }

      // 6. Gradient subtraction
      gl.useProgram(this.pGrad);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.press.read.tex);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.vel.read.tex);
      gl.uniform1i(gl.getUniformLocation(this.pGrad, "u_pressure"), 0);
      gl.uniform1i(gl.getUniformLocation(this.pGrad, "u_vel"), 1);
      gl.uniform2f(gl.getUniformLocation(this.pGrad, "u_texel"), 1.0 / this.vel.read.w, 1.0 / this.vel.read.h);
      this._blit(this.vel.write);
      this.vel.swap();

      // 7. Advect dye (dissipation ~0.985)
      gl.useProgram(this.pAdvect);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.vel.read.tex);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.dye.read.tex);
      gl.uniform1i(gl.getUniformLocation(this.pAdvect, "u_vel"), 0);
      gl.uniform1i(gl.getUniformLocation(this.pAdvect, "u_src"), 1);
      gl.uniform2f(gl.getUniformLocation(this.pAdvect, "u_texel"), 1.0 / this.dye.read.w, 1.0 / this.dye.read.h);
      gl.uniform1f(gl.getUniformLocation(this.pAdvect, "u_dt"), stepDt);
      gl.uniform1f(gl.getUniformLocation(this.pAdvect, "u_dissipate"), 0.985);
      this._blit(this.dye.write);
      this.dye.swap();

      // 8. Display pass (screen/additive over gl_background)
      gl.useProgram(this.pDisplay);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.dye.read.tex);
      gl.uniform1i(gl.getUniformLocation(this.pDisplay, "u_dye"), 0);
      gl.uniform1f(gl.getUniformLocation(this.pDisplay, "u_intensity"), Math.max(0, Number(intensity ?? 0.6)));
      this._blit(null);
    }
  }

  window.NC_Fluid = FluidSimulation;
})();
