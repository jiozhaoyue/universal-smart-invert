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
        const gl = c.getContext('webgl', { preserveDrawingBuffer: true, antialias: false });
        this.available = !!gl;
        if (!gl) this.unavailableReason = 'webgl-unavailable';
      } catch (e) {
        this.available = false;
        this.unavailableReason = 'webgl-error';
      }
    }

    // 模式映射: videoFxMode + 反色状态 → u_mode; overlay 接管时返回 true
    handles(video) {
      if (!this.state || !this.state.active) return false;
      if (!video || this.state.video !== video) return false;
      return state.videoFxMode !== 'off' && this.available;
    }

    // 与 HIL 状态机同步: invertActive → 覆盖层显示/隐藏
    sync(video, invertActive) {
      if (!this.available || state.videoFxMode === 'off') {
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
        const gl = canvas.getContext('webgl', { preserveDrawingBuffer: true, antialias: false, alpha: false });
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

        const st = {
          video,
          canvas,
          gl,
          program,
          active: true,
          desired: false,
          mode: 0,
          fixed: !!loc.fixed,
          frameCb: null,
          frameTimer: null,
        };
        this.state = st;
        this.positionOverlay();

        // 共享 ResizeObserver (整个引擎唯一): 视频尺寸变化 → 重定位 + 重设内部分辨率
        if (!this.ro && typeof ResizeObserver !== 'undefined') {
          this.ro = new ResizeObserver(() => {
            clearTimeout(this.rectTimer);
            this.rectTimer = setTimeout(() => {
              try { this.positionOverlay(); } catch (e) { /* ignore */ }
            }, 100);
          });
        }
        if (this.ro) {
          try { this.ro.observe(video); } catch (e) { /* ignore */ }
        }
        if (!this._onWin) {
          this._onWin = () => {
            clearTimeout(this.rectTimer);
            this.rectTimer = setTimeout(() => this.positionOverlay(), 150);
          };
          window.addEventListener('resize', this._onWin);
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
      const VSH = `
        attribute vec2 a_pos;
        varying vec2 v_uv;
        void main() {
          v_uv = vec2(a_pos.x * 0.5 + 0.5, 0.5 - a_pos.y * 0.5);
          gl_Position = vec4(a_pos, 0.0, 1.0);
        }`;
      const FSH = `
        precision mediump float;
        varying vec2 v_uv;
        uniform sampler2D u_tex;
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
        void main() {
          vec3 c = texture2D(u_tex, v_uv).rgb;
          float lum = dot(c, vec3(0.299, 0.587, 0.114));
          float mx = max(c.r, max(c.g, c.b));
          float mn = min(c.r, min(c.g, c.b));
          float sat = mx <= 0.0 ? 0.0 : (mx - mn) / mx;
          float mask = 1.0;
          if (u_mode < -0.5) {
            // 0.7.0 同帧零延迟直通: 非白底帧当帧不反色 (仅保留画面调节)
            mask = 0.0;
          } else if (u_mode > 0.5 && u_mode < 1.5) {
            mask = step(u_lumCutoff, lum * 255.0) * (1.0 - step(u_satCutoff, sat));
          } else if (u_mode > 1.5 && u_mode < 2.5) {
            vec3 dpx = c * 255.0 - u_key * 255.0;
            mask = 1.0 - step(u_tol2, dot(dpx, dpx));
          }
          if (u_rect.x >= 0.0) {
            float inside = step(u_rect.x, v_uv.x) * step(v_uv.x, u_rect.z) *
                           step(u_rect.y, v_uv.y) * step(v_uv.y, u_rect.w);
            mask *= inside;
          }
          vec3 inv = vec3(1.0) - c;
          mat3 hr = mat3(-0.574, 0.426, 0.426, 1.430, 0.430, 1.430, 0.144, 0.144, -0.856);
          vec3 outc = mix(c, clamp(hr * inv, 0.0, 1.0), mask);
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
          // v3.2: 画面调节合成 (暖色/黑白) —— 与 CSS 路径语义一致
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
      try {
        const vs = compile(gl.VERTEX_SHADER, VSH);
        const fs = compile(gl.FRAGMENT_SHADER, FSH);
        if (!vs || !fs) return null;
        const prog = gl.createProgram();
        gl.attachShader(prog, vs);
        gl.attachShader(prog, fs);
        gl.linkProgram(prog);
        if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
        const buffer = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
        const aPos = gl.getAttribLocation(prog, 'a_pos');
        gl.enableVertexAttribArray(aPos);
        gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
        const tex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.useProgram(prog);
        const uni = {};
        for (const name of ['u_mode', 'u_lumCutoff', 'u_satCutoff', 'u_key', 'u_tol2', 'u_rect', 'u_brightness', 'u_contrast', 'u_saturate', 'u_sepia', 'u_gray']) {
          uni[name] = gl.getUniformLocation(prog, name);
        }
        return { prog, uni };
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
        // rVFC 优先 (每呈现帧一次); 回退 rAF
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
      const uni = st.program.uni;
      // 上下文已丢失: 停止绘制 (webglcontextlost 监听负责回退)
      try { if (gl.isContextLost && gl.isContextLost()) return; } catch (e) { /* ignore */ }
      // 纹理上传 (视频帧)
      try {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, st.video);
      } catch (e) {
        // 跨域视频污染 (SecurityError) 等: 覆盖层若继续显示会变成纯黑挡板,
        // 必须永久回退 CSS 滤镜路径 (available=false 防止 sync 重建 → 死循环)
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
      gl.viewport(0, 0, st.canvas.width, st.canvas.height);
      // 0.7.0 同帧零延迟判定: 在绘制上屏前同步采样当前视频帧决定是否反色，消除 1~2 帧白闪延迟
      let effectiveMode = st.mode;
      if (state.videoSameFrameSync !== false && state.autoDetect && !runtime.userRejectedScene) {
        try {
          const det = window.__svi && window.__svi.engines ? window.__svi.engines.detector : null;
          if (det && !det.isCorsRestricted) {
            const sample = det.detect(st.video);
            if (sample && sample.scene === 'normal') {
              effectiveMode = -1; // 当帧直通原色
            }
          }
        } catch (e) { /* 降级保持 st.mode */ }
      }
      const p = state.imgFxParams || {};
      gl.uniform1f(uni.u_mode, effectiveMode);
      gl.uniform1f(uni.u_lumCutoff, p.lumCutoff != null ? p.lumCutoff : 190);
      gl.uniform1f(uni.u_satCutoff, p.satCutoff != null ? p.satCutoff : 0.30);
      const keyRgb = hexToRgb(p.keyColor || '#ffffff');
      gl.uniform3f(uni.u_key, keyRgb[0] / 255, keyRgb[1] / 255, keyRgb[2] / 255);
      const tol = p.keyTol != null ? p.keyTol : 60;
      gl.uniform1f(uni.u_tol2, tol * tol);
      gl.uniform4f(uni.u_rect, -1, -1, -1, -1);
      // 预设亮度/对比度/饱和度 (与 CSS 滤镜对齐)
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
      gl.uniform1f(uni.u_brightness, b);
      gl.uniform1f(uni.u_contrast, c);
      gl.uniform1f(uni.u_saturate, s);
      // v3.2: 覆盖层接管时 CSS 滤镜被抑制 → 画面调节在着色器中合成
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
        if (st.canvas && st.canvas.parentNode) st.canvas.parentNode.removeChild(st.canvas);
      } catch (e) { /* ignore */ }
      if (st.frameTimer != null) {
        try { cancelAnimationFrame(st.frameTimer); } catch (e) { /* ignore */ }
      }
      this.state = null;
      try {
        if (this.ro) this.ro.disconnect(); // 覆盖层释放时一并停止观察 (下次创建重新观察)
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

