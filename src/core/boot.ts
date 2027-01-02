import { DEFAULT_PREFS, LOGIN_SELECTORS, SCRIPT_VERSION, SVI_BUILD_VARIANT, SVI_PREFIX, VARIANT_IMAGE_ENABLED, VARIANT_VIDEO_ENABLED, closestContextHit, debugInfo, debugWarn, runtime } from './config-constants.ts';
import { Store } from './store.ts';
import { applyVideoTune, buildVideoTuneFilter, evaluateSitePower, flushPrefsNow, hasPendingPrefsSave, loadState, normalizeElementRules, savePrefs, scheduleActiveNow, setState, state, updateFontCss, updateImageFilterCss } from './state-prefs.ts';
import { ACTIONS, ACTION_MANUAL_SCOPE, MASK_PRESETS, REASON_ZH, SOURCES, actionEnabled, addManualOverride, applyDynamicThemeAdjust, applyInvertState, applyPageDim, applyResolvedAction, arbitrate, calibrate, corrections, effectiveSourceIds, enabledActions, firstMatchingElementRule, getMediaSrc, hash32, hideActionToast, hostMatchesPattern, hslToRgb, isAutoReason, isShieldedColor, learnGradingOn, learnedResolve, manualOverrideKey, manualStateFor, mapBorderToDark, mapDarkToLight, mapLightToDark, maskPseudoAvailable, maskShouldArm, maskedDarkContext, maybeAutoCalibrate, mergeRulesInto, parseColorString, pendingMask, processedLog, profileKey, pushUndo, readActionManual, recordProcessed, relLuminance, resolveElementAction, resolveStage, rgbToHsl, setPeekGate, shapePriorResolve, shapeSignature, shapeSizeBucket, shapeStore, showActionToast, siteMediaStore, sourceDistribution, syncMaskVars, undoEntry, undoLast, undoStack, whenBodyReady } from './utils-actions.ts';
import { BUILTIN_RULES, SITE_MATRIX_RULES, SITE_RULE_TEMPLATE, getSiteProfile, matchMatrixForPage, mountStyleNode, parseMatrixRules, profileCache, resolveSiteProfile, sviStyleRoot, whenRootReady } from './site-rules.ts';
import { ensureMainStylesMounted, injectStyles } from './styles.ts';
import { ShadowDomRegistry, claimOwnership } from './shadow-dom.ts';
import { VideoProbeManager } from './video-probe.ts';
import { LuminanceDetector } from './luminance-detector.ts';
import { timelineLearner } from './timeline-learner.ts';
import { HILStateMachine } from './hil-state-machine.ts';
import { REGION_CACHE_MAX, REGION_DEFAULTS, REGION_MASK_VERSION, buildBgGuardInfo, buildLightTestCtx, buildRegionMask, classifyLightPixel, classifySmallElement, countGridGroup, deriveRegionExpr, detectScrimModalStats, evaluateImagePixelStats, evaluateImagePixels, genericMediaPrior, makeRegionMask, morphCloseBinaryGrid, passesCoverGuard, passesImagePolicy, regionCacheClear, regionCacheDelete, regionCarve, regionCellGrid, regionClose, regionComponents, regionCoverage, regionDiagnostics, regionDilate, regionErode, regionGridRatio, regionMaskKey, regionMaskKeyFor, regionMaskTake, regionOpen, regionReasonFor, regionRectsExact, validateRegionMask } from './image-pixels.ts';
import { animatedProbe, animatedSpectrum, animatedStride, applyHighlightRollOff, frameSequenceDecision, filterPortraitBorderLightMask, isPortraitSkinPixel, lookupSegment, mediaDominantViewport, mergeSegments, resolveInvertStrengthProfile, selectorStem, transformPixel, transformScrimPixel } from './fx-math.ts';
import { isProvisionalDecision, localEvidence, ruleLearner } from './rule-learner.ts';
import { ImageInvertEngine } from './image-invert-engine.ts';
import { ImageFxEngine } from './image-fx-engine.ts';
import { VideoFxEngine, VideoPrefetchScanner } from './video-fx-engine.ts';
import { BgImageEngine } from './bg-image-engine.ts';
import { BackgroundReplaceEngine, applyPageDarkForSite, externalDarkThemeKind, hasDarkReaderPresence } from './bg-replace-engine.ts';
import { MediaCoverageEngine, REGION_RENDER_DEGRADES, RegionCorrection, RegionRenderEngine, regionBoxGrid, regionCalibrateNow, regionCalibrateRollback, regionCalibrationAdvice, regionCalibrationState, regionCellFromPoint, regionContentRect, regionCorrectionPatch, regionCorrectionStore, regionDiffFromFlip, regionDiffStats, regionMutexVerdict, regionRenderExpr, regionGridFromVideo, regionRenderOnSceneChange, regionRenderSyncVideo, regionRenderTryMount, regionRenderUnmount, regionRootVerdict } from './media-coverage-region.ts';
import { StatsManager } from './stats-manager.ts';
import { Telemetry } from './telemetry.ts';
import { SviControls } from './ui-controls-schema.ts';
import { UIController } from './ui-controller.ts';

  // ==========================================
  // 24. 启动引导 (共存握手 + 鲁棒启动 + 引擎错误隔离 + 调试句柄)
  // ==========================================

  let _booted = false;
  export let pendingMaskGate = () => ({ armed: false, reason: '未初始化' });
  export let bootEngines = () => {};

  export function boot() {
    if (_booted) return;
    _booted = true;

  // 共存握手 (R9-core): 存在新鲜异类认领 (插件/userscript) → 休眠启动, 杜绝双重滤镜
  if (!claimOwnership()) {
    window.__svi = {
      dormant: true,
      version: SCRIPT_VERSION,
    };
    debugInfo('[SmartInvert] 检测到另一实例 (userscript/插件) 已接管本页, 本实例休眠启动');
    return;
  }

  injectStyles();
  ShadowDomRegistry.install();

  // ===== v4.3 防闪光 (flash-black): 文档起步即黑, 仅限本站将走"动态深色主题"路径时 =====
  // 极简实现: 一个数据门 + 一条样式; bgReplace 激活即撤, load/5s 双兜底, 绝不黑屏卡死。
  // 浅色站点不触发 (否则黑→白反而是闪光); 图片反色路径页面本就保持原色, 无需介入。
  function setupFlashGuard() {
    try {
      if (state.flashGuardLevel === 'off') return; // v5.5: 三档取代布尔 (旧 false 迁移为 'off')
      const de = document.documentElement;
      if (!de) return;
      const prof = getSiteProfile();
      if (prof.enabled === false || prof.bgReplace !== true) return;
      if (externalDarkThemeKind() || hasDarkReaderPresence()) return;
      if (!de.dataset.sviFlashguard) {
        de.dataset.sviFlashguard = '1';
        // 0.7.2-rc.4: 使用 ::before 伪元素遮幕替代改写 html/body 背景与 color-scheme,
        // 彻底避免在 document_start 污染计算样式导致 Dark Reader 误判站点自带深色而退出 (黑一下变全白)
        const st = document.createElement('style');
        st.id = 'svi-flashguard';
        st.textContent = 'html[data-svi-flashguard]::before{content:""!important;position:fixed!important;inset:0!important;background:#000!important;z-index:2147483646!important;pointer-events:none!important}';
        (document.head || de).appendChild(st);
      }
      const st = document.getElementById('svi-flashguard');
      let done = false;
      const t0 = Date.now();
      const iv = setInterval(() => {
        if (externalDarkThemeKind() || hasDarkReaderPresence()) { off(); return; }
        // 零白交接: bgr 激活且底色桶就绪即撤; 硬兜底 8s 防卡黑
        if (!de.hasAttribute('data-svi-bgr-on')) return;
        if ((document.body && document.body.hasAttribute('data-svi-bgr-bg')) || Date.now() - t0 > 8000) off();
      }, 50);
      const off = () => {
        if (done) return;
        done = true;
        clearInterval(iv);
        try { st.remove(); } catch (e) { /* ignore */ }
        delete de.dataset.sviFlashguard;
        // v4.5: 守卫若在扫描进行中撤除, html/body 可能已被黑底误采样 → 补打两个关键桶
        try {
          const bgr = window.__svi && window.__svi.engines ? window.__svi.engines.bgReplace : null;
          if (bgr && bgr.active && document.body) {
            bgr.processSubtree(document.documentElement, 8);
            bgr.applyCss();
          }
        } catch (e) { /* ignore */ }
      };
      // load 兜底: 本站不会走深色 (bgr-on 缺席) → 立即撤; 走深色 → 仍等底色桶就绪
      if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
        window.addEventListener('load', () => {
          if (!de.hasAttribute('data-svi-bgr-on') || (document.body && document.body.hasAttribute('data-svi-bgr-bg')) || Date.now() - t0 > 8000) off();
        }, { once: true });
      }
      setTimeout(off, 10000);
    } catch (e) { /* ignore */ }
  }
  // v6.6: 防闪光守卫同样**依赖根节点** (写 documentElement.dataset + 挂一条样式); 无根时原写法静默返回
  whenRootReady(setupFlashGuard);

  // ==========================================
  // 0.7.2-rc.1 非网页媒体文档自动反色 (仅限独立 SVG / PDF / 独立图片 / 独立视频，不触碰 text/plain 与 XML 纯文本文档)
  // ==========================================
  function setupNonWebMediaInvert() {
    try {
      const de = document.documentElement;
      if (!de || !state || !state.enabled) return;
      const prof = getSiteProfile();
      if (prof && prof.enabled === false) return;
      if (externalDarkThemeKind() || hasDarkReaderPresence()) return;
      const ct = String(document.contentType || '').toLowerCase().split(';')[0].trim();
      const href = String((location && location.href) || '');
      const host = String((location && location.hostname) || '');
      const mx = matchMatrixForPage(host, href, ct);
      if (!mx || !mx.isNonWeb || mx.nonweb !== 'allow') return;
      const tag = String(de.tagName || '').toLowerCase();
      if (ct === 'image/svg+xml' || tag === 'svg') {
        de.style.setProperty('background-color', '#f0f0f0', 'important');
        de.style.setProperty('filter', 'invert(0.92) hue-rotate(180deg)', 'important');
        de.setAttribute('data-svi-nonweb', 'svg-inverted');
      } else if (ct === 'application/pdf') {
        const embed = (document.querySelector('embed[type="application/pdf"]') || de) as HTMLElement;
        embed.style.setProperty('filter', 'invert(0.92) hue-rotate(180deg)', 'important');
        de.setAttribute('data-svi-nonweb', 'pdf-inverted');
      } else if (ct.startsWith('image/')) {
        de.style.setProperty('background-color', '#0e0e0e', 'important');
        de.setAttribute('data-svi-nonweb', 'image-doc');
      } else if (ct.startsWith('video/')) {
        de.style.setProperty('background-color', '#0e0e0e', 'important');
        de.setAttribute('data-svi-nonweb', 'video-doc');
      }
    } catch (e) { /* ignore */ }
  }
  whenRootReady(setupNonWebMediaInvert);

  // ==========================================
  // v5.5 元素级 pending 遮罩 (0.7.0 抢先深色 + 前景压黑真遮罩)
  //   扩展形态在 document_start 稳定抢先首帧；油猴脚本也已在 @run-at document-start
  //   挂载，并同步扫描当前 DOM + 监听新增节点，尽力杜绝白色占位。
  // ==========================================
  function tagInlineMedia(node) {
    if (!node || node.nodeType !== 1) return;
    try {
      const tag = String(node.tagName || '').toLowerCase();
      if (tag === 'img') pendingMask.tag(node);
      else if (tag === 'video' && node.getAttribute && node.getAttribute('poster')) pendingMask.tag(node);
      if (node.querySelectorAll) {
        node.querySelectorAll('img, video[poster]').forEach((el) => pendingMask.tag(el));
      }
    } catch (e) { /* ignore */ }
  }

  function syncStrictImageVeil() {
    try {
      const de = document.documentElement;
      if (!de) return;
      if (state.strictImageVeil === true) {
        de.setAttribute('data-svi-strict-veil', '1');
        // 若此前已以非 strict 模式挂载过 observer, 断开以便升级监听 src/srcset 变更
        if (pendingMask.observer && !(pendingMask as any)._strictObs) {
          try { pendingMask.observer.disconnect(); } catch (e) { /* ignore */ }
          pendingMask.observer = null;
          pendingMask.armed = false;
        }
        setupPendingMask();
      } else {
        de.removeAttribute('data-svi-strict-veil');
        if ((pendingMask as any)._strictObs) {
          try { if (pendingMask.observer) pendingMask.observer.disconnect(); } catch (e) { /* ignore */ }
          pendingMask.observer = null;
          (pendingMask as any)._strictObs = false;
          pendingMask.armed = false;
          pendingMask.settleAll('strict-off');
          setupPendingMask();
        }
      }
    } catch (e) { /* ignore */ }
  }

  function setupPendingMask() {
    try {
      const strict = state.strictImageVeil === true;
      if (!strict && (state.flashGuardLevel !== 'media' || state.maskPending === false)) return;
      if (runtime.maskPaused) return;
      const de = document.documentElement;
      if (!de) return;
      if (strict) de.setAttribute('data-svi-strict-veil', '1');
      else de.removeAttribute('data-svi-strict-veil');
      // 幂等: 已处于武装态且观察器模式一致才早退
      if (de.hasAttribute('data-svi-masking') && pendingMask.armed && (!strict || (pendingMask as any)._strictObs)) return;
      const gate = strict ? { armed: true, reason: '严格防白闪全黑遮罩已开启' } : pendingMaskGate();
      if (!gate.armed) {
        runtime.pendingMaskReason = gate.reason;
        return;
      }
      runtime.pendingMaskReason = gate.reason;
      de.setAttribute('data-svi-masking', '1');
      pendingMask.armed = true;
      StatsManager.count('maskArmed');
      // 首屏已有媒体也立即打标 (document-start 下后续由 observer 追加; 已渲染页则补遮当前 DOM)
      try {
        if (document.documentElement) {
          const cur = document.documentElement.querySelectorAll ? document.documentElement.querySelectorAll('img, video[poster]') : [];
          for (const el of cur) pendingMask.tag(el);
        }
      } catch (e) { /* ignore */ }
      try {
        if (pendingMask.observer) {
          try { pendingMask.observer.disconnect(); } catch (e) { /* ignore */ }
        }
        const mo = new MutationObserver((records) => {
          for (const m of records) {
            if (m.type === 'childList') {
              for (const n of m.addedNodes) tagInlineMedia(n);
            } else if (m.type === 'attributes' && state.strictImageVeil === true) {
              const t = m.target as any;
              if (t && t.nodeType === 1 && String(t.tagName || '').toLowerCase() === 'img') {
                const curSrc = getMediaSrc(t);
                const checked = t.getAttribute ? t.getAttribute('data-svi-checked-src') : '';
                if (curSrc && curSrc !== checked) {
                  const imgEng = window.__svi && window.__svi.engines ? window.__svi.engines.imageInvert : null;
                  const known = imgEng && imgEng.decisionBySrc ? imgEng.decisionBySrc.get(curSrc) : null;
                  if (!known || known.provisional) {
                    pendingMask.rearm(t);
                  }
                }
              }
            }
          }
        });
        // **必须 observe(document)**: document_start 时刻 documentElement 仍是 null,
        // observe(null) 抛错被吞掉后会静默失效 (v4.6.1 踩过同一个坑)。
        mo.observe(document, strict
          ? { childList: true, subtree: true, attributes: true, attributeFilter: ['src', 'srcset'] }
          : { childList: true, subtree: true });
        pendingMask.observer = mo;
        (pendingMask as any)._strictObs = strict;
      } catch (e) { /* ignore */ }
    } catch (e) { /* ignore */ }
  }

  // ==========================================
  // 0.7.2 文档画中画小窗 (Document Picture-in-Picture) 自动反色
  //   解决 Chrome Document PiP (about:blank 同源小窗，如 asmr.one 歌词小窗) 不触发 content_scripts
  //   导致主站深色而小窗刺眼纯白的问题。从宿主窗口挂钩 enter 事件与已打开小窗，自动注入暗色反色样式。
  // ==========================================
  function applyDocumentPiPDark(pipWin: any) {
    try {
      if (!pipWin || !pipWin.document) return false;
      if (!state || state.enabled === false || state.docPipInvert === false) return false;
      const prof = getSiteProfile();
      if (prof && prof.enabled === false) return false;
      const pipDoc = pipWin.document;
      const de = pipDoc.documentElement;
      if (!de) return false;

      const evaluateAndApply = () => {
        try {
          if (!state || state.enabled === false || state.docPipInvert === false) {
            de.removeAttribute('data-svi-pip-dark');
            const old = pipDoc.getElementById('svi-doc-pip-dark');
            if (old && old.parentNode) old.parentNode.removeChild(old);
            return false;
          }
          // 检查小窗本体是否已有不透明深色背景 (避免对自带深色主题的小窗二次反色)
          const gcs = typeof pipWin.getComputedStyle === 'function' ? pipWin.getComputedStyle.bind(pipWin) : null;
          let alreadyDark = false;
          if (gcs && !de.hasAttribute('data-svi-pip-dark')) {
            const targets = [pipDoc.body, de].filter(Boolean);
            for (const el of targets) {
              try {
                const bg = gcs(el).backgroundColor;
                const parsed = parseColorString(bg);
                if (parsed && parsed.length >= 4 && parsed[3] >= 0.5) {
                  if (relLuminance(parsed[0], parsed[1], parsed[2]) < 100) {
                    alreadyDark = true;
                  }
                  break;
                }
              } catch (e) { /* ignore */ }
            }
          }
          if (alreadyDark) {
            de.removeAttribute('data-svi-pip-dark');
            return false;
          }
          let st = pipDoc.getElementById('svi-doc-pip-dark');
          if (!st) {
            st = pipDoc.createElement('style');
            st.id = 'svi-doc-pip-dark';
            st.textContent = [
              'html[data-svi-pip-dark] {',
              '  background-color: white !important;',
              '  filter: invert(0.92) hue-rotate(180deg) !important;',
              '  color-scheme: dark !important;',
              '}',
              'html[data-svi-pip-dark] img,',
              'html[data-svi-pip-dark] video,',
              'html[data-svi-pip-dark] canvas,',
              'html[data-svi-pip-dark] picture {',
              '  filter: invert(1) hue-rotate(180deg) !important;',
              '}',
            ].join('\n');
            (pipDoc.head || de).appendChild(st);
          }
          de.setAttribute('data-svi-pip-dark', '1');
          return true;
        } catch (e) { return false; }
      };

      const applied = evaluateAndApply();
      // 站点常在 requestWindow() resolve 后异步写入歌词 DOM / 样式，补做两次延迟复核
      if (typeof setTimeout === 'function') {
        setTimeout(() => { try { if (!pipWin.closed) evaluateAndApply(); } catch (e) { /* ignore */ } }, 60);
        setTimeout(() => { try { if (!pipWin.closed) evaluateAndApply(); } catch (e) { /* ignore */ } }, 300);
      }
      return applied;
    } catch (e) { return false; }
  }

  function setupDocumentPiPDarkSync() {
    try {
      const dpip = (typeof window !== 'undefined' && (window as any).documentPictureInPicture) || null;
      if (!dpip) return;
      if ((dpip as any).__sviBound) return;
      (dpip as any).__sviBound = true;
      if (typeof dpip.addEventListener === 'function') {
        dpip.addEventListener('enter', (e: any) => {
          try {
            const w = (e && e.window) || dpip.window;
            if (w) applyDocumentPiPDark(w);
          } catch (err) { /* ignore */ }
        });
      }
      if (dpip.window) {
        applyDocumentPiPDark(dpip.window);
      }
    } catch (e) { /* ignore */ }
  }
  setupDocumentPiPDarkSync();

  // 门判定 (把纯函数与运行时状态缝在一起)
    pendingMaskGate = function pendingMaskGate() {
    try {
      const host = profileKey();
      const prof = getSiteProfile();
      let hasForceInvert = false;
      try {
        hasForceInvert = Array.isArray(prof.forceInvert) && prof.forceInvert.length > 0;
      } catch (e) { /* ignore */ }
      let hasLearnedInvert = false;
      try {
        hasLearnedInvert = ruleLearner.activeRules(host, undefined).some((r) => r.action === 'invert');
      } catch (e) { /* ignore */ }
      const st = siteMediaStore.stats(host);
      let override;
      try {
        const ov = (state.siteOverrides || {})[host];
        if (ov && typeof ov === 'object' && (ov.pendingMask === 'on' || ov.pendingMask === 'off')) {
          override = ov.pendingMask;
        }
      } catch (e) { /* ignore */ }
      return maskShouldArm(host, {
        override: override,
        hasForceInvert: hasForceInvert,
        hasLearnedInvert: hasLearnedInvert,
        seen: st.seen,
        inverted: st.inverted,
        minSeen: state.siteMinSeen,
        rateThreshold: state.siteInvertRate,
      });
    } catch (e) {
      return { armed: false, reason: '门判定失败' };
    }
  }

  // v6.6: 无根时原逻辑在 `if (!de …) return` 处静默退出 → 遮罩永不武装 (v5.5「首屏零白闪」达标依赖它)。
  //   改为根就绪后重放: 根已存在 → 立即执行; 根随后出现 → 补做一次。
  whenRootReady(setupPendingMask);

  // v4.3: 设置项即时拆除句柄 (关闭开关立即移除守卫样式; 重新开启自下次页面加载生效)。
  // 注意: 此处 __svi 字面量尚未创建, 先存句柄, 字面量之后再挂载。
  const sviFlashGuardOff = function () {
    try {
      const st = document.getElementById('svi-flashguard');
      if (st && st.parentNode) st.parentNode.removeChild(st);
      if (document.documentElement) delete document.documentElement.dataset.sviFlashguard;
    } catch (e) { /* ignore */ }
  };

  const IS_TOP_FRAME = (() => {
    try {
      return window.self === window.top;
    } catch (e) {
      return false;
    }
  })();

  let siteProfile = null;
  try {
    siteProfile = getSiteProfile();
  } catch (e) {
    debugWarn('[SmartInvert] Site profile resolve failed:', e);
    try {
      siteProfile = resolveSiteProfile(location.hostname);
    } catch (e2) {
      siteProfile = resolveSiteProfile('');
    }
  }

  // v6.6: 下面这几个动作都**必须写根节点** (html 门类 / CSS 变量)。document_start 注入时
  // documentElement 可能尚未创建 —— 原写法会整段静默跳过, 于是「属性照写、门类没上、滤镜不生效」。
  // 改为经 whenRootReady 登记: 根已存在 → 立即执行 (与修复前逐字节等价); 根未创建 → 根出现后按原顺序重放。
  whenRootReady(updateImageFilterCss);
  whenRootReady(updateFontCss);
  StatsManager.load();
  Telemetry.installLifecycle();

  // v5.0: 元素动作的启动态 —— 遮罩参数变量 + peek 门 + dim 层按偏好落地。
  //   hide / mask 不需要启动态处理: 它们由规则/手动触发, 没有"页级常驻状态"。
  //   dim / peek 是页级动作, 必须在此按持久化偏好恢复 (刷新后仍生效)。
  whenRootReady(() => {
    try {
      syncMaskVars();
      setPeekGate(actionEnabled('peek'));
      if (actionEnabled('dim')) applyPageDim(true);
    } catch (e) { /* ignore */ }
  });

  // 调试与单测句柄 (始终暴露, 纯逻辑可直接在 Node 中通过环境桩单测)
  window.__svi = {
    version: SCRIPT_VERSION,
    variant: SVI_BUILD_VARIANT,
    runtime,
    // v6.6 样式挂载契约 (单测/bench 契约): 唯一挂载入口 + 根就绪重放
    mountStyleNode,
    whenRootReady,
    sviStyleRoot,
    // v4.6: prefs 改为动态 getter —— Store.onRemoteLoaded 重指派 state 后,
    // 调试/单测句柄始终引用活状态, 消除句柄脱钩
    get prefs() { return state; },
    get profile() { return getSiteProfile(); },
    resolveProfile: getSiteProfile,
    resolveSiteProfile,
    // v0.6.15: 结构化统计条目真源的只读句柄 —— check-panel-overflow.js 用它派生
    //   statsCells 期望数（01-VERIFY P8「去硬编码」: 布局探针不得写死条目数,
    //   真源漂移后硬编码值会变成预存在红）。包装成箭头函数保住 this。
    statEntries: () => StatsManager.statEntries(),
    telemetry: Telemetry,
    hostMatchesPattern,
    classifySmallElement,
    // v4.6 本地优先判定 (单测契约): 证据分档与临时结论判定
    localEvidence,
    isProvisionalDecision,
    mapLightToDark,
    mapDarkToLight,
    mapBorderToDark,
    isShieldedColor,
    parseColorString,
    relLuminance,
    rgbToHsl,
    hslToRgb,
    // v3.0 纯函数与存储导出 (单测契约)
    transformPixel,
    transformScrimPixel,
    filterPortraitBorderLightMask,
    isPortraitSkinPixel,
    resolveInvertStrengthProfile,
    applyHighlightRollOff,
    morphCloseBinaryGrid,
    mergeSegments,
    lookupSegment,
    selectorStem,
    mediaDominantViewport,
    // v3.1 纯函数与引擎导出 (单测契约): 图片策略门 / 网格分组计数 / 统一决策管线引擎
    passesImagePolicy,
    genericMediaPrior,
    countGridGroup,
    VideoPrefetchScanner,
    // v0.6.7 两条判定路径共用的封面/骨架豁免 (单测契约; <img> 与 background-image 同源)
    passesCoverGuard,
    buildBgGuardInfo,
    // 页级暗化唯一入口 (自有引擎; 无第三方委托)
    applyPageDarkForSite,
    externalDarkThemeKind,
    hasDarkReaderPresence,
    // v4.5 纯函数导出 (单测契约): 上下文命中忽略文档根
    closestContextHit,
    // v4.6 纯函数导出 (单测契约): 暗色遮罩上下文检测 (任务 v4.6-4)
    maskedDarkContext,
    // v5.0 Action Registry 契约 (单测契约; 下游任务 v5-2 / v5-3 / v5-5 依赖)
    ACTIONS,
    SOURCES,
    resolveStage,
    arbitrate,
    // v5.0 阶段 B: 动作开关矩阵 / 遮罩预设 / 元素级动作派发
    actionEnabled,
    enabledActions,
    applyResolvedAction,
    resolveElementAction,
    MASK_PRESETS,
    maskPseudoAvailable,
    readActionManual,
    ACTION_MANUAL_SCOPE,
    applyPageDim,
    setPeekGate,
    syncMaskVars,
    // v5.2 复查与撤销契约 (单测契约; 下游 v5-3 阈值自校准读 corrections)
    undoStack,
    undoLast,
    undoEntry,
    pushUndo,
    isAutoReason,
    corrections,
    processedLog,
    REASON_ZH,
    recordProcessed,
    showActionToast,
    hideActionToast,
    // v5.3 数据闭环契约 (单测契约)
    effectiveSourceIds,
    learnGradingOn,
    learnedResolve,
    shapePriorResolve,
    shapeSignature,
    shapeSizeBucket,
    shapeStore,
    calibrate,
    sourceDistribution,
    mergeRulesInto,
    maybeAutoCalibrate,
    // v5.4 提前判定契约 (单测契约)
    frameSequenceDecision,
    animatedProbe,
    animatedSpectrum,
    animatedStride,
    // v5.5 加载前遮罩契约 (单测契约)
    pendingMask,
    siteMediaStore,
    maskShouldArm,
    pendingMaskGate,
    tagInlineMedia,
    setupPendingMask,
    setupNonWebMediaInvert,
    // v5.5: 导出 loadState 以便单测直接验证"旧布尔 → 三档"的迁移 (纯读取, 无副作用)
    loadState,
    ImageInvertEngine,
    // v3.2 纯函数导出 (单测契约): 视频画面调节滤镜链构建
    buildVideoTuneFilter,
    // v4.2 纯函数导出 (单测契约): 动态深色主题调节 / 定时档位判定
    applyDynamicThemeAdjust,
    scheduleActiveNow,
    // 调试句柄: 站点档案按 (host, 偏好版本) 缓存 —— 运行时注入/变更内置规则后需显式失效
    invalidateProfileCache: () => { try { profileCache.clear(); } catch (e) { /* ignore */ } },
    // v3.3 调试句柄: 偏好写入入口 (基准/调试注入规则后同步偏好版本号)
    savePrefs,
    Store,
    RuleLearner: ruleLearner,
    TimelineLearner: timelineLearner,
    ShadowDomRegistry,
    // v6.4 R2a: 由 SviControls 直接承载 (旧 `ui` 转发垫片已删除); 键名保留不改 —— 它是调试句柄,
    //   改名对使用方是破坏性变更, 而语义未变 (原本就是转发到同一个实现点)。
    uiBuilders: SviControls,
    profileKey,
    hash32,
    getMediaSrc,
    evaluateImagePixels,
    BUILTIN_RULES,
    SITE_RULE_TEMPLATE,
    LOGIN_SELECTORS,
    manualOverrideKey,
    addManualOverride,
    // v4.6 收口导出 (单测契约): 状态写点唯一门 + 手动结论解析 + fx/canvas 引擎类
    applyInvertState,
    manualStateFor,
    ImageFxEngine,
    MediaCoverageEngine,
    // v6.4 控件库 (单测契约 + 三处消费点共用; ui 只是它的兼容垫片)
    SviControls,
    // v3.3 纯函数导出 (单测契约): 元素级规则归一化 / 首条命中
    normalizeElementRules,
    firstMatchingElementRule,
    // v6.0 区域分割内核导出: 单测契约 + v6-2 (渲染层) / v6-3 (纠正回路) 的消费入口。
    //   v6-2 / v6-3 **只消费**这里的构造函数与校验, 不得自行实现分割或自造掩码结构。
    REGION_MASK_VERSION,
    REGION_DEFAULTS,
    makeRegionMask,
    validateRegionMask,
    buildRegionMask,
    regionCoverage,
    // v6.0 逐格判定 (与整图判定共用同一单像素谓词 —— 规范 v5.4 §2「同源」)
    detectScrimModalStats,
    evaluateImagePixelStats,
    buildLightTestCtx,
    classifyLightPixel,
    regionCellGrid,
    regionGridRatio,
    // v6.0 形态学 / 连通域 / 默认方向 (单测契约)
    regionDilate,
    regionErode,
    regionClose,
    regionOpen,
    regionComponents,
    regionCarve,
    // v6.0 表达选择 (单测契约): 精确矩形分解 + 掩码 → expr
    regionRectsExact,
    deriveRegionExpr,
    // v6.0 掩码缓存与诊断 (单测契约 + v6-4 的面板诊断行数据源)
    REGION_CACHE_MAX,
    regionMaskKey,
    regionMaskTake,
    regionCacheClear,
    regionDiagnostics,
    // v6.0 与 Action Registry 的接缝 (单测契约): 键构造 + 来源标签决断
    regionMaskKeyFor,
    regionReasonFor,
    // v6.2 区域渲染层 (单测契约 + v6-3 纠正回路的挂载点)
    REGION_RENDER_DEGRADES,
    RegionRenderEngine,
    regionContentRect,
    regionBoxGrid,
    regionRenderExpr,
    regionRootVerdict,
    regionMutexVerdict,
    regionRenderTryMount,
    regionRenderUnmount,
    regionRenderOnSceneChange,
    regionGridFromVideo,
    regionRenderSyncVideo,
    SITE_MATRIX_RULES,
    parseMatrixRules,
    matchMatrixForPage,
    regionCacheDelete,
    // v6.3 纠正与自校准 (单测契约; v6-4 的面板数据源)
    RegionCorrection,
    regionCorrectionStore,
    regionCellFromPoint,
    regionDiffFromFlip,
    regionDiffStats,
    regionCalibrationAdvice,
    regionCalibrationState,
    regionCalibrateNow,
    regionCalibrateRollback,
    regionCorrectionPatch,
    exportStats: () => StatsManager.exportJson(),
    stats: StatsManager,
    engines: {},
  };
  window.__svi.flashGuardOff = sviFlashGuardOff; // v4.3: 防闪光即时拆除句柄 (UI 开关用)
  window.__svi.syncStrictImageVeil = syncStrictImageVeil;
  window.__svi.applyDocumentPiPDark = applyDocumentPiPDark;

  // chrome.storage 后端 (插件形态): 异步装载远端命名空间后重载偏好
  try {
    // v6.4 R2e: 「偏好从存储/远端到来后重放页面态」的**唯一实现点** —— 两个调用方共用:
    //   ① Store.onRemoteLoaded (启动时远端命名空间装载完成);
    //   ② storage.onChanged 订阅 (别的界面刚改完, 本页要跟着变)。
    //   写成函数而不是复制一份, 是因为这两条路径的重放内容必须完全一致 —— 否则会出现
    //   「启动时正确、被外部改动后只改了一半」这类只在特定时序下显形的缺陷。
    const reapplyPrefsFromStore = () => {
      try {
        setState(loadState());
        // v6.6+ (修 09-27): 丢掉引导期可能落下的**空记忆**。siteMediaStore.load() 把首次读到的值
        //   永久记在 this.data；扩展形态下 Store 是异步后端，若那次读取发生在远端装载完成之前，
        //   记下来的就是空 {} → 同一页内 stats() 恒为 0 样本 → 门判恒「不武装」。
        //   就绪后清一次，让随后的读取真正落到镜像上。(改 load() 本体也能修，但它的记忆化语义
        //   被单测钉着，且在「就绪前记录样本」这一角落会改变与远端值的覆盖关系；清一次的副作用面最小。)
        siteMediaStore.data = null;
        // v4.6: prefs 已是 getter, 永远引用活 state, 不再需要显式回写
        updateImageFilterCss();
        applyVideoTune();
        updateFontCss();
        // v5.0: 远端偏好到达后重放页级动作态 (遮罩变量 / peek 门 / dim 层)
        syncMaskVars();
        setPeekGate(actionEnabled('peek'));
        if (actionEnabled('dim')) applyPageDim(true); else applyPageDim(false);
        // v6.6+ (修 09-27): 元素 pending 遮罩的**武装**依赖远端偏好 (flashGuardLevel 的 'media' 档)
        //   与本站样本 (pendingMaskGate)，二者都要等 Store 远端装载完成才可用；而它唯一的武装点
        //   whenRootReady(setupPendingMask) 在**根就绪**(≈document_start)就跑过一次，那时 state 还是
        //   引导期默认值 'document' → 在配置门早退，此后再无重放 → 扩展形态下该档**永不生效**。
        //   （用户脚本形态不受影响: 同步后端在构造期即完成装载，首跑就是正确值 —— 所以这个缺陷
        //   只在插件形态显形，正是 v6.6 修「根未就绪」时漏掉的另一半。）
        //   setupPendingMask 自身幂等 (data-svi-masking / maskPaused / 配置门三重守卫)，
        //   重复调用不会重建 observer。这与 whenRootReady 之于根节点是**同一约定**:
        //   启动动作必须在它依赖的状态就绪后重放。
        syncStrictImageVeil();
        setupPendingMask();
        try {
          const dpip = (typeof window !== 'undefined' && (window as any).documentPictureInPicture) || null;
          if (dpip && dpip.window) applyDocumentPiPDark(dpip.window);
        } catch (e2) { /* ignore */ }
        try { evaluateSitePower(); } catch (e2) { /* ignore */ }
        try {
          const bgr = window.__svi && window.__svi.engines ? window.__svi.engines.bgReplace : null;
          if (bgr) applyPageDarkForSite(getSiteProfile().bgReplace === true);
        } catch (e2) { /* ignore */ }
      } catch (e) { /* ignore */ }
    };

    // chrome.storage 后端 (插件形态): 异步装载远端命名空间后重载偏好
    Store.onRemoteLoaded = reapplyPrefsFromStore;
    Store.init();

      // —— v6.4 R2e: 跨界面偏好同步订阅 ——
      //   订阅 `chrome.storage.onChanged`, 让本页跟随**别的界面**(扩展设置页 / 另一个标签页)
      //   刚写入的偏好, 而不是等下次刷新 —— 这是 PRD 的"任一处修改后另一处刷新即见"之上的一步:
      //   开着的页面也会立刻跟上, 于是它之后那次「整份回写」写的就是**新值**而不是旧值 ——
      //   这正是 R1b 实测的覆盖缺陷 (options 写 13 → 旧页 pagehide 回写 8) 的根治点。
      //   版本仲裁在 Store.resyncLogical 里: 只接受比自己观察到的更新的版本, 故自己的写入
      //   与由它触发的事件都会被跳过, 不会自激。
      if (typeof chrome !== 'undefined' && chrome && chrome.storage && chrome.storage.onChanged) {
        const PREFIX_FOR_SUB = SVI_PREFIX;
        const areaNameOf = (b) => (b === 'chrome-local' ? 'local' : 'sync');
        let resyncTimer = null;
        chrome.storage.onChanged.addListener((changes, areaName) => {
          try {
            if (!changes || areaName !== areaNameOf(Store.backend)) return;
            // 只关心偏好这一个逻辑键: 整值 svi:prefs / 分片清单 svi:prefs.meta / 分片 svi:prefs#i / 版本 svi:prefs.rev
            const prefPrefix = PREFIX_FOR_SUB + 'prefs';
            let hit = false;
            for (const k of Object.keys(changes)) {
              if (k === prefPrefix || k.indexOf(prefPrefix + '.') === 0 || k.indexOf(prefPrefix + '#') === 0) { hit = true; break; }
            }
            if (!hit) return;
            if (resyncTimer) clearTimeout(resyncTimer);
            resyncTimer = setTimeout(async () => {
              resyncTimer = null;
              try {
                if (!Store.ready) return;                        // 自己还在装载中: 启动路径会处理
                if (hasPendingPrefsSave() || Store.pending.has('prefs')) return; // 本页有未落盘的新写入: 勿被前序 onChanged 回声回滚
                const changed = await Store.resyncLogical('prefs');
                if (changed) reapplyPrefsFromStore();
              } catch (e) { /* ignore */ }
            }, 120);                                             // 防抖: 分片写入会连发多条事件
          } catch (e) { /* ignore */ }
        });
      }
  } catch (e) { /* ignore */ }

  // v4.0: 站点电源架构 —— 开机禁用时引擎不启动, 胶囊以"停用态"出现, 电源可热启用
  const siteEnabledAtBoot = siteProfile.enabled !== false;
  runtime.siteActive = siteEnabledAtBoot;

  const uiController = new UIController();
  window.__svi.ui = uiController; // 调试句柄: UI 控制器实例
  // 侧边按钮始终出现: 根节点一出现即构建胶囊 (不等引擎启动), 引擎就绪后 bindStateMachine 复用同一实例
  whenBodyReady(() => {
    try { ensureMainStylesMounted(); } catch (e) { /* ignore */ }
  });
  if (IS_TOP_FRAME) {
    const mountCapsule = () => {
      whenBodyReady(() => {
        try { if (!uiController.root) uiController.buildUI(); } catch (e) { /* ignore */ }
      });
    };
    if (typeof document !== 'undefined' && document.readyState === 'loading' && typeof document.addEventListener === 'function') {
      document.addEventListener('DOMContentLoaded', mountCapsule, { once: true });
    } else {
      mountCapsule();
    }
  }

  // ===== v4.5: 工具栏弹出面板消息通道 (仅插件形态; 用户脚本环境无 chrome.runtime.onMessage) =====
  // 快照给弹窗渲染当前站状态; 命令复用设置面板同一批入口 (setSitePower / 行处理器), 语义零分歧。
  if (IS_TOP_FRAME && typeof chrome !== 'undefined' && chrome && chrome.runtime && chrome.runtime.onMessage) {
    try {
      chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
        try {
          if (!msg || typeof msg.type !== 'string' || msg.type.indexOf('svi-') !== 0) return undefined;
          if (msg.type === 'svi-get-snapshot') {
            const profile = getSiteProfile();
            sendResponse({
              ok: true,
              dormant: !!window.__svi.dormant,
              version: SCRIPT_VERSION,
              variant: SVI_BUILD_VARIANT,
              host: profileKey(),
              siteActive: runtime.siteActive !== false && getSiteProfile().enabled !== false,
              imageOn: state.imageInvert !== false && getSiteProfile().imageInvert !== false,
              videoOn: getSiteProfile().videoInvert !== false,
              bgReplace: getSiteProfile().bgReplace === true,
              // v0.6.15 (design.md D5): 回退值改引 DEFAULT_PREFS —— 此前这里内联了第二份默认值
              //   字面量，改默认值时会漏同步。popup 侧的字面量回退同批收敛（构建期注入 SVI_DEFAULTS）。
              imagePolicy: state.imagePolicy || DEFAULT_PREFS.imagePolicy,
              imgFxMode: state.imgFxMode || DEFAULT_PREFS.imgFxMode,
              presetId: state.presetId || DEFAULT_PREFS.presetId,
              // v0.6.16 (D8 作用域徽标): 本站 imageInvert 覆盖在场时 popup 勾选旁亮「本站」徽标 ——
              //   作用域感知写 (setImagesEffective) 的开合此刻落在站点作用域, 必须让用户看得见。
              imageInvertScoped: !!(profile.override && profile.override.imageInvert !== undefined),
              hoverRestore: state.hoverRestore === true,
              counts: {
                img: document.images ? document.images.length : 0,
                inverted: document.querySelectorAll('[data-svi-inverted="true"]').length,
                fx: document.querySelectorAll('[data-svi-fx]').length,
                bginv: document.querySelectorAll('[data-svi-bginv="true"]').length,
                video: document.querySelectorAll('video').length,
              },
              // v6.4: 站点名单的只读摘要（popup 的「站点」页签渲染用）。
              // 只**新增**字段，既有字段一律不动 —— 老 popup / 老调用方零影响。
              siteMode: state.siteMode || 'all',
              blacklistCount: (state.siteBlacklist || []).length,
              whitelistCount: (state.siteWhitelist || []).length,
              overriddenSites: Object.keys(state.siteOverrides || {}).length,
              listPreview: ((state.siteMode === 'whitelist' ? state.siteWhitelist : state.siteBlacklist) || []).slice(0, 4),
            });
          } else if (msg.type === 'svi-site-power') {
            uiController.setSitePower(msg.on !== false);
            sendResponse({ ok: true, siteActive: runtime.siteActive !== false });
          } else if (msg.type === 'svi-set-pref') {
            const key = String(msg.key || '');
            const v = msg.value;
            if (key === 'imagePolicy' && ['balanced', 'conservative', 'aggressive'].indexOf(v) !== -1) {
              state.imagePolicy = v;
              savePrefs();
              try { window.__svi_image_engine && window.__svi_image_engine.clearCacheAndRescan(); } catch (e) { /* ignore */ }
            } else if (key === 'imgFxMode' && ['full', 'luma', 'key', 'rect', 'grayscale', 'sepia', 'brightness', 'custom'].indexOf(v) !== -1) {
              state.imgFxMode = v;
              savePrefs();
              try { window.__svi_image_engine && window.__svi_image_engine.clearCacheAndRescan(); } catch (e) { /* ignore */ }
            } else if (key === 'presetId' && (v === 'soft-gray' || v === 'amoled')) {
              try {
                uiController.stateMachine && uiController.stateMachine.onUserSelectPreset(v);
              } catch (e) { state.presetId = v; savePrefs(); updateImageFilterCss(); }
            } else if (key === 'hoverRestore') {
              state.hoverRestore = v === true;
              savePrefs();
              updateImageFilterCss();
            } else if (key === 'imageInvert') {
              // v0.6.15 (D1): popup 勾选读的是合成态（imageOn），写也必须作用域感知，
              //   否则本站覆盖否决时勾选永远「点了没用」。语义与胶囊按钮同一处实现。
              uiController.setImagesEffective(v !== false);
            } else {
              sendResponse({ ok: false, error: 'unknown key: ' + key });
              return undefined;
            }
            sendResponse({ ok: true });
          } else if (msg.type === 'svi-site-reset') {
            // v6.4: 清除本站覆盖（popup 的「更多」页签）。与面板的三态循环回继承是同一处状态操作。
            const had = uiController.resetSiteOverrides();
            sendResponse({ ok: true, cleared: !!had, siteActive: runtime.siteActive !== false });
          } else if (msg.type === 'svi-open-settings') {
            uiController.openSettingsModal();
            sendResponse({ ok: true });
          } else if (msg.type === 'svi-open-gallery') {
            uiController.openMediaGallery();
            sendResponse({ ok: true });
          } else {
            sendResponse({ ok: false, error: 'unknown type' });
          }
        } catch (e) {
          try { sendResponse({ ok: false, error: String(e) }); } catch (e2) { /* ignore */ }
        }
        return undefined;
      });
    } catch (e) { /* ignore: 弹窗不可用时页面功能不受影响 */ }
  }

  // v4.0: 引擎启动块 (开机启用 → 立即执行; 开机禁用 → 电源热启用时首启; 幂等)
    bootEngines = function bootEngines() {
    if (window.__svi.enginesBooted) return;
    window.__svi.enginesBooted = true;
    whenBodyReady(() => {
    // 补丁安装前已存在的开放 Shadow Root: 有界一次性收集 (先于引擎首扫)
    try { ShadowDomRegistry.collectExisting(1000); } catch (e) { /* ignore */ }

    // 每个引擎独立错误隔离: 任何一个初始化失败绝不拖垮其它引擎
    // 0.7.0 构建变体门: image 变体跳过视频引擎循环，video 变体跳过图片扫描引擎
    let probeManager = null;
    let detector = null;
    let stateMachine = null;
    let videoFxEngine = null;
    let prefetchScanner = null;
    let imageEngine = null;
    let imageFxEngine = null;
    let bgImageEngine = null;
    let bgrEngine = null;
    let mediaCoverage = null;

    if (VARIANT_VIDEO_ENABLED) {
      try {
        probeManager = new VideoProbeManager();
        window.__svi.engines.video = probeManager;
        // v3.2: 引擎就绪后应用视频画面调节 (此时才有活动视频可重组内联链)
        applyVideoTune();
      } catch (e) {
        debugWarn('[SmartInvert] VideoProbeManager init failed:', e);
      }

      try {
        detector = new LuminanceDetector();
        window.__svi.engines.detector = detector;
      } catch (e) {
        debugWarn('[SmartInvert] LuminanceDetector init failed:', e);
      }

      try {
        videoFxEngine = new VideoFxEngine(probeManager);
        window.__svi.engines.videoFx = videoFxEngine;
      } catch (e) {
        debugWarn('[SmartInvert] VideoFxEngine init failed:', e);
      }

      try {
        prefetchScanner = new VideoPrefetchScanner(timelineLearner);
        window.__svi.engines.prefetch = prefetchScanner;
      } catch (e) {
        debugWarn('[SmartInvert] VideoPrefetchScanner init failed:', e);
      }

      try {
        stateMachine = new HILStateMachine(probeManager, detector, uiController, videoFxEngine);
        window.__svi.engines.hil = stateMachine;
      } catch (e) {
        debugWarn('[SmartInvert] HILStateMachine init failed:', e);
      }
    }

    if (VARIANT_IMAGE_ENABLED) {
      try {
        imageEngine = new ImageInvertEngine();
        window.__svi.engines.image = imageEngine;
      } catch (e) {
        debugWarn('[SmartInvert] ImageInvertEngine init failed:', e);
      }

      try {
        imageFxEngine = new ImageFxEngine();
        window.__svi.engines.imageFx = imageFxEngine;
      } catch (e) {
        debugWarn('[SmartInvert] ImageFxEngine init failed:', e);
      }

      try {
        bgImageEngine = new BgImageEngine();
        window.__svi.engines.bgImage = bgImageEngine;
      } catch (e) {
        debugWarn('[SmartInvert] BgImageEngine init failed:', e);
      }

      try {
        mediaCoverage = new MediaCoverageEngine();
        window.__svi.engines.mediaCoverage = mediaCoverage;
      } catch (e) {
        debugWarn('[SmartInvert] MediaCoverageEngine init failed:', e);
      }
    }

    try {
      bgrEngine = new BackgroundReplaceEngine();
      window.__svi.engines.bgReplace = bgrEngine;
    } catch (e) {
      debugWarn('[SmartInvert] BackgroundReplaceEngine init failed:', e);
    }

    // UI 仅在顶层框架构建; iframe 中引擎静默运行
    if (IS_TOP_FRAME) {
      try {
        uiController.bindStateMachine(stateMachine);
      } catch (e) {
        debugWarn('[SmartInvert] UI init failed:', e);
      }
    }

    // 按站点档案激活背景替换 (只要页面存在 Dark Reader 或其他外部暗色主题占位，一律让出页级暗化，绝不抢先涂黑骗过 detectDarkTheme)
    try {
      if (getSiteProfile().bgReplace && bgrEngine) {
        if (externalDarkThemeKind() || hasDarkReaderPresence()) {
          applyPageDarkForSite(false);
        } else {
          applyPageDarkForSite(true);
        }
      }
    } catch (e) { /* ignore */ }
    });
  }

  if (siteEnabledAtBoot) {
    bootEngines();
  } else if (IS_TOP_FRAME) {
    // 开机即禁用: 引擎不启动, 胶囊折叠为电源态, 可随时热启用
    window.__svi.disabled = true;
    debugInfo('[SmartInvert] 本站点已被用户设置禁用 (胶囊为电源态, 可热启用)');
    whenBodyReady(() => {
      try { uiController.buildUI(); } catch (e) { /* ignore */ }
      try { uiController.setSiteOffState(true); } catch (e) { /* ignore */ }
    });
  }

  // 统计: 每 30s 落盘一次 + 页面隐藏时落盘 + 导出前强制落盘
  setInterval(() => {
    try { StatsManager.flush(); } catch (e) { /* ignore */ }
  }, 30000);

  // v4.2 P5: 定时模式跨档热切换 (60s 轮询; evaluateSitePower 幂等, 状态不变时零动作)
  setInterval(() => {
    try { evaluateSitePower(); } catch (e) { /* ignore */ }
    try { window.__svi.ui && window.__svi.ui.refreshPowerUi(); } catch (e) { /* ignore */ }
  }, 60000);

  // 全量落盘 (统计 + 偏好 + Store 命名空间)
  //   v6.4 R2e: 这条路径只有两个调用方 —— visibilitychange(hidden) 与 pagehide, 都是**卸载/隐藏**
  //   路径, 因此传 asUnload: 它会把内存里那份偏好整份写回, 必须做版本仲裁 (见 Store.flush 注释)。
  function flushEverything() {
    try { StatsManager.flush(); } catch (e) { /* ignore */ }
    try { flushPrefsNow(); } catch (e) { /* ignore */ }
    try { Store.flush({ asUnload: true }); } catch (e) { /* ignore */ }
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      flushEverything();
    }
  });

  if (typeof window.addEventListener === 'function') {
    window.addEventListener('pagehide', () => {
      flushEverything();
    });
  }


  }
