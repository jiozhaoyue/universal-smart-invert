import { PRESETS, runtime } from './config-constants.js';
import { savePrefs, state } from './state-prefs.js';
import { addManualOverride, getMediaSrc, hash32, manualOverrideKey, manualStateFor, profileKey, showToast } from './utils-actions.js';
import { getSiteProfile, mountStyleNode } from './site-rules.js';
import { decodeToCanvas } from './image-pixels.js';
import { regionRenderUnmount } from './media-coverage-region.js';
import { transformPixel } from './fx-math.js';
import { StatsManager } from './stats-manager.js';

  // ==========================================
  // 16. 图片特效引擎 (ImageFxEngine - R1 部分反色/指定色反色/特效)
  //     投递: content:url(blob) 替换渲染 (不改 src, 不破坏懒加载);
  //     悬停还原 (:hover + JS 类双通道), Alt+点击 kill switch, Alt+Shift+拖拽区域选取;
  //     队列 ≤2 并发 FIFO, 缓存 LRU 200 (evict 撤销 blob URL), 解码上限 4096px
  // ==========================================
  export class ImageFxEngine {
    constructor() {
      this.queue = [];            // 待处理任务 FIFO
      this.queuedKeys = new Set();
      this.inflight = 0;
      this.maxInflight = 2;       // ≤2 并发图片变换
      this.lru = new Map();       // cacheKey → { blobUrl, at, usedAt }
      this.lruMax = 200;
      this.pendingRevoke = [];    // 延迟撤销 (仍被引用的 blob URL)
      this.styleNode = null;
      this.hoverBound = false;
      this.rectBound = false;
      this.pageHideBound = false;
      this._gpuChecked = false;
      this._gpuSupported = false;
      this._gpuCanvas = null;
      this._gpuGl = null;
      this._gpuProg = null;
      this._gpuTexImg = null;
      this._gpuTexGuide = null;
      this.bindHover();
      this.bindRectCapture();
      this.bindPageHide();
      window.__svi_image_fx = this;
    }

    // 生效模式: 本站覆盖 imgFxMode > 全局 pref
    effectiveMode(el) {
      const profile = getSiteProfile();
      return profile.imgFxMode || state.imgFxMode || 'full';
    }

    // 是否对该图片启用特效投递 (Alt+点击 kill switch 尊重)
    wantsFx(el, src) {
      const mode = this.effectiveMode(el);
      if (mode === 'full') return false;
      try {
        if (el.getAttribute && el.getAttribute('data-svi-fx-off') === 'true') return false;
      } catch (e) { /* ignore */ }
      return true;
    }

    // 特效类模式 (key/grayscale/sepia/brightness/custom) 作用于全部过闸图片;
    // luma/rect 仅作用于"本应反色"的图片 (深色照片无白区可反, 跳过省算力)
    modeAppliesToAll(el) {
      const mode = this.effectiveMode(el);
      return mode === 'key' || mode === 'grayscale' || mode === 'sepia' || mode === 'brightness' || mode === 'custom';
    }

    fxParams(el) {
      const p = state.imgFxParams || {};
      const params = {
        lumCutoff: p.lumCutoff != null ? p.lumCutoff : 190,
        satCutoff: p.satCutoff != null ? p.satCutoff : 0.30,
        keyColor: p.keyColor || '#ffffff',
        keyTol: p.keyTol != null ? p.keyTol : 60,
        brightness: state.presetId === 'custom' ? state.brightness : 1.0,
        contrast: state.presetId === 'custom' ? state.contrast : 1.0,
        saturate: state.presetId === 'custom' ? state.saturate : 1.0,
      };
      // rect 模式: 读取该 src 的相对区域 (Alt+Shift+拖拽持久化)
      const mode = this.effectiveMode(el);
      if (mode === 'rect' && el) {
        const src = getMediaSrc(el);
        const ov = state.manualOverrides[manualOverrideKey(profileKey(), src)];
        if (ov && typeof ov === 'object' && ov.rect) params.rect = ov.rect;
      }
      return params;
    }

    cacheKey(src, mode, params) {
      const p = params || {};
      return [src, mode, p.lumCutoff, p.satCutoff, p.keyColor, p.keyTol,
        p.rect ? [p.rect.x, p.rect.y, p.rect.w, p.rect.h].join(',') : '', p.brightness, p.contrast, p.saturate].join('|');
    }

    enqueue(el, src, wantInvert) {
      const mode = this.effectiveMode(el);
      const params = this.fxParams(el);
      if (mode === 'rect' && !params.rect) {
        // 区域反色但未框选区域 → 还原原图, 无操作
        this.clearFor(el);
        return;
      }
      const key = this.cacheKey(src, mode, params);
      const cached = this.lru.get(key);
      if (cached && cached.blobUrl) {
        cached.usedAt = Date.now();
        this.applyTo(el, cached.fxId, cached.blobUrl, key);
        return;
      }
      if (this.queuedKeys.has(key)) {
        // 同 key 已排队: 挂到任务, 完成后统一回填
        for (const job of this.queue) {
          if (job.key === key) job.targets.push(el);
        }
        return;
      }
      this.queue.push({ key, el, src, mode, params, wantInvert, targets: [el] });
      this.queuedKeys.add(key);
      this.pump();
    }

    pump() {
      while (this.inflight < this.maxInflight && this.queue.length) {
        const job = this.queue.shift();
        this.queuedKeys.delete(job.key);
        this.inflight++;
        runtime.fxTransformsInFlight = this.inflight;
        this.process(job).catch(() => { /* ignore */ }).finally(() => {
          this.inflight--;
          runtime.fxTransformsInFlight = this.inflight;
          this.pump();
        });
      }
    }


    // ---- 0.7.2-rc.3 硬件 GPU 像素级边缘贴合抠图反色 (WebGL2 优先, 回退 WebGL1) ----
    // 复用单张离屏 WebGL 画布 (零上下文泄漏)，结合区域引导图 + 交叉双边边缘吸附 + 白底黑字保护，
    // 直接渲染至图像本体 content:url(blob)，天然兼容全屏灯箱/弹窗 backdrop-filter/opacity 动画/缩放。
    gpuMatteAvailable() {
      if (this._gpuChecked) return this._gpuSupported;
      this._gpuChecked = true;
      try {
        if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
          this._gpuSupported = false;
          return false;
        }
        const c = document.createElement('canvas');
        const opts = { preserveDrawingBuffer: true, antialias: false, alpha: true, powerPreference: 'high-performance' };
        const gl = c.getContext('webgl2', opts) || c.getContext('webgl', opts);
        if (!gl) {
          this._gpuSupported = false;
          return false;
        }
        const prog = this._buildGpuMatteProgram(gl);
        if (!prog) {
          try { const ext = gl.getExtension('WEBGL_lose_context'); if (ext) ext.loseContext(); } catch (e) { /* ignore */ }
          this._gpuSupported = false;
          return false;
        }
        c.addEventListener('webglcontextlost', (e) => {
          try { e.preventDefault(); } catch (err) { /* ignore */ }
          this._gpuGl = null;
          this._gpuProg = null;
          this._gpuSupported = false;
        });
        this._gpuCanvas = c;
        this._gpuGl = gl;
        this._gpuProg = prog;
        this._gpuSupported = true;
        return true;
      } catch (e) {
        this._gpuSupported = false;
        return false;
      }
    }

    _buildGpuMatteProgram(gl) {
      const VSH = `
        attribute vec2 a_pos;
        varying vec2 v_uv;
        void main() {
          v_uv = vec2(a_pos.x * 0.5 + 0.5, 0.5 - a_pos.y * 0.5);
          gl_Position = vec4(a_pos, 0.0, 1.0);
        }`;
      const FSH = `
        precision highp float;
        varying vec2 v_uv;
        uniform sampler2D u_image;
        uniform sampler2D u_guide;
        uniform vec2 u_texel;
        uniform float u_lumCutoff;
        uniform float u_satCutoff;
        uniform float u_brightness;
        uniform float u_contrast;
        uniform float u_saturate;

        float pixelLightProb(vec3 c, float lumCut, float satCut) {
          float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
          float mx = max(c.r, max(c.g, c.b));
          float mn = min(c.r, min(c.g, c.b));
          float sat = mx <= 0.0001 ? 0.0 : (mx - mn) / mx;
          float wL = smoothstep(lumCut - 0.11, lumCut + 0.06, lum);
          float wS = 1.0 - smoothstep(max(0.08, satCut - 0.14), min(0.55, satCut + 0.06), sat);
          return wL * wS;
        }

        void main() {
          vec4 px = texture2D(u_image, v_uv);
          if (px.a < 0.03) {
            gl_FragColor = px;
            return;
          }
          vec3 c = px.rgb;
          float lumCut = u_lumCutoff / 255.0;
          float satCut = u_satCutoff;
          float pSelf = pixelLightProb(c, lumCut, satCut);
          vec2 gSelf = texture2D(u_guide, v_uv).rg;
          float guideSelf = max(gSelf.r, gSelf.g * 0.72);

          // 8 邻域交叉双边边缘吸附: 将低频引导掩码精确贴合到 1px 真实物体轮廓，消除锯齿与狗牙
          float wSum = 1.0;
          float gAcc = guideSelf;
          float bgLightAcc = pSelf;
          float bgWeight = 1.0;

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
            vec2 uv1 = clamp(v_uv + dirs[i] * u_texel * 1.5, 0.0, 1.0);
            vec3 c1 = texture2D(u_image, uv1).rgb;
            vec3 d1 = c1 - c;
            float wr1 = exp(-dot(d1, d1) * 28.0);
            vec2 g1 = texture2D(u_guide, uv1).rg;
            gAcc += max(g1.r, g1.g * 0.72) * wr1;
            wSum += wr1;

            vec2 uv2 = clamp(v_uv + dirs[i] * u_texel * 3.5, 0.0, 1.0);
            vec3 c2 = texture2D(u_image, uv2).rgb;
            bgLightAcc += pixelLightProb(c2, lumCut, satCut);
            bgWeight += 1.0;
          }

          float gRefined = gAcc / wSum;
          float localLightBg = bgLightAcc / bgWeight;

          float mx = max(c.r, max(c.g, c.b));
          float mn = min(c.r, min(c.g, c.b));
          float sat = mx <= 0.0001 ? 0.0 : (mx - mn) / mx;

          // 1) 浅色底像素: 抗锯齿平滑软掩码
          float matteLight = smoothstep(0.18, 0.52, pSelf * (0.35 + 0.85 * gRefined));
          // 2) 浅色纸面上的细深色文字/线条: 同步反色为清晰浅字，避免黑字沉入深底
          float textOnPaper = smoothstep(0.45, 0.75, gSelf.r)
                            * smoothstep(0.24, 0.56, localLightBg)
                            * (1.0 - smoothstep(0.16, 0.34, sat));
          // 3) 非浅色主体区域硬保护: 彩色插图、人物、深色 UI 保持原色
          float regionGate = smoothstep(0.12, 0.38, max(gRefined, gSelf.r));
          float matte = clamp(max(matteLight, textOnPaper) * regionGate, 0.0, 1.0);

          vec3 inv = vec3(1.0) - c;
          mat3 hr = mat3(-0.574, 0.426, 0.426, 1.430, 0.430, 1.430, 0.144, 0.144, -0.856);
          vec3 invCol = clamp(hr * inv, 0.0, 1.0);
          invCol = invCol * u_brightness;
          invCol = (invCol - 0.5) * u_contrast + 0.5;
          float invLum = dot(invCol, vec3(0.299, 0.587, 0.114));
          invCol = mix(vec3(invLum), invCol, u_saturate);

          vec3 outc = mix(c, clamp(invCol, 0.0, 1.0), matte);
          gl_FragColor = vec4(outc, px.a);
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
        const buf = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
        const aPos = gl.getAttribLocation(prog, 'a_pos');
        gl.enableVertexAttribArray(aPos);
        gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
        const makeTex = () => {
          const t = gl.createTexture();
          gl.bindTexture(gl.TEXTURE_2D, t);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          return t;
        };
        this._gpuTexImg = makeTex();
        this._gpuTexGuide = makeTex();
        gl.useProgram(prog);
        const uni = {};
        for (const name of ['u_image', 'u_guide', 'u_texel', 'u_lumCutoff', 'u_satCutoff', 'u_brightness', 'u_contrast', 'u_saturate']) {
          uni[name] = gl.getUniformLocation(prog, name);
        }
        return { prog, uni };
      } catch (e) {
        return null;
      }
    }

    gpuMatteCacheKey(src, mask) {
      const b = state.presetId === 'custom' ? state.brightness : (PRESETS[state.presetId] ? PRESETS[state.presetId].brightness : 0.92);
      const c = state.presetId === 'custom' ? state.contrast : (PRESETS[state.presetId] ? PRESETS[state.presetId].contrast : 0.90);
      const s = state.presetId === 'custom' ? state.saturate : (PRESETS[state.presetId] ? PRESETS[state.presetId].saturate : 1.0);
      const lum = state.imgLumCutoff || 180;
      return ['gpu-matte', src, mask ? (mask.gw + 'x' + mask.gh + ':' + mask.coverage.toFixed(3)) : '', lum, b, c, s].join('|');
    }

    enqueueGpuMatte(el, src, mask, onFallback) {
      if (!el || !src || !mask || !this.gpuMatteAvailable()) {
        if (typeof onFallback === 'function') onFallback();
        return false;
      }
      const key = this.gpuMatteCacheKey(src, mask);
      const cached = this.lru.get(key);
      if (cached && cached.blobUrl) {
        cached.usedAt = Date.now();
        try { regionRenderUnmount(el, 'gpu-matte'); } catch (e) { /* ignore */ }
        this.applyTo(el, cached.fxId, cached.blobUrl, key);
        return true;
      }
      if (this.queuedKeys.has(key)) {
        for (const job of this.queue) {
          if (job.key === key) {
            job.targets.push(el);
            if (typeof onFallback === 'function') job.fallbacks.push(onFallback);
          }
        }
        return true;
      }
      this.queue.push({
        kind: 'gpu-matte',
        key,
        el,
        src,
        mask,
        targets: [el],
        fallbacks: typeof onFallback === 'function' ? [onFallback] : [],
      });
      this.queuedKeys.add(key);
      this.pump();
      return true;
    }

    async processGpuMatte(job) {
      const { key, src, mask } = job;
      const runFallbacks = () => {
        for (let i = 0; i < (job.fallbacks || []).length; i++) {
          try { job.fallbacks[i](); } catch (e) { /* ignore */ }
        }
      };
      const drawable = job.targets.find((el) => el && el.isConnected) || job.el;
      if (!drawable || !this._gpuGl || !this._gpuProg || !this._gpuCanvas) {
        runFallbacks();
        return;
      }
      const decoded = await decodeToCanvas(drawable, src, 2560);
      if (!decoded || !decoded.canvas || !job.targets.some((el) => el && el.isConnected)) {
        runFallbacks();
        return;
      }
      const srcCanvas = decoded.canvas;
      const w = srcCanvas.width;
      const h = srcCanvas.height;
      const gl = this._gpuGl;
      if (!gl || (gl.isContextLost && gl.isContextLost())) {
        runFallbacks();
        return;
      }
      try {
        if (this._gpuCanvas.width !== w || this._gpuCanvas.height !== h) {
          this._gpuCanvas.width = w;
          this._gpuCanvas.height = h;
        }
        gl.viewport(0, 0, w, h);
        gl.useProgram(this._gpuProg.prog);
        const uni = this._gpuProg.uni;

        // 纹理 0: 原始全分辨率图像
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, this._gpuTexImg);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, srcCanvas);
        gl.uniform1i(uni.u_image, 0);

        // 纹理 1: 区域引导图 (R=形态学连通域掩码, G=原始浅色分布)
        const gw = mask.gw || 16;
        const gh = mask.gh || gw;
        const gPixels = new Uint8Array(gw * gh * 4);
        const rawL = mask.rawLight && mask.rawLight.length === gw * gh ? mask.rawLight : mask.data;
        for (let i = 0; i < gw * gh; i++) {
          gPixels[i * 4] = mask.data[i] ? 255 : 0;
          gPixels[i * 4 + 1] = rawL[i] ? 255 : 0;
          gPixels[i * 4 + 2] = 0;
          gPixels[i * 4 + 3] = 255;
        }
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, this._gpuTexGuide);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gw, gh, 0, gl.RGBA, gl.UNSIGNED_BYTE, gPixels);
        gl.uniform1i(uni.u_guide, 1);

        let b = 0.92;
        let c = 0.90;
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
        gl.uniform2f(uni.u_texel, 1 / Math.max(1, w), 1 / Math.max(1, h));
        gl.uniform1f(uni.u_lumCutoff, state.imgLumCutoff || 180);
        gl.uniform1f(uni.u_satCutoff, 0.34);
        gl.uniform1f(uni.u_brightness, b);
        gl.uniform1f(uni.u_contrast, c);
        gl.uniform1f(uni.u_saturate, s);

        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      } catch (e) {
        runFallbacks();
        return;
      }

      const blob = await new Promise((resolve) => {
        try { this._gpuCanvas.toBlob(resolve, 'image/png'); } catch (e) { resolve(null); }
      });
      if (!blob) {
        runFallbacks();
        return;
      }

      while (this.lru.size >= this.lruMax) {
        const oldestKey = this.lru.keys().next().value;
        const oldest = this.lru.get(oldestKey);
        this.lru.delete(oldestKey);
        if (oldest && oldest.blobUrl) {
          if (Date.now() - (oldest.usedAt || 0) > 60000) {
            try { URL.revokeObjectURL(oldest.blobUrl); } catch (e) { /* ignore */ }
            if (this._rules && this._rules.delete(oldestKey) && this.styleNode) {
              this.styleNode.textContent = Array.from(this._rules.values()).join('\n');
            }
          } else {
            this.pendingRevoke.push(oldest.blobUrl);
          }
        }
      }
      if (this.pendingRevoke.length > 400) {
        for (const url of this.pendingRevoke.splice(0, this.pendingRevoke.length - 200)) {
          try { URL.revokeObjectURL(url); } catch (e) { /* ignore */ }
        }
      }

      const blobUrl = URL.createObjectURL(blob);
      const fxId = 'fx' + hash32(key);
      const entry = { blobUrl, fxId, at: Date.now(), usedAt: Date.now() };
      this.lru.set(key, entry);
      for (const el of job.targets) {
        if (el && el.isConnected) {
          try { regionRenderUnmount(el, 'gpu-matte'); } catch (e) { /* ignore */ }
          this.applyTo(el, fxId, blobUrl, key);
        }
      }
      StatsManager.count('imgFxTransforms');
    }

    async process(job) {
      if (job && job.kind === 'gpu-matte') {
        await this.processGpuMatte(job);
        return;
      }
      const { key, src, mode, params } = job;
      const drawable = job.targets.find((el) => el.isConnected) || job.el;
      const decoded = await decodeToCanvas(drawable, src, 4096);
      if (!decoded || !job.targets.some((el) => el.isConnected)) return;
      const { canvas, ctx } = decoded;
      try {
        const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        this.transformImageData(imageData, mode, params);
        ctx.putImageData(imageData, 0, 0);
      } catch (e) {
        return; // 读取失败 (污染等) → 保持原状
      }
      const blob = await new Promise((resolve) => {
        try { canvas.toBlob(resolve, 'image/png'); } catch (e) { resolve(null); }
      });
      if (!blob) return;

      // LRU 容量管理: 超额时撤销最旧 blob URL (60s 内仍在使用的延迟撤销);
      // 立即撤销的键同步清理其 content:url 样式规则, 防止规则表无界膨胀
      while (this.lru.size >= this.lruMax) {
        const oldestKey = this.lru.keys().next().value;
        const oldest = this.lru.get(oldestKey);
        this.lru.delete(oldestKey);
        if (oldest && oldest.blobUrl) {
          if (Date.now() - (oldest.usedAt || 0) > 60000) {
            try { URL.revokeObjectURL(oldest.blobUrl); } catch (e) { /* ignore */ }
            if (this._rules && this._rules.delete(oldestKey) && this.styleNode) {
              this.styleNode.textContent = Array.from(this._rules.values()).join('\n');
            }
          } else {
            this.pendingRevoke.push(oldest.blobUrl);
          }
        }
      }
      // 延迟撤销队列兜底上限: 防极端会话下 URL 列表无界增长 ( pagehide 也会全量回收)
      if (this.pendingRevoke.length > 400) {
        for (const url of this.pendingRevoke.splice(0, this.pendingRevoke.length - 200)) {
          try { URL.revokeObjectURL(url); } catch (e) { /* ignore */ }
        }
      }

      const blobUrl = URL.createObjectURL(blob);
      const fxId = 'fx' + hash32(key);
      const entry = { blobUrl, fxId, at: Date.now(), usedAt: Date.now() };
      this.lru.set(key, entry);
      for (const el of job.targets) {
        if (el && el.isConnected) this.applyTo(el, fxId, blobUrl, key);
      }
      StatsManager.count('imgFxTransforms');
    }

    // 逐像素变换 (rect 模式仅处理相对区域内部)
    transformImageData(imageData, mode, params) {
      const d = imageData.data;
      const w = imageData.width;
      const h = imageData.height;
      let x0 = 0;
      let y0 = 0;
      let x1 = w;
      let y1 = h;
      if (mode === 'rect' && params.rect) {
        const r = params.rect;
        x0 = Math.max(0, Math.min(w, Math.round((r.x || 0) * w)));
        y0 = Math.max(0, Math.min(h, Math.round((r.y || 0) * h)));
        x1 = Math.max(x0, Math.min(w, Math.round(((r.x || 0) + (r.w || 0)) * w)));
        y1 = Math.max(y0, Math.min(h, Math.round(((r.y || 0) + (r.h || 0)) * h)));
      }
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const i = (y * w + x) * 4;
          if (d[i + 3] < 8) continue; // 全透明像素跳过
          const out = transformPixel(d[i], d[i + 1], d[i + 2], mode, params);
          if (out) {
            d[i] = out[0];
            d[i + 1] = out[1];
            d[i + 2] = out[2];
          }
        }
      }
    }

    applyTo(el, fxId, blobUrl, key) {
      try {
        // v4.6 手动结论占优门 (根因 H1): 杀停态或手动"还原"结论下, 在途投递回调一律放弃。
        // 杀停态只放弃投递、不摘属性 —— data-svi-fx-off 保留 (媒体面板状态文案与二次点击
        // 恢复特效的状态机依赖它), 视觉还原由投递规则的 :not 选择器同帧完成 (根因 H4 变体)
        if (el.getAttribute('data-svi-fx-off') === 'true') { return; }
        if (manualStateFor(el) === false) { this.clearFor(el); return; }
        el.removeAttribute('data-svi-inverted'); // content 投递与 CSS 滤镜互斥 (防双重处理)
        el.setAttribute('data-svi-fx', fxId);
        el.removeAttribute('data-svi-fx-off');
        this.ensureStyleNode();
        const ruleSel = 'img[data-svi-fx="' + fxId + '"]:not([data-svi-fx-off="true"])'; // v4.6: 排除杀停态 (级联双保险)
        const rule = ruleSel + ' { content: url(' + blobUrl + ') !important; }';
        if (!this._rules) this._rules = new Map();
        if (this._rules.get(key) !== rule) {
          this._rules.set(key, rule);
          this.styleNode.textContent = Array.from(this._rules.values()).join('\n');
        }
        if (!el._sviFxKey) el._sviFxKey = key;
      } catch (e) { /* ignore */ }
    }

    clearFor(el) {
      try {
        if (el.getAttribute && el.getAttribute('data-svi-fx')) {
          el.removeAttribute('data-svi-fx');
          el.removeAttribute('data-svi-fx-off');
        }
      } catch (e) { /* ignore */ }
    }

    ensureStyleNode() {
      if (this.styleNode && this.styleNode.isConnected) return;
      this.styleNode = document.getElementById('svi-fx-style');
      if (!this.styleNode) {
        const el = document.createElement('style');
        el.id = 'svi-fx-style';
        // v6.6: 唯一挂载入口 —— 排队中的同 id 节点会被幂等复用, 不会造出双节点
        this.styleNode = mountStyleNode(el);
        if (this._rules) this._rules.clear();
      }
    }

    // 悬停还原: 委托 mouseover/mouseout (真实输入事件触发, 兼容动态节点)
    // v3.1 R5: 悬停显示原图可关闭 —— hoverRestore=false 时不再添加 .svi-fx-hover (CSS 规则同样门控),
    // mouseout 恒定移除, 杜绝悬停/特效状态卡死
    bindHover() {
      if (this.hoverBound) return;
      this.hoverBound = true;
      document.addEventListener('mouseover', (e) => {
        try {
          if (state.hoverRestore !== true) return;
          const t = e.target && e.target.closest ? e.target.closest('img[data-svi-fx]') : null;
          if (t) t.classList.add('svi-fx-hover');
        } catch (err) { /* ignore */ }
      }, true);
      document.addEventListener('mouseout', (e) => {
        try {
          const t = e.target && e.target.closest ? e.target.closest('img[data-svi-fx]') : null;
          if (t) t.classList.remove('svi-fx-hover');
        } catch (err) { /* ignore */ }
      }, true);
    }

    // Alt+Shift+拖拽 区域选取 (rect 模式): 相对区域持久化至 manualOverrides
    bindRectCapture() {
      if (this.rectBound) return;
      this.rectBound = true;
      let dragging = null;
      let selDiv = null;

      const cleanup = () => {
        if (selDiv && selDiv.parentNode) selDiv.parentNode.removeChild(selDiv);
        selDiv = null;
        dragging = null;
      };

      document.addEventListener('mousedown', (e) => {
        try {
          if (!e.altKey || !e.shiftKey || e.button !== 0) return;
          if (this.effectiveMode(e.target) !== 'rect') return;
          const img = e.target.closest ? e.target.closest('img, image, input[type="image" i]') : null;
          if (!img) return;
          e.preventDefault();
          e.stopPropagation();
          const rect = img.getBoundingClientRect();
          dragging = { img, rect, startX: e.clientX, startY: e.clientY };
          selDiv = document.createElement('div');
          selDiv.className = 'svi-rect-select';
          document.body.appendChild(selDiv);
          selDiv.style.left = e.clientX + 'px';
          selDiv.style.top = e.clientY + 'px';
          selDiv.style.width = '0px';
          selDiv.style.height = '0px';
        } catch (err) {
          cleanup();
        }
      }, true);

      document.addEventListener('mousemove', (e) => {
        if (!dragging || !selDiv) return;
        try {
          const x = Math.min(dragging.startX, e.clientX);
          const y = Math.min(dragging.startY, e.clientY);
          const w = Math.abs(e.clientX - dragging.startX);
          const h = Math.abs(e.clientY - dragging.startY);
          selDiv.style.left = x + 'px';
          selDiv.style.top = y + 'px';
          selDiv.style.width = w + 'px';
          selDiv.style.height = h + 'px';
        } catch (err) { /* ignore */ }
      }, true);

      document.addEventListener('mouseup', (e) => {
        if (!dragging || !selDiv) return;
        try {
          e.preventDefault();
          const r = dragging.rect;
          const x0 = Math.max(r.left, Math.min(dragging.startX, e.clientX));
          const y0 = Math.max(r.top, Math.min(dragging.startY, e.clientY));
          const x1 = Math.min(r.right, Math.max(dragging.startX, e.clientX));
          const y1 = Math.min(r.bottom, Math.max(dragging.startY, e.clientY));
          const w = x1 - x0;
          const h = y1 - y0;
          if (r.width > 0 && r.height > 0 && w >= 8 && h >= 8) {
            const rel = {
              x: (x0 - r.left) / r.width,
              y: (y0 - r.top) / r.height,
              w: w / r.width,
              h: h / r.height,
            };
            const src = getMediaSrc(dragging.img);
            if (src) {
              addManualOverride(state.manualOverrides, manualOverrideKey(profileKey(), src), { rect: rel }, 400);
              savePrefs();
              this.clearFor(dragging.img);
              dragging.img.removeAttribute('data-svi-checked-src');
              showToast('已记录区域反色 (Alt+Shift+拖拽)');
            }
          }
        } catch (err) { /* ignore */ }
        cleanup();
      }, true);
    }

    // pagehide 撤销全部 blob URL + 延迟撤销队列
    bindPageHide() {
      if (this.pageHideBound) return;
      this.pageHideBound = true;
      const sweep = () => {
        for (const entry of this.lru.values()) {
          if (entry && entry.blobUrl) {
            try { URL.revokeObjectURL(entry.blobUrl); } catch (e) { /* ignore */ }
          }
        }
        this.lru.clear();
        for (const url of this.pendingRevoke.splice(0)) {
          try { URL.revokeObjectURL(url); } catch (e) { /* ignore */ }
        }
      };
      window.addEventListener('pagehide', sweep, { once: false });
    }
  }

