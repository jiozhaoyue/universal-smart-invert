import { runtime } from './config-constants.ts';
import { savePrefs, state, updateImageFilterCss } from './state-prefs.ts';
import { ACTIONS, actionEnabled, addManualOverride, applyInvertState, applyResolvedAction, corrections, getMediaSrc, manualOverrideKey, manualStateFor, maskPseudoAvailable, maskedDarkContext, maybeAutoCalibrate, pendingMask, processedLog, profileKey, pushUndo, recordProcessed, requestIdle, resolveStage, shapeSignature, shapeStore, showToast, siteMediaStore } from './utils-actions.ts';
import { getSiteProfile } from './site-rules.ts';
import { ShadowDomRegistry } from './shadow-dom.ts';
import { analyzeSrc, buildClassifyInfo, classifySmallElement, evaluateImagePixelStats, genericMediaPrior, getEvalPrefs, gmFetchBlob, passesImagePolicy, regionByElement, regionBySrc, regionCacheClear, regionCellGrid, regionGridRatio, regionMaskKeyFor, regionMaskTake, regionReasonFor } from './image-pixels.ts';
import { animatedProbe, animatedSpectrum, animatedStride, selectorStem, sniffImageMime } from './fx-math.ts';
import { isProvisionalDecision, localEvidence, ruleLearner } from './rule-learner.ts';
import { RegionRenderEngine, regionRenderTryMount, regionRenderUnmount } from './media-coverage-region.ts';
import { StatsManager } from './stats-manager.ts';
import { Telemetry } from './telemetry.ts';

  // ==========================================
  // 15. 网页图片与矢量图智能反色引擎 (ImageInvertEngine)
  //     v3.0: 学习规则优先级注入 + 媒体全覆盖 (SVG image / input[type=image] / Shadow DOM)
  //     v3.1: 统一决策管线 decideImage (R1/R2) —— 所有处理入口 (IO / 变更 flush / eager / 重扫)
  //           一律经同一管线; decide-once 语义: 同一 src 的最终决策只算一次并缓存
  //           (decisionBySrc), 任何入口绝不重算已决 src, 仅 clearCacheAndRescan 显式重置
  //           (修复 F3: 同图在不同处理通道间决策翻转)。失败分析有界重试 (≤3 次 / 60s TTL)。
  //         eager 初始处理 (R1): 启动时已加载完成的图片不等待视口交叉, 预算内立即决策;
  //         变更快路径 (R6): 新增/变更媒体命中决策缓存 → 同步应用 (放大镜类插件覆盖层即时反色)
  // ==========================================
  export class ImageInvertEngine {
    [key: string]: any;
    constructor() {
      this.observer = null;
      this.cache = new Map<any, any>();          // src → isLight (像素分析结论, 最终决策)
      this.scrimBySrc = new Map<any, any>();     // src → scrim 元数据 (暗色遮罩白底 / 亮弹窗)
      this.decisionBySrc = new Map<any, any>();  // src → { verdict: 'invert'|'keep'|'skip', reason, at } (v3.1 决策快照)
      this.failures = new Map<any, any>();       // src → { at, count } (分析失败有界重试: ≤3 次 / 60s TTL)
      this.inflightSrcs = new Map<any, any>();   // src → Promise (in-flight 分析去重: 并发入口共享一次分析)
      this.maxCacheSize = 1000;
      this.maxDecisionSize = 2000;
      this.srcCount = new Map<any, any>();      // 同 src 重复计数 (小元素重复判定), 上限 500
      // v4.6 本地优先: 档 B/C pending 登记表 (有界 LRU ≤500; load/IO/Mutation 均可唤醒重判)
      this.pendingEls = new Map<any, any>();
      this.pendingMutNodes = new Set<any>();
      this.mutTimer = null;
      // v3.0: 覆盖 img + svg + 内联 SVG image + input[type=image]
      this.MEDIA_SELECTOR = 'img, svg, image, input[type="image" i]';
      this._eagerTimers = [];
      // v5.0 元素动作的手动状态 —— 唯一真主在引擎 (11-07 R15 同族修复时从 UI 构造器归位;
      //   此前它们只初始化在 UIController 上, 引擎侧 undefined: toggleHide 的 session 入表
      //   一直被自身 try/catch 静默吞掉, restoreAllHidden 一旦被调到必在 Array.from(undefined) 抛)
      this.sessionHidden = new Set<any>();  // 本会话临时隐藏的元素 (『全部恢复』用)
      this.hoverTarget = null;         // 最近悬停元素 (Alt+M 的取法, 引擎 mouseover 跟踪)
      this.regionArmed = false;        // 区域遮罩一次性武装拖拽模式
      this._lastInteracted = null;     // 最近悬停/点击的媒体快照 (供浮图秀/灯箱即时继承)
      this._stemDecisions = new Map<any, any>(); // 归一化 URL 词干 → 权威决策 (有界 LRU ≤1000)
      this.init();
      this.bindManualToggle();
      this.bindViewerInteractionTracker();
      window.__svi_image_engine = this;
    }

    // 识别浮图秀 / Imagus / HoverZoom / 灯箱 / 弹窗放大预览媒体
    isViewerOrLightboxMedia(el) {
      if (!el || el.nodeType !== 1) return false;
      try {
        const VIEWER_SEL = '[role="dialog"], dialog, [class*="photoshow" i], [id*="photoshow" i], [class*="imagus" i], [id*="imagus" i], [class*="hoverzoom" i], [class*="lightbox" i], [class*="fancybox" i], [class*="pswp" i], [class*="viewer" i], [class*="medium-zoom" i], [class*="lg-outer" i], [class*="zoom-overlay" i], [class*="image-preview" i], [class*="img-preview" i], [class*="preview-modal" i], [class*="media-modal" i], [class*="photo-modal" i], [class*="fullscreen" i]';
        if (el.closest && el.closest(VIEWER_SEL)) return true;
        let cur = el;
        for (let depth = 0; cur && depth < 6 && cur !== document.documentElement; depth++) {
          if (typeof window !== 'undefined' && window.getComputedStyle) {
            const cs = window.getComputedStyle(cur);
            if (cs) {
              const z = parseInt(cs.zIndex, 10);
              if (cs.position === 'fixed' && (cur === el || (isFinite(z) && z >= 100))) return true;
              if (isFinite(z) && z >= 999 && (cs.position === 'absolute' || cs.position === 'fixed')) return true;
            }
          }
          cur = cur.parentElement;
        }
      } catch (e) { /* ignore */ }
      return false;
    }

    // 归一化媒体 URL 词干: 剥离常见 CDN 缩略图后缀，使放大原图命中缩略图决策
    normalizeMediaStem(url) {
      if (!url || typeof url !== 'string') return '';
      try {
        let s = url.trim();
        if (s.startsWith('data:') || s.startsWith('blob:')) return '';
        // 去除 B站/OSS/七牛/微博/Twitter 等常见缩略图参数与后缀
        s = s.replace(/@\d+w(?:_\d+h)?[^/?#]*$/i, '');
        s = s.replace(/!(?:small|medium|large|thumb|orig|raw|w\d+)[a-z0-9_-]*$/i, '');
        const qIdx = s.indexOf('?');
        if (qIdx !== -1) {
          const base = s.slice(0, qIdx);
          const query = s.slice(qIdx + 1);
          if (/(?:x-oss-process|imageView2|imageMogr2|format=|name=|width=|w=|size=|quality=|q=)/i.test(query)) {
            s = base;
          }
        }
        s = s.replace(/(?:_|-)(?:thumb|thumbnail|small|medium|mid|large|big|orig|original|raw|s|m|l)(\.[a-z0-9]{2,5})$/i, '$1');
        return s;
      } catch (e) { return ''; }
    }

    // 检查元素或其直接浮层祖先是否带活跃 CSS transform (如浮图秀缩放/旋转/拖拽)
    hasActiveViewerTransform(el) {
      try {
        if (!el || typeof window === 'undefined' || !window.getComputedStyle) return false;
        let cur = el;
        for (let i = 0; cur && i < 3 && cur !== document.body && cur !== document.documentElement; i++) {
          const tf = window.getComputedStyle(cur).transform;
          if (tf && tf !== 'none') return true;
          cur = cur.parentElement;
        }
      } catch (e) { /* ignore */ }
      return false;
    }

    // 被动跟踪最近悬停/点击的已决媒体 (零拦截、零 preventDefault，100% 透明兼容浮图秀)
    bindViewerInteractionTracker() {
      if (this._trackerBound || typeof document === 'undefined') return;
      this._trackerBound = true;
      const onInteract = (e) => {
        try {
          const t = e.target;
          if (!t || t.nodeType !== 1) return;
          const img = (t.tagName && String(t.tagName).toLowerCase() === 'img')
            ? t
            : (t.closest ? t.closest('img, image, input[type="image" i]') : null);
          if (!img) return;
          const s = getMediaSrc(img);
          if (!s) return;
          const d = this.decisionBySrc.get(s);
          if (!d || isProvisionalDecision(d) || d.verdict === 'skip') return;
          this._lastInteracted = {
            src: s,
            stem: this.normalizeMediaStem(s),
            verdict: d.verdict,
            at: Date.now(),
          };
        } catch (err) { /* ignore */ }
      };
      try {
        document.addEventListener('pointerover', onInteract, { capture: true, passive: true });
        document.addEventListener('mousedown', onInteract, { capture: true, passive: true });
      } catch (e) { /* ignore */ }
    }

    // 元素换源 (灯箱切图 / 懒加载替换占位图) 时立即清理旧特效与区域覆盖层，杜绝旧图残留
    clearStaleMediaState(el, nextSrc) {
      if (!el || !el.getAttribute) return;
      try {
        const prev = el.getAttribute('data-svi-checked-src');
        if (prev && prev !== nextSrc) {
          el.removeAttribute('data-svi-checked-src');
          el.removeAttribute('data-svi-inverted');
          if (this.fx) this.fx.clearFor(el);
          if (el.hasAttribute('data-svi-region')) regionRenderUnmount(el, 'src-changed');
        }
      } catch (e) { /* ignore */ }
    }

    get fx() {
      return (window.__svi && window.__svi.engines) ? window.__svi.engines.imageFx : null;
    }

    getCleanCanvas(size = 8) {
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      return canvas;
    }

    init() {
      if (typeof IntersectionObserver === 'undefined') return;
      this.observer = new IntersectionObserver((entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            const target = entry.target;
            this.observer.unobserve(target);
            const tag = target.tagName ? String(target.tagName).toLowerCase() : '';
            if (tag === 'img' || tag === 'image' || tag === 'input') {
              this.processImage(target);
            } else if (tag === 'svg') {
              this.processSvg(target);
            }
          }
        });
      }, { rootMargin: '300px' });

      this.scanAll();
      // v3.1 R1: eager 初始处理 (预算内立即决策已加载完成的图片, 先于 IO 懒加载尾部);
      // 启动后延迟补扫多轮, 覆盖引擎启动后才完成加载的图片 (GitHub README 慢网场景),
      // decide-once 保证重复执行近零成本
      this.runEagerPass();
      this._eagerTimers.push(setTimeout(() => this.runEagerPass(), 2500));
      this._eagerTimers.push(setTimeout(() => this.runEagerPass(), 6000));
      this._eagerTimers.push(setTimeout(() => this.runEagerPass(), 12000));
      if (!this._visBound && typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
        this._visBound = true;
        document.addEventListener('visibilitychange', () => {
          if (!document.hidden && runtime.siteActive !== false) {
            this.scanAll();
            this.runEagerPass();
            if (this.pendingMutNodes && this.pendingMutNodes.size) this.flushMutations();
          }
        });
      }
      // v4.6: 上述三轮仅作兜底补扫 (覆盖引擎启动后才出现的媒体); 本地优先判定已由
      // 首轮 runEagerPass + IO/Mutation 事件完成, 不再以补扫作为主路径 (R3)。

      const mo = new MutationObserver((mutations) => {
        // 变更记录先合并去重; 浮图秀/灯箱/fixed 预览层走 0ms 即时微任务快路径，其余 ≤80ms 批量处理
        let urgentViewer = false;
        for (const m of mutations) {
          if (m.type === 'childList') {
            for (const node of Array.from(m.addedNodes) as any[]) {
              if (node.nodeType === 1) {
                this.pendingMutNodes.add(node);
                if (!urgentViewer) {
                  const tag = node.tagName ? String(node.tagName).toLowerCase() : '';
                  if ((tag === 'img' || (node.querySelector && node.querySelector('img'))) &&
                      (node.parentElement === document.body || node.parentElement === document.documentElement || this.isViewerOrLightboxMedia(node))) {
                    urgentViewer = true;
                  }
                }
              }
            }
          } else if (m.type === 'attributes') {
            const node = m.target as any;
            if (node && node.nodeType === 1) {
              const nextSrc = getMediaSrc(node);
              if (nextSrc) this.clearStaleMediaState(node, nextSrc);
              // 懒加载占位图替换真实 src/srcset 时强制清旧 checked 标记, 避免 data-src 同值早退
              if (m.attributeName === 'src' || m.attributeName === 'srcset') {
                try { node.removeAttribute('data-svi-failed'); node.removeAttribute('data-svi-settled'); } catch (e) { /* ignore */ }
                try { node.removeAttribute('data-svi-checked-src'); } catch (e) { /* ignore */ }
                this._attrChangedNodes = this._attrChangedNodes || new WeakSet();
                this._attrChangedNodes.add(node);
              }
              this.pendingMutNodes.add(node);
              if (!urgentViewer && this.isViewerOrLightboxMedia(node)) urgentViewer = true;
            }
          }
        }
        if (this.pendingMutNodes.size) {
          if (urgentViewer) {
            clearTimeout(this.mutTimer);
            this.mutTimer = setTimeout(() => { this.mutTimer = null; this.flushMutations(); }, 0);
          } else if (!this.mutTimer) {
            this.mutTimer = setTimeout(() => { this.mutTimer = null; this.flushMutations(); }, 80);
          }
        }
      });

      if (typeof ShadowDomRegistry.onRoot === 'function') {
        ShadowDomRegistry.onRoot((sr: any) => {
          setTimeout(() => {
            try {
              ShadowDomRegistry.ensureShadowStyle(sr);
              sr.querySelectorAll('img, image, input[type="image" i]').forEach((el: any) => this.processImage(el));
            } catch (e) { /* ignore */ }
          }, 0);
        });
      }
      mo.observe(document.documentElement || document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['src', 'srcset', 'data-src', 'data-original', 'href']
      });
    }

    // v3.1 R1: eager 初始处理 —— 遍历已加载完成 (complete 且有自然尺寸) 的媒体,
    // 预算 state.eagerScanBudget (默认 80) 内立即进入统一决策管线;
    // 首屏 README 无需滚动即反色 (F2 修复)。已决元素早退, 重复执行近零成本。
    runEagerPass() {
      if (runtime.siteActive === false) return; // v4.0 站点挂起闸
      if (document.hidden) return;
      const root = document.body || document.documentElement;
      if (!root || !root.querySelectorAll) return;
      const budget = Math.max(1, Math.round(Number(state.eagerScanBudget) || 80));
      const scanCap = budget * 6;
      let used = 0;
      let scanned = 0;
      const self = this;
      const visit = (el) => {
        if (used >= budget || scanned >= scanCap) return;
        scanned++;
        const src = getMediaSrc(el);
        if (!src) return;
        try {
          const curDec = self.decisionBySrc.get(src);
          if (el.getAttribute && el.getAttribute('data-svi-checked-src') === src && !isProvisionalDecision(curDec)) return; // 已决: 不占预算
        } catch (e) { return; }
        let loaded = true;
        const tag = el.tagName ? String(el.tagName).toLowerCase() : '';
        if (tag === 'img') {
          loaded = !!el.complete && (el.naturalWidth > 0);
        } else if (typeof el.complete === 'boolean') {
          loaded = el.complete;
        }
        // v4.6 本地优先 (R3): 未解码不再跳过 —— 档 B 立即本地保守判定 / 档 C 登记 pending;
        // eager 升级为首屏抢先主路径 (回退开关 localFirstDecide=false 维持 v4.5 旧行为)
        if (!loaded && state.localFirstDecide === false) return;
        used++;
        self.processImage(el);
      };
      try {
        root.querySelectorAll('img, image, input[type="image" i]').forEach(visit);
      } catch (e) { /* ignore */ }
      // Shadow DOM 有界补充 (≤20 根)
      if (used < budget) {
        ShadowDomRegistry.forEachRoot((sr) => {
          if (used >= budget) return;
          try { sr.querySelectorAll('img, image, input[type="image" i]').forEach(visit); } catch (e) { /* ignore */ }
        });
      }
    }

    flushMutations() {
      if (runtime.siteActive === false) { // v4.0 站点挂起闸: 清队不处理
        this.pendingMutNodes.clear();
        return;
      }
      if (document.hidden) {
        // 页面隐藏时挂起, 稍后重试
        this.mutTimer = setTimeout(() => { this.mutTimer = null; this.flushMutations(); }, 1000);
        return;
      }
      const nodes = Array.from(this.pendingMutNodes);
      this.pendingMutNodes.clear();
      let fastApplied = 0;
      const self = this;
      // v3.1 R6 变更快路径: 新增/变更媒体命中决策缓存 → 同步应用 (不入队、不重算),
      // 放大镜/看图类插件动态插入的覆盖层媒体即时反色
      const handle = (el) => {
        const src = getMediaSrc(el);
        if (!src) { self.observe(el); return; }
        self.clearStaleMediaState(el, src);
        try {
          const curDec = self.decisionBySrc.get(src);
          if (el.getAttribute && el.getAttribute('data-svi-checked-src') === src && !isProvisionalDecision(curDec)) return; // 本元素已决
        } catch (e) { /* ignore */ }
        const known = self.decisionBySrc.get(src);
        if (known && fastApplied < 200 && !isProvisionalDecision(known)) {
          fastApplied++;
          self.applyDecision(el, src, known);
          return;
        }
        // 浮图秀 / 灯箱 / 弹窗预览不等待 IntersectionObserver，立即进入决策与继承管线
        const attrSwapped = !!(self._attrChangedNodes && self._attrChangedNodes.has(el));
        if (attrSwapped) {
          try { self._attrChangedNodes.delete(el); } catch (e) { /* ignore */ }
        }
        if (self.isViewerOrLightboxMedia(el) || attrSwapped) {
          self.processImage(el);
          return;
        }
        self.observe(el);
      };
      for (const node of nodes as any[]) {
        const tag = node.tagName ? String(node.tagName).toLowerCase() : '';
        if (tag === 'img' || tag === 'svg' || tag === 'image' || tag === 'input') {
          handle(node);
          this.collectShadowMediaUnder(node, handle);
        } else if (node.querySelectorAll) {
          try {
            node.querySelectorAll(this.MEDIA_SELECTOR).forEach(handle);
            this.collectShadowMediaUnder(node, handle);
          } catch (e) { /* ignore */ }
        }
      }
      this.refreshSrcCounts();
    }

    // v3.1 R6: 追加节点的宿主若携带已注册 Shadow Root (含闭合根), 其内部媒体一并纳入处理
    collectShadowMediaUnder(node, cb) {
      ShadowDomRegistry.forEachRoot((sr) => {
        try {
          const host = sr.host;
          if (host && (host === node || (node.contains && node.contains(host)))) {
            sr.querySelectorAll(this.MEDIA_SELECTOR).forEach(cb);
          }
        } catch (e) { /* ignore */ }
      });
    }

    // 同 src 重复计数: 每次全量重算 (不可累加, 否则动态页面多次刷新后计数虚高,
    // 会把正常小图误判为"重复贴图"而跳过反色); 上限 500 条防止超大页面无界增长
    refreshSrcCounts() {
      const root = document.body || document.documentElement;
      if (!root || !root.querySelectorAll) return;
      const next = new Map<any, any>();
      try {
        root.querySelectorAll('img, image, input[type="image" i]').forEach((img) => {
          const s = getMediaSrc(img);
          if (s) next.set(s, (next.get(s) || 0) + 1);
        });
      } catch (e) { /* ignore */ }
      if (next.size > 500) {
        const trimmed = new Map<any, any>();
        let n = 0;
        for (const entry of next) {
          if (n++ >= 500) break;
          trimmed.set(entry[0], entry[1]);
        }
        this.srcCount = trimmed;
        return;
      }
      this.srcCount = next;
    }

    scanAll() {
      const root = document.body || document.documentElement;
      if (!root) return;
      this.refreshSrcCounts();
      try {
        root.querySelectorAll(this.MEDIA_SELECTOR).forEach((el) => this.observe(el));
      } catch (e) { /* ignore */ }
      // Shadow DOM 有界扫描 (≤20 根)
      ShadowDomRegistry.forEachRoot((sr) => {
        try {
          sr.querySelectorAll(this.MEDIA_SELECTOR).forEach((el) => this.observe(el));
        } catch (e) { /* ignore */ }
      });
    }

    clearCacheAndRescan() {
      this.cache.clear();
      this.decisionBySrc.clear();
      this.failures.clear();
      if (this.pendingEls) this.pendingEls.clear(); // v4.6: pending 登记随全量重扫一并清空
      const bg = window.__svi && window.__svi.engines ? window.__svi.engines.bgImage : null;
      if (bg && bg.cache) bg.cache.clear();
      // v6.0: 区域掩码缓存随全量重扫一并清空 —— 缓存键里**没有**网格粒度与各阈值,
      //   参数变更必须靠这里失效 (design §8 的键形状如此规定); 漏了这一步会让「改参数没反应」。
      regionCacheClear();
      // v6.2: 渲染层的祖先链探测缓存与已挂覆盖层同样随参数变更失效/重挂
      //   (例如用户在「用户脚本面板」里刚打开 regionRender, 必须能立刻生效)
      try {
        RegionRenderEngine.epoch++;
        RegionRenderEngine.rootCache = (typeof WeakMap === 'function') ? new WeakMap() : null;
        RegionRenderEngine.unmountAll('cache-reset');
      } catch (e) { /* ignore */ }
      const root = document.body || document.documentElement;
      if (!root) return;
      try {
        root.querySelectorAll(this.MEDIA_SELECTOR).forEach((el) => {
          el.removeAttribute('data-svi-checked-src');
          el.removeAttribute('data-svi-checked');
          this.observe(el);
        });
      } catch (e) { /* ignore */ }
      this.scanAll();
      this.runEagerPass();
    }

    observe(el) {
      if (!this.observer || !el) return;
      const tag = el.tagName ? String(el.tagName).toLowerCase() : '';
      if (tag === 'img' || tag === 'image' || tag === 'input') {
        const src = getMediaSrc(el);
        const curDec = src ? this.decisionBySrc.get(src) : null;
        if (src && el.getAttribute('data-svi-checked-src') === src && !isProvisionalDecision(curDec)) return;
      }
      this.observer.observe(el);
    }

    // v3.1 R6: Alt+点击目标解析 —— composedPath 优先 (穿透 Shadow DOM, 含开/闭合根:
    // 文档级监听的 composedPath 对开/闭合根一律重定向到 host, 内部节点不可见,
    // 故统一经 ShadowDomRegistry 注册表按 host 解析根内媒体), 兜底回退 closest
    resolveMediaFromEvent(e) {
      const isDirectMedia = (n) => {
        if (!n || n.nodeType !== 1) return false;
        const tag = n.tagName ? String(n.tagName).toLowerCase() : '';
        return tag === 'img' || tag === 'svg' || tag === 'canvas' || tag === 'video'
          || tag === 'image'
          || (tag === 'input' && String(n.getAttribute('type') || '').toLowerCase() === 'image')
          || (n.hasAttribute && n.hasAttribute('data-svi-bginv'));
      };
      const isOwnUi = (n) => {
        try {
          if (!n || n.nodeType !== 1) return false;
          if (n.closest && n.closest('#svi-root, #svi-gallery-overlay, .svi-modal-overlay, .svi-capsule-root')) return true;
        } catch (err) { /* ignore */ }
        return false;
      };
      const hasBgImage = (n) => {
        try {
          if (!n || n.nodeType !== 1 || typeof window === 'undefined' || !window.getComputedStyle) return false;
          const bg = window.getComputedStyle(n).backgroundImage || '';
          if (!bg || bg.indexOf('url(') === -1) return false;
          const r = typeof n.getBoundingClientRect === 'function' ? n.getBoundingClientRect() : null;
          return !!(r && r.width >= 24 && r.height >= 24);
        } catch (err) { return false; }
      };

      let target = null;
      let path = null;
      try { path = (typeof e.composedPath === 'function') ? e.composedPath() : null; } catch (err) { path = null; }
      if (path && path.length) {
        for (const n of path) {
          if (!n || n.nodeType !== 1 || isOwnUi(n)) continue;
          if (isDirectMedia(n)) { target = n; break; }
        }
      }

      // 层 2: 坐标栈穿透 (document.elementsFromPoint + ShadowRoot.elementsFromPoint)
      // 彻底穿透 B站封面遮罩 / 渐变层 / 播放量覆盖层 / 透明链接层等兄弟覆盖节点
      const cx = (typeof e.clientX === 'number' && isFinite(e.clientX)) ? e.clientX : null;
      const cy = (typeof e.clientY === 'number' && isFinite(e.clientY)) ? e.clientY : null;
      if (!target && cx !== null && cy !== null && typeof document !== 'undefined' && typeof document.elementsFromPoint === 'function') {
        const stack = [];
        const seen = new Set();
        const collectPoint = (root) => {
          try {
            if (!root || typeof root.elementsFromPoint !== 'function') return;
            const list = root.elementsFromPoint(cx, cy) || [];
            for (const el of list) {
              if (!el || el.nodeType !== 1 || seen.has(el) || isOwnUi(el)) continue;
              seen.add(el);
              stack.push(el);
              if (el.shadowRoot && typeof el.shadowRoot.elementsFromPoint === 'function') {
                collectPoint(el.shadowRoot);
              }
            }
          } catch (err) { /* ignore */ }
        };
        collectPoint(document);

        let bgFallback = null;
        for (const n of stack) {
          if (isDirectMedia(n)) {
            try {
              const r = typeof n.getBoundingClientRect === 'function' ? n.getBoundingClientRect() : null;
              if (r && (r.width < 4 || r.height < 4)) continue;
            } catch (err) { /* ignore */ }
            target = n;
            break;
          }
          if (!bgFallback && hasBgImage(n)) bgFallback = n;
        }

        // 层 3: 覆盖层容器几何回溯 (点在卡片/遮罩容器上, 内部子孙有覆盖该坐标的媒体元素)
        if (!target) {
          let bestEl = null;
          let bestArea = Infinity;
          const containers = stack.slice(0, 8);
          for (const box of containers) {
            if (!box || !box.querySelectorAll || box === document.body || box === document.documentElement) continue;
            try {
              const cands = box.querySelectorAll('img, video, canvas, svg, image, input[type="image" i], [data-svi-bginv]');
              const cap = Math.min(cands.length, 24);
              for (let i = 0; i < cap; i++) {
                const m = cands[i];
                if (!m || isOwnUi(m) || typeof m.getBoundingClientRect !== 'function') continue;
                const r = m.getBoundingClientRect();
                if (r.width < 24 || r.height < 24) continue;
                if (cx >= r.left - 2 && cx <= r.right + 2 && cy >= r.top - 2 && cy <= r.bottom + 2) {
                  const area = r.width * r.height;
                  if (area < bestArea) {
                    bestArea = area;
                    bestEl = m;
                  }
                }
              }
            } catch (err) { /* ignore */ }
            if (bestEl) break;
          }
          if (bestEl) target = bestEl;
        }

        if (!target && bgFallback) target = bgFallback;
      }

      // Shadow Root (开/闭合): composedPath 在文档级监听下重定向到 host → 经注册表解析根内媒体
      if (!target && path && path.length) {
        for (const n of path) {
          if (!n || n.nodeType !== 1) continue;
          ShadowDomRegistry.forEachRoot((sr) => {
            if (target || !sr || sr.host !== n) return;
            try {
              const media = sr.querySelectorAll('img, svg, canvas, video, image, input[type="image" i], [data-svi-bginv]');
              for (const m of media) { target = m; break; }
            } catch (err) { /* ignore */ }
          });
          if (target) break;
        }
      }
      if (!target) {
        try { target = e.target && e.target.closest ? e.target.closest(this.MEDIA_SELECTOR) : null; } catch (err) { target = null; }
      }
      return target;
    }

    // v3.1: Alt+点击核心抽取 (当前页媒体面板"反色/复原"复用同一覆盖路径);
    // 覆盖即决策: 同步刷新决策快照, 后续新增元素经快路径立即继承手动决策。
    // v4.6 防覆盖重写: 全分支同帧写齐「属性 + data-svi-manual 标记 + manualOverrides +
    // force 决策快照」四元组, 异步投递回调 / canvas 首扫 / 重扫一律不得拉回 (C2/C4);
    // fx 杀停同帧摘投递挂点 (clearFor), 视觉还原不依赖 CSS 级联顺序 (根因 B)。
    toggleMediaOverride(target) {
      if (!target) return false;
      try {
        const src = getMediaSrc(target);
        // —— 分支 1: 特效投递态 (data-svi-fx) —— 杀停 ⇄ 恢复特效, 结论一律落 manual
        if (target.getAttribute('data-svi-fx')) {
          const off = target.getAttribute('data-svi-fx-off') === 'true';
          if (off) {
            target.removeAttribute('data-svi-fx-off');
            showToast('已恢复特效 (Alt+点击)');
          } else {
            // v4.6 杀停: fx-off 属性保留 (视觉还原由投递规则 :not 选择器同帧完成 —— 根因 H4 变体
            // 已修: 规则不再命中杀停态); 在途投递回调经 applyTo 的占优门放弃, 不会回写
            target.setAttribute('data-svi-fx-off', 'true');
            showToast('已还原原图 (Alt+点击)');
          }
          this.markManual(target, src, off ? 'invert' : 'restore', off ? 'invert' : 'keep');
          return true;
        }
        // —— 分支 2: 背景图元素 (通用标签): 反色标记是 data-svi-bginv (元素级 CSS 门) ——
        const tag = target.tagName ? String(target.tagName).toLowerCase() : '';
        const isMediaTag = tag === 'img' || tag === 'svg' || tag === 'canvas' || tag === 'video' || tag === 'image'
          || (tag === 'input' && String(target.getAttribute('type') || '').toLowerCase() === 'image');
        const isBginv = target.getAttribute('data-svi-bginv') === 'true';
        const isCurrentlyInverted = isBginv || target.getAttribute('data-svi-inverted') === 'true';
        const want = !isCurrentlyInverted;
        if (!isMediaTag) {
          if (want) target.setAttribute('data-svi-bginv', 'true');
          else target.removeAttribute('data-svi-bginv');
          target.removeAttribute('data-svi-inverted'); // 双标记互斥, 防双重滤镜
        } else {
          applyInvertState(target, want, 'manual');
        }
        showToast(want ? '已手动反色 (Alt+点击)' : '已恢复原色 (Alt+点击)');
        this.markManual(target, src, want ? 'invert' : 'restore', want ? 'invert' : 'keep');
        // v4.6 H4 防线: 手动写属性后立即重算 CSS 门类 (属性可见性必须同帧成立)
        try { updateImageFilterCss(); } catch (e) { /* ignore */ }
        // —— 同 src 兄弟元素同帧联动 (H3): 手动结论是 src 级, 渲染态保持一致 ——
        if (src) this.propagateManualToSiblings(target, src, want);
        return true;
      } catch (e) { /* ignore */ }
      return false;
    }

    // v4.6: 手动结论四元组落位 (元素标记 + host|src 记忆 + force 决策快照 + 学习累积)
    markManual(el, src, overrideValue, verdict) {
      try {
        // 元素级标记: 无 src 的媒体 (canvas/背景元素) 也受防覆盖保护 (C2)
        el.setAttribute('data-svi-manual', overrideValue);
      } catch (e) { /* ignore */ }
      if (src) {
        addManualOverride(state.manualOverrides, manualOverrideKey(profileKey(), src), overrideValue, 400);
        savePrefs();
        // v3.1: 决策快照强制刷新 (手动覆盖最高优先; 后续新增同 src 元素经快路径立即继承手动决策)
        this.recordDecision(src, verdict, 'manual', true);
      }
      try {
        ruleLearner.record(profileKey(), el, overrideValue === 'invert' ? 'invert' : 'protect');
      } catch (err) { /* ignore */ }
      // v5.2: 手动反色结论也进「本页已处理」列表 (让用户能看到"我点过什么"), 但不进撤销栈
      recordProcessed(el, 'invert', 'manual', src);
      try { Telemetry.recordRegret(overrideValue === 'restore' ? 'false_invert' : 'false_keep'); } catch (e) { /* ignore */ }
      // v5.2 误反哨兵: 用户手动"还原" = 一次误反证据; "强制反色" = 一次误保证据。
      // 仅记录 + 提示, **不自动写规则**（自动写规则会放大一次点击的意图; 规则固化是用户在
      // 「本页已处理」列表里的显式选择）。同 src 24h 内还原 ≥2 次时给出一次说明性提示 ——
      // 该 src 的还原结论本就已由上面的 manualOverrides 持久化, 提示是为了让用户知道"为什么它不再反色"。
      try {
        let stem = '';
        try { stem = selectorStem(el); } catch (e2) { stem = ''; }
        if (overrideValue === 'restore') {
          const r = corrections.bump(profileKey(), 'falseInvert', src, stem);
          if (r && r.srcHits === 2) {
            showToast('这张图已按你的历史修正保持原色（24h 内已还原 2 次）');
          } else if (r && r.stemHits === 3) {
            showToast('这类元素你已还原 3 次 · 可在「本页已处理」里一键固化');
          }
        } else if (overrideValue === 'invert') {
          corrections.bump(profileKey(), 'falseKeep', src, stem);
        }
      } catch (err) { /* ignore */ }
      // v5.3 负反馈: 该元素若是被某条学习规则命中的, 用户的手动覆盖就是对该规则的否决 (design D-2)
      try {
        const rs = el.getAttribute && el.getAttribute('data-svi-rule-stem');
        if (rs && state.learnDemote !== false) {
          ruleLearner.demote(profileKey(), rs);
          el.removeAttribute('data-svi-rule-stem');
          showToast('已按你的修正下调该规则（' + rs + '）');
        }
      } catch (err) { /* ignore */ }
      // v5.3 形状先验来源: 手动结论是最可靠的跨站证据 (design D-4)
      try {
        const sig = shapeSignature(el);
        if (sig) shapeStore.bump(sig, overrideValue === 'invert' ? 'invert' : 'keep', profileKey());
      } catch (err) { /* ignore */ }
      // v5.3 自动收紧: 只在"用户还原"这一方向上考虑
      if (overrideValue === 'restore') maybeAutoCalibrate();
    }

    // v4.6: 同 src 兄弟元素同帧继承手动结论 (有界 24 个; fx 兄弟只切 fx-off, 不写滤镜标记)
    propagateManualToSiblings(origin, src, want) {
      let n = 0;
      const visit = (el) => {
        if (n >= 24 || !el || el === origin) return;
        try { if (getMediaSrc(el) !== src) return; } catch (e) { return; }
        try {
          if (el.getAttribute('data-svi-fx')) {
            if (want) el.removeAttribute('data-svi-fx-off');
            else el.setAttribute('data-svi-fx-off', 'true');
            el.setAttribute('data-svi-manual', want ? 'invert' : 'restore');
          } else {
            applyInvertState(el, want, 'manual');
            el.setAttribute('data-svi-manual', want ? 'invert' : 'restore');
          }
          n++;
        } catch (e) { /* ignore */ }
      };
      try {
        const root = document.body || document.documentElement;
        if (root && root.querySelectorAll) root.querySelectorAll('img, image, input[type="image" i], canvas, video').forEach(visit);
      } catch (e) { /* ignore */ }
      ShadowDomRegistry.forEachRoot((sr) => {
        try { sr.querySelectorAll('img, image, input[type="image" i], canvas, video').forEach(visit); } catch (e) { /* ignore */ }
      });
      if (n > 0) {
        try { StatsManager.count('manualSiblingSyncs'); } catch (e) { /* ignore */ }
      }
    }

    bindManualToggle() {
      document.addEventListener('click', (e) => {
        if (e.altKey && runtime.siteActive !== false) { // v4.0 站点挂起闸
          const target = this.resolveMediaFromEvent(e);
          if (target) {
            e.preventDefault();
            e.stopPropagation();
            // v5.0: Alt+Shift+点击 = 元素屏蔽开关 (hide); Alt+点击 = 反色开关 (现状, 语义不变)
            if (e.shiftKey && actionEnabled('hide')) {
              this.toggleHide(target);
              return;
            }
            this.toggleMediaOverride(target);
          }
        }
      }, true);
      // v5.0: 悬停目标跟踪 (Alt+M 元素遮罩的取法) —— capture + 只存引用, 零布局读取
      document.addEventListener('mouseover', (e) => {
        try { const _t = e.target as any; this.hoverTarget = (_t && _t.nodeType === 1) ? _t : null; } catch (err) { this.hoverTarget = null; }
      }, true);
      // v5.0: Shift+悬停 = 永久解除遮罩 (mask 的「可移动鼠标解除」升级档)
      document.addEventListener('mouseover', (e) => {
        if (!e.shiftKey || !actionEnabled('mask')) return;
        try {
          const _et = e.target as any; const el = _et && _et.nodeType === 1 ? _et : null;
          if (!el) return;
          const maskedEl = el.closest ? el.closest('[data-svi-masked]') : null;
          if (maskedEl) {
            ACTIONS.mask.revert(maskedEl);
            maskedEl.setAttribute('data-svi-manual-mask', 'clear');
            showToast('已永久解除该遮罩 (Shift+悬停)');
            return;
          }
          const region = el.closest ? el.closest('[data-svi-mask-region]') : null;
          if (region) {
            region.remove();
            showToast('已移除该区域遮罩 (Shift+悬停)');
          }
        } catch (err) { /* ignore */ }
      }, true);
      this.bindRegionMask();
    }

    // ===== v5.0 阶段 B: 元素动作 (hide / mask / dim) 的触发器 =====

    // 元素屏蔽开关。三态循环 (与 hide 动作的 scope 语义一致):
    //   未隐藏 → 临时隐藏 (session, 仅本会话) → 已隐藏时点击 = 恢复并落"手动不隐藏"表态
    //   已有"手动不隐藏"表态时再次点击 → 永久隐藏 (写学习规则, 同 stem 元素后续自动隐藏)
    toggleHide(target) {
      try {
        if (!target || typeof target.setAttribute !== 'function') return false;
        if (target.getAttribute('data-svi-hidden') !== null) {
          // 修序 (11-07, 与 toggleMask 同一族): 先落手动表态 'show' 再 revert ——
          //   旧顺序先 revert 会被仲裁里的旧 'hide' 表态翻回 invert, 元素永远恢复不了
          //   （该分支此前同样从未被真实触达 —— 依赖它的 Alt+Shift+点击三态循环的第二态）。
          target.setAttribute('data-svi-manual-hide', 'show');
          ACTIONS.hide.revert(target);
          this.sessionHidden.delete(target);
          showToast('已恢复显示 (Alt+Shift+点击)');
          return true;
        }
        const scope = target.getAttribute('data-svi-manual-hide') === 'show' ? 'rule' : 'session';
        ACTIONS.hide.apply(target, { scope: scope }, 'manual');
        target.setAttribute('data-svi-manual-hide', 'hide');
        recordProcessed(target, 'hide', 'manual'); // v5.2: 手动动作也进「本页已处理」列表 (但不入撤销栈)
        if (scope === 'rule') {
          try { ruleLearner.record(profileKey(), target, 'hide', true); } catch (e) { /* ignore */ }
          showToast('已永久屏蔽 (规则已记录，同结构元素后续自动屏蔽)');
        } else {
          this.sessionHidden.add(target);
          showToast('已临时屏蔽 · 再点一次恢复 · 第三次点=永久');
        }
        return true;
      } catch (e) { return false; }
    }

    // 取消本会话全部临时隐藏 (永久规则不在其内, 需在规则列表里删)
    restoreAllHidden() {
      let n = 0;
      for (const el of Array.from(this.sessionHidden) as any[]) {
        try {
          if (el && typeof el.getAttribute === 'function' && el.getAttribute('data-svi-hidden') === 'session') {
            // 修序 (11-07, 同族第三处): 先落 'show' 表态再 revert —— revert 的仲裁对手动
            //   结论幂等占优, 旧顺序先 revert 会读到旧 'hide' 表态把刚摘的 attr 打回去。
            el.setAttribute('data-svi-manual-hide', 'show');
            ACTIONS.hide.revert(el);
            n++;
          }
        } catch (e) { /* ignore */ }
        this.sessionHidden.delete(el);
      }
      showToast(n ? ('已恢复 ' + n + ' 个临时屏蔽元素') : '本页没有临时屏蔽的元素');
      return n;
    }

    // 元素遮罩开关 (Alt+M，目标 = 最近悬停元素)
    toggleMask(target) {
      try {
        if (!target || typeof target.setAttribute !== 'function') return false;
        if (target.getAttribute('data-svi-masked') !== null) {
          // 修序 (11-07, R15 家族解锁后首次可达的路径): 必须先落手动表态 'clear' 再 revert ——
          //   revert 内部走 arbitrate, 而仲裁对手动结论幂等占优; 旧顺序先 revert 会读到
          //   旧的 'mask' 表态, 把刚摘掉的 data-svi-masked 又原样打回去（开关语义从未生效）。
          //   on 路径不受影响 —— apply 的 reason 'manual' 在 ARBITRATE_BYPASS 内, 直写。
          target.setAttribute('data-svi-manual-mask', 'clear');
          ACTIONS.mask.revert(target);
          showToast('已取消遮罩 (Alt+M)');
          return true;
        }
        if (!maskPseudoAvailable(target)) {
          showToast('该元素已占用 ::after 伪元素，跳过遮罩（绝不改动站点 DOM）');
          return false;
        }
        ACTIONS.mask.apply(target, { style: state.maskStyle }, 'manual');
        target.setAttribute('data-svi-manual-mask', 'mask');
        recordProcessed(target, 'mask', 'manual'); // v5.2: 手动动作也进「本页已处理」列表 (但不入撤销栈)
        showToast('已加遮罩 · 悬停揭开 · Shift+悬停永久解除');
        return true;
      } catch (e) { return false; }
    }

    // 区域遮罩: 一次性武装拖拽 (刻意不复用 Alt+Shift+拖拽 —— 那个手势已被区域反色占用)
    armRegionMask() {
      if (!actionEnabled('mask')) { showToast('遮罩未启用（设置 → 元素动作）'); return false; }
      this.regionArmed = !this.regionArmed;
      showToast(this.regionArmed ? '请在页面上拖拽框选区域（Esc 取消）' : '已取消区域遮罩');
      return this.regionArmed;
    }

    cancelRegionMask() {
      if (!this.regionArmed) return false;
      this.regionArmed = false;
      showToast('已取消区域遮罩');
      return true;
    }

    addRegionMask(rect) {
      try {
        const node = document.createElement('div');
        node.className = 'svi-mask-region svi-mask-hoverable';
        node.setAttribute('data-svi-mask-region', '1');
        node.setAttribute('aria-hidden', 'true');
        node.style.left = Math.round(rect.left) + 'px';
        node.style.top = Math.round(rect.top) + 'px';
        node.style.width = Math.round(rect.width) + 'px';
        node.style.height = Math.round(rect.height) + 'px';
        (document.body || document.documentElement).appendChild(node);
        showToast('已加区域遮罩 · 悬停揭开 · Shift+悬停移除');
        return node;
      } catch (e) { return null; }
    }

    bindRegionMask() {
      let sel = null;
      let start = null;
      document.addEventListener('mousedown', (e) => {
        if (!this.regionArmed || e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        start = { x: e.clientX, y: e.clientY };
        try {
          sel = document.createElement('div');
          sel.className = 'svi-mask-select';
          (document.body || document.documentElement).appendChild(sel);
        } catch (err) { sel = null; }
      }, true);
      document.addEventListener('mousemove', (e) => {
        if (!this.regionArmed || !start || !sel) return;
        try {
          sel.style.left = Math.min(start.x, e.clientX) + 'px';
          sel.style.top = Math.min(start.y, e.clientY) + 'px';
          sel.style.width = Math.abs(e.clientX - start.x) + 'px';
          sel.style.height = Math.abs(e.clientY - start.y) + 'px';
        } catch (err) { /* ignore */ }
      }, true);
      document.addEventListener('mouseup', (e) => {
        if (!this.regionArmed || !start) return;
        const rect = {
          left: Math.min(start.x, e.clientX),
          top: Math.min(start.y, e.clientY),
          width: Math.abs(e.clientX - start.x),
          height: Math.abs(e.clientY - start.y),
        };
        try { if (sel) sel.remove(); } catch (err) { /* ignore */ }
        sel = null;
        start = null;
        this.regionArmed = false;
        if (rect.width < 8 || rect.height < 8) { showToast('区域过小，已取消'); return; }
        this.addRegionMask(rect);
      }, true);
    }

    processSvg(svg) {
      if (runtime.siteActive === false) return; // v4.0 站点挂起闸
      if (svg.hasAttribute('data-svi-checked')) return;
      svg.setAttribute('data-svi-checked', 'true');

      const w = svg.clientWidth || svg.width?.baseVal?.value || 0;
      const h = svg.clientHeight || svg.height?.baseVal?.value || 0;
      if (w < 24 || h < 24) return;

      const meta = ((svg.className?.baseVal || '') + ' ' + (svg.id || '')).toLowerCase();
      if (/(avatar|emoji|spin|loader)/.test(meta)) return;

      const rect = svg.querySelector('rect:first-child');
      if (rect) {
        const fill = (rect.getAttribute('fill') || '').toLowerCase();
        if (fill === '#fff' || fill === '#ffffff' || fill === 'white' || fill === 'rgb(255,255,255)') {
          applyInvertState(svg, true, 'pixel'); // v4.6: 写点收口
          return;
        }
      }

      if (window.getComputedStyle) {
        const styleBg = window.getComputedStyle(svg).backgroundColor;
        if (styleBg === 'rgb(255, 255, 255)' || styleBg === '#fff' || styleBg === '#ffffff') {
          applyInvertState(svg, true, 'pixel'); // v4.6: 写点收口
        }
      }
    }

    // 最终反色决策落点: 特效引擎接管 (content:url 部分反色) 或 CSS 滤镜属性
    // v4.6: 属性写点全部收口 applyInvertState (手动结论幂等占优, C2/C3)
    finalizeInvert(el, src, wantInvert) {
      // kill switch 生效中的图片: 保持原图 (既不走特效也不走 CSS 滤镜, 防双重处理)
      try {
        if (el.getAttribute && el.getAttribute('data-svi-fx') && el.getAttribute('data-svi-fx-off') === 'true') {
          applyInvertState(el, false, 'fx-mutex');
          return;
        }
      } catch (e) { /* ignore */ }
      const fx = this.fx;
      if (fx && fx.wantsFx(el, src)) {
        applyInvertState(el, false, 'fx-mutex');
        if (wantInvert || fx.modeAppliesToAll(el)) {
          return fx.enqueue(el, src, wantInvert) === 'queued';
        } else {
          fx.clearFor(el);
        }
        return false;
      }
      if (fx) fx.clearFor(el);
      // v6.2 区域渲染: 部分反色**接管**该元素的渲染 (元素本体不得再有滤镜)。
      //   顺序刻意在 fx 互斥之后: 用户显式配置的图片特效优先于自动区域分割 (design D4)。
      //   regionRenderTryMount 只在「开关开启 且 已有该元素的区域掩码」时才成功;
      //   任何失败 (无掩码 / 祖先截断 / 与滤镜互斥 / 无定位祖先 / 预算超限) 都**返回 false**,
      //   于是自然落回下面的整图路径 —— 这就是「绝不静默失效」的落地方式。
      const isImgTag = !!(el && String(el.tagName || '').toLowerCase() === 'img');
      const viewerTransformed = this.isViewerOrLightboxMedia(el) && this.hasActiveViewerTransform(el);
      const regionMask = (regionByElement && regionByElement.get(el)) || (src && regionBySrc && regionBySrc.get(String(src))) || null;
      // 0.7.2-rc.6: 严格按实际渲染尺寸与圆形徽章门控局部反色，严禁用 naturalWidth 冒充渲染尺寸，
      // 彻底杜绝 64x64 成就徽章/圆形头像/小图标被 16x16 粗网格或局部抠图切出狗牙锯齿
      let rw = 0;
      let rh = 0;
      try {
        const rect = (el && typeof el.getBoundingClientRect === 'function') ? el.getBoundingClientRect() : null;
        rw = Math.round((rect && rect.width) || (el && el.clientWidth) || 0);
        rh = Math.round((rect && rect.height) || (el && el.clientHeight) || 0);
      } catch (e) { /* ignore */ }
      const largeEnoughForRegion = Math.max(rw, rh) >= 180 && Math.min(rw, rh) >= 100;
      let isCircularBadge = false;
      if (rw > 0 && rh > 0 && Math.max(rw, rh) <= 220) {
        const aspect = rw / rh;
        if (aspect >= 0.8 && aspect <= 1.25) {
          try {
            const br = window.getComputedStyle(el).borderRadius || '';
            if (/%/.test(br)) {
              isCircularBadge = parseFloat(br) >= 40;
            } else {
              const px = parseFloat(br) || 0;
              isCircularBadge = px >= Math.min(rw, rh) * 0.4;
            }
          } catch (e) { /* ignore */ }
        }
      }
      const allowRegionPartial = largeEnoughForRegion && !isCircularBadge;
      // 满画幅人像/插画(无外缘纯浅底)禁止退回整图反色，除非用户手动强反
      if (wantInvert && regionMask && regionMask.portraitNoBackdrop && !(typeof manualStateFor === 'function' && manualStateFor(el) === true)) {
        wantInvert = false;
      }
      const scrimInfo = (src && this.scrimBySrc && this.scrimBySrc.get(src)) || null;
      if (wantInvert && scrimInfo && scrimInfo.isScrim && isImgTag && fx && typeof fx.gpuMatteAvailable === 'function' && fx.gpuMatteAvailable()) {
        // 半透明暗色遮罩白底/亮弹窗图片: 优先走 GPU 去遮罩分层真深色管线，避免整图反色把灰遮罩反成亮灰
        const scMask = regionMask || { gw: 16, gh: 16, coverage: 1, source: 'scrim', data: new Uint8Array(256).fill(1) };
        applyInvertState(el, false, 'gpu-matte');
        const gmRes = fx.enqueueGpuMatte(el, src, scMask, () => { applyInvertState(el, true, 'pixel'); }, scrimInfo);
        if (gmRes) {
          return gmRes === 'queued';
        }
      }
      if (wantInvert && allowRegionPartial && state.regionRender === true && regionMask && regionMask.source === 'region') {
        // 优先走硬件 GPU 像素级贴合抠图反色 (content:url 随浮图秀/灯箱缩放旋转 0px 延迟贴合，零狗牙)
        if (isImgTag && fx && typeof fx.gpuMatteAvailable === 'function' && fx.gpuMatteAvailable()) {
          applyInvertState(el, false, 'gpu-matte');
          const gmRes = fx.enqueueGpuMatte(el, src, regionMask, () => {
            if (viewerTransformed || !regionRenderTryMount(el, src)) applyInvertState(el, true, 'pixel');
          });
          if (gmRes) {
            return gmRes === 'queued';
          }
        }
        if (!viewerTransformed && regionRenderTryMount(el, src)) return false;
      } else if (wantInvert && allowRegionPartial && !viewerTransformed && regionRenderTryMount(el, src)) {
        return false;
      }
      if (!wantInvert) {
        // 0.7.2-rc.6: 高对比混合图 (如一半白底图表 + 一半深色图) 仅对中大型非圆形内容图 (>=180x100) 且真实白块 >=16% 启用 GPU 像素级抠图，
        // 若 GPU 抠图不可用/跨域失败则保持原图，绝不回退到 16x16 粗网格制造狗牙锯齿
        const isManualKeep = (typeof manualStateFor === 'function' && manualStateFor(el) === false);
        const m = !isManualKeep ? regionMask : null;
        if (!isManualKeep && allowRegionPartial && state.regionRender === true && m && m.source === 'region' && m.coverage >= 0.16) {
          if (isImgTag && fx && typeof fx.gpuMatteAvailable === 'function' && fx.gpuMatteAvailable()) {
            applyInvertState(el, false, 'gpu-matte');
            const gmRes = fx.enqueueGpuMatte(el, src, m, () => { regionRenderUnmount(el, 'gpu-fallback-keep'); });
            if (gmRes) {
              return gmRes === 'queued';
            }
          }
        }
        regionRenderUnmount(el, 'keep');
      }
      applyInvertState(el, wantInvert, 'pixel');
      return false;
    }

    // —— v3.1 决策快照与落点 ——

    // 记录最终决策 (decide-once): 同一 src 只允许记录一次;
    // 后续任何入口命中快照即同步应用, 绝不重算 (F3 根因修复)。
    // 例外1: force=true (手动覆盖是最高优先级决策源, 必须刷新既有快照,
    // 否则变更快路径会用旧决策覆盖用户显式选择)
    // 例外2 (v4.6 C4): provisional=true 标记档 B 临时结论 —— 元素本地证据升级
    // (占位图解码完成) 时允许权威结论 force 刷新; 同档输入绝不翻转。
    recordDecision(src: any, verdict: any, reason?: any, force?: any, provisional?: any) {
      if (!force && this.decisionBySrc.has(src)) return this.decisionBySrc.get(src);
      if (this.decisionBySrc.size >= this.maxDecisionSize) {
        this.decisionBySrc.delete(this.decisionBySrc.keys().next().value);
      }
      const d: any = { verdict, reason: reason || '', at: Date.now() };
      if (provisional) d.provisional = true;
      this.decisionBySrc.set(src, d);
      if (!provisional && verdict !== 'skip' && this._stemDecisions) {
        const stem = this.normalizeMediaStem(src);
        if (stem) {
          if (this._stemDecisions.size >= 1000) {
            this._stemDecisions.delete(this._stemDecisions.keys().next().value);
          }
          this._stemDecisions.set(stem, d);
        }
      }
      return d;
    }

    // 决策落点: 唯一允许写 data-svi-checked-src 的位置 (决策达成之后), 同时清除失败标记
    applyDecision(el: any, src: any, d?: any) {
      try {
        el.setAttribute('data-svi-checked-src', src);
        el.removeAttribute('data-svi-failed');
      } catch (e) { /* ignore */ }
      const asyncFxPending = this.finalizeInvert(el, src, d.verdict === 'invert') === true;
      // v5.5 + 0.7.2: 只有**权威结论且非异步 GPU/FX 渲染在途**才立即摘罩；
      //   若已投递异步 ImageFxEngine (gpu-matte / fx), 遮罩保持至 applyTo() 写入反色结果后同帧摘除，消除白闪。
      if (!isProvisionalDecision(d) && !asyncFxPending) {
        try { pendingMask.settle(el, d.reason || 'decision'); } catch (e) { /* ignore */ }
      }
      // v5.5: 记本站反色率 (供下次加载的"已知会反色"门使用)。写入走 1s 去抖。
      try { siteMediaStore.record(profileKey(), d.verdict === 'invert'); } catch (e) { /* ignore */ }
      try { Telemetry.recordDecision((d.verdict || 'keep') + ':' + (d.reason || 'auto')); } catch (e) { /* ignore */ }
      // v5.2: 会话处理日志 + 撤销栈 —— 仅记"动作确实被施加"的结论 (keep / skip 无可见状态可回退)
      if (d.verdict === 'invert') {
        recordProcessed(el, 'invert', d.reason, src);
        pushUndo({ el: el, src: src, actionId: 'invert', reason: d.reason, at: Date.now() });
      }
    }

    // 分析失败登记: 60s TTL 内不重试; 累计 3 次后由 decideImage 落为永久跳过决策
    markFailure(img, src) {
      const prev = this.failures.get(src) || { at: 0, count: 0 };
      prev.count += 1;
      prev.at = Date.now();
      this.failures.set(src, prev);
      try { img.setAttribute('data-svi-failed', String(prev.at)); } catch (e) { /* ignore */ }
      // v5.5: 判定失败**必须立即放行原图** —— 绝不允许"拿不到像素就把图藏起来"
      try { pendingMask.settle(img, 'failure'); StatsManager.count('maskSettleFailures'); } catch (e) { /* ignore */ }
    }

    // ==========================================
    // ===== v5.4 动图路径 (design §D-3 / §D-4 / §D-5) =====
    //   先廉价闸门, 命中才付全帧谱的代价。ImageDecoder 不可用 → 静默降级 (返回 null,
    //   行为与 v5.3 完全一致), 并记一次 animDecoderUnavailable 供面板说明。
    async analyzeAnimated(img, src) {
      try {
        if (state.animatedDetect === false) return null;
        if (typeof ImageDecoder !== 'function') {
          StatsManager.count('animDecoderUnavailable');
          return null;
        }
        this.animDecisions = this.animDecisions || new Map<any, any>();
        // 已判过的动图在 animRecheckMs 内不重解 —— 动图是唯一"同一 src 不同时刻答案可能不同"
        // 的媒体, 所以允许**有界复议一次** (过期后重解), 但绝不无界重算。
        const prev = this.animDecisions.get(src);
        const recheckMs = Math.max(5, Math.min(600, Number(state.animRecheckMs) || 30)) * 1000;
        if (prev && Date.now() - prev.at < recheckMs) {
          return { decision: prev.verdict, reason: prev.reason };
        }
        const probe = animatedProbe(img, { src: src });
        if (!probe.animated) return null;
        const blob = await gmFetchBlob(src);
        if (!blob) return null;
        const decoded = await this.decodeAnimatedSpectrum(blob, src);
        const ratios = Array.isArray(decoded) ? decoded : (decoded && decoded.ratios);
        const firstGrid = (decoded && decoded.firstGrid) || null;
        if (!ratios || !ratios.length) return null;
        const spec = animatedSpectrum(ratios, {
          threshold: (state.whiteThreshold || 60) / 100,
          allLightRatio: state.animAllLightRatio,
          policy: state.animMixedPolicy,
        });
        let verdict = spec.verdict === 'invert';
        let reason = spec.reason;
        // 精细抠图反色透传 (接轨 v0.7.2-rc.9 carve-light 薄亮框与 GPU matte):
        // 多帧动图即使整帧白占比未达整图阈值 (如白框卡片动图), 只要首帧能抠出局部亮区掩码,
        // 仍交给 RegionRenderEngine / GPU matte 局部反色。
        if ((state.regionSegment === true || state.regionRender === true) && firstGrid) {
          const rReason = regionReasonFor(img, firstGrid, src);
          if (rReason === 'region') {
            verdict = true;
            reason = 'region';
          }
        }
        this.animDecisions.set(src, { verdict: verdict, reason: reason, isRegion: reason === 'region', at: Date.now() });
        StatsManager.count('animDecoded');
        return { decision: verdict, reason: reason, spec: spec, probe: probe.reason, animated: true };
      } catch (e) {
        return null;
      }
    }

    // 解全帧谱。双预算: 帧数上限 (stride 抽帧, 不是只解前 N 帧) + 毫秒上限。
    async decodeAnimatedSpectrum(blob, src) {
      const cap = Math.max(4, Math.min(200, Number(state.frameSampleCap) || 60));
      const budget = Math.max(40, Math.min(300, Number(state.animDecodeBudgetMs) || 120));
      const t0 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
      const now = () => ((typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now());
      let decoder = null;
      const ratios = [];
      let firstGrid = null;
      try {
        const buf = await blob.arrayBuffer();
        const type = sniffImageMime(new Uint8Array(buf.slice(0, 64)), (blob && blob.type) || src || '');
        decoder = new ImageDecoder({ data: buf, type: type });
        if (decoder.tracks && decoder.tracks.ready) {
          try { await decoder.tracks.ready; } catch (e) { /* ignore */ }
        }
        const track = decoder.tracks && decoder.tracks[0];
        const count = (track && track.frameCount) || 0;
        // 0.7.2-rc.2 静态 .webp/.avif/.jxl 只有 1 帧，严禁走动图分支提前返回，必须落回静态像素+两层局部遮罩管线
        if (count <= 1) return null;
        const stride = animatedStride(count, cap);
        const canvas = document.createElement('canvas');
        canvas.width = 16;
        canvas.height = 16;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        const wantGrid = state.regionSegment === true || state.regionRender === true;
        const gridN = wantGrid ? Math.max(8, Math.min(32, Math.round(state.regionGridN || 16))) : 0;
        const gridCanvas = (wantGrid && gridN !== 16) ? document.createElement('canvas') : canvas;
        if (gridCanvas !== canvas) {
          gridCanvas.width = gridN;
          gridCanvas.height = gridN;
        }
        const gridCtx = (gridCanvas !== canvas)
          ? gridCanvas.getContext('2d', { willReadFrequently: true })
          : ctx;
        const prefs = getEvalPrefs();
        for (let i = 0; i < count; i += stride) {
          if (i > 0 && now() - t0 > budget) break; // 超预算: 至少保留首帧, 用已解帧出结论
          let frame = null;
          try {
            const res = await decoder.decode({ frameIndex: i });
            frame = res && res.image;
            if (!frame) continue;
            ctx.drawImage(frame, 0, 0, 16, 16);
            const data = ctx.getImageData(0, 0, 16, 16).data;
            const st = evaluateImagePixelStats(data, prefs);
            if (st && typeof st.lightRatio === 'number') ratios.push(st.lightRatio);
            if (wantGrid && !firstGrid && gridCtx) {
              if (gridCanvas !== canvas) gridCtx.drawImage(frame, 0, 0, gridN, gridN);
              const gData = (gridCanvas !== canvas)
                ? gridCtx.getImageData(0, 0, gridN, gridN).data
                : data;
              const g = regionCellGrid(gData, gridN, prefs);
              firstGrid = { gw: gridN, gh: gridN, cellLight: g.cells, ratio: regionGridRatio(g.cells, g.opaque) };
            }
          } catch (e) {
            /* 单帧解码失败跳过, 不影响其余帧 */
          } finally {
            try { if (frame && typeof frame.close === 'function') frame.close(); } catch (e2) { /* ignore */ }
          }
        }
      } catch (e) {
        return null;
      } finally {
        try { if (decoder && typeof decoder.close === 'function') decoder.close(); } catch (e) { /* ignore */ }
      }
      return { ratios, firstGrid };
    }

    // v3.1 统一决策管线 (R1/R2/R4) —— 唯一决策函数, 全部处理入口共用。
    // 优先级: 手动覆盖 > 元素规则(v3.3) > 学习规则 > 种子保护/强制反色 > 小元素门 + 策略门 > 像素分析。
    // decide-once: 决策一经达成即冻结 (decisionBySrc), 仅 clearCacheAndRescan 显式重置。
    // ==========================================
    async decideImage(img: any, src?: any, opts?: any) {
      if (!src) return;
      // 跳过其他浏览器扩展自身注入的 UI 图标/资源，避免影响第三方扩展界面
      if (/^(?:chrome|moz|edge|safari|safari-web)-extension:\/\//i.test(src)) {
        try { pendingMask.settle(img); } catch (e) { /* ignore */ }
        return;
      }
      const profile = getSiteProfile();
      if (state.imageInvert === false || profile.enabled === false || profile.imageInvert === false) return;
      // v4.6 本地优先 (档 B 通道): localOnly=true 只走规则前缀, 到像素门前止步 (R1/R3)
      const localOnly = !!(opts && opts.localOnly);

      // —— decide-once: 本元素该 src 已决 → 直接返回 ——
      try {
        if (img.getAttribute && img.getAttribute('data-svi-checked-src') === src) return;
      } catch (e) { /* ignore */ }

      // 1 / 1.5 覆盖段 —— v5.0: 经 SOURCES stage='override' 统一解析
      //   顺序不变: 手动覆盖记忆 (Alt+点击 的持久化决策) → 用户元素规则 (v3.3 显式配置)。
      //   手动覆盖刻意先于决策快照: 上一会话/他元素写入的覆盖必须压过本会话已落的快照决策。
      //   两者均为 force 刷新 (用户显式意图优先于既有快照)。
      const srcCtx = {
        src: src,
        elementRules: profile.elementRules,
        protect: profile.protect,
        forceInvert: profile.forceInvert,
      };
      const cov = resolveStage(img, srcCtx, 'override');
      if (cov) {
        this.applyDecision(img, src, this.recordDecision(src, cov.verdict, cov.reason, true));
        return;
      }

      // 1.6 v4.6 暗色遮罩上下文 (优先级: 元素规则之下、快照/学习/种子/像素之上):
      // 祖先暗色蒙层使合成观感已暗 —— 对本管线后续一切"自动反色"结论 (学习/种子强制/像素)
      // 施行否决, 改判 keep 并记原因 masked-dark (C1)。手动覆盖与元素规则不受影响 (用户
      // 显式意图最高)。仅对尚无快照的 src 计算一次 (C5 decide-once: 首轮吸收本元素几何
      // 证据入快照, 同 src 后续元素复用快照, 绝不重算不翻转)。
      const isViewerMedia = this.isViewerOrLightboxMedia(img);
      let maskCtx = null;
      if (!isViewerMedia && !this.decisionBySrc.has(src) && state.maskAware !== false) {
        maskCtx = maskedDarkContext(img);
      }
      const maskedVeto = () => {
        if (!(maskCtx && maskCtx.masked)) return false;
        StatsManager.count('maskedDarkKeeps');
        this.applyDecision(img, src, this.recordDecision(src, 'keep', 'masked-dark'));
        return true;
      };

      // —— 全局决策快照命中 ——
      // v4.6 C4 档位升级: 档 B 临时结论 (provisional, 占位期间的本地保守判定) 不早退 ——
      // 元素本地证据升级 (占位图解码完成) 属于新证据, 删除临时快照后按全管线重判;
      // 同档输入之间仍绝不翻转 (decide-once 语义不变)。
      const known = this.decisionBySrc.get(src);
      if (known) {
        if (isProvisionalDecision(known)) {
          this.decisionBySrc.delete(src);
        } else {
          this.applyDecision(img, src, known);
          return;
        }
      }

      // 2 / 3 / 3.5 / 4 规则段 —— v5.0: 经 SOURCES stage='rule' 统一解析
      //   顺序不变: 自学习规则 → 种子保护 → favicon 跳过 → 种子强制反色。
      //   (对比度: 学习规则命中 ≥ learnHits 生效, 优先于内置种子规则; 种子强制反色先于
      //    小元素/策略门 —— v3.1 顺序修复 F3, 使同一图片在任何通道得同一决策)
      const crule = resolveStage(img, srcCtx, 'rule');
      if (crule) {
        // v5.0 阶段 B: 元素级动作 (hide / mask) 的学习规则 —— 直接落对应执行器,
        // 不进反色决策管线。仍写一条 skip 决策, 让本元素不再被反复处理 (decide-once)。
        // 语义提示: 被规则遮罩/屏蔽的元素不会被反色 (遮罩/屏蔽优先于反色)。
        if (crule.actionId && crule.actionId !== 'invert') {
          applyResolvedAction(img, crule);
          this.applyDecision(img, src, this.recordDecision(src, 'skip', crule.actionId + '-rule'));
          return;
        }
        // v4.6 遮罩否决: 祖先暗色蒙层使合成观感已暗, 本段一切"自动反色"结论让位
        // (手动覆盖与元素规则不受影响 —— 它们属 override 段, 已在此前返回)
        if (crule.verdict === 'invert' && maskedVeto()) return;
        if (crule.reason === 'seed-force') {
          // 种子强制反色需预热结论缓存 (后续同 src 元素不再重算)
          if (this.cache.size >= this.maxCacheSize) {
            this.cache.delete(this.cache.keys().next().value);
          }
          this.cache.set(src, true);
        }
        this.applyDecision(img, src, this.recordDecision(src, crule.verdict, crule.reason));
        return;
      }

      // 5. 智能小元素门 (p0: 图标/徽章/重复贴图永不自动反色)
      const info = buildClassifyInfo(img, this.srcCount);
      const verdict = classifySmallElement(info);
      if (verdict.skip) {
        this.applyDecision(img, src, this.recordDecision(src, 'skip', verdict.reason));
        return;
      }

      // 5.5 通用视觉与语义先验 (浮图秀/灯箱放大媒体豁免骨架/策略跳过，确保点开放大必适配)
      if (!isViewerMedia) {
        const gPrior = genericMediaPrior(img);
        if (gPrior.hint === 'protect' && (gPrior.reason === 'round-avatar' || gPrior.reason === 'brand-logo')) {
          this.applyDecision(img, src, this.recordDecision(src, 'skip', 'generic-prior'));
          return;
        }
        if (gPrior.hint === 'diagram' && !info.contentContext) {
          info.contentContext = true;
        }

        // 6. 图片策略门: 中大型卡片/视频封面图 (非导航骨架, 即使位于多列视频网格) 放行进入像素亮度判定,
        // 由像素检测决定白底PPT/文档封面反色、彩色/暗色封面保持原样
        const minDim = Math.min(info.w | 0, info.h | 0);
        const isCoverMedia = !info.isChromeContext && (info.maxDim | 0) >= 140 && ((info.gridSiblings | 0) < 4 || minDim >= 80);
        if (!passesImagePolicy(info) && !isCoverMedia) {
          this.applyDecision(img, src, this.recordDecision(src, 'skip', 'policy'));
          return;
        }
      }

      // v4.6 本地优先 (档 B 止步门): 规则前缀全部未命中 → 绝不做像素分析 (R1: 不以网络为门);
      // 返回信号由档 B 调用方落本地保守结论 (keep; 绝不凭 cssContext 反色 —— design §5 约束)
      if (localOnly) return { localOnly: true };

      // 7. 分析失败有界重试 (R2): 60s TTL 内静默 (未决); 累计 ≥3 次 → 永久跳过决策。
      //    位置刻意晚于全部确定性门 (覆盖/学习/种子/小元素/策略), 绝不阻塞更优先的决策来源
      const fail = this.failures.get(src);
      if (fail) {
        if (Date.now() - fail.at < 60000) return;
        if (fail.count >= 3) {
          StatsManager.count('imageAnalysisFailures');
          this.applyDecision(img, src, this.recordDecision(src, 'skip', 'analysis-failed'));
          return;
        }
      }

      // 7.5 v5.4 动图路径: 先廉价闸门, 命中才付全帧谱的代价。
      //     位置在"档 B 止步门"之后 —— 动图需要取字节, 不参与本地优先的保守判定;
      //     ImageDecoder 不可用时静默降级为静态判定 (返回 null), 行为与 v5.3 一致。
      const anim = await this.analyzeAnimated(img, src);
      if (anim) {
        if (this.cache.size >= this.maxCacheSize) {
          this.cache.delete(this.cache.keys().next().value);
        }
        this.cache.set(src, anim.decision);
        this.applyDecision(img, src, this.recordDecision(src, anim.decision ? 'invert' : 'keep', anim.reason));
        return;
      }

      // 8. 像素分析 (结论缓存命中 → 直接落决策, 不再重算; in-flight 去重: 同 src
      //    并发入口共享一次分析 —— eager/IO/补扫同时触达同一图片时绝不重复解码)
      if (this.cache.has(src)) {        const isLight = this.cache.get(src);
        if (isLight && maskedVeto()) return; // v4.6: 遮罩否决 (缓存像素判定为亮时仍需过蒙层上下文)
        // v6.0: 缓存快路径只**查**区域掩码表决定来源标签, 不构建 (见 regionReasonFor)
        this.applyDecision(img, src, this.recordDecision(src, isLight ? 'invert' : 'keep', regionReasonFor(img, null, src)));
        return;
      }

      let r;
      const inflightJob = this.inflightSrcs.get(src);
      if (inflightJob) {
        r = await inflightJob;
      } else {
        // v6.0: 区域模式开启时才多要一份逐格网格 (wantGrid) —— 关闭时采样尺寸与返回形状不变
        const job = analyzeSrc(src, img, getEvalPrefs(), state.regionSegment === true || state.regionRender === true);
        this.inflightSrcs.set(src, job);
        try {
          r = await job;
        } finally {
          this.inflightSrcs.delete(src);
        }
      }
      // 解码期间元素被移除/换源: 本次结果作废 (下次入口按新 src 重新进入管线)
      try {
        if (getMediaSrc(img) !== src) return;
      } catch (e) { /* ignore */ }
      if (!r || !r.ok) {
        // 网络或格式异常: 不落决策 (未决), 记录失败 TTL 防抖 (≤3 次, 之后永久跳过)
        // v6.0: 区域模式下的降级必须**可观测** (design §10) —— 记原因 + 计数, 且不写掩码缓存
        //   (失败多半是暂时的, 锁进缓存会让它一直失败)。行为与整图路径一致: 仍然是"未决不反色"。
        if (state.regionSegment === true) {
          regionMaskTake(null, { key: regionMaskKeyFor(img), degradeReason: (r && r.fail) || 'decode' });
        }
        this.markFailure(img, src);
        return;
      }

      // v4.6 竞态复核: await 期间落盘的更高优先级决策 (手动覆盖等) 不可被像素结论覆盖;
      // 档 B 临时结论 (provisional) 让位于像素权威结论 —— 档位升级的最终落点 (C4)
      if (state.regionRender === true && r.grid) {
        try {
          const rMask = regionMaskTake(r.grid, { key: regionMaskKeyFor(img) });
          if (rMask) {
            if (regionByElement) regionByElement.set(img, rMask);
            if (regionBySrc && src) regionBySrc.set(src, rMask);
          }
        } catch (e) { /* ignore */ }
      }
      const raced = this.decisionBySrc.get(src);
      if (raced) {
        if (!isProvisionalDecision(raced)) {
          this.applyDecision(img, src, raced);
          return;
        }
        this.decisionBySrc.delete(src);
      }

      if (this.cache.size >= this.maxCacheSize) {
        this.cache.delete(this.cache.keys().next().value);
      }
      this.cache.set(src, r.isLight);
      if (r.scrim && r.scrim.isScrim) {
        if (this.scrimBySrc.size >= this.maxCacheSize) {
          this.scrimBySrc.delete(this.scrimBySrc.keys().next().value);
        }
        this.scrimBySrc.set(src, r.scrim);
      } else if (this.scrimBySrc && this.scrimBySrc.has(src)) {
        this.scrimBySrc.delete(src);
      }
      StatsManager.count('imagesAnalyzed');

      // v4.3 智能纠错 (sanity 门): 分类为"浅色"但整体平均亮度证据不足 —— 典型如大面积深色
      // 主体混白色底被白占比阈值误判 —— 绝不自动反色, 从源头消灭"反成错误白"
      if (r.isLight && typeof r.meanLum === 'number' && r.meanLum >= 0 && r.meanLum < 96) {
        this.cache.set(src, false);
        this.applyDecision(img, src, this.recordDecision(src, 'keep', 'sanity-dark'));
        return;
      }

      // v4.5 透明底守护: 大量透明像素的"浅色"判定 —— 透明底图形 (站点 logo/徽标/图标) 是为
      // 其所在背景设计的, 反色后必然破坏 (黑字变白字隐身 / 品牌色相翻转)。真实白底文档图是
      // 不透明的。透明占比 ≥60% 一律保持原样 (Alt+点击仍可手动反色)。
      if (r.isLight && typeof r.opaqueRatio === 'number' && r.opaqueRatio < 0.4) {
        this.cache.set(src, false);
        this.applyDecision(img, src, this.recordDecision(src, 'keep', 'transparent-light'));
        return;
      }

      if (r.isLight && maskedVeto()) return; // v4.6: 遮罩否决 (合成观感已暗, 不反色; 不入复检网避免翻转)

      // v6.0 阶段 6 接缝: 区域模式开启且掩码有效 → 来源标签记为 'region' (结论不变, 不渲染)
      this.applyDecision(img, src, this.recordDecision(src, r.isLight ? 'invert' : 'keep', regionReasonFor(img, r.grid, src)));

      // v4.3 智能纠错 (复检网): 像素反色决策限时复检 —— 分类翻转则改写缓存/作废旧快照并重扫,
      // "反错的白色"不再永远错下去 (有界: 每源至多一次, 队列上限 12)
      if (r.isLight) this.queueRecheck(src);
    }

    // v4.3: 像素反色决策的限时复检 (有界自愈; 每源至多一次)
    queueRecheck(src) {
      if (!this._recheckQueue) {
        this._recheckQueue = [];
        this._rechecked = new Set<any>();
      }
      if (this._rechecked.has(src) || this._recheckQueue.length >= 12) return;
      this._rechecked.add(src);
      this._recheckQueue.push(src);
      if (this._recheckTimer) return;
      this._recheckTimer = setTimeout(() => {
        this._recheckTimer = null;
        const batch = this._recheckQueue.splice(0, this._recheckQueue.length);
        requestIdle(() => { this.runRecheck(batch); }, 2000);
      }, 6000);
    }

    async runRecheck(srcs) {
      for (const src of srcs) {
        if (runtime.siteActive === false) return;
        const old = this.decisionBySrc.get(src);
        // v6.0: 区域来源同样是「像素反色」, 一并纳入复检网 (否则开了区域模式后自愈覆盖会留缺口)
        if (!old || (old.reason !== 'pixel' && old.reason !== 'region') || old.verdict !== 'invert') continue;
        let r = null;
        try { r = await analyzeSrc(src, null, getEvalPrefs()); } catch (e) { continue; }
        if (!r || !r.ok) continue;
        // 证据可信门: 透明占比过高的样本 (典型: SVG 透明底只剩深色线条) 亮度均值不可信, 不改判
        if (!(typeof r.opaqueRatio === 'number' && r.opaqueRatio >= 0.5)) continue;
        const stillLight = r.isLight && !(typeof r.meanLum === 'number' && r.meanLum >= 0 && r.meanLum < 96);
        if (stillLight) continue;
        // 判定翻转: 改写缓存, 作废旧快照 (下次进入管线重判), 摘标记让引擎重扫该元素
        this.cache.set(src, false);
        this.decisionBySrc.delete(src);
        // v5.2: 在「本页已处理」列表上标记这次复检改判 (面板置顶 5s 显示, 让"脚本自己发现自己反错了"可见)
        try {
          const now = Date.now();
          for (const h of processedLog.items) {
            if (h.src === src) { h.rechecked = true; h.recheckedAt = now; }
          }
        } catch (e2) { /* ignore */ }
        let n = 0;
        try {
          document.querySelectorAll('[data-svi-checked-src]').forEach((el) => {
            if (getMediaSrc(el) !== src) return;
            el.removeAttribute('data-svi-checked-src');
            el.removeAttribute('data-svi-inverted');
            el.removeAttribute('data-svi-fx');
            if (n < 20) {
              this.observe(el);
              n++;
            }
          });
        } catch (e) { /* ignore */ }
        StatsManager.count('verdictRechecks');
      }
    }

    // 处理入口 (IO / eager / 变更 flush 共用): 就绪判定 + 晚加载 load 事件驱动 (有界, 无悬挂状态)
    async processImage(img) {
      if (runtime.siteActive === false) return; // v4.0 站点挂起闸
      const src = getMediaSrc(img);
      if (!src) return;

      // 「已决」早退 —— 但**临时结论 (provisional) 不算已决**: 它允许被更权威的来源升级
      //   (既有语义: 档 B 临时结论由 IO/eager 升级; 09-29 起也允许被「原图链接」继承升级)
      let cur = null;
      try { cur = this.decisionBySrc.get(src) || null; } catch (e) { cur = null; }
      try {
        if (img.getAttribute && img.getAttribute('data-svi-checked-src') === src && !isProvisionalDecision(cur)) return;
      } catch (e) { /* ignore */ }

      const profile = getSiteProfile();
      if (state.imageInvert === false || profile.enabled === false || profile.imageInvert === false) return;

      // 09-29 (viewer-plugin-adapt R3.2): 「原图链接」视觉同一性继承。
      //   看图类插件 (浮图秀 / Imagus / HoverZoom 等) 的通用约定是
      //   `<a href="原图.ext"><img 缩略图></a>`, 而浮层展示的就是那个 href。
      //   缩略图与浮层是**同一张图** → 缩略图已有权威结论时直接继承, 于是:
      //     ① 不必等原图自己的字节 (网络慢时省掉一次下载 —— 实测 382~535ms 就花在这);
      //     ② 不必跨域取图 (扩展形态拿不到跨域字节时, 也仍能反色)。
      //   继承结论标 provisional: 真像素到达后仍由 attachPendingWake 升级覆盖, 不锁死。
      if ((!cur || isProvisionalDecision(cur)) && this.inheritFromOriginalLink(img, src)) return;

      // v4.6 回退开关: localFirstDecide=false → v4.5 旧行为 (未解码挂 load 等网络, 无本地保守判定)
      if (state.localFirstDecide === false) {
        const ready = (img.complete !== undefined)
          ? (img.complete && (img.naturalWidth > 0 || !img.getAttribute('src')))
          : true;
        if (ready || typeof img.addEventListener !== 'function') {
          await this.decideImage(img, src);
        } else {
          img.addEventListener('load', () => {
            this.decideImage(img, getMediaSrc(img));
          }, { once: true });
          img.addEventListener('error', () => {
            this.markFailure(img, src);
          }, { once: true });
        }
        return;
      }

      // —— v4.6 本地优先三档分派 (R1/R2/R3): 网络语义的 load 仅作档位升级增强通道 ——
      const ev = localEvidence(img);
      if (ev.tier === 'A' || typeof img.addEventListener !== 'function') {
        // 档 A (像素可读) → 既有统一决策管线
        await this.decideImage(img, src);
        return;
      }

      if (ev.tier === 'B') {
        // 档 B (布局盒已知 / 像素未解码, 典型: 占位图、懒加载未达):
        // 立即用本地证据出保守结论, 绝不等网络 (弱网抢先主路径)
        const known = this.decisionBySrc.get(src);
        if (known && !isProvisionalDecision(known)) {
          this.applyDecision(img, src, known); // 已有权威结论 → 直接继承
          this.registerPending(img, src);
          return;
        }
        // 规则结论 (手动/元素/学习/种子) 不依赖像素, 可在字节交付前落地 (decide-once 同序)
        await this.decideImage(img, src, { localOnly: true });
        const decided = this.decisionBySrc.get(src);
        if (!decided) {
          // 无规则可依 → 本地上下文保守结论: keep (绝不凭 cssContext 反色, design §5)
          const reason = (ev.inlineHint.width != null || ev.inlineHint.height != null)
            ? 'local-inline-hint' : 'local-context';
          this.applyDecision(img, src, this.recordDecision(src, 'keep', reason, false, true));
        }
        this.registerPending(img, src);   // 等 load 升级档 A (一次性监听, 无悬挂状态)
        this.attachPendingWake(img, src);
        return;
      }

      // 档 C (连布局都没有): 只登记不判定 (C3: 不写 checked-src / 不落快照),
      // 由 load / IO 交叉 / Mutation 事件自然唤醒重判
      this.registerPending(img, src);
      this.attachPendingWake(img, src);
    }

    // 09-29 (R3.2) 「原图链接」继承: 只读 DOM + 有界扫描, 无新增全局状态、无持久化。
    //   信号 = 文档内存在 `a[href]` 且其绝对 href **逐字符等于**本元素的 src;
    //   取该链接内部媒体的**权威**结论作为继承源。命中即返回 true (已落决策)。
    //   刻意不继承的情形 (宁可慢不可错):
    //     · 链接内媒体无结论 / 结论是 provisional / 结论是 skip (多半是"小图标/骨架"判断)
    //     · 本元素或链接内媒体是 <video> (视频缩略图 ≠ 视频帧, 视觉同一性不成立)
    inheritFromOriginalLink(img, src) {
      try {
        const tag = String(img.tagName || '').toLowerCase();
        if (tag === 'video') return false;
        const cur = this.decisionBySrc.get(src);
        // 已经是继承来的 → 不重复继承 (幂等, 省掉一次有界扫描)
        if (cur && cur.reason === 'overlay-inherit') return false;
        const root = document.body || document.documentElement;
        if (!root || !root.querySelectorAll) return false;
        const links = root.querySelectorAll('a[href]');
        const cap = Math.min(links.length, 400);   // 有界: 长页面不无界扫描
        for (let i = 0; i < cap; i++) {
          const a = links[i] as any;
          let href = '';
          try { href = a.href || ''; } catch (e) { continue; }
          if (href !== src) continue;
          let thumb = null;
          try { thumb = a.querySelector('img, image, input[type="image" i]'); } catch (e) { thumb = null; }
          if (!thumb) return false;
          if (String(thumb.tagName || '').toLowerCase() === 'video') return false;
          const ts = getMediaSrc(thumb);
          if (!ts || ts === src) return false;
          const d = this.decisionBySrc.get(ts);
          if (!d || isProvisionalDecision(d) || d.verdict === 'skip') return false;
          const rec = this.recordDecision(src, d.verdict, 'overlay-inherit', true, true);
          this.applyDecision(img, src, rec);
          this.registerPending(img, src);
          this.attachPendingWake(img, src);
          StatsManager.count('overlayInherits');
          return true;
        }
        // 扩展匹配 1: CDN 缩略图词干归一化命中 (浮图秀/灯箱加载原图 URL 与缩略图同词干)
        const stem = this.normalizeMediaStem(src);
        if (stem && this._stemDecisions && this._stemDecisions.has(stem)) {
          const sd = this._stemDecisions.get(stem);
          if (sd && !isProvisionalDecision(sd) && sd.verdict !== 'skip') {
            const rec = this.recordDecision(src, sd.verdict, 'overlay-inherit', true, true);
            this.applyDecision(img, src, rec);
            this.registerPending(img, src);
            this.attachPendingWake(img, src);
            StatsManager.count('overlayInherits');
            return true;
          }
        }
        // 扩展匹配 2: 浮图秀/灯箱刚弹出时继承最近 2.5s 内悬停/点击的缩略图权威结论 (标 provisional，解码后自动复核升级)
        if (this.isViewerOrLightboxMedia(img) && this._lastInteracted && (Date.now() - this._lastInteracted.at <= 2500)) {
          const li = this._lastInteracted;
          if (li.verdict && li.verdict !== 'skip' && li.src !== src) {
            const rec = this.recordDecision(src, li.verdict, 'overlay-inherit', true, true);
            this.applyDecision(img, src, rec);
            this.registerPending(img, src);
            this.attachPendingWake(img, src);
            StatsManager.count('overlayInherits');
            return true;
          }
        }
      } catch (e) { /* ignore */ }
      return false;
    }

    // —— v4.6 档 B/C pending 登记表 (有界 LRU ≤500; 可被 load / IO / Mutation 唤醒重判) ——
    registerPending(el, src) {
      if (!this.pendingEls) this.pendingEls = new Map<any, any>();
      if (this.pendingEls.has(el)) this.pendingEls.delete(el);
      else if (this.pendingEls.size >= 500) {
        this.pendingEls.delete(this.pendingEls.keys().next().value);
      }
      this.pendingEls.set(el, { src, at: Date.now() });
    }

    wakePending(el) {
      if (!this.pendingEls) return null;
      const rec = this.pendingEls.get(el) || null;
      if (rec) this.pendingEls.delete(el);
      return rec;
    }

    // 档位升级唤醒 (v4.6): load = 新证据到达 → 清 B 档标记后按全管线重判;
    // error = 失败登记 (有界重试)。均为一次性监听, 无长期悬挂。
    attachPendingWake(img, src) {
      if (typeof img.addEventListener !== 'function') return;
      img.addEventListener('load', () => {
        this.wakePending(img);
        try {
          if (img.getAttribute && img.getAttribute('data-svi-checked-src') === src) {
            img.removeAttribute('data-svi-checked-src');
          }
        } catch (e) { /* ignore */ }
        this.processImage(img);
      }, { once: true });
      img.addEventListener('error', () => {
        this.wakePending(img);
        this.markFailure(img, src);
      }, { once: true });
      // 若在挂载 load 监听瞬间图片已同步完成解码，立即排微任务升级档 A，避免永久卡死在档 B provisional
      try {
        if (img.complete && img.naturalWidth > 0) {
          Promise.resolve().then(() => {
            if (!img.isConnected) return;
            const curSrc = getMediaSrc(img);
            if (curSrc !== src) return;
            const d = this.decisionBySrc.get(src);
            if (d && !isProvisionalDecision(d)) return;
            this.wakePending(img);
            try { if (img.getAttribute('data-svi-checked-src') === src) img.removeAttribute('data-svi-checked-src'); } catch (e) { /* ignore */ }
            this.processImage(img);
          });
        }
      } catch (e) { /* ignore */ }
    }
  }

