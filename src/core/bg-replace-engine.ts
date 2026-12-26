import { BGR_SKIP_TAGS_RE, LOGIN_SELECTORS, debugWarn } from './config-constants.ts';
import { state } from './state-prefs.ts';
import { applyDynamicThemeAdjust, bucketKey, isShieldedColor, mapBorderToDark, mapDarkToLight, mapLightToDark, parseColorString, parseShieldColors, quantizeRgb, relLuminance, requestIdle, rgbToHex } from './utils-actions.ts';
import { getSiteProfile, mountStyleNode } from './site-rules.ts';
import { mediaDominanceActive } from './video-fx-engine.ts';
import { StatsManager } from './stats-manager.ts';

  // ==========================================
  // 19. 背景替换引擎 (BackgroundReplaceEngine - 163 等浅色站点, 登录块原样保护)
  // ==========================================
  export class BackgroundReplaceEngine {
    [key: string]: any;
    constructor() {
      this.active = false;
      this.activatedOnce = false;
      this.scanGen = 0;
      this.profile = null;
      this.bucketsBg = new Map<any, any>(); // 色桶 key → 映射后 [r,g,b]
      this.bucketsFg = new Map<any, any>();
      this.bucketsBd = new Map<any, any>();
      this.shieldRgb = [];
      this.exclusionSelector = LOGIN_SELECTORS.join(',');
      this.pendingRoots = new Set<any>();
      this.rescanTimer = null;
      this.styleNode = null;
      this.partialEls = new Set<any>(); // v4.3: 局部改色元素集 (元素规则 action='recolor')
      this.initObserver();
    }

    initObserver() {
      try {
        this.mo = new MutationObserver((records) => this.onMutations(records));
        this.mo.observe(document.documentElement || document.body, {
          childList: true,
          subtree: true,
        });
        if (document.documentElement) {
          this.attrMo = new MutationObserver(() => {
            if (this.active && (externalDarkThemeKind() || hasDarkReaderPresence())) this.deactivate();
          });
          this.attrMo.observe(document.documentElement, {
            attributes: true,
            attributeFilter: [
              'data-darkreader-mode',
              'data-darkreader-scheme',
              'data-darkreader-proxy-injected',
              'class',
              'data-docs-dark',
              'data-docs-dark-mode',
            ],
          });
        }
      } catch (e) { /* ignore */ }
    }

    onMutations(records) {
      if (!this.active) return;
      if (externalDarkThemeKind() || hasDarkReaderPresence()) { this.deactivate(); return; }
      let added = 0;
      for (const m of records) {
        if (m.type === 'childList') {
          for (const node of m.addedNodes) {
            if (node.nodeType === 1) {
              this.pendingRoots.add(node);
              added++;
            }
          }
        }
      }
      if (added) {
        clearTimeout(this.rescanTimer);
        this.rescanTimer = setTimeout(() => this.flushPendingRoots(), 800); // 防抖重扫新增子树
      }
    }

    flushPendingRoots() {
      if (!this.active) return;
      if (document.hidden) {
        this.rescanTimer = setTimeout(() => this.flushPendingRoots(), 1500);
        return;
      }
      // 媒体主导 (大视频播放) 时挂起增量扫描, 稍后重试
      if (mediaDominanceActive()) {
        this.rescanTimer = setTimeout(() => this.flushPendingRoots(), 2000);
        return;
      }
      const roots = Array.from(this.pendingRoots);
      this.pendingRoots.clear();
      let processed = 0;
      for (const root of roots) {
        if (processed >= 2000) break;
        try {
          processed += this.processSubtree(root, 2000 - processed);
        } catch (e) { /* ignore */ }
      }
      if (processed) this.applyCss();
    }

    // v4.3: 局部改色 —— 元素规则命中元素的浅色部分进桶重着色 (黑白同存只动白部, 非 filter)
    partialTag(el) {
      if (!el || el.nodeType !== 1) return;
      if (this.partialEls.has(el)) return;
      try {
        if (this.isExcluded(el)) return;
      } catch (e) { /* ignore */ }
      this.partialEls.add(el);
      this.tagElement(el); // 仅浅色背景/浅色边框/深色文字命中 —— 深色部分天然不动
      try {
        document.documentElement.setAttribute('data-svi-bgr-partial', '');
      } catch (e) { /* ignore */ }
      this.applyCss();
    }

    // v4.3: 按当前元素规则同步局部改色集 (规则删除 → 自动摘除对应元素的桶标记)
    applyPartialRules() {
      let rules = [];
      try { rules = (getSiteProfile().elementRules || []).filter((r) => r && r.action === 'recolor'); } catch (e) { /* ignore */ }
      // 新命中 → 入集
      if (rules.length) {
        for (const rule of rules.slice(0, 25)) {
          let els = [];
          try { els = Array.from(document.querySelectorAll(rule.selector)).slice(0, 25); } catch (e) { continue; }
          for (const el of els) this.partialTag(el);
        }
      }
      // 失配 → 摘除
      for (const el of Array.from(this.partialEls) as any[]) {
        let still = false;
        try { still = rules.some((r) => { try { return el.matches(r.selector); } catch (e) { return false; } }); } catch (e) { still = false; }
        if (!still || !el.isConnected) {
          el.removeAttribute('data-svi-bgr-bg');
          el.removeAttribute('data-svi-bgr-fg');
          el.removeAttribute('data-svi-bgr-bd');
          this.partialEls.delete(el);
        }
      }
      if (!this.partialEls.size) {
        try { document.documentElement.removeAttribute('data-svi-bgr-partial'); } catch (e) { /* ignore */ }
      }
      this.applyCss();
    }

    buildExclusionSelector(profile) {
      const parts = LOGIN_SELECTORS.slice();
      if (profile && Array.isArray(profile.excludeSelectors)) parts.push(...profile.excludeSelectors);
      if (Array.isArray(state.bgExcludeSelectors)) parts.push(...state.bgExcludeSelectors);
      parts.push('.svi-capsule-root', '.svi-modal-mask', '#svi-toast', '.darkreader', '[id^="immersive-translate"]', '[class*="immersive-translate"]');
      const valid = [];
      for (const p of parts) {
        try {
          document.querySelector(p);
          valid.push(p);
        } catch (e) { /* 非法选择器跳过 */ }
      }
      return valid.join(',') || '.svi-capsule-root';
    }

    isExcluded(el) {
      if (this.exclusionSelector) {
        try {
          if (el.closest(this.exclusionSelector)) return true;
        } catch (e) { /* ignore */ }
      }
      return false;
    }

    activate(profile) {
      if (externalDarkThemeKind() || hasDarkReaderPresence()) { this.deactivate(); return; }
      this.profile = profile || getSiteProfile();
      this.exclusionSelector = this.buildExclusionSelector(this.profile);
      this.shieldRgb = parseShieldColors(this.profile.shieldColors);
      if (!this.activatedOnce) {
        this.activatedOnce = true;
        StatsManager.count('bgReplacePages');
        StatsManager.record('bgreplace-on', '本页激活');
      }
      this.active = true;
      document.documentElement.setAttribute('data-svi-bgr-on', '');
      this.startScan();
    }

    deactivate() {
      this.active = false;
      this.scanGen++;
      try {
        document.documentElement.removeAttribute('data-svi-bgr-on');
        document.documentElement.removeAttribute('data-svi-bgr-partial'); // v4.3
        if (this.styleNode && this.styleNode.parentNode) {
          this.styleNode.parentNode.removeChild(this.styleNode);
        }
        this.styleNode = null;
        document.querySelectorAll('[data-svi-bgr-bg],[data-svi-bgr-fg],[data-svi-bgr-bd]').forEach((el) => {
          el.removeAttribute('data-svi-bgr-bg');
          el.removeAttribute('data-svi-bgr-fg');
          el.removeAttribute('data-svi-bgr-bd');
        });
      } catch (e) { /* ignore */ }
      this.bucketsBg.clear();
      this.bucketsFg.clear();
      this.bucketsBd.clear();
    }

    rescan() {
      if (!this.active) return;
      try {
        document.querySelectorAll('[data-svi-bgr-bg],[data-svi-bgr-fg],[data-svi-bgr-bd]').forEach((el) => {
          el.removeAttribute('data-svi-bgr-bg');
          el.removeAttribute('data-svi-bgr-fg');
          el.removeAttribute('data-svi-bgr-bd');
        });
      } catch (e) { /* ignore */ }
      this.bucketsBg.clear();
      this.bucketsFg.clear();
      this.bucketsBd.clear();
      this.startScan();
    }

    // 空闲分片全量扫描: 每片 400 元素, 整页预算 4000, 隐藏时暂停
    // 0.7.0 修复: 先通过 mediaDominance 门与 els 检查，再摘除 #svi-flashguard 并**同步完成首片采样 + applyCss()**，
    //            确保同一任务内无缝交接，彻底消除「先摘黑底 → 推迟到 requestIdle 才扫」的白闪窗口。
    startScan() {
      if (!document.body) return;
      if (mediaDominanceActive()) {
        // 媒体主导时推迟整页扫描，不提前摘除防白闪守卫
        setTimeout(() => { if (this.active) this.startScan(); }, 3000);
        return;
      }
      const gen = ++this.scanGen;
      // 摘除防闪光守卫 (html/body 黑底 !important 在场会误判 body 为深色)
      try {
        const de0 = document.documentElement;
        if (de0 && de0.dataset && de0.dataset.sviFlashguard) {
          const g = document.getElementById('svi-flashguard');
          if (g && g.parentNode) g.parentNode.removeChild(g);
          delete de0.dataset.sviFlashguard;
        }
      } catch (e) { /* ignore */ }
      let els = [];
      try {
        // 包含 html/body 自身 (body 的浅色背景是页面底色, 必须参与替换)
        els = [document.documentElement, document.body, ...Array.from(document.body.querySelectorAll('*'))];
      } catch (e) {
        return;
      }
      let i = 0;
      let processed = 0;
      const BUDGET = 4000;
      const CHUNK = 400;
      const step = () => {
        if (gen !== this.scanGen || !this.active) return;
        if (document.hidden) {
          requestIdle(step, 1000);
          return;
        }
        let n = 0;
        while (i < els.length && n < CHUNK && processed < BUDGET) {
          const el = els[i++];
          try {
            if (!BGR_SKIP_TAGS_RE.test(el.tagName) && !this.isExcluded(el)) {
              this.tagElement(el);
            }
          } catch (e) { /* ignore */ }
          n++;
          processed++;
        }
        this.applyCss();
        if (i < els.length && processed < BUDGET) {
          requestIdle(step, 1000);
        }
      };
      // 首片同步执行 (与摘除守卫同一任务内完成，消除白闪空窗)
      step();
    }

    // 增量子树扫描 (MutationObserver 防抖后调用)
    processSubtree(root, budget) {
      let count = 0;
      const tryTag = (el) => {
        if (count >= budget) return;
        if (BGR_SKIP_TAGS_RE.test(el.tagName)) return;
        if (el.hasAttribute('data-svi-bgr-bg') || el.hasAttribute('data-svi-bgr-fg') || el.hasAttribute('data-svi-bgr-bd')) return;
        if (this.isExcluded(el)) return;
        this.tagElement(el);
        count++;
      };
      tryTag(root);
      if (root.querySelectorAll) {
        let children = [];
        try {
          children = Array.from(root.querySelectorAll('*'));
        } catch (e) { /* ignore */ }
        for (const el of children) {
          if (count >= budget) break;
          tryTag(el);
        }
      }
      return count;
    }

    tagElement(el) {
      let cs = null;
      try {
        cs = window.getComputedStyle(el);
      } catch (e) {
        return;
      }
      if (!cs) return;

      const bgC = parseColorString(cs.backgroundColor);
      const fgC = parseColorString(cs.color);

      // 原色屏蔽: 命中则整个元素跳过, 保持原始配色
      if ((bgC && isShieldedColor(bgC, this.shieldRgb)) || (fgC && isShieldedColor(fgC, this.shieldRgb))) {
        return;
      }

      // 浅色背景 → 深色映射桶
      if (bgC && bgC[3] > 0.05 && relLuminance(bgC[0], bgC[1], bgC[2]) >= 160) {
        const key = bucketKey(bgC);
        if (!this.bucketsBg.has(key)) {
          const q = quantizeRgb(bgC);
          this.bucketsBg.set(key, applyDynamicThemeAdjust(mapLightToDark(q[0], q[1], q[2]), state.bgTone, state.bgBrightness, state.bgContrast));
        }
        el.setAttribute('data-svi-bgr-bg', key);
      }

      // 深色文字 → 浅色映射桶
      if (fgC && fgC[3] > 0.05 && relLuminance(fgC[0], fgC[1], fgC[2]) <= 90) {
        const key = bucketKey(fgC);
        if (!this.bucketsFg.has(key)) {
          const q = quantizeRgb(fgC);
          // 色调不染文字 (传 'pure-black'), 亮度/对比度照常生效
          this.bucketsFg.set(key, applyDynamicThemeAdjust(mapDarkToLight(q[0], q[1], q[2]), 'pure-black', state.bgBrightness, state.bgContrast));
        }
        el.setAttribute('data-svi-bgr-fg', key);
      }

      // 可见浅色边框 → 中间色调桶
      const bdStyle = cs.borderTopStyle;
      const bdWidth = parseFloat(cs.borderTopWidth) || 0;
      if (bdStyle && bdStyle !== 'none' && bdStyle !== 'hidden' && bdWidth > 0) {
        const bdC = parseColorString(cs.borderTopColor);
        if (bdC && bdC[3] > 0.05 && relLuminance(bdC[0], bdC[1], bdC[2]) >= 160) {
          const key = bucketKey(bdC);
          if (!this.bucketsBd.has(key)) {
            const q = quantizeRgb(bdC);
            this.bucketsBd.set(key, applyDynamicThemeAdjust(mapBorderToDark(q[0], q[1], q[2]), state.bgTone, state.bgBrightness, state.bgContrast));
          }
          el.setAttribute('data-svi-bgr-bd', key);
        }
      }
    }

    applyCss() {
      try {
        if (!this.styleNode || !this.styleNode.isConnected) {
          this.styleNode = document.getElementById('svi-bgr-style');
          if (!this.styleNode) {
            const bgrEl = document.createElement('style');
            bgrEl.id = 'svi-bgr-style';
            // v6.6: 唯一挂载入口 (原为裸 appendChild, 根为 null 时抛错并被外层 try 吞掉)
            this.styleNode = mountStyleNode(bgrEl);
          }
        }
        let css = '';
        // v4.3: 门控行同时接受整页激活 (bgr-on) 与局部改色 (bgr-partial)
        const gate = 'html:is([data-svi-bgr-on],[data-svi-bgr-partial])';
        for (const [key, rgb] of this.bucketsBg) {
          css += `${gate}[data-svi-bgr-bg="${key}"],${gate} [data-svi-bgr-bg="${key}"]{background-color:${rgbToHex(rgb)}!important;}`;
        }
        for (const [key, rgb] of this.bucketsFg) {
          css += `${gate} [data-svi-bgr-fg="${key}"]{color:${rgbToHex(rgb)}!important;}`;
        }
        for (const [key, rgb] of this.bucketsBd) {
          css += `${gate} [data-svi-bgr-bd="${key}"]{border-color:${rgbToHex(rgb)}!important;}`;
        }
        this.styleNode.textContent = css;
      } catch (e) { /* ignore */ }
    }
  }

  // ==========================================
  // 19.5 页级暗化 (自有引擎唯一入口, 不依赖任何第三方主题插件)
  //
  //   叶级背景替换完全由 BackgroundReplaceEngine 执行: 只映射浅色背景/深色文字/浅色边框,
  //   深色站点原样不动。不做任何第三方引擎探测, 也不与其它主题扩展共享状态或委托;
  //   需要与其他主题插件配合时, 本插件只操作自己负责的元素与自有样式。
  // ==========================================
  // 外部暗色主题插件探测 (仅读 DOM 标记, 不触碰对方全局 API 或配置):
  // Better Darker Docs (Google Docs/Sheets/Slides 专用暗色插件) 在 :root 挂 bdd-dark 类;
  // 其它通用主题扩展可能挂 data-darkreader-* / style.darkreader 等标记。命中时本插件让出
  // 页级改色, 只负责自己的媒体反色, 避免两套主题叠加。
  export function externalDarkThemeKind() {
    try {
      if (typeof document === 'undefined' || !document.documentElement) return null;
      const de = document.documentElement;
      const drMode = de.getAttribute('data-darkreader-mode');
      const drScheme = de.getAttribute('data-darkreader-scheme');
      if (drMode && drMode !== 'off' && drMode !== 'none') return 'external';
      if (drScheme === 'dark') return 'external';
      if (document.querySelector('meta[name="darkreader"]')) return 'external';
      // 仅在存在非空 Dark Reader 样式规则时判定外部接管 (忽略其暂停/探测后遗留的空 style.darkreader--fallback 占位节点)
      const drStyleSel = 'style.darkreader, style.darkreader--sync, style.darkreader--fallback, style.darkreader--user-agent, style.darkreader--variables, style.darkreader--override, style.darkreader--text, style.darkreader--invert, style.darkreader--inline';
      const drStyles = typeof document.querySelectorAll === 'function'
        ? document.querySelectorAll(drStyleSel)
        : (() => { const one = document.querySelector(drStyleSel); return one ? [one] : []; })();
      for (let i = 0; i < drStyles.length; i++) {
        if ((drStyles[i].textContent || '').trim().length > 0) return 'external';
      }
      if (document.querySelector('meta[name="darkreader-lock"]')) return 'external';
      // Better Darker Docs (Google Docs/Sheets/Slides) 在 :root 挂 bdd-dark 类
      if (de.classList && (de.classList.contains('bdd-dark') || de.classList.contains('docs-dark-mode') || de.classList.contains('dark-mode-active'))) return 'docsdark';
      if (de.hasAttribute('data-docs-dark') || de.hasAttribute('data-docs-dark-mode')) return 'docsdark';
      // Google Docs 自身/插件常见深色标记
      if (document.querySelector('style#dark-docs-style, style#bdd-dark-style')) return 'docsdark';
      return null;
    } catch (e) { return null; }
  }

  // 探测 Dark Reader 是否已安装在页面中（含尚未写完规则的空占位阶段），用于让出首屏检测窗口防竞态欺骗
  export function hasDarkReaderPresence() {
    try {
      if (externalDarkThemeKind()) return true;
      if (typeof document === 'undefined' || !document.documentElement) return false;
      const de = document.documentElement;
      if (de.getAttribute('data-darkreader-proxy-injected') !== null || de.getAttribute('data-darkreader-mode') !== null) return true;
      if (document.querySelector('meta[name="darkreader"], style.darkreader, style.darkreader--sync, style.darkreader--fallback, style.darkreader--user-agent')) return true;
      return false;
    } catch (e) { return false; }
  }

  // 站点级页级暗化的唯一入口 (取代原先各调用点直呼 applyBackgroundReplace)
  export function applyPageDarkForSite(want) {
    let active = !!want;
    try {
      if (active && (externalDarkThemeKind() || hasDarkReaderPresence())) {
        active = false;
        try { StatsManager.count('pageDarkExternalYield'); } catch (e) { /* ignore */ }
      }
    } catch (e) { /* ignore */ }
    try {
      applyBackgroundReplace(active);
    } catch (e) {
      debugWarn('[SmartInvert] 页级暗化切换失败:', e);
    }
  }

  function applyBackgroundReplace(active) {
    const engine = (window.__svi && window.__svi.engines) ? window.__svi.engines.bgReplace : null;
    if (!engine) return;
    try {
      if (active) {
        engine.activate(getSiteProfile());
      } else {
        engine.deactivate();
      }
    } catch (e) {
      debugWarn('[SmartInvert] bgReplace toggle failed:', e);
    }
  }

