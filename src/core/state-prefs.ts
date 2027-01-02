import { DEFAULT_PREFS, LEGACY_KEY, PREFS_KEY, PRESETS, debugWarn, runtime } from './config-constants.ts';
import { Store } from './store.ts';
import { hash32 } from './utils-actions.ts';
import { getSiteProfile } from './site-rules.ts';
import { applyPageDarkForSite } from './bg-replace-engine.ts';
import { RegionRenderEngine } from './media-coverage-region.ts';
import { bootEngines } from './boot.ts';

  // ==========================================
  // 3. 状态持久化与偏好读写 (v3 → v4 迁移 + svi: 命名空间迁移)
  // ==========================================
  // v4.1: 字体预设栈 (中文优先; loadState 规范化白名单也依赖此表, 必须先于 loadState 定义)
  const FONT_STACKS = {
    sans: '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif',
    serif: '"Noto Serif SC", "Source Han Serif SC", Georgia, "SimSun", serif',
    mono: 'ui-monospace, "Cascadia Code", Consolas, "JetBrains Mono", "Microsoft YaHei", monospace',
    rounded: '"HarmonyOS Sans SC", "MiSans", "PingFang SC", "YouYuan", "幼圆", "Microsoft YaHei", sans-serif',
  };

  export let state = JSON.parse(JSON.stringify(DEFAULT_PREFS));
  export function setState(next) { state = next; prefsRevision++; return state; }
  export function initStatePrefs() {
    state = loadState();
    try { Store.migrateLegacy(); } catch (e) { /* ignore */ }
    try { Store.applyBackendPref(); } catch (e) { /* ignore */ }
    return state;
  }

  export function loadState() {
    const defaults = JSON.parse(JSON.stringify(DEFAULT_PREFS));
    let stored = null;
    let fromLegacy = false;
    try {
      // 1) svi: 命名空间 (Store 镜像, 由 bootSync/init 装载)
      const nsPrefs = Store.get('prefs', null);
      if (nsPrefs && typeof nsPrefs === 'object') {
        stored = nsPrefs;
      } else {
        // 2) 遗留键链: v4 → v3 (迁移源, 读取后原样保留)
        const raw = localStorage.getItem(PREFS_KEY);
        if (raw) {
          stored = JSON.parse(raw);
        } else {
          const legacyRaw = localStorage.getItem(LEGACY_KEY);
          if (legacyRaw) {
            stored = JSON.parse(legacyRaw);
            fromLegacy = true;
          }
        }
      }
    } catch (e) {
      if (!e || e.name !== 'SecurityError') debugWarn('[SmartInvert] Failed to load prefs:', e);
      stored = null;
    }

    const safeStored = (stored && typeof stored === 'object') ? stored : {};
    const merged = { ...defaults, ...safeStored };
    // 对象字段深合并, 防止旧数据缺键导致整块丢失
    merged.imgPresets = { ...defaults.imgPresets, ...(safeStored.imgPresets || {}) };
    merged.imgFxParams = { ...defaults.imgFxParams, ...(safeStored.imgFxParams || {}) };
    merged.siteOverrides = { ...(safeStored.siteOverrides || {}) };
    merged.pos = { ...defaults.pos, ...(safeStored.pos || {}) };
    // v2.0 字段规范化: 存储层数据异常 (损坏/手工篡改) 时回退默认, 防止引擎与 UI 崩溃
    if (!Array.isArray(merged.siteBlacklist)) merged.siteBlacklist = [];
    if (!Array.isArray(merged.siteWhitelist)) merged.siteWhitelist = [];
    if (!Array.isArray(merged.bgExcludeSelectors)) merged.bgExcludeSelectors = [];
    if (!Array.isArray(merged.shieldColors)) merged.shieldColors = [];
    // 原色屏蔽仅接受标准 #rrggbb (拾色器来源), 杜绝异常字符串进入样式与 DOM
    merged.shieldColors = merged.shieldColors.filter((c) => typeof c === 'string' && /^#[0-9a-fA-F]{6}$/.test(c));
    if (!merged.manualOverrides || typeof merged.manualOverrides !== 'object' || Array.isArray(merged.manualOverrides)) {
      merged.manualOverrides = {};
    }
    if (merged.siteMode !== 'all' && merged.siteMode !== 'blacklist' && merged.siteMode !== 'whitelist') {
      merged.siteMode = 'all';
    }
    // v3.0 字段规范化 (schema 3)
    if (['full', 'luma', 'key', 'rect', 'grayscale', 'sepia', 'brightness', 'custom'].indexOf(merged.imgFxMode) === -1) {
      merged.imgFxMode = 'full';
    }
    merged.imgFxParams.lumCutoff = clampNumber(merged.imgFxParams.lumCutoff, 100, 255, 190);
    merged.imgFxParams.satCutoff = clampNumber(merged.imgFxParams.satCutoff, 0, 1, 0.30);
    merged.imgFxParams.keyTol = clampNumber(merged.imgFxParams.keyTol, 10, 160, 60);
    if (typeof merged.imgFxParams.keyColor !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(merged.imgFxParams.keyColor)) {
      merged.imgFxParams.keyColor = '#ffffff';
    }
    if (['off', 'full', 'luma', 'key'].indexOf(merged.videoFxMode) === -1) merged.videoFxMode = 'off';
    if (['off', 'reference', 'takeover'].indexOf(merged.timelineMode) === -1) merged.timelineMode = 'reference';
    merged.learnHits = Math.round(clampNumber(merged.learnHits, 2, 6, 2));
    if (merged.storeBackend !== 'local' && merged.storeBackend !== 'auto') merged.storeBackend = 'auto';
    // v3.1 字段规范化
    if (['balanced', 'conservative', 'aggressive'].indexOf(merged.imagePolicy) === -1) merged.imagePolicy = 'balanced';
    merged.hoverRestore = merged.hoverRestore === true;
    merged.eagerScanBudget = Math.round(clampNumber(merged.eagerScanBudget, 10, 500, 80));
    // v4.6 字段规范化: 本地优先判定开关 (布尔; 损坏数据回退默认开)
    merged.localFirstDecide = merged.localFirstDecide !== false;
    // v3.2 字段规范化: 视频画面调节对象逐字段钳制 (损坏数据回退默认)
    merged.videoTune = { ...defaults.videoTune, ...(safeStored.videoTune || {}) };
    merged.videoTune.enabled = merged.videoTune.enabled === true;
    merged.videoTune.brightness = clampNumber(merged.videoTune.brightness, 0.3, 1.7, 1.0);
    merged.videoTune.contrast = clampNumber(merged.videoTune.contrast, 0.3, 1.7, 1.0);
    merged.videoTune.saturate = clampNumber(merged.videoTune.saturate, 0, 2, 1.0);
    merged.videoTune.warmth = clampNumber(merged.videoTune.warmth, 0, 1, 0);
    merged.videoTune.grayscale = clampNumber(merged.videoTune.grayscale, 0, 1, 0);
    // v3.3 字段规范化: 设置页布局 / 停靠宽度 / 元素级规则
    if (['center', 'left', 'right'].indexOf(merged.settingsLayout) === -1) merged.settingsLayout = 'center';
    merged.settingsWidth = Math.round(clampNumber(merged.settingsWidth, 320, 600, 420));
    merged.elementRules = normalizeElementRules(merged.elementRules);
    // v4.1 字段规范化: 字体覆盖与描边 (布尔 / 枚举白名单 / 数值钳制)
    merged.fontOverride = merged.fontOverride === true;
    if (!FONT_STACKS[merged.fontFamilyPreset]) merged.fontFamilyPreset = 'sans';
    {
      const strokeN = Number(merged.textStroke);
      merged.textStroke = (isNaN(strokeN) ? 0 : Math.max(0, Math.min(1, strokeN)));
    }
    // v4.2 字段规范化: 动态主题与定时模式
    if (['pure-black', 'dark-gray', 'warm-black'].indexOf(merged.bgTone) === -1) merged.bgTone = 'pure-black';
    merged.bgBrightness = clampNumber(merged.bgBrightness, 0.6, 1.4, 1.0);
    merged.bgContrast = clampNumber(merged.bgContrast, 0.7, 1.5, 1.0);
    merged.scheduleEnabled = merged.scheduleEnabled === true;
    merged.scheduleStart = Math.round(clampNumber(merged.scheduleStart, 0, 23, 21));
    merged.scheduleEnd = Math.round(clampNumber(merged.scheduleEnd, 0, 23, 7));
    // v4.3 字段规范化: 防闪光守卫 (默认开)
    merged.flashGuard = merged.flashGuard !== false;
    // v4.6 字段规范化: 暗色遮罩上下文感知 (默认开)
    merged.maskAware = merged.maskAware !== false;
    // 保人像反背景 (默认开，支持现实照片与二次元立绘)
    merged.portraitProtect = merged.portraitProtect !== false;
    if (merged.invertStrength !== 'conservative' && merged.invertStrength !== 'standard'
      && merged.invertStrength !== 'enhanced' && merged.invertStrength !== 'aggressive') {
      merged.invertStrength = 'standard';
    }
    // v5.0 字段规范化: 元素动作开关 (默认全关, 保守) + 遮罩/压暗参数钳制
    // 注意: 此处刻意内联枚举白名单而不用 isMaskStyle() —— 后者依赖 MASK_PRESETS (const),
    // 而 loadState 可能在其实施前被调用, 会撞 TDZ。与既有 settingsLayout 的写法保持一致。
    {
      const a = (merged.actions && typeof merged.actions === 'object' && !Array.isArray(merged.actions)) ? merged.actions : {};
      const sub = (k) => (a[k] && typeof a[k] === 'object' && !Array.isArray(a[k])) ? a[k] : {};
      merged.actions = {
        hide: { enabled: sub('hide').enabled === true, scope: sub('hide').scope === 'rule' ? 'rule' : 'session' },
        mask: { enabled: sub('mask').enabled === true },
        dim: { enabled: sub('dim').enabled === true },
      };
      if (['solid', 'dim', 'frost'].indexOf(merged.maskStyle) === -1) merged.maskStyle = 'dim';
      merged.maskHoverOpacity = clampNumber(merged.maskHoverOpacity, 0, 1, 0.15);
      merged.maskBlur = clampNumber(merged.maskBlur, 0, 40, 8);
      merged.pageDimOpacity = clampNumber(merged.pageDimOpacity, 0, 0.9, 0.35);
    }
    // v5.2 字段规范化: 复查与撤销 (默认全开, 但都不改判定结果, 只提供可逆与可观测)
    merged.undoEnabled = merged.undoEnabled !== false;
    merged.undoStackSize = Math.round(clampNumber(merged.undoStackSize, 1, 100, 30));
    merged.actionToast = merged.actionToast !== false;
    merged.errorSentinel = merged.errorSentinel !== false;
    // v5.3 字段规范化: 数据闭环 (分级/降级默认关; 阈值与样本门钳制)
    merged.learnGrading = merged.learnGrading === true;
    merged.learnStrongHits = Math.round(clampNumber(merged.learnStrongHits, 2, 50, 5));
    merged.learnDemote = merged.learnDemote !== false;
    merged.shapePrior = merged.shapePrior === true;
    merged.shapeMinHosts = Math.round(clampNumber(merged.shapeMinHosts, 2, 20, 3));
    merged.calibrateAuto = merged.calibrateAuto !== false;
    merged.calibrateMinSamples = Math.round(clampNumber(merged.calibrateMinSamples, 1, 50, 5));
    merged.falseInvertRate = clampNumber(merged.falseInvertRate, 0.1, 0.9, 0.3);
    // TEL-01: 匿名诊断遥测 (默认关闭; 端点仅留字符串并截断长度)
    merged.telemetryEnabled = merged.telemetryEnabled === true;
    merged.telemetryEndpoint = typeof merged.telemetryEndpoint === 'string' ? merged.telemetryEndpoint.trim().slice(0, 256) : '';
    // v5.4 字段规范化: 提前判定 (帧序列 / 动图)
    merged.frameSequence = merged.frameSequence !== false;
    merged.frameWindow = Math.round(clampNumber(merged.frameWindow, 2, 8, 3));
    merged.sceneDelta = clampNumber(merged.sceneDelta, 0.1, 0.9, 0.35);
    merged.flashWindowRatio = clampNumber(merged.flashWindowRatio, 0.2, 0.9, 0.5);
    merged.flashWhiteSkip = merged.flashWhiteSkip !== false;
    merged.animatedDetect = merged.animatedDetect !== false;
    if (['keep', 'majority'].indexOf(merged.animMixedPolicy) === -1) merged.animMixedPolicy = 'keep';
    merged.animAllLightRatio = clampNumber(merged.animAllLightRatio, 0.6, 1, 0.9);
    merged.frameSampleCap = Math.round(clampNumber(merged.frameSampleCap, 4, 200, 60));
    merged.animDecodeBudgetMs = Math.round(clampNumber(merged.animDecodeBudgetMs, 10, 300, 40));
    merged.animRecheckMs = Math.round(clampNumber(merged.animRecheckMs, 5, 600, 30));

    // v5.5 字段规范化: 加载前遮罩三档 + **旧布尔无损迁移**
    //   迁移规则: flashGuard=true → 'document' (= v4.6.1 行为), false → 'off', 缺失 → 'document'。
    //   注意必须看**存储里有没有这个键**, 不能看 merged —— defaults 里已经有 'document',
    //   merged 永远拿到合法值, 那样迁移分支永远不执行 (初版就是这个错, 被单测抓到)。
    const rawLevel = (safeStored && typeof safeStored === 'object') ? safeStored.flashGuardLevel : undefined;
    if (['off', 'document', 'media'].indexOf(rawLevel) === -1) {
      merged.flashGuardLevel = (merged.flashGuard === false) ? 'off' : 'media';
    } else {
      merged.flashGuardLevel = rawLevel;
    }
    merged.flashGuard = merged.flashGuardLevel !== 'off';
    merged.maskPending = merged.maskPending !== false;
    merged.strictImageVeil = merged.strictImageVeil === true;
    merged.docPipInvert = merged.docPipInvert !== false;
    merged.maskBudgetMs = Math.round(clampNumber(merged.maskBudgetMs, 200, 5000, 1200));
    merged.maskMaxElements = Math.round(clampNumber(merged.maskMaxElements, 1, 500, 80));
    merged.maskSettleTimeoutMs = Math.round(clampNumber(merged.maskSettleTimeoutMs, 200, 5000, 800));
    merged.siteInvertRate = clampNumber(merged.siteInvertRate, 0.05, 0.95, 0.35);
    merged.siteMinSeen = Math.round(clampNumber(merged.siteMinSeen, 1, 50, 5));
    // v6.0 字段规范化: 自动区域分割 (默认关, 保守; 数值钳制)
    //   注意: 此处刻意内联默认字面量而**不**引用 REGION_DEFAULTS —— 后者是 const 且定义在
    //   像素管线段 (远晚于 loadState 的调用可能时刻), 会撞 TDZ。与 v5.0 actions / settingsLayout
    //   的既有写法保持一致 (见 .trellis/spec/frontend/quality-guidelines.md v5.0 §8.4)。
    merged.regionSegment = merged.regionSegment === true;
    merged.regionGridN = Math.round(clampNumber(merged.regionGridN, 8, 32, 16));
    merged.regionMinAreaRatio = clampNumber(merged.regionMinAreaRatio, 0.01, 0.25, 0.03);
    merged.regionKRects = Math.round(clampNumber(merged.regionKRects, 0, 8, 3));
    // v6.2 区域渲染层 (默认全关; 与 DEFAULT_PREFS / 面板默认值三处一致由 test.js 断言把关)
    merged.regionRender = merged.regionRender === true;
    merged.regionHeartbeatMs = Math.round(clampNumber(merged.regionHeartbeatMs, 100, 5000, 250));
    merged.regionOverlayMax = Math.round(clampNumber(merged.regionOverlayMax, 1, 80, 40));
    // 0.7.2-rc.2 旧版本升级一次性迁移: 老存储中遗留的 balanced / regionRender:false / 250ms 导致升级后封面不反色、无局部遮罩、切换慢
    const prevSchemaVer = Number(safeStored.prefsSchemaVersion) || 0;
    if (stored && prevSchemaVer < 722) {
      if (safeStored.imagePolicy === 'balanced') merged.imagePolicy = 'aggressive';
      if (safeStored.regionRender === false) merged.regionRender = true;
      if (Number(safeStored.regionOverlayMax) <= 8) merged.regionOverlayMax = 40;
      if (Number(safeStored.regionHeartbeatMs) >= 1000) merged.regionHeartbeatMs = 250;
      if (Number(safeStored.sampleIntervalMs) >= 200) merged.sampleIntervalMs = 80;
      if (Number(safeStored.whiteThreshold) >= 58) merged.whiteThreshold = 50;
      if (Number(safeStored.lumThreshold) >= 210) merged.lumThreshold = 200;
      merged.prefsSchemaVersion = 722;
      if (Store.get('prefs', null)) {
        try { const prefsCopy = Object.assign({}, merged); delete prefsCopy.manualOverrides; Store.set('prefs', prefsCopy); } catch (e) { /* ignore */ }
      }
    } else {
      merged.prefsSchemaVersion = Math.max(722, prevSchemaVer);
    }
    // 0.7.2-rc.6+ 一次性迁移: 将所有旧版本 (<726) 继承的 bgReplace:true 复位为 false, 防止抢先涂黑页面骗过 Dark Reader
    if (stored && prevSchemaVer < 726) {
      if (safeStored.bgReplace === true) merged.bgReplace = false;
      merged.prefsSchemaVersion = 726;
      if (Store.get('prefs', null)) {
        try { const prefsCopy = Object.assign({}, merged); delete prefsCopy.manualOverrides; Store.set('prefs', prefsCopy); } catch (e) { /* ignore */ }
      }
    } else if (prevSchemaVer >= 726) {
      merged.prefsSchemaVersion = prevSchemaVer;
    } else if (!stored) {
      merged.prefsSchemaVersion = 726;
    }
    merged.regionStaticOnly = merged.regionStaticOnly === true;
    merged.regionCorrect = merged.regionCorrect === true;
    merged.regionCalibrate = merged.regionCalibrate === true;
    merged.regionCalibrateMinSamples = Math.round(clampNumber(merged.regionCalibrateMinSamples, 2, 100, 5));
    merged.regionCalibrateStep = clampNumber(merged.regionCalibrateStep, 0.001, 0.05, 0.005);
    // 0.7.0 字段规范化: 视频同帧判定 / 快切冷却 / seek 压暗 / 实验预检
    merged.videoSameFrameSync = merged.videoSameFrameSync !== false;
    merged.videoSwitchCooldownMs = Math.round(clampNumber(merged.videoSwitchCooldownMs, 0, 1000, 180));
    merged.videoSeekMask = merged.videoSeekMask !== false;
    merged.videoPrefetchScan = merged.videoPrefetchScan === true;
    // 标签页隔离: 运行时状态绝不入库
    delete merged.invertActive;

    // 手动覆盖记忆: 落盘位于 svi:overrides 独立键 (容量大, 与偏好分键管理)
    // v4.6 集成修复: svi:prefs 按设计会 delete manualOverrides, 所以回退必须满足两点才不丢数据:
    //  (1) "现代键存在但为空" 也算缺失 —— 否则空对象会短路回退 (集成回归 T5a 的真实机制);
    //  (2) 遗留键 (v4 → v3) 独立再读一次 —— 命名空间已写时 safeStored 回退必然落空。
    // 手动覆盖是用户数据 (Alt+点击记忆), 绝不因为另一个键存在就放弃它。
    // 安全性: flushPrefsNow 每次都会用当前 state 重写遗留键, 因此"用户主动清空"时两边同时为空,
    // 不会把已清空的记忆复活。
    let overrides = Store.get('overrides', null);
    const modernOverrides = (overrides && typeof overrides === 'object' && !Array.isArray(overrides)) ? overrides : null;
    if (!modernOverrides || Object.keys(modernOverrides).length === 0) {
      // 两个遗留来源都要合并, 不能二选一: svi:prefs 走迁移时可能残留旧副本,
      // 而遗留键每次 flush 都与当前 state 同步 —— 后者最后写入, 冲突时以它为准。
      const legacyOverrides = {};
      let hasLegacy = false;
      if (safeStored && safeStored.manualOverrides && typeof safeStored.manualOverrides === 'object'
        && !Array.isArray(safeStored.manualOverrides)) {
        Object.assign(legacyOverrides, safeStored.manualOverrides);
        hasLegacy = hasLegacy || Object.keys(safeStored.manualOverrides).length > 0;
      }
      try {
        const rawLegacy = localStorage.getItem(PREFS_KEY) || localStorage.getItem(LEGACY_KEY);
        if (rawLegacy) {
          const parsedLegacy = JSON.parse(rawLegacy);
          const mo = parsedLegacy && parsedLegacy.manualOverrides;
          if (mo && typeof mo === 'object' && !Array.isArray(mo)) {
            Object.assign(legacyOverrides, mo);
            hasLegacy = hasLegacy || Object.keys(mo).length > 0;
          }
        }
      } catch (e) { /* ignore */ }
      overrides = hasLegacy ? legacyOverrides : (modernOverrides || {});
    } else {
      overrides = modernOverrides;
    }
    merged.manualOverrides = overrides;

    if (fromLegacy) {
      // 迁移落盘 (旧 v3 键原样保留, 便于回滚)
      try { localStorage.setItem(PREFS_KEY, JSON.stringify(merged)); } catch (e) { /* ignore */ }
    }
    return merged;
  }

  function clampNumber(v, min, max, def) {
    const n = Number(v);
    if (!isFinite(n)) return def;
    return Math.max(min, Math.min(max, n));
  }

  // 元素级规则归一化 (纯函数, 可单测): 过滤坏条目, 补齐 id, FIFO 上限 200 (保留最新)
  export function normalizeElementRules(list) {
    const src = Array.isArray(list) ? list.slice(-200) : [];
    const out = [];
    const seen = new Set(); // v4.5: 按 (pattern|selector|action) 去重 —— 合并导入必须幂等
    for (const raw of src) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
      const pattern = String(raw.pattern || '').trim();
      const selector = String(raw.selector || '').trim();
      const action = raw.action === 'protect' ? 'protect' : (raw.action === 'invert' ? 'invert' : (raw.action === 'recolor' ? 'recolor' : ''));
      if (!pattern || !selector || !action) continue;
      const id = String(raw.id || hash32(pattern + '|' + selector + '|' + action));
      if (seen.has(id)) continue;
      seen.add(id);
      out.push({
        id,
        pattern,
        selector,
        action,
        note: typeof raw.note === 'string' ? raw.note : '',
        createdAt: Number(raw.createdAt) || 0,
      });
    }
    return out;
  }

  let savePrefsTimer = null;
  export let prefsRevision = 0;

  // 所有偏好写入统一走防抖保存 (300ms)
  export function hasPendingPrefsSave() {
    return savePrefsTimer !== null;
  }

  export function savePrefs() {
    prefsRevision++;
    clearTimeout(savePrefsTimer);
    savePrefsTimer = setTimeout(flushPrefsNow, 300);
  }

  export function flushPrefsNow() {
    clearTimeout(savePrefsTimer);
    savePrefsTimer = null;
    // 遗留 v4 键双写 (回滚通道; v2.0 语义保持不变)
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(state));
    } catch (e) {
      debugWarn('[SmartInvert] Failed to save prefs:', e);
    }
    // svi: 命名空间: 偏好与手动覆盖分键落盘 (manualOverrides 独立为 svi:overrides)
    try {
      const prefsCopy = Object.assign({}, state);
      delete prefsCopy.manualOverrides;
      Store.set('prefs', prefsCopy);
      Store.set('overrides', state.manualOverrides || {});
    } catch (e) { /* ignore */ }
  }

  export function getActiveFilter() {
    if (state.presetId === 'custom') {
      const b = Number(state.brightness || 0.92).toFixed(2);
      const c = Number(state.contrast || 0.90).toFixed(2);
      const s = Number(state.saturate || 1.00).toFixed(2);
      const h = Math.round(state.hueRotate || 180);
      return `invert(1) hue-rotate(${h}deg) brightness(${b}) contrast(${c}) saturate(${s})`;
    }
    const p = PRESETS[state.presetId];
    return p ? p.filter : PRESETS['soft-gray'].filter;
  }

  export function updateImageFilterCss() {
    const f = getActiveFilter();
    const t = (state.transitionMs && state.transitionMs > 0)
      ? `filter ${state.transitionMs}ms cubic-bezier(0.4, 0, 0.2, 1)`
      : 'none';
    const profile = getSiteProfile();
    // v4.2: 站点电源 (含定时档) 挂起时强制熄灭门类 —— 挂起期间 profile 可能仍 enabled
    const imgOn = !!state.imageInvert && runtime.siteActive !== false && profile.enabled !== false && profile.imageInvert !== false;
    // v4.6 集成加固: 能力检测代替真值判定 —— 宿主文档/测试桩可能给出"存在但缺 classList/style"
    // 的 documentElement / body (例如 XML 文档、跨壳框架、以及测试中临时替换的 DOM 桩)。
    // 只判真值会让 .classList.toggle 抛错并中断整个 boot 流程。
    const rootEl = document.documentElement;
    if (rootEl && rootEl.classList && rootEl.style) {
      rootEl.style.setProperty('--svi-img-filter', f);
      rootEl.style.setProperty('--svi-img-transition', t);
      rootEl.classList.toggle('svi-img-invert-on', imgOn);
      // v3.1 R5: 悬停还原开关门类 (关闭后 :hover 还原规则不再命中, 悬停保持反色视图)
      rootEl.classList.toggle('svi-hover-restore', state.hoverRestore === true);
    }
    const bodyEl = document.body;
    if (bodyEl && bodyEl.classList) {
      bodyEl.classList.toggle('svi-img-invert-on', imgOn);
    }
  }

  // ===== v3.2: 独立视频画面调节 (R1) =====
  // 纯函数: 由 videoTune 偏好构建 CSS filter 链; 关闭或全中性时返回 '' (零开销)
  export function buildVideoTuneFilter(t) {
    if (!t || t.enabled !== true) return '';
    const clamp = (v, lo, hi, def) => {
      const n = Number(v);
      if (isNaN(n)) return def;
      return Math.min(hi, Math.max(lo, n));
    };
    const parts = [];
    const b = clamp(t.brightness, 0.3, 1.7, 1.0);
    const c = clamp(t.contrast, 0.3, 1.7, 1.0);
    const s = clamp(t.saturate, 0, 2, 1.0);
    const w = clamp(t.warmth, 0, 1, 0);
    const g = clamp(t.grayscale, 0, 1, 0);
    if (Math.abs(b - 1) > 0.001) parts.push(`brightness(${b.toFixed(2)})`);
    if (Math.abs(c - 1) > 0.001) parts.push(`contrast(${c.toFixed(2)})`);
    if (Math.abs(s - 1) > 0.001) parts.push(`saturate(${s.toFixed(2)})`);
    if (w > 0.001) parts.push(`sepia(${w.toFixed(2)})`);
    if (g > 0.001) parts.push(`grayscale(${g.toFixed(2)})`);
    return parts.join(' ');
  }

  // 应用器: 同步 CSS 变量 + 门控类, 并让活动视频的内联滤镜重组 (反色链 + 画面调节链)
  export function applyVideoTune() {
    const tuneFilter = buildVideoTuneFilter(state.videoTune);
    if (document.documentElement) {
      document.documentElement.style.setProperty('--svi-video-tune', tuneFilter || 'none');
      document.documentElement.classList.toggle('svi-video-tune', !!tuneFilter);
    }
    // 活动视频可能正被反色 (内联滤镜优先级高于样式表规则) → 重组内联链以叠加画面调节
    const probe = (window.__svi && window.__svi.engines) ? window.__svi.engines.video : null;
    if (probe && probe.currentVideo) {
      probe.applyFilterToCurrent();
    }
  }

  // ===== v4.0: 站点电源热生效层 =====
  // runtime 态 (绝不落盘): false 时页面必须呈现"脚本未运行"——引擎入口全闸, 副作用全拆。
  // 挂起清单: html 门类 / data-svi-* 属性族 / 视频内联滤镜与特效覆盖层 / 背景替换 / 胶囊折叠。
  function stripSviSideEffects() {
    try {
      document.querySelectorAll(
        '[data-svi-inverted], [data-svi-bginv], [data-svi-checked-src], [data-svi-fx], [data-svi-fx-off], [data-svi-checked], [data-svi-bgr-bg], [data-svi-bgr-bd], [data-svi-bgr-fg], [data-svi-region]'
      ).forEach((el) => {
        el.removeAttribute('data-svi-inverted');
        el.removeAttribute('data-svi-bginv');
        el.removeAttribute('data-svi-checked-src');
        el.removeAttribute('data-svi-fx');
        el.removeAttribute('data-svi-fx-off');
        el.removeAttribute('data-svi-checked');
        el.removeAttribute('data-svi-bgr-bg');
        el.removeAttribute('data-svi-bgr-bd');
        el.removeAttribute('data-svi-bgr-fg');
        el.removeAttribute('data-svi-region');
      });
      document.querySelectorAll('.svi-fx-overlay').forEach((el) => { try { el.remove(); } catch (e) { /* ignore */ } });
      // v6.2: 区域反色覆盖层与它的 <clipPath> 定义一并拆除
      //   (clipPath 容器就挂在覆盖层内部, 所以 remove() 覆盖层即同时回收定义 —— 生命周期天然随层)
      document.querySelectorAll('.svi-region-overlay').forEach((el) => { try { el.remove(); } catch (e) { /* ignore */ } });
      try { RegionRenderEngine.unmountAll('site-off'); } catch (e) { /* ignore */ }
      document.querySelectorAll('.svi-playing, .svi-fx-hover').forEach((el) => {
        try { el.classList.remove('svi-playing', 'svi-fx-hover'); } catch (e) { /* ignore */ }
      });
      try {
        document.documentElement.classList.remove('svi-font-on', 'svi-stroke-on'); // v4.1 字体/描边一并拆除
        document.documentElement.removeAttribute('data-svi-bgr-partial'); // v4.3 局部改色门一并拆除
      } catch (e) { /* ignore */ }
      document.querySelectorAll('video[data-svi-poster]').forEach((v: any) => {
        if (v.dataset) delete v.dataset.sviPoster;
      });
    } catch (e) { /* ignore */ }
  }

  function applySitePower(on) {
    const eng = (window.__svi && window.__svi.engines) || {};
    if (!on) {
      if (runtime.siteActive === false) return;
      runtime.siteActive = false;
      // 视频链: 退出反色态, 撤内联滤镜, 释放特效覆盖层 (检测循环经 profile 闸自行休眠)
      const hil = eng.hil || null;
      if (hil && runtime.invertActive) {
        runtime.invertActive = false;
        try {
          const cv = hil.probe && hil.probe.currentVideo;
          if (cv && hil.timeline) hil.timeline.recordEnd(cv);
        } catch (e) { /* ignore */ }
      }
      try {
        const cv = hil && hil.probe && hil.probe.currentVideo;
        if (cv) {
          cv.style.removeProperty('filter');
          cv.style.removeProperty('transition');
        }
      } catch (e) { /* ignore */ }
      try { eng.videoFx && eng.videoFx.teardown(); } catch (e) { /* ignore */ }
      stripSviSideEffects();
      try { updateImageFilterCss(); } catch (e) { /* ignore */ } // profile.enabled=false → 门类移除
      try {
        document.documentElement.classList.remove('svi-video-tune');
        document.documentElement.style.setProperty('--svi-video-tune', 'none');
      } catch (e) { /* ignore */ }
      try { applyPageDarkForSite(false); } catch (e) { /* ignore */ }
      try { window.__svi.ui && window.__svi.ui.setSiteOffState(true); } catch (e) { /* ignore */ }
    } else {
      if (runtime.siteActive === true) return;
      runtime.siteActive = true;
      if (!window.__svi.enginesBooted) {
        bootEngines(); // 开机即禁用的页面: 电源热启用时首启引擎簇
      } else {
        try { window.__svi_image_engine && window.__svi_image_engine.clearCacheAndRescan(); } catch (e) { /* ignore */ }
        try {
          const bg = eng.bgImage;
          if (bg && typeof bg.sweep === 'function') bg.sweep();
        } catch (e) { /* ignore */ }
        try { applyPageDarkForSite(getSiteProfile().bgReplace === true); } catch (e) { /* ignore */ }
      }
      try { updateImageFilterCss(); } catch (e) { /* ignore */ } // 恢复门类 (enabled=true → 重新点亮)
      try { applyVideoTune(); } catch (e) { /* ignore */ }      // 恢复视频画面调节
      try { updateFontCss(); } catch (e) { /* ignore */ }       // 恢复字体覆盖与描边
      try { window.__svi.ui && window.__svi.ui.setSiteOffState(false); } catch (e) { /* ignore */ }
      try { window.__svi.ui && window.__svi.ui.syncVisuals(); } catch (e) { /* ignore */ }
    }
  }

  // ===== v4.2 P5: 定时模式 (时段外等同站点停用; 支持跨零点; 起止相同视为全天) =====
  export function scheduleActiveNow() {
    if (!state.scheduleEnabled) return true;
    const h = new Date().getHours();
    const s = Math.round(Number(state.scheduleStart) || 0);
    const e = Math.round(Number(state.scheduleEnd) || 0);
    if (s === e) return true;
    return s < e ? (h >= s && h < e) : (h >= s || h < e);
  }

  export function evaluateSitePower() {
    let on = true;
    try { on = getSiteProfile().enabled !== false && scheduleActiveNow(); } catch (e) { /* ignore */ }
    applySitePower(on);
  }

  // ===== v4.1: 字体覆盖与文字描边 =====
  // CSS 变量 + html 门类 (非 filter, 不触碰"禁止 html/body 滤镜"硬规则); 站点挂起即灭。
  export function updateFontCss() {
    if (!document.documentElement) return;
    const on = state.fontOverride === true && runtime.siteActive !== false;
    const strokePx = Number(state.textStroke) || 0;
    const strokeOn = strokePx > 0.001 && runtime.siteActive !== false;
    document.documentElement.style.setProperty('--svi-font-family', FONT_STACKS[state.fontFamilyPreset] || FONT_STACKS.sans);
    document.documentElement.style.setProperty('--svi-text-stroke', strokePx.toFixed(2) + 'px');
    document.documentElement.classList.toggle('svi-font-on', on);
    document.documentElement.classList.toggle('svi-stroke-on', strokeOn);
  }

