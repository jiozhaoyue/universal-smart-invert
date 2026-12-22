import { PRESETS, hexToRgb, runtime } from './config-constants.js';
import { state } from './state-prefs.js';
import { showToast } from './utils-actions.js';
import { mergeSegments } from './fx-math.js';
import { StatsManager } from './stats-manager.js';

  // ==========================================
  // 17. 视频特效引擎 (VideoFxEngine - R2 GPU 覆盖层 + PiP)
  //     仅当视频已有 positioned/transformed 祖先时创建覆盖层 (绝不改动站点布局);
  //     rVFC 逐帧渲染, 内部尺寸 ≤1080p, 暂停/隐藏时挂起; WebGL 不可用 → 静默回退 CSS 路径
  // ==========================================
  export class VideoFxEngine {
    constructor(probe) {
      this.probe = probe || null;
      this.available = true;
      this.unavailableReason = '';
      this.state = null;          // 当前覆盖层状态 { video, canvas, gl, program, uniforms, mode }
      this.ro = null;             // 共享 ResizeObserver (唯一)
      this.rectTimer = null;
      this.detectSupport();
      window.__svi_video_fx = this;
    }

    detectSupport() {
      try {
        const c = document.createElement('canvas');
        const opts = { preserveDrawingBuffer: true, antialias: false, powerPreference: 'high-performance' };
        const gl = c.getContext('webgl2', opts) || c.getContext('webgl', opts);
        this.available = !!gl;
        if (!gl) {
          this.unavailableReason = 'webgl-unavailable';
        } else {
          // 立即释放探测上下文，避免触发浏览器 WebGL 上下文数量告警
          try { const ext = gl.getExtension('WEBGL_lose_context'); if (ext) ext.loseContext(); } catch (e2) { /* ignore */ }
        }
      } catch (e) {
        this.available = false;
        this.unavailableReason = 'webgl-error';
      }
    }

    // 模式映射: videoFxMode / GPU 智能抠图 + 反色状态 → u_mode; overlay 接管时返回 true
    handles(video) {
      if (!this.state || !this.state.active) return false;
      if (!video || this.state.video !== video) return false;
      return (state.videoFxMode !== 'off' || !!this.state.smartMatte) && this.available;
    }

    // 0.7.2-rc.3 硬件 GPU 实时像素级抠图同步 (供 HIL 状态机混合帧调用，零 CPU 读回、60fps 原生帧率)
    syncSmartMatte(video, active) {
      if (!this.available || !video || !active) {
        if (this.state && this.state.smartMatte) {
          this.state.smartMatte = false;
          if (state.videoFxMode === 'off') {
            this.teardown();
          } else {
            this.state.mode = state.videoFxMode === 'luma' ? 1 : (state.videoFxMode === 'key' ? 2 : 0);
          }
        }
        return false;
      }
      if (!this.state || this.state.video !== video) {
        this.teardown();
        if (!this.createOverlay(video)) return false;
      }
      const st = this.state;
      st.smartMatte = true;
      st.desired = true;
      st.mode = 5; // 两阶段 GPU FBO 引导 + 交叉双边像素级软抠图反色
      st.canvas.style.display = 'block';
      this.ensureLoop();
      return true;
    }

    // 与 HIL 状态机同步: invertActive → 覆盖层显示/隐藏
    sync(video, invertActive) {
      if (!this.available || (state.videoFxMode === 'off' && !(this.state && this.state.smartMatte))) {
        this.teardown();
        return;
      }
      if (!video) {
        this.teardown();
        return;
      }
      if (!this.state || this.state.video !== video) {
        this.teardown();
        if (!this.createOverlay(video)) {
          return; // 无 positioned 祖先 → CSS 滤镜回退 (调用方 handles() 返回 false)
        }
      }
      const st = this.state;
      st.smartMatte = false;
      st.desired = invertActive;
      if (!invertActive) {
        st.canvas.style.display = 'none';
        return;
      }
      st.canvas.style.display = 'block';
      st.mode = state.videoFxMode === 'luma' ? 1 : (state.videoFxMode === 'key' ? 2 : 0);
      this.ensureLoop();
    }

    // 定位宿主: 最近 positioned/transformed 祖先; 视频自身 fixed → body 托管
    findOverlayHost(video) {
      try {
        const vcs = window.getComputedStyle(video);
        let n = video.parentElement;
        while (n && n !== document.documentElement) {
          const cs = window.getComputedStyle(n);
          if (cs.position !== 'static' || (cs.transform && cs.transform !== 'none') || (cs.filter && cs.filter !== 'none')) {
            return { host: n, fixed: false };
          }
          n = n.parentElement;
        }
        if (vcs && vcs.position === 'fixed') {
          return { host: document.body || document.documentElement, fixed: true };
        }
      } catch (e) { /* ignore */ }
      return null;
    }

    createOverlay(video) {
      const loc = this.findOverlayHost(video);
      if (!loc) return false;
      try {
        const canvas = document.createElement('canvas');
        canvas.className = 'svi-fx-overlay';
        canvas.style.pointerEvents = 'none';
        canvas.style.userSelect = 'none';
        canvas.style.touchAction = 'none';
        const glOpts = { preserveDrawingBuffer: true, antialias: false, alpha: false, desynchronized: true, powerPreference: 'high-performance' };
        const gl = canvas.getContext('webgl2', glOpts) || canvas.getContext('webgl', glOpts);
        if (!gl) {
          this.available = false;
          this.unavailableReason = 'webgl-unavailable';
          return false;
        }
        // WebGL 上下文丢失 (GPU 重置/驱动恢复等): 立即回退 CSS 滤镜路径。
        // available=false 保证 applyFilterToCurrent 不再重建覆盖层 (杜绝重建循环)。
        canvas.addEventListener('webglcontextlost', (e) => {
          try { e.preventDefault(); } catch (err) { /* ignore */ }
          this.available = false;
          this.unavailableReason = 'webgl-context-lost';
          this.teardown();
          try {
            if (this.probe && this.probe.currentVideo) this.probe.applyFilterToCurrent();
          } catch (err) { /* ignore */ }
        });
        const program = this.buildProgram(gl);
        if (!program) {
          this.available = false;
          this.unavailableReason = 'shader-compile-failed';
          return false;
        }
        canvas.style.display = 'none';
        loc.host.appendChild(canvas);

        const onImmediateDraw = () => {
          try {
            if (this.state === st && st.active && st.desired && !document.hidden && st.video.videoWidth > 0) {
              this.positionOverlay();
              this.renderFrame(st);
            }
          } catch (e) { /* ignore */ }
        };
        const st = {
          video,
          canvas,
          gl,
          program,
          active: true,
          desired: false,
          mode: 0,
          fixed: !!loc.fixed,
          texW: 0,
          texH: 0,
          frameCb: null,
          frameTimer: null,
          onImmediateDraw,
        };
        this.state = st;
        this.positionOverlay();
        try {
          video.addEventListener('seeked', onImmediateDraw);
          video.addEventListener('loadeddata', onImmediateDraw);
        } catch (e) { /* ignore */ }

        const scheduleReposition = () => {
          if (this._posRaf) return;
          this._posRaf = requestAnimationFrame(() => {
            this._posRaf = 0;
            try { this.positionOverlay(); } catch (e) { /* ignore */ }
          });
        };
        // 共享 ResizeObserver (整个引擎唯一): 视频尺寸变化 → 下一帧即时重定位 + 重设内部分辨率
        if (!this.ro && typeof ResizeObserver !== 'undefined') {
          this.ro = new ResizeObserver(scheduleReposition);
        }
        if (this.ro) {
          try { this.ro.observe(video); } catch (e) { /* ignore */ }
        }
        if (!this._onWin) {
          this._onWin = scheduleReposition;
          window.addEventListener('resize', this._onWin);
          document.addEventListener('fullscreenchange', this._onWin);
          document.addEventListener('webkitfullscreenchange', this._onWin);
        }
        return true;
      } catch (e) {
        this.available = false;
        this.unavailableReason = 'overlay-create-failed';
        return false;
      }
    }

    // 计算视频相对宿主的偏移, 绝对定位覆盖 (不动站点布局)
    positionOverlay() {
      const st = this.state;
      if (!st || !st.video || !st.canvas) return;
      try {
        const vRect = st.video.getBoundingClientRect();
        const cs = window.getComputedStyle(st.video);
        const radius = cs.borderRadius && cs.borderRadius !== '0px' ? cs.borderRadius : '';
        if (st.fixed) {
          st.canvas.style.position = 'fixed';
          st.canvas.style.left = vRect.left + 'px';
          st.canvas.style.top = vRect.top + 'px';
        } else {
          const hostRect = st.canvas.parentElement.getBoundingClientRect();
          const hcs = window.getComputedStyle(st.canvas.parentElement);
          const bl = parseFloat(hcs.borderLeftWidth) || 0;
          const bt = parseFloat(hcs.borderTopWidth) || 0;
          st.canvas.style.position = 'absolute';
          st.canvas.style.left = (vRect.left - hostRect.left - bl) + 'px';
          st.canvas.style.top = (vRect.top - hostRect.top - bt) + 'px';
        }
        st.canvas.style.width = vRect.width + 'px';
        st.canvas.style.height = vRect.height + 'px';
        if (radius) st.canvas.style.borderRadius = radius;
        // 视频 z 序之上
        const vz = parseInt(cs.zIndex, 10);
        st.canvas.style.zIndex = String(isFinite(vz) ? vz + 1 : 1);
        // 内部分辨率 ≤1080p
        const vw = st.video.videoWidth || Math.round(vRect.width) || 640;
        const vh = st.video.videoHeight || Math.round(vRect.height) || 360;
        const scale = Math.min(1, 1920 / vw, 1080 / vh);
        const iw = Math.max(2, Math.round(vw * scale));
        const ih = Math.max(2, Math.round(vh * scale));
        if (st.canvas.width !== iw || st.canvas.height !== ih) {
          st.canvas.width = iw;
          st.canvas.height = ih;
        }
      } catch (e) { /* ignore */ }
    }

    buildProgram(gl) {
      const GUIDE_RES = 96;
      const VSH = `
        attribute vec2 a_pos;
        varying vec2 v_uv;
        void main() {
          v_uv = vec2(a_pos.x * 0.5 + 0.5, 0.5 - a_pos.y * 0.5);
          gl_Position = vec4(a_pos, 0.0, 1.0);
        }`;
      const VSH_FBO = `
        attribute vec2 a_pos;
        varying vec2 v_uv;
        void main() {
          v_uv = vec2(a_pos.x * 0.5 + 0.5, a_pos.y * 0.5 + 0.5);
          gl_Position = vec4(a_pos, 0.0, 1.0);
        }`;
      // Pass 1 (96×96 FBO): 计算视频帧逐纹素浅色概率图
      const FSH_PROB = `
        precision mediump float;
        varying vec2 v_uv;
        uniform sampler2D u_tex;
        uniform float u_lumCutoff;
        uniform float u_satCutoff;
        void main() {
          vec3 c = texture2D(u_tex, vec2(v_uv.x, 1.0 - v_uv.y)).rgb;
          float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
          float mx = max(c.r, max(c.g, c.b));
          float mn = min(c.r, min(c.g, c.b));
          float sat = mx <= 0.0001 ? 0.0 : (mx - mn) / mx;
          float lc = u_lumCutoff / 255.0;
          float wL = smoothstep(lc - 0.13, lc + 0.05, lum);
          float wS = 1.0 - smoothstep(max(0.06, u_satCutoff - 0.16), min(0.56, u_satCutoff + 0.07), sat);
          float p = wL * wS;
          gl_FragColor = vec4(p, p, 0.0, 1.0);
        }`;
      // Pass 2a & 2b (96×96 FBO 可分离 7-tap 高斯滤波: 14 次采样替代 25 次，更平滑且更快)
      const FSH_BLUR_1D = `
        precision mediump float;
        varying vec2 v_uv;
        uniform sampler2D u_src;
        uniform vec2 u_dir;
        uniform float u_finalize;
        void main() {
          float raw = texture2D(u_src, v_uv).g;
          float acc = texture2D(u_src, v_uv).r * 0.24;
          acc += (texture2D(u_src, clamp(v_uv + u_dir * 1.0, 0.0, 1.0)).r + texture2D(u_src, clamp(v_uv - u_dir * 1.0, 0.0, 1.0)).r) * 0.20;
          acc += (texture2D(u_src, clamp(v_uv + u_dir * 2.0, 0.0, 1.0)).r + texture2D(u_src, clamp(v_uv - u_dir * 2.0, 0.0, 1.0)).r) * 0.12;
          acc += (texture2D(u_src, clamp(v_uv + u_dir * 3.0, 0.0, 1.0)).r + texture2D(u_src, clamp(v_uv - u_dir * 3.0, 0.0, 1.0)).r) * 0.06;
          if (u_finalize > 0.5) {
            float region = smoothstep(0.24, 0.60, acc);
            gl_FragColor = vec4(region, raw, acc, 1.0);
          } else {
            gl_FragColor = vec4(acc, raw, 0.0, 1.0);
          }
        }`;
      // Pass 3 (全分辨率上屏): 8 邻域交叉双边像素级边缘吸附 + 白底黑字保护 + 边缘去白边
      const FSH = `
        precision highp float;
        varying vec2 v_uv;
        uniform sampler2D u_tex;
        uniform sampler2D u_guide;
        uniform vec2 u_texel;
        uniform float u_mode;
        uniform float u_lumCutoff;
        uniform float u_satCutoff;
        uniform vec3 u_key;
        uniform float u_tol2;
        uniform vec4 u_rect;
        uniform float u_brightness;
        uniform float u_contrast;
        uniform float u_saturate;
        uniform float u_sepia;
        uniform float u_gray;

        float pixelLightProb(vec3 c, float lumCut, float satCut) {
          float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
          float mx = max(c.r, max(c.g, c.b));
          float mn = min(c.r, min(c.g, c.b));
          float sat = mx <= 0.0001 ? 0.0 : (mx - mn) / mx;
          float wL = smoothstep(lumCut - 0.13, lumCut + 0.05, lum);
          float wS = 1.0 - smoothstep(max(0.06, satCut - 0.16), min(0.56, satCut + 0.07), sat);
          return wL * wS;
        }

        void main() {
          vec3 c = texture2D(u_tex, v_uv).rgb;
          float lum = dot(c, vec3(0.299, 0.587, 0.114));
          float mx = max(c.r, max(c.g, c.b));
          float mn = min(c.r, min(c.g, c.b));
          float sat = mx <= 0.0001 ? 0.0 : (mx - mn) / mx;
          float mask = 1.0;
          float localLightBg = 0.0;
          if (u_mode < -0.5) {
            mask = 0.0;
          } else if (u_mode > 0.5 && u_mode < 1.5) {
            mask = pixelLightProb(c, u_lumCutoff / 255.0, u_satCutoff);
          } else if (u_mode > 1.5 && u_mode < 2.5) {
            vec3 dpx = c * 255.0 - u_key * 255.0;
            float d2 = dot(dpx, dpx);
            mask = 1.0 - smoothstep(u_tol2 * 0.65, u_tol2 * 1.15, d2);
          } else if (u_mode > 4.5 && u_mode < 5.5) {
            float lumCut = u_lumCutoff / 255.0;
            float pSelf = pixelLightProb(c, lumCut, u_satCutoff);
            vec2 gUv = vec2(v_uv.x, 1.0 - v_uv.y);
            vec2 gSelf = texture2D(u_guide, gUv).rg;
            float guideSelf = max(gSelf.r, gSelf.g * 0.72);

            float wSum = 1.0;
            float gAcc = guideSelf;
            float bgLightAcc = pSelf;
            float pNbrAcc = pSelf;
            vec2 dirs[8];
            dirs[0] = vec2( 1.0,  0.0);
            dirs[1] = vec2(-1.0,  0.0);
            dirs[2] = vec2( 0.0,  1.0);
            dirs[3] = vec2( 0.0, -1.0);
            dirs[4] = vec2( 0.7071,  0.7071);
            dirs[5] = vec2(-0.7071,  0.7071);
            dirs[6] = vec2( 0.7071, -0.7071);
            dirs[7] = vec2(-0.7071, -0.7071);
            for (int i = 0; i < 8; i++) {
              vec2 uv1 = clamp(v_uv + dirs[i] * u_texel * 1.4, 0.0, 1.0);
              vec3 c1 = texture2D(u_tex, uv1).rgb;
              vec3 d1 = c1 - c;
              float wr1 = exp(-dot(d1, d1) * 30.0);
              vec2 g1 = texture2D(u_guide, vec2(uv1.x, 1.0 - uv1.y)).rg;
              gAcc += max(g1.r, g1.g * 0.72) * wr1;
              wSum += wr1;
              pNbrAcc += pixelLightProb(c1, lumCut, u_satCutoff) * (0.35 + 0.65 * wr1);
              vec2 uv2 = clamp(v_uv + dirs[i] * u_texel * 3.2, 0.0, 1.0);
              bgLightAcc += pixelLightProb(texture2D(u_tex, uv2).rgb, lumCut, u_satCutoff);
            }
            float gRefined = gAcc / wSum;
            localLightBg = bgLightAcc / 9.0;
            float pSmooth = mix(pSelf, pNbrAcc / (1.0 + 8.0 * 0.65), 0.25);
            float matteLight = smoothstep(0.14, 0.55, pSmooth * (0.32 + 0.88 * gRefined));
            float textOnPaper = smoothstep(0.38, 0.72, gSelf.r)
                              * smoothstep(0.22, 0.54, localLightBg)
                              * (1.0 - smoothstep(0.16, 0.36, sat));
            float regionGate = smoothstep(0.10, 0.36, max(gRefined, gSelf.r));
            mask = clamp(max(matteLight, textOnPaper) * regionGate, 0.0, 1.0);
          }
          if (u_rect.x >= 0.0) {
            float inside = step(u_rect.x, v_uv.x) * step(v_uv.x, u_rect.z) *
                           step(u_rect.y, v_uv.y) * step(v_uv.y, u_rect.w);
            mask *= inside;
          }
          vec3 inv = vec3(1.0) - c;
          mat3 hr = mat3(-0.574, 0.426, 0.426, 1.430, 0.430, 1.430, 0.144, 0.144, -0.856);
          vec3 invCol = clamp(hr * inv, 0.0, 1.0);
          vec3 outc = mix(c, invCol, mask);
          float fringe = mask * (1.0 - mask) * 4.0;
          if (u_mode > 4.5 && u_mode < 5.5 && fringe > 0.08 && localLightBg > 0.35 && sat < 0.25) {
            outc = mix(outc, invCol, fringe * 0.22);
          }
          if (u_mode > 2.5 && u_mode < 3.5) outc = vec3(lum);
          if (u_mode > 3.5 && u_mode < 4.5) {
            outc = vec3(
              0.393 * c.r + 0.769 * c.g + 0.189 * c.b,
              0.349 * c.r + 0.686 * c.g + 0.168 * c.b,
              0.272 * c.r + 0.534 * c.g + 0.131 * c.b);
          }
          outc = outc * u_brightness;
          outc = (outc - 0.5) * u_contrast + 0.5;
          outc = mix(vec3(lum), outc, u_saturate);
          if (u_sepia > 0.0) {
            vec3 sep = vec3(
              0.393 * outc.r + 0.769 * outc.g + 0.189 * outc.b,
              0.349 * outc.r + 0.686 * outc.g + 0.168 * outc.b,
              0.272 * outc.r + 0.534 * outc.g + 0.131 * outc.b);
            outc = mix(outc, sep, u_sepia);
          }
          if (u_gray > 0.0) outc = mix(outc, vec3(dot(outc, vec3(0.299, 0.587, 0.114))), u_gray);
          gl_FragColor = vec4(clamp(outc, 0.0, 1.0), 1.0);
        }`;
      const compile = (type, src) => {
        const sh = gl.createShader(type);
        gl.shaderSource(sh, src);
        gl.compileShader(sh);
        if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
          gl.deleteShader(sh);
          return null;
        }
        return sh;
      };
      const link = (vsrc, fsrc) => {
        const vs = compile(gl.VERTEX_SHADER, vsrc);
        const fs = compile(gl.FRAGMENT_SHADER, fsrc);
        if (!vs || !fs) return null;
        const p = gl.createProgram();
        gl.attachShader(p, vs);
        gl.attachShader(p, fs);
        gl.linkProgram(p);
        if (!gl.getProgramParameter(p, gl.LINK_STATUS)) return null;
        return p;
      };
      const makeTex = (w, h) => {
        const t = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, t);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        if (w && h) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        return t;
      };
      const makeFbo = (tex) => {
        const fb = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        return fb;
      };
      try {
        const prog = link(VSH, FSH);
        if (!prog) return null;
        const buffer = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
        const aPos = gl.getAttribLocation(prog, 'a_pos');
        gl.enableVertexAttribArray(aPos);
        gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
        const tex = makeTex(0, 0);
        gl.useProgram(prog);
        const uni = {};
        for (const name of ['u_tex', 'u_guide', 'u_texel', 'u_mode', 'u_lumCutoff', 'u_satCutoff', 'u_key', 'u_tol2', 'u_rect', 'u_brightness', 'u_contrast', 'u_saturate', 'u_sepia', 'u_gray']) {
          uni[name] = gl.getUniformLocation(prog, name);
        }
        // 可分离 96×96 引导 FBO (Pass 1 → Pass 2H → Pass 2V)
        let probProg = null;
        let blurProg = null;
        let aPosProb = -1;
        let aPosBlur = -1;
        let probUni = null;
        let blurUni = null;
        let texProb = null;
        let texBlurH = null;
        let texGuide = null;
        let fboProb = null;
        let fboBlurH = null;
        let fboGuide = null;
        try {
          probProg = link(VSH_FBO, FSH_PROB);
          blurProg = link(VSH_FBO, FSH_BLUR_1D);
          if (probProg && blurProg) {
            aPosProb = gl.getAttribLocation(probProg, 'a_pos');
            aPosBlur = gl.getAttribLocation(blurProg, 'a_pos');
            texProb = makeTex(GUIDE_RES, GUIDE_RES);
            texBlurH = makeTex(GUIDE_RES, GUIDE_RES);
            texGuide = makeTex(GUIDE_RES, GUIDE_RES);
            fboProb = makeFbo(texProb);
            fboBlurH = makeFbo(texBlurH);
            fboGuide = makeFbo(texGuide);
            probUni = {
              u_tex: gl.getUniformLocation(probProg, 'u_tex'),
              u_lumCutoff: gl.getUniformLocation(probProg, 'u_lumCutoff'),
              u_satCutoff: gl.getUniformLocation(probProg, 'u_satCutoff'),
            };
            blurUni = {
              u_src: gl.getUniformLocation(blurProg, 'u_src'),
              u_dir: gl.getUniformLocation(blurProg, 'u_dir'),
              u_finalize: gl.getUniformLocation(blurProg, 'u_finalize'),
            };
          }
        } catch (e2) { probProg = null; blurProg = null; }
        return {
          prog, uni, tex, buffer, aPos, guideRes: GUIDE_RES,
          probProg, blurProg, aPosProb, aPosBlur, probUni, blurUni,
          texProb, texBlurH, texGuide, fboProb, fboBlurH, fboGuide,
        };
      } catch (e) {
        return null;
      }
    }

    ensureLoop() {
      const st = this.state;
      if (!st || st.loopRunning) return;
      st.loopRunning = true;
      const render = () => {
        if (!this.state || this.state !== st || !st.active) {
          st.loopRunning = false;
          return;
        }
        try {
          if (st.desired && !document.hidden && st.video.videoWidth > 0) {
            this.renderFrame(st);
          }
        } catch (e) { /* 单帧失败不中断循环 */ }
        if (typeof st.video.requestVideoFrameCallback === 'function') {
          st.video.requestVideoFrameCallback(() => render());
        } else {
          st.frameTimer = requestAnimationFrame(render);
        }
      };
      render();
    }

    renderFrame(st) {
      const gl = st.gl;
      const pr = st.program;
      const uni = pr.uni;
      try { if (gl.isContextLost && gl.isContextLost()) return; } catch (e) { /* ignore */ }
      // 纹理上传 (视频帧 → TEXTURE0; 尺寸未变时走 texSubImage2D 零重分配快路径)
      const vw = st.video.videoWidth | 0;
      const vh = st.video.videoHeight | 0;
      try {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, pr.tex);
        if (st.texW === vw && st.texH === vh && vw > 0 && vh > 0) {
          gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, st.video);
        } else {
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, st.video);
          st.texW = vw;
          st.texH = vh;
        }
      } catch (e) {
        if (e && (e.name === 'SecurityError' || /security|tainted|cross-origin/i.test(String(e.message || '')))) {
          this.available = false;
          this.unavailableReason = 'video-tainted';
          this.teardown();
          try {
            if (this.probe && this.probe.currentVideo) this.probe.applyFilterToCurrent();
          } catch (err) { /* ignore */ }
        }
        return;
      }
      // 同帧零延迟判定: 在绘制上屏前同步采样当前视频帧决定是否反色
      let effectiveMode = st.mode;
      if (effectiveMode !== 5 && state.videoSameFrameSync !== false && state.autoDetect && !runtime.userRejectedScene) {
        try {
          const det = window.__svi && window.__svi.engines ? window.__svi.engines.detector : null;
          if (det && !det.isCorsRestricted) {
            const sample = det.detect(st.video);
            if (sample && sample.scene === 'normal') {
              effectiveMode = -1;
            }
          }
        } catch (e) { /* 降级保持 st.mode */ }
      }
      const p = state.imgFxParams || {};
      const lumCut = p.lumCutoff != null ? p.lumCutoff : (state.imgLumCutoff || 190);
      const satCut = p.satCutoff != null ? p.satCutoff : 0.32;

      // Pass 1 & 2 (可分离 96×96 FBO 引导图, 零 CPU 读回)
      if (effectiveMode === 5 && pr.probProg && pr.blurProg && pr.fboProb && pr.fboBlurH && pr.fboGuide) {
        const gRes = pr.guideRes || 96;
        const step = 1 / gRes;
        gl.bindBuffer(gl.ARRAY_BUFFER, pr.buffer);
        // Pass 1: 浅色概率
        gl.bindFramebuffer(gl.FRAMEBUFFER, pr.fboProb);
        gl.viewport(0, 0, gRes, gRes);
        gl.useProgram(pr.probProg);
        gl.enableVertexAttribArray(pr.aPosProb);
        gl.vertexAttribPointer(pr.aPosProb, 2, gl.FLOAT, false, 0, 0);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, pr.tex);
        gl.uniform1i(pr.probUni.u_tex, 0);
        gl.uniform1f(pr.probUni.u_lumCutoff, lumCut);
        gl.uniform1f(pr.probUni.u_satCutoff, satCut);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

        // Pass 2a: 水平 7-tap 高斯滤波
        gl.bindFramebuffer(gl.FRAMEBUFFER, pr.fboBlurH);
        gl.useProgram(pr.blurProg);
        gl.enableVertexAttribArray(pr.aPosBlur);
        gl.vertexAttribPointer(pr.aPosBlur, 2, gl.FLOAT, false, 0, 0);
        gl.bindTexture(gl.TEXTURE_2D, pr.texProb);
        gl.uniform1i(pr.blurUni.u_src, 0);
        gl.uniform2f(pr.blurUni.u_dir, step, 0.0);
        gl.uniform1f(pr.blurUni.u_finalize, 0.0);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

        // Pass 2b: 垂直 7-tap 高斯滤波 + 区域门限
        gl.bindFramebuffer(gl.FRAMEBUFFER, pr.fboGuide);
        gl.bindTexture(gl.TEXTURE_2D, pr.texBlurH);
        gl.uniform2f(pr.blurUni.u_dir, 0.0, step);
        gl.uniform1f(pr.blurUni.u_finalize, 1.0);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      }

      // Pass 3: 全分辨率 8 邻域交叉双边贴合抠图上屏
      gl.viewport(0, 0, st.canvas.width, st.canvas.height);
      gl.useProgram(pr.prog);
      gl.bindBuffer(gl.ARRAY_BUFFER, pr.buffer);
      gl.enableVertexAttribArray(pr.aPos);
      gl.vertexAttribPointer(pr.aPos, 2, gl.FLOAT, false, 0, 0);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, pr.tex);
      if (uni.u_tex) gl.uniform1i(uni.u_tex, 0);
      if (pr.texGuide && uni.u_guide) {
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, pr.texGuide);
        gl.uniform1i(uni.u_guide, 1);
      }
      if (uni.u_texel) gl.uniform2f(uni.u_texel, 1 / Math.max(1, st.canvas.width), 1 / Math.max(1, st.canvas.height));
      gl.uniform1f(uni.u_mode, effectiveMode);
      gl.uniform1f(uni.u_lumCutoff, lumCut);
      gl.uniform1f(uni.u_satCutoff, satCut);
      const keyRgb = hexToRgb(p.keyColor || '#ffffff');
      gl.uniform3f(uni.u_key, keyRgb[0] / 255, keyRgb[1] / 255, keyRgb[2] / 255);
      const tol = p.keyTol != null ? p.keyTol : 60;
      gl.uniform1f(uni.u_tol2, tol * tol);
      gl.uniform4f(uni.u_rect, -1, -1, -1, -1);

      let b = 1.0;
      let c = 1.0;
      let s = 1.0;
      if (state.presetId === 'custom') {
        b = state.brightness;
        c = state.contrast;
        s = state.saturate;
      } else if (PRESETS[state.presetId]) {
        b = PRESETS[state.presetId].brightness;
        c = PRESETS[state.presetId].contrast;
        s = PRESETS[state.presetId].saturate;
      }
      const tune = (state.videoTune && state.videoTune.enabled === true) ? state.videoTune : null;
      const clampN = (v, lo, hi, def) => {
        const n = Number(v);
        return isNaN(n) ? def : Math.min(hi, Math.max(lo, n));
      };
      gl.uniform1f(uni.u_brightness, b * (tune ? clampN(tune.brightness, 0.3, 1.7, 1) : 1));
      gl.uniform1f(uni.u_contrast, c * (tune ? clampN(tune.contrast, 0.3, 1.7, 1) : 1));
      gl.uniform1f(uni.u_saturate, s * (tune ? clampN(tune.saturate, 0, 2, 1) : 1));
      if (uni.u_sepia) gl.uniform1f(uni.u_sepia, tune ? clampN(tune.warmth, 0, 1, 0) : 0);
      if (uni.u_gray) gl.uniform1f(uni.u_gray, tune ? clampN(tune.grayscale, 0, 1, 0) : 0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }

    teardown() {
      const st = this.state;
      if (!st) return;
      st.active = false;
      try {
        if (st.video && st.onImmediateDraw) {
          st.video.removeEventListener('seeked', st.onImmediateDraw);
          st.video.removeEventListener('loadeddata', st.onImmediateDraw);
        }
      } catch (e) { /* ignore */ }
      try {
        if (st.canvas && st.canvas.parentNode) st.canvas.parentNode.removeChild(st.canvas);
      } catch (e) { /* ignore */ }
      if (st.frameTimer != null) {
        try { cancelAnimationFrame(st.frameTimer); } catch (e) { /* ignore */ }
      }
      if (this._posRaf) {
        try { cancelAnimationFrame(this._posRaf); } catch (e) { /* ignore */ }
        this._posRaf = 0;
      }
      this.state = null;
      try {
        if (this.ro) this.ro.disconnect();
      } catch (e) { /* ignore */ }
    }

    // 画中画: 处理后的 overlay canvas (或视频本体) captureStream → 隐藏 video → PiP
    async openPiP() {
      let stream = null;
      let pipVideo = null;
      const cleanup = () => {
        try { if (stream) stream.getTracks().forEach((t) => t.stop()); } catch (e) { /* ignore */ }
        try { if (pipVideo) pipVideo.remove(); } catch (e) { /* ignore */ }
      };
      try {
        if (!document.pictureInPictureEnabled) {
          showToast('当前浏览器不支持画中画');
          return false;
        }
        const video = this.probe && this.probe.currentVideo;
        if (!video) {
          showToast('未找到活动视频');
          return false;
        }
        const source = (this.state && this.state.active && this.state.desired) ? this.state.canvas : video;
        stream = source.captureStream(30);
        pipVideo = document.createElement('video');
        pipVideo.muted = true;
        pipVideo.playsInline = true;
        pipVideo.style.cssText = 'position:fixed;width:1px;height:1px;opacity:0;pointer-events:none;';
        pipVideo.srcObject = stream;
        (document.body || document.documentElement).appendChild(pipVideo);
        await pipVideo.play();
        // 正常退出 PiP (含用户关闭窗口) → 回收流与隐藏 video
        pipVideo.addEventListener('leavepictureinpicture', cleanup, { once: true });
        await pipVideo.requestPictureInPicture();
        StatsManager.count('pipActivations');
        return true;
      } catch (e) {
        cleanup(); // 启动中途失败 (拒绝授权/已有 PiP 窗口等) → 杜绝流与元素泄漏
        showToast('画中画启动失败: ' + (e && e.message ? e.message : '未知错误'));
        return false;
      }
    }

    // 供基准测试: 处理流 (overlay 优先, 回退视频本体)
    captureProcessedStream(video) {
      const source = (this.state && this.state.active && this.state.video === video) ? this.state.canvas : video;
      return source.captureStream(30);
    }
  }

  // ==========================================
  // 17.5 后台流式预检器 (0.7.0 实验模式 · videoPrefetchScan，默认关闭)
  //      硬边界（公开见 LIMITATIONS.md）：仅适用于同源 / 放行 CORS、非 DRM、非直播的有限时长视频；
  //      遇到 DRM/CORS/直播/无 src 自动静默退出并写入诊断 reason，绝不偷跑流量或卡死主播放器。
  // ==========================================
  export class VideoPrefetchScanner {
    constructor(timeline) {
      this.timeline = timeline || null;
      this.status = 'idle'; // idle | scanning | degraded
      this.reason = 'disabled';
      this.scannedSegs = 0;
      this._probeVideo = null;
      this._canvas = null;
      this._ctx = null;
      this._timer = null;
      this._activeKey = '';
      this._nextTime = 0;
      this._openWhiteStart = null;
    }

    classifyEligibility(video) {
      if (!state.videoPrefetchScan) return { ok: false, reason: 'disabled' };
      if (!video) return { ok: false, reason: 'no-video' };
      const dur = Number(video.duration);
      if (!isFinite(dur) || dur <= 0) return { ok: false, reason: 'live' };
      if (video.mediaKeys) return { ok: false, reason: 'drm' };
      const src = String(video.currentSrc || video.src || '');
      if (!src) return { ok: false, reason: 'no-src' };
      if (video.srcObject || src.indexOf('blob:') === 0) return { ok: false, reason: 'mse-blob' };
      try {
        const u = new URL(src, location.href);
        if (u.origin !== location.origin && !video.crossOrigin) {
          return { ok: false, reason: 'cors' };
        }
      } catch (e) {
        return { ok: false, reason: 'cors' };
      }
      return { ok: true, reason: 'eligible', src, duration: dur };
    }

    startFor(video) {
      const check = this.classifyEligibility(video);
      if (!check.ok) {
        this.status = check.reason === 'disabled' ? 'idle' : 'degraded';
        this.reason = check.reason;
        this.stop(false);
        return false;
      }
      const key = this.timeline ? this.timeline.storageKey(video) : check.src;
      if (this._activeKey === key && this._probeVideo) return true;
      this.stop(true);
      this._activeKey = key;
      this.status = 'scanning';
      this.reason = 'ok';
      this._nextTime = Math.max(0, (Number(video.currentTime) || 0) + 2);
      this._openWhiteStart = null;
      try {
        const pv = document.createElement('video');
        pv.muted = true;
        pv.preload = 'auto';
        pv.playsInline = true;
        if (video.crossOrigin) pv.crossOrigin = video.crossOrigin;
        pv.src = check.src;
        this._probeVideo = pv;
        this._canvas = document.createElement('canvas');
        this._canvas.width = 16;
        this._canvas.height = 16;
        this._ctx = this._canvas.getContext('2d', { willReadFrequently: true });
        this._scheduleStep(video, check.duration);
        return true;
      } catch (e) {
        this.status = 'degraded';
        this.reason = 'unsupported';
        this.stop(false);
        return false;
      }
    }

    _scheduleStep(mainVideo, duration) {
      if (this.status !== 'scanning' || !this._probeVideo || !state.videoPrefetchScan) return;
      const pv = this._probeVideo;
      const nowT = Number(mainVideo.currentTime) || 0;
      const horizon = Math.min(duration - 0.5, nowT + 15);
      if (this._nextTime < nowT + 1) this._nextTime = Math.min(horizon, nowT + 2);
      if (this._nextTime > horizon) {
        this._timer = setTimeout(() => this._scheduleStep(mainVideo, duration), 1000);
        return;
      }
      const targetT = this._nextTime;
      this._nextTime += 1.0;
      const onSeeked = () => {
        try {
          if (!this._ctx || !this._probeVideo) return;
          this._ctx.drawImage(pv, 0, 0, 16, 16);
          const data = this._ctx.getImageData(0, 0, 16, 16).data;
          const total = 256;
          let white = 0;
          let satSum = 0;
          const lumTh = state.lumThreshold || 210;
          for (let i = 0; i < data.length; i += 4) {
            const r = data[i], g = data[i + 1], b = data[i + 2];
            const lum = 0.299 * r + 0.587 * g + 0.114 * b;
            const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
            satSum += mx === 0 ? 0 : (mx - mn) / mx;
            if (lum > lumTh) white++;
          }
          const isWhite = (white / total) >= ((state.whiteThreshold || 60) / 100) && (satSum / total) <= 0.22;
          if (isWhite && this._openWhiteStart === null) {
            this._openWhiteStart = Math.max(0, targetT - 0.5);
          } else if (!isWhite && this._openWhiteStart !== null && this.timeline) {
            const t0 = this._openWhiteStart;
            const t1 = targetT;
            this._openWhiteStart = null;
            if (t1 - t0 >= 0.4) {
              const entry = this.timeline.data[this._activeKey] || {
                dur: String(Math.round(duration * 10) / 10), segs: [], updatedAt: 0,
              };
              entry.segs.push([t0, t1]);
              entry.segs = mergeSegments(entry.segs, this.timeline.MERGE_GAP_MS);
              entry.updatedAt = Date.now();
              this.timeline.data[this._activeKey] = entry;
              this.scannedSegs += 1;
            }
          }
        } catch (e) {
          this.status = 'degraded';
          this.reason = 'cors';
          this.stop(false);
          return;
        }
        this._timer = setTimeout(() => this._scheduleStep(mainVideo, duration), 120);
      };
      pv.addEventListener('seeked', onSeeked, { once: true });
      pv.addEventListener('error', () => {
        this.status = 'degraded';
        this.reason = 'decode-error';
        this.stop(false);
      }, { once: true });
      try { pv.currentTime = targetT; } catch (e) {
        this.status = 'degraded';
        this.reason = 'seek-error';
        this.stop(false);
      }
    }

    stop(resetStatus) {
      if (this._timer) { clearTimeout(this._timer); this._timer = null; }
      if (this._probeVideo) {
        try { this._probeVideo.removeAttribute('src'); this._probeVideo.load(); } catch (e) { /* ignore */ }
        this._probeVideo = null;
      }
      this._activeKey = '';
      this._openWhiteStart = null;
      if (resetStatus) {
        this.status = 'idle';
        this.reason = state.videoPrefetchScan ? 'idle' : 'disabled';
      }
    }

    diagnostics() {
      return {
        enabled: !!state.videoPrefetchScan,
        status: this.status,
        reason: this.reason,
        scannedSegs: this.scannedSegs,
      };
    }
  }

  // 媒体主导判定消费口: 播放中的大视频占屏时挂起背景类扫描 (通用启发, 无需站点规则)
  export function mediaDominanceActive() {
    try {
      const hil = window.__svi && window.__svi.engines ? window.__svi.engines.hil : null;
      return !!(hil && hil.mediaDominant);
    } catch (e) {
      return false;
    }
  }

