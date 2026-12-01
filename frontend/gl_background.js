/**
 * Night Constellation — WebGL2 fBm Aurora/Nebula Background + Half-Res Separable Bloom
 * Classic script (file:// safe, no modules, no fetch). Exposes window.NC_GLBackground.
 */
(function () {
  const VERT_SRC = `#version 300 es
  precision highp float;
  out vec2 v_uv;
  void main() {
    vec2 pos = vec2((gl_VertexID == 1) ? 3.0 : -1.0, (gl_VertexID == 2) ? 3.0 : -1.0);
    v_uv = pos * 0.5 + 0.5;
    gl_Position = vec4(pos, 0.0, 1.0);
  }`;

  const SCENE_FS = `#version 300 es
  precision highp float;
  in vec2 v_uv;
  out vec4 fragColor;

  uniform float u_time;
  uniform vec2 u_resolution;
  uniform float u_bass;
  uniform float u_energy;
  uniform float u_beat;
  uniform float u_bands[32];
  uniform vec3 u_palette[4];
  uniform vec2 u_cursor;
  uniform float u_buildup;
  uniform float u_drop;

  float hash(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash(i);
    float b = hash(i + vec2(1.0, 0.0));
    float c = hash(i + vec2(0.0, 1.0));
    float d = hash(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float amp = 0.5;
    mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
    for (int i = 0; i < 4; i++) {
      v += amp * noise(p);
      p = rot * p * 2.04 + vec2(1.7, 9.2);
      amp *= 0.5;
    }
    return v;
  }

  void main() {
    vec2 uv = v_uv;
    float aspect = u_resolution.x / max(1.0, u_resolution.y);
    vec2 p = (uv - 0.5) * vec2(aspect, 1.0);
    vec2 cur = (u_cursor - 0.5) * vec2(aspect, 1.0);

    float curDist = length(p - cur);
    vec2 warp = (cur - p) * exp(-curDist * 2.8) * 0.22;

    float t = u_time * 0.14;
    float waveAmp = 0.24 + u_bass * 0.42;
    vec2 q = vec2(
      fbm(p * 1.45 + warp + vec2(t, -t * 0.6)),
      fbm(p * 1.45 - warp + vec2(-t * 0.5, t * 0.9))
    );
    float n = fbm(p * 1.85 + q * (1.2 + waveAmp) + vec2(0.0, t * 0.7));

    // Flowing aurora curtain ribbon
    float ribbon = exp(-abs(p.y + (n - 0.5) * (0.55 + u_bass * 0.45)) * (3.4 - u_bass * 1.2));
    float neb = smoothstep(0.28, 0.88, n);

    vec3 col = mix(u_palette[0], u_palette[1], neb);
    col = mix(col, u_palette[2], ribbon * 0.75);
    col += u_palette[3] * pow(ribbon, 2.2) * (0.22 + u_bass * 0.55 + u_beat * 0.45);

    // Subtle bottom FFT band glow
    int bIdx = clamp(int(uv.x * 32.0), 0, 31);
    float bandVal = u_bands[bIdx];
    float bottomGlow = exp(-uv.y * 7.5) * bandVal * (0.32 + u_bass * 0.35);
    col += mix(u_palette[1], u_palette[3], uv.x) * bottomGlow;

    // Brightness boost from bass/energy + short beat flash
    float lumScale = 0.18 + u_energy * 0.24 + u_bass * 0.36 + u_beat * 0.24;
    col *= lumScale;

    // Vignette for deep space look
    // Buildup tightens vignette; drop triggers full-screen palette flash
    float vigOuter = mix(1.28, 0.88, clamp(u_buildup, 0.0, 1.0));
    float vig = 1.0 - smoothstep(0.32, vigOuter, length(p));
    col *= mix(0.28, 1.0, vig);
    col += mix(u_palette[2], u_palette[3], 0.5) * clamp(u_drop, 0.0, 1.0) * 0.42;

    fragColor = vec4(col, 1.0);
  }`;

  const BLUR_FS = `#version 300 es
  precision highp float;
  in vec2 v_uv;
  out vec4 fragColor;
  uniform sampler2D u_tex;
  uniform vec2 u_dir;

  void main() {
    vec3 sum = texture(u_tex, v_uv).rgb * 0.227027;
    sum += texture(u_tex, v_uv + u_dir * 1.384615).rgb * 0.316216;
    sum += texture(u_tex, v_uv - u_dir * 1.384615).rgb * 0.316216;
    sum += texture(u_tex, v_uv + u_dir * 3.230769).rgb * 0.070270;
    sum += texture(u_tex, v_uv - u_dir * 3.230769).rgb * 0.070270;
    fragColor = vec4(sum, 1.0);
  }`;

  const COMP_FS = `#version 300 es
  precision highp float;
  in vec2 v_uv;
  out vec4 fragColor;
  uniform sampler2D u_scene;
  uniform sampler2D u_bloom;
  uniform float u_bloomStrength;

  void main() {
    vec3 sceneCol = texture(u_scene, v_uv).rgb;
    vec3 bloomCol = u_bloomStrength > 0.001 ? texture(u_bloom, v_uv).rgb * u_bloomStrength : vec3(0.0);
    fragColor = vec4(sceneCol + bloomCol, 1.0);
  }`;

  class GLBackgroundRenderer {
    constructor(canvas) {
      this.canvas = canvas;
      this.supported = false;
      this.gl = null;
      this.vao = null;
      this.width = 1;
      this.height = 1;
      this.scale = 1.0;
      this.bloomEnabled = true;

      if (!canvas) return;
      try {
        const gl = canvas.getContext("webgl2", {
          alpha: false,
          antialias: false,
          depth: false,
          stencil: false,
          powerPreference: "low-power",
        });
        if (!gl) {
          this._fallback("WebGL2 context unavailable");
          return;
        }
        this.gl = gl;
        this.progScene = this._linkProgram(VERT_SRC, SCENE_FS);
        this.progBlur = this._linkProgram(VERT_SRC, BLUR_FS);
        this.progComp = this._linkProgram(VERT_SRC, COMP_FS);
        if (!this.progScene || !this.progBlur || !this.progComp) {
          this._fallback("WebGL2 shader compilation failed");
          return;
        }
        this.vao = gl.createVertexArray();
        this.fboScene = null;
        this.fboHalfA = null;
        this.fboHalfB = null;
        this._cacheUniforms();
        this.resize(window.innerWidth, window.innerHeight, 1.0);
        this.supported = true;
      } catch (err) {
        this._fallback("WebGL2 init exception: " + (err && err.message ? err.message : String(err)));
      }
    }

    _fallback(reason) {
      this.supported = false;
      console.warn("[NightConstellation]", reason);
      try {
        window.pywebview?.api?.log_warning?.(reason);
      } catch (_) {}
    }

    _compile(type, src) {
      const gl = this.gl;
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        console.warn("[WebGL2 Shader Error]", gl.getShaderInfoLog(sh));
        gl.deleteShader(sh);
        return null;
      }
      return sh;
    }

    _linkProgram(vsSrc, fsSrc) {
      const gl = this.gl;
      const vs = this._compile(gl.VERTEX_SHADER, vsSrc);
      const fs = this._compile(gl.FRAGMENT_SHADER, fsSrc);
      if (!vs || !fs) return null;
      const prog = gl.createProgram();
      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.linkProgram(prog);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
        console.warn("[WebGL2 Link Error]", gl.getProgramInfoLog(prog));
        gl.deleteProgram(prog);
        return null;
      }
      return prog;
    }

    _cacheUniforms() {
      const gl = this.gl;
      this.uScene = {
        time: gl.getUniformLocation(this.progScene, "u_time"),
        res: gl.getUniformLocation(this.progScene, "u_resolution"),
        bass: gl.getUniformLocation(this.progScene, "u_bass"),
        energy: gl.getUniformLocation(this.progScene, "u_energy"),
        beat: gl.getUniformLocation(this.progScene, "u_beat"),
        bands: gl.getUniformLocation(this.progScene, "u_bands[0]"),
        palette: gl.getUniformLocation(this.progScene, "u_palette[0]"),
        cursor: gl.getUniformLocation(this.progScene, "u_cursor"),
        buildup: gl.getUniformLocation(this.progScene, "u_buildup"),
        drop: gl.getUniformLocation(this.progScene, "u_drop"),
      };
      this.uBlur = {
        tex: gl.getUniformLocation(this.progBlur, "u_tex"),
        dir: gl.getUniformLocation(this.progBlur, "u_dir"),
      };
      this.uComp = {
        scene: gl.getUniformLocation(this.progComp, "u_scene"),
        bloom: gl.getUniformLocation(this.progComp, "u_bloom"),
        strength: gl.getUniformLocation(this.progComp, "u_bloomStrength"),
      };
    }

    _createFBO(w, h) {
      const gl = this.gl;
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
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

    _deleteFBO(obj) {
      if (!obj || !this.gl) return;
      this.gl.deleteFramebuffer(obj.fbo);
      this.gl.deleteTexture(obj.tex);
    }

    resize(cssW, cssH, scale) {
      if (!this.gl) return;
      const w = Math.max(2, Math.floor(cssW * scale));
      const h = Math.max(2, Math.floor(cssH * scale));
      if (w === this.width && h === this.height && this.fboScene) return;

      this.width = w;
      this.height = h;
      this.scale = scale;
      this.canvas.width = w;
      this.canvas.height = h;
      this.canvas.style.width = `${cssW}px`;
      this.canvas.style.height = `${cssH}px`;

      this._deleteFBO(this.fboScene);
      this._deleteFBO(this.fboHalfA);
      this._deleteFBO(this.fboHalfB);

      this.fboScene = this._createFBO(w, h);
      const hw = Math.max(2, Math.floor(w * 0.5));
      const hh = Math.max(2, Math.floor(h * 0.5));
      this.fboHalfA = this._createFBO(hw, hh);
      this.fboHalfB = this._createFBO(hw, hh);
    }

    render(nowSec, audio, beatDecay, palette4, cursor, quality, buildup = 0, dropDecay = 0) {
      if (!this.supported || !this.gl) return;
      const q = quality === "low" || quality === "medium" ? quality : "high";
      const targetScale = q === "low" ? 0.5 : q === "medium" ? 0.75 : 1.0;
      this.bloomEnabled = q !== "low";
      this.resize(window.innerWidth, window.innerHeight, targetScale);

      const gl = this.gl;
      gl.bindVertexArray(this.vao);

      // 1. Render scene to fboScene (or directly to screen if bloom disabled? keep FBO pipeline clean)
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboScene.fbo);
      gl.viewport(0, 0, this.fboScene.w, this.fboScene.h);
      gl.useProgram(this.progScene);
      gl.uniform1f(this.uScene.time, nowSec);
      gl.uniform2f(this.uScene.res, this.fboScene.w, this.fboScene.h);
      gl.uniform1f(this.uScene.bass, Number(audio?.bass || 0));
      gl.uniform1f(this.uScene.energy, Number(audio?.energy || 0));
      gl.uniform1f(this.uScene.beat, Math.max(0, Math.min(1, Number(beatDecay || 0))));

      const bandsArr = new Float32Array(32);
      const srcBands = audio?.bands || [];
      for (let i = 0; i < 32; i++) bandsArr[i] = Number(srcBands[i] || 0);
      gl.uniform1fv(this.uScene.bands, bandsArr);

      const palFlat = new Float32Array(12);
      for (let i = 0; i < 4; i++) {
        const c = palette4[i] || [0.2, 0.5, 0.9];
        palFlat[i * 3] = c[0];
        palFlat[i * 3 + 1] = c[1];
        palFlat[i * 3 + 2] = c[2];
      }
      gl.uniform3fv(this.uScene.palette, palFlat);
      gl.uniform2f(this.uScene.cursor, Number(cursor?.x ?? 0.5), 1.0 - Number(cursor?.y ?? 0.5));
      gl.uniform1f(this.uScene.buildup, Number(buildup || 0));
      gl.uniform1f(this.uScene.drop, Number(dropDecay || 0));
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      // 2. Half-res separable Gaussian blur (2 passes) when bloom is enabled
      if (this.bloomEnabled) {
        gl.useProgram(this.progBlur);
        gl.viewport(0, 0, this.fboHalfA.w, this.fboHalfA.h);

        gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboHalfA.fbo);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, this.fboScene.tex);
        gl.uniform1i(this.uBlur.tex, 0);
        gl.uniform2f(this.uBlur.dir, 1.0 / this.fboHalfA.w, 0.0);
        gl.drawArrays(gl.TRIANGLES, 0, 3);

        gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboHalfB.fbo);
        gl.bindTexture(gl.TEXTURE_2D, this.fboHalfA.tex);
        gl.uniform2f(this.uBlur.dir, 0.0, 1.0 / this.fboHalfB.h);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }

      // 3. Composite to screen
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, this.width, this.height);
      gl.useProgram(this.progComp);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.fboScene.tex);
      gl.uniform1i(this.uComp.scene, 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.fboHalfB.tex);
      gl.uniform1i(this.uComp.bloom, 1);
      gl.uniform1f(this.uComp.strength, this.bloomEnabled ? 0.38 : 0.0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
  }

  window.NC_GLBackground = GLBackgroundRenderer;
})();
