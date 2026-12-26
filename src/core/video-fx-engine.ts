import { GPU_PERF_TIERS, PRESETS, hexToRgb, runtime } from './config-constants.ts';
import { state } from './state-prefs.ts';
import { showToast } from './utils-actions.ts';
import { mergeSegments } from './fx-math.ts';
import { StatsManager } from './stats-manager.ts';

  // ==========================================
  // 17. 视频特效引擎 (VideoFxEngine - R2 GPU 覆盖层 + PiP)
  //     仅当视频已有 positioned/transformed 祖先时创建覆盖层 (绝不改动站点布局);
  //     rVFC 逐帧渲染, 内部尺寸 ≤2160p (按 GPU 分级自适应), 暂停/隐藏时挂起; WebGL 不可用 → 静默回退 CSS 路径
  // ==========================================
  export class VideoFxEngine {
    [key: string]: any;
    constructor(probe) {
      this.probe = probe || null;
      this.available = true;
      this.unavailableReason = '';
      this.state = null;          // 当前覆盖层状态 { video, canvas, gl, program, uniforms, mode }
      this.ro = null;             // 共享 ResizeObserver (唯一)
      this.rectTimer = null;
      this.gpuRenderer = 'unknown';
      this.detectedTier = 'balanced';
      this.runtimeDowngradeTier = null;
      this.detectSupport();
      window.__svi_video_fx = this;
    }

    detectSupport() {
      try {
        const c = document.createElement('canvas');
        const opts = { preserveDrawingBuffer: false, antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance' };
        const gl = c.getContext('webgl2', opts) || c.getContext('webgl', opts);
        this.available = !!gl;
        if (!gl) {
          this.unavailableReason = 'webgl-unavailable';
        } else {
          try {
            const dbg = (gl as any).getExtension('WEBGL_debug_renderer_info');
            const glAny = gl as any;
            const ren = dbg ? String(glAny.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '') : String(glAny.getParameter(glAny.RENDERER) || '');
            this.gpuRenderer = ren || 'webgl';
            const rL = this.gpuRenderer.toLowerCase();
            if (/swiftshader|llvmpipe|softpipe|basic render|software|warp/i.test(rL)) {
              this.detectedTier = 'eco';
            } else if (/radeon rx|rtx |gtx |geforce|arc a|arc b|quadro|radeon pro|apple m[2-9] (pro|max|ultra)/i.test(rL)) {
              this.detectedTier = 'quality';
            } else {
              const cores = (typeof navigator !== 'undefined' && navigator.hardwareConcurrency) ? navigator.hardwareConcurrency : 4;
              this.detectedTier = cores <= 4 ? 'eco' : 'balanced';
            }
          } catch (e1) { /* ignore */ }
          // 立即释放探测上下文，避免触发浏览器 WebGL 上下文数量告警
          try { const ext = (gl as any).getExtension('WEBGL_lose_context'); if (ext) ext.loseContext(); } catch (e2) { /* ignore */ }
        }
      } catch (e) {
        this.available = false;
        this.unavailableReason = 'webgl-error';
      }
    }

    resolveGpuProfile() {
      const req = String(state.gpuPerfTier || 'auto');
      const tierName = (req !== 'auto' && GPU_PERF_TIERS[req])
        ? req
        : (this.runtimeDowngradeTier || this.detectedTier || 'balanced');
      const base = GPU_PERF_TIERS[tierName] || GPU_PERF_TIERS.balanced;
      const overrideH = Number(state.gpuMaxHeight) || 0;
      const overrideGuideMs = Number(state.gpuGuideIntervalMs) || 0;
      const effMaxHeight = overrideH > 0 ? Math.max(360, Math.min(2160, overrideH)) : base.maxHeight;
      let effDprCap = base.dprCap;
      if (overrideH >= 2160) effDprCap = Math.max(effDprCap, 2.5);
      else if (overrideH >= 1440) effDprCap = Math.max(effDprCap, 1.5);
      return {
        tier: req,
        resolvedTier: tierName,
        maxHeight: effMaxHeight,
        dprCap: effDprCap,
        guideRes: base.guideRes,
        guideIntervalMs: overrideGuideMs > 0 ? Math.max(16, Math.min(250, overrideGuideMs)) : base.guideIntervalMs,
        textProtect: base.textProtect,
        renderer: this.gpuRenderer,
      };
    }

    getPerfStats() {
      const prof = this.resolveGpuProfile();
      const st = this.state;
      const pf = (st && st.perf) ? st.perf : { renderedFrames: 0, guideUpdates: 0, guideSkips: 0, guideBurstUpdates: 0, lastFrameMs: 0, avgFrameMs: 0, autoDowngraded: false };
      const now = Date.now();
      return {
        tier: prof.tier,
        resolvedTier: prof.resolvedTier,
        renderer: prof.renderer,
        colorSpace: (st && st.colorSpace) ? st.colorSpace : 'srgb',
        hdrActive: !!(st && st.hdrPipeline),
        backingWidth: st && st.canvas ? st.canvas.width : 0,
        backingHeight: st && st.canvas ? st.canvas.height : 0,
        guideRes: st && st.program ? (st.program.guideRes || prof.guideRes) : prof.guideRes,
        guideIntervalMs: prof.guideIntervalMs,
        textProtect: prof.textProtect,
        renderedFrames: pf.renderedFrames,
        guideUpdates: pf.guideUpdates,
        guideSkips: pf.guideSkips,
        guideBurstUpdates: pf.guideBurstUpdates || 0,
        motionBurstActive: !!(st && st.motionBurstUntil && now < st.motionBurstUntil),
        lastFrameMs: Number(pf.lastFrameMs.toFixed(3)),
        avgFrameMs: Number(pf.avgFrameMs.toFixed(3)),
        autoDowngraded: !!pf.autoDowngraded,
      };
    }

    isVideoSelfFullscreen(video) {
      try {
        const fsEl = document.fullscreenElement || (document as any).webkitFullscreenElement || null;
        return !!(fsEl && video && fsEl === video);
      } catch (e) {
        return false;
      }
    }

    // 模式映射: videoFxMode / GPU 智能抠图 + 反色状态 → u_mode; overlay 接管时返回 true
    handles(video) {
      if (!this.state || !this.state.active) return false;
      if (!video || this.state.video !== video) return false;
      if (this.isVideoSelfFullscreen(video)) return false;
      return (state.videoFxMode !== 'off' || !!this.state.smartMatte) && this.available;
    }

    // 动态渐变/场景运动突增通知: 在 durationMs 窗口内将 FBO 引导刷新临时提速至 60Hz (16ms)，消除渐变/平移滞后
    notifyMotionBurst(durationMs?: number) {
      const st = this.state;
      if (!st || !st.active) return;
      const dur = Math.max(80, Math.min(1200, Number(durationMs) || 350));
      st.motionBurstUntil = Math.max(st.motionBurstUntil || 0, Date.now() + dur);
      st.guideDirty = true;
    }

    // 0.7.2-rc.3 硬件 GPU 实时像素级抠图同步 (供 HIL 状态机混合帧调用，零 CPU 读回、60fps 原生帧率)
    syncSmartMatte(video, active, mask16?: any) {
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
      const wasActive = st.smartMatte && st.desired && st.mode === 5;
      st.smartMatte = true;
      st.desired = true;
      st.mode = 5; // 分级 FBO 支撑/核心双通道 + 16×16 连通块空间门控 + 原生像素级贴边抠图反色
      if (mask16 && mask16.length === 256) {
        if (!st.mask16Buf) st.mask16Buf = new Uint8Array(256);
        let changed = !st.hasCoarseMask;
        for (let i = 0; i < 256; i++) {
          const v = mask16[i] & 255;
          if (st.mask16Buf[i] !== v) {
            st.mask16Buf[i] = v;
            changed = true;
          }
        }
        st.hasCoarseMask = true;
        if (changed) {
          st.maskDirty = true;
          st.guideDirty = true;
          this.notifyMotionBurst(350);
        }
      } else if (!mask16) {
        st.hasCoarseMask = false;
      }
      st.canvas.style.display = 'block';
      this.positionOverlay();
      if (!wasActive || video.paused) {
        const vw = (video.videoWidth || video.width || 0) | 0;
        const ct = typeof video.currentTime === 'number' ? video.currentTime : -1;
        if (vw > 0 && (!st.hasDrawn || !video.paused || st.lastDrawnTime !== ct)) {
          try { this.renderFrame(st); } catch (e) { /* ignore */ }
        }
      }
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
        const glOpts = { preserveDrawingBuffer: false, antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance' };
        const gl: any = canvas.getContext('webgl2', glOpts) || canvas.getContext('webgl', glOpts);
        if (!gl) {
          this.available = false;
          this.unavailableReason = 'webgl-unavailable';
          return false;
        }
        const isWebGL2 = typeof WebGL2RenderingContext !== 'undefined' && (gl instanceof WebGL2RenderingContext);
        let colorSpace = 'srgb';
        let hdrPipeline = false;
        try {
          const hasP3 = typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(color-gamut: p3)').matches;
          const hasHdr = typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(dynamic-range: high)').matches;
          if (hasP3 && 'drawingBufferColorSpace' in gl) {
            gl.drawingBufferColorSpace = 'display-p3';
            if ('unpackColorSpace' in gl) gl.unpackColorSpace = 'display-p3';
            colorSpace = 'display-p3';
          }
          if (isWebGL2 && hasHdr && gl.RGBA16F && gl.HALF_FLOAT) {
            const extHalf = gl.getExtension('EXT_color_buffer_half_float') || gl.getExtension('EXT_color_buffer_float');
            if (typeof (canvas as any).configureHighDynamicRange === 'function') {
              try { (canvas as any).configureHighDynamicRange({ mode: 'extended' }); } catch (eHdrCfg) { /* ignore */ }
            }
            const glAny: any = gl;
            if (extHalf && typeof glAny.drawingBufferStorage === 'function') {
              try {
                glAny.drawingBufferStorage(gl.RGBA16F, Math.max(2, canvas.width || 300), Math.max(2, canvas.height || 150));
                hdrPipeline = true;
              } catch (eHdrBuf) {
                hdrPipeline = false;
              }
            }
          }
        } catch (eCs) { /* fallback srgb */ }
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
            if (this.state === st && st.active && st.desired && !document.hidden && ((st.video.videoWidth || st.video.width || 0) > 0)) {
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
          isWebGL2,
          colorSpace,
          hdrPipeline,
          texW: 0,
          texH: 0,
          frameCb: null,
          frameTimer: null,
          onImmediateDraw,
          hasGuide: false,
          guideDirty: true,
          lastGuideAt: 0,
          motionBurstUntil: 0,
          hasCoarseMask: false,
          maskDirty: false,
          mask16Buf: null,
          lastSameFrameAt: 0,
          lastSameFrameScene: 'white_slide',
          perf: { renderedFrames: 0, guideUpdates: 0, guideSkips: 0, guideBurstUpdates: 0, lastFrameMs: 0, avgFrameMs: 0, slowStreak: 0, autoDowngraded: false },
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

    // 计算视频相对宿主的偏移, 绝对定位覆盖 (不动站点布局; 精确扣除 object-fit:contain 黑边)
    positionOverlay() {
      const st = this.state;
      if (!st || !st.video || !st.canvas) return;
      try {
        if (this.isVideoSelfFullscreen(st.video)) {
          st.canvas.style.display = 'none';
          try { if (this.probe && this.probe.currentVideo === st.video) this.probe.applyFilterToCurrent(); } catch (e1) { /* ignore */ }
          return;
        }
        const vRect = st.video.getBoundingClientRect();
        const cs = window.getComputedStyle(st.video);
        const prof = this.resolveGpuProfile();
        const vw = st.video.videoWidth || st.video.width || Math.round(vRect.width) || 640;
        const vh = st.video.videoHeight || st.video.height || Math.round(vRect.height) || 360;
        let contentW = vRect.width;
        let contentH = vRect.height;
        let offsetX = 0;
        let offsetY = 0;
        const objFit = String(cs.objectFit || '').toLowerCase();
        const isContain = objFit === 'contain' || (!objFit && String(st.video.tagName || '').toUpperCase() === 'VIDEO');
        if (isContain && vw > 0 && vh > 0 && vRect.width > 0 && vRect.height > 0) {
          const vidRatio = vw / vh;
          const boxRatio = vRect.width / vRect.height;
          if (Math.abs(vidRatio - boxRatio) > 0.01) {
            if (vidRatio > boxRatio) {
              contentW = vRect.width;
              contentH = vRect.width / vidRatio;
              offsetY = (vRect.height - contentH) * 0.5;
            } else {
              contentH = vRect.height;
              contentW = vRect.height * vidRatio;
              offsetX = (vRect.width - contentW) * 0.5;
            }
          }
        }
        const radius = cs.borderRadius && cs.borderRadius !== '0px' ? cs.borderRadius : '';
        if (st.fixed) {
          st.canvas.style.position = 'fixed';
          st.canvas.style.left = (vRect.left + offsetX) + 'px';
          st.canvas.style.top = (vRect.top + offsetY) + 'px';
        } else {
          const hostRect = st.canvas.parentElement.getBoundingClientRect();
          const hcs = window.getComputedStyle(st.canvas.parentElement);
          const bl = parseFloat(hcs.borderLeftWidth) || 0;
          const bt = parseFloat(hcs.borderTopWidth) || 0;
          st.canvas.style.position = 'absolute';
          st.canvas.style.left = (vRect.left + offsetX - hostRect.left - bl) + 'px';
          st.canvas.style.top = (vRect.top + offsetY - hostRect.top - bt) + 'px';
        }
        st.canvas.style.width = contentW + 'px';
        st.canvas.style.height = contentH + 'px';
        if (radius) st.canvas.style.borderRadius = radius;
        // 视频 z 序之上
        const vz = parseInt(cs.zIndex, 10);
        st.canvas.style.zIndex = String(isFinite(vz) ? vz + 1 : 1);
        // 按 GPU 性能分级与播放器实际显示尺寸自适应内部分辨率 (支持 720p / 1080p / 1440p / 2160p 4K)
        const dpr = Math.min(prof.dprCap || 1.25, (typeof window !== 'undefined' && window.devicePixelRatio) ? window.devicePixelRatio : 1);
        const dispW = contentW > 0 ? Math.ceil(contentW * dpr) : vw;
        const dispH = contentH > 0 ? Math.ceil(contentH * dpr) : vh;
        const maxH = prof.maxHeight || 1080;
        const maxW = Math.round(maxH * 16 / 9);
        const targetW = Math.min(vw, Math.max(320, dispW));
        const targetH = Math.min(vh, Math.max(180, dispH));
        const scale = Math.min(1, maxW / targetW, maxH / targetH);
        const iw = Math.max(2, Math.round(targetW * scale));
        const ih = Math.max(2, Math.round(targetH * scale));
        if (st.canvas.width !== iw || st.canvas.height !== ih) {
          st.canvas.width = iw;
          st.canvas.height = ih;
          if (st.hdrPipeline && st.gl && typeof st.gl.drawingBufferStorage === 'function' && st.gl.RGBA16F) {
            try { st.gl.drawingBufferStorage(st.gl.RGBA16F, iw, ih); } catch (eHdrResize) { st.hdrPipeline = false; }
          }
        }
      } catch (e) { /* ignore */ }
    }

    buildProgram(gl) {
      const GUIDE_RES = this.resolveGpuProfile().guideRes || 96;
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
      // Pass 1 (分级 FBO): 逐纹素低饱和纸白/毛玻璃概率图 + 16×16 连通块空间门控 (剔除孤立天空/云朵)
      const FSH_PROB = `
        precision mediump float;
        varying vec2 v_uv;
        uniform sampler2D u_tex;
        uniform sampler2D u_coarse;
        uniform float u_hasCoarse;
        uniform float u_lumCutoff;
        uniform float u_satCutoff;
        void main() {
          vec2 uv = vec2(v_uv.x, 1.0 - v_uv.y);
          vec3 c = texture2D(u_tex, uv).rgb;
          float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
          float mx = max(c.r, max(c.g, c.b));
          float mn = min(c.r, min(c.g, c.b));
          float sat = mx <= 0.0001 ? 0.0 : (mx - mn) / mx;
          float lc = u_lumCutoff / 255.0;
          float wL = smoothstep(lc - 0.08, lc + 0.04, lum);
          float wS = 1.0 - smoothstep(max(0.05, u_satCutoff - 0.14), min(0.42, u_satCutoff + 0.04), sat);
          float gate = u_hasCoarse > 0.5 ? smoothstep(0.08, 0.45, texture2D(u_coarse, uv).r) : 1.0;
          float p = wL * wS * gate;
          gl_FragColor = vec4(p, p, 0.0, 1.0);
        }`;
      // Pass 2a & 2b (192×192 FBO 可分离 5-tap 密度聚合: 剔除孤立高光与字幕细字，保留真实大片白底)
      const FSH_BLUR_1D = `
        precision mediump float;
        varying vec2 v_uv;
        uniform sampler2D u_src;
        uniform vec2 u_dir;
        uniform float u_finalize;
        void main() {
          float raw = texture2D(u_src, v_uv).g;
          float acc = texture2D(u_src, v_uv).r * 0.24;
          acc += (texture2D(u_src, clamp(v_uv + u_dir * 1.0, 0.0, 1.0)).r + texture2D(u_src, clamp(v_uv - u_dir * 1.0, 0.0, 1.0)).r) * 0.22;
          acc += (texture2D(u_src, clamp(v_uv + u_dir * 2.0, 0.0, 1.0)).r + texture2D(u_src, clamp(v_uv - u_dir * 2.0, 0.0, 1.0)).r) * 0.16;
          if (u_finalize > 0.5) {
            float region = smoothstep(0.40, 0.72, acc);
            gl_FragColor = vec4(region, raw, acc, 1.0);
          } else {
            gl_FragColor = vec4(acc, raw, 0.0, 1.0);
          }
        }`;
      // Pass 2c (192×192 FBO 双通道形态学): .r=外扩支撑域(support, 永不裁切边缘) / .g=内缩核心域(core, 永不外溢黑边)
      const FSH_MORPH = `
        precision mediump float;
        varying vec2 v_uv;
        uniform sampler2D u_src;
        uniform vec2 u_step;
        void main() {
          float center = texture2D(u_src, v_uv).r;
          float sup = center;
          float core = center;
          vec2 d1 = u_step * 1.6;
          vec2 d2 = u_step * 1.1;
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
          gl_FragColor = vec4(sup, core, center, 1.0);
        }`;
      // Pass 3 (全原生分辨率上屏): 1px 原生边缘精确贴合 + 纸内对向包裹黑字保护，零狗牙零糊色块
      const FSH = `
        precision highp float;
        varying vec2 v_uv;
        uniform sampler2D u_tex;
        uniform sampler2D u_guide;
        uniform sampler2D u_coarse;
        uniform float u_hasCoarse;
        uniform float u_textProtect;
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
        uniform float u_hdrMode;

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
          vec3 c = texture2D(u_tex, v_uv).rgb;
          float lum = dot(c, vec3(0.299, 0.587, 0.114));
          float mx = max(c.r, max(c.g, c.b));
          float mn = min(c.r, min(c.g, c.b));
          float sat = mx <= 0.0001 ? 0.0 : (mx - mn) / mx;
          float mask = 1.0;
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
            vec2 sc = texture2D(u_guide, gUv).rg;
            float coarseGate = u_hasCoarse > 0.5 ? smoothstep(0.08, 0.45, texture2D(u_coarse, v_uv).r) : 1.0;
            float support = sc.r * coarseGate;
            float core = sc.g * coarseGate;

            // 1) 浅色/毛玻璃底像素: 连通块门控 + 外扩支撑域确保 1px 边界精确贴合，右侧孤立白云零漏白
            float matteLight = pSelf * smoothstep(0.15, 0.55, support);

            // 2) 白底内部细黑字/线条保护: 4-tap 对角快速采样 (较 12-tap 省 3× 纹理带宽，eco 档可关)
            float textOnPaper = 0.0;
            if (u_textProtect > 0.5 && core > 0.22 && pSelf < 0.90 && sat < 0.32) {
              vec2 t = u_texel * 2.4;
              float pTL = pixelLightProb(texture2D(u_tex, clamp(v_uv + vec2(-t.x, -t.y), 0.0, 1.0)).rgb, lumCut, u_satCutoff);
              float pBR = pixelLightProb(texture2D(u_tex, clamp(v_uv + vec2( t.x,  t.y), 0.0, 1.0)).rgb, lumCut, u_satCutoff);
              float pTR = pixelLightProb(texture2D(u_tex, clamp(v_uv + vec2( t.x, -t.y), 0.0, 1.0)).rgb, lumCut, u_satCutoff);
              float pBL = pixelLightProb(texture2D(u_tex, clamp(v_uv + vec2(-t.x,  t.y), 0.0, 1.0)).rgb, lumCut, u_satCutoff);
              float enclosed = max(min(pTL, pBR), min(pTR, pBL));
              float avgP = (pTL + pBR + pTR + pBL) * 0.25;
              textOnPaper = smoothstep(0.28, 0.72, core)
                          * smoothstep(0.25, 0.62, max(enclosed, avgP * 0.85))
                          * (1.0 - smoothstep(0.16, 0.32, sat));
            }
            mask = clamp(max(matteLight, textOnPaper), 0.0, 1.0);
          }
          if (u_rect.x >= 0.0) {
            float inside = step(u_rect.x, v_uv.x) * step(v_uv.x, u_rect.z) *
                           step(u_rect.y, v_uv.y) * step(v_uv.y, u_rect.w);
            mask *= inside;
          }
          vec3 cSdr = clamp(c, 0.0, 1.0);
          vec3 inv = vec3(1.0) - cSdr;
          mat3 hr = mat3(-0.574, 0.426, 0.426, 1.430, 0.430, 1.430, 0.144, 0.144, -0.856);
          vec3 invCol = clamp(hr * inv, 0.0, 1.0);
          vec3 outc = mix(c, invCol, mask);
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
          float maxOut = u_hdrMode > 0.5 ? mix(4.0, 1.0, mask) : 1.0;
          gl_FragColor = vec4(clamp(outc, 0.0, maxOut), 1.0);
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
        for (const name of ['u_tex', 'u_guide', 'u_coarse', 'u_hasCoarse', 'u_textProtect', 'u_texel', 'u_mode', 'u_lumCutoff', 'u_satCutoff', 'u_key', 'u_tol2', 'u_rect', 'u_brightness', 'u_contrast', 'u_saturate', 'u_sepia', 'u_gray', 'u_hdrMode']) {
          uni[name] = gl.getUniformLocation(prog, name);
        }
        // 可分离 96×96 引导 FBO (Pass 1 → Pass 2H → Pass 2V)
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
        let texGuide = null;
        let fboProb = null;
        let fboBlurH = null;
        let fboGuide = null;
        try {
          probProg = link(VSH_FBO, FSH_PROB);
          blurProg = link(VSH_FBO, FSH_BLUR_1D);
          morphProg = link(VSH_FBO, FSH_MORPH);
          if (probProg && blurProg && morphProg) {
            aPosProb = gl.getAttribLocation(probProg, 'a_pos');
            aPosBlur = gl.getAttribLocation(blurProg, 'a_pos');
            aPosMorph = gl.getAttribLocation(morphProg, 'a_pos');
            texProb = makeTex(GUIDE_RES, GUIDE_RES);
            texBlurH = makeTex(GUIDE_RES, GUIDE_RES);
            texGuide = makeTex(GUIDE_RES, GUIDE_RES);
            fboProb = makeFbo(texProb);
            fboBlurH = makeFbo(texBlurH);
            fboGuide = makeFbo(texGuide);
            probUni = {
              u_tex: gl.getUniformLocation(probProg, 'u_tex'),
              u_coarse: gl.getUniformLocation(probProg, 'u_coarse'),
              u_hasCoarse: gl.getUniformLocation(probProg, 'u_hasCoarse'),
              u_lumCutoff: gl.getUniformLocation(probProg, 'u_lumCutoff'),
              u_satCutoff: gl.getUniformLocation(probProg, 'u_satCutoff'),
            };
            blurUni = {
              u_src: gl.getUniformLocation(blurProg, 'u_src'),
              u_dir: gl.getUniformLocation(blurProg, 'u_dir'),
              u_finalize: gl.getUniformLocation(blurProg, 'u_finalize'),
            };
            morphUni = {
              u_src: gl.getUniformLocation(morphProg, 'u_src'),
              u_step: gl.getUniformLocation(morphProg, 'u_step'),
            };
          }
        } catch (e2) { probProg = null; blurProg = null; morphProg = null; }
        const texCoarse = makeTex(0, 0);
        gl.bindTexture(gl.TEXTURE_2D, texCoarse);
        const initMask = new Uint8Array(256);
        initMask.fill(255);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, 16, 16, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, initMask);
        return {
          prog, uni, tex, texCoarse, buffer, aPos, guideRes: GUIDE_RES,
          probProg, blurProg, morphProg, aPosProb, aPosBlur, aPosMorph, probUni, blurUni, morphUni,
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
          const vw = (st.video.videoWidth || st.video.width || 0) | 0;
          const isPaused = st.video.paused === true;
          const ct = typeof st.video.currentTime === 'number' ? st.video.currentTime : -1;
          if (st.desired && !document.hidden && vw > 0 && (!isPaused || !st.hasDrawn || st.lastDrawnTime !== ct)) {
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
      const t0 = performance.now();
      const now = Date.now();
      const prof = this.resolveGpuProfile();
      // 纹理上传 (视频帧 → TEXTURE0; 尺寸未变时走 texSubImage2D 零重分配快路径)
      const vw = (st.video.videoWidth || st.video.width || 0) | 0;
      const vh = (st.video.videoHeight || st.video.height || 0) | 0;
      try {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, pr.tex);
        if (st.hdrPipeline && st.isWebGL2 && gl.RGBA16F && gl.HALF_FLOAT) {
          try {
            if (st.texW === vw && st.texH === vh && vw > 0 && vh > 0) {
              gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.HALF_FLOAT, st.video);
            } else {
              gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, st.video);
              st.texW = vw;
              st.texH = vh;
            }
          } catch (eHdrTex) {
            st.hdrPipeline = false;
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, st.video);
            st.texW = vw;
            st.texH = vh;
          }
        } else if (st.texW === vw && st.texH === vh && vw > 0 && vh > 0) {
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
      // 同帧判定节流 (≥80ms 一次，避免 60Hz 同步 getImageData 管线停顿)
      let effectiveMode = st.mode;
      if (effectiveMode !== 5 && state.videoSameFrameSync !== false && state.autoDetect && !runtime.userRejectedScene) {
        try {
          const det = window.__svi && window.__svi.engines ? window.__svi.engines.detector : null;
          if (det && !det.isCorsRestricted) {
            if (!st.lastSameFrameAt || (now - st.lastSameFrameAt >= 80)) {
              st.lastSameFrameAt = now;
              const sample = det.detect(st.video);
              if (sample) st.lastSameFrameScene = sample.scene;
            }
            if (st.lastSameFrameScene === 'normal') {
              effectiveMode = -1;
            }
          }
        } catch (e) { /* 降级保持 st.mode */ }
      }
      const p = state.imgFxParams || {};
      const baseLumCut = p.lumCutoff != null ? p.lumCutoff : (state.imgLumCutoff || 190);
      const lumCut = effectiveMode === 5 ? Math.min(baseLumCut, 174) : baseLumCut;
      const satCut = p.satCutoff != null ? p.satCutoff : 0.30;

      // 仅在 16×16 连通块掩码变化时上传 256B 空间门控纹理
      if (effectiveMode === 5 && st.hasCoarseMask && st.maskDirty && st.mask16Buf && pr.texCoarse) {
        gl.activeTexture(gl.TEXTURE2);
        gl.bindTexture(gl.TEXTURE_2D, pr.texCoarse);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 16, 16, gl.LUMINANCE, gl.UNSIGNED_BYTE, st.mask16Buf);
        st.maskDirty = false;
      }

      // 播放跳变/拖动检测: 时间轴不连续 (>120ms) 立即触发 350ms 60Hz 引导突增刷新，消除跨场景滞后
      const curVidTime = typeof st.video.currentTime === 'number' ? st.video.currentTime : -1;
      if (curVidTime >= 0 && typeof st.lastDrawnTime === 'number' && st.lastDrawnTime >= 0 && Math.abs(curVidTime - st.lastDrawnTime) > 0.12) {
        this.notifyMotionBurst(350);
      }
      // Pass 1 & 2 (分级 FBO 密度聚合 + 双通道形态学；静态按 guideIntervalMs 节流，渐变/运动突增期切至 60Hz 零滞后)
      let guideTex = pr.texBlurH || pr.texGuide;
      if (effectiveMode === 5 && pr.probProg && pr.blurProg && pr.morphProg && pr.fboProb && pr.fboBlurH && pr.fboGuide) {
        const inBurst = !!(st.motionBurstUntil && now < st.motionBurstUntil);
        const effGuideInterval = inBurst ? Math.min(16, prof.guideIntervalMs) : prof.guideIntervalMs;
        const needGuide = !st.hasGuide || st.guideDirty || (now - (st.lastGuideAt || 0) >= effGuideInterval);
        if (needGuide) {
          const gRes = pr.guideRes || 96;
          const step = 1 / gRes;
          gl.bindBuffer(gl.ARRAY_BUFFER, pr.buffer);
          // Pass 1: 纸白/毛玻璃概率 + 16×16 空间门控
          gl.bindFramebuffer(gl.FRAMEBUFFER, pr.fboProb);
          gl.viewport(0, 0, gRes, gRes);
          gl.useProgram(pr.probProg);
          gl.enableVertexAttribArray(pr.aPosProb);
          gl.vertexAttribPointer(pr.aPosProb, 2, gl.FLOAT, false, 0, 0);
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, pr.tex);
          gl.uniform1i(pr.probUni.u_tex, 0);
          if (pr.texCoarse && pr.probUni.u_coarse) {
            gl.activeTexture(gl.TEXTURE2);
            gl.bindTexture(gl.TEXTURE_2D, pr.texCoarse);
            gl.uniform1i(pr.probUni.u_coarse, 2);
          }
          if (pr.probUni.u_hasCoarse) gl.uniform1f(pr.probUni.u_hasCoarse, st.hasCoarseMask ? 1.0 : 0.0);
          gl.uniform1f(pr.probUni.u_lumCutoff, lumCut);
          gl.uniform1f(pr.probUni.u_satCutoff, satCut);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

          // Pass 2a: 水平 5-tap 密度聚合
          gl.bindFramebuffer(gl.FRAMEBUFFER, pr.fboBlurH);
          gl.useProgram(pr.blurProg);
          gl.enableVertexAttribArray(pr.aPosBlur);
          gl.vertexAttribPointer(pr.aPosBlur, 2, gl.FLOAT, false, 0, 0);
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, pr.texProb);
          gl.uniform1i(pr.blurUni.u_src, 0);
          gl.uniform2f(pr.blurUni.u_dir, step, 0.0);
          gl.uniform1f(pr.blurUni.u_finalize, 0.0);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

          // Pass 2b: 垂直 5-tap 密度聚合 + 区域门限
          gl.bindFramebuffer(gl.FRAMEBUFFER, pr.fboGuide);
          gl.bindTexture(gl.TEXTURE_2D, pr.texBlurH);
          gl.uniform2f(pr.blurUni.u_dir, 0.0, step);
          gl.uniform1f(pr.blurUni.u_finalize, 1.0);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

          // Pass 2c: 复用 fboBlurH 输出外扩支撑(.r) + 内缩核心(.g)
          gl.bindFramebuffer(gl.FRAMEBUFFER, pr.fboBlurH);
          gl.useProgram(pr.morphProg);
          gl.enableVertexAttribArray(pr.aPosMorph);
          gl.vertexAttribPointer(pr.aPosMorph, 2, gl.FLOAT, false, 0, 0);
          gl.bindTexture(gl.TEXTURE_2D, pr.texGuide);
          gl.uniform1i(pr.morphUni.u_src, 0);
          gl.uniform2f(pr.morphUni.u_step, step, step);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

          gl.bindFramebuffer(gl.FRAMEBUFFER, null);
          st.hasGuide = true;
          st.guideDirty = false;
          st.lastGuideAt = now;
          if (st.perf) {
            st.perf.guideUpdates++;
            if (inBurst) st.perf.guideBurstUpdates = (st.perf.guideBurstUpdates || 0) + 1;
          }
        } else if (st.perf) {
          st.perf.guideSkips++;
        }
        guideTex = pr.texBlurH;
      }

      // Pass 3: 全原生分辨率 1px 精确边缘贴合上屏
      gl.viewport(0, 0, st.canvas.width, st.canvas.height);
      gl.useProgram(pr.prog);
      gl.bindBuffer(gl.ARRAY_BUFFER, pr.buffer);
      gl.enableVertexAttribArray(pr.aPos);
      gl.vertexAttribPointer(pr.aPos, 2, gl.FLOAT, false, 0, 0);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, pr.tex);
      if (uni.u_tex) gl.uniform1i(uni.u_tex, 0);
      if (guideTex && uni.u_guide) {
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, guideTex);
        gl.uniform1i(uni.u_guide, 1);
      }
      if (pr.texCoarse && uni.u_coarse) {
        gl.activeTexture(gl.TEXTURE2);
        gl.bindTexture(gl.TEXTURE_2D, pr.texCoarse);
        gl.uniform1i(uni.u_coarse, 2);
      }
      if (uni.u_hasCoarse) gl.uniform1f(uni.u_hasCoarse, st.hasCoarseMask ? 1.0 : 0.0);
      if (uni.u_textProtect) gl.uniform1f(uni.u_textProtect, prof.textProtect ? 1.0 : 0.0);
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
      if (uni.u_hdrMode) gl.uniform1f(uni.u_hdrMode, st.hdrPipeline ? 1.0 : 0.0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      st.hasDrawn = true;
      st.lastDrawnTime = typeof st.video.currentTime === 'number' ? st.video.currentTime : -1;
      if (st.perf) {
        const dt = performance.now() - t0;
        st.perf.renderedFrames++;
        st.perf.lastFrameMs = dt;
        st.perf.avgFrameMs = st.perf.renderedFrames === 1 ? dt : (st.perf.avgFrameMs * 0.9 + dt * 0.1);
        if (state.gpuPerfTier === 'auto' && state.gpuAutoDowngrade !== false && dt > 12) {
          st.perf.slowStreak++;
          if (st.perf.slowStreak >= 10) {
            st.perf.slowStreak = 0;
            const order = ['ultra', 'quality', 'balanced', 'eco'];
            const curIdx = order.indexOf(prof.resolvedTier);
            if (curIdx >= 0 && curIdx < order.length - 1) {
              this.runtimeDowngradeTier = order[curIdx + 1];
              st.perf.autoDowngraded = true;
              this.positionOverlay();
            }
          }
        } else {
          st.perf.slowStreak = 0;
        }
      }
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
    [key: string]: any;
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

