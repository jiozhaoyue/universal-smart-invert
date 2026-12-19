import { runtime } from './config-constants.js';
import { savePrefs, state } from './state-prefs.js';
import { addManualOverride, getMediaSrc, hash32, manualOverrideKey, manualStateFor, profileKey, showToast } from './utils-actions.js';
import { getSiteProfile, mountStyleNode } from './site-rules.js';
import { decodeToCanvas } from './image-pixels.js';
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

    async process(job) {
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

