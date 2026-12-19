/*!
 * ============================================================
 * universal-smart-invert — browser extension content script
 * GENERATED FILE — DO NOT EDIT.
 * Built by scripts/build-extension.js from universal-smart-invert.user.js
 * Source version: 0.7.1
 *
 * Prelude contract (see scripts/build-extension.js header):
 *   - EXT_MODE (wrapper scope)   → core claims coexistence kind 'ext'
 *   - GM_xmlhttpRequest          → fetch shim (blob / onload / onerror / ontimeout)
 *   - GM.xmlHttpRequest          → alias of the same shim (core fallback path)
 *   - GM_addStyle                → <style> element shim
 *   - Store backend              → none needed; core detects chrome.storage natively
 * ============================================================ */
(function () {
  'use strict';

  // Coexistence handshake: the core below resolves OWNER_KIND to 'ext' from
  // this wrapper-scoped flag. Kept off window so page scripts (and a
  // userscript sharing this world in tests) never observe it.
  var EXT_MODE = true;

  // 09-29 (R3.3): 取字节请求优先走**后台脚本的跨域通道**（内容脚本自己 fetch 受 CORS 限制）,
  // 通道不可用/失败/超时才回落 plain fetch。契约形状保持不变（blob / onload / onerror /
  // ontimeout）—— 核心的 gmFetchBlob 只认这个形状, 故核心零改动。
  function __sviGmXhrViaSw(opts, onFail) {
    var settled = false;
    var timer = null;
    var once = function (fn) {
      return function () { if (settled) return; settled = true; if (timer) clearTimeout(timer); fn.apply(null, arguments); };
    };
    var fail = once(onFail);
    try {
      if (typeof chrome === 'undefined' || !chrome.runtime || typeof chrome.runtime.sendMessage !== 'function') { fail(); return; }
      if (opts.timeout > 0) timer = setTimeout(fail, opts.timeout);
      chrome.runtime.sendMessage({ type: 'svi-fetch-bytes', url: opts.url }, function (res) {
        // lastError 必须在回调内读取, 否则控制台会报 unchecked runtime.lastError
        var lastErr = (typeof chrome.runtime.lastError !== 'undefined') ? chrome.runtime.lastError : null;
        if (lastErr || !res || !res.ok || typeof res.b64 !== 'string') { fail(); return; }
        var done = once(function () {
          try {
            // 解 base64 → Uint8Array → Blob (见 sw.js 顶部注释: 为什么不能直接传字节)
            var bin = atob(res.b64);
            var u8 = new Uint8Array(bin.length);
            for (var i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
            var blob = new Blob([u8], { type: res.type || 'application/octet-stream' });
            if (typeof opts.onload === 'function') opts.onload({ status: 200, response: blob, responseHeaders: '' });
          } catch (e) { if (typeof opts.onerror === 'function') opts.onerror(e); }
        });
        done();
      });
    } catch (e) { fail(); }
  }

  // GM_xmlhttpRequest shim over fetch. Matches the core's gmFetchBlob usage:
  // responseType 'blob' → res.response is a Blob; 2xx + truthy response →
  // onload; abort on opts.timeout (ms) → ontimeout; network failure → onerror.
  // Note: an MV3 content script cannot bypass page CORS with fetch; the
  // core's decode chain already degrades gracefully when a fetch fails.
  function __sviGmXhrViaFetch(opts) {
    opts = opts || {};
    var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    var timedOut = false;
    var timer = null;
    if (ctrl && opts.timeout > 0) {
      timer = setTimeout(function () {
        timedOut = true;
        try { ctrl.abort(); } catch (e) { /* ignore */ }
      }, opts.timeout);
    }
    fetch(opts.url, { method: opts.method || 'GET', signal: ctrl ? ctrl.signal : undefined })
      .then(function (res) {
        if (opts.responseType === 'blob') {
          return res.blob().then(function (blob) { return { status: res.status, response: blob }; });
        }
        return res.text().then(function (text) { return { status: res.status, response: text }; });
      })
      .then(function (result) {
        if (timer) clearTimeout(timer);
        if (typeof opts.onload === 'function') opts.onload(result);
      })
      .catch(function (err) {
        if (timer) clearTimeout(timer);
        if (timedOut) {
          if (typeof opts.ontimeout === 'function') opts.ontimeout();
          return;
        }
        if (typeof opts.onerror === 'function') opts.onerror(err);
      });
  }

  function __sviGmXhr(opts) {
    opts = opts || {};
    // 只有"取字节"(responseType blob) 才值得多一层转发; 文本拉取走页面 fetch 更直接
    if (opts.responseType !== 'blob' || opts.method === 'POST') { __sviGmXhrViaFetch(opts); return; }
    var fellBack = false;
    __sviGmXhrViaSw(opts, function () {
      if (fellBack) return;
      fellBack = true;
      __sviGmXhrViaFetch(opts);
    });
  }

  var GM_xmlhttpRequest = __sviGmXhr;
  var GM = { xmlHttpRequest: __sviGmXhr };

  var GM_addStyle = function (css) {
    try {
      var el = document.createElement('style');
      el.textContent = String(css);
      (document.head || document.documentElement).appendChild(el);
    } catch (e) { /* ignore */ }
  };

  /* ==== core body (userscript source, metadata block stripped) ==== */
(function () {
  'use strict';

  // ==========================================
  // 1. 配置与常量定义
  // ==========================================
  const SCRIPT_VERSION = '0.7.1';
  // 构建变体门: full(合体版) | image(纯图片专精) | video(纯视频专精)。
  // scripts/build-variants.js 在派生构建时替换本常量；主真源始终为 'full'。
  const SVI_BUILD_VARIANT = /* SVI_VARIANT_START */'full'/* SVI_VARIANT_END */;
  const VARIANT_IMAGE_ENABLED = SVI_BUILD_VARIANT !== 'video';
  const VARIANT_VIDEO_ENABLED = SVI_BUILD_VARIANT !== 'image';
  const PREFS_KEY = 'universal_smart_invert_v4';   // v2.0 遗留偏好键 (迁移源, 迁移后原样保留以便回滚)
  const LEGACY_KEY = 'universal_smart_invert_v3';  // v1.x 旧键 (仅读取迁移, 保留不删以便回滚)
  const STATS_KEY = 'universal_smart_invert_stats_v1'; // v2.0 遗留统计键 (保留写入以兼容回滚)
  const SVI_PREFIX = 'svi:';                       // v3.0 统一存储命名空间 (全部经 Store 读写)

  const PRESETS = {
    'soft-gray': {
      id: 'soft-gray',
      name: '柔和灰',
      brightness: 0.92,
      contrast: 0.90,
      saturate: 1.00,
      hueRotate: 180,
      filter: 'invert(1) hue-rotate(180deg) brightness(0.92) contrast(0.90)',
    },
    'amoled': {
      id: 'amoled',
      // v0.6.15 (design.md D3): 名称三处统一 —— schema 下拉 / popup 色卡都叫「夜间纯黑」,
      //   唯独 PRESETS.name 是「纯黑」, 面板按钮因此显示短名。以 schema 为准。
      name: '夜间纯黑',
      brightness: 0.75,
      contrast: 1.10,
      saturate: 1.00,
      hueRotate: 180,
      filter: 'invert(1) hue-rotate(180deg) brightness(0.75) contrast(1.10)',
    },
  };

  const IMG_COLOR_PRESETS = [
    { id: 'white', name: '标准纯白', color: '#FFFFFF', rgb: [255, 255, 255] },
    { id: 'gray', name: '纸质浅灰', color: '#F5F5F5', rgb: [245, 245, 245] },
    { id: 'cream', name: '米黄暖白', color: '#FAF0E6', rgb: [250, 240, 230] },
    { id: 'coolBlue', name: '冷调淡蓝', color: '#F0F8FF', rgb: [240, 248, 255] },
  ];

  // v3.3: 图片特效模式清单 (设置页图片区与本站覆盖两处下拉共用; describe 为选中后的动态说明)
  const IMG_FX_MODES = [
    { v: 'full', label: '完整反色', describe: '整图经标准滤镜反色，悬停可查看原图。' },
    { v: 'luma', label: '亮度反色', describe: '仅反色高于明度线且低饱和的浅色像素。' },
    { v: 'key', label: '键色反色', describe: '仅反色接近目标键色的像素。' },
    { v: 'rect', label: '区域反色', describe: '按 Alt+Shift+拖拽框选的区域反色。' },
    { v: 'grayscale', label: '灰度化', describe: '整图去色成为黑白。' },
    { v: 'sepia', label: '怀旧泛黄', describe: '整图呈泛黄暖调。' },
    { v: 'brightness', label: '提亮', describe: '整图提升亮度。' },
    { v: 'custom', label: '自定义', describe: '按画面滤镜参数逐像素处理。' },
  ];

  function hexToRgb(hex) {
    if (!hex || typeof hex !== 'string') return [255, 255, 255];
    const c = hex.replace('#', '').trim();
    if (c.length === 3) {
      return [
        parseInt(c[0] + c[0], 16),
        parseInt(c[1] + c[1], 16),
        parseInt(c[2] + c[2], 16)
      ];
    }
    if (c.length === 6) {
      return [
        parseInt(c.substring(0, 2), 16),
        parseInt(c.substring(2, 4), 16),
        parseInt(c.substring(4, 6), 16)
      ];
    }
    return [255, 255, 255];
  }

  const DEFAULT_PREFS = {
    enabled: true,           // 脚本总使能
    autoDetect: true,        // 视频智能自动反色检测
    imageInvert: true,       // 网页浅色图片智能反色 (总开关)
    presetId: 'soft-gray',   // 当前预设 ('soft-gray' | 'amoled' | 'custom')

    // 网页浅色图表检测与色图参数 (开箱即用)
    imgGeneralLight: true,   // 全浅色通用自适应检测
    imgPresets: {            // 预设浅色色卡开关 (默认全部激活)
      white: true,
      gray: true,
      cream: true,
      coolBlue: true
    },
    imgCustomColor: '#ffffff', // 自定义色图选色 (HEX)
    imgTolerance: 35,        // 目标色彩色差容差 (10 ~ 80)
    imgLumCutoff: 180,       // 浅色感知明度阈值 (150 ~ 240)
    imgAreaThreshold: 48,    // 浅色面积占比阈值百分比 (25 ~ 90)
    minImgSize: 48,          // 正文图片最小检测尺寸: 32 ~ 300px

    // 滤镜微调参数 (双向滑动条 + 数值填空)
    brightness: 0.92,
    contrast: 0.90,
    saturate: 1.00,
    hueRotate: 180,

    // 切换速度与过渡动画
    transitionMs: 0,

    // 智能检测参数
    sampleIntervalMs: 250,
    whiteThreshold: 60,
    lumThreshold: 210,
    exitHysteresisMs: 1500,

    settingsOpen: false,
    advancedOpen: false,
    pos: { x: null, y: null, edge: 'right' }, // 悬浮胶囊位置

    // ===== v2.0 新增偏好 =====
    siteMode: 'all',           // 站点管理模式: 'all' | 'blacklist' | 'whitelist'
    siteBlacklist: [],         // 黑名单域名模式: 'example.com', '*.163.com'
    siteWhitelist: [],         // 白名单域名模式
    siteOverrides: {},         // 本站覆盖: { '<pattern>': { enabled, videoInvert, imageInvert, bgReplace, imgFxMode, excludeSelectors: [], shieldColors: [] } }
    rulesEnabled: true,        // 内置站点规则库总开关 (v3.0 降级为种子/兜底规则)
    shieldColors: [],          // 全局原色屏蔽列表 ('#rrggbb')
    manualOverrides: {},       // Alt+点击手动覆盖记忆: { '<host>|<src>': 'invert' | 'restore' | {rect} } (FIFO 上限 400; 落盘至 svi:overrides)
    statsEnabled: true,        // 本地数据统计开关
    bgReplace: true,           // 页级暗化全局默认: 全网浅色站点自动暗化 (站点覆盖可关)
    bgExcludeSelectors: [],    // 背景替换全局排除选择器 (登录块等)

    // ===== v3.0 新增偏好 (schema 3) =====
    imgFxMode: 'full',         // 图片特效模式: 'full'|'luma'|'key'|'rect'|'grayscale'|'sepia'|'brightness'|'custom'
    imgFxParams: {             // 特效参数 (亮度/键色反色等)
      lumCutoff: 190,          // 亮度反色: 明度阈值 (仅反色 >= 阈值 的像素)
      satCutoff: 0.30,         // 亮度反色: 饱和度上限 (低于该饱和度才参与)
      keyColor: '#ffffff',     // 键色反色: 目标键色 (HEX)
      keyTol: 60,              // 键色反色: 颜色距离容差
    },
    videoFxMode: 'off',        // 视频特效引擎: 'off'(CSS 滤镜) | 'full' | 'luma' | 'key' (GPU 覆盖层)
    timelineMode: 'reference', // 时间线记忆模式: 'off' | 'reference'(参考预布防) | 'takeover'(接管)
    learnHits: 2,              // 自学习规则激活命中次数 (2 ~ 6)
    storeBackend: 'auto',      // 存储后端: 'auto' | 'local' (自动: chrome.sync → GM → localStorage)

    // ===== v3.1 新增偏好 =====
    imagePolicy: 'balanced',   // 图片反色策略 (R4): 'balanced'(默认) | 'conservative' | 'aggressive'(=v3.0 仅尺寸门)
    hoverRestore: false,       // 悬停显示原图 (默认关闭: 悬停保持反色视图)
    eagerScanBudget: 80,       // eager 初始处理预算 (R1): 启动时已加载完成的图片不等待视口交叉, 最多处理 N 张

    // ===== v4.1 新增偏好: 字体覆盖与文字描边 =====
    fontOverride: false,       // 字体覆盖总开关: 关闭时零开销
    fontFamilyPreset: 'sans',  // 'sans' | 'serif' | 'mono' | 'rounded'
    textStroke: 0,             // 文字描边粗细 px (0 = 关闭, 0 ~ 1)

    // ===== v4.2 新增偏好: 动态深色主题调节 (P1/P2) + 定时模式 (P5) =====
    bgTone: 'pure-black',      // 动态主题色调: 'pure-black' | 'dark-gray' | 'warm-black'
    bgBrightness: 1.0,         // 页面亮度倍率 (0.6 ~ 1.4, 仅动态主题生成路径, 非 filter)
    bgContrast: 1.0,           // 页面对比度倍率 (0.7 ~ 1.5, 仅动态主题生成路径)
    scheduleEnabled: false,    // 定时模式: 仅设定时段自动启用反色
    scheduleStart: 21,         // 起始小时 (0 ~ 23)
    scheduleEnd: 7,            // 结束小时 (0 ~ 23, 支持跨零点)

    // ===== v4.3 新增偏好: 防闪光守卫 =====
    flashGuard: true,          // 防闪光黑底: 深色站点加载前先铺黑底消除白闪 (仅动态主题站生效)

    // ===== v4.6 新增偏好: 暗色遮罩上下文感知 (任务 v4.6-4) =====
    maskAware: true,           // 遮罩感知: 祖先暗色蒙层下合成观感已暗, 不再对媒体自动反色; 关闭即回到旧行为

    // ===== v3.2 新增偏好: 独立视频画面调节 (与反色可组合) =====
    videoTune: {
      enabled: false,          // 总开关: 关闭时不施加任何画面调节 (零开销)
      brightness: 1.0,         // 亮度 (0.30 ~ 1.70, 1 = 原样)
      contrast: 1.0,           // 对比度 (0.30 ~ 1.70)
      saturate: 1.0,           // 饱和度 (0.00 ~ 2.00)
      warmth: 0,               // 暖色 (sepia 0 ~ 1, 夜间护眼)
      grayscale: 0,            // 黑白 (0 ~ 1)
    },

    // ===== v3.3 新增偏好: 设置页布局 + 元素级规则 =====
    settingsLayout: 'center',  // 设置页布局: 'center'(居中窗口) | 'left'(靠左停靠) | 'right'(靠右停靠)
    settingsWidth: 420,        // 停靠形态宽度 px (320 ~ 600)
    elementRules: [],          // 元素级规则: [{ id, pattern, selector, action: 'invert'|'protect', note, createdAt }]

    // ===== v4.6 新增偏好: 本地优先判定 (R1/R2: 判定依据 = 本地已渲染状态, 与网络交付解耦) =====
    localFirstDecide: true,    // 本地优先判定总开关: false 回退 v4.5 旧行为 (未解码等 load, 不做本地保守判定)

    // ===== v5.0 新增偏好: 元素动作 (hide / mask / dim 默认全关 —— 保守; peek 复用既有 hoverRestore) =====
    // 开关矩阵契约: 每个动作的"是否启用"由 actionEnabled(id) 统一读取, UI 不得自行判断。
    actions: {
      hide: { enabled: false, scope: 'session' }, // 元素屏蔽: 临时(仅本会话) | 永久(写学习规则)
      mask: { enabled: false },                   // 遮罩: 预设见 maskStyle
      dim: { enabled: false },                    // 全页温和压暗
    },
    maskStyle: 'dim',          // 遮罩预设 (solid 全遮挡 | dim 暗色半透明 | frost 毛玻璃)
    maskHoverOpacity: 0.15,    // 悬停揭开后的不透明度 (0 ~ 1) —— 「可移动鼠标解除」的力度
    maskBlur: 8,               // 毛玻璃模糊半径 px (0 ~ 40)
    pageDimOpacity: 0.35,      // 全页压暗不透明度 (0 ~ 0.9)

    // ===== v5.2 新增偏好: 复查与撤销 (任务 v5-2) =====
    undoEnabled: true,         // 撤销栈总开关 (关闭后不入栈, Alt+Z 无效)
    undoStackSize: 30,         // 撤销栈容量 (1 ~ 100; 仅内存)
    actionToast: true,         // 可交互提示: 批量操作时给一个带「撤销」按钮的 toast
    errorSentinel: true,       // 误反哨兵: 记录用户修正并在 24h 内重复还原时提示

    // ===== v5.3 新增偏好: 数据闭环 (任务 v5-3) =====
    learnGrading: false,       // hits 分级: 弱规则(hits<5)只能在种子之后出结论。**默认关** ——
                               //   开启会改变既有学习规则的行为(见 design D-1), 故需用户显式选择
    learnStrongHits: 5,        // 强规则门 (2 ~ 50)
    learnDemote: true,         // 负反馈降级: 规则命中后被用户覆盖 → 降级; 连续 2 次禁用
    shapePrior: false,         // 形状跨站先验: 最弱兜底来源, 默认关
    shapeMinHosts: 3,          // 形状先验门: 至少几个不同 host (2 ~ 20)
    calibrateAuto: true,       // 阈值自校准**自动收紧** (只收紧; 放松需手动点)
    calibrateMinSamples: 5,    // 触发校准所需的最少修正样本 (1 ~ 50)
    falseInvertRate: 0.3,      // 误反占比阈值 (0.1 ~ 0.9)

    // ===== v5.4 新增偏好: 提前判定 (任务 v5-4) =====
    frameSequence: true,       // 视频帧序列判定 (滑动窗 + 两个门); false 回退单帧判 (v5.3 语义)
    frameWindow: 3,            // 滑动窗帧数 (2 ~ 8)
    sceneDelta: 0.35,          // 场景跃变门 (0.1 ~ 0.9)
    flashWindowRatio: 0.5,     // 转场白闪门: 窗口内白帧占比低于此值即判为闪光 (0.2 ~ 0.9)
    flashWhiteSkip: true,      // 转场白闪不切换 (防误触发)
    animatedDetect: true,      // 动图全帧谱分析 (ImageDecoder 不可用时自动降级)
    animMixedPolicy: 'keep',   // 混合型动图策略: keep(默认, 不反) | majority(按多数帧近似)
    animAllLightRatio: 0.9,    // 全浅 / 全深的白帧占比门 (0.6 ~ 1)
    frameSampleCap: 60,        // 谱分析最多解多少帧 (4 ~ 200; 超出按 stride 抽帧)
    animDecodeBudgetMs: 40,    // 谱分析毫秒预算 (10 ~ 300; 超限用已解帧出结论)
    animRecheckMs: 30,         // 动图结论多久后允许复议一次 (秒, 5 ~ 600)

    // ===== v5.5 新增偏好: 加载前遮罩 (任务 v5-5) =====
    // 三档取代原布尔 flashGuard (旧值由 loadState 无损迁移: true=document / false=off)。
    // 默认 document = v4.6.1 行为, 故默认零回归。
    flashGuardLevel: 'media',    // off | document(文档级黑底) | media(+ 元素 pending 遮罩, 默认: 抢先深色)
    maskPending: true,           // media 档下是否启用元素 pending 遮罩
    maskBudgetMs: 1200,          // 遮罩总时长预算 (超限全部摘罩放行)
    maskMaxElements: 80,         // 同时遮罩的元素数上限 (超出部分不打标)
    maskSettleTimeoutMs: 800,    // 单元素摘罩超时兜底
    siteInvertRate: 0.35,        // 本站"已知会反色"门: 历史反色率门
    siteMinSeen: 5,              // 本站"已知会反色"门: 最少样本数

    // ===== v6.0 新增偏好: 自动区域分割 (任务 v6-1, 部分反色的内核) =====
    // 默认**全部关闭** —— 整图反色仍是主路径, 区域分割是同一管线的边际扩展。
    // 关闭时零分割调用、零属性写入, 与 v5.0.0 行为一致 (父 PRD AC-6)。
    regionSegment: false,        // 区域分割总开关
    regionGridN: 16,             // 降采样网格 N×N (8 ~ 32; 越大越细, 耗时越高)
    regionMinAreaRatio: 0.03,    // 最小连通域面积门 (占全图比例) —— D3「保守大块」
    regionKRects: 3,             // 矢量快路径的矩形数上限 K (0 ~ 8; 0 = 只保留退化的零矩形表达)
    // v6.2 区域渲染层 (部分反色) —— 默认全关
    regionRender: false,         // 部分反色渲染总开关 (关时零覆盖层/零新增节点)
    regionHeartbeatMs: 1000,     // 视频/GIF 掩码重算心跳 (200 ~ 5000)
    regionOverlayMax: 8,         // 全局覆盖层上限 (1 ~ 50)
    regionStaticOnly: false,     // 仅静态图 (视频/GIF 不挂覆盖层, 规避场景渐变时的掩码滞后)
    // ===== v6.3 纠正与自校准 —— 默认全关 (不纠正也完全可用) =====
    regionCorrect: false,        // 区域纠正模式 (默认关; 需用户主动进入)
    regionCalibrate: false,      // 用纠正数据自校准 (默认关)
    regionCalibrateMinSamples: 5, // 累积门: 样本数达到才评估
    regionCalibrateStep: 0.005,  // 单次调整幅度上限 (面积门步长)

    // ===== 0.7.0 视频同帧零延迟判定、快切冷却与实验预检 =====
    videoSameFrameSync: true,    // WebGL 可读视频在绘制上屏前同帧判定并切换 u_mode（零帧延迟）
    videoSwitchCooldownMs: 180,  // 连续快速切换最短冷却时长 (ms, 0~1000)，抑制快切灰闪/白闪
    videoSeekMask: true,         // seek 拖动期间瞬时压暗保护，避免跨场景跳变白闪
    videoPrefetchScan: false,    // 实验模式: 对同源/CORS 非 DRM 有限时长视频后台预检未来窗口
  };

  // 运行时状态 (仅存于内存, 每个标签页独立, 绝不写入存储 —— 标签页隔离)
  const runtime = {
    invertActive: false,          // 视频反色当前是否生效
    currentDetectedScene: 'normal',
    userRejectedScene: null,
    normalSceneCount: 0,
    fileAccessBlocked: false,     // file:// 页面且文件访问被拦截 (UI 显示一次性提示)
    fxTransformsInFlight: 0,      // 图片特效当前并发数 (诊断)
    maskPaused: false,            // v5.5: 用户按过 Esc/胶囊逃生 → 本会话不再遮罩 (仅内存, 不落盘)
  };

  // 智能小元素屏蔽上下文选择器 (p0)
  const CONTENT_CONTEXT_SELECTOR = '.markdown-body, [class*="article"], [class*="content"], .post-content, .rich-text, .comment-content';
  const CHROME_CONTEXT_SELECTOR = 'nav, header, footer, aside, [role="banner"], [class*="logo"], [class*="icon"], [aria-hidden="true"]';
  const META_ICON_RE = /(avatar|user-pic|profile-pic|emoji|emoticon|captcha|\/avatars?\/)/;

  // v4.5: 上下文命中必须排除 html/body —— 子串选择器 ([class*="content"]) 会命中文档根上的
  // 框架类 (实测: Wikipedia 在 <html> 上挂 vector-feature-limited-width-CONTENT-enabled,
  // 全页图片因此全部误判"正文上下文", 策略门/页头保护整体失效)。
  function closestContextHit(el, selector) {
    let node = el;
    while (node && node !== document.body && node !== document.documentElement) {
      try {
        if (node.matches && node.matches(selector)) return node;
      } catch (e) { /* 非法选择器按未命中处理 */ }
      node = node.parentElement;
    }
    return null;
  }

  // 背景替换内置登录块保护选择器 (绝不覆盖登录区域)
  const LOGIN_SELECTORS = [
    '[class*="login" i]',
    '[id*="login" i]',
    '[class*="signin" i]',
    '[class*="LoginPanel"]',
    'form[action*="login" i]',
    '[class*="passport"]',
  ];

  // 背景替换扫描跳过的媒体/资源标签 (绝不触碰 img/video/svg/canvas/iframe)
  const BGR_SKIP_TAGS_RE = /^(img|video|svg|canvas|iframe|script|style|link|noscript|meta|template)$/i;

  // ==========================================
  // 2. 浏览器存储抽象层 (Store - R6: 云同步就绪 + 存储管理)
  //    后端链: chrome.storage.sync → GM_getValue/GM_setValue → localStorage
  //    异步后端 + 同步镜像: 读取零成本, 写入 400ms 防抖批量落盘
  //    命名空间: 全部持久化状态位于 'svi:' 前缀之下; 遗留键迁移后原样保留 (可回滚)
  // ==========================================
  const Store = {
    PREFIX: SVI_PREFIX,
    backend: 'memory',            // 'chrome-sync' | 'chrome-local' | 'gm' | 'local' | 'memory'
    mirror: new Map(),            // 逻辑键 → 已解析值 (内存镜像)
    pending: new Set(),           // 待落盘的逻辑键集合
    flushTimer: null,
    ready: false,
    useChunking: false,           // chrome.storage.sync 单条 8KB 配额 → 大值分片
    CHUNK_SIZE: 7000,             // 每片 JSON 字符数 (预留元数据余量)
    _api: null,                   // 同步后端适配器 {get, set, remove, keys}
    _indexKey: 'svi:index',       // GM 后端无枚举 API → 维护键索引

    // ===== v6.4 R2e: 跨界面偏好同步 —— 版本旁路键 + 装载观察 =====
    // 症状 (R1b 实测): options 写 13 → 旧页 pagehide 整份回写 8 → 新值被覆盖。
    // 根因: 旧页的镜像**陈旧**(它从不知道 13), 而卸载时它无条件把内存里那份整份写回。
    // 本层做两件事:
    //   ① 旁路版本键 `svi:<逻辑键>.rev` (= 写入时刻毫秒时间戳)。为什么用旁路键而不是把版本塞进
    //      值里: 值的形状是**外部契约**(options 页渲染、规则包/备份导入导出都直接读它), 加外壳会
    //      一次性破坏兼容; 旁路键是纯加法, 老读者无视它。
    //   ② 记录"本标签页最后观察到的版本" `_revSeen`, 供两条通道使用: 卸载路径的仲裁 (见 flush 的
    //      opts.asUnload) 与 storage.onChanged 订阅 (见 §24 的跨界面同步接线)。
    _revSeen: new Map(),          // 逻辑键 → 最后观察到的版本号

    revKeyOf(logical) { return logical + '.rev'; },

    // 下一个版本号: **严格单调** (毫秒时间戳, 但保证比本键已观察到的版本大)。
    //   为什么不能直接用 Date.now(): 同一毫秒内的两次写入会得到相同的版本号, 于是
    //   "远端比自己新" 这个判据为假 —— 别的界面会**忽略**这次更新 (而值其实变了)。
    //   残留边界如实标注: 两个界面在**同一毫秒**各自首次写入同一键时, 版本号仍可能相同;
    //   那一档由订阅侧的"按值判变更"兜住 (见 resyncLogical), 因此不会漏掉更新。
    nextRev(logical) {
      const now = Date.now();
      const seen = this._revSeen.get(logical) || 0;
      return now > seen ? now : seen + 1;
    },

    // 取远端版本 (同步后端直接读; chrome 后端由调用方 await 异步读)
    readRevSync(logical) {
      try {
        const v = this._api && this._api.get ? this._api.get(this.revKeyOf(logical)) : null;
        return Number(v) || 0;
      } catch (e) { return 0; }
    },

    // 卸载路径的仲裁判据: 远端版本**比本页观察到的更新** → 本页已过期, 不许回写。
    staleForUnload(logical) {
      const seen = this._revSeen.get(logical) || 0;
      return this.readRevSync(logical) > seen;
    },

    // —— 后端探测 (一次性, boot 时; storeBackend 偏好由 applyBackendPref 在状态载入后应用) ——
    detectBackend() {
      try {
        if (typeof chrome !== 'undefined' && chrome && chrome.storage && chrome.storage.sync) return 'chrome-sync';
        if (typeof chrome !== 'undefined' && chrome && chrome.storage && chrome.storage.local) return 'chrome-local';
      } catch (e) { /* ignore */ }
      if (typeof GM_getValue === 'function' && typeof GM_setValue === 'function') return 'gm';
      try { if (typeof localStorage !== 'undefined') return 'local'; } catch (e) { /* ignore */ }
      return 'memory';
    },

    // 用户强制本地后端 (storeBackend='local') 时降级重连 (放弃 chrome/GM 云同步)
    applyBackendPref() {
      try {
        if (state && state.storeBackend === 'local' && this.backend !== 'local' && this.backend !== 'memory') {
          this.mirror.clear();
          this.pending.clear();
          this.backend = 'local';
          this.useChunking = false;
          this._api = this._makeLocalApi();
          this.loadFromBackendSync();
        }
      } catch (e) { /* ignore */ }
    },

    // —— 同步后端适配器 (闭包捕获前缀, 避免调用方 this 漂移) ——
    _makeLocalApi() {
      const P = this.PREFIX;
      return {
        get(k) { try { return localStorage.getItem(P + k); } catch (e) { return null; } },
        set(k, v) { try { localStorage.setItem(P + k, v); } catch (e) { /* 配额满: 静默降级 */ } },
        remove(k) { try { localStorage.removeItem(P + k); } catch (e) { /* ignore */ } },
        keys() {
          const out = [];
          try {
            for (let i = 0; i < localStorage.length; i++) {
              const k = localStorage.key(i);
              if (k && k.indexOf(P) === 0) out.push(k.slice(P.length));
            }
          } catch (e) { /* ignore */ }
          return out;
        },
      };
    },

    _makeGmApi() {
      const P = this.PREFIX;
      const IDX = this._indexKey;
      return {
        get(k) { try { const v = GM_getValue(P + k); return v == null ? null : String(v); } catch (e) { return null; } },
        set(k, v) { try { GM_setValue(P + k, v); } catch (e) { /* ignore */ } },
        remove(k) { try { GM_deleteValue(P + k); } catch (e) { /* ignore */ } },
        keys() {
          const out = [];
          try {
            const idx = GM_getValue(IDX);
            if (typeof idx === 'string' && idx) {
              for (const k of JSON.parse(idx)) out.push(String(k));
            }
          } catch (e) { /* ignore */ }
          return out;
        },
      };
    },

    _makeMemoryApi() {
      const mem = new Map();
      return {
        get(k) { return mem.has(k) ? mem.get(k) : null; },
        set(k, v) { mem.set(k, v); },
        remove(k) { mem.delete(k); },
        keys() { return Array.from(mem.keys()); },
      };
    },

    // chrome.storage 异步适配 (仅插件内容脚本使用; userscript 无 chrome.storage)。
    // 回调内消费 chrome.runtime.lastError (配额满等), 避免控制台告警; set 返回是否成功,
    // 供 flush 的 sync→local 配额降级 (writeLogicalAsync → _degradeToLocal) 判定。
    _makeChromeApi(area) {
      const P = this.PREFIX;
      const lastError = () => {
        try {
          return (typeof chrome !== 'undefined' && chrome && chrome.runtime && chrome.runtime.lastError) || null;
        } catch (e) { return null; }
      };
      return {
        async get(k) {
          const key = P + k;
          return new Promise((resolve) => {
            try {
              area.get(key, (res) => {
                if (lastError()) { resolve(null); return; }
                const v = res && res[key];
                resolve(v == null ? null : String(v));
              });
            } catch (e) { resolve(null); }
          });
        },
        async set(k, v) {
          return new Promise((resolve) => {
            try {
              area.set({ [P + k]: v }, () => resolve(!lastError()));
            } catch (e) { resolve(false); }
          });
        },
        async remove(k) {
          return new Promise((resolve) => {
            try {
              area.remove(P + k, () => resolve(!lastError()));
            } catch (e) { resolve(false); }
          });
        },
        async keys() {
          return new Promise((resolve) => {
            try {
              area.get(null, (res) => {
                if (lastError()) { resolve([]); return; }
                const out = [];
                for (const k of Object.keys(res || {})) {
                  if (k.indexOf(P) === 0) out.push(k.slice(P.length));
                }
                resolve(out);
              });
            } catch (e) { resolve([]); }
          });
        },
      };
    },

    // —— 启动 (同步部分): local/gm/memory 后端立即装载镜像;
    //     chrome 后端保持 ready=false, 由 init() 异步装载 (否则 init 会因 ready 提前返回,
    //     chrome.storage 永远不会读写 —— 插件版持久化将完全失效) ——
    bootSync() {
      this.backend = this.detectBackend();
      this.useChunking = this.backend === 'chrome-sync';
      if (this.backend === 'local') {
        this._api = this._makeLocalApi();
      } else if (this.backend === 'gm') {
        this._api = this._makeGmApi();
      } else if (this.backend === 'memory') {
        this._api = this._makeMemoryApi();
      }
      if (this._api) {
        this.loadFromBackendSync();
        this.ready = true; // 仅同步后端在此完成装载
      }
      return this.backend;
    },

    loadFromBackendSync() {
      try {
        // 记录分片清单键 (svi:K.meta) → 重组
        const keys = this._api.keys();
        const metaKeys = new Set();
        const plain = new Set();
        for (const k of keys) {
          if (k.endsWith('.meta')) metaKeys.add(k.slice(0, -5));
          else if (k.endsWith('.rev')) this._revSeen.set(k.slice(0, -4), Number(this._api.get(k)) || 0); // v6.4 R2e: 版本旁路键不进镜像
          else plain.add(k);
        }
        for (const logical of new Set([...metaKeys, ...plain])) {
          const raw = this.readRaw(logical);
          if (raw == null) continue;
          try { this.mirror.set(logical, JSON.parse(raw)); } catch (e) { /* 坏值跳过 */ }
        }
        if (this.backend === 'gm') this._syncGmIndex();
      } catch (e) { /* ignore */ }
    },

    readRaw(logical) {
      // 分片读取: 存在 svi:K.meta 时按分片重组, 否则读 svi:K
      try {
        const metaRaw = this._api.get(logical + '.meta');
        if (metaRaw) {
          const meta = JSON.parse(metaRaw);
          let s = '';
          for (let i = 0; i < (meta.chunks || 0); i++) {
            const part = this._api.get(logical + '#' + i);
            if (part == null) return null;
            s += part;
          }
          return s;
        }
      } catch (e) { /* 分片读取失败 → 退回整值 */ }
      return this._api.get(logical);
    },

    _syncGmIndex() {
      // 重建键索引: 已有索引 ∪ 镜像键 (否则 GM_setValue 新写入的键永远不会进入索引,
      // 下次启动 keys() 枚举不到 → 数据丢失)
      try {
        const idx = new Set();
        try {
          const raw = GM_getValue(this._indexKey);
          if (typeof raw === 'string' && raw) {
            for (const k of JSON.parse(raw)) idx.add(String(k));
          }
        } catch (e) { /* 旧索引缺失/损坏: 从镜像重建 */ }
        for (const k of this.mirror.keys()) idx.add(k);
        GM_setValue(this._indexKey, JSON.stringify(Array.from(idx)));
      } catch (e) { /* ignore */ }
    },

    // —— 异步初始化 (chrome.storage 后端; userscript 环境直接完成) ——
    async init() {
      if (this.ready) return this.backend;
      if (!this._api) {
        this.backend = this.detectBackend();
      }
      this.useChunking = this.backend === 'chrome-sync';
      if (this.backend === 'chrome-sync' || this.backend === 'chrome-local') {
        if (!this._api) {
          const area = this.backend === 'chrome-sync' ? chrome.storage.sync : chrome.storage.local;
          this._api = this._makeChromeApi(area);
        }
        try {
          const keys = await this._api.keys();
          const metaKeys = new Set();
          const plain = new Set();
          for (const k of keys) {
            if (k.endsWith('.meta')) metaKeys.add(k.slice(0, -5));
            else if (k.endsWith('.rev')) { // v6.4 R2e: 版本旁路键不进镜像
              try { this._revSeen.set(k.slice(0, -4), Number(await this._api.get(k)) || 0); } catch (e) { /* ignore */ }
            } else plain.add(k);
          }
          for (const logical of new Set([...metaKeys, ...plain])) {
            const raw = await this.readRawAsync(logical);
            if (raw == null) continue;
            try { this.mirror.set(logical, JSON.parse(raw)); } catch (e) { /* ignore */ }
          }
        } catch (e) { /* ignore */ }
      } else if (!this._api) {
        this.bootSync();
        return this.backend;
      }
      this.ready = true;
      this._remoteLoaded = true;
      // chrome 后端: 远端命名空间装载完成后再做遗留迁移 (此时 mirror 反映云端:
      // 云端已有 svi:prefs → 跳过, 避免本地遗留键每次启动覆盖云端新数据; 云端为空 → 迁移一次)
      try { this.migrateLegacy(); } catch (e) { /* ignore */ }
      if (this.pending.size) this._scheduleFlushSoon(); // init 前排队的写入现在落盘
      if (typeof this.onRemoteLoaded === 'function') {
        try { this.onRemoteLoaded(); } catch (e) { /* ignore */ }
      }
      return this.backend;
    },

    // v6.4 R2e: 从一次**外部写入**(storage.onChanged) 把该逻辑键的最新值拉回镜像。
    //   返回 true = 确实变了 (调用方据此重放页级动作态); false = 没变 / 过时事件 / 读不到。
    //   判据分两层, 各有明确分工:
    //     · 版本号 —— 只用来**排除过时事件** (比本页已观察到的更旧 → 丢弃);
    //     · 值本身 —— 才是"变没变"的判据。
    //   为什么不能只看版本号: 两个界面在同一毫秒各写一次会拿到相同版本号, 只看版本会把
    //   后一次当成"自己的回声"而漏掉。按值比较则一定会采纳, 也不会自激 (本页自己的写入
    //   与镜像一致 → 判为无变化)。
    async resyncLogical(logical) {
      try {
        const raw = await this.readRawAsync(logical);
        if (raw == null) return false;
        let remoteRev = 0;
        try { remoteRev = Number(await this._api.get(this.revKeyOf(logical))) || 0; } catch (e) { /* ignore */ }
        const seen = this._revSeen.get(logical) || 0;
        if (remoteRev && remoteRev < seen) return false;   // 过时事件 (例如导入旧备份触发的批量变更)
        const cur = this.mirror.get(logical);
        if (cur !== undefined && JSON.stringify(cur) === raw) {
          if (remoteRev > seen) this._revSeen.set(logical, remoteRev);
          return false;                                     // 值没变 (含本页自己写入的回声)
        }
        this.mirror.set(logical, JSON.parse(raw));
        if (remoteRev > seen) this._revSeen.set(logical, remoteRev);
        return true;
      } catch (e) { return false; }
    },

    async readRawAsync(logical) {
      try {
        const metaRaw = await this._api.get(logical + '.meta');
        if (metaRaw) {
          const meta = JSON.parse(metaRaw);
          let s = '';
          for (let i = 0; i < (meta.chunks || 0); i++) {
            const part = await this._api.get(logical + '#' + i);
            if (part == null) return null;
            s += part;
          }
          return s;
        }
      } catch (e) { /* ignore */ }
      return this._api.get(logical);
    },

    // —— 分片切分: 按 UTF-8 字节预算 (而非字符数) 切片, 保证含中文等多字节内容的
    //     分片也不超 chrome.storage.sync 单条 8192 字节配额 ——
    chunkRaw(raw) {
      const budget = this.CHUNK_SIZE;
      const parts = [];
      let start = 0;
      let acc = 0;
      let i = 0;
      while (i < raw.length) {
        const c = raw.charCodeAt(i);
        let bytes;
        let advance = 1;
        if (c >= 0xD800 && c <= 0xDBFF && i + 1 < raw.length) { bytes = 4; advance = 2; }
        else if (c < 0x80) bytes = 1;
        else if (c < 0x800) bytes = 2;
        else bytes = 3;
        if (acc + bytes > budget) {
          parts.push(raw.slice(start, i));
          start = i;
          acc = 0;
          continue; // 当前字符作为新片首字符重新计入
        }
        acc += bytes;
        i += advance;
      }
      if (start < raw.length) parts.push(raw.slice(start));
      return parts;
    },

    // sync 配额失败 (单条 8KB / 总量 100KB) → 降级 chrome.storage.local 重写,
    // 绝不抛错: 镜像仍是数据源, 失败键与其余镜像键重新排队落盘到 local。
    _degradeToLocal(logical, value) {
      try { this.pending.add(logical); } catch (e) { /* ignore */ }
      if (this.backend === 'chrome-local' || this._degradedToLocal) {
        this._scheduleFlushSoon();
        return;
      }
      try {
        if (typeof chrome === 'undefined' || !chrome || !chrome.storage || !chrome.storage.local) return;
        this._degradedToLocal = true;
        this.backend = 'chrome-local';
        this.useChunking = false; // local 无单条 8KB 限制
        this._api = this._makeChromeApi(chrome.storage.local);
        Promise.resolve(this._api.set(logical, JSON.stringify(value))).catch(() => { /* ignore */ });
        for (const k of this.mirror.keys()) this.pending.add(k); // 其余键也迁到 local
        this._scheduleFlushSoon();
        try { console.warn('[SmartInvert] chrome.storage.sync 配额受限, 已降级到 chrome.storage.local (数据不丢失)'); } catch (e) { /* ignore */ }
      } catch (e) { /* ignore */ }
    },

    _scheduleFlushSoon() {
      if (this._degradeTimer) return;
      this._degradeTimer = setTimeout(() => {
        this._degradeTimer = null;
        try { this.flush(); } catch (e) { /* ignore */ }
      }, 50);
    },

    // —— 同步 API (镜像读写, 零成本) ——
    get(key, def) {
      if (this.mirror.has(key)) return this.mirror.get(key);
      return def;
    },

    set(key, val) {
      this.mirror.set(key, val);
      this.pending.add(key);
      if (!this.flushTimer) {
        this.flushTimer = setTimeout(() => this.flush(), 400); // 防抖批量落盘
      }
    },

    remove(key) {
      this.mirror.delete(key);
      this.pending.add(key);
      this._removed = this._removed || new Set();
      this._removed.add(key);
      if (!this.flushTimer) {
        this.flushTimer = setTimeout(() => this.flush(), 400);
      }
    },

    keys() {
      return Array.from(this.mirror.keys());
    },

    // —— 落盘: 同步后端直接写; chrome 后端异步写 (含 8KB 分片 + 配额降级) ——
    //   opts.asUnload = true 表示这次落盘来自**页面卸载路径**(pagehide / visibilitychange→hidden)。
    //   那条路径会把内存里那份偏好**整份**写回, 因此必须做版本仲裁: 若远端比本页观察到的更新
    //   (别的界面刚写过), 本页已过期 → 跳过该键, 否则会把新值覆盖回旧值 (R1b 实测的正是这一条)。
    //   常规写入**不做**这个判断: 镜像靠 storage.onChanged 订阅保持新鲜, 此时"最后写入者胜"
    //   等价于合并; 而在这里跳过会让用户刚做的那次修改静默丢失。
    flush(opts) {
      const asUnload = !!(opts && opts.asUnload);
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
      if (!this.pending.size || !this._api) return;
      const jobs = Array.from(this.pending);
      this.pending.clear();
      const removed = this._removed || new Set();
      this._removed = new Set();

      // 同步后端分片写入/清理 (旧分片/旧清单先清理, 防止缩容后残留脏分片)
      this._writeChunksSync = (logical, raw) => {
        this._clearChunksSync(logical);
        const parts = this.chunkRaw(raw);
        this._api.set(logical + '.meta', JSON.stringify({ chunks: parts.length, bytes: raw.length }));
        for (let i = 0; i < parts.length; i++) this._api.set(logical + '#' + i, parts[i]);
        this._api.remove(logical); // 移除可能存在的旧整值, 避免双写歧义
      };
      this._clearChunksSync = (logical) => {
        try {
          const metaRaw = this._api.get ? this._api.get(logical + '.meta') : null;
          if (metaRaw && typeof metaRaw === 'string') {
            const meta = JSON.parse(metaRaw);
            for (let i = 0; i < (meta.chunks || 0) + 8; i++) this._api.remove(logical + '#' + i);
            this._api.remove(logical + '.meta');
          }
        } catch (e) { /* ignore */ }
      };

      const writeLogical = (logical, value) => {
        const raw = JSON.stringify(value);
        if (this.useChunking && raw.length > this.CHUNK_SIZE) {
          this._writeChunksSync(logical, raw);
        } else {
          // 清理历史分片 (若有)
          this._clearChunksSync(logical);
          this._api.set(logical, raw);
        }
      };

      for (const logical of jobs) {
        try {
          if (removed.has(logical) && !this.mirror.has(logical)) {
            if (this.backend === 'chrome-sync' || this.backend === 'chrome-local') {
              removeLogicalAsync(this, logical); // 分片键: meta + #i + 整值一并清理
            } else {
              this._clearChunksSync(logical);
              this._api.remove(logical);
            }
            continue;
          }
          if (!this.mirror.has(logical)) continue;
          if (this.backend === 'chrome-sync' || this.backend === 'chrome-local') {
            writeLogicalAsync(this, logical, this.mirror.get(logical), asUnload);
          } else {
            if (asUnload && this.staleForUnload(logical)) {
              try { console.warn('[SmartInvert] 卸载回写已跳过: 远端 ' + logical + ' 比本页新 (跨界面同步仲裁)'); } catch (e) { /* ignore */ }
              continue;
            }
            writeLogical(logical, this.mirror.get(logical));
            const rev = this.nextRev(logical);
            try { this._api.set(this.revKeyOf(logical), String(rev)); } catch (e) { /* ignore */ }
            this._revSeen.set(logical, rev);
            if (this.backend === 'gm') this._syncGmIndex();
          }
        } catch (e) { /* 单键失败不阻塞其它键 */ }
      }

      // chrome 异步写封装 (独立函数, 避免闭包引用混乱); 配额失败 → 降级 local
      function writeLogicalAsync(store, logical, value, asUnload) {
        const raw = JSON.stringify(value);
        Promise.resolve().then(async () => {
          // v6.4 R2e: 卸载路径先做版本仲裁 (chrome 后端只能异步读版本键)
          if (asUnload) {
            let remoteRev = 0;
            try { remoteRev = Number(await store._api.get(store.revKeyOf(logical))) || 0; } catch (e) { /* ignore */ }
            if (remoteRev > (store._revSeen.get(logical) || 0)) {
              try { console.warn('[SmartInvert] 卸载回写已跳过: 远端 ' + logical + ' 比本页新 (跨界面同步仲裁)'); } catch (e) { /* ignore */ }
              return;
            }
          }
          if (store.useChunking && raw.length > store.CHUNK_SIZE) {
            const parts = store.chunkRaw(raw);
            // 先清理旧分片 (含缩容残留), 再写新清单与分片
            try {
              const oldMeta = await store._api.get(logical + '.meta');
              if (oldMeta) {
                const m = JSON.parse(oldMeta);
                for (let i = 0; i < (m.chunks || 0) + 8; i++) await store._api.remove(logical + '#' + i);
                await store._api.remove(logical + '.meta');
              }
            } catch (e) { /* ignore */ }
            const okMeta = await store._api.set(logical + '.meta', JSON.stringify({ chunks: parts.length, bytes: raw.length }));
            if (!okMeta) { store._degradeToLocal(logical, value); return; }
            for (let i = 0; i < parts.length; i++) {
              const ok = await store._api.set(logical + '#' + i, parts[i]);
              if (!ok) { store._degradeToLocal(logical, value); return; }
            }
            await store._api.remove(logical);
          } else {
            const ok = await store._api.set(logical, raw);
            if (!ok) { store._degradeToLocal(logical, value); return; }
          }
          // v6.4 R2e: 值写成功后落版本旁路键, 并记入本页观察值 —— 本页自己的写入不该被自己
          //   (或后来者误判) 当成"远端更新"。版本写在值之后: 版本先落而值没落, 会让别的界面
          //   以为有更新而去读一个旧值。
          const rev = store.nextRev(logical);
          try { await store._api.set(store.revKeyOf(logical), String(rev)); } catch (e) { /* ignore */ }
          store._revSeen.set(logical, rev);
        }).catch(() => { /* ignore */ });
      }

      // chrome 异步删除封装: 分片值必须连 meta/#i 一起清, 否则下次启动会从残留分片
      // 重组出已被删除的旧值 (删除"复活")
      function removeLogicalAsync(store, logical) {
        Promise.resolve().then(async () => {
          try {
            const metaRaw = await store._api.get(logical + '.meta');
            if (metaRaw) {
              try {
                const meta = JSON.parse(metaRaw);
                for (let i = 0; i < (meta.chunks || 0) + 8; i++) await store._api.remove(logical + '#' + i);
                await store._api.remove(logical + '.meta');
              } catch (e) { /* ignore */ }
            }
          } catch (e) { /* ignore */ }
          await store._api.remove(logical);
        }).catch(() => { /* ignore */ });
      }
    },

    // —— 存储管理 UI 支持 ——
    describe() {
      const out = [];
      for (const k of this.mirror.keys()) {
        let bytes = 0;
        let preview = '';
        try {
          const raw = JSON.stringify(this.mirror.get(k));
          bytes = raw ? raw.length : 0;
          preview = raw ? raw.slice(0, 60) : '';
        } catch (e) { /* ignore */ }
        out.push({ key: this.PREFIX + k, bytes, preview });
      }
      return out;
    },

    exportAll() {
      const out = {};
      for (const k of this.mirror.keys()) {
        out[this.PREFIX + k] = this.mirror.get(k);
      }
      return out;
    },

    importAll(obj) {
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return 0;
      let n = 0;
      for (const fullKey of Object.keys(obj)) {
        if (typeof fullKey !== 'string' || fullKey.indexOf(this.PREFIX) !== 0) continue;
        const logical = fullKey.slice(this.PREFIX.length);
        if (!logical || logical.endsWith('.meta') || logical.indexOf('#') !== -1) continue;
        try { this.set(logical, obj[fullKey]); n++; } catch (e) { /* ignore */ }
      }
      return n;
    },

    clearNamespace() {
      const keys = this.mirror.keys();
      for (const k of Array.from(keys)) this.remove(k);
      // 兜底: 清理镜像之外可能残留的命名空间键 (分片/meta)
      try {
        for (const k of this._api.keys()) {
          if (k.endsWith('.meta') || k.indexOf('#') !== -1) this._api.remove(k);
        }
      } catch (e) { /* ignore */ }
      this.flush();
    },

    // —— 遗留键迁移 (v2.0 → svi: 命名空间; 遗留键永不删除, 便于回滚) ——
    migrateLegacy() {
      // chrome 异步后端: 远端命名空间未装载完成前绝不迁移
      // (mirror 为空会被误判为"首次运行", 本地遗留键将每次启动覆盖云端数据)
      if ((this.backend === 'chrome-sync' || this.backend === 'chrome-local') && !this._remoteLoaded) return false;
      if (this.mirror.has('prefs')) return false;
      let legacy = null;
      try {
        const raw = localStorage.getItem(PREFS_KEY) || localStorage.getItem(LEGACY_KEY);
        if (raw) legacy = JSON.parse(raw);
      } catch (e) { legacy = null; }
      if (legacy && typeof legacy === 'object' && !Array.isArray(legacy)) {
        const mo = legacy.manualOverrides;
        const prefsCopy = Object.assign({}, legacy);
        delete prefsCopy.manualOverrides;
        this.set('prefs', prefsCopy);
        if (mo && typeof mo === 'object' && !Array.isArray(mo)) this.set('overrides', mo);
      }
      try {
        const sraw = localStorage.getItem(STATS_KEY);
        if (sraw && !this.mirror.has('stats')) this.set('stats', JSON.parse(sraw));
      } catch (e) { /* ignore */ }
      return true;
    },

    // —— 测试钩子: 替换后端适配器 (Node 单测 chrome.storage 模拟用) ——
    __useBackend(name, api) {
      this.backend = name;
      this.useChunking = name === 'chrome-sync';
      this._api = api;
      this.ready = true;
    },
  };

  // 立即同步启动 (local/gm 后端零异步; chrome 后端由 boot 流程补 init)
  Store.bootSync();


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

  let state = loadState();
  try { Store.migrateLegacy(); } catch (e) { /* ignore */ }
  try { Store.applyBackendPref(); } catch (e) { /* ignore */ }

  function loadState() {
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
      console.warn('[SmartInvert] Failed to load prefs:', e);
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
    merged.regionHeartbeatMs = Math.round(clampNumber(merged.regionHeartbeatMs, 200, 5000, 1000));
    merged.regionOverlayMax = Math.round(clampNumber(merged.regionOverlayMax, 1, 50, 8));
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
  function normalizeElementRules(list) {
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
  let prefsRevision = 0;

  // 所有偏好写入统一走防抖保存 (300ms)
  function savePrefs() {
    prefsRevision++;
    clearTimeout(savePrefsTimer);
    savePrefsTimer = setTimeout(flushPrefsNow, 300);
  }

  function flushPrefsNow() {
    clearTimeout(savePrefsTimer);
    savePrefsTimer = null;
    // 遗留 v4 键双写 (回滚通道; v2.0 语义保持不变)
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(state));
    } catch (e) {
      console.warn('[SmartInvert] Failed to save prefs:', e);
    }
    // svi: 命名空间: 偏好与手动覆盖分键落盘 (manualOverrides 独立为 svi:overrides)
    try {
      const prefsCopy = Object.assign({}, state);
      delete prefsCopy.manualOverrides;
      Store.set('prefs', prefsCopy);
      Store.set('overrides', state.manualOverrides || {});
    } catch (e) { /* ignore */ }
  }

  function getActiveFilter() {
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

  function updateImageFilterCss() {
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
  function buildVideoTuneFilter(t) {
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
  function applyVideoTune() {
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
      document.querySelectorAll('video[data-svi-poster]').forEach((v) => {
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
  function scheduleActiveNow() {
    if (!state.scheduleEnabled) return true;
    const h = new Date().getHours();
    const s = Math.round(Number(state.scheduleStart) || 0);
    const e = Math.round(Number(state.scheduleEnd) || 0);
    if (s === e) return true;
    return s < e ? (h >= s && h < e) : (h >= s || h < e);
  }

  function evaluateSitePower() {
    let on = true;
    try { on = getSiteProfile().enabled !== false && scheduleActiveNow(); } catch (e) { /* ignore */ }
    applySitePower(on);
  }

  // ===== v4.1: 字体覆盖与文字描边 =====
  // CSS 变量 + html 门类 (非 filter, 不触碰"禁止 html/body 滤镜"硬规则); 站点挂起即灭。
  function updateFontCss() {
    if (!document.documentElement) return;
    const on = state.fontOverride === true && runtime.siteActive !== false;
    const strokePx = Number(state.textStroke) || 0;
    const strokeOn = strokePx > 0.001 && runtime.siteActive !== false;
    document.documentElement.style.setProperty('--svi-font-family', FONT_STACKS[state.fontFamilyPreset] || FONT_STACKS.sans);
    document.documentElement.style.setProperty('--svi-text-stroke', strokePx.toFixed(2) + 'px');
    document.documentElement.classList.toggle('svi-font-on', on);
    document.documentElement.classList.toggle('svi-stroke-on', strokeOn);
  }

  // ==========================================
  // 4. 通用工具函数 (颜色 / 模式匹配 / 调度 / 手动覆盖)
  // ==========================================
  function parseColorString(str) {
    if (!str || typeof str !== 'string') return null;
    const s = str.trim().toLowerCase();
    if (s === 'transparent' || s === 'none') return [0, 0, 0, 0];
    if (s.startsWith('#')) {
      const hex = s.slice(1);
      if (hex.length === 3) {
        return [
          parseInt(hex[0] + hex[0], 16),
          parseInt(hex[1] + hex[1], 16),
          parseInt(hex[2] + hex[2], 16),
          1
        ];
      }
      if (hex.length === 6) {
        return [
          parseInt(hex.substring(0, 2), 16),
          parseInt(hex.substring(2, 4), 16),
          parseInt(hex.substring(4, 6), 16),
          1
        ];
      }
      if (hex.length === 8) {
        return [
          parseInt(hex.substring(0, 2), 16),
          parseInt(hex.substring(2, 4), 16),
          parseInt(hex.substring(4, 6), 16),
          parseInt(hex.substring(6, 8), 16) / 255
        ];
      }
      return null;
    }
    const m = s.match(/^rgba?\(([^)]+)\)$/);
    if (m) {
      const parts = m[1].split(/[,\s/]+/).filter((x) => x.length > 0);
      if (parts.length >= 3) {
        const r = Math.max(0, Math.min(255, Math.round(parseFloat(parts[0]) || 0)));
        const g = Math.max(0, Math.min(255, Math.round(parseFloat(parts[1]) || 0)));
        const b = Math.max(0, Math.min(255, Math.round(parseFloat(parts[2]) || 0)));
        let a = 1;
        if (parts.length > 3) {
          a = parts[3].endsWith('%') ? (parseFloat(parts[3]) || 0) / 100 : (parseFloat(parts[3]) || 0);
        }
        return [r, g, b, Math.max(0, Math.min(1, a))];
      }
    }
    return null;
  }

  // ITU-R BT.601 快速整数明度 (0 ~ 255)
  function relLuminance(r, g, b) {
    return (r * 77 + g * 150 + b * 29) >> 8;
  }

  function rgbToHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const l = (max + min) / 2;
    let h = 0;
    let s = 0;
    if (max !== min) {
      const d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      switch (max) {
        case r: h = (g - b) / d + (g < b ? 6 : 0); break;
        case g: h = (b - r) / d + 2; break;
        default: h = (r - g) / d + 4;
      }
      h *= 60;
    }
    return [h, s * 100, l * 100];
  }

  function hslToRgb(h, s, l) {
    s /= 100; l /= 100;
    const k = (n) => (n + h / 30) % 12;
    const a = s * Math.min(l, 1 - l);
    const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
    return [
      Math.round(f(0) * 255),
      Math.round(f(8) * 255),
      Math.round(f(4) * 255)
    ];
  }

  // 浅色 → 深色映射: 保留色相, 明度反转并限制在 [8, 92], 饱和度压到 48 以内 (纯函数)
  function mapLightToDark(r, g, b) {
    const hsl = rgbToHsl(r, g, b);
    const l2 = Math.min(92, Math.max(8, 100 - hsl[2]));
    const s2 = Math.min(hsl[1], 48);
    return hslToRgb(hsl[0], s2, l2);
  }

  // 深色 → 浅色映射 (文字用, 与背景映射互为镜像)
  function mapDarkToLight(r, g, b) {
    const hsl = rgbToHsl(r, g, b);
    const l2 = Math.min(92, Math.max(8, 100 - hsl[2]));
    const s2 = Math.min(hsl[1], 48);
    return hslToRgb(hsl[0], s2, l2);
  }

  // 边框映射: 映射为中间偏暗的色调, 保证深色底上仍可见
  function mapBorderToDark(r, g, b) {
    const hsl = rgbToHsl(r, g, b);
    const l2 = Math.min(46, Math.max(18, 100 - hsl[2]));
    const s2 = Math.min(hsl[1], 40);
    return hslToRgb(hsl[0], s2, l2);
  }

  // ===== v4.2 P1/P2: 动态深色主题调节 (纯函数, 单测契约) =====
  // 默认参数 (pure-black/1/1) 恒等 —— 既有桶配色与 bench 登录块隔离场景不受影响。
  // tone 只染背景/边框 (文字用 'pure-black' 传入以保持可读), brightness/contrast 作用于全部。
  function applyDynamicThemeAdjust(rgb, tone, brightness, contrast) {
    let r = rgb[0], g = rgb[1], b = rgb[2];
    if (tone === 'dark-gray') {
      // 抬底: 深色端不低于 ~#1a1c20 一带, 纯黑改深灰, 长时间阅读更柔和 (微冷偏防脏灰)
      const floor = 26;
      const lum = Math.min(r, Math.min(g, b));
      if (lum < floor) {
        const lift = floor - lum;
        r += lift; g += lift; b += lift + 2;
      }
    } else if (tone === 'warm-black') {
      // 暖色夜档: 压蓝增红, 近似低色温护眼
      b *= 0.82; g *= 0.94; r *= 1.04;
    }
    const bMul = Number(brightness);
    const cMul = Number(contrast);
    if (bMul === 1 && cMul === 1) {
      return [
        Math.max(0, Math.min(255, Math.round(r))),
        Math.max(0, Math.min(255, Math.round(g))),
        Math.max(0, Math.min(255, Math.round(b))),
      ];
    }
    const bm = (isNaN(bMul) ? 1 : Math.max(0.6, Math.min(1.4, bMul))) - 1;
    const cm = isNaN(cMul) ? 1 : Math.max(0.7, Math.min(1.5, cMul));
    const off = bm * 96;
    return [
      Math.max(0, Math.min(255, Math.round((r - 128) * cm + 128 + off))),
      Math.max(0, Math.min(255, Math.round((g - 128) * cm + 128 + off))),
      Math.max(0, Math.min(255, Math.round((b - 128) * cm + 128 + off))),
    ];
  }

  function quantizeRgb(rgb) {
    return [
      Math.max(0, Math.min(255, Math.round(rgb[0] / 8) * 8)),
      Math.max(0, Math.min(255, Math.round(rgb[1] / 8) * 8)),
      Math.max(0, Math.min(255, Math.round(rgb[2] / 8) * 8))
    ];
  }

  function rgbToHex(rgb) {
    return '#' + rgb.slice(0, 3).map((v) => v.toString(16).padStart(2, '0')).join('');
  }

  function bucketKey(rgb) {
    return rgbToHex(quantizeRgb(rgb));
  }

  // 原色屏蔽判定: 各通道差值均不超过容差即视为命中 (默认容差 24)
  function isShieldedColor(rgb, shieldList, tolerance) {
    const tol = typeof tolerance === 'number' ? tolerance : 24;
    if (!rgb || !Array.isArray(shieldList) || shieldList.length === 0) return false;
    for (let i = 0; i < shieldList.length; i++) {
      const sc = shieldList[i];
      if (Math.abs(rgb[0] - sc[0]) <= tol && Math.abs(rgb[1] - sc[1]) <= tol && Math.abs(rgb[2] - sc[2]) <= tol) {
        return true;
      }
    }
    return false;
  }

  function parseShieldColors(list) {
    const out = [];
    if (!Array.isArray(list)) return out;
    for (const c of list) {
      if (typeof c !== 'string') continue;
      const rgb = parseColorString(c);
      if (rgb) out.push([rgb[0], rgb[1], rgb[2]]);
    }
    return out;
  }

  // 域名模式匹配: '*.163.com' 与 '163.com' 均匹配本域+子域 (点边界后缀匹配); 'mail.163.com' 仅精确匹配
  function hostMatchesPattern(host, pattern) {
    if (!host || !pattern || typeof pattern !== 'string') return false;
    const h = String(host).toLowerCase().replace(/\.$/, '');
    const p = pattern.trim().toLowerCase();
    if (!p) return false;
    if (p === '*' || p === '*.*') return true;
    if (p.startsWith('*.')) {
      const base = p.slice(2);
      if (!base) return false;
      return h === base || h.endsWith('.' + base);
    }
    if (p.includes('*')) {
      try {
        const re = new RegExp('^' + p.split('*').map((seg) => seg.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$');
        return re.test(h);
      } catch (e) {
        return false;
      }
    }
    // 已带子域的完整主机名 (≥3 段): 仅精确匹配
    if (p.split('.').length >= 3) {
      return h === p;
    }
    return h === p || h.endsWith('.' + p);
  }

  function safeMatches(el, selectors) {
    if (!el || !Array.isArray(selectors) || selectors.length === 0) return false;
    try {
      return el.matches(selectors.join(','));
    } catch (e) {
      return false;
    }
  }

  // 元素级规则首条命中 (数组顺序即优先级; 规则列表来自站点档案, pattern 已按主机过滤)
  function firstMatchingElementRule(el, rules) {
    if (!el || !Array.isArray(rules) || rules.length === 0) return null;
    for (const rule of rules) {
      if (rule && safeMatches(el, [rule.selector])) return rule;
    }
    return null;
  }

  // ==========================================
  // v4.6 暗色遮罩上下文 (纯函数, 无副作用, 只读) —— 任务 v4.6-4
  // 场景: 祖先容器存在绘制在媒体之上的暗色半透明蒙层 (::after/::before 覆盖层、
  //   兄弟覆盖层节点、低不透明度媒体叠深色实底), 合成观感已暗 —— 此时按媒体自身
  //   像素反色会破坏站点设计的合成效果 (用户: 「视觉还好, 但原图是亮的」)。
  // 注意: 祖先容器"自身背景"绘制在图片之下, 不构成蒙层 (对不透明媒体不可见), 不检测。
  // 预算 (C3): 祖先 ≤ MASK_VEIL_DEPTH 层; 目标 rect 至多读 1 次, 蒙层节点 rect 有界
  //   (兄弟 ≤4); 全程只读不写入, 连续批量读不触发多次强制布局。
  // 保守性 (C2/C4): 仅高置信形态判 masked; 白/浅蒙层绝不触发; 证据不足沿用旧管线;
  //   任何异常按"未检出"返回, 绝不抛错。
  // 返回 { masked, reason, veilLum, coverage } (纯诊断字段, 不含 DOM 引用)。
  // ==========================================
  const MASK_VEIL_DEPTH = 3;       // 祖先检查层数预算
  const MASK_VEIL_COVER_MIN = 0.8; // 蒙层对目标的几何覆盖率下限 (C4: 覆盖不足不触发)
  const MASK_COMPOSITE_MAX = 150;  // 最亮白像素经蒙层合成后的亮度上限 (低于即"观感已暗")

  // 合成观感: 最亮白 (255) 以 alpha 透明度混入亮度 lum 的蒙层后的合成亮度
  function maskCompositeWhite(alpha, lum) {
    return 255 * (1 - alpha) + lum * alpha;
  }

  // 从 backgroundImage 计算值提取渐变色标, 返回"压暗最强"的色标; 无色标返回 null。
  // 兼容 rgba(0,0,0,.62) 与 rgb(0 0 0 / .62) 两种序列化; 计算样式不会输出百分比 alpha。
  function maskStrongestGradientStop(bgImage) {
    if (!bgImage || typeof bgImage !== 'string' || bgImage.indexOf('gradient') === -1) return null;
    let best = null;
    try {
      const stops = bgImage.match(/rgba?\(([^)]+)\)/gi) || [];
      for (const raw of stops) {
        const nums = raw.match(/\d+\.?\d*/g);
        if (!nums || nums.length < 3) continue;
        const r = Number(nums[0]);
        const g = Number(nums[1]);
        const b = Number(nums[2]);
        if (!(r <= 255 && g <= 255 && b <= 255)) continue;
        const a = nums.length >= 4 ? Math.min(1, Math.max(0, Number(nums[3]))) : 1;
        const lum = relLuminance(r, g, b);
        const comp = maskCompositeWhite(a, lum);
        if (!best || comp < best.comp) best = { comp, alpha: a, lum };
      }
    } catch (e) { return null; }
    return best;
  }

  // 单个蒙层节点的填充判定: 计算样式存在足够压暗的填充来源 (暗色纯色/暗渐变色标/
  // backdrop-filter 变暗)。返回 { comp, lum } 或 null。
  function maskVeilFill(cs) {
    try {
      const bgC = parseColorString(cs.backgroundColor);
      if (bgC && bgC[3] > 0) {
        const lum = relLuminance(bgC[0], bgC[1], bgC[2]);
        const comp = maskCompositeWhite(bgC[3], lum);
        if (comp < MASK_COMPOSITE_MAX) return { comp, lum };
      }
      const stop = maskStrongestGradientStop(cs.backgroundImage);
      if (stop && stop.comp < MASK_COMPOSITE_MAX) return stop;
      const bf = cs.backdropFilter || cs.webkitBackdropFilter || '';
      const mb = /brightness\(([\d.]+)\)/i.exec(String(bf));
      if (mb) {
        const factor = parseFloat(mb[1]);
        if (factor > 0 && factor < 0.6) return { comp: 255 * factor, lum: 255 * factor };
      }
    } catch (e) { /* ignore */ }
    return null;
  }

  // 层叠判定: 蒙层是否绘制在目标之上。目标为 static 时定位蒙层恒在其上;
  // 目标参与定位时按数值 z-index (auto 视作 0) 比较, 相同则绘制顺序在后者胜 (保守)。
  function maskPaintsAbove(targetCs, veilCs, veilPaintsLater) {
    try {
      if (targetCs.position === 'static') return true;
      const zt = parseInt(targetCs.zIndex, 10) || 0;
      const zv = parseInt(veilCs.zIndex, 10) || 0;
      return zv > zt || (zv === zt && !!veilPaintsLater);
    } catch (e) { return false; }
  }

  // 覆盖率: 蒙层矩形与目标矩形的交叠面积 / 目标面积
  function maskCoverage(veilRect, targetRect) {
    const x1 = Math.max(veilRect.left, targetRect.left);
    const y1 = Math.max(veilRect.top, targetRect.top);
    const x2 = Math.min(veilRect.right, targetRect.right);
    const y2 = Math.min(veilRect.bottom, targetRect.bottom);
    const w = x2 - x1;
    const h = y2 - y1;
    if (w <= 0 || h <= 0) return 0;
    return (w * h) / (targetRect.width * targetRect.height);
  }

  // 主入口: 检测元素是否处于"暗色蒙层上下文" (形态 1 祖先伪元素覆盖层 / 形态 2 兄弟
  // 覆盖层节点 / 形态 3 低不透明度叠深底)。决策管线仅在拦截"自动反色"时消费本结果。
  function maskedDarkContext(el) {
    const res = { masked: false, reason: '', veilLum: 0, coverage: 0 };
    try {
      if (!el || el.nodeType !== 1 || typeof el.getBoundingClientRect !== 'function') return res;
      const targetRect = el.getBoundingClientRect();
      if (!(targetRect.width > 4 && targetRect.height > 4)) return res;

      // 形态 3: 媒体自身低不透明度叠在直接容器深色实底上 (opacity 合成压暗)
      const parent = el.parentElement;
      if (parent && parent.nodeType === 1) {
        const selfOp = parseFloat(window.getComputedStyle(el).opacity);
        if (selfOp < 0.9) {
          const bgC = parseColorString(window.getComputedStyle(parent).backgroundColor);
          if (bgC && bgC[3] >= 0.9) {
            const lum = relLuminance(bgC[0], bgC[1], bgC[2]);
            if (maskCompositeWhite(selfOp, lum) < MASK_COMPOSITE_MAX) {
              res.masked = true;
              res.reason = 'self-opacity-over-dark';
              res.veilLum = lum;
              res.coverage = 1;
              return res;
            }
          }
        }
      }

      // 形态 1/2: 沿祖先 (≤3 层) 查找绘制在目标之上的暗色覆盖蒙层
      const targetCs = window.getComputedStyle(el);
      let node = el.parentElement;
      for (let depth = 0; node && node.nodeType === 1 && depth < MASK_VEIL_DEPTH; depth++) {
        const hostRect = node.getBoundingClientRect();

        // 形态 1: 祖先的 ::after / ::before 定位覆盖层 (几何以宿主矩形近似, inset:0 铺满)
        for (let pi = 0; pi < 2; pi++) {
          const pseudo = pi === 0 ? '::after' : '::before';
          const cs = window.getComputedStyle(node, pseudo);
          if (!cs || cs.content === 'none' || cs.position === 'static') continue;
          const fill = maskVeilFill(cs);
          if (!fill) continue;
          const cover = maskCoverage(hostRect, targetRect);
          if (cover < MASK_VEIL_COVER_MIN) continue;
          if (!maskPaintsAbove(targetCs, cs, pi === 0)) continue;
          res.masked = true;
          res.reason = 'ancestor-veil';
          res.veilLum = fill.lum;
          res.coverage = cover;
          return res;
        }

        // 形态 2 (仅第一层容器): 兄弟绝对定位覆盖层节点 (rect 读取有界 ≤4)
        if (depth === 0 && node.children) {
          const kids = node.children;
          let rectReads = 0;
          for (let i = 0; i < kids.length && rectReads < 4; i++) {
            const sib = kids[i];
            if (!sib || sib === el || sib.nodeType !== 1) continue;
            let scs = null;
            try { scs = window.getComputedStyle(sib); } catch (e) { continue; }
            if (!scs || (scs.position !== 'absolute' && scs.position !== 'fixed')) continue;
            const fill = maskVeilFill(scs);
            if (!fill) continue;
            rectReads++;
            const cover = maskCoverage(sib.getBoundingClientRect(), targetRect);
            if (cover < MASK_VEIL_COVER_MIN) continue;
            if (!maskPaintsAbove(targetCs, scs, true)) continue;
            res.masked = true;
            res.reason = 'sibling-veil';
            res.veilLum = fill.lum;
            res.coverage = cover;
            return res;
          }
        }

        node = node.parentElement;
      }
    } catch (e) { /* 保守: 任何异常按未检出处理 */ }
    return res;
  }

  function debounce(fn, waitMs) {
    let t = null;
    return function (...args) {
      clearTimeout(t);
      t = setTimeout(() => fn.apply(this, args), waitMs);
    };
  }

  function requestIdle(fn, timeoutMs) {
    const timeout = timeoutMs || 1500;
    // 硬兜底: 无头/CDP/重载环境下 rIC 可能被无限推迟 (实测 4s+ 不触发),
    // rIC 与 setTimeout 双通道竞速, 无论哪条先到都保证执行且只执行一次。
    let done = false;
    const run = () => { if (done) return; done = true; fn(); };
    if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
      window.requestIdleCallback(run, { timeout });
      setTimeout(run, timeout + 100);
    } else {
      setTimeout(fn, timeout);
    }
  }

  // 鲁棒启动: body 未就绪时等待其出现 (最多 3s), 之后优雅放弃
  //
  // v4.6.1: 由 setInterval(50ms) 轮询改为 MutationObserver 事件驱动。
  //   实测 (document_start 注入时序, 即扩展形态): 轮询使回调平均晚到 50ms 才起跑
  //   (三次复现 50/52/53ms), 而引擎构造本身仅约 10ms —— 即首屏图片判定被这一项
  //   推迟约 50ms, 是当时最大的单项可归因延迟。
  //   MutationObserver 捕获 body 插入后立即触发 (实测 16ms), 无轮询粒度损失。
  //   保留 50ms 间隔的轮询作为兜底: 覆盖 MutationObserver 不可用的环境;
  //   并保留硬超时, 保证任何情况下都有界收敛。
  function whenBodyReady(cb, timeoutMs) {
    const timeout = timeoutMs || 3000;
    if (document.body) {
      cb();
      return;
    }
    let done = false;
    let timer = null;
    let pollTimer = null;
    let mo = null;
    const startedAt = Date.now();
    const finish = () => {
      if (done) return;
      done = true;
      if (timer) { clearTimeout(timer); timer = null; }
      if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
      if (mo) { try { mo.disconnect(); } catch (e) { /* ignore */ } mo = null; }
      cb();
    };
    // 事件驱动主路径: body 出现即触发 (无轮询粒度损失)
    //
    // v4.6.1 关键细节: 必须 observe(document), 不能 observe(document.documentElement)。
    //   实测 (document_start 时序): 此刻 document.documentElement 仍是 **null**
    //   (document 处于 loading、html 元素尚未创建), observe(null) 会抛
    //   "parameter 1 is not of type 'Node'" → 观察器静默失效 → 退化回 50ms 轮询
    //   (这正是首次修复未生效的原因, 已由 dev/probe-diag-bodyready.js 证实)。
    //   observe(document) 在该时刻合法, 实测 16ms 即捕获到 body 出现。
    try {
      if (typeof MutationObserver === 'function') {
        mo = new MutationObserver(() => { if (document.body) finish(); });
        mo.observe(document, { childList: true, subtree: true });
      }
    } catch (e) { mo = null; }
    // 轮询兜底: 仅当观察器不可用、或 body 在观察器启动前已插入 (时序竞争) 时命中
    pollTimer = setInterval(() => {
      if (document.body) { finish(); return; }
      if (Date.now() - startedAt >= timeout) finish();
    }, 50);
    // 硬超时: 与轮询的 timeout 判断互为兜底, 保证一定收敛
    timer = setTimeout(finish, timeout + 100);
  }

  function manualOverrideKey(host, src) {
    return host + '|' + src;
  }

  // 站点档案键: file:// 页面统一归并为 'file:' (本地文件无有意义主机名)
  function profileKey() {
    try {
      if (location.protocol === 'file:') return 'file:';
    } catch (e) { /* ignore */ }
    return location.hostname || '';
  }

  // 32 位字符串散列 (djb2) → 8 位十六进制; 用于 src 指纹 / fx 样式 id
  function hash32(str) {
    let h = 5381;
    const s = String(str == null ? '' : str);
    for (let i = 0; i < s.length; i++) {
      h = ((h << 5) + h + s.charCodeAt(i)) | 0;
    }
    return (h >>> 0).toString(16).padStart(8, '0');
  }

  // 媒体元素统一取源: img(currentSrc) / SVG image(href) / input[type=image](src) / data-src 兜底
  function getMediaSrc(el) {
    try {
      if (!el) return '';
      if (typeof el.currentSrc === 'string' && el.currentSrc) return el.currentSrc;
      if (el.href && typeof el.href.baseVal === 'string' && el.href.baseVal) return el.href.baseVal;
      if (typeof el.src === 'string' && el.src) return el.src;
      if (typeof el.getAttribute === 'function') {
        return el.getAttribute('data-src') || el.getAttribute('data-original') || el.getAttribute('href') || '';
      }
    } catch (e) { /* ignore */ }
    return '';
  }

  // 元素渲染尺寸 (clientWidth 为 0 的 SVG image / input 等回退 getBoundingClientRect)
  function mediaClientSize(el) {
    let w = el.clientWidth || 0;
    let h = el.clientHeight || 0;
    if ((!w || !h) && typeof el.getBoundingClientRect === 'function') {
      try {
        const rect = el.getBoundingClientRect();
        w = w || Math.round(rect.width) || 0;
        h = h || Math.round(rect.height) || 0;
      } catch (e) { /* ignore */ }
    }
    if ((!w || !h) && typeof el.getBoundingClientRect !== 'function') {
      w = w || el.naturalWidth || el.width || 0;
      h = h || el.naturalHeight || el.height || 0;
    }
    return [w || 0, h || 0];
  }

  // 手动覆盖写入: FIFO 上限 cap (默认 400)
  function addManualOverride(store, key, value, cap) {
    const max = cap || 400;
    if (!store || typeof store !== 'object' || !key) return;
    delete store[key];
    store[key] = value;
    const keys = Object.keys(store);
    if (keys.length > max) {
      const remove = keys.slice(0, keys.length - max);
      for (const k of remove) delete store[k];
    }
  }

  // ===== v4.6 Alt+点击手动结论防覆盖层 =====
  // 元素级手动标记读取 (无 src 的 canvas/背景元素也受保护):
  // data-svi-manual="invert|restore" 由 toggleMediaOverride 点击时同帧写入
  function manualStateFor(el) {
    try {
      // 守卫放宽为能力检测: 测试桩/跨壳元素可能没有 nodeType (只要求可读写属性)
      if (!el || typeof el.getAttribute !== 'function') return null;
      const m = el.getAttribute('data-svi-manual');
      if (m === 'invert') return true;
      if (m === 'restore') return false;
      const src = getMediaSrc(el);
      if (src) {
        const ov = state.manualOverrides[manualOverrideKey(profileKey(), src)];
        if (ov === 'invert') return true;
        if (ov === 'restore') return false;
      }
    } catch (e) { /* ignore */ }
    return null;
  }

  // ==========================================
  // 4.7 v5.0 元素动作注册表 (Action Registry) —— 唯一解析入口 + 唯一写入仲裁
  //     设计: .trellis/tasks/09-25-v5-action-registry/design.md §D-1 / §D-3
  //
  //     SOURCES: 有序来源表, 顺序即优先级, stage 标签对应调用点位置。
  //       真实链 (已核对现行 decideImage, 非推测):
  //         stage 'override' : manual → elementRule
  //         ──【决策快照 decisionBySrc 命中即早退, 位置不得移动】──
  //         stage 'rule'     : learned → seedProtect → faviconSkip → seedForceInvert
  //       小元素门 / 策略门 / 像素管线不进本表 (保持原样)。
  //
  //     resolveStage(el, ctx, stage) → { verdict, source, reason, force?, params? } | null
  //       verdict: 'invert' | 'keep' | 'skip' (沿用现行三值语义)
  //       返回 null = 本阶段无人认领 (override 段 → 继续走快照; rule 段 → 继续走门与像素)
  //
  //     arbitrate(el, candidate): 手动结论幂等占优 (v4.6 C2/C3 通用化)。
  //       两条例外 (manual 自身 / fx-mutex 机械摘除) 原样保留, 不得扩大。
  //
  //     ACTIONS: 元素动作执行器表。本阶段只有 invert / keep 两个,
  //       invert.apply 原样复用现有 applyInvertState 写点 (不复制逻辑)。
  // ==========================================

  // 仲裁直写例外 (v4.6 实测得出, 不得扩大)
  const ARBITRATE_BYPASS = { manual: 1, 'fx-mutex': 1 };

  // 动作级手动结论作用域 (v5.0 阶段 B): 每种动作有自己的"用户手动表态"属性。
  //   invert / bgInvert / keep 沿用 v4.6 的 data-svi-manual (属性 ∪ src 键), 语义不变;
  //   hide / mask 各自独立, 因为"手动藏了"与"手动反色了"是两件事, 不能共用一个状态位。
  //   on/off 的语义: on = 该动作被用户定为生效, off = 用户定为不生效。
  const ACTION_MANUAL_SCOPE = {
    hide: { attr: 'data-svi-manual-hide', on: 'hide', off: 'show' },
    mask: { attr: 'data-svi-manual-mask', on: 'mask', off: 'clear' },
  };

  // 读取某动作的元素级手动结论: true = 手动定为生效, false = 手动定为不生效, null = 无表态
  function readActionManual(el, scope) {
    try {
      if (!el || typeof el.getAttribute !== 'function') return null;
      const v = el.getAttribute(scope.attr);
      if (v === scope.on) return true;
      if (v === scope.off) return false;
    } catch (e) { /* ignore */ }
    return null;
  }

  // 候选写入的单一仲裁门。
  //   verdict 语义 (v5.0): 'invert' = 该候选动作生效, 'keep' = 该候选动作不生效。
  //   对 invert / bgInvert 而言与字面一致; 对 hide / mask 而言 'invert' 即"藏起来 / 盖住"。
  //   手动态: candidate.actionId 决定用哪个手动作用域 (缺省 = invert 家族的 v4.6 语义)。
  function arbitrate(el, candidate) {
    const c = {
      verdict: candidate.verdict || 'keep',
      reason: candidate.reason || 'pixel',
      force: !!candidate.force,
      params: candidate.params,
      source: candidate.source,
      actionId: candidate.actionId,
    };
    if (!ARBITRATE_BYPASS[c.reason]) {
      let manual = null;
      const aid = c.actionId;
      if (!aid || aid === 'invert' || aid === 'bgInvert' || aid === 'keep') {
        manual = manualStateFor(el); // v4.6 语义: 属性 ∪ src 键
      } else {
        const scope = ACTION_MANUAL_SCOPE[aid];
        manual = scope ? readActionManual(el, scope) : manualStateFor(el);
      }
      if (manual !== null) {
        c.verdict = manual ? 'invert' : 'keep';
        c.reason = 'manual';
        c.source = 'manual';
      }
    }
    return c;
  }

  // 元素级动作写点 (v5.0 阶段 B): 属性门为单值的动作 (hide / mask / peek) 共用。
  //   onValue: 生效时写入的属性值 (缺省 'true')
  function applyFlagAction(el, actionId, wantOn, reason, onValue) {
    if (!el || typeof el.setAttribute !== 'function' || typeof el.getAttribute !== 'function') return reason || '';
    const c = arbitrate(el, {
      verdict: wantOn ? 'invert' : 'keep',
      reason: reason,
      actionId: actionId,
    });
    const on = c.verdict === 'invert';
    try {
      if (on) el.setAttribute(ACTIONS[actionId].attr, onValue === undefined ? 'true' : onValue);
      else el.removeAttribute(ACTIONS[actionId].attr);
    } catch (e) { /* ignore */ }
    return c.reason;
  }

  // 背景图反色写点 (v5.0 A13): data-svi-bginv 的写入/摘除, 与 applyInvertState 同构
  // (经 arbitrate 保留手动结论幂等占优)。BgImageEngine 原有手动分支是"读手动→直接写",
  // 这里改为"写前仲裁", 两者对既有数据等价 (markManual 同帧写入属性与 src 键, 结论一致)。
  function applyBgInvertState(el, wantInvert, reason) {
    if (!el || typeof el.setAttribute !== 'function' || typeof el.getAttribute !== 'function') return reason || '';
    const c = arbitrate(el, { verdict: wantInvert ? 'invert' : 'keep', reason: reason });
    try {
      if (c.verdict === 'invert') el.setAttribute('data-svi-bginv', 'true');
      else el.removeAttribute('data-svi-bginv');
    } catch (e) { /* ignore */ }
    return c.reason;
  }

  // 元素动作执行器表 (v5.0)
  //   attr: 该动作的属性门 (null = 不写属性, 见 design §D-2 keep)
  //   apply / revert 必须幂等、不抛异常、不查布局
  const ACTIONS = {
    invert: {
      id: 'invert',
      attr: 'data-svi-inverted',
      defaultEnabled: true,
      apply(el, params, source) { return applyInvertState(el, true, source || 'pixel'); },
      revert(el) { return applyInvertState(el, false, 'pixel'); }, // 仍过仲裁: 规则驱动的还原不得压过手动结论
      isActive(el) {
        return !!el && typeof el.getAttribute === 'function' && el.getAttribute('data-svi-inverted') === 'true';
      },
    },
    // v5.0 A13: 背景图反色 —— 属性门 / 写点独立于 invert, 但共用同一仲裁与同一来源表。
    //   原 BgImageEngine 自带一套 manualStateFor + firstMatchingElementRule 的窄链,
    //   是 AC-1「不存在第二处独立优先级判定」的最后一处违例, 此处收口。
    bgInvert: {
      id: 'bgInvert',
      attr: 'data-svi-bginv',
      defaultEnabled: true,
      apply(el, params, source) { return applyBgInvertState(el, true, source || 'pixel'); },
      revert(el) { return applyBgInvertState(el, false, 'pixel'); },
      isActive(el) {
        return !!el && typeof el.getAttribute === 'function' && el.getAttribute('data-svi-bginv') === 'true';
      },
    },
    keep: {
      id: 'keep',
      attr: null, // v5.0 决策: keep 不写属性 (否则全动作关闭时会增加页面属性写入, 破坏 AC-3)
      defaultEnabled: true,
      apply(el, params, source) { return applyInvertState(el, false, source || 'pixel'); },
      revert() { /* keep 无副作用, 无操作 */ },
      isActive() { return false; },
    },

    // ===== v5.0 阶段 B 新增动作 (全部 defaultEnabled: false, 保守) =====
    // hide: 元素屏蔽。scope='session' 临时 (仅本会话) | 'rule' 永久 (由学习规则承载)
    hide: {
      id: 'hide',
      attr: 'data-svi-hidden',
      scope: 'element',
      defaultEnabled: false,
      apply(el, params, source) {
        const s = (params && params.scope) === 'rule' ? 'rule' : 'session';
        return applyFlagAction(el, 'hide', true, source || 'manual', s);
      },
      revert(el) { return applyFlagAction(el, 'hide', false, 'pixel'); },
      isActive(el) {
        return !!el && typeof el.getAttribute === 'function' && el.getAttribute('data-svi-hidden') !== null;
      },
    },
    // mask: 遮罩 (全遮挡 / 暗色半透明 / 毛玻璃)。属性值即预设 id, 参数走 :root 变量 (无 inline style)
    mask: {
      id: 'mask',
      attr: 'data-svi-masked',
      scope: 'element',
      defaultEnabled: false,
      apply(el, params, source) {
        const style = (params && params.style) || state.maskStyle || 'dim';
        return applyFlagAction(el, 'mask', true, source || 'manual', isMaskStyle(style) ? style : 'dim');
      },
      revert(el) { return applyFlagAction(el, 'mask', false, 'pixel'); },
      isActive(el) {
        return !!el && typeof el.getAttribute === 'function' && el.getAttribute('data-svi-masked') !== null;
      },
    },
    // dim: 全页温和压暗 (比反色温和; 与 bgReplace 互斥时 dim 优先)
    dim: {
      id: 'dim',
      attr: null,
      scope: 'page',
      defaultEnabled: false,
      apply() { return applyPageDim(true); },
      revert() { return applyPageDim(false); },
      isActive() { return !!pageDimNode; },
    },
    // peek: 悬停复原的通用门 (页级类 html.svi-peek-on; 由现有 hoverRestore 偏好驱动, 不新增开关)
    peek: {
      id: 'peek',
      attr: null,
      scope: 'page',
      defaultEnabled: true,
      apply() { return setPeekGate(true); },
      revert() { return setPeekGate(false); },
      isActive() {
        try { return !!(document.documentElement && document.documentElement.classList.contains('svi-peek-on')); } catch (e) { return false; }
      },
    },
  };

  // 遮罩风格预设 (唯一定义处) —— v5-5 加载前 pending 遮罩必须复用本表, 不得另行定义。
  //   on/off 语义见 arbitrate 注释; CSS 由 injectStyles 内的 :root 变量 + [data-svi-masked] 规则消费。
  //   v6.4 R2c: 遮罩色改走 token —— 它此前写死 `#0f172a`(旧配色时代的深板岩), 换到 DR 深青调后
  //   与面板/模态的底色已经不同源了(实测漂移), 故改为引用 --svi-bg-deep。
  //   注: 值经 syncMaskVars 写成 `--svi-mask-<id>-color`, CSS 再消费一层 var() —— 嵌套 var() 合法。
  const MASK_PRESETS = {
    solid: { id: 'solid', name: '全遮挡', color: 'var(--svi-bg-deep)', opacity: 1.0, blur: 0, hoverOpacity: 0.15 },
    dim: { id: 'dim', name: '暗色半透明', color: 'var(--svi-bg-deep)', opacity: 0.75, blur: 0, hoverOpacity: 0.15 },
    frost: { id: 'frost', name: '毛玻璃', color: 'var(--svi-bg-deep)', opacity: 0.35, blur: 8, hoverOpacity: 0.05 },
  };

  function isMaskStyle(id) {
    return Object.prototype.hasOwnProperty.call(MASK_PRESETS, String(id));
  }

  // 遮罩伪元素可用性检测 (design §D-4)。元素 ::after 已被站点占用时不改站点 DOM 去塞独立层,
  // 而是**跳过该元素的遮罩**并提示 —— 往站点元素里 append 子节点会改动其 DOM 结构
  // (影响 :first-child/:last-child 选择器与站点脚本的 childNodes 假设), 与本项目
  // 「绝不触碰站点结构」的纪律冲突。只在用户施加遮罩时查一次, 不进热路径。
  function maskPseudoAvailable(el) {
    try {
      const view = document.defaultView;
      if (!view || typeof view.getComputedStyle !== 'function') return true; // 无法检测 → 乐观放行
      const cs = view.getComputedStyle(el, '::after');
      if (!cs) return true;
      const c = cs.content;
      if (c === undefined || c === null) return true;
      const s = String(c).trim();
      return !(s && s !== 'none' && s !== 'normal');
    } catch (e) {
      return true;
    }
  }

  // ===== 动作开关矩阵 (v5.0) —— 动作"是否启用"的唯一读取点 =====
  //   UI / 引擎 / 触发器一律经此判断, 不得各自读 state.actions 或自行推断,
  //   否则新增动作时会出现多处开关判定而漂移 (v5.0 AC-2)。
  function actionEnabled(id) {
    try {
      // peek 的单一真源是既有 hoverRestore 偏好 (键名与语义不变) —— 刻意不新增开关,
      // 避免"两个开关控制同一件事"互相打架 (v3.1 R5 已有该偏好的行与回显契约)
      if (id === 'peek') return state.hoverRestore === true;
      // invert 家族是现状主路径, 恒由 actionEnabled 返回 true;
      // 其真实开关是 imageInvert / profile.imageInvert (现有语义, 不在此表重复控制)
      if (id === 'invert' || id === 'bgInvert' || id === 'keep') return true;
      const a = state.actions && state.actions[id];
      return !!(a && a.enabled);
    } catch (e) { return false; }
  }

  // 当前启用的动作 id 列表 (诊断/UI 用)
  function enabledActions() {
    return Object.keys(ACTIONS).filter((id) => actionEnabled(id));
  }

  // 元素级动作 (hide / mask) 的规则查询 —— 供不具备完整 rule 段语义的调用方使用 (如 BgImageEngine)。
  //  走同一来源表 (resolveStage), 只把结果过滤为元素级动作, 不新增第二处规则读取点。
  //  ctx 刻意只给 src='' : protect / forceInvert / favicon 三条需要 ctx 的来源自然不会命中,
  //  等价于"只查学习规则中的元素级动作"。
  function resolveElementAction(el) {
    const c = resolveStage(el, { src: '' }, 'rule');
    if (c && (c.actionId === 'hide' || c.actionId === 'mask')) return c;
    return null;
  }

  // 已解析候选的落点 (v5.0): 按 actionId 派发到对应执行器, 并尊重 actionEnabled。
  //  动作关闭时执行 revert 以确保不留残留标记 (开关即回滚)。
  function applyResolvedAction(el, cand) {
    const aid = cand.actionId || 'invert';
    const act = ACTIONS[aid];
    if (!act) return false;
    if (!actionEnabled(aid)) {
      try { act.revert(el); } catch (e) { /* ignore */ }
      return false;
    }
    try {
      if (cand.verdict === 'invert') act.apply(el, cand.params, cand.reason);
      else act.revert(el);
    } catch (e) { /* ignore */ }
    // v5.3: 记下是哪条学习规则命中的 —— 用户随后覆盖它时用于负反馈降级 (design D-2)
    if (el && typeof el.setAttribute === 'function' && cand.stem && state.learnDemote !== false) {
      try { el.setAttribute('data-svi-rule-stem', cand.stem); } catch (e2) { /* ignore */ }
    }
    // v5.3: 形状先验的学习来源 —— 规则命中的结论同样是"跨站可泛化"的证据 (design D-4)
    if (cand.reason === 'learned' && el) {
      try {
        const sig = shapeSignature(el);
        if (sig) shapeStore.bump(sig, cand.verdict === 'invert' ? 'invert' : 'keep', profileKey());
      } catch (e2) { /* ignore */ }
    }
    // v5.2: 元素级动作被施加时同样进会话日志与撤销栈
    if (cand.verdict === 'invert' && (aid === 'hide' || aid === 'mask')) {
      recordProcessed(el, aid, cand.reason, '');
      pushUndo({ el: el, src: '', actionId: aid, reason: cand.reason, at: Date.now() });
    }
    return true;
  }

  // v5.3 自动收紧 (design D-3): 只朝"减少误反"的方向自动动作; 放松必须用户点。
  function maybeAutoCalibrate() {
    try {
      if (state.calibrateAuto === false) return;
      const host = profileKey();
      const s = calibrate.suggest(host);
      if (s.direction !== 'tighten') return;
      if (calibrate.apply(host, 'tighten')) {
        showToast('已按你的修正自动收紧本站判定（' + s.reason + '）· 可在 元素动作 里恢复默认');
      }
    } catch (e) { /* ignore */ }
  }

  // v5.3 判定来源分布 (纯函数, 单测契约): 从会话日志聚合, 不重新扫描页面
  function sourceDistribution(entries) {
    const out = { byReason: {}, byAction: {}, total: 0 };
    try {
      for (const e of (entries || [])) {
        if (!e) continue;
        const r = e.reason || 'unknown';
        const a = e.actionId || 'invert';
        out.byReason[r] = (out.byReason[r] || 0) + 1;
        out.byAction[a] = (out.byAction[a] || 0) + 1;
        out.total += 1;
      }
    } catch (e) { /* ignore */ }
    return out;
  }

  // v5.3 规则合并 (纯函数, 单测契约; design D-5)
  //   一致 → hits 取**大**(不累加); 冲突 → 保留 hits 高者 (相等留本地); 新条目 → 追加。
  //   取大而非累加的理由: 累加会让一份分享的规则包变成**权重放大器** ——
  //   反复导入同一文件即可把某条规则刷成强规则, 这是可被利用的污染。
  function mergeRulesInto(localRules, incomingRules) {
    const map = new Map();
    for (const r of (localRules || [])) {
      if (r && r.stem) map.set(r.stem, { stem: r.stem, action: r.action, hits: r.hits || 0, lastAt: r.lastAt || 0 });
    }
    let conflicts = 0;
    let added = 0;
    for (const r of (incomingRules || [])) {
      if (!r || !r.stem) continue;
      const prev = map.get(r.stem);
      if (!prev) {
        map.set(r.stem, { stem: r.stem, action: r.action, hits: r.hits || 0, lastAt: r.lastAt || 0 });
        added += 1;
        continue;
      }
      if (prev.action === r.action) {
        prev.hits = Math.max(prev.hits, r.hits || 0);
        prev.lastAt = Math.max(prev.lastAt, r.lastAt || 0);
      } else {
        conflicts += 1;
        if ((r.hits || 0) > (prev.hits || 0)) {
          map.set(r.stem, { stem: r.stem, action: r.action, hits: r.hits || 0, lastAt: r.lastAt || 0 });
        }
      }
    }
    return { rules: Array.from(map.values()), conflicts: conflicts, added: added };
  }

  // ===== 页级动作的 DOM 载体 (v5.0 阶段 B) =====
  //   dim: 一个 fixed 全页层 (pointer-events:none, z-index 低于胶囊/面板/弹窗)
  //   peek: html 上的类门 (与现有 html.svi-hover-restore 同一偏好驱动, 见 ACTIONS.peek 注释)
  let pageDimNode = null;

  function applyPageDim(on) {
    try {
      if (!on) {
        if (pageDimNode) {
          try { pageDimNode.remove(); } catch (e) { /* ignore */ }
          pageDimNode = null;
        }
        return 'dim-off';
      }
      if (pageDimNode) return 'dim-on';
      const node = document.createElement('div');
      node.className = 'svi-page-dim';
      node.setAttribute('aria-hidden', 'true');
      (document.body || document.documentElement).appendChild(node);
      pageDimNode = node;
      return 'dim-on';
    } catch (e) {
      return 'dim-error';
    }
  }

  function setPeekGate(on) {
    try {
      const de = document.documentElement;
      if (!de) return '';
      de.classList.toggle('svi-peek-on', !!on);
    } catch (e) { /* ignore */ }
    return on ? 'peek-on' : 'peek-off';
  }

  // 遮罩参数的 CSS 变量同步 —— JS 侧 MASK_PRESETS 是唯一真源, CSS 只消费变量
  // (避免预设值在 JS 与 CSS 两处重复定义而漂移; 同时不用 inline style, 遵守属性写点收口纪律)
  function syncMaskVars() {
    try {
      const de = document.documentElement;
      if (!de || !de.style) return;
      for (const id of Object.keys(MASK_PRESETS)) {
        const p = MASK_PRESETS[id];
        de.style.setProperty('--svi-mask-' + id + '-color', p.color);
        de.style.setProperty('--svi-mask-' + id + '-opacity', String(p.opacity));
        de.style.setProperty('--svi-mask-' + id + '-blur', (p.blur || 0) + 'px');
        de.style.setProperty('--svi-mask-' + id + '-hover', String(p.hoverOpacity));
      }
      // 用户可调全局旋钮 (面板): 悬停揭开后的不透明度 / 毛玻璃模糊半径
      const hover = typeof state.maskHoverOpacity === 'number' ? state.maskHoverOpacity : 0.15;
      const blur = typeof state.maskBlur === 'number' ? state.maskBlur : 8;
      de.style.setProperty('--svi-mask-hover', String(Math.max(0, Math.min(1, hover))));
      de.style.setProperty('--svi-mask-blur-user', Math.max(0, Math.min(40, blur)) + 'px');
      de.style.setProperty('--svi-mask-dim-rest', String(Math.max(0, Math.min(1, typeof state.pageDimOpacity === 'number' ? state.pageDimOpacity : 0.35))));
    } catch (e) { /* ignore */ }
  }

  // 有序来源表。stage: 'override' (快照前) | 'rule' (快照后)
  // 顺序即优先级, 不得重排; 新增来源只改本表, 不改调用点 (v5.0 AC-1 唯一性)。
  const SOURCES = [
    // —— stage 'override' (决策快照之前) ——
    {
      // v5.0 A13: 元素属性手动结论 (data-svi-manual) —— 服务无 src 的元素 (canvas / 背景图元素),
      //   这类元素没有 src 键可查, 属性是唯一真源。置于 manual 之前: 属性是 per-element 的一手证据,
      //   且与写点 arbitrate 的读取顺序 (manualStateFor 先读属性) 保持一致。
      id: 'manualElement', stage: 'override',
      resolve(el, ctx) {
        if (!el || typeof el.getAttribute !== 'function') return null;
        const m = el.getAttribute('data-svi-manual');
        if (m === 'invert') return { verdict: 'invert', reason: 'manual', force: true };
        if (m === 'restore') return { verdict: 'keep', reason: 'manual', force: true };
        return null;
      },
    },
    {
      id: 'manual', stage: 'override',
      resolve(el, ctx) {
        const src = ctx && ctx.src;
        if (!src) return null;
        const ov = state.manualOverrides[manualOverrideKey(profileKey(), src)];
        if (ov === 'invert') return { verdict: 'invert', reason: 'manual', force: true };
        if (ov === 'restore') return { verdict: 'keep', reason: 'manual', force: true };
        return null;
      },
    },
    {
      id: 'elementRule', stage: 'override',
      resolve(el, ctx) {
        const erule = firstMatchingElementRule(el, (ctx && ctx.elementRules) || []);
        if (!erule) return null;
        // v5.0 A13: 透传原始 rule.action —— 调用方需要区分动作集之外的动作
        // (当前唯一: 'recolor' 局部改色, 由 backgroundReplace 引擎处理, 不属 ACTIONS)。
        // 本来源仍是 firstMatchingElementRule 的唯一调用点 (AC-1 唯一性)。
        const action = erule.action === 'invert' ? 'invert' : (erule.action === 'keep' || erule.action === 'protect' ? 'keep' : erule.action);
        return { verdict: action === 'invert' ? 'invert' : 'keep', action: action, reason: 'element-rule', force: true };
      },
    },

    // —— stage 'rule' (决策快照之后; 顺序 learned → seedProtect → faviconSkip → seedForceInvert) ——
    //   注意 favicon 判定夹在 protect 与 forceInvert 之间, 是现行代码的实际顺序, 不得合并或重排。
    //   v5.3 分级: learnGrading 关时只有 `learned` 生效 (表内容与 v5-1 生效集合一致, 零回归);
    //   开时换成 learnedStrong (种子之前) + learnedWeak (种子之后、像素门之前) ——
    //   恰好实现"弱规则只能覆盖像素结论, 不能压过种子"。
    {
      id: 'learned', stage: 'rule',
      enabled: () => !learnGradingOn(),
      resolve(el) { return learnedResolve(el); },
    },
    {
      id: 'learnedStrong', stage: 'rule',
      enabled: () => learnGradingOn(),
      resolve(el) { return learnedResolve(el, 'strong'); },
    },
    {
      id: 'seedProtect', stage: 'rule',
      resolve(el, ctx) {
        if (safeMatches(el, (ctx && ctx.protect) || [])) return { verdict: 'keep', reason: 'protected' };
        return null;
      },
    },
    {
      id: 'faviconSkip', stage: 'rule',
      resolve(el, ctx) {
        const src = ctx && ctx.src;
        if (src && /\.(ico|cur)(\?.*)?$/i.test(src)) return { verdict: 'skip', reason: 'favicon' };
        return null;
      },
    },
    {
      id: 'seedForceInvert', stage: 'rule',
      resolve(el, ctx) {
        if (safeMatches(el, (ctx && ctx.forceInvert) || [])) return { verdict: 'invert', reason: 'seed-force' };
        return null;
      },
    },
    {
      // v5.3 (design D-1): 弱学习规则 —— 只能在所有种子之后、像素门之前出结论。
      // 语义提示: 这**不是** PRD R4 写的"仅像素证据缺失时生效"(现有管线上无法表达,
      // 该段必然抢在像素之前), 面板与 README 如实写明, 不假装等价。
      id: 'learnedWeak', stage: 'rule',
      enabled: () => learnGradingOn(),
      resolve(el) { return learnedResolve(el, 'weak'); },
    },
    {
      // v5.3 (design D-4): 形状先验 —— 最弱兜底, 位置在所有规则之后; 默认关。
      id: 'shapePrior', stage: 'rule',
      enabled: () => state.shapePrior === true,
      resolve(el, ctx) { return shapePriorResolve(el, ctx); },
    },
  ];

  function resolveStage(el, ctx, stage) {
    for (let i = 0; i < SOURCES.length; i++) {
      const s = SOURCES[i];
      if (s.stage !== stage) continue;
      // v5.3: 来源可按开关参与或退场 (enabled() 缺省 = 恒参与)。
      //   分级/形状先验都靠这一点做到"关时不改变生效集合"。
      if (typeof s.enabled === 'function') {
        let on = false;
        try { on = !!s.enabled(); } catch (e) { on = false; }
        if (!on) continue;
      }
      let r = null;
      try { r = s.resolve(el, ctx || {}); } catch (e) { r = null; }
      if (r) {
        if (!r.source) r.source = s.id;
        return r;
      }
    }
    return null;
  }

  // 当前生效的来源 id 列表 (按 stage 分组) —— 单测与面板用它核验"关时集合不变"。
  function effectiveSourceIds(stage) {
    const out = [];
    for (const s of SOURCES) {
      if (stage && s.stage !== stage) continue;
      if (typeof s.enabled === 'function') {
        let on = false;
        try { on = !!s.enabled(); } catch (e) { on = false; }
        if (!on) continue;
      }
      out.push(s.id);
    }
    return out;
  }

  function learnGradingOn() {
    return state.learnGrading === true;
  }

  // 学习规则来源的统一解析 (design D-1): strength 缺省表示"不分级"(即 v5-1 语义)
  function learnedResolve(el, strength) {
    const rule = ruleLearner.decideRuleFor(profileKey(), el, strength);
    if (!rule) return null;
    const a = rule.action;
    if (a === 'invert') return { verdict: 'invert', reason: 'learned', actionId: 'invert', stem: rule.stem };
    if (a === 'protect') return { verdict: 'keep', reason: 'learned', actionId: 'invert', stem: rule.stem };
    // v5.0 阶段 B: 学习规则可承载元素级动作 (由『永久屏蔽』/『遮罩』写入)
    if (a === 'hide') return { verdict: 'invert', reason: 'learned', actionId: 'hide', stem: rule.stem };
    if (a === 'mask') return { verdict: 'invert', reason: 'learned', actionId: 'mask', stem: rule.stem };
    return null;
  }

  // 形状先验来源 (design D-4; 默认关)。命中条件: 该形状在 >= shapeMinHosts 个不同 host 上
  // 方向一致, 且当前 host 没有更具体的规则命中。
  function shapePriorResolve(el) {
    try {
      const sig = shapeSignature(el);
      if (!sig) return null;
      const rec = shapeStore.get(sig);
      if (!rec) return null;
      const minHosts = Math.max(2, Math.min(20, Number(state.shapeMinHosts) || 3));
      if ((rec.hosts ? Object.keys(rec.hosts).length : 0) < minHosts) return null;
      if (rec.invert > rec.keep) return { verdict: 'invert', reason: 'shape-prior' };
      if (rec.keep > rec.invert) return { verdict: 'keep', reason: 'shape-prior' };
      return null;
    } catch (e) {
      return null;
    }
  }

  // 反色状态写点唯一收口 (v4.6 C3): 所有决策来源的 data-svi-inverted 写入/摘除一律经此门。
  // 规则 (v4.6 C2): 非 manual 来源写入前先解析手动结论 —— 手动结论存在则以其为准 (幂等占优),
  // 杜绝 fx 投递回调 / canvas 首扫 / 重扫把用户 Alt+点击结论拉回。
  // 例外: reason='manual' (手动本身) 与 'fx-mutex' (fx 投递与滤镜互斥的机械摘除) 直写。
  // 返回实际生效的原因码 ('manual' = 发生了手动占优改写)。
  // v5.0: 仲裁逻辑提升至 arbitrate() (单一实现), 本函数改为其调用方。
  function applyInvertState(el, wantInvert, reason) {
    // 守卫放宽为能力检测: 测试桩/跨壳元素可能没有 nodeType (只要求可读写属性)
    if (!el || typeof el.setAttribute !== 'function' || typeof el.getAttribute !== 'function') return reason || '';
    const c = arbitrate(el, {
      verdict: wantInvert ? 'invert' : 'keep',
      reason: reason,
    });
    const want = c.verdict === 'invert';
    const why = c.reason;
    try {
      const cur = el.getAttribute('data-svi-inverted') === 'true';
      if (cur !== want) {
        if (want) {
          el.setAttribute('data-svi-inverted', 'true');
          try { StatsManager.count('imagesInverted'); } catch (e2) { /* ignore */ }
        } else {
          el.removeAttribute('data-svi-inverted');
        }
      }
    } catch (e) { /* ignore */ }
    return why;
  }
  // v4.6 baseline 原实现见 git 历史 (commit 3dcbb1a 的 applyInvertState) —— 未以注释保留:
  // 其内部的 `/* ignore */` 会提前闭合外层块注释, 属已知语法陷阱。

  // ==========================================
  // 4.8 v5.0 撤销栈 / 可交互提示 / 误反哨兵 (任务 v5-2)
  //   设计: .trellis/tasks/09-25-v5-review-undo/design.md §D-1 / §D-2 / §D-3 / §D-6
  //   撤销栈**仅内存** (标签页隔离, 与 runtime 同纪律), 且只收"脚本自动做出的"结论 ——
  //   手动 (manual) 与用户显式元素规则 (element-rule) 是用户意志, 提供"撤销用户自己"没有语义。
  // ==========================================

  // 非自动来源 (不入撤销栈)。本项目的 reason 码同时充当来源标签 (v5.1 SOURCES 的设计)。
  const NON_AUTO_REASONS = { manual: 1, 'element-rule': 1 };

  function isAutoReason(reason) {
    return !NON_AUTO_REASONS[reason];
  }

  const undoStack = { items: [] };

  function undoMax() {
    return Math.max(1, Math.min(100, Number(state.undoStackSize) || 30));
  }

  // 入栈 (仅自动结论; 手动动作与 keep/skip 不入栈 —— 后者没有可见状态可回退)
  function pushUndo(entry) {
    try {
      if (state.undoEnabled === false) return;
      if (!entry || !isAutoReason(entry.reason)) return;
      undoStack.items.push(entry);
      const m = undoMax();
      if (undoStack.items.length > m) undoStack.items.splice(0, undoStack.items.length - m);
      scheduleUndoToast();
    } catch (e) { /* ignore */ }
  }

  // 撤销 = **反事实回退** (design §D-2): 摘除标记 + 删除决策快照 + 清 checked 标记并重扫。
  // 刻意不写成"改成 keep" —— 那会把一个从未被脚本判定的元素错误地钉成 keep。
  // 撤销 = **反事实回退 + 持久化用户否决** (§D-2 的修正, 见 implement.md「与计划的偏离」)。
  //
  // 只摘属性 + 删快照是**不够**的: 像素证据没变, 下一次扫描会得到完全相同的结论, 撤销随即被
  // 撤销掉 —— 那就等于没撤销 (正是用户抱怨的"错了只能手动点")。因此默认还写一条"用户否决"
  // 结论 (与 Alt+点击还原同语义), 使其真正持久。
  //   remember=false → 只做机械回退 (不写结论), 供内部工具使用; 用户可见路径一律 true。
  function undoEntry(e, remember) {
    if (!e) return false;
    const act = ACTIONS[e.actionId || 'invert'];
    try { if (act && e.el && typeof e.el.getAttribute === 'function') act.revert(e.el); } catch (err) { /* ignore */ }
    // 清掉 checked 标记 —— 纯 DOM 操作, 不得依赖引擎在场 (测试桩里没有引擎)
    try { if (e.el && typeof e.el.removeAttribute === 'function') e.el.removeAttribute('data-svi-checked-src'); } catch (err) { /* ignore */ }

    if (remember !== false) {
      try {
        if (e.actionId === 'invert' || e.actionId === 'bgInvert' || !e.actionId) {
          if (e.src) addManualOverride(state.manualOverrides, manualOverrideKey(profileKey(), e.src), 'restore', 400);
          if (e.el && typeof e.el.setAttribute === 'function') e.el.setAttribute('data-svi-manual', 'restore');
          savePrefs();
        } else if (e.actionId === 'hide' && e.el) {
          e.el.setAttribute('data-svi-manual-hide', 'show');
        } else if (e.actionId === 'mask' && e.el) {
          e.el.setAttribute('data-svi-manual-mask', 'clear');
        }
      } catch (err) { /* ignore */ }
    }

    const eng = (window.__svi && window.__svi.engines) ? window.__svi.engines.image : null;
    if (eng) {
      try { if (e.src) eng.decisionBySrc.delete(e.src); } catch (err) { /* ignore */ }
      try { if (e.el) eng.observe(e.el); } catch (err) { /* ignore */ }
    }
    return true;
  }

  // 撤销最近 n 条 (LIFO 逆序)。返回实际撤销条数。
  function undoLast(n) {
    const want = Math.max(1, Number(n) || 1);
    let done = 0;
    for (let i = 0; i < want; i++) {
      const e = undoStack.items.pop();
      if (!e) break;
      if (undoEntry(e)) done++;
    }
    return done;
  }

  // ===== 可交互提示 (独立节点, 刻意不复用 showToast —— 后者 pointer-events:none 且被 v4.6 断言覆盖) =====
  function hideActionToast() {
    try {
      const box = document.getElementById('svi-action-toast');
      if (box) { box.style.opacity = '0'; box.style.pointerEvents = 'none'; }
    } catch (e) { /* ignore */ }
  }

  function showActionToast(msg, actionLabel, onAction, timeoutMs) {
    if (state.actionToast === false) return null;
    try {
      let box = document.getElementById('svi-action-toast');
      if (!box) {
        box = document.createElement('div');
        box.id = 'svi-action-toast';
        box.style.cssText = `
          position: fixed;
          bottom: 30px;
          left: 50%;
          transform: translateX(-50%);
          background: rgba(var(--svi-bg-rgb), 0.94);
          color: var(--svi-text-strong);
          padding: 7px 10px 7px 14px;
          border-radius: 20px;
          font-size: 12px;
          font-weight: 500;
          border: 1px solid var(--svi-outline);
          box-shadow: 0 4px 16px rgba(var(--svi-black-rgb), 0.5);
          z-index: 2147483647;
          display: flex;
          align-items: center;
          gap: 10px;
          transition: opacity 0.2s ease;
          opacity: 0;
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        `;
        (document.body || document.documentElement).appendChild(box);
      }
      box.textContent = '';
      const span = document.createElement('span');
      span.textContent = String(msg == null ? '' : msg);
      box.appendChild(span);
      if (actionLabel && typeof onAction === 'function') {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.textContent = String(actionLabel);
        btn.style.cssText = 'background:rgba(var(--svi-fg-rgb),0.18);color:var(--svi-fg);border:1px solid rgba(var(--svi-fg-rgb),0.45);'
          + 'border-radius:12px;padding:3px 10px;font-size:12px;font-weight:600;cursor:pointer;font-family:inherit;';
        btn.addEventListener('click', (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          try { onAction(); } catch (err) { /* ignore */ }
          hideActionToast();
        });
        box.appendChild(btn);
      }
      box.style.pointerEvents = 'auto';
      box.style.opacity = '1';
      clearTimeout(box._timer);
      box._timer = setTimeout(() => hideActionToast(), timeoutMs || 4000);
      return box;
    } catch (e) {
      try { showToast(msg); } catch (e2) { /* ignore */ }
      return null;
    }
  }

  // 批量提示: **只在批量发生时提示** (单张自动反色不弹 —— 现状本就不弹, 每张都弹会变成噪音)。
  // 阈值 3; 收集窗口 150ms (跨 flush 的相邻决策也能合并进同一条)。
  const undoBatch = { n: 0, timer: null };
  function scheduleUndoToast() {
    if (state.actionToast === false) return;
    undoBatch.n += 1;
    if (undoBatch.timer) return;
    undoBatch.timer = setTimeout(() => {
      undoBatch.timer = null;
      const n = undoBatch.n;
      undoBatch.n = 0;
      if (n < 3) return;
      showActionToast('已自动处理 ' + n + ' 个元素', '撤销', () => {
        const done = undoLast(n);
        showToast(done ? ('已撤销 ' + done + ' 个') : '没有可撤销的记录');
      });
    }, 150);
  }

  // ===== 误反/误保哨兵记录器 (design §D-6; v5-3 阈值自校准读同一份数据) =====
  const CORRECTIONS_KEY = 'corrections';
  const SENTINEL_WINDOW_MS = 24 * 3600 * 1000;

  const corrections = {
    data: null,
    load() {
      if (this.data) return this.data;
      let d = null;
      try { d = Store.get(CORRECTIONS_KEY, null); } catch (e) { d = null; }
      if (!d || typeof d !== 'object' || Array.isArray(d)) d = {};
      this.data = d;
      return d;
    },
    host(h) {
      const d = this.load();
      const k = String(h == null ? '' : h);
      let hd = d[k];
      if (!hd || typeof hd !== 'object' || Array.isArray(hd)) hd = {};
      if (typeof hd.falseInvert !== 'number') hd.falseInvert = 0;
      if (typeof hd.falseKeep !== 'number') hd.falseKeep = 0;
      if (!hd.perSrc || typeof hd.perSrc !== 'object' || Array.isArray(hd.perSrc)) hd.perSrc = {};
      if (!hd.perStem || typeof hd.perStem !== 'object' || Array.isArray(hd.perStem)) hd.perStem = {};
      d[k] = hd;
      return hd;
    },
    // kind: 'falseInvert' (被判反色但用户还原) | 'falseKeep' (被判不反但用户强制反色)
    // 返回 { srcHits, stemHits } —— 供哨兵判阈 (窗口内命中数)
    bump(h, kind, src, stem) {
      if (state.errorSentinel === false) return null;
      try {
        const hd = this.host(h);
        const now = Date.now();
        if (kind === 'falseKeep') hd.falseKeep = (hd.falseKeep || 0) + 1;
        else hd.falseInvert = (hd.falseInvert || 0) + 1;
        hd.at = now;
        const tick = (bag, key) => {
          if (!key) return 0;
          const prev = bag[key];
          const rec = (prev && now - (prev.at || 0) < SENTINEL_WINDOW_MS) ? { n: (prev.n || 0) + 1, at: now } : { n: 1, at: now };
          bag[key] = rec;
          return rec.n;
        };
        const srcHits = tick(hd.perSrc, src);
        const stemHits = tick(hd.perStem, stem);
        // perSrc / perStem 各自有界 (LRU 200), 防无界增长
        const cap = (bag) => {
          const keys = Object.keys(bag);
          if (keys.length <= 200) return;
          keys.sort((a, b) => (bag[a].at || 0) - (bag[b].at || 0));
          for (const k of keys.slice(0, keys.length - 200)) delete bag[k];
        };
        cap(hd.perSrc);
        cap(hd.perStem);
        this.persist();
        return { srcHits: srcHits, stemHits: stemHits };
      } catch (e) {
        return null;
      }
    },
    // 只读访问 (面板展示 / v5-3 自校准)
    stats(h) {
      try {
        const hd = this.host(h);
        return { falseInvert: hd.falseInvert || 0, falseKeep: hd.falseKeep || 0, at: hd.at || 0 };
      } catch (e) {
        return { falseInvert: 0, falseKeep: 0, at: 0 };
      }
    },
    persist() {
      try { Store.set(CORRECTIONS_KEY, this.load()); } catch (e) { /* ignore */ }
    },
  };

  // ===== v5.2「本页已处理」会话日志 =====
  //   与「全部媒体」视图的区别: 前者是"脚本这次改了什么", 后者是"页面上有什么"。
  //   仅内存; 持元素引用但**每次入栈先 prune 掉已脱离文档的**, 且容量 300 —— 有界且随标签页释放。
  const processedLog = {
    items: [],
    MAX: 300,
    prune() {
      this.items = this.items.filter((x) => { try { return !!(x.el && x.el.isConnected); } catch (e) { return false; } });
    },
    push(e) {
      this.items.push(e);
      if (this.items.length > this.MAX) this.items.splice(0, this.items.length - this.MAX);
    },
    clear() { this.items.length = 0; },
  };

  // 反色侧原因码中文映射 (刻意**不合并**进 SKIP_REASON_ZH —— 那张表的键是"跳过原因", 语义不同)
  const REASON_ZH = {
    pixel: '像素判定',
    // v6.0 区域分割来源 (阶段 6 接缝新增的 reason 码; source 仍是 'pixel', 不改 SOURCES 形状)
    region: '区域分割判定',
    learned: '学习规则',
    protected: '种子保护',
    'seed-force': '种子强制反色',
    favicon: 'favicon',
    'element-rule': '本站元素规则',
    manual: '手动结论',
    'masked-dark': '暗色遮罩否决（保持原样）',
    'transparent-light': '透明底（保持原样）',
    'hidden-rule': '学习规则 · 屏蔽',
    'mask-rule': '学习规则 · 遮罩',
    // v5.4 动图三条 (面板与分布聚合共用)
    'animated-light': '动图 · 全帧浅色',
    'animated-dark': '动图 · 全帧深色',
    'animated-mixed': '动图 · 混合场景（默认保持原样，不支持逐帧切换）',
    'animated-empty': '动图 · 未能取到帧',
    'shape-prior': '形状先验（跨站）',
    skip: '跳过',
  };

  // ==========================================
  // 4.9 v5.5 加载前遮罩 (0.7.0 修复前景像素真遮罩)
  //     设计: .trellis/tasks/09-25-v5-mask-guard/design.md
  //
  //     **形态说明**: 用户脚本与扩展均已设为 document-start；扩展形态可稳定抢在首帧前
  //     完成文档黑底与媒体遮罩，油猴脚本受管理器注入时机影响可能略晚，详见 LIMITATIONS.md。
  // ==========================================
  const SITE_MEDIA_KEY = 'siteMedia';
  const SITE_MEDIA_MAX = 200;

  const siteMediaStore = {
    data: null,
    pending: 0,
    flushTimer: null,
    load() {
      if (this.data) return this.data;
      let d = null;
      try { d = Store.get(SITE_MEDIA_KEY, null); } catch (e) { d = null; }
      if (!d || typeof d !== 'object' || Array.isArray(d)) d = {};
      this.data = d;
      return d;
    },
    host(h) {
      const d = this.load();
      const k = String(h == null ? '' : h);
      let hd = d[k];
      if (!hd || typeof hd !== 'object' || Array.isArray(hd)) hd = {};
      if (typeof hd.seen !== 'number') hd.seen = 0;
      if (typeof hd.inverted !== 'number') hd.inverted = 0;
      d[k] = hd;
      return hd;
    },
    // 决策落点调用。写入走 1s 去抖 —— 首屏可能连落几十条决策, 逐条落盘没意义。
    record(h, inverted) {
      try {
        const hd = this.host(h);
        hd.seen = (hd.seen || 0) + 1;
        if (inverted) hd.inverted = (hd.inverted || 0) + 1;
        hd.at = Date.now();
        const d = this.load();
        const keys = Object.keys(d);
        if (keys.length > SITE_MEDIA_MAX) {
          keys.sort((a, b) => (d[a].at || 0) - (d[b].at || 0));
          for (const k of keys.slice(0, keys.length - SITE_MEDIA_MAX)) delete d[k];
        }
        if (this.flushTimer) return;
        this.flushTimer = setTimeout(() => {
          this.flushTimer = null;
          this.persist();
        }, 1000);
      } catch (e) { /* ignore */ }
    },
    rate(h) {
      try {
        const hd = this.host(h);
        return hd.seen > 0 ? (hd.inverted / hd.seen) : 0;
      } catch (e) { return 0; }
    },
    stats(h) {
      try {
        const hd = this.host(h);
        return { seen: hd.seen || 0, inverted: hd.inverted || 0, at: hd.at || 0 };
      } catch (e) { return { seen: 0, inverted: 0, at: 0 }; }
    },
    persist() { try { Store.set(SITE_MEDIA_KEY, this.load()); } catch (e) { /* ignore */ } },
  };

  // 本站"已知会反色"门 (纯函数, 单测契约): 四类条件任一即可。**首访站点一律不遮**。
  function maskShouldArm(host, opts) {
    const o = opts || {};
    try {
      if (o.override === 'off') return { armed: false, reason: '本站已被你设为不遮' };
      if (o.override === 'on') return { armed: true, reason: '本站被你强制启用' };
      if (o.hasForceInvert) return { armed: true, reason: '本站内置规则含强制反色选择器' };
      if (o.hasLearnedInvert) return { armed: true, reason: '本站存在学习到的反色规则' };
      const seen = Number(o.seen) || 0;
      const minSeen = Math.max(1, Math.min(50, Number(o.minSeen) || 5));
      const rate = seen > 0 ? (Number(o.inverted) || 0) / seen : 0;
      const th = typeof o.rateThreshold === 'number' ? o.rateThreshold : 0.35;
      const pct = Math.round(rate * 100);
      // 抢先深色 / 零白色占位: 首访也武装, 判定结果或预算兜底后立即放行
      if (seen >= minSeen && rate >= th) {
        return { armed: true, reason: '上次本站反色率 ' + pct + '%（≥' + Math.round(th * 100) + '%）' };
      }
      if (seen > 0) return { armed: true, reason: '上次本站反色率 ' + pct + '% 未达门，但为避免白色占位仍先遮罩' };
      return { armed: true, reason: '本站尚无历史记录，先遮罩避免白色占位' };
    } catch (e) {
      return { armed: false, reason: '门判定失败' };
    }
  }

  // ===== 元素级 pending 遮罩 =====
  //   打标阶段是**同步热路径**: 只写属性, **绝不读布局** (不调 gBCR / gComputedStyle)。
  const pendingMask = {
    armed: false,
    count: 0,
    settled: 0,
    totalMs: 0,
    t0: 0,
    bgTimer: null,
    elTimers: null,
    observer: null,
    // 已打标元素的集合 (有界: 受 maskMaxElements 约束)。
    //   settleAll 走它而不是全文档 querySelector —— 更快, 且不依赖 DOM 查询能力 (可单测)。
    pending: new Set(),
    tag(el) {
      try {
        if (!this.armed || runtime.maskPaused) return false;
        if (!el || typeof el.setAttribute !== 'function' || typeof el.getAttribute !== 'function') return false;
        if (el.getAttribute('data-svi-pending') !== null || el.getAttribute('data-svi-settled') !== null) return false;
        // 用户已表态的元素直接放行 (不打标, 也不留 settled——它本来就不该被藏)
        if (el.getAttribute('data-svi-manual') !== null) return false;
        const max = Math.max(1, Math.min(500, Number(state.maskMaxElements) || 80));
        if (this.count >= max) {
          if (!this._over) {
            this._over = true;
            StatsManager.count('maskBudgetExceeded');
          }
          return false;
        }
        if (!this.t0) this.t0 = Date.now();
        el.setAttribute('data-svi-pending', '');
        this.pending.add(el);
        this.count += 1;
        if (!this.bgTimer) {
          this.bgTimer = setTimeout(() => {
            this.bgTimer = null;
            this.settleAll('budget');
          }, Math.max(200, Math.min(5000, Number(state.maskBudgetMs) || 1200)));
        }
        // 单元素超时兜底 (元素可能既不失败也不落决策 —— 例如被策略门提前跳过)
        try {
          this.elTimers = this.elTimers || new Set();
          const t = setTimeout(() => {
            this.elTimers.delete(t);
            this.settle(el, 'timeout');
          }, Math.max(200, Math.min(5000, Number(state.maskSettleTimeoutMs) || 800)));
          this.elTimers.add(t);
        } catch (e) { /* ignore */ }
        return true;
      } catch (e) { return false; }
    },
    settle(el, reason) {
      try {
        if (!el || typeof el.getAttribute !== 'function') return false;
        if (el.getAttribute('data-svi-pending') === null) return false;
        el.removeAttribute('data-svi-pending');
        el.setAttribute('data-svi-settled', String(reason || '1'));
        this.pending.delete(el);
        this.count = Math.max(0, this.count - 1);
        this.settled += 1;
        if (this.t0) { this.totalMs += Date.now() - this.t0; this.t0 = 0; }
        return true;
      } catch (e) { return false; }
    },
    settleAll(reason) {
      try {
        if (this.bgTimer) { clearTimeout(this.bgTimer); this.bgTimer = null; }
        if (this.elTimers) {
          for (const t of this.elTimers) clearTimeout(t);
          this.elTimers.clear();
        }
        let n = 0;
        for (const el of Array.from(this.pending)) {
          if (this.settle(el, reason)) n += 1;
        }
        // 兜底: 集合可能漏掉(极端情况下的跨壳元素), 再按属性扫一遍
        try {
          document.querySelectorAll('[data-svi-pending]').forEach((el) => { if (this.settle(el, reason)) n += 1; });
        } catch (e) { /* ignore */ }
        this.pending.clear();
        this.count = 0;
        this.t0 = 0;
        if (reason === 'budget') StatsManager.count('maskBudgetExceeded');
        return n;
      } catch (e) { return 0; }
    },
    avgMs() {
      return this.settled > 0 ? Math.round(this.totalMs / this.settled) : 0;
    },
    // 逃生: Esc / 胶囊按钮 —— 摘除全部并**本会话暂停**
    escape() {
      const n = this.settleAll('escape');
      runtime.maskPaused = true;
      try { if (this.observer) this.observer.disconnect(); } catch (e) { /* ignore */ }
      showToast('已显示全部内容 · 本会话不再遮罩');
      return n;
    },
  };

  // ===== v5.3 形状签名与跨站先验 (design D-4) =====
  //   形状 = 与 host 解耦的元素"长相": tag + 排序后前 3 个 class 词元 + 尺寸桶 + 上下文词元。
  //   目的: 让"某个 host 上学到的结论"对新 host 上的同形元素形成**最弱先验** (冷启动加速)。
  //   刻意不用 getBoundingClientRect (只读 clientWidth/Height, 不触发强制布局)。
  const SHAPE_KEY = 'shapes';
  const SHAPE_MAX = 500;
  const SHAPE_MAX_HOSTS = 20;

  function shapeSizeBucket(el) {
    try {
      const w = (el && (el.clientWidth || 0)) || 0;
      const h = (el && (el.clientHeight || 0)) || 0;
      const max = Math.max(w, h);
      if (!max) return '0';
      if (max < 32) return 'xs';
      if (max < 96) return 's';
      if (max < 240) return 'm';
      if (max < 640) return 'l';
      return 'xl';
    } catch (e) { return '0'; }
  }

  function shapeCtxToken(el) {
    try {
      if (closestContextHit(el, CONTENT_CONTEXT_SELECTOR)) return 'content';
      if (closestContextHit(el, CHROME_CONTEXT_SELECTOR)) return 'chrome';
    } catch (e) { /* ignore */ }
    return 'unknown';
  }

  // 稳定签名: 同元素多次调用必须得到同一字符串 (class 先排序, 取前 3)
  function shapeSignature(el) {
    try {
      if (!el) return '';
      const tag = String(el.tagName || '').toLowerCase();
      if (!tag) return '';
      let cls = [];
      if (el.className && typeof el.className === 'object' && el.className.baseVal !== undefined) {
        cls = String(el.className.baseVal || '').trim().split(/\s+/).filter(Boolean);
      } else if (typeof el.className === 'string') {
        cls = el.className.trim().split(/\s+/).filter(Boolean);
      }
      cls = cls.slice().sort().slice(0, 3);
      return tag + '|' + cls.join('.') + '|' + shapeSizeBucket(el) + '|' + shapeCtxToken(el);
    } catch (e) { return ''; }
  }

  const shapeStore = {
    data: null,
    load() {
      if (this.data) return this.data;
      let d = null;
      try { d = Store.get(SHAPE_KEY, null); } catch (e) { d = null; }
      if (!d || typeof d !== 'object' || Array.isArray(d)) d = {};
      this.data = d;
      return d;
    },
    get(sig) { try { return this.load()[sig] || null; } catch (e) { return null; } },
    // action: 'invert' | 'keep'。host 只做去重计数 (先验门要求"不同 host 数")
    bump(sig, action, host) {
      if (!sig) return null;
      try {
        const d = this.load();
        let rec = d[sig];
        if (!rec || typeof rec !== 'object' || Array.isArray(rec)) rec = { invert: 0, keep: 0, hosts: {} };
        if (!rec.hosts || typeof rec.hosts !== 'object' || Array.isArray(rec.hosts)) rec.hosts = {};
        if (action === 'invert') rec.invert = (rec.invert || 0) + 1;
        else if (action === 'keep') rec.keep = (rec.keep || 0) + 1;
        if (host) rec.hosts[String(host)] = Date.now();
        rec.at = Date.now();
        d[sig] = rec;
        // 有界: 条目 LRU 500, 每条 host 表上限 20 (防无界增长)
        const keys = Object.keys(d);
        if (keys.length > SHAPE_MAX) {
          keys.sort((a, b) => (d[a].at || 0) - (d[b].at || 0));
          for (const k of keys.slice(0, keys.length - SHAPE_MAX)) delete d[k];
        }
        const hk = Object.keys(rec.hosts);
        if (hk.length > SHAPE_MAX_HOSTS) {
          hk.sort((a, b) => (rec.hosts[a] || 0) - (rec.hosts[b] || 0));
          for (const k of hk.slice(0, hk.length - SHAPE_MAX_HOSTS)) delete rec.hosts[k];
        }
        this.persist();
        return rec;
      } catch (e) { return null; }
    },
    list() {
      const d = this.load();
      return Object.keys(d).map((sig) => {
        const r = d[sig] || {};
        return {
          sig: sig,
          invert: r.invert || 0,
          keep: r.keep || 0,
          hostCount: Object.keys(r.hosts || {}).length,
        };
      });
    },
    remove(sig) {
      const d = this.load();
      if (d[sig]) { delete d[sig]; this.persist(); return true; }
      return false;
    },
    persist() { try { Store.set(SHAPE_KEY, this.load()); } catch (e) { /* ignore */ } },
  };

  // ===== v5.3 阈值自校准建议 (design D-3: **只自动收紧**, 放松需手动) =====
  const calibrate = {
    // 返回 { direction: 'tighten'|'loosen'|null, step, samples, rate, reason }
    suggest(host) {
      try {
        const st = corrections.stats(host);
        const total = (st.falseInvert || 0) + (st.falseKeep || 0);
        const min = Math.max(1, Math.min(50, Number(state.calibrateMinSamples) || 5));
        if (total < min) return { direction: null, step: 0, samples: total, rate: 0, reason: '样本不足' };
        const rate = (st.falseInvert || 0) / total;
        const th = typeof state.falseInvertRate === 'number' ? state.falseInvertRate : 0.3;
        if (rate > th) {
          return { direction: 'tighten', step: 3, samples: total, rate: rate, reason: '误反占比 ' + Math.round(rate * 100) + '% > ' + Math.round(th * 100) + '%' };
        }
        if (rate < (1 - th) && st.falseKeep >= min) {
          return { direction: 'loosen', step: 3, samples: total, rate: rate, reason: '误保占比 ' + Math.round((1 - rate) * 100) + '% > ' + Math.round(th * 100) + '%' };
        }
        return { direction: null, step: 0, samples: total, rate: rate, reason: '无需调整' };
      } catch (e) {
        return { direction: null, step: 0, samples: 0, rate: 0, reason: '计算失败' };
      }
    },
    // 应用一次校准: 写站点覆盖的阈值字段。
    //
    // **必须区分两条路径的阈值** —— 图片浅色判定用的是 imgLumCutoff / imgAreaThreshold / imgTolerance,
    // 而 whiteThreshold / lumThreshold 是**视频**的。误反计数不区分来源, 所以两侧一起收紧。
    apply(host, direction) {
      try {
        if (direction !== 'tighten' && direction !== 'loosen') return false;
        const sign = direction === 'tighten' ? 1 : -1;
        const ov = (state.siteOverrides = state.siteOverrides || {});
        const cur = (ov[host] && typeof ov[host] === 'object') ? ov[host] : {};
        const step = (v, def, lo, hi) => {
          const base = typeof v === 'number' ? v : def;
          return Math.round(Math.max(lo, Math.min(hi, base + sign * 3)) * 10) / 10;
        };
        // 图片侧: 抬高明度线 + 抬高面积门 = 更少图片被判"浅色" (收紧)
        cur.imgLumCutoff = step(cur.imgLumCutoff, Number(state.imgLumCutoff) || 180, 150, 215);
        cur.imgAreaThreshold = step(cur.imgAreaThreshold, Number(state.imgAreaThreshold) || 48, 30, 75);
        // 视频侧
        cur.whiteThreshold = step(cur.whiteThreshold, Number(state.whiteThreshold) || 60, 45, 80);
        cur.lumThreshold = step(cur.lumThreshold, Number(state.lumThreshold) || 210, 190, 230);
        cur.calibratedAt = Date.now();
        ov[host] = cur;
        savePrefs();
        // 触发后重置样本窗 (防震荡): 清掉本 host 的误反/误保计数, 保留 perSrc/perStem 供哨兵用
        try {
          const hd = corrections.host(host);
          hd.falseInvert = 0;
          hd.falseKeep = 0;
          corrections.persist();
        } catch (e2) { /* ignore */ }
        try { invalidateProfileCache(); } catch (e2) { /* ignore */ }
        try {
          const eng = window.__svi && window.__svi.engines ? window.__svi.engines.image : null;
          if (eng && typeof eng.clearCacheAndRescan === 'function') eng.clearCacheAndRescan();
        } catch (e2) { /* ignore */ }
        return true;
      } catch (e) {
        return false;
      }
    },
    // 恢复默认 (清掉站点级阈值覆盖)
    reset(host) {
      try {
        const ov = state.siteOverrides || {};
        const cur = ov[host];
        if (!cur || typeof cur !== 'object') return false;
        delete cur.imgLumCutoff;
        delete cur.imgAreaThreshold;
        delete cur.whiteThreshold;
        delete cur.lumThreshold;
        delete cur.calibratedAt;
        if (!Object.keys(cur).length) delete ov[host];
        savePrefs();
        try { invalidateProfileCache(); } catch (e2) { /* ignore */ }
        try {
          const eng = window.__svi && window.__svi.engines ? window.__svi.engines.image : null;
          if (eng && typeof eng.clearCacheAndRescan === 'function') eng.clearCacheAndRescan();
        } catch (e2) { /* ignore */ }
        return true;
      } catch (e) { return false; }
    },
    // 本 host 是否已被校准过 (面板展示)
    calibrated(host) {
      try {
        const cur = (state.siteOverrides || {})[host];
        return !!(cur && typeof cur.calibratedAt === 'number');
      } catch (e) { return false; }
    },
  };

  // 记一条"本页已处理" (同时供撤销栈与列表使用)
  function recordProcessed(el, actionId, reason, src) {
    try {
      processedLog.prune();
      let stem = '';
      try { stem = selectorStem(el); } catch (e) { stem = ''; }
      processedLog.push({
        el: el,
        actionId: actionId,
        reason: reason || '',
        at: Date.now(),
        stem: stem,
        src: src || '',
      });
    } catch (e) { /* ignore */ }
  }

  function showToast(msg) {
    let toast = null;
    try { toast = document.getElementById('svi-toast'); } catch (e) { return; }
    if (!toast) {
      try {
        toast = document.createElement('div');
        toast.id = 'svi-toast';
        toast.style.cssText = `
          position: fixed;
          bottom: 30px;
          left: 50%;
          transform: translateX(-50%);
          background: rgba(var(--svi-bg-rgb), 0.92);
          color: var(--svi-fg);
          padding: 6px 14px;
          border-radius: 20px;
          font-size: 12px;
          font-weight: 500;
          border: 1px solid var(--svi-outline);
          box-shadow: 0 4px 16px rgba(var(--svi-black-rgb), 0.5);
          z-index: 2147483647;
          pointer-events: none;
          transition: opacity 0.2s ease;
          opacity: 0;
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        `;
        (document.body || document.documentElement).appendChild(toast);
      } catch (e) {
        return;
      }
    }
    toast.textContent = msg;
    toast.style.opacity = '1';
    clearTimeout(toast._timer);
    toast._timer = setTimeout(() => {
      toast.style.opacity = '0';
    }, 1600);
  }

  function extractCssUrls(bgValue) {
    const out = [];
    if (!bgValue || typeof bgValue !== 'string') return out;
    const re = /url\((['"]?)([^'")]+)\1\)/g;
    let m;
    while ((m = re.exec(bgValue)) !== null) {
      out.push(m[2].trim());
      if (out.length >= 5) break;
    }
    return out;
  }

  function loadImageEl(url, timeoutMs) {
    const timeout = timeoutMs || 8000;
    return new Promise((resolve, reject) => {
      const im = new Image();
      let settled = false;
      const to = setTimeout(() => {
        if (!settled) {
          settled = true;
          reject(new Error('image load timeout'));
        }
      }, timeout);
      im.onload = () => {
        if (!settled) {
          settled = true;
          clearTimeout(to);
          resolve(im);
        }
      };
      im.onerror = () => {
        if (!settled) {
          settled = true;
          clearTimeout(to);
          reject(new Error('image load error'));
        }
      };
      im.src = url;
    });
  }

  // JSON 文件落盘 (统一下载通道): 全量备份 / 统计导出 / 规则文件共用
  function downloadJsonFile(filename, obj) {
    try {
      const data = JSON.stringify(obj, null, 2);
      const blob = new Blob([data], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      (document.body || document.documentElement).appendChild(a);
      a.click();
      setTimeout(() => {
        URL.revokeObjectURL(url);
        a.remove();
      }, 500);
      return true;
    } catch (e) {
      return false;
    }
  }

  // JSON 文件选取 (统一上传通道): 读入文本解析后回调; 解析/读取失败走 onFail
  function pickJsonFile(onParsed, onFail) {
    try {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = 'application/json,.json';
      input.addEventListener('change', () => {
        const file = input.files && input.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
          try {
            onParsed(JSON.parse(String(reader.result)));
          } catch (e) {
            if (typeof onFail === 'function') onFail(e);
          }
        };
        reader.onerror = () => {
          if (typeof onFail === 'function') onFail(reader.error || new Error('file read failed'));
        };
        reader.readAsText(file);
      });
      input.click();
      return true;
    } catch (e) {
      if (typeof onFail === 'function') onFail(e);
      return false;
    }
  }

  // ==========================================
  // 5. 内置站点规则库与站点档案解析 (BUILTIN_RULES & SiteProfile)
  //    v3.0: 内置规则降级为"种子/兜底"层 —— 学习规则 (RuleLearner) 优先于它
  // ==========================================
  const BUILTIN_RULES = [
    {
      pattern: 'bilibili.com',
      name: '哔哩哔哩',
      protect: ['.bpx-player-control-wrap', '.bili-danmaku', '.squirtle-video-page', '.bilibili-player-video-danmaku'],
      forceInvert: [],
      bgImageSelectors: ['.b-img__inner', '.reply-image .b-img', '[class*="image-box"] img', '.bili-comment-image'],
      disableVideoAuto: false,
      bgReplace: false,
    },
    {
      pattern: 'live.bilibili.com',
      name: '哔哩哔哩直播',
      protect: ['.bilibili-live-player-video-danmaku', '.bpx-player-control-wrap'],
      forceInvert: [],
      bgImageSelectors: [],
      disableVideoAuto: true,
      bgReplace: false,
    },
    {
      pattern: 'github.com',
      name: 'GitHub',
      protect: ['.Avatar', '.avatar', 'img[src*="identicons"]'],
      forceInvert: ['.markdown-body img', 'img[src*="camo.githubusercontent.com"]'],
      bgImageSelectors: [],
      disableVideoAuto: false,
      bgReplace: false,
    },
    {
      pattern: 'docs.google.com',
      name: 'Google Docs',
      protect: ['.kix-appview-editor', '.kix-page', '.kix-canvas-tile-content', '.kix-toolbar', '.docs-titlebar'],
      forceInvert: [],
      bgImageSelectors: [],
      disableVideoAuto: true,
      bgReplace: false,
      noPageDark: true,
    },
    {
      pattern: '163.com',
      name: '网易 163 (邮箱/门户/博客)',
      protect: [],
      forceInvert: ['.mail-body img', 'img[src*="coremail"]'],
      bgImageSelectors: ['[class*="bg-img"]', '.mail-bg'],
      disableVideoAuto: false,
      bgReplace: true,
    },
    {
      pattern: 'zhihu.com',
      name: '知乎',
      protect: ['.Avatar', '.avatar'],
      forceInvert: ['.RichContent-inner img'],
      bgImageSelectors: [],
      disableVideoAuto: false,
      bgReplace: false,
    },
    {
      pattern: 'weibo.com',
      name: '微博',
      protect: ['.avatar'],
      forceInvert: [],
      bgImageSelectors: [],
      disableVideoAuto: false,
      bgReplace: false,
    },
    {
      pattern: 'youtube.com',
      name: 'YouTube',
      protect: ['.ytp-chrome-bottom', '.ytp-chrome-controls', '.ytp-cued-thumbnail-overlay'],
      forceInvert: [],
      bgImageSelectors: [],
      disableVideoAuto: true,
      bgReplace: false,
    },
    {
      pattern: 'douyin.com',
      name: '抖音',
      protect: ['.xg-controls', '.xgplayer'],
      forceInvert: [],
      bgImageSelectors: [],
      disableVideoAuto: true,
      bgReplace: false,
    },
    {
      pattern: 'iqiyi.com',
      name: '爱奇艺',
      protect: ['.iqp-player-interface'],
      forceInvert: [],
      bgImageSelectors: [],
      disableVideoAuto: true,
      bgReplace: false,
    },
    {
      pattern: 'youku.com',
      name: '优酷',
      protect: ['.kui-control-bar'],
      forceInvert: [],
      bgImageSelectors: [],
      disableVideoAuto: true,
      bgReplace: false,
    },
    {
      pattern: 'v.qq.com',
      name: '腾讯视频',
      protect: ['.txp_player_controls', '.txp-popup'],
      forceInvert: [],
      bgImageSelectors: [],
      disableVideoAuto: true,
      bgReplace: false,
    },
    {
      pattern: 'twitter.com',
      name: 'Twitter/X',
      protect: [],
      forceInvert: [],
      bgImageSelectors: [],
      disableVideoAuto: false,
      bgReplace: false,
    },
    {
      pattern: 'x.com',
      name: 'Twitter/X',
      protect: [],
      forceInvert: [],
      bgImageSelectors: [],
      disableVideoAuto: false,
      bgReplace: false,
    },
    {
      pattern: 'qq.com',
      name: '腾讯 (QQ/邮箱/门户)',
      protect: ['.avatar'],
      forceInvert: [],
      bgImageSelectors: [],
      disableVideoAuto: false,
      bgReplace: false,
    },
    {
      pattern: 'taobao.com',
      name: '淘宝',
      protect: ['[class*="avatar"]'],
      forceInvert: [],
      bgImageSelectors: [],
      disableVideoAuto: false,
      bgReplace: false,
    },
    {
      pattern: 'jd.com',
      name: '京东',
      protect: ['#ttbar-login', '.avatar'],
      forceInvert: [],
      bgImageSelectors: [],
      disableVideoAuto: false,
      bgReplace: false,
    },
    {
      pattern: 'stackoverflow.com',
      name: 'Stack Overflow',
      protect: ['.s-avatar'],
      forceInvert: ['.s-prose img'],
      bgImageSelectors: [],
      disableVideoAuto: false,
      bgReplace: false,
    },
    {
      pattern: 'juejin.cn',
      name: '掘金',
      protect: ['.avatar'],
      forceInvert: ['.markdown-body img'],
      bgImageSelectors: [],
      disableVideoAuto: false,
      bgReplace: false,
    },
    {
      pattern: 'csdn.net',
      name: 'CSDN',
      protect: ['.avatar', '.profile-img'],
      forceInvert: ['#content_views img', '.markdown_views img'],
      bgImageSelectors: [],
      disableVideoAuto: false,
      bgReplace: false,
    },
  ];

  function findBuiltinRule(host) {
    for (const rule of BUILTIN_RULES) {
      if (hostMatchesPattern(host, rule.pattern)) return rule;
    }
    return null;
  }

  function findUserOverride(host) {
    const patterns = Object.keys(state.siteOverrides || {});
    patterns.sort((a, b) => b.length - a.length); // 最长匹配优先
    for (const p of patterns) {
      if (hostMatchesPattern(host, p)) {
        return { pattern: p, override: state.siteOverrides[p] };
      }
    }
    return null;
  }

  // 站点档案解析 (纯函数, 可单测): effective = merge(全局默认, 内置规则, 用户本站覆盖)
  function resolveSiteProfile(host) {
    const rule = state.rulesEnabled === false ? null : findBuiltinRule(host);
    const overrideEntry = findUserOverride(host);
    const override = overrideEntry ? overrideEntry.override : null;

    const profile = {
      host,
      ruleName: rule ? rule.name : null,
      builtin: rule,
      overridePattern: overrideEntry ? overrideEntry.pattern : null,
      override,
      enabled: true,
      videoInvert: true,
      imageInvert: true,
      bgReplace: !!state.bgReplace,
      imgFxMode: state.imgFxMode || 'full',
      disableVideoAuto: rule ? !!rule.disableVideoAuto : false,
      protect: rule ? (rule.protect || []).slice() : [],
      forceInvert: rule ? (rule.forceInvert || []).slice() : [],
      bgImageSelectors: rule ? (rule.bgImageSelectors || []).slice() : [],
      excludeSelectors: [],
      shieldColors: (state.shieldColors || []).slice(),
      elementRules: [],   // v3.3: 命中本机的用户元素级规则 (数组顺序即优先级)
    };

    // v3.3: 用户元素级规则 ('*' 为全站, 其余与黑/白名单同语义匹配)
    const erAll = Array.isArray(state.elementRules) ? state.elementRules : [];
    for (const er of erAll) {
      if (er && (er.pattern === '*' || hostMatchesPattern(host, er.pattern))) profile.elementRules.push(er);
    }

    if (rule && rule.bgReplace) profile.bgReplace = true;
    // 特定站点 (如 Google Docs) 由页面自身或专用暗色插件负责编辑器画布, 本插件不做页级改色避免双重处理
    if (rule && rule.noPageDark === true) profile.bgReplace = false;
    if (rule && Array.isArray(rule.excludeSelectors)) profile.excludeSelectors.push(...rule.excludeSelectors);

    // 站点管理模式 (黑名单/白名单) —— 粗粒度门控, 先于本站覆盖应用:
    // 只负责"禁用", 是否重新启用/禁用由更具体的本站覆盖 (显式 enabled) 决定
    if (state.siteMode === 'blacklist') {
      const bl = state.siteBlacklist || [];
      if (bl.some((p) => hostMatchesPattern(host, p))) profile.enabled = false;
    } else if (state.siteMode === 'whitelist') {
      const wl = state.siteWhitelist || [];
      if (!wl.some((p) => hostMatchesPattern(host, p))) profile.enabled = false;
    }

    if (override && typeof override === 'object') {
      if (override.enabled !== undefined) profile.enabled = !!override.enabled;
      if (override.videoInvert !== undefined) profile.videoInvert = !!override.videoInvert;
      if (override.imageInvert !== undefined) profile.imageInvert = !!override.imageInvert;
      if (override.bgReplace !== undefined) profile.bgReplace = !!override.bgReplace;
      if (override.imgFxMode !== undefined && override.imgFxMode !== null) profile.imgFxMode = override.imgFxMode;
      if (Array.isArray(override.excludeSelectors)) profile.excludeSelectors.push(...override.excludeSelectors);
      if (Array.isArray(override.shieldColors)) profile.shieldColors.push(...override.shieldColors);
      // v5.3: 站点级阈值覆盖 (阈值自校准写入这里) —— 只接受有限范围内的数值, 其余忽略
      const numOrNull = (v, lo, hi) => (typeof v === 'number' && isFinite(v) && v >= lo && v <= hi) ? v : null;
      const t1 = numOrNull(override.imgLumCutoff, 120, 240);
      if (t1 !== null) profile.imgLumCutoff = t1;
      const t2 = numOrNull(override.imgAreaThreshold, 20, 90);
      if (t2 !== null) profile.imgAreaThreshold = t2;
      const t3 = numOrNull(override.imgTolerance, 10, 80);
      if (t3 !== null) profile.imgTolerance = t3;
      const t4 = numOrNull(override.whiteThreshold, 35, 90);
      if (t4 !== null) profile.whiteThreshold = t4;
      const t5 = numOrNull(override.lumThreshold, 180, 240);
      if (t5 !== null) profile.lumThreshold = t5;
    }

    return profile;
  }

  // 每主机 + 偏好版本号缓存
  const profileCache = new Map();

  function getSiteProfile() {
    const host = profileKey();
    const cached = profileCache.get(host);
    if (cached && cached.rev === prefsRevision) return cached.profile;
    const profile = resolveSiteProfile(host);
    profileCache.set(host, { rev: prefsRevision, profile });
    return profile;
  }

  // ==========================================
  // 5.5 样式挂载唯一入口与「根就绪」重放 (v6.6)
  //
  // 背景 (实测确凿的静默失效): document_start 注入时 (扩展 content script / 部分宿主的
  // document-start 注入), 脚本可能在 <html> 尚未创建时运行 —— 此刻
  // `document.head` 与 `document.documentElement` **都是 null**。
  // 历史写法 `const r = document.head || document.documentElement; if (r) r.appendChild(el)`
  // 会把整张样式表**静默丢掉**: 无异常、无日志、无痕迹 —— 表现为
  // 「data-svi-inverted 属性照写, 但 html.svi-img-invert-on img[..] 规则不存在 → 滤镜不生效」,
  // 用户看到的就是「图片没有反色」。
  // 同族坑在本仓已出现过一次: v4.6.1 的 `observe(null)` 被吞掉后静默失效
  // (见下方 setupPendingMask 的注释), 故此次收口为三条硬约束:
  //   1) **所有**样式节点一律经 mountStyleNode() 挂载, 禁止再写裸挂载;
  //   2) **所有**「必须写根节点」的启动动作一律经 whenRootReady() 登记, 根出现后按原顺序重放;
  //   3) 根迟迟未出现 → 明确告警, 不再静默。
  //
  // 行为契约 (有根时与修复前逐字节等价):
  //   - sviStyleRoot(): 有 head 用 head, 否则用 documentElement, 都没有则 null。
  //   - mountStyleNode(el): 有根即刻挂载并返回; 无根则排队, 待根出现的第一时刻补挂。
  //     带 id 的节点做**幂等复用** (已在场 / 已排队 → 返回既有节点), 避免引擎重复 ensure 造出同 id 双节点。
  //   - whenRootReady(fn): 有根即刻执行; 无根则登记, 根出现后按登记顺序重放一次。永不抛错、永不阻塞。
  // ==========================================
  const pendingStyleNodes = [];   // 待补挂的样式节点 (登记顺序 = 挂载顺序)
  const rootReadyWaiters = [];    // 待重放的根状态动作 (登记顺序 = 执行顺序)
  let rootWatcherArmed = false;
  let rootFlushDone = false;      // 一次性: 根就绪的补挂 + 重放只做一次
  let rootWatchObserver = null;
  let rootWatchTimer = null;
  let rootWatchTries = 0;
  let rootWatchEvents = [];
  let rootUnreadyWarned = false;
  const ROOT_WATCH_MAX_TRIES = 8; // 有界兜底: 约 0+50+100+…+350 ≈ 1.4s, 之后只告警不再轮询

  function sviStyleRoot() {
    return document.head || document.documentElement || null;
  }

  function attachStyleNode(el) {
    const root = sviStyleRoot();
    if (!root) return false;
    try {
      root.appendChild(el);
    } catch (e) {
      return false;
    }
    return true;
  }

  function mountStyleNode(el) {
    if (!el) return el;
    const id = el.id || '';
    if (id) {
      // 幂等复用: 同 id 节点已在场 → 直接用既有的 (引擎可能重复 ensure)
      const live = document.getElementById(id);
      if (live && live.isConnected) return live;
      for (let i = 0; i < pendingStyleNodes.length; i++) {
        if (pendingStyleNodes[i].id === id) return pendingStyleNodes[i];
      }
    }
    if (attachStyleNode(el)) return el;
    pendingStyleNodes.push(el);
    armRootWatcher();
    return el;
  }

  function whenRootReady(fn) {
    if (typeof fn !== 'function') return;
    if (document.documentElement) {
      flushRootReady(); // 顺手把排队中的样式节点补挂掉 (此时根已在)
      try { fn(); } catch (e) { /* 单个启动动作失败不影响其余 */ }
      return;
    }
    rootReadyWaiters.push(fn);
    armRootWatcher();
  }

  // 根就绪: 先补挂样式节点, 再按登记顺序重放根状态动作。返回是否已完成。
  function flushRootReady() {
    if (rootFlushDone) return true;
    if (!document.documentElement) return false;
    rootFlushDone = true;
    disarmRootWatcher();
    const nodes = pendingStyleNodes.splice(0, pendingStyleNodes.length);
    for (let i = 0; i < nodes.length; i++) {
      if (!attachStyleNode(nodes[i])) {
        console.warn('[SmartInvert] 样式节点挂载失败 (根已就绪但 appendChild 未成功): #' + (nodes[i].id || '(无 id)'));
      }
    }
    const waiters = rootReadyWaiters.splice(0, rootReadyWaiters.length);
    for (let i = 0; i < waiters.length; i++) {
      try { waiters[i](); } catch (e) { /* 单个启动动作失败不影响其余 */ }
    }
    return true;
  }

  // 三条通道并行探测「根出现」: 事件式优先, 有界轮询只作兜底
  function armRootWatcher() {
    if (rootWatcherArmed || rootFlushDone) return;
    rootWatcherArmed = true;
    // 通道 1: <html> 被插入 document 的那一刻 (childList 直属于 document, 无需 subtree)
    try {
      rootWatchObserver = new MutationObserver(() => { flushRootReady(); });
      rootWatchObserver.observe(document, { childList: true });
    } catch (e) {
      rootWatchObserver = null;
    }
    // 通道 2: 解析阶段切换 —— 兜住 observer 缺席/不触发的主机
    try {
      const onReady = () => { flushRootReady(); };
      document.addEventListener('readystatechange', onReady);
      document.addEventListener('DOMContentLoaded', onReady);
      rootWatchEvents = [['readystatechange', onReady], ['DOMContentLoaded', onReady]];
    } catch (e) { /* ignore */ }
    // 通道 3: 有界轮询兜底 (间隔递增); 用尽仍无根 → 告警一次, 不再静默
    const tick = () => {
      rootWatchTimer = null;
      if (rootFlushDone) return;
      if (flushRootReady()) return;
      rootWatchTries++;
      if (rootWatchTries >= ROOT_WATCH_MAX_TRIES) {
        if (!rootUnreadyWarned) {
          rootUnreadyWarned = true;
          console.warn(
            '[SmartInvert] 根节点迟迟未就绪: ' + pendingStyleNodes.length + ' 个样式节点, ' +
            rootReadyWaiters.length + ' 个启动动作未落地 (样式不生效的原因通常是这一条)'
          );
        }
        return;
      }
      rootWatchTimer = setTimeout(tick, 50 * rootWatchTries);
    };
    try { rootWatchTimer = setTimeout(tick, 0); } catch (e) { /* ignore */ }
  }

  function disarmRootWatcher() {
    rootWatcherArmed = false;
    try { if (rootWatchObserver) rootWatchObserver.disconnect(); } catch (e) { /* ignore */ }
    rootWatchObserver = null;
    if (rootWatchTimer) {
      try { clearTimeout(rootWatchTimer); } catch (e) { /* ignore */ }
      rootWatchTimer = null;
    }
    for (let i = 0; i < rootWatchEvents.length; i++) {
      try { document.removeEventListener(rootWatchEvents[i][0], rootWatchEvents[i][1]); } catch (e) { /* ignore */ }
    }
    rootWatchEvents = [];
  }

  // ==========================================
  // 6. 样式注入 (极简胶囊、控制卡片、高级设置弹窗)
  // ==========================================
  function injectStyles() {
    const css = `
      :root {
        --svi-img-filter: invert(1) hue-rotate(180deg) brightness(0.92) contrast(0.90);
        --svi-img-transition: none;
        --svi-video-tune: none;

        /* v6.4-TOKENS-START */
        /* ==========================================
           v6.4 设计 token —— **全仓唯一真源**（用户 2026-09-26 裁决: 深青调）
           三处消费点: 用户脚本内嵌面板 / 扩展 popup / 扩展 options 页。
           后两者由 scripts/build-extension.js 在构建时把本块**逐字注入** HTML 产物,
           三处一致性由 test.js 的逐字节校验把关 —— 受"单文件真源"约束, 这是唯一可行的同源机制。
           取色来源: PRD v6-4 R7 的深青主题实读表 (逐值照搬, 未自行调色)。
           禁止在别处再定义颜色字面量: 面板 CSS 里出现任何 #hex / rgba(...) 都视为契约漂移
           (test.js 有断言把关)。
           ========================================== */
        /* —— DR 颜色角色 (逐值照搬) —— */
        --svi-bg: #141e24;              /* 底色 */
        --svi-fg: #53a1b3;              /* 前景 / 主强调 */
        --svi-ctl-bg: #141e24;          /* 控件底 */
        --svi-ctl-hover: #193945;       /* 控件悬停 */
        --svi-ctl-active: #316e7d;      /* 控件激活 */
        --svi-input-fg: #53a1b3;        /* 输入前景 */
        --svi-input-active: #ffffff;    /* 输入激活前景 */
        --svi-input-ph: #316e7d;        /* 输入占位 */
        /* 注意：本表唯一一处**故意偏离** 基准深青主题 的颜色（其余颜色逐值照搬）：
           DR 的 @color-border 取值为 #316e7d，对面板底 #141e24 仅 2.947:1，低于 WCAG 1.4.11 的 3:1 下限，
           故照搬不足以达标（验收 AC3）。#35798a 是同色系里偏离 DR 最小的达标值：
           对面板底 #141e24 = 3.428:1、对 popup 底 #0f161b = 3.696:1 —— 单一描边色即可覆盖三处界面。
           该比值由 test-browser.js 的「按钮边界对比度」场景读**浏览器计算样式**复算把关。 */
        --svi-border: #35798a;          /* 描边（达标值；唯一偏离 DR 的颜色，理由见上） */
        --svi-title: #e96c4c;           /* 标题 / 警告 */
        --svi-error: #db4245;           /* 错误 */
        --svi-success: #317c4e;         /* 成功 */
        /* —— 深色底上的可读性派生量 (DR 只用其角色色, 本项目的文字对比需求略高) —— */
        --svi-bg-deep: #0f161b;         /* 更深一层底 (模态 / 卡片下半) */
        --svi-text-strong: #e8f4f6;     /* 高对比正文与标题 */
        --svi-text-dim: #6f9aa6;        /* 次要文字（由 fg 降饱和派生） */
        --svi-success-bright: #5fbf8a;  /* 深底上可读的成功色 */
        --svi-error-bright: #e8756f;    /* 深底上可读的错误色 */
        --svi-scrim: rgba(10, 15, 18, 0.72);   /* 模态蒙层 */
        --svi-outline: rgba(var(--svi-fg-rgb), 0.35); /* 焦点 / 悬停描边 */
        /* —— 供 rgba() 消费的三元组 (与上面的角色同源) —— */
        --svi-bg-rgb: 20, 30, 36;
        --svi-fg-rgb: 83, 161, 179;
        --svi-success-rgb: 49, 124, 78;
        --svi-error-rgb: 219, 66, 69;
        --svi-warn-rgb: 233, 108, 76;
        --svi-dim-rgb: 111, 154, 166;
        --svi-white-rgb: 255, 255, 255;
        --svi-black-rgb: 0, 0, 0;
        /* —— 度量 token (字号 / 行高 / 描边 / 圆角 / 缩进 / 过渡) —— */
        --svi-fs-sm: .625rem;
        --svi-fs: .75rem;
        --svi-fs-lg: .875rem;
        --svi-lh-sm: .875rem;
        --svi-lh: 1rem;
        --svi-border-w: .125rem;
        --svi-border-w-inner: .0625rem; /* 内部分隔线（对齐 DR @size-border-inner，1px） */
        --svi-ctl-h: 1.5rem;
        /* —— 直角化（对齐 DR：DR 全 UI 无全局 radius 变量，仅 50% 圆形语义）——
           Step A：三个 radius token 值全部置 0（**保留 token 名**，避免调用点改动）。 */
        --svi-r-sm: 0;
        --svi-r: 0;
        --svi-r-lg: 0;
        --svi-gap-sm: .5rem;
        --svi-gap: .75rem;
        --svi-tr-fast: 125ms;
        --svi-tr-slow: 250ms;
        /* v6.4-TOKENS-END */
      }
      /* v3.2: 独立视频画面调节 (非反色视频经样式表生效; 反色活动视频由内联滤镜组合链覆盖) */
      html.svi-video-tune video {
        filter: var(--svi-video-tune, none) !important;
        transition: filter 0.2s ease;
      }
      /* v6.4 R2d: 面板根声明深色配色方案 —— 原生控件 (复选框 / 滑块 / 下拉 / 数字框) 才会按深色渲染。
         此前只有扩展页声明了它 (options / popup 的 :root), 面板漏了, 于是**未选中的复选框在深色底上
         渲染成一块白方块**(看起来像已选中)。刻意声明在**面板自己的根容器**上而不是 :root —— 后者
         会连站点自身的表单控件一起改观感, 违反"不改站点"的纪律。 */
      .svi-capsule-root,
      .svi-modal-mask,
      .svi-modal-window,
      #svi-toast,
      #svi-action-toast {
        color-scheme: dark;
      }
      .svi-capsule-root {
        position: fixed;
        z-index: 2147483647;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif;
        user-select: none;
        box-sizing: border-box;
      }
      .svi-capsule-root * {
        box-sizing: border-box;
      }
      /* 贴边微型触发小圆点/药丸 */
      .svi-trigger-pill {
        width: 14px;
        height: 38px;
        border-radius: 8px 0 0 8px;
        background: rgba(var(--svi-bg-rgb), 0.75);
        backdrop-filter: blur(8px);
        -webkit-backdrop-filter: blur(8px);
        border: 1px solid rgba(var(--svi-white-rgb), 0.15);
        border-right: none;
        cursor: pointer;
        display: flex;
        align-items: center;
        justify-content: center;
        transition: width 0.15s ease, background 0.15s ease, opacity 0.15s ease;
        box-shadow: 0 4px 14px rgba(var(--svi-black-rgb), 0.25);
        opacity: 0.55;
        /* Step B (R1): 药丸由 div 改 button —— 抹平原生 button 的默认 padding/字体,
           视觉与原 div 完全一致; 换来键盘聚焦与原生语义 */
        padding: 0;
        font: inherit;
      }
      .svi-trigger-pill.left-edge {
        border-radius: 0 8px 8px 0;
        border-right: 1px solid rgba(var(--svi-white-rgb), 0.15);
        border-left: none;
      }
      .svi-trigger-pill:hover {
        width: 20px;
        opacity: 1;
        background: rgba(var(--svi-bg-rgb), 0.95);
      }
      /* 状态指示点 */
      .svi-status-dot {
        width: 6px;
        height: 6px;
        border-radius: 50%;
        background: var(--svi-text-dim);
        transition: background 0.2s ease;
      }
      .svi-status-dot.active-auto {
        background: var(--svi-success-bright);
        box-shadow: 0 0 6px var(--svi-success-bright);
      }
      .svi-status-dot.active-manual {
        background: var(--svi-fg);
        box-shadow: 0 0 6px var(--svi-fg);
      }
      .svi-status-dot.cors-warn {
        background: var(--svi-title);
      }

      /* 展开式微型控制面板 */
      .svi-panel-card {
        display: none;
        position: absolute;
        top: -60px;
        right: 22px;
        width: 250px;
        background: rgba(var(--svi-bg-rgb), 0.95);
        backdrop-filter: blur(12px);
        -webkit-backdrop-filter: blur(12px);
        border: 1px solid rgba(var(--svi-white-rgb), 0.12);
        box-shadow: 0 12px 36px rgba(var(--svi-black-rgb), 0.45);
        border-radius: 12px;
        padding: 12px;
        color: var(--svi-text-strong);
        font-size: 13px;
        flex-direction: column;
        gap: 10px;
        z-index: 2147483647;
      }
      .svi-capsule-root.left-edge .svi-panel-card {
        right: auto;
        left: 22px;
      }
      .svi-panel-card.show {
        display: flex;
      }
      .svi-card-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        font-weight: 600;
        font-size: 13px;
        padding-bottom: 6px;
        border-bottom: 1px solid rgba(var(--svi-white-rgb), 0.08);
      }
      /* Step B (R1): header 右侧组（状态徽标 + 关闭钮）+ 关闭钮本体 ——
         形态对齐 .svi-modal-close（直角 + 描边 + hover 提亮）, 色/token 一律走既有变量 */
      .svi-card-header-right {
        display: flex;
        align-items: center;
        gap: 6px;
        font-weight: 500;
      }
      .svi-card-close {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 20px;
        height: 20px;
        padding: 0;
        border: var(--svi-border-w) solid var(--svi-border);
        border-radius: 0;
        background: transparent;
        color: var(--svi-text-dim);
        cursor: pointer;
        transition: color 0.15s ease, background 0.15s ease, border-color 0.15s ease;
      }
      .svi-card-close:hover {
        color: var(--svi-text-strong);
        border-color: var(--svi-fg);
        background: rgba(var(--svi-white-rgb), 0.1);
      }
      .svi-card-status-badge {
        font-size: 11px;
        font-weight: 500;
        padding: 2px 6px;
        border-radius: 6px;
        background: rgba(var(--svi-white-rgb), 0.08);
        color: var(--svi-text-dim);
      }
      .svi-card-status-badge.green {
        background: rgba(var(--svi-success-rgb), 0.15);
        color: var(--svi-success-bright);
      }
      .svi-card-status-badge.blue {
        background: rgba(var(--svi-fg-rgb), 0.15);
        color: var(--svi-fg);
      }
      .svi-card-status-badge.yellow {
        background: rgba(var(--svi-warn-rgb), 0.15);
        color: var(--svi-title);
      }

      .svi-btn-row {
        display: flex;
        gap: 6px;
      }
      .svi-action-btn {
        flex: 1;
        padding: 6px 4px;
        border: var(--svi-border-w) solid var(--svi-border);
        background: rgba(var(--svi-white-rgb), 0.06);
        color: var(--svi-text-strong);
        border-radius: 0;
        cursor: pointer;
        font-size: 11px;
        font-weight: 500;
        display: flex;
        align-items: center;
        justify-content: center;
        transition: all 0.15s ease;
        white-space: nowrap;
      }
      .svi-action-btn:hover {
        background: rgba(var(--svi-white-rgb), 0.12);
        border-color: var(--svi-fg);
      }
      .svi-action-btn.active {
        background: var(--svi-fg);
        border-color: var(--svi-fg);
        color: var(--svi-text-strong);
        font-weight: 600;
      }
      .svi-btn-row-4 .svi-action-btn {
        font-size: 10px;
        padding: 6px 2px;
      }

      .svi-preset-row {
        display: flex;
        gap: 6px;
      }
      .svi-preset-btn {
        flex: 1;
        padding: 4px 6px;
        border: var(--svi-border-w) solid var(--svi-border);
        background: rgba(var(--svi-white-rgb), 0.04);
        color: var(--svi-text-dim);
        border-radius: 0;
        font-size: 11px;
        cursor: pointer;
        text-align: center;
        transition: all 0.15s ease;
      }
      .svi-preset-btn.selected {
        border-color: var(--svi-fg);
        background: rgba(var(--svi-fg-rgb), 0.15);
        color: var(--svi-text-strong);
        font-weight: 600;
      }

      .svi-open-modal-btn {
        width: 100%;
        padding: 6px 8px;
        border: var(--svi-border-w) solid var(--svi-border);
        background: rgba(var(--svi-fg-rgb), 0.12);
        color: var(--svi-text-strong);
        border-radius: 0;
        font-size: 11px;
        font-weight: 500;
        cursor: pointer;
        text-align: center;
        transition: all 0.15s ease;
      }
      .svi-open-modal-btn:hover {
        background: rgba(var(--svi-fg-rgb), 0.25);
        border-color: var(--svi-fg);
      }

      .svi-card-footer {
        font-size: 11px;
        color: var(--svi-text-dim);
        display: flex;
        justify-content: space-between;
        align-items: center;
        padding-top: 4px;
        border-top: 1px solid rgba(var(--svi-white-rgb), 0.06);
      }
      .svi-hidden-fullscreen {
        opacity: 0 !important;
        pointer-events: none !important;
      }

      /* 网页图片与矢量图智能反色规则 (v3.0 扩展: canvas / SVG image / input[type=image];
         v3.1: video[data-svi-inverted] 供当前页媒体面板手动反色使用) */
      html.svi-img-invert-on img[data-svi-inverted="true"],
      html.svi-img-invert-on svg[data-svi-inverted="true"],
      html.svi-img-invert-on canvas[data-svi-inverted="true"],
      html.svi-img-invert-on image[data-svi-inverted="true"],
      html.svi-img-invert-on input[type="image" i][data-svi-inverted="true"],
      html.svi-img-invert-on video[data-svi-inverted="true"],
      body.svi-img-invert-on img[data-svi-inverted="true"],
      body.svi-img-invert-on svg[data-svi-inverted="true"],
      body.svi-img-invert-on canvas[data-svi-inverted="true"],
      body.svi-img-invert-on image[data-svi-inverted="true"],
      body.svi-img-invert-on input[type="image" i][data-svi-inverted="true"],
      body.svi-img-invert-on video[data-svi-inverted="true"] {
        filter: var(--svi-img-filter, invert(1) hue-rotate(180deg) brightness(0.92) contrast(0.90)) !important;
        transition: var(--svi-img-transition, none) !important;
      }
      /* v3.1 R5: 悬停还原规则统一门控在 html.svi-hover-restore 之下 (默认开启;
         关闭悬停显示原图后规则不命中, 悬停保持反色视图) */
      html.svi-hover-restore img[data-svi-inverted="true"]:hover,
      html.svi-hover-restore svg[data-svi-inverted="true"]:hover,
      html.svi-hover-restore canvas[data-svi-inverted="true"]:hover,
      html.svi-hover-restore image[data-svi-inverted="true"]:hover,
      html.svi-hover-restore input[type="image" i][data-svi-inverted="true"]:hover,
      html.svi-hover-restore video[data-svi-inverted="true"]:hover {
        filter: none !important;
      }

      /* 背景图反色 (B站评论缩略图等 background-image 元素) */
      html.svi-img-invert-on [data-svi-bginv="true"],
      body.svi-img-invert-on [data-svi-bginv="true"] {
        filter: var(--svi-img-filter, invert(1) hue-rotate(180deg) brightness(0.92) contrast(0.90)) !important;
        transition: var(--svi-img-transition, none) !important;
      }
      html.svi-hover-restore [data-svi-bginv="true"]:hover {
        filter: none !important;
      }

      /* v2.0 模态新增区块 (站点规则 / 原色屏蔽 / 数据统计) */
      .svi-modal-select {
        background: rgba(var(--svi-bg-rgb), 0.9);
        color: var(--svi-text-strong);
        border: var(--svi-border-w) solid var(--svi-border);
        border-radius: 0;
        box-sizing: border-box;
        font-size: 12px;
        padding: 4px 6px;
        outline: none;
        cursor: pointer;
        max-width: 100%;
        min-width: 0;
      }
      .svi-modal-textarea {
        width: 100%;
        min-height: 52px;
        background: rgba(var(--svi-bg-rgb), 0.8);
        color: var(--svi-text-strong);
        border: var(--svi-border-w) solid var(--svi-border);
        border-radius: 0;
        font-size: 11px;
        font-family: monospace;
        padding: 6px 8px;
        resize: vertical;
        outline: none;
        box-sizing: border-box;
      }
      .svi-modal-textarea:focus {
        border-color: var(--svi-fg);
      }
      .svi-site-check-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 4px 0;
        border-bottom: 1px solid rgba(var(--svi-white-rgb), 0.05);
      }
      .svi-check {
        width: 15px;
        height: 15px;
        accent-color: var(--svi-fg);
        cursor: pointer;
        flex-shrink: 0;
      }
      .svi-hint-line {
        font-size: 10px;
        color: var(--svi-text-dim);
        line-height: 1.6;
      }
      /* 本地统计: 表格化网格, 每项独立成格 (元素隔离, 严禁行内拼接) */
      .svi-stats-grid {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(88px, 1fr));
        gap: 6px;
      }
      .svi-stats-cell {
        display: flex;
        flex-direction: column;
        gap: 2px;
        padding: 6px 8px;
        background: rgba(var(--svi-bg-rgb), 0.55);
        border: 1px solid rgba(var(--svi-white-rgb), 0.08);
        border-radius: 8px;
        min-width: 0;
      }
      .svi-stats-label {
        font-size: 10px;
        color: var(--svi-text-dim);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .svi-stats-value {
        font-size: 13px;
        font-weight: 600;
        color: var(--svi-fg);
        font-family: monospace;
      }
      .svi-mini-btn {
        padding: 5px 10px;
        background: rgba(var(--svi-fg-rgb), 0.12);
        border: var(--svi-border-w) solid var(--svi-border);
        color: var(--svi-text-strong);
        border-radius: 0;
        font-size: 11px;
        cursor: pointer;
        transition: all 0.15s ease;
      }
      .svi-mini-btn:hover {
        background: rgba(var(--svi-fg-rgb), 0.25);
        border-color: var(--svi-fg);
      }
      .svi-mini-btn.danger {
        background: rgba(var(--svi-error-rgb), 0.10);
        border-color: var(--svi-error-bright);
        color: var(--svi-error-bright);
      }
      .svi-mini-btn.danger:hover {
        background: rgba(var(--svi-error-rgb), 0.22);
      }
      .svi-shield-chip {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        padding: 4px 8px;
        background: rgba(var(--svi-white-rgb), 0.05);
        border: 1px solid rgba(var(--svi-white-rgb), 0.12);
        border-radius: 12px;
        font-size: 11px;
        color: var(--svi-text-strong);
        font-family: monospace;
      }
      .svi-shield-chip .svi-shield-x {
        cursor: pointer;
        color: var(--svi-error-bright);
        font-weight: 700;
        padding: 0 2px;
      }
      /* v6.4 R2b: 内联图标 (SviControls.icon) —— 唯一图标实现点, 颜色随 currentColor */
      .svi-icon {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        line-height: 0;
        vertical-align: -1px;
      }
      /* v6.4 R2d: 图标与文字的间距 —— 按所在位置给一次, 不在每个 JS 调用点塞内联 style */
      .svi-btn-icon,
      .svi-sec-icon,
      .svi-title-icon {
        margin-right: 5px;
      }
      /* 图标在 flex 容器里不许被压扁 (按钮/性能行/能力卡片都是 flex) */
      .svi-btn-icon svg,
      .svi-sec-icon svg,
      .svi-title-icon svg,
      .svi-close-icon svg,
      .svi4-card-icon svg {
        flex: 0 0 auto;
        display: block;
      }
      /* 模态关闭按钮: 原来是一个叉号字形, 现在是 SVG —— 尺寸与点击区不变 */
      .svi-close-icon {
        pointer-events: none;
      }
      /* v6.4 R2b: 颜色列表 (SviControls.colorList) 的色卡容器与色点 */
      .svi-color-list {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
      }
      .svi-color-dot {
        width: 12px;
        height: 12px;
        border-radius: 50%;
        border: 1px solid rgba(var(--svi-white-rgb), 0.3);
        display: inline-block;
        background: transparent;
      }
      /* v6.4 R2b: 结构化列表 (SviControls.listEditor) 的列表容器 */
      .svi-list-box {
        display: flex;
        flex-direction: column;
        gap: 0;
        min-width: 0;
      }
      .svi-btn-row-actions {
        display: flex;
        gap: 6px;
        flex-wrap: wrap;
      }

      /* ==========================================
         v6.4 控件库新增词汇的样式 (DR 词汇表补齐项)
         产出方: SviControls 的 v6.4 新工厂 —— multiSwitch(.svi-chip*) / collapsible(.svi-collapsible*) /
         messageBar(.svi-msg-*) / 按钮基类(.svi-btn + .svi-btn-nav) / 快捷键输入(.svi-input.svi-shortcut)。
         位置有意放在 .svi-btn-reset / .svi-btn-done 之前: 那两个是后写的特化规则, 同权重靠顺序取胜。
         为什么留在面板 CSS: 控件样式只能有一个实现点 —— 这里就是那个点; 扩展设置页由构建期抽块注入
         同一份 (scripts/build-extension.js 的 SVI_PANEL_CSS_INJECT), 禁止在扩展页另写一套。
         ========================================== */
      .svi-btn {
        padding: 6px 12px;
        border-radius: 0;
        border: var(--svi-border-w) solid var(--svi-border);
        background: var(--svi-ctl-bg);
        color: var(--svi-text-strong);
        font-family: inherit;
        font-size: 12px;
        cursor: pointer;
        transition: all 0.15s ease;
      }
      .svi-btn:hover {
        border-color: var(--svi-fg);
        color: var(--svi-fg);
      }
      .svi-btn-nav {
        border-color: var(--svi-fg);
        color: var(--svi-fg);
      }
      .svi-btn-nav:hover {
        background: rgba(var(--svi-fg-rgb), 0.14);
      }
      .svi-chip-wrap {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
      }
      .svi-chip {
        padding: 5px 11px;
        border-radius: 0;
        border: var(--svi-border-w) solid var(--svi-border);
        background: var(--svi-ctl-bg);
        color: var(--svi-text-dim);
        font-family: inherit;
        font-size: 12px;
        cursor: pointer;
        transition: all 0.15s ease;
      }
      .svi-chip:hover {
        border-color: var(--svi-fg);
        color: var(--svi-text-strong);
      }
      .svi-chip.active {
        border-color: var(--svi-fg);
        background: rgba(var(--svi-fg-rgb), 0.14);
        color: var(--svi-fg);
        font-weight: 600;
      }
      .svi-collapsible-head {
        cursor: pointer;
        user-select: none;
        gap: 8px;
      }
      .svi-collapsible-head::after {
        content: '';
        flex: none;
        width: 0;
        height: 0;
        border-left: 5px solid var(--svi-text-dim);
        border-top: 4px solid transparent;
        border-bottom: 4px solid transparent;
        transition: transform 0.15s ease;
      }
      .svi-collapsible-head.open::after {
        transform: rotate(90deg);
      }
      .svi-collapsible-hint {
        font-size: 10px;
        font-weight: 400;
        color: var(--svi-text-dim);
      }
      .svi-collapsible-body {
        display: flex;
        flex-direction: column;
        gap: 10px;
        padding-top: 10px;
      }
      .svi-msg {
        padding: 8px 10px;
        border-radius: 8px;
        border: 1px solid transparent;
        font-size: 12px;
        line-height: 1.5;
      }
      .svi-msg-info {
        background: rgba(var(--svi-fg-rgb), 0.10);
        border-color: rgba(var(--svi-fg-rgb), 0.35);
        color: var(--svi-text-strong);
      }
      .svi-msg-ok {
        background: rgba(var(--svi-success-rgb), 0.12);
        border-color: rgba(var(--svi-success-rgb), 0.45);
        color: var(--svi-success-bright);
      }
      .svi-msg-warn {
        background: rgba(var(--svi-warn-rgb), 0.12);
        border-color: rgba(var(--svi-warn-rgb), 0.45);
        color: var(--svi-title);
      }
      .svi-msg-error {
        background: rgba(var(--svi-error-rgb), 0.12);
        border-color: rgba(var(--svi-error-rgb), 0.45);
        color: var(--svi-error-bright);
      }
      .svi-input {
        padding: 5px 8px;
        border-radius: 0;
        border: var(--svi-border-w) solid var(--svi-border);
        box-sizing: border-box;
        background: rgba(var(--svi-bg-rgb), 0.8);
        color: var(--svi-fg);
        font-family: inherit;
        font-size: 12px;
        min-width: 110px;
      }
      .svi-input:focus {
        outline: 1px solid var(--svi-outline);
        border-color: var(--svi-fg);
      }
      .svi-shortcut {
        font-family: monospace;
        letter-spacing: 0.5px;
        text-align: center;
        cursor: pointer;
      }

      /* ==========================================
         高级参数精细设置模态窗口 (Modal Settings Page)
         ========================================== */
      .svi-modal-mask {
        display: none;
        position: fixed;
        inset: 0;
        background: rgba(var(--svi-black-rgb), 0.65);
        backdrop-filter: blur(8px);
        -webkit-backdrop-filter: blur(8px);
        z-index: 2147483647;
        align-items: center;
        justify-content: center;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif;
      }
      .svi-modal-mask.show {
        display: flex;
      }
      /* v3.3 停靠形态: 无遮罩不拦截页面交互, 仅侧边抽屉本身可交互 */
      .svi-modal-mask.docked {
        background: transparent;
        backdrop-filter: none;
        -webkit-backdrop-filter: none;
        pointer-events: none;
        align-items: stretch;
        justify-content: flex-end;
      }
      .svi-modal-mask.docked .svi-modal-window {
        pointer-events: auto;
        background: var(--svi-bg-deep); /* 停靠形态无遮罩模糊, 用实底防页面内容透底 */
      }
      .svi-modal-window {
        width: min(600px, 94vw);
        max-width: 94vw;
        max-height: 86vh;
        background: rgba(var(--svi-bg-rgb), 0.98);
        border: 1px solid rgba(var(--svi-white-rgb), 0.14);
        box-shadow: 0 24px 64px rgba(var(--svi-black-rgb), 0.65);
        border-radius: 0;
        display: flex;
        flex-direction: column;
        overflow: hidden;
        color: var(--svi-text-strong);
        animation: sviFadeIn 0.2s cubic-bezier(0.16, 1, 0.3, 1);
      }
      /* v3.3 停靠形态: 全高侧边抽屉, 宽度可拖拽并记忆 */
      .svi-modal-window.layout-left,
      .svi-modal-window.layout-right {
        position: fixed;
        top: 0;
        bottom: 0;
        height: 100vh;
        max-height: 100vh;
        width: var(--svi-settings-w, 420px);
        max-width: 92vw;
        border-radius: 0;
        animation: sviSlideIn 0.22s cubic-bezier(0.16, 1, 0.3, 1);
      }
      .svi-modal-window.layout-left {
        left: 0;
        right: auto;
        --svi-slide-from: -32px;
        border-right: 1px solid rgba(var(--svi-white-rgb), 0.14);
      }
      .svi-modal-window.layout-right {
        right: 0;
        left: auto;
        --svi-slide-from: 32px;
        border-left: 1px solid rgba(var(--svi-white-rgb), 0.14);
      }
      @keyframes sviSlideIn {
        from { opacity: 0; transform: translateX(var(--svi-slide-from, 24px)); }
        to { opacity: 1; transform: none; }
      }
      /* ===== v4.5 响应式 / 移动端: 窄屏全宽面板 + 触控大目标 + 粗指针禁用拖拽把手 ===== */
      @media (max-width: 520px) {
        .svi-modal-window,
        .svi-modal-window.layout-left,
        .svi-modal-window.layout-right {
          width: 100vw !important;
          max-width: 100vw !important;
          max-height: 100vh;
          max-height: 100dvh;
          border-radius: 0;
          border-left: none;
          border-right: none;
        }
        .svi-modal-body { padding: 12px 12px 20px; gap: 12px; }
        .svi-modal-row, .svi-site-check-row { min-height: 40px; }
        /* iOS: 聚焦字号 <16px 的输入框会触发页面缩放, 16px 起步
           (提升特异性: 基础规则在样式表更后处, 同特异性会被覆盖) */
        .svi-modal-body .svi-modal-select,
        .svi-modal-body .svi-modal-num-input { min-height: 40px; font-size: 16px; }
        .svi-check { width: 20px; height: 20px; }
        .svi4-tab { padding: 11px 12px; }
        .svi-drag-handle { display: none; }
        .svi-panel-card { right: 8px; width: min(250px, 88vw); }
      }
      @media (pointer: coarse) {
        .svi-drag-handle { display: none; }
        .svi-modal-slider { min-height: 32px; }
        .svi-action-btn, .svi-mini-btn { min-height: 40px; }
      }
      @media (max-height: 460px) {
        .svi-modal-window { max-height: 96vh; max-height: 96dvh; }
      }
      .svi-drag-handle {
        position: absolute;
        top: 0;
        bottom: 0;
        width: 7px;
        cursor: col-resize;
        z-index: 3;
        transition: background 0.15s ease;
      }
      .svi-drag-handle.left-edge { left: 0; }
      .svi-drag-handle.right-edge { right: 0; }
      .svi-drag-handle:hover { background: rgba(var(--svi-fg-rgb), 0.28); }
      .svi-layout-switch {
        display: flex;
        gap: 2px;
        background: var(--svi-ctl-bg);
        border: var(--svi-border-w-inner) solid var(--svi-border);
        border-radius: 0;
        padding: 2px;
      }
      .svi-layout-btn {
        border: var(--svi-border-w-inner) solid var(--svi-border);
        background: transparent;
        color: var(--svi-text-dim);
        font-size: 11px;
        padding: 3px 9px;
        border-radius: 0;
        cursor: pointer;
        transition: all 0.15s ease;
        white-space: nowrap;
      }
      .svi-layout-btn:hover { color: var(--svi-text-strong); }
      .svi-layout-btn.active {
        background: var(--svi-fg);
        border-color: var(--svi-fg);
        color: var(--svi-text-strong);
        font-weight: 600;
      }
      @keyframes sviFadeIn {
        from { opacity: 0; transform: scale(0.96); }
        to { opacity: 1; transform: scale(1); }
      }
      .svi-modal-header {
        padding: 14px 18px;
        border-bottom: 1px solid rgba(var(--svi-white-rgb), 0.08);
        display: flex;
        align-items: center;
        justify-content: space-between;
        flex-wrap: wrap;
        row-gap: 6px;
        min-width: 0;
      }
      .svi-modal-title {
        font-size: 15px;
        font-weight: 600;
        color: var(--svi-text-strong);
        display: flex;
        align-items: center;
        gap: 6px;
      }
      /* v4.6 版本自检徽标 (R-H4): 面板头显著显示运行版本, 供与发布页比对 */
      .svi-modal-ver {
        font-size: 11px;
        font-weight: 500;
        color: var(--svi-text-dim);
        background: rgba(var(--svi-dim-rgb), 0.12);
        border: 1px solid rgba(var(--svi-dim-rgb), 0.25);
        border-radius: 8px;
        padding: 1px 7px;
        margin-left: 4px;
        letter-spacing: 0.2px;
      }
      .svi-modal-close {
        background: none;
        border: var(--svi-border-w) solid var(--svi-border);
        color: var(--svi-text-dim);
        font-size: 18px;
        cursor: pointer;
        padding: 2px 6px;
        border-radius: 0;
        transition: color 0.15s ease, background 0.15s ease, border-color 0.15s ease;
      }
      .svi-modal-close:hover {
        color: var(--svi-text-strong);
        border-color: var(--svi-fg);
        background: rgba(var(--svi-white-rgb), 0.1);
      }
      .svi-modal-body {
        padding: 16px 18px;
        overflow-y: auto;
        overflow-x: hidden;
        display: flex;
        flex-direction: column;
        gap: 16px;
        scrollbar-width: thin;
        scrollbar-color: rgba(var(--svi-dim-rgb), 0.35) transparent;
      }
      .svi-modal-body::-webkit-scrollbar {
        width: 8px;
      }
      .svi-modal-body::-webkit-scrollbar-track {
        background: transparent;
      }
      .svi-modal-body::-webkit-scrollbar-thumb {
        background: rgba(var(--svi-dim-rgb), 0.35);
        border-radius: 4px;
      }
      .svi-modal-body::-webkit-scrollbar-thumb:hover {
        background: rgba(var(--svi-dim-rgb), 0.55);
      }
      /* Step A「去卡片」: DR 全 UI **没有**「圆角卡片 + 阴影」这套词汇（research/02 N9），
         分组容器改为「分区标题 + 分隔线」—— 去掉底色 / 描边 / 圆角，只留一条 token 分隔线。 */
      .svi-modal-section {
        background: none;
        border: none;
        border-bottom: var(--svi-border-w-inner) solid var(--svi-border);
        border-radius: 0;
        padding: 4px 0 14px;
        display: flex;
        flex-direction: column;
        gap: 10px;
        min-width: 0;
      }
      .svi-sec-title {
        font-size: 12px;
        font-weight: 600;
        color: var(--svi-fg);
        display: flex;
        align-items: center;
        justify-content: space-between;
      }
      /* v3.3: 行布局纵向堆叠 —— 标题说明在上, 控件在下, 任何窗宽不出界 */
      .svi-modal-row {
        display: flex;
        flex-direction: column;
        align-items: stretch;
        gap: 6px;
        min-width: 0;
      }
      .svi-modal-label-box {
        width: auto;
        flex-shrink: 1;
        min-width: 0;
      }
      .svi-modal-label {
        font-size: 12px;
        color: var(--svi-text-strong);
      }
      .svi-modal-hint {
        font-size: 10px;
        color: var(--svi-text-dim);
        line-height: 1.5;
      }
      .svi-modal-controls {
        flex: 1;
        display: flex;
        align-items: center;
        gap: 8px;
        min-width: 0;
        flex-wrap: wrap;
      }
      /* v3.3: 选中项的动态说明行 */
      .svi-row-describe {
        font-size: 10px;
        color: var(--svi-text-strong);
        line-height: 1.5;
        background: rgba(var(--svi-fg-rgb), 0.07);
        border-left: 2px solid rgba(var(--svi-fg-rgb), 0.4);
        padding: 3px 8px;
        border-radius: 0 6px 6px 0;
      }
      /* v3.3: 区块内子分组标题 (元素级规则 / 学习规则) */
      .svi-sub-title {
        font-size: 11px;
        font-weight: 600;
        color: var(--svi-text-dim);
        letter-spacing: 0.4px;
        padding-top: 8px;
        border-top: 1px dashed rgba(var(--svi-white-rgb), 0.1);
      }
      /* v3.3: 元素规则添加表单 */
      .svi-er-form {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
        align-items: center;
      }
      .svi-er-form .svi-modal-select {
        flex: 0 0 auto;
      }
      .svi-modal-text {
        flex: 1;
        min-width: 140px;
        background: rgba(var(--svi-bg-rgb), 0.8);
        border: var(--svi-border-w) solid var(--svi-border);
        border-radius: 0;
        box-sizing: border-box;
        color: var(--svi-text-strong);
        font-size: 11px;
        padding: 5px 8px;
        outline: none;
      }
      .svi-modal-text:focus {
        border-color: var(--svi-fg);
      }
      /* v3.3: 操作技巧行 */
      .svi-tip-line {
        font-size: 11px;
        color: var(--svi-text-dim);
        line-height: 1.7;
        display: flex;
        gap: 8px;
      }
      .svi-tip-line b {
        color: var(--svi-text-strong);
        flex-shrink: 0;
      }
      .svi-modal-slider {
        flex: 1;
        height: 4px;
        accent-color: var(--svi-fg);
        cursor: pointer;
        background: rgba(var(--svi-white-rgb), 0.15);
        border-radius: 2px;
      }
      .svi-modal-num-input {
        width: 60px;
        padding: 4px 6px;
        background: rgba(var(--svi-bg-rgb), 0.8);
        border: var(--svi-border-w) solid var(--svi-border);
        border-radius: 0;
        box-sizing: border-box;
        color: var(--svi-fg);
        font-size: 12px;
        font-family: monospace;
        text-align: right;
        outline: none;
      }
      .svi-modal-num-input:focus {
        border-color: var(--svi-fg);
        box-shadow: 0 0 0 1px var(--svi-fg);
      }
      .svi-modal-unit {
        font-size: 11px;
        color: var(--svi-text-dim);
        width: 24px;
        flex-shrink: 0;
      }
      .svi-modal-footer {
        padding: 12px 18px;
        border-top: 1px solid rgba(var(--svi-white-rgb), 0.08);
        display: flex;
        align-items: center;
        justify-content: space-between;
        flex-wrap: wrap;
        row-gap: 6px;
        background: rgba(var(--svi-bg-rgb), 0.4);
      }
      .svi-modal-perf {
        font-size: 11px;
        color: var(--svi-success-bright);
        font-family: monospace;
      }
      .svi-footer-actions {
        display: flex;
        gap: 8px;
      }
      .svi-btn-reset {
        padding: 6px 12px;
        background: rgba(var(--svi-error-rgb), 0.12);
        border: var(--svi-border-w) solid var(--svi-border);
        color: var(--svi-error-bright);
        border-radius: 0;
        font-size: 12px;
        cursor: pointer;
        transition: all 0.15s ease;
      }
      .svi-btn-reset:hover {
        background: rgba(var(--svi-error-rgb), 0.25);
        border-color: var(--svi-error-bright);
      }
      .svi-btn-done {
        padding: 6px 14px;
        background: var(--svi-fg);
        border: var(--svi-border-w) solid var(--svi-fg);
        color: var(--svi-text-strong);
        border-radius: 0;
        font-size: 12px;
        cursor: pointer;
        font-weight: 500;
        transition: all 0.15s ease;
      }
      .svi-btn-done:hover {
        background: var(--svi-fg);
      }

      /* 浅色色卡网格与色图选择器 */
      .svi-color-chips-grid {
        display: grid;
        grid-template-columns: repeat(2, 1fr);
        gap: 8px;
        margin-top: 4px;
      }
      .svi-color-chip {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 8px 10px;
        background: rgba(var(--svi-white-rgb), 0.04);
        border: var(--svi-border-w) solid var(--svi-border);
        border-radius: 0;
        cursor: pointer;
        transition: all 0.15s ease;
        user-select: none;
        color: var(--svi-text-dim);
        font-size: 12px;
      }
      .svi-color-chip:hover {
        background: rgba(var(--svi-white-rgb), 0.08);
        color: var(--svi-text-strong);
      }
      .svi-color-chip.active {
        background: rgba(var(--svi-fg-rgb), 0.14);
        border-color: var(--svi-fg);
        color: var(--svi-fg);
        font-weight: 500;
        box-shadow: 0 0 12px rgba(var(--svi-fg-rgb), 0.15);
      }
      .svi-color-chip-swatch {
        width: 16px;
        height: 16px;
        border-radius: 50%;
        border: 1px solid rgba(var(--svi-black-rgb), 0.25);
        box-shadow: 0 1px 3px rgba(var(--svi-black-rgb), 0.4);
        flex-shrink: 0;
      }
      .svi-color-chip-check {
        margin-left: auto;
        font-size: 11px;
        opacity: 0;
        transition: opacity 0.15s ease;
      }
      .svi-color-chip.active .svi-color-chip-check {
        opacity: 1;
      }
      .svi-color-picker-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 8px 10px;
        background: rgba(var(--svi-white-rgb), 0.04);
        border: 1px solid rgba(var(--svi-white-rgb), 0.1);
        border-radius: 8px;
        margin-top: 6px;
      }
      .svi-color-picker-label {
        font-size: 12px;
        color: var(--svi-text-strong);
        display: flex;
        align-items: center;
        gap: 6px;
      }
      .svi-color-picker-controls {
        display: flex;
        align-items: center;
        gap: 8px;
      }
      .svi-color-input-wrap {
        position: relative;
        display: inline-flex;
        align-items: center;
        cursor: pointer;
      }
      .svi-color-input-native {
        opacity: 0;
        position: absolute;
        inset: 0;
        width: 100%;
        height: 100%;
        cursor: pointer;
      }
      .svi-color-preview-box {
        display: flex;
        align-items: center;
        gap: 6px;
        padding: 3px 8px;
        background: rgba(var(--svi-bg-rgb), 0.8);
        border: 1px solid rgba(var(--svi-white-rgb), 0.15);
        border-radius: 6px;
        font-size: 11px;
        font-family: monospace;
        color: var(--svi-fg);
      }
      .svi-color-preview-circle {
        width: 14px;
        height: 14px;
        border-radius: 50%;
        border: 1px solid rgba(var(--svi-black-rgb), 0.3);
      }

      /* ==========================================
         v3.0 新增样式: 特效覆盖层 / 部分反色投递 / 画中画 / 新区块
         ========================================== */

      /* 图片部分反色投递: content:url 替换渲染 (不改 src, 不破坏懒加载);
         悬停还原 (:hover + JS 类双通道, v3.1 门控于 html.svi-hover-restore), Alt+点击数据开关 */
      img[data-svi-fx] {
        cursor: crosshair;
      }
      img[data-svi-fx][data-svi-fx-off] {
        content: normal !important;
      }
      html.svi-hover-restore img[data-svi-fx]:hover,
      html.svi-hover-restore img[data-svi-fx].svi-fx-hover {
        content: unset !important;
      }

      /* 视频特效覆盖层 (仅当视频已有 positioned/transformed 祖先时创建) */
      .svi-fx-overlay {
        position: absolute;
        pointer-events: none !important;
        border-radius: inherit;
        overflow: hidden;
      }

      /* v6.2 区域反色覆盖层 (部分反色)。载体是**独立 DOM 层**, 不碰站点元素的 ::after ——
         几何对齐与伪元素冲突两条理由见 design D1。滤镜串走同一个 CSS 变量,
         故与整图路径**逐字符一致**由构造保证 (PRD R1 的 AC)。
         z-index 取最小可用值 1; 不设 transform/opacity, 避免自己创造 stacking context。
         pointer-events: none 是硬要求 (绝不挡媒体控件)。 */
      .svi-region-overlay {
        position: absolute;
        pointer-events: none !important;
        border-radius: inherit;
        z-index: 1;
        backdrop-filter: var(--svi-img-filter, invert(1) hue-rotate(180deg) brightness(0.92) contrast(0.90));
        -webkit-backdrop-filter: var(--svi-img-filter, invert(1) hue-rotate(180deg) brightness(0.92) contrast(0.90));
      }

      /* 视频海报反色 (播放后由 play 事件移除滤镜) */
      html.svi-img-invert-on video[data-svi-poster="light"]:not(.svi-playing),
      body.svi-img-invert-on video[data-svi-poster="light"]:not(.svi-playing) {
        filter: var(--svi-img-filter, invert(1) hue-rotate(180deg) brightness(0.92) contrast(0.90)) !important;
      }

      /* ==========================================
         v5.0 新增样式: 元素动作 (hide / mask / dim / peek)
         遮罩预设值来自 JS 侧 MASK_PRESETS, 经 :root 变量注入 (单一真源, 无 inline style)
         ========================================== */

      /* --- hide: 元素屏蔽 (display:none, 不占位; 因此不提供悬停窥视 —— 不可悬停) --- */
      [data-svi-hidden] {
        display: none !important;
      }

      /* --- mask: 遮罩。伪元素优先 (零 DOM 节点, 随元素天然跟随, 无 z-index 问题);
             元素已占用 ::after 时由 JS 降级为独立层 [data-svi-mask-layer] --- */
      [data-svi-masked] {
        position: relative;
      }
      [data-svi-masked]::after,
      [data-svi-mask-layer]::after {
        content: '';
        position: absolute;
        inset: 0;
        pointer-events: none;
        background: var(--svi-mask-dim-color, var(--svi-bg));
        opacity: var(--svi-mask-dim-opacity, 0.75);
        transition: opacity 140ms ease;
      }
      [data-svi-masked="solid"]::after {
        background: var(--svi-mask-solid-color, var(--svi-bg));
        opacity: var(--svi-mask-solid-opacity, 1);
      }
      [data-svi-masked="frost"]::after {
        background: var(--svi-mask-frost-color, var(--svi-bg));
        opacity: var(--svi-mask-frost-opacity, 0.35);
        backdrop-filter: blur(var(--svi-mask-blur-user, 8px));
      }
      /* 降级路径: 独立层 (元素 ::after 已被站点占用时) */
      [data-svi-mask-layer] {
        position: absolute;
        pointer-events: none;
        z-index: 1;
        background: var(--svi-mask-dim-color, var(--svi-bg));
        opacity: var(--svi-mask-dim-opacity, 0.75);
        transition: opacity 140ms ease;
      }
      [data-svi-mask-layer="solid"] {
        background: var(--svi-mask-solid-color, var(--svi-bg));
        opacity: var(--svi-mask-solid-opacity, 1);
      }
      [data-svi-mask-layer="frost"] {
        background: var(--svi-mask-frost-color, var(--svi-bg));
        opacity: var(--svi-mask-frost-opacity, 0.35);
        backdrop-filter: blur(var(--svi-mask-blur-user, 8px));
      }

      /* --- peek: 悬停复原通用门 (html.svi-peek-on)。
             遮罩: 悬停即降到 --svi-mask-hover, 移出恢复 —— 「可移动鼠标解除」。
             反色家族 (img/svg/canvas/video/背景图) 的悬停复原仍由既有
             html.svi-hover-restore 规则承载 (同一 hoverRestore 偏好, 不重复实现)。 --- */
      html.svi-peek-on [data-svi-masked]:hover::after,
      html.svi-peek-on [data-svi-mask-layer]:hover {
        opacity: var(--svi-mask-hover, 0.15);
      }
      /* Shift+悬停 = 永久解除: 由 JS 监听 mouseover(shiftKey) 摘除遮罩, 不靠 CSS */

      /* --- 区域遮罩 (Alt+拖拽) 独立层: 几何只能逐层写 style (自有节点, 非站点元素) --- */
      .svi-mask-region {
        position: fixed;
        pointer-events: none;
        z-index: 2147483644;
        background: var(--svi-mask-dim-color, var(--svi-bg));
        opacity: var(--svi-mask-dim-opacity, 0.75);
        transition: opacity 140ms ease;
      }
      html.svi-peek-on .svi-mask-region.svi-mask-hoverable:hover {
        opacity: var(--svi-mask-hover, 0.15);
      }

      /* --- dim: 全页温和压暗 (比反色温和; 不拦点击; z-index 低于胶囊/面板/弹窗) --- */
      .svi-page-dim {
        position: fixed;
        inset: 0;
        pointer-events: none !important;
        z-index: 2147483640;
        background: var(--svi-black-rgb);
        opacity: var(--svi-mask-dim-rest, 0.35);
        transition: opacity 160ms ease;
      }
      html.svi-peek-on .svi-page-dim:hover {
        opacity: var(--svi-mask-hover, 0.15);
      }

      /* --- v5.5 加载前 pending 遮罩 (media 档): **纯 CSS 属性门**, 不用 inline style。
             判定完成 (data-svi-settled 写入) 即自动失效 —— 摘罩不需要删样式。
             09-29 由 visibility:hidden 改为「深色占住盒子」: 隐藏元素只是露出**背后**的东西,
             浅色站点背后仍是白 —— 用户报的"白区"根本没被解决 (实测见 research §10)。
             pointer-events:none 保留原设计意图: 不留下可点击的占位块 (点击落到背后元素上)。
             注意: img 的 CSS 滤镜作用于元素含背景, 但摘罩与上滤镜同处一个同步块
             (applyDecision 内先 finalizeInvert 后 settle), 不产生两者并存的绘制帧。 --- */
      /* --- 0.7.0 真·零白占位遮罩: 同时铺深色底 + 压黑前景像素 (filter:brightness(0)) ---
         修复旧版仅设 background 时已解码白图前景依然刺眼闪白的缺陷；不改 opacity 避免透出背后白底，
         摘罩与挂反色滤镜同处一个同步块，无闪烁交接帧。 --- */
      html[data-svi-masking] [data-svi-pending]:not([data-svi-settled]) {
        background: var(--svi-bg) !important;
        filter: brightness(0) !important;
        transition: none !important;
        pointer-events: none;
      }

      /* --- 0.7.0 视频 seek 瞬时压暗保护 (防止拖动进度条跨场景瞬间刺眼白闪) --- */
      video[data-svi-seeking="1"] {
        filter: brightness(0.18) !important;
        transition: none !important;
      }

      /* --- 区域选取框 (与 rect 反色框共用视觉, 独立类避免影响既有选择器) --- */      .svi-mask-select {
        position: fixed;
        border: 1px dashed var(--svi-fg);
        background: rgba(var(--svi-fg-rgb), 0.15);
        pointer-events: none;
        z-index: 2147483646;
      }

      /* 区域反色 (Alt+Shift+拖拽) 选择框 */
      .svi-rect-select {
        position: fixed;
        border: 1px dashed var(--svi-fg);
        background: rgba(var(--svi-fg-rgb), 0.15);
        pointer-events: none;
        z-index: 2147483646;
      }

      /* 面板画中画按钮 (与 svi-action-btn 同视觉; 独立类避免破坏既有按钮计数) */
      .svi-pip-btn {
        flex: 1;
        padding: 6px 4px;
        border: var(--svi-border-w) solid var(--svi-border);
        background: rgba(var(--svi-white-rgb), 0.06);
        color: var(--svi-text-strong);
        border-radius: 0;
        cursor: pointer;
        font-size: 11px;
        font-weight: 500;
        display: flex;
        align-items: center;
        justify-content: center;
        transition: all 0.15s ease;
        white-space: nowrap;
      }
      .svi-pip-btn:hover {
        background: rgba(var(--svi-white-rgb), 0.12);
        border-color: var(--svi-fg);
      }

      /* 存储管理键列表 */
      .svi-store-key-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        padding: 4px 0;
        border-bottom: 1px solid rgba(var(--svi-white-rgb), 0.05);
        font-family: monospace;
        font-size: 10px;
        color: var(--svi-text-dim);
      }
      .svi-store-key-name {
        flex: 1;
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        color: var(--svi-text-strong);
      }
      .svi-store-key-size {
        flex-shrink: 0;
        color: var(--svi-text-dim);
      }

      /* 自学习规则列表 */
      .svi-learned-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        padding: 4px 0;
        border-bottom: 1px solid rgba(var(--svi-white-rgb), 0.05);
        font-size: 11px;
        color: var(--svi-text-strong);
      }
      .svi-learned-stem {
        flex: 1;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        font-family: monospace;
      }
      .svi-learned-action {
        flex-shrink: 0;
        font-size: 10px;
        padding: 1px 6px;
        border-radius: 6px;
        background: rgba(var(--svi-success-rgb), 0.15);
        color: var(--svi-success-bright);
      }
      .svi-learned-action.protect {
        background: rgba(var(--svi-warn-rgb), 0.15);
        color: var(--svi-title);
      }
      .svi-learned-hits {
        flex-shrink: 0;
        font-size: 10px;
        color: var(--svi-text-dim);
      }

      /* 后端徽章 */
      .svi-backend-badge {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        padding: 2px 8px;
        border-radius: 10px;
        font-size: 10px;
        font-family: monospace;
        background: rgba(var(--svi-fg-rgb), 0.12);
        color: var(--svi-fg);
        border: 1px solid rgba(var(--svi-fg-rgb), 0.3);
      }

      /* ==========================================
         v3.1 新增样式: 当前页媒体面板 / 定位高亮闪烁
         ========================================== */
      .svi-media-row {
        display: flex;
        align-items: center;
        gap: 6px;
        padding: 4px 0;
        border-bottom: 1px solid rgba(var(--svi-white-rgb), 0.05);
        font-size: 11px;
        color: var(--svi-text-strong);
      }
      .svi-media-type {
        flex-shrink: 0;
        width: 46px;
        color: var(--svi-text-strong);
        font-family: monospace;
        font-size: 10px;
      }
      .svi-media-meta {
        flex: 1;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        font-family: monospace;
        font-size: 10px;
        opacity: 0.85;
      }
      .svi-media-state {
        flex-shrink: 0;
        font-size: 10px;
        padding: 1px 6px;
        border-radius: 6px;
        background: rgba(var(--svi-white-rgb), 0.07);
        color: var(--svi-text-dim);
        white-space: nowrap;
      }
      .svi-media-state.inverted {
        background: rgba(var(--svi-success-rgb), 0.15);
        color: var(--svi-success-bright);
      }
      .svi-media-state.skipped {
        background: rgba(var(--svi-warn-rgb), 0.12);
        color: var(--svi-title);
      }
      .svi-media-actions {
        flex-shrink: 0;
        display: flex;
        gap: 4px;
      }
      .svi-media-actions .svi-mini-btn {
        font-size: 10px;
        padding: 2px 7px;
      }
      /* 定位高亮: scrollIntoView 后 1.2s 描边闪烁 (仅 outline/box-shadow, 绝不改布局) */
      .svi-locate-flash {
        outline: 3px solid var(--svi-fg) !important;
        outline-offset: 1px !important;
        box-shadow: 0 0 0 4px rgba(var(--svi-fg-rgb), 0.35) !important;
      }

      /* ==========================================
         v4.0 设置页组件: 电源横幅 / 页签 / 能力卡片 / 停用态胶囊
         (视觉语言与 v3.3 零相似; 并列数据一律网格, 禁止行内拼接)
         ========================================== */
      .svi4-power {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        flex-wrap: wrap;
        padding: 12px 14px;
        background: linear-gradient(135deg, rgba(var(--svi-fg-rgb), 0.10), rgba(var(--svi-success-rgb), 0.06));
        border: 1px solid rgba(var(--svi-fg-rgb), 0.25);
        border-radius: 14px;
      }
      .svi4-power-info {
        display: flex;
        flex-direction: column;
        gap: 3px;
        min-width: 0;
        flex: 1;
      }
      .svi4-host {
        font-size: 14px;
        font-weight: 700;
        color: var(--svi-text-strong);
        font-family: monospace;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .svi4-power-status {
        font-size: 11px;
        color: var(--svi-text-strong);
      }
      .svi4-switch {
        position: relative;
        width: 52px;
        height: 28px;
        border-radius: 999px;
        border: 1px solid rgba(var(--svi-white-rgb), 0.22);
        background: rgba(var(--svi-dim-rgb), 0.9);
        cursor: pointer;
        flex-shrink: 0;
        transition: background 0.18s ease, border-color 0.18s ease;
      }
      .svi4-switch::after {
        content: '';
        position: absolute;
        top: 2px;
        left: 2px;
        width: 22px;
        height: 22px;
        border-radius: 50%;
        background: var(--svi-text-strong);
        transition: transform 0.18s ease, background 0.18s ease;
      }
      .svi4-switch.on {
        background: var(--svi-success);
        border-color: var(--svi-success-bright);
      }
      .svi4-switch.on::after {
        transform: translateX(24px);
        background: var(--svi-input-active);
      }
      .svi4-tabs {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 4px;
        background: rgba(var(--svi-bg-rgb), 0.75);
        border: var(--svi-border-w-inner) solid var(--svi-border);
        border-radius: 0;
        padding: 4px;
      }
      /* Step A: 页签方形化 + 上下边框 —— DR tab-panel 形态（未选与选中两态都必须可辨） */
      .svi4-tab {
        border: var(--svi-border-w) solid var(--svi-border);
        background: transparent;
        color: var(--svi-text-dim);
        font-size: 13px;
        font-weight: 600;
        padding: 8px 0;
        border-radius: 0;
        cursor: pointer;
        transition: all 0.15s ease;
      }
      .svi4-tab:hover { color: var(--svi-text-strong); border-color: var(--svi-fg); }
      .svi4-tab.active {
        background: var(--svi-fg);
        border-color: var(--svi-fg);
        color: var(--svi-text-strong);
      }

      /* 0.7.1 全局页签顶栏: 基础 / 全部 分层切换 + 实时搜索 (纯 token) */
      .svi4-toolbar {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: var(--svi-gap-sm);
        margin-bottom: var(--svi-gap-sm);
        padding: 6px 8px;
        background: var(--svi-bg);
        border: var(--svi-border-w) solid var(--svi-border);
      }
      .svi4-tier-group {
        display: inline-flex;
        border: var(--svi-border-w) solid var(--svi-border);
        flex: none;
      }
      .svi4-tier-btn {
        padding: 4px 10px;
        font-size: var(--svi-fs-sm);
        color: var(--svi-text-dim);
        background: transparent;
        border: 0;
        cursor: pointer;
      }
      .svi4-tier-btn:hover { color: var(--svi-text-strong); background: var(--svi-ctl-hover); }
      .svi4-tier-btn.active {
        color: var(--svi-fg);
        background: rgba(var(--svi-fg-rgb), 0.14);
        font-weight: 600;
      }
      .svi4-search {
        flex: 1;
        min-width: 120px;
        padding: 4px 8px;
        font-size: var(--svi-fs-sm);
        color: var(--svi-text-strong);
        background: var(--svi-bg-deep);
        border: var(--svi-border-w) solid var(--svi-border);
        outline: none;
      }
      .svi4-search:focus { border-color: var(--svi-fg); }
      .svi4-search::placeholder { color: var(--svi-input-ph); }
      .svi4-cards {
        display: grid;
        grid-template-columns: repeat(3, 1fr);
        gap: 8px;
      }
      .svi4-card {
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 4px;
        padding: 12px 6px 10px;
        background: rgba(var(--svi-bg-rgb), 0.55);
        border: var(--svi-border-w) solid var(--svi-border);
        border-radius: 0;
        cursor: pointer;
        transition: all 0.15s ease;
        min-width: 0;
      }
      .svi4-card:hover {
        border-color: var(--svi-fg);
      }
      .svi4-card-icon {
        font-size: 20px;
        line-height: 1;
      }
      .svi4-card-name {
        font-size: 12px;
        font-weight: 600;
        color: var(--svi-text-strong);
      }
      .svi4-card-state {
        font-size: 10px;
        color: var(--svi-text-dim);
        text-align: center;
      }
      .svi4-card.st-on {
        border-color: rgba(var(--svi-success-rgb), 0.55);
        background: rgba(var(--svi-success-rgb), 0.10);
      }
      .svi4-card.st-on .svi4-card-state { color: var(--svi-success-bright); }
      .svi4-card.st-off {
        border-color: rgba(var(--svi-warn-rgb), 0.55);
        background: rgba(var(--svi-warn-rgb), 0.08);
      }
      .svi4-card.st-off .svi4-card-state { color: var(--svi-title); }
      /* 停用态: 胶囊折叠为单枚电源徽标 */
      .svi-off-badge {
        display: none;
        align-items: center;
        gap: 5px;
        padding: 5px 11px;
        border-radius: 999px;
        border: 1px solid rgba(var(--svi-warn-rgb), 0.55);
        background: rgba(var(--svi-warn-rgb), 0.15);
        color: var(--svi-title);
        font-size: 11px;
        cursor: pointer;
        box-shadow: 0 6px 18px rgba(var(--svi-black-rgb), 0.45);
      }
      /* 侧边按钮始终出现: 停用态只隐藏面板卡与旧徽标, 药丸入口保持可见 (点击可热恢复) */
      .svi-capsule-root.svi-site-off .svi-panel-card {
        display: none !important;
      }
      .svi-capsule-root.svi-site-off .svi-trigger-pill {
        display: flex !important;
        opacity: 0.85;
      }
      .svi-capsule-root.svi-site-off .svi-off-badge {
        display: none !important;
      }

      /* ==========================================
         v4.1 字体覆盖与文字描边 (CSS 变量由 updateFontCss 注入;
         白名单选择器避开 svg 与代码块, 不使用 filter)
         ========================================== */
      html.svi-font-on :is(body, button, input, select, label, h1, h2, h3, h4, h5, h6, p, span, a, li, td, th, dd, dt, figcaption, blockquote, section, article, header, footer, nav, aside):not(svg):not(svg *):not(code):not(pre):not(kbd):not(samp):not(code *):not(pre *):not(kbd *):not(samp *):not(monospace *):not(tt *) {
        font-family: var(--svi-font-family) !important;
      }
      html.svi-stroke-on :is(h1, h2, h3, h4, h5, h6, p, span, a, li, td, th, dd, dt, figcaption, blockquote, label, button):not(svg):not(svg *):not(code):not(pre):not(kbd):not(samp):not(code *):not(pre *):not(kbd *):not(samp *) {
        -webkit-text-stroke: var(--svi-text-stroke, 0px);
      }
    `;

    if (typeof GM_addStyle === 'function') {
      // GM 分支**保持原样**: 那是宿主 (油猴) 自己的挂载实现, 不由我们改写其语义
      GM_addStyle(css);
    } else {
      const el = document.createElement('style');
      el.textContent = css;
      // v6.6: 一律走唯一挂载入口 —— 根尚未创建时排队补挂, 不再静默丢弃整张样式表
      mountStyleNode(el);
    }
  }

  // ==========================================
  // 7. 共存握手与 Shadow DOM 注册 (R7/R9-core)
  //    首个启动者通过 documentElement.dataset.sviOwner 认领页面 (5s 心跳),
  //    另一方 (userscript/extension) 见到新鲜异类认领 → 休眠启动, 杜绝双重滤镜
  // ==========================================
  const OWNER_KIND = (typeof EXT_MODE !== 'undefined' && EXT_MODE) ? 'ext' : 'us';
  const OWNER_FRESH_MS = 10000;
  const OWNER_HEARTBEAT_MS = 5000;

  function readOwnerClaim() {
    try {
      const de = document.documentElement;
      if (!de || !de.dataset || typeof de.dataset.sviOwner !== 'string') return null;
      const parts = de.dataset.sviOwner.split('|');
      const kind = parts[0];
      const ts = Number(parts[1]);
      if (!kind || !isFinite(ts)) return null;
      return { kind, ts, fresh: (Date.now() - ts) <= OWNER_FRESH_MS };
    } catch (e) {
      return null;
    }
  }

  // 启动裁定: 存在新鲜异类认领 → false (休眠启动); 否则可认领
  function claimOwnership() {
    const existing = readOwnerClaim();
    if (existing && existing.fresh && existing.kind !== OWNER_KIND) return false;
    try {
      const de = document.documentElement;
      if (de && de.dataset) {
        de.dataset.sviOwner = OWNER_KIND + '|' + Date.now();
        setInterval(() => {
          try {
            const cur = readOwnerClaim();
            if (!cur || cur.kind === OWNER_KIND) {
              de.dataset.sviOwner = OWNER_KIND + '|' + Date.now();
            }
          } catch (e) { /* ignore */ }
        }, OWNER_HEARTBEAT_MS);
      }
    } catch (e) { /* ignore */ }
    return true;
  }

  // Shadow DOM 注册表: attachShadow 幂等补丁 + 既有开放根收集 + 有界遍历
  const ShadowDomRegistry = {
    roots: new Set(),
    patched: false,

    install() {
      if (this.patched) return;
      if (typeof Element === 'undefined' || !Element.prototype || !Element.prototype.attachShadow) return;
      this.patched = true;
      const registry = this;
      const original = Element.prototype.attachShadow;
      try {
        Element.prototype.attachShadow = function (...args) {
          const root = original.apply(this, args);
          try {
            if (root) registry.roots.add(root);
          } catch (e) { /* ignore */ }
          return root;
        };
      } catch (e) {
        this.patched = false;
      }
    },

    // 补丁安装前已存在的开放根: 有界一次性收集 (≤1000 元素)
    collectExisting(budget) {
      const cap = budget || 1000;
      try {
        const root = document.body || document.documentElement;
        if (!root || !root.querySelectorAll) return;
        const all = root.querySelectorAll('*');
        const n = Math.min(all.length, cap);
        for (let i = 0; i < n; i++) {
          const sr = all[i].shadowRoot;
          if (sr) this.roots.add(sr);
        }
      } catch (e) { /* ignore */ }
    },

    // 有界遍历: 最多 maxRoots 个根
    forEachRoot(cb, maxRoots) {
      const cap = maxRoots || 20;
      let i = 0;
      for (const root of this.roots) {
        if (i >= cap) break;
        i++;
        try { cb(root); } catch (e) { /* ignore */ }
      }
    },
  };

  // ==========================================
  // 8. 主视频探针 (VideoProbeManager)
  // ==========================================
  class VideoProbeManager {
    constructor() {
      this.currentVideo = null;
      this.observers = [];
      this.initObserver();
    }

    initObserver() {
      const observer = new MutationObserver(() => {
        this.updateActiveVideo();
      });
      observer.observe(document.body || document.documentElement, {
        childList: true,
        subtree: true,
      });
      this.observers.push(observer);
    }

    findBestVideo() {
      const allVideos = Array.from(document.querySelectorAll('video'));
      if (!allVideos.length) return null;

      let best = null;
      let highestScore = -1;

      for (const v of allVideos) {
        const rect = v.getBoundingClientRect();
        if (rect.width < 220 || rect.height < 140) continue;

        let score = rect.width * rect.height;
        if (!v.paused && !v.ended && v.currentTime > 0) {
          score += 20000000;
        }
        if (rect.top >= -50 && rect.bottom <= window.innerHeight + 50) {
          score += 1000000;
        }

        if (score > highestScore) {
          highestScore = score;
          best = v;
        }
      }

      return best || allVideos[0];
    }

    updateActiveVideo() {
      const candidate = this.findBestVideo();
      if (candidate !== this.currentVideo) {
        if (this.currentVideo) {
          this.currentVideo.style.removeProperty('filter');
          this.currentVideo.style.removeProperty('transition');
        }
        this.currentVideo = candidate;
        if (this.currentVideo && runtime.invertActive) {
          this.applyFilterToCurrent();
        }
      }
      return this.currentVideo;
    }

    applyFilterToCurrent() {
      if (!this.currentVideo) return;
      // v3.0: GPU 覆盖层接管时抑制 CSS 滤镜 (由 VideoFxEngine 渲染, 防止双重处理)
      // 0.7.1 真·同帧零延迟直通: 开启 videoSameFrameSync 且处于自动模式时，即使 invertActive=false
      //       也保持 WebGL Canvas 持续接管并由 renderFrame 当帧直通原色 (u_mode=-1)，消除切换首帧延迟
      const vfx = (window.__svi && window.__svi.engines) ? window.__svi.engines.videoFx : null;
      const keepSameFrame = !!(state.videoSameFrameSync !== false && state.autoDetect && !runtime.userRejectedScene);
      if (vfx && vfx.available && state.videoFxMode !== 'off') {
        if (runtime.invertActive || keepSameFrame) {
          vfx.sync(this.currentVideo, true);
          if (vfx.handles(this.currentVideo)) {
            this.currentVideo.style.removeProperty('filter');
            return; // 覆盖层已持续接管 → CSS 滤镜保持关闭
          }
        } else if (vfx.handles(this.currentVideo)) {
          vfx.sync(this.currentVideo, false); // 隐藏覆盖层; CSS 滤镜同样保持移除 (v2.0 未反色语义)
          return;
        }
      } else if (vfx && vfx.state) {
        vfx.teardown(); // 特效模式关闭: 释放覆盖层
      }
      // v3.2: 内联滤镜 = 反色链 + 画面调节链 组合 (反色时画面调节不丢失)
      const filterString = [getActiveFilter(), buildVideoTuneFilter(state.videoTune)]
        .filter(Boolean).join(' ');
      const transitionVal = (state.transitionMs && state.transitionMs > 0)
        ? `filter ${state.transitionMs}ms cubic-bezier(0.4, 0, 0.2, 1)`
        : 'none';

      this.currentVideo.style.setProperty('transition', transitionVal, 'important');
      if (runtime.invertActive) {
        // v6.2 区域渲染: 部分反色接管该视频 (元素本体不得再有滤镜, R1)。
        //   顺序在 GPU 覆盖层判定之后 —— 那条路是用户显式选的视频特效, 优先级更高 (design D4)。
        try {
          if (regionRenderTryMount(this.currentVideo, getMediaSrc(this.currentVideo))) {
            this.currentVideo.style.removeProperty('filter');
            return;
          }
        } catch (e) { /* ignore → 落回整图路径 */ }
        regionRenderUnmount(this.currentVideo, 'fallback');
        this.currentVideo.style.setProperty('filter', filterString, 'important');
      } else {
        regionRenderUnmount(this.currentVideo, 'keep');
        this.currentVideo.style.removeProperty('filter');
      }
    }
  }

  // ==========================================
  // 9. 离屏极速采样检测器 (LuminanceDetector - < 5ms 无感优化)
  // ==========================================
  class LuminanceDetector {
    constructor() {
      this.canvas = document.createElement('canvas');
      this.canvas.width = 16;
      this.canvas.height = 16;
      this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
      this.isCorsRestricted = false;
      this.lastDurationMs = 0;
    }

    detect(video) {
      if (!video || video.paused || video.ended || video.readyState < 2) {
        return null;
      }
      if (this.isCorsRestricted) {
        return null;
      }

      const t0 = performance.now();

      try {
        this.ctx.drawImage(video, 0, 0, 16, 16);
        const imgData = this.ctx.getImageData(0, 0, 16, 16);
        const data = imgData.data;
        const totalPixels = 256; // 16 * 16

        let whitePixelCount = 0;
        let nonWhiteCount = 0;
        let totalSaturation = 0;

        // v5.3: 站点级阈值优先 (阈值自校准写入 siteOverrides → 档案透传);
        // getSiteProfile() 是按 (host, 偏好版本) 的 Map 命中, 单帧开销可忽略。
        let thresholdRatio = (state.whiteThreshold || 60) / 100;
        let lumCutoff = state.lumThreshold || 210;
        try {
          const prof = getSiteProfile();
          if (typeof prof.whiteThreshold === 'number') thresholdRatio = prof.whiteThreshold / 100;
          if (typeof prof.lumThreshold === 'number') lumCutoff = prof.lumThreshold;
        } catch (e) { /* ignore */ }        const maxNonWhiteAllowed = Math.floor(totalPixels * (1 - thresholdRatio));

        for (let i = 0; i < data.length; i += 4) {
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];

          // ITU-R BT.601 快速整数定点位运算明度
          const lum = (r * 77 + g * 150 + b * 29) >> 8;
          if (lum >= lumCutoff) {
            whitePixelCount++;
          } else {
            nonWhiteCount++;
            if (nonWhiteCount > maxNonWhiteAllowed) {
              this.lastDurationMs = performance.now() - t0;
              return {
                scene: 'normal',
                whiteRatio: whitePixelCount / totalPixels,
                durationMs: this.lastDurationMs,
              };
            }
          }

          const max = Math.max(r, g, b);
          const min = Math.min(r, g, b);
          totalSaturation += max === 0 ? 0 : (max - min) / max;
        }

        const whiteRatio = whitePixelCount / totalPixels;
        const avgSaturation = totalSaturation / totalPixels;

        const isWhiteSlide = whiteRatio >= thresholdRatio && avgSaturation <= 0.22;
        this.lastDurationMs = performance.now() - t0;

        return {
          scene: isWhiteSlide ? 'white_slide' : 'normal',
          whiteRatio,
          avgSaturation,
          durationMs: this.lastDurationMs,
        };
      } catch (err) {
        if (err.name === 'SecurityError' || (err.message && err.message.includes('tainted'))) {
          this.isCorsRestricted = true;
          console.info('[SmartInvert] Video is cross-origin restricted. Falling back to manual mode.');
        }
        return null;
      }
    }
  }

  // ==========================================
  // 10. 时间线学习器 (TimelineLearner - R3 预测性视频反色)
  //     反色生效期间记录 [t0,t1] 片段, 按 duration|src指纹 归并持久化 (svi:timeline);
  //     重放时 reference 模式预布防 / takeover 模式直接接管, 手动切换 10s 反抢占
  // ==========================================
  class TimelineLearner {
    constructor() {
      this.data = Store.get('timeline', {});
      if (!this.data || typeof this.data !== 'object' || Array.isArray(this.data)) this.data = {};
      this.recording = null;        // { key, fp, t0 }
      this.takeoverPauseUntil = 0;  // 手动切换后的反抢占窗口
      this.MAX_VIDEOS = 50;
      this.MAX_SEGS = 40;
      this.MERGE_GAP_MS = 2000;
    }

    // 指纹: duration + '|' + srcCode (src 前 8 位散列; blob/MediaStream 源无稳定 src → 退化为时长指纹)
    fingerprint(video) {
      let dur;
      try {
        const d = Number(video && video.duration);
        dur = isFinite(d) && d > 0 ? String(Math.round(d * 10) / 10) : 'inf';
      } catch (e) {
        dur = 'inf';
      }
      return dur + '|' + this.srcCode(video);
    }

    srcCode(video) {
      try {
        if (!video) return '';
        let src = '';
        if (typeof video.src === 'string') src = video.src;
        const isStream = !!video.srcObject || (typeof src === 'string' && src.indexOf('blob:') === 0);
        if (isStream || !src) {
          // MediaStream/blob 源: src 每次加载都不同 → 仅使用站点提供的稳定 vkey (若有)
          const vkey = video.dataset && video.dataset.sviVkey ? String(video.dataset.sviVkey) : '';
          return hash32(vkey).slice(0, 8);
        }
        return hash32(src).slice(0, 8);
      } catch (e) {
        return '';
      }
    }

    storageKey(video) {
      return profileKey() + '|' + this.fingerprint(video);
    }

    recordStart(video) {
      if (!video || this.recording) return;
      try {
        this.recording = {
          key: this.storageKey(video),
          fp: this.fingerprint(video),
          t0: Number(video.currentTime) || 0,
        };
      } catch (e) {
        this.recording = null;
      }
    }

    recordEnd(video) {
      const rec = this.recording;
      this.recording = null;
      if (!rec || !video) return;
      try {
        const t1 = Number(video.currentTime) || 0;
        if (t1 - rec.t0 < 0.2) return; // 忽略误触 (<0.2s)
        const entry = this.data[rec.key] || { dur: rec.fp.split('|')[0], segs: [], updatedAt: 0 };
        entry.segs.push([rec.t0, t1]);
        entry.segs = mergeSegments(entry.segs, this.MERGE_GAP_MS);
        if (entry.segs.length > this.MAX_SEGS) {
          entry.segs = entry.segs.slice(entry.segs.length - this.MAX_SEGS);
        }
        entry.updatedAt = Date.now();
        this.data[rec.key] = entry;
        this.trim();
        Store.set('timeline', this.data);
      } catch (e) { /* ignore */ }
    }

    trim() {
      const keys = Object.keys(this.data);
      if (keys.length <= this.MAX_VIDEOS) return;
      keys.sort((a, b) => (this.data[a].updatedAt || 0) - (this.data[b].updatedAt || 0));
      const remove = keys.slice(0, keys.length - this.MAX_VIDEOS);
      for (const k of remove) delete this.data[k];
    }

    segmentsFor(video) {
      try {
        const key = this.storageKey(video);
        const entry = this.data[key];
        if (!entry || !Array.isArray(entry.segs) || !entry.segs.length) return null;
        // 时长复核 (容差 1.5s; 'inf' 与 'inf' 亦可)
        const durNow = this.fingerprint(video).split('|')[0];
        if (durNow !== 'inf' && entry.dur !== 'inf' && Math.abs(Number(durNow) - Number(entry.dur)) > 1.5) return null;
        return entry.segs;
      } catch (e) {
        return null;
      }
    }

    // 每帧/每 tick 调用: 依据 timelineMode 预布防或接管
    // 返回 'arm' | 'disarm' | null (null = 无意见, 保持现状)
    evaluate(video, invertActive, userOverrode) {
      if (!video || state.timelineMode === 'off') return null;
      const segs = this.segmentsFor(video);
      if (!segs) return invertActive && this.armedBy === 'timeline' ? 'disarm' : null;
      const inside = !!lookupSegment(segs, Number(video.currentTime) || 0);
      if (state.timelineMode === 'takeover') {
        if (Date.now() < this.takeoverPauseUntil) return null; // 手动切换反抢占 10s
        if (inside && !invertActive) return 'arm';
        if (!inside && invertActive && this.armedBy === 'timeline') return 'disarm';
        return null;
      }
      // reference 模式: 仅在用户本会话未否决时预布防
      if (inside && !invertActive && !userOverrode) return 'arm';
      if (!inside && invertActive && this.armedBy === 'timeline') return 'disarm';
      return null;
    }

    noteManualToggle() {
      this.takeoverPauseUntil = Date.now() + 10000;
    }

    // armedBy 由 HIL 状态机在布防来源变化时回写 ('timeline' | 'auto' | 'manual' | null)
    get armedBy() {
      return this._armedBy || null;
    }
    set armedBy(v) {
      this._armedBy = v;
    }
  }

  // 顶层实例 (供 UI 与启动引导直接使用; Node 单测可经 window.__svi.RuleLearner/Store 访问)
  const timelineLearner = new TimelineLearner();

  // ==========================================
  // 11. 无对抗人机协同状态机 (HILStateMachine) —— 视频状态仅存 runtime (标签页隔离)
  //     v3.0: rVFC 逐帧采样 (检测→滤镜延迟 ≤ ~2 合成帧), 250ms 轮询保留为无 rVFC 时的回退;
  //     时间线记忆预布防 + 媒体主导判定 (视频占屏 ≥55% 时挂起背景扫描)
  // ==========================================
  class HILStateMachine {
    constructor(probe, detector, ui, videoFx) {
      this.probe = probe;
      this.detector = detector;
      this.ui = ui;
      this.videoFx = videoFx || null;
      this.timer = null;
      this.timeline = timelineLearner;
      // 媒体主导判定状态
      this.domCount = 0;
      this.lastDominantAt = 0;
      this.mediaDominant = false;
      this.lastWhiteAt = 0;      // rVFC 路径的时间维迟滞
      this.lastSwitchAt = 0;     // 0.7.0 连续快切冷却时间戳
      this._boundSeekVideo = null;
      this._seekTimer = null;
      this._frameLoopRunning = false;
      this.startLoop();
      this.startFrameLoop();
    }

    // 0.7.0 seek 瞬时压暗保护: 拖动进度条跨场景跳转时临时压暗，seeked 或 600ms 超时即撤，防止刺眼白闪
    bindSeekGuard(video) {
      if (!video || this._boundSeekVideo === video || typeof video.addEventListener !== 'function') return;
      this._boundSeekVideo = video;
      const clearSeek = () => {
        if (this._seekTimer) { clearTimeout(this._seekTimer); this._seekTimer = null; }
        try { video.removeAttribute('data-svi-seeking'); } catch (e) { /* ignore */ }
      };
      const onSeeking = () => {
        if (state.videoSeekMask === false || !state.autoDetect) return;
        const prof = getSiteProfile();
        if (prof.enabled === false || prof.videoInvert === false || prof.disableVideoAuto) return;
        try { video.setAttribute('data-svi-seeking', '1'); } catch (e) { /* ignore */ }
        if (this._seekTimer) clearTimeout(this._seekTimer);
        this._seekTimer = setTimeout(clearSeek, 600);
      };
      const onSeeked = () => {
        // 先跑一次即时判定再揭罩 (同帧尽可能对齐目标场景)
        try {
          if (state.autoDetect && this.detector) {
            const r = this.detector.detect(video);
            if (r) {
              this._seq = [r.whiteRatio];
              this.applySceneResult(r, true, true);
            }
          }
        } catch (e) { /* ignore */ }
        clearSeek();
      };
      try {
        video.addEventListener('seeking', onSeeking);
        video.addEventListener('seeked', onSeeked);
        video.addEventListener('emptied', clearSeek);
      } catch (e) { /* ignore */ }
    }

    // —— 统一反色状态迁移 (所有生效路径经此收口; 时间线在生效期间记录片段) ——
    setInvertState(video, active, source) {
      if (runtime.invertActive === active) {
        if (active && this.timeline && source !== 'timeline-stop') {
          // 保持生效: 确保片段记录已开启 (如自动路径先于手动开启)
          if (!this.timeline.recording) this.timeline.recordStart(video);
        }
        return;
      }
      // 0.7.0 连续快速切换冷却: 仅约束自动检测路径 (手动 / 时间线 / seek 即时切不受阻)
      if (source === 'auto') {
        const cooldown = Math.max(0, Math.min(1000, Number(state.videoSwitchCooldownMs) || 0));
        if (cooldown > 0 && this.lastSwitchAt && (Date.now() - this.lastSwitchAt < cooldown)) {
          return;
        }
      }
      runtime.invertActive = active;
      this.lastSwitchAt = Date.now();
      // v6.2: 反色状态发生变化 = v5-4 意义上的"场景变了" → 通知区域层重算掩码 (节流在引擎里)。
      //   放在这里是因为这是**所有**视频状态迁移的唯一收口; 关开关时这一行只是一次布尔判断。
      try { if (active) regionRenderOnSceneChange(video); } catch (e) { /* ignore */ }
      if (active) {
        if (this.timeline) this.timeline.recordStart(video);
      } else {
        if (this.timeline) this.timeline.recordEnd(video);
      }
      this.probe && this.probe.applyFilterToCurrent();
      this.ui && this.ui.syncVisuals();
    }

    startLoop() {
      if (this.timer) clearTimeout(this.timer);
      const run = () => {
        this.tick();
        const interval = state.sampleIntervalMs || 250;
        this.timer = setTimeout(run, interval);
      };
      this.timer = setTimeout(run, state.sampleIntervalMs || 250);
    }

    // rVFC 逐帧检测循环 (Chromium); 无 rVFC 的浏览器退回 250ms 轮询 (v2.0 语义)
    startFrameLoop() {
      if (this._frameLoopRunning) return;
      const hasRvfc = (() => {
        try {
          return typeof HTMLVideoElement !== 'undefined' &&
            'requestVideoFrameCallback' in HTMLVideoElement.prototype;
        } catch (e) { return false; }
      })();
      if (!hasRvfc) return;
      this._frameLoopRunning = true;
      const loop = () => {
        let video = null;
        try { video = this.probe && this.probe.currentVideo; } catch (e) { /* ignore */ }
        if (!video) {
          this._rvfcTimer = setTimeout(loop, 500);
          return;
        }
        try {
          video.requestVideoFrameCallback(() => {
            try { this.onFrame(video); } catch (e) { /* ignore */ }
            loop();
          });
        } catch (e) {
          this._rvfcTimer = setTimeout(loop, 500);
        }
      };
      loop();
    }

    // 逐帧采样 (rVFC): 白底检测 + 时间线预布防 + 媒体主导
    // v5.4: 帧序列判定 —— 复用**同一次** detect (不额外采样), 只在窗口给出额外证据时覆盖。
    //   onFrame (rVFC 逐帧) 与 tick (250ms 兜底) 必须共用本函数, 否则两路互斥切换时结论会抖动。
    detectSequenced(video) {
      const r = this.detector.detect(video);
      if (!r) return null;
      if (state.frameSequence === false) return r; // 回退开关: 回到单帧判 (v5.3 语义)
      const win = Math.max(2, Math.min(8, Number(state.frameWindow) || 3));
      this._seq = this._seq || [];
      this._seq.push(r.whiteRatio);
      while (this._seq.length > win) this._seq.shift();
      let threshold = (state.whiteThreshold || 60) / 100;
      try {
        const prof = getSiteProfile();
        if (typeof prof.whiteThreshold === 'number') threshold = prof.whiteThreshold / 100;
      } catch (e) { /* ignore */ }
      const d = frameSequenceDecision(this._seq, {
        threshold: threshold,
        sceneDelta: state.sceneDelta,
        flashRatio: state.flashWindowRatio,
      });
      if (!d.ready) return Object.assign({}, r, { seq: d });
      // 门 1: 转场白闪 → 改判 normal (不切换)
      if (state.flashWhiteSkip !== false && d.whiteFlash && r.scene === 'white_slide') {
        StatsManager.count('flashWhiteSkips');
        return Object.assign({}, r, { scene: 'normal', seq: d, seqNote: 'white-flash' });
      }
      // 门 2: 明确在涨的跨阈帧 → 提前判白 (不等下一帧确认)
      if (d.earlySwitch && r.scene === 'normal') {
        StatsManager.count('earlySwitches');
        return Object.assign({}, r, { scene: 'white_slide', seq: d, seqNote: 'early' });
      }
      return Object.assign({}, r, { seq: d });
    }

    onFrame(video) {
      if (!video || document.hidden) return;
      if (runtime.siteActive === false) return; // v4.2: 站点电源/定时档挂起闸
      this._lastFrameAt = Date.now(); // rVFC 链活性标记 (轮询互斥判定 + 死链复活看门狗)
      this.bindSeekGuard(video);
      this.updateMediaDominance(video);
      const profile = getSiteProfile();
      if (profile.enabled === false || profile.videoInvert === false) return;
      this.applyTimeline(video, runtime.userRejectedScene);
      if (!state.autoDetect || profile.disableVideoAuto || (this.detector && this.detector.isCorsRestricted)) return;
      if (!this.detector) return;
      if (this.detector && !this.detector.isCorsRestricted) {
        // 0.7.1: 视频就绪且开启同帧直通时，确保 WebGL 覆盖层持续在线
        if (state.videoFxMode !== 'off' && state.videoSameFrameSync !== false && !runtime.userRejectedScene) {
          this.probe && this.probe.applyFilterToCurrent();
        }
      }
      const result = this.detectSequenced(video); // v5.4: 帧序列判定
      if (!result) return;
      this.applySceneResult(result, true);
    }

    tick() {
      if (!this.probe) return;
      if (runtime.siteActive === false) return; // v4.2: 站点电源/定时档挂起闸
      const profile = getSiteProfile();
      if (profile.enabled === false || profile.videoInvert === false) return;

      // 页面隐藏时暂停视频采样, 节省后台资源
      if (document.hidden) return;

      const video = this.probe.updateActiveVideo();
      if (!video) return;

      this.bindSeekGuard(video);
      this.updateMediaDominance(video);
      this.applyTimeline(video, runtime.userRejectedScene);
      // 0.7.0 实验模式: 按需驱动后台流式预检 (默认关闭，遇 DRM/CORS/直播自动降级)
      try {
        const pf = window.__svi && window.__svi.engines ? window.__svi.engines.prefetch : null;
        if (pf) pf.startFor(video);
      } catch (e) { /* ignore */ }

      if (!state.autoDetect || profile.disableVideoAuto || (this.detector && this.detector.isCorsRestricted)) {
        this.ui && this.ui.updateStatusBadge();
        return;
      }
      if (!this.detector) return;

      const result = this.detectSequenced(video); // v5.4: 与 onFrame 共用同一判定 (避免两路结论抖动)
      if (!result) {
        this.ui && this.ui.updateStatusBadge();
        return;
      }
      // 双路互斥 (R3): rVFC 正在逐帧采样同一播放中的视频时, 轮询不再重复检测。
      // 链失活 (视频切换后旧回调永不触发等, >2s 无新帧) → 轮询自动接管, 语义不变。
      if (this._frameLoopRunning && !video.paused &&
          Date.now() - (this._lastFrameAt || 0) < 2000) {
        this.maybeReviveFrameLoop();
        this.ui && this.ui.updateStatusBadge();
        return;
      }
      // rVFC 存在时, 检测结果统一走时间维退出迟滞 (逐帧计数会膨胀 normalSceneCount,
      // 把 1.5s 防抖压缩到 ~200ms, 造成场景闪烁回退); 无 rVFC 浏览器保持 v2.0 计数语义
      this.applySceneResult(result, this._frameLoopRunning ? true : false);
      this.ui && this.ui.updateStatusBadge();
    }

    // rVFC 死链复活看门狗: 挂起的回调所在视频已停止呈现帧 (被移除/切换) 时,
    // 逐帧循环会永久卡死 → 限频重建 (10s 一次; 播放中且 >3s 无帧才触发)
    maybeReviveFrameLoop() {
      if (!this._frameLoopRunning || document.hidden) return;
      const video = this.probe && this.probe.currentVideo;
      if (!video || video.paused) return;
      const now = Date.now();
      if (now - (this._lastFrameAt || 0) < 3000) return;
      if (now - (this._lastReviveAt || 0) < 10000) return;
      this._lastReviveAt = now;
      this._frameLoopRunning = false;
      this.startFrameLoop();
    }

    // 场景判定结果应用; timeBased=true 时使用时间维退出迟滞 (rVFC 高频路径); immediate=true 跳过退出迟滞与冷却 (seeked)
    applySceneResult(result, timeBased, immediate) {
      const newScene = result.scene;

      if (newScene !== runtime.currentDetectedScene) {
        runtime.currentDetectedScene = newScene;
        if (runtime.userRejectedScene && runtime.userRejectedScene !== newScene) {
          runtime.userRejectedScene = null;
        }
      }

      if (newScene === 'white_slide') {
        runtime.normalSceneCount = 0;
        this.lastWhiteAt = Date.now();
        if (runtime.userRejectedScene === 'white_slide') {
          this.ui && this.ui.updateStatusBadge();
          return;
        }
        if (!runtime.invertActive) {
          this.setInvertState(this.probe && this.probe.currentVideo, true, immediate ? 'seek' : 'auto');
          StatsManager.count('videoAutoActivations');
          StatsManager.record('video-auto', 'white_slide 激活');
        }
      } else {
        // 仅轮询路径递增计数: rVFC 逐帧调用 (timeBased=true) 若也计数,
        // 会把基于 250ms tick 的退出防抖压缩到几帧, 造成场景闪烁
        if (!timeBased) runtime.normalSceneCount++;
        if (runtime.userRejectedScene === 'normal') {
          this.ui && this.ui.updateStatusBadge();
          return;
        }
        if (runtime.invertActive) {
          if (immediate) {
            this.setInvertState(this.probe && this.probe.currentVideo, false, 'seek');
            StatsManager.record('video-auto', 'seek 恢复 normal 画面');
          } else if (timeBased) {
            const hysteresisMs = state.exitHysteresisMs || 1500;
            if (Date.now() - this.lastWhiteAt >= hysteresisMs) {
              this.setInvertState(this.probe && this.probe.currentVideo, false, 'auto');
              StatsManager.record('video-auto', '恢复 normal 画面');
            }
          } else {
            const hysteresisMs = state.exitHysteresisMs || 1500;
            const exitTicks = Math.max(2, Math.round(hysteresisMs / (state.sampleIntervalMs || 250)));
            if (runtime.normalSceneCount >= exitTicks) {
              this.setInvertState(this.probe && this.probe.currentVideo, false, 'auto');
              StatsManager.record('video-auto', '恢复 normal 画面');
            }
          }
        }
      }

      this.ui && this.ui.updateStatusBadge();
    }

    // 时间线: reference 预布防 / takeover 接管 (每帧 + 每 tick 各一次, 延迟极低)
    applyTimeline(video, userOverrode) {
      if (!this.timeline || !video) return;
      try {
        const action = this.timeline.evaluate(video, runtime.invertActive, userOverrode);
        if (action === 'arm') {
          this.timeline.armedBy = 'timeline';
          this.setInvertState(video, true, 'timeline');
        } else if (action === 'disarm') {
          this.timeline.armedBy = null;
          this.setInvertState(video, false, 'timeline-stop');
        }
      } catch (e) { /* ignore */ }
    }

    // 媒体主导判定: 播放中的视频占视口 ≥55% 连续 3 次采样 → 挂起背景扫描, 恢复需持续 10s
    updateMediaDominance(video) {
      try {
        const dominant = !!video && !video.paused && !video.ended &&
          mediaDominantViewport(video) >= 0.55;
        if (dominant) {
          this.domCount++;
          this.lastDominantAt = Date.now();
        } else {
          this.domCount = 0;
        }
        if (this.domCount >= 3) this.mediaDominant = true;
        if (this.mediaDominant && Date.now() - this.lastDominantAt >= 10000) {
          this.mediaDominant = false;
        }
      } catch (e) { /* ignore */ }
    }

    onUserToggleInvert() {
      const profile = getSiteProfile();
      if (profile.videoInvert === false) {
        showToast('本站已禁用视频反色');
        return;
      }
      const video = this.probe && this.probe.currentVideo;
      const next = !runtime.invertActive;
      if (next) {
        this.timeline && (this.timeline.armedBy = 'manual');
      } else {
        this.timeline && (this.timeline.armedBy = null);
      }
      this.timeline && this.timeline.noteManualToggle();
      runtime.userRejectedScene = runtime.currentDetectedScene;
      this.setInvertState(video, next, 'manual');
      // 视频反色状态仅存内存 (标签页隔离), 绝不写库
    }

    onUserToggleAuto() {
      state.autoDetect = !state.autoDetect;
      runtime.userRejectedScene = null;
      runtime.normalSceneCount = 0;
      this.ui && this.ui.syncVisuals();
      savePrefs();
    }

    onUserSelectPreset(presetId) {
      if (PRESETS[presetId]) {
        state.presetId = presetId;
        state.brightness = PRESETS[presetId].brightness;
        state.contrast = PRESETS[presetId].contrast;
        state.saturate = PRESETS[presetId].saturate;
        state.hueRotate = PRESETS[presetId].hueRotate;
      }
      updateImageFilterCss();
      if (runtime.invertActive) {
        this.probe && this.probe.applyFilterToCurrent();
      }
      this.ui && this.ui.syncVisuals();
      if (this.ui && this.ui.modalControls) this.ui.modalControls.syncAll();
      savePrefs();
    }

    onCustomParamChange() {
      state.presetId = 'custom';
      updateImageFilterCss();
      if (runtime.invertActive) {
        this.probe && this.probe.applyFilterToCurrent();
      }
      this.ui && this.ui.syncVisuals();
      savePrefs();
    }

    onUpdateTransition(ms) {
      state.transitionMs = ms;
      updateImageFilterCss();
      this.probe && this.probe.applyFilterToCurrent();
      savePrefs();
    }

    onUpdateInterval(ms) {
      state.sampleIntervalMs = ms;
      this.startLoop();
      savePrefs();
    }

    resetDefaults() {
      Object.assign(state, JSON.parse(JSON.stringify(DEFAULT_PREFS)));
      savePrefs();
      updateImageFilterCss();
      applyVideoTune();
      this.onUpdateInterval(state.sampleIntervalMs);
      this.probe && this.probe.applyFilterToCurrent();
      this.ui && this.ui.syncVisuals();
      if (this.ui && this.ui.modalControls) this.ui.modalControls.syncAll();
      // 背景替换引擎与重置后的站点档案重新对齐 (防止按钮显示"关"而引擎仍在运行)
      try { applyPageDarkForSite(getSiteProfile().bgReplace === true); } catch (e) { /* ignore */ }
    }
  }

  // ==========================================
  // 12. 图片像素分析与解码链 (star-history/camo 跨域修复核心)
  // ==========================================
  // v4.5: GM 文本拉取 (规则包订阅/分发通道) —— 用户脚本走 GM_xmlhttpRequest 绕开页面 CSP,
  // 插件形态经预置 fetch shim (text 响应), 失败时调用方降级提示。
  function gmFetchText(url) {
    return new Promise((resolve, reject) => {
      const gmXhr = (typeof GM_xmlhttpRequest === 'function')
        ? GM_xmlhttpRequest
        : (typeof GM !== 'undefined' && GM && typeof GM.xmlHttpRequest === 'function' ? GM.xmlHttpRequest : null);
      if (!gmXhr) {
        fetch(url).then((res) => {
          if (!res.ok) { reject(new Error('HTTP ' + res.status)); return; }
          return res.text().then(resolve);
        }).catch(() => reject(new Error('network error')));
        return;
      }
      gmXhr({
        method: 'GET',
        url,
        responseType: 'text',
        timeout: 20000,
        onload: (r) => {
          if (r && r.status === 200 && typeof r.response === 'string') resolve(r.response);
          else reject(new Error('HTTP ' + (r && r.status)));
        },
        onerror: () => reject(new Error('network error')),
        ontimeout: () => reject(new Error('timeout')),
      });
    });
  }

  function gmFetchBlob(url) {
    return new Promise((resolve, reject) => {
      const gmXhr = (typeof GM_xmlhttpRequest === 'function')
        ? GM_xmlhttpRequest
        : (typeof GM !== 'undefined' && GM && typeof GM.xmlHttpRequest === 'function' ? GM.xmlHttpRequest : null);

      // file:// 页面: fetch(file:) 被 Chrome 禁止 → GM 专属通道 (需浏览器允许油猴访问文件)
      const isFileUrl = /^file:/i.test(String(url || ''));
      if (isFileUrl && !gmXhr) {
        reject(new Error('file: URL requires GM fetch (grant browser extension file access)'));
        return;
      }

      if (gmXhr) {
        gmXhr({
          method: 'GET',
          url: url,
          responseType: 'blob',
          timeout: 8000,
          onload: (res) => {
            if (res.status >= 200 && res.status < 300 && res.response) {
              resolve(res.response);
            } else {
              reject(new Error(`GM_xhr HTTP ${res.status}`));
            }
          },
          onerror: (err) => reject(err),
          ontimeout: () => reject(new Error('GM_xhr timeout'))
        });
        return;
      }

      if (typeof fetch === 'function') {
        fetch(url, { mode: 'cors' })
          .then((r) => {
            if (!r.ok) throw new Error(`fetch HTTP ${r.status}`);
            return r.blob();
          })
          .then(resolve)
          .catch(reject);
        return;
      }

      reject(new Error('No network fetcher available'));
    });
  }

  // 图片浅色判定的**单像素谓词**及其预算上下文 —— 唯一真源。
  //   整图判定 (evaluateImagePixelStats) 与 v6.0 区域分割的逐格判定 (regionCellGrid) 必须
  //   共用本谓词: 各写一份必然漂移 (.trellis/spec/frontend/quality-guidelines.md v5.4 §2
  //   「两条采样路径必须共用同一判定函数」)。
  //   ctx 预先把色卡 / 容差 / 屏蔽色算好 —— 这些在逐像素循环里重算是纯浪费。
  function buildLightTestCtx(s) {
    const p = s || state;
    const activePresets = [];
    if (p.imgPresets) {
      for (const pr of IMG_COLOR_PRESETS) {
        if (p.imgPresets[pr.id]) activePresets.push(pr.rgb);
      }
    }
    return {
      generalLight: p.imgGeneralLight !== false,
      lumCutoff: p.imgLumCutoff || 180,
      toleranceSq: ((p.imgTolerance || 35) * 2.55) ** 2,
      activePresets: activePresets,
      customRgb: p.imgCustomColor ? hexToRgb(p.imgCustomColor) : null,
      shieldRgb: parseShieldColors(p.shieldColors),
    };
  }

  // 单像素分类: -1 = 完全不参与判定 (透明); 0 = 计入不透明但**非浅色**(含被原色屏蔽的);
  //   1 = 浅色。
  //   -1 与 0 的区别是有意的: 透明像素**不**计入 opaqueCount, 被屏蔽的**计入** ——
  //   这是 evaluateImagePixelStats 的既有语义, 抽取时必须逐字保留 (分母不同会改结论)。
  function classifyLightPixel(r, g, b, a, ctx) {
    if (a < 64) return -1; // 忽略透明像素

    // 原色屏蔽: 命中屏蔽列表的像素永不参与浅色判定 (但仍计入不透明)
    const shieldRgb = ctx.shieldRgb;
    if (shieldRgb.length) {
      for (let si = 0; si < shieldRgb.length; si++) {
        const sc = shieldRgb[si];
        if (Math.abs(r - sc[0]) <= 24 && Math.abs(g - sc[1]) <= 24 && Math.abs(b - sc[2]) <= 24) return 0;
      }
    }

    const lum = (r * 77 + g * 150 + b * 29) >> 8;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const sat = max === 0 ? 0 : (max - min) / max;

    // 1. 全浅色通用自适应
    if (ctx.generalLight && lum >= ctx.lumCutoff && sat <= 0.38) return 1;

    // 2. 匹配预设色卡
    for (let j = 0; j < ctx.activePresets.length; j++) {
      const pc = ctx.activePresets[j];
      if ((r - pc[0]) ** 2 + (g - pc[1]) ** 2 + (b - pc[2]) ** 2 <= ctx.toleranceSq) return 1;
    }
    // 3. 匹配自定义色图选色
    const customRgb = ctx.customRgb;
    if (customRgb && (r - customRgb[0]) ** 2 + (g - customRgb[1]) ** 2 + (b - customRgb[2]) ** 2 <= ctx.toleranceSq) return 1;

    return 0;
  }

  function evaluateImagePixelStats(data, s = state) {
    const areaThreshold = (s.imgAreaThreshold || 48) / 100;
    const ctx = buildLightTestCtx(s);

    let lightCount = 0;
    let opaqueCount = 0;

    for (let i = 0; i < data.length; i += 4) {
      const cls = classifyLightPixel(data[i], data[i + 1], data[i + 2], data[i + 3], ctx);
      if (cls === -1) continue; // 透明像素: 不计入 opaqueCount
      opaqueCount++;
      if (cls === 1) lightCount++;
    }

    // v4.5: 返回统计 (lightRatio = 亮像素/不透明像素) —— 自动反色的"白底主导"证据
    if (opaqueCount < 8) return { isLight: false, lightRatio: 0 };
    const lightRatio = lightCount / opaqueCount;
    return { isLight: lightRatio >= areaThreshold, lightRatio };
  }

  // 兼容导出契约 (window.__svi.evaluateImagePixels): 只返回布尔判定
  function evaluateImagePixels(data, s = state) {
    return evaluateImagePixelStats(data, s).isLight;
  }

  // 将任意可绘制对象 (img/video/bitmap) 采样为像素数据; 跨域污染时抛错
  function sampleDrawable(drawable, size = 8) {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(drawable, 0, 0, size, size);
    const imgData = ctx.getImageData(0, 0, size, size);
    const d = imgData.data;
    let opaqueCount = 0;
    for (let i = 3; i < d.length; i += 4) {
      if (d[i] >= 64) opaqueCount++;
    }
    return { data: d, opaqueCount };
  }

  // blob 解码: createImageBitmap (独立 try/catch) 失败时, 临时 <img> + objectURL 兜底 —— star-history/camo 修复核心
  async function decodeBlobSample(blob, size = 16) {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });

    let decoded = false;
    if (typeof createImageBitmap === 'function') {
      try {
        const bitmap = await createImageBitmap(blob);
        try {
          ctx.drawImage(bitmap, 0, 0, size, size);
          decoded = true;
        } finally {
          if (bitmap && typeof bitmap.close === 'function') bitmap.close();
        }
      } catch (e) {
        // Chrome 对很多 SVG blob (尤其是无固有尺寸的) 会拒绝 createImageBitmap,
        // 这里必须吞掉异常, 让下方临时 <img> 解码链继续执行
        decoded = false;
      }
    }

    if (!decoded) {
      const objUrl = URL.createObjectURL(blob);
      try {
        const tempImg = await new Promise((resolve, reject) => {
          const im = new Image();
          im.onload = () => resolve(im);
          im.onerror = () => reject(new Error('Temp img decode failed'));
          im.src = objUrl;
        });
        ctx.drawImage(tempImg, 0, 0, size, size);
      } finally {
        URL.revokeObjectURL(objUrl);
      }
    }

    const imgData = ctx.getImageData(0, 0, size, size);
    const d = imgData.data;
    let opaqueCount = 0;
    for (let i = 3; i < d.length; i += 4) {
      if (d[i] >= 64) opaqueCount++;
    }
    return { data: d, opaqueCount };
  }

  // v4.3: 不透明像素平均亮度 (0~255, -1=无不透明像素) —— 反色决策的证据强度 (sanity 门用)
  function meanLuminance(data) {
    let sum = 0;
    let n = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] <= 128) continue;
      sum += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
      n++;
    }
    return n ? sum / n : -1;
  }

  // 统一解码链: 本地采样 → 跨域污染或空白采样 (SVG/alpha 嫌疑) → blob 回退 (GM/fetch → 嵌套解码)
  // v6.0: 第 4 参 wantGrid —— 区域分割启用时以 regionGridN 采样, 并在返回值上附带逐格判定网格。
  //   缺省 false 时采样尺寸与分母**完全不变** (本地 8 / blob 16), 与 v5.0.0 行为逐字节一致。
  async function analyzeSrc(src, drawable, prefsState = state, wantGrid = false) {
    // 网格模式下的采样尺寸 (state.regionGridN 已由 loadState 钳制到 8~32)
    const gridN = wantGrid ? Math.max(8, Math.min(32, Math.round(state.regionGridN || 16))) : 0;
    const localSize = gridN || 8;
    const blobSize = gridN || 16;

    let sample = null;
    // v6.0: 失败根因 (fail) 与 ok 一起返回 —— 区域分割的契约要求降级原因**显式可观测**
    //   (design §10 / 不变量 I4)。对既有调用方零影响 (它们只看 ok)。
    //   优先级: taint (污染画布) > no-pixels (没有可用像素) > cross-origin (无可采样元素) > decode。
    let localFail = '';
    if (drawable) {
      try {
        sample = sampleDrawable(drawable, localSize);
      } catch (e) {
        sample = null; // SecurityError / tainted canvas
        localFail = 'taint';
      }
      if (!sample) localFail = localFail || 'cross-origin';
      else if (sample.opaqueCount < 8) localFail = 'no-pixels';
    } else {
      localFail = 'cross-origin';
    }

    if (sample && sample.opaqueCount >= 8) {
      const st = evaluateImagePixelStats(sample.data, prefsState);
      const out = { ok: true, isLight: st.isLight, lightRatio: st.lightRatio, meanLum: meanLuminance(sample.data), opaqueRatio: sample.opaqueCount / (localSize * localSize), viaFallback: false };
      if (gridN) {
        const g = regionCellGrid(sample.data, gridN, prefsState);
        out.grid = { gw: gridN, gh: gridN, cellLight: g.cells, ratio: regionGridRatio(g.cells, g.opaque) };
      }
      return out;
    }

    StatsManager.count('taintFallbacks');
    try {
      const blob = await gmFetchBlob(src);
      const sb = await decodeBlobSample(blob, blobSize);
      if (sb.opaqueCount < 8) return { ok: false, fail: 'no-pixels' };
      const st = evaluateImagePixelStats(sb.data, prefsState);
      const out = { ok: true, isLight: st.isLight, lightRatio: st.lightRatio, meanLum: meanLuminance(sb.data), opaqueRatio: sb.opaqueCount / (blobSize * blobSize), viaFallback: true };
      if (gridN) {
        const g = regionCellGrid(sb.data, gridN, prefsState);
        out.grid = { gw: gridN, gh: gridN, cellLight: g.cells, ratio: regionGridRatio(g.cells, g.opaque) };
      }
      return out;
    } catch (e) {
      // file:// 页面且本地文件访问被拦 → 记录一次性 UI 提示 (不崩溃, 优雅降级)
      try {
        if (location.protocol === 'file:') runtime.fileAccessBlocked = true;
      } catch (e2) { /* ignore */ }
      return { ok: false, fail: localFail || 'decode' };
    }
  }

  // 特效解码: 以图片自然分辨率解码到离屏 canvas (上限 maxDim 4096; 超限缩放), 供逐像素变换
  // 跨域污染时回退 GM blob 全尺寸解码链; 失败返回 null (调用方回退 CSS 全滤镜)
  async function decodeToCanvas(drawable, src, maxDim) {
    const cap = maxDim || 4096;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;

    let nw = 0;
    let nh = 0;
    try {
      nw = (drawable && (drawable.naturalWidth || drawable.videoWidth || drawable.width)) || 0;
      nh = (drawable && (drawable.naturalHeight || drawable.videoHeight || drawable.height)) || 0;
    } catch (e) { /* ignore */ }

    if (nw > 0 && nh > 0) {
      const scale = Math.min(1, cap / nw, cap / nh);
      canvas.width = Math.max(1, Math.round(nw * scale));
      canvas.height = Math.max(1, Math.round(nh * scale));
      try {
        ctx.drawImage(drawable, 0, 0, canvas.width, canvas.height);
        return { canvas, ctx };
      } catch (e) {
        // tainted: 走 blob 解码链
      }
    }

    // blob 全尺寸解码 (跨域 / 自然尺寸未知)
    try {
      const blob = await gmFetchBlob(src);
      const objUrl = URL.createObjectURL(blob);
      try {
        const tempImg = await new Promise((resolve, reject) => {
          const im = new Image();
          im.onload = () => resolve(im);
          im.onerror = () => reject(new Error('decode failed'));
          im.src = objUrl;
        });
        const bw = tempImg.naturalWidth || 0;
        const bh = tempImg.naturalHeight || 0;
        if (!bw || !bh) return null;
        const scale = Math.min(1, cap / bw, cap / bh);
        canvas.width = Math.max(1, Math.round(bw * scale));
        canvas.height = Math.max(1, Math.round(bh * scale));
        ctx.drawImage(tempImg, 0, 0, canvas.width, canvas.height);
        return { canvas, ctx };
      } finally {
        URL.revokeObjectURL(objUrl);
      }
    } catch (e) {
      try {
        if (location.protocol === 'file:') runtime.fileAccessBlocked = true;
      } catch (e2) { /* ignore */ }
      return null;
    }
  }

  // 智能小元素屏蔽判定 (p0, 纯函数, 输入为普通对象便于单测)
  function classifySmallElement(info) {
    const w = info.w | 0;
    const h = info.h | 0;
    const maxDim = Math.max(w, h);

    // 1. 元数据图标特征 (头像/表情/验证码等) → 跳过; 例外: 正文上下文且渲染尺寸 ≥ 48px
    if (META_ICON_RE.test(info.meta || '') && !(info.isContentContext && maxDim >= 48)) {
      return { skip: true, reason: 'meta-icon' };
    }

    // 2. 小尺寸 + (同 src 重复 ≥ 3 次 或 处于导航/页头/图标等页面骨架上下文) → 跳过
    if (w > 0 && h > 0 && maxDim < 96) {
      const repeated = (info.srcOccurrences | 0) >= 3;
      const chrome = !info.isContentContext && !!info.isChromeContext;
      if (repeated) return { skip: true, reason: 'repeated-small' };
      if (chrome) return { skip: true, reason: 'chrome-small' };
    }

    // 3. 尺寸硬门槛 (正文上下文也不豁免)
    if ((w > 0 && w < 24) || (h > 0 && h < 24)) {
      return { skip: true, reason: 'tiny' };
    }
    const min = info.minImgSize || 48;
    if (w > 0 && h > 0 && w < min && h < min) {
      return { skip: true, reason: 'below-min' };
    }

    return { skip: false, reason: 'ok' };
  }

  // 从真实媒体元素构建 classifySmallElement 的输入 (img / SVG image / input[type=image])
  function buildClassifyInfo(img, srcCountMap) {
    const src = getMediaSrc(img);
    let meta = '';
    try {
      const cls = (typeof img.className === 'string')
        ? img.className
        : (img.className && img.className.baseVal !== undefined ? img.className.baseVal : '');
      meta = (cls + ' ' + (img.id || '') + ' ' + (img.alt || '') + ' ' + (img.getAttribute('role') || '')).toLowerCase();
    } catch (e) { /* ignore */ }
    // v4.5: URL 路径段并入元数据 (如 /avatars/xxx) —— 头像目录是比 class 更可靠的特征
    try {
      const u = new URL(src, location.href);
      meta += ' ' + u.pathname.toLowerCase();
    } catch (e) { /* ignore */ }

    const size = mediaClientSize(img);
    const w = size[0];
    const h = size[1];

    let isContent = false;
    let isChrome = false;
    try { isContent = !!closestContextHit(img, CONTENT_CONTEXT_SELECTOR); } catch (e) { /* ignore */ }
    try { isChrome = !!closestContextHit(img, CHROME_CONTEXT_SELECTOR); } catch (e) { /* ignore */ }

    // v3.1 R4: 策略门所需的扩展上下文 (每次决策对当前 DOM 快照计算一次, 与决策一同缓存,
    // 后续 DOM 变化绝不翻转已定决策 —— F3 修复的核心约束)
    const extChrome = detectChromeContext(img);
    const gridSiblings = detectGridSiblings(img);

    return {
      w: w || 0,
      h: h || 0,
      meta,
      srcOccurrences: (src && srcCountMap && srcCountMap.get(src)) || (src ? 1 : 0),
      isContentContext: isContent,
      isChromeContext: isChrome,
      minImgSize: state.minImgSize || 48,
      // v3.1 扩展字段 (passesImagePolicy 输入)
      maxDim: Math.max(w || 0, h || 0),
      contentContext: isContent,
      chromeContext: isChrome || extChrome,
      gridSiblings,
      policy: state.imagePolicy || 'balanced',
    };
  }

  // —— v0.6.7: 封面/骨架豁免 (纯函数, 单测契约) ——
  // 这是 passesImagePolicy 的**结构性**子集: 只取"内容上下文 / 网格贴图 / 页面骨架"三条判据,
  // 刻意**不含**尺寸与策略档位 —— 背景图路径的尺寸语义与 <img> 不同 (评论缩略图刻意要反,
  // 见站点档案 bgImageSelectors)。
  //
  // **为什么必须是单一实现点**: 背景图引擎原只有一道 ≥32×32 尺寸门, 于是同一张浅色图
  // 用 <img> 渲染会被判"封面→跳过", 用 background-image 渲染却按像素亮暗直接反色 ——
  // 两条路径各写一份策略必然漂移, 那就是"B站收藏夹/播放列表封面被整张反色"的根因
  // (卡片封面、网格缩略图、页面骨架装饰在中文站点普遍用 background-image 渲染)。
  function passesCoverGuard(info) {
    if (!info) return true;
    if (info.contentContext) return true;            // 正文上下文放行 (与 passesImagePolicy 同序)
    if ((info.gridSiblings | 0) >= 4) return false;  // 网格重复贴图
    if (info.chromeContext) return false;            // 页面骨架 / 卡片 / 封面容器
    return true;
  }

  // —— v3.1 R4: 智能图片策略 (纯函数, 导出 window.__svi 供单测) ——
  // 输入 info: { maxDim, contentContext, chromeContext, gridSiblings, policy }
  // - aggressive  : v3.0 行为 (仅 classifySmallElement 尺寸门, 策略恒通过)
  // - conservative: 正文上下文 OR maxDim ≥ 200
  // - balanced    : 正文上下文 OR (maxDim ≥ 96 且 通过封面/骨架豁免)
  function passesImagePolicy(info) {
    const policy = (info && info.policy) || 'balanced';
    if (policy === 'aggressive') return true;
    if (info.contentContext) return true;
    const maxDim = Math.max((info.maxDim | 0), 0);
    if (policy === 'conservative') return maxDim >= 200;
    // balanced —— 结构性三条统一委托 passesCoverGuard (唯一定义处)
    if (maxDim < 96) return false;
    return passesCoverGuard(info);
  }

  // —— 0.7.0 通用视觉与语义先验 (零名单、零网站类名依赖，导出 window.__svi 供单测) ——
  // 替代「手写网站/选择器决策树」：仅凭几何比例、圆角、HTML 标准语义容器与媒体类型给出软先验。
  // 返回 { hint: 'protect' | 'diagram' | 'neutral', score: number, reason: string }
  function genericMediaPrior(el) {
    if (!el || el.nodeType !== 1) return { hint: 'neutral', score: 0, reason: 'no-el' };
    try {
      const tag = String(el.tagName || '').toLowerCase();
      const size = mediaClientSize(el);
      const w = size[0] || Number(el.naturalWidth) || 0;
      const h = size[1] || Number(el.naturalHeight) || 0;
      const maxDim = Math.max(w, h);
      const ratio = (w > 0 && h > 0) ? (w / h) : 1;
      // 1) 圆形小/中图 (头像特征): 几乎正方形 + 高圆角
      if (maxDim > 0 && maxDim <= 180 && ratio >= 0.8 && ratio <= 1.25) {
        try {
          const cs = typeof window !== 'undefined' && window.getComputedStyle ? window.getComputedStyle(el) : null;
          if (cs && cs.borderRadius) {
            const br = String(cs.borderRadius);
            const pct = br.match(/([0-9.]+)%/);
            const px = br.match(/([0-9.]+)px/);
            if ((pct && parseFloat(pct[1]) >= 45) || (px && maxDim > 0 && parseFloat(px[1]) >= maxDim * 0.42)) {
              return { hint: 'protect', score: -0.6, reason: 'round-avatar' };
            }
          }
        } catch (e) { /* ignore */ }
      }
      // 2) 极小图标
      if (maxDim > 0 && maxDim < 32) {
        return { hint: 'protect', score: -0.5, reason: 'tiny-icon' };
      }
      // 3) 语义文档容器内的矢量图 / 中大图 (架构图、公式、论文插图)
      const inDoc = !!(el.closest && el.closest('article, main, pre, figure, code, [role="article"], [role="main"]'));
      if (tag === 'svg' && maxDim >= 64) {
        return { hint: 'diagram', score: inDoc ? 0.7 : 0.4, reason: inDoc ? 'doc-svg' : 'large-svg' };
      }
      if (inDoc && maxDim >= 180) {
        return { hint: 'diagram', score: 0.45, reason: 'doc-figure' };
      }
      return { hint: 'neutral', score: 0, reason: 'none' };
    } catch (e) {
      return { hint: 'neutral', score: 0, reason: 'err' };
    }
  }

  // 网格分组计数 (纯函数, 导出单测): 同父容器内同标签且尺寸 ±8px 的元素分组计数 (含自身);
  // siblings: [{ w, h, tag }] —— ownTag 与 w/h 由 DOM 包装层 (detectGridSiblings) 提供
  function countGridGroup(ownW, ownH, ownTag, siblings) {
    if (!ownW || !ownH) return 0;
    let count = 1;
    const list = Array.isArray(siblings) ? siblings : [];
    for (const s of list) {
      if (!s || s.tag !== ownTag) continue;
      const w = s.w | 0;
      const h = s.h | 0;
      if (!w || !h) continue;
      if (Math.abs(w - ownW) <= 8 && Math.abs(h - ownH) <= 8) count++;
    }
    return count;
  }

  // 网格重复检测 (DOM 包装): 同一父容器内同标签同尺寸兄弟 ≥4 → 网格贴图
  // (设计 §4 字面语义: 仅统计同父同级; 卡片结构 (a>img 封面) 由 chrome-context 启发式覆盖)
  function detectGridSiblings(el) {
    try {
      if (!el || !el.parentElement) return 0;
      const size = mediaClientSize(el);
      if (!size[0] || !size[1]) return 0;
      const tag = String(el.tagName || '').toUpperCase();
      let count = 1;
      const kids = el.parentElement.children || [];
      for (const sib of kids) {
        if (!sib || sib === el) continue;
        if (String(sib.tagName || '').toUpperCase() !== tag) continue;
        const s = mediaClientSize(sib);
        if (s[0] && s[1] && Math.abs(s[0] - size[0]) <= 8 && Math.abs(s[1] - size[1]) <= 8) count++;
      }
      return count;
    } catch (e) {
      return 0;
    }
  }

  // chrome-context 扩展检测 (v3.1, 不用 :has): 基础骨架选择器之外,
  // 追加 卡片/封面类名提示 ([class*="card"]/["cover"]) 与 单图链接锚 (a 仅包裹一张媒体图) 模式;
  // 仅作用于策略门 (classifySmallElement 的 chrome-small 判定维持 v3.0 基础选择器语义, 零回归)
  function detectChromeContext(el) {
    try { if (closestContextHit(el, CHROME_CONTEXT_SELECTOR)) return true; } catch (e) { /* ignore */ }
    try {
      let node = el.parentElement;
      let hops = 0;
      while (node && node !== document.body && node !== document.documentElement && hops < 6) {
        hops++;
        const cls = (typeof node.className === 'string')
          ? node.className
          : (node.className && node.className.baseVal !== undefined ? node.className.baseVal : '');
        const hint = String(cls || '') + ' ' + String(node.id || '');
        if (/card|cover/i.test(hint)) return true;
        if (node.tagName && String(node.tagName).toUpperCase() === 'A') {
          let mediaCount = 0;
          let childCount = 0;
          const kids = node.children || [];
          childCount = kids.length;
          for (const k of kids) {
            const t = String((k && k.tagName) || '').toUpperCase();
            if (t === 'IMG' || t === 'SVG' || t === 'IMAGE' || t === 'CANVAS' || t === 'VIDEO' || t === 'PICTURE' || t === 'SOURCE') mediaCount++;
          }
          if (childCount === 1 && mediaCount === 1) return true; // a > img:only-child 封面链接
        }
        node = node.parentElement;
      }
    } catch (e) { /* ignore */ }
    return false;
  }

  // 背景图侧的守卫输入 (buildClassifyInfo 的兄弟, 纯读取 + 与 <img> 路径同源复用检测器)。
  // 刻意只喂 passesCoverGuard 真正读的字段, **不**复用 classifySmallElement 的全部门 ——
  // tiny / below-min / repeated-small 会改变背景图既有行为 (评论缩略图刻意要反), 属另一件事。
  // meta 并入背景 URL 的路径段: 头像目录 (/face/、/avatar/) 是比 class 更可靠的特征。
  function buildBgGuardInfo(el, url) {
    let content = false;
    let chrome = false;
    let grid = 0;
    let meta = '';
    try { content = !!closestContextHit(el, CONTENT_CONTEXT_SELECTOR); } catch (e) { /* ignore */ }
    try { chrome = detectChromeContext(el); } catch (e) { /* ignore */ }
    try { grid = detectGridSiblings(el); } catch (e) { grid = 0; }
    try {
      const cls = (typeof el.className === 'string')
        ? el.className
        : (el.className && el.className.baseVal !== undefined ? el.className.baseVal : '');
      meta = (String(cls || '') + ' ' + String(el.id || '')).toLowerCase();
    } catch (e) { /* ignore */ }
    try {
      // URL 路径段并入元数据 —— 与 buildClassifyInfo 同源手法: /face/、/avatars/ 这类
      // 目录特征是比 class 更可靠的头像证据 (B站头像正是 background-image)。
      meta += ' ' + new URL(url || '', location.href).pathname.toLowerCase();
    } catch (e) { /* ignore */ }
    return {
      contentContext: content,
      chromeContext: chrome,
      gridSiblings: grid,
      metaIcon: META_ICON_RE.test(meta),
    };
  }

  // 跳过原因中文映射 (当前页媒体面板展示用)
  const SKIP_REASON_ZH = {
    'meta-icon': '头像/图标',
    'repeated-small': '重复小图',
    'chrome-small': '页面骨架小图',
    'tiny': '尺寸过小',
    'below-min': '低于最小尺寸',
    'favicon': 'favicon',
    'policy': '策略跳过',
    'analysis-failed': '分析失败',
    'bg-cover': '封面/骨架（保持原样）',
  };

  // 合并站点级原色屏蔽后的求值偏好快照
  function getEvalPrefs() {
    const profile = getSiteProfile();
    let out = state;
    if (profile.shieldColors && profile.shieldColors.length) {
      out = Object.assign({}, out, { shieldColors: profile.shieldColors });
    }
    // v5.3: 站点级阈值覆盖 (阈值自校准写入) —— 缺省时保持全局值, 不额外分配
    if (typeof profile.imgLumCutoff === 'number' || typeof profile.imgAreaThreshold === 'number'
      || typeof profile.imgTolerance === 'number') {
      out = Object.assign({}, out, {
        imgLumCutoff: typeof profile.imgLumCutoff === 'number' ? profile.imgLumCutoff : out.imgLumCutoff,
        imgAreaThreshold: typeof profile.imgAreaThreshold === 'number' ? profile.imgAreaThreshold : out.imgAreaThreshold,
        imgTolerance: typeof profile.imgTolerance === 'number' ? profile.imgTolerance : out.imgTolerance,
      });
    }
    return out;
  }

  // ==========================================
  // 12.5 v6.0 区域分割内核 (任务 v6-1) —— 掩码契约 + 构造 / 校验 / 纯函数骨架
  //   本片只落地「契约与骨架」: 不接任何调用点、不渲染、不改 DOM 观感、不新增属性写入。
  //   契约冻结后由 v6-2 (渲染层) 与 v6-3 (纠正回路) 消费; 两者**不得**重新实现分割。
  //   设计依据: .trellis/tasks/09-25-v6-auto-region/design.md §3 契约 / §4 管线 / §5 双门
  //
  //   为什么放在像素管线段: 区域判定的输入就是这一段的采样与双特征口径。v5.4 契约要求
  //   「两条采样路径必须共用同一判定函数」, 故本段只做**局部化**, 不新建判定路径,
  //   也不新建第二条解码链; 双特征口径一律经 getEvalPrefs() 读取 (图片路径的唯一读取点,
  //   含站点级阈值覆盖透传 —— 「透了才生效」)。
  // ==========================================

  // 契约版本 —— 消费方必须校验; 版本不符视为不可用 (降级为整图判定)
  const REGION_MASK_VERSION = 1;

  // 面积门的默认值 —— 同时是**双门阈值的来源**: 抠掉的量连「最小特征块」都不到时,
  //   既不值得进分割, 也不值得挂掩码层。故 双门上界 = 1 - 本值, 双门下界 = 本值。
  const REGION_MIN_AREA_RATIO = 0.03;

  // 区域分割参数默认值 —— **单一真源** (v6-3 的「一键回滚到默认参数」即回滚到本对象)
  //   注意: 这些默认值必须与 DEFAULT_PREFS.region* 及 loadState 的钳制默认一致;
  //   loadState 侧刻意内联字面量以避开 TDZ, 故三处的一致性由 test.js 断言把关。
  const REGION_DEFAULTS = {
    gridN: 16,            // 降采样网格 N×N (8 ~ 32)
    minAreaRatio: REGION_MIN_AREA_RATIO, // 最小连通域面积门 (D3「保守大块」: 占全图比例)
    kRects: 3,            // 矢量快路径的矩形数上限 K
    // 双门阈值 —— **不用 0.90/0.10**, 用 0.97/0.03。理由与实测 (2026-09-25 裁决, implement.md 偏离 7):
    //   ① 门 1 量的是「整图有多单色」, 但它真正要问的是「有没有值得分割的东西」——
    //      嵌入内容只要 ≥3% 就该被保原色, 而 0.90 让「浅色占比 0.902 的图」(= 一块 9.8% 的
    //      彩色插图/logo/二维码) 在进分割前就被短路成整图反色, 正是 PRD 背景点名要防的事。
    //      实测: 16×16、浅底 + 5×5 嵌入块 → 浅色占比 0.902 ≥ 0.90 → 门 1 直接整图反色。
    //   ② 门 2 量的是「抠掉了多少」, 与门 1 不同量, 但**同一个数值口径**: 抠掉的量 < 最小特征块
    //      ⟺ 一格都没抠掉 (因为任何存活的特征块都 ≥ 面积门)。所以两门用同一对阈值是自洽的。
    //   ③ 与面积门硬耦合 (1 - minAreaRatio), 改一处即两处同步 —— 杜绝两个 0.97 各自漂移。
    //   代价: 浅色占比 0.90~0.97 的图会多付一次 N×N 分割 (实测见 test.js 的 v6.0 阶段 3 bench,
    //   16×16 量级远低于内部 16ms 预算)。若实测证明该代价不可接受, 改这两个数即可回退。
    wholeRatioHigh: 1 - REGION_MIN_AREA_RATIO,   // 门 1 上侧: 整图浅色占比 ≥ 此值 → 直接整图反色
    wholeRatioLow: REGION_MIN_AREA_RATIO,        // 门 1 下侧: ≤ 此值 → 直接不反色
    segmentRatioHigh: 1 - REGION_MIN_AREA_RATIO, // 门 2 上侧: 抠除后覆盖率 ≥ 此值 → 退回整图反色
    segmentRatioLow: REGION_MIN_AREA_RATIO,      // 门 2 下侧: ≤ 此值 → 退回不反色
  };

  // 精确矩形分解的搜索节点预算 (性能护栏, 不是可调参数, 故不进 REGION_DEFAULTS)。
  //   触顶的唯一后果是**退到位图表达** (慢一点点, 但正确性不变) —— 绝不产出错误掩码。
  const REGION_RECT_NODE_BUDGET = 4096;

  // 单图掩码构建的内部时限 (同上: 安全阀, 不是用户参数)。
  //   超时的后果是**退化为整图判定** (design §10 budget 行), 由 regionMaskTake 落实。
  const REGION_BUILD_BUDGET_MS = 16;

  // 合法来源集合 (契约 §3 的 source 字段)
  const REGION_SOURCES = { region: 1, whole: 1, none: 1, degraded: 1 };

  // data (逐格 0/1) 的 1 占比 —— coverage 的**唯一**算法, 保证不变量 I6
  function regionCoverage(data) {
    if (!data || !data.length) return 0;
    let n = 0;
    for (let i = 0; i < data.length; i++) { if (data[i]) n++; }
    return n / data.length;
  }

  // 把 N×N 采样切成 N×N 格, 逐格跑**同一套**单像素谓词 —— 区域分割的判定输入。
  //   每格 = 一个降采样像素。由于 drawImage 的降采样是**区域平均**, 每格代表源图的一小块
  //   而不是单点采样, 因此逐格判定是有意义的 (这也是为什么逐格不需要再自己算占比)。
  //
  //   为什么直接调 classifyLightPixel 而不是 evaluateImagePixelStats:
  //   后者的 `opaqueCount < 8` 是**聚合级**策略守卫 (整图样本太少不足以判定), **不是谓词
  //   的一部分**。拿它做逐格判定会让每一格都返回 isLight:false (单像素 opaqueCount 恒为 1)。
  //   共用谓词本体才是规范 v5.4 §2 说的「同源」。
  //
  //   返回 { cells, opaque } —— opaque 是**不透明**格数, 与整图口径一致地当分母。
  function regionCellGrid(data, size, prefsState) {
    const ctx = buildLightTestCtx(prefsState || state);
    const cells = new Uint8Array(size * size);
    let opaque = 0;
    for (let i = 0; i < cells.length; i++) {
      const o = i * 4;
      const cls = classifyLightPixel(data[o], data[o + 1], data[o + 2], data[o + 3], ctx);
      if (cls === -1) continue; // 透明格: 与整图口径一致, 不计入不透明
      opaque++;
      if (cls === 1) cells[i] = 1;
    }
    return { cells: cells, opaque: opaque };
  }

  // 网格的整图浅色占比 —— 与 evaluateImagePixelStats 的 lightRatio **同口径**
  //   (分母是**不透明**格数, 不是总格数; 用总格数会让含透明区的图系统性偏低)。
  function regionGridRatio(cells, opaque) {
    if (!opaque || !cells || !cells.length) return 0;
    let light = 0;
    for (let i = 0; i < cells.length; i++) { if (cells[i]) light++; }
    return light / opaque;
  }

  // ---- 形态学 (3×3, 8 邻域) ----
  //   网格只有 8×8 ~ 32×32 量级 (≤1024 格), 直接在小 Uint8Array 上做, 成本可忽略。
  //   邻接度必须与 regionComponents 保持一致 (都用 8 邻域) —— 否则"先开后连"的语义会拧:
  //   开运算按 8 邻域拆掉的东西, 可能按 4 邻域本来就断开, 面积门就会算错。
  function regionDilate(cells, gw, gh) {
    const out = new Uint8Array(cells.length);
    for (let y = 0; y < gh; y++) {
      for (let x = 0; x < gw; x++) {
        if (!cells[y * gw + x]) continue;
        for (let dy = -1; dy <= 1; dy++) {
          const yy = y + dy;
          if (yy < 0 || yy >= gh) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx;
            if (xx < 0 || xx >= gw) continue;
            out[yy * gw + xx] = 1;
          }
        }
      }
    }
    return out;
  }

  // 腐蚀: **边界复制** (越界取最近的边缘格), 不是按背景处理。
  //   为什么: 按背景处理会让触边对象被收缩, 而在 close = erode(dilate(...)) 里会造出一圈
  //   0 值边界环 —— 那一环面积够大 (16×16 下 60 格) 会被面积门当成"特征大块"抠掉,
  //   后果是**图片最外一圈永远不被反色** (白底幻灯片会出现一圈白框)。实测抓到, 见
  //   test.js 的形态学断言。掩码语义上图片边缘不是"背景", 边缘格就是边界, 复制是正确的
  //   有限域约定 (等同 scipy.ndimage 的 mode='nearest')。
  function regionErode(cells, gw, gh) {
    const out = new Uint8Array(cells.length);
    for (let y = 0; y < gh; y++) {
      for (let x = 0; x < gw; x++) {
        let all = 1;
        for (let dy = -1; dy <= 1 && all; dy++) {
          const yy = Math.min(gh - 1, Math.max(0, y + dy));
          for (let dx = -1; dx <= 1; dx++) {
            const xx = Math.min(gw - 1, Math.max(0, x + dx));
            if (!cells[yy * gw + xx]) { all = 0; break; }
          }
        }
        out[y * gw + x] = all;
      }
    }
    return out;
  }

  function regionClose(cells, gw, gh) { return regionErode(regionDilate(cells, gw, gh), gw, gh); }
  function regionOpen(cells, gw, gh) { return regionDilate(regionErode(cells, gw, gh), gw, gh); }

  // 连通域标记 (8 邻域)。返回 [{ idx: number[], area: number }], 只含值等于 target 的连通域。
  //   用显式队列的迭代 BFS —— 网格上限 1024 格, 递归会爆栈。
  function regionComponents(cells, target, gw, gh) {
    const seen = new Uint8Array(cells.length);
    const queue = new Int32Array(cells.length);
    const comps = [];
    for (let s = 0; s < cells.length; s++) {
      if (seen[s] || cells[s] !== target) continue;
      let head = 0;
      let tail = 0;
      queue[tail++] = s;
      seen[s] = 1;
      const idx = [];
      while (head < tail) {
        const i = queue[head++];
        idx.push(i);
        const x = i % gw;
        const y = (i / gw) | 0;
        for (let dy = -1; dy <= 1; dy++) {
          const yy = y + dy;
          if (yy < 0 || yy >= gh) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx;
            if (xx < 0 || xx >= gw) continue;
            const j = yy * gw + xx;
            if (seen[j] || cells[j] !== target) continue;
            seen[j] = 1;
            queue[tail++] = j;
          }
        }
      }
      comps.push({ idx: idx, area: idx.length });
    }
    return comps;
  }

  // 默认方向 (design §4 ④, **不得搞反**) + 面积门。
  //   carve-color (整图偏浅, 主场景): 反色 = 全图 ∖ (面积达标的「非浅色」连通域)
  //   carve-light (整图偏深, 对偶):   反色 = 面积达标的「浅色」连通域
  //
  //   为什么 carve-color 要反过来做 (先找大块再取补, 而不是直接找"该反色的格"):
  //   白底黑字里字与字之间的白缝若被单独识别成区块, 会产生碎裂掩码; 先找大面积彩色/深色块
  //   再取补, 得到的是「大块连续」的反色区域。
  //
  //   面积门的语义 = 「小块跟随邻域多数」: 面积不足的特征块**不进** big 表, 于是 carve-color 里
  //   它们跟着多数走(被反色), carve-light 里也跟多数走(不被反色)。不需要单独再写一遍跟随逻辑。
  function regionCarve(cells, gw, gh, opts) {
    const o = opts || REGION_DEFAULTS;
    const ratio = regionCoverage(cells);
    const polarity = ratio > 0.5 ? 'carve-color' : 'carve-light';
    const minArea = Math.max(1, Math.round(o.minAreaRatio * gw * gh));

    // 特征集 F —— **形态学必须施加在"要被连通域分析的那个集合"上**, 而不是笼统地施加在 cells 上。
    //   carve-color 分析的是「非浅色」集, carve-light 分析的是「浅色」集。
    //   (初版把 close→open 施加在 cells 上: 对 carve-light 恰好等价, 对 carve-color 是**反的** ——
    //    open 侵蚀浅色集反而制造出更多非浅色格, 等于把噪点喂给面积门。)
    const F = new Uint8Array(cells.length);
    if (polarity === 'carve-color') {
      for (let i = 0; i < F.length; i++) F[i] = cells[i] ? 0 : 1;
    } else {
      for (let i = 0; i < F.length; i++) F[i] = cells[i] ? 1 : 0;
    }

    // **先开后闭** (2026-09-25 用户裁决, implement.md 偏离 5): 开运算(去细碎/细线) → 闭运算(填小洞)。
    //   顺序不可颠倒的原因, 实测教训 (原设计写的是「先闭后开」, 是错的):
    //   闭运算的第一步是**膨胀**, 它会把行距 ≤2 格的多条 1 格厚文字带合并成一条实心带,
    //   之后的开运算只能腐蚀不能拆开 —— 结果是「白底黑字整片文字区」被当成一个大特征块抠掉,
    //   文字保持原色 → 整图反色后白字印在白底上(实为深底) → **文字消失**。
    //   实测数据: 16×16 网格, 5 条 1 格厚文字带 → 先闭后开被抠 60/60; 先开后闭被抠 0/60。
    //   先开后闭还让下面那句「厚度门挡细笔划」**真的成立** (先闭后开时它只是注释里的一厢情愿):
    const work = regionClose(regionOpen(F, gw, gh), gw, gh);

    const big = new Uint8Array(cells.length);
    const comps = regionComponents(work, 1, gw, gh);
    for (let c = 0; c < comps.length; c++) {
      if (comps[c].area < minArea) continue;
      const idx = comps[c].idx;
      for (let k = 0; k < idx.length; k++) big[idx[k]] = 1;
    }

    const data = new Uint8Array(cells.length);
    if (polarity === 'carve-color') {
      for (let i = 0; i < data.length; i++) data[i] = big[i] ? 0 : 1; // 反色 = 全图 ∖ 大块
    } else {
      for (let i = 0; i < data.length; i++) data[i] = big[i] ? 1 : 0; // 反色 = 只有大块
    }
    return { data: data, polarity: polarity, minArea: minArea, feature: F };
  }

  // ---- 表达选择 (契约 §6 / R6) ----

  // 精确矩形铺满: 用 ≤ kMax 个**互不相交**的矩形把 set 恰好铺满 (并集 === set, 一格不多不少)。
  //   返回矩形数组 [{x,y,w,h}] (格坐标) 或 null (铺不出来 / 超预算)。
  //
  //   为什么必须**互不相交**: 消费方用 clip-path 的多边形 / mask-image 的矩形叠加渲染,
  //   重叠子路径在 nonzero 与 evenodd 两种填充规则下语义分叉 (可能互相抵消), 互不相交就没有二义性。
  //   为什么必须**精确**: R6 的 AC 要求「两种表达在同一掩码上的渲染结果像素级等价」, 而
  //   design §6 原稿的「面积偏差 < 2% 容差即认为等价」是**近似**——近似不可能像素级等价,
  //   二者只能取一。取 PRD 的 AC, 故本实现只做精确分解 (见 implement.md 偏离 8)。
  //
  //   算法 (为什么枢轴一定是矩形左上角): 每次取**行主序第一个未覆盖格**作枢轴。因为:
  //   ① 矩形不含 set 外的格 (精确); ② 互不相交 (已覆盖的格不能再进新矩形);
  //   ③ 行主序在枢轴之前的格要么已覆盖, 要么本来就不在 set 内。
  //   若矩形左上角在枢轴左边 (同一行) → 必然含枢轴左侧那个格 → 它已覆盖 → 违反 ②;
  //   若在枢轴上方 (更早的行) → 整行都在枢轴之前 → 同为已覆盖 → 违反 ②。
  //   故左上角 === 枢轴本身, 候选集只剩「以枢轴为左上、完全落在 set 内的所有矩形」。
  //   深度上限 kMax (默认 3) + 「剩余格数 / 单矩形最大面积」下界剪枝, 网格 ≤1024 格下开销可忽略。
  function regionRectsExact(set, gw, gh, kMax, budget) {
    let remaining = 0;
    for (let i = 0; i < set.length; i++) { if (set[i]) remaining++; }
    if (remaining === 0) return [];
    if (kMax <= 0) return null;

    const pending = Uint8Array.from(set); // 尚未被铺满的目标格
    const rects = [];
    const nodes = { n: 0 };
    const nodeMax = budget || REGION_RECT_NODE_BUDGET;

    function fill(x, y, w, h, val) {
      for (let yy = y; yy < y + h; yy++) {
        const row = yy * gw;
        for (let xx = x; xx < x + w; xx++) pending[row + xx] = val;
      }
    }

    function solve(left) {
      if (left === 0) return true;
      if (rects.length >= kMax) return false;
      if (++nodes.n > nodeMax) return false;

      let pivot = -1;
      for (let i = 0; i < pending.length; i++) { if (pending[i]) { pivot = i; break; } }
      if (pivot < 0) return true;
      const x0 = pivot % gw;
      const y0 = (pivot / gw) | 0;

      // 枚举以枢轴为左上的候选矩形: width[h-1] = 前 h 行都成立的连续宽度
      const width = [];
      const cand = [];
      let maxArea = 0;
      for (let h = 1; y0 + h <= gh; h++) {
        const row = (y0 + h - 1) * gw;
        let w = 0;
        while (x0 + w < gw && pending[row + x0 + w]) w++;
        if (w === 0) break;
        const limit = h === 1 ? w : Math.min(width[h - 2], w);
        width[h - 1] = limit;
        for (let ww = limit; ww >= 1; ww--) { // 大矩形优先: 更早得到少矩形的解
          const area = ww * h;
          if (area > maxArea) maxArea = area;
          cand.push([ww, h, area]);
        }
      }
      if (!cand.length) return false;

      // 下界剪枝: 就算每次都用上最大矩形也铺不完 → 直接失败
      const slots = kMax - rects.length;
      if (Math.ceil(left / maxArea) > slots) return false;

      cand.sort(function (a, b) { return b[2] - a[2]; });
      for (let c = 0; c < cand.length; c++) {
        const w = cand[c][0];
        const h = cand[c][1];
        fill(x0, y0, w, h, 0);
        rects.push({ x: x0, y: y0, w: w, h: h });
        if (solve(left - w * h)) return true;
        rects.pop();
        fill(x0, y0, w, h, 1);
        if (nodes.n > nodeMax) return false;
      }
      return false;
    }

    return solve(remaining) ? rects : null;
  }

  // 掩码 → 渲染就绪表达 (契约 §6 / R6 / 不变量 I7·I8)。
  //   优先试**少数侧** (覆盖率高 → 洞式 holes; 低 → 孤岛式 islands), 失败再试另一侧;
  //   两侧都铺不出来才落位图。这样「整图反色 + 挖一个洞」与「深底 + 圈一块孤岛」都能走矢量快路径,
  //   消费方不需要分支 (只读 expr.kind)。
  function deriveRegionExpr(data, gw, gh, opts) {
    const o = opts || REGION_DEFAULTS;
    const gwv = Math.max(1, Math.round(gw || o.gridN));
    const ghv = Math.max(1, Math.round(gh || gwv));
    const cov = regionCoverage(data);
    // 全反 / 全不反 都能用**零个**矩形精确表达 → 走矢量快路径, 省一次位图解码
    if (cov === 1) return { kind: 'holes', holes: [] };
    if (cov === 0) return { kind: 'islands', polys: [] };

    const kMax = Math.max(0, Math.round(o.kRects != null ? o.kRects : REGION_DEFAULTS.kRects));
    const firstHoles = cov >= 0.5;
    for (let pass = 0; pass < 2; pass++) {
      const wantHoles = pass === 0 ? firstHoles : !firstHoles;
      const set = new Uint8Array(data.length);
      for (let i = 0; i < data.length; i++) {
        set[i] = wantHoles ? (data[i] ? 0 : 1) : (data[i] ? 1 : 0);
      }
      const rects = regionRectsExact(set, gwv, ghv, kMax, o.rectBudget);
      if (rects) {
        // 归一化 0~1 (契约 §3: 与渲染尺寸无关, 供 objectBoundingBox 口径消费)
        const norm = [];
        for (let r = 0; r < rects.length; r++) {
          const q = rects[r];
          norm.push({ x: q.x / gwv, y: q.y / ghv, w: q.w / gwv, h: q.h / ghv });
        }
        return wantHoles ? { kind: 'holes', holes: norm } : { kind: 'islands', polys: norm };
      }
    }

    const bytes = new Uint8Array(data.length);
    for (let i = 0; i < data.length; i++) bytes[i] = data[i] ? 255 : 0;
    return { kind: 'bitmap', bytes: bytes };
  }

  // 构造 RegionMask —— **唯一构造入口**。
  //   data 是权威数据; coverage 与 expr 一律由 data 派生 (调用方不得自己算, 否则 I6/I8 会漂)。
  //   source 语义:
  //     'whole'    整图反色   → data 全 1
  //     'none'     不反色     → data 全 0
  //     'region'   走完分割   → 必须传入 data, 且 coverage 落在 (0,1) 开区间
  //     'degraded' 读不到像素 → 退化为整图结论 + degrade.reason (必填)
  function makeRegionMask(opts) {
    const o = opts || {};
    const gw = Math.max(1, Math.round(o.gw || REGION_DEFAULTS.gridN));
    const gh = Math.max(1, Math.round(o.gh || gw));
    const source = REGION_SOURCES[o.source] ? o.source : 'region';

    let data;
    if (o.data && o.data.length === gw * gh) {
      data = Uint8Array.from(o.data);
    } else {
      data = new Uint8Array(gw * gh);
      if (source === 'whole') data.fill(1);
    }

    let degrade = (o.degrade && typeof o.degrade === 'object')
      ? { reason: String(o.degrade.reason || 'unknown') }
      : null;
    // I4: degraded 必须带原因, 缺失时补一个显式的 'unknown' 而不是静默放行
    if (source === 'degraded' && !degrade) degrade = { reason: 'unknown' };

    return {
      v: REGION_MASK_VERSION,
      key: String(o.key || ''),
      gw: gw,
      gh: gh,
      data: data,
      coverage: regionCoverage(data),
      polarity: o.polarity === 'carve-light' ? 'carve-light' : 'carve-color',
      source: source,
      degrade: degrade,
      expr: o.expr || deriveRegionExpr(data, gw, gh, o.exprOpts),
    };
  }

  // 契约校验 —— 覆盖 design §3.1 的 I0~I7。返回 { ok, errors[] }。
  //   v6-2 / v6-3 消费任何掩码前必须先过这一道 (防契约漂移), 不通过即按降级处理。
  function validateRegionMask(m) {
    const errs = [];
    if (!m || typeof m !== 'object') return { ok: false, errors: ['mask 不是对象'] };
    if (m.v !== REGION_MASK_VERSION) errs.push('I0 契约版本不符: ' + m.v);
    if (!REGION_SOURCES[m.source]) errs.push('I0 source 非法: ' + m.source);
    const gw = m.gw;
    const gh = m.gh;
    if (!Number.isInteger(gw) || !Number.isInteger(gh) || gw <= 0 || gh <= 0) {
      errs.push('I1 网格尺寸非法: ' + gw + 'x' + gh);
    } else if (!(m.data instanceof Uint8Array) || m.data.length !== gw * gh) {
      errs.push('I1 data 长度不等于 gw*gh');
    }
    if (errs.length) return { ok: false, errors: errs };

    const cov = regionCoverage(m.data);
    if (Math.abs(cov - m.coverage) > 1e-9) errs.push('I6 coverage 与 data 不一致');
    if (m.source === 'whole' && cov !== 1) errs.push('I2 whole 要求 data 全 1');
    if (m.source === 'none' && cov !== 0) errs.push('I3 none 要求 data 全 0');
    if (m.source === 'degraded' && !m.degrade) errs.push('I4 degraded 必须带 degrade');
    if (m.source === 'region') {
      if (m.degrade !== null) errs.push('I5 region 不得带 degrade');
      if (!(cov > 0 && cov < 1)) errs.push('I5 region 要求 coverage ∈ (0,1)');
    }
    if (!m.expr || !m.expr.kind) errs.push('I7 expr 缺失');
    else {
      // I7 / I8: 矢量表达必须与 data 严格互译 (矩形并集 === 目标集合, 互不相交)。
      //   这一条是「两种表达渲染结果像素级等价」的**可证明前提** —— 若矢量与 data 已经不一致,
      //   下游再怎么渲染都不可能等价。校验成本 O(格数) ≤ 1024, 消费方每次挂掩码前都跑得起。
      const kind = m.expr.kind;
      if (kind === 'holes' || kind === 'islands') {
        const rects = kind === 'holes' ? m.expr.holes : m.expr.polys;
        if (!Array.isArray(rects)) {
          errs.push('I7 矢量表达缺矩形数组');
        } else {
          const cover = new Uint8Array(m.data.length);
          for (let r = 0; r < rects.length; r++) {
            const q = rects[r];
            if (!q || typeof q.x !== 'number' || typeof q.y !== 'number'
              || typeof q.w !== 'number' || typeof q.h !== 'number'
              || !isFinite(q.x) || !isFinite(q.y) || !isFinite(q.w) || !isFinite(q.h)
              || q.w <= 0 || q.h <= 0) { errs.push('I7 矩形字段非法: ' + r); break; }
            const x0 = Math.round(q.x * gw);
            const y0 = Math.round(q.y * gh);
            const x1 = x0 + Math.round(q.w * gw);
            const y1 = y0 + Math.round(q.h * gh);
            if (x0 < 0 || y0 < 0 || x1 > gw || y1 > gh) { errs.push('I7 矩形越界: ' + r); break; }
            for (let yy = y0; yy < y1; yy++) {
              for (let xx = x0; xx < x1; xx++) {
                const j = yy * gw + xx;
                if (cover[j]) { errs.push('I7 矩形重叠: ' + r); yy = y1; break; }
                cover[j] = 1;
              }
            }
            if (errs.length) break;
          }
          if (!errs.length) {
            // 目标集合: holes = 保持原色的格 (data 的补集), islands = 反色的格 (data 本身)
            for (let i = 0; i < cover.length; i++) {
              const want = (kind === 'holes') ? (m.data[i] ? 0 : 1) : (m.data[i] ? 1 : 0);
              if (cover[i] !== want) { errs.push('I8 矢量表达与 data 不一致 (第 ' + i + ' 格)'); break; }
            }
          }
        }
      } else if (kind === 'bitmap') {
        if (!(m.expr.bytes instanceof Uint8Array) || m.expr.bytes.length !== gw * gh) {
          errs.push('I7 位图长度不等于 gw*gh');
        }
      } else {
        errs.push('I7 未知的 expr.kind: ' + kind);
      }
    }
    return { ok: errs.length === 0, errors: errs };
  }

  // 区域分割主入口 —— **纯函数** (无副作用、同输入同输出; v6-2 的帧间沿用依赖这一点)。
  //   grid: { gw, gh, cellLight: Uint8Array(逐格 lightLike 0/1), ratio: 整图 lightLike 占比 }
  //         传 null 表示读不到像素 (跨域 / 解码失败)。
  //   已落地: 读不到像素的降级 + 门 1 + 分区判定(形态学/连通域/面积门/默认方向) + 门 2。
  //   TODO(v6-1 阶段 4): 表达选择 —— 把「≤K 个矩形精确表达」的判定补进 deriveRegionExpr,
  //   目前非退化掩码一律落位图 (正确但少一次省解码的机会)。
  function buildRegionMask(grid, opts) {
    const o = Object.assign({}, REGION_DEFAULTS, opts || {});
    const key = String((opts && opts.key) || '');

    // 读不到像素 → degraded, 由消费方退化为整图判定
    //   (设计 §10: 判定失败必放行, 绝不「拿不到像素就乱挂掩码」)
    //   具体原因由调用侧给 (taint / decode / cross-origin / no-pixels / budget); 缺省 no-pixels
    //   —— 原因只是**标注**, 不改变「退化为整图」这条行为。
    if (!grid || !grid.cellLight || !grid.cellLight.length) {
      return makeRegionMask({
        key: key, gw: o.gridN, gh: o.gridN, source: 'degraded',
        degrade: { reason: o.degradeReason || 'no-pixels' },
      });
    }

    const gw = grid.gw || o.gridN;
    const gh = grid.gh || gw;
    const ratio = (typeof grid.ratio === 'number' && !isNaN(grid.ratio))
      ? grid.ratio
      : regionCoverage(grid.cellLight);

    // 门 1 (进分割前): 整图高度一致 → 直接退化为整图, **零分割开销**
    if (ratio >= o.wholeRatioHigh || ratio <= o.wholeRatioLow) {
      return makeRegionMask({ key: key, gw: gw, gh: gh, source: ratio >= o.wholeRatioHigh ? 'whole' : 'none' });
    }

    // 分区判定 (形态学 + 连通域 + 面积门 + 默认方向)
    const carved = regionCarve(grid.cellLight, gw, gh, o);

    // 门 2 (分割后): 抠除量退到两端 → 退回整图, **连掩码层都不产出**。
    //   阈值**独立于门 1** (默认 0.97 / 0.03, 见 REGION_DEFAULTS 的注释与 implement.md 偏离 7):
    //   门 1 量的是「整图有多单色」, 门 2 量的是「抠掉了多少」—— 两者不是同一个量, 不该共用 0.90。
    const cov = regionCoverage(carved.data);
    if (cov >= o.segmentRatioHigh || cov <= o.segmentRatioLow) {
      return makeRegionMask({ key: key, gw: gw, gh: gh, source: cov >= o.segmentRatioHigh ? 'whole' : 'none' });
    }

    // 两道门之间 → 真正的区域掩码。coverage 必然落在 (segmentRatioLow, segmentRatioHigh) 开区间,
    //   而它必然 ⊂ (0,1), 满足不变量 I5。
    return makeRegionMask({
      key: key, gw: gw, gh: gh, source: 'region',
      polarity: carved.polarity, data: carved.data,
      // 表达选择的参数 (K 值等) 走**同一份合并后的 opts** —— 这样 state.regionKRects 才能真正生效
      exprOpts: o,
    });
  }

  // ---- 掩码缓存 (契约 §8 / R8) ----
  //   键 = `${host}|${selectorStem}|${nw}x${nh}`: host 复用现有 profileKey() (站点/配置维度),
  //   stem 复用 selectorStem() (元素词干) —— **不新建键体系**; 尺寸用**固有**尺寸
  //   (naturalWidth/Height) 而非 clientWidth/Height: 归一化掩码走 objectBoundingBox 口径,
  //   与渲染尺寸无关, 用固有尺寸才不会因布局变化抖动/击穿缓存。
  //   LRU 上限 200, 对齐 ImageFxEngine.lruMax 的既有先例。
  //   淘汰**不需要 revoke**: 本片不产出 blob URL (位图表达是字节数组, 编码与对象 URL 属 v6-2);
  //   若 v6-2 起缓存里出现 blobUrl, 必须按 design §8 补 pendingRevoke (留待 v6-2)。
  //   失效: 参数/阈值变更经 clearCacheAndRescan 统一清空 (见那里的 regionCacheClear())。
  const REGION_CACHE_MAX = 200;
  const regionCache = new Map();   // key → RegionMask (Map 插入序即 LRU 序)
  const regionSession = {          // 本会话实时诊断量 (「面板只读诊断行」的数据源)
    segmented: 0,                  // 真正执行了分区判定的次数 (过门 1)
    buildMs: 0,                    // 掩码构建累计耗时 (含门 1 直接退出的廉价情形)
    hits: 0,
    misses: 0,
    evictions: 0,
    byReason: {},                  // 降级次数, 按 degrade.reason 分别计
  };

  const regionNow = () => ((typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now());

  function regionMaskKey(host, stem, nw, nh) {
    return String(host || '') + '|' + String(stem || '') + '|'
      + Math.round(nw || 0) + 'x' + Math.round(nh || 0);
  }

  function regionCacheClear() {
    regionCache.clear();
    regionBySrc.clear();
  }

  // 定点失效一个键 (重算调度必须先失效再重算, 否则会命中旧值 —— 那正是"沿用"的语义)
  function regionCacheDelete(key) {
    if (!key) return false;
    return regionCache.delete(String(key));
  }

  // 降级原因 → StatsManager 计数键 (固定键集, 不动态拼名 —— 对齐 freshCounters 的既有约定)
  const REGION_DEGRADE_COUNTERS = {
    taint: 'regionDegradeTaint',
    decode: 'regionDegradeDecode',
    'cross-origin': 'regionDegradeCrossOrigin',
    'no-pixels': 'regionDegradeNoPixels',
    budget: 'regionDegradeBudget',
    unknown: 'regionDegradeUnknown',
  };

  // 掩码取用入口 (薄外壳, **唯一**该被调用点使用的一层)。分工:
  //   buildRegionMask 保持**纯函数** (design §7 要求 v6-2 的帧间调度可安全复用同一份输入),
  //   一切副作用 —— 缓存读写、计数、计时 —— 全部收在这里。
  //   为什么缓存放在这里而不是 buildRegionMask 里面: 纯函数里做缓存会让「同输入同输出」
  //   变成「同输入同输出(首次)」, 破坏 v6-2 依赖的可重放性。
  function regionMaskTake(grid, opts) {
    // 与 buildRegionMask 同一套默认值 —— 门限判定 (下面数 regionSegmented) 必须与内核一致,
    //   否则「过门 1」的判定会用 undefined 比较而恒为 false, 计数静默失效。
    //   用户可调项从这里注入 state (R9: 网格粒度 / 面积门 / 矢量 K 值都可读写):
    //   内核读的是 opts, state 是**唯一**来源 —— 面板 (v6-4) 只需改 state 就能生效。
    const o = Object.assign({}, REGION_DEFAULTS, {
      gridN: state.regionGridN != null ? state.regionGridN : REGION_DEFAULTS.gridN,
      minAreaRatio: state.regionMinAreaRatio != null ? state.regionMinAreaRatio : REGION_DEFAULTS.minAreaRatio,
      kRects: state.regionKRects != null ? state.regionKRects : REGION_DEFAULTS.kRects,
    }, opts || {});
    const key = String(o.key || '');
    if (key) {
      const hit = regionCache.get(key);
      if (hit) {
        regionCache.delete(key);      // LRU 提升
        regionCache.set(key, hit);
        regionSession.hits++;
        StatsManager.count('regionCacheHits');
        return hit;
      }
    }
    regionSession.misses++;
    StatsManager.count('regionCacheMisses');

    const t0 = regionNow();
    let mask = buildRegionMask(grid, o);
    const elapsed = regionNow() - t0;
    regionSession.buildMs += elapsed;

    // 预算门 (design §10 的 budget 行): 正确但**太慢**的分割不许拖住调用方 → 退化为整图判定。
    //   这是内部安全阀 (不是用户参数), 默认 16ms —— 正常图在 16×16 网格上远低于此值。
    //   本片不渲染, 此举的可见后果只是计数与来源标签; 但它把这条路径**接通并可观测**,
    //   v6-2 挂掩码层时不会第一次遇到它。
    if (mask.source === 'region' && elapsed > (o.buildBudgetMs != null ? o.buildBudgetMs : REGION_BUILD_BUDGET_MS)) {
      mask = makeRegionMask({ key: key, gw: mask.gw, gh: mask.gh, source: 'degraded', degrade: { reason: 'budget' } });
    }

    // 过门 1 = 真的执行了分区判定 (无论门 2 最终是否把它退回整图)
    const cells = grid && grid.cellLight;
    if (cells && cells.length) {
      const ratio = (typeof grid.ratio === 'number' && !isNaN(grid.ratio))
        ? grid.ratio
        : regionCoverage(cells);
      if (ratio < o.wholeRatioHigh && ratio > o.wholeRatioLow) {
        regionSession.segmented++;
        StatsManager.count('regionSegmented');
      }
    }
    if (mask.source === 'whole') StatsManager.count('regionWhole');
    else if (mask.source === 'none') StatsManager.count('regionNone');
    if (mask.source === 'degraded') {
      const why = (mask.degrade && mask.degrade.reason) || 'unknown';
      regionSession.byReason[why] = (regionSession.byReason[why] || 0) + 1;
      StatsManager.count(REGION_DEGRADE_COUNTERS[why] || REGION_DEGRADE_COUNTERS.unknown);
    }

    // degraded **不写缓存**: 失败多半是暂时的 (下一轮解码可能成功), 把失败锁进缓存会让它一直失败。
    //   这同时保证「跨域失败页」不会污染同键的成功路径 (bench 里那条零掩码断言的另一半)。
    if (key && mask.source !== 'degraded') {
      regionCache.set(key, mask);
      while (regionCache.size > REGION_CACHE_MAX) {
        regionCache.delete(regionCache.keys().next().value);
        regionSession.evictions++;
        StatsManager.count('regionCacheEvictions');
      }
    }
    return mask;
  }

  // 只读诊断快照 (PRD R9 的「面板只读诊断行」数据源; 渲染属 v6-4 的 UI 重建)。
  //   只读、无副作用 —— 面板每次展开现算, 不引入新的持久化字段。
  function regionDiagnostics() {
    const total = regionSession.hits + regionSession.misses;
    return {
      segmented: regionSession.segmented,
      avgMs: regionSession.segmented ? regionSession.buildMs / regionSession.segmented : 0,
      degrade: Object.assign({}, regionSession.byReason),
      cacheHitRate: total ? regionSession.hits / total : 0,
      cacheSize: regionCache.size,
      hits: regionSession.hits,
      misses: regionSession.misses,
      evictions: regionSession.evictions,
    };
  }

  // ---- 与 Action Registry 的接缝 (design §9 / 阶段 6) ----

  // 区域掩码的键: `${host}|${元素词干}|${固有尺寸}` (design §8)。
  //   元素侧**只读固有尺寸属性**, 不碰 getComputedStyle / 布局查询 —— 区域判定不进热路径。
  function regionMaskKeyFor(el) {
    let nw = 0;
    let nh = 0;
    let stem = '';
    try {
      nw = (el && (el.naturalWidth || el.videoWidth || el.width)) || 0;
      nh = (el && (el.naturalHeight || el.videoHeight || el.height)) || 0;
    } catch (e) { /* ignore */ }
    try { stem = selectorStem(el); } catch (e) { stem = ''; }
    return regionMaskKey(profileKey(), stem, nw, nh);
  }

  // 元素 → 掩码的直接关联。**为什么需要它**: 渲染层要用"这次判定刚算出来的那份掩码",
  //   而按字符串键 (host|词干|固有尺寸) 重新查表会**漂移** —— 判定时机可能早于图片加载完成,
  //   那时 naturalWidth/Height 还是 0, 键与挂载时机算出来的不同 → 查不到 → 覆盖层静默不挂。
  //   实测踩到 (implement.md 偏离 3): 同一张 SVG 被 object-fit 盒与 transform 祖先包着的那两张
  //   决策为 'region' 却拿不到层。按元素直连就没有这个问题 (WeakMap, 元素消失即自动回收)。
  const regionByElement = (typeof WeakMap === 'function') ? new WeakMap() : null;
  // src → 掩码。**为什么还需要这一层**: decideImage 的决策是**按 src 复用**的
  //   (decisionBySrc), 同一张图出现在第二个元素上时直接重放结论、不会再算一次网格,
  //   于是"元素直连"和"按字符串键"都查不到那份掩码 → 第二个元素静默不挂层。
  //   实测踩到 (implement.md 偏离 3): 同一张 SVG 被 object-fit 盒 / transform 祖先包着的两张
  //   决策为 'region' 却没有覆盖层。掩码本身只由**图像内容**决定, 与元素无关, 故按 src 直连是成立的。
  const regionBySrc = new Map();
  const REGION_SRC_MAP_MAX = 200;

  // 区域结论的 reason 决断 —— 接缝的全部内容。
  //   本片**不渲染** (覆盖层属 v6-2), 所以这里的唯一作用是把来源标签从 'pixel' 换成 'region':
  //   反色结论本身与整图路径逐字一致, 用户可见变化为零, 只有在诊断计数与撤销栈里能看到来源。
  //   区域模式关闭 → 直接返回 'pixel', **不进入该分支** (design §9: 关闭时行为与 v5.0.0 一致)。
  //   grid 缺失 (像素结论来自决策缓存) 时**只查表不构建** —— 绝不为了一个标签重算分割,
  //   那会让 decide-once 的缓存快路径凭空变贵。
  //   注意 reason 码不改 SOURCES 表形状: 'region' 只是像素路径内部的一支 (source 仍是 'pixel')。
  function regionReasonFor(el, grid, src) {
    if (state.regionSegment !== true) return 'pixel';
    const key = regionMaskKeyFor(el);
    const mask = grid ? regionMaskTake(grid, { key: key }) : regionCache.get(key);
    if (mask && regionByElement) {
      // 判定与掩码同时落两份"直连": 元素级 (本次决策) + src 级 (同图的其他元素复用决策时用)
      try { regionByElement.set(el, mask); } catch (e) { /* ignore */ }
      if (src && mask.source === 'region') {
        try {
          regionBySrc.set(String(src), mask);
          while (regionBySrc.size > REGION_SRC_MAP_MAX) {
            regionBySrc.delete(regionBySrc.keys().next().value);
          }
        } catch (e) { /* ignore */ }
      }
    }
    return (mask && mask.source === 'region') ? 'region' : 'pixel';
  }

  // ==========================================
  // 13. 纯效果变换数学 (R1/R2/R3/R4 —— 全部纯函数, 导出 window.__svi 供单测)
  // ==========================================

  // 单像素变换: 返回 [r,g,b] 或 null (null = 保留原像素)
  // mode: 'invert-full' | 'luma' | 'key' | 'rect' | 'grayscale' | 'sepia' | 'brightness' | 'custom'
  // rect 模式: 坐标边界由循环控制, 命中循环的像素一律全反色
  function transformPixel(r, g, b, mode, params) {
    params = params || {};
    switch (mode) {
      case 'invert-full':
      case 'rect':
        return [255 - r, 255 - g, 255 - b];
      case 'luma': {
        const lum = relLuminance(r, g, b);
        const mx = Math.max(r, g, b);
        const mn = Math.min(r, g, b);
        const sat = mx === 0 ? 0 : (mx - mn) / mx;
        const lumCutoff = params.lumCutoff != null ? params.lumCutoff : 190;
        const satCutoff = params.satCutoff != null ? params.satCutoff : 0.30;
        if (lum >= lumCutoff && sat <= satCutoff) return [255 - r, 255 - g, 255 - b];
        return null;
      }
      case 'key': {
        let keyRgb = params.keyRgb;
        if (!keyRgb && params.keyColor) keyRgb = hexToRgb(params.keyColor);
        if (!keyRgb) keyRgb = [255, 255, 255];
        const tol = params.keyTol != null ? params.keyTol : 60;
        const tol2 = params.tol2 != null ? params.tol2 : tol * tol;
        const d2 = (r - keyRgb[0]) * (r - keyRgb[0]) + (g - keyRgb[1]) * (g - keyRgb[1]) + (b - keyRgb[2]) * (b - keyRgb[2]);
        if (d2 <= tol2) return [255 - r, 255 - g, 255 - b];
        return null;
      }
      case 'grayscale': {
        const l = relLuminance(r, g, b);
        return [l, l, l];
      }
      case 'sepia': {
        return [
          Math.min(255, Math.round(0.393 * r + 0.769 * g + 0.189 * b)),
          Math.min(255, Math.round(0.349 * r + 0.686 * g + 0.168 * b)),
          Math.min(255, Math.round(0.272 * r + 0.534 * g + 0.131 * b)),
        ];
      }
      case 'brightness': {
        const f = params.brightness != null ? params.brightness : 1.0;
        return [
          Math.max(0, Math.min(255, Math.round(r * f))),
          Math.max(0, Math.min(255, Math.round(g * f))),
          Math.max(0, Math.min(255, Math.round(b * f))),
        ];
      }
      case 'custom': {
        // 复用偏好中的亮度/对比度/饱和度 (与 CSS 滤镜链同序: brightness → contrast → saturate)
        const br = params.brightness != null ? params.brightness : 1.0;
        const co = params.contrast != null ? params.contrast : 1.0;
        const sa = params.saturate != null ? params.saturate : 1.0;
        const lum = relLuminance(r, g, b);
        let rr = r * br;
        let gg = g * br;
        let bb = b * br;
        rr = (rr - 128) * co + 128;
        gg = (gg - 128) * co + 128;
        bb = (bb - 128) * co + 128;
        rr = lum + (rr - lum) * sa;
        gg = lum + (gg - lum) * sa;
        bb = lum + (bb - lum) * sa;
        return [
          Math.max(0, Math.min(255, Math.round(rr))),
          Math.max(0, Math.min(255, Math.round(gg))),
          Math.max(0, Math.min(255, Math.round(bb))),
        ];
      }
      default:
        return null;
    }
  }

  // 时间线片段归并: 排序后相邻 (间隔 ≤ gapMs) 或重叠片段合并; 纯函数不改入参
  function mergeSegments(segs, gapMs) {
    const gap = gapMs == null ? 2000 : gapMs;
    const list = (Array.isArray(segs) ? segs : [])
      .filter((s) => Array.isArray(s) && isFinite(s[0]) && isFinite(s[1]) && s[1] >= s[0])
      .map((s) => [Number(s[0]), Number(s[1])])
      .sort((a, b) => (a[0] - b[0]) || (a[1] - b[1]));
    const out = [];
    for (const s of list) {
      const last = out[out.length - 1];
      if (last && s[0] - last[1] <= gap) {
        if (s[1] > last[1]) last[1] = s[1];
      } else {
        out.push([s[0], s[1]]);
      }
    }
    return out;
  }

  // 时间线查找: 返回包含 t 的片段 [t0,t1] (闭区间) 或 null
  function lookupSegment(segs, t) {
    if (!Array.isArray(segs)) return null;
    for (const s of segs) {
      if (Array.isArray(s) && t >= s[0] && t <= s[1]) return s;
    }
    return null;
  }

  // 选择器词干: tag + 首个 class (无 class 时回退 #id) —— 自学习规则聚合键
  // (id 仅在无 class 时参与: id 每元素唯一, 恒加入会使同 class 修正永不聚合)
  function selectorStem(el) {
    if (!el) return '';
    let tag = '';
    let id = '';
    let firstClass = '';
    try {
      tag = String(el.tagName || el.tagName === 0 ? el.tagName : '').toLowerCase();
      if (el.className && typeof el.className === 'object' && el.className.baseVal !== undefined) {
        // SVG 元素: className 为 SVGAnimatedString
        const cls = String(el.className.baseVal || '').trim().split(/\s+/).filter(Boolean);
        firstClass = cls[0] || '';
      } else if (typeof el.className === 'string') {
        const cls = el.className.trim().split(/\s+/).filter(Boolean);
        firstClass = cls[0] || '';
      }
      id = typeof el.id === 'string' ? el.id : '';
    } catch (e) { /* ignore */ }
    if (!tag) return '';
    if (firstClass) return tag + '.' + firstClass;
    if (id) return tag + '#' + id;
    return tag;
  }

  // 媒体主导视口占比: 视频面积 / 视口面积 (0..1); vw/vh 可注入 (纯度/单测)
  function mediaDominantViewport(video, vw, vh) {
    let w = vw;
    let h = vh;
    if ((w == null || h == null) && typeof window !== 'undefined') {
      try {
        w = w == null ? window.innerWidth : w;
        h = h == null ? window.innerHeight : h;
      } catch (e) { /* ignore */ }
    }
    if (!w || !h || !video || typeof video.getBoundingClientRect !== 'function') return 0;
    try {
      const rect = video.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return 0;
      const ratio = (rect.width * rect.height) / (w * h);
      return Math.max(0, Math.min(1, ratio));
    } catch (e) {
      return 0;
    }
  }

  // ==========================================
  // 13.5 v5.4 提前判定纯函数 (帧序列 / 动图闸门 / 动图全帧谱)
  //      design: .trellis/tasks/09-25-v5-preload-decide/design.md §D-1 / §D-3 / §D-4
  //      三个都是纯函数 (单测契约), 热路径只做"查表 + 复用已有的一次采样", 不引入额外开销。
  // ==========================================

  // 帧序列判定。单帧判有两个问题:
  //   (1) 切换滞后 —— 要等帧真的变白才成立, 感知上是"白一下才变暗";
  //   (2) 转场白闪 —— 转场常有 1~2 帧接近纯白, 单帧判会误触发。
  // **只加两个门**: 其余情况两个门都返回 false (= 什么都不改), 这是把回归面压到最小的关键。
  function frameSequenceDecision(win, opts) {
    const o = opts || {};
    const threshold = typeof o.threshold === 'number' ? o.threshold : 0.6;
    const sceneDelta = typeof o.sceneDelta === 'number' ? o.sceneDelta : 0.35;
    const flashRatio = typeof o.flashRatio === 'number' ? o.flashRatio : 0.5;
    const earlyTolerance = typeof o.earlyTolerance === 'number' ? o.earlyTolerance : 0.1;
    const out = { whiteFlash: false, earlySwitch: false, avg: 0, delta: 0, ready: false, whiteCount: 0 };
    const w = Array.isArray(win) ? win : [];
    if (w.length < 3) return out; // 至少 3 帧才谈得上"序列"
    out.ready = true;
    const last = w[w.length - 1];
    const prev = w[w.length - 2];
    out.delta = Math.abs(last - prev);
    out.avg = w.reduce((a, b) => a + b, 0) / w.length;
    out.whiteCount = w.filter((x) => x >= threshold).length;
    // 门 2 (提前切换) **先判** —— 明确的跨阈跃变优先于白闪门。
    //   否则"暗→白的真实场景切换"会与"转场白闪"撞在同一个窗口形态上被误压掉
    //   (两者在只看到当前帧时无法区分, 但跃变幅度可以区分)。
    if (prev < threshold && last >= threshold * (1 - earlyTolerance) && (last - prev) >= sceneDelta) {
      out.earlySwitch = true;
    }
    // 门 1 (转场白闪): 只压**证据薄弱**的白帧 —— 当前帧刚过阈值(落在容忍带内)、窗口内只有它是白的,
    //   且没发生明确跃变。大跃变的白帧交给门 2 (那是真的场景切换)。
    if (!out.earlySwitch && out.whiteCount === 1 && (out.whiteCount / w.length) < flashRatio
      && last >= threshold && last < (threshold + earlyTolerance)) {
      out.whiteFlash = true;
    }
    return out;
  }

  // 动图闸门 (廉价付费判断)。**保持纯函数**: 多时刻采样的结果由调用方传入,
  // 本函数不碰 DOM、不采样。
  const ANIM_EXT_RE = /\.(gif|apng|webp|avif)(\?|#|$)/i;

  function animatedProbe(el, opts) {
    const o = opts || {};
    try {
      if (!el) return { animated: false, reason: 'no-el' };
      const src = o.src || (typeof getMediaSrc === 'function' ? getMediaSrc(el) : '');
      if (!src) return { animated: false, reason: 'no-src' };
      if (/^data:image\/(gif|webp|apng|avif)/i.test(src)) return { animated: true, reason: 'data-uri' };
      if (ANIM_EXT_RE.test(src)) return { animated: true, reason: 'extension' };
      const a = o.sampleA;
      const b = o.sampleB;
      if (typeof a === 'number' && typeof b === 'number'
        && Math.abs(a - b) >= (typeof o.deltaThreshold === 'number' ? o.deltaThreshold : 0.15)) {
        return { animated: true, reason: 'pixel-delta' };
      }
      return { animated: false, reason: 'static' };
    } catch (e) {
      return { animated: false, reason: 'error' };
    }
  }

  // 动图全帧谱三分类 (纯函数)。
  //   **混合型默认 keep** —— CSS filter / content:url 都无法按时序切换; 要真的逐帧反色得把
  //   GIF 交给 canvas 逐帧重绘 (成本高、跨域受限)。policy='majority' 时按多数帧近似,
  //   面板会如实标注"不支持逐帧切换", 不假装能做到。
  function animatedSpectrum(frames, opts) {
    const o = opts || {};
    const threshold = typeof o.threshold === 'number' ? o.threshold : 0.6;
    const allLight = typeof o.allLightRatio === 'number' ? o.allLightRatio : 0.9;
    const policy = o.policy === 'majority' ? 'majority' : 'keep';
    const list = Array.isArray(frames) ? frames : [];
    const out = { frames: list.length, whiteFrames: 0, ratio: 0, verdict: 'keep', reason: 'animated-mixed' };
    if (!list.length) { out.reason = 'animated-empty'; return out; }
    out.whiteFrames = list.filter((x) => x >= threshold).length;
    out.ratio = out.whiteFrames / list.length;
    if (out.ratio >= allLight) { out.verdict = 'invert'; out.reason = 'animated-light'; return out; }
    if (out.ratio <= (1 - allLight)) { out.verdict = 'keep'; out.reason = 'animated-dark'; return out; }
    out.verdict = (policy === 'majority' && out.ratio >= 0.5) ? 'invert' : 'keep';
    out.reason = 'animated-mixed';
    return out;
  }

  // 分帧采样步长 (纯函数): 帧数超上限时按 stride 抽帧, 而不是只解前 N 帧
  // (只解前 N 帧会系统性偏向"开头是白底"的 GIF, 但动图的场景切换往往在后面)
  function animatedStride(frameCount, cap) {
    const n = Math.max(1, Number(frameCount) || 0);
    const c = Math.max(1, Number(cap) || 1);
    return Math.max(1, Math.ceil(n / c));
  }

  // ==========================================
  // 14. 自学习规则引擎 (RuleLearner - R4: 学习手动修正, 告别手写规则)
  //     svi:learned = { [host]: { rules: [{stem, action: 'invert'|'protect', hits, lastAt}] } }
  //     优先级: 用户本站覆盖 > 学习规则 > 内置种子规则
  // ==========================================
  class RuleLearner {
    constructor() {
      this.data = Store.get('learned', {});
      if (!this.data || typeof this.data !== 'object' || Array.isArray(this.data)) this.data = {};
    }

    _hostData(host) {
      if (!this.data[host] || typeof this.data[host] !== 'object') {
        this.data[host] = { rules: [] };
      }
      if (!Array.isArray(this.data[host].rules)) this.data[host].rules = [];
      return this.data[host];
    }

    // 每次 Alt+点击调用: action = 'invert' (强制反色) | 'protect' (恢复原色)
    // v5.0: 扩展至 'hide' (永久屏蔽) | 'mask' (遮罩); immediate=true 时立即激活
    //   —— 用户显式选择的"永久/遮罩"语义不该再等 learnHits 次累计命中
    record(host, el, action, immediate) {
      const stem = selectorStem(el);
      const ALLOWED_RULE_ACTIONS = { invert: 1, protect: 1, hide: 1, mask: 1 };
      if (!host || !stem || !ALLOWED_RULE_ACTIONS[action]) return null;
      const hd = this._hostData(host);
      let rule = hd.rules.find((r) => r.stem === stem);
      if (rule && rule.action === action) {
        rule.hits = (rule.hits || 0) + 1;
        rule.lastAt = Date.now();
      } else if (rule) {
        // 决策反转: 重置计数并更新动作
        rule.action = action;
        rule.hits = 1;
        rule.lastAt = Date.now();
      } else {
        rule = { stem, action, hits: 1, lastAt: Date.now() };
        hd.rules.push(rule);
      }
      if (immediate) {
        const min = Math.max(2, Number(state.learnHits) || 2);
        rule.hits = Math.max(rule.hits || 1, min);
      }
      // 每主机规则上限 100 (FIFO)
      if (hd.rules.length > 100) {
        hd.rules.sort((a, b) => (a.lastAt || 0) - (b.lastAt || 0));
        hd.rules = hd.rules.slice(hd.rules.length - 100);
      }
      this.persist();
      return rule;
    }

    // 命中次数达 learnHits 的规则才生效 (未达门 / 被降级禁用 → 不生效)
    // v5.3: 增加 strength 过滤 —— 'strong' | 'weak' | undefined(全部生效规则)
    activeRules(host, strength) {
      const hd = this.data[host];
      if (!hd || !Array.isArray(hd.rules)) return [];
      const out = hd.rules.filter((r) => this.ruleStrength(r) !== 'disabled');
      if (!strength) return out;
      return out.filter((r) => this.ruleStrength(r) === strength);
    }

    // v5.3 分级 (design D-1): 强 = hits >= learnStrongHits (默认 5)
    //   'disabled' 有两个来源: 未达 learnHits 门 (从未生效) 与被负反馈降级禁用 (曾经生效)
    ruleStrength(rule) {
      if (!rule) return 'disabled';
      if (rule.disabled) return 'disabled';
      const min = Math.max(2, Number(state.learnHits) || 2);
      if ((rule.hits || 0) < min) return 'disabled';
      const strongMin = Math.max(min, Math.min(50, Number(state.learnStrongHits) || 5));
      return (rule.hits || 0) >= strongMin ? 'strong' : 'weak';
    }

    // v5.3 负反馈降级 (design D-2): 规则命中后被用户手动覆盖 → hits 归 1;
    // 连续 2 次 → disabled (保留在列表里可见, 可手动恢复)。
    demote(host, stem) {
      const hd = this.data[host];
      if (!hd || !Array.isArray(hd.rules)) return false;
      const rule = hd.rules.find((r) => r.stem === stem);
      if (!rule) return false;
      // 记住降级前的命中数 (只记一次) —— 「恢复」要还原它, 而不是把规则重置成最低强度
      if (typeof rule.hitsBeforeDemote !== 'number') rule.hitsBeforeDemote = rule.hits || 0;
      rule.demotes = (rule.demotes || 0) + 1;
      rule.hits = 1;
      rule.demotedAt = Date.now();
      if (rule.demotes >= 2) rule.disabled = true;
      this.persist();
      return true;
    }

    // 恢复被降级的规则 (面板按钮): 还原降级前的命中数, 而不是重置为最低值
    restore(host, stem) {
      const hd = this.data[host];
      if (!hd || !Array.isArray(hd.rules)) return false;
      const rule = hd.rules.find((r) => r.stem === stem);
      if (!rule) return false;
      rule.disabled = false;
      rule.demotes = 0;
      const min = Math.max(2, Number(state.learnHits) || 2);
      rule.hits = Math.max(min, typeof rule.hitsBeforeDemote === 'number' ? rule.hitsBeforeDemote : min);
      delete rule.hitsBeforeDemote;
      this.persist();
      return true;
    }

    // 消费接口: 返回 'invert' | 'protect' | 'hide' | 'mask' | null
    decideFor(host, el, strength) {
      const rule = this.decideRuleFor(host, el, strength);
      return rule ? rule.action : null;
    }

    // v5.3: 同样返回命中的规则对象 (调用方需要 stem 才能记负反馈)
    decideRuleFor(host, el, strength) {
      const stem = selectorStem(el);
      if (!stem) return null;
      const rules = this.activeRules(host, strength);
      for (const r of rules) {
        if (r.stem === stem) return r;
      }
      return null;
    }

    rulesFor(host) {
      const hd = this.data[host];
      return hd && Array.isArray(hd.rules) ? hd.rules.slice() : [];
    }

    deleteRule(host, stem) {
      const hd = this.data[host];
      if (!hd || !Array.isArray(hd.rules)) return false;
      const before = hd.rules.length;
      hd.rules = hd.rules.filter((r) => r.stem !== stem);
      if (hd.rules.length !== before) {
        this.persist();
        return true;
      }
      return false;
    }

    clearHost(host) {
      if (this.data[host]) {
        delete this.data[host];
        this.persist();
      }
    }

    persist() {
      try { Store.set('learned', this.data); } catch (e) { /* ignore */ }
    }
  }

  // 顶层实例 (启动引导与 UI 直接引用; 经 window.__svi.RuleLearner 暴露)
  const ruleLearner = new RuleLearner();

  // ==========================================
  // 14.5 v4.6 本地证据分类 (R1/R2: 判定依据 = 本地已渲染状态, 与网络交付解耦)
  // ==========================================
  // 档位 (design.md §2):
  //   A  像素可读 (complete && naturalWidth>0)     → 既有像素管线 (analyzeSrc)
  //   B  像素未解码但有布局盒 (占位图/懒加载)      → 本地保守判定: 只允许 keep 或既有规则结论
  //   C  连布局都没有 (未布局/隐藏/零尺寸)         → 只登记 pending, 由 load/IO/Mutation 唤醒
  // 只读无副作用: 绝不写属性/样式, 盒尺寸一次性读取, 不做强制布局; 祖先上下文仅 ≤3 层。
  function localEvidence(el) {
    const ev = {
      tier: 'C',
      hasDecodedPixels: false,
      box: { w: 0, h: 0 },
      visible: false,
      cssContext: { ancestorBg: null },          // 最近祖先背景 computed 串 (仅审计, 不参与反色决策)
      inlineHint: { width: null, height: null }, // 元素本地声明的尺寸提示 (弱网下先于字节可知)
    };
    if (!el || el.nodeType !== 1) return ev;

    // 已解码像素: img 系列看 complete+naturalWidth;
    // 无 complete 生命周期的媒体 (SVG <image> / input[type=image]) 视作本地可判
    // (与 v4.5 的 ready=true 分支对齐 —— 绝不落入档 C 等一个不会到来的 load)
    try {
      if (typeof el.complete === 'boolean') {
        ev.hasDecodedPixels = el.complete && (el.naturalWidth > 0);
      } else {
        ev.hasDecodedPixels = true;
      }
    } catch (e) { /* ignore */ }

    // 布局盒 + 可见性
    try {
      let w = 0;
      let h = 0;
      if (typeof el.getBoundingClientRect === 'function') {
        const rect = el.getBoundingClientRect();
        w = Math.round(rect.width) || 0;
        h = Math.round(rect.height) || 0;
      }
      if (!w || !h) {
        w = w || el.clientWidth || 0;
        h = h || el.clientHeight || 0;
      }
      ev.box.w = w;
      ev.box.h = h;
      ev.visible = w > 0 && h > 0;
    } catch (e) { /* ignore */ }

    // 内联尺寸提示 (HTML width/height 属性声明的本地尺寸)
    try {
      const aw = el.getAttribute ? el.getAttribute('width') : null;
      const ah = el.getAttribute ? el.getAttribute('height') : null;
      const num = (v) => (v != null && v !== '' && !isNaN(parseFloat(v)) ? Math.round(parseFloat(v)) : null);
      ev.inlineHint.width = num(aw);
      ev.inlineHint.height = num(ah);
    } catch (e) { /* ignore */ }

    // 有限层祖先背景上下文 (≤3 层; 只读 computed, 供审计与保守规则扩展)
    try {
      let node = el.parentElement;
      for (let i = 0; node && i < 3; i++, node = node.parentElement) {
        if (typeof window.getComputedStyle !== 'function') break;
        const bg = window.getComputedStyle(node).backgroundColor;
        if (bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent') {
          ev.cssContext.ancestorBg = bg;
          break;
        }
      }
    } catch (e) { /* ignore */ }

    ev.tier = ev.hasDecodedPixels ? 'A' : (ev.visible ? 'B' : 'C');
    return ev;
  }

  // 临时决策判定 (v4.6 C4/C5): 档 B 本地保守结论落快照时携带 provisional 标记 ——
  // 元素本地证据升级 (占位图解码完成) 时允许被权威结论 force 刷新; 同档输入绝不翻转。
  function isProvisionalDecision(d) {
    return !!(d && d.provisional === true);
  }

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
  class ImageInvertEngine {
    constructor() {
      this.observer = null;
      this.cache = new Map();          // src → isLight (像素分析结论, 最终决策)
      this.decisionBySrc = new Map();  // src → { verdict: 'invert'|'keep'|'skip', reason, at } (v3.1 决策快照)
      this.failures = new Map();       // src → { at, count } (分析失败有界重试: ≤3 次 / 60s TTL)
      this.inflightSrcs = new Map();   // src → Promise (in-flight 分析去重: 并发入口共享一次分析)
      this.maxCacheSize = 1000;
      this.maxDecisionSize = 2000;
      this.srcCount = new Map();      // 同 src 重复计数 (小元素重复判定), 上限 500
      // v4.6 本地优先: 档 B/C pending 登记表 (有界 LRU ≤500; load/IO/Mutation 均可唤醒重判)
      this.pendingEls = new Map();
      this.pendingMutNodes = new Set();
      this.mutTimer = null;
      // v3.0: 覆盖 img + svg + 内联 SVG image + input[type=image]
      this.MEDIA_SELECTOR = 'img, svg, image, input[type="image" i]';
      this._eagerTimers = [];
      // v5.0 元素动作的手动状态 —— 唯一真主在引擎 (11-07 R15 同族修复时从 UI 构造器归位;
      //   此前它们只初始化在 UIController 上, 引擎侧 undefined: toggleHide 的 session 入表
      //   一直被自身 try/catch 静默吞掉, restoreAllHidden 一旦被调到必在 Array.from(undefined) 抛)
      this.sessionHidden = new Set();  // 本会话临时隐藏的元素 (『全部恢复』用)
      this.hoverTarget = null;         // 最近悬停元素 (Alt+M 的取法, 引擎 mouseover 跟踪)
      this.regionArmed = false;        // 区域遮罩一次性武装拖拽模式
      this.init();
      this.bindManualToggle();
      window.__svi_image_engine = this;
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
      // v4.6: 上述三轮仅作兜底补扫 (覆盖引擎启动后才出现的媒体); 本地优先判定已由
      // 首轮 runEagerPass + IO/Mutation 事件完成, 不再以补扫作为主路径 (R3)。

      const mo = new MutationObserver((mutations) => {
        // 变更记录先合并去重, ≤100ms 后批量处理 (性能: 避免高频 DOM 抖动逐条扫描)
        for (const m of mutations) {
          if (m.type === 'childList') {
            for (const node of m.addedNodes) {
              if (node.nodeType === 1) {
                this.pendingMutNodes.add(node);
              }
            }
          } else if (m.type === 'attributes') {
            const node = m.target;
            if (node && node.nodeType === 1) {
              this.pendingMutNodes.add(node);
            }
          }
        }
        if (this.pendingMutNodes.size) {
          clearTimeout(this.mutTimer);
          this.mutTimer = setTimeout(() => this.flushMutations(), 100);
        }
      });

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
          if (el.getAttribute && el.getAttribute('data-svi-checked-src') === src) return; // 已决: 不占预算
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
        this.mutTimer = setTimeout(() => this.flushMutations(), 1000);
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
        try {
          if (el.getAttribute && el.getAttribute('data-svi-checked-src') === src) return; // 本元素已决
        } catch (e) { /* ignore */ }
        const known = self.decisionBySrc.get(src);
        // v4.6 C4: 档 B 临时结论不走快路径继承 —— provisional 快照留给 IO/eager 通道做档位升级重判
        if (known && fastApplied < 200 && !isProvisionalDecision(known)) {
          fastApplied++;
          self.applyDecision(el, src, known);
          return;
        }
        self.observe(el);
      };
      for (const node of nodes) {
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
      const next = new Map();
      try {
        root.querySelectorAll('img, image, input[type="image" i]').forEach((img) => {
          const s = getMediaSrc(img);
          if (s) next.set(s, (next.get(s) || 0) + 1);
        });
      } catch (e) { /* ignore */ }
      if (next.size > 500) {
        const trimmed = new Map();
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
        if (src && el.getAttribute('data-svi-checked-src') === src) return;
      }
      this.observer.observe(el);
    }

    // v3.1 R6: Alt+点击目标解析 —— composedPath 优先 (穿透 Shadow DOM, 含开/闭合根:
    // 文档级监听的 composedPath 对开/闭合根一律重定向到 host, 内部节点不可见,
    // 故统一经 ShadowDomRegistry 注册表按 host 解析根内媒体), 兜底回退 closest
    resolveMediaFromEvent(e) {
      let target = null;
      let path = null;
      try { path = (typeof e.composedPath === 'function') ? e.composedPath() : null; } catch (err) { path = null; }
      if (path && path.length) {
        for (const n of path) {
          if (!n || n.nodeType !== 1) continue;
          const tag = n.tagName ? String(n.tagName).toLowerCase() : '';
          const isMedia = tag === 'img' || tag === 'svg' || tag === 'canvas' || tag === 'video'
            || tag === 'image'
            || (tag === 'input' && String(n.getAttribute('type') || '').toLowerCase() === 'image')
            || (n.hasAttribute && n.hasAttribute('data-svi-bginv'));
          if (isMedia) { target = n; break; }
        }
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
        try { this.hoverTarget = (e.target && e.target.nodeType === 1) ? e.target : null; } catch (err) { this.hoverTarget = null; }
      }, true);
      // v5.0: Shift+悬停 = 永久解除遮罩 (mask 的「可移动鼠标解除」升级档)
      document.addEventListener('mouseover', (e) => {
        if (!e.shiftKey || !actionEnabled('mask')) return;
        try {
          const el = e.target && e.target.nodeType === 1 ? e.target : null;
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
      for (const el of Array.from(this.sessionHidden)) {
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
          fx.enqueue(el, src, wantInvert);
        } else {
          fx.clearFor(el);
        }
        return;
      }
      if (fx) fx.clearFor(el);
      // v6.2 区域渲染: 部分反色**接管**该元素的渲染 (元素本体不得再有滤镜)。
      //   顺序刻意在 fx 互斥之后: 用户显式配置的图片特效优先于自动区域分割 (design D4)。
      //   regionRenderTryMount 只在「开关开启 且 已有该元素的区域掩码」时才成功;
      //   任何失败 (无掩码 / 祖先截断 / 与滤镜互斥 / 无定位祖先 / 预算超限) 都**返回 false**,
      //   于是自然落回下面的整图路径 —— 这就是「绝不静默失效」的落地方式。
      if (wantInvert && regionRenderTryMount(el, src)) return;
      if (!wantInvert) regionRenderUnmount(el, 'keep');
      applyInvertState(el, wantInvert, 'pixel');
    }

    // —— v3.1 决策快照与落点 ——

    // 记录最终决策 (decide-once): 同一 src 只允许记录一次;
    // 后续任何入口命中快照即同步应用, 绝不重算 (F3 根因修复)。
    // 例外1: force=true (手动覆盖是最高优先级决策源, 必须刷新既有快照,
    // 否则变更快路径会用旧决策覆盖用户显式选择)
    // 例外2 (v4.6 C4): provisional=true 标记档 B 临时结论 —— 元素本地证据升级
    // (占位图解码完成) 时允许权威结论 force 刷新; 同档输入绝不翻转。
    recordDecision(src, verdict, reason, force, provisional) {
      if (!force && this.decisionBySrc.has(src)) return this.decisionBySrc.get(src);
      if (this.decisionBySrc.size >= this.maxDecisionSize) {
        this.decisionBySrc.delete(this.decisionBySrc.keys().next().value);
      }
      const d = { verdict, reason: reason || '', at: Date.now() };
      if (provisional) d.provisional = true;
      this.decisionBySrc.set(src, d);
      return d;
    }

    // 决策落点: 唯一允许写 data-svi-checked-src 的位置 (决策达成之后), 同时清除失败标记
    applyDecision(el, src, d) {
      try {
        el.setAttribute('data-svi-checked-src', src);
        el.removeAttribute('data-svi-failed');
      } catch (e) { /* ignore */ }
      this.finalizeInvert(el, src, d.verdict === 'invert');
      // v5.5: 判定完成即摘罩 —— 挂在**唯一决策落点**上, 不靠定时器 (定时器只是兜底)
      // 09-29: 只有**权威结论**才摘罩。档 B 的临时结论 (provisional) 当场摘罩会让加载前遮罩
      //   形同虚设 —— 实测: 媒体 2.5s 才到, 遮罩在档 B 判定那一刻就被摘掉, 白区全程暴露
      //   (research §10)。provisional 由真实像素到达后的重判升级; 期间由既有
      //   总时长预算 / 单元素超时兜底放行 (防"页面一直黑")。
      if (!isProvisionalDecision(d)) {
        try { pendingMask.settle(el, d.reason || 'decision'); } catch (e) { /* ignore */ }
      }
      // v5.5: 记本站反色率 (供下次加载的"已知会反色"门使用)。写入走 1s 去抖。
      try { siteMediaStore.record(profileKey(), d.verdict === 'invert'); } catch (e) { /* ignore */ }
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
        this.animDecisions = this.animDecisions || new Map();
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
        const ratios = await this.decodeAnimatedSpectrum(blob);
        if (!ratios || !ratios.length) return null;
        const spec = animatedSpectrum(ratios, {
          threshold: (state.whiteThreshold || 60) / 100,
          allLightRatio: state.animAllLightRatio,
          policy: state.animMixedPolicy,
        });
        this.animDecisions.set(src, { verdict: spec.verdict === 'invert', reason: spec.reason, at: Date.now() });
        StatsManager.count('animDecoded');
        return { decision: spec.verdict === 'invert', reason: spec.reason, spec: spec, probe: probe.reason };
      } catch (e) {
        return null;
      }
    }

    // 解全帧谱。双预算: 帧数上限 (stride 抽帧, 不是只解前 N 帧) + 毫秒上限。
    async decodeAnimatedSpectrum(blob) {
      const cap = Math.max(4, Math.min(200, Number(state.frameSampleCap) || 60));
      const budget = Math.max(10, Math.min(300, Number(state.animDecodeBudgetMs) || 40));
      const t0 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
      const now = () => ((typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now());
      let decoder = null;
      const ratios = [];
      try {
        const type = blob.type || 'image/gif';
        const buf = await blob.arrayBuffer();
        decoder = new ImageDecoder({ data: buf, type: type });
        if (decoder.tracks && decoder.tracks.ready) {
          try { await decoder.tracks.ready; } catch (e) { /* ignore */ }
        }
        const track = decoder.tracks && decoder.tracks[0];
        const count = (track && track.frameCount) || 0;
        if (!count) return null;
        const stride = animatedStride(count, cap);
        const canvas = document.createElement('canvas');
        canvas.width = 16;
        canvas.height = 16;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        const prefs = getEvalPrefs();
        for (let i = 0; i < count; i += stride) {
          if (now() - t0 > budget) break; // 超预算: 用已解帧出结论 (结果仍可用, 只是采样更少)
          let frame = null;
          try {
            const res = await decoder.decode({ frameIndex: i });
            frame = res && res.image;
            if (!frame) continue;
            ctx.drawImage(frame, 0, 0, 16, 16);
            const data = ctx.getImageData(0, 0, 16, 16).data;
            const st = evaluateImagePixelStats(data, prefs);
            if (st && typeof st.lightRatio === 'number') ratios.push(st.lightRatio);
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
      return ratios;
    }

    // v3.1 统一决策管线 (R1/R2/R4) —— 唯一决策函数, 全部处理入口共用。
    // 优先级: 手动覆盖 > 元素规则(v3.3) > 学习规则 > 种子保护/强制反色 > 小元素门 + 策略门 > 像素分析。
    // decide-once: 决策一经达成即冻结 (decisionBySrc), 仅 clearCacheAndRescan 显式重置。
    // ==========================================
    async decideImage(img, src, opts) {
      if (!src) return;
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
      let maskCtx = null;
      if (!this.decisionBySrc.has(src) && state.maskAware !== false) {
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

      // 5.5 0.7.1 通用视觉与语义先验 (零名单: 圆形头像保护 / 标准文档容器内图表与大 SVG 提权)
      const gPrior = genericMediaPrior(img);
      if (gPrior.hint === 'protect' && gPrior.reason === 'round-avatar') {
        this.applyDecision(img, src, this.recordDecision(src, 'skip', 'generic-prior'));
        return;
      }
      if (gPrior.hint === 'diagram' && !info.contentContext) {
        info.contentContext = true;
      }

      // 6. 图片策略门 (R4: balanced 默认 —— 正文/大图反色, 封面网格与页面骨架跳过)
      if (!passesImagePolicy(info)) {
        this.applyDecision(img, src, this.recordDecision(src, 'skip', 'policy'));
        return;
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
        const job = analyzeSrc(src, img, getEvalPrefs(), state.regionSegment === true);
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
        this._rechecked = new Set();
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
          const a = links[i];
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
      } catch (e) { /* ignore */ }
      return false;
    }

    // —— v4.6 档 B/C pending 登记表 (有界 LRU ≤500; 可被 load / IO / Mutation 唤醒重判) ——
    registerPending(el, src) {
      if (!this.pendingEls) this.pendingEls = new Map();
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
    }
  }

  // ==========================================
  // 16. 图片特效引擎 (ImageFxEngine - R1 部分反色/指定色反色/特效)
  //     投递: content:url(blob) 替换渲染 (不改 src, 不破坏懒加载);
  //     悬停还原 (:hover + JS 类双通道), Alt+点击 kill switch, Alt+Shift+拖拽区域选取;
  //     队列 ≤2 并发 FIFO, 缓存 LRU 200 (evict 撤销 blob URL), 解码上限 4096px
  // ==========================================
  class ImageFxEngine {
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

  // ==========================================
  // 17. 视频特效引擎 (VideoFxEngine - R2 GPU 覆盖层 + PiP)
  //     仅当视频已有 positioned/transformed 祖先时创建覆盖层 (绝不改动站点布局);
  //     rVFC 逐帧渲染, 内部尺寸 ≤1080p, 暂停/隐藏时挂起; WebGL 不可用 → 静默回退 CSS 路径
  // ==========================================
  class VideoFxEngine {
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
  class VideoPrefetchScanner {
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
  function mediaDominanceActive() {
    try {
      const hil = window.__svi && window.__svi.engines ? window.__svi.engines.hil : null;
      return !!(hil && hil.mediaDominant);
    } catch (e) {
      return false;
    }
  }

  // ==========================================
  // 18. 背景图反色引擎 (BgImageEngine - B站评论缩略图等 background-image 元素)
  // ==========================================
  class BgImageEngine {
    constructor() {
      this.cache = new Map();       // url → isLight (每 URL 缓存)
      this.failed = new Map();      // url → 失败时间戳 (TTL 60s)
      this.waitingEls = new Map();  // url → 等待判定结果的元素集合 (判定后立即回填)
      this.inflight = new Set();
      this.elLastUrl = new WeakMap();
      this.pendingNodes = new Set();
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
      for (const node of nodes) {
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
      let els = [];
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
        if (metaIconReject || !passesCoverGuard(g)) {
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
          if (!this.waitingEls.has(abs)) this.waitingEls.set(abs, new Set());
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

  // ==========================================
  // 19. 背景替换引擎 (BackgroundReplaceEngine - 163 等浅色站点, 登录块原样保护)
  // ==========================================
  class BackgroundReplaceEngine {
    constructor() {
      this.active = false;
      this.activatedOnce = false;
      this.scanGen = 0;
      this.profile = null;
      this.bucketsBg = new Map(); // 色桶 key → 映射后 [r,g,b]
      this.bucketsFg = new Map();
      this.bucketsBd = new Map();
      this.shieldRgb = [];
      this.exclusionSelector = LOGIN_SELECTORS.join(',');
      this.pendingRoots = new Set();
      this.rescanTimer = null;
      this.styleNode = null;
      this.partialEls = new Set(); // v4.3: 局部改色元素集 (元素规则 action='recolor')
      this.initObserver();
    }

    initObserver() {
      try {
        this.mo = new MutationObserver((records) => this.onMutations(records));
        this.mo.observe(document.documentElement || document.body, {
          childList: true,
          subtree: true,
        });
      } catch (e) { /* ignore */ }
    }

    onMutations(records) {
      if (!this.active) return;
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
      for (const el of Array.from(this.partialEls)) {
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
      parts.push('.svi-capsule-root', '.svi-modal-mask', '#svi-toast');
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
          css += `${gate} [data-svi-bgr-bg="${key}"]{background-color:${rgbToHex(rgb)}!important;}`;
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
  function externalDarkThemeKind() {
    try {
      if (typeof document === 'undefined' || !document.documentElement) return null;
      const de = document.documentElement;
      if (de.getAttribute('data-darkreader-scheme') || de.getAttribute('data-darkreader-mode')) return 'external';
      if (document.querySelector('style.darkreader, style.darkreader--sync, style.darkreader--fallback')) return 'external';
      if (document.querySelector('meta[name="darkreader-lock"]')) return 'external';
      // Better Darker Docs (Google Docs/Sheets/Slides) 在 :root 挂 bdd-dark 类
      if (de.classList && (de.classList.contains('bdd-dark') || de.classList.contains('docs-dark-mode') || de.classList.contains('dark-mode-active'))) return 'docsdark';
      if (de.hasAttribute('data-docs-dark') || de.hasAttribute('data-docs-dark-mode')) return 'docsdark';
      // Google Docs 自身/插件常见深色标记
      if (document.querySelector('style#dark-docs-style, style#bdd-dark-style')) return 'docsdark';
      return null;
    } catch (e) { return null; }
  }

  // 站点级页级暗化的唯一入口 (取代原先各调用点直呼 applyBackgroundReplace)
  function applyPageDarkForSite(want) {
    let active = !!want;
    try {
      if (active && externalDarkThemeKind()) {
        active = false;
        try { StatsManager.count('pageDarkExternalYield'); } catch (e) { /* ignore */ }
      }
    } catch (e) { /* ignore */ }
    try {
      applyBackgroundReplace(active);
    } catch (e) {
      console.warn('[SmartInvert] 页级暗化切换失败:', e);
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
      console.warn('[SmartInvert] bgReplace toggle failed:', e);
    }
  }

  // ==========================================
  // 20. 媒体覆盖引擎 (MediaCoverageEngine - R8: canvas / 视频海报)
  //     canvas: 变更驱动 + 空闲扫描 (预算 100/轮), 渲染 ≥120×80 且未污染才评估;
  //     海报: 复用图片解码链评估, 浅色 → data-svi-poster (播放即由 play 事件摘除滤镜);
  //     绝不触碰 .svi-fx-overlay 画布 (特效引擎自有的 GPU 画布)
  // ==========================================
  class MediaCoverageEngine {
    constructor() {
      this.checked = new WeakSet();     // 已判定 canvas (DOM 引用级, 无泄漏)
      this.posterCache = new Map();     // poster url → isLight (LRU 100)
      this.pendingNodes = new Set();
      this.flushTimer = null;
      this.sweepTimer = null;
      this.lastSweep = 0;
      this.init();
      this.bindPlaybackListeners();
    }

    init() {
      try {
        this.mo = new MutationObserver((records) => this.onMutations(records));
        this.mo.observe(document.documentElement || document.body, {
          childList: true,
          subtree: true,
        });
      } catch (e) { /* ignore */ }
      requestIdle(() => this.tick(), 1500);
    }

    onMutations(records) {
      for (const m of records) {
        if (m.type === 'childList') {
          for (const node of m.addedNodes) {
            if (node.nodeType === 1) this.pendingNodes.add(node);
          }
        }
      }
      if (this.pendingNodes.size) {
        clearTimeout(this.flushTimer);
        this.flushTimer = setTimeout(() => this.flushPending(), 200);
      }
    }

    flushPending() {
      if (document.hidden) {
        this.flushTimer = setTimeout(() => this.flushPending(), 1500);
        return;
      }
      const nodes = Array.from(this.pendingNodes);
      this.pendingNodes.clear();
      let budget = 100;
      for (const node of nodes) {
        if (budget <= 0) break;
        try {
          if (node.tagName === 'CANVAS') { this.processCanvas(node); budget--; }
          if (node.querySelectorAll) {
            node.querySelectorAll('canvas').forEach((c) => {
              if (budget <= 0) return;
              this.processCanvas(c);
              budget--;
            });
            node.querySelectorAll('video[poster]').forEach((v) => this.processPoster(v));
          }
          if (node.tagName === 'VIDEO' && node.getAttribute('poster')) this.processPoster(node);
        } catch (e) { /* ignore */ }
      }
    }

    tick() {
      if (!document.body) return;
      if (!document.hidden && !mediaDominanceActive()) this.sweep();
      this.sweepTimer = setTimeout(() => this.tick(), 5000);
    }

    sweep() {
      const now = Date.now();
      if (now - this.lastSweep < 4500) return;
      this.lastSweep = now;
      let budget = 100;
      try {
        document.querySelectorAll('canvas').forEach((c) => {
          if (budget <= 0) return;
          this.processCanvas(c);
          budget--;
        });
        let posters = 0;
        document.querySelectorAll('video[poster]').forEach((v) => {
          if (posters >= 10) return;
          this.processPoster(v);
          posters++;
        });
      } catch (e) { /* ignore */ }
      // Shadow DOM 有界扫描
      let shadowBudget = 50;
      ShadowDomRegistry.forEachRoot((sr) => {
        if (shadowBudget <= 0) return;
        try {
          sr.querySelectorAll('canvas').forEach((c) => {
            if (shadowBudget <= 0) return;
            this.processCanvas(c);
            shadowBudget--;
          });
        } catch (e) { /* ignore */ }
      });
    }

    processCanvas(canvas) {
      if (!canvas || canvas.tagName !== 'CANVAS') return;
      if (canvas.classList && canvas.classList.contains('svi-fx-overlay')) return; // 特效画布绝不触碰
      if (this.checked.has(canvas)) return;
      const w = canvas.clientWidth || canvas.width || 0;
      const h = canvas.clientHeight || canvas.height || 0;
      if (w < 120 || h < 80) return; // 渲染尺寸门槛
      this.checked.add(canvas);
      // 8×8 探针: drawImage + getImageData (污染即抛 SecurityError → 跳过)
      let data = null;
      try {
        const probe = document.createElement('canvas');
        probe.width = 8;
        probe.height = 8;
        const pctx = probe.getContext('2d', { willReadFrequently: true });
        pctx.drawImage(canvas, 0, 0, 8, 8);
        const sample = pctx.getImageData(0, 0, 8, 8);
        let opaque = 0;
        for (let i = 3; i < sample.data.length; i += 4) {
          if (sample.data[i] >= 64) opaque++;
        }
        if (opaque < 8) return;
        data = sample.data;
      } catch (e) {
        return; // tainted canvas → 优雅跳过
      }
      const isLight = evaluateImagePixels(data, getEvalPrefs());
      StatsManager.count('canvasesAnalyzed');
      // v4.6: 首扫写点收口 —— 手动结论 (data-svi-manual / host|src) 幂等占优,
      // 像素分析不得把用户 Alt+点击的反色拉回 (根因 H8, 固定两连点)
      applyInvertState(canvas, isLight, 'pixel');
    }

    processPoster(video) {
      if (!video || video.tagName !== 'VIDEO') return;
      let url = '';
      try { url = video.getAttribute('poster') || ''; } catch (e) { /* ignore */ }
      if (!url || /^data:/i.test(url)) return;
      let abs = url;
      try { abs = new URL(url, location.href).href; } catch (e) { return; }
      const key = profileKey() + '|' + abs;
      if (video.dataset.sviPosterChecked === abs) return;
      video.dataset.sviPosterChecked = abs;
      // v0.6.7: 与 <img> / 背景图路径**同源**的封面/骨架豁免。列表页里的 <video poster> 就是封面
      // (视频卡片、合集面板、播放列表), 不豁免就会整片封面被反色 —— 与 <img> 路径"封面网格与页面
      // 骨架跳过"的既有策略相左。独立播放器上的海报不在卡片/网格/骨架上下文里, 结论不变。
      const pg = buildBgGuardInfo(video, abs);
      if ((pg.metaIcon && !pg.contentContext) || !passesCoverGuard(pg)) {
        StatsManager.count('posterCoverGuarded');
        delete video.dataset.sviPoster;
        return;
      }
      let decision = this.posterCache.has(key) ? this.posterCache.get(key) : null;
      if (decision === null) {
        if (this._posterInflight && this._posterInflight.has(abs)) return;
        this._posterInflight = this._posterInflight || new Set();
        this._posterInflight.add(abs);
        analyzeSrc(abs, null, getEvalPrefs())
          .then((r) => {
            this._posterInflight.delete(abs);
            if (!r.ok) return;
            if (this.posterCache.size >= 100) this.posterCache.delete(this.posterCache.keys().next().value);
            this.posterCache.set(key, r.isLight);
            this.applyPoster(video, abs, r.isLight);
          })
          .catch(() => { this._posterInflight.delete(abs); });
        return;
      }
      this.applyPoster(video, abs, decision);
    }

    applyPoster(video, abs, isLight) {
      try {
        if (isLight) {
          video.dataset.sviPoster = 'light';
          StatsManager.count('postersInverted');
        } else {
          delete video.dataset.sviPoster;
        }
      } catch (e) { /* ignore */ }
    }

    // 播放状态捕获监听: data-svi-poster 滤镜仅在非播放时生效
    bindPlaybackListeners() {
      document.addEventListener('play', (e) => {
        try {
          if (e.target && e.target.tagName === 'VIDEO') e.target.classList.add('svi-playing');
        } catch (err) { /* ignore */ }
      }, true);
      document.addEventListener('pause', (e) => {
        try {
          if (e.target && e.target.tagName === 'VIDEO') e.target.classList.remove('svi-playing');
        } catch (err) { /* ignore */ }
      }, true);
      document.addEventListener('ended', (e) => {
        try {
          if (e.target && e.target.tagName === 'VIDEO') e.target.classList.remove('svi-playing');
        } catch (err) { /* ignore */ }
      }, true);
    }
  }

  // ==========================================
  // 20.5 v6.2 区域渲染层 (RegionRenderEngine) —— 把 RegionMask 渲染成可见的部分反色
  //   设计: .trellis/tasks/09-25-v6-partial-render/design.md (D1~D7)
  //   契约: .trellis/spec/frontend/region-mask-contract.md (**冻结**) —— 本层只消费不重实现分割
  //
  //   为什么用 backdrop-filter: 它在**合成器层**采样, 不读像素 —— 跨域图 / 跨域视频 / DRM 视频
  //   同样能反色 (克隆层方案会因缺 crossorigin 直接失败, 且动图会从第 0 帧重播)。
  //   探针实测 (dev/probe-partial-backdrop.js): 带 clip-path / mask-image 的覆盖层上
  //   backdrop-filter 只反色选区, video 与 img 行为逐项一致。
  //
  //   默认关闭 (regionRender=false): 关闭时零覆盖层、零属性写入、零新增节点。
  // ==========================================

  // 覆盖层降级原因码 → 计数键 (固定键集, 对齐 freshCounters 的既有约定)
  const REGION_RENDER_DEGRADES = {
    'ancestor-filter': 'regionRenderDegradeAncestorFilter',
    'ancestor-opacity': 'regionRenderDegradeAncestorOpacity',
    'ancestor-blend': 'regionRenderDegradeAncestorBlend',
    'ancestor-backdrop': 'regionRenderDegradeAncestorBackdrop',
    'no-positioned-ancestor': 'regionRenderDegradeNoPositioned',
    'mutex-fx': 'regionRenderDegradeMutexFx',
    'mutex-tune': 'regionRenderDegradeMutexTune',
    'overlay-budget': 'regionRenderDegradeOverlayBudget',
    'no-mask': 'regionRenderDegradeNoMask',
    'not-ready': 'regionRenderDegradeNotReady',
  };

  // 降级原因的中文说明 (供 toast 与 v6-4 的面板诊断行共用; 单一真源)
  const REGION_RENDER_DEGRADE_TEXT = {
    'ancestor-filter': '祖先元素带 filter, 覆盖层采样不到画面',
    'ancestor-opacity': '祖先元素半透明, 覆盖层采样不到画面',
    'ancestor-blend': '祖先元素用了混合模式, 覆盖层采样不到画面',
    'ancestor-backdrop': '祖先元素自身也是 backdrop-filter',
    'no-positioned-ancestor': '页面没有可用的定位祖先',
    'mutex-fx': '该元素正在用图片特效',
    'mutex-tune': '该视频正在用画面调节',
    'overlay-budget': '覆盖层数量已达上限',
    'no-mask': '没有可用的区域掩码',
    'not-ready': '元素尺寸/图像尚未就绪',
  };

  // ---- 几何映射 (纯函数, 单测契约 / design D2) ----

  // 内容盒在**元素盒坐标系**中的矩形 (px)。语义严格按 CSS object-fit / object-position:
  //   fill 拉伸铺满 / contain 等比装下(留边) / cover 等比盖满(可溢出被裁) / none 原始尺寸 /
  //   scale-down 取 none 与 contain 中更小的那个。
  //   posX/posY 是 object-position 的百分比 (0~1, 默认 0.5) —— 与规范一致:
  //   偏移量 = (盒尺寸 - 内容尺寸) * 百分比 (所以 cover 时它是负数, 表示裁切的起点)。
  //   固有尺寸未知 (0) → 退化为 fill (无法算比例, 只能铺满)。
  function regionContentRect(natW, natH, boxW, boxH, fit, posX, posY) {
    const w0 = Number(boxW) || 0;
    const h0 = Number(boxH) || 0;
    const nw = Number(natW) || 0;
    const nh = Number(natH) || 0;
    if (w0 <= 0 || h0 <= 0) return { x: 0, y: 0, w: 0, h: 0 };
    if (nw <= 0 || nh <= 0) return { x: 0, y: 0, w: w0, h: h0 };
    const f = fit || 'fill';
    let w = w0;
    let h = h0;
    if (f !== 'fill') {
      const scaleContain = Math.min(w0 / nw, h0 / nh);
      const scaleCover = Math.max(w0 / nw, h0 / nh);
      let s;
      if (f === 'contain') s = scaleContain;
      else if (f === 'cover') s = scaleCover;
      else if (f === 'none') s = 1;
      else if (f === 'scale-down') s = Math.min(1, scaleContain);
      else s = null; // 未知关键字 → 按 fill
      if (s !== null) { w = nw * s; h = nh * s; }
    }
    const px = (typeof posX === 'number' && isFinite(posX)) ? posX : 0.5;
    const py = (typeof posY === 'number' && isFinite(posY)) ? posY : 0.5;
    return { x: (w0 - w) * px, y: (h0 - h) * py, w: w, h: h };
  }

  // 把内容盒坐标的掩码**重采样进元素盒坐标网格** —— 两表达共用的唯一映射 (design D2)。
  //   逐输出格取中心点, 逆映射回掩码网格取最近格 (点采样):
  //   内容盒之外一律 0 (保持原色) —— 那部分不是图像像素, 反它没有意义。
  //   为什么"先进元素盒坐标再 100% 铺满", 而不是用 mask-size 百分比:
  //   letterbox 与裁切需要同时表达缩放**与偏移**, 而 mask-position 的百分比语义
  //   (相对"多余空间") 与"内容盒偏移"不是同一件事; 统一映射后两种表达只是同一套变换的两个消费者。
  function regionBoxGrid(mask, rect, elemW, elemH, outN) {
    const n = Math.max(4, Math.min(64, Math.round(outN || mask.gw || 16)));
    const cells = new Uint8Array(n * n);
    if (!mask || !mask.data || !rect || rect.w <= 0 || rect.h <= 0 || elemW <= 0 || elemH <= 0) {
      return { n: n, cells: cells };
    }
    for (let y = 0; y < n; y++) {
      const cy = ((y + 0.5) / n) * elemH;
      const my = ((cy - rect.y) / rect.h) * mask.gh;
      if (my < 0 || my >= mask.gh) continue;
      const mrow = Math.floor(my) * mask.gw;
      for (let x = 0; x < n; x++) {
        const cx = ((x + 0.5) / n) * elemW;
        const mx = ((cx - rect.x) / rect.w) * mask.gw;
        if (mx < 0 || mx >= mask.gw) continue;
        if (mask.data[mrow + Math.floor(mx)]) cells[y * n + x] = 1;
      }
    }
    return { n: n, cells: cells };
  }

  // 元素盒网格 → 渲染表达。**直接复用 v6-1 的 deriveRegionExpr** (精确矩形分解),
  //   于是 I7「两表达渲染结果像素级等价」是**构造性成立**的:
  //   矢量表达就是同一份元素盒网格的 ≤K 个精确矩形, 与位图表达逐格一致。
  //   (这也让消费方不需要分支: 只读 expr.kind。)
  function regionRenderExpr(mask, rect, elemW, elemH, opts) {
    const box = regionBoxGrid(mask, rect, elemW, elemH, opts && opts.n);
    const expr = deriveRegionExpr(box.cells, box.n, box.n, opts || REGION_DEFAULTS);
    return { n: box.n, cells: box.cells, expr: expr };
  }

  // ---- 祖先链探测 (design D3; PRD 标为最高风险) ----

  // 纯函数: 由祖先链上的样式快照判 backdrop root 是否可用。
  //   为什么这些会让 backdrop-filter 采样不到画面: 它们各自建立新的 **backdrop root**
  //   (filter / opacity<1 / mix-blend-mode / 自身 backdrop-filter 都是分组隔离属性),
  //   覆盖层于是只能采样到"该祖先之后"的内容 —— 也就是看不到媒体本身的像素。
  //   命中即**显式降级** (退回整图判定), 绝不静默失效。
  function regionRootVerdict(styles) {
    const list = styles || [];
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      if (!s) continue;
      const f = String(s.filter || 'none');
      if (f && f !== 'none') return { ok: false, reason: 'ancestor-filter' };
      const o = (s.opacity === '' || s.opacity == null) ? 1 : Number(s.opacity);
      if (isFinite(o) && o < 1) return { ok: false, reason: 'ancestor-opacity' };
      const b = String(s.mixBlendMode || 'normal');
      if (b && b !== 'normal') return { ok: false, reason: 'ancestor-blend' };
      const bd = String(s.backdropFilter || 'none');
      if (bd && bd !== 'none') return { ok: false, reason: 'ancestor-backdrop' };
    }
    return { ok: true, reason: '' };
  }

  // ---- 元素级滤镜互斥 (design D4; PRD R7) ----
  //   优先级: **用户显式配置的元素级滤镜 > 部分反色**。
  //   图片特效 (luma/grayscale/sepia/custom) 与视频画面调节 (videoTune) 都是元素级 filter,
  //   与「本层要求元素本体 filter: none」直接冲突。它们是用户逐项选出来的, 不能被自动区域分割静默顶掉。
  function regionMutexVerdict(el, st) {
    const s = st || state;
    const isVideo = !!(el && el.tagName === 'VIDEO');
    try {
      if (el && el.getAttribute && el.getAttribute('data-svi-fx') && el.getAttribute('data-svi-fx-off') !== 'true') {
        return { ok: false, reason: 'mutex-fx' };
      }
    } catch (e) { /* ignore */ }
    // 视频画面调节是元素级 filter 链的一环 (内联 filter = 反色链 + 调节链), 与「本体无 filter」硬冲突。
    //   真源就是 state.videoTune.enabled —— 不另立属性门 (避免出现两处开关)。
    if (isVideo && s && s.videoTune && s.videoTune.enabled === true) {
      return { ok: false, reason: 'mutex-tune' };
    }
    return { ok: true, reason: '' };
  }

  // ---- 渲染引擎: 挂载 / 卸载 / 重算 / 诊断 ----

  const REGION_FILTER_FALLBACK = 'invert(1) hue-rotate(180deg) brightness(0.92) contrast(0.90)';

  const RegionRenderEngine = {
    mounts: new Map(),        // Element → 记录
    epoch: 0,                 // 偏好变更递增 → 祖先链探测缓存失效
    rootCache: (typeof WeakMap === 'function') ? new WeakMap() : null,
    seq: 0,                   // clipPath id 序号

    enabled() {
      return state.regionRender === true;
    },

    maxOverlays() {
      return Math.max(1, Math.min(50, Math.round(Number(state.regionOverlayMax) || 8)));
    },

    // 定位基准: 覆盖层要挂在**最近的 positioned 祖先**里, 并用元素的 offsetLeft/Top 对齐。
    //   没有 positioned 祖先 → 覆盖层会相对 initial containing block 定位, 与元素错位 →
    //   按 design D5 **不挂载** (绝不为了定位去改站点的 position)。
    positionedAncestor(el) {
      try {
        if (el && el.offsetParent) return el.offsetParent;
      } catch (e) { /* ignore */ }
      try {
        let p = el && el.parentElement;
        let hops = 0;
        while (p && hops < 200) {
          const pos = (typeof getComputedStyle === 'function') ? getComputedStyle(p).position : '';
          if (pos && pos !== 'static') return p;
          p = p.parentElement;
          hops++;
        }
      } catch (e) { /* ignore */ }
      return null;
    },

    // 祖先链探测 (design D3)。**只在挂载 / 重算时调用**, 帧内同步路径绝不新增查询。
    rootVerdict(el) {
      const cached = this.rootCache ? this.rootCache.get(el) : null;
      if (cached && cached.epoch === this.epoch) return cached.verdict;
      const styles = [];
      try {
        let p = el && el.parentElement;
        let hops = 0;
        while (p && hops < 200 && typeof getComputedStyle === 'function') {
          const cs = getComputedStyle(p);
          styles.push({
            filter: cs.filter,
            opacity: cs.opacity,
            mixBlendMode: cs.mixBlendMode,
            backdropFilter: cs.backdropFilter || cs.webkitBackdropFilter,
          });
          p = p.parentElement;
          hops++;
        }
      } catch (e) { /* ignore → 按可用处理 */ }
      const verdict = regionRootVerdict(styles);
      if (this.rootCache && typeof this.rootCache.set === 'function') {
        this.rootCache.set(el, { epoch: this.epoch, verdict: verdict });
      }
      return verdict;
    },

    degrade(el, reason) {
      const key = REGION_RENDER_DEGRADES[reason] || REGION_RENDER_DEGRADES['not-ready'];
      this.degradeByReason[reason] = (this.degradeByReason[reason] || 0) + 1;
      this.lastDegradeReason = reason;
      try { StatsManager.count(key); } catch (e) { /* ignore */ }
      // 同屏可见地可解释 (PRD R4/R7 的「绝不静默失效」): 每个原因**每会话只提示一次** ——
      //   一页可能有几十张图命中同一个原因, 不做去重就是 toast 风暴。
      try {
        if (!this._notified[reason]) {
          this._notified[reason] = 1;
          showToast('部分反色已降级为整图反色: ' + (REGION_RENDER_DEGRADE_TEXT[reason] || reason));
        }
      } catch (e) { /* ignore */ }
      return false;
    },
    _notified: {},
    degradeByReason: {},
    lastDegradeReason: '',
    lastRecalcReason: '',

    // 挂载: 返回 true = 本层已接管渲染 (调用方**不得**再写元素级反色)。
    mount(el, mask, src) {
      if (!this.enabled() || !el) return false;
      if (!mask || mask.source !== 'region') { return this.degrade(el, 'no-mask'); }
      const v = validateRegionMask(mask);
      if (!v.ok) { return this.degrade(el, 'no-mask'); }

      const mutex = regionMutexVerdict(el);
      if (!mutex.ok) return this.degrade(el, mutex.reason);

      const anc = this.positionedAncestor(el);
      if (!anc) return this.degrade(el, 'no-positioned-ancestor');

      const root = this.rootVerdict(el);
      if (!root.ok) return this.degrade(el, root.reason);

      if (this.mounts.size >= this.maxOverlays() && !this.mounts.has(el)) {
        return this.degrade(el, 'overlay-budget');
      }

      // —— 几何: 元素盒 + 内容盒 → 元素盒坐标网格 ——
      let elemW = 0;
      let elemH = 0;
      let natW = 0;
      let natH = 0;
      let fit = 'fill';
      let posX = 0.5;
      let posY = 0.5;
      try {
        elemW = el.clientWidth || el.offsetWidth || 0;
        elemH = el.clientHeight || el.offsetHeight || 0;
        natW = el.naturalWidth || el.videoWidth || el.width || 0;
        natH = el.naturalHeight || el.videoHeight || el.height || 0;
        if (typeof getComputedStyle === 'function') {
          const cs = getComputedStyle(el);
          fit = cs.objectFit || 'fill';
          const pos = String(cs.objectPosition || '50% 50%').split(/\s+/);
          const frac = (t) => {
            if (!t) return null;
            if (t === 'left' || t === 'top') return 0;
            if (t === 'center') return 0.5;
            if (t === 'right' || t === 'bottom') return 1;
            const m = /^(-?[\d.]+)%$/.exec(t);
            if (m) return Math.max(0, Math.min(1, Number(m[1]) / 100));
            return null;
          };
          const fx = frac(pos[0]);
          const fy = frac(pos[1]);
          if (fx != null) posX = fx;
          if (fy != null) posY = fy;
        }
      } catch (e) { /* ignore */ }
      if (elemW <= 0 || elemH <= 0 || natW <= 0 || natH <= 0) return this.degrade(el, 'not-ready');

      const rect = regionContentRect(natW, natH, elemW, elemH, fit, posX, posY);
      // 自动结果 (未经纠正) —— 纠正模式必须在**它**上面取连通域, 否则翻过一次后区域会与背景
      // 合并, 再点一下就会翻转整张图 (实测踩到, 见 implement.md 偏离 2)
      const builtAuto = regionRenderExpr(mask, rect, elemW, elemH, { n: mask.gw, kRects: state.regionKRects });
      // v6.3: 有用户纠正就用「纠正后的网格」重算表达 (复用同一套渲染路径, 零特殊分支)
      const built = regionCorrectionPatch(el, src, builtAuto);

      // —— 覆盖层节点 (复用既有 .svi-fx-overlay 的纪律: absolute / pointer-events:none / 最小 z-index) ——
      let rec = this.mounts.get(el);
      const doc = (typeof document !== 'undefined') ? document : null;
      if (!doc || typeof doc.createElement !== 'function') return this.degrade(el, 'not-ready');
      let node = rec && rec.node;
      if (!node || !node.isConnected) {
        node = doc.createElement('div');
        node.className = 'svi-region-overlay';
        node.setAttribute('aria-hidden', 'true');
      }
      node.style.position = 'absolute';
      node.style.left = el.offsetLeft + 'px';
      node.style.top = el.offsetTop + 'px';
      node.style.width = elemW + 'px';
      node.style.height = elemH + 'px';
      node.style.pointerEvents = 'none';
      node.style.zIndex = '1';
      node.style.borderRadius = 'inherit';
      // 滤镜串**只引用变量**, 不写字面量 —— 与整图路径逐字符一致由构造保证 (PRD R1 的 AC)
      node.style.backdropFilter = 'var(--svi-img-filter, ' + REGION_FILTER_FALLBACK + ')';

      // —— 掩码表达 (design D2 / 偏离 1: 用同步 data URL, 不用异步 blob) ——
      let maskEl = null;
      // 复用节点时先清空子节点: 里面只放 clipPath 容器, 不清会一次挂载叠一份定义
      try { while (node.firstChild) node.removeChild(node.firstChild); } catch (e) { /* ignore */ }
      if (built.expr.kind === 'bitmap') {
        const url = this.encodeBitmap(built.cells, built.n, doc);
        if (!url) return this.degrade(el, 'not-ready');
        node.style.setProperty('-webkit-mask-image', 'url("' + url + '")');
        node.style.setProperty('mask-image', 'url("' + url + '")');
        node.style.setProperty('-webkit-mask-size', '100% 100%');
        node.style.setProperty('mask-size', '100% 100%');
        node.style.setProperty('mask-repeat', 'no-repeat');
        node.style.clipPath = 'none';
        node.maskUrl = url;
      } else {
        maskEl = this.makeClip(built.expr, doc);
        node.style.setProperty('mask-image', 'none');
        node.style.setProperty('-webkit-mask-image', 'none');
        node.style.clipPath = 'url(#' + maskEl.id + ')';
        node.maskUrl = '';
        // **clipPath 必须挂在被裁剪元素之外** (放成同级兄弟, 而不是塞进覆盖层内部)。
        //   实测教训 (implement.md 偏离 3): 把定义放进被 `clip-path: url(#…)` 引用的那个元素里,
        //   Chromium 会解析不到 → 整块元素盒被反色 (看起来"掩码没生效"), 而位图路是对的。
        //   生命周期仍归覆盖层记录管: unmount 里连同 svg 一起摘除。
      }

      if (node.parentNode !== anc) {
        // 元素换了定位祖先 (站点重排/移动) → 覆盖层必须跟着搬, 否则 containing block 变了会整体错位
        try { anc.appendChild(node); } catch (e) { return this.degrade(el, 'not-ready'); }
      }
      // 矢量表达的 clipPath 容器: 与覆盖层同级 (必须在被裁剪元素之外才解析得到)
      if (maskEl && maskEl.svg.parentNode !== anc) {
        try { anc.appendChild(maskEl.svg); } catch (e) { /* ignore */ }
      }

      // —— 元素本体不得再有反色滤镜 (R1): 撤销属性门, 让覆盖层独担 ——
      try { applyInvertState(el, false, 'region-render'); } catch (e) { /* ignore */ }
      try { el.setAttribute('data-svi-region', 'true'); } catch (e) { /* ignore */ }

      rec = {
        el: el, node: node, clip: maskEl, src: src || '',
        key: mask.key || '', epoch: this.epoch,
        lastCalcAt: Date.now(), recalc: 'mount',
        built: built,          // 元素盒网格 + 表达 (可能已叠加纠正)
        builtAuto: builtAuto,  // 未经纠正的自动结果 (纠正模式取连通域的基准)
        // 判定指纹: 重算调度用它判断"这一轮判定有没有变" (变了才动 DOM)
        maskData: String(mask.key || '') + '|' + regionCoverage(mask.data).toFixed(4),
      };
      this.mounts.set(el, rec);
      try { StatsManager.count('regionOverlaysMounted'); } catch (e) { /* ignore */ }
      // 事件与清扫只在"有层"时存在: 第一层挂上才装监听/定时器, 最后一层拆掉就全撤 (零层零开销)
      try { this.watchMediaEvents(); } catch (e) { /* ignore */ }
      // 视频/GIF 才需要重算调度; 静态图零定时器
      try { this.scheduleFor(el, src); } catch (e) { /* ignore */ }
      return true;
    },

    // 元素盒网格 → PNG data URL (同步; 见 design 偏离 1)。255 = 反色 (显示被 backdrop 反色的像素)。
    //   **关键**: CSS `mask-image` 的默认 `mask-mode: match-source` 对栅格图走 **alpha 通道** ——
    //   不是亮度! 所以"不反色"的格必须写成 **alpha=0** (透明), 光把 RGB 涂黑是没用的:
    //   alpha 全 255 等于整块遮罩, 覆盖层会把整个元素盒都反色 (实测踩到, 见 implement.md 偏离 2)。
    encodeBitmap(cells, n, doc) {
      try {
        const cv = doc.createElement('canvas');
        cv.width = n;
        cv.height = n;
        const ctx = cv.getContext('2d');
        if (!ctx) return '';
        const img = ctx.createImageData(n, n);
        for (let i = 0; i < cells.length; i++) {
          const on = cells[i] ? 255 : 0;
          img.data[i * 4] = 255;          // RGB 统一白: 决定遮罩的是 alpha
          img.data[i * 4 + 1] = 255;
          img.data[i * 4 + 2] = 255;
          img.data[i * 4 + 3] = on;       // 反色处不透明, 其余全透明
        }
        ctx.putImageData(img, 0, 0);
        return cv.toDataURL('image/png');
      } catch (e) { return ''; }
    },

    // 矢量表达 → <clipPath clipPathUnits="objectBoundingBox"> + clip-path: url(#id)
    //   **必须是单个 <path> 带 clip-rule:evenodd**, 不能写成「一个整盒 rect + 若干洞 rect」:
    //   clipPath 内**多个子元素之间是取并集** —— 「整盒 ∪ 洞」= 整盒, 于是掩码完全不生效
    //   (实测踩到: 色块被一起反色, 而同时用 mask-image 的位图路是对的, 见 implement.md 偏离 3)。
    //   单条 path 内的子路径之间才按 clip-rule 计算: 洞在外框内部 → 交叉数为偶 → 被挖掉
  //   (v6.4 R3: 原句尾的对勾字形已去掉 —— 码位扫描要求三处路径零 emoji 字形)
    //   (这与探针 dev/probe-partial-backdrop.js 的 sviDonut 用例同构)。
    //   holes = 「整盒 ∖ 洞」; islands = 「只有孤岛」→ 两种都是同一份 path, 只差外框那一段。
    makeClip(expr, doc) {
      const ns = 'http://www.w3.org/2000/svg';
      const id = 'svi-region-clip-' + (++this.seq);
      const svg = doc.createElementNS(ns, 'svg');
      svg.setAttribute('width', '0');
      svg.setAttribute('height', '0');
      svg.setAttribute('aria-hidden', 'true');
      svg.style.position = 'absolute';
      const cp = doc.createElementNS(ns, 'clipPath');
      cp.setAttribute('id', id);
      cp.setAttribute('clipPathUnits', 'objectBoundingBox');
      const rects = expr.kind === 'holes' ? expr.holes : expr.polys;
      const seg = [];
      if (expr.kind === 'holes') seg.push('M0 0 H1 V1 H0 Z'); // 外框 (顺时针)
      for (let i = 0; i < rects.length; i++) {
        const q = rects[i];
        seg.push('M' + q.x + ' ' + q.y + ' H' + (q.x + q.w) + ' V' + (q.y + q.h) + ' H' + q.x + ' Z');
      }
      const path = doc.createElementNS(ns, 'path');
      path.setAttribute('d', seg.join(' '));
      path.setAttribute('clip-rule', 'evenodd');
      cp.appendChild(path);
      svg.appendChild(cp);
      return { id: id, svg: svg, node: cp, d: seg.join(' ') };
    },

    unmount(el, why) {
      const rec = this.mounts.get(el);
      if (!rec) return false;
      // 先停调度 (定时器与 seek 监听), 再拆节点 —— 顺序反了会让定时器回来操作已拆的层
      try { clearInterval(rec.timer); } catch (e) { /* ignore */ }
      try { if (rec.onSeek && el && el.removeEventListener) el.removeEventListener('seeked', rec.onSeek); } catch (e) { /* ignore */ }
      this.mounts.delete(el);
      try { if (rec.node && rec.node.parentNode) rec.node.parentNode.removeChild(rec.node); } catch (e) { /* ignore */ }
      try { if (rec.clip && rec.clip.svg && rec.clip.svg.parentNode) rec.clip.svg.parentNode.removeChild(rec.clip.svg); } catch (e) { /* ignore */ }
      try { if (el && el.removeAttribute) el.removeAttribute('data-svi-region'); } catch (e) { /* ignore */ }
      try { StatsManager.count('regionOverlaysUnmounted'); } catch (e) { /* ignore */ }
      this.lastUnmountReason = why || '';
      if (this.mounts.size === 0) { try { this.unwatchMediaEvents(); } catch (e) { /* ignore */ } }
      return true;
    },

    unmountAll(why) {
      const els = Array.from(this.mounts.keys());
      for (let i = 0; i < els.length; i++) this.unmount(els[i], why || 'all');
      return els.length;
    },
    lastUnmountReason: '',

    // 重算: 几何与掩码都可能变 (元素尺寸变了 / 视频换了场景 / 缓存被淘汰)
    //   为什么要真正**重采样**: 主场景是视频/GIF —— 掩码的对象就是"当前这一帧的画面"。
    //   走 analyzeSrc(wantGrid) 拿到新网格 → 显式失效同键缓存项 → regionMaskTake 重新分割,
    //   再与旧掩码比对: 一模一样就不动 DOM (省一次重挂, 也避免闪烁)。
    async recalc(el, why) {
      const rec = this.mounts.get(el) || (this._suspended && this._suspended.get(el)) || null;
      if (!rec) return false;
      this.lastRecalcReason = why || 'manual';
      // 键优先用**当下**重算的 (元素可能已加载完成/尺寸变了), 旧键只作兜底
      let liveKey = '';
      try { liveKey = regionMaskKeyFor(el); } catch (e) { /* ignore */ }
      const key = liveKey || rec.key;
      let grid = null;
      try {
        const r = await analyzeSrc(rec.src, el, getEvalPrefs(), true);
        grid = r && r.grid;
      } catch (e) { /* ignore → 退化为沿用旧掩码 */ }
      let mask = null;
      try {
        if (grid) {
          regionCacheDelete(key); // 显式失效: 重算调度要的是**重新判定**, 不是"命中就沿用"
          mask = regionMaskTake(grid, { key: key });
        } else {
          mask = regionCache.get(key) || null;
        }
      } catch (e) { /* ignore */ }
      try { StatsManager.count('regionRecalcs'); } catch (e) { /* ignore */ }
      if (!mask || mask.source !== 'region') { this.unmount(el, 'no-mask'); return false; }
      const prevData = rec.maskData || '';
      const nextData = String(key) + '|' + regionCoverage(mask.data).toFixed(4);
      rec.maskData = nextData;
      if (prevData === nextData && this.mounts.has(el)) {
        // 判定没变 → 只更新几何 (尺寸可能变了), 不重挂
        return this.mount(el, mask, rec.src);
      }
      this.unmount(el, 'recalc');
      return this.mount(el, mask, rec.src);
    },

    // ---- 视频/GIF 重算调度 (R6 / design D6) ----
    //   为什么必须低频: 掩码重算要重新采样一帧 (analyzeSrc), 逐帧做等于把判定拖进热路径。
    //   帧间沿用旧掩码是**安全的** —— backdrop-filter 由合成器逐帧重采样 (探针已验),
    //   所以滞后的只是"哪块该反", 反色本身仍是实时的。
    isVideo(el) { return !!(el && el.tagName === 'VIDEO'); },

    // 动图判定: 优先用 v5-4 已经落库的判定原因 (animated-*), 否则退化为扩展名启发式
    isAnimated(el, src) {
      try {
        const eng = (window.__svi && window.__svi.engines) ? window.__svi.engines.image : null;
        const d = (eng && eng.decisionBySrc && src) ? eng.decisionBySrc.get(src) : null;
        if (d && d.reason && String(d.reason).indexOf('animated-') === 0) return true;
      } catch (e) { /* ignore */ }
      return /\.gif(\?|#|$)/i.test(String(src || ''));
    },

    scheduleFor(el, src) {
      const rec = this.mounts.get(el);
      if (!rec) return false;
      // 「仅静态图」降级开关: 视频/GIF 不挂覆盖层 (规避场景渐变时的掩码滞后 —— 这是 D5 的已知代价)
      if (state.regionStaticOnly === true && (this.isVideo(el) || this.isAnimated(el, src))) return false;
      if (!this.isVideo(el) && !this.isAnimated(el, src)) return false; // 静态图无需调度
      this.watchMediaEvents();
      const period = Math.max(200, Math.min(5000, Math.round(Number(state.regionHeartbeatMs) || 1000)));
      try { clearInterval(rec.timer); } catch (e) { /* ignore */ }
      rec.timer = setInterval(() => { this.recalc(el, 'heartbeat'); }, period);
      if (this.isVideo(el)) {
        rec.onSeek = () => { this.recalc(el, 'seek'); }; // 跳转往往就是换场景
        try { el.addEventListener('seeked', rec.onSeek); } catch (e) { /* ignore */ }
      }
      return true;
    },

    unschedule(el) {
      const rec = this.mounts.get(el);
      if (rec) {
        try { clearInterval(rec.timer); } catch (e) { /* ignore */ }
        try { if (rec.onSeek && el.removeEventListener) el.removeEventListener('seeked', rec.onSeek); } catch (e) { /* ignore */ }
      }
      if (this.mounts.size === 0) this.unwatchMediaEvents();
    },

    // 场景跃变入口 (由视频状态机在**反色状态发生变化**时调用 —— 那就是 v5-4 意义上的"场景变了")。
    //   节流 300ms: 跃变可能连续触发, 掩码重算不必跟着连发。
    onSceneChange(el) {
      if (!this.enabled() || !el || !this.mounts.has(el)) return false;
      const now = Date.now();
      if (this._lastSceneAt && now - this._lastSceneAt < 300) return false;
      this._lastSceneAt = now;
      this.recalc(el, 'scene');
      return true;
    },
    _lastSceneAt: 0,

    // ---- 全屏 / PiP (R5 / design D6) ----
    //   全屏元素渲染在**顶层**, 页面里的覆盖层够不到它 → 覆盖层会"脱离"。处置: 暂停该元素的
    //   部分反色 (卸载覆盖层, 退回整图反色), 退出后再恢复。**同屏可见地可解释**: 给一次 toast。
    watchMediaEvents() {
      if (this._watching) return;
      const doc = (typeof document !== 'undefined') ? document : null;
      if (!doc || !doc.addEventListener) return;
      this._watching = true;
      this._suspended = new Map();
      this._onFs = () => { try { this.handleFullscreen(); } catch (e) { /* ignore */ } };
      this._onPip = (e) => { try { this.handlePip(e); } catch (err) { /* ignore */ } };
      doc.addEventListener('fullscreenchange', this._onFs);
      doc.addEventListener('webkitfullscreenchange', this._onFs);
      doc.addEventListener('mozfullscreenchange', this._onFs);
      doc.addEventListener('enterpictureinpicture', this._onPip, true);
      doc.addEventListener('leavepictureinpicture', this._onPip, true);
      // 掉线清扫 (R8): 元素被移除 / SPA 换页后覆盖层必须一并回收。
      //   为什么用低频轮询而不是 MutationObserver: 账本最多 regionOverlayMax 条 (默认 8),
      //   一次 sweep 只是 8 次 isConnected 读; 而 MutationObserver 要给整棵子树挂回调,
      //   在长页面上得不偿失。定时器只在**有层时**存在, 零层时连定时器都没有。
      try { clearInterval(this._sweepTimer); } catch (e) { /* ignore */ }
      this._sweepTimer = setInterval(() => { try { this.sweepDetached(); } catch (e) { /* ignore */ } }, 2000);
    },

    // 清扫: 元素已脱离文档 → 卸载 (同时清掉它的暂停记录)
    sweepDetached() {
      let n = 0;
      Array.from(this.mounts.keys()).forEach((el) => {
        try { if (!el.isConnected) { this.unmount(el, 'detached'); n++; } } catch (e) { /* ignore */ }
      });
      if (this._suspended) {
        Array.from(this._suspended.keys()).forEach((el) => {
          try { if (!el.isConnected) this._suspended.delete(el); } catch (e) { /* ignore */ }
        });
      }
      return n;
    },

    unwatchMediaEvents() {
      const doc = (typeof document !== 'undefined') ? document : null;
      if (!this._watching || !doc || !doc.removeEventListener) return;
      this._watching = false;
      try {
        doc.removeEventListener('fullscreenchange', this._onFs);
        doc.removeEventListener('webkitfullscreenchange', this._onFs);
        doc.removeEventListener('mozfullscreenchange', this._onFs);
        doc.removeEventListener('enterpictureinpicture', this._onPip, true);
        doc.removeEventListener('leavepictureinpicture', this._onPip, true);
      } catch (e) { /* ignore */ }
      // 注意: 这里**不恢复**被暂停的层 —— unwatch 只在"最后一层也被拆掉"或整体拆除时发生,
      //   此时恢复反而会凭空长出一层 (与调用方的意图相反)。恢复只走 handleFullscreen/handlePip。
      if (this._suspended) this._suspended.clear();
      try { clearInterval(this._sweepTimer); } catch (e) { /* ignore */ }
      this._sweepTimer = null;
    },
    _watching: false,
    _suspended: null,

    fullscreenElement() {
      const doc = (typeof document !== 'undefined') ? document : null;
      if (!doc) return null;
      return doc.fullscreenElement || doc.webkitFullscreenElement || doc.mozFullScreenElement || null;
    },

    // 暂停 = 卸载但**记住** (掩码还在缓存里, 退出后能原样恢复)
    suspend(el, why) {
      const rec = this.mounts.get(el);
      if (!rec) return false;
      if (!this._suspended) this._suspended = new Map();
      this._suspended.set(el, { src: rec.src, key: rec.key, why: why || '' });
      this.unmount(el, why || 'suspend');
      return true;
    },

    restore(el) {
      if (!this._suspended || !this._suspended.has(el)) return false;
      const info = this._suspended.get(el);
      this._suspended.delete(el);
      let mask = null;
      try { mask = regionCache.get(info.key) || null; } catch (e) { /* ignore */ }
      if (!mask || mask.source !== 'region') { return this.degrade(el, 'no-mask'); }
      return this.mount(el, mask, info.src);
    },

    handleFullscreen() {
      const fsEl = this.fullscreenElement();
      if (fsEl) {
        const affected = [];
        this.mounts.forEach((rec, el) => {
          if (el === fsEl || (fsEl.contains && fsEl.contains(el))) affected.push(el);
        });
        if (!affected.length) return false;
        affected.forEach((el) => this.suspend(el, 'fullscreen'));
        showToast('全屏中已暂停部分反色（覆盖层无法进入全屏顶层）');
        return true;
      }
      // 退出全屏 → 恢复被暂停的
      if (!this._suspended || !this._suspended.size) return false;
      const els = Array.from(this._suspended.keys());
      let n = 0;
      els.forEach((el) => { if (this.restore(el)) n++; });
      if (n) showToast('已恢复部分反色');
      return n > 0;
    },

    handlePip(e) {
      const doc = (typeof document !== 'undefined') ? document : null;
      const target = (e && e.target) || (doc && doc.pictureInPictureElement) || null;
      if (!target) return false;
      if (e && e.type === 'enterpictureinpicture') {
        if (!this.mounts.has(target)) return false;
        this.suspend(target, 'pip');
        showToast('画中画中已暂停部分反色');
        return true;
      }
      return this.restore(target);
    },

    diagnostics() {
      return {
        overlays: this.mounts.size,
        suspended: this._suspended ? this._suspended.size : 0,
        watching: this._watching === true,
        degradeByReason: Object.assign({}, this.degradeByReason),
        lastDegradeReason: this.lastDegradeReason,
        lastRecalcReason: this.lastRecalcReason,
        lastUnmountReason: this.lastUnmountReason,
        max: this.maxOverlays(),
      };
    },
  };

  // finalizeInvert 的挂载钩子。放在这里 (而不是引擎里) 是为了让引擎与决策管线解耦:
  //   **返回值即语义** —— true 表示本层已接管, 调用方不得再写元素级反色。
  function regionRenderTryMount(el, src) {
    if (!RegionRenderEngine.enabled()) return false;
    let mask = null;
    try {
      // ① 优先取"这次判定刚算出来的那份" (元素直连, 不受键漂移影响);
      // ② 退而求其次: 按键查缓存 (例如同一张图在别的元素上已经算过)。
      if (regionByElement) mask = regionByElement.get(el) || null;
      if (!mask && src) mask = regionBySrc.get(String(src)) || null;
      if (!mask) mask = regionCache.get(regionMaskKeyFor(el)) || null;
    } catch (e) { /* ignore */ }
    if (!mask) return false; // 没算过掩码就绝不为了渲染去现算 (渲染层不主导判定)
    return RegionRenderEngine.mount(el, mask, src);
  }

  // 非反色结论 / 关闭开关时的清理入口
  function regionRenderUnmount(el, why) {
    return RegionRenderEngine.unmount(el, why || 'keep');
  }

  // 视频场景跃变入口 (被视频状态机的 setInvertState 调用; 节流与降级都在引擎里)
  function regionRenderOnSceneChange(el) {
    if (!RegionRenderEngine.enabled()) return false;
    return RegionRenderEngine.onSceneChange(el);
  }

  // ==========================================
  // 20.6 v6.3 区域纠正与自校准数据回路 (RegionCorrection)
  //   设计: .trellis/tasks/09-25-v6-region-correction/design.md (D1~D6)
  //
  //   **这不是给部分反色加人工绘制入口** (D1 已排除)。它给分割器补的是**监督信号**:
  //   在自动结果之上做一次「点击级二值纠正」, 产出分割器唯一缺的掩码差分样本,
  //   再用它保守地校准分割参数。不纠正也完全可用 (跑默认参数)。
  //
  //   唯一手势是 **click**: 点一下 = 把该点所属的**连通域**判定取反。
  //   刻意不提供绘制 / 拖顶点 / 自由形状 —— 那是被明确排除的另一条路。
  //   默认关闭 (regionCorrect=false): 关闭时零节点、零监听、零数据写入。
  // ==========================================

  const REGION_CORRECTIONS_KEY = 'regionCorrections'; // Store 键 (Store 自动加 svi: 前缀)
  const REGION_SAMPLES_MAX = 200;                     // 样本上限 (FIFO)
  const REGION_SAMPLE_MAX_BYTES = 2048;               // 单样本上限

  // ---- 差分构造 (纯函数, 单测契约 / design D2) ----

  // 点坐标 → 元素盒网格格号 (纯函数)。越界返回 -1 (调用方必须处理, 不允许"点到边外随便翻一块")
  function regionCellFromPoint(x, y, n, boxW, boxH) {
    if (!(boxW > 0) || !(boxH > 0) || !(n > 0)) return -1;
    if (x < 0 || y < 0 || x >= boxW || y >= boxH) return -1;
    const cx = Math.min(n - 1, Math.floor((x / boxW) * n));
    const cy = Math.min(n - 1, Math.floor((y / boxH) * n));
    return cy * n + cx;
  }

  // 一次点击 → 新的翻转集 + 纠正后的网格 + 差分。
  //   语义 (design D1): 点击点所属的**连通域**整体取反。关键细节 —— 连通域在**自动结果 (ours)**
  //   上取, 而不是在"当前纠正后的网格"上取: 否则第一次翻转会把该区域与背景合并成一个更大的
  //   连通域, 再点一下就会翻转整张图 (实测踩到)。翻转用**翻转集 flips**表达, 于是:
  //     corrected = ours XOR flips,  diff = flips,  再点同一区域 → flips 归零 → changed=false
  //   返回 { corrected, diff, flips, changed }: changed=false 表示这次点击等于"翻回原位" (不产样本)。
  function regionDiffFromFlip(ours, n, cellIndex, flips) {
    const out = { corrected: null, diff: null, flips: null, changed: false };
    if (!ours || !n || cellIndex < 0 || cellIndex >= ours.length) return out;
    const next = flips && flips.length === ours.length ? Uint8Array.from(flips) : new Uint8Array(ours.length);
    // 连通域在**自动结果**上取: 该格属于哪一块, 整块一起翻
    const comps = regionComponents(Uint8Array.from(ours), ours[cellIndex] ? 1 : 0, n, n);
    let target = null;
    for (let i = 0; i < comps.length; i++) {
      if (comps[i].idx.indexOf(cellIndex) >= 0) { target = comps[i]; break; }
    }
    if (!target) return out;
    for (let k = 0; k < target.idx.length; k++) {
      const cell = target.idx[k];
      next[cell] = next[cell] ? 0 : 1;
    }
    const corrected = new Uint8Array(ours.length);
    let changed = false;
    for (let i = 0; i < ours.length; i++) {
      corrected[i] = ours[i] ^ next[i];
      if (next[i]) changed = true;
    }
    out.corrected = corrected;
    out.flips = next;
    out.diff = next;   // 差分就是翻转集 (逐格一致)
    out.changed = changed;
    return out;
  }

  // 差分统计: toInvert = 我们没反、用户要反; toKeep = 我们反了、用户要保原色
  function regionDiffStats(ours, corrected) {
    const st = { toInvert: 0, toKeep: 0, unchanged: 0, total: 0 };
    if (!ours || !corrected || ours.length !== corrected.length) return st;
    for (let i = 0; i < ours.length; i++) {
      st.total++;
      if (ours[i] === corrected[i]) st.unchanged++;
      else if (corrected[i]) st.toInvert++;
      else st.toKeep++;
    }
    return st;
  }

  const regionBits = (arr) => Array.prototype.map.call(arr, (v) => (v ? '1' : '0')).join('');
  const regionBitsToArray = (str, len) => {
    const out = new Uint8Array(len);
    for (let i = 0; i < len && i < String(str || '').length; i++) out[i] = String(str)[i] === '1' ? 1 : 0;
    return out;
  };

  // 样本记录 (落 Store 的形状; 键 = 站点 + 选择器 stem, 见 design D3/R4)
  function regionSampleFor(host, stem, dims, n, ours, corrected) {
    return {
      host: String(host || ''),
      stem: String(stem || ''),
      dims: String(dims || ''),
      n: n,
      ours: regionBits(ours),
      corrected: regionBits(corrected),
      diff: regionBits(Array.prototype.map.call(ours, (v, i) => (v !== corrected[i] ? 1 : 0))),
      at: Date.now(),
    };
  }

  // ---- 自校准 (纯函数 + 四护栏 / design D4) ----

  // 由样本集提建议。**只动 regionMinAreaRatio**(最小连通域面积门), 其余参数本片不碰。
  //   方向的直觉: 用户把我们抠掉的区域翻回"反色" → 我们抠多了 → 面积门该更保守 (变大);
  //   用户把我们反色的区域翻成"保持原色" → 我们抠少了 → 面积门该更激进 (变小)。
  //   四道护栏 (全部可单测): 累积门 / 方向一致性 ≥2/3 / 单次幅度上限 / 结果钳制。
  function regionCalibrationAdvice(samples, current, opts) {
    const o = opts || {};
    const minSamples = Math.max(1, Math.round(o.minSamples != null ? o.minSamples : 5));
    const step = Number(o.step) > 0 ? Number(o.step) : 0.005;
    const lo = o.lo != null ? o.lo : 0.01;
    const hi = o.hi != null ? o.hi : 0.25;
    const out = { apply: false, direction: 'none', from: current, to: current, samples: 0, reason: '' };
    const list = Array.isArray(samples) ? samples : [];
    out.samples = list.length;
    if (list.length < minSamples) { out.reason = 'insufficient-samples'; return out; }
    let up = 0;
    let down = 0;
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      if (!s || typeof s.ours !== 'string' || typeof s.corrected !== 'string') continue;
      const len = Math.min(s.ours.length, s.corrected.length);
      for (let k = 0; k < len; k++) {
        if (s.ours[k] === s.corrected[k]) continue;
        if (s.corrected[k] === '1') down++;  // 用户要反 → 我们抠少了 → 面积门变小
        else up++;                            // 用户要保原色 → 我们抠多了 → 面积门变大
      }
    }
    const total = up + down;
    if (!total) { out.reason = 'no-diff'; return out; }
    const majority = Math.max(up, down) / total;
    if (majority < 2 / 3) { out.reason = 'ambiguous'; return out; }
    const dir = up > down ? 'up' : 'down';
    const delta = Math.min(step, Math.abs(step)) * (dir === 'up' ? 1 : -1);
    let next = Number(current) + delta;
    if (next < lo) next = lo;
    if (next > hi) next = hi;
    if (Math.abs(next - Number(current)) < 1e-9) { out.reason = 'clamped'; return out; }
    out.apply = true;
    out.direction = dir;
    out.from = Number(current);
    out.to = next;
    out.reason = 'applied';
    return out;
  }

  // ---- 自校准的应用与回滚 (R3 / design D4) ----

  // 当前自校准状态 (v6-4 的面板数据源: 累积样本数 / 最近一次校准 / 回滚入口)
  function regionCalibrationState() {
    const d = regionCorrectionStore.load();
    return {
      enabled: state.regionCalibrate === true,
      samples: d.samples.length,
      minSamples: Math.max(2, Math.round(Number(state.regionCalibrateMinSamples) || 5)),
      step: Number(state.regionCalibrateStep) || 0.005,
      current: Number(state.regionMinAreaRatio),
      defaultValue: REGION_DEFAULTS.minAreaRatio,
      last: (d.calibration && d.calibration.last) ? Object.assign({}, d.calibration.last) : null,
    };
  }

  // 评估并应用。**只在开关开启时真正写参数**; 返回建议对象 (含 reason) 便于观测与单测。
  //   写点唯一: state.regionMinAreaRatio —— 其余分割参数与整图判定阈值一律不碰 (R3 的硬约束)。
  function regionCalibrateNow(opts) {
    const d = regionCorrectionStore.load();
    const advice = regionCalibrationAdvice(d.samples, state.regionMinAreaRatio, Object.assign({
      minSamples: state.regionCalibrateMinSamples,
      step: state.regionCalibrateStep,
    }, opts || {}));
    if (!advice.apply) return advice;
    if (state.regionCalibrate !== true) {
      advice.apply = false;
      advice.reason = 'switch-off';
      return advice;
    }
    const record = {
      at: Date.now(), from: advice.from, to: advice.to,
      samples: advice.samples, direction: advice.direction,
    };
    state.regionMinAreaRatio = advice.to;
    d.calibration.last = record;
    regionCorrectionStore.save();
    try { StatsManager.count('regionCalibrations'); } catch (e) { /* ignore */ }
    try { savePrefs(); } catch (e) { /* ignore */ }
    return advice;
  }

  // 一键回滚到默认参数 (单一真源: REGION_DEFAULTS.minAreaRatio)
  function regionCalibrateRollback() {
    const d = regionCorrectionStore.load();
    const from = Number(state.regionMinAreaRatio);
    const to = REGION_DEFAULTS.minAreaRatio;
    state.regionMinAreaRatio = to;
    d.calibration.last = { at: Date.now(), from: from, to: to, samples: 0, direction: 'rollback' };
    regionCorrectionStore.save();
    try { StatsManager.count('regionCalibrateRollbacks'); } catch (e) { /* ignore */ }
    try { savePrefs(); } catch (e) { /* ignore */ }
    return { from: from, to: to };
  }

  // ---- 持久化 (复用 Store; 绝不新建第二套机制 / design D3) ----

  const regionCorrectionStore = {
    data: null,
    load() {
      if (this.data) return this.data;
      let raw = null;
      try { raw = Store.get(REGION_CORRECTIONS_KEY, null); } catch (e) { raw = null; }
      const out = { v: 1, samples: [], calibration: {} };
      try {
        if (raw && typeof raw === 'object') {
          if (Array.isArray(raw.samples)) {
            out.samples = raw.samples.filter((s) => s && typeof s === 'object'
              && typeof s.ours === 'string' && typeof s.corrected === 'string'
              && JSON.stringify(s).length <= REGION_SAMPLE_MAX_BYTES).slice(-REGION_SAMPLES_MAX);
          }
          if (raw.calibration && typeof raw.calibration === 'object') out.calibration = raw.calibration;
        }
      } catch (e) { /* 坏数据 → 用空集, 绝不崩 */ }
      this.data = out;
      return out;
    },
    save() {
      if (!this.data) return false;
      try { Store.set(REGION_CORRECTIONS_KEY, this.data); return true; } catch (e) { return false; }
    },
    add(sample) {
      const d = this.load();
      d.samples.push(sample);
      while (d.samples.length > REGION_SAMPLES_MAX) d.samples.shift();
      this.save();
      try { StatsManager.count('regionCorrections'); } catch (e) { /* ignore */ }
      return d.samples.length;
    },
    clear() {
      const d = this.load();
      d.samples = [];
      d.calibration = {};
      this.save();
      return true;
    },
    list() { return this.load().samples.slice(); },
    // 按键删除 (翻回原位 = 撤销该纠正; 留着这条样本会让纠正被"粘"回来, 且它对自校准是噪声)
    remove(host, stem, dims) {
      const d = this.load();
      const before = d.samples.length;
      d.samples = d.samples.filter((s) => !(s.host === host && s.stem === stem && s.dims === dims));
      if (d.samples.length !== before) { this.save(); return before - d.samples.length; }
      return 0;
    },
    // 命中查询: 站点 + 选择器 stem + 尺寸指纹 (R4 的泛化键; 不含内容指纹, 已知局限)
    find(host, stem, dims) {
      const list = this.load().samples;
      for (let i = list.length - 1; i >= 0; i--) {
        const s = list[i];
        if (s.host === host && s.stem === stem && s.dims === dims) return s;
      }
      return null;
    },
  };

  // ---- 纠正模式 (R1 / design D1·D5): 可视化 + 一次点击翻转 ----

  const RegionCorrection = {
    active: false,
    activeEl: null,
    layer: null,            // 可视化层 (只在模式内存在; pointer-events:auto —— 唯一可点的层)
    byEl: (typeof WeakMap === 'function') ? new WeakMap() : null,
    lastFlip: null,

    enabled() { return state.regionCorrect === true; },

    // 该元素当前应使用的**翻转集** (null = 没有纠正, 沿用自动结果)。
    //   为什么存翻转集而不是"纠正后的整份网格": 纠正在语义上是"把这块翻过来"这个**意图**,
    //   它与自动结果的具体形状无关 —— 参数变了、网格重算了, 翻转意图照样能叠加 (见 design D1)。
    flipsFor(el, src, n) {
      try {
        const mem = this.byEl ? this.byEl.get(el) : null;
        if (mem && mem.n === n && mem.flips && mem.flips.length === n * n) return mem.flips;
        const host = profileKey();
        const stem = selectorStem(el);
        const dims = regionDimsOf(el);
        const s = regionCorrectionStore.find(host, stem, dims);
        if (s && s.n === n && String(s.ours || '').length === n * n && String(s.corrected || '').length === n * n) {
          // 持久化的样本按「ours XOR corrected」还原成翻转集 —— 于是它能叠加在**当前**自动结果上
          const a = regionBitsToArray(s.ours, n * n);
          const b = regionBitsToArray(s.corrected, n * n);
          const flips = new Uint8Array(n * n);
          for (let i = 0; i < flips.length; i++) flips[i] = a[i] ^ b[i];
          if (this.byEl) this.byEl.set(el, { n: n, flips: flips, host: host, stem: stem, dims: dims });
          return flips;
        }
      } catch (e) { /* ignore */ }
      return null;
    },

    // 进入纠正模式: 给该元素叠一层可视化 (区域着色 + 轮廓 + 图例)
    enter(el) {
      if (!this.enabled() || !el) return false;
      const doc = (typeof document !== 'undefined') ? document : null;
      if (!doc || typeof doc.createElement !== 'function') return false;
      const rec = RegionRenderEngine.mounts.get(el);
      if (!rec || !rec.built) return false; // 没挂上区域层就没东西可纠正
      this.exit(); // 同时只纠正一个元素 (可视化层会挡点击, 多开没有意义)
      const anc = RegionRenderEngine.positionedAncestor(el);
      if (!anc) return false;

      const n = rec.built.n;
      // 着色基准也用自动结果: 用户评判的对象是"自动判定", 不是"我们叠加后的结果"
      const cells = (rec.builtAuto && rec.builtAuto.cells) ? rec.builtAuto.cells : rec.built.cells;
      const layer = doc.createElement('div');
      layer.className = 'svi-region-correct';
      layer.style.position = 'absolute';
      layer.style.left = el.offsetLeft + 'px';
      layer.style.top = el.offsetTop + 'px';
      layer.style.width = (el.clientWidth || el.offsetWidth) + 'px';
      layer.style.height = (el.clientHeight || el.offsetHeight) + 'px';
      layer.style.zIndex = '2';                 // 只在覆盖层之上 (仍是最小可用值)
      layer.setAttribute('data-svi-region-correct', 'true');
      layer.setAttribute('tabindex', '-1'); // 便于 Esc 退出 (不是交互控件, 不进 Tab 序)

      // 逐格着色: 红 = 反色 / 蓝 = 保持原色; 走 inline SVG (≤1024 个 rect, 单元素可接受)
      const ns = 'http://www.w3.org/2000/svg';
      const w = el.clientWidth || el.offsetWidth || 1;
      const h = el.clientHeight || el.offsetHeight || 1;
      const svg = doc.createElementNS(ns, 'svg');
      svg.setAttribute('viewBox', '0 0 ' + n + ' ' + n);
      svg.setAttribute('preserveAspectRatio', 'none');
      svg.style.width = '100%';
      svg.style.height = '100%';
      for (let y = 0; y < n; y++) {
        for (let x = 0; x < n; x++) {
          const r = doc.createElementNS(ns, 'rect');
          r.setAttribute('x', String(x));
          r.setAttribute('y', String(y));
          r.setAttribute('width', '1');
          r.setAttribute('height', '1');
          // v6.4 R2c: 着色走 token, 与同层图例（rgba(var(--svi-bg-rgb),…)/var(--svi-text-strong)）同一套。
          //   SVG 的**表现属性**不接受 var()（fill="var(...)" 会被当非法颜色丢弃），故走 style 属性 —— 那里可用 var()。
          r.setAttribute('style', 'fill:' + (cells[y * n + x] ? 'var(--svi-error-bright)' : 'var(--svi-fg)'));
          r.setAttribute('fill-opacity', '0.28');
          svg.appendChild(r);
        }
      }
      layer.appendChild(svg);

      const legend = doc.createElement('div');
      legend.className = 'svi-region-correct-legend';
      legend.textContent = '区域纠正: 红=反色 · 蓝=保持原色 · 点一下切换该区域 (Esc 退出)';
      legend.style.cssText = 'position:absolute;left:0;bottom:0;background:rgba(var(--svi-bg-rgb),.86);color:var(--svi-text-strong);'
        + 'font-size:11px;padding:3px 8px;border-radius:0 6px 0 0;pointer-events:none;';
      layer.appendChild(legend);

      // **唯一手势是 click** (验收项: 不提供任何绘制型交互 —— 不注册 mousedown/mousemove 采样)
      layer.addEventListener('click', (e) => { this.onClick(el, e); }, true);
      layer.addEventListener('keydown', (e) => {
        try { if (e && e.key === 'Escape') this.exit(); } catch (err) { /* ignore */ }
      });
      try { anc.appendChild(layer); } catch (e) { return false; }

      this.active = true;
      this.activeEl = el;
      this.layer = layer;
      this.boxW = w;
      this.boxH = h;
      try { StatsManager.count('regionCorrectionEnters'); } catch (e) { /* ignore */ }
      return true;
    },

    onClick(el, ev) {
      if (!this.active || !el || !this.layer) return false;
      const rec = RegionRenderEngine.mounts.get(el);
      if (!rec || !rec.built) return false;
      let x = 0;
      let y = 0;
      try {
        const r = this.layer.getBoundingClientRect();
        x = ev.clientX - r.left;
        y = ev.clientY - r.top;
      } catch (e) { return false; }
      const n = rec.built.n;
      const cell = regionCellFromPoint(x, y, n, this.boxW, this.boxH);
      if (cell < 0) return false;
      // 连通域在**自动结果**上取 (rec.builtAuto), 不是在当前纠正后的网格上 —— 见 mount 里的说明
      const ours = (rec.builtAuto && rec.builtAuto.cells) ? rec.builtAuto.cells : rec.built.cells;
      const prevFlips = (this.byEl && this.byEl.get(el)) ? this.byEl.get(el).flips : null;
      const flip = regionDiffFromFlip(ours, n, cell, prevFlips);
      if (!flip.changed && prevFlips && !flip.flips.some((v) => v)) {
        // 翻回原位 (翻转集归零) → 撤销这次纠正: 内存台账清掉 + 该键的持久样本删掉
        //   (不删的话, 下一次挂载会从样本里把纠正"粘"回来 —— 实测踩到)
        if (this.byEl) this.byEl.delete(el);
        try { regionCorrectionStore.remove(profileKey(), selectorStem(el), regionDimsOf(el)); } catch (e) { /* ignore */ }
        RegionRenderEngine.recalc(el, 'correction');
        return false;
      }
      if (this.byEl) this.byEl.set(el, { n: n, flips: flip.flips, host: profileKey(), stem: selectorStem(el), dims: regionDimsOf(el) });
      this.lastFlip = {
        n: n, cell: cell,
        stats: regionDiffStats(ours, flip.corrected),
      };
      // 落一份差分样本 (自校准的输入; 零遥测: 只进本地 Store)
      regionCorrectionStore.add(regionSampleFor(profileKey(), selectorStem(el), regionDimsOf(el), n, ours, flip.corrected));
      try { StatsManager.count('regionCorrectionFlips'); } catch (e) { /* ignore */ }
      // 累积到阈值才评估; 开关关闭时 regionCalibrateNow 只算不动 (它自己会拒绝写入)
      try { this.lastCalibration = regionCalibrateNow(); } catch (e) { /* ignore */ }
      // 重挂覆盖层 (用纠正后的网格) —— 复用 v6-2 的渲染路径, 零特殊分支。
      //   recalc 是**异步的** (要重采样), 所以可视化层的重画必须等它落地:
      //   否则着色会慢一版 (实测踩到: 翻完了但格子上还是旧颜色, 见 implement.md 偏离 2)。
      Promise.resolve(RegionRenderEngine.recalc(el, 'correction')).then(() => {
        try { if (this.active && this.activeEl === el) this.enter(el); } catch (e) { /* ignore */ }
      });
      return true;
    },

    exit() {
      if (!this.active) return false;
      try { if (this.layer && this.layer.parentNode) this.layer.parentNode.removeChild(this.layer); } catch (e) { /* ignore */ }
      this.layer = null;
      this.active = false;
      this.activeEl = null;
      return true;
    },

    listSamples() { return regionCorrectionStore.list(); },
    clearSamples() { return regionCorrectionStore.clear(); },

    diagnostics() {
      const d = regionCorrectionStore.load();
      return {
        active: this.active,
        samples: d.samples.length,
        calibration: Object.assign({}, d.calibration),
        lastFlip: this.lastFlip,
      };
    },
  };

  // 元素尺寸指纹 (泛化键的一半; 不用内容指纹 —— D4 已排除, 已知局限如实标注)
  function regionDimsOf(el) {
    try {
      const w = (el && (el.naturalWidth || el.videoWidth || el.width)) || 0;
      const h = (el && (el.naturalHeight || el.videoHeight || el.height)) || 0;
      return Math.round(w) + 'x' + Math.round(h);
    } catch (e) { return '0x0'; }
  }

  // 渲染层取用纠正结果 (有纠正 → 用纠正后的网格重算表达; 否则原样返回)
  function regionCorrectionPatch(el, src, built) {
    try {
      if (!RegionCorrection.enabled() && !regionCorrectionStore.load().samples.length) return built;
      const flips = RegionCorrection.flipsFor(el, src, built.n);
      if (!flips) return built;
      const corrected = new Uint8Array(built.cells.length);
      let any = false;
      for (let i = 0; i < corrected.length; i++) {
        corrected[i] = built.cells[i] ^ flips[i];
        if (flips[i]) any = true;
      }
      if (!any) return built;
      return {
        n: built.n,
        cells: corrected,
        expr: deriveRegionExpr(corrected, built.n, built.n, REGION_DEFAULTS),
      };
    } catch (e) { return built; }
  }

  // ==========================================
  // 21. 本地数据统计管理器 (StatsManager) —— 仅本地存储, 绝不自动上传
  // ==========================================
  const StatsManager = {
    counters: null,
    log: [],
    dirty: false,

    load() {
      this.counters = this.freshCounters();
      this.log = [];
      this.dirty = false;
      try {
        const raw = localStorage.getItem(STATS_KEY);
        if (raw) {
          const d = JSON.parse(raw);
          if (d && typeof d === 'object') {
            if (d.counters && typeof d.counters === 'object') Object.assign(this.counters, d.counters);
            if (Array.isArray(d.log)) this.log = d.log.slice(-200);
          }
        } else {
          // 遗留键缺失时回退 svi:stats (Store 迁移镜像)
          const ns = Store.get('stats', null);
          if (ns && typeof ns === 'object') {
            if (ns.counters && typeof ns.counters === 'object') Object.assign(this.counters, ns.counters);
            if (Array.isArray(ns.log)) this.log = ns.log.slice(-200);
          }
        }
      } catch (e) { /* ignore */ }
    },

    // 全量计数器键集 (v3.0): clear/load 共用, 防止清空后遗漏新键
    freshCounters() {
      return {
        imagesAnalyzed: 0,
        imagesInverted: 0,
        bgImagesInverted: 0,
        // v0.6.7: 背景图被"封面/骨架豁免"拦下的次数 (必须可观测 —— 静默跳过等于用户无从知晓)
        bgCoverGuarded: 0,
        // v0.6.7: 视频海报被"封面/骨架豁免"拦下的次数 (列表页里 <video poster> 即封面)
        posterCoverGuarded: 0,
        taintFallbacks: 0,
        overlayInherits: 0,   // 09-29: 「原图链接」视觉同一性继承命中次数 (viewer-plugin-adapt R3.2)
        videoAutoActivations: 0,
        bgReplacePages: 0,
        pageDarkExternalYield: 0,
        imgFxTransforms: 0,
        canvasesAnalyzed: 0,
        postersInverted: 0,
        pipActivations: 0,
        // v6.0 区域分割 (R9 / 阶段 3·7): 分割次数 / 双门两端 / 降级分原因 / 缓存
        regionSegmented: 0,
        regionWhole: 0,
        regionNone: 0,
        regionDegradeTaint: 0,
        regionDegradeDecode: 0,
        regionDegradeCrossOrigin: 0,
        regionDegradeNoPixels: 0,
        regionDegradeBudget: 0,
        regionDegradeUnknown: 0,
        regionCacheHits: 0,
        regionCacheMisses: 0,
        regionCacheEvictions: 0,
        // v6.2 区域渲染层: 挂载/卸载/重算 + 降级分原因 (固定键集)
        regionOverlaysMounted: 0,
        regionOverlaysUnmounted: 0,
        regionRecalcs: 0,
        regionRenderDegradeAncestorFilter: 0,
        regionRenderDegradeAncestorOpacity: 0,
        regionRenderDegradeAncestorBlend: 0,
        regionRenderDegradeAncestorBackdrop: 0,
        regionRenderDegradeNoPositioned: 0,
        regionRenderDegradeMutexFx: 0,
        regionRenderDegradeMutexTune: 0,
        regionRenderDegradeOverlayBudget: 0,
        regionRenderDegradeNoMask: 0,
        regionRenderDegradeNotReady: 0,
        // v6.3 纠正与自校准
        regionCorrectionEnters: 0,
        regionCorrectionFlips: 0,
        regionCorrections: 0,
        regionCalibrations: 0,
        regionCalibrateRollbacks: 0,
      };
    },

    count(key, n = 1) {
      if (!state.statsEnabled || !this.counters) return;
      this.counters[key] = (this.counters[key] || 0) + n;
      this.markDirty();
    },

    record(type, detail) {
      if (!state.statsEnabled) return;
      this.log.push({
        t: Date.now(),
        host: (typeof location !== 'undefined' && location.hostname) || '',
        type: String(type || '').slice(0, 40),
        detail: String(detail || '').slice(0, 120),
      });
      if (this.log.length > 200) {
        this.log.splice(0, this.log.length - 200);
      }
      this.markDirty();
    },

    markDirty() {
      this.dirty = true;
    },

    flush() {
      if (!this.dirty || !state.statsEnabled) return;
      try {
        localStorage.setItem(STATS_KEY, JSON.stringify({ counters: this.counters, log: this.log }));
        // svi: 命名空间同步镜像 (设计 §1: stats 属于 svi:*; 遗留键继续双写以兼容回滚)
        try { Store.set('stats', { counters: this.counters, log: this.log }); } catch (e) { /* ignore */ }
        this.dirty = false;
      } catch (e) { /* ignore */ }
    },

    clear() {
      this.counters = this.freshCounters();
      this.log = [];
      this.dirty = false;
      try {
        localStorage.removeItem(STATS_KEY);
      } catch (e) { /* ignore */ }
      try { Store.remove('stats'); } catch (e) { /* ignore */ }
    },

    // 开发者导出 (纯本地数据, 手动触发; 含 manualOverrides, 不做任何删改)
    exportJson() {
      this.flush();
      // v5.3: 判定来源分布并入导出 (字段新增, 向后兼容 —— 旧文件仍可读)
      let reasonDistribution = { byReason: {}, byAction: {}, total: 0 };
      try {
        reasonDistribution = sourceDistribution(processedLog.items);
        // 全站维度: 把累积 log 的原因码也一并聚合 (log 条目形如 { type, reason, at })
        for (const entry of (this.log || [])) {
          const r = (entry && (entry.reason || entry.type)) || 'unknown';
          reasonDistribution.byReason[r] = (reasonDistribution.byReason[r] || 0) + 1;
        }
      } catch (e) { /* ignore */ }
      return {
        schema: 1,
        exportedAt: new Date().toISOString(),
        version: SCRIPT_VERSION,
        counters: JSON.parse(JSON.stringify(this.counters || {})),
        log: this.log.slice(),
        reasonDistribution: reasonDistribution,
        prefs: JSON.parse(JSON.stringify(state)),
      };
    },

    // 结构化统计条目 (UI 以表格网格逐项呈现, 禁止行内符号拼接)
    statEntries() {
      const c = this.counters || {};
      return [
        { label: '图片分析', value: String(c.imagesAnalyzed || 0) },
        { label: '已反色', value: String(c.imagesInverted || 0) },
        { label: '背景图', value: String(c.bgImagesInverted || 0) },
        { label: '封面豁免', value: String((c.bgCoverGuarded || 0) + (c.posterCoverGuarded || 0)) },
        { label: '跨域回退', value: String(c.taintFallbacks || 0) },
        { label: '视频自动', value: String(c.videoAutoActivations || 0) },
        { label: '背景替换页', value: String(c.bgReplacePages || 0) },
        { label: '图片特效', value: String(c.imgFxTransforms || 0) },
        { label: '画布分析', value: String(c.canvasesAnalyzed || 0) },
        { label: '海报', value: String(c.postersInverted || 0) },
        { label: '画中画', value: String(c.pipActivations || 0) },
        { label: '日志', value: this.log.length + '/200' },
      ];
    },
  };

  // ==========================================
  // 22. UI 组件库 (R5: 去重全部模态/面板构建; 行返回 {row, sync()}, 区块聚合 syncAll)
  //     XSS 加固: 动态数据一律 textContent/DOM API, 绝不 innerHTML 插值
  // ==========================================
  /* v6.4-SETTINGS-SCHEMA-START */
  // v6.4 R1: 设置项的**单一真源**（分组 / 控件 / 标签 / 范围）。
  // 真源在用户脚本内，构建时由 scripts/build-extension.js 抽给扩展设置页（options）。
  // 断言的键面：每条 item 的 key 必须存在于 DEFAULT_PREFS；`kind` 决定用哪个控件渲染。
  // 注意：这里的标签文案**照搬面板自身的行定义**（构建期机械抽取，非另写一份），R2 面板重建后两处同源。
  const SVI_SETTINGS_SCHEMA = [
    { id: "appearance", title: "外观与画面", items: [
      { key: "presetId", tier: "basic", kind: "select", label: "反色预设", hint: "整体配色取向", options: [["soft-gray", "柔和灰"], ["amoled", "夜间纯黑"], ["custom", "自定义"]] },
      { key: "hoverRestore", tier: "basic", kind: "toggle", label: "悬停显示原图", hint: "悬停已反色图片时临时显示原图，移出后恢复反色视图" },
      { key: "brightness", kind: "slider", label: "画面亮度", hint: "反色后的暗化微调", min: 0.5, max: 1.5, step: 0.01, unit: "" },
      { key: "contrast", kind: "slider", label: "画面对比度", hint: "文字线条锐利度", min: 0.5, max: 1.5, step: 0.01, unit: "" },
      { key: "saturate", kind: "slider", label: "色彩饱和度", hint: "消除或保留颜色", min: 0, max: 2, step: 0.01, unit: "" },
      { key: "hueRotate", kind: "slider", label: "色相旋转", hint: "校正颜色谱系", min: 0, max: 360, step: 1, unit: "°" },
      { key: "transitionMs", tier: "basic", kind: "slider", label: "过渡动画时长", hint: "设为 0 毫秒即直接切换无渐变", min: 0, max: 1000, step: 10, unit: "毫秒" },
      // bgReplace 的全局默认**刻意仍未上设置页**: 面板侧它的唯一入口是胶囊按钮「背景:开/关」三态
      //   (写的是站点覆盖, 不是这个全局键), 而 R1b 的双向断言要求「schema 的键必须在面板里也有落点」
      //   —— 上设置页就等于造出一个面板没有的设置项。这属既有 IA 缺口（全局默认只能靠导入改）,
      //   不属 R2 的面板重建范围, 如实登记在 test.js 例外表里, 不在此处擅自扩范围。
    ] },
    { id: "image", title: "图片反色", items: [
      // 面板**没有**给这个总开关建行：它由面板头部的胶囊快捷按钮「图片:开/关」承载（同一处 state 写点）。
      // 这里补上设置项 —— 标签取自 DEFAULT_PREFS 对该字段的注释，没有自造语义。
      { key: "imageInvert", tier: "basic", kind: "toggle", label: "图片反色（总开关）", hint: "全局总开关，本站覆盖（三态）可单独否决它。面板胶囊按钮 / 弹窗勾选走作用域感知写：常规态就是本开关；本站已被覆盖时它们的开合落在站点作用域" },
      { key: "imagePolicy", tier: "basic", kind: "select", label: "智能图片策略", hint: "手动 Alt+点击 与学习规则始终优先", options: [["balanced", "平衡", "默认。正文与大图反色，封面网格与页面骨架跳过。"], ["conservative", "保守", "仅正文上下文与不小于 200 像素的大图参与。"], ["aggressive", "激进", "仅按尺寸判断，最接近早期版本的行为。"]] },
      { key: "imgGeneralLight", tier: "basic", kind: "toggle", label: "全浅色通用自适应检测", hint: "任何高明度浅底图表均自动识别反色" },
      { key: "maskAware", kind: "toggle", label: "暗色遮罩感知", hint: "祖先有暗色蒙层且合成后已足够暗时不再反色图片，避免破坏原有合成观感；关闭立即回到旧行为并重扫" },
      { key: "imgPresets", tier: "basic", kind: "chipsOf", label: "预设浅色色卡", hint: "点击启用或禁用对应浅色系" },
      { key: "imgCustomColor", kind: "color", label: "目标色图拾色器", hint: "点击色块唤出调色盘" },
      { key: "imgTolerance", kind: "slider", label: "目标色容差", hint: "色图匹配置信范围", min: 10, max: 80, step: 1, unit: "" },
      { key: "imgLumCutoff", kind: "slider", label: "浅色明度线", hint: "判定浅色背景的明度底线", min: 150, max: 240, step: 1, unit: "" },
      { key: "imgAreaThreshold", kind: "slider", label: "浅色面积占比", hint: "触发反色的浅底面积比例", min: 25, max: 90, step: 1, unit: "%" },
      { key: "minImgSize", kind: "slider", label: "正文图最小尺寸", hint: "小于此长宽的图标不反色", min: 32, max: 300, step: 4, unit: "像素" },
      { key: "imgFxMode", kind: "select", label: "图片特效模式", hint: "部分反色与特效的呈现方式", options: [["full", "完整反色", "整图经标准滤镜反色，悬停可查看原图。"], ["luma", "亮度反色", "仅反色高于明度线且低饱和的浅色像素。"], ["key", "键色反色", "仅反色接近目标键色的像素。"], ["rect", "区域反色", "按 Alt+Shift+拖拽框选的区域反色。"], ["grayscale", "灰度化", "整图去色成为黑白。"], ["sepia", "怀旧泛黄", "整图呈泛黄暖调。"], ["brightness", "提亮", "整图提升亮度。"], ["custom", "自定义", "按画面滤镜参数逐像素处理。"]] },
      { key: "imgFxParams.lumCutoff", kind: "slider", label: "亮度反色 · 明度线", hint: "仅反色高于该明度的像素", min: 100, max: 255, step: 1, unit: "" },
      { key: "imgFxParams.satCutoff", kind: "slider", label: "亮度反色 · 饱和上限", hint: "低于该饱和度的像素才参与", min: 0, max: 1, step: 0.01, unit: "" },
      { key: "imgFxParams.keyColor", kind: "color", label: "键色反色 · 目标色", hint: "仅反色接近该颜色的像素" },
      { key: "imgFxParams.keyTol", kind: "slider", label: "键色反色 · 容差", hint: "与键色的颜色距离容差", min: 10, max: 160, step: 1, unit: "" },
      { key: "animatedDetect", kind: "toggle", label: "动图全帧谱分析", hint: "" },
      { key: "animMixedPolicy", kind: "select", label: "混合型动图", hint: "整段动画里深浅场景都有的情况。注意：CSS 滤镜无法按时序切换，所以默认保持原样；「按多数帧」只是一种近似，不是逐帧反色", options: [["keep", "保持原样", "推荐：不做半吊子的近似。"], ["majority", "按多数帧近似", "白帧占多数才反色 —— 整段会一起反，不会跟着动图切。"]] },
      { key: "animAllLightRatio", kind: "slider", label: "全浅判定门", hint: "白帧占比达到此值才算\"整段都是浅色动画\"", min: 0.6, max: 1, step: 0.05, unit: "" },
      { key: "frameSampleCap", kind: "slider", label: "谱分析帧上限", hint: "最多解多少帧（超出按等间隔抽帧，不是只解开头几帧）", min: 4, max: 200, step: 4, unit: "帧" },
    ] },
    { id: "region", title: "区域反色", items: [
      { key: "regionSegment", kind: "toggle", label: "区域分割（内核）", hint: "按连通区域自动判定，而不是整图一刀切；关闭时零分割调用、零属性写入" },
      { key: "regionGridN", kind: "slider", label: "分割网格", hint: "降采样网格 N×N：越大越细，耗时越高", min: 8, max: 32, step: 1, unit: "格" },
      { key: "regionMinAreaRatio", kind: "slider", label: "最小连通域面积", hint: "小于该占比的碎块不单独处理（保守大块策略）", min: 0.5, max: 20, step: 0.5, unit: "%", scale: 100 },
      { key: "regionKRects", kind: "slider", label: "矢量矩形上限", hint: "矢量快路径的矩形数上限；0 表示只保留退化的零矩形表达", min: 0, max: 8, step: 1, unit: "个" },
      { key: "regionRender", kind: "toggle", label: "部分反色渲染层", hint: "用覆盖层呈现「部分反色」；关闭时零覆盖层、零新增节点" },
      { key: "regionStaticOnly", kind: "toggle", label: "仅静态图", hint: "视频 / GIF 不挂覆盖层，规避场景渐变时的掩码滞后" },
      { key: "regionHeartbeatMs", kind: "slider", label: "掩码心跳", hint: "视频 / GIF 的掩码重算间隔", min: 200, max: 5000, step: 100, unit: "ms" },
      { key: "regionOverlayMax", kind: "slider", label: "覆盖层上限", hint: "同时存在的覆盖层数量上限", min: 1, max: 50, step: 1, unit: "个" },
      { key: "regionCorrect", kind: "toggle", label: "区域纠正模式", hint: "在已挂上区域层的图上点一下，翻转那一块的判定（Esc 退出）" },
      { key: "regionCalibrate", kind: "toggle", label: "用纠正数据自校准", hint: "累积到足够的纠正样本后，只自动微调「最小连通域面积」这一个参数" },
      { key: "regionCalibrateMinSamples", kind: "slider", label: "累积门（样本数）", hint: "纠正样本达到该数量才评估一次校准", min: 1, max: 50, step: 1, unit: "个" },
      { key: "regionCalibrateStep", kind: "slider", label: "单次调整幅度上限", hint: "每次校准允许的最大步长（面积门占比）", min: 0.1, max: 5, step: 0.1, unit: "%", scale: 100 },
    ] },
    { id: "video", title: "视频反色", items: [
      // 同上：这个总开关在面板里是头部胶囊按钮「智能:开/关」（stateMachine.onUserToggleAuto），没有行定义
      { key: "autoDetect", tier: "basic", kind: "toggle", label: "视频智能自动反色检测", hint: "与面板头部「智能:开/关」胶囊按钮是同一个开关；关闭后不再自动判定视频是否白底，只保留手动「视频:开/关」" },
      { key: "videoFxMode", tier: "basic", kind: "select", label: "视频特效引擎", hint: "决定视频反色的呈现路径", options: [["off", "关闭", "走标准滤镜路径，兼容性最好。"], ["full", "完整反色", "显卡加速逐帧呈现完整反色。"], ["luma", "亮度反色", "显卡加速逐帧仅反色浅色像素。"], ["key", "键色反色", "显卡加速逐帧反色接近键色的像素。"]] },
      { key: "sampleIntervalMs", kind: "slider", label: "检测采样周期", hint: "后台探测频次，支持逐帧检测时自动逐帧", min: 50, max: 2000, step: 25, unit: "毫秒" },
      { key: "whiteThreshold", kind: "slider", label: "白底面积占比", hint: "触发视频反色的面积阈值", min: 30, max: 95, step: 1, unit: "%" },
      { key: "lumThreshold", kind: "slider", label: "明度判定线", hint: "判定为白底的亮度下限", min: 160, max: 250, step: 1, unit: "" },
      { key: "exitHysteresisMs", kind: "slider", label: "退出防抖延迟", hint: "离开白底画面时的缓冲确认时长", min: 200, max: 5000, step: 100, unit: "毫秒" },
      { key: "videoTune.enabled", kind: "toggle", label: "启用画面调节", hint: "对所有视频生效：调亮度对比度饱和度暖色黑白，关闭时零开销" },
      { key: "videoTune.brightness", kind: "slider", label: "画面调节 · 亮度", hint: "降低亮度护眼，1 为原样", min: 0.3, max: 1.7, step: 0.01, unit: "" },
      { key: "videoTune.contrast", kind: "slider", label: "画面调节 · 对比度", hint: "画面明暗反差", min: 0.3, max: 1.7, step: 0.01, unit: "" },
      { key: "videoTune.saturate", kind: "slider", label: "画面调节 · 饱和度", hint: "色彩浓淡，0 为黑白感", min: 0, max: 2, step: 0.01, unit: "" },
      { key: "videoTune.warmth", kind: "slider", label: "画面调节 · 暖色", hint: "暖黄夜读色调", min: 0, max: 1, step: 0.05, unit: "" },
      { key: "videoTune.grayscale", kind: "slider", label: "画面调节 · 黑白", hint: "去色程度", min: 0, max: 1, step: 0.05, unit: "" },
      { key: "timelineMode", tier: "basic", kind: "select", label: "时间线记忆", hint: "反色片段按视频指纹记忆，重放时提前布防", options: [["off", "关闭", "不做时间线记忆。"], ["reference", "参考", "自动提前布防，手动操作始终优先。"], ["takeover", "接管", "时间线记忆直接控制反色。"]] },
      { key: "frameSequence", kind: "toggle", label: "帧序列判定", hint: "用最近几帧的滑动窗做判定：① 转场白闪不再误触发反色；② 明确在涨的跨阈帧提前一帧切换（感知上\"场景一变颜色就对了\"）。关闭则回到单帧判定" },
      { key: "frameWindow", kind: "slider", label: "序列窗帧数", hint: "窗口越大越稳、反应越慢（至少 3 帧才启用两个门）", min: 2, max: 8, step: 1, unit: "帧" },
      { key: "sceneDelta", kind: "slider", label: "场景跃变门", hint: "相邻帧白占比变化超过此值才算\"场景变了\"（提前切换的依据）", min: 0.1, max: 0.9, step: 0.05, unit: "" },
      { key: "flashWhiteSkip", kind: "toggle", label: "转场白闪不切换", hint: "转场常有一两帧接近纯白：窗口内白帧占比不足时判为闪光，不触发反色（避免一闪一闪）" },
      { key: "videoSameFrameSync", tier: "basic", kind: "toggle", label: "同帧零延迟判定（WebGL）", hint: "视频帧像素可读时，在绘制上屏前同步判定并切换反色，消除 1~2 帧白闪延迟；跨域/DRM 视频自动回退 CSS 路径" },
      { key: "videoSwitchCooldownMs", kind: "slider", label: "连续快切冷却", hint: "自动路径两次反色切换的最短间隔，抑制连续快速切换造成的灰闪/白闪（0 为不限）", min: 0, max: 1000, step: 20, unit: "ms" },
      { key: "videoSeekMask", tier: "basic", kind: "toggle", label: "拖动进度条瞬时压暗", hint: "seeking 期间临时压暗视频画面，seeked 并完成首帧判定后立即恢复（600ms 硬超时防卡黑）" },
      { key: "videoPrefetchScan", kind: "toggle", label: "后台流式预检（实验）", hint: "仅对同源/放行 CORS、非 DRM、非直播的有限时长视频生效，提前扫描前方窗口写入时间线；会增加额外带宽与解码开销，默认关闭" },
    ] },
    // 原色屏蔽 (v6.4 R2b 补): shieldColors 此前是面板**手写 DOM** 的色卡列表控件,
    //   机械抽取抓不到它 → R2b 起由 SviControls.colorList 承载, 两处同一份形状声明。
    { id: "shield", title: "原色屏蔽", items: [
      { key: "shieldColors", kind: "colorList", label: "屏蔽列表", hint: "加入列表的原始颜色永不转换，背景替换与图片反色都会跳过，适合保护品牌色与警示色", addLabel: "添加屏蔽颜色", emptyText: "暂无屏蔽颜色" },
    ] },
    { id: "site", title: "本站设置", items: [
      { key: "rulesEnabled", kind: "toggle", label: "内置种子规则", hint: "内置站点规则库作为兜底层，学习规则优先于它" },
      { key: "learnHits", kind: "slider", label: "学习命中阈值", hint: "同一特征手动修正达此次数后自动生效", min: 2, max: 6, step: 1, unit: "次" },
      // 元素级规则 (v6.4 R2b 补): 面板侧由 SviControls.listEditor 承载 (此前是手写表单 + 手写列表刷新)。
      //   **作用域差异如实标注**: 面板在本站打开, 故能提供「本站 / 全部站点」两档; 设置页不与任何站点绑定,
      //   因此这里只给「全部站点」一档 —— 本站维度的规则请在页面内面板上、于目标站点添加。
      { key: "elementRules", kind: "listEditor", label: "元素级规则", hint: "按元素特征强制反色或保持原色，优先于自动判断与学习规则（本站维度的规则请在目标站点的页面内面板里添加）",
        addLabel: "添加规则", removeLabel: "删除", emptyText: "暂无元素规则 —— 添加后对匹配元素强制生效。",
        fields: [
          { key: "scope", kind: "select", value: "all", options: [["all", "全部站点"]] },
          { key: "action", kind: "select", value: "invert", options: [["invert", "强制反色"], ["protect", "保持原色"], ["recolor", "局部改色"]] },
          { key: "selector", kind: "text", placeholder: "元素特征，如 .ad-banner" },
        ],
        display: [
          { key: "pattern", cls: "svi-learned-action", alias: { "*": "全部站点" } },
          { key: "selector", cls: "svi-learned-stem", titleKey: "selector" },
          { key: "action", cls: "svi-learned-action", alias: { invert: "反色", protect: "保护", recolor: "改色" }, aliasCls: { protect: "protect", recolor: "recolor" } },
        ] },
    ] },
    { id: "lists", title: "站点名单", items: [
      { key: "siteMode", tier: "basic", kind: "select", label: "站点管理模式", hint: "控制脚本在哪些站点生效", options: [["all", "全部启用", "所有站点默认启用。"], ["blacklist", "黑名单", "名单内站点停用，其余站点启用。"], ["whitelist", "白名单", "仅名单内站点启用，其余停用。"]] },
      { key: "siteBlacklist", tier: "basic", kind: "text", label: "黑名单域名", hint: "每行一个，如 *.163.com", rows: 3 },
      { key: "siteWhitelist", tier: "basic", kind: "text", label: "白名单域名", hint: "每行一个", rows: 3 },
    ] },
    { id: "theme", title: "动态主题调节", items: [
      { key: "flashGuardLevel", tier: "basic", kind: "select", label: "加载前保护（防白闪）", hint: "页面起步即铺深色底消除白闪；「元素遮罩」档另对新插入的媒体先深色占位，判定后放行。默认开启，用户脚本与扩展均在 document-start 启动", options: [["off", "关闭", "不做任何加载前介入。"], ["document", "文档黑底", "仅文档级黑底。"], ["media", "文档黑底 + 元素遮罩", "另对新插入的媒体先深色占位，判定后放行（默认）。"]] },
      { key: "maskPending", kind: "toggle", label: "元素遮罩（pending 遮罩）", hint: "media 档下对\"本站已知会反色\"的新插入媒体先用深色占住它的位置（不是把它藏起来——藏起来只会露出背后的白底），等判定出结果再放行。临时结论不算数，只有权威结论（或预算兜底）才摘罩；判定失败立即放行原图。三层预算兜底：总时长 / 元素数 / 单元素超时。按 Esc（有东西被遮住时）或点下方按钮可一次性显示全部并暂停本会话" },
      { key: "maskBudgetMs", kind: "slider", label: "遮罩总时长预算", hint: "超过即全部摘罩放行（防\"页面一直白/一直黑\"）", min: 200, max: 5000, step: 100, unit: "ms" },
      { key: "maskMaxElements", kind: "slider", label: "遮罩元素数上限", hint: "同时最多遮住多少个元素（超出部分不打标）", min: 1, max: 500, step: 1, unit: "个" },
      { key: "siteInvertRate", kind: "slider", label: "本站启用门 · 历史反色率", hint: "上次在本站的反色率超过此值判定为高反色率站点（首访也会先遮罩避免白色占位）", min: 0.05, max: 0.95, step: 0.05, unit: "" },
      { key: "bgTone", kind: "select", label: "色调", hint: "背景与边框的主题基调", options: [["pure-black", "纯黑", "默认基调，纯黑背景，对比最强。"], ["dark-gray", "深灰", "纯黑抬升为深灰底，长时间阅读更柔和。"], ["warm-black", "暖黑", "低色温暖底，夜间护眼。"]] },
      { key: "bgBrightness", kind: "slider", label: "页面亮度", hint: "动态主题生成配色的整体亮度倍率", min: 0.6, max: 1.4, step: 0.05, unit: "倍" },
      { key: "bgContrast", kind: "slider", label: "页面对比度", hint: "动态主题生成配色的整体对比度倍率", min: 0.7, max: 1.5, step: 0.05, unit: "倍" },
    ] },
    { id: "readability", title: "字体与可读性", items: [
      { key: "fontOverride", tier: "basic", kind: "toggle", label: "字体覆盖", hint: "全站强制使用所选字体，代码块与图标不受影响" },
      { key: "fontFamilyPreset", kind: "select", label: "字体风格", hint: "字体覆盖开启时使用的字体族", options: [["sans", "无衬线", "系统默认无衬线，界面最清晰。"], ["serif", "衬线", "宋体质感，适合长文阅读。"], ["mono", "等宽", "等宽字体，代码风格。"], ["rounded", "圆体", "圆滑字形，柔和护眼。"]] },
      { key: "textStroke", kind: "slider", label: "文字描边", hint: "给正文文字加细描边提升对比，0 为关闭", min: 0, max: 1, step: 0.05, unit: "px" },
    ] },
    { id: "schedule", title: "定时模式", items: [
      { key: "scheduleEnabled", tier: "basic", kind: "toggle", label: "定时启停", hint: "仅在设定时段自动启用反色，时段外自动停用 (每分钟热切换)" },
      // v0.6.15 (design.md D9) 登记: scheduleStart/End 在面板侧是 buildScheduleSection 运行时内联的
      //   0~23 裸 select（非行工厂），设置页侧走 kind:"hour" 同构重建 —— 行为一致、形态分叉，刻意保留。
      { key: "scheduleStart", kind: "hour", label: "开始时刻", hint: "进入启用时段的小时" },
      { key: "scheduleEnd", kind: "hour", label: "结束时刻", hint: "退出启用时段的小时 (可跨零点)" },
    ] },
    { id: "actions", title: "元素动作与撤销", items: [
      { key: "actions.hide.enabled", kind: "toggle", label: "元素屏蔽 (hide)", hint: "Alt+Shift+点击 屏蔽该元素：首次=临时（仅本会话），再点=恢复，第三次=永久（写规则）。Alt+Shift+Z 一键恢复本页临时屏蔽。作用域：元素 · 生效时机：立即" },
      { key: "actions.mask.enabled", kind: "toggle", label: "遮罩 (mask)", hint: "Alt+M 给鼠标所在元素加/取消遮罩；鼠标移入自动揭开，Shift+移入永久解除。作用域：元素 · 生效时机：立即" },
      { key: "maskStyle", kind: "select", label: "遮罩风格", hint: "新加的遮罩使用的预设（已加的遮罩不受影响）", options: [["dim", "暗色半透明", "压暗但保留轮廓 —— 「暂时不想看」。"], ["solid", "全遮挡", "完全盖住 —— 屏蔽干扰区。"], ["frost", "毛玻璃", "模糊化 —— 保留色块与布局感。"]] },
      { key: "maskHoverOpacity", kind: "slider", label: "悬停揭开程度", hint: "鼠标移到遮罩上时剩下的不透明度：越小揭开越彻底（0 = 完全揭开）", min: 0, max: 1, step: 0.05, unit: "" },
      { key: "maskBlur", kind: "slider", label: "毛玻璃模糊半径", hint: "仅「毛玻璃」风格生效", min: 0, max: 24, step: 1, unit: "px" },
      { key: "actions.dim.enabled", kind: "toggle", label: "全页压暗 (dim)", hint: "整页盖一层压暗蒙层（比反色温和，不改内容颜色，不拦点击）。作用域：全页 · 生效时机：立即" },
      { key: "pageDimOpacity", kind: "slider", label: "压暗不透明度", hint: "0 = 不压暗，0.9 = 接近全黑（移入鼠标可临时揭开）", min: 0, max: 0.9, step: 0.05, unit: "" },
      { key: "undoEnabled", kind: "toggle", label: "撤销 (Alt+Z)", hint: "把脚本自动做出的结论入「撤销栈」，Alt+Z 逐个回退；批量处理时给一个带「撤销」按钮的提示。仅内存、只记自动结论（手动点击与元素规则不入栈）。作用域：全页 · 生效时机：立即" },
      { key: "undoStackSize", kind: "slider", label: "撤销栈容量", hint: "可回退的最大步数（仅内存，不落盘）", min: 1, max: 100, step: 1, unit: "步" },
      { key: "actionToast", kind: "toggle", label: "操作提示条", hint: "批量处理 ≥3 个元素时弹一条带「撤销」按钮的提示（单张不弹，避免噪音）。作用域：全页 · 生效时机：立即" },
      { key: "errorSentinel", kind: "toggle", label: "误反哨兵", hint: "记录你的手动修正：同一张图 24 小时内被还原 2 次给出说明，同一类元素被还原 3 次提示可一键固化。只记录与提示，不自动写规则。作用域：本站 · 生效时机：立即" },
      { key: "learnGrading", kind: "toggle", label: "hits 分级（强 / 弱规则）", hint: "默认关。开启后：命中 ≥ 强规则门 的学习规则保持现有优先级；已生效但未达强门的规则降为「弱规则」，只能覆盖像素判定、不再压过内置种子规则。开启会改变既有学习规则的行为，故默认关" },
      { key: "learnStrongHits", kind: "slider", label: "强规则门", hint: "命中多少次算「强规则」（仅分级开启时有效）", min: 2, max: 20, step: 1, unit: "次" },
      { key: "learnDemote", kind: "toggle", label: "负反馈降级", hint: "规则命中后若你手动覆盖该元素：该规则命中数归 1；连续 2 次被覆盖则自动禁用（可在 本站规则 列表里点「恢复」）。只减少错误自动化" },
      { key: "shapePrior", kind: "toggle", label: "形状跨站先验", hint: "最弱兜底来源（默认关）：某「元素长相」在 ≥N 个不同站点上结论一致时，对新站同形元素直接给出结论。位置在所有种子规则之后、像素判定之前 —— 不是「像素缺失时才生效」，此处如实标注" },
      { key: "shapeMinHosts", kind: "slider", label: "形状先验门", hint: "至少几个不同站点结论一致才采用", min: 2, max: 20, step: 1, unit: "站" },
      { key: "calibrateAuto", kind: "toggle", label: "阈值自校准（自动收紧）", hint: "按你的手动修正自动收紧本站判定阈值 —— 只会收紧（减少误反）；放松只在面板给建议、需你点按钮。可用上方「恢复本站默认阈值」撤销" },
    ] },
    // 数据与备份: （本区块无可直接承载的偏好项）
    // 当前页媒体: （本区块无可直接承载的偏好项）
  ];
  /* v6.4-SETTINGS-SCHEMA-END */

  /* v6.4-CONTROLS-START */
  const SviControls = {
    // 基础元素构造器: attrs 支持 class/style/on*/常用属性; children 支持 字符串/节点/数组/null
    h(tag, attrs, ...children) {
      const el = document.createElement(tag);
      if (attrs) {
        for (const key of Object.keys(attrs)) {
          const v = attrs[key];
          if (v == null || v === false) continue;
          if (key === 'class') {
            el.className = String(v);
          } else if (key === 'style' && typeof v === 'string') {
            el.style.cssText = v;
          } else if (key.length > 2 && key.indexOf('on') === 0 && typeof v === 'function') {
            el.addEventListener(key.slice(2).toLowerCase(), v);
          } else if (key === 'text') {
            el.textContent = String(v);
          } else if (key === 'checked' || key === 'value' || key === 'selected' || key === 'disabled') {
            try { el[key] = v; } catch (e) { el.setAttribute(key, String(v)); }
          } else if (key === 'min' || key === 'max' || key === 'step' || key === 'placeholder' || key === 'rows' || key === 'title' || key === 'id' || key === 'type' || key === 'colspan') {
            el.setAttribute(key, String(v));
          } else {
            el.setAttribute(key, String(v));
          }
        }
      }
      const appendAll = (kids) => {
        for (const c of kids) {
          if (c == null || c === false) continue;
          if (Array.isArray(c)) { appendAll(c); continue; }
          if (typeof c === 'string' || typeof c === 'number') {
            el.appendChild(document.createTextNode(String(c)));
          } else if (c.nodeType === 1) {
            el.appendChild(c);
          }
        }
      };
      appendAll(children);
      return el;
    },

    labelBox(label, hint) {
      return this.h('div', { class: 'svi-modal-label-box', style: 'width:auto;' },
        this.h('div', { class: 'svi-modal-label', text: label }),
        hint ? this.h('div', { class: 'svi-modal-hint', text: hint }) : null);
    },

    // 区块: 标题行 + 行集合 (sync 收集)
    //   v6.4 R2d: 第 4 个参数是**图标名**(ICONS 的键) —— 区块标题此前带 emoji, 现改为内联 SVG。
    //   图标挂在标题 span **内部的最前**, 故 `.svi-sec-title span` 的 textContent 仍是纯标题文字
    //   (扩展设置页与 E2E 都按这个选择器读标题, SVG 不含文本节点, 不受影响)。
    // 区块标题行 (`.svi-sec-title` 的**唯一构造点**): 标题前可带内联 SVG 图标。
    //   v6.4 R2d: 图标挂在标题 span **内部最前**, 故 `.svi-sec-title span` 的 textContent 仍是纯标题文字
    //   (扩展设置页与 E2E 都按这个选择器读标题; SVG 不含文本节点, 不受影响)。
    sectionTitle(text, iconName) {
      const title = this.h('div', { class: 'svi-sec-title' });
      const span = this.h('span', { text: String(text) });
      const ic = iconName ? this.icon(iconName, '', 'svi-sec-icon') : null;
      if (ic) span.insertBefore(ic, span.firstChild || null); // 图标放最前
      title.appendChild(span);
      return title;
    },

    // 区块: 标题行 + 行集合 (sync 收集); 第 4 个参数是图标名 (见 sectionTitle)
    section(title, hint, id, iconName) {
      const el = this.h('div', { class: 'svi-modal-section', id: id || '' });
      const secTitle = this.sectionTitle(title, iconName);
      if (hint) secTitle.appendChild(this.h('span', { text: hint, style: 'font-size:10px; color:var(--svi-text-dim);' }));
      el.appendChild(secTitle);
      const syncs = [];
      return {
        el,
        add(row) {
          if (row && row.row) {
            el.appendChild(row.row);
            if (typeof row.sync === 'function') syncs.push(row.sync);
          } else if (row && row.nodeType === 1) {
            el.appendChild(row);
          }
          return row;
        },
        syncAll() {
          for (const s of syncs) {
            try { s(); } catch (e) { /* ignore */ }
          }
        },
      };
    },

    // 开关行
    toggleRow(label, hint, getVal, onSet) {
      const row = this.h('div', { class: 'svi-site-check-row' });
      const cb = this.h('input', { type: 'checkbox', class: 'svi-check' });
      cb.addEventListener('change', () => onSet(cb.checked));
      row.append(this.labelBox(label, hint), cb);
      return {
        row,
        sync() { cb.checked = !!getVal(); },
      };
    },

    // 滑动条 + 数值双向联动行 (v2.0 makeRow 的组件化)
    sliderRow(label, hint, getVal, onSet, min, max, step, unit) {
      const row = this.h('div', { class: 'svi-modal-row' });
      const slider = this.h('input', { type: 'range', class: 'svi-modal-slider', min: String(min), max: String(max), step: String(step) });
      const numInput = this.h('input', { type: 'number', class: 'svi-modal-num-input', min: String(min), max: String(max), step: String(step) });
      const syncVal = (val, fromSlider) => {
        let n = parseFloat(val);
        if (isNaN(n)) return;
        n = Math.max(min, Math.min(max, n));
        if (!fromSlider) slider.value = String(n);
        numInput.value = String(n);
        onSet(n);
      };
      slider.addEventListener('input', () => syncVal(slider.value, true));
      numInput.addEventListener('input', () => syncVal(numInput.value, false));
      const controls = this.h('div', { class: 'svi-modal-controls' }, slider, numInput);
      if (unit) controls.appendChild(this.h('span', { class: 'svi-modal-unit', text: unit }));
      row.append(this.labelBox(label, hint), controls);
      return {
        row,
        sync() {
          const v = getVal();
          slider.value = String(v);
          numInput.value = String(v);
        },
      };
    },

    // 下拉选择行 (v3.3: 选项只留短名, 说明经 describe 字段在选项下方动态呈现)
    selectRow(label, hint, options, getVal, onSet) {
      const row = this.h('div', { class: 'svi-modal-row' });
      const select = this.h('select', { class: 'svi-modal-select' });
      for (const opt of options) {
        const o = this.h('option', { value: opt.v });
        o.textContent = opt.label;
        select.appendChild(o);
      }
      const describe = this.h('div', { class: 'svi-row-describe' });
      const syncDescribe = () => {
        const cur = options.find((o) => String(o.v) === String(select.value));
        const text = (cur && cur.describe) ? cur.describe : '';
        describe.textContent = text;
        describe.style.display = text ? '' : 'none';
      };
      select.addEventListener('change', () => onSet(select.value));
      select.addEventListener('change', syncDescribe);
      row.append(this.labelBox(label, hint), select, describe);
      return {
        row,
        select,
        sync() {
          select.value = String(getVal());
          syncDescribe();
        },
      };
    },

    // 色卡网格 (含同步); items: [{id, label, color, dark?}]
    chipRow(items, isActive, onToggle) {
      const grid = this.h('div', { class: 'svi-color-chips-grid' });
      const chips = {};
      for (const item of items) {
        const chip = this.h('div', { class: 'svi-color-chip' });
        const swatch = this.h('div', {
          class: 'svi-color-chip-swatch',
          // 色卡描边走 token (item.color 本身是数据: 它描述被处理的画面, 见 R2c 的判定)
          style: 'background: ' + (item.color || '#ffffff') + (item.dark ? '; border-color: rgba(var(--svi-white-rgb), 0.3);' : '') + ';',
        });
        const label = this.h('span', { text: item.label });
        // v6.4 R2d: 勾选标记改用内联 SVG (与其它图标同一处实现; 图标缺失时退化为空 span, 不炸)
        const check = this.icon('check', '', 'svi-color-chip-check')
          || this.h('span', { class: 'svi-color-chip-check' });
        chip.append(swatch, label, check);
        chip.addEventListener('click', () => onToggle(item.id));
        chips[item.id] = chip;
        grid.appendChild(chip);
      }
      return {
        row: grid,
        chips,
        sync() {
          for (const item of items) {
            if (chips[item.id]) chips[item.id].classList.toggle('active', !!isActive(item.id));
          }
        },
      };
    },

    // 按钮行 buttons: [{label, onClick, primary, danger, block}]
    btnRow(buttons) {
      const row = this.h('div', { class: 'svi-btn-row-actions' });
      for (const b of buttons) {
        const btn = this.h('button', {
          class: 'svi-mini-btn' + (b.primary ? '' : '') + (b.danger ? ' danger' : ''),
        });
        // v6.4 R2d: 按钮可带图标 (b.icon = ICONS 的键)。图标是 SVG 节点, 不含文本,
        //   故 textContent 仍等于 b.label —— 既有按 textContent 找按钮的 bench 断言不受影响。
        const ic = b.icon ? this.icon(b.icon, '', 'svi-btn-icon') : null;
        if (ic) btn.appendChild(ic);
        btn.appendChild(this.h('span', { text: String(b.label == null ? '' : b.label) }));
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          b.onClick(e);
        });
        row.appendChild(btn);
      }
      return { row, sync() {} };
    },

    // 多行文本输入 (label + hint + textarea)
    textRow(label, hint, value, rows, onInput, placeholder) {
      const row = this.h('div', {});
      if (label) row.appendChild(this.labelBox(label, hint));
      const ta = this.h('textarea', { class: 'svi-modal-textarea', rows: String(rows || 3) });
      if (placeholder) ta.placeholder = placeholder;
      ta.addEventListener('change', () => onInput(ta.value));
      row.appendChild(ta);
      return {
        row,
        ta,
        sync() { ta.value = value(); },
      };
    },

    // 提示行 (动态文本走 textContent)
    infoLine(text, cls) {
      const el = this.h('div', { class: cls || 'svi-hint-line' });
      el.textContent = String(text == null ? '' : text);
      return {
        row: el,
        el,
        setText(t) { el.textContent = String(t == null ? '' : t); },
        sync() {},
      };
    },

    // 拾色器行 (label + native color input; v3.3: 色值仅悬浮提示, 界面不显示十六进制)
    pickerRow(label, hint, getVal, onSet) {
      const row = this.h('div', { class: 'svi-color-picker-row' });
      const labelBox = this.h('div', { class: 'svi-color-picker-label' },
        this.h('span', { text: label }),
        hint ? this.h('span', { text: hint, style: 'font-size:10px; color:var(--svi-text-dim);' }) : null);
      const previewCircle = this.h('div', { class: 'svi-color-preview-circle' });
      const previewBox = this.h('div', { class: 'svi-color-preview-box' }, previewCircle);
      const native = this.h('input', { type: 'color', class: 'svi-color-input-native' });
      native.addEventListener('input', () => onSet(native.value));
      const wrap = this.h('div', { class: 'svi-color-input-wrap' }, native, previewBox);
      row.append(labelBox, wrap);
      return {
        row,
        native,
        sync() {
          const v = getVal() || '#ffffff';
          native.value = v;
          previewCircle.style.background = v;
          previewBox.title = v.toUpperCase();
        },
      };
    },
  
    // ---- v6.4 新增控件 (DR 词汇表的其余部分; 三处消费点共用同一 DOM 语义) ----
    //   全部走既有 class 词汇与 token 变量 —— 不在 JS 里写颜色字面量 (那种漂移 test.js 会抓)。

    // 分组卡: 标题 + 描述 + 控件槽 (popup / options 的主要骨架)
    group(title, desc, id) {
      const g = this.section(title, '', id);
      if (desc) g.el.appendChild(this.h('div', { class: 'svi-modal-hint', text: desc }));
      return g;
    },

    // 多态开关: 多个互斥档位 (chip 形态)
    multiSwitch(label, hint, options, getVal, onSet) {
      const row = this.h('div', { class: 'svi-modal-row' }, this.labelBox(label, hint));
      const wrap = this.h('div', { class: 'svi-chip-wrap' });
      const chips = [];
      for (const opt of options) {
        const chip = this.h('button', { type: 'button', class: 'svi-chip', text: opt.label });
        chip.addEventListener('click', () => { onSet(opt.value); sync(); });
        chips.push({ chip: chip, value: opt.value });
        wrap.appendChild(chip);
      }
      const sync = () => {
        const cur = getVal();
        for (const c of chips) c.chip.classList.toggle('active', c.value === cur);
      };
      row.appendChild(wrap);
      sync();
      return { row: row, sync: sync };
    },

    // 导航按钮 (进入子页 / 打开设置页)
    navButton(label, hint, onClick) {
      const btn = this.h('button', { type: 'button', class: 'svi-btn svi-btn-nav', text: label });
      btn.addEventListener('click', onClick);
      const row = this.h('div', { class: 'svi-modal-row' }, this.labelBox(label, hint), btn);
      return { row: row, sync: () => {} };
    },

    // 重置按钮
    resetButton(label, hint, onReset) {
      const btn = this.h('button', { type: 'button', class: 'svi-btn svi-btn-reset', text: label });
      btn.addEventListener('click', onReset);
      const row = this.h('div', { class: 'svi-modal-row' }, this.labelBox(label, hint), btn);
      return { row: row, sync: () => {} };
    },

    // 折叠面板: 标题行可点, 内容默认收起
    collapsible(title, hint, collapsed) {
      const el = this.h('div', { class: 'svi-modal-section svi-collapsible' });
      const head = this.h('div', { class: 'svi-sec-title svi-collapsible-head' },
        this.h('span', { text: title }),
        hint ? this.h('span', { class: 'svi-collapsible-hint', text: hint }) : null);
      const body = this.h('div', { class: 'svi-collapsible-body' });
      let open = collapsed !== true;
      const apply = () => { body.style.display = open ? '' : 'none'; head.classList.toggle('open', open); };
      head.addEventListener('click', () => { open = !open; apply(); });
      apply();
      el.appendChild(head);
      el.appendChild(body);
      const syncs = [];
      return {
        el: el,
        add(row) {
          if (row && row.row) {
            body.appendChild(row.row);
            if (typeof row.sync === 'function') syncs.push(row.sync);
          } else if (row && row.nodeType === 1) {
            body.appendChild(row);
          }
          return row;
        },
        syncAll() { for (const f of syncs) { try { f(); } catch (e) { /* ignore */ } } },
        setOpen(v) { open = !!v; apply(); },
      };
    },

    // 消息条 (诊断 / 提示; 三种语义色由 token 提供)
    messageBar(text, kind) {
      const k = kind === 'error' ? 'error' : (kind === 'warn' ? 'warn' : (kind === 'ok' ? 'ok' : 'info'));
      return this.h('div', { class: 'svi-msg svi-msg-' + k, text: text });
    },

    // 复选行 (checkbox; 与开关语义不同: 可多选、无即时副作用)
    checkRow(label, hint, getVal, onSet) {
      const box = this.h('input', { type: 'checkbox', class: 'svi-check' });
      const setVal = () => { box.checked = getVal() === true; };
      box.addEventListener('change', () => onSet(box.checked));
      setVal();
      const row = this.h('div', { class: 'svi-modal-row' }, this.labelBox(label, hint), box);
      return { row: row, sync: setVal };
    },

    // 颜色选择: 原生取色器 + 十六进制输入 (与既有 pickerRow 同源, 供 popup/options 复用)
    colorPicker(label, hint, getVal, onSet) { return this.pickerRow(label, hint, getVal, onSet); },

    // 快捷键录入: 聚焦后按组合键即录 (不引入任何绘制手势)
    shortcutRow(label, hint, getVal, onSet) {
      const input = this.h('input', { type: 'text', class: 'svi-input svi-shortcut', readonly: 'readonly' });
      const setVal = () => { input.value = String(getVal() || ''); };
      input.addEventListener('keydown', (ev) => {
        try {
          ev.preventDefault();
          const parts = [];
          if (ev.ctrlKey) parts.push('Ctrl');
          if (ev.altKey) parts.push('Alt');
          if (ev.shiftKey) parts.push('Shift');
          const k = ev.key && ev.key.length === 1 ? ev.key.toUpperCase() : ev.key;
          if (k && ['Control', 'Alt', 'Shift', 'Meta'].indexOf(k) < 0) parts.push(k);
          if (!parts.length) return;
          onSet(parts.join('+'));
          setVal();
        } catch (e) { /* ignore */ }
      });
      setVal();
      const row = this.h('div', { class: 'svi-modal-row' }, this.labelBox(label, hint), input);
      return { row: row, sync: setVal };
    },

    // ---- v6.4 R2b 新增控件 (面板「自建 DOM」区收口所需的两类 + 图标) ----

    // 内联图标: 一律 SVG + fill:currentColor (颜色随 token / 继承色走, 不用 emoji 字形)。
    //   模板是**冻结的静态常量** (无插值 → 不构成注入面); 图标名不认识时返回 null,
    //   由调用点决定降级 (绝不抛异常 —— 一个缺失的图标不该让整块面板构建失败)。
    icon(name, title, cls) {
      const svg = this.ICONS ? this.ICONS[name] : null;
      if (!svg) return null;
      const span = this.h('span', { class: cls ? 'svi-icon ' + cls : 'svi-icon', title: title || '' });
      // innerHTML 只吃**冻结的静态常量**(无插值) —— 有插值的 DOM 构建一律走 DOM API (XSS 纪律)
      span.innerHTML = svg;
      return span;
    },

    // 颜色列表 (色卡增删): getList → ['#rrggbb', ...]; onChange(nextArray) 收**整份新列表**。
    //   为什么收整份而不是「增一项 / 删一项」: 两个动作都落在同一个存储键上, 且都要触发一次重扫,
    //   让调用点自己决定怎么持久化 (面板 = savePrefs + 重扫; 设置页 = 写 prefs)。
    //   控件只负责「把列表画出来 + 把用户的新列表交回去」(与其余行工厂同一种 {row, sync} 契约)。
    colorList(label, hint, getList, onChange, opts) {
      const o = opts || {};
      const addLabel = o.addLabel || '添加';
      const emptyText = o.emptyText || '暂无颜色';
      const read = () => {
        const v = getList();
        return Array.isArray(v) ? v.slice() : [];
      };
      const box = this.h('div', { class: 'svi-color-list' });
      const native = this.h('input', { type: 'color', class: 'svi-color-input-native', value: o.value || '#ffffff' });
      // Step C 主修 (09-28-ui-overhaul R3): 隐形 <input type=color> 是 absolute + inset:0,
      //   它会被**最近的 positioned 祖先**圈住 —— 旧结构把它直接放进无 position 的
      //   .svi-color-picker-controls → 圈不住, 铺满整个视口, 任何点击都被它吞掉
      //   （"面板莫名取色器、关不掉"的实测根因, research/03 §5）。
      //   只给容器补 position:relative 也不行 —— 那会连「添加」钮一起盖住（添加永远点不到）。
      //   故与 pickerRow 同构: 用 .svi-color-input-wrap（自带 position:relative）包住
      //   native + 预览色块 —— 点色块开取色器, 「添加」钮可点。原生 input 保留
      //   （hasPicker 现任绿灯断言不动, 属 design §3.5 的免门主修路径）。
      const previewCircle = this.h('div', { class: 'svi-color-preview-circle' });
      previewCircle.style.background = native.value;
      native.addEventListener('input', () => { previewCircle.style.background = native.value; });
      const wrap = this.h('div', { class: 'svi-color-input-wrap' }, native,
        this.h('div', { class: 'svi-color-preview-box' }, previewCircle));
      const addBtn = this.h('button', { class: 'svi-mini-btn', text: addLabel });
      const form = this.h('div', { class: 'svi-color-picker-row' },
        this.h('div', { class: 'svi-color-picker-label' }, this.h('span', { text: addLabel })),
        this.h('div', { class: 'svi-color-picker-controls' }, wrap, addBtn));
      const row = this.h('div', { class: 'svi-modal-row' }, this.labelBox(label, hint), box, form);

      const render = () => {
        box.textContent = '';
        const cur = read();
        if (!cur.length) {
          box.appendChild(this.h('div', { class: 'svi-hint-line', text: emptyText }));
          return;
        }
        cur.forEach((hex, idx) => {
          // 色值来自存储层 → 走 DOM 属性赋值而非 innerHTML (XSS 加固, 与面板原实现同一条纪律)
          const hexText = String(hex);
          const dot = this.h('span', { class: 'svi-color-dot' });
          if (/^#[0-9a-fA-F]{6}$/.test(hexText)) dot.style.backgroundColor = hexText;
          const x = this.icon('close', '移除', 'svi-shield-x') || this.h('span', { class: 'svi-shield-x', text: '移除' });
          x.addEventListener('click', () => {
            const next = read();
            next.splice(idx, 1);
            onChange(next);
            render();
          });
          box.appendChild(this.h('span', { class: 'svi-shield-chip' }, dot, this.h('span', { text: hexText }), x));
        });
      };

      addBtn.addEventListener('click', () => {
        const hex = String(native.value || '');
        const cur = read();
        // 原生取色器只会给出 #rrggbb; 这里仍校验一次, 因为它同时是「存储里那份」的形状门
        if (!/^#[0-9a-fA-F]{6}$/.test(hex) || cur.indexOf(hex) >= 0) return;
        onChange(cur.concat(hex));
        render();
      });

      render();
      return { row: row, sync: render };
    },

    // 结构化列表编辑器 (增 / 删): 面板「元素级规则」与设置页共用同一 DOM 语义。
    //   spec = {
    //     getList: () => [...],
    //     fields:  [{ key, kind: 'text'|'select', placeholder, options: [[值, 文案]], value }],
    //              —— 数组顺序**就是** DOM 顺序 (添加表单里第一个下拉在最左)
    //     display: [{ key, cls, alias: { 值: 文案 }, aliasCls: { 值: 类名 }, titleKey }],
    //              —— 只读行的分段 (按顺序左边到右边)
    //     addLabel / removeLabel / emptyText / formCls,
    //     onAdd: (values) => boolean,   // 返回 false = 拒绝 (调用点自己给用户反馈, 控件不猜文案)
    //     onRemove: (index) => void,
    //   }
    //   行内容一律 textContent (选择器/键来自存储层, XSS 加固)。
    listEditor(label, hint, spec) {
      const s = spec || {};
      const fields = Array.isArray(s.fields) ? s.fields : [];
      const display = Array.isArray(s.display) ? s.display : [];
      const read = () => {
        const v = s.getList ? s.getList() : [];
        return Array.isArray(v) ? v : [];
      };
      const box = this.h('div', { class: 'svi-list-box' });
      const inputs = {};
      const inputOrder = [];
      const form = this.h('div', { class: s.formCls || 'svi-er-form' });
      for (const f of fields) {
        if (f.kind === 'select') {
          const sel = this.h('select', { class: 'svi-modal-select' });
          const opts = Array.isArray(f.options) ? f.options : [];
          for (const opt of opts) sel.appendChild(this.h('option', { value: opt[0], text: opt[1] }));
          sel.value = f.value != null ? String(f.value) : String((opts[0] || [''])[0]);
          inputs[f.key] = sel;
          inputOrder.push(f.key);
          form.appendChild(sel);
        } else {
          const inp = this.h('input', { type: 'text', class: 'svi-modal-text', placeholder: f.placeholder || '' });
          inputs[f.key] = inp;
          inputOrder.push(f.key);
          form.appendChild(inp);
        }
      }
      const addBtn = this.h('button', { class: 'svi-mini-btn', text: s.addLabel || '添加' });
      form.appendChild(addBtn);
      const row = this.h('div', { class: 'svi-modal-row' }, this.labelBox(label, hint), box, form);

      const render = () => {
        box.textContent = '';
        const cur = read();
        if (!cur.length) {
          box.appendChild(this.h('div', { class: 'svi-hint-line', text: s.emptyText || '暂无条目' }));
          return;
        }
        cur.forEach((item, idx) => {
          const line = this.h('div', { class: 'svi-learned-row' });
          for (const seg of display) {
            const raw = String((item && item[seg.key] != null) ? item[seg.key] : '');
            const aliasMap = seg.alias || {};
            const clsMap = seg.aliasCls || {};
            const text = Object.prototype.hasOwnProperty.call(aliasMap, raw) ? aliasMap[raw] : raw;
            const el = this.h('span', { class: (seg.cls || '') + (clsMap[raw] ? ' ' + clsMap[raw] : ''), text: text });
            if (seg.titleKey) el.title = String((item && item[seg.titleKey]) || '');
            line.appendChild(el);
          }
          const del = this.h('button', { class: 'svi-mini-btn danger', text: s.removeLabel || '删除' });
          del.addEventListener('click', (ev) => {
            ev.stopPropagation();
            if (s.onRemove) s.onRemove(idx);
            render();
          });
          line.appendChild(del);
          box.appendChild(line);
        });
      };

      addBtn.addEventListener('click', () => {
        const values = {};
        for (const key of inputOrder) values[key] = String(inputs[key].value == null ? '' : inputs[key].value);
        if (s.onAdd && s.onAdd(values) === false) return; // 被调用点拒绝: 保留输入, 让它自己解释原因
        // 只清空文本输入 (下拉保留上次选择 —— 连续添加多条同类规则时不用重选)
        for (const key of inputOrder) {
          if (String(inputs[key].tagName || '').toLowerCase() === 'input') inputs[key].value = '';
        }
        render();
      });

      render();
      return { row: row, sync: render };
    },
  };

  // 图标路径表 (静态常量; 与 icon() 同源, 是「不留 emoji 字形」的唯一图标实现点)。
  //   fill:currentColor —— 颜色随所在元素的 color 走, 故按钮态/危险态自动跟随 token。
  //   词汇表按「面板里实际用过的 emoji」逐一对应 (v6.4 R2d), 全部 16×16 网格、与文字同高。
  //   线画图标用 stroke + fill:none, 实心图标用 fill —— 两类都吃 currentColor。
  SviControls.ICONS = Object.freeze({
    close: '<svg viewBox="0 0 16 16" width="11" height="11" aria-hidden="true"><path d="M3.5 3.5 L12.5 12.5 M12.5 3.5 L3.5 12.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" fill="none"/></svg>',
    trash: '<svg viewBox="0 0 16 16" width="11" height="11" aria-hidden="true"><path d="M3 4.5 H13 M6.5 4.5 V3 H9.5 V4.5 M4.5 4.5 L5.2 13 H10.8 L11.5 4.5" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>',
    bolt: '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M9 1.5 L3.8 9.2 H7.4 L6.9 14.5 L12.2 6.8 H8.6 Z" fill="currentColor"/></svg>',
    // 设置/参数: 三条带旋钮的滑杆 —— 12px 下比齿轮轮廓更易辨认 (接触表实测: 齿轮读作太阳)
    gear: '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M2 4.6 H14 M2 8 H14 M2 11.4 H14" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" fill="none"/><circle cx="6" cy="4.6" r="1.9" fill="currentColor"/><circle cx="10.4" cy="8" r="1.9" fill="currentColor"/><circle cx="5" cy="11.4" r="1.9" fill="currentColor"/></svg>',
    // 外观与画面: 调色盘 —— 挖两个偏心色孔 + 一个拇指缺口 (接触表实测: 三个对称点会读作笑脸)
    palette: '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M8 2.1 a5.9 5.9 0 1 0 0 11.8 c1.5 0 2-1.1 1.3-1.9 -1-1.1-.2-2.6 1.1-2.6 h1.2 a2.3 2.3 0 0 0 2.3-2.3 A6 6 0 0 0 8 2.1 Z" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linejoin="round"/><circle cx="5.9" cy="6.4" r=".95" fill="currentColor"/><circle cx="9.3" cy="5.4" r=".95" fill="currentColor"/><circle cx="5.3" cy="9.6" r=".95" fill="currentColor"/></svg>',
    image: '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><rect x="2" y="3" width="12" height="10" rx="1.4" stroke="currentColor" stroke-width="1.4" fill="none"/><path d="M3.4 11 L6.6 7.6 L9 10 L10.8 8.2 L12.8 10.4" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linejoin="round"/></svg>',
    video: '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><rect x="1.6" y="4" width="12.8" height="8" rx="1.4" stroke="currentColor" stroke-width="1.4" fill="none"/><path d="M6.8 6.3 L9.8 8 L6.8 9.7 Z" fill="currentColor"/></svg>',
    globe: '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><circle cx="8" cy="8" r="6" stroke="currentColor" stroke-width="1.3" fill="none"/><path d="M2.1 8 H13.9 M8 2.1 C5.4 4.7 5.4 11.3 8 13.9 M8 2.1 C10.6 4.7 10.6 11.3 8 13.9" stroke="currentColor" stroke-width="1.2" fill="none"/></svg>',
    shield: '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M8 1.7 L13.3 3.9 V8 C13.3 11.1 11 13.2 8 14.3 C5 13.2 2.7 11.1 2.7 8 V3.9 Z" stroke="currentColor" stroke-width="1.4" fill="none" stroke-linejoin="round"/></svg>',
    monitor: '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><rect x="1.8" y="3" width="12.4" height="8.3" rx="1.2" stroke="currentColor" stroke-width="1.4" fill="none"/><path d="M6.2 13.4 H9.8" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" fill="none"/></svg>',
    save: '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M2.5 3.6 A1.1 1.1 0 0 1 3.6 2.5 H10.3 L13.5 5.7 V12.4 A1.1 1.1 0 0 1 12.4 13.5 H3.6 A1.1 1.1 0 0 1 2.5 12.4 Z" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linejoin="round"/><path d="M5.2 2.5 V6.1 H10.4 V2.5 M4.9 13.5 V9.6 H11.1 V13.5" stroke="currentColor" stroke-width="1.2" fill="none" stroke-linejoin="round"/></svg>',
    bulb: '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M8 1.8 a4.1 4.1 0 0 1 2.5 7.3 c-.5.4-.7.9-.7 1.4 H6.2 c0-.5-.2-1-.7-1.4 A4.1 4.1 0 0 1 8 1.8 Z" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linejoin="round"/><path d="M6.3 12.7 H9.7 M7 14.3 H9" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" fill="none"/></svg>',
    pointer: '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M4 1.8 V12.4 L6.9 9.7 L8.9 14.2 L10.9 13.2 L9 8.9 L12.9 8.7 Z" stroke="currentColor" stroke-width="1.2" fill="none" stroke-linejoin="round"/></svg>',
    target: '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><circle cx="8" cy="8" r="6" stroke="currentColor" stroke-width="1.3" fill="none"/><circle cx="8" cy="8" r="2.4" stroke="currentColor" stroke-width="1.3" fill="none"/><circle cx="8" cy="8" r="1" fill="currentColor"/></svg>',
    warn: '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M8 2.2 L14.6 13.4 H1.4 Z" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linejoin="round"/><path d="M8 6 V9.6" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" fill="none"/><circle cx="8" cy="11.7" r=".9" fill="currentColor"/></svg>',
    refresh: '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M13.2 8 A5.2 5.2 0 1 1 11.5 4.1" stroke="currentColor" stroke-width="1.4" fill="none" stroke-linecap="round"/><path d="M13.7 2.4 V5.5 H10.6" stroke="currentColor" stroke-width="1.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    list: '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M5.8 4.2 H13.6 M5.8 8 H13.6 M5.8 11.8 H13.6" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" fill="none"/><circle cx="3" cy="4.2" r="1" fill="currentColor"/><circle cx="3" cy="8" r="1" fill="currentColor"/><circle cx="3" cy="11.8" r="1" fill="currentColor"/></svg>',
    layers: '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M8 2.2 L14 5.6 L8 9 L2 5.6 Z" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linejoin="round"/><path d="M2.8 8.5 L8 11.5 L13.2 8.5" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    undo: '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M5.8 4.2 L2.4 7.6 L5.8 11" stroke="currentColor" stroke-width="1.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/><path d="M2.4 7.6 H9.6 a3.4 3.4 0 0 1 0 6.8 H7.6" stroke="currentColor" stroke-width="1.4" fill="none" stroke-linecap="round"/></svg>',
    block: '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><circle cx="8" cy="8" r="6" stroke="currentColor" stroke-width="1.4" fill="none"/><path d="M4.2 4.2 L11.8 11.8" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" fill="none"/></svg>',
    moon: '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M10.6 1.9 a6.3 6.3 0 1 0 3.5 11.3 A7.1 7.1 0 0 1 10.6 1.9 Z" fill="currentColor"/></svg>',
    check: '<svg viewBox="0 0 16 16" width="11" height="11" aria-hidden="true"><path d="M3.2 8.4 L6.4 11.6 L12.8 4.6" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>',
    power: '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M8 2.2 V7.6" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" fill="none"/><path d="M4.5 4.5 a4.7 4.7 0 1 0 7 0" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" fill="none"/></svg>',
    font: '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M3.2 13 L7.2 3.2 L11.2 13 M4.9 9.7 H9.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>',
    clock: '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><circle cx="8" cy="8" r="6" stroke="currentColor" stroke-width="1.4" fill="none"/><path d="M8 4.3 V8.2 L10.7 10" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>',
  });
  /* v6.4-CONTROLS-END */

  // v6.4 R2a: 旧 `ui` 转发垫片已删除 —— 面板 118 处调用点直接走 SviControls.*,
  //   控件的 DOM 构造全文件只有这一处实现 (单测断言 `ui.*` 调用点为 0, 防垫片复活)。

  // ==========================================
  // 23. 极简悬浮胶囊 UI 控制器与高级设置页 (全部区块经 SviControls 控件库构建)
  // ==========================================
  class UIController {
    constructor() {
      this.stateMachine = null;
      // ===== v5.0: 元素动作触发器状态 (仅内存, 标签页隔离) =====
      // R15 同族清理 (11-07 全类审计): 本类不再持有 sessionHidden / hoverTarget / regionArmed
      //   —— 三者的真状态与唯一消费者都在 ImageInvertEngine（hide/遮罩的 apply、恢复、悬停跟踪、
      //   拖拽消费全在引擎侧 :8639-:8712 一带）; UI 侧旧字段只写不读, 恰恰是 Alt+M /
      //   Alt+Shift+Z / 菜单「恢复本页临时屏蔽」三处 this. 死调用的成因。一律显式委托引擎。
      this.root = null;
      this.pill = null;
      this.dot = null;
      this.panel = null;
      this.statusBadge = null;
      this.invertBtn = null;
      this.autoBtn = null;
      this.imgBtn = null;
      this.bgBtn = null;
      this.pipBtn = null;
      this.presetBtns = {};
      this.modalMask = null;
      this.modalPerf = null;
      this.modalControls = null;
      this.siteEnabledCb = null;
      this.siteImgCb = null;
      this.siteVideoCb = null;
      this.siteBgrCb = null;
      this.modeSelect = null;
      this.blacklistTa = null;
      this.whitelistTa = null;
      this.ruleSummary = null;
      // v6.4 R2b: 两处「自建 DOM」区块改为控件自持 —— 面板只留句柄, 刷新即 ctl.sync()
      this.shieldCtl = null;
      this.elementRulesCtl = null;
      this.statsGrid = null;
      this.rowSyncs = [];           // 全部组件行的 sync 函数 (syncAll 统一刷新)
      // v4.0: 站点电源 / 页签 / 能力卡片
      this.bound = false;
      this.siteOff = false;
      this.activeTab = 'site';
      this.tabBtns = {};
      this.capCards = {};
      this.powerSwitch = null;
      this.powerStatus = null;
      this.offBadge = null;
      this.sitePanelEl = null;
      this.globalPanelEl = null;
    }

    bindStateMachine(sm) {
      this.stateMachine = sm;
      if (!this.bound) {
        this.bound = true;
        this.buildUI();
        this.buildSettingsModal();
        this.bindShortcuts();
        this.bindFullscreen();
      }
      this.setSiteOffState(this.siteOff);
      this.syncVisuals();
    }

    buildUI() {
      if (this.root) return; // v4.0 幂等: 停用态预构建后, 电源热启用不重建

      this.root = document.createElement('div');
      this.root.className = 'svi-capsule-root';

      // v4.0: 停用态徽标 (站点电源关闭时胶囊折叠为此, 点击即热恢复)
      this.offBadge = document.createElement('button');
      this.offBadge.className = 'svi-off-badge';
      this.offBadge.appendChild(SviControls.icon('power', '', 'svi-btn-icon'));
      this.offBadge.appendChild(SviControls.h('span', { text: '已停用 · 点击恢复' }));
      this.offBadge.title = '本站反色已停用，点击立即恢复';
      this.offBadge.addEventListener('click', (e) => {
        e.stopPropagation();
        this.setSitePower(true);
      });

      // 贴边微型触发小药丸
      // Step B (09-28-ui-overhaul R1): div → button —— 修复实测缺陷「药丸不可键盘聚焦、
      //   无原生 button 语义、无 aria」（research/03 §4：pillIsButton:false）。
      this.pill = document.createElement('button');
      this.pill.type = 'button';
      this.pill.className = 'svi-trigger-pill';
      this.pill.setAttribute('aria-label', '反色控制面板开关');
      this.dot = document.createElement('div');
      this.dot.className = 'svi-status-dot';
      this.pill.appendChild(this.dot);

      // 控制面板卡片
      this.panel = document.createElement('div');
      this.panel.className = 'svi-panel-card';

      // Header
      const header = document.createElement('div');
      header.className = 'svi-card-header';
      const title = document.createElement('span');
      title.textContent = '智能反色控制';
      this.statusBadge = document.createElement('span');
      this.statusBadge.className = 'svi-card-status-badge';
      this.statusBadge.textContent = '初始化中';
      // Step B (09-28-ui-overhaul R1): 面板卡此前**没有任何关闭控件**（research/03 §4：
      //   closeCandidates 为空，唯一路径是 click-outside）。按 design §4 契约落
      //   声明式关闭入口 data-svi-close —— 语义 = click 使最近容器移除 show 类。
      this.cardCloseBtn = document.createElement('button');
      this.cardCloseBtn.type = 'button';
      this.cardCloseBtn.className = 'svi-card-close';
      this.cardCloseBtn.setAttribute('data-svi-close', '');
      this.cardCloseBtn.title = '关闭面板';
      this.cardCloseBtn.appendChild(SviControls.icon('close', '', 'svi-close-icon'));
      this.cardCloseBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.togglePanel(false);
      });
      const headerRight = document.createElement('span');
      headerRight.className = 'svi-card-header-right';
      headerRight.append(this.statusBadge, this.cardCloseBtn);
      header.append(title, headerRight);

      // 行1: 核心按钮 (视频 / 智能 / 图片 / 背景 / 画中画 —— 5 紧凑按钮)
      const btnRow = document.createElement('div');
      btnRow.className = 'svi-btn-row svi-btn-row-4';

      this.invertBtn = document.createElement('button');
      this.invertBtn.className = 'svi-action-btn';
      this.invertBtn.textContent = '视频:关';
      this.invertBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (this.stateMachine) this.stateMachine.onUserToggleInvert();
      });

      this.autoBtn = document.createElement('button');
      this.autoBtn.className = 'svi-action-btn';
      this.autoBtn.textContent = '智能:开';
      this.autoBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (this.stateMachine) this.stateMachine.onUserToggleAuto();
      });

      this.imgBtn = document.createElement('button');
      this.imgBtn.className = 'svi-action-btn';
      this.imgBtn.textContent = '图片:开';
      this.imgBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        // v0.6.15 (D1/D8): 展示是合成读，写也必须能达成合成态 —— 否则本站覆盖否决时
        //   这个按钮「点了没用」（点前点后按钮文字纹丝不动）。写法见 setImagesEffective。
        const imgOnNow = !!state.imageInvert && getSiteProfile().imageInvert !== false;
        this.setImagesEffective(!imgOnNow);
      });

      // 背景替换按钮: 切换当前站点的覆盖开关 (站点级)
      this.bgBtn = document.createElement('button');
      this.bgBtn.className = 'svi-action-btn';
      this.bgBtn.textContent = '背景:关';
      this.bgBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.toggleSiteBgReplace();
      });

      btnRow.append(this.invertBtn, this.autoBtn, this.imgBtn, this.bgBtn);

      // 画中画按钮 (仅当浏览器支持时创建; 独立类 svi-pip-btn, 同一行内视觉一致)
      if (typeof document !== 'undefined' && document.pictureInPictureEnabled) {
        this.pipBtn = document.createElement('button');
        this.pipBtn.className = 'svi-pip-btn';
        this.pipBtn.textContent = '画中画';
        this.pipBtn.title = '处理后的画面在画中画窗口播放';
        this.pipBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          const vfx = (window.__svi && window.__svi.engines) ? window.__svi.engines.videoFx : null;
          if (vfx) vfx.openPiP();
        });
        btnRow.appendChild(this.pipBtn);
      }

      // 行2: 配色预设
      const presetRow = document.createElement('div');
      presetRow.className = 'svi-preset-row';
      Object.values(PRESETS).forEach((p) => {
        const btn = document.createElement('button');
        btn.className = 'svi-preset-btn';
        btn.textContent = p.name;
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (this.stateMachine) this.stateMachine.onUserSelectPreset(p.id);
        });
        this.presetBtns[p.id] = btn;
        presetRow.appendChild(btn);
      });

      // 行3: 打开详细参数设置页面按钮
      const modalBtn = document.createElement('button');
      modalBtn.className = 'svi-open-modal-btn';
      // v6.4 R2d: 图标 + 文字 (与其它按钮同一种构造)
      modalBtn.appendChild(SviControls.icon('gear', '', 'svi-btn-icon'));
      modalBtn.appendChild(SviControls.h('span', { text: '打开设置面板' }));
      modalBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.openSettingsModal();
      });

      // Footer: 快捷键提示
      const footer = document.createElement('div');
      footer.className = 'svi-card-footer';
      footer.innerHTML = `<span>Alt+I 视频</span><span>Alt+A 智能</span><span>Alt+点击 图片</span>`;

      this.panel.append(header, btnRow, presetRow, modalBtn, footer);
      this.root.append(this.pill, this.panel, this.offBadge);
      // 侧边按钮始终出现: 根节点可用即挂载 (document-start 时 body 可能尚未创建, 先挂 html;
      // body 就绪后移到 body 下, 保证 UI 从不缺席)
      try {
        const host = document.body || document.documentElement;
        if (host) host.appendChild(this.root);
        whenBodyReady(() => {
          try {
            if (this.root && document.body && this.root.parentNode !== document.body) document.body.appendChild(this.root);
          } catch (e) { /* ignore */ }
        });
      } catch (e) { /* ignore */ }

      this.pill.addEventListener('click', (e) => {
        e.stopPropagation();
        if (this.siteOff) { this.setSitePower(true); return; }
        this.togglePanel();
      });

      document.addEventListener('click', (e) => {
        if (!this.root.contains(e.target)) {
          this.panel.classList.remove('show');
        }
      });

      this.initDraggable();
    }

    // v0.6.15 (design.md D1/D8): 图片反色快捷开关的**作用域感知写** —— 修「点了没用」死控态。
    //   展示侧（胶囊按钮 / popup 勾选）读的是合成态（全局 && 本站未否决），写侧原来却只写全局键：
    //   本站强制关时点「开」→ 全局翻转但合成态纹丝不动（真死控）。
    //   合成态是 AND 语义（全局是主门，站点覆盖只能否决），故写侧按「最近作用域能真正送达」取舍：
    //   · 点「开」：全局关着必须先开（主门）；站点否决（强制关）清回继承。一次点击必达本页开。
    //   · 点「关」：已有站点覆盖（强制开）→ 本站强制关（外科式，不动全局，修复前会波及全站）；
    //              常规态 → 全局总开关（既有契约不变形）。
    //   读/写两侧口径一致（D8: 胶囊与 popup 同读合成态）；popup 直发期望值时幂等短路。
    setImagesEffective(desiredOn) {
      desiredOn = desiredOn !== false;
      const host = profileKey();
      const ov = state.siteOverrides[host];
      const siteForced = !!(ov && ov.imageInvert !== undefined);
      const globalOn = state.imageInvert !== false;
      const effNow = globalOn && (!siteForced || ov.imageInvert !== false);
      if (effNow === desiredOn) return; // 合成态已到位（幂等路径）
      if (desiredOn) {
        if (!globalOn) { state.imageInvert = true; savePrefs(); } // AND 主门: 全局关着必须先开
        if (siteForced && ov.imageInvert === false) {
          delete ov.imageInvert; // 站点否决 → 清回继承
          if (!Object.keys(ov).length) delete state.siteOverrides[host];
          savePrefs();
        }
      } else if (siteForced && ov.imageInvert !== false) {
        ov.imageInvert = false; // 已有站点覆盖 → 本站强制关（外科式，不动全局）
        savePrefs();
      } else if (!siteForced && globalOn) {
        state.imageInvert = false; // 常规态: 全局总开关（既有契约不变）
        savePrefs();
      }
      // （本站强制关且合成态已关 → 无事可做）
      updateImageFilterCss();
      try { window.__svi_image_engine && window.__svi_image_engine.clearCacheAndRescan(); } catch (e) { /* ignore */ }
      this.syncVisuals();
      if (this.capCards) this.refreshCapCards();
      showToast(desiredOn ? '本页图片反色已开启' : '本页图片反色已关闭');
    }

    toggleSiteBgReplace() {
      // v0.6.15: 覆盖键与 getSiteProfile / cycleTriState 同源 (profileKey) —— 裸用
      //   location.hostname 在 file: 页面上得 '' , 而读取侧永远走 profileKey() 的 'file:',
      //   覆盖会写进一个永远读不到的 '' 键 (本站背景开关在 file: 页面失效)。
      const host = profileKey();
      const profile = getSiteProfile();
      const ov = state.siteOverrides[host] || (state.siteOverrides[host] = {});
      ov.bgReplace = !profile.bgReplace;
      savePrefs();
      applyPageDarkForSite(ov.bgReplace);
      this.syncVisuals();
      showToast(ov.bgReplace ? '本站背景替换已开启' : '本站背景替换已关闭');
    }

    // ==========================================
    // 高级设置模态窗口 (全部区块经 ui 组件库构建; v3.3 信息架构重排)
    // 顺序: 外观与画面 → 图片反色 → 视频 → 站点与规则 → 颜色保护 → 当前页媒体 → 数据与备份 → 操作技巧
    // ==========================================
    buildSettingsModal() {
      this.modalMask = document.createElement('div');
      this.modalMask.className = 'svi-modal-mask';

      const win = document.createElement('div');
      win.className = 'svi-modal-window';
      this.modalWindow = win;

      // 模态弹窗 Header
      const header = document.createElement('div');
      header.className = 'svi-modal-header';
      // v6.4 R2d: 静态骨架里不再有 emoji (骨架仍是常量字符串, 无插值); 图标建好后用 DOM 挂上 ——
      //   图标必须只有一处实现 (SviControls.icon), 不能在模板串里手写 <svg>。
      header.innerHTML = `
        <div class="svi-modal-title"><span>智能反色</span></div>
        <button class="svi-modal-close" title="关闭" data-svi-close></button>
      `;
      try {
        const tSpan = header.querySelector('.svi-modal-title span');
        const tIcon = SviControls.icon('bolt', '', 'svi-title-icon');
        if (tSpan && tIcon) tSpan.insertBefore(tIcon, tSpan.firstChild);
        const cBtn = header.querySelector('.svi-modal-close');
        const cIcon = SviControls.icon('close', '', 'svi-close-icon');
        if (cBtn && cIcon) cBtn.appendChild(cIcon);
      } catch (e) { /* ignore */ }
      // v4.6 版本自检 (R-H4): 面板显著显示运行中脚本的版本号, 供用户与发布页比对排查旧版问题。
      // 不做远程版本检查 (禁止自动网络遥测), 仅本地展示。
      try {
        const titleEl = header.querySelector('.svi-modal-title');
        const verEl = document.createElement('span');
        verEl.className = 'svi-modal-ver';
        verEl.textContent = 'v' + SCRIPT_VERSION;
        verEl.title = '当前运行脚本版本 (与 GreasyFork/GitHub 发布页比对可判断是否旧版)';
        titleEl.appendChild(verEl);
      } catch (e) { /* ignore */ }
      header.querySelector('.svi-modal-close').addEventListener('click', () => {
        this.closeSettingsModal();
      });

      // v3.3: 布局形态切换 (居中窗口 / 靠左停靠 / 靠右停靠), 选择持久化
      this.layoutBtns = {};
      const layoutSwitch = document.createElement('div');
      layoutSwitch.className = 'svi-layout-switch';
      for (const [key, label] of [['center', '居中'], ['left', '靠左'], ['right', '靠右']]) {
        const b = document.createElement('button');
        b.className = 'svi-layout-btn';
        b.textContent = label;
        b.addEventListener('click', () => {
          state.settingsLayout = key;
          savePrefs();
          this.applySettingsLayout();
        });
        this.layoutBtns[key] = b;
        layoutSwitch.appendChild(b);
      }
      header.insertBefore(layoutSwitch, header.querySelector('.svi-modal-close'));

      const body = document.createElement('div');
      body.className = 'svi-modal-body';

      // v4.0 IA: 电源横幅 (热生效) + 本站/全局双页签 —— 取代 v3.3 八区块单列长滚动
      body.appendChild(this.buildPowerBanner());

      const tabsBar = document.createElement('div');
      tabsBar.className = 'svi4-tabs';
      const sitePanel = document.createElement('div');
      sitePanel.className = 'svi4-panel';
      const globalPanel = document.createElement('div');
      globalPanel.className = 'svi4-panel';
      const mkTab = (key, label) => {
        const b = document.createElement('button');
        b.className = 'svi4-tab';
        b.textContent = label;
        b.addEventListener('click', () => this.switchTab(key));
        this.tabBtns[key] = b;
        tabsBar.appendChild(b);
      };
      mkTab('site', '本站');
      mkTab('global', '全局');

      // 本站页签: 能力卡片(三态热生效) + 本站特效 + 元素级规则 + 学习规则 + 当前页媒体
      sitePanel.appendChild(this.buildSiteSection());
      sitePanel.appendChild(this.buildMediaSection());

      // 全局页签: 外观 / 图片 / 区域反色 / 视频 / 元素动作 / 可读性 / 动态主题 / 站点名单 / 定时 / 颜色保护 / 数据与备份 / 技巧
      // 0.7.1 内嵌面板也同步支持「基础 / 全部」分层切换与实时搜索（默认全部可见，兼容旧操作习惯与探针）
      const panelToolbar = document.createElement('div');
      panelToolbar.className = 'svi4-toolbar';
      const tierGroup = document.createElement('div');
      tierGroup.className = 'svi4-tier-group';
      const tierBasic = document.createElement('button');
      tierBasic.type = 'button';
      tierBasic.className = 'svi4-tier-btn';
      tierBasic.textContent = '基础';
      const tierAll = document.createElement('button');
      tierAll.type = 'button';
      tierAll.className = 'svi4-tier-btn active';
      tierAll.textContent = '全部';
      tierGroup.append(tierBasic, tierAll);

      const panelSearch = document.createElement('input');
      panelSearch.type = 'search';
      panelSearch.className = 'svi4-search';
      panelSearch.placeholder = '搜索设置区块或关键词';
      panelSearch.setAttribute('aria-label', '搜索设置');
      panelToolbar.append(tierGroup, panelSearch);
      globalPanel.appendChild(panelToolbar);

      const globalSections = [
        [this.buildAppearanceSection(), 'basic'],
        [this.buildImageSection(), 'basic'],
        [this.buildRegionSection(), 'advanced'], // v6.6: 区域反色 (自动部分反色内核 v6-1/2/3)
        [this.buildVideoSection(), 'basic'],
        [this.buildActionsSection(), 'advanced'], // v5.0: 元素动作
        [this.buildReadabilitySection(), 'advanced'],
        [this.buildDynamicThemeSection(), 'basic'],
        [this.buildSiteListsSection(), 'basic'],
        [this.buildSchedulerSection(), 'advanced'],
        [this.buildShieldSection(), 'advanced'],
        [this.buildDataSection(), 'advanced'],
        [this.buildTipsBlock(), 'basic'],
      ];
      for (const [secEl, tier] of globalSections) {
        if (secEl && secEl.dataset) secEl.dataset.sviPanelTier = tier;
        globalPanel.appendChild(secEl);
      }

      let panelTier = 'all';
      const applyPanelFilter = () => {
        const q = String(panelSearch.value || '').trim().toLowerCase();
        tierBasic.classList.toggle('active', panelTier === 'basic');
        tierAll.classList.toggle('active', panelTier === 'all');
        for (const [secEl, tier] of globalSections) {
          if (!secEl) continue;
          const tierOk = !!q || panelTier === 'all' || tier === 'basic';
          const textOk = !q || String(secEl.textContent || '').toLowerCase().indexOf(q) !== -1;
          secEl.style.display = (tierOk && textOk) ? '' : 'none';
        }
      };
      tierBasic.addEventListener('click', () => { panelTier = 'basic'; applyPanelFilter(); });
      tierAll.addEventListener('click', () => { panelTier = 'all'; applyPanelFilter(); });
      panelSearch.addEventListener('input', applyPanelFilter);

      body.append(tabsBar, sitePanel, globalPanel);
      this.sitePanelEl = sitePanel;
      this.globalPanelEl = globalPanel;
      this.switchTab(this.activeTab);

      // 模态弹窗 Footer
      const footer = document.createElement('div');
      footer.className = 'svi-modal-footer';

      this.modalPerf = document.createElement('div');
      this.modalPerf.className = 'svi-modal-perf';
      this.modalPerf.appendChild(SviControls.icon('bolt', '', 'svi-btn-icon'));
      this.modalPerf.appendChild(SviControls.h('span', { text: '探测单次耗时: ~0.003ms' }));

      const actions = document.createElement('div');
      actions.className = 'svi-footer-actions';

      const resetBtn = document.createElement('button');
      resetBtn.className = 'svi-btn-reset';
      resetBtn.textContent = '恢复默认值';
      resetBtn.addEventListener('click', () => {
        if (confirm('确认将所有参数恢复为出厂默认值吗？')) {
          this.stateMachine.resetDefaults();
        }
      });

      const doneBtn = document.createElement('button');
      doneBtn.className = 'svi-btn-done';
      doneBtn.textContent = '完成并关闭';
      doneBtn.addEventListener('click', () => {
        this.closeSettingsModal();
      });

      actions.append(resetBtn, doneBtn);
      footer.append(this.modalPerf, actions);

      win.append(header, body, footer);
      this.modalMask.appendChild(win);
      document.body.appendChild(this.modalMask);

      // 点击遮罩外部关闭 (仅居中形态; 停靠形态遮罩透明, 由下方 document 监听处理)
      this.modalMask.addEventListener('click', (e) => {
        if (e.target === this.modalMask) {
          this.closeSettingsModal();
        }
      });

      // v3.3 停靠形态: 点击面板外部即关闭 (遮罩不拦截页面交互)
      document.addEventListener('click', (e) => {
        if (!this.modalMask.classList.contains('show')) return;
        if (!this.modalMask.classList.contains('docked')) return;
        if (this.modalWindow.contains(e.target)) return;
        if (this.root && this.root.contains(e.target)) return;
        this.closeSettingsModal();
      }, true);

      // Esc 关闭 (v5.0: 先取消区域遮罩武装态, 再关弹窗)
      // Step B (09-28-ui-overhaul R15): 旧代码 `this.cancelRegionMask()` 是**死调用** ——
      //   该方法只存在于 ImageInvertEngine（:8703 一带）, 本类从来没有; 每次 Esc 都在这里
      //   抛 TypeError, 后面的关模态永远走不到（实测: Esc 关不掉模态的根因, research/03）。
      //   修法 = 显式委托既有别名 `window.__svi_image_engine`（与 :13852 一带的惯例一致）,
      //   且**每一级独立 try/catch** —— 一处异常不得废掉整条关闭路径。
      document.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape') return;
        // v5.5 逃生: 只在"确实有东西被遮住"时接管 Esc —— 否则会抢掉关闭弹窗/取消区域遮罩
        try {
          if (pendingMask.count > 0) { pendingMask.escape(); return; }
        } catch (err) { /* 逃生失败也要继续走后面的关闭路径 */ }
        try {
          if (window.__svi_image_engine && typeof window.__svi_image_engine.cancelRegionMask === 'function'
              && window.__svi_image_engine.cancelRegionMask()) return;
        } catch (err) { /* ignore —— 继续后面的关闭路径 */ }
        try {
          if (this.modalMask.classList.contains('show')) {
            this.closeSettingsModal();
            return;
          }
        } catch (err) { /* ignore */ }
        // Step B (R1): 胶囊面板纳入 Esc 关闭（最末级 —— 模态在场时优先关模态）
        try {
          if (this.panel.classList.contains('show')) this.togglePanel(false);
        } catch (err) { /* ignore */ }
      });

      // 存储同步方法 (区块行 sync 聚合 → 一次全量刷新)
      this.modalControls = {
        syncAll: () => {
          for (const s of this.rowSyncs) {
            try { s(); } catch (e) { /* ignore */ }
          }
        },
      };

      // v3.3: 停靠宽度拖拽把手 (320 ~ 600px, 松手记忆)
      this.dragHandle = document.createElement('div');
      this.dragHandle.className = 'svi-drag-handle';
      win.appendChild(this.dragHandle);
      this.dragHandle.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        const layout = state.settingsLayout === 'left' ? 'left' : 'right';
        const startX = e.clientX;
        const startW = this.modalWindow.getBoundingClientRect().width;
        const onMove = (ev) => {
          const delta = layout === 'left' ? (ev.clientX - startX) : (startX - ev.clientX);
          const w = Math.max(320, Math.min(600, Math.round(startW + delta)));
          state.settingsWidth = w;
          this.modalWindow.style.setProperty('--svi-settings-w', w + 'px');
        };
        const onUp = () => {
          document.removeEventListener('pointermove', onMove);
          document.removeEventListener('pointerup', onUp);
          savePrefs();
          showToast('面板宽度已记忆');
        };
        document.addEventListener('pointermove', onMove);
        document.addEventListener('pointerup', onUp);
      });

      this.applySettingsLayout();
    }

    // v3.3: 应用设置页布局形态 (居中 / 靠左停靠 / 靠右停靠)
    applySettingsLayout() {
      if (!this.modalMask || !this.modalWindow) return;
      const layout = ['left', 'right'].indexOf(state.settingsLayout) !== -1 ? state.settingsLayout : 'center';
      this.modalWindow.classList.toggle('layout-left', layout === 'left');
      this.modalWindow.classList.toggle('layout-right', layout === 'right');
      this.modalMask.classList.toggle('docked', layout !== 'center');
      this.modalWindow.style.setProperty('--svi-settings-w', (state.settingsWidth || 420) + 'px');
      if (this.dragHandle) {
        this.dragHandle.className = 'svi-drag-handle ' + (layout === 'left' ? 'right-edge' : 'left-edge');
        this.dragHandle.style.display = layout === 'center' ? 'none' : '';
      }
      for (const key of Object.keys(this.layoutBtns || {})) {
        this.layoutBtns[key].classList.toggle('active', key === layout);
      }
    }

    // ==========================================
    // v3.3 模态区块: 外观与画面 (预设 + 悬停还原 + 画面滤镜 + 过渡)
    // ==========================================
    buildAppearanceSection() {
      const sec = SviControls.section('外观与画面', '整体反色风格与观感微调', 'svi-sec-appearance', 'palette');

      const presetChipRow = SviControls.chipRow(
        Object.values(PRESETS).map((p) => ({
          id: p.id,
          label: p.name,
          // v6.4 R2c 判定: 这两个色值是**数据**不是主题 —— 它们是"反色预设会把页面压成什么底色"的示意,
          //   与 IMG_COLOR_PRESETS 同类（描述被处理的画面, 不描述面板自身观感）。刻意不换成 token:
          //   换成 token 会让色卡与实际效果不符（amoled 就是纯黑）。见 test.js 的 R2c 白名单。
          color: p.id === 'amoled' ? '#000000' : '#1e293b',
          dark: true,
        })),
        (id) => state.presetId === id,
        (id) => this.stateMachine.onUserSelectPreset(id)
      );
      sec.add(presetChipRow);
      this.rowSyncs.push(() => presetChipRow.sync());

      // v0.6.15 (design.md D4): 这一行与 v5.0 的「悬停复原 (peek)」行是**同一个偏好键**（单一真源
      //   是既有 hoverRestore，刻意不新增开关）—— 两行互指，避免同键双行被误判成手误。
      const hoverRow = SviControls.toggleRow('悬停显示原图', '默认关闭。开启后悬停已反色图片时临时显示原图，移出后恢复反色视图（与动作区的「悬停复原 (peek)」是同一个开关）',
        () => state.hoverRestore === true,
        (v) => {
          state.hoverRestore = v === true;
          savePrefs();
          updateImageFilterCss();
        });
      sec.add(hoverRow);
      this.rowSyncs.push(() => hoverRow.sync());

      // 画面滤镜微调 (原折叠抽屉并入, 反色预设选「自定义」时逐项生效)
      const bRow = SviControls.sliderRow('画面亮度', '反色后的暗化微调', () => state.brightness, (n) => {
        state.brightness = n;
        this.stateMachine.onCustomParamChange();
      }, 0.50, 1.50, 0.01, '');
      const cRow = SviControls.sliderRow('画面对比度', '文字线条锐利度', () => state.contrast, (n) => {
        state.contrast = n;
        this.stateMachine.onCustomParamChange();
      }, 0.50, 1.50, 0.01, '');
      const sRow = SviControls.sliderRow('色彩饱和度', '消除或保留颜色', () => state.saturate, (n) => {
        state.saturate = n;
        this.stateMachine.onCustomParamChange();
      }, 0.00, 2.00, 0.01, '');
      const hRow = SviControls.sliderRow('色相旋转', '校正颜色谱系', () => state.hueRotate, (n) => {
        state.hueRotate = n;
        this.stateMachine.onCustomParamChange();
      }, 0, 360, 1, '°');
      const transRow = SviControls.sliderRow('过渡动画时长', '设为 0 毫秒即直接切换无渐变', () => state.transitionMs, (n) => {
        state.transitionMs = n;
        this.stateMachine.onUpdateTransition(n);
      }, 0, 1000, 10, '毫秒');
      [bRow, cRow, sRow, hRow, transRow].forEach((r) => {
        sec.add(r);
        this.rowSyncs.push(() => r.sync());
      });
      return sec.el;
    }

    // ==========================================
    // v3.3 模态区块: 图片反色 (策略 + 浅色检测 + 色图 + 特效参数)
    // ==========================================
    buildImageSection() {
      const sec = SviControls.section('图片反色', '决定哪些图片反色以及反色方式', 'svi-sec-image', 'image');

      // 智能图片策略 (v3.3 选项净化: 短名 + 动态说明)
      const policyRow = SviControls.selectRow('智能图片策略', '手动 Alt+点击 与学习规则始终优先',
        [
          { v: 'balanced', label: '平衡', describe: '默认。正文与大图反色，封面网格与页面骨架跳过。' },
          { v: 'conservative', label: '保守', describe: '仅正文上下文与不小于 200 像素的大图参与。' },
          { v: 'aggressive', label: '激进', describe: '仅按尺寸判断，最接近早期版本的行为。' },
        ],
        () => state.imagePolicy || 'balanced',
        (v) => {
          state.imagePolicy = v;
          savePrefs();
          window.__svi_image_engine?.clearCacheAndRescan();
        });
      sec.add(policyRow);
      this.rowSyncs.push(() => policyRow.sync());

      const generalLightRow = SviControls.toggleRow('全浅色通用自适应检测', '任何高明度浅底图表均自动识别反色',
        () => state.imgGeneralLight !== false,
        (v) => {
          state.imgGeneralLight = v;
          savePrefs();
          window.__svi_image_engine?.clearCacheAndRescan();
        });
      sec.add(generalLightRow);
      this.rowSyncs.push(() => generalLightRow.sync());

      // v4.6: 暗色遮罩上下文感知 (任务 v4.6-4)。变更即全量重扫 (对齐元素规则编辑契约:
      // savePrefs → clearCacheAndRescan + 背景图 sweep), 关闭即完全回到旧行为 (回滚点 R2)
      const maskAwareRow = SviControls.toggleRow('暗色遮罩感知', '祖先有暗色蒙层且合成后已足够暗时不再反色图片，避免破坏原有合成观感；关闭立即回到旧行为并重扫',
        () => state.maskAware !== false,
        (v) => {
          state.maskAware = v;
          savePrefs();
          window.__svi_image_engine?.clearCacheAndRescan();
          try {
            const bgEng = window.__svi && window.__svi.engines ? window.__svi.engines.bgImage : null;
            if (bgEng && typeof bgEng.sweep === 'function') bgEng.sweep();
          } catch (e) { /* ignore */ }
        });
      sec.add(maskAwareRow);
      this.rowSyncs.push(() => maskAwareRow.sync());

      sec.add(SviControls.infoLine('预设浅色色卡，点击启用或禁用对应浅色系：'));
      const colorChipRow = SviControls.chipRow(
        IMG_COLOR_PRESETS.map((cp) => ({ id: cp.id, label: cp.name, color: cp.color })),
        (id) => !!(state.imgPresets && state.imgPresets[id]),
        (id) => {
          if (!state.imgPresets) state.imgPresets = {};
          state.imgPresets[id] = !state.imgPresets[id];
          savePrefs();
          window.__svi_image_engine?.clearCacheAndRescan();
        }
      );
      sec.add(colorChipRow);
      this.rowSyncs.push(() => colorChipRow.sync());

      const customPicker = SviControls.pickerRow('目标色图拾色器', '点击色块唤出调色盘',
        () => state.imgCustomColor || '#ffffff',
        (hex) => {
          state.imgCustomColor = hex;
          savePrefs();
          window.__svi_image_engine?.clearCacheAndRescan();
        });
      sec.add(customPicker);
      this.rowSyncs.push(() => customPicker.sync());

      // 浅色检测阈值精调 (原折叠抽屉并入)
      const imgTolRow = SviControls.sliderRow('目标色容差', '色图匹配置信范围', () => state.imgTolerance, (n) => {
        state.imgTolerance = n;
        savePrefs();
        window.__svi_image_engine?.clearCacheAndRescan();
      }, 10, 80, 1, '');
      const imgLumRow = SviControls.sliderRow('浅色明度线', '判定浅色背景的明度底线', () => state.imgLumCutoff, (n) => {
        state.imgLumCutoff = n;
        savePrefs();
        window.__svi_image_engine?.clearCacheAndRescan();
      }, 150, 240, 1, '');
      const imgAreaRow = SviControls.sliderRow('浅色面积占比', '触发反色的浅底面积比例', () => state.imgAreaThreshold, (n) => {
        state.imgAreaThreshold = n;
        savePrefs();
        window.__svi_image_engine?.clearCacheAndRescan();
      }, 25, 90, 1, '%');
      const minSizeRow = SviControls.sliderRow('正文图最小尺寸', '小于此长宽的图标不反色', () => state.minImgSize, (n) => {
        state.minImgSize = n;
        savePrefs();
        window.__svi_image_engine?.clearCacheAndRescan();
      }, 32, 300, 4, '像素');
      [imgTolRow, imgLumRow, imgAreaRow, minSizeRow].forEach((r) => {
        sec.add(r);
        this.rowSyncs.push(() => r.sync());
      });

      // 图片特效模式与参数 (v3.3 选项净化: 短名 + 动态说明)
      const imgFxModeRow = SviControls.selectRow('图片特效模式', '部分反色与特效的呈现方式',
        IMG_FX_MODES,
        () => state.imgFxMode,
        (v) => {
          state.imgFxMode = v;
          savePrefs();
          window.__svi_image_engine?.clearCacheAndRescan();
        });
      sec.add(imgFxModeRow);
      this.rowSyncs.push(() => imgFxModeRow.sync());

      const lumRow = SviControls.sliderRow('亮度反色 · 明度线', '仅反色高于该明度的像素', () => state.imgFxParams.lumCutoff, (n) => {
        state.imgFxParams.lumCutoff = n;
        savePrefs();
        window.__svi_image_engine?.clearCacheAndRescan();
      }, 100, 255, 1, '');
      sec.add(lumRow);
      this.rowSyncs.push(() => lumRow.sync());

      const satRow = SviControls.sliderRow('亮度反色 · 饱和上限', '低于该饱和度的像素才参与', () => state.imgFxParams.satCutoff, (n) => {
        state.imgFxParams.satCutoff = n;
        savePrefs();
        window.__svi_image_engine?.clearCacheAndRescan();
      }, 0, 1, 0.01, '');
      sec.add(satRow);
      this.rowSyncs.push(() => satRow.sync());

      const keyPicker = SviControls.pickerRow('键色反色 · 目标色', '仅反色接近该颜色的像素',
        () => state.imgFxParams.keyColor || '#ffffff',
        (hex) => {
          state.imgFxParams.keyColor = hex;
          savePrefs();
          window.__svi_image_engine?.clearCacheAndRescan();
        });
      sec.add(keyPicker);
      this.rowSyncs.push(() => keyPicker.sync());

      const tolRow = SviControls.sliderRow('键色反色 · 容差', '与键色的颜色距离容差', () => state.imgFxParams.keyTol, (n) => {
        state.imgFxParams.keyTol = n;
        savePrefs();
        window.__svi_image_engine?.clearCacheAndRescan();
      }, 10, 160, 1, '');
      sec.add(tolRow);
      this.rowSyncs.push(() => tolRow.sync());

      sec.add(SviControls.infoLine('特效以替换图方式呈现：悬停查看原图，Alt+点击临时还原，Alt+Shift+拖拽框选区域。'));

      // ===== v5.4 动图全帧谱 (GIF / 动画 WebP / APNG / AVIF) =====
      const animSupported = (typeof ImageDecoder === 'function');
      if (!animSupported) {
        sec.add(SviControls.infoLine('本浏览环境不支持 ImageDecoder，动图将按静态图判定（取当前显示的那一帧）。'));
      }
      const animRow = SviControls.toggleRow('动图全帧谱分析',
        '对 GIF / 动画 WebP / APNG 解出全部（抽样）帧算亮度谱，再判断整段动画该不该反色。'
        + '此前动图只按一帧判死，换景后会一直错。'
        + (animSupported ? '' : '（当前环境不支持，此项无效）'),
        () => state.animatedDetect !== false,
        (on) => { state.animatedDetect = !!on; savePrefs(); showToast(on ? '动图谱分析已开启' : '动图谱分析已关闭'); });
      sec.add(animRow);
      this.rowSyncs.push(() => animRow.sync());

      const mixedRow = SviControls.selectRow('混合型动图',
        '整段动画里深浅场景都有的情况。注意：CSS 滤镜无法按时序切换，所以默认保持原样；「按多数帧」只是一种近似，不是逐帧反色',
        [
          { v: 'keep', label: '保持原样', describe: '推荐：不做半吊子的近似。' },
          { v: 'majority', label: '按多数帧近似', describe: '白帧占多数才反色 —— 整段会一起反，不会跟着动图切。' },
        ],
        () => state.animMixedPolicy,
        (v) => { state.animMixedPolicy = v; savePrefs(); });
      sec.add(mixedRow);
      this.rowSyncs.push(() => mixedRow.sync());

      const animRatioRow = SviControls.sliderRow('全浅判定门', '白帧占比达到此值才算"整段都是浅色动画"',
        () => state.animAllLightRatio, (v) => { state.animAllLightRatio = v; savePrefs(); },
        0.6, 1, 0.05, '');
      sec.add(animRatioRow);
      this.rowSyncs.push(() => animRatioRow.sync());

      const animCapRow = SviControls.sliderRow('谱分析帧上限', '最多解多少帧（超出按等间隔抽帧，不是只解开头几帧）',
        () => state.frameSampleCap, (v) => { state.frameSampleCap = Math.round(v); savePrefs(); },
        4, 200, 4, '帧');
      sec.add(animCapRow);
      this.rowSyncs.push(() => animCapRow.sync());

      return sec.el;
    }

    // ==========================================
    // v6.6 模态区块: 区域反色 (自动部分反色 —— 内核 v6-1 / 渲染层 v6-2 / 纠正与自校准 v6-3)
    //
    // 为什么在这里补: v6 的三片把内核、渲染层与数据回路都做完了, 但**整套开关从未落到面板上**
    //   (静态核查实证: 12 个 `region*` 键在整个面板构建区间里零引用) —— 用户此前根本打不开
    //   这个功能, 只能靠控制台改偏好。本区块补齐 v6-3 PRD 明确要求的面板项:
    //   模式开关 / 自校准开关 / 清空纠正数据入口 / 只读诊断 / 一键回滚。
    //
    // 与设计的一致: v6-1/2/3 的开关语义、键名、默认值**一律不动**, 本区块只做呈现与入口;
    //   「区域纠正」不是绘制工具 (v6-3 D1 已裁决), 故入口是按钮而非任何手势。
    // ==========================================
    buildRegionSection() {
      const sec = SviControls.section('区域反色（部分反色）', '按连通区域自动判定哪块该反色；默认全关，关闭时与 v5.0.0 行为完全一致', 'svi-sec-region');

      sec.add(SviControls.infoLine('一张图里既有该反色的浅底、又有不该动的彩色内容时，整图反色两边都错。本区块是「按区域自动判定」的全部开关。'));

      // —— 内核 (v6-1): 开与不开是两条管线 ——
      const segmentRow = SviControls.toggleRow('区域分割（内核）', '按连通区域自动判定，而不是整图一刀切；关闭时零分割调用、零属性写入',
        () => state.regionSegment === true,
        (v) => {
          state.regionSegment = v;
          savePrefs();
          if (window.__svi_image_engine) window.__svi_image_engine.clearCacheAndRescan();
        });
      sec.add(segmentRow);
      this.rowSyncs.push(() => segmentRow.sync());

      const gridRow = SviControls.sliderRow('分割网格', '降采样网格 N×N：越大越细，耗时越高', () => state.regionGridN,
        (n) => {
          state.regionGridN = Math.round(n);
          savePrefs();
          if (window.__svi_image_engine) window.__svi_image_engine.clearCacheAndRescan();
        }, 8, 32, 1, '格');
      sec.add(gridRow);
      this.rowSyncs.push(() => gridRow.sync());

      // 面积门以「百分比」呈现, 但**存储语义不变**(仍是占全图比例的小数, 键名与量纲不动)
      const minAreaRow = SviControls.sliderRow('最小连通域面积', '小于该占比的碎块不单独处理（保守大块策略）',
        () => Math.round(Number(state.regionMinAreaRatio) * 1000) / 10,
        (pct) => {
          state.regionMinAreaRatio = Math.round(Number(pct) * 10) / 1000;
          savePrefs();
          if (window.__svi_image_engine) window.__svi_image_engine.clearCacheAndRescan();
        }, 0.5, 20, 0.5, '%');
      sec.add(minAreaRow);
      this.rowSyncs.push(() => minAreaRow.sync());

      const kRowsRow = SviControls.sliderRow('矢量矩形上限', '矢量快路径的矩形数上限；0 表示只保留退化的零矩形表达',
        () => state.regionKRects,
        (n) => {
          state.regionKRects = Math.round(n);
          savePrefs();
          if (window.__svi_image_engine) window.__svi_image_engine.clearCacheAndRescan();
        }, 0, 8, 1, '个');
      sec.add(kRowsRow);
      this.rowSyncs.push(() => kRowsRow.sync());

      // —— 渲染层 (v6-2): 只在内核开着时才有意义 ——
      const renderRow = SviControls.toggleRow('部分反色渲染层', '用覆盖层呈现「部分反色」；关闭时零覆盖层、零新增节点',
        () => state.regionRender === true,
        (v) => {
          state.regionRender = v;
          savePrefs();
          if (state.regionRender !== true) {
            try { RegionRenderEngine.unmountAll('switch-off'); } catch (e) { /* ignore */ }
          }
          if (window.__svi_image_engine) window.__svi_image_engine.clearCacheAndRescan();
        });
      sec.add(renderRow);
      this.rowSyncs.push(() => renderRow.sync());

      const staticOnlyRow = SviControls.toggleRow('仅静态图', '视频 / GIF 不挂覆盖层，规避场景渐变时的掩码滞后',
        () => state.regionStaticOnly === true,
        (v) => {
          state.regionStaticOnly = v;
          savePrefs();
          if (window.__svi_image_engine) window.__svi_image_engine.clearCacheAndRescan();
        });
      sec.add(staticOnlyRow);
      this.rowSyncs.push(() => staticOnlyRow.sync());

      const heartbeatRow = SviControls.sliderRow('掩码心跳', '视频 / GIF 的掩码重算间隔', () => state.regionHeartbeatMs,
        (n) => { state.regionHeartbeatMs = Math.round(n); savePrefs(); }, 200, 5000, 100, 'ms');
      sec.add(heartbeatRow);
      this.rowSyncs.push(() => heartbeatRow.sync());

      const overlayMaxRow = SviControls.sliderRow('覆盖层上限', '同时存在的覆盖层数量上限', () => state.regionOverlayMax,
        (n) => { state.regionOverlayMax = Math.round(n); savePrefs(); }, 1, 50, 1, '个');
      sec.add(overlayMaxRow);
      this.rowSyncs.push(() => overlayMaxRow.sync());

      // —— 纠正与自校准 (v6-3): 数据回路, 不是绘制入口 ——
      const correctRow = SviControls.toggleRow('区域纠正模式', '在已挂上区域层的图上点一下，翻转那一块的判定（Esc 退出）',
        () => state.regionCorrect === true,
        (v) => {
          state.regionCorrect = v;
          savePrefs();
          if (state.regionCorrect !== true) {
            try { RegionCorrection.exit(); } catch (e) { /* ignore */ }
          }
        });
      sec.add(correctRow);
      this.rowSyncs.push(() => correctRow.sync());

      const enterRow = SviControls.navButton('进入区域纠正模式', '自动挑选当前页最大的一张「已挂上区域层」的图进入纠正', () => {
        const r = this.regionCorrectionEntry();
        if (r.ok) showToast('已进入区域纠正模式：点一下切换该区域判定，Esc 退出');
        else if (r.reason === 'switch-off') showToast('先打开「区域纠正模式」开关');
        else if (r.reason === 'no-layer') showToast('当前页还没有挂上区域层的图（先开内核与渲染层）');
        else showToast('进入区域纠正模式失败，请重试');
      });
      sec.add(enterRow);

      const calibrateRow = SviControls.toggleRow('用纠正数据自校准', '累积到足够的纠正样本后，只自动微调「最小连通域面积」这一个参数',
        () => state.regionCalibrate === true,
        (v) => { state.regionCalibrate = v; savePrefs(); });
      sec.add(calibrateRow);
      this.rowSyncs.push(() => calibrateRow.sync());

      const samplesRow = SviControls.sliderRow('累积门（样本数）', '纠正样本达到该数量才评估一次校准', () => state.regionCalibrateMinSamples,
        (n) => { state.regionCalibrateMinSamples = Math.round(n); savePrefs(); }, 1, 50, 1, '个');
      sec.add(samplesRow);
      this.rowSyncs.push(() => samplesRow.sync());

      const stepRow = SviControls.sliderRow('单次调整幅度上限', '每次校准允许的最大步长（面积门占比）',
        () => Math.round(Number(state.regionCalibrateStep) * 1000) / 10,
        (pct) => { state.regionCalibrateStep = Math.round(Number(pct) * 10) / 1000; savePrefs(); }, 0.1, 5, 0.1, '%');
      sec.add(stepRow);
      this.rowSyncs.push(() => stepRow.sync());

      // 只读诊断 (v6-3 PRD: 累积样本数 / 最近一次校准时间与参数变化;
      //          v6-1 PRD/README: 分割次数 / 平均耗时 / 降级次数分原因 / 缓存命中率;
      //          v6-2: 覆盖层占用)
      const diagEl = SviControls.h('div', { class: 'svi-modal-row' },
        SviControls.h('div', { class: 'svi-hint-line' }),
        SviControls.h('div', { class: 'svi-hint-line' }));
      sec.add(diagEl);
      const syncDiag = () => {
        const lines = ['', ''];
        try {
          const d = RegionCorrection.diagnostics();
          const last = d.calibration && d.calibration.last;
          const parts = ['累积纠正样本：' + d.samples + ' 条'];
          if (d.active) parts.push('纠正模式：进行中（Esc 退出）');
          if (last) {
            const when = new Date(last.at).toLocaleString();
            parts.push('最近一次参数变化：' + when + ' · ' +
              (last.direction === 'rollback' ? '回滚' : '校准') + ' · ' +
              Number(last.from).toFixed(4) + ' → ' + Number(last.to).toFixed(4) +
              '（' + (last.samples || 0) + ' 个样本）');
          } else {
            parts.push('最近一次参数变化：无');
          }
          lines[0] = parts.join('　·　');
        } catch (e) {
          lines[0] = '纠正诊断读取失败';
        }
        try {
          const md = regionDiagnostics();
          const degradeParts = Object.keys(md.degrade)
            .filter((k) => md.degrade[k] > 0)
            .map((k) => k + '×' + md.degrade[k]);
          const rd = RegionRenderEngine.diagnostics();
          lines[1] = [
            '分割：' + md.segmented + ' 次 / 平均 ' + md.avgMs.toFixed(2) + 'ms',
            '缓存命中率：' + (md.cacheHitRate * 100).toFixed(0) + '%（' + md.hits + '/' + (md.hits + md.misses) + '，表内 ' + md.cacheSize + '）',
            '降级：' + (degradeParts.length ? degradeParts.join(' ') : '无'),
            '覆盖层：' + rd.overlays + '/' + rd.max + (rd.suspended ? '（挂起 ' + rd.suspended + '）' : ''),
          ].join('　·　');
        } catch (e) {
          lines[1] = '分割诊断读取失败';
        }
        const nodes = diagEl.children;
        for (let i = 0; i < nodes.length && i < lines.length; i++) {
          if (nodes[i]) nodes[i].textContent = lines[i];
        }
      };
      syncDiag();
      this.rowSyncs.push(syncDiag);

      const clearRow = SviControls.resetButton('清空纠正数据', '清空已累积的纠正样本（当前渲染结果不受影响）', () => {
        try { RegionCorrection.clearSamples(); } catch (e) { /* ignore */ }
        syncDiag();
        showToast('已清空区域纠正数据');
      });
      sec.add(clearRow);

      const rollbackRow = SviControls.resetButton('回滚面积门到默认值', '把「最小连通域面积」还原为默认值（单次校准的逆操作）', () => {
        try { regionCalibrateRollback(); } catch (e) { /* ignore */ }
        syncDiag();
        if (window.__svi_image_engine) window.__svi_image_engine.clearCacheAndRescan();
        try { if (this.modalControls && this.modalControls.syncAll) this.modalControls.syncAll(); } catch (e) { /* ignore */ }
        showToast('已回滚面积门到默认值');
      });
      sec.add(rollbackRow);

      return sec.el;
    }

    // v6.6: 区域纠正模式的可用入口 —— 自动挑一张「已挂上区域层且可见」的图进入纠正。
    //   为什么自动挑: v6-3 D1 已裁决部分反色是**全自动**、不存在用户手动划选入口; 纠正模式
    //   本身也不是绘制工具, 它只是「点一下翻转该连通域判定」的数据采集通道, 因此不需要
    //   先让用户指认是哪张图 —— 让用户从一堆图里挑反而更绕。
    regionCorrectionEntry() {
      try {
        if (!RegionCorrection.enabled()) return { ok: false, reason: 'switch-off' };
        let best = null;
        let bestArea = 0;
        RegionRenderEngine.mounts.forEach((rec, el) => {
          try {
            if (!rec || !rec.built) return;
            if (!el || !el.isConnected) return;
            const r = el.getBoundingClientRect();
            const area = r.width * r.height;
            if (area > bestArea) { bestArea = area; best = el; }
          } catch (e) { /* ignore */ }
        });
        if (!best) return { ok: false, reason: 'no-layer' };
        return { ok: RegionCorrection.enter(best) !== false, reason: 'ok' };
      } catch (e) {
        return { ok: false, reason: 'error' };
      }
    }

    // ==========================================
    // v3.3 模态区块: 视频 (特效引擎 + 智能算法 + 画面调节 + 时间线记忆)
    // ==========================================
    buildVideoSection() {
      const sec = SviControls.section('视频', '视频反色引擎与画面调节', 'svi-sec-video', 'video');

      // 视频特效引擎 (显卡加速不可用时隐藏选项, 自动走标准滤镜路径)
      const vfx = (window.__svi && window.__svi.engines) ? window.__svi.engines.videoFx : null;
      const gpuOk = !vfx || vfx.available;
      if (gpuOk) {
        const vfxModeRow = SviControls.selectRow('视频特效引擎', '决定视频反色的呈现路径',
          [
            { v: 'off', label: '关闭', describe: '走标准滤镜路径，兼容性最好。' },
            { v: 'full', label: '完整反色', describe: '显卡加速逐帧呈现完整反色。' },
            { v: 'luma', label: '亮度反色', describe: '显卡加速逐帧仅反色浅色像素。' },
            { v: 'key', label: '键色反色', describe: '显卡加速逐帧反色接近键色的像素。' },
          ],
          () => state.videoFxMode,
          (v) => {
            state.videoFxMode = v;
            savePrefs();
            try {
              const hil = window.__svi && window.__svi.engines ? window.__svi.engines.hil : null;
              if (hil) hil.probe && hil.probe.applyFilterToCurrent();
            } catch (e) { /* ignore */ }
          });
        sec.add(vfxModeRow);
        this.rowSyncs.push(() => vfxModeRow.sync());
      } else {
        sec.add(SviControls.infoLine('当前环境不支持显卡加速，视频特效引擎已停用，将走标准滤镜路径。'));
      }

      // 视频智能算法与防抖 (原折叠抽屉并入)
      const intervalRow = SviControls.sliderRow('检测采样周期', '后台探测频次，支持逐帧检测时自动逐帧', () => state.sampleIntervalMs, (n) => {
        state.sampleIntervalMs = n;
        this.stateMachine.onUpdateInterval(n);
      }, 50, 2000, 25, '毫秒');
      const whiteRow = SviControls.sliderRow('白底面积占比', '触发视频反色的面积阈值', () => state.whiteThreshold, (n) => {
        state.whiteThreshold = n;
        savePrefs();
      }, 30, 95, 1, '%');
      const lumRow = SviControls.sliderRow('明度判定线', '判定为白底的亮度下限', () => state.lumThreshold, (n) => {
        state.lumThreshold = n;
        savePrefs();
      }, 160, 250, 1, '');
      const hystRow = SviControls.sliderRow('退出防抖延迟', '离开白底画面时的缓冲确认时长', () => state.exitHysteresisMs, (n) => {
        state.exitHysteresisMs = n;
        savePrefs();
      }, 200, 5000, 100, '毫秒');
      [intervalRow, whiteRow, lumRow, hystRow].forEach((r) => {
        sec.add(r);
        this.rowSyncs.push(() => r.sync());
      });

      // v3.2 视频画面调节 (独立于反色, 可组合)
      const tuneChanged = () => { savePrefs(); applyVideoTune(); };
      const tuneRows = [
        SviControls.toggleRow('启用画面调节', '对所有视频生效：调亮度对比度饱和度暖色黑白，关闭时零开销',
          () => state.videoTune && state.videoTune.enabled === true,
          (v) => { state.videoTune.enabled = v; tuneChanged(); }),
        SviControls.sliderRow('画面调节 · 亮度', '降低亮度护眼，1 为原样',
          () => state.videoTune.brightness, (v) => { state.videoTune.brightness = v; tuneChanged(); },
          0.3, 1.7, 0.01, ''),
        SviControls.sliderRow('画面调节 · 对比度', '画面明暗反差',
          () => state.videoTune.contrast, (v) => { state.videoTune.contrast = v; tuneChanged(); },
          0.3, 1.7, 0.01, ''),
        SviControls.sliderRow('画面调节 · 饱和度', '色彩浓淡，0 为黑白感',
          () => state.videoTune.saturate, (v) => { state.videoTune.saturate = v; tuneChanged(); },
          0, 2, 0.01, ''),
        SviControls.sliderRow('画面调节 · 暖色', '暖黄夜读色调',
          () => state.videoTune.warmth, (v) => { state.videoTune.warmth = v; tuneChanged(); },
          0, 1, 0.05, ''),
        SviControls.sliderRow('画面调节 · 黑白', '去色程度',
          () => state.videoTune.grayscale, (v) => { state.videoTune.grayscale = v; tuneChanged(); },
          0, 1, 0.05, ''),
      ];
      for (const r of tuneRows) sec.add(r);
      sec.add(SviControls.btnRow([
        { label: '护眼', onClick: () => { Object.assign(state.videoTune, { enabled: true, brightness: 0.85, contrast: 1, saturate: 1, warmth: 0.15, grayscale: 0 }); tuneChanged(); this.modalControls && this.modalControls.syncAll(); } },
        { label: '夜间', onClick: () => { Object.assign(state.videoTune, { enabled: true, brightness: 0.7, contrast: 1, saturate: 0.9, warmth: 0.25, grayscale: 0 }); tuneChanged(); this.modalControls && this.modalControls.syncAll(); } },
        { label: '鲜艳', onClick: () => { Object.assign(state.videoTune, { enabled: true, brightness: 1, contrast: 1.05, saturate: 1.35, warmth: 0, grayscale: 0 }); tuneChanged(); this.modalControls && this.modalControls.syncAll(); } },
        { label: '还原', onClick: () => { Object.assign(state.videoTune, { enabled: false, brightness: 1, contrast: 1, saturate: 1, warmth: 0, grayscale: 0 }); tuneChanged(); this.modalControls && this.modalControls.syncAll(); } },
      ]));
      for (const r of tuneRows) this.rowSyncs.push(() => r.sync());

      // 时间线记忆 (v3.3 选项净化: 短名 + 动态说明)
      const timelineRow = SviControls.selectRow('时间线记忆', '反色片段按视频指纹记忆，重放时提前布防',
        [
          { v: 'off', label: '关闭', describe: '不做时间线记忆。' },
          { v: 'reference', label: '参考', describe: '自动提前布防，手动操作始终优先。' },
          { v: 'takeover', label: '接管', describe: '时间线记忆直接控制反色。' },
        ],
        () => state.timelineMode,
        (v) => {
          state.timelineMode = v;
          savePrefs();
        });
      sec.add(timelineRow);
      this.rowSyncs.push(() => timelineRow.sync());

      // ===== v5.4 帧序列判定 (提前切换 + 转场白闪门) =====
      const seqRow = SviControls.toggleRow('帧序列判定',
        '用最近几帧的滑动窗做判定：① 转场白闪不再误触发反色；② 明确在涨的跨阈帧提前一帧切换（感知上"场景一变颜色就对了"）。关闭则回到单帧判定',
        () => state.frameSequence !== false,
        (on) => { state.frameSequence = !!on; savePrefs(); showToast(on ? '帧序列判定已开启' : '帧序列判定已关闭（回到单帧判定）'); });
      sec.add(seqRow);
      this.rowSyncs.push(() => seqRow.sync());

      const seqWinRow = SviControls.sliderRow('序列窗帧数', '窗口越大越稳、反应越慢（至少 3 帧才启用两个门）',
        () => state.frameWindow, (v) => { state.frameWindow = Math.round(v); savePrefs(); },
        2, 8, 1, '帧');
      sec.add(seqWinRow);
      this.rowSyncs.push(() => seqWinRow.sync());

      const sceneDeltaRow = SviControls.sliderRow('场景跃变门', '相邻帧白占比变化超过此值才算"场景变了"（提前切换的依据）',
        () => state.sceneDelta, (v) => { state.sceneDelta = v; savePrefs(); },
        0.1, 0.9, 0.05, '');
      sec.add(sceneDeltaRow);
      this.rowSyncs.push(() => sceneDeltaRow.sync());

      const flashRow = SviControls.toggleRow('转场白闪不切换',
        '转场常有一两帧接近纯白：窗口内白帧占比不足时判为闪光，不触发反色（避免一闪一闪）',
        () => state.flashWhiteSkip !== false,
        (on) => { state.flashWhiteSkip = !!on; savePrefs(); showToast(on ? '转场白闪门已开启' : '转场白闪门已关闭'); });
      sec.add(flashRow);
      this.rowSyncs.push(() => flashRow.sync());

      // ===== 0.7.0 视频同帧零延迟判定、快切冷却、seek 压暗与实验预检 =====
      const sameFrameRow = SviControls.toggleRow('同帧零延迟判定（WebGL）',
        '视频帧像素可读时，在绘制上屏前同步判定并切换反色，消除 1~2 帧白闪延迟；跨域/DRM 视频自动回退 CSS 路径',
        () => state.videoSameFrameSync !== false,
        (on) => { state.videoSameFrameSync = !!on; savePrefs(); showToast(on ? '已开启同帧零延迟判定' : '已关闭同帧零延迟判定'); });
      sec.add(sameFrameRow);
      this.rowSyncs.push(() => sameFrameRow.sync());

      const cooldownRow = SviControls.sliderRow('连续快切冷却',
        '自动路径两次反色切换的最短间隔，抑制连续快速切换造成的灰闪/白闪（0 为不限）',
        () => state.videoSwitchCooldownMs,
        (v) => { state.videoSwitchCooldownMs = Math.round(v); savePrefs(); },
        0, 1000, 20, 'ms');
      sec.add(cooldownRow);
      this.rowSyncs.push(() => cooldownRow.sync());

      const seekMaskRow = SviControls.toggleRow('拖动进度条瞬时压暗',
        'seeking 期间临时压暗视频画面，seeked 并完成首帧判定后立即恢复（600ms 硬超时防卡黑）',
        () => state.videoSeekMask !== false,
        (on) => { state.videoSeekMask = !!on; savePrefs(); showToast(on ? '已开启拖动压暗保护' : '已关闭拖动压暗保护'); });
      sec.add(seekMaskRow);
      this.rowSyncs.push(() => seekMaskRow.sync());

      const prefetchRow = SviControls.toggleRow('后台流式预检（实验）',
        '仅对同源/放行 CORS、非 DRM、非直播的有限时长视频生效，提前扫描前方窗口写入时间线；会增加额外带宽与解码开销，默认关闭',
        () => state.videoPrefetchScan === true,
        (on) => {
          state.videoPrefetchScan = !!on;
          savePrefs();
          if (!on) {
            try { window.__svi && window.__svi.engines && window.__svi.engines.prefetch && window.__svi.engines.prefetch.stop(true); } catch (e) { /* ignore */ }
          }
          showToast(on ? '已开启后台流式预检（仅限无 DRM/CORS 可读视频）' : '已关闭后台流式预检');
        });
      sec.add(prefetchRow);
      this.rowSyncs.push(() => prefetchRow.sync());

      return sec.el;
    }

    // ==========================================
    // v3.3 模态区块: 操作技巧
    // ==========================================
    buildTipsBlock() {
      const sec = document.createElement('div');
      sec.className = 'svi-modal-section';
      sec.id = 'svi-sec-tips';

      // v6.4 R2d: 标题走 SviControls.sectionTitle (唯一构造点), 不再手写 innerHTML
      sec.appendChild(SviControls.sectionTitle('操作技巧', 'bulb'));

      const tips = [
        ['Alt + 鼠标左键', '在网页任意图片或矢量图上点击，可单独强制反色或复原，选择会被记住。'],
        ['Alt + Shift + 拖拽', '区域反色模式下在图片上框选局部反色区域。'],
        ['鼠标悬停', '移至已反色的图片上方时自动显示原始颜色，移出后恢复。'],
      ];
      for (const [key, desc] of tips) {
        const line = document.createElement('div');
        line.className = 'svi-tip-line';
        const k = document.createElement('b');
        k.textContent = key;
        const d = document.createElement('span');
        d.textContent = desc;
        line.append(k, d);
        sec.appendChild(line);
      }
      return sec;
    }

    // ==========================================
    // v3.0 学习规则列表刷新 (区块并入站点与规则; v3.3 保留刷新逻辑)
    // ==========================================
    refreshSmartSection() {
      if (!this.smartRulesBox) return;
      this.smartRulesBox.textContent = '';
      const host = profileKey();
      const rules = ruleLearner.rulesFor(host);
      const active = new Set(ruleLearner.activeRules(host).map((r) => r.stem));
      if (!rules.length) {
        const empty = document.createElement('div');
        empty.className = 'svi-hint-line';
        empty.textContent = '暂无学习规则 —— 在图片上 Alt+点击即可教它。';
        this.smartRulesBox.appendChild(empty);
      }
      for (const rule of rules) {
        const row = document.createElement('div');
        row.className = 'svi-learned-row';
        const stem = document.createElement('span');
        stem.className = 'svi-learned-stem';
        stem.textContent = rule.stem; // 存储层字符串 → textContent (XSS 加固)
        const action = document.createElement('span');
        action.className = 'svi-learned-action' + (rule.action === 'protect' ? ' protect' : '');
        action.textContent = rule.action === 'protect' ? '保护' : '反色';
        const hits = document.createElement('span');
        hits.className = 'svi-learned-hits';
        // v5.3: 显示分级 (强/弱/未生效) 与降级状态 —— 让 hits 真的"看得见"
        const strength = ruleLearner.ruleStrength(rule);
        const STR_ZH = { strong: '强规则', weak: '弱规则', disabled: rule.disabled ? '已降级禁用' : '未达阈值' };
        hits.textContent = rule.hits + ' 次 · ' + (STR_ZH[strength] || strength);
        const del = document.createElement('button');
        del.className = 'svi-mini-btn danger';
        del.textContent = '删除';
        del.addEventListener('click', (e) => {
          e.stopPropagation();
          ruleLearner.deleteRule(host, rule.stem);
          this.refreshSmartSection();
          window.__svi_image_engine?.clearCacheAndRescan();
        });
        if (rule.disabled) {
          const rst = document.createElement('button');
          rst.className = 'svi-mini-btn';
          rst.textContent = '恢复';
          rst.addEventListener('click', (e) => {
            e.stopPropagation();
            ruleLearner.restore(host, rule.stem);
            this.refreshSmartSection();
            window.__svi_image_engine?.clearCacheAndRescan();
          });
          row.append(stem, action, hits, rst, del);
        } else {
          row.append(stem, action, hits, del);
        }
        this.smartRulesBox.appendChild(row);
      }
      // 时间线记忆概览
      if (this.smartHint) {
        const tl = timelineLearner;
        const keys = Object.keys(tl.data).filter((k) => k.indexOf(host + '|') === 0);
        const segs = keys.reduce((acc, k) => acc + ((tl.data[k] && tl.data[k].segs && tl.data[k].segs.length) || 0), 0);
        this.smartHint.setText(keys.length
          ? `时间线记忆: 本站已记忆 ${keys.length} 个视频 / ${segs} 个反色片段 (模式: ${state.timelineMode})。`
          : `时间线记忆: 本站暂无记忆片段 (模式: ${state.timelineMode})。`);
      }
    }

    // ==========================================
    // v3.3 模态区块: 数据与备份 (规则文件 / 全量备份 / 本地统计, 合并原「存储」+「数据与反馈」)
    // ==========================================
    // ==========================================
    // v5.0 模态区块: 元素动作 (动作开关矩阵, 任务 v5-1 R6 / AC-2)
    //   每个动作一行: 总开关 + 作用域与生效时机写在提示文案里 + 参数入口。
    //   开关的**读取**一律经 actionEnabled(); 此处只负责写入, 不自行推断启用状态。
    // ==========================================
    buildActionsSection() {
      const sec = SviControls.section('元素动作', '把插件从「反色器」扩成页面媒体治理层；会改动页面观感的新动作默认关闭', 'svi-sec-actions', 'pointer');

      const refresh = () => {
        try { syncMaskVars(); } catch (e) { /* ignore */ }
        if (this.actionsDiag) this.actionsDiag.setText('当前启用动作：' + enabledActions().join(' / '));
        // v5.3: 判定来源分布与校准建议随开关/规则变化实时刷新
        const d = sourceDistribution(processedLog.items);
        if (this.dataLoopDiag) {
          this.dataLoopDiag.setText('本页判定来源：' + (d.total
            ? (d.total + ' 项 · ' + Object.keys(d.byReason)
              .map((k) => (REASON_ZH[k] || k) + '×' + d.byReason[k]).join(' / '))
            : '本页尚未处理任何元素'));
        }
        if (this.calibDiag) this.calibDiag.setText(this.calibText());
        if (this.modalControls) this.modalControls.syncAll();
      };
      // 关闭某动作时拆除本页全部对应标记 (「开关即回滚」, 与 applyResolvedAction 语义一致)
      const teardown = (id) => {
        const attr = ACTIONS[id] && ACTIONS[id].attr;
        if (!attr) return;
        try {
          document.querySelectorAll('[' + attr + ']').forEach((el) => ACTIONS[id].revert(el));
        } catch (e) { /* ignore */ }
      };

      // —— hide: 元素屏蔽 ——
      const hideRow = SviControls.toggleRow('元素屏蔽 (hide)',
        'Alt+Shift+点击 屏蔽该元素：首次=临时（仅本会话），再点=恢复，第三次=永久（写规则）。Alt+Shift+Z 一键恢复本页临时屏蔽。作用域：元素 · 生效时机：立即',
        () => actionEnabled('hide'),
        (on) => {
          state.actions.hide.enabled = !!on;
          savePrefs();
          if (!on) teardown('hide');
          showToast(on ? '元素屏蔽已启用' : '元素屏蔽已关闭（本页标记已拆除）');
          refresh();
        });
      sec.add(hideRow);
      this.rowSyncs.push(() => hideRow.sync());

      // —— mask: 遮罩 ——
      const maskRow = SviControls.toggleRow('遮罩 (mask)',
        'Alt+M 给鼠标所在元素加/取消遮罩；鼠标移入自动揭开，Shift+移入永久解除。作用域：元素 · 生效时机：立即',
        () => actionEnabled('mask'),
        (on) => {
          state.actions.mask.enabled = !!on;
          savePrefs();
          if (!on) {
            teardown('mask');
            try { document.querySelectorAll('[data-svi-mask-region]').forEach((n) => n.remove()); } catch (e) { /* ignore */ }
          }
          showToast(on ? '遮罩已启用' : '遮罩已关闭（本页遮罩已拆除）');
          refresh();
        });
      sec.add(maskRow);
      this.rowSyncs.push(() => maskRow.sync());

      const maskStyleRow = SviControls.selectRow('遮罩风格', '新加的遮罩使用的预设（已加的遮罩不受影响）',
        [
          { v: 'dim', label: '暗色半透明', describe: '压暗但保留轮廓 —— 「暂时不想看」。' },
          { v: 'solid', label: '全遮挡', describe: '完全盖住 —— 屏蔽干扰区。' },
          { v: 'frost', label: '毛玻璃', describe: '模糊化 —— 保留色块与布局感。' },
        ],
        () => state.maskStyle,
        (v) => { state.maskStyle = v; savePrefs(); refresh(); });
      sec.add(maskStyleRow);
      this.rowSyncs.push(() => maskStyleRow.sync());

      const hoverOpRow = SviControls.sliderRow('悬停揭开程度', '鼠标移到遮罩上时剩下的不透明度：越小揭开越彻底（0 = 完全揭开）',
        () => state.maskHoverOpacity,
        (v) => { state.maskHoverOpacity = v; savePrefs(); syncMaskVars(); },
        0, 1, 0.05, '');
      sec.add(hoverOpRow);
      this.rowSyncs.push(() => hoverOpRow.sync());

      const blurRow = SviControls.sliderRow('毛玻璃模糊半径', '仅「毛玻璃」风格生效',
        () => state.maskBlur,
        (v) => { state.maskBlur = v; savePrefs(); syncMaskVars(); },
        0, 24, 1, 'px');
      sec.add(blurRow);
      this.rowSyncs.push(() => blurRow.sync());

      sec.add(SviControls.btnRow([
        // Step B (R15): armRegionMask 同样只在引擎上 —— 旧 this.armRegionMask() 是死调用
        //   （点菜单项必抛 TypeError, refresh 都走不到）。显式委托 + try/catch。
        { label: '区域遮罩（拖拽）', onClick: () => {
            try {
              if (window.__svi_image_engine && typeof window.__svi_image_engine.armRegionMask === 'function') {
                window.__svi_image_engine.armRegionMask();
              }
            } catch (e) { /* ignore */ }
            refresh();
          } },
        { label: '清除全部遮罩', onClick: () => {
            teardown('mask');
            try { document.querySelectorAll('[data-svi-mask-region]').forEach((n) => n.remove()); } catch (e) { /* ignore */ }
            showToast('已清除本页全部遮罩');
          } },
      ]));

      // —— dim: 全页压暗 ——
      const dimRow = SviControls.toggleRow('全页压暗 (dim)',
        '整页盖一层压暗蒙层（比反色温和，不改内容颜色，不拦点击）。作用域：全页 · 生效时机：立即',
        () => actionEnabled('dim'),
        (on) => {
          state.actions.dim.enabled = !!on;
          savePrefs();
          ACTIONS.dim[on ? 'apply' : 'revert']();
          showToast(on ? '全页压暗已开启' : '全页压暗已关闭');
          refresh();
        });
      sec.add(dimRow);
      this.rowSyncs.push(() => dimRow.sync());

      const dimOpRow = SviControls.sliderRow('压暗不透明度', '0 = 不压暗，0.9 = 接近全黑（移入鼠标可临时揭开）',
        () => state.pageDimOpacity,
        (v) => { state.pageDimOpacity = v; savePrefs(); syncMaskVars(); },
        0, 0.9, 0.05, '');
      sec.add(dimOpRow);
      this.rowSyncs.push(() => dimOpRow.sync());

      // —— peek: 悬停复原 (与既有「悬停显示原图」同一偏好, 单一真源; 两行互指见 D4 登记) ——
      const peekRow = SviControls.toggleRow('悬停复原 (peek)',
        '通用门：被遮罩的元素与图片反色在鼠标移入时临时还原。与「图片反色 · 悬停显示原图」是同一个开关。作用域：全页 · 生效时机：立即',
        () => actionEnabled('peek'),
        (on) => {
          state.hoverRestore = on === true; // 单一真源: 既有偏好键名与语义不变
          savePrefs();
          try { document.documentElement.classList.toggle('svi-hover-restore', !!on); } catch (e) { /* ignore */ }
          ACTIONS.peek[on ? 'apply' : 'revert']();
          showToast(on ? '悬停复原已开启' : '悬停复原已关闭');
          refresh();
        });
      sec.add(peekRow);
      this.rowSyncs.push(() => peekRow.sync());

      // —— 安全模式 ——
      sec.add(SviControls.btnRow([
        { label: '安全模式（只留反色）', onClick: () => {
            state.actions.hide.enabled = false;
            state.actions.mask.enabled = false;
            state.actions.dim.enabled = false;
            savePrefs();
            teardown('hide');
            teardown('mask');
            try { document.querySelectorAll('[data-svi-mask-region]').forEach((n) => n.remove()); } catch (e) { /* ignore */ }
            ACTIONS.dim.revert();
            showToast('安全模式：已关闭全部会改动页面观感的动作');
            refresh();
          } },
        // R15 同族修复 (11-07): restoreAllHidden 只在引擎上 —— 旧 this. 死调用让菜单项
        //   「恢复本页临时屏蔽」一点击就抛 TypeError, refresh 都走不到。显式委托。
        { label: '恢复本页临时屏蔽', onClick: () => {
            try {
              const eng = window.__svi_image_engine;
              if (eng && typeof eng.restoreAllHidden === 'function') eng.restoreAllHidden();
            } catch (e) { /* ignore */ }
            refresh();
          } },
      ]));

      // —— v5.2 复查与撤销 ——
      const undoRow = SviControls.toggleRow('撤销 (Alt+Z)',
        '把脚本自动做出的结论入「撤销栈」，Alt+Z 逐个回退；批量处理时给一个带「撤销」按钮的提示。仅内存、只记自动结论（手动点击与元素规则不入栈）。作用域：全页 · 生效时机：立即',
        () => state.undoEnabled !== false,
        (on) => {
          state.undoEnabled = !!on;
          savePrefs();
          if (!on) undoStack.items.length = 0;
          showToast(on ? '撤销已启用' : '撤销已关闭（撤销栈已清空）');
          refresh();
        });
      sec.add(undoRow);
      this.rowSyncs.push(() => undoRow.sync());

      const undoSizeRow = SviControls.sliderRow('撤销栈容量', '可回退的最大步数（仅内存，不落盘）',
        () => state.undoStackSize,
        (v) => { state.undoStackSize = Math.round(v); savePrefs(); },
        1, 100, 1, '步');
      sec.add(undoSizeRow);
      this.rowSyncs.push(() => undoSizeRow.sync());

      const toastRow = SviControls.toggleRow('操作提示条',
        '批量处理 ≥3 个元素时弹一条带「撤销」按钮的提示（单张不弹，避免噪音）。作用域：全页 · 生效时机：立即',
        () => state.actionToast !== false,
        (on) => {
          state.actionToast = !!on;
          savePrefs();
          if (!on) hideActionToast();
          showToast(on ? '操作提示条已开启' : '操作提示条已关闭');
        });
      sec.add(toastRow);
      this.rowSyncs.push(() => toastRow.sync());

      const sentinelRow = SviControls.toggleRow('误反哨兵',
        '记录你的手动修正：同一张图 24 小时内被还原 2 次给出说明，同一类元素被还原 3 次提示可一键固化。只记录与提示，不自动写规则。作用域：本站 · 生效时机：立即',
        () => state.errorSentinel !== false,
        (on) => {
          state.errorSentinel = !!on;
          savePrefs();
          showToast(on ? '误反哨兵已开启' : '误反哨兵已关闭');
        });
      sec.add(sentinelRow);
      this.rowSyncs.push(() => sentinelRow.sync());

      // —— v5.3 数据闭环：判定来源分布 / hits 分级 / 负反馈 / 形状先验 / 阈值校准 ——
      const dist = sourceDistribution(processedLog.items);
      this.dataLoopDiag = SviControls.infoLine('本页判定来源：' + (dist.total
        ? (dist.total + ' 项 · ' + Object.keys(dist.byReason)
          .map((k) => (REASON_ZH[k] || k) + '×' + dist.byReason[k]).join(' / '))
        : '本页尚未处理任何元素'));
      sec.add(this.dataLoopDiag);

      const gradingRow = SviControls.toggleRow('hits 分级（强 / 弱规则）',
        '默认关。开启后：命中 ≥ 强规则门 的学习规则保持现有优先级；已生效但未达强门的规则降为「弱规则」，只能覆盖像素判定、不再压过内置种子规则。开启会改变既有学习规则的行为，故默认关',
        () => state.learnGrading === true,
        (on) => {
          state.learnGrading = !!on;
          savePrefs();
          try { window.__svi_image_engine && window.__svi_image_engine.clearCacheAndRescan(); } catch (e) { /* ignore */ }
          showToast(on ? 'hits 分级已开启（弱规则不再压过种子规则）' : 'hits 分级已关闭（回到原优先级）');
          refresh();
        });
      sec.add(gradingRow);
      this.rowSyncs.push(() => gradingRow.sync());

      const strongRow = SviControls.sliderRow('强规则门', '命中多少次算「强规则」（仅分级开启时有效）',
        () => state.learnStrongHits,
        (v) => { state.learnStrongHits = Math.round(v); savePrefs(); },
        2, 20, 1, '次');
      sec.add(strongRow);
      this.rowSyncs.push(() => strongRow.sync());

      const demoteRow = SviControls.toggleRow('负反馈降级',
        '规则命中后若你手动覆盖该元素：该规则命中数归 1；连续 2 次被覆盖则自动禁用（可在 本站规则 列表里点「恢复」）。只减少错误自动化',
        () => state.learnDemote !== false,
        (on) => { state.learnDemote = !!on; savePrefs(); showToast(on ? '负反馈降级已开启' : '负反馈降级已关闭'); });
      sec.add(demoteRow);
      this.rowSyncs.push(() => demoteRow.sync());

      const shapeRow = SviControls.toggleRow('形状跨站先验',
        '最弱兜底来源（默认关）：某「元素长相」在 ≥N 个不同站点上结论一致时，对新站同形元素直接给出结论。位置在所有种子规则之后、像素判定之前 —— 不是「像素缺失时才生效」，此处如实标注',
        () => state.shapePrior === true,
        (on) => {
          state.shapePrior = !!on;
          savePrefs();
          try { window.__svi_image_engine && window.__svi_image_engine.clearCacheAndRescan(); } catch (e) { /* ignore */ }
          showToast(on ? '形状先验已开启' : '形状先验已关闭');
          refresh();
        });
      sec.add(shapeRow);
      this.rowSyncs.push(() => shapeRow.sync());

      const shapeMinRow = SviControls.sliderRow('形状先验门', '至少几个不同站点结论一致才采用',
        () => state.shapeMinHosts,
        (v) => { state.shapeMinHosts = Math.round(v); savePrefs(); },
        2, 20, 1, '站');
      sec.add(shapeMinRow);
      this.rowSyncs.push(() => shapeMinRow.sync());

      this.calibDiag = SviControls.infoLine(this.calibText());
      sec.add(this.calibDiag);
      sec.add(SviControls.btnRow([
        { label: '应用校准建议', onClick: () => this.applyCalibration() },
        { label: '恢复本站默认阈值', onClick: () => {
            if (calibrate.reset(profileKey())) { showToast('已恢复本站默认阈值'); refresh(); }
            else showToast('本站没有被校准过');
          } },
      ]));

      const calibRow = SviControls.toggleRow('阈值自校准（自动收紧）',
        '按你的手动修正自动收紧本站判定阈值 —— 只会收紧（减少误反）；放松只在面板给建议、需你点按钮。可用上方「恢复本站默认阈值」撤销',
        () => state.calibrateAuto !== false,
        (on) => { state.calibrateAuto = !!on; savePrefs(); showToast(on ? '已开启自动收紧' : '已关闭自动收紧（仅展示建议）'); });
      sec.add(calibRow);
      this.rowSyncs.push(() => calibRow.sync());

      // v5.3: 全站维度累积 + 形状先验表
      this.siteDistDiag = SviControls.infoLine(this.siteDistText());
      sec.add(this.siteDistDiag);
      this.shapeBox = document.createElement('div');
      sec.el.appendChild(this.shapeBox);
      this.refreshShapeTable();

      this.actionsDiag = SviControls.infoLine('当前启用动作：' + enabledActions().join(' / '));
      sec.add(this.actionsDiag);

      return sec.el;
    }

    // v5.3 校准建议文案 (面板)
    calibText() {
      try {
        const host = profileKey();
        const s = calibrate.suggest(host);
        const st = corrections.stats(host);
        const DIR = { tighten: '建议收紧', loosen: '建议放松（需手动）' };
        return '阈值校准：误反 ' + st.falseInvert + ' 次 / 误保 ' + st.falseKeep + ' 次'
          + (s.direction
            ? ' · ' + (DIR[s.direction] || s.direction) + '（' + s.reason + '）'
            : ' · 无需调整（' + s.reason + '）')
          + (calibrate.calibrated(host) ? ' · 本站已校准过' : '');
      } catch (e) {
        return '阈值校准：不可用';
      }
    }

    applyCalibration() {
      try {
        const host = profileKey();
        const s = calibrate.suggest(host);
        if (!s.direction) { showToast('当前无需校准（' + s.reason + '）'); return; }
        if (calibrate.apply(host, s.direction)) {
          showToast(s.direction === 'tighten' ? '已收紧本站判定阈值' : '已放松本站判定阈值');
          if (this.calibDiag) this.calibDiag.setText(this.calibText());
        } else {
          showToast('校准失败');
        }
      } catch (e) {
        showToast('校准失败');
      }
    }

    // v5.3: 元素动作区块的诊断行刷新 (判定来源分布 / 阈值校准 / 启用动作)。
    // 由 openSettingsModal 调用 —— 诊断行必须随打开刷新, 不得停留在构建时的旧值。
    refreshActionsSection() {
      try {
        const d = sourceDistribution(processedLog.items);
        if (this.dataLoopDiag) {
          this.dataLoopDiag.setText('本页判定来源：' + (d.total
            ? (d.total + ' 项 · ' + Object.keys(d.byReason)
              .map((k) => (REASON_ZH[k] || k) + '×' + d.byReason[k]).join(' / '))
            : '本页尚未处理任何元素'));
        }
        if (this.calibDiag) this.calibDiag.setText(this.calibText());
        if (this.actionsDiag) this.actionsDiag.setText('当前启用动作：' + enabledActions().join(' / '));
        if (this.siteDistDiag) this.siteDistDiag.setText(this.siteDistText());
        this.refreshShapeTable();
      } catch (e) { /* ignore */ }
    }

    // v5.3 全站维度累积 (只读聚合 stats 计数器 + 累积 log, 不重新采集)
    siteDistText() {
      try {
        const c = StatsManager.counters || {};
        const byReason = {};
        for (const e of (StatsManager.log || [])) {
          const r = (e && (e.reason || e.type)) || 'unknown';
          byReason[r] = (byReason[r] || 0) + 1;
        }
        const top = Object.keys(byReason)
          .sort((a, b) => byReason[b] - byReason[a])
          .slice(0, 5)
          .map((k) => (REASON_ZH[k] || SKIP_REASON_ZH[k] || k) + '×' + byReason[k])
          .join(' / ');
        const st = corrections.stats(profileKey());
        return '全站累积：已分析 ' + (c.imagesAnalyzed || 0)
          + ' · 已反色 ' + (c.imagesInverted || 0)
          + ' · 本站误反还原 ' + (st.falseInvert || 0)
          + (top ? ' · 累积原因 top: ' + top : '');
      } catch (e) {
        return '全站累积：不可用';
      }
    }

    // v5.3 形状先验表 (面板): 展示计数与涉及站点数, 支持逐个移除
    refreshShapeTable() {
      try {
        if (!this.shapeBox) return;
        this.shapeBox.textContent = '';
        const head = document.createElement('div');
        head.className = 'svi-hint-line';
        head.textContent = (state.shapePrior === true)
          ? ('形状先验表（已启用 · 门槛 ' + state.shapeMinHosts + ' 站）：')
          : ('形状先验表（未启用，仅记录 —— 开关在上方）：');
        this.shapeBox.appendChild(head);
        const shapes = shapeStore.list().sort((a, b) => (b.invert + b.keep) - (a.invert + a.keep)).slice(0, 12);
        if (!shapes.length) {
          const empty = document.createElement('div');
          empty.className = 'svi-hint-line';
          empty.textContent = '暂无形状记录 —— 手动修正或学习规则命中时会自动积累。';
          this.shapeBox.appendChild(empty);
          return;
        }
        for (const s of shapes) {
          const row = document.createElement('div');
          row.className = 'svi-learned-row';
          const sig = document.createElement('span');
          sig.className = 'svi-learned-stem';
          sig.textContent = s.sig; // 存储层字符串 → textContent (XSS 加固)
          const cnt = document.createElement('span');
          cnt.className = 'svi-learned-hits';
          cnt.textContent = '反色 ' + s.invert + ' / 原样 ' + s.keep + ' · ' + s.hostCount + ' 站';
          const del = document.createElement('button');
          del.className = 'svi-mini-btn danger';
          del.textContent = '移除';
          del.addEventListener('click', (ev) => {
            ev.stopPropagation();
            shapeStore.remove(s.sig);
            this.refreshShapeTable();
          });
          row.append(sig, cnt, del);
          this.shapeBox.appendChild(row);
        }
      } catch (e) { /* ignore */ }
    }

    // v5.5: 元素遮罩诊断行刷新 (与动作区块诊断同理 —— 必须随打开刷新)
    refreshPendingDiag() {
      try {
        const gate = pendingMaskGate();
        if (this.pendingDiag) {
          this.pendingDiag.setText('本站元素遮罩：'
            + (state.flashGuardLevel === 'media'
              ? (gate.armed ? ('已启用（' + gate.reason + '）') : ('未启用（' + gate.reason + '）'))
              : '未启用（当前档位不是「文档黑底 + 元素遮罩」）'));
        }
        if (this.maskStatsDiag) {
          const c = StatsManager.counters || {};
          this.maskStatsDiag.setText('遮罩诊断：本会话已武装 ' + (pendingMask.armed ? '是' : '否')
            + ' · 当前遮住 ' + pendingMask.count + ' 个'
            + ' · 平均遮罩时长 ' + pendingMask.avgMs() + 'ms'
            + ' · 预算超限 ' + (c.maskBudgetExceeded || 0) + ' 次'
            + ' · 失败放行 ' + (c.maskSettleFailures || 0) + ' 次'
            + (runtime.maskPaused ? ' · 本会话已暂停（Esc）' : ''));
        }
      } catch (e) { /* ignore */ }
    }

    buildDataSection() {      const sec = document.createElement('div');
      sec.className = 'svi-modal-section';
      sec.id = 'svi-sec-stats';

      sec.appendChild(SviControls.sectionTitle('数据与备份', 'save'));

      // 存储后端徽章行
      this.storageBadgeLine = document.createElement('div');
      this.storageBadgeLine.className = 'svi-modal-row';
      sec.appendChild(this.storageBadgeLine);

      // —— 规则文件 ——
      sec.appendChild(SviControls.infoLine('规则文件：站点名单、本站设置、元素规则、学习规则与屏蔽色，可在任意页面之间传递。').row);
      sec.appendChild(SviControls.btnRow([
        { label: '导出规则文件', onClick: () => this.exportRulesFile() },
        { label: '导入并合并', onClick: () => this.importRulesFile(false) },
        { label: '导入并替换', onClick: () => this.importRulesFile(true) },
      ]).row);
      // v4.5: 分发通道 —— 链接拉取合并 (内联输入行; 内容脚本环境的 prompt/confirm 对话框
      // 不可依赖, 且合并本身幂等去重, 直接执行) + 仅学习成果的可分享小包
      sec.appendChild(SviControls.infoLine('规则分发：填入 svi-rules 规则包链接拉取合并（重复条目自动去重，可重复导入）；学习成果包只含修正特征与命中数，可安全分享。').row);
      const packRow = document.createElement('div');
      // v4.6 R5: 手动导入通道明示 (需联网; 脚本自身绝不在启动/扫描路径自动联网)
      sec.appendChild(SviControls.infoLine('以下为手动导入通道：需联网拉取，仅在你点击按钮时执行；脚本不会在启动或扫描时自动联网。').row);
      packRow.className = 'svi-er-form';
      const packInput = document.createElement('input');
      packInput.type = 'text';
      packInput.className = 'svi-modal-text';
      packInput.placeholder = '规则包链接，如 https://example.com/svi-pack.import.json';
      const packBtn = document.createElement('button');
      packBtn.type = 'button';
      packBtn.className = 'svi-mini-btn';
      packBtn.textContent = '从链接导入';
      packBtn.addEventListener('click', () => {
        const url = packInput.value.trim();
        if (!url) { showToast('请先填入规则包链接'); return; }
        this.importRulesFromUrl(url);
      });
      packRow.appendChild(packInput);
      packRow.appendChild(packBtn);
      sec.appendChild(packRow);
      sec.appendChild(SviControls.btnRow([
        { label: '导出学习成果', onClick: () => this.exportLearnedPack() },
      ]).row);

      // —— 全量备份 ——
      sec.appendChild(SviControls.infoLine('全量备份：全部偏好与本地数据的完整存档。').row);
      sec.appendChild(SviControls.btnRow([
        { label: '导出备份', onClick: () => this.exportStorageJson() },
        { label: '导入备份', onClick: () => this.importStorageJson() },
        {
          label: '清空本地数据',
          danger: true,
          onClick: () => {
            if (confirm('确认清空全部本地数据吗？\n(学习规则、时间线记忆与偏好将重置, 早期版本遗留键保留)')) {
              Store.clearNamespace();
              ruleLearner.data = {};
              timelineLearner.data = {};
              this.refreshDataSection();
              showToast('本地数据已清空 (学习数据与时间线已重置)');
            }
          },
        },
      ]).row);

      // 键管理列表
      this.storageKeysBox = document.createElement('div');
      sec.appendChild(this.storageKeysBox);

      // —— 本地统计 (表格化网格) ——
      const statsSubTitle = document.createElement('div');
      statsSubTitle.className = 'svi-sub-title';
      statsSubTitle.textContent = '本地统计';
      sec.appendChild(statsSubTitle);
      this.statsGrid = document.createElement('div');
      this.statsGrid.className = 'svi-stats-grid';
      sec.appendChild(this.statsGrid);

      sec.appendChild(SviControls.btnRow([
        { label: '复制统计', onClick: () => this.copyStatsJson() },
        { label: '下载统计', onClick: () => this.downloadStatsJson() },
        {
          label: '清空统计',
          danger: true,
          onClick: () => {
            if (confirm('确认清空本地统计数据吗？(偏好设置不受影响)')) {
              StatsManager.clear();
              this.refreshDataSection();
              showToast('本地统计已清空');
            }
          },
        },
      ]).row);

      // file:// 访问提示 (一次性, 按需显示)
      this.fileHintLine = SviControls.infoLine('');
      sec.appendChild(this.fileHintLine.row);

      sec.appendChild(SviControls.infoLine('数据仅保存在浏览器本地并支持云同步通道，绝不自动上传；导出完全由你手动触发。').row);

      this.refreshDataSection();
      return sec;
    }

    refreshDataSection() {
      // 后端徽章 (v3.3: 后端名中文呈现)
      if (this.storageBadgeLine) {
        this.storageBadgeLine.textContent = '';
        const label = document.createElement('span');
        label.className = 'svi-modal-label';
        label.textContent = '存储位置';
        const badge = document.createElement('span');
        badge.className = 'svi-backend-badge';
        const names = {
          'chrome-sync': '浏览器云同步',
          'chrome-local': '浏览器本地',
          'gm': '油猴脚本存储',
          'local': '页面本地存储',
          'memory': '临时内存',
        };
        badge.textContent = names[Store.backend] || '浏览器本地';
        this.storageBadgeLine.append(label, badge);
      }
      // 键管理列表 (v3.3: 逻辑名中文呈现, 原键名进悬浮提示)
      if (this.storageKeysBox) {
        this.storageKeysBox.textContent = '';
        const entries = Store.describe();
        if (!entries.length) {
          const empty = document.createElement('div');
          empty.className = 'svi-hint-line';
          empty.textContent = '暂无本地数据';
          this.storageKeysBox.appendChild(empty);
        }
        const KEY_ZH = {
          'svi:prefs': '偏好设置',
          'svi:overrides': '手动覆盖记忆',
          'svi:learned': '学习规则',
          'svi:timeline': '时间线记忆',
          'svi:stats': '本地统计',
        };
        for (const item of entries) {
          const row = document.createElement('div');
          row.className = 'svi-store-key-row';
          const name = document.createElement('span');
          name.className = 'svi-store-key-name';
          name.textContent = KEY_ZH[item.key] || item.key;
          name.title = item.key;
          const size = document.createElement('span');
          size.className = 'svi-store-key-size';
          size.textContent = item.bytes + 'B';
          const del = document.createElement('button');
          del.className = 'svi-mini-btn danger';
          del.textContent = '删除';
          del.addEventListener('click', (e) => {
            e.stopPropagation();
            const logical = item.key.replace(/^svi:/, '');
            Store.remove(logical);
            Store.flush();
            this.refreshDataSection();
            showToast('已删除 ' + (KEY_ZH[item.key] || item.key));
          });
          row.append(name, size, del);
          this.storageKeysBox.appendChild(row);
        }
      }
      // 本地统计 (网格逐项渲染)
      if (this.statsGrid) {
        this.statsGrid.textContent = '';
        for (const entry of StatsManager.statEntries()) {
          const cell = document.createElement('div');
          cell.className = 'svi-stats-cell';
          const label = document.createElement('span');
          label.className = 'svi-stats-label';
          label.textContent = entry.label;
          const value = document.createElement('span');
          value.className = 'svi-stats-value';
          value.textContent = entry.value;
          cell.append(label, value);
          this.statsGrid.appendChild(cell);
        }
      }
      // file:// 提示
      if (this.fileHintLine) {
        let onFile = false;
        try { onFile = location.protocol === 'file:'; } catch (e) { /* ignore */ }
        if (onFile && runtime.fileAccessBlocked) {
          this.fileHintLine.setText('本地文件页面：浏览器需允许油猴访问文件网址，否则文件图片无法分析。');
        } else if (onFile) {
          this.fileHintLine.setText('当前为本地文件页面：已启用兼容模式分析本地图片。');
        } else {
          this.fileHintLine.setText('');
        }
      }
    }

    // ==========================================
    // v3.3 规则文件导出与导入 (文件友好: 站点名单 / 本站设置 / 元素规则 / 学习规则 / 屏蔽色)
    // ==========================================
    exportRulesFile() {
      try {
        const payload = {
          kind: 'svi-rules',
          schema: 1,
          version: SCRIPT_VERSION,
          exportedAt: new Date().toISOString(),
          rules: {
            siteMode: state.siteMode || 'all',
            siteBlacklist: (state.siteBlacklist || []).slice(),
            siteWhitelist: (state.siteWhitelist || []).slice(),
            siteOverrides: JSON.parse(JSON.stringify(state.siteOverrides || {})),
            elementRules: normalizeElementRules(state.elementRules),
            shieldColors: (state.shieldColors || []).slice(),
            bgExcludeSelectors: (state.bgExcludeSelectors || []).slice(),
            learned: JSON.parse(JSON.stringify(ruleLearner.data || {})),
            // v5.3: 形状先验一并导出, 但**只带计数不带 host 名**(脱敏: host 名属浏览痕迹)
            shapes: shapeStore.list().map((s) => ({ sig: s.sig, invert: s.invert, keep: s.keep, hostCount: s.hostCount })),
          },
        };
        if (downloadJsonFile('svi-rules-' + new Date().toISOString().slice(0, 10) + '.json', payload)) {
          showToast('规则文件已开始下载');
        } else {
          showToast('导出失败');
        }
      } catch (e) {
        showToast('导出失败: ' + e.message);
      }
    }

    // v4.5: 从链接拉取 svi-rules 规则包并合并 (分发订阅通道; GM 通道绕开页面 CSP)。
    // 合并幂等去重 → 直接执行, 不经 confirm (内容脚本对话框不可依赖)。
    // 允许 https 或环回 http (本地 http-server 网关工作流)。
    async importRulesFromUrl(url) {
      const target = String(url || '').trim();
      const okUrl = /^(https:\/\/\S+|http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/\S+)/i.test(target);
      if (!okUrl) { showToast('请填入 https:// 规则包链接（本地调试允许 127.0.0.1/localhost）'); return; }
      showToast('正在拉取规则包…');
      try {
        const text = await gmFetchText(target);
        let parsed;
        try { parsed = JSON.parse(text); } catch (e) { showToast('导入失败: 不是有效 JSON'); return; }
        const rules = (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? (parsed.rules || parsed) : null;
        if (!rules || typeof rules !== 'object' || Array.isArray(rules)) { showToast('导入失败: 不是有效的规则包'); return; }
        this.applyRulesPayload(rules, false);
        showToast('规则包已合并导入');
      } catch (e) {
        showToast('导入失败: ' + e.message);
      }
    }

    // v4.5: 仅导出学习成果 (Alt+点击修正积累) —— 隐私安全小包, 只含 host/特征/动作/命中数
    exportLearnedPack() {
      try {
        const learned = JSON.parse(JSON.stringify(ruleLearner.data || {}));
        if (!Object.keys(learned).length) { showToast('暂无学习成果 (Alt+点击修正积累后可导出)'); return; }
        const payload = {
          kind: 'svi-rules',
          schema: 1,
          version: SCRIPT_VERSION,
          exportedAt: new Date().toISOString(),
          rules: { learned },
        };
        if (downloadJsonFile('svi-learned-pack-' + new Date().toISOString().slice(0, 10) + '.json', payload)) {
          showToast('学习成果包已开始下载');
        } else {
          showToast('导出失败');
        }
      } catch (e) {
        showToast('导出失败: ' + e.message);
      }
    }

    importRulesFile(replace) {
      pickJsonFile((parsed) => {
        try {
          const rules = (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? (parsed.rules || parsed) : null;
          if (!rules || typeof rules !== 'object' || Array.isArray(rules)) {
            showToast('导入失败: 不是有效的规则文件');
            return;
          }
          const msg = replace
            ? '确认用文件中的规则整体替换当前规则吗？\n(文件中包含的各类规则将被覆盖, 文件中未包含的保持不变)'
            : '确认将文件中的规则合并进当前规则吗？\n(重复条目自动去重, 站点设置以文件为准, 学习规则保留命中更高者)';
          // v5.3: 合并预览 —— 先干跑一次算出"将合并多少条 / 其中多少条与本机冲突"
          let preview = '';
          try {
            if (!replace && rules && rules.learned && typeof rules.learned === 'object') {
              let conflicts = 0;
              let total = 0;
              for (const h of Object.keys(rules.learned)) {
                const inc = rules.learned[h];
                if (!inc || !Array.isArray(inc.rules)) continue;
                const local = (ruleLearner.data[h] && ruleLearner.data[h].rules) || [];
                const dry = mergeRulesInto(local, inc.rules);
                conflicts += dry.conflicts;
                total += inc.rules.length;
              }
              if (total) {
                preview = '\n\n将合并 ' + total + ' 条学习规则，其中 ' + conflicts
                  + ' 条与本机方向冲突（冲突时保留命中数更高的一方，不累加）。';
              }
            }
          } catch (e) { /* ignore */ }
          if (!confirm(msg + preview)) return;
          this.applyRulesPayload(rules, replace === true);
          showToast(replace ? '规则已替换导入' : '规则已合并导入');
        } catch (e) {
          showToast('导入失败: ' + e.message);
        }
      }, () => showToast('导入失败: 文件读取或解析错误'));
    }

    // 规则载荷应用 (replace=true: 逐组覆盖文件中包含的组; false: 合并去重)
    applyRulesPayload(rules, replace) {
      const has = (k) => rules[k] !== undefined;
      const strList = (v) => (Array.isArray(v) ? v.filter((s) => typeof s === 'string' && s.trim()) : null);
      const uniq = (list) => {
        const seen = new Set();
        const out = [];
        for (const item of list) {
          const k = JSON.stringify(item);
          if (!seen.has(k)) { seen.add(k); out.push(item); }
        }
        return out;
      };
      const sanitizeLearned = (src) => {
        const out = {};
        if (!src || typeof src !== 'object' || Array.isArray(src)) return out;
        for (const host of Object.keys(src)) {
          const hd = src[host];
          const list = hd && Array.isArray(hd.rules) ? hd.rules : [];
          const clean = [];
          for (const r of list) {
            if (!r || typeof r.stem !== 'string' || !r.stem) continue;
            clean.push({
              stem: r.stem,
              action: r.action === 'protect' ? 'protect' : 'invert',
              hits: Math.max(0, Math.round(Number(r.hits) || 0)),
              lastAt: Number(r.lastAt) || 0,
            });
          }
          if (clean.length) out[host] = { rules: clean.slice(-100) };
        }
        return out;
      };
      const mergeLearned = (inc) => {        for (const host of Object.keys(inc)) {
          const hd = ruleLearner._hostData(host);
          // v5.3: 合并逻辑抽为纯函数 mergeRulesInto (单测契约) —— 语义与 v4.5 一致:
          // 一致取 hits 大者(不累加), 冲突保留 hits 高者, 相等留本地。行为零变化。
          hd.rules = mergeRulesInto(hd.rules, inc[host].rules).rules;
          if (hd.rules.length > 100) {
            hd.rules.sort((a, b) => (a.lastAt || 0) - (b.lastAt || 0));
            hd.rules = hd.rules.slice(-100);
          }
        }
        ruleLearner.persist();
      };

      // v5.3: 形状先验合并 —— 计数取 **max**(不累加), 理由与规则合并相同:
      // 累加会让一份分享的规则包变成权重放大器 (反复导入即可刷高先验强度)。
      // 导出侧已脱敏 (不带 host 名), 因此导入侧不还原 host 集合, 只取计数。
      const mergeShapes = (inc) => {
        if (!Array.isArray(inc)) return;
        try {
          const d = shapeStore.load();
          for (const s of inc) {
            if (!s || !s.sig) continue;
            const rec = (d[s.sig] && typeof d[s.sig] === 'object') ? d[s.sig] : { invert: 0, keep: 0, hosts: {} };
            if (!rec.hosts || typeof rec.hosts !== 'object') rec.hosts = {};
            rec.invert = Math.max(rec.invert || 0, Number(s.invert) || 0);
            rec.keep = Math.max(rec.keep || 0, Number(s.keep) || 0);
            rec.at = Date.now();
            d[s.sig] = rec;
          }
          const keys = Object.keys(d);
          if (keys.length > SHAPE_MAX) {
            keys.sort((a, b) => (d[a].at || 0) - (d[b].at || 0));
            for (const k of keys.slice(0, keys.length - SHAPE_MAX)) delete d[k];
          }
          shapeStore.persist();
        } catch (e) { /* ignore */ }
      };

      if (replace) {
        if (has('siteMode') && ['all', 'blacklist', 'whitelist'].indexOf(rules.siteMode) !== -1) state.siteMode = rules.siteMode;
        const bl = strList(rules.siteBlacklist);
        if (bl) state.siteBlacklist = uniq(bl);
        const wl = strList(rules.siteWhitelist);
        if (wl) state.siteWhitelist = uniq(wl);
        if (has('siteOverrides') && rules.siteOverrides && typeof rules.siteOverrides === 'object' && !Array.isArray(rules.siteOverrides)) {
          state.siteOverrides = {};
          for (const p of Object.keys(rules.siteOverrides)) {
            const inc = rules.siteOverrides[p];
            if (inc && typeof inc === 'object' && !Array.isArray(inc)) state.siteOverrides[p] = Object.assign({}, inc);
          }
        }
        if (has('elementRules')) state.elementRules = normalizeElementRules(rules.elementRules);
        const sc = strList(rules.shieldColors);
        if (sc) state.shieldColors = uniq(sc.filter((c) => /^#[0-9a-fA-F]{6}$/.test(c)));
        const be = strList(rules.bgExcludeSelectors);
        if (be) state.bgExcludeSelectors = uniq(be);
        if (has('learned')) ruleLearner.data = sanitizeLearned(rules.learned);
      } else {
        state.siteBlacklist = uniq((state.siteBlacklist || []).concat(strList(rules.siteBlacklist) || []));
        state.siteWhitelist = uniq((state.siteWhitelist || []).concat(strList(rules.siteWhitelist) || []));
        if (rules.siteOverrides && typeof rules.siteOverrides === 'object' && !Array.isArray(rules.siteOverrides)) {
          for (const p of Object.keys(rules.siteOverrides)) {
            const inc = rules.siteOverrides[p];
            if (!inc || typeof inc !== 'object' || Array.isArray(inc)) continue;
            state.siteOverrides[p] = Object.assign({}, state.siteOverrides[p] || {}, inc);
          }
        }
        state.elementRules = normalizeElementRules((state.elementRules || []).concat(Array.isArray(rules.elementRules) ? rules.elementRules : []));
        state.shieldColors = uniq((state.shieldColors || []).concat((strList(rules.shieldColors) || []).filter((c) => /^#[0-9a-fA-F]{6}$/.test(c))));
        state.bgExcludeSelectors = uniq((state.bgExcludeSelectors || []).concat(strList(rules.bgExcludeSelectors) || []));
        mergeLearned(sanitizeLearned(rules.learned));
        mergeShapes(rules.shapes); // v5.3: 形状先验合并 (计数取 max, 理由与规则同 —— 累加即权重放大器)
      }

      savePrefs();
      // 全链生效: 决策缓存重扫 + 滤镜样式 + 背景替换重评 + 区块刷新
      window.__svi_image_engine?.clearCacheAndRescan();
      updateImageFilterCss();
      try {
        applyPageDarkForSite(getSiteProfile().bgReplace === true);
      } catch (e) { /* ignore */ }
      this.refreshSiteSection();
      this.refreshElementRules();
      this.refreshSmartSection();
      this.refreshDataSection();
      this.refreshShieldSection();
      this.syncVisuals();
    }

    exportStorageJson() {
      const payload = { schema: 1, exportedAt: new Date().toISOString(), version: SCRIPT_VERSION, store: Store.exportAll() };
      if (downloadJsonFile('svi-storage-' + new Date().toISOString().slice(0, 10) + '.json', payload)) {
        showToast('备份文件已开始下载');
      } else {
        showToast('导出失败');
      }
    }

    importStorageJson() {
      pickJsonFile((parsed) => {
        try {
          const payload = parsed && parsed.store ? parsed.store : parsed;
          const n = Store.importAll(payload);
          Store.flush();
          this.refreshDataSection();
          showToast('已导入 ' + n + ' 个数据项 (部分需刷新页面后生效)');
        } catch (e) {
          showToast('导入失败: 文件内容不是有效的备份数据');
        }
      }, () => showToast('导入失败: 文件读取或解析错误'));
    }

    // ==========================================
    // v2.0 模态区块: 站点与规则 (v3.3: 并入元素级规则与学习规则子块)
    // ==========================================
    buildSiteSection() {
      const sec = document.createElement('div');
      sec.className = 'svi-modal-section';
      sec.id = 'svi-sec-site';

      const secTitle = SviControls.sectionTitle('本站能力', 'globe');
      const siteHostSpan = document.createElement('span');
      siteHostSpan.id = 'svi-site-host';
      siteHostSpan.style.cssText = 'font-size:10px; color:var(--svi-text-dim);';
      secTitle.appendChild(siteHostSpan);
      sec.appendChild(secTitle);

      const host = profileKey();
      const getOv = () => (state.siteOverrides[host] || (state.siteOverrides[host] = {}));
      this.siteRowSyncs = [];

      // v4.0: 能力卡片取代旧四个本站开关 —— 三态循环 (跟随全局→强制开→强制关), 点击热生效
      sec.appendChild(this.buildCapabilityCards());

      // 本站图片特效模式 (跟随全局或单独指定; 「跟随全局」删除覆盖键)
      const siteFxRow = SviControls.selectRow('本站图片特效', '仅作用于当前站点的图片特效模式',
        [{ v: '', label: '跟随全局', describe: '使用图片反色区块中设置的全局特效模式。' }].concat(
          IMG_FX_MODES.map((m) => ({ v: m.v, label: m.label, describe: m.describe + '仅本站生效。' }))
        ),
        () => (getOv().imgFxMode || ''),
        (v) => {
          if (v) {
            getOv().imgFxMode = v;
          } else {
            delete getOv().imgFxMode;
          }
          savePrefs();
          window.__svi_image_engine?.clearCacheAndRescan();
        });
      sec.appendChild(siteFxRow.row);
      this.siteRowSyncs.push(siteFxRow.sync);

      // —— 元素级规则 (v3.3: 站点黑白名单之外的精细控制) ——
      //   v6.4 R2b: 由 listEditor 控件承载 (此前是本区块手写的表单 + 列表刷新两处 DOM)。
      //   形状 (字段顺序 / 文案 / 只读行的分段) 与设置页**同一份声明**, 行为由调用点注入。
      const erCtl = SviControls.listEditor(
        '元素级规则',
        '按元素特征强制反色或保持原色，优先于自动判断与学习规则',
        {
          formCls: 'svi-er-form',
          addLabel: '添加规则',
          emptyText: '暂无元素规则 —— 添加后对匹配元素强制生效。',
          getList: () => (Array.isArray(state.elementRules) ? state.elementRules : []),
          fields: [
            { key: 'scope', kind: 'select', value: 'site', options: [['site', '本站'], ['all', '全部站点']] },
            { key: 'action', kind: 'select', value: 'invert', options: [['invert', '强制反色'], ['protect', '保持原色'], ['recolor', '局部改色']] },
            { key: 'selector', kind: 'text', placeholder: '元素特征，如 .ad-banner' },
          ],
          display: [
            { key: 'pattern', cls: 'svi-learned-action', alias: { '*': '全部站点' } },
            { key: 'selector', cls: 'svi-learned-stem', titleKey: 'selector' },
            { key: 'action', cls: 'svi-learned-action', alias: { invert: '反色', protect: '保护', recolor: '改色' }, aliasCls: { protect: 'protect', recolor: 'recolor' } },
          ],
          onAdd: (values) => {
            const selector = String(values.selector || '').trim();
            if (!selector) {
              showToast('请先填写元素特征');
              return false;
            }
            const pattern = values.scope === 'all' ? '*' : host;
            const action = values.action === 'protect' ? 'protect' : (values.action === 'recolor' ? 'recolor' : 'invert');
            const list = Array.isArray(state.elementRules) ? state.elementRules : (state.elementRules = []);
            if (list.some((r) => r && r.pattern === pattern && r.selector === selector && r.action === action)) {
              showToast('该元素规则已存在');
              return false;
            }
            list.push({ id: hash32(pattern + '|' + selector + '|' + action + '|' + Date.now()), pattern, selector, action, note: '', createdAt: Date.now() });
            if (list.length > 200) state.elementRules = list.slice(-200);
            savePrefs();
            window.__svi_image_engine?.clearCacheAndRescan();
            try {
              const bgEng = window.__svi && window.__svi.engines ? window.__svi.engines.bgImage : null;
              if (bgEng && typeof bgEng.sweep === 'function') bgEng.sweep();
            } catch (e) { /* ignore */ }
            showToast('元素规则已添加');
            return true;
          },
          onRemove: (idx) => {
            const list = Array.isArray(state.elementRules) ? state.elementRules : [];
            list.splice(idx, 1);
            savePrefs();
            window.__svi_image_engine?.clearCacheAndRescan();
            try {
              const bgEng = window.__svi && window.__svi.engines ? window.__svi.engines.bgImage : null;
              if (bgEng && typeof bgEng.sweep === 'function') bgEng.sweep();
            } catch (e) { /* ignore */ }
          },
        });
      this.elementRulesCtl = erCtl;
      sec.appendChild(erCtl.row);

      // —— 学习规则 (v3.3 由独立「智能」区块并入; v4.0 站点名单移入全局页签) ——
      const learnTitle = document.createElement('div');
      learnTitle.className = 'svi-sub-title';
      learnTitle.textContent = '学习规则';
      sec.appendChild(learnTitle);

      const seedRow = SviControls.toggleRow('内置种子规则', '内置站点规则库作为兜底层，学习规则优先于它',
        () => state.rulesEnabled !== false,
        (v) => {
          state.rulesEnabled = v;
          savePrefs();
        });
      sec.appendChild(seedRow.row);
      this.siteRowSyncs.push(seedRow.sync);

      const learnRow = SviControls.sliderRow('学习命中阈值', '同一特征手动修正达此次数后自动生效', () => state.learnHits, (n) => {
        state.learnHits = Math.round(n);
        savePrefs();
      }, 2, 6, 1, '次');
      sec.appendChild(learnRow.row);
      this.siteRowSyncs.push(learnRow.sync);

      sec.appendChild(SviControls.infoLine('本站已学习规则（Alt+点击修正积累）：').row);

      this.smartRulesBox = document.createElement('div');
      sec.appendChild(this.smartRulesBox);

      this.smartHint = SviControls.infoLine('');
      sec.appendChild(this.smartHint.row);
      this.refreshSmartSection();

      // 内置规则摘要
      this.ruleSummary = document.createElement('div');
      this.ruleSummary.className = 'svi-hint-line';
      sec.appendChild(this.ruleSummary);

      // 重扫本页背景按钮
      const rescanBtns = SviControls.btnRow([{
        icon: 'refresh', label: '重扫本页背景',
        onClick: () => {
          const engine = window.__svi && window.__svi.engines ? window.__svi.engines.bgReplace : null;
          if (engine && engine.active) {
            engine.rescan();
            showToast('已重扫本页背景');
          } else {
            showToast('背景替换未开启');
          }
        },
      }]);
      sec.appendChild(rescanBtns.row);

      return sec;
    }

    // v3.3 元素级规则列表刷新 —— v6.4 R2b 起由 listEditor 控件自持渲染
    //   (只读行的分段形状与设置页同一份声明; 存储层字符串一律 textContent, XSS 加固不变)
    refreshElementRules() {
      if (this.elementRulesCtl) this.elementRulesCtl.sync();
    }

    refreshSiteSection() {
      const host = profileKey();
      const profile = getSiteProfile();
      const hostEl = document.getElementById('svi-site-host');
      if (hostEl) hostEl.textContent = '当前站点: ' + host;
      for (const s of this.siteRowSyncs || []) {
        try { s(); } catch (e) { /* ignore */ }
      }
      if (this.ruleSummary) {
        const r = profile.builtin;
        const ovNote = profile.overridePattern ? ' · 已应用本站自定义覆盖' : '';
        if (r) {
          this.ruleSummary.textContent = '';
          const b = document.createElement('b');
          b.textContent = r.name;
          // v6.4 R2d: 文本片段走 h('span', {text}) 而不是 createTextNode —— 面板侧的文本拼装
          //   统一到同一个构造点 (createTextNode 只在 h 内部出现一次), 少一类桩差异。
          this.ruleSummary.append(
            SviControls.h('span', { text: '内置规则: ' }),
            b,
            SviControls.h('span', { text: ` · 保护选择器 ${r.protect.length} · 强制反色 ${r.forceInvert.length} · 背景图选择器 ${r.bgImageSelectors.length}${ovNote}` })
          );
        } else {
          this.ruleSummary.textContent = `内置规则: 无 (通用智能检测)${ovNote}`;
        }
      }
    }

    // ==========================================
    // v2.0 模态区块: 原色屏蔽 (经 SviControls 控件库重建)
    // ==========================================
    buildShieldSection() {
      const sec = SviControls.section('原色屏蔽', '这些颜色永不转换', 'svi-sec-shield');

      // v6.4 R2b: 由 colorList 控件承载 (此前是本区块手写的色卡列表 + 添加表单两处 DOM)。
      //   增 / 删都交回**整份新列表**, 调用点负责落盘与重扫 —— 控件不碰存储。
      const ctl = SviControls.colorList(
        '屏蔽列表',
        '加入列表的原始颜色永不转换，背景替换与图片反色都会跳过，适合保护品牌色与警示色',
        () => (Array.isArray(state.shieldColors) ? state.shieldColors : []),
        (next) => {
          state.shieldColors = next;
          savePrefs();
          window.__svi_image_engine?.clearCacheAndRescan();
        },
        { addLabel: '添加屏蔽颜色', emptyText: '暂无屏蔽颜色' });
      this.shieldCtl = ctl;
      sec.add(ctl);
      return sec.el;
    }

    refreshShieldSection() {
      if (this.shieldCtl) this.shieldCtl.sync();
    }

    // ==========================================
    // v3.1 R3 模态区块: 当前页媒体 (列出/反色/定位被遮挡无法点击的媒体)
    // 列表按需采集 (点击按钮触发, 启动零开销); 行内数据一律 textContent (XSS 加固)
    // ==========================================
    buildMediaSection() {
      const sec = SviControls.section('当前页媒体 / 已处理', '排查被改动的媒体，并逐项还原或固化规则', 'svi-sec-media', 'layers');
      this.mediaShownCount = 200;
      this.mediaView = this.mediaView || 'processed'; // v5.2: 默认「已处理」视图

      // v5.2 双视图切换 (「全部媒体」= v3.1 原行为, 原样保留不回归)
      sec.add(SviControls.btnRow([
        { icon: 'list', label: '已处理', onClick: () => { this.mediaView = 'processed'; this.mediaShownCount = 200; this.refreshMediaSection(); } },
        { icon: 'layers', label: '全部媒体', onClick: () => { this.mediaView = 'all'; this.mediaShownCount = 200; this.refreshMediaSection(); } },
      ]));

      sec.add(SviControls.btnRow([
        {
          icon: 'refresh', label: '采集/刷新列表',
          onClick: () => {
            this.mediaShownCount = 200;
            this.refreshMediaSection();
            showToast(this.mediaView === 'all' ? '已采集当前页媒体' : '已刷新已处理列表');
          },
        },
        {
          icon: 'undo', label: '全部还原',
          onClick: () => {
            // v5.2: 撤销栈内全部回退 (不触碰手动结论 —— undoEntry 经仲裁, 手动仍占优)
            const n = undoLast(undoMax());
            this.refreshMediaSection();
            showToast(n ? ('已还原 ' + n + ' 项') : '没有可还原的记录');
          },
        },
        {
          icon: 'block', label: '本站不自动反色图片',
          onClick: () => {
            const ov = (state.siteOverrides = state.siteOverrides || {});
            const key = profileKey();
            const cur = ov[key] && typeof ov[key] === 'object' ? ov[key] : {};
            cur.imageInvert = false;
            ov[key] = cur;
            savePrefs();
            try { window.__svi_image_engine && window.__svi_image_engine.clearCacheAndRescan(); } catch (e) { /* ignore */ }
            showToast('本站已不再自动反色图片（仍可 Alt+点击单独反色）');
          },
        },
      ]));

      this.mediaListBox = document.createElement('div');
      sec.el.appendChild(this.mediaListBox);

      this.mediaSummary = SviControls.infoLine('');
      sec.add(this.mediaSummary);

      // 首次构建只渲染空态 (惰性采集, 避免启动时全页样式扫描)
      const empty = document.createElement('div');
      empty.className = 'svi-hint-line';
      empty.textContent = '尚未刷新 —— 点上方「采集/刷新列表」列出内容。'
        + '「已处理」= 脚本本次会话改过什么（含原因与一键固化）；「全部媒体」= 页面上有什么。';
      this.mediaListBox.appendChild(empty);
      return sec.el;
    }

    // 媒体状态文本: 已反色 / 原样 / 跳过:原因 (决策快照驱动)
    mediaStateText(el) {
      try {
        if (el.getAttribute('data-svi-fx') && el.getAttribute('data-svi-fx-off') !== 'true') return '已反色 (特效)';
        if (el.getAttribute('data-svi-fx-off') === 'true') return '已还原 (杀停)';
        if (el.getAttribute('data-svi-inverted') === 'true') return '已反色';
        if (el.getAttribute('data-svi-bginv') === 'true') return '已反色';
        if (el.dataset && el.dataset.sviPoster === 'light' && !el.classList.contains('svi-playing')) return '已反色 (海报)';
        const src = getMediaSrc(el);
        const engine = window.__svi_image_engine;
        const d = (src && engine) ? engine.decisionBySrc.get(src) : null;
        if (d && d.verdict === 'skip') return '跳过:' + (SKIP_REASON_ZH[d.reason] || d.reason);
        if (d && d.verdict === 'keep' && d.reason === 'masked-dark') return '原样 (遮罩已暗)'; // v4.6: 遮罩上下文否决可审计
        if (d && d.verdict === 'keep') return '原样';
        if (el.hasAttribute && el.hasAttribute('data-svi-failed')) return '分析失败 (待重试)';
        return '未处理';
      } catch (e) {
        return '未知';
      }
    }

    // 采集当前页媒体 (预算 400): img/video/canvas/svg/image/input-image + 背景图元素 + Shadow DOM
    collectPageMedia(budget) {
      const cap = budget || 400;
      const seen = new Set();
      const out = [];
      const push = (el, type) => {
        try {
          if (!el || el.nodeType !== 1 || seen.has(el) || out.length >= cap) return;
          seen.add(el);
          out.push({ el, type });
        } catch (e) { /* ignore */ }
      };
      try {
        const root = document.body || document.documentElement;
        if (!root || !root.querySelectorAll) return out;
        root.querySelectorAll('img, video, canvas, svg, image, input[type="image" i]').forEach((el) => {
          push(el, String(el.tagName).toLowerCase());
        });
        root.querySelectorAll('[data-svi-bginv]').forEach((el) => push(el, 'bg'));
        // 背景图候选: 复用 BgImageEngine 的候选选择器 + 计算样式确认
        // (样式扫描有界: 最多检 1500 个候选, 对齐 BgImageEngine 的 sweep 预算)
        const bgEng = window.__svi && window.__svi.engines ? window.__svi.engines.bgImage : null;
        if (bgEng && typeof bgEng.candidateSelector === 'function') {
          try {
            const styleScanCap = 1500;
            let styleScanned = 0;
            root.querySelectorAll(bgEng.candidateSelector()).forEach((el) => {
              if (el.nodeType !== 1) return;
              if (styleScanned >= styleScanCap || out.length >= cap) return;
              styleScanned++;
              let bg = '';
              try { bg = window.getComputedStyle(el).backgroundImage || ''; } catch (e) { return; }
              if (bg && bg.indexOf('url(') !== -1) push(el, 'bg');
            });
          } catch (e) { /* ignore */ }
        }
        ShadowDomRegistry.forEachRoot((sr) => {
          try {
            sr.querySelectorAll('img, video, canvas, svg, image, input[type="image" i]').forEach((el) => {
              push(el, String(el.tagName).toLowerCase());
            });
          } catch (e) { /* ignore */ }
        });
      } catch (e) { /* ignore */ }
      return out;
    }

    buildMediaRow(item) {
      const el = item.el;
      const row = document.createElement('div');
      row.className = 'svi-media-row';

      const type = document.createElement('span');
      type.className = 'svi-media-type';
      const TYPE_ZH = { img: '图片', video: '视频', canvas: '画布', svg: '矢量图', image: '矢量图', input: '输入图', bg: '背景图' };
      type.textContent = TYPE_ZH[item.type] || item.type;

      const size = mediaClientSize(el);
      let src = '';
      try { src = getMediaSrc(el) || ''; } catch (e) { src = ''; }
      if (!src && el.getAttribute) {
        try { src = (el.getAttribute('style') || '').slice(0, 60); } catch (e) { src = ''; }
      }
      src = String(src).replace(/^data:[^,]*/, 'data:…');
      if (src.length > 36) src = src.slice(0, 36) + '…';

      const meta = document.createElement('span');
      meta.className = 'svi-media-meta';
      meta.textContent = size[0] + '×' + size[1] + ' · ' + src; // URL/样式来自页面 → textContent (XSS 加固)

      const stateText = this.mediaStateText(el);
      const state = document.createElement('span');
      state.className = 'svi-media-state'
        + (stateText.indexOf('已反色') === 0 ? ' inverted' : '')
        + (stateText.indexOf('跳过') === 0 ? ' skipped' : '');
      state.textContent = stateText;

      const actions = document.createElement('span');
      actions.className = 'svi-media-actions';
      const toggleBtn = document.createElement('button');
      toggleBtn.className = 'svi-mini-btn';
      toggleBtn.textContent = stateText.indexOf('已反色') === 0 ? '复原' : '反色';
      toggleBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const engine = window.__svi_image_engine;
        if (engine && engine.toggleMediaOverride(el)) {
          this.refreshMediaSection();
        } else {
          showToast('该媒体暂不支持切换 (可尝试 定位 后 Alt+点击)');
        }
      });
      const locateBtn = document.createElement('button');
      locateBtn.className = 'svi-mini-btn';
      locateBtn.textContent = '定位';
      locateBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        this.locateMedia(el);
      });
      actions.append(toggleBtn, locateBtn);

      row.append(type, meta, state, actions);
      row._sviTarget = el; // 调试/测试句柄 (JS 属性, 非 DOM 特性, 不入序列化)
      return row;
    }

    refreshMediaSection() {
      if (!this.mediaListBox) return;
      // v5.2: 双视图路由 —— 「已处理」(默认) / 「全部媒体」(v3.1 原行为)
      if (this.mediaView === 'processed') { this.refreshProcessedSection(); return; }
      this.mediaListBox.textContent = '';
      const items = this.collectPageMedia(400);
      if (!items.length) {
        const empty = document.createElement('div');
        empty.className = 'svi-hint-line';
        empty.textContent = '本页未检测到媒体元素。';
        this.mediaListBox.appendChild(empty);
        if (this.mediaSummary) this.mediaSummary.setText('共 0 个媒体');
        return;
      }
      const shown = items.slice(0, Math.max(1, this.mediaShownCount || 200));
      for (const item of shown) {
        this.mediaListBox.appendChild(this.buildMediaRow(item));
      }
      if (items.length > shown.length) {
        const moreBtn = document.createElement('button');
        moreBtn.className = 'svi-mini-btn';
        moreBtn.textContent = '加载更多 (剩余 ' + (items.length - shown.length) + ' 个)';
        moreBtn.addEventListener('click', () => {
          this.mediaShownCount += 200;
          this.refreshMediaSection();
        });
        this.mediaListBox.appendChild(moreBtn);
      }
      if (this.mediaSummary) {
        this.mediaSummary.setText('共 ' + items.length + ' 个媒体' + (items.length > shown.length ? ' (已显示前 ' + shown.length + ' 个)' : '') + ' · 状态随决策实时变化');
      }
    }

    // ==========================================
    // v5.2「已处理」视图 (任务 v5-2 R3 / R4)
    //   与「全部媒体」的本质区别: 这里列的是"脚本本次会话改了什么", 不是"页面上有什么"。
    //   每项可 切换(反退) / 定位 / 固化规则 —— 用户不必回到页面上寻找出问题的那张图。
    // ==========================================
    refreshProcessedSection() {
      if (!this.mediaListBox) return;
      this.mediaListBox.textContent = '';
      processedLog.prune();
      // v5.2: 复检改判的条目在 5s 内置顶 (让"脚本自己发现反错了"这件事可见)
      const now = Date.now();
      const items = processedLog.items.slice().reverse(); // 时间倒序 (最新在上)
      items.sort((a, b) => {
        const ra = (a.rechecked && now - (a.recheckedAt || 0) < 5000) ? 1 : 0;
        const rb = (b.rechecked && now - (b.recheckedAt || 0) < 5000) ? 1 : 0;
        return rb - ra; // 稳定排序: 同组保持时间倒序
      });
      if (!items.length) {
        const empty = document.createElement('div');
        empty.className = 'svi-hint-line';
        empty.textContent = '本次会话尚未处理任何元素。脚本自动处理、Alt+点击、Alt+Shift+点击（屏蔽）、Alt+M（遮罩）都会出现在这里。';
        this.mediaListBox.appendChild(empty);
        if (this.mediaSummary) this.mediaSummary.setText('已处理 0 项 · 可撤销 ' + undoStack.items.length + ' 项');
        return;
      }
      const shown = items.slice(0, Math.max(1, this.mediaShownCount || 200));
      for (const e of shown) this.mediaListBox.appendChild(this.buildProcessedRow(e));
      if (items.length > shown.length) {
        const moreBtn = document.createElement('button');
        moreBtn.className = 'svi-mini-btn';
        moreBtn.textContent = '加载更多 (剩余 ' + (items.length - shown.length) + ' 项)';
        moreBtn.addEventListener('click', () => {
          this.mediaShownCount += 200;
          this.refreshProcessedSection();
        });
        this.mediaListBox.appendChild(moreBtn);
      }
      if (this.mediaSummary) {
        this.mediaSummary.setText('已处理 ' + items.length + ' 项 · 可撤销 ' + undoStack.items.length + ' 项'
          + (items.length > shown.length ? ' (已显示前 ' + shown.length + ' 项)' : '')
          + ' · 「固化」= 写成本站规则立即生效');
      }
    }

    buildProcessedRow(entry) {
      const el = entry.el;
      const row = document.createElement('div');
      row.className = 'svi-media-row';

      const ACT_ZH = {
        invert: '反色', bgInvert: '背景反色', hide: '屏蔽', mask: '遮罩', dim: '压暗',
        keep: '保持', peek: '悬停复原',
      };
      const type = document.createElement('span');
      type.className = 'svi-media-type';
      type.textContent = ACT_ZH[entry.actionId] || entry.actionId || '—';

      let src = String(entry.src || '').replace(/^data:[^,]*/, 'data:…');
      if (src.length > 26) src = src.slice(0, 26) + '…';
      let when = '';
      try { when = new Date(entry.at).toLocaleTimeString(); } catch (e) { when = ''; }

      const meta = document.createElement('span');
      meta.className = 'svi-media-meta';
      // 选择器与 URL 均来自页面 → textContent (XSS 加固, 绝不 innerHTML)
      meta.textContent = (entry.stem || '(无可用选择器)') + ' · ' + when + (src ? ' · ' + src : '');

      const state = document.createElement('span');
      state.className = 'svi-media-state';
      const rzh = REASON_ZH[entry.reason] || entry.reason || '未知';
      const rechecked = entry.rechecked && (Date.now() - (entry.recheckedAt || 0)) < 5000;
      state.textContent = rechecked ? ('已复检改判 · 原为 ' + rzh) : rzh;

      const actions = document.createElement('span');
      actions.className = 'svi-media-actions';

      const undoBtn = document.createElement('button');
      undoBtn.className = 'svi-mini-btn';
      undoBtn.textContent = '还原';
      undoBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        undoEntry(entry); // 与 Alt+Z 同一路径 (反事实回退, 手动结论仍占优)
        const i = processedLog.items.indexOf(entry);
        if (i >= 0) processedLog.items.splice(i, 1);
        const j = undoStack.items.indexOf(entry);
        if (j >= 0) undoStack.items.splice(j, 1);
        this.refreshProcessedSection();
      });

      const locateBtn = document.createElement('button');
      locateBtn.className = 'svi-mini-btn';
      locateBtn.textContent = '定位';
      locateBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        this.locateMedia(el);
      });

      const fixBtn = document.createElement('button');
      fixBtn.className = 'svi-mini-btn';
      fixBtn.textContent = '固化';
      fixBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        this.fixRuleFor(entry);
      });

      actions.append(undoBtn, locateBtn, fixBtn);
      row.append(type, meta, state, actions);
      row._sviTarget = el;
      return row;
    }

    // 固化: 把这次处理的结论写成本站规则并**立即生效** (hits 直接抬到 learnHits, 不必再点 2 次)
    fixRuleFor(entry) {
      try {
        const el = entry.el;
        if (!el || !el.isConnected) { showToast('该元素已不在页面上，无法固化'); return; }
        const action = entry.actionId === 'hide' ? 'hide' : (entry.actionId === 'mask' ? 'mask' : 'protect');
        const rule = ruleLearner.record(profileKey(), el, action, true);
        if (!rule) { showToast('固化失败：该元素没有可用的选择器'); return; }
        const label = { hide: '永久屏蔽', mask: '遮罩', protect: '永不反色' }[action] || action;
        showToast('已固化「' + label + '」· 立即生效（可在 本站规则 里删除）');
        this.refreshProcessedSection();
      } catch (e) {
        showToast('固化失败');
      }
    }

    // 定位: scrollIntoView 居中 + 1.2s 描边闪烁 (仅 outline, 绝不改布局)
    locateMedia(el) {
      try {
        if (!el || el.nodeType !== 1) return;
        if (typeof el.scrollIntoView === 'function') {
          el.scrollIntoView({ block: 'center', behavior: 'smooth' });
        }
        el.classList.add('svi-locate-flash');
        setTimeout(() => {
          try { el.classList.remove('svi-locate-flash'); } catch (e) { /* ignore */ }
        }, 1200);
      } catch (e) { /* ignore */ }
    }

    async copyStatsJson() {
      const text = JSON.stringify(StatsManager.exportJson(), null, 2);
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(text);
          showToast('统计已复制到剪贴板');
          return;
        }
        throw new Error('clipboard unavailable');
      } catch (e) {
        try {
          const ta = document.createElement('textarea');
          ta.value = text;
          document.body.appendChild(ta);
          ta.select();
          document.execCommand('copy');
          document.body.removeChild(ta);
          showToast('统计已复制到剪贴板');
        } catch (e2) {
          showToast('复制失败, 请使用下载统计');
        }
      }
    }

    downloadStatsJson() {
      if (downloadJsonFile('svi-stats-' + new Date().toISOString().slice(0, 10) + '.json', StatsManager.exportJson())) {
        showToast('统计文件已开始下载');
      } else {
        showToast('下载失败');
      }
    }

    openSettingsModal() {
      this.modalMask.classList.add('show');
      this.panel.classList.remove('show');
      if (this.modalControls) this.modalControls.syncAll();
      this.refreshSiteSection();
      this.refreshElementRules();
      this.refreshShieldSection();
      this.refreshDataSection();
      this.refreshSmartSection();
      // v5.3: 元素动作区块的诊断行必须在打开时刷新 —— 否则会停留在构建时的旧值
      // (与 v4.5 修过的"设置行不回显"是同一类缺陷)
      this.refreshActionsSection();
      this.refreshPendingDiag();
      // 当前页媒体列表保持惰性 (设计: 点击「采集/刷新列表」按钮才全页扫描, 打开面板零开销)
      this.updateStatusBadge();
    }

    closeSettingsModal() {
      this.modalMask.classList.remove('show');
    }

    // Step B (R1): 可选 force 参 —— 不传保持"点药丸切换"语义; 传 false = 显式关闭
    //   (关闭按钮 / Esc 路径用), 传 true = 显式打开。既有无参调用点行为不变。
    togglePanel(force) {
      const show = force === undefined ? !this.panel.classList.contains('show') : !!force;
      this.panel.classList.toggle('show', show);
      if (show) {
        this.updateStatusBadge();
      }
    }

    updateStatusBadge() {
      if (!this.statusBadge || !this.stateMachine) return;
      const sm = this.stateMachine;
      const isCors = sm.detector ? sm.detector.isCorsRestricted : true;

      this.dot.className = 'svi-status-dot';
      this.statusBadge.className = 'svi-card-status-badge';

      if (isCors) {
        this.dot.classList.add('cors-warn');
        this.statusBadge.classList.add('yellow');
        this.statusBadge.textContent = '跨域视频手动';
      } else if (state.autoDetect) {
        if (runtime.invertActive) {
          this.dot.classList.add('active-auto');
          this.statusBadge.classList.add('green');
          this.statusBadge.textContent = runtime.userRejectedScene ? '手动反色中' : '智能白底反色中';
        } else {
          this.statusBadge.textContent = runtime.userRejectedScene ? '人工保持原样' : '正常画面感知中';
        }
      } else {
        if (runtime.invertActive) {
          this.dot.classList.add('active-manual');
          this.statusBadge.classList.add('blue');
          this.statusBadge.textContent = '手动反色开启';
        } else {
          this.statusBadge.textContent = '反色已关闭';
        }
      }

      if (this.modalPerf && sm.detector && sm.detector.lastDurationMs > 0) {
        this.modalPerf.textContent = '';
      this.modalPerf.appendChild(SviControls.icon('bolt', '', 'svi-btn-icon'));
      this.modalPerf.appendChild(SviControls.h('span', { text: `探测单次耗时: ~${sm.detector.lastDurationMs.toFixed(3)}ms (极致无感)` }));
      }
    }

    // ===== v4.0: 站点电源 / 页签 / 能力卡片 (全部热生效) =====
    setSitePower(v) {
      const host = profileKey();
      const ov = state.siteOverrides[host] || (state.siteOverrides[host] = {});
      ov.enabled = v;
      savePrefs();
      evaluateSitePower(); // 引擎层热切换 (含胶囊折叠/恢复与重启)
      this.refreshPowerUi();
      this.refreshCapCards();
      this.syncVisuals();
      showToast(v ? '本站反色已开启 (热生效)' : '本站反色已停用 (热生效)');
    }

    // v6.4: 清除本站覆盖（本站三态项全部回到「继承」）。
    // 与面板里把三态项循环回继承时是**同一处状态操作**（`delete state.siteOverrides[host]` +
    // savePrefs + 热应用），故语义不分叉；popup 的「清除本站覆盖」复用它。
    resetSiteOverrides() {
      const host = profileKey();
      let had = false;
      try {
        if (state.siteOverrides && Object.prototype.hasOwnProperty.call(state.siteOverrides, host)) {
          delete state.siteOverrides[host];
          had = true;
        }
      } catch (e) { /* ignore */ }
      if (had) {
        savePrefs();
        evaluateSitePower();
        try { updateImageFilterCss(); } catch (e) { /* ignore */ }
        try { window.__svi_image_engine && window.__svi_image_engine.clearCacheAndRescan(); } catch (e) { /* ignore */ }
        this.refreshPowerUi();
        try { this.refreshCapCards(); } catch (e) { /* ignore */ }
        try { this.syncVisuals(); } catch (e) { /* ignore */ }
      }
      return had;
    }

    setSiteOffState(off) {
      this.siteOff = off;
      if (this.root) this.root.classList.toggle('svi-site-off', off);
      try {
        if (this.pill) {
          this.pill.title = off ? '本站反色已停用，点击恢复' : '反色控制面板';
          this.pill.setAttribute('aria-label', off ? '本站反色已停用，点击恢复' : '反色控制面板开关');
        }
      } catch (e) { /* ignore */ }
    }

    refreshPowerUi() {
      let on = true;
      try { on = getSiteProfile().enabled !== false && scheduleActiveNow(); } catch (e) { /* ignore */ }
      if (this.powerSwitch) {
        this.powerSwitch.classList.toggle('on', on);
        this.powerSwitch.setAttribute('aria-checked', on ? 'true' : 'false');
      }
      if (this.powerStatus) {
        let text = on ? '反色运行中 · 关闭立即热生效' : '本站已停用 · 开启立即热生效';
        try {
          if (getSiteProfile().enabled !== false && !scheduleActiveNow()) {
            text = '定时模式: 当前时段已停用 · 可在全局页签调整';
          }
        } catch (e) { /* ignore */ }
        this.powerStatus.textContent = text;
      }
    }

    buildPowerBanner() {
      const banner = document.createElement('div');
      banner.className = 'svi4-power';
      const info = document.createElement('div');
      info.className = 'svi4-power-info';
      const hostEl = document.createElement('div');
      hostEl.className = 'svi4-host';
      let hostStr = '当前站点';
      try { hostStr = profileKey() || '本地文件'; } catch (e) { /* ignore */ }
      hostEl.textContent = hostStr;
      const statusEl = document.createElement('div');
      statusEl.className = 'svi4-power-status';
      this.powerStatus = statusEl;
      info.append(hostEl, statusEl);
      const sw = document.createElement('button');
      sw.className = 'svi4-switch';
      sw.setAttribute('role', 'switch');
      sw.title = '本站电源: 热生效';
      sw.addEventListener('click', () => {
        this.setSitePower(getSiteProfile().enabled === false);
      });
      this.powerSwitch = sw;
      banner.append(info, sw);
      this.refreshPowerUi();
      return banner;
    }

    switchTab(key) {
      this.activeTab = key === 'global' ? 'global' : 'site';
      if (this.sitePanelEl && this.globalPanelEl) {
        this.sitePanelEl.style.display = this.activeTab === 'site' ? '' : 'none';
        this.globalPanelEl.style.display = this.activeTab === 'global' ? '' : 'none';
      }
      for (const k of Object.keys(this.tabBtns)) {
        this.tabBtns[k].classList.toggle('active', k === this.activeTab);
      }
    }

    triStateOf(key) {
      let v;
      try { v = (state.siteOverrides[profileKey()] || {})[key]; } catch (e) { /* ignore */ }
      if (v === true) return 'on';
      if (v === false) return 'off';
      return 'inherit';
    }

    buildCapabilityCards() {
      const defs = [
        { key: 'imageInvert', icon: 'image', name: '图片反色' },
        { key: 'videoInvert', icon: 'video', name: '视频反色' },
        { key: 'bgReplace', icon: 'moon', name: '背景替换' },
      ];
      const grid = document.createElement('div');
      grid.className = 'svi4-cards';
      this.capCards = {};
      for (const d of defs) {
        const card = document.createElement('button');
        card.className = 'svi4-card';
        card.title = '点击切换: 跟随全局 → 本站强制开 → 本站强制关 (热生效)';
        // v6.4 R2d: 图标走同一处实现 (SviControls.icon); 图标名不认识时退化为纯文字卡片
        const icon = SviControls.icon(d.icon, '', 'svi4-card-icon') || document.createElement('span');
        const name = document.createElement('span');
        name.className = 'svi4-card-name';
        name.textContent = d.name;
        const stateEl = document.createElement('span');
        stateEl.className = 'svi4-card-state';
        card.append(icon, name, stateEl);
        card.addEventListener('click', () => this.cycleTriState(d.key));
        this.capCards[d.key] = stateEl;
        grid.appendChild(card);
      }
      this.refreshCapCards();
      return grid;
    }

    cycleTriState(key) {
      const host = profileKey();
      const ov = state.siteOverrides[host] || (state.siteOverrides[host] = {});
      const cur = this.triStateOf(key);
      if (cur === 'inherit') ov[key] = true;
      else if (cur === 'on') ov[key] = false;
      else delete ov[key];
      if (!Object.keys(ov).length) delete state.siteOverrides[host];
      savePrefs();
      // 热应用对应引擎 (profile 已随 prefsRevision 重解析)
      try {
        if (key === 'imageInvert') {
          updateImageFilterCss();
          window.__svi_image_engine && window.__svi_image_engine.clearCacheAndRescan();
        } else if (key === 'bgReplace') {
          applyPageDarkForSite(getSiteProfile().bgReplace === true);
        } else if (key === 'videoInvert' && getSiteProfile().videoInvert === false && runtime.invertActive) {
          const hil = window.__svi && window.__svi.engines ? window.__svi.engines.hil : null;
          if (hil) {
            runtime.invertActive = false;
            try {
              const cv = hil.probe && hil.probe.currentVideo;
              if (cv && hil.timeline) hil.timeline.recordEnd(cv);
            } catch (e) { /* ignore */ }
            try {
              const cv2 = hil.probe && hil.probe.currentVideo;
              if (cv2) {
                cv2.style.removeProperty('filter');
                cv2.style.removeProperty('transition');
              }
            } catch (e) { /* ignore */ }
            this.syncVisuals();
          }
        }
      } catch (e) { /* ignore */ }
      this.refreshCapCards();
    }

    refreshCapCards() {
      for (const [key, stateEl] of Object.entries(this.capCards)) {
        const st = this.triStateOf(key);
        const card = stateEl.parentElement;
        card.classList.remove('st-on', 'st-off');
        let eff = false;
        try {
          const p = getSiteProfile();
          if (key === 'imageInvert') eff = p.imageInvert !== false;
          else if (key === 'videoInvert') eff = p.videoInvert !== false;
          else eff = p.bgReplace === true;
        } catch (e) { /* ignore */ }
        if (st === 'on') {
          card.classList.add('st-on');
          stateEl.textContent = '本站强制开';
        } else if (st === 'off') {
          card.classList.add('st-off');
          stateEl.textContent = '本站强制关';
        } else {
          stateEl.textContent = eff ? '跟随全局 · 开' : '跟随全局 · 关';
        }
      }
    }

    // v4.1: 全局页签的字体与可读性 (全部热生效)
    buildReadabilitySection() {
      const sec = document.createElement('div');
      sec.className = 'svi-modal-section';
      sec.id = 'svi-sec-readability';

      sec.appendChild(SviControls.sectionTitle('字体与可读性', 'font'));

      const fontRow = SviControls.toggleRow('字体覆盖', '全站强制使用所选字体，代码块与图标不受影响',
        () => state.fontOverride === true,
        (v) => {
          state.fontOverride = v;
          savePrefs();
          updateFontCss();
        });
      sec.appendChild(fontRow.row);
      this.rowSyncs.push(fontRow.sync);

      const famRow = SviControls.selectRow('字体风格', '字体覆盖开启时使用的字体族',
        [
          { v: 'sans', label: '无衬线', describe: '系统默认无衬线，界面最清晰。' },
          { v: 'serif', label: '衬线', describe: '宋体质感，适合长文阅读。' },
          { v: 'mono', label: '等宽', describe: '等宽字体，代码风格。' },
          { v: 'rounded', label: '圆体', describe: '圆滑字形，柔和护眼。' },
        ],
        () => state.fontFamilyPreset || 'sans',
        (v) => {
          state.fontFamilyPreset = v;
          savePrefs();
          updateFontCss();
        });
      sec.appendChild(famRow.row);
      this.rowSyncs.push(famRow.sync);

      const strokeRow = SviControls.sliderRow('文字描边', '给正文文字加细描边提升对比，0 为关闭',
        () => state.textStroke,
        (n) => {
          state.textStroke = n;
          savePrefs();
          updateFontCss();
        }, 0, 1, 0.05, 'px');
      sec.appendChild(strokeRow.row);
      this.rowSyncs.push(strokeRow.sync);

      return sec;
    }

    // v4.2 P1/P2: 全局页签的动态主题调节 (桶配色生成参数; 变更立即重扫热生效)
    buildDynamicThemeSection() {
      const sec = document.createElement('div');
      sec.className = 'svi-modal-section';
      sec.id = 'svi-sec-dynamic';

      sec.appendChild(SviControls.sectionTitle('动态主题调节', 'moon'));

      sec.appendChild(SviControls.infoLine('作用于背景替换引擎的生成配色 (非滤镜路径)；仅当本站卡片开启「背景替换」时可见效果，变更立即重扫生效。').row);

      // v5.5: 布尔 → 三档选择器 (旧值已由 loadState 无损迁移)
      const fgRow = SviControls.selectRow('加载前保护（防白闪）',
        '页面起步即铺深色底消除白闪；「元素遮罩」档另对新插入的媒体先深色占位，判定后放行。默认开启，用户脚本与扩展均在 document-start 启动',
        [
          { v: 'off', label: '关闭', describe: '不做任何加载前介入。' },
          { v: 'document', label: '文档黑底', describe: '仅文档级黑底。' },
          { v: 'media', label: '文档黑底 + 元素遮罩', describe: '另对新插入的媒体先深色占位，判定后放行（默认）。' },
        ],
        () => state.flashGuardLevel || 'media',
        (v) => {
          state.flashGuardLevel = v;
          state.flashGuard = v !== 'off'; // 派生值 (旧版本可读)
          savePrefs();
          if (v === 'off') {
            try { window.__svi && window.__svi.flashGuardOff && window.__svi.flashGuardOff(); } catch (e) { /* ignore */ }
            try { pendingMask.settleAll('level-off'); } catch (e) { /* ignore */ }
          }
          showToast(v === 'off' ? '加载前保护已关闭'
            : (v === 'media' ? '已开启元素遮罩（自下次页面加载生效）' : '已切到文档黑底'));
        });
      sec.appendChild(fgRow.row);
      this.rowSyncs.push(fgRow.sync);

      // 注意: 本方法的 sec 是**裸 div** (不是 ui.section), 必须 appendChild(x.row) ——
      // 不能用 sec.add(), 全模态窗口会构建失败 (初版踩过, bench 场景 1 立刻抓到)
      // ===== v5.5 元素遮罩 (仅 media 档生效) =====
      const gateInfo = (() => { try { return pendingMaskGate(); } catch (e) { return { armed: false, reason: '不可用' }; } })();
      this.pendingDiag = SviControls.infoLine('本站元素遮罩：'
        + (state.flashGuardLevel === 'media'
          ? (gateInfo.armed ? ('已启用（' + gateInfo.reason + '）') : ('未启用（' + gateInfo.reason + '）'))
          : '未启用（当前档位不是「文档黑底 + 元素遮罩」）'));
      sec.appendChild(this.pendingDiag.row);

      const pendRow = SviControls.toggleRow('元素遮罩（pending 遮罩）',
        'media 档下对"本站已知会反色"的新插入媒体先遮住（visibility:hidden），判定完成即放行。'
        + '三层预算兜底：总时长 / 元素数 / 单元素超时；判定失败立即放行原图。'
        + '按 Esc（有东西被遮住时）或点下方按钮可一次性显示全部并暂停本会话',
        () => state.maskPending !== false,
        (on) => {
          state.maskPending = !!on;
          savePrefs();
          if (!on) { try { pendingMask.settleAll('switch-off'); } catch (e) { /* ignore */ } }
          showToast(on ? '元素遮罩已开启（自下次页面加载生效）' : '元素遮罩已关闭（本页已全部放行）');
          this.refreshPendingDiag();
        });
      sec.appendChild(pendRow.row);
      this.rowSyncs.push(() => pendRow.sync());

      const maskBudgetRow = SviControls.sliderRow('遮罩总时长预算', '超过即全部摘罩放行（防"页面一直白/一直黑"）',
        () => state.maskBudgetMs, (v) => { state.maskBudgetMs = Math.round(v); savePrefs(); },
        200, 5000, 100, 'ms');
      sec.appendChild(maskBudgetRow.row);
      this.rowSyncs.push(() => maskBudgetRow.sync());

      const maskMaxRow = SviControls.sliderRow('遮罩元素数上限', '同时最多遮住多少个元素（超出部分不打标）',
        () => state.maskMaxElements, (v) => { state.maskMaxElements = Math.round(v); savePrefs(); },
        1, 500, 1, '个');
      sec.appendChild(maskMaxRow.row);
      this.rowSyncs.push(() => maskMaxRow.sync());

      const rateRow = SviControls.sliderRow('本站启用门 · 历史反色率', '上次在本站的反色率超过此值判定为高反色率站点（首访也会先遮罩避免白色占位）',
        () => state.siteInvertRate, (v) => { state.siteInvertRate = v; savePrefs(); },
        0.05, 0.95, 0.05, '');
      sec.appendChild(rateRow.row);
      this.rowSyncs.push(() => rateRow.sync());

      sec.appendChild(SviControls.btnRow([
        { label: '立即显示全部（并暂停本会话）', onClick: () => {
            pendingMask.escape();
            this.refreshPendingDiag();
          } },
        { label: '本站强制启用 / 取消', onClick: () => {
            const host = profileKey();
            const ov = (state.siteOverrides = state.siteOverrides || {});
            const cur = (ov[host] && typeof ov[host] === 'object') ? ov[host] : (ov[host] = {});
            cur.pendingMask = (cur.pendingMask === 'on') ? 'off' : 'on';
            savePrefs();
            showToast(cur.pendingMask === 'on' ? '本站已强制启用元素遮罩' : '本站已设为不遮');
            this.refreshPendingDiag();
          } },
      ]).row);
      this.maskStatsDiag = SviControls.infoLine('');
      sec.appendChild(this.maskStatsDiag.row);
      this.refreshPendingDiag();

      const rescanBgr = () => {
        try {
          const bgr = window.__svi && window.__svi.engines ? window.__svi.engines.bgReplace : null;
          if (bgr && typeof bgr.rescan === 'function') bgr.rescan();
        } catch (e) { /* ignore */ }
      };

      const toneRow = SviControls.selectRow('色调', '背景与边框的主题基调',
        [
          { v: 'pure-black', label: '纯黑', describe: '默认基调，纯黑背景，对比最强。' },
          { v: 'dark-gray', label: '深灰', describe: '纯黑抬升为深灰底，长时间阅读更柔和。' },
          { v: 'warm-black', label: '暖黑', describe: '低色温暖底，夜间护眼。' },
        ],
        () => state.bgTone || 'pure-black',
        (v) => {
          state.bgTone = v;
          savePrefs();
          rescanBgr();
        });
      sec.appendChild(toneRow.row);
      this.rowSyncs.push(toneRow.sync);

      const brightRow = SviControls.sliderRow('页面亮度', '动态主题生成配色的整体亮度倍率',
        () => state.bgBrightness,
        (n) => {
          state.bgBrightness = n;
          savePrefs();
          rescanBgr();
        }, 0.6, 1.4, 0.05, '倍');
      sec.appendChild(brightRow.row);
      this.rowSyncs.push(brightRow.sync);

      const contrastRow = SviControls.sliderRow('页面对比度', '动态主题生成配色的整体对比度倍率',
        () => state.bgContrast,
        (n) => {
          state.bgContrast = n;
          savePrefs();
          rescanBgr();
        }, 0.7, 1.5, 0.05, '倍');
      sec.appendChild(contrastRow.row);
      this.rowSyncs.push(contrastRow.sync);

      return sec;
    }

    // v4.2 P5: 全局页签的定时模式 (接入站点电源主闸, 跨零点热切换)
    buildSchedulerSection() {
      const sec = document.createElement('div');
      sec.className = 'svi-modal-section';
      sec.id = 'svi-sec-scheduler';

      sec.appendChild(SviControls.sectionTitle('定时模式', 'clock'));

      const hours = [];
      for (let h = 0; h < 24; h++) hours.push({ v: String(h), label: h + ' 时', describe: '' });

      const schedRow = SviControls.toggleRow('定时启停', '仅在设定时段自动启用反色，时段外自动停用 (每分钟热切换)',
        () => state.scheduleEnabled === true,
        (v) => {
          state.scheduleEnabled = v;
          savePrefs();
          evaluateSitePower();
          this.refreshPowerUi();
        });
      sec.appendChild(schedRow.row);
      this.rowSyncs.push(schedRow.sync);

      const startRow = SviControls.selectRow('开始时刻', '进入启用时段的小时',
        hours, () => String(Math.round(Number(state.scheduleStart) || 0)),
        (v) => {
          state.scheduleStart = Math.round(Number(v)) || 0;
          savePrefs();
          evaluateSitePower();
          this.refreshPowerUi();
        });
      sec.appendChild(startRow.row);
      this.rowSyncs.push(startRow.sync);

      const endRow = SviControls.selectRow('结束时刻', '退出启用时段的小时 (可跨零点)',
        hours, () => String(Math.round(Number(state.scheduleEnd) || 0)),
        (v) => {
          state.scheduleEnd = Math.round(Number(v)) || 0;
          savePrefs();
          evaluateSitePower();
          this.refreshPowerUi();
        });
      sec.appendChild(endRow.row);
      this.rowSyncs.push(endRow.sync);

      return sec;
    }

    // v4.0: 全局页签的站点名单 (自旧站点区块迁入; 变更热生效)
    buildSiteListsSection() {
      const sec = document.createElement('div');
      sec.className = 'svi-modal-section';
      sec.id = 'svi-sec-lists';

      sec.appendChild(SviControls.sectionTitle('站点名单', 'list'));

      const modeRow = SviControls.selectRow('站点管理模式', '控制脚本在哪些站点生效',
        [
          { v: 'all', label: '全部启用', describe: '所有站点默认启用。' },
          { v: 'blacklist', label: '黑名单', describe: '名单内站点停用，其余站点启用。' },
          { v: 'whitelist', label: '白名单', describe: '仅名单内站点启用，其余停用。' },
        ],
        () => state.siteMode || 'all',
        (v) => {
          state.siteMode = v;
          savePrefs();
          updateImageFilterCss();
          evaluateSitePower();
        });
      sec.appendChild(modeRow.row);
      this.modeSelect = modeRow.select;
      this.siteRowSyncs.push(modeRow.sync);

      const blackRow = SviControls.textRow(null, null, () => (state.siteBlacklist || []).join('\n'), 3, (val) => {
        const lines = val.split(/\n+/).map((s) => s.trim()).filter(Boolean);
        state.siteBlacklist = lines;
        savePrefs();
        updateImageFilterCss();
        evaluateSitePower();
      }, '黑名单域名，每行一个，如 *.163.com');
      sec.appendChild(blackRow.row);
      this.blacklistTa = blackRow.ta;
      this.siteRowSyncs.push(blackRow.sync);

      const whiteRow = SviControls.textRow(null, null, () => (state.siteWhitelist || []).join('\n'), 3, (val) => {
        const lines = val.split(/\n+/).map((s) => s.trim()).filter(Boolean);
        state.siteWhitelist = lines;
        savePrefs();
        updateImageFilterCss();
        evaluateSitePower();
      }, '白名单域名，每行一个');
      sec.appendChild(whiteRow.row);
      this.whitelistTa = whiteRow.ta;
      this.siteRowSyncs.push(whiteRow.sync);

      return sec;
    }

    syncVisuals() {
      if (this.invertBtn) {
        this.invertBtn.textContent = runtime.invertActive ? '视频:开' : '视频:关';
        this.invertBtn.classList.toggle('active', runtime.invertActive);
      }

      if (this.autoBtn) {
        this.autoBtn.textContent = state.autoDetect ? '智能:开' : '智能:关';
        this.autoBtn.classList.toggle('active', state.autoDetect);
      }

      if (this.imgBtn) {
        const imgOn = !!state.imageInvert && getSiteProfile().imageInvert !== false;
        this.imgBtn.textContent = imgOn ? '图片:开' : '图片:关';
        this.imgBtn.classList.toggle('active', imgOn);
      }

      if (this.bgBtn) {
        const bgrOn = !!getSiteProfile().bgReplace;
        this.bgBtn.textContent = bgrOn ? '背景:开' : '背景:关';
        this.bgBtn.classList.toggle('active', bgrOn);
      }

      Object.entries(this.presetBtns).forEach(([id, btn]) => {
        btn.classList.toggle('selected', state.presetId === id);
      });

      this.updateStatusBadge();
    }

    bindShortcuts() {
      window.addEventListener('keydown', (e) => {
        const tag = e.target.tagName ? e.target.tagName.toLowerCase() : '';
        if (tag === 'input' || tag === 'textarea' || e.target.isContentEditable) return;

        if (e.altKey && (e.key === 'i' || e.key === 'I')) {
          e.preventDefault();
          if (this.stateMachine) this.stateMachine.onUserToggleInvert();
        } else if (e.altKey && (e.key === 'a' || e.key === 'A')) {
          e.preventDefault();
          if (this.stateMachine) this.stateMachine.onUserToggleAuto();
        } else if (e.altKey && !e.shiftKey && (e.key === 'm' || e.key === 'M')) {
          // v5.0: Alt+M = 给「最近悬停元素」加/取消遮罩
          e.preventDefault();
          if (!actionEnabled('mask')) { showToast('遮罩未启用（设置 → 元素动作）'); return; }
          // R15 同族修复 (11-07 全类审计揪出): toggleMask 与 hoverTarget 跟踪都在引擎上
          //   （引擎 mouseover :8639 / toggleMask :8712）, UI 实例的 hoverTarget 只在构造时
          //   置 null 且从未更新 → 旧代码双层死: 永远提示"先移鼠标"; 即便有值也会在
          //   this.toggleMask 处 TypeError。改为取引擎的 hoverTarget 并显式委托。
          try {
            const eng = window.__svi_image_engine;
            const target = eng ? eng.hoverTarget : null;
            if (!target) { showToast('请先把鼠标移到目标元素上，再按 Alt+M'); return; }
            if (eng && typeof eng.toggleMask === 'function') eng.toggleMask(target);
          } catch (err) { /* ignore —— 快捷键异常不得打扰页面 */ }
        } else if (e.altKey && e.shiftKey && (e.key === 'z' || e.key === 'Z')) {
          // v5.0: Alt+Shift+Z = 恢复本页全部临时屏蔽元素
          e.preventDefault();
          // R15 同族修复: restoreAllHidden 与 sessionHidden 真表都在引擎上 —— 旧 this. 调用必 TypeError,
          //   **该快捷键自 v5.0 起从未真正生效过**。显式委托既有别名。
          try {
            const eng = window.__svi_image_engine;
            if (eng && typeof eng.restoreAllHidden === 'function') eng.restoreAllHidden();
          } catch (err) { /* ignore */ }
        } else if (e.altKey && !e.shiftKey && (e.key === 'z' || e.key === 'Z')) {
          // v5.2: Alt+Z = 撤销最近一次自动结论 (逐个回退, 可连按)
          e.preventDefault();
          if (state.undoEnabled === false) { showToast('撤销已关闭（设置 → 元素动作）'); return; }
          const done = undoLast(1);
          showToast(done ? ('已撤销 1 项 · 还可撤销 ' + undoStack.items.length + ' 项') : '没有可撤销的记录');
        }
      });
    }

    bindFullscreen() {
      const handleFullscreen = () => {
        const isFullscreen = !!(
          document.fullscreenElement ||
          document.webkitFullscreenElement ||
          document.mozFullScreenElement
        );
        // 侧边按钮始终可见: 全屏只收合面板/弹窗, 不隐藏胶囊入口
        this.root.classList.toggle('svi-hidden-fullscreen', false);
        if (isFullscreen) {
          this.panel.classList.remove('show');
          this.closeSettingsModal();
        }
      };
      document.addEventListener('fullscreenchange', handleFullscreen);
      document.addEventListener('webkitfullscreenchange', handleFullscreen);
      document.addEventListener('mozfullscreenchange', handleFullscreen);
    }

    initDraggable() {
      const el = this.root;
      const pill = this.pill;

      const setPosition = (x, y, edge) => {
        el.style.top = `${y}px`;
        if (edge === 'left') {
          el.style.left = '0px';
          el.style.right = 'auto';
          el.classList.add('left-edge');
          pill.classList.add('left-edge');
        } else {
          el.style.right = '0px';
          el.style.left = 'auto';
          el.classList.remove('left-edge');
          pill.classList.remove('left-edge');
        }
      };

      const savedY = state.pos.y || Math.round(window.innerHeight * 0.45);
      const savedEdge = state.pos.edge || 'right';
      setPosition(0, savedY, savedEdge);

      let isDragging = false;
      let startY = 0;
      let originY = 0;

      pill.addEventListener('mousedown', (e) => {
        isDragging = true;
        startY = e.clientY;
        originY = el.getBoundingClientRect().top;
        document.body.style.userSelect = 'none';

        const onMouseMove = (ev) => {
          if (!isDragging) return;
          const dy = ev.clientY - startY;
          let newY = originY + dy;
          newY = Math.max(20, Math.min(window.innerHeight - 60, newY));
          el.style.top = `${newY}px`;
        };

        const onMouseUp = (ev) => {
          if (!isDragging) return;
          isDragging = false;
          document.body.style.userSelect = '';
          document.removeEventListener('mousemove', onMouseMove);
          document.removeEventListener('mouseup', onMouseUp);

          const finalY = el.getBoundingClientRect().top;
          const finalEdge = ev.clientX < window.innerWidth / 2 ? 'left' : 'right';
          setPosition(0, finalY, finalEdge);
          state.pos = { y: finalY, edge: finalEdge };
          savePrefs();
        };

        document.addEventListener('mousemove', onMouseMove);
        document.addEventListener('mouseup', onMouseUp);
      });
    }
  }

  // ==========================================
  // 24. 启动引导 (共存握手 + 鲁棒启动 + 引擎错误隔离 + 调试句柄)
  // ==========================================

  // 共存握手 (R9-core): 存在新鲜异类认领 (插件/userscript) → 休眠启动, 杜绝双重滤镜
  if (!claimOwnership()) {
    window.__svi = {
      dormant: true,
      version: SCRIPT_VERSION,
    };
    console.info('[SmartInvert] 检测到另一实例 (userscript/插件) 已接管本页, 本实例休眠启动');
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
      if (prof.enabled === false) return;
      if (!de.dataset.sviFlashguard) {
        de.dataset.sviFlashguard = '1';
        // 文档起步即深色: 同时覆盖 html/body 与常见的白色画布容器, 绝不留下白色占位
        const st = document.createElement('style');
        st.id = 'svi-flashguard';
        st.textContent = 'html[data-svi-flashguard],html[data-svi-flashguard] body,html[data-svi-flashguard] #main,html[data-svi-flashguard] #content,html[data-svi-flashguard] #app{background:#000!important;color-scheme:dark!important}';
        (document.head || de).appendChild(st);
      }
      const st = document.getElementById('svi-flashguard');
      let done = false;
      const t0 = Date.now();
      const iv = setInterval(() => {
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

  function setupPendingMask() {
    try {
      if (state.flashGuardLevel !== 'media' || state.maskPending === false) return;
      if (runtime.maskPaused) return;
      const de = document.documentElement;
      if (!de) return;
      // 幂等: 已处于武装态才早退; escape() 摘罩后属性可能仍在, armed=false 时须允许重新武装
      if (de.hasAttribute('data-svi-masking') && pendingMask.armed) return;
      const gate = pendingMaskGate();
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
        const mo = new MutationObserver((records) => {
          for (const m of records) {
            if (m.type !== 'childList') continue;
            for (const n of m.addedNodes) tagInlineMedia(n);
          }
        });
        // **必须 observe(document)**: document_start 时刻 documentElement 仍是 null,
        // observe(null) 抛错被吞掉后会静默失效 (v4.6.1 踩过同一个坑)。
        mo.observe(document, { childList: true, subtree: true });
        pendingMask.observer = mo;
      } catch (e) { /* ignore */ }
    } catch (e) { /* ignore */ }
  }

  // 门判定 (把纯函数与运行时状态缝在一起)
  function pendingMaskGate() {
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
    console.warn('[SmartInvert] Site profile resolve failed:', e);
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

  // chrome.storage 后端 (插件形态): 异步装载远端命名空间后重载偏好
  try {
    // v6.4 R2e: 「偏好从存储/远端到来后重放页面态」的**唯一实现点** —— 两个调用方共用:
    //   ① Store.onRemoteLoaded (启动时远端命名空间装载完成);
    //   ② storage.onChanged 订阅 (别的界面刚改完, 本页要跟着变)。
    //   写成函数而不是复制一份, 是因为这两条路径的重放内容必须完全一致 —— 否则会出现
    //   「启动时正确、被外部改动后只改了一半」这类只在特定时序下显形的缺陷。
    const reapplyPrefsFromStore = () => {
      try {
        state = loadState();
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
        setupPendingMask();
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
  if (IS_TOP_FRAME) {
    whenRootReady(() => {
      try { if (!uiController.root) uiController.buildUI(); } catch (e) { /* ignore */ }
    });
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
  function bootEngines() {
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
        console.warn('[SmartInvert] VideoProbeManager init failed:', e);
      }

      try {
        detector = new LuminanceDetector();
        window.__svi.engines.detector = detector;
      } catch (e) {
        console.warn('[SmartInvert] LuminanceDetector init failed:', e);
      }

      try {
        videoFxEngine = new VideoFxEngine(probeManager);
        window.__svi.engines.videoFx = videoFxEngine;
      } catch (e) {
        console.warn('[SmartInvert] VideoFxEngine init failed:', e);
      }

      try {
        prefetchScanner = new VideoPrefetchScanner(timelineLearner);
        window.__svi.engines.prefetch = prefetchScanner;
      } catch (e) {
        console.warn('[SmartInvert] VideoPrefetchScanner init failed:', e);
      }

      try {
        stateMachine = new HILStateMachine(probeManager, detector, uiController, videoFxEngine);
        window.__svi.engines.hil = stateMachine;
      } catch (e) {
        console.warn('[SmartInvert] HILStateMachine init failed:', e);
      }
    }

    if (VARIANT_IMAGE_ENABLED) {
      try {
        imageEngine = new ImageInvertEngine();
        window.__svi.engines.image = imageEngine;
      } catch (e) {
        console.warn('[SmartInvert] ImageInvertEngine init failed:', e);
      }

      try {
        imageFxEngine = new ImageFxEngine();
        window.__svi.engines.imageFx = imageFxEngine;
      } catch (e) {
        console.warn('[SmartInvert] ImageFxEngine init failed:', e);
      }

      try {
        bgImageEngine = new BgImageEngine();
        window.__svi.engines.bgImage = bgImageEngine;
      } catch (e) {
        console.warn('[SmartInvert] BgImageEngine init failed:', e);
      }

      try {
        mediaCoverage = new MediaCoverageEngine();
        window.__svi.engines.mediaCoverage = mediaCoverage;
      } catch (e) {
        console.warn('[SmartInvert] MediaCoverageEngine init failed:', e);
      }
    }

    try {
      bgrEngine = new BackgroundReplaceEngine();
      window.__svi.engines.bgReplace = bgrEngine;
    } catch (e) {
      console.warn('[SmartInvert] BackgroundReplaceEngine init failed:', e);
    }

    // UI 仅在顶层框架构建; iframe 中引擎静默运行
    if (IS_TOP_FRAME) {
      try {
        uiController.bindStateMachine(stateMachine);
      } catch (e) {
        console.warn('[SmartInvert] UI init failed:', e);
      }
    }

    // 按站点档案激活背景替换
    try {
      if (getSiteProfile().bgReplace && bgrEngine) {
        applyPageDarkForSite(true);
      }
    } catch (e) { /* ignore */ }
    });
  }

  if (siteEnabledAtBoot) {
    bootEngines();
  } else if (IS_TOP_FRAME) {
    // 开机即禁用: 引擎不启动, 胶囊折叠为电源态, 可随时热启用
    window.__svi.disabled = true;
    console.info('[SmartInvert] 本站点已被用户设置禁用 (胶囊为电源态, 可热启用)');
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

})();
})();
