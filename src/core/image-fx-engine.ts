import { PRESETS, runtime } from './config-constants.ts';
import { savePrefs, state } from './state-prefs.ts';
import { addManualOverride, getMediaSrc, hash32, manualOverrideKey, manualStateFor, pendingMask, profileKey, showToast } from './utils-actions.ts';
import { getSiteProfile, mountStyleNode } from './site-rules.ts';
import { decodeToCanvas } from './image-pixels.ts';
import { regionRenderUnmount } from './media-coverage-region.ts';
import { filterPortraitBorderLightMask, resolveInvertStrengthProfile, transformPixel } from './fx-math.ts';
import { StatsManager } from './stats-manager.ts';

  // ==========================================
  // 16. 图片特效引擎 (ImageFxEngine - R1 部分反色/指定色反色/特效)
  //     投递: content:url(blob) 替换渲染 (不改 src, 不破坏懒加载);
  //     悬停还原 (:hover + JS 类双通道), Alt+点击 kill switch, Alt+Shift+拖拽区域选取;
  //     队列 ≤2 并发 FIFO, 缓存 LRU 200 (evict 撤销 blob URL), 解码上限 4096px
  // ==========================================
  export class ImageFxEngine {
    [key: string]: any;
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
      this._blobCspBlocked = false;
      this._gpuFallbackMap = new Map();
      this.bindCspGuard();
      this._gpuCanvas = null;
      this._gpuGl = null;
      this._gpuProg = null;
      this._gpuFxProg = null;
      this._gpuBuf = null;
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
      const sp = resolveInvertStrengthProfile(state.invertStrength);
      const params: Record<string, any> = {
        lumCutoff: p.lumCutoff != null ? p.lumCutoff : sp.lumCutoff,
        satCutoff: p.satCutoff != null ? p.satCutoff : sp.satCutoff,
        keyColor: p.keyColor || '#ffffff',
        keyTol: p.keyTol != null ? p.keyTol : 60,
        brightness: state.presetId === 'custom' ? state.brightness : 1.0,
        contrast: state.presetId === 'custom' ? state.contrast : 1.0,
        saturate: state.presetId === 'custom' ? state.saturate : 1.0,
        portraitProtect: state.portraitProtect !== false,
        invertStrength: sp.id,
        protectDim: sp.protectDim,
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
        p.rect ? [p.rect.x, p.rect.y, p.rect.w, p.rect.h].join(',') : '', p.brightness, p.contrast, p.saturate, p.portraitProtect ? 1 : 0, p.invertStrength || 'standard'].join('|');
    }

    enqueue(el, src, wantInvert) {
      const mode = this.effectiveMode(el);
      const params = this.fxParams(el);
      if (mode === 'rect' && !params.rect) {
        // 区域反色但未框选区域 → 还原原图, 无操作
        this.clearFor(el);
        return false;
      }
      const key = this.cacheKey(src, mode, params);
      const cached = this.lru.get(key);
      if (cached && cached.blobUrl) {
        cached.usedAt = Date.now();
        this.applyTo(el, cached.fxId, cached.blobUrl, key);
        return 'cached';
      }
      if (this.queuedKeys.has(key)) {
        // 同 key 已排队: 挂到任务, 完成后统一回填
        for (const job of this.queue) {
          if (job.key === key) job.targets.push(el);
        }
        return 'queued';
      }
      this.queue.push({ key, el, src, mode, params, wantInvert, targets: [el] });
      this.queuedKeys.add(key);
      this.pump();
      return 'queued';
    }

    pump() {
      while (this.inflight < this.maxInflight && this.queue.length) {
        const job = this.queue.shift();
        this.queuedKeys.delete(job.key);
        this.inflight++;
        runtime.fxTransformsInFlight = this.inflight;
        this.process(job).catch(() => { /* ignore */ }).finally(() => {
          if (job && Array.isArray(job.targets)) {
            for (const el of job.targets) {
              try { pendingMask.settle(el, 'fx-done'); } catch (e) { /* ignore */ }
            }
          }
          this.inflight--;
          runtime.fxTransformsInFlight = this.inflight;
          this.pump();
        });
      }
    }


    // ---- 硬件 GPU 像素级边缘贴合抠图与特效管线 (WebGL2 优先, 回退 WebGL1) ----
    // 复用单张离屏 WebGL 画布 (零上下文泄漏)，直传图片纹理免 2D 中转，
    // 3×3 预羽化引导图 + 多尺度 8 邻域交叉双边吸附 + 边缘去白边抗犬牙，
    // 同步加速 luma/key/grayscale/sepia/brightness/custom 全套特效。
    bindCspGuard() {
      if (this._cspBound || typeof document === 'undefined' || typeof document.addEventListener !== 'function') return;
      this._cspBound = true;
      try {
        document.addEventListener('securitypolicyviolation', (e: any) => {
          const blocked = String((e && e.blockedURI) || '').toLowerCase();
          const dir = String((e && (e.effectiveDirective || e.violatedDirective)) || '').toLowerCase();
          if ((blocked === 'blob' || blocked.indexOf('blob:') === 0) && (!dir || dir.indexOf('img-src') === 0 || dir.indexOf('default-src') === 0)) {
            this._blobCspBlocked = true;
            if (this._gpuFallbackMap && this._gpuFallbackMap.size) {
              for (const [el, cb] of Array.from(this._gpuFallbackMap.entries()) as any[]) {
                try { this.clearFor(el); } catch (err) { /* ignore */ }
                try { if (typeof cb === 'function' && el && el.isConnected) cb(); } catch (err) { /* ignore */ }
              }
              this._gpuFallbackMap.clear();
            }
          }
        });
      } catch (e) { /* ignore */ }
    }

    gpuMatteAvailable() {
      if (this._blobCspBlocked) return false;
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
          try { const ext = (gl as any).getExtension('WEBGL_lose_context'); if (ext) ext.loseContext(); } catch (e) { /* ignore */ }
          this._gpuSupported = false;
          return false;
        }
        c.addEventListener('webglcontextlost', (e) => {
          try { e.preventDefault(); } catch (err) { /* ignore */ }
          this._gpuGl = null;
          this._gpuProg = null;
          this._gpuFxProg = null;
          this._gpuSupported = false;
        });
        this._gpuCanvas = c;
        this._gpuGl = gl;
        this._gpuProg = prog;
        this._gpuFxProg = this._buildGpuFxProgram(gl);
        this._gpuSupported = true;
        return true;
      } catch (e) {
        this._gpuSupported = false;
        return false;
      }
    }

    _compileShader(gl, type, source) {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, source);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        gl.deleteShader(sh);
        return null;
      }
      return sh;
    }

    _buildGpuMatteProgram(gl) {
      const GUIDE_RES = 192;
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
      const FSH_PROB = `
        precision mediump float;
        varying vec2 v_uv;
        uniform sampler2D u_tex;
        uniform float u_lumCutoff;
        uniform float u_satCutoff;
        uniform float u_portraitProtect;
        uniform float u_scrimScale;
        float portraitSkinProb(vec3 c) {
          float r = c.r * 255.0;
          float g = c.g * 255.0;
          float b = c.b * 255.0;
          if (r <= g || r <= b) return 0.0;
          float cb = 128.0 - 0.168736 * r - 0.331264 * g + 0.5 * b;
          float cr = 128.0 + 0.5 * r - 0.418688 * g - 0.081312 * b;
          float realCb = smoothstep(74.0, 81.0, cb) * (1.0 - smoothstep(124.0, 130.0, cb));
          float realCr = smoothstep(131.0, 136.0, cr) * (1.0 - smoothstep(171.0, 178.0, cr));
          float realRg = smoothstep(8.0, 15.0, r - g) * smoothstep(88.0, 102.0, r) * smoothstep(34.0, 46.0, g) * smoothstep(16.0, 26.0, b);
          float pReal = realCb * realCr * realRg;
          float mn = min(g, b);
          float sat = r <= 0.001 ? 0.0 : (r - mn) / r;
          float animeCb = smoothstep(89.0, 95.0, cb) * (1.0 - smoothstep(127.0, 133.0, cb));
          float animeCr = smoothstep(130.5, 134.5, cr) * (1.0 - smoothstep(158.0, 165.0, cr));
          float animeLum = smoothstep(188.0, 202.0, r) * smoothstep(144.0, 156.0, g) * smoothstep(118.0, 130.0, b);
          float animeWarm = max(
            smoothstep(14.0, 19.0, r - b) * smoothstep(9.5, 13.0, r - g),
            smoothstep(10.0, 14.0, r - g) * smoothstep(12.0, 16.0, r - b) * (1.0 - smoothstep(18.0, 26.0, abs(g - b)))
          );
          float animeSat = smoothstep(0.095, 0.115, sat) * (1.0 - smoothstep(0.42, 0.52, sat));
          float pAnime = animeCb * animeCr * animeLum * animeWarm * animeSat;
          return clamp(max(pReal, pAnime), 0.0, 1.0);
        }
        void main() {
          vec4 px = texture2D(u_tex, vec2(v_uv.x, 1.0 - v_uv.y));
          if (px.a < 0.05) {
            gl_FragColor = vec4(0.0, 0.0, 0.0, 0.0);
            return;
          }
          vec3 c = px.rgb;
          float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
          float mx = max(c.r, max(c.g, c.b));
          float mn = min(c.r, min(c.g, c.b));
          float sat = mx <= 0.0001 ? 0.0 : (mx - mn) / mx;
          float p = 0.0;
          float skinP = u_portraitProtect > 0.5 ? portraitSkinProb(c) : 0.0;
          if (u_scrimScale > 0.05) {
            float modalThresh = min(0.92, u_scrimScale + 0.14);
            float wLm = smoothstep(modalThresh - 0.05, modalThresh + 0.04, lum);
            float wSm = 1.0 - smoothstep(0.18, 0.34, sat);
            p = wLm * wSm;
          } else {
            float lc = u_lumCutoff / 255.0;
            float wL = smoothstep(lc - 0.10, lc + 0.04, lum);
            float wS = 1.0 - smoothstep(max(0.05, u_satCutoff - 0.14), min(0.45, u_satCutoff + 0.05), sat);
            p = wL * wS;
            if (u_portraitProtect > 0.5) p *= (1.0 - skinP);
          }
          // 中性暗笔画/细线候选 (低饱和暗/中灰像素，天然排除高饱和红龙虾等实体)
          float darkInk = (1.0 - smoothstep(0.18, 0.42, sat)) * (1.0 - smoothstep(0.45, 0.74, lum));
          gl_FragColor = vec4(p, p, darkInk, skinP);
        }`;
      const FSH_BLUR_1D = `
        precision mediump float;
        varying vec2 v_uv;
        uniform sampler2D u_src;
        uniform vec2 u_dir;
        uniform float u_finalize;
        uniform float u_closeRadius;
        void main() {
          vec4 c0 = texture2D(u_src, v_uv);
          float r1 = max(1.0, u_closeRadius * 0.5);
          float r2 = max(1.5, u_closeRadius);
          vec4 p1 = texture2D(u_src, clamp(v_uv + u_dir * r1, 0.0, 1.0));
          vec4 m1 = texture2D(u_src, clamp(v_uv - u_dir * r1, 0.0, 1.0));
          vec4 p2 = texture2D(u_src, clamp(v_uv + u_dir * r2, 0.0, 1.0));
          vec4 m2 = texture2D(u_src, clamp(v_uv - u_dir * r2, 0.0, 1.0));
          // 1D 形态学膨胀 (Closing 第一步): 跨过粗标题/正文笔画与封闭孔洞桥接浅色底面
          float dil = max(c0.r, max(max(p1.r, m1.r), max(p2.r, m2.r)));
          // 平滑邻域均值用于常规支撑域
          float acc = c0.g * 0.24 + (p1.g + m1.g) * 0.22 + (p2.g + m2.g) * 0.16;
          float ink = max(c0.b, max(p1.b, m1.b));
          if (u_finalize > 0.5) {
            float region = smoothstep(0.32, 0.66, acc);
            gl_FragColor = vec4(region, dil, ink, c0.a);
          } else {
            gl_FragColor = vec4(dil, acc, ink, c0.a);
          }
        }`;
      const FSH_MORPH = `
        precision mediump float;
        varying vec2 v_uv;
        uniform sampler2D u_src;
        uniform vec2 u_step;
        uniform float u_closeRadius;
        void main() {
          vec4 c0 = texture2D(u_src, v_uv);
          float center = c0.r;
          float dilCenter = c0.g;
          float sup = center;
          float core = center;
          float closedBase = dilCenter;
          vec2 d1 = u_step * 1.6;
          vec2 d2 = u_step * 1.1;
          vec2 dc = u_step * max(1.2, u_closeRadius * 0.92);

          sup = max(sup, texture2D(u_src, clamp(v_uv + vec2( d1.x,  0.0), 0.0, 1.0)).r);
          sup = max(sup, texture2D(u_src, clamp(v_uv + vec2(-d1.x,  0.0), 0.0, 1.0)).r);
          sup = max(sup, texture2D(u_src, clamp(v_uv + vec2( 0.0,  d1.y), 0.0, 1.0)).r);
          sup = max(sup, texture2D(u_src, clamp(v_uv + vec2( 0.0, -d1.y), 0.0, 1.0)).r);
          sup = max(sup, texture2D(u_src, clamp(v_uv + vec2( d1.x,  d1.y), 0.0, 1.0)).r);
          sup = max(sup, texture2D(u_src, clamp(v_uv + vec2(-d1.x,  d1.y), 0.0, 1.0)).r);
          sup = max(sup, texture2D(u_src, clamp(v_uv + vec2( d1.x, -d1.y), 0.0, 1.0)).r);
          sup = max(sup, texture2D(u_src, clamp(v_uv + vec2(-d1.x, -d1.y), 0.0, 1.0)).r);

          core = min(core, texture2D(u_src, clamp(v_uv + vec2( d2.x,  0.0), 0.0, 1.0)).r);
          core = min(core, texture2D(u_src, clamp(v_uv + vec2(-d2.x,  0.0), 0.0, 1.0)).r);
          core = min(core, texture2D(u_src, clamp(v_uv + vec2( 0.0,  d2.y), 0.0, 1.0)).r);
          core = min(core, texture2D(u_src, clamp(v_uv + vec2( 0.0, -d2.y), 0.0, 1.0)).r);

          // 形态学腐蚀 (Closing 第二步): 将膨胀后的浅底收缩回真实外边界，内部粗字/孔洞保持实心 1.0，外部实体归 0.0
          closedBase = min(closedBase, texture2D(u_src, clamp(v_uv + vec2( dc.x,  0.0), 0.0, 1.0)).g);
          closedBase = min(closedBase, texture2D(u_src, clamp(v_uv + vec2(-dc.x,  0.0), 0.0, 1.0)).g);
          closedBase = min(closedBase, texture2D(u_src, clamp(v_uv + vec2( 0.0,  dc.y), 0.0, 1.0)).g);
          closedBase = min(closedBase, texture2D(u_src, clamp(v_uv + vec2( 0.0, -dc.y), 0.0, 1.0)).g);
          closedBase = min(closedBase, texture2D(u_src, clamp(v_uv + vec2( dc.x,  dc.y), 0.0, 1.0)).g);
          closedBase = min(closedBase, texture2D(u_src, clamp(v_uv + vec2(-dc.x,  dc.y), 0.0, 1.0)).g);
          closedBase = min(closedBase, texture2D(u_src, clamp(v_uv + vec2( dc.x, -dc.y), 0.0, 1.0)).g);
          closedBase = min(closedBase, texture2D(u_src, clamp(v_uv + vec2(-dc.x, -dc.y), 0.0, 1.0)).g);
          closedBase = smoothstep(0.32, 0.72, closedBase);

          gl_FragColor = vec4(sup, closedBase, core, c0.a);
        }`;
      const FSH = `
        precision highp float;
        varying vec2 v_uv;
        uniform sampler2D u_image;
        uniform sampler2D u_guide;
        uniform vec2 u_texel;
        uniform float u_guideFlipY;
        uniform float u_lumCutoff;
        uniform float u_satCutoff;
        uniform float u_brightness;
        uniform float u_contrast;
        uniform float u_saturate;
        uniform float u_portraitProtect;
        uniform float u_portraitMaskActive;
        uniform float u_protectDim;
        uniform float u_cornerRefine;
        uniform float u_scrimScale;
        uniform float u_scrimHasModal;

        float portraitSkinProb(vec3 c) {
          float r = c.r * 255.0;
          float g = c.g * 255.0;
          float b = c.b * 255.0;
          if (r <= g || r <= b) return 0.0;
          float cb = 128.0 - 0.168736 * r - 0.331264 * g + 0.5 * b;
          float cr = 128.0 + 0.5 * r - 0.418688 * g - 0.081312 * b;
          float realCb = smoothstep(74.0, 81.0, cb) * (1.0 - smoothstep(124.0, 130.0, cb));
          float realCr = smoothstep(131.0, 136.0, cr) * (1.0 - smoothstep(171.0, 178.0, cr));
          float realRg = smoothstep(8.0, 15.0, r - g) * smoothstep(88.0, 102.0, r) * smoothstep(34.0, 46.0, g) * smoothstep(16.0, 26.0, b);
          float pReal = realCb * realCr * realRg;
          float mn = min(g, b);
          float sat = r <= 0.001 ? 0.0 : (r - mn) / r;
          float animeCb = smoothstep(89.0, 95.0, cb) * (1.0 - smoothstep(127.0, 133.0, cb));
          float animeCr = smoothstep(130.5, 134.5, cr) * (1.0 - smoothstep(158.0, 165.0, cr));
          float animeLum = smoothstep(188.0, 202.0, r) * smoothstep(144.0, 156.0, g) * smoothstep(118.0, 130.0, b);
          float animeWarm = max(
            smoothstep(14.0, 19.0, r - b) * smoothstep(9.5, 13.0, r - g),
            smoothstep(10.0, 14.0, r - g) * smoothstep(12.0, 16.0, r - b) * (1.0 - smoothstep(18.0, 26.0, abs(g - b)))
          );
          float animeSat = smoothstep(0.095, 0.115, sat) * (1.0 - smoothstep(0.42, 0.52, sat));
          float pAnime = animeCb * animeCr * animeLum * animeWarm * animeSat;
          return clamp(max(pReal, pAnime), 0.0, 1.0);
        }

        float pixelLightProb(vec3 c, float lumCut, float satCut) {
          float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
          float mx = max(c.r, max(c.g, c.b));
          float mn = min(c.r, min(c.g, c.b));
          float sat = mx <= 0.0001 ? 0.0 : (mx - mn) / mx;
          float wL = smoothstep(lumCut - 0.10, lumCut + 0.04, lum);
          float wS = 1.0 - smoothstep(max(0.05, satCut - 0.14), min(0.45, satCut + 0.05), sat);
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
          vec2 gUv = u_guideFlipY > 0.5 ? vec2(v_uv.x, 1.0 - v_uv.y) : v_uv;
          vec4 sc = texture2D(u_guide, gUv);
          float support = sc.r;
          float closedBase = sc.g;
          float core = sc.b;
          float bgAllow = u_portraitMaskActive > 0.5 ? sc.a : 1.0;

          float mx = max(c.r, max(c.g, c.b));
          float mn = min(c.r, min(c.g, c.b));
          float sat = mx <= 0.0001 ? 0.0 : (mx - mn) / mx;

          // 0) 半透明暗色遮罩白底 + 亮白弹窗真深色分支 (去遮罩还原白底 -> 分层深色映射 -> 重加暗罩)
          if (u_scrimScale > 0.05) {
            mat3 hrS = mat3(-0.574, 0.426, 0.426, 1.430, 0.430, 1.430, 0.144, 0.144, -0.856);
            float lumRaw = dot(c, vec3(0.2126, 0.7152, 0.0722));
            float modalThresh = min(0.92, u_scrimScale + 0.14);
            float pModalSelf = smoothstep(modalThresh - 0.05, modalThresh + 0.04, lumRaw)
                             * (1.0 - smoothstep(0.18, 0.34, sat));
            float modalMask = u_scrimHasModal > 0.5
              ? clamp(max(smoothstep(0.28, 0.72, closedBase), pModalSelf * smoothstep(0.15, 0.55, support)), 0.0, 1.0)
              : 0.0;

            vec3 origBg = clamp(c / max(u_scrimScale, 0.30), 0.0, 1.0);
            float bgChroma = max(origBg.r, max(origBg.g, origBg.b)) - min(origBg.r, min(origBg.g, origBg.b));
            float bgLum = dot(origBg, vec3(0.2126, 0.7152, 0.0722));
            origBg = mix(vec3(bgLum), origBg, smoothstep(0.035, 0.10, bgChroma));
            vec3 bgInv = clamp(hrS * (vec3(1.0) - origBg), 0.0, 1.0);
            bgInv = bgInv * 0.80 + vec3(0.075, 0.082, 0.098);
            bgInv = clamp((bgInv * u_brightness - 0.5) * u_contrast + 0.5, 0.0, 1.0);
            float bgInvL = dot(bgInv, vec3(0.299, 0.587, 0.114));
            bgInv = clamp(mix(vec3(bgInvL), bgInv, u_saturate), 0.0, 1.0);
            vec3 bgDark = bgInv * (u_scrimHasModal > 0.5 ? 0.54 : 0.96);

            float mChroma = mx - mn;
            vec3 mClean = mix(vec3(lumRaw), c, smoothstep(0.035, 0.10, mChroma));
            vec3 mInv = clamp(hrS * (vec3(1.0) - mClean), 0.0, 1.0);
            mInv = mInv * 0.80 + vec3(0.125, 0.135, 0.158);
            mInv = clamp((mInv * u_brightness - 0.5) * u_contrast + 0.5, 0.0, 1.0);
            float mInvL = dot(mInv, vec3(0.299, 0.587, 0.114));
            vec3 modalDark = clamp(mix(vec3(mInvL), mInv, u_saturate), 0.0, 1.0);

            vec3 outScrim = mix(bgDark, modalDark, modalMask);
            float rim = u_scrimHasModal > 0.5 ? (4.0 * modalMask * (1.0 - modalMask)) : 0.0;
            outScrim = clamp(outScrim + vec3(0.065) * rim, 0.0, 1.0);
            gl_FragColor = vec4(outScrim, px.a);
            return;
          }

          // 1) 底面层浅色背景: 边缘引导贴合，cornerRefine 越高越吃进细碎缝隙与边角
          float supLo = max(0.06, 0.16 - 0.08 * u_cornerRefine);
          float supHi = max(0.28, 0.56 - 0.16 * u_cornerRefine);
          float matteLight = pSelf * smoothstep(supLo, supHi, max(support, closedBase)) * bgAllow;

          // 2) 笔画与抗锯齿无损层: 由形态学闭运算底面层 closedBase 统一驱动，
          //    粗标题/正文笔画、亚像素抗锯齿边缘、汉字封闭孔洞随底面整体线性反色，零白边零空心字
          float neutralInk = 1.0 - smoothstep(0.18, 0.38, sat);
          float textOnPaper = smoothstep(0.28, 0.68, closedBase) * neutralInk;

          // 边缘处细小笔画/线条补充守卫 (仅在 support 域内检查对向纸白)
          if (textOnPaper < 0.85 && max(core, support) > 0.18 && pSelf < 0.92 && sat < 0.36) {
            vec2 t2 = u_texel * 2.2;
            vec2 t5 = u_texel * 5.0;
            float pL = max(pixelLightProb(texture2D(u_image, clamp(v_uv + vec2(-t2.x, 0.0), 0.0, 1.0)).rgb, lumCut, satCut),
                           pixelLightProb(texture2D(u_image, clamp(v_uv + vec2(-t5.x, 0.0), 0.0, 1.0)).rgb, lumCut, satCut));
            float pR = max(pixelLightProb(texture2D(u_image, clamp(v_uv + vec2( t2.x, 0.0), 0.0, 1.0)).rgb, lumCut, satCut),
                           pixelLightProb(texture2D(u_image, clamp(v_uv + vec2( t5.x, 0.0), 0.0, 1.0)).rgb, lumCut, satCut));
            float pU = max(pixelLightProb(texture2D(u_image, clamp(v_uv + vec2(0.0, -t2.y), 0.0, 1.0)).rgb, lumCut, satCut),
                           pixelLightProb(texture2D(u_image, clamp(v_uv + vec2(0.0, -t5.y), 0.0, 1.0)).rgb, lumCut, satCut));
            float pD = max(pixelLightProb(texture2D(u_image, clamp(v_uv + vec2(0.0,  t2.y), 0.0, 1.0)).rgb, lumCut, satCut),
                           pixelLightProb(texture2D(u_image, clamp(v_uv + vec2(0.0,  t5.y), 0.0, 1.0)).rgb, lumCut, satCut));
            float enclosed = max(min(pL, pR), min(pU, pD));
            float avgP = (pL + pR + pU + pD) * 0.25;
            float edgeStroke = smoothstep(0.22, 0.65, max(core, support * (0.65 + 0.35 * u_cornerRefine)))
                             * smoothstep(0.24, 0.60, max(enclosed, avgP * 0.85))
                             * neutralInk;
            textOnPaper = max(textOnPaper, edgeStroke);
          }

          if (u_portraitMaskActive > 0.5) {
            textOnPaper *= mix(1.0, bgAllow, smoothstep(0.08, 0.35, pSelf));
          }
          float skinKeep = u_portraitProtect > 0.5 ? (1.0 - portraitSkinProb(c)) : 1.0;
          float matte = clamp(max(matteLight, textOnPaper) * skinKeep, 0.0, 1.0);

          vec3 inv = vec3(1.0) - c;
          mat3 hr = mat3(-0.574, 0.426, 0.426, 1.430, 0.430, 1.430, 0.144, 0.144, -0.856);
          vec3 invCol = clamp(hr * inv, 0.0, 1.0);
          invCol = invCol * u_brightness;
          invCol = (invCol - 0.5) * u_contrast + 0.5;
          float invLum = dot(invCol, vec3(0.299, 0.587, 0.114));
          invCol = mix(vec3(invLum), invCol, u_saturate);
          invCol = clamp(invCol, 0.0, 1.0);

          // 3) 实体/场景保护层高亮软压暗 (Highlight Roll-off): 保住原色相，压柔亮沙滩/浅色实物防刺眼
          float lumC = dot(c, vec3(0.2126, 0.7152, 0.0722));
          float dimScale = 1.0 - clamp(u_protectDim, 0.0, 0.6) * smoothstep(0.55, 0.96, lumC);
          vec3 dimCol = c * dimScale;

          vec3 outc = mix(dimCol, invCol, matte);
          gl_FragColor = vec4(clamp(outc, 0.0, 1.0), px.a);
        }`;
      const linkProg = (vsrc, fsrc) => {
        const vs = this._compileShader(gl, gl.VERTEX_SHADER, vsrc);
        const fs = this._compileShader(gl, gl.FRAGMENT_SHADER, fsrc);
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
        const prog = linkProg(VSH, FSH);
        if (!prog) return null;
        const buf = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
        this._gpuBuf = buf;
        const aPos = gl.getAttribLocation(prog, 'a_pos');
        gl.enableVertexAttribArray(aPos);
        gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
        this._gpuTexImg = makeTex(0, 0);
        this._gpuTexGuide = makeTex(0, 0);
        gl.useProgram(prog);
        const uni = {};
        for (const name of ['u_image', 'u_guide', 'u_texel', 'u_guideFlipY', 'u_lumCutoff', 'u_satCutoff', 'u_brightness', 'u_contrast', 'u_saturate', 'u_portraitProtect', 'u_portraitMaskActive', 'u_protectDim', 'u_cornerRefine', 'u_scrimScale', 'u_scrimHasModal']) {
          uni[name] = gl.getUniformLocation(prog, name);
        }
        let probProg = null;
        let blurProg = null;
        let morphProg = null;
        let aPosProb = -1;
        let aPosBlur = -1;
        let aPosMorph = -1;
        let probUni = null;
        let blurUni = null;
        let morphUni = null;
        let texProb = null;
        let texBlurH = null;
        let texGuideFbo = null;
        let fboProb = null;
        let fboBlurH = null;
        let fboGuide = null;
        try {
          probProg = linkProg(VSH_FBO, FSH_PROB);
          blurProg = linkProg(VSH_FBO, FSH_BLUR_1D);
          morphProg = linkProg(VSH_FBO, FSH_MORPH);
          if (probProg && blurProg && morphProg) {
            aPosProb = gl.getAttribLocation(probProg, 'a_pos');
            aPosBlur = gl.getAttribLocation(blurProg, 'a_pos');
            aPosMorph = gl.getAttribLocation(morphProg, 'a_pos');
            texProb = makeTex(GUIDE_RES, GUIDE_RES);
            texBlurH = makeTex(GUIDE_RES, GUIDE_RES);
            texGuideFbo = makeTex(GUIDE_RES, GUIDE_RES);
            fboProb = makeFbo(texProb);
            fboBlurH = makeFbo(texBlurH);
            fboGuide = makeFbo(texGuideFbo);
            probUni = {
              u_tex: gl.getUniformLocation(probProg, 'u_tex'),
              u_lumCutoff: gl.getUniformLocation(probProg, 'u_lumCutoff'),
              u_satCutoff: gl.getUniformLocation(probProg, 'u_satCutoff'),
              u_portraitProtect: gl.getUniformLocation(probProg, 'u_portraitProtect'),
              u_scrimScale: gl.getUniformLocation(probProg, 'u_scrimScale'),
            };
            blurUni = {
              u_src: gl.getUniformLocation(blurProg, 'u_src'),
              u_dir: gl.getUniformLocation(blurProg, 'u_dir'),
              u_finalize: gl.getUniformLocation(blurProg, 'u_finalize'),
              u_closeRadius: gl.getUniformLocation(blurProg, 'u_closeRadius'),
            };
            morphUni = {
              u_src: gl.getUniformLocation(morphProg, 'u_src'),
              u_step: gl.getUniformLocation(morphProg, 'u_step'),
              u_closeRadius: gl.getUniformLocation(morphProg, 'u_closeRadius'),
            };
          }
        } catch (e2) { probProg = null; blurProg = null; morphProg = null; }
        return {
          prog, uni, aPos, guideRes: GUIDE_RES,
          probProg, blurProg, morphProg, aPosProb, aPosBlur, aPosMorph, probUni, blurUni, morphUni,
          texProb, texBlurH, texGuideFbo, fboProb, fboBlurH, fboGuide,
        };
      } catch (e) {
        return null;
      }
    }

    // 通用特效 GPU 着色器 (luma / key / grayscale / sepia / brightness / custom)，免 CPU 逐像素循环
    _buildGpuFxProgram(gl) {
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
        uniform float u_mode;
        uniform float u_lumCutoff;
        uniform float u_satCutoff;
        uniform vec3 u_key;
        uniform float u_tol2;
        uniform float u_brightness;
        uniform float u_contrast;
        uniform float u_saturate;
        uniform float u_portraitProtect;
        uniform float u_protectDim;
        float portraitSkinProb(vec3 c) {
          float r = c.r * 255.0;
          float g = c.g * 255.0;
          float b = c.b * 255.0;
          if (r <= g || r <= b) return 0.0;
          float cb = 128.0 - 0.168736 * r - 0.331264 * g + 0.5 * b;
          float cr = 128.0 + 0.5 * r - 0.418688 * g - 0.081312 * b;
          float realCb = smoothstep(74.0, 81.0, cb) * (1.0 - smoothstep(124.0, 130.0, cb));
          float realCr = smoothstep(131.0, 136.0, cr) * (1.0 - smoothstep(171.0, 178.0, cr));
          float realRg = smoothstep(8.0, 15.0, r - g) * smoothstep(88.0, 102.0, r) * smoothstep(34.0, 46.0, g) * smoothstep(16.0, 26.0, b);
          float pReal = realCb * realCr * realRg;
          float mn = min(g, b);
          float sat = r <= 0.001 ? 0.0 : (r - mn) / r;
          float animeCb = smoothstep(89.0, 95.0, cb) * (1.0 - smoothstep(127.0, 133.0, cb));
          float animeCr = smoothstep(130.5, 134.5, cr) * (1.0 - smoothstep(158.0, 165.0, cr));
          float animeLum = smoothstep(188.0, 202.0, r) * smoothstep(144.0, 156.0, g) * smoothstep(118.0, 130.0, b);
          float animeWarm = max(
            smoothstep(14.0, 19.0, r - b) * smoothstep(9.5, 13.0, r - g),
            smoothstep(10.0, 14.0, r - g) * smoothstep(12.0, 16.0, r - b) * (1.0 - smoothstep(18.0, 26.0, abs(g - b)))
          );
          float animeSat = smoothstep(0.095, 0.115, sat) * (1.0 - smoothstep(0.42, 0.52, sat));
          float pAnime = animeCb * animeCr * animeLum * animeWarm * animeSat;
          return clamp(max(pReal, pAnime), 0.0, 1.0);
        }
        void main() {
          vec4 px = texture2D(u_image, v_uv);
          if (px.a < 0.03) { gl_FragColor = px; return; }
          vec3 c = px.rgb;
          float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
          vec3 inv = vec3(1.0) - c;
          mat3 hr = mat3(-0.574, 0.426, 0.426, 1.430, 0.430, 1.430, 0.144, 0.144, -0.856);
          vec3 invCol = clamp(hr * inv, 0.0, 1.0);
          vec3 outc = c;
          if (u_mode < 1.5) {
            // 1 = luma 抗锯齿平滑亮度反色
            float mx = max(c.r, max(c.g, c.b));
            float mn = min(c.r, min(c.g, c.b));
            float sat = mx <= 0.0001 ? 0.0 : (mx - mn) / mx;
            float lc = u_lumCutoff / 255.0;
            float wL = smoothstep(lc - 0.10, lc + 0.06, lum);
            float wS = 1.0 - smoothstep(max(0.06, u_satCutoff - 0.12), min(0.55, u_satCutoff + 0.06), sat);
            float skinKeep = u_portraitProtect > 0.5 ? (1.0 - portraitSkinProb(c)) : 1.0;
            float dimScale = 1.0 - clamp(u_protectDim, 0.0, 0.6) * smoothstep(0.55, 0.96, lum);
            outc = mix(c * dimScale, invCol, wL * wS * skinKeep);
          } else if (u_mode < 2.5) {
            // 2 = key 平滑键色反色
            vec3 dpx = c * 255.0 - u_key * 255.0;
            float d2 = dot(dpx, dpx);
            float m = 1.0 - smoothstep(u_tol2 * 0.65, u_tol2 * 1.15, d2);
            outc = mix(c, invCol, m);
          } else if (u_mode < 3.5) {
            // 3 = grayscale
            outc = vec3(dot(c, vec3(0.299, 0.587, 0.114)));
          } else if (u_mode < 4.5) {
            // 4 = sepia
            outc = vec3(
              0.393 * c.r + 0.769 * c.g + 0.189 * c.b,
              0.349 * c.r + 0.686 * c.g + 0.168 * c.b,
              0.272 * c.r + 0.534 * c.g + 0.131 * c.b);
          } else if (u_mode < 5.5) {
            // 5 = brightness
            outc = c * u_brightness;
          } else {
            // 6 = custom
            outc = invCol * u_brightness;
            outc = (outc - 0.5) * u_contrast + 0.5;
            float ol = dot(outc, vec3(0.299, 0.587, 0.114));
            outc = mix(vec3(ol), outc, u_saturate);
          }
          gl_FragColor = vec4(clamp(outc, 0.0, 1.0), px.a);
        }`;
      try {
        const vs = this._compileShader(gl, gl.VERTEX_SHADER, VSH);
        const fs = this._compileShader(gl, gl.FRAGMENT_SHADER, FSH);
        if (!vs || !fs) return null;
        const prog = gl.createProgram();
        gl.attachShader(prog, vs);
        gl.attachShader(prog, fs);
        gl.linkProgram(prog);
        if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
        const aPos = gl.getAttribLocation(prog, 'a_pos');
        const uni = {};
        for (const name of ['u_image', 'u_mode', 'u_lumCutoff', 'u_satCutoff', 'u_key', 'u_tol2', 'u_brightness', 'u_contrast', 'u_saturate', 'u_portraitProtect', 'u_protectDim']) {
          uni[name] = gl.getUniformLocation(prog, name);
        }
        return { prog, uni, aPos };
      } catch (e) {
        return null;
      }
    }

    // 3×3 高斯权重预羽化引导网格，消除低分辨率掩码二值化阶梯
    _buildSoftGuidePixels(mask) {
      const gw = mask.gw || 16;
      const gh = mask.gh || gw;
      const rawL = (mask.rawLight && mask.rawLight.length === gw * gh) ? mask.rawLight : mask.data;
      const gPixels = new Uint8Array(gw * gh * 4);
      for (let y = 0; y < gh; y++) {
        const y0 = y > 0 ? y - 1 : 0;
        const y2 = y + 1 < gh ? y + 1 : gh - 1;
        for (let x = 0; x < gw; x++) {
          const x0 = x > 0 ? x - 1 : 0;
          const x2 = x + 1 < gw ? x + 1 : gw - 1;
          const c00 = y0 * gw + x0; const c01 = y0 * gw + x; const c02 = y0 * gw + x2;
          const c10 = y * gw + x0;  const c11 = y * gw + x;  const c12 = y * gw + x2;
          const c20 = y2 * gw + x0; const c21 = y2 * gw + x; const c22 = y2 * gw + x2;
          const rSum = (mask.data[c00] ? 1 : 0) + (mask.data[c01] ? 2 : 0) + (mask.data[c02] ? 1 : 0)
            + (mask.data[c10] ? 2 : 0) + (mask.data[c11] ? 4 : 0) + (mask.data[c12] ? 2 : 0)
            + (mask.data[c20] ? 1 : 0) + (mask.data[c21] ? 2 : 0) + (mask.data[c22] ? 1 : 0);
          const gSum = (rawL[c00] ? 1 : 0) + (rawL[c01] ? 2 : 0) + (rawL[c02] ? 1 : 0)
            + (rawL[c10] ? 2 : 0) + (rawL[c11] ? 4 : 0) + (rawL[c12] ? 2 : 0)
            + (rawL[c20] ? 1 : 0) + (rawL[c21] ? 2 : 0) + (rawL[c22] ? 1 : 0);
          const idx = c11 * 4;
          gPixels[idx] = Math.round((rSum / 16) * 255);
          gPixels[idx + 1] = Math.round((gSum / 16) * 255);
          gPixels[idx + 2] = 0;
          gPixels[idx + 3] = 255;
        }
      }
      return { gw, gh, gPixels };
    }

    // 优先使用 WebP 快速编码 (支持透明且比 PNG 快 4~6 倍)，不支持时回退 PNG
    _encodeCanvasBlob(canvas) {
      return new Promise((resolve) => {
        try {
          canvas.toBlob((blob) => {
            if (blob && blob.size > 0) { resolve(blob); return; }
            try { canvas.toBlob(resolve, 'image/png'); } catch (e2) { resolve(null); }
          }, 'image/webp', 0.94);
        } catch (e) {
          try { canvas.toBlob(resolve, 'image/png'); } catch (e2) { resolve(null); }
        }
      });
    }

    // 直传已解码 <img> 进 GPU 纹理 (零 2D 中转拷贝)，遇跨域污染或超限时回退 decodeToCanvas
    async _uploadSourceToGpu(gl, drawable, src, maxDim) {
      const cap = maxDim || 2560;
      const isImg = drawable && String(drawable.tagName || '').toLowerCase() === 'img';
      const nw = isImg ? (drawable.naturalWidth | 0) : 0;
      const nh = isImg ? (drawable.naturalHeight | 0) : 0;
      if (isImg && drawable.complete && nw > 0 && nh > 0 && nw <= cap && nh <= cap) {
        try {
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, this._gpuTexImg);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, drawable);
          return { w: nw, h: nh };
        } catch (e) {
          // tainted / SecurityError → 走 blob 解码链
        }
      }
      try {
        const decoded = await decodeToCanvas(drawable, src, cap);
        if (!decoded || !decoded.canvas) return null;
        const srcCanvas = decoded.canvas;
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, this._gpuTexImg);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, srcCanvas);
        return { w: srcCanvas.width, h: srcCanvas.height };
      } catch (e) {
        return null;
      }
    }

    _evictLruIfNeeded() {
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
    }

    gpuMatteCacheKey(src, mask, scrim?: any) {
      const b = state.presetId === 'custom' ? state.brightness : (PRESETS[state.presetId] ? PRESETS[state.presetId].brightness : 0.92);
      const c = state.presetId === 'custom' ? state.contrast : (PRESETS[state.presetId] ? PRESETS[state.presetId].contrast : 0.90);
      const s = state.presetId === 'custom' ? state.saturate : (PRESETS[state.presetId] ? PRESETS[state.presetId].saturate : 1.0);
      const lum = state.imgLumCutoff || 180;
      const scKey = (scrim && scrim.isScrim) ? ('scrim:' + Number(scrim.scrimScale || 0.6).toFixed(2) + ':' + (scrim.hasModal ? 1 : 0)) : '0';
      return ['gpu-matte', src, mask ? (mask.gw + 'x' + mask.gh + ':' + mask.coverage.toFixed(3)) : '', lum, b, c, s, state.portraitProtect !== false ? 1 : 0, state.invertStrength || 'standard', scKey].join('|');
    }

    enqueueGpuMatte(el, src, mask, onFallback, scrim?: any) {
      if (!el || !src || !mask || !this.gpuMatteAvailable()) {
        if (typeof onFallback === 'function') onFallback();
        return false;
      }
      const key = this.gpuMatteCacheKey(src, mask, scrim);
      const cached = this.lru.get(key);
      if (typeof onFallback === 'function' && this._gpuFallbackMap) this._gpuFallbackMap.set(el, onFallback);
      if (cached && cached.blobUrl) {
        cached.usedAt = Date.now();
        try { regionRenderUnmount(el, 'gpu-matte'); } catch (e) { /* ignore */ }
        this.applyTo(el, cached.fxId, cached.blobUrl, key);
        return 'cached';
      }
      if (this.queuedKeys.has(key)) {
        for (const job of this.queue) {
          if (job.key === key) {
            job.targets.push(el);
            if (typeof onFallback === 'function') job.fallbacks.push(onFallback);
          }
        }
        return 'queued';
      }
      this.queue.push({
        kind: 'gpu-matte',
        key,
        el,
        src,
        mask,
        scrim: scrim || null,
        targets: [el],
        fallbacks: typeof onFallback === 'function' ? [onFallback] : [],
      });
      this.queuedKeys.add(key);
      this.pump();
      return 'queued';
    }

    async processGpuMatte(job) {
      const { key, src, mask, scrim } = job;
      let fallbackDone = false;
      const runFallbacks = () => {
        if (fallbackDone) return;
        fallbackDone = true;
        for (let i = 0; i < (job.fallbacks || []).length; i++) {
          try { job.fallbacks[i](); } catch (e) { /* ignore */ }
        }
        for (const el of (job.targets || [])) {
          try { pendingMask.settle(el, 'gpu-fallback'); } catch (e) { /* ignore */ }
        }
      };
      const drawable = job.targets.find((el) => el && el.isConnected) || job.el;
      if (!drawable || !this._gpuGl || !this._gpuProg || !this._gpuCanvas) {
        runFallbacks();
        return;
      }
      const gl = this._gpuGl;
      if (!gl || (gl.isContextLost && gl.isContextLost())) {
        runFallbacks();
        return;
      }
      let uploaded = null;
      try {
        uploaded = await this._uploadSourceToGpu(gl, drawable, src, 2560);
      } catch (e) {
        uploaded = null;
      }
      if (!uploaded || !job.targets.some((el) => el && el.isConnected)) {
        runFallbacks();
        return;
      }
      const { w, h } = uploaded;
      try {
        if (this._gpuCanvas.width !== w || this._gpuCanvas.height !== h) {
          this._gpuCanvas.width = w;
          this._gpuCanvas.height = h;
        }
        const pr = this._gpuProg;
        const sp = resolveInvertStrengthProfile(state.invertStrength);
        const lumCut = state.invertStrength && state.invertStrength !== 'standard'
          ? sp.lumCutoff
          : (state.imgLumCutoff && state.imgLumCutoff !== 180 ? state.imgLumCutoff : sp.lumCutoff);
        const satCut = sp.satCutoff;
        const scrimScaleVal = (scrim && scrim.isScrim && typeof scrim.scrimScale === 'number') ? scrim.scrimScale : 0.0;
        const scrimHasModalVal = (scrim && scrim.isScrim && scrim.hasModal) ? 1.0 : 0.0;
        const closeRadius = scrimScaleVal > 0.05 ? Math.max(sp.closeRadius, 4.4) : sp.closeRadius;
        const protectDim = sp.protectDim;
        const cornerRefine = sp.cornerRefine;
        let guideTex = this._gpuTexGuide;
        let guideFlipY = 0.0;
        let portraitMaskActive = 0.0;

        if (pr.probProg && pr.blurProg && pr.morphProg && pr.fboProb && pr.fboBlurH && pr.fboGuide) {
          const gRes = pr.guideRes || 192;
          const step = 1 / gRes;
          gl.bindBuffer(gl.ARRAY_BUFFER, this._gpuBuf);

          gl.bindFramebuffer(gl.FRAMEBUFFER, pr.fboProb);
          gl.viewport(0, 0, gRes, gRes);
          gl.useProgram(pr.probProg);
          gl.enableVertexAttribArray(pr.aPosProb);
          gl.vertexAttribPointer(pr.aPosProb, 2, gl.FLOAT, false, 0, 0);
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, this._gpuTexImg);
          gl.uniform1i(pr.probUni.u_tex, 0);
          gl.uniform1f(pr.probUni.u_lumCutoff, lumCut);
          gl.uniform1f(pr.probUni.u_satCutoff, satCut);
          if (pr.probUni.u_portraitProtect) gl.uniform1f(pr.probUni.u_portraitProtect, state.portraitProtect !== false ? 1.0 : 0.0);
          if (pr.probUni.u_scrimScale) gl.uniform1f(pr.probUni.u_scrimScale, scrimScaleVal);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

          // 人像保眼白/内部高光拓扑门禁: 在 192x192 概率图上执行边缘连通开运算 + 测地重建，彻底阻断眼白/牙齿/高光被 GPU 误反
          if (state.portraitProtect !== false && scrimScaleVal <= 0.05) {
            const needLen = gRes * gRes * 4;
            if (!this._gpuProbReadBuf || this._gpuProbReadBuf.length !== needLen) {
              this._gpuProbReadBuf = new Uint8Array(needLen);
            }
            gl.readPixels(0, 0, gRes, gRes, gl.RGBA, gl.UNSIGNED_BYTE, this._gpuProbReadBuf);
            const pf = filterPortraitBorderLightMask(this._gpuProbReadBuf, gRes, gRes);
            if (pf.applied) {
              portraitMaskActive = 1.0;
              gl.bindFramebuffer(gl.FRAMEBUFFER, null);
              gl.activeTexture(gl.TEXTURE0);
              gl.bindTexture(gl.TEXTURE_2D, pr.texProb);
              gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gRes, gRes, gl.RGBA, gl.UNSIGNED_BYTE, this._gpuProbReadBuf);
            }
          }

          gl.bindFramebuffer(gl.FRAMEBUFFER, pr.fboBlurH);
          gl.useProgram(pr.blurProg);
          gl.enableVertexAttribArray(pr.aPosBlur);
          gl.vertexAttribPointer(pr.aPosBlur, 2, gl.FLOAT, false, 0, 0);
          gl.bindTexture(gl.TEXTURE_2D, pr.texProb);
          gl.uniform1i(pr.blurUni.u_src, 0);
          gl.uniform2f(pr.blurUni.u_dir, step, 0.0);
          gl.uniform1f(pr.blurUni.u_finalize, 0.0);
          if (pr.blurUni.u_closeRadius) gl.uniform1f(pr.blurUni.u_closeRadius, closeRadius);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

          gl.bindFramebuffer(gl.FRAMEBUFFER, pr.fboGuide);
          gl.bindTexture(gl.TEXTURE_2D, pr.texBlurH);
          gl.uniform2f(pr.blurUni.u_dir, 0.0, step);
          gl.uniform1f(pr.blurUni.u_finalize, 1.0);
          if (pr.blurUni.u_closeRadius) gl.uniform1f(pr.blurUni.u_closeRadius, closeRadius);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

          gl.bindFramebuffer(gl.FRAMEBUFFER, pr.fboBlurH);
          gl.useProgram(pr.morphProg);
          gl.enableVertexAttribArray(pr.aPosMorph);
          gl.vertexAttribPointer(pr.aPosMorph, 2, gl.FLOAT, false, 0, 0);
          gl.bindTexture(gl.TEXTURE_2D, pr.texGuideFbo);
          gl.uniform1i(pr.morphUni.u_src, 0);
          gl.uniform2f(pr.morphUni.u_step, step, step);
          if (pr.morphUni.u_closeRadius) gl.uniform1f(pr.morphUni.u_closeRadius, closeRadius);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

          gl.bindFramebuffer(gl.FRAMEBUFFER, null);
          guideTex = pr.texBlurH;
          guideFlipY = 1.0;
        } else {
          const { gw, gh, gPixels } = this._buildSoftGuidePixels(mask);
          gl.activeTexture(gl.TEXTURE1);
          gl.bindTexture(gl.TEXTURE_2D, this._gpuTexGuide);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gw, gh, 0, gl.RGBA, gl.UNSIGNED_BYTE, gPixels);
        }

        gl.viewport(0, 0, w, h);
        gl.useProgram(pr.prog);
        gl.bindBuffer(gl.ARRAY_BUFFER, this._gpuBuf);
        gl.enableVertexAttribArray(pr.aPos);
        gl.vertexAttribPointer(pr.aPos, 2, gl.FLOAT, false, 0, 0);
        const uni = pr.uni;

        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, this._gpuTexImg);
        gl.uniform1i(uni.u_image, 0);

        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, guideTex);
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
        if (uni.u_guideFlipY) gl.uniform1f(uni.u_guideFlipY, guideFlipY);
        gl.uniform1f(uni.u_lumCutoff, lumCut);
        gl.uniform1f(uni.u_satCutoff, satCut);
        gl.uniform1f(uni.u_brightness, b);
        gl.uniform1f(uni.u_contrast, c);
        gl.uniform1f(uni.u_saturate, s);
        if (uni.u_portraitProtect) gl.uniform1f(uni.u_portraitProtect, state.portraitProtect !== false ? 1.0 : 0.0);
        if (uni.u_portraitMaskActive) gl.uniform1f(uni.u_portraitMaskActive, portraitMaskActive);
        if (uni.u_protectDim) gl.uniform1f(uni.u_protectDim, protectDim);
        if (uni.u_cornerRefine) gl.uniform1f(uni.u_cornerRefine, cornerRefine);
        if (uni.u_scrimScale) gl.uniform1f(uni.u_scrimScale, scrimScaleVal);
        if (uni.u_scrimHasModal) gl.uniform1f(uni.u_scrimHasModal, scrimHasModalVal);

        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      } catch (e) {
        runFallbacks();
        return;
      }

      const blob = await this._encodeCanvasBlob(this._gpuCanvas);
      if (!blob) {
        runFallbacks();
        return;
      }

      this._evictLruIfNeeded();

      const blobUrl = URL.createObjectURL(blob as Blob);
      const fxId = 'fx' + hash32(key);
      const entry = { blobUrl, fxId, at: Date.now(), usedAt: Date.now() };
      this.lru.set(key, entry);
      for (const el of job.targets) {
        if (el && el.isConnected && getMediaSrc(el) === src) {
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
      let blob = null;

      // GPU 快路径: luma / key / grayscale / sepia / brightness / custom 走硬件着色器
      const modeCode = mode === 'luma' ? 1 : mode === 'key' ? 2 : mode === 'grayscale' ? 3 : mode === 'sepia' ? 4 : mode === 'brightness' ? 5 : mode === 'custom' ? 6 : 0;
      if (modeCode > 0 && this.gpuMatteAvailable() && this._gpuFxProg && this._gpuGl && this._gpuCanvas) {
        const gl = this._gpuGl;
        if (!gl.isContextLost || !gl.isContextLost()) {
          let uploaded = null;
          try { uploaded = await this._uploadSourceToGpu(gl, drawable, src, 4096); } catch (e) { uploaded = null; }
          if (uploaded && job.targets.some((el) => el && el.isConnected)) {
            try {
              const { w, h } = uploaded;
              if (this._gpuCanvas.width !== w || this._gpuCanvas.height !== h) {
                this._gpuCanvas.width = w;
                this._gpuCanvas.height = h;
              }
              gl.viewport(0, 0, w, h);
              gl.useProgram(this._gpuFxProg.prog);
              gl.bindBuffer(gl.ARRAY_BUFFER, this._gpuBuf);
              gl.enableVertexAttribArray(this._gpuFxProg.aPos);
              gl.vertexAttribPointer(this._gpuFxProg.aPos, 2, gl.FLOAT, false, 0, 0);
              const uni = this._gpuFxProg.uni;
              gl.activeTexture(gl.TEXTURE0);
              gl.bindTexture(gl.TEXTURE_2D, this._gpuTexImg);
              gl.uniform1i(uni.u_image, 0);
              gl.uniform1f(uni.u_mode, modeCode);
              gl.uniform1f(uni.u_lumCutoff, params.lumCutoff != null ? params.lumCutoff : 190);
              gl.uniform1f(uni.u_satCutoff, params.satCutoff != null ? params.satCutoff : 0.30);
              const kc = String(params.keyColor || '#ffffff').replace('#', '');
              const kr = kc.length === 6 ? parseInt(kc.slice(0, 2), 16) : 255;
              const kg = kc.length === 6 ? parseInt(kc.slice(2, 4), 16) : 255;
              const kb = kc.length === 6 ? parseInt(kc.slice(4, 6), 16) : 255;
              gl.uniform3f(uni.u_key, kr / 255, kg / 255, kb / 255);
              const tol = params.keyTol != null ? params.keyTol : 60;
              gl.uniform1f(uni.u_tol2, tol * tol);
              gl.uniform1f(uni.u_brightness, params.brightness != null ? params.brightness : 1.0);
              gl.uniform1f(uni.u_contrast, params.contrast != null ? params.contrast : 1.0);
              gl.uniform1f(uni.u_saturate, params.saturate != null ? params.saturate : 1.0);
              if (uni.u_portraitProtect) gl.uniform1f(uni.u_portraitProtect, params.portraitProtect ? 1.0 : 0.0);
              if (uni.u_protectDim) gl.uniform1f(uni.u_protectDim, typeof params.protectDim === 'number' ? params.protectDim : 0.0);
              gl.clearColor(0, 0, 0, 0);
              gl.clear(gl.COLOR_BUFFER_BIT);
              gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
              blob = await this._encodeCanvasBlob(this._gpuCanvas);
            } catch (e) { blob = null; }
          }
        }
      }

      if (!blob) {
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
        blob = await this._encodeCanvasBlob(canvas);
        if (!blob) return;
      }

      this._evictLruIfNeeded();

      const blobUrl = URL.createObjectURL(blob as Blob);
      const fxId = 'fx' + hash32(key);
      const entry = { blobUrl, fxId, at: Date.now(), usedAt: Date.now() };
      this.lru.set(key, entry);
      for (const el of job.targets) {
        if (el && el.isConnected && getMediaSrc(el) === src) this.applyTo(el, fxId, blobUrl, key);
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
        try { pendingMask.settle(el, 'fx'); } catch (e2) { /* ignore */ }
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
          const _et = e.target as any; const t = _et && _et.closest ? _et.closest('img[data-svi-fx]') : null;
          if (t) t.classList.add('svi-fx-hover');
        } catch (err) { /* ignore */ }
      }, true);
      document.addEventListener('mouseout', (e) => {
        try {
          const _et = e.target as any; const t = _et && _et.closest ? _et.closest('img[data-svi-fx]') : null;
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
          const _et2 = e.target as any; const img = _et2 && _et2.closest ? _et2.closest('img, image, input[type="image" i]') : null;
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

