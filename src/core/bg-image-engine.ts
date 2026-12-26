import { state } from './state-prefs.ts';
import { ACTIONS, applyResolvedAction, extractCssUrls, getMediaSrc, loadImageEl, maskedDarkContext, requestIdle, resolveElementAction, resolveStage } from './utils-actions.ts';
import { getSiteProfile } from './site-rules.ts';
import { ShadowDomRegistry } from './shadow-dom.ts';
import { analyzeSrc, buildBgGuardInfo, getEvalPrefs, passesCoverGuard } from './image-pixels.ts';
import { mediaDominanceActive } from './video-fx-engine.ts';
import { StatsManager } from './stats-manager.ts';

  // ==========================================
  // 18. 背景图反色引擎 (BgImageEngine - B站评论缩略图等 background-image 元素)
  // ==========================================
  export class BgImageEngine {
    [key: string]: any;
    constructor() {
      this.cache = new Map<any, any>();       // url → isLight (每 URL 缓存)
      this.failed = new Map<any, any>();      // url → 失败时间戳 (TTL 60s)
      this.waitingEls = new Map<any, any>();  // url → 等待判定结果的元素集合 (判定后立即回填)
      this.inflight = new Set<any>();
      this.elLastUrl = new WeakMap();
      this.pendingNodes = new Set<any>();
      this.flushTimer = null;
      this.sweepTimer = null;
      this.lastSweep = 0;
      this.init();
    }

    candidateSelector() {
      const parts = ['[style*="background"]'];
      const profile = getSiteProfile();
      if (profile && Array.isArray(profile.bgImageSelectors)) {
        for (const sel of profile.bgImageSelectors) {
          if (sel && typeof sel === 'string') parts.push(sel);
        }
      }
      return parts.join(',');
    }

    // 站点档案里**显式声明**的 bgImageSelectors 命中判定 (v0.6.7: 声明式意图优先于启发式豁免)。
    // 刻意只测这份清单, **不**把 candidateSelector() 的另一半 ([style*="background"] 泛化发现)
    // 混进来 —— 泛化发现正是守卫要拦的那一类, 混入会让守卫永不生效。
    matchesDeclaredSelector(el) {
      try {
        const profile = getSiteProfile();
        const list = (profile && Array.isArray(profile.bgImageSelectors)) ? profile.bgImageSelectors : null;
        if (!list || !list.length) return false;
        for (const sel of list) {
          if (!sel || typeof sel !== 'string') continue;
          try { if (el.matches(sel)) return true; } catch (e) { /* 非法选择器按未命中 */ }
        }
      } catch (e) { /* ignore */ }
      return false;
    }

    init() {
      try {
        this.mo = new MutationObserver((records) => this.onMutations(records));
        this.mo.observe(document.documentElement || document.body, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ['style']
        });
      } catch (e) { /* ignore */ }
      this.scheduleSweep();
    }

    onMutations(records) {
      for (const m of records) {
        if (m.type === 'childList') {
          for (const node of m.addedNodes) {
            if (node.nodeType === 1) this.pendingNodes.add(node);
          }
        } else if (m.type === 'attributes') {
          if (m.target && m.target.nodeType === 1) this.pendingNodes.add(m.target);
        }
      }
      if (this.pendingNodes.size) {
        clearTimeout(this.flushTimer);
        this.flushTimer = setTimeout(() => this.flushPending(), 100); // ≤100ms 合并处理
      }
    }

    flushPending() {
      if (document.hidden) {
        this.flushTimer = setTimeout(() => this.flushPending(), 1500);
        return;
      }
      const nodes = Array.from(this.pendingNodes);
      this.pendingNodes.clear();
      let sel = '';
      try { sel = this.candidateSelector(); } catch (e) { return; }
      for (const node of nodes as any[]) {
        try {
          if (sel && node.matches && node.matches(sel)) this.processEl(node);
          if (sel && node.querySelectorAll) node.querySelectorAll(sel).forEach((el) => this.processEl(el));
        } catch (e) { /* ignore */ }
      }
    }

    scheduleSweep() {
      requestIdle(() => this.tick(), 1500);
    }

    tick() {
      if (!document.body) return; // 页面未就绪或已离开
      // 媒体主导 (全屏/大尺寸播放视频) 时挂起背景图扫描, 恢复需持续 10s 非主导
      if (!document.hidden && !mediaDominanceActive()) this.sweep();
      this.sweepTimer = setTimeout(() => this.tick(), 5000); // 每 5s 至多一次
    }

    sweep() {
      const now = Date.now();
      if (now - this.lastSweep < 4500) return;
      this.lastSweep = now;
      try {
        const bgr = window.__svi && window.__svi.engines ? window.__svi.engines.bgReplace : null;
        if (bgr && typeof bgr.applyPartialRules === 'function') bgr.applyPartialRules(); // v4.3 局部改色随扫同步
      } catch (e) { /* ignore */ }
      let sel = '';
      try { sel = this.candidateSelector(); } catch (e) { return; }
      if (!sel) return;
      let els: any = [];
      try { els = document.body.querySelectorAll(sel); } catch (e) { return; }
      const cap = Math.min(els.length, 1500); // 全量扫描元素预算
      for (let i = 0; i < cap; i++) {
        this.processEl(els[i]);
      }
      // Shadow DOM 有界扫描 (≤20 根, ≤1000 元素)
      let processed = 0;
      ShadowDomRegistry.forEachRoot((sr) => {
        if (processed >= 1000) return;
        try {
          const inner = sr.querySelectorAll(sel);
          const n = Math.min(inner.length, 1000 - processed);
          for (let i = 0; i < n; i++) {
            this.processEl(inner[i]);
            processed++;
          }
        } catch (e) { /* ignore */ }
      });
    }

    processEl(el) {
      if (!el || el.nodeType !== 1) return;
      const profile = getSiteProfile();
      if (state.imageInvert === false || profile.enabled === false || profile.imageInvert === false) return;

      let bg = '';
      try {
        bg = window.getComputedStyle(el).backgroundImage || '';
      } catch (e) {
        return;
      }
      if (!bg || bg.indexOf('url(') === -1) return;

      // v5.0 A13: 覆盖段 (手动结论 + 用户元素规则) 统一经 SOURCES 解析 ——
      // 本引擎不再自带窄链 (原 manualStateFor(el) + firstMatchingElementRule(el, …) 两处读点
      // 已收口进 SOURCES)。顺序与原来逐字一致: 元素属性手动结论 → src 键手动结论 → 元素规则
      // (manualStateFor 本身即"属性 ∪ src 键", 拆成 manualElement + manual 两条来源后顺序不变)。
      // ctx.src 用 getMediaSrc(el): 与原 manualStateFor 的 src 键回退取值方式相同。
      let ctxSrc = '';
      try { ctxSrc = getMediaSrc(el); } catch (e) { ctxSrc = ''; }
      const cov = resolveStage(el, { src: ctxSrc, elementRules: profile.elementRules }, 'override');
      if (cov) {
        if (cov.action === 'recolor') {
          // 'recolor' 不属 ACTIONS (局部改色由 backgroundReplace 引擎处理), 保持原分支
          try {
            const bgr = window.__svi && window.__svi.engines ? window.__svi.engines.bgReplace : null;
            if (bgr && typeof bgr.partialTag === 'function') bgr.partialTag(el);
          } catch (e) { /* ignore */ }
        } else if (cov.verdict === 'invert') {
          ACTIONS.bgInvert.apply(el, null, cov.reason);
        } else {
          ACTIONS.bgInvert.revert(el);
        }
        return;
      }

      // v5.0 阶段 B: 元素级动作规则 (hide / mask) —— 背景元素同样适用。
      // 刻意只取元素级动作: 把 invert 家族的 rule 段 (种子保护 / 强制反色) 也引进来
      // 会改变本引擎既有判定, 属另一件事, 不在本阶段夹带。
      const eact = resolveElementAction(el);
      if (eact) {
        applyResolvedAction(el, eact);
        return;
      }

      // 元素门槛: 渲染尺寸 ≥ 32×32
      const w = el.clientWidth || 0;
      const h = el.clientHeight || 0;
      if (w > 0 && h > 0 && (w < 32 || h < 32)) return;

      const urls = extractCssUrls(bg);
      if (!urls.length) return;

      // v0.6.7: 封面/骨架豁免 —— 与 <img> 路径**同源** (passesCoverGuard 唯一定义处)。
      // 本引擎此前只有上面那道 ≥32×32 尺寸门, 于是卡片封面 / 网格缩略图 / 页面骨架装饰
      // (中文站点普遍用 background-image 渲染) 一律按像素亮暗直接整张反色, 与 <img> 路径
      // "封面与页面骨架跳过" 的策略完全不一致 —— 同一张图换个渲染方式结论就翻。
      //
      // **声明式优先**: 命中站点档案 bgImageSelectors 说明该站显式声明"这些背景图就是要反的"
      // (如 B站评论缩略图 .b-img__inner), 显式意图压过启发式豁免。
      // 位置刻意在"已确认本元素确有背景图"之后: 纯装饰元素不白付检测开销。
      if (!this.matchesDeclaredSelector(el)) {
        let firstAbs = urls[0];
        try { firstAbs = new URL(urls[0], location.href).href; } catch (e) { /* 相对 URL 失败则原样 */ }
        // decide-once: 同一元素同一 URL 已体检过 → 直接返回 (既省 DOM 读取, 也避免计数重复 ——
        // 合批刷新与补扫可能在同一批里二次触达同一元素)
        if (this.elLastUrl.get(el) === firstAbs) return;
        const g = buildBgGuardInfo(el, firstAbs);
        // 头像/图标目录特征: 与 <img> 路径的 META_ICON_RE 同义; 正文上下文不套用 (同 classifySmallElement 的例外)
        const metaIconReject = g.metaIcon && !g.contentContext;
        const isLargeBgCover = w >= 140 && h >= 80 && !g.metaIcon;
        const coverBlocked = state.imagePolicy !== 'aggressive' && !passesCoverGuard(g) && !isLargeBgCover;
        if (metaIconReject || coverBlocked) {
          StatsManager.count('bgCoverGuarded');
          // decide-once (与 <img> 路径同语义): 同一元素同一 URL 不再重复体检
          this.elLastUrl.set(el, firstAbs);
          return;
        }
      }

      for (const raw of urls) {
        let abs = raw;
        try { abs = new URL(raw, location.href).href; } catch (e) { continue; }
        if (/^data:/i.test(abs)) continue;
        if (this.elLastUrl.get(el) === abs) return; // 该元素此 URL 已处理过

        const decision = this.decideUrl(abs);
        if (decision === null) {
          // 未知 (分析中/失败): 挂起等待, 判定落定后立即回填
          if (!this.waitingEls.has(abs)) this.waitingEls.set(abs, new Set<any>());
          this.waitingEls.get(abs).add(el);
          continue;
        }

        this.elLastUrl.set(el, abs);
        if (decision === true) {
          // v4.6 暗色遮罩上下文否决 (元素级事实, 在 URL 判定之后、打标之前生效):
          // 祖先暗色蒙层下合成观感已暗, 不再对背景图施加反色滤镜。
          // 仅对"将反色"的元素调用 (暗图/跳过路径零额外开销); elLastUrl 已先行登记,
          // 本元素此 URL 不会重复评估 (decide-once 与主判定路径一致)。
          if (state.maskAware !== false) {
            let mctx = null;
            try { mctx = maskedDarkContext(el); } catch (e) { /* 保守放行 */ }
            if (mctx && mctx.masked) {
              StatsManager.count('maskedDarkKeeps');
              el.removeAttribute('data-svi-bginv');
              return;
            }
          }
          el.setAttribute('data-svi-bginv', 'true');
        } else {
          el.removeAttribute('data-svi-bginv');
        }
        return; // 只采用第一个可判定的 url
      }
    }

    decideUrl(url) {
      // v5.0 A13: 手动覆盖记忆优先 (host|url) —— 经 SOURCES.manual 统一解析。
      // el 传 null: manualElement 需要元素, 本路径只有 URL; elementRule 需要元素, 同样得 null。
      // 结果与原「三行直查 manualOverrides」完全等价。
      const ovc = resolveStage(null, { src: url }, 'override');
      if (ovc) return ovc.verdict === 'invert';

      if (this.cache.has(url)) return this.cache.get(url);

      const failedAt = this.failed.get(url) || 0;
      if (failedAt && Date.now() - failedAt < 60000) return null;
      if (this.inflight.has(url)) return null;

      this.inflight.add(url);
      this.loadAndAnalyze(url)
        .then((isLight) => {
          this.inflight.delete(url);
          const waiters = this.waitingEls.get(url);
          this.waitingEls.delete(url);
          if (isLight === null) {
            this.failed.set(url, Date.now());
            return;
          }
          if (this.cache.size >= 800) {
            this.cache.delete(this.cache.keys().next().value);
          }
          this.cache.set(url, isLight);
          if (isLight) StatsManager.count('bgImagesInverted');
          if (waiters) {
            for (const el of waiters) {
              try { this.processEl(el); } catch (e) { /* ignore */ }
            }
          }
        })
        .catch(() => {
          this.inflight.delete(url);
          this.waitingEls.delete(url);
          this.failed.set(url, Date.now());
        });
      return null;
    }

    async loadAndAnalyze(url) {
      let drawable = null;
      try {
        drawable = await loadImageEl(url, 8000);
      } catch (e) {
        return null;
      }
      const r = await analyzeSrc(url, drawable, getEvalPrefs());
      return r.ok ? r.isLight : null;
    }
  }

