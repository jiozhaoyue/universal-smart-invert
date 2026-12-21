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
(() => {
  // src/shared/variant.js
  var SVI_VARIANT = true ? "full" : "full";
  var VARIANT_IMAGE_ENABLED = SVI_VARIANT !== "video";
  var VARIANT_VIDEO_ENABLED = SVI_VARIANT !== "image";

  // src/core/config-constants.js
  var SCRIPT_VERSION = "0.7.1";
  var PREFS_KEY = "universal_smart_invert_v4";
  var LEGACY_KEY = "universal_smart_invert_v3";
  var STATS_KEY = "universal_smart_invert_stats_v1";
  var SVI_PREFIX = "svi:";
  var PRESETS = {
    "soft-gray": {
      id: "soft-gray",
      name: "柔和灰",
      brightness: 0.92,
      contrast: 0.9,
      saturate: 1,
      hueRotate: 180,
      filter: "invert(1) hue-rotate(180deg) brightness(0.92) contrast(0.90)"
    },
    "amoled": {
      id: "amoled",
      // v0.6.15 (design.md D3): 名称三处统一 —— schema 下拉 / popup 色卡都叫「夜间纯黑」,
      //   唯独 PRESETS.name 是「纯黑」, 面板按钮因此显示短名。以 schema 为准。
      name: "夜间纯黑",
      brightness: 0.75,
      contrast: 1.1,
      saturate: 1,
      hueRotate: 180,
      filter: "invert(1) hue-rotate(180deg) brightness(0.75) contrast(1.10)"
    }
  };
  var IMG_COLOR_PRESETS = [
    { id: "white", name: "标准纯白", color: "#FFFFFF", rgb: [255, 255, 255] },
    { id: "gray", name: "纸质浅灰", color: "#F5F5F5", rgb: [245, 245, 245] },
    { id: "cream", name: "米黄暖白", color: "#FAF0E6", rgb: [250, 240, 230] },
    { id: "coolBlue", name: "冷调淡蓝", color: "#F0F8FF", rgb: [240, 248, 255] }
  ];
  var IMG_FX_MODES = [
    { v: "full", label: "完整反色", describe: "整图经标准滤镜反色，悬停可查看原图。" },
    { v: "luma", label: "亮度反色", describe: "仅反色高于明度线且低饱和的浅色像素。" },
    { v: "key", label: "键色反色", describe: "仅反色接近目标键色的像素。" },
    { v: "rect", label: "区域反色", describe: "按 Alt+Shift+拖拽框选的区域反色。" },
    { v: "grayscale", label: "灰度化", describe: "整图去色成为黑白。" },
    { v: "sepia", label: "怀旧泛黄", describe: "整图呈泛黄暖调。" },
    { v: "brightness", label: "提亮", describe: "整图提升亮度。" },
    { v: "custom", label: "自定义", describe: "按画面滤镜参数逐像素处理。" }
  ];
  function hexToRgb(hex) {
    if (!hex || typeof hex !== "string") return [255, 255, 255];
    const c = hex.replace("#", "").trim();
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
  var DEFAULT_PREFS = {
    enabled: true,
    // 脚本总使能
    autoDetect: true,
    // 视频智能自动反色检测
    imageInvert: true,
    // 网页浅色图片智能反色 (总开关)
    presetId: "soft-gray",
    // 当前预设 ('soft-gray' | 'amoled' | 'custom')
    // 网页浅色图表检测与色图参数 (开箱即用)
    imgGeneralLight: true,
    // 全浅色通用自适应检测
    imgPresets: {
      // 预设浅色色卡开关 (默认全部激活)
      white: true,
      gray: true,
      cream: true,
      coolBlue: true
    },
    imgCustomColor: "#ffffff",
    // 自定义色图选色 (HEX)
    imgTolerance: 35,
    // 目标色彩色差容差 (10 ~ 80)
    imgLumCutoff: 180,
    // 浅色感知明度阈值 (150 ~ 240)
    imgAreaThreshold: 48,
    // 浅色面积占比阈值百分比 (25 ~ 90)
    minImgSize: 48,
    // 正文图片最小检测尺寸: 32 ~ 300px
    // 滤镜微调参数 (双向滑动条 + 数值填空)
    brightness: 0.92,
    contrast: 0.9,
    saturate: 1,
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
    pos: { x: null, y: null, edge: "right" },
    // 悬浮胶囊位置
    // ===== v2.0 新增偏好 =====
    siteMode: "all",
    // 站点管理模式: 'all' | 'blacklist' | 'whitelist'
    siteBlacklist: [],
    // 黑名单域名模式: 'example.com', '*.163.com'
    siteWhitelist: [],
    // 白名单域名模式
    siteOverrides: {},
    // 本站覆盖: { '<pattern>': { enabled, videoInvert, imageInvert, bgReplace, imgFxMode, excludeSelectors: [], shieldColors: [] } }
    rulesEnabled: true,
    // 内置站点规则库总开关 (v3.0 降级为种子/兜底规则)
    shieldColors: [],
    // 全局原色屏蔽列表 ('#rrggbb')
    manualOverrides: {},
    // Alt+点击手动覆盖记忆: { '<host>|<src>': 'invert' | 'restore' | {rect} } (FIFO 上限 400; 落盘至 svi:overrides)
    statsEnabled: true,
    // 本地数据统计开关
    bgReplace: true,
    // 页级暗化全局默认: 全网浅色站点自动暗化 (站点覆盖可关)
    bgExcludeSelectors: [],
    // 背景替换全局排除选择器 (登录块等)
    // ===== v3.0 新增偏好 (schema 3) =====
    imgFxMode: "full",
    // 图片特效模式: 'full'|'luma'|'key'|'rect'|'grayscale'|'sepia'|'brightness'|'custom'
    imgFxParams: {
      // 特效参数 (亮度/键色反色等)
      lumCutoff: 190,
      // 亮度反色: 明度阈值 (仅反色 >= 阈值 的像素)
      satCutoff: 0.3,
      // 亮度反色: 饱和度上限 (低于该饱和度才参与)
      keyColor: "#ffffff",
      // 键色反色: 目标键色 (HEX)
      keyTol: 60
      // 键色反色: 颜色距离容差
    },
    videoFxMode: "off",
    // 视频特效引擎: 'off'(CSS 滤镜) | 'full' | 'luma' | 'key' (GPU 覆盖层)
    timelineMode: "reference",
    // 时间线记忆模式: 'off' | 'reference'(参考预布防) | 'takeover'(接管)
    learnHits: 2,
    // 自学习规则激活命中次数 (2 ~ 6)
    storeBackend: "auto",
    // 存储后端: 'auto' | 'local' (自动: chrome.sync → GM → localStorage)
    // ===== v3.1 新增偏好 =====
    imagePolicy: "aggressive",
    // 图片反色策略 (R4): 'aggressive'(默认: 白底封面/卡片/正文全走像素判定) | 'balanced'(跳过封面网格) | 'conservative'
    hoverRestore: false,
    // 悬停显示原图 (默认关闭: 悬停保持反色视图)
    eagerScanBudget: 80,
    // eager 初始处理预算 (R1): 启动时已加载完成的图片不等待视口交叉, 最多处理 N 张
    // ===== v4.1 新增偏好: 字体覆盖与文字描边 =====
    fontOverride: false,
    // 字体覆盖总开关: 关闭时零开销
    fontFamilyPreset: "sans",
    // 'sans' | 'serif' | 'mono' | 'rounded'
    textStroke: 0,
    // 文字描边粗细 px (0 = 关闭, 0 ~ 1)
    // ===== v4.2 新增偏好: 动态深色主题调节 (P1/P2) + 定时模式 (P5) =====
    bgTone: "pure-black",
    // 动态主题色调: 'pure-black' | 'dark-gray' | 'warm-black'
    bgBrightness: 1,
    // 页面亮度倍率 (0.6 ~ 1.4, 仅动态主题生成路径, 非 filter)
    bgContrast: 1,
    // 页面对比度倍率 (0.7 ~ 1.5, 仅动态主题生成路径)
    scheduleEnabled: false,
    // 定时模式: 仅设定时段自动启用反色
    scheduleStart: 21,
    // 起始小时 (0 ~ 23)
    scheduleEnd: 7,
    // 结束小时 (0 ~ 23, 支持跨零点)
    // ===== v4.3 新增偏好: 防闪光守卫 =====
    flashGuard: true,
    // 防闪光黑底: 深色站点加载前先铺黑底消除白闪 (仅动态主题站生效)
    // ===== v4.6 新增偏好: 暗色遮罩上下文感知 (任务 v4.6-4) =====
    maskAware: true,
    // 遮罩感知: 祖先暗色蒙层下合成观感已暗, 不再对媒体自动反色; 关闭即回到旧行为
    // ===== v3.2 新增偏好: 独立视频画面调节 (与反色可组合) =====
    videoTune: {
      enabled: false,
      // 总开关: 关闭时不施加任何画面调节 (零开销)
      brightness: 1,
      // 亮度 (0.30 ~ 1.70, 1 = 原样)
      contrast: 1,
      // 对比度 (0.30 ~ 1.70)
      saturate: 1,
      // 饱和度 (0.00 ~ 2.00)
      warmth: 0,
      // 暖色 (sepia 0 ~ 1, 夜间护眼)
      grayscale: 0
      // 黑白 (0 ~ 1)
    },
    // ===== v3.3 新增偏好: 设置页布局 + 元素级规则 =====
    settingsLayout: "center",
    // 设置页布局: 'center'(居中窗口) | 'left'(靠左停靠) | 'right'(靠右停靠)
    settingsWidth: 420,
    // 停靠形态宽度 px (320 ~ 600)
    elementRules: [],
    // 元素级规则: [{ id, pattern, selector, action: 'invert'|'protect', note, createdAt }]
    // ===== v4.6 新增偏好: 本地优先判定 (R1/R2: 判定依据 = 本地已渲染状态, 与网络交付解耦) =====
    localFirstDecide: true,
    // 本地优先判定总开关: false 回退 v4.5 旧行为 (未解码等 load, 不做本地保守判定)
    // ===== v5.0 新增偏好: 元素动作 (hide / mask / dim 默认全关 —— 保守; peek 复用既有 hoverRestore) =====
    // 开关矩阵契约: 每个动作的"是否启用"由 actionEnabled(id) 统一读取, UI 不得自行判断。
    actions: {
      hide: { enabled: false, scope: "session" },
      // 元素屏蔽: 临时(仅本会话) | 永久(写学习规则)
      mask: { enabled: false },
      // 遮罩: 预设见 maskStyle
      dim: { enabled: false }
      // 全页温和压暗
    },
    maskStyle: "dim",
    // 遮罩预设 (solid 全遮挡 | dim 暗色半透明 | frost 毛玻璃)
    maskHoverOpacity: 0.15,
    // 悬停揭开后的不透明度 (0 ~ 1) —— 「可移动鼠标解除」的力度
    maskBlur: 8,
    // 毛玻璃模糊半径 px (0 ~ 40)
    pageDimOpacity: 0.35,
    // 全页压暗不透明度 (0 ~ 0.9)
    // ===== v5.2 新增偏好: 复查与撤销 (任务 v5-2) =====
    undoEnabled: true,
    // 撤销栈总开关 (关闭后不入栈, Alt+Z 无效)
    undoStackSize: 30,
    // 撤销栈容量 (1 ~ 100; 仅内存)
    actionToast: true,
    // 可交互提示: 批量操作时给一个带「撤销」按钮的 toast
    errorSentinel: true,
    // 误反哨兵: 记录用户修正并在 24h 内重复还原时提示
    // ===== v5.3 新增偏好: 数据闭环 (任务 v5-3) =====
    learnGrading: false,
    // hits 分级: 弱规则(hits<5)只能在种子之后出结论。**默认关** ——
    //   开启会改变既有学习规则的行为(见 design D-1), 故需用户显式选择
    learnStrongHits: 5,
    // 强规则门 (2 ~ 50)
    learnDemote: true,
    // 负反馈降级: 规则命中后被用户覆盖 → 降级; 连续 2 次禁用
    shapePrior: false,
    // 形状跨站先验: 最弱兜底来源, 默认关
    shapeMinHosts: 3,
    // 形状先验门: 至少几个不同 host (2 ~ 20)
    calibrateAuto: true,
    // 阈值自校准**自动收紧** (只收紧; 放松需手动点)
    calibrateMinSamples: 5,
    // 触发校准所需的最少修正样本 (1 ~ 50)
    falseInvertRate: 0.3,
    // 误反占比阈值 (0.1 ~ 0.9)
    // ===== v5.4 新增偏好: 提前判定 (任务 v5-4) =====
    frameSequence: true,
    // 视频帧序列判定 (滑动窗 + 两个门); false 回退单帧判 (v5.3 语义)
    frameWindow: 3,
    // 滑动窗帧数 (2 ~ 8)
    sceneDelta: 0.35,
    // 场景跃变门 (0.1 ~ 0.9)
    flashWindowRatio: 0.5,
    // 转场白闪门: 窗口内白帧占比低于此值即判为闪光 (0.2 ~ 0.9)
    flashWhiteSkip: true,
    // 转场白闪不切换 (防误触发)
    animatedDetect: true,
    // 动图全帧谱分析 (ImageDecoder 不可用时自动降级)
    animMixedPolicy: "keep",
    // 混合型动图策略: keep(默认, 不反) | majority(按多数帧近似)
    animAllLightRatio: 0.9,
    // 全浅 / 全深的白帧占比门 (0.6 ~ 1)
    frameSampleCap: 60,
    // 谱分析最多解多少帧 (4 ~ 200; 超出按 stride 抽帧)
    animDecodeBudgetMs: 40,
    // 谱分析毫秒预算 (10 ~ 300; 超限用已解帧出结论)
    animRecheckMs: 30,
    // 动图结论多久后允许复议一次 (秒, 5 ~ 600)
    // ===== v5.5 新增偏好: 加载前遮罩 (任务 v5-5) =====
    // 三档取代原布尔 flashGuard (旧值由 loadState 无损迁移: true=document / false=off)。
    // 默认 document = v4.6.1 行为, 故默认零回归。
    flashGuardLevel: "media",
    // off | document(文档级黑底) | media(+ 元素 pending 遮罩, 默认: 抢先深色)
    maskPending: true,
    // media 档下是否启用元素 pending 遮罩
    maskBudgetMs: 1200,
    // 遮罩总时长预算 (超限全部摘罩放行)
    maskMaxElements: 80,
    // 同时遮罩的元素数上限 (超出部分不打标)
    maskSettleTimeoutMs: 800,
    // 单元素摘罩超时兜底
    siteInvertRate: 0.35,
    // 本站"已知会反色"门: 历史反色率门
    siteMinSeen: 5,
    // 本站"已知会反色"门: 最少样本数
    // ===== v6.0 新增偏好: 自动区域分割 (任务 v6-1, 部分反色的内核) =====
    // 默认**全部关闭** —— 整图反色仍是主路径, 区域分割是同一管线的边际扩展。
    // 关闭时零分割调用、零属性写入, 与 v5.0.0 行为一致 (父 PRD AC-6)。
    regionSegment: false,
    // 区域分割总开关
    regionGridN: 16,
    // 降采样网格 N×N (8 ~ 32; 越大越细, 耗时越高)
    regionMinAreaRatio: 0.03,
    // 最小连通域面积门 (占全图比例) —— D3「保守大块」
    regionKRects: 3,
    // 矢量快路径的矩形数上限 K (0 ~ 8; 0 = 只保留退化的零矩形表达)
    // v6.2 区域渲染层 (部分反色) —— 默认全关
    regionRender: false,
    // 部分反色渲染总开关 (关时零覆盖层/零新增节点)
    regionHeartbeatMs: 1e3,
    // 视频/GIF 掩码重算心跳 (200 ~ 5000)
    regionOverlayMax: 8,
    // 全局覆盖层上限 (1 ~ 50)
    regionStaticOnly: false,
    // 仅静态图 (视频/GIF 不挂覆盖层, 规避场景渐变时的掩码滞后)
    // ===== v6.3 纠正与自校准 —— 默认全关 (不纠正也完全可用) =====
    regionCorrect: false,
    // 区域纠正模式 (默认关; 需用户主动进入)
    regionCalibrate: false,
    // 用纠正数据自校准 (默认关)
    regionCalibrateMinSamples: 5,
    // 累积门: 样本数达到才评估
    regionCalibrateStep: 5e-3,
    // 单次调整幅度上限 (面积门步长)
    // ===== 0.7.0 视频同帧零延迟判定、快切冷却与实验预检 =====
    videoSameFrameSync: true,
    // WebGL 可读视频在绘制上屏前同帧判定并切换 u_mode（零帧延迟）
    videoSwitchCooldownMs: 180,
    // 连续快速切换最短冷却时长 (ms, 0~1000)，抑制快切灰闪/白闪
    videoSeekMask: true,
    // seek 拖动期间瞬时压暗保护，避免跨场景跳变白闪
    videoPrefetchScan: false
    // 实验模式: 对同源/CORS 非 DRM 有限时长视频后台预检未来窗口
  };
  var runtime = {
    invertActive: false,
    // 视频反色当前是否生效
    currentDetectedScene: "normal",
    userRejectedScene: null,
    normalSceneCount: 0,
    fileAccessBlocked: false,
    // file:// 页面且文件访问被拦截 (UI 显示一次性提示)
    fxTransformsInFlight: 0,
    // 图片特效当前并发数 (诊断)
    maskPaused: false
    // v5.5: 用户按过 Esc/胶囊逃生 → 本会话不再遮罩 (仅内存, 不落盘)
  };
  var CONTENT_CONTEXT_SELECTOR = '.markdown-body, [class*="article"], [class*="content"], .post-content, .rich-text, .comment-content';
  var CHROME_CONTEXT_SELECTOR = 'nav, header, footer, aside, [role="banner"], [class*="logo"], [class*="icon"], [aria-hidden="true"]';
  var META_ICON_RE = /(avatar|user-pic|profile-pic|emoji|emoticon|captcha|\/avatars?\/)/;
  function closestContextHit(el, selector) {
    let node = el;
    while (node && node !== document.body && node !== document.documentElement) {
      try {
        if (node.matches && node.matches(selector)) return node;
      } catch (e) {
      }
      node = node.parentElement;
    }
    return null;
  }
  var LOGIN_SELECTORS = [
    '[class*="login" i]',
    '[id*="login" i]',
    '[class*="signin" i]',
    '[class*="LoginPanel"]',
    'form[action*="login" i]',
    '[class*="passport"]'
  ];
  var BGR_SKIP_TAGS_RE = /^(img|video|svg|canvas|iframe|script|style|link|noscript|meta|template)$/i;

  // src/core/fx-math.js
  function transformPixel(r, g, b, mode, params) {
    params = params || {};
    switch (mode) {
      case "invert-full":
      case "rect":
        return [255 - r, 255 - g, 255 - b];
      case "luma": {
        const lum = relLuminance(r, g, b);
        const mx = Math.max(r, g, b);
        const mn = Math.min(r, g, b);
        const sat = mx === 0 ? 0 : (mx - mn) / mx;
        const lumCutoff = params.lumCutoff != null ? params.lumCutoff : 190;
        const satCutoff = params.satCutoff != null ? params.satCutoff : 0.3;
        if (lum >= lumCutoff && sat <= satCutoff) return [255 - r, 255 - g, 255 - b];
        return null;
      }
      case "key": {
        let keyRgb = params.keyRgb;
        if (!keyRgb && params.keyColor) keyRgb = hexToRgb(params.keyColor);
        if (!keyRgb) keyRgb = [255, 255, 255];
        const tol = params.keyTol != null ? params.keyTol : 60;
        const tol2 = params.tol2 != null ? params.tol2 : tol * tol;
        const d2 = (r - keyRgb[0]) * (r - keyRgb[0]) + (g - keyRgb[1]) * (g - keyRgb[1]) + (b - keyRgb[2]) * (b - keyRgb[2]);
        if (d2 <= tol2) return [255 - r, 255 - g, 255 - b];
        return null;
      }
      case "grayscale": {
        const l = relLuminance(r, g, b);
        return [l, l, l];
      }
      case "sepia": {
        return [
          Math.min(255, Math.round(0.393 * r + 0.769 * g + 0.189 * b)),
          Math.min(255, Math.round(0.349 * r + 0.686 * g + 0.168 * b)),
          Math.min(255, Math.round(0.272 * r + 0.534 * g + 0.131 * b))
        ];
      }
      case "brightness": {
        const f = params.brightness != null ? params.brightness : 1;
        return [
          Math.max(0, Math.min(255, Math.round(r * f))),
          Math.max(0, Math.min(255, Math.round(g * f))),
          Math.max(0, Math.min(255, Math.round(b * f)))
        ];
      }
      case "custom": {
        const br = params.brightness != null ? params.brightness : 1;
        const co = params.contrast != null ? params.contrast : 1;
        const sa = params.saturate != null ? params.saturate : 1;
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
          Math.max(0, Math.min(255, Math.round(bb)))
        ];
      }
      default:
        return null;
    }
  }
  function mergeSegments(segs, gapMs) {
    const gap = gapMs == null ? 2e3 : gapMs;
    const list = (Array.isArray(segs) ? segs : []).filter((s) => Array.isArray(s) && isFinite(s[0]) && isFinite(s[1]) && s[1] >= s[0]).map((s) => [Number(s[0]), Number(s[1])]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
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
  function lookupSegment(segs, t2) {
    if (!Array.isArray(segs)) return null;
    for (const s of segs) {
      if (Array.isArray(s) && t2 >= s[0] && t2 <= s[1]) return s;
    }
    return null;
  }
  function selectorStem(el) {
    if (!el) return "";
    let tag = "";
    let id = "";
    let firstClass = "";
    try {
      tag = String(el.tagName || el.tagName === 0 ? el.tagName : "").toLowerCase();
      if (el.className && typeof el.className === "object" && el.className.baseVal !== void 0) {
        const cls = String(el.className.baseVal || "").trim().split(/\s+/).filter(Boolean);
        firstClass = cls[0] || "";
      } else if (typeof el.className === "string") {
        const cls = el.className.trim().split(/\s+/).filter(Boolean);
        firstClass = cls[0] || "";
      }
      id = typeof el.id === "string" ? el.id : "";
    } catch (e) {
    }
    if (!tag) return "";
    if (firstClass) return tag + "." + firstClass;
    if (id) return tag + "#" + id;
    return tag;
  }
  function mediaDominantViewport(video, vw, vh) {
    let w = vw;
    let h = vh;
    if ((w == null || h == null) && typeof window !== "undefined") {
      try {
        w = w == null ? window.innerWidth : w;
        h = h == null ? window.innerHeight : h;
      } catch (e) {
      }
    }
    if (!w || !h || !video || typeof video.getBoundingClientRect !== "function") return 0;
    try {
      const rect = video.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return 0;
      const ratio = rect.width * rect.height / (w * h);
      return Math.max(0, Math.min(1, ratio));
    } catch (e) {
      return 0;
    }
  }
  function frameSequenceDecision(win, opts) {
    const o = opts || {};
    const threshold = typeof o.threshold === "number" ? o.threshold : 0.6;
    const sceneDelta = typeof o.sceneDelta === "number" ? o.sceneDelta : 0.35;
    const flashRatio = typeof o.flashRatio === "number" ? o.flashRatio : 0.5;
    const earlyTolerance = typeof o.earlyTolerance === "number" ? o.earlyTolerance : 0.1;
    const out = { whiteFlash: false, earlySwitch: false, avg: 0, delta: 0, ready: false, whiteCount: 0 };
    const w = Array.isArray(win) ? win : [];
    if (w.length < 3) return out;
    out.ready = true;
    const last = w[w.length - 1];
    const prev = w[w.length - 2];
    out.delta = Math.abs(last - prev);
    out.avg = w.reduce((a, b) => a + b, 0) / w.length;
    out.whiteCount = w.filter((x) => x >= threshold).length;
    if (prev < threshold && last >= threshold * (1 - earlyTolerance) && last - prev >= sceneDelta) {
      out.earlySwitch = true;
    }
    if (!out.earlySwitch && out.whiteCount === 1 && out.whiteCount / w.length < flashRatio && last >= threshold && last < threshold + earlyTolerance) {
      out.whiteFlash = true;
    }
    return out;
  }
  var ANIM_EXT_RE = /\.(gif|apng|webp|avif)(\?|#|$)/i;
  function animatedProbe(el, opts) {
    const o = opts || {};
    try {
      if (!el) return { animated: false, reason: "no-el" };
      const src = o.src || (typeof getMediaSrc === "function" ? getMediaSrc(el) : "");
      if (!src) return { animated: false, reason: "no-src" };
      if (/^data:image\/(gif|webp|apng|avif)/i.test(src)) return { animated: true, reason: "data-uri" };
      if (ANIM_EXT_RE.test(src)) return { animated: true, reason: "extension" };
      const a = o.sampleA;
      const b = o.sampleB;
      if (typeof a === "number" && typeof b === "number" && Math.abs(a - b) >= (typeof o.deltaThreshold === "number" ? o.deltaThreshold : 0.15)) {
        return { animated: true, reason: "pixel-delta" };
      }
      return { animated: false, reason: "static" };
    } catch (e) {
      return { animated: false, reason: "error" };
    }
  }
  function animatedSpectrum(frames, opts) {
    const o = opts || {};
    const threshold = typeof o.threshold === "number" ? o.threshold : 0.6;
    const allLight = typeof o.allLightRatio === "number" ? o.allLightRatio : 0.9;
    const policy = o.policy === "majority" ? "majority" : "keep";
    const list = Array.isArray(frames) ? frames : [];
    const out = { frames: list.length, whiteFrames: 0, ratio: 0, verdict: "keep", reason: "animated-mixed" };
    if (!list.length) {
      out.reason = "animated-empty";
      return out;
    }
    out.whiteFrames = list.filter((x) => x >= threshold).length;
    out.ratio = out.whiteFrames / list.length;
    if (out.ratio >= allLight) {
      out.verdict = "invert";
      out.reason = "animated-light";
      return out;
    }
    if (out.ratio <= 1 - allLight) {
      out.verdict = "keep";
      out.reason = "animated-dark";
      return out;
    }
    out.verdict = policy === "majority" && out.ratio >= 0.5 ? "invert" : "keep";
    out.reason = "animated-mixed";
    return out;
  }
  function animatedStride(frameCount, cap) {
    const n = Math.max(1, Number(frameCount) || 0);
    const c = Math.max(1, Number(cap) || 1);
    return Math.max(1, Math.ceil(n / c));
  }

  // src/core/rule-learner.js
  var RuleLearner = class {
    constructor() {
      this.data = {};
    }
    reload() {
      this.data = Store.get("learned", {});
      if (!this.data || typeof this.data !== "object" || Array.isArray(this.data)) this.data = {};
      return this.data;
    }
    _hostData(host) {
      if (!this.data[host] || typeof this.data[host] !== "object") {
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
      const out = hd.rules.filter((r) => this.ruleStrength(r) !== "disabled");
      if (!strength) return out;
      return out.filter((r) => this.ruleStrength(r) === strength);
    }
    // v5.3 分级 (design D-1): 强 = hits >= learnStrongHits (默认 5)
    //   'disabled' 有两个来源: 未达 learnHits 门 (从未生效) 与被负反馈降级禁用 (曾经生效)
    ruleStrength(rule) {
      if (!rule) return "disabled";
      if (rule.disabled) return "disabled";
      const min = Math.max(2, Number(state.learnHits) || 2);
      if ((rule.hits || 0) < min) return "disabled";
      const strongMin = Math.max(min, Math.min(50, Number(state.learnStrongHits) || 5));
      return (rule.hits || 0) >= strongMin ? "strong" : "weak";
    }
    // v5.3 负反馈降级 (design D-2): 规则命中后被用户手动覆盖 → hits 归 1;
    // 连续 2 次 → disabled (保留在列表里可见, 可手动恢复)。
    demote(host, stem) {
      const hd = this.data[host];
      if (!hd || !Array.isArray(hd.rules)) return false;
      const rule = hd.rules.find((r) => r.stem === stem);
      if (!rule) return false;
      if (typeof rule.hitsBeforeDemote !== "number") rule.hitsBeforeDemote = rule.hits || 0;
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
      rule.hits = Math.max(min, typeof rule.hitsBeforeDemote === "number" ? rule.hitsBeforeDemote : min);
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
      try {
        Store.set("learned", this.data);
      } catch (e) {
      }
    }
  };
  var ruleLearner = new RuleLearner();
  function localEvidence(el) {
    const ev = {
      tier: "C",
      hasDecodedPixels: false,
      box: { w: 0, h: 0 },
      visible: false,
      cssContext: { ancestorBg: null },
      // 最近祖先背景 computed 串 (仅审计, 不参与反色决策)
      inlineHint: { width: null, height: null }
      // 元素本地声明的尺寸提示 (弱网下先于字节可知)
    };
    if (!el || el.nodeType !== 1) return ev;
    try {
      if (typeof el.complete === "boolean") {
        ev.hasDecodedPixels = el.complete && el.naturalWidth > 0;
      } else {
        ev.hasDecodedPixels = true;
      }
    } catch (e) {
    }
    try {
      let w = 0;
      let h = 0;
      if (typeof el.getBoundingClientRect === "function") {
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
    } catch (e) {
    }
    try {
      const aw = el.getAttribute ? el.getAttribute("width") : null;
      const ah = el.getAttribute ? el.getAttribute("height") : null;
      const num = (v) => v != null && v !== "" && !isNaN(parseFloat(v)) ? Math.round(parseFloat(v)) : null;
      ev.inlineHint.width = num(aw);
      ev.inlineHint.height = num(ah);
    } catch (e) {
    }
    try {
      let node = el.parentElement;
      for (let i = 0; node && i < 3; i++, node = node.parentElement) {
        if (typeof window.getComputedStyle !== "function") break;
        const bg = window.getComputedStyle(node).backgroundColor;
        if (bg && bg !== "rgba(0, 0, 0, 0)" && bg !== "transparent") {
          ev.cssContext.ancestorBg = bg;
          break;
        }
      }
    } catch (e) {
    }
    ev.tier = ev.hasDecodedPixels ? "A" : ev.visible ? "B" : "C";
    return ev;
  }
  function isProvisionalDecision(d) {
    return !!(d && d.provisional === true);
  }

  // src/core/stats-manager.js
  var StatsManager = {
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
          if (d && typeof d === "object") {
            if (d.counters && typeof d.counters === "object") Object.assign(this.counters, d.counters);
            if (Array.isArray(d.log)) this.log = d.log.slice(-200);
          }
        } else {
          const ns = Store.get("stats", null);
          if (ns && typeof ns === "object") {
            if (ns.counters && typeof ns.counters === "object") Object.assign(this.counters, ns.counters);
            if (Array.isArray(ns.log)) this.log = ns.log.slice(-200);
          }
        }
      } catch (e) {
      }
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
        overlayInherits: 0,
        // 09-29: 「原图链接」视觉同一性继承命中次数 (viewer-plugin-adapt R3.2)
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
        regionCalibrateRollbacks: 0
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
        host: typeof location !== "undefined" && location.hostname || "",
        type: String(type || "").slice(0, 40),
        detail: String(detail || "").slice(0, 120)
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
        try {
          Store.set("stats", { counters: this.counters, log: this.log });
        } catch (e) {
        }
        this.dirty = false;
      } catch (e) {
      }
    },
    clear() {
      this.counters = this.freshCounters();
      this.log = [];
      this.dirty = false;
      try {
        localStorage.removeItem(STATS_KEY);
      } catch (e) {
      }
      try {
        Store.remove("stats");
      } catch (e) {
      }
    },
    // 开发者导出 (纯本地数据, 手动触发; 含 manualOverrides, 不做任何删改)
    exportJson() {
      this.flush();
      let reasonDistribution = { byReason: {}, byAction: {}, total: 0 };
      try {
        reasonDistribution = sourceDistribution(processedLog.items);
        for (const entry of this.log || []) {
          const r = entry && (entry.reason || entry.type) || "unknown";
          reasonDistribution.byReason[r] = (reasonDistribution.byReason[r] || 0) + 1;
        }
      } catch (e) {
      }
      return {
        schema: 1,
        exportedAt: (/* @__PURE__ */ new Date()).toISOString(),
        version: SCRIPT_VERSION,
        counters: JSON.parse(JSON.stringify(this.counters || {})),
        log: this.log.slice(),
        reasonDistribution,
        prefs: JSON.parse(JSON.stringify(state))
      };
    },
    // 结构化统计条目 (UI 以表格网格逐项呈现, 禁止行内符号拼接)
    statEntries() {
      const c = this.counters || {};
      return [
        { label: "图片分析", value: String(c.imagesAnalyzed || 0) },
        { label: "已反色", value: String(c.imagesInverted || 0) },
        { label: "背景图", value: String(c.bgImagesInverted || 0) },
        { label: "封面豁免", value: String((c.bgCoverGuarded || 0) + (c.posterCoverGuarded || 0)) },
        { label: "跨域回退", value: String(c.taintFallbacks || 0) },
        { label: "视频自动", value: String(c.videoAutoActivations || 0) },
        { label: "背景替换页", value: String(c.bgReplacePages || 0) },
        { label: "图片特效", value: String(c.imgFxTransforms || 0) },
        { label: "画布分析", value: String(c.canvasesAnalyzed || 0) },
        { label: "海报", value: String(c.postersInverted || 0) },
        { label: "画中画", value: String(c.pipActivations || 0) },
        { label: "日志", value: this.log.length + "/200" }
      ];
    }
  };

  // src/core/utils-actions.js
  function parseColorString(str) {
    if (!str || typeof str !== "string") return null;
    const s = str.trim().toLowerCase();
    if (s === "transparent" || s === "none") return [0, 0, 0, 0];
    if (s.startsWith("#")) {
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
          a = parts[3].endsWith("%") ? (parseFloat(parts[3]) || 0) / 100 : parseFloat(parts[3]) || 0;
        }
        return [r, g, b, Math.max(0, Math.min(1, a))];
      }
    }
    return null;
  }
  function relLuminance(r, g, b) {
    return r * 77 + g * 150 + b * 29 >> 8;
  }
  function rgbToHsl(r, g, b) {
    r /= 255;
    g /= 255;
    b /= 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const l = (max + min) / 2;
    let h = 0;
    let s = 0;
    if (max !== min) {
      const d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      switch (max) {
        case r:
          h = (g - b) / d + (g < b ? 6 : 0);
          break;
        case g:
          h = (b - r) / d + 2;
          break;
        default:
          h = (r - g) / d + 4;
      }
      h *= 60;
    }
    return [h, s * 100, l * 100];
  }
  function hslToRgb(h, s, l) {
    s /= 100;
    l /= 100;
    const k = (n) => (n + h / 30) % 12;
    const a = s * Math.min(l, 1 - l);
    const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
    return [
      Math.round(f(0) * 255),
      Math.round(f(8) * 255),
      Math.round(f(4) * 255)
    ];
  }
  function mapLightToDark(r, g, b) {
    const hsl = rgbToHsl(r, g, b);
    const l2 = Math.min(92, Math.max(8, 100 - hsl[2]));
    const s2 = Math.min(hsl[1], 48);
    return hslToRgb(hsl[0], s2, l2);
  }
  function mapDarkToLight(r, g, b) {
    const hsl = rgbToHsl(r, g, b);
    const l2 = Math.min(92, Math.max(8, 100 - hsl[2]));
    const s2 = Math.min(hsl[1], 48);
    return hslToRgb(hsl[0], s2, l2);
  }
  function mapBorderToDark(r, g, b) {
    const hsl = rgbToHsl(r, g, b);
    const l2 = Math.min(46, Math.max(18, 100 - hsl[2]));
    const s2 = Math.min(hsl[1], 40);
    return hslToRgb(hsl[0], s2, l2);
  }
  function applyDynamicThemeAdjust(rgb, tone, brightness, contrast) {
    let r = rgb[0], g = rgb[1], b = rgb[2];
    if (tone === "dark-gray") {
      const floor = 26;
      const lum = Math.min(r, Math.min(g, b));
      if (lum < floor) {
        const lift = floor - lum;
        r += lift;
        g += lift;
        b += lift + 2;
      }
    } else if (tone === "warm-black") {
      b *= 0.82;
      g *= 0.94;
      r *= 1.04;
    }
    const bMul = Number(brightness);
    const cMul = Number(contrast);
    if (bMul === 1 && cMul === 1) {
      return [
        Math.max(0, Math.min(255, Math.round(r))),
        Math.max(0, Math.min(255, Math.round(g))),
        Math.max(0, Math.min(255, Math.round(b)))
      ];
    }
    const bm = (isNaN(bMul) ? 1 : Math.max(0.6, Math.min(1.4, bMul))) - 1;
    const cm = isNaN(cMul) ? 1 : Math.max(0.7, Math.min(1.5, cMul));
    const off = bm * 96;
    return [
      Math.max(0, Math.min(255, Math.round((r - 128) * cm + 128 + off))),
      Math.max(0, Math.min(255, Math.round((g - 128) * cm + 128 + off))),
      Math.max(0, Math.min(255, Math.round((b - 128) * cm + 128 + off)))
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
    return "#" + rgb.slice(0, 3).map((v) => v.toString(16).padStart(2, "0")).join("");
  }
  function bucketKey(rgb) {
    return rgbToHex(quantizeRgb(rgb));
  }
  function isShieldedColor(rgb, shieldList, tolerance) {
    const tol = typeof tolerance === "number" ? tolerance : 24;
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
      if (typeof c !== "string") continue;
      const rgb = parseColorString(c);
      if (rgb) out.push([rgb[0], rgb[1], rgb[2]]);
    }
    return out;
  }
  function hostMatchesPattern(host, pattern) {
    if (!host || !pattern || typeof pattern !== "string") return false;
    const h = String(host).toLowerCase().replace(/\.$/, "");
    const p = pattern.trim().toLowerCase();
    if (!p) return false;
    if (p === "*" || p === "*.*") return true;
    if (p.startsWith("*.")) {
      const base = p.slice(2);
      if (!base) return false;
      return h === base || h.endsWith("." + base);
    }
    if (p.includes("*")) {
      try {
        const re = new RegExp("^" + p.split("*").map((seg) => seg.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*") + "$");
        return re.test(h);
      } catch (e) {
        return false;
      }
    }
    if (p.split(".").length >= 3) {
      return h === p;
    }
    return h === p || h.endsWith("." + p);
  }
  function safeMatches(el, selectors) {
    if (!el || !Array.isArray(selectors) || selectors.length === 0) return false;
    try {
      return el.matches(selectors.join(","));
    } catch (e) {
      return false;
    }
  }
  function firstMatchingElementRule(el, rules) {
    if (!el || !Array.isArray(rules) || rules.length === 0) return null;
    for (const rule of rules) {
      if (rule && safeMatches(el, [rule.selector])) return rule;
    }
    return null;
  }
  var MASK_VEIL_DEPTH = 3;
  var MASK_VEIL_COVER_MIN = 0.8;
  var MASK_COMPOSITE_MAX = 150;
  function maskCompositeWhite(alpha, lum) {
    return 255 * (1 - alpha) + lum * alpha;
  }
  function maskStrongestGradientStop(bgImage) {
    if (!bgImage || typeof bgImage !== "string" || bgImage.indexOf("gradient") === -1) return null;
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
    } catch (e) {
      return null;
    }
    return best;
  }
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
      const bf = cs.backdropFilter || cs.webkitBackdropFilter || "";
      const mb = /brightness\(([\d.]+)\)/i.exec(String(bf));
      if (mb) {
        const factor = parseFloat(mb[1]);
        if (factor > 0 && factor < 0.6) return { comp: 255 * factor, lum: 255 * factor };
      }
    } catch (e) {
    }
    return null;
  }
  function maskPaintsAbove(targetCs, veilCs, veilPaintsLater) {
    try {
      if (targetCs.position === "static") return true;
      const zt = parseInt(targetCs.zIndex, 10) || 0;
      const zv = parseInt(veilCs.zIndex, 10) || 0;
      return zv > zt || zv === zt && !!veilPaintsLater;
    } catch (e) {
      return false;
    }
  }
  function maskCoverage(veilRect, targetRect) {
    const x1 = Math.max(veilRect.left, targetRect.left);
    const y1 = Math.max(veilRect.top, targetRect.top);
    const x2 = Math.min(veilRect.right, targetRect.right);
    const y2 = Math.min(veilRect.bottom, targetRect.bottom);
    const w = x2 - x1;
    const h = y2 - y1;
    if (w <= 0 || h <= 0) return 0;
    return w * h / (targetRect.width * targetRect.height);
  }
  function maskedDarkContext(el) {
    const res = { masked: false, reason: "", veilLum: 0, coverage: 0 };
    try {
      if (!el || el.nodeType !== 1 || typeof el.getBoundingClientRect !== "function") return res;
      const targetRect = el.getBoundingClientRect();
      if (!(targetRect.width > 4 && targetRect.height > 4)) return res;
      const parent = el.parentElement;
      if (parent && parent.nodeType === 1) {
        const selfOp = parseFloat(window.getComputedStyle(el).opacity);
        if (selfOp < 0.9) {
          const bgC = parseColorString(window.getComputedStyle(parent).backgroundColor);
          if (bgC && bgC[3] >= 0.9) {
            const lum = relLuminance(bgC[0], bgC[1], bgC[2]);
            if (maskCompositeWhite(selfOp, lum) < MASK_COMPOSITE_MAX) {
              res.masked = true;
              res.reason = "self-opacity-over-dark";
              res.veilLum = lum;
              res.coverage = 1;
              return res;
            }
          }
        }
      }
      const targetCs = window.getComputedStyle(el);
      let node = el.parentElement;
      for (let depth = 0; node && node.nodeType === 1 && depth < MASK_VEIL_DEPTH; depth++) {
        const hostRect = node.getBoundingClientRect();
        for (let pi = 0; pi < 2; pi++) {
          const pseudo = pi === 0 ? "::after" : "::before";
          const cs = window.getComputedStyle(node, pseudo);
          if (!cs || cs.content === "none" || cs.position === "static") continue;
          const fill = maskVeilFill(cs);
          if (!fill) continue;
          const cover = maskCoverage(hostRect, targetRect);
          if (cover < MASK_VEIL_COVER_MIN) continue;
          if (!maskPaintsAbove(targetCs, cs, pi === 0)) continue;
          res.masked = true;
          res.reason = "ancestor-veil";
          res.veilLum = fill.lum;
          res.coverage = cover;
          return res;
        }
        if (depth === 0 && node.children) {
          const kids = node.children;
          let rectReads = 0;
          for (let i = 0; i < kids.length && rectReads < 4; i++) {
            const sib = kids[i];
            if (!sib || sib === el || sib.nodeType !== 1) continue;
            let scs = null;
            try {
              scs = window.getComputedStyle(sib);
            } catch (e) {
              continue;
            }
            if (!scs || scs.position !== "absolute" && scs.position !== "fixed") continue;
            const fill = maskVeilFill(scs);
            if (!fill) continue;
            rectReads++;
            const cover = maskCoverage(sib.getBoundingClientRect(), targetRect);
            if (cover < MASK_VEIL_COVER_MIN) continue;
            if (!maskPaintsAbove(targetCs, scs, true)) continue;
            res.masked = true;
            res.reason = "sibling-veil";
            res.veilLum = fill.lum;
            res.coverage = cover;
            return res;
          }
        }
        node = node.parentElement;
      }
    } catch (e) {
    }
    return res;
  }
  function requestIdle(fn, timeoutMs) {
    const timeout = timeoutMs || 1500;
    let done = false;
    const run = () => {
      if (done) return;
      done = true;
      fn();
    };
    if (typeof window !== "undefined" && typeof window.requestIdleCallback === "function") {
      window.requestIdleCallback(run, { timeout });
      setTimeout(run, timeout + 100);
    } else {
      setTimeout(fn, timeout);
    }
  }
  function whenBodyReady(cb, timeoutMs) {
    const timeout = timeoutMs || 3e3;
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
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
      if (mo) {
        try {
          mo.disconnect();
        } catch (e) {
        }
        mo = null;
      }
      cb();
    };
    try {
      if (typeof MutationObserver === "function") {
        mo = new MutationObserver(() => {
          if (document.body) finish();
        });
        mo.observe(document, { childList: true, subtree: true });
      }
    } catch (e) {
      mo = null;
    }
    pollTimer = setInterval(() => {
      if (document.body) {
        finish();
        return;
      }
      if (Date.now() - startedAt >= timeout) finish();
    }, 50);
    timer = setTimeout(finish, timeout + 100);
  }
  function manualOverrideKey(host, src) {
    return host + "|" + src;
  }
  function profileKey() {
    try {
      if (location.protocol === "file:") return "file:";
    } catch (e) {
    }
    return location.hostname || "";
  }
  function hash32(str) {
    let h = 5381;
    const s = String(str == null ? "" : str);
    for (let i = 0; i < s.length; i++) {
      h = (h << 5) + h + s.charCodeAt(i) | 0;
    }
    return (h >>> 0).toString(16).padStart(8, "0");
  }
  function getMediaSrc(el) {
    try {
      if (!el) return "";
      if (typeof el.currentSrc === "string" && el.currentSrc) return el.currentSrc;
      if (el.href && typeof el.href.baseVal === "string" && el.href.baseVal) return el.href.baseVal;
      if (typeof el.src === "string" && el.src) return el.src;
      if (typeof el.getAttribute === "function") {
        return el.getAttribute("data-src") || el.getAttribute("data-original") || el.getAttribute("href") || "";
      }
    } catch (e) {
    }
    return "";
  }
  function mediaClientSize(el) {
    let w = el.clientWidth || 0;
    let h = el.clientHeight || 0;
    if ((!w || !h) && typeof el.getBoundingClientRect === "function") {
      try {
        const rect = el.getBoundingClientRect();
        w = w || Math.round(rect.width) || 0;
        h = h || Math.round(rect.height) || 0;
      } catch (e) {
      }
    }
    if ((!w || !h) && typeof el.getBoundingClientRect !== "function") {
      w = w || el.naturalWidth || el.width || 0;
      h = h || el.naturalHeight || el.height || 0;
    }
    return [w || 0, h || 0];
  }
  function addManualOverride(store, key, value, cap) {
    const max = cap || 400;
    if (!store || typeof store !== "object" || !key) return;
    delete store[key];
    store[key] = value;
    const keys = Object.keys(store);
    if (keys.length > max) {
      const remove = keys.slice(0, keys.length - max);
      for (const k of remove) delete store[k];
    }
  }
  function manualStateFor(el) {
    try {
      if (!el || typeof el.getAttribute !== "function") return null;
      const m = el.getAttribute("data-svi-manual");
      if (m === "invert") return true;
      if (m === "restore") return false;
      const src = getMediaSrc(el);
      if (src) {
        const ov = state.manualOverrides[manualOverrideKey(profileKey(), src)];
        if (ov === "invert") return true;
        if (ov === "restore") return false;
      }
    } catch (e) {
    }
    return null;
  }
  var ARBITRATE_BYPASS = { manual: 1, "fx-mutex": 1 };
  var ACTION_MANUAL_SCOPE = {
    hide: { attr: "data-svi-manual-hide", on: "hide", off: "show" },
    mask: { attr: "data-svi-manual-mask", on: "mask", off: "clear" }
  };
  function readActionManual(el, scope) {
    try {
      if (!el || typeof el.getAttribute !== "function") return null;
      const v = el.getAttribute(scope.attr);
      if (v === scope.on) return true;
      if (v === scope.off) return false;
    } catch (e) {
    }
    return null;
  }
  function arbitrate(el, candidate) {
    const c = {
      verdict: candidate.verdict || "keep",
      reason: candidate.reason || "pixel",
      force: !!candidate.force,
      params: candidate.params,
      source: candidate.source,
      actionId: candidate.actionId
    };
    if (!ARBITRATE_BYPASS[c.reason]) {
      let manual = null;
      const aid = c.actionId;
      if (!aid || aid === "invert" || aid === "bgInvert" || aid === "keep") {
        manual = manualStateFor(el);
      } else {
        const scope = ACTION_MANUAL_SCOPE[aid];
        manual = scope ? readActionManual(el, scope) : manualStateFor(el);
      }
      if (manual !== null) {
        c.verdict = manual ? "invert" : "keep";
        c.reason = "manual";
        c.source = "manual";
      }
    }
    return c;
  }
  function applyFlagAction(el, actionId, wantOn, reason, onValue) {
    if (!el || typeof el.setAttribute !== "function" || typeof el.getAttribute !== "function") return reason || "";
    const c = arbitrate(el, {
      verdict: wantOn ? "invert" : "keep",
      reason,
      actionId
    });
    const on = c.verdict === "invert";
    try {
      if (on) el.setAttribute(ACTIONS[actionId].attr, onValue === void 0 ? "true" : onValue);
      else el.removeAttribute(ACTIONS[actionId].attr);
    } catch (e) {
    }
    return c.reason;
  }
  function applyBgInvertState(el, wantInvert, reason) {
    if (!el || typeof el.setAttribute !== "function" || typeof el.getAttribute !== "function") return reason || "";
    const c = arbitrate(el, { verdict: wantInvert ? "invert" : "keep", reason });
    try {
      if (c.verdict === "invert") el.setAttribute("data-svi-bginv", "true");
      else el.removeAttribute("data-svi-bginv");
    } catch (e) {
    }
    return c.reason;
  }
  var ACTIONS = {
    invert: {
      id: "invert",
      attr: "data-svi-inverted",
      defaultEnabled: true,
      apply(el, params, source) {
        return applyInvertState(el, true, source || "pixel");
      },
      revert(el) {
        return applyInvertState(el, false, "pixel");
      },
      // 仍过仲裁: 规则驱动的还原不得压过手动结论
      isActive(el) {
        return !!el && typeof el.getAttribute === "function" && el.getAttribute("data-svi-inverted") === "true";
      }
    },
    // v5.0 A13: 背景图反色 —— 属性门 / 写点独立于 invert, 但共用同一仲裁与同一来源表。
    //   原 BgImageEngine 自带一套 manualStateFor + firstMatchingElementRule 的窄链,
    //   是 AC-1「不存在第二处独立优先级判定」的最后一处违例, 此处收口。
    bgInvert: {
      id: "bgInvert",
      attr: "data-svi-bginv",
      defaultEnabled: true,
      apply(el, params, source) {
        return applyBgInvertState(el, true, source || "pixel");
      },
      revert(el) {
        return applyBgInvertState(el, false, "pixel");
      },
      isActive(el) {
        return !!el && typeof el.getAttribute === "function" && el.getAttribute("data-svi-bginv") === "true";
      }
    },
    keep: {
      id: "keep",
      attr: null,
      // v5.0 决策: keep 不写属性 (否则全动作关闭时会增加页面属性写入, 破坏 AC-3)
      defaultEnabled: true,
      apply(el, params, source) {
        return applyInvertState(el, false, source || "pixel");
      },
      revert() {
      },
      isActive() {
        return false;
      }
    },
    // ===== v5.0 阶段 B 新增动作 (全部 defaultEnabled: false, 保守) =====
    // hide: 元素屏蔽。scope='session' 临时 (仅本会话) | 'rule' 永久 (由学习规则承载)
    hide: {
      id: "hide",
      attr: "data-svi-hidden",
      scope: "element",
      defaultEnabled: false,
      apply(el, params, source) {
        const s = (params && params.scope) === "rule" ? "rule" : "session";
        return applyFlagAction(el, "hide", true, source || "manual", s);
      },
      revert(el) {
        return applyFlagAction(el, "hide", false, "pixel");
      },
      isActive(el) {
        return !!el && typeof el.getAttribute === "function" && el.getAttribute("data-svi-hidden") !== null;
      }
    },
    // mask: 遮罩 (全遮挡 / 暗色半透明 / 毛玻璃)。属性值即预设 id, 参数走 :root 变量 (无 inline style)
    mask: {
      id: "mask",
      attr: "data-svi-masked",
      scope: "element",
      defaultEnabled: false,
      apply(el, params, source) {
        const style = params && params.style || state.maskStyle || "dim";
        return applyFlagAction(el, "mask", true, source || "manual", isMaskStyle(style) ? style : "dim");
      },
      revert(el) {
        return applyFlagAction(el, "mask", false, "pixel");
      },
      isActive(el) {
        return !!el && typeof el.getAttribute === "function" && el.getAttribute("data-svi-masked") !== null;
      }
    },
    // dim: 全页温和压暗 (比反色温和; 与 bgReplace 互斥时 dim 优先)
    dim: {
      id: "dim",
      attr: null,
      scope: "page",
      defaultEnabled: false,
      apply() {
        return applyPageDim(true);
      },
      revert() {
        return applyPageDim(false);
      },
      isActive() {
        return !!pageDimNode;
      }
    },
    // peek: 悬停复原的通用门 (页级类 html.svi-peek-on; 由现有 hoverRestore 偏好驱动, 不新增开关)
    peek: {
      id: "peek",
      attr: null,
      scope: "page",
      defaultEnabled: true,
      apply() {
        return setPeekGate(true);
      },
      revert() {
        return setPeekGate(false);
      },
      isActive() {
        try {
          return !!(document.documentElement && document.documentElement.classList.contains("svi-peek-on"));
        } catch (e) {
          return false;
        }
      }
    }
  };
  var MASK_PRESETS = {
    solid: { id: "solid", name: "全遮挡", color: "var(--svi-bg-deep)", opacity: 1, blur: 0, hoverOpacity: 0.15 },
    dim: { id: "dim", name: "暗色半透明", color: "var(--svi-bg-deep)", opacity: 0.75, blur: 0, hoverOpacity: 0.15 },
    frost: { id: "frost", name: "毛玻璃", color: "var(--svi-bg-deep)", opacity: 0.35, blur: 8, hoverOpacity: 0.05 }
  };
  function isMaskStyle(id) {
    return Object.prototype.hasOwnProperty.call(MASK_PRESETS, String(id));
  }
  function maskPseudoAvailable(el) {
    try {
      const view = document.defaultView;
      if (!view || typeof view.getComputedStyle !== "function") return true;
      const cs = view.getComputedStyle(el, "::after");
      if (!cs) return true;
      const c = cs.content;
      if (c === void 0 || c === null) return true;
      const s = String(c).trim();
      return !(s && s !== "none" && s !== "normal");
    } catch (e) {
      return true;
    }
  }
  function actionEnabled(id) {
    try {
      if (id === "peek") return state.hoverRestore === true;
      if (id === "invert" || id === "bgInvert" || id === "keep") return true;
      const a = state.actions && state.actions[id];
      return !!(a && a.enabled);
    } catch (e) {
      return false;
    }
  }
  function enabledActions() {
    return Object.keys(ACTIONS).filter((id) => actionEnabled(id));
  }
  function resolveElementAction(el) {
    const c = resolveStage(el, { src: "" }, "rule");
    if (c && (c.actionId === "hide" || c.actionId === "mask")) return c;
    return null;
  }
  function applyResolvedAction(el, cand) {
    const aid = cand.actionId || "invert";
    const act = ACTIONS[aid];
    if (!act) return false;
    if (!actionEnabled(aid)) {
      try {
        act.revert(el);
      } catch (e) {
      }
      return false;
    }
    try {
      if (cand.verdict === "invert") act.apply(el, cand.params, cand.reason);
      else act.revert(el);
    } catch (e) {
    }
    if (el && typeof el.setAttribute === "function" && cand.stem && state.learnDemote !== false) {
      try {
        el.setAttribute("data-svi-rule-stem", cand.stem);
      } catch (e2) {
      }
    }
    if (cand.reason === "learned" && el) {
      try {
        const sig = shapeSignature(el);
        if (sig) shapeStore.bump(sig, cand.verdict === "invert" ? "invert" : "keep", profileKey());
      } catch (e2) {
      }
    }
    if (cand.verdict === "invert" && (aid === "hide" || aid === "mask")) {
      recordProcessed(el, aid, cand.reason, "");
      pushUndo({ el, src: "", actionId: aid, reason: cand.reason, at: Date.now() });
    }
    return true;
  }
  function maybeAutoCalibrate() {
    try {
      if (state.calibrateAuto === false) return;
      const host = profileKey();
      const s = calibrate.suggest(host);
      if (s.direction !== "tighten") return;
      if (calibrate.apply(host, "tighten")) {
        showToast("已按你的修正自动收紧本站判定（" + s.reason + "）· 可在 元素动作 里恢复默认");
      }
    } catch (e) {
    }
  }
  function sourceDistribution(entries) {
    const out = { byReason: {}, byAction: {}, total: 0 };
    try {
      for (const e of entries || []) {
        if (!e) continue;
        const r = e.reason || "unknown";
        const a = e.actionId || "invert";
        out.byReason[r] = (out.byReason[r] || 0) + 1;
        out.byAction[a] = (out.byAction[a] || 0) + 1;
        out.total += 1;
      }
    } catch (e) {
    }
    return out;
  }
  function mergeRulesInto(localRules, incomingRules) {
    const map = /* @__PURE__ */ new Map();
    for (const r of localRules || []) {
      if (r && r.stem) map.set(r.stem, { stem: r.stem, action: r.action, hits: r.hits || 0, lastAt: r.lastAt || 0 });
    }
    let conflicts = 0;
    let added = 0;
    for (const r of incomingRules || []) {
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
    return { rules: Array.from(map.values()), conflicts, added };
  }
  var pageDimNode = null;
  function applyPageDim(on) {
    try {
      if (!on) {
        if (pageDimNode) {
          try {
            pageDimNode.remove();
          } catch (e) {
          }
          pageDimNode = null;
        }
        return "dim-off";
      }
      if (pageDimNode) return "dim-on";
      const node = document.createElement("div");
      node.className = "svi-page-dim";
      node.setAttribute("aria-hidden", "true");
      (document.body || document.documentElement).appendChild(node);
      pageDimNode = node;
      return "dim-on";
    } catch (e) {
      return "dim-error";
    }
  }
  function setPeekGate(on) {
    try {
      const de = document.documentElement;
      if (!de) return "";
      de.classList.toggle("svi-peek-on", !!on);
    } catch (e) {
    }
    return on ? "peek-on" : "peek-off";
  }
  function syncMaskVars() {
    try {
      const de = document.documentElement;
      if (!de || !de.style) return;
      for (const id of Object.keys(MASK_PRESETS)) {
        const p = MASK_PRESETS[id];
        de.style.setProperty("--svi-mask-" + id + "-color", p.color);
        de.style.setProperty("--svi-mask-" + id + "-opacity", String(p.opacity));
        de.style.setProperty("--svi-mask-" + id + "-blur", (p.blur || 0) + "px");
        de.style.setProperty("--svi-mask-" + id + "-hover", String(p.hoverOpacity));
      }
      const hover = typeof state.maskHoverOpacity === "number" ? state.maskHoverOpacity : 0.15;
      const blur = typeof state.maskBlur === "number" ? state.maskBlur : 8;
      de.style.setProperty("--svi-mask-hover", String(Math.max(0, Math.min(1, hover))));
      de.style.setProperty("--svi-mask-blur-user", Math.max(0, Math.min(40, blur)) + "px");
      de.style.setProperty("--svi-mask-dim-rest", String(Math.max(0, Math.min(1, typeof state.pageDimOpacity === "number" ? state.pageDimOpacity : 0.35))));
    } catch (e) {
    }
  }
  var SOURCES = [
    // —— stage 'override' (决策快照之前) ——
    {
      // v5.0 A13: 元素属性手动结论 (data-svi-manual) —— 服务无 src 的元素 (canvas / 背景图元素),
      //   这类元素没有 src 键可查, 属性是唯一真源。置于 manual 之前: 属性是 per-element 的一手证据,
      //   且与写点 arbitrate 的读取顺序 (manualStateFor 先读属性) 保持一致。
      id: "manualElement",
      stage: "override",
      resolve(el, ctx) {
        if (!el || typeof el.getAttribute !== "function") return null;
        const m = el.getAttribute("data-svi-manual");
        if (m === "invert") return { verdict: "invert", reason: "manual", force: true };
        if (m === "restore") return { verdict: "keep", reason: "manual", force: true };
        return null;
      }
    },
    {
      id: "manual",
      stage: "override",
      resolve(el, ctx) {
        const src = ctx && ctx.src;
        if (!src) return null;
        const ov = state.manualOverrides[manualOverrideKey(profileKey(), src)];
        if (ov === "invert") return { verdict: "invert", reason: "manual", force: true };
        if (ov === "restore") return { verdict: "keep", reason: "manual", force: true };
        return null;
      }
    },
    {
      id: "elementRule",
      stage: "override",
      resolve(el, ctx) {
        const erule = firstMatchingElementRule(el, ctx && ctx.elementRules || []);
        if (!erule) return null;
        const action = erule.action === "invert" ? "invert" : erule.action === "keep" || erule.action === "protect" ? "keep" : erule.action;
        return { verdict: action === "invert" ? "invert" : "keep", action, reason: "element-rule", force: true };
      }
    },
    // —— stage 'rule' (决策快照之后; 顺序 learned → seedProtect → faviconSkip → seedForceInvert) ——
    //   注意 favicon 判定夹在 protect 与 forceInvert 之间, 是现行代码的实际顺序, 不得合并或重排。
    //   v5.3 分级: learnGrading 关时只有 `learned` 生效 (表内容与 v5-1 生效集合一致, 零回归);
    //   开时换成 learnedStrong (种子之前) + learnedWeak (种子之后、像素门之前) ——
    //   恰好实现"弱规则只能覆盖像素结论, 不能压过种子"。
    {
      id: "learned",
      stage: "rule",
      enabled: () => !learnGradingOn(),
      resolve(el) {
        return learnedResolve(el);
      }
    },
    {
      id: "learnedStrong",
      stage: "rule",
      enabled: () => learnGradingOn(),
      resolve(el) {
        return learnedResolve(el, "strong");
      }
    },
    {
      id: "seedProtect",
      stage: "rule",
      resolve(el, ctx) {
        if (safeMatches(el, ctx && ctx.protect || [])) return { verdict: "keep", reason: "protected" };
        return null;
      }
    },
    {
      id: "faviconSkip",
      stage: "rule",
      resolve(el, ctx) {
        const src = ctx && ctx.src;
        if (src && /\.(ico|cur)(\?.*)?$/i.test(src)) return { verdict: "skip", reason: "favicon" };
        return null;
      }
    },
    {
      id: "seedForceInvert",
      stage: "rule",
      resolve(el, ctx) {
        if (safeMatches(el, ctx && ctx.forceInvert || [])) return { verdict: "invert", reason: "seed-force" };
        return null;
      }
    },
    {
      // v5.3 (design D-1): 弱学习规则 —— 只能在所有种子之后、像素门之前出结论。
      // 语义提示: 这**不是** PRD R4 写的"仅像素证据缺失时生效"(现有管线上无法表达,
      // 该段必然抢在像素之前), 面板与 README 如实写明, 不假装等价。
      id: "learnedWeak",
      stage: "rule",
      enabled: () => learnGradingOn(),
      resolve(el) {
        return learnedResolve(el, "weak");
      }
    },
    {
      // v5.3 (design D-4): 形状先验 —— 最弱兜底, 位置在所有规则之后; 默认关。
      id: "shapePrior",
      stage: "rule",
      enabled: () => state.shapePrior === true,
      resolve(el, ctx) {
        return shapePriorResolve(el, ctx);
      }
    }
  ];
  function resolveStage(el, ctx, stage) {
    for (let i = 0; i < SOURCES.length; i++) {
      const s = SOURCES[i];
      if (s.stage !== stage) continue;
      if (typeof s.enabled === "function") {
        let on = false;
        try {
          on = !!s.enabled();
        } catch (e) {
          on = false;
        }
        if (!on) continue;
      }
      let r = null;
      try {
        r = s.resolve(el, ctx || {});
      } catch (e) {
        r = null;
      }
      if (r) {
        if (!r.source) r.source = s.id;
        return r;
      }
    }
    return null;
  }
  function effectiveSourceIds(stage) {
    const out = [];
    for (const s of SOURCES) {
      if (stage && s.stage !== stage) continue;
      if (typeof s.enabled === "function") {
        let on = false;
        try {
          on = !!s.enabled();
        } catch (e) {
          on = false;
        }
        if (!on) continue;
      }
      out.push(s.id);
    }
    return out;
  }
  function learnGradingOn() {
    return state.learnGrading === true;
  }
  function learnedResolve(el, strength) {
    const rule = ruleLearner.decideRuleFor(profileKey(), el, strength);
    if (!rule) return null;
    const a = rule.action;
    if (a === "invert") return { verdict: "invert", reason: "learned", actionId: "invert", stem: rule.stem };
    if (a === "protect") return { verdict: "keep", reason: "learned", actionId: "invert", stem: rule.stem };
    if (a === "hide") return { verdict: "invert", reason: "learned", actionId: "hide", stem: rule.stem };
    if (a === "mask") return { verdict: "invert", reason: "learned", actionId: "mask", stem: rule.stem };
    return null;
  }
  function shapePriorResolve(el) {
    try {
      const sig = shapeSignature(el);
      if (!sig) return null;
      const rec = shapeStore.get(sig);
      if (!rec) return null;
      const minHosts = Math.max(2, Math.min(20, Number(state.shapeMinHosts) || 3));
      if ((rec.hosts ? Object.keys(rec.hosts).length : 0) < minHosts) return null;
      if (rec.invert > rec.keep) return { verdict: "invert", reason: "shape-prior" };
      if (rec.keep > rec.invert) return { verdict: "keep", reason: "shape-prior" };
      return null;
    } catch (e) {
      return null;
    }
  }
  function applyInvertState(el, wantInvert, reason) {
    if (!el || typeof el.setAttribute !== "function" || typeof el.getAttribute !== "function") return reason || "";
    const c = arbitrate(el, {
      verdict: wantInvert ? "invert" : "keep",
      reason
    });
    const want = c.verdict === "invert";
    const why = c.reason;
    try {
      const cur = el.getAttribute("data-svi-inverted") === "true";
      if (cur !== want) {
        if (want) {
          el.setAttribute("data-svi-inverted", "true");
          try {
            StatsManager.count("imagesInverted");
          } catch (e2) {
          }
        } else {
          el.removeAttribute("data-svi-inverted");
        }
      }
    } catch (e) {
    }
    return why;
  }
  var NON_AUTO_REASONS = { manual: 1, "element-rule": 1 };
  function isAutoReason(reason) {
    return !NON_AUTO_REASONS[reason];
  }
  var undoStack = { items: [] };
  function undoMax() {
    return Math.max(1, Math.min(100, Number(state.undoStackSize) || 30));
  }
  function pushUndo(entry) {
    try {
      if (state.undoEnabled === false) return;
      if (!entry || !isAutoReason(entry.reason)) return;
      undoStack.items.push(entry);
      const m = undoMax();
      if (undoStack.items.length > m) undoStack.items.splice(0, undoStack.items.length - m);
      scheduleUndoToast();
    } catch (e) {
    }
  }
  function undoEntry(e, remember) {
    if (!e) return false;
    const act = ACTIONS[e.actionId || "invert"];
    try {
      if (act && e.el && typeof e.el.getAttribute === "function") act.revert(e.el);
    } catch (err) {
    }
    try {
      if (e.el && typeof e.el.removeAttribute === "function") e.el.removeAttribute("data-svi-checked-src");
    } catch (err) {
    }
    if (remember !== false) {
      try {
        if (e.actionId === "invert" || e.actionId === "bgInvert" || !e.actionId) {
          if (e.src) addManualOverride(state.manualOverrides, manualOverrideKey(profileKey(), e.src), "restore", 400);
          if (e.el && typeof e.el.setAttribute === "function") e.el.setAttribute("data-svi-manual", "restore");
          savePrefs();
        } else if (e.actionId === "hide" && e.el) {
          e.el.setAttribute("data-svi-manual-hide", "show");
        } else if (e.actionId === "mask" && e.el) {
          e.el.setAttribute("data-svi-manual-mask", "clear");
        }
      } catch (err) {
      }
    }
    const eng = window.__svi && window.__svi.engines ? window.__svi.engines.image : null;
    if (eng) {
      try {
        if (e.src) eng.decisionBySrc.delete(e.src);
      } catch (err) {
      }
      try {
        if (e.el) eng.observe(e.el);
      } catch (err) {
      }
    }
    return true;
  }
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
  function hideActionToast() {
    try {
      const box = document.getElementById("svi-action-toast");
      if (box) {
        box.style.opacity = "0";
        box.style.pointerEvents = "none";
      }
    } catch (e) {
    }
  }
  function showActionToast(msg, actionLabel, onAction, timeoutMs) {
    if (state.actionToast === false) return null;
    try {
      let box = document.getElementById("svi-action-toast");
      if (!box) {
        box = document.createElement("div");
        box.id = "svi-action-toast";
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
      box.textContent = "";
      const span = document.createElement("span");
      span.textContent = String(msg == null ? "" : msg);
      box.appendChild(span);
      if (actionLabel && typeof onAction === "function") {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.textContent = String(actionLabel);
        btn.style.cssText = "background:rgba(var(--svi-fg-rgb),0.18);color:var(--svi-fg);border:1px solid rgba(var(--svi-fg-rgb),0.45);border-radius:12px;padding:3px 10px;font-size:12px;font-weight:600;cursor:pointer;font-family:inherit;";
        btn.addEventListener("click", (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          try {
            onAction();
          } catch (err) {
          }
          hideActionToast();
        });
        box.appendChild(btn);
      }
      box.style.pointerEvents = "auto";
      box.style.opacity = "1";
      clearTimeout(box._timer);
      box._timer = setTimeout(() => hideActionToast(), timeoutMs || 4e3);
      return box;
    } catch (e) {
      try {
        showToast(msg);
      } catch (e2) {
      }
      return null;
    }
  }
  var undoBatch = { n: 0, timer: null };
  function scheduleUndoToast() {
    if (state.actionToast === false) return;
    undoBatch.n += 1;
    if (undoBatch.timer) return;
    undoBatch.timer = setTimeout(() => {
      undoBatch.timer = null;
      const n = undoBatch.n;
      undoBatch.n = 0;
      if (n < 3) return;
      showActionToast("已自动处理 " + n + " 个元素", "撤销", () => {
        const done = undoLast(n);
        showToast(done ? "已撤销 " + done + " 个" : "没有可撤销的记录");
      });
    }, 150);
  }
  var CORRECTIONS_KEY = "corrections";
  var SENTINEL_WINDOW_MS = 24 * 3600 * 1e3;
  var corrections = {
    data: null,
    load() {
      if (this.data) return this.data;
      let d = null;
      try {
        d = Store.get(CORRECTIONS_KEY, null);
      } catch (e) {
        d = null;
      }
      if (!d || typeof d !== "object" || Array.isArray(d)) d = {};
      this.data = d;
      return d;
    },
    host(h) {
      const d = this.load();
      const k = String(h == null ? "" : h);
      let hd = d[k];
      if (!hd || typeof hd !== "object" || Array.isArray(hd)) hd = {};
      if (typeof hd.falseInvert !== "number") hd.falseInvert = 0;
      if (typeof hd.falseKeep !== "number") hd.falseKeep = 0;
      if (!hd.perSrc || typeof hd.perSrc !== "object" || Array.isArray(hd.perSrc)) hd.perSrc = {};
      if (!hd.perStem || typeof hd.perStem !== "object" || Array.isArray(hd.perStem)) hd.perStem = {};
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
        if (kind === "falseKeep") hd.falseKeep = (hd.falseKeep || 0) + 1;
        else hd.falseInvert = (hd.falseInvert || 0) + 1;
        hd.at = now;
        const tick = (bag, key) => {
          if (!key) return 0;
          const prev = bag[key];
          const rec = prev && now - (prev.at || 0) < SENTINEL_WINDOW_MS ? { n: (prev.n || 0) + 1, at: now } : { n: 1, at: now };
          bag[key] = rec;
          return rec.n;
        };
        const srcHits = tick(hd.perSrc, src);
        const stemHits = tick(hd.perStem, stem);
        const cap = (bag) => {
          const keys = Object.keys(bag);
          if (keys.length <= 200) return;
          keys.sort((a, b) => (bag[a].at || 0) - (bag[b].at || 0));
          for (const k of keys.slice(0, keys.length - 200)) delete bag[k];
        };
        cap(hd.perSrc);
        cap(hd.perStem);
        this.persist();
        return { srcHits, stemHits };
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
      try {
        Store.set(CORRECTIONS_KEY, this.load());
      } catch (e) {
      }
    }
  };
  var processedLog = {
    items: [],
    MAX: 300,
    prune() {
      this.items = this.items.filter((x) => {
        try {
          return !!(x.el && x.el.isConnected);
        } catch (e) {
          return false;
        }
      });
    },
    push(e) {
      this.items.push(e);
      if (this.items.length > this.MAX) this.items.splice(0, this.items.length - this.MAX);
    },
    clear() {
      this.items.length = 0;
    }
  };
  var REASON_ZH = {
    pixel: "像素判定",
    // v6.0 区域分割来源 (阶段 6 接缝新增的 reason 码; source 仍是 'pixel', 不改 SOURCES 形状)
    region: "区域分割判定",
    learned: "学习规则",
    protected: "种子保护",
    "seed-force": "种子强制反色",
    favicon: "favicon",
    "element-rule": "本站元素规则",
    manual: "手动结论",
    "masked-dark": "暗色遮罩否决（保持原样）",
    "transparent-light": "透明底（保持原样）",
    "hidden-rule": "学习规则 · 屏蔽",
    "mask-rule": "学习规则 · 遮罩",
    // v5.4 动图三条 (面板与分布聚合共用)
    "animated-light": "动图 · 全帧浅色",
    "animated-dark": "动图 · 全帧深色",
    "animated-mixed": "动图 · 混合场景（默认保持原样，不支持逐帧切换）",
    "animated-empty": "动图 · 未能取到帧",
    "shape-prior": "形状先验（跨站）",
    skip: "跳过"
  };
  var SITE_MEDIA_KEY = "siteMedia";
  var SITE_MEDIA_MAX = 200;
  var siteMediaStore = {
    data: null,
    pending: 0,
    flushTimer: null,
    load() {
      if (this.data) return this.data;
      let d = null;
      try {
        d = Store.get(SITE_MEDIA_KEY, null);
      } catch (e) {
        d = null;
      }
      if (!d || typeof d !== "object" || Array.isArray(d)) d = {};
      this.data = d;
      return d;
    },
    host(h) {
      const d = this.load();
      const k = String(h == null ? "" : h);
      let hd = d[k];
      if (!hd || typeof hd !== "object" || Array.isArray(hd)) hd = {};
      if (typeof hd.seen !== "number") hd.seen = 0;
      if (typeof hd.inverted !== "number") hd.inverted = 0;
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
        }, 1e3);
      } catch (e) {
      }
    },
    rate(h) {
      try {
        const hd = this.host(h);
        return hd.seen > 0 ? hd.inverted / hd.seen : 0;
      } catch (e) {
        return 0;
      }
    },
    stats(h) {
      try {
        const hd = this.host(h);
        return { seen: hd.seen || 0, inverted: hd.inverted || 0, at: hd.at || 0 };
      } catch (e) {
        return { seen: 0, inverted: 0, at: 0 };
      }
    },
    persist() {
      try {
        Store.set(SITE_MEDIA_KEY, this.load());
      } catch (e) {
      }
    }
  };
  function maskShouldArm(host, opts) {
    const o = opts || {};
    try {
      if (o.override === "off") return { armed: false, reason: "本站已被你设为不遮" };
      if (o.override === "on") return { armed: true, reason: "本站被你强制启用" };
      if (o.hasForceInvert) return { armed: true, reason: "本站内置规则含强制反色选择器" };
      if (o.hasLearnedInvert) return { armed: true, reason: "本站存在学习到的反色规则" };
      const seen = Number(o.seen) || 0;
      const minSeen = Math.max(1, Math.min(50, Number(o.minSeen) || 5));
      const rate = seen > 0 ? (Number(o.inverted) || 0) / seen : 0;
      const th = typeof o.rateThreshold === "number" ? o.rateThreshold : 0.35;
      const pct = Math.round(rate * 100);
      if (seen >= minSeen && rate >= th) {
        return { armed: true, reason: "上次本站反色率 " + pct + "%（≥" + Math.round(th * 100) + "%）" };
      }
      if (seen > 0) return { armed: true, reason: "上次本站反色率 " + pct + "% 未达门，但为避免白色占位仍先遮罩" };
      return { armed: true, reason: "本站尚无历史记录，先遮罩避免白色占位" };
    } catch (e) {
      return { armed: false, reason: "门判定失败" };
    }
  }
  var pendingMask = {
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
    pending: /* @__PURE__ */ new Set(),
    tag(el) {
      try {
        if (!this.armed || runtime.maskPaused) return false;
        if (!el || typeof el.setAttribute !== "function" || typeof el.getAttribute !== "function") return false;
        if (el.getAttribute("data-svi-pending") !== null || el.getAttribute("data-svi-settled") !== null) return false;
        if (el.getAttribute("data-svi-manual") !== null) return false;
        const max = Math.max(1, Math.min(500, Number(state.maskMaxElements) || 80));
        if (this.count >= max) {
          if (!this._over) {
            this._over = true;
            StatsManager.count("maskBudgetExceeded");
          }
          return false;
        }
        if (!this.t0) this.t0 = Date.now();
        el.setAttribute("data-svi-pending", "");
        this.pending.add(el);
        this.count += 1;
        if (!this.bgTimer) {
          this.bgTimer = setTimeout(() => {
            this.bgTimer = null;
            this.settleAll("budget");
          }, Math.max(200, Math.min(5e3, Number(state.maskBudgetMs) || 1200)));
        }
        try {
          this.elTimers = this.elTimers || /* @__PURE__ */ new Set();
          const t2 = setTimeout(() => {
            this.elTimers.delete(t2);
            this.settle(el, "timeout");
          }, Math.max(200, Math.min(5e3, Number(state.maskSettleTimeoutMs) || 800)));
          this.elTimers.add(t2);
        } catch (e) {
        }
        return true;
      } catch (e) {
        return false;
      }
    },
    settle(el, reason) {
      try {
        if (!el || typeof el.getAttribute !== "function") return false;
        if (el.getAttribute("data-svi-pending") === null) return false;
        el.removeAttribute("data-svi-pending");
        el.setAttribute("data-svi-settled", String(reason || "1"));
        this.pending.delete(el);
        this.count = Math.max(0, this.count - 1);
        this.settled += 1;
        if (this.t0) {
          this.totalMs += Date.now() - this.t0;
          this.t0 = 0;
        }
        return true;
      } catch (e) {
        return false;
      }
    },
    settleAll(reason) {
      try {
        if (this.bgTimer) {
          clearTimeout(this.bgTimer);
          this.bgTimer = null;
        }
        if (this.elTimers) {
          for (const t2 of this.elTimers) clearTimeout(t2);
          this.elTimers.clear();
        }
        let n = 0;
        for (const el of Array.from(this.pending)) {
          if (this.settle(el, reason)) n += 1;
        }
        try {
          document.querySelectorAll("[data-svi-pending]").forEach((el) => {
            if (this.settle(el, reason)) n += 1;
          });
        } catch (e) {
        }
        this.pending.clear();
        this.count = 0;
        this.t0 = 0;
        if (reason === "budget") StatsManager.count("maskBudgetExceeded");
        return n;
      } catch (e) {
        return 0;
      }
    },
    avgMs() {
      return this.settled > 0 ? Math.round(this.totalMs / this.settled) : 0;
    },
    // 逃生: Esc / 胶囊按钮 —— 摘除全部并**本会话暂停**
    escape() {
      const n = this.settleAll("escape");
      runtime.maskPaused = true;
      try {
        if (this.observer) this.observer.disconnect();
      } catch (e) {
      }
      showToast("已显示全部内容 · 本会话不再遮罩");
      return n;
    }
  };
  var SHAPE_KEY = "shapes";
  var SHAPE_MAX = 500;
  var SHAPE_MAX_HOSTS = 20;
  function shapeSizeBucket(el) {
    try {
      const w = el && (el.clientWidth || 0) || 0;
      const h = el && (el.clientHeight || 0) || 0;
      const max = Math.max(w, h);
      if (!max) return "0";
      if (max < 32) return "xs";
      if (max < 96) return "s";
      if (max < 240) return "m";
      if (max < 640) return "l";
      return "xl";
    } catch (e) {
      return "0";
    }
  }
  function shapeCtxToken(el) {
    try {
      if (closestContextHit(el, CONTENT_CONTEXT_SELECTOR)) return "content";
      if (closestContextHit(el, CHROME_CONTEXT_SELECTOR)) return "chrome";
    } catch (e) {
    }
    return "unknown";
  }
  function shapeSignature(el) {
    try {
      if (!el) return "";
      const tag = String(el.tagName || "").toLowerCase();
      if (!tag) return "";
      let cls = [];
      if (el.className && typeof el.className === "object" && el.className.baseVal !== void 0) {
        cls = String(el.className.baseVal || "").trim().split(/\s+/).filter(Boolean);
      } else if (typeof el.className === "string") {
        cls = el.className.trim().split(/\s+/).filter(Boolean);
      }
      cls = cls.slice().sort().slice(0, 3);
      return tag + "|" + cls.join(".") + "|" + shapeSizeBucket(el) + "|" + shapeCtxToken(el);
    } catch (e) {
      return "";
    }
  }
  var shapeStore = {
    data: null,
    load() {
      if (this.data) return this.data;
      let d = null;
      try {
        d = Store.get(SHAPE_KEY, null);
      } catch (e) {
        d = null;
      }
      if (!d || typeof d !== "object" || Array.isArray(d)) d = {};
      this.data = d;
      return d;
    },
    get(sig) {
      try {
        return this.load()[sig] || null;
      } catch (e) {
        return null;
      }
    },
    // action: 'invert' | 'keep'。host 只做去重计数 (先验门要求"不同 host 数")
    bump(sig, action, host) {
      if (!sig) return null;
      try {
        const d = this.load();
        let rec = d[sig];
        if (!rec || typeof rec !== "object" || Array.isArray(rec)) rec = { invert: 0, keep: 0, hosts: {} };
        if (!rec.hosts || typeof rec.hosts !== "object" || Array.isArray(rec.hosts)) rec.hosts = {};
        if (action === "invert") rec.invert = (rec.invert || 0) + 1;
        else if (action === "keep") rec.keep = (rec.keep || 0) + 1;
        if (host) rec.hosts[String(host)] = Date.now();
        rec.at = Date.now();
        d[sig] = rec;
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
      } catch (e) {
        return null;
      }
    },
    list() {
      const d = this.load();
      return Object.keys(d).map((sig) => {
        const r = d[sig] || {};
        return {
          sig,
          invert: r.invert || 0,
          keep: r.keep || 0,
          hostCount: Object.keys(r.hosts || {}).length
        };
      });
    },
    remove(sig) {
      const d = this.load();
      if (d[sig]) {
        delete d[sig];
        this.persist();
        return true;
      }
      return false;
    },
    persist() {
      try {
        Store.set(SHAPE_KEY, this.load());
      } catch (e) {
      }
    }
  };
  var calibrate = {
    // 返回 { direction: 'tighten'|'loosen'|null, step, samples, rate, reason }
    suggest(host) {
      try {
        const st = corrections.stats(host);
        const total = (st.falseInvert || 0) + (st.falseKeep || 0);
        const min = Math.max(1, Math.min(50, Number(state.calibrateMinSamples) || 5));
        if (total < min) return { direction: null, step: 0, samples: total, rate: 0, reason: "样本不足" };
        const rate = (st.falseInvert || 0) / total;
        const th = typeof state.falseInvertRate === "number" ? state.falseInvertRate : 0.3;
        if (rate > th) {
          return { direction: "tighten", step: 3, samples: total, rate, reason: "误反占比 " + Math.round(rate * 100) + "% > " + Math.round(th * 100) + "%" };
        }
        if (rate < 1 - th && st.falseKeep >= min) {
          return { direction: "loosen", step: 3, samples: total, rate, reason: "误保占比 " + Math.round((1 - rate) * 100) + "% > " + Math.round(th * 100) + "%" };
        }
        return { direction: null, step: 0, samples: total, rate, reason: "无需调整" };
      } catch (e) {
        return { direction: null, step: 0, samples: 0, rate: 0, reason: "计算失败" };
      }
    },
    // 应用一次校准: 写站点覆盖的阈值字段。
    //
    // **必须区分两条路径的阈值** —— 图片浅色判定用的是 imgLumCutoff / imgAreaThreshold / imgTolerance,
    // 而 whiteThreshold / lumThreshold 是**视频**的。误反计数不区分来源, 所以两侧一起收紧。
    apply(host, direction) {
      try {
        if (direction !== "tighten" && direction !== "loosen") return false;
        const sign = direction === "tighten" ? 1 : -1;
        const ov = state.siteOverrides = state.siteOverrides || {};
        const cur = ov[host] && typeof ov[host] === "object" ? ov[host] : {};
        const step = (v, def, lo, hi) => {
          const base = typeof v === "number" ? v : def;
          return Math.round(Math.max(lo, Math.min(hi, base + sign * 3)) * 10) / 10;
        };
        cur.imgLumCutoff = step(cur.imgLumCutoff, Number(state.imgLumCutoff) || 180, 150, 215);
        cur.imgAreaThreshold = step(cur.imgAreaThreshold, Number(state.imgAreaThreshold) || 48, 30, 75);
        cur.whiteThreshold = step(cur.whiteThreshold, Number(state.whiteThreshold) || 60, 45, 80);
        cur.lumThreshold = step(cur.lumThreshold, Number(state.lumThreshold) || 210, 190, 230);
        cur.calibratedAt = Date.now();
        ov[host] = cur;
        savePrefs();
        try {
          const hd = corrections.host(host);
          hd.falseInvert = 0;
          hd.falseKeep = 0;
          corrections.persist();
        } catch (e2) {
        }
        try {
          invalidateProfileCache();
        } catch (e2) {
        }
        try {
          const eng = window.__svi && window.__svi.engines ? window.__svi.engines.image : null;
          if (eng && typeof eng.clearCacheAndRescan === "function") eng.clearCacheAndRescan();
        } catch (e2) {
        }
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
        if (!cur || typeof cur !== "object") return false;
        delete cur.imgLumCutoff;
        delete cur.imgAreaThreshold;
        delete cur.whiteThreshold;
        delete cur.lumThreshold;
        delete cur.calibratedAt;
        if (!Object.keys(cur).length) delete ov[host];
        savePrefs();
        try {
          invalidateProfileCache();
        } catch (e2) {
        }
        try {
          const eng = window.__svi && window.__svi.engines ? window.__svi.engines.image : null;
          if (eng && typeof eng.clearCacheAndRescan === "function") eng.clearCacheAndRescan();
        } catch (e2) {
        }
        return true;
      } catch (e) {
        return false;
      }
    },
    // 本 host 是否已被校准过 (面板展示)
    calibrated(host) {
      try {
        const cur = (state.siteOverrides || {})[host];
        return !!(cur && typeof cur.calibratedAt === "number");
      } catch (e) {
        return false;
      }
    }
  };
  function recordProcessed(el, actionId, reason, src) {
    try {
      processedLog.prune();
      let stem = "";
      try {
        stem = selectorStem(el);
      } catch (e) {
        stem = "";
      }
      processedLog.push({
        el,
        actionId,
        reason: reason || "",
        at: Date.now(),
        stem,
        src: src || ""
      });
    } catch (e) {
    }
  }
  function showToast(msg) {
    let toast = null;
    try {
      toast = document.getElementById("svi-toast");
    } catch (e) {
      return;
    }
    if (!toast) {
      try {
        toast = document.createElement("div");
        toast.id = "svi-toast";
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
    toast.style.opacity = "1";
    clearTimeout(toast._timer);
    toast._timer = setTimeout(() => {
      toast.style.opacity = "0";
    }, 1600);
  }
  function extractCssUrls(bgValue) {
    const out = [];
    if (!bgValue || typeof bgValue !== "string") return out;
    const re = /url\((['"]?)([^'")]+)\1\)/g;
    let m;
    while ((m = re.exec(bgValue)) !== null) {
      out.push(m[2].trim());
      if (out.length >= 5) break;
    }
    return out;
  }
  function loadImageEl(url, timeoutMs) {
    const timeout = timeoutMs || 8e3;
    return new Promise((resolve, reject) => {
      const im = new Image();
      let settled = false;
      const to = setTimeout(() => {
        if (!settled) {
          settled = true;
          reject(new Error("image load timeout"));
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
          reject(new Error("image load error"));
        }
      };
      im.src = url;
    });
  }
  function downloadJsonFile(filename, obj) {
    try {
      const data = JSON.stringify(obj, null, 2);
      const blob = new Blob([data], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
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
  function pickJsonFile(onParsed, onFail) {
    try {
      const input = document.createElement("input");
      input.type = "file";
      input.accept = "application/json,.json";
      input.addEventListener("change", () => {
        const file = input.files && input.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
          try {
            onParsed(JSON.parse(String(reader.result)));
          } catch (e) {
            if (typeof onFail === "function") onFail(e);
          }
        };
        reader.onerror = () => {
          if (typeof onFail === "function") onFail(reader.error || new Error("file read failed"));
        };
        reader.readAsText(file);
      });
      input.click();
      return true;
    } catch (e) {
      if (typeof onFail === "function") onFail(e);
      return false;
    }
  }

  // src/core/site-rules.js
  var BUILTIN_RULES = [
    {
      pattern: "bilibili.com",
      name: "哔哩哔哩",
      protect: [".bpx-player-control-wrap", ".bili-danmaku", ".squirtle-video-page", ".bilibili-player-video-danmaku"],
      forceInvert: [],
      bgImageSelectors: [".b-img__inner", ".reply-image .b-img", '[class*="image-box"] img', ".bili-comment-image"],
      disableVideoAuto: false,
      bgReplace: false
    },
    {
      pattern: "live.bilibili.com",
      name: "哔哩哔哩直播",
      protect: [".bilibili-live-player-video-danmaku", ".bpx-player-control-wrap"],
      forceInvert: [],
      bgImageSelectors: [],
      disableVideoAuto: true,
      bgReplace: false
    },
    {
      pattern: "github.com",
      name: "GitHub",
      protect: [".Avatar", ".avatar", 'img[src*="identicons"]'],
      forceInvert: [".markdown-body img", 'img[src*="camo.githubusercontent.com"]'],
      bgImageSelectors: [],
      disableVideoAuto: false,
      bgReplace: false
    },
    {
      pattern: "docs.google.com",
      name: "Google Docs",
      protect: [".kix-appview-editor", ".kix-page", ".kix-canvas-tile-content", ".kix-toolbar", ".docs-titlebar"],
      forceInvert: [],
      bgImageSelectors: [],
      disableVideoAuto: true,
      bgReplace: false,
      noPageDark: true
    },
    {
      pattern: "163.com",
      name: "网易 163 (邮箱/门户/博客)",
      protect: [],
      forceInvert: [".mail-body img", 'img[src*="coremail"]'],
      bgImageSelectors: ['[class*="bg-img"]', ".mail-bg"],
      disableVideoAuto: false,
      bgReplace: true
    },
    {
      pattern: "zhihu.com",
      name: "知乎",
      protect: [".Avatar", ".avatar"],
      forceInvert: [".RichContent-inner img"],
      bgImageSelectors: [],
      disableVideoAuto: false,
      bgReplace: false
    },
    {
      pattern: "weibo.com",
      name: "微博",
      protect: [".avatar"],
      forceInvert: [],
      bgImageSelectors: [],
      disableVideoAuto: false,
      bgReplace: false
    },
    {
      pattern: "youtube.com",
      name: "YouTube",
      protect: [".ytp-chrome-bottom", ".ytp-chrome-controls", ".ytp-cued-thumbnail-overlay"],
      forceInvert: [],
      bgImageSelectors: [],
      disableVideoAuto: false,
      bgReplace: false
    },
    {
      pattern: "douyin.com",
      name: "抖音",
      protect: [".xg-controls", ".xgplayer"],
      forceInvert: [],
      bgImageSelectors: [],
      disableVideoAuto: false,
      bgReplace: false
    },
    {
      pattern: "iqiyi.com",
      name: "爱奇艺",
      protect: [".iqp-player-interface"],
      forceInvert: [],
      bgImageSelectors: [],
      disableVideoAuto: false,
      bgReplace: false
    },
    {
      pattern: "youku.com",
      name: "优酷",
      protect: [".kui-control-bar"],
      forceInvert: [],
      bgImageSelectors: [],
      disableVideoAuto: false,
      bgReplace: false
    },
    {
      pattern: "v.qq.com",
      name: "腾讯视频",
      protect: [".txp_player_controls", ".txp-popup"],
      forceInvert: [],
      bgImageSelectors: [],
      disableVideoAuto: false,
      bgReplace: false
    },
    {
      pattern: "twitter.com",
      name: "Twitter/X",
      protect: [],
      forceInvert: [],
      bgImageSelectors: [],
      disableVideoAuto: false,
      bgReplace: false
    },
    {
      pattern: "x.com",
      name: "Twitter/X",
      protect: [],
      forceInvert: [],
      bgImageSelectors: [],
      disableVideoAuto: false,
      bgReplace: false
    },
    {
      pattern: "qq.com",
      name: "腾讯 (QQ/邮箱/门户)",
      protect: [".avatar"],
      forceInvert: [],
      bgImageSelectors: [],
      disableVideoAuto: false,
      bgReplace: false
    },
    {
      pattern: "taobao.com",
      name: "淘宝",
      protect: ['[class*="avatar"]'],
      forceInvert: [],
      bgImageSelectors: [],
      disableVideoAuto: false,
      bgReplace: false
    },
    {
      pattern: "jd.com",
      name: "京东",
      protect: ["#ttbar-login", ".avatar"],
      forceInvert: [],
      bgImageSelectors: [],
      disableVideoAuto: false,
      bgReplace: false
    },
    {
      pattern: "stackoverflow.com",
      name: "Stack Overflow",
      protect: [".s-avatar"],
      forceInvert: [".s-prose img"],
      bgImageSelectors: [],
      disableVideoAuto: false,
      bgReplace: false
    },
    {
      pattern: "juejin.cn",
      name: "掘金",
      protect: [".avatar"],
      forceInvert: [".markdown-body img"],
      bgImageSelectors: [],
      disableVideoAuto: false,
      bgReplace: false
    },
    {
      pattern: "csdn.net",
      name: "CSDN",
      protect: [".avatar", ".profile-img"],
      forceInvert: ["#content_views img", ".markdown_views img"],
      bgImageSelectors: [],
      disableVideoAuto: false,
      bgReplace: false
    }
  ];
  function findBuiltinRule(host) {
    for (const rule of BUILTIN_RULES) {
      if (hostMatchesPattern(host, rule.pattern)) return rule;
    }
    return null;
  }
  function findUserOverride(host) {
    const patterns = Object.keys(state.siteOverrides || {});
    patterns.sort((a, b) => b.length - a.length);
    for (const p of patterns) {
      if (hostMatchesPattern(host, p)) {
        return { pattern: p, override: state.siteOverrides[p] };
      }
    }
    return null;
  }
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
      imgFxMode: state.imgFxMode || "full",
      disableVideoAuto: rule ? !!rule.disableVideoAuto : false,
      protect: rule ? (rule.protect || []).slice() : [],
      forceInvert: rule ? (rule.forceInvert || []).slice() : [],
      bgImageSelectors: rule ? (rule.bgImageSelectors || []).slice() : [],
      excludeSelectors: [],
      shieldColors: (state.shieldColors || []).slice(),
      elementRules: []
      // v3.3: 命中本机的用户元素级规则 (数组顺序即优先级)
    };
    const erAll = Array.isArray(state.elementRules) ? state.elementRules : [];
    for (const er of erAll) {
      if (er && (er.pattern === "*" || hostMatchesPattern(host, er.pattern))) profile.elementRules.push(er);
    }
    if (rule && rule.bgReplace) profile.bgReplace = true;
    if (rule && rule.noPageDark === true) profile.bgReplace = false;
    if (rule && Array.isArray(rule.excludeSelectors)) profile.excludeSelectors.push(...rule.excludeSelectors);
    if (state.siteMode === "blacklist") {
      const bl = state.siteBlacklist || [];
      if (bl.some((p) => hostMatchesPattern(host, p))) profile.enabled = false;
    } else if (state.siteMode === "whitelist") {
      const wl = state.siteWhitelist || [];
      if (!wl.some((p) => hostMatchesPattern(host, p))) profile.enabled = false;
    }
    if (override && typeof override === "object") {
      if (override.enabled !== void 0) profile.enabled = !!override.enabled;
      if (override.videoInvert !== void 0) profile.videoInvert = !!override.videoInvert;
      if (override.imageInvert !== void 0) profile.imageInvert = !!override.imageInvert;
      if (override.bgReplace !== void 0) profile.bgReplace = !!override.bgReplace;
      if (override.imgFxMode !== void 0 && override.imgFxMode !== null) profile.imgFxMode = override.imgFxMode;
      if (Array.isArray(override.excludeSelectors)) profile.excludeSelectors.push(...override.excludeSelectors);
      if (Array.isArray(override.shieldColors)) profile.shieldColors.push(...override.shieldColors);
      const numOrNull = (v, lo, hi) => typeof v === "number" && isFinite(v) && v >= lo && v <= hi ? v : null;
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
  var profileCache = /* @__PURE__ */ new Map();
  function getSiteProfile() {
    const host = profileKey();
    const cached = profileCache.get(host);
    if (cached && cached.rev === prefsRevision) return cached.profile;
    const profile = resolveSiteProfile(host);
    profileCache.set(host, { rev: prefsRevision, profile });
    return profile;
  }
  var pendingStyleNodes = [];
  var rootReadyWaiters = [];
  var rootWatcherArmed = false;
  var rootFlushDone = false;
  var rootWatchObserver = null;
  var rootWatchTimer = null;
  var rootWatchTries = 0;
  var rootWatchEvents = [];
  var rootUnreadyWarned = false;
  var ROOT_WATCH_MAX_TRIES = 8;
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
    const id = el.id || "";
    if (id) {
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
    if (typeof fn !== "function") return;
    if (document.documentElement) {
      flushRootReady();
      try {
        fn();
      } catch (e) {
      }
      return;
    }
    rootReadyWaiters.push(fn);
    armRootWatcher();
  }
  function flushRootReady() {
    if (rootFlushDone) return true;
    if (!document.documentElement) return false;
    rootFlushDone = true;
    disarmRootWatcher();
    const nodes = pendingStyleNodes.splice(0, pendingStyleNodes.length);
    for (let i = 0; i < nodes.length; i++) {
      if (!attachStyleNode(nodes[i])) {
        console.warn("[SmartInvert] 样式节点挂载失败 (根已就绪但 appendChild 未成功): #" + (nodes[i].id || "(无 id)"));
      }
    }
    const waiters = rootReadyWaiters.splice(0, rootReadyWaiters.length);
    for (let i = 0; i < waiters.length; i++) {
      try {
        waiters[i]();
      } catch (e) {
      }
    }
    return true;
  }
  function armRootWatcher() {
    if (rootWatcherArmed || rootFlushDone) return;
    rootWatcherArmed = true;
    try {
      rootWatchObserver = new MutationObserver(() => {
        flushRootReady();
      });
      rootWatchObserver.observe(document, { childList: true });
    } catch (e) {
      rootWatchObserver = null;
    }
    try {
      const onReady = () => {
        flushRootReady();
      };
      document.addEventListener("readystatechange", onReady);
      document.addEventListener("DOMContentLoaded", onReady);
      rootWatchEvents = [["readystatechange", onReady], ["DOMContentLoaded", onReady]];
    } catch (e) {
    }
    const tick = () => {
      rootWatchTimer = null;
      if (rootFlushDone) return;
      if (flushRootReady()) return;
      rootWatchTries++;
      if (rootWatchTries >= ROOT_WATCH_MAX_TRIES) {
        if (!rootUnreadyWarned) {
          rootUnreadyWarned = true;
          console.warn(
            "[SmartInvert] 根节点迟迟未就绪: " + pendingStyleNodes.length + " 个样式节点, " + rootReadyWaiters.length + " 个启动动作未落地 (样式不生效的原因通常是这一条)"
          );
        }
        return;
      }
      rootWatchTimer = setTimeout(tick, 50 * rootWatchTries);
    };
    try {
      rootWatchTimer = setTimeout(tick, 0);
    } catch (e) {
    }
  }
  function disarmRootWatcher() {
    rootWatcherArmed = false;
    try {
      if (rootWatchObserver) rootWatchObserver.disconnect();
    } catch (e) {
    }
    rootWatchObserver = null;
    if (rootWatchTimer) {
      try {
        clearTimeout(rootWatchTimer);
      } catch (e) {
      }
      rootWatchTimer = null;
    }
    for (let i = 0; i < rootWatchEvents.length; i++) {
      try {
        document.removeEventListener(rootWatchEvents[i][0], rootWatchEvents[i][1]);
      } catch (e) {
      }
    }
    rootWatchEvents = [];
  }

  // src/core/video-fx-engine.js
  var VideoFxEngine = class {
    constructor(probe) {
      this.probe = probe || null;
      this.available = true;
      this.unavailableReason = "";
      this.state = null;
      this.ro = null;
      this.rectTimer = null;
      this.detectSupport();
      window.__svi_video_fx = this;
    }
    detectSupport() {
      try {
        const c = document.createElement("canvas");
        const gl = c.getContext("webgl", { preserveDrawingBuffer: true, antialias: false });
        this.available = !!gl;
        if (!gl) this.unavailableReason = "webgl-unavailable";
      } catch (e) {
        this.available = false;
        this.unavailableReason = "webgl-error";
      }
    }
    // 模式映射: videoFxMode + 反色状态 → u_mode; overlay 接管时返回 true
    handles(video) {
      if (!this.state || !this.state.active) return false;
      if (!video || this.state.video !== video) return false;
      return state.videoFxMode !== "off" && this.available;
    }
    // 与 HIL 状态机同步: invertActive → 覆盖层显示/隐藏
    sync(video, invertActive) {
      if (!this.available || state.videoFxMode === "off") {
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
          return;
        }
      }
      const st = this.state;
      st.desired = invertActive;
      if (!invertActive) {
        st.canvas.style.display = "none";
        return;
      }
      st.canvas.style.display = "block";
      st.mode = state.videoFxMode === "luma" ? 1 : state.videoFxMode === "key" ? 2 : 0;
      this.ensureLoop();
    }
    // 定位宿主: 最近 positioned/transformed 祖先; 视频自身 fixed → body 托管
    findOverlayHost(video) {
      try {
        const vcs = window.getComputedStyle(video);
        let n = video.parentElement;
        while (n && n !== document.documentElement) {
          const cs = window.getComputedStyle(n);
          if (cs.position !== "static" || cs.transform && cs.transform !== "none" || cs.filter && cs.filter !== "none") {
            return { host: n, fixed: false };
          }
          n = n.parentElement;
        }
        if (vcs && vcs.position === "fixed") {
          return { host: document.body || document.documentElement, fixed: true };
        }
      } catch (e) {
      }
      return null;
    }
    createOverlay(video) {
      const loc = this.findOverlayHost(video);
      if (!loc) return false;
      try {
        const canvas = document.createElement("canvas");
        canvas.className = "svi-fx-overlay";
        const gl = canvas.getContext("webgl", { preserveDrawingBuffer: true, antialias: false, alpha: false });
        if (!gl) {
          this.available = false;
          this.unavailableReason = "webgl-unavailable";
          return false;
        }
        canvas.addEventListener("webglcontextlost", (e) => {
          try {
            e.preventDefault();
          } catch (err) {
          }
          this.available = false;
          this.unavailableReason = "webgl-context-lost";
          this.teardown();
          try {
            if (this.probe && this.probe.currentVideo) this.probe.applyFilterToCurrent();
          } catch (err) {
          }
        });
        const program = this.buildProgram(gl);
        if (!program) {
          this.available = false;
          this.unavailableReason = "shader-compile-failed";
          return false;
        }
        canvas.style.display = "none";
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
          frameTimer: null
        };
        this.state = st;
        this.positionOverlay();
        if (!this.ro && typeof ResizeObserver !== "undefined") {
          this.ro = new ResizeObserver(() => {
            clearTimeout(this.rectTimer);
            this.rectTimer = setTimeout(() => {
              try {
                this.positionOverlay();
              } catch (e) {
              }
            }, 100);
          });
        }
        if (this.ro) {
          try {
            this.ro.observe(video);
          } catch (e) {
          }
        }
        if (!this._onWin) {
          this._onWin = () => {
            clearTimeout(this.rectTimer);
            this.rectTimer = setTimeout(() => this.positionOverlay(), 150);
          };
          window.addEventListener("resize", this._onWin);
        }
        return true;
      } catch (e) {
        this.available = false;
        this.unavailableReason = "overlay-create-failed";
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
        const radius = cs.borderRadius && cs.borderRadius !== "0px" ? cs.borderRadius : "";
        if (st.fixed) {
          st.canvas.style.position = "fixed";
          st.canvas.style.left = vRect.left + "px";
          st.canvas.style.top = vRect.top + "px";
        } else {
          const hostRect = st.canvas.parentElement.getBoundingClientRect();
          const hcs = window.getComputedStyle(st.canvas.parentElement);
          const bl = parseFloat(hcs.borderLeftWidth) || 0;
          const bt = parseFloat(hcs.borderTopWidth) || 0;
          st.canvas.style.position = "absolute";
          st.canvas.style.left = vRect.left - hostRect.left - bl + "px";
          st.canvas.style.top = vRect.top - hostRect.top - bt + "px";
        }
        st.canvas.style.width = vRect.width + "px";
        st.canvas.style.height = vRect.height + "px";
        if (radius) st.canvas.style.borderRadius = radius;
        const vz = parseInt(cs.zIndex, 10);
        st.canvas.style.zIndex = String(isFinite(vz) ? vz + 1 : 1);
        const vw = st.video.videoWidth || Math.round(vRect.width) || 640;
        const vh = st.video.videoHeight || Math.round(vRect.height) || 360;
        const scale = Math.min(1, 1920 / vw, 1080 / vh);
        const iw = Math.max(2, Math.round(vw * scale));
        const ih = Math.max(2, Math.round(vh * scale));
        if (st.canvas.width !== iw || st.canvas.height !== ih) {
          st.canvas.width = iw;
          st.canvas.height = ih;
        }
      } catch (e) {
      }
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
        const aPos = gl.getAttribLocation(prog, "a_pos");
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
        for (const name of ["u_mode", "u_lumCutoff", "u_satCutoff", "u_key", "u_tol2", "u_rect", "u_brightness", "u_contrast", "u_saturate", "u_sepia", "u_gray"]) {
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
        } catch (e) {
        }
        if (typeof st.video.requestVideoFrameCallback === "function") {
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
      try {
        if (gl.isContextLost && gl.isContextLost()) return;
      } catch (e) {
      }
      try {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, st.video);
      } catch (e) {
        if (e && (e.name === "SecurityError" || /security|tainted|cross-origin/i.test(String(e.message || "")))) {
          this.available = false;
          this.unavailableReason = "video-tainted";
          this.teardown();
          try {
            if (this.probe && this.probe.currentVideo) this.probe.applyFilterToCurrent();
          } catch (err) {
          }
        }
        return;
      }
      gl.viewport(0, 0, st.canvas.width, st.canvas.height);
      let effectiveMode = st.mode;
      if (state.videoSameFrameSync !== false && state.autoDetect && !runtime.userRejectedScene) {
        try {
          const det = window.__svi && window.__svi.engines ? window.__svi.engines.detector : null;
          if (det && !det.isCorsRestricted) {
            const sample = det.detect(st.video);
            if (sample && sample.scene === "normal") {
              effectiveMode = -1;
            }
          }
        } catch (e) {
        }
      }
      const p = state.imgFxParams || {};
      gl.uniform1f(uni.u_mode, effectiveMode);
      gl.uniform1f(uni.u_lumCutoff, p.lumCutoff != null ? p.lumCutoff : 190);
      gl.uniform1f(uni.u_satCutoff, p.satCutoff != null ? p.satCutoff : 0.3);
      const keyRgb = hexToRgb(p.keyColor || "#ffffff");
      gl.uniform3f(uni.u_key, keyRgb[0] / 255, keyRgb[1] / 255, keyRgb[2] / 255);
      const tol = p.keyTol != null ? p.keyTol : 60;
      gl.uniform1f(uni.u_tol2, tol * tol);
      gl.uniform4f(uni.u_rect, -1, -1, -1, -1);
      let b = 1;
      let c = 1;
      let s = 1;
      if (state.presetId === "custom") {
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
      const tune = state.videoTune && state.videoTune.enabled === true ? state.videoTune : null;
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
      } catch (e) {
      }
      if (st.frameTimer != null) {
        try {
          cancelAnimationFrame(st.frameTimer);
        } catch (e) {
        }
      }
      this.state = null;
      try {
        if (this.ro) this.ro.disconnect();
      } catch (e) {
      }
    }
    // 画中画: 处理后的 overlay canvas (或视频本体) captureStream → 隐藏 video → PiP
    async openPiP() {
      let stream = null;
      let pipVideo = null;
      const cleanup = () => {
        try {
          if (stream) stream.getTracks().forEach((t2) => t2.stop());
        } catch (e) {
        }
        try {
          if (pipVideo) pipVideo.remove();
        } catch (e) {
        }
      };
      try {
        if (!document.pictureInPictureEnabled) {
          showToast("当前浏览器不支持画中画");
          return false;
        }
        const video = this.probe && this.probe.currentVideo;
        if (!video) {
          showToast("未找到活动视频");
          return false;
        }
        const source = this.state && this.state.active && this.state.desired ? this.state.canvas : video;
        stream = source.captureStream(30);
        pipVideo = document.createElement("video");
        pipVideo.muted = true;
        pipVideo.playsInline = true;
        pipVideo.style.cssText = "position:fixed;width:1px;height:1px;opacity:0;pointer-events:none;";
        pipVideo.srcObject = stream;
        (document.body || document.documentElement).appendChild(pipVideo);
        await pipVideo.play();
        pipVideo.addEventListener("leavepictureinpicture", cleanup, { once: true });
        await pipVideo.requestPictureInPicture();
        StatsManager.count("pipActivations");
        return true;
      } catch (e) {
        cleanup();
        showToast("画中画启动失败: " + (e && e.message ? e.message : "未知错误"));
        return false;
      }
    }
    // 供基准测试: 处理流 (overlay 优先, 回退视频本体)
    captureProcessedStream(video) {
      const source = this.state && this.state.active && this.state.video === video ? this.state.canvas : video;
      return source.captureStream(30);
    }
  };
  var VideoPrefetchScanner = class {
    constructor(timeline) {
      this.timeline = timeline || null;
      this.status = "idle";
      this.reason = "disabled";
      this.scannedSegs = 0;
      this._probeVideo = null;
      this._canvas = null;
      this._ctx = null;
      this._timer = null;
      this._activeKey = "";
      this._nextTime = 0;
      this._openWhiteStart = null;
    }
    classifyEligibility(video) {
      if (!state.videoPrefetchScan) return { ok: false, reason: "disabled" };
      if (!video) return { ok: false, reason: "no-video" };
      const dur = Number(video.duration);
      if (!isFinite(dur) || dur <= 0) return { ok: false, reason: "live" };
      if (video.mediaKeys) return { ok: false, reason: "drm" };
      const src = String(video.currentSrc || video.src || "");
      if (!src) return { ok: false, reason: "no-src" };
      if (video.srcObject || src.indexOf("blob:") === 0) return { ok: false, reason: "mse-blob" };
      try {
        const u = new URL(src, location.href);
        if (u.origin !== location.origin && !video.crossOrigin) {
          return { ok: false, reason: "cors" };
        }
      } catch (e) {
        return { ok: false, reason: "cors" };
      }
      return { ok: true, reason: "eligible", src, duration: dur };
    }
    startFor(video) {
      const check = this.classifyEligibility(video);
      if (!check.ok) {
        this.status = check.reason === "disabled" ? "idle" : "degraded";
        this.reason = check.reason;
        this.stop(false);
        return false;
      }
      const key = this.timeline ? this.timeline.storageKey(video) : check.src;
      if (this._activeKey === key && this._probeVideo) return true;
      this.stop(true);
      this._activeKey = key;
      this.status = "scanning";
      this.reason = "ok";
      this._nextTime = Math.max(0, (Number(video.currentTime) || 0) + 2);
      this._openWhiteStart = null;
      try {
        const pv = document.createElement("video");
        pv.muted = true;
        pv.preload = "auto";
        pv.playsInline = true;
        if (video.crossOrigin) pv.crossOrigin = video.crossOrigin;
        pv.src = check.src;
        this._probeVideo = pv;
        this._canvas = document.createElement("canvas");
        this._canvas.width = 16;
        this._canvas.height = 16;
        this._ctx = this._canvas.getContext("2d", { willReadFrequently: true });
        this._scheduleStep(video, check.duration);
        return true;
      } catch (e) {
        this.status = "degraded";
        this.reason = "unsupported";
        this.stop(false);
        return false;
      }
    }
    _scheduleStep(mainVideo, duration) {
      if (this.status !== "scanning" || !this._probeVideo || !state.videoPrefetchScan) return;
      const pv = this._probeVideo;
      const nowT = Number(mainVideo.currentTime) || 0;
      const horizon = Math.min(duration - 0.5, nowT + 15);
      if (this._nextTime < nowT + 1) this._nextTime = Math.min(horizon, nowT + 2);
      if (this._nextTime > horizon) {
        this._timer = setTimeout(() => this._scheduleStep(mainVideo, duration), 1e3);
        return;
      }
      const targetT = this._nextTime;
      this._nextTime += 1;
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
          const isWhite = white / total >= (state.whiteThreshold || 60) / 100 && satSum / total <= 0.22;
          if (isWhite && this._openWhiteStart === null) {
            this._openWhiteStart = Math.max(0, targetT - 0.5);
          } else if (!isWhite && this._openWhiteStart !== null && this.timeline) {
            const t0 = this._openWhiteStart;
            const t1 = targetT;
            this._openWhiteStart = null;
            if (t1 - t0 >= 0.4) {
              const entry = this.timeline.data[this._activeKey] || {
                dur: String(Math.round(duration * 10) / 10),
                segs: [],
                updatedAt: 0
              };
              entry.segs.push([t0, t1]);
              entry.segs = mergeSegments(entry.segs, this.timeline.MERGE_GAP_MS);
              entry.updatedAt = Date.now();
              this.timeline.data[this._activeKey] = entry;
              this.scannedSegs += 1;
            }
          }
        } catch (e) {
          this.status = "degraded";
          this.reason = "cors";
          this.stop(false);
          return;
        }
        this._timer = setTimeout(() => this._scheduleStep(mainVideo, duration), 120);
      };
      pv.addEventListener("seeked", onSeeked, { once: true });
      pv.addEventListener("error", () => {
        this.status = "degraded";
        this.reason = "decode-error";
        this.stop(false);
      }, { once: true });
      try {
        pv.currentTime = targetT;
      } catch (e) {
        this.status = "degraded";
        this.reason = "seek-error";
        this.stop(false);
      }
    }
    stop(resetStatus) {
      if (this._timer) {
        clearTimeout(this._timer);
        this._timer = null;
      }
      if (this._probeVideo) {
        try {
          this._probeVideo.removeAttribute("src");
          this._probeVideo.load();
        } catch (e) {
        }
        this._probeVideo = null;
      }
      this._activeKey = "";
      this._openWhiteStart = null;
      if (resetStatus) {
        this.status = "idle";
        this.reason = state.videoPrefetchScan ? "idle" : "disabled";
      }
    }
    diagnostics() {
      return {
        enabled: !!state.videoPrefetchScan,
        status: this.status,
        reason: this.reason,
        scannedSegs: this.scannedSegs
      };
    }
  };
  function mediaDominanceActive() {
    try {
      const hil = window.__svi && window.__svi.engines ? window.__svi.engines.hil : null;
      return !!(hil && hil.mediaDominant);
    } catch (e) {
      return false;
    }
  }

  // src/core/bg-replace-engine.js
  var BackgroundReplaceEngine = class {
    constructor() {
      this.active = false;
      this.activatedOnce = false;
      this.scanGen = 0;
      this.profile = null;
      this.bucketsBg = /* @__PURE__ */ new Map();
      this.bucketsFg = /* @__PURE__ */ new Map();
      this.bucketsBd = /* @__PURE__ */ new Map();
      this.shieldRgb = [];
      this.exclusionSelector = LOGIN_SELECTORS.join(",");
      this.pendingRoots = /* @__PURE__ */ new Set();
      this.rescanTimer = null;
      this.styleNode = null;
      this.partialEls = /* @__PURE__ */ new Set();
      this.initObserver();
    }
    initObserver() {
      try {
        this.mo = new MutationObserver((records) => this.onMutations(records));
        this.mo.observe(document.documentElement || document.body, {
          childList: true,
          subtree: true
        });
      } catch (e) {
      }
    }
    onMutations(records) {
      if (!this.active) return;
      let added = 0;
      for (const m of records) {
        if (m.type === "childList") {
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
        this.rescanTimer = setTimeout(() => this.flushPendingRoots(), 800);
      }
    }
    flushPendingRoots() {
      if (!this.active) return;
      if (document.hidden) {
        this.rescanTimer = setTimeout(() => this.flushPendingRoots(), 1500);
        return;
      }
      if (mediaDominanceActive()) {
        this.rescanTimer = setTimeout(() => this.flushPendingRoots(), 2e3);
        return;
      }
      const roots = Array.from(this.pendingRoots);
      this.pendingRoots.clear();
      let processed = 0;
      for (const root of roots) {
        if (processed >= 2e3) break;
        try {
          processed += this.processSubtree(root, 2e3 - processed);
        } catch (e) {
        }
      }
      if (processed) this.applyCss();
    }
    // v4.3: 局部改色 —— 元素规则命中元素的浅色部分进桶重着色 (黑白同存只动白部, 非 filter)
    partialTag(el) {
      if (!el || el.nodeType !== 1) return;
      if (this.partialEls.has(el)) return;
      try {
        if (this.isExcluded(el)) return;
      } catch (e) {
      }
      this.partialEls.add(el);
      this.tagElement(el);
      try {
        document.documentElement.setAttribute("data-svi-bgr-partial", "");
      } catch (e) {
      }
      this.applyCss();
    }
    // v4.3: 按当前元素规则同步局部改色集 (规则删除 → 自动摘除对应元素的桶标记)
    applyPartialRules() {
      let rules = [];
      try {
        rules = (getSiteProfile().elementRules || []).filter((r) => r && r.action === "recolor");
      } catch (e) {
      }
      if (rules.length) {
        for (const rule of rules.slice(0, 25)) {
          let els = [];
          try {
            els = Array.from(document.querySelectorAll(rule.selector)).slice(0, 25);
          } catch (e) {
            continue;
          }
          for (const el of els) this.partialTag(el);
        }
      }
      for (const el of Array.from(this.partialEls)) {
        let still = false;
        try {
          still = rules.some((r) => {
            try {
              return el.matches(r.selector);
            } catch (e) {
              return false;
            }
          });
        } catch (e) {
          still = false;
        }
        if (!still || !el.isConnected) {
          el.removeAttribute("data-svi-bgr-bg");
          el.removeAttribute("data-svi-bgr-fg");
          el.removeAttribute("data-svi-bgr-bd");
          this.partialEls.delete(el);
        }
      }
      if (!this.partialEls.size) {
        try {
          document.documentElement.removeAttribute("data-svi-bgr-partial");
        } catch (e) {
        }
      }
      this.applyCss();
    }
    buildExclusionSelector(profile) {
      const parts = LOGIN_SELECTORS.slice();
      if (profile && Array.isArray(profile.excludeSelectors)) parts.push(...profile.excludeSelectors);
      if (Array.isArray(state.bgExcludeSelectors)) parts.push(...state.bgExcludeSelectors);
      parts.push(".svi-capsule-root", ".svi-modal-mask", "#svi-toast");
      const valid = [];
      for (const p of parts) {
        try {
          document.querySelector(p);
          valid.push(p);
        } catch (e) {
        }
      }
      return valid.join(",") || ".svi-capsule-root";
    }
    isExcluded(el) {
      if (this.exclusionSelector) {
        try {
          if (el.closest(this.exclusionSelector)) return true;
        } catch (e) {
        }
      }
      return false;
    }
    activate(profile) {
      this.profile = profile || getSiteProfile();
      this.exclusionSelector = this.buildExclusionSelector(this.profile);
      this.shieldRgb = parseShieldColors(this.profile.shieldColors);
      if (!this.activatedOnce) {
        this.activatedOnce = true;
        StatsManager.count("bgReplacePages");
        StatsManager.record("bgreplace-on", "本页激活");
      }
      this.active = true;
      document.documentElement.setAttribute("data-svi-bgr-on", "");
      this.startScan();
    }
    deactivate() {
      this.active = false;
      this.scanGen++;
      try {
        document.documentElement.removeAttribute("data-svi-bgr-on");
        document.documentElement.removeAttribute("data-svi-bgr-partial");
        if (this.styleNode && this.styleNode.parentNode) {
          this.styleNode.parentNode.removeChild(this.styleNode);
        }
        this.styleNode = null;
        document.querySelectorAll("[data-svi-bgr-bg],[data-svi-bgr-fg],[data-svi-bgr-bd]").forEach((el) => {
          el.removeAttribute("data-svi-bgr-bg");
          el.removeAttribute("data-svi-bgr-fg");
          el.removeAttribute("data-svi-bgr-bd");
        });
      } catch (e) {
      }
      this.bucketsBg.clear();
      this.bucketsFg.clear();
      this.bucketsBd.clear();
    }
    rescan() {
      if (!this.active) return;
      try {
        document.querySelectorAll("[data-svi-bgr-bg],[data-svi-bgr-fg],[data-svi-bgr-bd]").forEach((el) => {
          el.removeAttribute("data-svi-bgr-bg");
          el.removeAttribute("data-svi-bgr-fg");
          el.removeAttribute("data-svi-bgr-bd");
        });
      } catch (e) {
      }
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
        setTimeout(() => {
          if (this.active) this.startScan();
        }, 3e3);
        return;
      }
      const gen = ++this.scanGen;
      try {
        const de0 = document.documentElement;
        if (de0 && de0.dataset && de0.dataset.sviFlashguard) {
          const g = document.getElementById("svi-flashguard");
          if (g && g.parentNode) g.parentNode.removeChild(g);
          delete de0.dataset.sviFlashguard;
        }
      } catch (e) {
      }
      let els = [];
      try {
        els = [document.documentElement, document.body, ...Array.from(document.body.querySelectorAll("*"))];
      } catch (e) {
        return;
      }
      let i = 0;
      let processed = 0;
      const BUDGET = 4e3;
      const CHUNK = 400;
      const step = () => {
        if (gen !== this.scanGen || !this.active) return;
        if (document.hidden) {
          requestIdle(step, 1e3);
          return;
        }
        let n = 0;
        while (i < els.length && n < CHUNK && processed < BUDGET) {
          const el = els[i++];
          try {
            if (!BGR_SKIP_TAGS_RE.test(el.tagName) && !this.isExcluded(el)) {
              this.tagElement(el);
            }
          } catch (e) {
          }
          n++;
          processed++;
        }
        this.applyCss();
        if (i < els.length && processed < BUDGET) {
          requestIdle(step, 1e3);
        }
      };
      step();
    }
    // 增量子树扫描 (MutationObserver 防抖后调用)
    processSubtree(root, budget) {
      let count = 0;
      const tryTag = (el) => {
        if (count >= budget) return;
        if (BGR_SKIP_TAGS_RE.test(el.tagName)) return;
        if (el.hasAttribute("data-svi-bgr-bg") || el.hasAttribute("data-svi-bgr-fg") || el.hasAttribute("data-svi-bgr-bd")) return;
        if (this.isExcluded(el)) return;
        this.tagElement(el);
        count++;
      };
      tryTag(root);
      if (root.querySelectorAll) {
        let children = [];
        try {
          children = Array.from(root.querySelectorAll("*"));
        } catch (e) {
        }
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
      if (bgC && isShieldedColor(bgC, this.shieldRgb) || fgC && isShieldedColor(fgC, this.shieldRgb)) {
        return;
      }
      if (bgC && bgC[3] > 0.05 && relLuminance(bgC[0], bgC[1], bgC[2]) >= 160) {
        const key = bucketKey(bgC);
        if (!this.bucketsBg.has(key)) {
          const q = quantizeRgb(bgC);
          this.bucketsBg.set(key, applyDynamicThemeAdjust(mapLightToDark(q[0], q[1], q[2]), state.bgTone, state.bgBrightness, state.bgContrast));
        }
        el.setAttribute("data-svi-bgr-bg", key);
      }
      if (fgC && fgC[3] > 0.05 && relLuminance(fgC[0], fgC[1], fgC[2]) <= 90) {
        const key = bucketKey(fgC);
        if (!this.bucketsFg.has(key)) {
          const q = quantizeRgb(fgC);
          this.bucketsFg.set(key, applyDynamicThemeAdjust(mapDarkToLight(q[0], q[1], q[2]), "pure-black", state.bgBrightness, state.bgContrast));
        }
        el.setAttribute("data-svi-bgr-fg", key);
      }
      const bdStyle = cs.borderTopStyle;
      const bdWidth = parseFloat(cs.borderTopWidth) || 0;
      if (bdStyle && bdStyle !== "none" && bdStyle !== "hidden" && bdWidth > 0) {
        const bdC = parseColorString(cs.borderTopColor);
        if (bdC && bdC[3] > 0.05 && relLuminance(bdC[0], bdC[1], bdC[2]) >= 160) {
          const key = bucketKey(bdC);
          if (!this.bucketsBd.has(key)) {
            const q = quantizeRgb(bdC);
            this.bucketsBd.set(key, applyDynamicThemeAdjust(mapBorderToDark(q[0], q[1], q[2]), state.bgTone, state.bgBrightness, state.bgContrast));
          }
          el.setAttribute("data-svi-bgr-bd", key);
        }
      }
    }
    applyCss() {
      try {
        if (!this.styleNode || !this.styleNode.isConnected) {
          this.styleNode = document.getElementById("svi-bgr-style");
          if (!this.styleNode) {
            const bgrEl = document.createElement("style");
            bgrEl.id = "svi-bgr-style";
            this.styleNode = mountStyleNode(bgrEl);
          }
        }
        let css = "";
        const gate = "html:is([data-svi-bgr-on],[data-svi-bgr-partial])";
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
      } catch (e) {
      }
    }
  };
  function externalDarkThemeKind() {
    try {
      if (typeof document === "undefined" || !document.documentElement) return null;
      const de = document.documentElement;
      if (de.getAttribute("data-darkreader-scheme") || de.getAttribute("data-darkreader-mode")) return "external";
      if (document.querySelector("style.darkreader, style.darkreader--sync, style.darkreader--fallback")) return "external";
      if (document.querySelector('meta[name="darkreader-lock"]')) return "external";
      if (de.classList && (de.classList.contains("bdd-dark") || de.classList.contains("docs-dark-mode") || de.classList.contains("dark-mode-active"))) return "docsdark";
      if (de.hasAttribute("data-docs-dark") || de.hasAttribute("data-docs-dark-mode")) return "docsdark";
      if (document.querySelector("style#dark-docs-style, style#bdd-dark-style")) return "docsdark";
      return null;
    } catch (e) {
      return null;
    }
  }
  function applyPageDarkForSite(want) {
    let active = !!want;
    try {
      if (active && externalDarkThemeKind()) {
        active = false;
        try {
          StatsManager.count("pageDarkExternalYield");
        } catch (e) {
        }
      }
    } catch (e) {
    }
    try {
      applyBackgroundReplace(active);
    } catch (e) {
      console.warn("[SmartInvert] 页级暗化切换失败:", e);
    }
  }
  function applyBackgroundReplace(active) {
    const engine = window.__svi && window.__svi.engines ? window.__svi.engines.bgReplace : null;
    if (!engine) return;
    try {
      if (active) {
        engine.activate(getSiteProfile());
      } else {
        engine.deactivate();
      }
    } catch (e) {
      console.warn("[SmartInvert] bgReplace toggle failed:", e);
    }
  }

  // src/core/shadow-dom.js
  var OWNER_KIND = typeof EXT_MODE !== "undefined" && EXT_MODE ? "ext" : "us";
  var OWNER_FRESH_MS = 1e4;
  var OWNER_HEARTBEAT_MS = 5e3;
  function readOwnerClaim() {
    try {
      const de = document.documentElement;
      if (!de || !de.dataset || typeof de.dataset.sviOwner !== "string") return null;
      const parts = de.dataset.sviOwner.split("|");
      const kind = parts[0];
      const ts = Number(parts[1]);
      if (!kind || !isFinite(ts)) return null;
      return { kind, ts, fresh: Date.now() - ts <= OWNER_FRESH_MS };
    } catch (e) {
      return null;
    }
  }
  function claimOwnership() {
    const existing = readOwnerClaim();
    if (existing && existing.fresh && existing.kind !== OWNER_KIND) return false;
    try {
      const de = document.documentElement;
      if (de && de.dataset) {
        de.dataset.sviOwner = OWNER_KIND + "|" + Date.now();
        setInterval(() => {
          try {
            const cur = readOwnerClaim();
            if (!cur || cur.kind === OWNER_KIND) {
              de.dataset.sviOwner = OWNER_KIND + "|" + Date.now();
            }
          } catch (e) {
          }
        }, OWNER_HEARTBEAT_MS);
      }
    } catch (e) {
    }
    return true;
  }
  var ShadowDomRegistry = {
    roots: /* @__PURE__ */ new Set(),
    patched: false,
    install() {
      if (this.patched) return;
      if (typeof Element === "undefined" || !Element.prototype || !Element.prototype.attachShadow) return;
      this.patched = true;
      const registry = this;
      const original = Element.prototype.attachShadow;
      try {
        Element.prototype.attachShadow = function(...args) {
          const root = original.apply(this, args);
          try {
            if (root) registry.roots.add(root);
          } catch (e) {
          }
          return root;
        };
      } catch (e) {
        this.patched = false;
      }
    },
    // 补丁安装前已存在的开放根: 有界一次性收集 (≤1000 元素)
    collectExisting(budget) {
      const cap = budget || 1e3;
      try {
        const root = document.body || document.documentElement;
        if (!root || !root.querySelectorAll) return;
        const all = root.querySelectorAll("*");
        const n = Math.min(all.length, cap);
        for (let i = 0; i < n; i++) {
          const sr = all[i].shadowRoot;
          if (sr) this.roots.add(sr);
        }
      } catch (e) {
      }
    },
    // 有界遍历: 最多 maxRoots 个根
    forEachRoot(cb, maxRoots) {
      const cap = maxRoots || 20;
      let i = 0;
      for (const root of this.roots) {
        if (i >= cap) break;
        i++;
        try {
          cb(root);
        } catch (e) {
        }
      }
    }
  };

  // src/core/image-pixels.js
  function gmFetchText(url) {
    return new Promise((resolve, reject) => {
      const gmXhr = typeof GM_xmlhttpRequest === "function" ? GM_xmlhttpRequest : typeof GM !== "undefined" && GM && typeof GM.xmlHttpRequest === "function" ? GM.xmlHttpRequest : null;
      if (!gmXhr) {
        fetch(url).then((res) => {
          if (!res.ok) {
            reject(new Error("HTTP " + res.status));
            return;
          }
          return res.text().then(resolve);
        }).catch(() => reject(new Error("network error")));
        return;
      }
      gmXhr({
        method: "GET",
        url,
        responseType: "text",
        timeout: 2e4,
        onload: (r) => {
          if (r && r.status === 200 && typeof r.response === "string") resolve(r.response);
          else reject(new Error("HTTP " + (r && r.status)));
        },
        onerror: () => reject(new Error("network error")),
        ontimeout: () => reject(new Error("timeout"))
      });
    });
  }
  function gmFetchBlob(url) {
    return new Promise((resolve, reject) => {
      const gmXhr = typeof GM_xmlhttpRequest === "function" ? GM_xmlhttpRequest : typeof GM !== "undefined" && GM && typeof GM.xmlHttpRequest === "function" ? GM.xmlHttpRequest : null;
      const isFileUrl = /^file:/i.test(String(url || ""));
      if (isFileUrl && !gmXhr) {
        reject(new Error("file: URL requires GM fetch (grant browser extension file access)"));
        return;
      }
      if (gmXhr) {
        let reqHeaders;
        try {
          if (typeof location !== "undefined" && location.href && /^https?:/i.test(location.href)) {
            reqHeaders = { Referer: location.href };
          }
        } catch (e) {
        }
        gmXhr({
          method: "GET",
          url,
          headers: reqHeaders,
          responseType: "blob",
          timeout: 8e3,
          onload: (res) => {
            if (res.status >= 200 && res.status < 300 && res.response) {
              resolve(res.response);
            } else {
              reject(new Error(`GM_xhr HTTP ${res.status}`));
            }
          },
          onerror: (err) => reject(err),
          ontimeout: () => reject(new Error("GM_xhr timeout"))
        });
        return;
      }
      if (typeof fetch === "function") {
        fetch(url, { mode: "cors" }).then((r) => {
          if (!r.ok) throw new Error(`fetch HTTP ${r.status}`);
          return r.blob();
        }).then(resolve).catch(reject);
        return;
      }
      reject(new Error("No network fetcher available"));
    });
  }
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
      activePresets,
      customRgb: p.imgCustomColor ? hexToRgb(p.imgCustomColor) : null,
      shieldRgb: parseShieldColors(p.shieldColors)
    };
  }
  function classifyLightPixel(r, g, b, a, ctx) {
    if (a < 64) return -1;
    const shieldRgb = ctx.shieldRgb;
    if (shieldRgb.length) {
      for (let si = 0; si < shieldRgb.length; si++) {
        const sc = shieldRgb[si];
        if (Math.abs(r - sc[0]) <= 24 && Math.abs(g - sc[1]) <= 24 && Math.abs(b - sc[2]) <= 24) return 0;
      }
    }
    const lum = r * 77 + g * 150 + b * 29 >> 8;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const sat = max === 0 ? 0 : (max - min) / max;
    if (ctx.generalLight && lum >= ctx.lumCutoff && sat <= 0.38) return 1;
    for (let j = 0; j < ctx.activePresets.length; j++) {
      const pc = ctx.activePresets[j];
      if ((r - pc[0]) ** 2 + (g - pc[1]) ** 2 + (b - pc[2]) ** 2 <= ctx.toleranceSq) return 1;
    }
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
      if (cls === -1) continue;
      opaqueCount++;
      if (cls === 1) lightCount++;
    }
    if (opaqueCount < 8) return { isLight: false, lightRatio: 0 };
    const lightRatio = lightCount / opaqueCount;
    return { isLight: lightRatio >= areaThreshold, lightRatio };
  }
  function evaluateImagePixels(data, s = state) {
    return evaluateImagePixelStats(data, s).isLight;
  }
  function sampleDrawable(drawable, size = 8) {
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(drawable, 0, 0, size, size);
    const imgData = ctx.getImageData(0, 0, size, size);
    const d = imgData.data;
    let opaqueCount = 0;
    for (let i = 3; i < d.length; i += 4) {
      if (d[i] >= 64) opaqueCount++;
    }
    return { data: d, opaqueCount };
  }
  async function decodeBlobSample(blob, size = 16) {
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    let decoded = false;
    if (typeof createImageBitmap === "function") {
      try {
        const bitmap = await createImageBitmap(blob);
        try {
          ctx.drawImage(bitmap, 0, 0, size, size);
          decoded = true;
        } finally {
          if (bitmap && typeof bitmap.close === "function") bitmap.close();
        }
      } catch (e) {
        decoded = false;
      }
    }
    if (!decoded) {
      const objUrl = URL.createObjectURL(blob);
      try {
        const tempImg = await new Promise((resolve, reject) => {
          const im = new Image();
          im.onload = () => resolve(im);
          im.onerror = () => reject(new Error("Temp img decode failed"));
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
  async function analyzeSrc(src, drawable, prefsState = state, wantGrid = false) {
    const gridN = wantGrid ? Math.max(8, Math.min(32, Math.round(state.regionGridN || 16))) : 0;
    const localSize = gridN || 8;
    const blobSize = gridN || 16;
    let sample = null;
    let localFail = "";
    if (drawable) {
      try {
        sample = sampleDrawable(drawable, localSize);
      } catch (e) {
        sample = null;
        localFail = "taint";
      }
      if (!sample) localFail = localFail || "cross-origin";
      else if (sample.opaqueCount < 8) localFail = "no-pixels";
    } else {
      localFail = "cross-origin";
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
    StatsManager.count("taintFallbacks");
    try {
      const blob = await gmFetchBlob(src);
      const sb = await decodeBlobSample(blob, blobSize);
      if (sb.opaqueCount < 8) return { ok: false, fail: "no-pixels" };
      const st = evaluateImagePixelStats(sb.data, prefsState);
      const out = { ok: true, isLight: st.isLight, lightRatio: st.lightRatio, meanLum: meanLuminance(sb.data), opaqueRatio: sb.opaqueCount / (blobSize * blobSize), viaFallback: true };
      if (gridN) {
        const g = regionCellGrid(sb.data, gridN, prefsState);
        out.grid = { gw: gridN, gh: gridN, cellLight: g.cells, ratio: regionGridRatio(g.cells, g.opaque) };
      }
      return out;
    } catch (e) {
      try {
        if (location.protocol === "file:") runtime.fileAccessBlocked = true;
      } catch (e2) {
      }
      return { ok: false, fail: localFail || "decode" };
    }
  }
  async function decodeToCanvas(drawable, src, maxDim) {
    const cap = maxDim || 4096;
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    let nw = 0;
    let nh = 0;
    try {
      nw = drawable && (drawable.naturalWidth || drawable.videoWidth || drawable.width) || 0;
      nh = drawable && (drawable.naturalHeight || drawable.videoHeight || drawable.height) || 0;
    } catch (e) {
    }
    if (nw > 0 && nh > 0) {
      const scale = Math.min(1, cap / nw, cap / nh);
      canvas.width = Math.max(1, Math.round(nw * scale));
      canvas.height = Math.max(1, Math.round(nh * scale));
      try {
        ctx.drawImage(drawable, 0, 0, canvas.width, canvas.height);
        return { canvas, ctx };
      } catch (e) {
      }
    }
    try {
      const blob = await gmFetchBlob(src);
      const objUrl = URL.createObjectURL(blob);
      try {
        const tempImg = await new Promise((resolve, reject) => {
          const im = new Image();
          im.onload = () => resolve(im);
          im.onerror = () => reject(new Error("decode failed"));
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
        if (location.protocol === "file:") runtime.fileAccessBlocked = true;
      } catch (e2) {
      }
      return null;
    }
  }
  function classifySmallElement(info) {
    const w = info.w | 0;
    const h = info.h | 0;
    const maxDim = Math.max(w, h);
    if (META_ICON_RE.test(info.meta || "") && !(info.isContentContext && maxDim >= 48)) {
      return { skip: true, reason: "meta-icon" };
    }
    if (w > 0 && h > 0 && maxDim < 96) {
      const repeated = (info.srcOccurrences | 0) >= 3;
      const chrome2 = !info.isContentContext && !!info.isChromeContext;
      if (repeated) return { skip: true, reason: "repeated-small" };
      if (chrome2) return { skip: true, reason: "chrome-small" };
    }
    if (w > 0 && w < 24 || h > 0 && h < 24) {
      return { skip: true, reason: "tiny" };
    }
    const min = info.minImgSize || 48;
    if (w > 0 && h > 0 && w < min && h < min) {
      return { skip: true, reason: "below-min" };
    }
    return { skip: false, reason: "ok" };
  }
  function buildClassifyInfo(img, srcCountMap) {
    const src = getMediaSrc(img);
    let meta = "";
    try {
      const cls = typeof img.className === "string" ? img.className : img.className && img.className.baseVal !== void 0 ? img.className.baseVal : "";
      meta = (cls + " " + (img.id || "") + " " + (img.alt || "") + " " + (img.getAttribute("role") || "")).toLowerCase();
    } catch (e) {
    }
    try {
      const u = new URL(src, location.href);
      meta += " " + u.pathname.toLowerCase();
    } catch (e) {
    }
    const size = mediaClientSize(img);
    const w = size[0];
    const h = size[1];
    let isContent = false;
    let isChrome = false;
    try {
      isContent = !!closestContextHit(img, CONTENT_CONTEXT_SELECTOR);
    } catch (e) {
    }
    try {
      isChrome = !!closestContextHit(img, CHROME_CONTEXT_SELECTOR);
    } catch (e) {
    }
    const extChrome = detectChromeContext(img);
    const gridSiblings = detectGridSiblings(img);
    return {
      w: w || 0,
      h: h || 0,
      meta,
      srcOccurrences: src && srcCountMap && srcCountMap.get(src) || (src ? 1 : 0),
      isContentContext: isContent,
      isChromeContext: isChrome,
      minImgSize: state.minImgSize || 48,
      // v3.1 扩展字段 (passesImagePolicy 输入)
      maxDim: Math.max(w || 0, h || 0),
      contentContext: isContent,
      chromeContext: isChrome || extChrome,
      gridSiblings,
      policy: state.imagePolicy || "balanced"
    };
  }
  function passesCoverGuard(info) {
    if (!info) return true;
    if (info.contentContext) return true;
    if ((info.gridSiblings | 0) >= 4) return false;
    if (info.chromeContext) return false;
    return true;
  }
  function passesImagePolicy(info) {
    const policy = info && info.policy || "balanced";
    if (policy === "aggressive") return true;
    if (info.contentContext) return true;
    const maxDim = Math.max(info.maxDim | 0, 0);
    if (policy === "conservative") return maxDim >= 200;
    if (maxDim < 96) return false;
    return passesCoverGuard(info);
  }
  function genericMediaPrior(el) {
    if (!el || el.nodeType !== 1) return { hint: "neutral", score: 0, reason: "no-el" };
    try {
      const tag = String(el.tagName || "").toLowerCase();
      const size = mediaClientSize(el);
      const w = size[0] || Number(el.naturalWidth) || 0;
      const h = size[1] || Number(el.naturalHeight) || 0;
      const maxDim = Math.max(w, h);
      const ratio = w > 0 && h > 0 ? w / h : 1;
      if (maxDim > 0 && maxDim <= 180 && ratio >= 0.8 && ratio <= 1.25) {
        try {
          const cs = typeof window !== "undefined" && window.getComputedStyle ? window.getComputedStyle(el) : null;
          if (cs && cs.borderRadius) {
            const br = String(cs.borderRadius);
            const pct = br.match(/([0-9.]+)%/);
            const px = br.match(/([0-9.]+)px/);
            if (pct && parseFloat(pct[1]) >= 45 || px && maxDim > 0 && parseFloat(px[1]) >= maxDim * 0.42) {
              return { hint: "protect", score: -0.6, reason: "round-avatar" };
            }
          }
        } catch (e) {
        }
      }
      if (maxDim > 0 && maxDim < 32) {
        return { hint: "protect", score: -0.5, reason: "tiny-icon" };
      }
      const inDoc = !!(el.closest && el.closest('article, main, pre, figure, code, [role="article"], [role="main"]'));
      if (tag === "svg" && maxDim >= 64) {
        return { hint: "diagram", score: inDoc ? 0.7 : 0.4, reason: inDoc ? "doc-svg" : "large-svg" };
      }
      if (inDoc && maxDim >= 180) {
        return { hint: "diagram", score: 0.45, reason: "doc-figure" };
      }
      return { hint: "neutral", score: 0, reason: "none" };
    } catch (e) {
      return { hint: "neutral", score: 0, reason: "err" };
    }
  }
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
  function detectGridSiblings(el) {
    try {
      if (!el || !el.parentElement) return 0;
      const size = mediaClientSize(el);
      if (!size[0] || !size[1]) return 0;
      const tag = String(el.tagName || "").toUpperCase();
      let count = 1;
      const kids = el.parentElement.children || [];
      for (const sib of kids) {
        if (!sib || sib === el) continue;
        if (String(sib.tagName || "").toUpperCase() !== tag) continue;
        const s = mediaClientSize(sib);
        if (s[0] && s[1] && Math.abs(s[0] - size[0]) <= 8 && Math.abs(s[1] - size[1]) <= 8) count++;
      }
      return count;
    } catch (e) {
      return 0;
    }
  }
  function detectChromeContext(el) {
    try {
      if (closestContextHit(el, CHROME_CONTEXT_SELECTOR)) return true;
    } catch (e) {
    }
    try {
      let node = el.parentElement;
      let hops = 0;
      while (node && node !== document.body && node !== document.documentElement && hops < 6) {
        hops++;
        const cls = typeof node.className === "string" ? node.className : node.className && node.className.baseVal !== void 0 ? node.className.baseVal : "";
        const hint = String(cls || "") + " " + String(node.id || "");
        if (/card|cover/i.test(hint)) return true;
        if (node.tagName && String(node.tagName).toUpperCase() === "A") {
          let mediaCount = 0;
          let childCount = 0;
          const kids = node.children || [];
          childCount = kids.length;
          for (const k of kids) {
            const t2 = String(k && k.tagName || "").toUpperCase();
            if (t2 === "IMG" || t2 === "SVG" || t2 === "IMAGE" || t2 === "CANVAS" || t2 === "VIDEO" || t2 === "PICTURE" || t2 === "SOURCE") mediaCount++;
          }
          if (childCount === 1 && mediaCount === 1) return true;
        }
        node = node.parentElement;
      }
    } catch (e) {
    }
    return false;
  }
  function buildBgGuardInfo(el, url) {
    let content = false;
    let chrome2 = false;
    let grid = 0;
    let meta = "";
    try {
      content = !!closestContextHit(el, CONTENT_CONTEXT_SELECTOR);
    } catch (e) {
    }
    try {
      chrome2 = detectChromeContext(el);
    } catch (e) {
    }
    try {
      grid = detectGridSiblings(el);
    } catch (e) {
      grid = 0;
    }
    try {
      const cls = typeof el.className === "string" ? el.className : el.className && el.className.baseVal !== void 0 ? el.className.baseVal : "";
      meta = (String(cls || "") + " " + String(el.id || "")).toLowerCase();
    } catch (e) {
    }
    try {
      meta += " " + new URL(url || "", location.href).pathname.toLowerCase();
    } catch (e) {
    }
    return {
      contentContext: content,
      chromeContext: chrome2,
      gridSiblings: grid,
      metaIcon: META_ICON_RE.test(meta)
    };
  }
  var SKIP_REASON_ZH = {
    "meta-icon": "头像/图标",
    "repeated-small": "重复小图",
    "chrome-small": "页面骨架小图",
    "tiny": "尺寸过小",
    "below-min": "低于最小尺寸",
    "favicon": "favicon",
    "policy": "策略跳过",
    "analysis-failed": "分析失败",
    "bg-cover": "封面/骨架（保持原样）"
  };
  function getEvalPrefs() {
    const profile = getSiteProfile();
    let out = state;
    if (profile.shieldColors && profile.shieldColors.length) {
      out = Object.assign({}, out, { shieldColors: profile.shieldColors });
    }
    if (typeof profile.imgLumCutoff === "number" || typeof profile.imgAreaThreshold === "number" || typeof profile.imgTolerance === "number") {
      out = Object.assign({}, out, {
        imgLumCutoff: typeof profile.imgLumCutoff === "number" ? profile.imgLumCutoff : out.imgLumCutoff,
        imgAreaThreshold: typeof profile.imgAreaThreshold === "number" ? profile.imgAreaThreshold : out.imgAreaThreshold,
        imgTolerance: typeof profile.imgTolerance === "number" ? profile.imgTolerance : out.imgTolerance
      });
    }
    return out;
  }
  var REGION_MASK_VERSION = 1;
  var REGION_MIN_AREA_RATIO = 0.03;
  var REGION_DEFAULTS = {
    gridN: 16,
    // 降采样网格 N×N (8 ~ 32)
    minAreaRatio: REGION_MIN_AREA_RATIO,
    // 最小连通域面积门 (D3「保守大块」: 占全图比例)
    kRects: 3,
    // 矢量快路径的矩形数上限 K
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
    wholeRatioHigh: 1 - REGION_MIN_AREA_RATIO,
    // 门 1 上侧: 整图浅色占比 ≥ 此值 → 直接整图反色
    wholeRatioLow: REGION_MIN_AREA_RATIO,
    // 门 1 下侧: ≤ 此值 → 直接不反色
    segmentRatioHigh: 1 - REGION_MIN_AREA_RATIO,
    // 门 2 上侧: 抠除后覆盖率 ≥ 此值 → 退回整图反色
    segmentRatioLow: REGION_MIN_AREA_RATIO
    // 门 2 下侧: ≤ 此值 → 退回不反色
  };
  var REGION_RECT_NODE_BUDGET = 4096;
  var REGION_BUILD_BUDGET_MS = 16;
  var REGION_SOURCES = { region: 1, whole: 1, none: 1, degraded: 1 };
  function regionCoverage(data) {
    if (!data || !data.length) return 0;
    let n = 0;
    for (let i = 0; i < data.length; i++) {
      if (data[i]) n++;
    }
    return n / data.length;
  }
  function regionCellGrid(data, size, prefsState) {
    const ctx = buildLightTestCtx(prefsState || state);
    const cells = new Uint8Array(size * size);
    let opaque = 0;
    for (let i = 0; i < cells.length; i++) {
      const o = i * 4;
      const cls = classifyLightPixel(data[o], data[o + 1], data[o + 2], data[o + 3], ctx);
      if (cls === -1) continue;
      opaque++;
      if (cls === 1) cells[i] = 1;
    }
    return { cells, opaque };
  }
  function regionGridRatio(cells, opaque) {
    if (!opaque || !cells || !cells.length) return 0;
    let light = 0;
    for (let i = 0; i < cells.length; i++) {
      if (cells[i]) light++;
    }
    return light / opaque;
  }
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
  function regionErode(cells, gw, gh) {
    const out = new Uint8Array(cells.length);
    for (let y = 0; y < gh; y++) {
      for (let x = 0; x < gw; x++) {
        let all = 1;
        for (let dy = -1; dy <= 1 && all; dy++) {
          const yy = Math.min(gh - 1, Math.max(0, y + dy));
          for (let dx = -1; dx <= 1; dx++) {
            const xx = Math.min(gw - 1, Math.max(0, x + dx));
            if (!cells[yy * gw + xx]) {
              all = 0;
              break;
            }
          }
        }
        out[y * gw + x] = all;
      }
    }
    return out;
  }
  function regionClose(cells, gw, gh) {
    return regionErode(regionDilate(cells, gw, gh), gw, gh);
  }
  function regionOpen(cells, gw, gh) {
    return regionDilate(regionErode(cells, gw, gh), gw, gh);
  }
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
        const y = i / gw | 0;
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
      comps.push({ idx, area: idx.length });
    }
    return comps;
  }
  function regionCarve(cells, gw, gh, opts) {
    const o = opts || REGION_DEFAULTS;
    const ratio = regionCoverage(cells);
    const polarity = ratio > 0.5 ? "carve-color" : "carve-light";
    const minArea = Math.max(1, Math.round(o.minAreaRatio * gw * gh));
    const F = new Uint8Array(cells.length);
    if (polarity === "carve-color") {
      for (let i = 0; i < F.length; i++) F[i] = cells[i] ? 0 : 1;
    } else {
      for (let i = 0; i < F.length; i++) F[i] = cells[i] ? 1 : 0;
    }
    const work = regionClose(regionOpen(F, gw, gh), gw, gh);
    const big = new Uint8Array(cells.length);
    const comps = regionComponents(work, 1, gw, gh);
    for (let c = 0; c < comps.length; c++) {
      if (comps[c].area < minArea) continue;
      const idx = comps[c].idx;
      for (let k = 0; k < idx.length; k++) big[idx[k]] = 1;
    }
    const data = new Uint8Array(cells.length);
    if (polarity === "carve-color") {
      for (let i = 0; i < data.length; i++) data[i] = big[i] ? 0 : 1;
    } else {
      for (let i = 0; i < data.length; i++) data[i] = big[i] ? 1 : 0;
    }
    return { data, polarity, minArea, feature: F };
  }
  function regionRectsExact(set, gw, gh, kMax, budget) {
    let remaining = 0;
    for (let i = 0; i < set.length; i++) {
      if (set[i]) remaining++;
    }
    if (remaining === 0) return [];
    if (kMax <= 0) return null;
    const pending = Uint8Array.from(set);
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
      for (let i = 0; i < pending.length; i++) {
        if (pending[i]) {
          pivot = i;
          break;
        }
      }
      if (pivot < 0) return true;
      const x0 = pivot % gw;
      const y0 = pivot / gw | 0;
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
        for (let ww = limit; ww >= 1; ww--) {
          const area = ww * h;
          if (area > maxArea) maxArea = area;
          cand.push([ww, h, area]);
        }
      }
      if (!cand.length) return false;
      const slots = kMax - rects.length;
      if (Math.ceil(left / maxArea) > slots) return false;
      cand.sort(function(a, b) {
        return b[2] - a[2];
      });
      for (let c = 0; c < cand.length; c++) {
        const w = cand[c][0];
        const h = cand[c][1];
        fill(x0, y0, w, h, 0);
        rects.push({ x: x0, y: y0, w, h });
        if (solve(left - w * h)) return true;
        rects.pop();
        fill(x0, y0, w, h, 1);
        if (nodes.n > nodeMax) return false;
      }
      return false;
    }
    return solve(remaining) ? rects : null;
  }
  function deriveRegionExpr(data, gw, gh, opts) {
    const o = opts || REGION_DEFAULTS;
    const gwv = Math.max(1, Math.round(gw || o.gridN));
    const ghv = Math.max(1, Math.round(gh || gwv));
    const cov = regionCoverage(data);
    if (cov === 1) return { kind: "holes", holes: [] };
    if (cov === 0) return { kind: "islands", polys: [] };
    const kMax = Math.max(0, Math.round(o.kRects != null ? o.kRects : REGION_DEFAULTS.kRects));
    const firstHoles = cov >= 0.5;
    for (let pass = 0; pass < 2; pass++) {
      const wantHoles = pass === 0 ? firstHoles : !firstHoles;
      const set = new Uint8Array(data.length);
      for (let i = 0; i < data.length; i++) {
        set[i] = wantHoles ? data[i] ? 0 : 1 : data[i] ? 1 : 0;
      }
      const rects = regionRectsExact(set, gwv, ghv, kMax, o.rectBudget);
      if (rects) {
        const norm = [];
        for (let r = 0; r < rects.length; r++) {
          const q = rects[r];
          norm.push({ x: q.x / gwv, y: q.y / ghv, w: q.w / gwv, h: q.h / ghv });
        }
        return wantHoles ? { kind: "holes", holes: norm } : { kind: "islands", polys: norm };
      }
    }
    const bytes = new Uint8Array(data.length);
    for (let i = 0; i < data.length; i++) bytes[i] = data[i] ? 255 : 0;
    return { kind: "bitmap", bytes };
  }
  function makeRegionMask(opts) {
    const o = opts || {};
    const gw = Math.max(1, Math.round(o.gw || REGION_DEFAULTS.gridN));
    const gh = Math.max(1, Math.round(o.gh || gw));
    const source = REGION_SOURCES[o.source] ? o.source : "region";
    let data;
    if (o.data && o.data.length === gw * gh) {
      data = Uint8Array.from(o.data);
    } else {
      data = new Uint8Array(gw * gh);
      if (source === "whole") data.fill(1);
    }
    let degrade = o.degrade && typeof o.degrade === "object" ? { reason: String(o.degrade.reason || "unknown") } : null;
    if (source === "degraded" && !degrade) degrade = { reason: "unknown" };
    return {
      v: REGION_MASK_VERSION,
      key: String(o.key || ""),
      gw,
      gh,
      data,
      coverage: regionCoverage(data),
      polarity: o.polarity === "carve-light" ? "carve-light" : "carve-color",
      source,
      degrade,
      expr: o.expr || deriveRegionExpr(data, gw, gh, o.exprOpts)
    };
  }
  function validateRegionMask(m) {
    const errs = [];
    if (!m || typeof m !== "object") return { ok: false, errors: ["mask 不是对象"] };
    if (m.v !== REGION_MASK_VERSION) errs.push("I0 契约版本不符: " + m.v);
    if (!REGION_SOURCES[m.source]) errs.push("I0 source 非法: " + m.source);
    const gw = m.gw;
    const gh = m.gh;
    if (!Number.isInteger(gw) || !Number.isInteger(gh) || gw <= 0 || gh <= 0) {
      errs.push("I1 网格尺寸非法: " + gw + "x" + gh);
    } else if (!(m.data instanceof Uint8Array) || m.data.length !== gw * gh) {
      errs.push("I1 data 长度不等于 gw*gh");
    }
    if (errs.length) return { ok: false, errors: errs };
    const cov = regionCoverage(m.data);
    if (Math.abs(cov - m.coverage) > 1e-9) errs.push("I6 coverage 与 data 不一致");
    if (m.source === "whole" && cov !== 1) errs.push("I2 whole 要求 data 全 1");
    if (m.source === "none" && cov !== 0) errs.push("I3 none 要求 data 全 0");
    if (m.source === "degraded" && !m.degrade) errs.push("I4 degraded 必须带 degrade");
    if (m.source === "region") {
      if (m.degrade !== null) errs.push("I5 region 不得带 degrade");
      if (!(cov > 0 && cov < 1)) errs.push("I5 region 要求 coverage ∈ (0,1)");
    }
    if (!m.expr || !m.expr.kind) errs.push("I7 expr 缺失");
    else {
      const kind = m.expr.kind;
      if (kind === "holes" || kind === "islands") {
        const rects = kind === "holes" ? m.expr.holes : m.expr.polys;
        if (!Array.isArray(rects)) {
          errs.push("I7 矢量表达缺矩形数组");
        } else {
          const cover = new Uint8Array(m.data.length);
          for (let r = 0; r < rects.length; r++) {
            const q = rects[r];
            if (!q || typeof q.x !== "number" || typeof q.y !== "number" || typeof q.w !== "number" || typeof q.h !== "number" || !isFinite(q.x) || !isFinite(q.y) || !isFinite(q.w) || !isFinite(q.h) || q.w <= 0 || q.h <= 0) {
              errs.push("I7 矩形字段非法: " + r);
              break;
            }
            const x0 = Math.round(q.x * gw);
            const y0 = Math.round(q.y * gh);
            const x1 = x0 + Math.round(q.w * gw);
            const y1 = y0 + Math.round(q.h * gh);
            if (x0 < 0 || y0 < 0 || x1 > gw || y1 > gh) {
              errs.push("I7 矩形越界: " + r);
              break;
            }
            for (let yy = y0; yy < y1; yy++) {
              for (let xx = x0; xx < x1; xx++) {
                const j = yy * gw + xx;
                if (cover[j]) {
                  errs.push("I7 矩形重叠: " + r);
                  yy = y1;
                  break;
                }
                cover[j] = 1;
              }
            }
            if (errs.length) break;
          }
          if (!errs.length) {
            for (let i = 0; i < cover.length; i++) {
              const want = kind === "holes" ? m.data[i] ? 0 : 1 : m.data[i] ? 1 : 0;
              if (cover[i] !== want) {
                errs.push("I8 矢量表达与 data 不一致 (第 " + i + " 格)");
                break;
              }
            }
          }
        }
      } else if (kind === "bitmap") {
        if (!(m.expr.bytes instanceof Uint8Array) || m.expr.bytes.length !== gw * gh) {
          errs.push("I7 位图长度不等于 gw*gh");
        }
      } else {
        errs.push("I7 未知的 expr.kind: " + kind);
      }
    }
    return { ok: errs.length === 0, errors: errs };
  }
  function buildRegionMask(grid, opts) {
    const o = Object.assign({}, REGION_DEFAULTS, opts || {});
    const key = String(opts && opts.key || "");
    if (!grid || !grid.cellLight || !grid.cellLight.length) {
      return makeRegionMask({
        key,
        gw: o.gridN,
        gh: o.gridN,
        source: "degraded",
        degrade: { reason: o.degradeReason || "no-pixels" }
      });
    }
    const gw = grid.gw || o.gridN;
    const gh = grid.gh || gw;
    const ratio = typeof grid.ratio === "number" && !isNaN(grid.ratio) ? grid.ratio : regionCoverage(grid.cellLight);
    if (ratio >= o.wholeRatioHigh || ratio <= o.wholeRatioLow) {
      return makeRegionMask({ key, gw, gh, source: ratio >= o.wholeRatioHigh ? "whole" : "none" });
    }
    const carved = regionCarve(grid.cellLight, gw, gh, o);
    const cov = regionCoverage(carved.data);
    if (cov >= o.segmentRatioHigh || cov <= o.segmentRatioLow) {
      return makeRegionMask({ key, gw, gh, source: cov >= o.segmentRatioHigh ? "whole" : "none" });
    }
    return makeRegionMask({
      key,
      gw,
      gh,
      source: "region",
      polarity: carved.polarity,
      data: carved.data,
      // 表达选择的参数 (K 值等) 走**同一份合并后的 opts** —— 这样 state.regionKRects 才能真正生效
      exprOpts: o
    });
  }
  var REGION_CACHE_MAX = 200;
  var regionCache = /* @__PURE__ */ new Map();
  var regionSession = {
    // 本会话实时诊断量 (「面板只读诊断行」的数据源)
    segmented: 0,
    // 真正执行了分区判定的次数 (过门 1)
    buildMs: 0,
    // 掩码构建累计耗时 (含门 1 直接退出的廉价情形)
    hits: 0,
    misses: 0,
    evictions: 0,
    byReason: {}
    // 降级次数, 按 degrade.reason 分别计
  };
  var regionNow = () => typeof performance !== "undefined" && performance.now ? performance.now() : Date.now();
  function regionMaskKey(host, stem, nw, nh) {
    return String(host || "") + "|" + String(stem || "") + "|" + Math.round(nw || 0) + "x" + Math.round(nh || 0);
  }
  function regionCacheClear() {
    regionCache.clear();
    regionBySrc.clear();
  }
  function regionCacheDelete(key) {
    if (!key) return false;
    return regionCache.delete(String(key));
  }
  var REGION_DEGRADE_COUNTERS = {
    taint: "regionDegradeTaint",
    decode: "regionDegradeDecode",
    "cross-origin": "regionDegradeCrossOrigin",
    "no-pixels": "regionDegradeNoPixels",
    budget: "regionDegradeBudget",
    unknown: "regionDegradeUnknown"
  };
  function regionMaskTake(grid, opts) {
    const o = Object.assign({}, REGION_DEFAULTS, {
      gridN: state.regionGridN != null ? state.regionGridN : REGION_DEFAULTS.gridN,
      minAreaRatio: state.regionMinAreaRatio != null ? state.regionMinAreaRatio : REGION_DEFAULTS.minAreaRatio,
      kRects: state.regionKRects != null ? state.regionKRects : REGION_DEFAULTS.kRects
    }, opts || {});
    const key = String(o.key || "");
    if (key) {
      const hit = regionCache.get(key);
      if (hit) {
        regionCache.delete(key);
        regionCache.set(key, hit);
        regionSession.hits++;
        StatsManager.count("regionCacheHits");
        return hit;
      }
    }
    regionSession.misses++;
    StatsManager.count("regionCacheMisses");
    const t0 = regionNow();
    let mask = buildRegionMask(grid, o);
    const elapsed = regionNow() - t0;
    regionSession.buildMs += elapsed;
    if (mask.source === "region" && elapsed > (o.buildBudgetMs != null ? o.buildBudgetMs : REGION_BUILD_BUDGET_MS)) {
      mask = makeRegionMask({ key, gw: mask.gw, gh: mask.gh, source: "degraded", degrade: { reason: "budget" } });
    }
    const cells = grid && grid.cellLight;
    if (cells && cells.length) {
      const ratio = typeof grid.ratio === "number" && !isNaN(grid.ratio) ? grid.ratio : regionCoverage(cells);
      if (ratio < o.wholeRatioHigh && ratio > o.wholeRatioLow) {
        regionSession.segmented++;
        StatsManager.count("regionSegmented");
      }
    }
    if (mask.source === "whole") StatsManager.count("regionWhole");
    else if (mask.source === "none") StatsManager.count("regionNone");
    if (mask.source === "degraded") {
      const why = mask.degrade && mask.degrade.reason || "unknown";
      regionSession.byReason[why] = (regionSession.byReason[why] || 0) + 1;
      StatsManager.count(REGION_DEGRADE_COUNTERS[why] || REGION_DEGRADE_COUNTERS.unknown);
    }
    if (key && mask.source !== "degraded") {
      regionCache.set(key, mask);
      while (regionCache.size > REGION_CACHE_MAX) {
        regionCache.delete(regionCache.keys().next().value);
        regionSession.evictions++;
        StatsManager.count("regionCacheEvictions");
      }
    }
    return mask;
  }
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
      evictions: regionSession.evictions
    };
  }
  function regionMaskKeyFor(el) {
    let nw = 0;
    let nh = 0;
    let stem = "";
    try {
      nw = el && (el.naturalWidth || el.videoWidth || el.width) || 0;
      nh = el && (el.naturalHeight || el.videoHeight || el.height) || 0;
    } catch (e) {
    }
    try {
      stem = selectorStem(el);
    } catch (e) {
      stem = "";
    }
    return regionMaskKey(profileKey(), stem, nw, nh);
  }
  var regionByElement = typeof WeakMap === "function" ? /* @__PURE__ */ new WeakMap() : null;
  var regionBySrc = /* @__PURE__ */ new Map();
  var REGION_SRC_MAP_MAX = 200;
  function regionReasonFor(el, grid, src) {
    if (state.regionSegment !== true) return "pixel";
    const key = regionMaskKeyFor(el);
    const mask = grid ? regionMaskTake(grid, { key }) : regionCache.get(key);
    if (mask && regionByElement) {
      try {
        regionByElement.set(el, mask);
      } catch (e) {
      }
      if (src && mask.source === "region") {
        try {
          regionBySrc.set(String(src), mask);
          while (regionBySrc.size > REGION_SRC_MAP_MAX) {
            regionBySrc.delete(regionBySrc.keys().next().value);
          }
        } catch (e) {
        }
      }
    }
    return mask && mask.source === "region" ? "region" : "pixel";
  }

  // src/core/media-coverage-region.js
  var MediaCoverageEngine = class {
    constructor() {
      this.checked = /* @__PURE__ */ new WeakSet();
      this.posterCache = /* @__PURE__ */ new Map();
      this.pendingNodes = /* @__PURE__ */ new Set();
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
          subtree: true
        });
      } catch (e) {
      }
      requestIdle(() => this.tick(), 1500);
    }
    onMutations(records) {
      for (const m of records) {
        if (m.type === "childList") {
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
          if (node.tagName === "CANVAS") {
            this.processCanvas(node);
            budget--;
          }
          if (node.querySelectorAll) {
            node.querySelectorAll("canvas").forEach((c) => {
              if (budget <= 0) return;
              this.processCanvas(c);
              budget--;
            });
            node.querySelectorAll("video[poster]").forEach((v) => this.processPoster(v));
          }
          if (node.tagName === "VIDEO" && node.getAttribute("poster")) this.processPoster(node);
        } catch (e) {
        }
      }
    }
    tick() {
      if (!document.body) return;
      if (!document.hidden && !mediaDominanceActive()) this.sweep();
      this.sweepTimer = setTimeout(() => this.tick(), 5e3);
    }
    sweep() {
      const now = Date.now();
      if (now - this.lastSweep < 4500) return;
      this.lastSweep = now;
      let budget = 100;
      try {
        document.querySelectorAll("canvas").forEach((c) => {
          if (budget <= 0) return;
          this.processCanvas(c);
          budget--;
        });
        let posters = 0;
        document.querySelectorAll("video[poster]").forEach((v) => {
          if (posters >= 10) return;
          this.processPoster(v);
          posters++;
        });
      } catch (e) {
      }
      let shadowBudget = 50;
      ShadowDomRegistry.forEachRoot((sr) => {
        if (shadowBudget <= 0) return;
        try {
          sr.querySelectorAll("canvas").forEach((c) => {
            if (shadowBudget <= 0) return;
            this.processCanvas(c);
            shadowBudget--;
          });
        } catch (e) {
        }
      });
    }
    processCanvas(canvas) {
      if (!canvas || canvas.tagName !== "CANVAS") return;
      if (canvas.classList && canvas.classList.contains("svi-fx-overlay")) return;
      if (this.checked.has(canvas)) return;
      const w = canvas.clientWidth || canvas.width || 0;
      const h = canvas.clientHeight || canvas.height || 0;
      if (w < 120 || h < 80) return;
      this.checked.add(canvas);
      let data = null;
      try {
        const probe = document.createElement("canvas");
        probe.width = 8;
        probe.height = 8;
        const pctx = probe.getContext("2d", { willReadFrequently: true });
        pctx.drawImage(canvas, 0, 0, 8, 8);
        const sample = pctx.getImageData(0, 0, 8, 8);
        let opaque = 0;
        for (let i = 3; i < sample.data.length; i += 4) {
          if (sample.data[i] >= 64) opaque++;
        }
        if (opaque < 8) return;
        data = sample.data;
      } catch (e) {
        return;
      }
      const isLight = evaluateImagePixels(data, getEvalPrefs());
      StatsManager.count("canvasesAnalyzed");
      applyInvertState(canvas, isLight, "pixel");
    }
    processPoster(video) {
      if (!video || video.tagName !== "VIDEO") return;
      let url = "";
      try {
        url = video.getAttribute("poster") || "";
      } catch (e) {
      }
      if (!url || /^data:/i.test(url)) return;
      let abs = url;
      try {
        abs = new URL(url, location.href).href;
      } catch (e) {
        return;
      }
      const key = profileKey() + "|" + abs;
      if (video.dataset.sviPosterChecked === abs) return;
      video.dataset.sviPosterChecked = abs;
      const pg = buildBgGuardInfo(video, abs);
      if (pg.metaIcon && !pg.contentContext || !passesCoverGuard(pg)) {
        StatsManager.count("posterCoverGuarded");
        delete video.dataset.sviPoster;
        return;
      }
      let decision = this.posterCache.has(key) ? this.posterCache.get(key) : null;
      if (decision === null) {
        if (this._posterInflight && this._posterInflight.has(abs)) return;
        this._posterInflight = this._posterInflight || /* @__PURE__ */ new Set();
        this._posterInflight.add(abs);
        analyzeSrc(abs, null, getEvalPrefs()).then((r) => {
          this._posterInflight.delete(abs);
          if (!r.ok) return;
          if (this.posterCache.size >= 100) this.posterCache.delete(this.posterCache.keys().next().value);
          this.posterCache.set(key, r.isLight);
          this.applyPoster(video, abs, r.isLight);
        }).catch(() => {
          this._posterInflight.delete(abs);
        });
        return;
      }
      this.applyPoster(video, abs, decision);
    }
    applyPoster(video, abs, isLight) {
      try {
        if (isLight) {
          video.dataset.sviPoster = "light";
          StatsManager.count("postersInverted");
        } else {
          delete video.dataset.sviPoster;
        }
      } catch (e) {
      }
    }
    // 播放状态捕获监听: data-svi-poster 滤镜仅在非播放时生效
    bindPlaybackListeners() {
      document.addEventListener("play", (e) => {
        try {
          if (e.target && e.target.tagName === "VIDEO") e.target.classList.add("svi-playing");
        } catch (err) {
        }
      }, true);
      document.addEventListener("pause", (e) => {
        try {
          if (e.target && e.target.tagName === "VIDEO") e.target.classList.remove("svi-playing");
        } catch (err) {
        }
      }, true);
      document.addEventListener("ended", (e) => {
        try {
          if (e.target && e.target.tagName === "VIDEO") e.target.classList.remove("svi-playing");
        } catch (err) {
        }
      }, true);
    }
  };
  var REGION_RENDER_DEGRADES = {
    "ancestor-filter": "regionRenderDegradeAncestorFilter",
    "ancestor-opacity": "regionRenderDegradeAncestorOpacity",
    "ancestor-blend": "regionRenderDegradeAncestorBlend",
    "ancestor-backdrop": "regionRenderDegradeAncestorBackdrop",
    "no-positioned-ancestor": "regionRenderDegradeNoPositioned",
    "mutex-fx": "regionRenderDegradeMutexFx",
    "mutex-tune": "regionRenderDegradeMutexTune",
    "overlay-budget": "regionRenderDegradeOverlayBudget",
    "no-mask": "regionRenderDegradeNoMask",
    "not-ready": "regionRenderDegradeNotReady"
  };
  var REGION_RENDER_DEGRADE_TEXT = {
    "ancestor-filter": "祖先元素带 filter, 覆盖层采样不到画面",
    "ancestor-opacity": "祖先元素半透明, 覆盖层采样不到画面",
    "ancestor-blend": "祖先元素用了混合模式, 覆盖层采样不到画面",
    "ancestor-backdrop": "祖先元素自身也是 backdrop-filter",
    "no-positioned-ancestor": "页面没有可用的定位祖先",
    "mutex-fx": "该元素正在用图片特效",
    "mutex-tune": "该视频正在用画面调节",
    "overlay-budget": "覆盖层数量已达上限",
    "no-mask": "没有可用的区域掩码",
    "not-ready": "元素尺寸/图像尚未就绪"
  };
  function regionContentRect(natW, natH, boxW, boxH, fit, posX, posY) {
    const w0 = Number(boxW) || 0;
    const h0 = Number(boxH) || 0;
    const nw = Number(natW) || 0;
    const nh = Number(natH) || 0;
    if (w0 <= 0 || h0 <= 0) return { x: 0, y: 0, w: 0, h: 0 };
    if (nw <= 0 || nh <= 0) return { x: 0, y: 0, w: w0, h: h0 };
    const f = fit || "fill";
    let w = w0;
    let h = h0;
    if (f !== "fill") {
      const scaleContain = Math.min(w0 / nw, h0 / nh);
      const scaleCover = Math.max(w0 / nw, h0 / nh);
      let s;
      if (f === "contain") s = scaleContain;
      else if (f === "cover") s = scaleCover;
      else if (f === "none") s = 1;
      else if (f === "scale-down") s = Math.min(1, scaleContain);
      else s = null;
      if (s !== null) {
        w = nw * s;
        h = nh * s;
      }
    }
    const px = typeof posX === "number" && isFinite(posX) ? posX : 0.5;
    const py = typeof posY === "number" && isFinite(posY) ? posY : 0.5;
    return { x: (w0 - w) * px, y: (h0 - h) * py, w, h };
  }
  function regionBoxGrid(mask, rect, elemW, elemH, outN) {
    const n = Math.max(4, Math.min(64, Math.round(outN || mask.gw || 16)));
    const cells = new Uint8Array(n * n);
    if (!mask || !mask.data || !rect || rect.w <= 0 || rect.h <= 0 || elemW <= 0 || elemH <= 0) {
      return { n, cells };
    }
    for (let y = 0; y < n; y++) {
      const cy = (y + 0.5) / n * elemH;
      const my = (cy - rect.y) / rect.h * mask.gh;
      if (my < 0 || my >= mask.gh) continue;
      const mrow = Math.floor(my) * mask.gw;
      for (let x = 0; x < n; x++) {
        const cx = (x + 0.5) / n * elemW;
        const mx = (cx - rect.x) / rect.w * mask.gw;
        if (mx < 0 || mx >= mask.gw) continue;
        if (mask.data[mrow + Math.floor(mx)]) cells[y * n + x] = 1;
      }
    }
    return { n, cells };
  }
  function regionRenderExpr(mask, rect, elemW, elemH, opts) {
    const box = regionBoxGrid(mask, rect, elemW, elemH, opts && opts.n);
    const expr = deriveRegionExpr(box.cells, box.n, box.n, opts || REGION_DEFAULTS);
    return { n: box.n, cells: box.cells, expr };
  }
  function regionRootVerdict(styles) {
    const list = styles || [];
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      if (!s) continue;
      const f = String(s.filter || "none");
      if (f && f !== "none") return { ok: false, reason: "ancestor-filter" };
      const o = s.opacity === "" || s.opacity == null ? 1 : Number(s.opacity);
      if (isFinite(o) && o < 1) return { ok: false, reason: "ancestor-opacity" };
      const b = String(s.mixBlendMode || "normal");
      if (b && b !== "normal") return { ok: false, reason: "ancestor-blend" };
      const bd = String(s.backdropFilter || "none");
      if (bd && bd !== "none") return { ok: false, reason: "ancestor-backdrop" };
    }
    return { ok: true, reason: "" };
  }
  function regionMutexVerdict(el, st) {
    const s = st || state;
    const isVideo = !!(el && el.tagName === "VIDEO");
    try {
      if (el && el.getAttribute && el.getAttribute("data-svi-fx") && el.getAttribute("data-svi-fx-off") !== "true") {
        return { ok: false, reason: "mutex-fx" };
      }
    } catch (e) {
    }
    if (isVideo && s && s.videoTune && s.videoTune.enabled === true) {
      return { ok: false, reason: "mutex-tune" };
    }
    return { ok: true, reason: "" };
  }
  var REGION_FILTER_FALLBACK = "invert(1) hue-rotate(180deg) brightness(0.92) contrast(0.90)";
  var RegionRenderEngine = {
    mounts: /* @__PURE__ */ new Map(),
    // Element → 记录
    epoch: 0,
    // 偏好变更递增 → 祖先链探测缓存失效
    rootCache: typeof WeakMap === "function" ? /* @__PURE__ */ new WeakMap() : null,
    seq: 0,
    // clipPath id 序号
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
      } catch (e) {
      }
      try {
        let p = el && el.parentElement;
        let hops = 0;
        while (p && hops < 200) {
          const pos = typeof getComputedStyle === "function" ? getComputedStyle(p).position : "";
          if (pos && pos !== "static") return p;
          p = p.parentElement;
          hops++;
        }
      } catch (e) {
      }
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
        while (p && hops < 200 && typeof getComputedStyle === "function") {
          const cs = getComputedStyle(p);
          styles.push({
            filter: cs.filter,
            opacity: cs.opacity,
            mixBlendMode: cs.mixBlendMode,
            backdropFilter: cs.backdropFilter || cs.webkitBackdropFilter
          });
          p = p.parentElement;
          hops++;
        }
      } catch (e) {
      }
      const verdict = regionRootVerdict(styles);
      if (this.rootCache && typeof this.rootCache.set === "function") {
        this.rootCache.set(el, { epoch: this.epoch, verdict });
      }
      return verdict;
    },
    degrade(el, reason) {
      const key = REGION_RENDER_DEGRADES[reason] || REGION_RENDER_DEGRADES["not-ready"];
      this.degradeByReason[reason] = (this.degradeByReason[reason] || 0) + 1;
      this.lastDegradeReason = reason;
      try {
        StatsManager.count(key);
      } catch (e) {
      }
      try {
        if (!this._notified[reason]) {
          this._notified[reason] = 1;
          showToast("部分反色已降级为整图反色: " + (REGION_RENDER_DEGRADE_TEXT[reason] || reason));
        }
      } catch (e) {
      }
      return false;
    },
    _notified: {},
    degradeByReason: {},
    lastDegradeReason: "",
    lastRecalcReason: "",
    // 挂载: 返回 true = 本层已接管渲染 (调用方**不得**再写元素级反色)。
    mount(el, mask, src) {
      if (!this.enabled() || !el) return false;
      if (!mask || mask.source !== "region") {
        return this.degrade(el, "no-mask");
      }
      const v = validateRegionMask(mask);
      if (!v.ok) {
        return this.degrade(el, "no-mask");
      }
      const mutex = regionMutexVerdict(el);
      if (!mutex.ok) return this.degrade(el, mutex.reason);
      const anc = this.positionedAncestor(el);
      if (!anc) return this.degrade(el, "no-positioned-ancestor");
      const root = this.rootVerdict(el);
      if (!root.ok) return this.degrade(el, root.reason);
      if (this.mounts.size >= this.maxOverlays() && !this.mounts.has(el)) {
        return this.degrade(el, "overlay-budget");
      }
      let elemW = 0;
      let elemH = 0;
      let natW = 0;
      let natH = 0;
      let fit = "fill";
      let posX = 0.5;
      let posY = 0.5;
      try {
        elemW = el.clientWidth || el.offsetWidth || 0;
        elemH = el.clientHeight || el.offsetHeight || 0;
        natW = el.naturalWidth || el.videoWidth || el.width || 0;
        natH = el.naturalHeight || el.videoHeight || el.height || 0;
        if (typeof getComputedStyle === "function") {
          const cs = getComputedStyle(el);
          fit = cs.objectFit || "fill";
          const pos = String(cs.objectPosition || "50% 50%").split(/\s+/);
          const frac = (t2) => {
            if (!t2) return null;
            if (t2 === "left" || t2 === "top") return 0;
            if (t2 === "center") return 0.5;
            if (t2 === "right" || t2 === "bottom") return 1;
            const m = /^(-?[\d.]+)%$/.exec(t2);
            if (m) return Math.max(0, Math.min(1, Number(m[1]) / 100));
            return null;
          };
          const fx = frac(pos[0]);
          const fy = frac(pos[1]);
          if (fx != null) posX = fx;
          if (fy != null) posY = fy;
        }
      } catch (e) {
      }
      if (elemW <= 0 || elemH <= 0 || natW <= 0 || natH <= 0) return this.degrade(el, "not-ready");
      const rect = regionContentRect(natW, natH, elemW, elemH, fit, posX, posY);
      const builtAuto = regionRenderExpr(mask, rect, elemW, elemH, { n: mask.gw, kRects: state.regionKRects });
      const built = regionCorrectionPatch(el, src, builtAuto);
      let rec = this.mounts.get(el);
      const doc = typeof document !== "undefined" ? document : null;
      if (!doc || typeof doc.createElement !== "function") return this.degrade(el, "not-ready");
      let node = rec && rec.node;
      if (!node || !node.isConnected) {
        node = doc.createElement("div");
        node.className = "svi-region-overlay";
        node.setAttribute("aria-hidden", "true");
      }
      node.style.position = "absolute";
      node.style.left = el.offsetLeft + "px";
      node.style.top = el.offsetTop + "px";
      node.style.width = elemW + "px";
      node.style.height = elemH + "px";
      node.style.pointerEvents = "none";
      node.style.zIndex = "1";
      node.style.borderRadius = "inherit";
      node.style.backdropFilter = "var(--svi-img-filter, " + REGION_FILTER_FALLBACK + ")";
      let maskEl = null;
      try {
        while (node.firstChild) node.removeChild(node.firstChild);
      } catch (e) {
      }
      if (built.expr.kind === "bitmap") {
        const url = this.encodeBitmap(built.cells, built.n, doc);
        if (!url) return this.degrade(el, "not-ready");
        node.style.setProperty("-webkit-mask-image", 'url("' + url + '")');
        node.style.setProperty("mask-image", 'url("' + url + '")');
        node.style.setProperty("-webkit-mask-size", "100% 100%");
        node.style.setProperty("mask-size", "100% 100%");
        node.style.setProperty("mask-repeat", "no-repeat");
        node.style.clipPath = "none";
        node.maskUrl = url;
      } else {
        maskEl = this.makeClip(built.expr, doc);
        node.style.setProperty("mask-image", "none");
        node.style.setProperty("-webkit-mask-image", "none");
        node.style.clipPath = "url(#" + maskEl.id + ")";
        node.maskUrl = "";
      }
      if (node.parentNode !== anc) {
        try {
          anc.appendChild(node);
        } catch (e) {
          return this.degrade(el, "not-ready");
        }
      }
      if (maskEl && maskEl.svg.parentNode !== anc) {
        try {
          anc.appendChild(maskEl.svg);
        } catch (e) {
        }
      }
      try {
        applyInvertState(el, false, "region-render");
      } catch (e) {
      }
      try {
        el.setAttribute("data-svi-region", "true");
      } catch (e) {
      }
      rec = {
        el,
        node,
        clip: maskEl,
        src: src || "",
        key: mask.key || "",
        epoch: this.epoch,
        lastCalcAt: Date.now(),
        recalc: "mount",
        built,
        // 元素盒网格 + 表达 (可能已叠加纠正)
        builtAuto,
        // 未经纠正的自动结果 (纠正模式取连通域的基准)
        // 判定指纹: 重算调度用它判断"这一轮判定有没有变" (变了才动 DOM)
        maskData: String(mask.key || "") + "|" + regionCoverage(mask.data).toFixed(4)
      };
      this.mounts.set(el, rec);
      try {
        StatsManager.count("regionOverlaysMounted");
      } catch (e) {
      }
      try {
        this.watchMediaEvents();
      } catch (e) {
      }
      try {
        this.scheduleFor(el, src);
      } catch (e) {
      }
      return true;
    },
    // 元素盒网格 → PNG data URL (同步; 见 design 偏离 1)。255 = 反色 (显示被 backdrop 反色的像素)。
    //   **关键**: CSS `mask-image` 的默认 `mask-mode: match-source` 对栅格图走 **alpha 通道** ——
    //   不是亮度! 所以"不反色"的格必须写成 **alpha=0** (透明), 光把 RGB 涂黑是没用的:
    //   alpha 全 255 等于整块遮罩, 覆盖层会把整个元素盒都反色 (实测踩到, 见 implement.md 偏离 2)。
    encodeBitmap(cells, n, doc) {
      try {
        const cv = doc.createElement("canvas");
        cv.width = n;
        cv.height = n;
        const ctx = cv.getContext("2d");
        if (!ctx) return "";
        const img = ctx.createImageData(n, n);
        for (let i = 0; i < cells.length; i++) {
          const on = cells[i] ? 255 : 0;
          img.data[i * 4] = 255;
          img.data[i * 4 + 1] = 255;
          img.data[i * 4 + 2] = 255;
          img.data[i * 4 + 3] = on;
        }
        ctx.putImageData(img, 0, 0);
        return cv.toDataURL("image/png");
      } catch (e) {
        return "";
      }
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
      const ns = "http://www.w3.org/2000/svg";
      const id = "svi-region-clip-" + ++this.seq;
      const svg = doc.createElementNS(ns, "svg");
      svg.setAttribute("width", "0");
      svg.setAttribute("height", "0");
      svg.setAttribute("aria-hidden", "true");
      svg.style.position = "absolute";
      const cp = doc.createElementNS(ns, "clipPath");
      cp.setAttribute("id", id);
      cp.setAttribute("clipPathUnits", "objectBoundingBox");
      const rects = expr.kind === "holes" ? expr.holes : expr.polys;
      const seg = [];
      if (expr.kind === "holes") seg.push("M0 0 H1 V1 H0 Z");
      for (let i = 0; i < rects.length; i++) {
        const q = rects[i];
        seg.push("M" + q.x + " " + q.y + " H" + (q.x + q.w) + " V" + (q.y + q.h) + " H" + q.x + " Z");
      }
      const path = doc.createElementNS(ns, "path");
      path.setAttribute("d", seg.join(" "));
      path.setAttribute("clip-rule", "evenodd");
      cp.appendChild(path);
      svg.appendChild(cp);
      return { id, svg, node: cp, d: seg.join(" ") };
    },
    unmount(el, why) {
      const rec = this.mounts.get(el);
      if (!rec) return false;
      try {
        clearInterval(rec.timer);
      } catch (e) {
      }
      try {
        if (rec.onSeek && el && el.removeEventListener) el.removeEventListener("seeked", rec.onSeek);
      } catch (e) {
      }
      this.mounts.delete(el);
      try {
        if (rec.node && rec.node.parentNode) rec.node.parentNode.removeChild(rec.node);
      } catch (e) {
      }
      try {
        if (rec.clip && rec.clip.svg && rec.clip.svg.parentNode) rec.clip.svg.parentNode.removeChild(rec.clip.svg);
      } catch (e) {
      }
      try {
        if (el && el.removeAttribute) el.removeAttribute("data-svi-region");
      } catch (e) {
      }
      try {
        StatsManager.count("regionOverlaysUnmounted");
      } catch (e) {
      }
      this.lastUnmountReason = why || "";
      if (this.mounts.size === 0) {
        try {
          this.unwatchMediaEvents();
        } catch (e) {
        }
      }
      return true;
    },
    unmountAll(why) {
      const els = Array.from(this.mounts.keys());
      for (let i = 0; i < els.length; i++) this.unmount(els[i], why || "all");
      return els.length;
    },
    lastUnmountReason: "",
    // 重算: 几何与掩码都可能变 (元素尺寸变了 / 视频换了场景 / 缓存被淘汰)
    //   为什么要真正**重采样**: 主场景是视频/GIF —— 掩码的对象就是"当前这一帧的画面"。
    //   走 analyzeSrc(wantGrid) 拿到新网格 → 显式失效同键缓存项 → regionMaskTake 重新分割,
    //   再与旧掩码比对: 一模一样就不动 DOM (省一次重挂, 也避免闪烁)。
    async recalc(el, why) {
      const rec = this.mounts.get(el) || this._suspended && this._suspended.get(el) || null;
      if (!rec) return false;
      this.lastRecalcReason = why || "manual";
      let liveKey = "";
      try {
        liveKey = regionMaskKeyFor(el);
      } catch (e) {
      }
      const key = liveKey || rec.key;
      let grid = null;
      try {
        const r = await analyzeSrc(rec.src, el, getEvalPrefs(), true);
        grid = r && r.grid;
      } catch (e) {
      }
      let mask = null;
      try {
        if (grid) {
          regionCacheDelete(key);
          mask = regionMaskTake(grid, { key });
        } else {
          mask = regionCache.get(key) || null;
        }
      } catch (e) {
      }
      try {
        StatsManager.count("regionRecalcs");
      } catch (e) {
      }
      if (!mask || mask.source !== "region") {
        this.unmount(el, "no-mask");
        return false;
      }
      const prevData = rec.maskData || "";
      const nextData = String(key) + "|" + regionCoverage(mask.data).toFixed(4);
      rec.maskData = nextData;
      if (prevData === nextData && this.mounts.has(el)) {
        return this.mount(el, mask, rec.src);
      }
      this.unmount(el, "recalc");
      return this.mount(el, mask, rec.src);
    },
    // ---- 视频/GIF 重算调度 (R6 / design D6) ----
    //   为什么必须低频: 掩码重算要重新采样一帧 (analyzeSrc), 逐帧做等于把判定拖进热路径。
    //   帧间沿用旧掩码是**安全的** —— backdrop-filter 由合成器逐帧重采样 (探针已验),
    //   所以滞后的只是"哪块该反", 反色本身仍是实时的。
    isVideo(el) {
      return !!(el && el.tagName === "VIDEO");
    },
    // 动图判定: 优先用 v5-4 已经落库的判定原因 (animated-*), 否则退化为扩展名启发式
    isAnimated(el, src) {
      try {
        const eng = window.__svi && window.__svi.engines ? window.__svi.engines.image : null;
        const d = eng && eng.decisionBySrc && src ? eng.decisionBySrc.get(src) : null;
        if (d && d.reason && String(d.reason).indexOf("animated-") === 0) return true;
      } catch (e) {
      }
      return /\.gif(\?|#|$)/i.test(String(src || ""));
    },
    scheduleFor(el, src) {
      const rec = this.mounts.get(el);
      if (!rec) return false;
      if (state.regionStaticOnly === true && (this.isVideo(el) || this.isAnimated(el, src))) return false;
      if (!this.isVideo(el) && !this.isAnimated(el, src)) return false;
      this.watchMediaEvents();
      const period = Math.max(200, Math.min(5e3, Math.round(Number(state.regionHeartbeatMs) || 1e3)));
      try {
        clearInterval(rec.timer);
      } catch (e) {
      }
      rec.timer = setInterval(() => {
        this.recalc(el, "heartbeat");
      }, period);
      if (this.isVideo(el)) {
        rec.onSeek = () => {
          this.recalc(el, "seek");
        };
        try {
          el.addEventListener("seeked", rec.onSeek);
        } catch (e) {
        }
      }
      return true;
    },
    unschedule(el) {
      const rec = this.mounts.get(el);
      if (rec) {
        try {
          clearInterval(rec.timer);
        } catch (e) {
        }
        try {
          if (rec.onSeek && el.removeEventListener) el.removeEventListener("seeked", rec.onSeek);
        } catch (e) {
        }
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
      this.recalc(el, "scene");
      return true;
    },
    _lastSceneAt: 0,
    // ---- 全屏 / PiP (R5 / design D6) ----
    //   全屏元素渲染在**顶层**, 页面里的覆盖层够不到它 → 覆盖层会"脱离"。处置: 暂停该元素的
    //   部分反色 (卸载覆盖层, 退回整图反色), 退出后再恢复。**同屏可见地可解释**: 给一次 toast。
    watchMediaEvents() {
      if (this._watching) return;
      const doc = typeof document !== "undefined" ? document : null;
      if (!doc || !doc.addEventListener) return;
      this._watching = true;
      this._suspended = /* @__PURE__ */ new Map();
      this._onFs = () => {
        try {
          this.handleFullscreen();
        } catch (e) {
        }
      };
      this._onPip = (e) => {
        try {
          this.handlePip(e);
        } catch (err) {
        }
      };
      doc.addEventListener("fullscreenchange", this._onFs);
      doc.addEventListener("webkitfullscreenchange", this._onFs);
      doc.addEventListener("mozfullscreenchange", this._onFs);
      doc.addEventListener("enterpictureinpicture", this._onPip, true);
      doc.addEventListener("leavepictureinpicture", this._onPip, true);
      try {
        clearInterval(this._sweepTimer);
      } catch (e) {
      }
      this._sweepTimer = setInterval(() => {
        try {
          this.sweepDetached();
        } catch (e) {
        }
      }, 2e3);
    },
    // 清扫: 元素已脱离文档 → 卸载 (同时清掉它的暂停记录)
    sweepDetached() {
      let n = 0;
      Array.from(this.mounts.keys()).forEach((el) => {
        try {
          if (!el.isConnected) {
            this.unmount(el, "detached");
            n++;
          }
        } catch (e) {
        }
      });
      if (this._suspended) {
        Array.from(this._suspended.keys()).forEach((el) => {
          try {
            if (!el.isConnected) this._suspended.delete(el);
          } catch (e) {
          }
        });
      }
      return n;
    },
    unwatchMediaEvents() {
      const doc = typeof document !== "undefined" ? document : null;
      if (!this._watching || !doc || !doc.removeEventListener) return;
      this._watching = false;
      try {
        doc.removeEventListener("fullscreenchange", this._onFs);
        doc.removeEventListener("webkitfullscreenchange", this._onFs);
        doc.removeEventListener("mozfullscreenchange", this._onFs);
        doc.removeEventListener("enterpictureinpicture", this._onPip, true);
        doc.removeEventListener("leavepictureinpicture", this._onPip, true);
      } catch (e) {
      }
      if (this._suspended) this._suspended.clear();
      try {
        clearInterval(this._sweepTimer);
      } catch (e) {
      }
      this._sweepTimer = null;
    },
    _watching: false,
    _suspended: null,
    fullscreenElement() {
      const doc = typeof document !== "undefined" ? document : null;
      if (!doc) return null;
      return doc.fullscreenElement || doc.webkitFullscreenElement || doc.mozFullScreenElement || null;
    },
    // 暂停 = 卸载但**记住** (掩码还在缓存里, 退出后能原样恢复)
    suspend(el, why) {
      const rec = this.mounts.get(el);
      if (!rec) return false;
      if (!this._suspended) this._suspended = /* @__PURE__ */ new Map();
      this._suspended.set(el, { src: rec.src, key: rec.key, why: why || "" });
      this.unmount(el, why || "suspend");
      return true;
    },
    restore(el) {
      if (!this._suspended || !this._suspended.has(el)) return false;
      const info = this._suspended.get(el);
      this._suspended.delete(el);
      let mask = null;
      try {
        mask = regionCache.get(info.key) || null;
      } catch (e) {
      }
      if (!mask || mask.source !== "region") {
        return this.degrade(el, "no-mask");
      }
      return this.mount(el, mask, info.src);
    },
    handleFullscreen() {
      const fsEl = this.fullscreenElement();
      if (fsEl) {
        const affected = [];
        this.mounts.forEach((rec, el) => {
          if (el === fsEl || fsEl.contains && fsEl.contains(el)) affected.push(el);
        });
        if (!affected.length) return false;
        affected.forEach((el) => this.suspend(el, "fullscreen"));
        showToast("全屏中已暂停部分反色（覆盖层无法进入全屏顶层）");
        return true;
      }
      if (!this._suspended || !this._suspended.size) return false;
      const els = Array.from(this._suspended.keys());
      let n = 0;
      els.forEach((el) => {
        if (this.restore(el)) n++;
      });
      if (n) showToast("已恢复部分反色");
      return n > 0;
    },
    handlePip(e) {
      const doc = typeof document !== "undefined" ? document : null;
      const target = e && e.target || doc && doc.pictureInPictureElement || null;
      if (!target) return false;
      if (e && e.type === "enterpictureinpicture") {
        if (!this.mounts.has(target)) return false;
        this.suspend(target, "pip");
        showToast("画中画中已暂停部分反色");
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
        max: this.maxOverlays()
      };
    }
  };
  function regionRenderTryMount(el, src) {
    if (!RegionRenderEngine.enabled()) return false;
    let mask = null;
    try {
      if (regionByElement) mask = regionByElement.get(el) || null;
      if (!mask && src) mask = regionBySrc.get(String(src)) || null;
      if (!mask) mask = regionCache.get(regionMaskKeyFor(el)) || null;
    } catch (e) {
    }
    if (!mask) return false;
    return RegionRenderEngine.mount(el, mask, src);
  }
  function regionRenderUnmount(el, why) {
    return RegionRenderEngine.unmount(el, why || "keep");
  }
  function regionRenderOnSceneChange(el) {
    if (!RegionRenderEngine.enabled()) return false;
    return RegionRenderEngine.onSceneChange(el);
  }
  var REGION_CORRECTIONS_KEY = "regionCorrections";
  var REGION_SAMPLES_MAX = 200;
  var REGION_SAMPLE_MAX_BYTES = 2048;
  function regionCellFromPoint(x, y, n, boxW, boxH) {
    if (!(boxW > 0) || !(boxH > 0) || !(n > 0)) return -1;
    if (x < 0 || y < 0 || x >= boxW || y >= boxH) return -1;
    const cx = Math.min(n - 1, Math.floor(x / boxW * n));
    const cy = Math.min(n - 1, Math.floor(y / boxH * n));
    return cy * n + cx;
  }
  function regionDiffFromFlip(ours, n, cellIndex, flips) {
    const out = { corrected: null, diff: null, flips: null, changed: false };
    if (!ours || !n || cellIndex < 0 || cellIndex >= ours.length) return out;
    const next = flips && flips.length === ours.length ? Uint8Array.from(flips) : new Uint8Array(ours.length);
    const comps = regionComponents(Uint8Array.from(ours), ours[cellIndex] ? 1 : 0, n, n);
    let target = null;
    for (let i = 0; i < comps.length; i++) {
      if (comps[i].idx.indexOf(cellIndex) >= 0) {
        target = comps[i];
        break;
      }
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
    out.diff = next;
    out.changed = changed;
    return out;
  }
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
  var regionBits = (arr) => Array.prototype.map.call(arr, (v) => v ? "1" : "0").join("");
  var regionBitsToArray = (str, len) => {
    const out = new Uint8Array(len);
    for (let i = 0; i < len && i < String(str || "").length; i++) out[i] = String(str)[i] === "1" ? 1 : 0;
    return out;
  };
  function regionSampleFor(host, stem, dims, n, ours, corrected) {
    return {
      host: String(host || ""),
      stem: String(stem || ""),
      dims: String(dims || ""),
      n,
      ours: regionBits(ours),
      corrected: regionBits(corrected),
      diff: regionBits(Array.prototype.map.call(ours, (v, i) => v !== corrected[i] ? 1 : 0)),
      at: Date.now()
    };
  }
  function regionCalibrationAdvice(samples, current, opts) {
    const o = opts || {};
    const minSamples = Math.max(1, Math.round(o.minSamples != null ? o.minSamples : 5));
    const step = Number(o.step) > 0 ? Number(o.step) : 5e-3;
    const lo = o.lo != null ? o.lo : 0.01;
    const hi = o.hi != null ? o.hi : 0.25;
    const out = { apply: false, direction: "none", from: current, to: current, samples: 0, reason: "" };
    const list = Array.isArray(samples) ? samples : [];
    out.samples = list.length;
    if (list.length < minSamples) {
      out.reason = "insufficient-samples";
      return out;
    }
    let up = 0;
    let down = 0;
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      if (!s || typeof s.ours !== "string" || typeof s.corrected !== "string") continue;
      const len = Math.min(s.ours.length, s.corrected.length);
      for (let k = 0; k < len; k++) {
        if (s.ours[k] === s.corrected[k]) continue;
        if (s.corrected[k] === "1") down++;
        else up++;
      }
    }
    const total = up + down;
    if (!total) {
      out.reason = "no-diff";
      return out;
    }
    const majority = Math.max(up, down) / total;
    if (majority < 2 / 3) {
      out.reason = "ambiguous";
      return out;
    }
    const dir = up > down ? "up" : "down";
    const delta = Math.min(step, Math.abs(step)) * (dir === "up" ? 1 : -1);
    let next = Number(current) + delta;
    if (next < lo) next = lo;
    if (next > hi) next = hi;
    if (Math.abs(next - Number(current)) < 1e-9) {
      out.reason = "clamped";
      return out;
    }
    out.apply = true;
    out.direction = dir;
    out.from = Number(current);
    out.to = next;
    out.reason = "applied";
    return out;
  }
  function regionCalibrationState() {
    const d = regionCorrectionStore.load();
    return {
      enabled: state.regionCalibrate === true,
      samples: d.samples.length,
      minSamples: Math.max(2, Math.round(Number(state.regionCalibrateMinSamples) || 5)),
      step: Number(state.regionCalibrateStep) || 5e-3,
      current: Number(state.regionMinAreaRatio),
      defaultValue: REGION_DEFAULTS.minAreaRatio,
      last: d.calibration && d.calibration.last ? Object.assign({}, d.calibration.last) : null
    };
  }
  function regionCalibrateNow(opts) {
    const d = regionCorrectionStore.load();
    const advice = regionCalibrationAdvice(d.samples, state.regionMinAreaRatio, Object.assign({
      minSamples: state.regionCalibrateMinSamples,
      step: state.regionCalibrateStep
    }, opts || {}));
    if (!advice.apply) return advice;
    if (state.regionCalibrate !== true) {
      advice.apply = false;
      advice.reason = "switch-off";
      return advice;
    }
    const record = {
      at: Date.now(),
      from: advice.from,
      to: advice.to,
      samples: advice.samples,
      direction: advice.direction
    };
    state.regionMinAreaRatio = advice.to;
    d.calibration.last = record;
    regionCorrectionStore.save();
    try {
      StatsManager.count("regionCalibrations");
    } catch (e) {
    }
    try {
      savePrefs();
    } catch (e) {
    }
    return advice;
  }
  function regionCalibrateRollback() {
    const d = regionCorrectionStore.load();
    const from = Number(state.regionMinAreaRatio);
    const to = REGION_DEFAULTS.minAreaRatio;
    state.regionMinAreaRatio = to;
    d.calibration.last = { at: Date.now(), from, to, samples: 0, direction: "rollback" };
    regionCorrectionStore.save();
    try {
      StatsManager.count("regionCalibrateRollbacks");
    } catch (e) {
    }
    try {
      savePrefs();
    } catch (e) {
    }
    return { from, to };
  }
  var regionCorrectionStore = {
    data: null,
    load() {
      if (this.data) return this.data;
      let raw = null;
      try {
        raw = Store.get(REGION_CORRECTIONS_KEY, null);
      } catch (e) {
        raw = null;
      }
      const out = { v: 1, samples: [], calibration: {} };
      try {
        if (raw && typeof raw === "object") {
          if (Array.isArray(raw.samples)) {
            out.samples = raw.samples.filter((s) => s && typeof s === "object" && typeof s.ours === "string" && typeof s.corrected === "string" && JSON.stringify(s).length <= REGION_SAMPLE_MAX_BYTES).slice(-REGION_SAMPLES_MAX);
          }
          if (raw.calibration && typeof raw.calibration === "object") out.calibration = raw.calibration;
        }
      } catch (e) {
      }
      this.data = out;
      return out;
    },
    save() {
      if (!this.data) return false;
      try {
        Store.set(REGION_CORRECTIONS_KEY, this.data);
        return true;
      } catch (e) {
        return false;
      }
    },
    add(sample) {
      const d = this.load();
      d.samples.push(sample);
      while (d.samples.length > REGION_SAMPLES_MAX) d.samples.shift();
      this.save();
      try {
        StatsManager.count("regionCorrections");
      } catch (e) {
      }
      return d.samples.length;
    },
    clear() {
      const d = this.load();
      d.samples = [];
      d.calibration = {};
      this.save();
      return true;
    },
    list() {
      return this.load().samples.slice();
    },
    // 按键删除 (翻回原位 = 撤销该纠正; 留着这条样本会让纠正被"粘"回来, 且它对自校准是噪声)
    remove(host, stem, dims) {
      const d = this.load();
      const before = d.samples.length;
      d.samples = d.samples.filter((s) => !(s.host === host && s.stem === stem && s.dims === dims));
      if (d.samples.length !== before) {
        this.save();
        return before - d.samples.length;
      }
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
    }
  };
  var RegionCorrection = {
    active: false,
    activeEl: null,
    layer: null,
    // 可视化层 (只在模式内存在; pointer-events:auto —— 唯一可点的层)
    byEl: typeof WeakMap === "function" ? /* @__PURE__ */ new WeakMap() : null,
    lastFlip: null,
    enabled() {
      return state.regionCorrect === true;
    },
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
        if (s && s.n === n && String(s.ours || "").length === n * n && String(s.corrected || "").length === n * n) {
          const a = regionBitsToArray(s.ours, n * n);
          const b = regionBitsToArray(s.corrected, n * n);
          const flips = new Uint8Array(n * n);
          for (let i = 0; i < flips.length; i++) flips[i] = a[i] ^ b[i];
          if (this.byEl) this.byEl.set(el, { n, flips, host, stem, dims });
          return flips;
        }
      } catch (e) {
      }
      return null;
    },
    // 进入纠正模式: 给该元素叠一层可视化 (区域着色 + 轮廓 + 图例)
    enter(el) {
      if (!this.enabled() || !el) return false;
      const doc = typeof document !== "undefined" ? document : null;
      if (!doc || typeof doc.createElement !== "function") return false;
      const rec = RegionRenderEngine.mounts.get(el);
      if (!rec || !rec.built) return false;
      this.exit();
      const anc = RegionRenderEngine.positionedAncestor(el);
      if (!anc) return false;
      const n = rec.built.n;
      const cells = rec.builtAuto && rec.builtAuto.cells ? rec.builtAuto.cells : rec.built.cells;
      const layer = doc.createElement("div");
      layer.className = "svi-region-correct";
      layer.style.position = "absolute";
      layer.style.left = el.offsetLeft + "px";
      layer.style.top = el.offsetTop + "px";
      layer.style.width = (el.clientWidth || el.offsetWidth) + "px";
      layer.style.height = (el.clientHeight || el.offsetHeight) + "px";
      layer.style.zIndex = "2";
      layer.setAttribute("data-svi-region-correct", "true");
      layer.setAttribute("tabindex", "-1");
      const ns = "http://www.w3.org/2000/svg";
      const w = el.clientWidth || el.offsetWidth || 1;
      const h = el.clientHeight || el.offsetHeight || 1;
      const svg = doc.createElementNS(ns, "svg");
      svg.setAttribute("viewBox", "0 0 " + n + " " + n);
      svg.setAttribute("preserveAspectRatio", "none");
      svg.style.width = "100%";
      svg.style.height = "100%";
      for (let y = 0; y < n; y++) {
        for (let x = 0; x < n; x++) {
          const r = doc.createElementNS(ns, "rect");
          r.setAttribute("x", String(x));
          r.setAttribute("y", String(y));
          r.setAttribute("width", "1");
          r.setAttribute("height", "1");
          r.setAttribute("style", "fill:" + (cells[y * n + x] ? "var(--svi-error-bright)" : "var(--svi-fg)"));
          r.setAttribute("fill-opacity", "0.28");
          svg.appendChild(r);
        }
      }
      layer.appendChild(svg);
      const legend = doc.createElement("div");
      legend.className = "svi-region-correct-legend";
      legend.textContent = "区域纠正: 红=反色 · 蓝=保持原色 · 点一下切换该区域 (Esc 退出)";
      legend.style.cssText = "position:absolute;left:0;bottom:0;background:rgba(var(--svi-bg-rgb),.86);color:var(--svi-text-strong);font-size:11px;padding:3px 8px;border-radius:0 6px 0 0;pointer-events:none;";
      layer.appendChild(legend);
      layer.addEventListener("click", (e) => {
        this.onClick(el, e);
      }, true);
      layer.addEventListener("keydown", (e) => {
        try {
          if (e && e.key === "Escape") this.exit();
        } catch (err) {
        }
      });
      try {
        anc.appendChild(layer);
      } catch (e) {
        return false;
      }
      this.active = true;
      this.activeEl = el;
      this.layer = layer;
      this.boxW = w;
      this.boxH = h;
      try {
        StatsManager.count("regionCorrectionEnters");
      } catch (e) {
      }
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
      } catch (e) {
        return false;
      }
      const n = rec.built.n;
      const cell = regionCellFromPoint(x, y, n, this.boxW, this.boxH);
      if (cell < 0) return false;
      const ours = rec.builtAuto && rec.builtAuto.cells ? rec.builtAuto.cells : rec.built.cells;
      const prevFlips = this.byEl && this.byEl.get(el) ? this.byEl.get(el).flips : null;
      const flip = regionDiffFromFlip(ours, n, cell, prevFlips);
      if (!flip.changed && prevFlips && !flip.flips.some((v) => v)) {
        if (this.byEl) this.byEl.delete(el);
        try {
          regionCorrectionStore.remove(profileKey(), selectorStem(el), regionDimsOf(el));
        } catch (e) {
        }
        RegionRenderEngine.recalc(el, "correction");
        return false;
      }
      if (this.byEl) this.byEl.set(el, { n, flips: flip.flips, host: profileKey(), stem: selectorStem(el), dims: regionDimsOf(el) });
      this.lastFlip = {
        n,
        cell,
        stats: regionDiffStats(ours, flip.corrected)
      };
      regionCorrectionStore.add(regionSampleFor(profileKey(), selectorStem(el), regionDimsOf(el), n, ours, flip.corrected));
      try {
        StatsManager.count("regionCorrectionFlips");
      } catch (e) {
      }
      try {
        this.lastCalibration = regionCalibrateNow();
      } catch (e) {
      }
      Promise.resolve(RegionRenderEngine.recalc(el, "correction")).then(() => {
        try {
          if (this.active && this.activeEl === el) this.enter(el);
        } catch (e) {
        }
      });
      return true;
    },
    exit() {
      if (!this.active) return false;
      try {
        if (this.layer && this.layer.parentNode) this.layer.parentNode.removeChild(this.layer);
      } catch (e) {
      }
      this.layer = null;
      this.active = false;
      this.activeEl = null;
      return true;
    },
    listSamples() {
      return regionCorrectionStore.list();
    },
    clearSamples() {
      return regionCorrectionStore.clear();
    },
    diagnostics() {
      const d = regionCorrectionStore.load();
      return {
        active: this.active,
        samples: d.samples.length,
        calibration: Object.assign({}, d.calibration),
        lastFlip: this.lastFlip
      };
    }
  };
  function regionDimsOf(el) {
    try {
      const w = el && (el.naturalWidth || el.videoWidth || el.width) || 0;
      const h = el && (el.naturalHeight || el.videoHeight || el.height) || 0;
      return Math.round(w) + "x" + Math.round(h);
    } catch (e) {
      return "0x0";
    }
  }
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
        expr: deriveRegionExpr(corrected, built.n, built.n, REGION_DEFAULTS)
      };
    } catch (e) {
      return built;
    }
  }

  // src/core/styles.js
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
      .svi4-lang-select {
        background: var(--svi-bg-deep);
        color: var(--svi-text-strong);
        border: var(--svi-border-w) solid var(--svi-border);
        padding: 4px 6px;
        font-size: var(--svi-fs-sm);
        font-family: inherit;
      }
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
    if (typeof GM_addStyle === "function") {
      try {
        GM_addStyle(css);
        return;
      } catch (e) {
      }
    }
    const el = document.createElement("style");
    el.textContent = css;
    mountStyleNode(el);
  }

  // src/core/video-probe.js
  var VideoProbeManager = class {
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
        subtree: true
      });
      this.observers.push(observer);
    }
    findBestVideo() {
      const seen = /* @__PURE__ */ new Set();
      const allVideos = [];
      const addNode = (el) => {
        if (el && !seen.has(el)) {
          seen.add(el);
          allVideos.push(el);
        }
      };
      try {
        document.querySelectorAll("video").forEach(addNode);
      } catch (e) {
      }
      try {
        if (ShadowDomRegistry && ShadowDomRegistry.roots) {
          for (const root of ShadowDomRegistry.roots) {
            try {
              root.querySelectorAll && root.querySelectorAll("video, bwp-video canvas").forEach(addNode);
            } catch (e) {
            }
          }
        }
      } catch (e) {
      }
      try {
        document.querySelectorAll("bwp-video canvas, .bpx-player-video-wrap canvas").forEach(addNode);
      } catch (e) {
      }
      if (!allVideos.length) return null;
      let best = null;
      let highestScore = -1;
      for (const v of allVideos) {
        const rect = v.getBoundingClientRect();
        if (rect.width < 220 || rect.height < 140) continue;
        const isCanvas = String(v.tagName || "").toLowerCase() === "canvas";
        if (isCanvas && (!v.width || !v.height)) continue;
        let score = rect.width * rect.height;
        if (isCanvas) {
          score += 15e6;
        } else if (!v.paused && !v.ended && v.currentTime > 0) {
          score += 2e7;
        } else if (v.readyState >= 2 && v.videoWidth > 0) {
          score += 5e6;
        }
        if (rect.top >= -50 && rect.bottom <= window.innerHeight + 50) {
          score += 1e6;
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
          this.currentVideo.style.removeProperty("filter");
          this.currentVideo.style.removeProperty("transition");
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
      const vfx = window.__svi && window.__svi.engines ? window.__svi.engines.videoFx : null;
      const keepSameFrame = !!(state.videoSameFrameSync !== false && state.autoDetect && !runtime.userRejectedScene);
      if (vfx && vfx.available && state.videoFxMode !== "off") {
        if (runtime.invertActive || keepSameFrame) {
          vfx.sync(this.currentVideo, true);
          if (vfx.handles(this.currentVideo)) {
            this.currentVideo.style.removeProperty("filter");
            return;
          }
        } else if (vfx.handles(this.currentVideo)) {
          vfx.sync(this.currentVideo, false);
          return;
        }
      } else if (vfx && vfx.state) {
        vfx.teardown();
      }
      const filterString = [getActiveFilter(), buildVideoTuneFilter(state.videoTune)].filter(Boolean).join(" ");
      const transitionVal = state.transitionMs && state.transitionMs > 0 ? `filter ${state.transitionMs}ms cubic-bezier(0.4, 0, 0.2, 1)` : "none";
      this.currentVideo.style.setProperty("transition", transitionVal, "important");
      if (runtime.invertActive) {
        try {
          if (regionRenderTryMount(this.currentVideo, getMediaSrc(this.currentVideo))) {
            this.currentVideo.style.removeProperty("filter");
            return;
          }
        } catch (e) {
        }
        regionRenderUnmount(this.currentVideo, "fallback");
        this.currentVideo.style.setProperty("filter", filterString, "important");
      } else {
        regionRenderUnmount(this.currentVideo, "keep");
        this.currentVideo.style.removeProperty("filter");
      }
    }
  };

  // src/core/luminance-detector.js
  var LuminanceDetector = class {
    constructor() {
      this.canvas = document.createElement("canvas");
      this.canvas.width = 16;
      this.canvas.height = 16;
      this.ctx = this.canvas.getContext("2d", { willReadFrequently: true });
      this.isCorsRestricted = false;
      this._corsMap = /* @__PURE__ */ new WeakMap();
      this.lastDurationMs = 0;
    }
    _videoSrcKey(video) {
      try {
        return String(video.currentSrc || video.src || "stream");
      } catch (e) {
        return "stream";
      }
    }
    isVideoCorsRestricted(video) {
      if (!video) return false;
      try {
        const blockedSrc = this._corsMap.get(video);
        return blockedSrc !== void 0 && blockedSrc === this._videoSrcKey(video);
      } catch (e) {
        return false;
      }
    }
    detect(video) {
      if (!video) return null;
      const isCanvas = String(video.tagName || "").toLowerCase() === "canvas";
      if (isCanvas) {
        if (!video.width || !video.height) return null;
      } else {
        if (video.ended || video.readyState < 2) return null;
        if (typeof video.videoWidth === "number" && video.videoWidth === 0) return null;
      }
      const corsBlocked = this.isVideoCorsRestricted(video);
      this.isCorsRestricted = corsBlocked;
      if (corsBlocked) {
        return null;
      }
      const t0 = performance.now();
      try {
        this.ctx.drawImage(video, 0, 0, 16, 16);
        const imgData = this.ctx.getImageData(0, 0, 16, 16);
        const data = imgData.data;
        const totalPixels = 256;
        let whitePixelCount = 0;
        let nonWhiteCount = 0;
        let totalSaturation = 0;
        let thresholdRatio = (state.whiteThreshold || 60) / 100;
        let lumCutoff = state.lumThreshold || 210;
        try {
          const prof = getSiteProfile();
          if (typeof prof.whiteThreshold === "number") thresholdRatio = prof.whiteThreshold / 100;
          if (typeof prof.lumThreshold === "number") lumCutoff = prof.lumThreshold;
        } catch (e) {
        }
        const maxNonWhiteAllowed = Math.floor(totalPixels * (1 - thresholdRatio));
        for (let i = 0; i < data.length; i += 4) {
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          const lum = r * 77 + g * 150 + b * 29 >> 8;
          if (lum >= lumCutoff) {
            whitePixelCount++;
          } else {
            nonWhiteCount++;
            if (nonWhiteCount > maxNonWhiteAllowed) {
              this.lastDurationMs = performance.now() - t0;
              return {
                scene: "normal",
                whiteRatio: whitePixelCount / totalPixels,
                durationMs: this.lastDurationMs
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
          scene: isWhiteSlide ? "white_slide" : "normal",
          whiteRatio,
          avgSaturation,
          durationMs: this.lastDurationMs
        };
      } catch (err) {
        if (err.name === "SecurityError" || err.message && err.message.includes("tainted")) {
          try {
            this._corsMap.set(video, this._videoSrcKey(video));
          } catch (e2) {
          }
          this.isCorsRestricted = true;
          console.info("[SmartInvert] Video is cross-origin restricted. Falling back to manual mode.");
        }
        return null;
      }
    }
  };

  // src/core/timeline-learner.js
  var TimelineLearner = class {
    constructor() {
      this.data = {};
      this.recording = null;
      this.takeoverPauseUntil = 0;
      this.MAX_VIDEOS = 50;
      this.MAX_SEGS = 40;
      this.MERGE_GAP_MS = 2e3;
    }
    reload() {
      this.data = Store.get("timeline", {});
      if (!this.data || typeof this.data !== "object" || Array.isArray(this.data)) this.data = {};
      return this.data;
    }
    // 指纹: duration + '|' + srcCode (src 前 8 位散列; blob/MediaStream 源无稳定 src → 退化为时长指纹)
    fingerprint(video) {
      let dur;
      try {
        const d = Number(video && video.duration);
        dur = isFinite(d) && d > 0 ? String(Math.round(d * 10) / 10) : "inf";
      } catch (e) {
        dur = "inf";
      }
      return dur + "|" + this.srcCode(video);
    }
    srcCode(video) {
      try {
        if (!video) return "";
        let src = "";
        if (typeof video.src === "string") src = video.src;
        const isStream = !!video.srcObject || typeof src === "string" && src.indexOf("blob:") === 0;
        if (isStream || !src) {
          const vkey = video.dataset && video.dataset.sviVkey ? String(video.dataset.sviVkey) : "";
          return hash32(vkey).slice(0, 8);
        }
        return hash32(src).slice(0, 8);
      } catch (e) {
        return "";
      }
    }
    storageKey(video) {
      return profileKey() + "|" + this.fingerprint(video);
    }
    recordStart(video) {
      if (!video || this.recording) return;
      try {
        this.recording = {
          key: this.storageKey(video),
          fp: this.fingerprint(video),
          t0: Number(video.currentTime) || 0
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
        if (t1 - rec.t0 < 0.2) return;
        const entry = this.data[rec.key] || { dur: rec.fp.split("|")[0], segs: [], updatedAt: 0 };
        entry.segs.push([rec.t0, t1]);
        entry.segs = mergeSegments(entry.segs, this.MERGE_GAP_MS);
        if (entry.segs.length > this.MAX_SEGS) {
          entry.segs = entry.segs.slice(entry.segs.length - this.MAX_SEGS);
        }
        entry.updatedAt = Date.now();
        this.data[rec.key] = entry;
        this.trim();
        Store.set("timeline", this.data);
      } catch (e) {
      }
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
        const durNow = this.fingerprint(video).split("|")[0];
        if (durNow !== "inf" && entry.dur !== "inf" && Math.abs(Number(durNow) - Number(entry.dur)) > 1.5) return null;
        return entry.segs;
      } catch (e) {
        return null;
      }
    }
    // 每帧/每 tick 调用: 依据 timelineMode 预布防或接管
    // 返回 'arm' | 'disarm' | null (null = 无意见, 保持现状)
    evaluate(video, invertActive, userOverrode) {
      if (!video || state.timelineMode === "off") return null;
      const segs = this.segmentsFor(video);
      if (!segs) return invertActive && this.armedBy === "timeline" ? "disarm" : null;
      const inside = !!lookupSegment(segs, Number(video.currentTime) || 0);
      if (state.timelineMode === "takeover") {
        if (Date.now() < this.takeoverPauseUntil) return null;
        if (inside && !invertActive) return "arm";
        if (!inside && invertActive && this.armedBy === "timeline") return "disarm";
        return null;
      }
      if (inside && !invertActive && !userOverrode) return "arm";
      if (!inside && invertActive && this.armedBy === "timeline") return "disarm";
      return null;
    }
    noteManualToggle() {
      this.takeoverPauseUntil = Date.now() + 1e4;
    }
    // armedBy 由 HIL 状态机在布防来源变化时回写 ('timeline' | 'auto' | 'manual' | null)
    get armedBy() {
      return this._armedBy || null;
    }
    set armedBy(v) {
      this._armedBy = v;
    }
  };
  var timelineLearner = new TimelineLearner();

  // src/core/hil-state-machine.js
  var HILStateMachine = class {
    constructor(probe, detector, ui, videoFx) {
      this.probe = probe;
      this.detector = detector;
      this.ui = ui;
      this.videoFx = videoFx || null;
      this.timer = null;
      this.timeline = timelineLearner;
      this.domCount = 0;
      this.lastDominantAt = 0;
      this.mediaDominant = false;
      this.lastWhiteAt = 0;
      this.lastSwitchAt = 0;
      this._boundSeekVideo = null;
      this._seekTimer = null;
      this._frameLoopRunning = false;
      this.startLoop();
      this.startFrameLoop();
    }
    // 0.7.0 seek 瞬时压暗保护: 拖动进度条跨场景跳转时临时压暗，seeked 或 600ms 超时即撤，防止刺眼白闪
    bindSeekGuard(video) {
      if (!video || this._boundSeekVideo === video || typeof video.addEventListener !== "function") return;
      this._boundSeekVideo = video;
      const clearSeek = () => {
        if (this._seekTimer) {
          clearTimeout(this._seekTimer);
          this._seekTimer = null;
        }
        try {
          video.removeAttribute("data-svi-seeking");
        } catch (e) {
        }
      };
      const onSeeking = () => {
        if (state.videoSeekMask === false || !state.autoDetect) return;
        const prof = getSiteProfile();
        if (prof.enabled === false || prof.videoInvert === false || prof.disableVideoAuto) return;
        try {
          video.setAttribute("data-svi-seeking", "1");
        } catch (e) {
        }
        if (this._seekTimer) clearTimeout(this._seekTimer);
        this._seekTimer = setTimeout(clearSeek, 600);
      };
      const onSeeked = () => {
        try {
          if (state.autoDetect && this.detector) {
            const r = this.detector.detect(video);
            if (r) {
              this._seq = [r.whiteRatio];
              this.applySceneResult(r, true, true);
            }
          }
        } catch (e) {
        }
        clearSeek();
      };
      try {
        video.addEventListener("seeking", onSeeking);
        video.addEventListener("seeked", onSeeked);
        video.addEventListener("emptied", clearSeek);
      } catch (e) {
      }
    }
    // —— 统一反色状态迁移 (所有生效路径经此收口; 时间线在生效期间记录片段) ——
    setInvertState(video, active, source) {
      if (runtime.invertActive === active) {
        if (active && this.timeline && source !== "timeline-stop") {
          if (!this.timeline.recording) this.timeline.recordStart(video);
        }
        return;
      }
      if (source === "auto") {
        const cooldown = Math.max(0, Math.min(1e3, Number(state.videoSwitchCooldownMs) || 0));
        if (cooldown > 0 && this.lastSwitchAt && Date.now() - this.lastSwitchAt < cooldown) {
          return;
        }
      }
      runtime.invertActive = active;
      this.lastSwitchAt = Date.now();
      try {
        if (active) regionRenderOnSceneChange(video);
      } catch (e) {
      }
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
          return typeof HTMLVideoElement !== "undefined" && "requestVideoFrameCallback" in HTMLVideoElement.prototype;
        } catch (e) {
          return false;
        }
      })();
      if (!hasRvfc) return;
      this._frameLoopRunning = true;
      const loop = () => {
        let video = null;
        try {
          video = this.probe && this.probe.currentVideo;
        } catch (e) {
        }
        if (!video) {
          this._rvfcTimer = setTimeout(loop, 500);
          return;
        }
        try {
          video.requestVideoFrameCallback(() => {
            try {
              this.onFrame(video);
            } catch (e) {
            }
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
      if (state.frameSequence === false) return r;
      const win = Math.max(2, Math.min(8, Number(state.frameWindow) || 3));
      this._seq = this._seq || [];
      this._seq.push(r.whiteRatio);
      while (this._seq.length > win) this._seq.shift();
      let threshold = (state.whiteThreshold || 60) / 100;
      try {
        const prof = getSiteProfile();
        if (typeof prof.whiteThreshold === "number") threshold = prof.whiteThreshold / 100;
      } catch (e) {
      }
      const d = frameSequenceDecision(this._seq, {
        threshold,
        sceneDelta: state.sceneDelta,
        flashRatio: state.flashWindowRatio
      });
      if (!d.ready) return Object.assign({}, r, { seq: d });
      if (state.flashWhiteSkip !== false && d.whiteFlash && r.scene === "white_slide") {
        StatsManager.count("flashWhiteSkips");
        return Object.assign({}, r, { scene: "normal", seq: d, seqNote: "white-flash" });
      }
      if (d.earlySwitch && r.scene === "normal") {
        StatsManager.count("earlySwitches");
        return Object.assign({}, r, { scene: "white_slide", seq: d, seqNote: "early" });
      }
      return Object.assign({}, r, { seq: d });
    }
    onFrame(video) {
      if (!video || document.hidden) return;
      if (runtime.siteActive === false) return;
      this._lastFrameAt = Date.now();
      this.bindSeekGuard(video);
      this.updateMediaDominance(video);
      const profile = getSiteProfile();
      if (profile.enabled === false || profile.videoInvert === false) return;
      this.applyTimeline(video, runtime.userRejectedScene);
      if (!state.autoDetect || profile.disableVideoAuto || (this.detector && this.detector.isVideoCorsRestricted ? this.detector.isVideoCorsRestricted(video) : this.detector && this.detector.isCorsRestricted)) return;
      if (!this.detector) return;
      if (this.detector && !this.detector.isCorsRestricted) {
        if (state.videoFxMode !== "off" && state.videoSameFrameSync !== false && !runtime.userRejectedScene) {
          this.probe && this.probe.applyFilterToCurrent();
        }
      }
      const result = this.detectSequenced(video);
      if (!result) return;
      this.applySceneResult(result, true);
    }
    tick() {
      if (!this.probe) return;
      if (runtime.siteActive === false) return;
      const profile = getSiteProfile();
      if (profile.enabled === false || profile.videoInvert === false) return;
      if (document.hidden) return;
      const video = this.probe.updateActiveVideo();
      if (!video) return;
      this.bindSeekGuard(video);
      this.updateMediaDominance(video);
      this.applyTimeline(video, runtime.userRejectedScene);
      try {
        const pf = window.__svi && window.__svi.engines ? window.__svi.engines.prefetch : null;
        if (pf) pf.startFor(video);
      } catch (e) {
      }
      if (!state.autoDetect || profile.disableVideoAuto || (this.detector && this.detector.isVideoCorsRestricted ? this.detector.isVideoCorsRestricted(video) : this.detector && this.detector.isCorsRestricted)) {
        this.ui && this.ui.updateStatusBadge();
        return;
      }
      if (!this.detector) return;
      const result = this.detectSequenced(video);
      if (!result) {
        this.ui && this.ui.updateStatusBadge();
        return;
      }
      if (this._frameLoopRunning && !video.paused && Date.now() - (this._lastFrameAt || 0) < 2e3) {
        this.maybeReviveFrameLoop();
        this.ui && this.ui.updateStatusBadge();
        return;
      }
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
      if (now - (this._lastFrameAt || 0) < 3e3) return;
      if (now - (this._lastReviveAt || 0) < 1e4) return;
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
      if (newScene === "white_slide") {
        runtime.normalSceneCount = 0;
        this.lastWhiteAt = Date.now();
        if (runtime.userRejectedScene === "white_slide") {
          this.ui && this.ui.updateStatusBadge();
          return;
        }
        if (!runtime.invertActive) {
          this.setInvertState(this.probe && this.probe.currentVideo, true, immediate ? "seek" : "auto");
          StatsManager.count("videoAutoActivations");
          StatsManager.record("video-auto", "white_slide 激活");
        }
      } else {
        if (!timeBased) runtime.normalSceneCount++;
        if (runtime.userRejectedScene === "normal") {
          this.ui && this.ui.updateStatusBadge();
          return;
        }
        if (runtime.invertActive) {
          if (immediate) {
            this.setInvertState(this.probe && this.probe.currentVideo, false, "seek");
            StatsManager.record("video-auto", "seek 恢复 normal 画面");
          } else if (timeBased) {
            const hysteresisMs = state.exitHysteresisMs || 1500;
            if (Date.now() - this.lastWhiteAt >= hysteresisMs) {
              this.setInvertState(this.probe && this.probe.currentVideo, false, "auto");
              StatsManager.record("video-auto", "恢复 normal 画面");
            }
          } else {
            const hysteresisMs = state.exitHysteresisMs || 1500;
            const exitTicks = Math.max(2, Math.round(hysteresisMs / (state.sampleIntervalMs || 250)));
            if (runtime.normalSceneCount >= exitTicks) {
              this.setInvertState(this.probe && this.probe.currentVideo, false, "auto");
              StatsManager.record("video-auto", "恢复 normal 画面");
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
        if (action === "arm") {
          this.timeline.armedBy = "timeline";
          this.setInvertState(video, true, "timeline");
        } else if (action === "disarm") {
          this.timeline.armedBy = null;
          this.setInvertState(video, false, "timeline-stop");
        }
      } catch (e) {
      }
    }
    // 媒体主导判定: 播放中的视频占视口 ≥55% 连续 3 次采样 → 挂起背景扫描, 恢复需持续 10s
    updateMediaDominance(video) {
      try {
        const dominant = !!video && !video.paused && !video.ended && mediaDominantViewport(video) >= 0.55;
        if (dominant) {
          this.domCount++;
          this.lastDominantAt = Date.now();
        } else {
          this.domCount = 0;
        }
        if (this.domCount >= 3) this.mediaDominant = true;
        if (this.mediaDominant && Date.now() - this.lastDominantAt >= 1e4) {
          this.mediaDominant = false;
        }
      } catch (e) {
      }
    }
    onUserToggleInvert() {
      const profile = getSiteProfile();
      if (profile.videoInvert === false) {
        showToast("本站已禁用视频反色");
        return;
      }
      const video = this.probe && this.probe.currentVideo;
      const next = !runtime.invertActive;
      if (next) {
        this.timeline && (this.timeline.armedBy = "manual");
      } else {
        this.timeline && (this.timeline.armedBy = null);
      }
      this.timeline && this.timeline.noteManualToggle();
      runtime.userRejectedScene = runtime.currentDetectedScene;
      this.setInvertState(video, next, "manual");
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
      state.presetId = "custom";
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
      try {
        applyPageDarkForSite(getSiteProfile().bgReplace === true);
      } catch (e) {
      }
    }
  };

  // src/core/image-invert-engine.js
  var ImageInvertEngine = class {
    constructor() {
      this.observer = null;
      this.cache = /* @__PURE__ */ new Map();
      this.decisionBySrc = /* @__PURE__ */ new Map();
      this.failures = /* @__PURE__ */ new Map();
      this.inflightSrcs = /* @__PURE__ */ new Map();
      this.maxCacheSize = 1e3;
      this.maxDecisionSize = 2e3;
      this.srcCount = /* @__PURE__ */ new Map();
      this.pendingEls = /* @__PURE__ */ new Map();
      this.pendingMutNodes = /* @__PURE__ */ new Set();
      this.mutTimer = null;
      this.MEDIA_SELECTOR = 'img, svg, image, input[type="image" i]';
      this._eagerTimers = [];
      this.sessionHidden = /* @__PURE__ */ new Set();
      this.hoverTarget = null;
      this.regionArmed = false;
      this.init();
      this.bindManualToggle();
      window.__svi_image_engine = this;
    }
    get fx() {
      return window.__svi && window.__svi.engines ? window.__svi.engines.imageFx : null;
    }
    getCleanCanvas(size = 8) {
      const canvas = document.createElement("canvas");
      canvas.width = size;
      canvas.height = size;
      return canvas;
    }
    init() {
      if (typeof IntersectionObserver === "undefined") return;
      this.observer = new IntersectionObserver((entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            const target = entry.target;
            this.observer.unobserve(target);
            const tag = target.tagName ? String(target.tagName).toLowerCase() : "";
            if (tag === "img" || tag === "image" || tag === "input") {
              this.processImage(target);
            } else if (tag === "svg") {
              this.processSvg(target);
            }
          }
        });
      }, { rootMargin: "300px" });
      this.scanAll();
      this.runEagerPass();
      this._eagerTimers.push(setTimeout(() => this.runEagerPass(), 2500));
      this._eagerTimers.push(setTimeout(() => this.runEagerPass(), 6e3));
      this._eagerTimers.push(setTimeout(() => this.runEagerPass(), 12e3));
      const mo = new MutationObserver((mutations) => {
        for (const m of mutations) {
          if (m.type === "childList") {
            for (const node of m.addedNodes) {
              if (node.nodeType === 1) {
                this.pendingMutNodes.add(node);
              }
            }
          } else if (m.type === "attributes") {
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
        attributeFilter: ["src", "srcset", "data-src", "data-original", "href"]
      });
    }
    // v3.1 R1: eager 初始处理 —— 遍历已加载完成 (complete 且有自然尺寸) 的媒体,
    // 预算 state.eagerScanBudget (默认 80) 内立即进入统一决策管线;
    // 首屏 README 无需滚动即反色 (F2 修复)。已决元素早退, 重复执行近零成本。
    runEagerPass() {
      if (runtime.siteActive === false) return;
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
          if (el.getAttribute && el.getAttribute("data-svi-checked-src") === src) return;
        } catch (e) {
          return;
        }
        let loaded = true;
        const tag = el.tagName ? String(el.tagName).toLowerCase() : "";
        if (tag === "img") {
          loaded = !!el.complete && el.naturalWidth > 0;
        } else if (typeof el.complete === "boolean") {
          loaded = el.complete;
        }
        if (!loaded && state.localFirstDecide === false) return;
        used++;
        self.processImage(el);
      };
      try {
        root.querySelectorAll('img, image, input[type="image" i]').forEach(visit);
      } catch (e) {
      }
      if (used < budget) {
        ShadowDomRegistry.forEachRoot((sr) => {
          if (used >= budget) return;
          try {
            sr.querySelectorAll('img, image, input[type="image" i]').forEach(visit);
          } catch (e) {
          }
        });
      }
    }
    flushMutations() {
      if (runtime.siteActive === false) {
        this.pendingMutNodes.clear();
        return;
      }
      if (document.hidden) {
        this.mutTimer = setTimeout(() => this.flushMutations(), 1e3);
        return;
      }
      const nodes = Array.from(this.pendingMutNodes);
      this.pendingMutNodes.clear();
      let fastApplied = 0;
      const self = this;
      const handle = (el) => {
        const src = getMediaSrc(el);
        if (!src) {
          self.observe(el);
          return;
        }
        try {
          if (el.getAttribute && el.getAttribute("data-svi-checked-src") === src) return;
        } catch (e) {
        }
        const known = self.decisionBySrc.get(src);
        if (known && fastApplied < 200 && !isProvisionalDecision(known)) {
          fastApplied++;
          self.applyDecision(el, src, known);
          return;
        }
        self.observe(el);
      };
      for (const node of nodes) {
        const tag = node.tagName ? String(node.tagName).toLowerCase() : "";
        if (tag === "img" || tag === "svg" || tag === "image" || tag === "input") {
          handle(node);
          this.collectShadowMediaUnder(node, handle);
        } else if (node.querySelectorAll) {
          try {
            node.querySelectorAll(this.MEDIA_SELECTOR).forEach(handle);
            this.collectShadowMediaUnder(node, handle);
          } catch (e) {
          }
        }
      }
      this.refreshSrcCounts();
    }
    // v3.1 R6: 追加节点的宿主若携带已注册 Shadow Root (含闭合根), 其内部媒体一并纳入处理
    collectShadowMediaUnder(node, cb) {
      ShadowDomRegistry.forEachRoot((sr) => {
        try {
          const host = sr.host;
          if (host && (host === node || node.contains && node.contains(host))) {
            sr.querySelectorAll(this.MEDIA_SELECTOR).forEach(cb);
          }
        } catch (e) {
        }
      });
    }
    // 同 src 重复计数: 每次全量重算 (不可累加, 否则动态页面多次刷新后计数虚高,
    // 会把正常小图误判为"重复贴图"而跳过反色); 上限 500 条防止超大页面无界增长
    refreshSrcCounts() {
      const root = document.body || document.documentElement;
      if (!root || !root.querySelectorAll) return;
      const next = /* @__PURE__ */ new Map();
      try {
        root.querySelectorAll('img, image, input[type="image" i]').forEach((img) => {
          const s = getMediaSrc(img);
          if (s) next.set(s, (next.get(s) || 0) + 1);
        });
      } catch (e) {
      }
      if (next.size > 500) {
        const trimmed = /* @__PURE__ */ new Map();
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
      } catch (e) {
      }
      ShadowDomRegistry.forEachRoot((sr) => {
        try {
          sr.querySelectorAll(this.MEDIA_SELECTOR).forEach((el) => this.observe(el));
        } catch (e) {
        }
      });
    }
    clearCacheAndRescan() {
      this.cache.clear();
      this.decisionBySrc.clear();
      this.failures.clear();
      if (this.pendingEls) this.pendingEls.clear();
      const bg = window.__svi && window.__svi.engines ? window.__svi.engines.bgImage : null;
      if (bg && bg.cache) bg.cache.clear();
      regionCacheClear();
      try {
        RegionRenderEngine.epoch++;
        RegionRenderEngine.rootCache = typeof WeakMap === "function" ? /* @__PURE__ */ new WeakMap() : null;
        RegionRenderEngine.unmountAll("cache-reset");
      } catch (e) {
      }
      const root = document.body || document.documentElement;
      if (!root) return;
      try {
        root.querySelectorAll(this.MEDIA_SELECTOR).forEach((el) => {
          el.removeAttribute("data-svi-checked-src");
          el.removeAttribute("data-svi-checked");
          this.observe(el);
        });
      } catch (e) {
      }
      this.scanAll();
      this.runEagerPass();
    }
    observe(el) {
      if (!this.observer || !el) return;
      const tag = el.tagName ? String(el.tagName).toLowerCase() : "";
      if (tag === "img" || tag === "image" || tag === "input") {
        const src = getMediaSrc(el);
        if (src && el.getAttribute("data-svi-checked-src") === src) return;
      }
      this.observer.observe(el);
    }
    // v3.1 R6: Alt+点击目标解析 —— composedPath 优先 (穿透 Shadow DOM, 含开/闭合根:
    // 文档级监听的 composedPath 对开/闭合根一律重定向到 host, 内部节点不可见,
    // 故统一经 ShadowDomRegistry 注册表按 host 解析根内媒体), 兜底回退 closest
    resolveMediaFromEvent(e) {
      let target = null;
      let path = null;
      try {
        path = typeof e.composedPath === "function" ? e.composedPath() : null;
      } catch (err) {
        path = null;
      }
      if (path && path.length) {
        for (const n of path) {
          if (!n || n.nodeType !== 1) continue;
          const tag = n.tagName ? String(n.tagName).toLowerCase() : "";
          const isMedia = tag === "img" || tag === "svg" || tag === "canvas" || tag === "video" || tag === "image" || tag === "input" && String(n.getAttribute("type") || "").toLowerCase() === "image" || n.hasAttribute && n.hasAttribute("data-svi-bginv");
          if (isMedia) {
            target = n;
            break;
          }
        }
      }
      if (!target && path && path.length) {
        for (const n of path) {
          if (!n || n.nodeType !== 1) continue;
          ShadowDomRegistry.forEachRoot((sr) => {
            if (target || !sr || sr.host !== n) return;
            try {
              const media = sr.querySelectorAll('img, svg, canvas, video, image, input[type="image" i], [data-svi-bginv]');
              for (const m of media) {
                target = m;
                break;
              }
            } catch (err) {
            }
          });
          if (target) break;
        }
      }
      if (!target) {
        try {
          target = e.target && e.target.closest ? e.target.closest(this.MEDIA_SELECTOR) : null;
        } catch (err) {
          target = null;
        }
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
        if (target.getAttribute("data-svi-fx")) {
          const off = target.getAttribute("data-svi-fx-off") === "true";
          if (off) {
            target.removeAttribute("data-svi-fx-off");
            showToast("已恢复特效 (Alt+点击)");
          } else {
            target.setAttribute("data-svi-fx-off", "true");
            showToast("已还原原图 (Alt+点击)");
          }
          this.markManual(target, src, off ? "invert" : "restore", off ? "invert" : "keep");
          return true;
        }
        const tag = target.tagName ? String(target.tagName).toLowerCase() : "";
        const isMediaTag = tag === "img" || tag === "svg" || tag === "canvas" || tag === "video" || tag === "image" || tag === "input" && String(target.getAttribute("type") || "").toLowerCase() === "image";
        const isBginv = target.getAttribute("data-svi-bginv") === "true";
        const isCurrentlyInverted = isBginv || target.getAttribute("data-svi-inverted") === "true";
        const want = !isCurrentlyInverted;
        if (!isMediaTag) {
          if (want) target.setAttribute("data-svi-bginv", "true");
          else target.removeAttribute("data-svi-bginv");
          target.removeAttribute("data-svi-inverted");
        } else {
          applyInvertState(target, want, "manual");
        }
        showToast(want ? "已手动反色 (Alt+点击)" : "已恢复原色 (Alt+点击)");
        this.markManual(target, src, want ? "invert" : "restore", want ? "invert" : "keep");
        try {
          updateImageFilterCss();
        } catch (e) {
        }
        if (src) this.propagateManualToSiblings(target, src, want);
        return true;
      } catch (e) {
      }
      return false;
    }
    // v4.6: 手动结论四元组落位 (元素标记 + host|src 记忆 + force 决策快照 + 学习累积)
    markManual(el, src, overrideValue, verdict) {
      try {
        el.setAttribute("data-svi-manual", overrideValue);
      } catch (e) {
      }
      if (src) {
        addManualOverride(state.manualOverrides, manualOverrideKey(profileKey(), src), overrideValue, 400);
        savePrefs();
        this.recordDecision(src, verdict, "manual", true);
      }
      try {
        ruleLearner.record(profileKey(), el, overrideValue === "invert" ? "invert" : "protect");
      } catch (err) {
      }
      recordProcessed(el, "invert", "manual", src);
      try {
        let stem = "";
        try {
          stem = selectorStem(el);
        } catch (e2) {
          stem = "";
        }
        if (overrideValue === "restore") {
          const r = corrections.bump(profileKey(), "falseInvert", src, stem);
          if (r && r.srcHits === 2) {
            showToast("这张图已按你的历史修正保持原色（24h 内已还原 2 次）");
          } else if (r && r.stemHits === 3) {
            showToast("这类元素你已还原 3 次 · 可在「本页已处理」里一键固化");
          }
        } else if (overrideValue === "invert") {
          corrections.bump(profileKey(), "falseKeep", src, stem);
        }
      } catch (err) {
      }
      try {
        const rs = el.getAttribute && el.getAttribute("data-svi-rule-stem");
        if (rs && state.learnDemote !== false) {
          ruleLearner.demote(profileKey(), rs);
          el.removeAttribute("data-svi-rule-stem");
          showToast("已按你的修正下调该规则（" + rs + "）");
        }
      } catch (err) {
      }
      try {
        const sig = shapeSignature(el);
        if (sig) shapeStore.bump(sig, overrideValue === "invert" ? "invert" : "keep", profileKey());
      } catch (err) {
      }
      if (overrideValue === "restore") maybeAutoCalibrate();
    }
    // v4.6: 同 src 兄弟元素同帧继承手动结论 (有界 24 个; fx 兄弟只切 fx-off, 不写滤镜标记)
    propagateManualToSiblings(origin, src, want) {
      let n = 0;
      const visit = (el) => {
        if (n >= 24 || !el || el === origin) return;
        try {
          if (getMediaSrc(el) !== src) return;
        } catch (e) {
          return;
        }
        try {
          if (el.getAttribute("data-svi-fx")) {
            if (want) el.removeAttribute("data-svi-fx-off");
            else el.setAttribute("data-svi-fx-off", "true");
            el.setAttribute("data-svi-manual", want ? "invert" : "restore");
          } else {
            applyInvertState(el, want, "manual");
            el.setAttribute("data-svi-manual", want ? "invert" : "restore");
          }
          n++;
        } catch (e) {
        }
      };
      try {
        const root = document.body || document.documentElement;
        if (root && root.querySelectorAll) root.querySelectorAll('img, image, input[type="image" i], canvas, video').forEach(visit);
      } catch (e) {
      }
      ShadowDomRegistry.forEachRoot((sr) => {
        try {
          sr.querySelectorAll('img, image, input[type="image" i], canvas, video').forEach(visit);
        } catch (e) {
        }
      });
      if (n > 0) {
        try {
          StatsManager.count("manualSiblingSyncs");
        } catch (e) {
        }
      }
    }
    bindManualToggle() {
      document.addEventListener("click", (e) => {
        if (e.altKey && runtime.siteActive !== false) {
          const target = this.resolveMediaFromEvent(e);
          if (target) {
            e.preventDefault();
            e.stopPropagation();
            if (e.shiftKey && actionEnabled("hide")) {
              this.toggleHide(target);
              return;
            }
            this.toggleMediaOverride(target);
          }
        }
      }, true);
      document.addEventListener("mouseover", (e) => {
        try {
          this.hoverTarget = e.target && e.target.nodeType === 1 ? e.target : null;
        } catch (err) {
          this.hoverTarget = null;
        }
      }, true);
      document.addEventListener("mouseover", (e) => {
        if (!e.shiftKey || !actionEnabled("mask")) return;
        try {
          const el = e.target && e.target.nodeType === 1 ? e.target : null;
          if (!el) return;
          const maskedEl = el.closest ? el.closest("[data-svi-masked]") : null;
          if (maskedEl) {
            ACTIONS.mask.revert(maskedEl);
            maskedEl.setAttribute("data-svi-manual-mask", "clear");
            showToast("已永久解除该遮罩 (Shift+悬停)");
            return;
          }
          const region = el.closest ? el.closest("[data-svi-mask-region]") : null;
          if (region) {
            region.remove();
            showToast("已移除该区域遮罩 (Shift+悬停)");
          }
        } catch (err) {
        }
      }, true);
      this.bindRegionMask();
    }
    // ===== v5.0 阶段 B: 元素动作 (hide / mask / dim) 的触发器 =====
    // 元素屏蔽开关。三态循环 (与 hide 动作的 scope 语义一致):
    //   未隐藏 → 临时隐藏 (session, 仅本会话) → 已隐藏时点击 = 恢复并落"手动不隐藏"表态
    //   已有"手动不隐藏"表态时再次点击 → 永久隐藏 (写学习规则, 同 stem 元素后续自动隐藏)
    toggleHide(target) {
      try {
        if (!target || typeof target.setAttribute !== "function") return false;
        if (target.getAttribute("data-svi-hidden") !== null) {
          target.setAttribute("data-svi-manual-hide", "show");
          ACTIONS.hide.revert(target);
          this.sessionHidden.delete(target);
          showToast("已恢复显示 (Alt+Shift+点击)");
          return true;
        }
        const scope = target.getAttribute("data-svi-manual-hide") === "show" ? "rule" : "session";
        ACTIONS.hide.apply(target, { scope }, "manual");
        target.setAttribute("data-svi-manual-hide", "hide");
        recordProcessed(target, "hide", "manual");
        if (scope === "rule") {
          try {
            ruleLearner.record(profileKey(), target, "hide", true);
          } catch (e) {
          }
          showToast("已永久屏蔽 (规则已记录，同结构元素后续自动屏蔽)");
        } else {
          this.sessionHidden.add(target);
          showToast("已临时屏蔽 · 再点一次恢复 · 第三次点=永久");
        }
        return true;
      } catch (e) {
        return false;
      }
    }
    // 取消本会话全部临时隐藏 (永久规则不在其内, 需在规则列表里删)
    restoreAllHidden() {
      let n = 0;
      for (const el of Array.from(this.sessionHidden)) {
        try {
          if (el && typeof el.getAttribute === "function" && el.getAttribute("data-svi-hidden") === "session") {
            el.setAttribute("data-svi-manual-hide", "show");
            ACTIONS.hide.revert(el);
            n++;
          }
        } catch (e) {
        }
        this.sessionHidden.delete(el);
      }
      showToast(n ? "已恢复 " + n + " 个临时屏蔽元素" : "本页没有临时屏蔽的元素");
      return n;
    }
    // 元素遮罩开关 (Alt+M，目标 = 最近悬停元素)
    toggleMask(target) {
      try {
        if (!target || typeof target.setAttribute !== "function") return false;
        if (target.getAttribute("data-svi-masked") !== null) {
          target.setAttribute("data-svi-manual-mask", "clear");
          ACTIONS.mask.revert(target);
          showToast("已取消遮罩 (Alt+M)");
          return true;
        }
        if (!maskPseudoAvailable(target)) {
          showToast("该元素已占用 ::after 伪元素，跳过遮罩（绝不改动站点 DOM）");
          return false;
        }
        ACTIONS.mask.apply(target, { style: state.maskStyle }, "manual");
        target.setAttribute("data-svi-manual-mask", "mask");
        recordProcessed(target, "mask", "manual");
        showToast("已加遮罩 · 悬停揭开 · Shift+悬停永久解除");
        return true;
      } catch (e) {
        return false;
      }
    }
    // 区域遮罩: 一次性武装拖拽 (刻意不复用 Alt+Shift+拖拽 —— 那个手势已被区域反色占用)
    armRegionMask() {
      if (!actionEnabled("mask")) {
        showToast("遮罩未启用（设置 → 元素动作）");
        return false;
      }
      this.regionArmed = !this.regionArmed;
      showToast(this.regionArmed ? "请在页面上拖拽框选区域（Esc 取消）" : "已取消区域遮罩");
      return this.regionArmed;
    }
    cancelRegionMask() {
      if (!this.regionArmed) return false;
      this.regionArmed = false;
      showToast("已取消区域遮罩");
      return true;
    }
    addRegionMask(rect) {
      try {
        const node = document.createElement("div");
        node.className = "svi-mask-region svi-mask-hoverable";
        node.setAttribute("data-svi-mask-region", "1");
        node.setAttribute("aria-hidden", "true");
        node.style.left = Math.round(rect.left) + "px";
        node.style.top = Math.round(rect.top) + "px";
        node.style.width = Math.round(rect.width) + "px";
        node.style.height = Math.round(rect.height) + "px";
        (document.body || document.documentElement).appendChild(node);
        showToast("已加区域遮罩 · 悬停揭开 · Shift+悬停移除");
        return node;
      } catch (e) {
        return null;
      }
    }
    bindRegionMask() {
      let sel = null;
      let start = null;
      document.addEventListener("mousedown", (e) => {
        if (!this.regionArmed || e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        start = { x: e.clientX, y: e.clientY };
        try {
          sel = document.createElement("div");
          sel.className = "svi-mask-select";
          (document.body || document.documentElement).appendChild(sel);
        } catch (err) {
          sel = null;
        }
      }, true);
      document.addEventListener("mousemove", (e) => {
        if (!this.regionArmed || !start || !sel) return;
        try {
          sel.style.left = Math.min(start.x, e.clientX) + "px";
          sel.style.top = Math.min(start.y, e.clientY) + "px";
          sel.style.width = Math.abs(e.clientX - start.x) + "px";
          sel.style.height = Math.abs(e.clientY - start.y) + "px";
        } catch (err) {
        }
      }, true);
      document.addEventListener("mouseup", (e) => {
        if (!this.regionArmed || !start) return;
        const rect = {
          left: Math.min(start.x, e.clientX),
          top: Math.min(start.y, e.clientY),
          width: Math.abs(e.clientX - start.x),
          height: Math.abs(e.clientY - start.y)
        };
        try {
          if (sel) sel.remove();
        } catch (err) {
        }
        sel = null;
        start = null;
        this.regionArmed = false;
        if (rect.width < 8 || rect.height < 8) {
          showToast("区域过小，已取消");
          return;
        }
        this.addRegionMask(rect);
      }, true);
    }
    processSvg(svg) {
      if (runtime.siteActive === false) return;
      if (svg.hasAttribute("data-svi-checked")) return;
      svg.setAttribute("data-svi-checked", "true");
      const w = svg.clientWidth || svg.width?.baseVal?.value || 0;
      const h = svg.clientHeight || svg.height?.baseVal?.value || 0;
      if (w < 24 || h < 24) return;
      const meta = ((svg.className?.baseVal || "") + " " + (svg.id || "")).toLowerCase();
      if (/(avatar|emoji|spin|loader)/.test(meta)) return;
      const rect = svg.querySelector("rect:first-child");
      if (rect) {
        const fill = (rect.getAttribute("fill") || "").toLowerCase();
        if (fill === "#fff" || fill === "#ffffff" || fill === "white" || fill === "rgb(255,255,255)") {
          applyInvertState(svg, true, "pixel");
          return;
        }
      }
      if (window.getComputedStyle) {
        const styleBg = window.getComputedStyle(svg).backgroundColor;
        if (styleBg === "rgb(255, 255, 255)" || styleBg === "#fff" || styleBg === "#ffffff") {
          applyInvertState(svg, true, "pixel");
        }
      }
    }
    // 最终反色决策落点: 特效引擎接管 (content:url 部分反色) 或 CSS 滤镜属性
    // v4.6: 属性写点全部收口 applyInvertState (手动结论幂等占优, C2/C3)
    finalizeInvert(el, src, wantInvert) {
      try {
        if (el.getAttribute && el.getAttribute("data-svi-fx") && el.getAttribute("data-svi-fx-off") === "true") {
          applyInvertState(el, false, "fx-mutex");
          return;
        }
      } catch (e) {
      }
      const fx = this.fx;
      if (fx && fx.wantsFx(el, src)) {
        applyInvertState(el, false, "fx-mutex");
        if (wantInvert || fx.modeAppliesToAll(el)) {
          fx.enqueue(el, src, wantInvert);
        } else {
          fx.clearFor(el);
        }
        return;
      }
      if (fx) fx.clearFor(el);
      if (wantInvert && regionRenderTryMount(el, src)) return;
      if (!wantInvert) regionRenderUnmount(el, "keep");
      applyInvertState(el, wantInvert, "pixel");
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
      const d = { verdict, reason: reason || "", at: Date.now() };
      if (provisional) d.provisional = true;
      this.decisionBySrc.set(src, d);
      return d;
    }
    // 决策落点: 唯一允许写 data-svi-checked-src 的位置 (决策达成之后), 同时清除失败标记
    applyDecision(el, src, d) {
      try {
        el.setAttribute("data-svi-checked-src", src);
        el.removeAttribute("data-svi-failed");
      } catch (e) {
      }
      this.finalizeInvert(el, src, d.verdict === "invert");
      if (!isProvisionalDecision(d)) {
        try {
          pendingMask.settle(el, d.reason || "decision");
        } catch (e) {
        }
      }
      try {
        siteMediaStore.record(profileKey(), d.verdict === "invert");
      } catch (e) {
      }
      if (d.verdict === "invert") {
        recordProcessed(el, "invert", d.reason, src);
        pushUndo({ el, src, actionId: "invert", reason: d.reason, at: Date.now() });
      }
    }
    // 分析失败登记: 60s TTL 内不重试; 累计 3 次后由 decideImage 落为永久跳过决策
    markFailure(img, src) {
      const prev = this.failures.get(src) || { at: 0, count: 0 };
      prev.count += 1;
      prev.at = Date.now();
      this.failures.set(src, prev);
      try {
        img.setAttribute("data-svi-failed", String(prev.at));
      } catch (e) {
      }
      try {
        pendingMask.settle(img, "failure");
        StatsManager.count("maskSettleFailures");
      } catch (e) {
      }
    }
    // ==========================================
    // ===== v5.4 动图路径 (design §D-3 / §D-4 / §D-5) =====
    //   先廉价闸门, 命中才付全帧谱的代价。ImageDecoder 不可用 → 静默降级 (返回 null,
    //   行为与 v5.3 完全一致), 并记一次 animDecoderUnavailable 供面板说明。
    async analyzeAnimated(img, src) {
      try {
        if (state.animatedDetect === false) return null;
        if (typeof ImageDecoder !== "function") {
          StatsManager.count("animDecoderUnavailable");
          return null;
        }
        this.animDecisions = this.animDecisions || /* @__PURE__ */ new Map();
        const prev = this.animDecisions.get(src);
        const recheckMs = Math.max(5, Math.min(600, Number(state.animRecheckMs) || 30)) * 1e3;
        if (prev && Date.now() - prev.at < recheckMs) {
          return { decision: prev.verdict, reason: prev.reason };
        }
        const probe = animatedProbe(img, { src });
        if (!probe.animated) return null;
        const blob = await gmFetchBlob(src);
        if (!blob) return null;
        const ratios = await this.decodeAnimatedSpectrum(blob);
        if (!ratios || !ratios.length) return null;
        const spec = animatedSpectrum(ratios, {
          threshold: (state.whiteThreshold || 60) / 100,
          allLightRatio: state.animAllLightRatio,
          policy: state.animMixedPolicy
        });
        this.animDecisions.set(src, { verdict: spec.verdict === "invert", reason: spec.reason, at: Date.now() });
        StatsManager.count("animDecoded");
        return { decision: spec.verdict === "invert", reason: spec.reason, spec, probe: probe.reason };
      } catch (e) {
        return null;
      }
    }
    // 解全帧谱。双预算: 帧数上限 (stride 抽帧, 不是只解前 N 帧) + 毫秒上限。
    async decodeAnimatedSpectrum(blob) {
      const cap = Math.max(4, Math.min(200, Number(state.frameSampleCap) || 60));
      const budget = Math.max(10, Math.min(300, Number(state.animDecodeBudgetMs) || 40));
      const t0 = typeof performance !== "undefined" && performance.now ? performance.now() : Date.now();
      const now = () => typeof performance !== "undefined" && performance.now ? performance.now() : Date.now();
      let decoder = null;
      const ratios = [];
      try {
        const type = blob.type || "image/gif";
        const buf = await blob.arrayBuffer();
        decoder = new ImageDecoder({ data: buf, type });
        if (decoder.tracks && decoder.tracks.ready) {
          try {
            await decoder.tracks.ready;
          } catch (e) {
          }
        }
        const track = decoder.tracks && decoder.tracks[0];
        const count = track && track.frameCount || 0;
        if (!count) return null;
        const stride = animatedStride(count, cap);
        const canvas = document.createElement("canvas");
        canvas.width = 16;
        canvas.height = 16;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        const prefs = getEvalPrefs();
        for (let i = 0; i < count; i += stride) {
          if (now() - t0 > budget) break;
          let frame = null;
          try {
            const res = await decoder.decode({ frameIndex: i });
            frame = res && res.image;
            if (!frame) continue;
            ctx.drawImage(frame, 0, 0, 16, 16);
            const data = ctx.getImageData(0, 0, 16, 16).data;
            const st = evaluateImagePixelStats(data, prefs);
            if (st && typeof st.lightRatio === "number") ratios.push(st.lightRatio);
          } catch (e) {
          } finally {
            try {
              if (frame && typeof frame.close === "function") frame.close();
            } catch (e2) {
            }
          }
        }
      } catch (e) {
        return null;
      } finally {
        try {
          if (decoder && typeof decoder.close === "function") decoder.close();
        } catch (e) {
        }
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
      const localOnly = !!(opts && opts.localOnly);
      try {
        if (img.getAttribute && img.getAttribute("data-svi-checked-src") === src) return;
      } catch (e) {
      }
      const srcCtx = {
        src,
        elementRules: profile.elementRules,
        protect: profile.protect,
        forceInvert: profile.forceInvert
      };
      const cov = resolveStage(img, srcCtx, "override");
      if (cov) {
        this.applyDecision(img, src, this.recordDecision(src, cov.verdict, cov.reason, true));
        return;
      }
      let maskCtx = null;
      if (!this.decisionBySrc.has(src) && state.maskAware !== false) {
        maskCtx = maskedDarkContext(img);
      }
      const maskedVeto = () => {
        if (!(maskCtx && maskCtx.masked)) return false;
        StatsManager.count("maskedDarkKeeps");
        this.applyDecision(img, src, this.recordDecision(src, "keep", "masked-dark"));
        return true;
      };
      const known = this.decisionBySrc.get(src);
      if (known) {
        if (isProvisionalDecision(known)) {
          this.decisionBySrc.delete(src);
        } else {
          this.applyDecision(img, src, known);
          return;
        }
      }
      const crule = resolveStage(img, srcCtx, "rule");
      if (crule) {
        if (crule.actionId && crule.actionId !== "invert") {
          applyResolvedAction(img, crule);
          this.applyDecision(img, src, this.recordDecision(src, "skip", crule.actionId + "-rule"));
          return;
        }
        if (crule.verdict === "invert" && maskedVeto()) return;
        if (crule.reason === "seed-force") {
          if (this.cache.size >= this.maxCacheSize) {
            this.cache.delete(this.cache.keys().next().value);
          }
          this.cache.set(src, true);
        }
        this.applyDecision(img, src, this.recordDecision(src, crule.verdict, crule.reason));
        return;
      }
      const info = buildClassifyInfo(img, this.srcCount);
      const verdict = classifySmallElement(info);
      if (verdict.skip) {
        this.applyDecision(img, src, this.recordDecision(src, "skip", verdict.reason));
        return;
      }
      const gPrior = genericMediaPrior(img);
      if (gPrior.hint === "protect" && gPrior.reason === "round-avatar") {
        this.applyDecision(img, src, this.recordDecision(src, "skip", "generic-prior"));
        return;
      }
      if (gPrior.hint === "diagram" && !info.contentContext) {
        info.contentContext = true;
      }
      if (!passesImagePolicy(info)) {
        this.applyDecision(img, src, this.recordDecision(src, "skip", "policy"));
        return;
      }
      if (localOnly) return { localOnly: true };
      const fail = this.failures.get(src);
      if (fail) {
        if (Date.now() - fail.at < 6e4) return;
        if (fail.count >= 3) {
          StatsManager.count("imageAnalysisFailures");
          this.applyDecision(img, src, this.recordDecision(src, "skip", "analysis-failed"));
          return;
        }
      }
      const anim = await this.analyzeAnimated(img, src);
      if (anim) {
        if (this.cache.size >= this.maxCacheSize) {
          this.cache.delete(this.cache.keys().next().value);
        }
        this.cache.set(src, anim.decision);
        this.applyDecision(img, src, this.recordDecision(src, anim.decision ? "invert" : "keep", anim.reason));
        return;
      }
      if (this.cache.has(src)) {
        const isLight = this.cache.get(src);
        if (isLight && maskedVeto()) return;
        this.applyDecision(img, src, this.recordDecision(src, isLight ? "invert" : "keep", regionReasonFor(img, null, src)));
        return;
      }
      let r;
      const inflightJob = this.inflightSrcs.get(src);
      if (inflightJob) {
        r = await inflightJob;
      } else {
        const job = analyzeSrc(src, img, getEvalPrefs(), state.regionSegment === true);
        this.inflightSrcs.set(src, job);
        try {
          r = await job;
        } finally {
          this.inflightSrcs.delete(src);
        }
      }
      try {
        if (getMediaSrc(img) !== src) return;
      } catch (e) {
      }
      if (!r || !r.ok) {
        if (state.regionSegment === true) {
          regionMaskTake(null, { key: regionMaskKeyFor(img), degradeReason: r && r.fail || "decode" });
        }
        this.markFailure(img, src);
        return;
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
      StatsManager.count("imagesAnalyzed");
      if (r.isLight && typeof r.meanLum === "number" && r.meanLum >= 0 && r.meanLum < 96) {
        this.cache.set(src, false);
        this.applyDecision(img, src, this.recordDecision(src, "keep", "sanity-dark"));
        return;
      }
      if (r.isLight && typeof r.opaqueRatio === "number" && r.opaqueRatio < 0.4) {
        this.cache.set(src, false);
        this.applyDecision(img, src, this.recordDecision(src, "keep", "transparent-light"));
        return;
      }
      if (r.isLight && maskedVeto()) return;
      this.applyDecision(img, src, this.recordDecision(src, r.isLight ? "invert" : "keep", regionReasonFor(img, r.grid, src)));
      if (r.isLight) this.queueRecheck(src);
    }
    // v4.3: 像素反色决策的限时复检 (有界自愈; 每源至多一次)
    queueRecheck(src) {
      if (!this._recheckQueue) {
        this._recheckQueue = [];
        this._rechecked = /* @__PURE__ */ new Set();
      }
      if (this._rechecked.has(src) || this._recheckQueue.length >= 12) return;
      this._rechecked.add(src);
      this._recheckQueue.push(src);
      if (this._recheckTimer) return;
      this._recheckTimer = setTimeout(() => {
        this._recheckTimer = null;
        const batch = this._recheckQueue.splice(0, this._recheckQueue.length);
        requestIdle(() => {
          this.runRecheck(batch);
        }, 2e3);
      }, 6e3);
    }
    async runRecheck(srcs) {
      for (const src of srcs) {
        if (runtime.siteActive === false) return;
        const old = this.decisionBySrc.get(src);
        if (!old || old.reason !== "pixel" && old.reason !== "region" || old.verdict !== "invert") continue;
        let r = null;
        try {
          r = await analyzeSrc(src, null, getEvalPrefs());
        } catch (e) {
          continue;
        }
        if (!r || !r.ok) continue;
        if (!(typeof r.opaqueRatio === "number" && r.opaqueRatio >= 0.5)) continue;
        const stillLight = r.isLight && !(typeof r.meanLum === "number" && r.meanLum >= 0 && r.meanLum < 96);
        if (stillLight) continue;
        this.cache.set(src, false);
        this.decisionBySrc.delete(src);
        try {
          const now = Date.now();
          for (const h of processedLog.items) {
            if (h.src === src) {
              h.rechecked = true;
              h.recheckedAt = now;
            }
          }
        } catch (e2) {
        }
        let n = 0;
        try {
          document.querySelectorAll("[data-svi-checked-src]").forEach((el) => {
            if (getMediaSrc(el) !== src) return;
            el.removeAttribute("data-svi-checked-src");
            el.removeAttribute("data-svi-inverted");
            el.removeAttribute("data-svi-fx");
            if (n < 20) {
              this.observe(el);
              n++;
            }
          });
        } catch (e) {
        }
        StatsManager.count("verdictRechecks");
      }
    }
    // 处理入口 (IO / eager / 变更 flush 共用): 就绪判定 + 晚加载 load 事件驱动 (有界, 无悬挂状态)
    async processImage(img) {
      if (runtime.siteActive === false) return;
      const src = getMediaSrc(img);
      if (!src) return;
      let cur = null;
      try {
        cur = this.decisionBySrc.get(src) || null;
      } catch (e) {
        cur = null;
      }
      try {
        if (img.getAttribute && img.getAttribute("data-svi-checked-src") === src && !isProvisionalDecision(cur)) return;
      } catch (e) {
      }
      const profile = getSiteProfile();
      if (state.imageInvert === false || profile.enabled === false || profile.imageInvert === false) return;
      if ((!cur || isProvisionalDecision(cur)) && this.inheritFromOriginalLink(img, src)) return;
      if (state.localFirstDecide === false) {
        const ready = img.complete !== void 0 ? img.complete && (img.naturalWidth > 0 || !img.getAttribute("src")) : true;
        if (ready || typeof img.addEventListener !== "function") {
          await this.decideImage(img, src);
        } else {
          img.addEventListener("load", () => {
            this.decideImage(img, getMediaSrc(img));
          }, { once: true });
          img.addEventListener("error", () => {
            this.markFailure(img, src);
          }, { once: true });
        }
        return;
      }
      const ev = localEvidence(img);
      if (ev.tier === "A" || typeof img.addEventListener !== "function") {
        await this.decideImage(img, src);
        return;
      }
      if (ev.tier === "B") {
        const known = this.decisionBySrc.get(src);
        if (known && !isProvisionalDecision(known)) {
          this.applyDecision(img, src, known);
          this.registerPending(img, src);
          return;
        }
        await this.decideImage(img, src, { localOnly: true });
        const decided = this.decisionBySrc.get(src);
        if (!decided) {
          const reason = ev.inlineHint.width != null || ev.inlineHint.height != null ? "local-inline-hint" : "local-context";
          this.applyDecision(img, src, this.recordDecision(src, "keep", reason, false, true));
        }
        this.registerPending(img, src);
        this.attachPendingWake(img, src);
        return;
      }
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
        const tag = String(img.tagName || "").toLowerCase();
        if (tag === "video") return false;
        const cur = this.decisionBySrc.get(src);
        if (cur && cur.reason === "overlay-inherit") return false;
        const root = document.body || document.documentElement;
        if (!root || !root.querySelectorAll) return false;
        const links = root.querySelectorAll("a[href]");
        const cap = Math.min(links.length, 400);
        for (let i = 0; i < cap; i++) {
          const a = links[i];
          let href = "";
          try {
            href = a.href || "";
          } catch (e) {
            continue;
          }
          if (href !== src) continue;
          let thumb = null;
          try {
            thumb = a.querySelector('img, image, input[type="image" i]');
          } catch (e) {
            thumb = null;
          }
          if (!thumb) return false;
          if (String(thumb.tagName || "").toLowerCase() === "video") return false;
          const ts = getMediaSrc(thumb);
          if (!ts || ts === src) return false;
          const d = this.decisionBySrc.get(ts);
          if (!d || isProvisionalDecision(d) || d.verdict === "skip") return false;
          const rec = this.recordDecision(src, d.verdict, "overlay-inherit", true, true);
          this.applyDecision(img, src, rec);
          this.registerPending(img, src);
          this.attachPendingWake(img, src);
          StatsManager.count("overlayInherits");
          return true;
        }
      } catch (e) {
      }
      return false;
    }
    // —— v4.6 档 B/C pending 登记表 (有界 LRU ≤500; 可被 load / IO / Mutation 唤醒重判) ——
    registerPending(el, src) {
      if (!this.pendingEls) this.pendingEls = /* @__PURE__ */ new Map();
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
      if (typeof img.addEventListener !== "function") return;
      img.addEventListener("load", () => {
        this.wakePending(img);
        try {
          if (img.getAttribute && img.getAttribute("data-svi-checked-src") === src) {
            img.removeAttribute("data-svi-checked-src");
          }
        } catch (e) {
        }
        this.processImage(img);
      }, { once: true });
      img.addEventListener("error", () => {
        this.wakePending(img);
        this.markFailure(img, src);
      }, { once: true });
    }
  };

  // src/core/image-fx-engine.js
  var ImageFxEngine = class {
    constructor() {
      this.queue = [];
      this.queuedKeys = /* @__PURE__ */ new Set();
      this.inflight = 0;
      this.maxInflight = 2;
      this.lru = /* @__PURE__ */ new Map();
      this.lruMax = 200;
      this.pendingRevoke = [];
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
      return profile.imgFxMode || state.imgFxMode || "full";
    }
    // 是否对该图片启用特效投递 (Alt+点击 kill switch 尊重)
    wantsFx(el, src) {
      const mode = this.effectiveMode(el);
      if (mode === "full") return false;
      try {
        if (el.getAttribute && el.getAttribute("data-svi-fx-off") === "true") return false;
      } catch (e) {
      }
      return true;
    }
    // 特效类模式 (key/grayscale/sepia/brightness/custom) 作用于全部过闸图片;
    // luma/rect 仅作用于"本应反色"的图片 (深色照片无白区可反, 跳过省算力)
    modeAppliesToAll(el) {
      const mode = this.effectiveMode(el);
      return mode === "key" || mode === "grayscale" || mode === "sepia" || mode === "brightness" || mode === "custom";
    }
    fxParams(el) {
      const p = state.imgFxParams || {};
      const params = {
        lumCutoff: p.lumCutoff != null ? p.lumCutoff : 190,
        satCutoff: p.satCutoff != null ? p.satCutoff : 0.3,
        keyColor: p.keyColor || "#ffffff",
        keyTol: p.keyTol != null ? p.keyTol : 60,
        brightness: state.presetId === "custom" ? state.brightness : 1,
        contrast: state.presetId === "custom" ? state.contrast : 1,
        saturate: state.presetId === "custom" ? state.saturate : 1
      };
      const mode = this.effectiveMode(el);
      if (mode === "rect" && el) {
        const src = getMediaSrc(el);
        const ov = state.manualOverrides[manualOverrideKey(profileKey(), src)];
        if (ov && typeof ov === "object" && ov.rect) params.rect = ov.rect;
      }
      return params;
    }
    cacheKey(src, mode, params) {
      const p = params || {};
      return [
        src,
        mode,
        p.lumCutoff,
        p.satCutoff,
        p.keyColor,
        p.keyTol,
        p.rect ? [p.rect.x, p.rect.y, p.rect.w, p.rect.h].join(",") : "",
        p.brightness,
        p.contrast,
        p.saturate
      ].join("|");
    }
    enqueue(el, src, wantInvert) {
      const mode = this.effectiveMode(el);
      const params = this.fxParams(el);
      if (mode === "rect" && !params.rect) {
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
        this.process(job).catch(() => {
        }).finally(() => {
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
        return;
      }
      const blob = await new Promise((resolve) => {
        try {
          canvas.toBlob(resolve, "image/png");
        } catch (e) {
          resolve(null);
        }
      });
      if (!blob) return;
      while (this.lru.size >= this.lruMax) {
        const oldestKey = this.lru.keys().next().value;
        const oldest = this.lru.get(oldestKey);
        this.lru.delete(oldestKey);
        if (oldest && oldest.blobUrl) {
          if (Date.now() - (oldest.usedAt || 0) > 6e4) {
            try {
              URL.revokeObjectURL(oldest.blobUrl);
            } catch (e) {
            }
            if (this._rules && this._rules.delete(oldestKey) && this.styleNode) {
              this.styleNode.textContent = Array.from(this._rules.values()).join("\n");
            }
          } else {
            this.pendingRevoke.push(oldest.blobUrl);
          }
        }
      }
      if (this.pendingRevoke.length > 400) {
        for (const url of this.pendingRevoke.splice(0, this.pendingRevoke.length - 200)) {
          try {
            URL.revokeObjectURL(url);
          } catch (e) {
          }
        }
      }
      const blobUrl = URL.createObjectURL(blob);
      const fxId = "fx" + hash32(key);
      const entry = { blobUrl, fxId, at: Date.now(), usedAt: Date.now() };
      this.lru.set(key, entry);
      for (const el of job.targets) {
        if (el && el.isConnected) this.applyTo(el, fxId, blobUrl, key);
      }
      StatsManager.count("imgFxTransforms");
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
      if (mode === "rect" && params.rect) {
        const r = params.rect;
        x0 = Math.max(0, Math.min(w, Math.round((r.x || 0) * w)));
        y0 = Math.max(0, Math.min(h, Math.round((r.y || 0) * h)));
        x1 = Math.max(x0, Math.min(w, Math.round(((r.x || 0) + (r.w || 0)) * w)));
        y1 = Math.max(y0, Math.min(h, Math.round(((r.y || 0) + (r.h || 0)) * h)));
      }
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const i = (y * w + x) * 4;
          if (d[i + 3] < 8) continue;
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
        if (el.getAttribute("data-svi-fx-off") === "true") {
          return;
        }
        if (manualStateFor(el) === false) {
          this.clearFor(el);
          return;
        }
        el.removeAttribute("data-svi-inverted");
        el.setAttribute("data-svi-fx", fxId);
        el.removeAttribute("data-svi-fx-off");
        this.ensureStyleNode();
        const ruleSel = 'img[data-svi-fx="' + fxId + '"]:not([data-svi-fx-off="true"])';
        const rule = ruleSel + " { content: url(" + blobUrl + ") !important; }";
        if (!this._rules) this._rules = /* @__PURE__ */ new Map();
        if (this._rules.get(key) !== rule) {
          this._rules.set(key, rule);
          this.styleNode.textContent = Array.from(this._rules.values()).join("\n");
        }
        if (!el._sviFxKey) el._sviFxKey = key;
      } catch (e) {
      }
    }
    clearFor(el) {
      try {
        if (el.getAttribute && el.getAttribute("data-svi-fx")) {
          el.removeAttribute("data-svi-fx");
          el.removeAttribute("data-svi-fx-off");
        }
      } catch (e) {
      }
    }
    ensureStyleNode() {
      if (this.styleNode && this.styleNode.isConnected) return;
      this.styleNode = document.getElementById("svi-fx-style");
      if (!this.styleNode) {
        const el = document.createElement("style");
        el.id = "svi-fx-style";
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
      document.addEventListener("mouseover", (e) => {
        try {
          if (state.hoverRestore !== true) return;
          const t2 = e.target && e.target.closest ? e.target.closest("img[data-svi-fx]") : null;
          if (t2) t2.classList.add("svi-fx-hover");
        } catch (err) {
        }
      }, true);
      document.addEventListener("mouseout", (e) => {
        try {
          const t2 = e.target && e.target.closest ? e.target.closest("img[data-svi-fx]") : null;
          if (t2) t2.classList.remove("svi-fx-hover");
        } catch (err) {
        }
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
      document.addEventListener("mousedown", (e) => {
        try {
          if (!e.altKey || !e.shiftKey || e.button !== 0) return;
          if (this.effectiveMode(e.target) !== "rect") return;
          const img = e.target.closest ? e.target.closest('img, image, input[type="image" i]') : null;
          if (!img) return;
          e.preventDefault();
          e.stopPropagation();
          const rect = img.getBoundingClientRect();
          dragging = { img, rect, startX: e.clientX, startY: e.clientY };
          selDiv = document.createElement("div");
          selDiv.className = "svi-rect-select";
          document.body.appendChild(selDiv);
          selDiv.style.left = e.clientX + "px";
          selDiv.style.top = e.clientY + "px";
          selDiv.style.width = "0px";
          selDiv.style.height = "0px";
        } catch (err) {
          cleanup();
        }
      }, true);
      document.addEventListener("mousemove", (e) => {
        if (!dragging || !selDiv) return;
        try {
          const x = Math.min(dragging.startX, e.clientX);
          const y = Math.min(dragging.startY, e.clientY);
          const w = Math.abs(e.clientX - dragging.startX);
          const h = Math.abs(e.clientY - dragging.startY);
          selDiv.style.left = x + "px";
          selDiv.style.top = y + "px";
          selDiv.style.width = w + "px";
          selDiv.style.height = h + "px";
        } catch (err) {
        }
      }, true);
      document.addEventListener("mouseup", (e) => {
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
              h: h / r.height
            };
            const src = getMediaSrc(dragging.img);
            if (src) {
              addManualOverride(state.manualOverrides, manualOverrideKey(profileKey(), src), { rect: rel }, 400);
              savePrefs();
              this.clearFor(dragging.img);
              dragging.img.removeAttribute("data-svi-checked-src");
              showToast("已记录区域反色 (Alt+Shift+拖拽)");
            }
          }
        } catch (err) {
        }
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
            try {
              URL.revokeObjectURL(entry.blobUrl);
            } catch (e) {
            }
          }
        }
        this.lru.clear();
        for (const url of this.pendingRevoke.splice(0)) {
          try {
            URL.revokeObjectURL(url);
          } catch (e) {
          }
        }
      };
      window.addEventListener("pagehide", sweep, { once: false });
    }
  };

  // src/core/bg-image-engine.js
  var BgImageEngine = class {
    constructor() {
      this.cache = /* @__PURE__ */ new Map();
      this.failed = /* @__PURE__ */ new Map();
      this.waitingEls = /* @__PURE__ */ new Map();
      this.inflight = /* @__PURE__ */ new Set();
      this.elLastUrl = /* @__PURE__ */ new WeakMap();
      this.pendingNodes = /* @__PURE__ */ new Set();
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
          if (sel && typeof sel === "string") parts.push(sel);
        }
      }
      return parts.join(",");
    }
    // 站点档案里**显式声明**的 bgImageSelectors 命中判定 (v0.6.7: 声明式意图优先于启发式豁免)。
    // 刻意只测这份清单, **不**把 candidateSelector() 的另一半 ([style*="background"] 泛化发现)
    // 混进来 —— 泛化发现正是守卫要拦的那一类, 混入会让守卫永不生效。
    matchesDeclaredSelector(el) {
      try {
        const profile = getSiteProfile();
        const list = profile && Array.isArray(profile.bgImageSelectors) ? profile.bgImageSelectors : null;
        if (!list || !list.length) return false;
        for (const sel of list) {
          if (!sel || typeof sel !== "string") continue;
          try {
            if (el.matches(sel)) return true;
          } catch (e) {
          }
        }
      } catch (e) {
      }
      return false;
    }
    init() {
      try {
        this.mo = new MutationObserver((records) => this.onMutations(records));
        this.mo.observe(document.documentElement || document.body, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ["style"]
        });
      } catch (e) {
      }
      this.scheduleSweep();
    }
    onMutations(records) {
      for (const m of records) {
        if (m.type === "childList") {
          for (const node of m.addedNodes) {
            if (node.nodeType === 1) this.pendingNodes.add(node);
          }
        } else if (m.type === "attributes") {
          if (m.target && m.target.nodeType === 1) this.pendingNodes.add(m.target);
        }
      }
      if (this.pendingNodes.size) {
        clearTimeout(this.flushTimer);
        this.flushTimer = setTimeout(() => this.flushPending(), 100);
      }
    }
    flushPending() {
      if (document.hidden) {
        this.flushTimer = setTimeout(() => this.flushPending(), 1500);
        return;
      }
      const nodes = Array.from(this.pendingNodes);
      this.pendingNodes.clear();
      let sel = "";
      try {
        sel = this.candidateSelector();
      } catch (e) {
        return;
      }
      for (const node of nodes) {
        try {
          if (sel && node.matches && node.matches(sel)) this.processEl(node);
          if (sel && node.querySelectorAll) node.querySelectorAll(sel).forEach((el) => this.processEl(el));
        } catch (e) {
        }
      }
    }
    scheduleSweep() {
      requestIdle(() => this.tick(), 1500);
    }
    tick() {
      if (!document.body) return;
      if (!document.hidden && !mediaDominanceActive()) this.sweep();
      this.sweepTimer = setTimeout(() => this.tick(), 5e3);
    }
    sweep() {
      const now = Date.now();
      if (now - this.lastSweep < 4500) return;
      this.lastSweep = now;
      try {
        const bgr = window.__svi && window.__svi.engines ? window.__svi.engines.bgReplace : null;
        if (bgr && typeof bgr.applyPartialRules === "function") bgr.applyPartialRules();
      } catch (e) {
      }
      let sel = "";
      try {
        sel = this.candidateSelector();
      } catch (e) {
        return;
      }
      if (!sel) return;
      let els = [];
      try {
        els = document.body.querySelectorAll(sel);
      } catch (e) {
        return;
      }
      const cap = Math.min(els.length, 1500);
      for (let i = 0; i < cap; i++) {
        this.processEl(els[i]);
      }
      let processed = 0;
      ShadowDomRegistry.forEachRoot((sr) => {
        if (processed >= 1e3) return;
        try {
          const inner = sr.querySelectorAll(sel);
          const n = Math.min(inner.length, 1e3 - processed);
          for (let i = 0; i < n; i++) {
            this.processEl(inner[i]);
            processed++;
          }
        } catch (e) {
        }
      });
    }
    processEl(el) {
      if (!el || el.nodeType !== 1) return;
      const profile = getSiteProfile();
      if (state.imageInvert === false || profile.enabled === false || profile.imageInvert === false) return;
      let bg = "";
      try {
        bg = window.getComputedStyle(el).backgroundImage || "";
      } catch (e) {
        return;
      }
      if (!bg || bg.indexOf("url(") === -1) return;
      let ctxSrc = "";
      try {
        ctxSrc = getMediaSrc(el);
      } catch (e) {
        ctxSrc = "";
      }
      const cov = resolveStage(el, { src: ctxSrc, elementRules: profile.elementRules }, "override");
      if (cov) {
        if (cov.action === "recolor") {
          try {
            const bgr = window.__svi && window.__svi.engines ? window.__svi.engines.bgReplace : null;
            if (bgr && typeof bgr.partialTag === "function") bgr.partialTag(el);
          } catch (e) {
          }
        } else if (cov.verdict === "invert") {
          ACTIONS.bgInvert.apply(el, null, cov.reason);
        } else {
          ACTIONS.bgInvert.revert(el);
        }
        return;
      }
      const eact = resolveElementAction(el);
      if (eact) {
        applyResolvedAction(el, eact);
        return;
      }
      const w = el.clientWidth || 0;
      const h = el.clientHeight || 0;
      if (w > 0 && h > 0 && (w < 32 || h < 32)) return;
      const urls = extractCssUrls(bg);
      if (!urls.length) return;
      if (!this.matchesDeclaredSelector(el)) {
        let firstAbs = urls[0];
        try {
          firstAbs = new URL(urls[0], location.href).href;
        } catch (e) {
        }
        if (this.elLastUrl.get(el) === firstAbs) return;
        const g = buildBgGuardInfo(el, firstAbs);
        const metaIconReject = g.metaIcon && !g.contentContext;
        const coverBlocked = state.imagePolicy !== "aggressive" && !passesCoverGuard(g);
        if (metaIconReject || coverBlocked) {
          StatsManager.count("bgCoverGuarded");
          this.elLastUrl.set(el, firstAbs);
          return;
        }
      }
      for (const raw of urls) {
        let abs = raw;
        try {
          abs = new URL(raw, location.href).href;
        } catch (e) {
          continue;
        }
        if (/^data:/i.test(abs)) continue;
        if (this.elLastUrl.get(el) === abs) return;
        const decision = this.decideUrl(abs);
        if (decision === null) {
          if (!this.waitingEls.has(abs)) this.waitingEls.set(abs, /* @__PURE__ */ new Set());
          this.waitingEls.get(abs).add(el);
          continue;
        }
        this.elLastUrl.set(el, abs);
        if (decision === true) {
          if (state.maskAware !== false) {
            let mctx = null;
            try {
              mctx = maskedDarkContext(el);
            } catch (e) {
            }
            if (mctx && mctx.masked) {
              StatsManager.count("maskedDarkKeeps");
              el.removeAttribute("data-svi-bginv");
              return;
            }
          }
          el.setAttribute("data-svi-bginv", "true");
        } else {
          el.removeAttribute("data-svi-bginv");
        }
        return;
      }
    }
    decideUrl(url) {
      const ovc = resolveStage(null, { src: url }, "override");
      if (ovc) return ovc.verdict === "invert";
      if (this.cache.has(url)) return this.cache.get(url);
      const failedAt = this.failed.get(url) || 0;
      if (failedAt && Date.now() - failedAt < 6e4) return null;
      if (this.inflight.has(url)) return null;
      this.inflight.add(url);
      this.loadAndAnalyze(url).then((isLight) => {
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
        if (isLight) StatsManager.count("bgImagesInverted");
        if (waiters) {
          for (const el of waiters) {
            try {
              this.processEl(el);
            } catch (e) {
            }
          }
        }
      }).catch(() => {
        this.inflight.delete(url);
        this.waitingEls.delete(url);
        this.failed.set(url, Date.now());
      });
      return null;
    }
    async loadAndAnalyze(url) {
      let drawable = null;
      try {
        drawable = await loadImageEl(url, 8e3);
      } catch (e) {
        return null;
      }
      const r = await analyzeSrc(url, drawable, getEvalPrefs());
      return r.ok ? r.isLight : null;
    }
  };

  // src/i18n/schema-zh.js
  var schema_zh_default = {
    "schema.group.appearance": "外观与画面",
    "schema.item.presetId.label": "反色预设",
    "schema.item.presetId.hint": "整体配色取向",
    "schema.opt.presetId.soft-gray": "柔和灰",
    "schema.opt.presetId.amoled": "夜间纯黑",
    "schema.opt.presetId.custom": "自定义",
    "schema.item.hoverRestore.label": "悬停显示原图",
    "schema.item.hoverRestore.hint": "悬停已反色图片时临时显示原图，移出后恢复反色视图",
    "schema.item.brightness.label": "画面亮度",
    "schema.item.brightness.hint": "反色后的暗化微调",
    "schema.item.contrast.label": "画面对比度",
    "schema.item.contrast.hint": "文字线条锐利度",
    "schema.item.saturate.label": "色彩饱和度",
    "schema.item.saturate.hint": "消除或保留颜色",
    "schema.item.hueRotate.label": "色相旋转",
    "schema.item.hueRotate.hint": "校正颜色谱系",
    "schema.item.hueRotate.unit": "°",
    "schema.item.transitionMs.label": "过渡动画时长",
    "schema.item.transitionMs.hint": "设为 0 毫秒即直接切换无渐变",
    "schema.item.transitionMs.unit": "毫秒",
    "schema.group.image": "图片反色",
    "schema.item.imageInvert.label": "图片反色（总开关）",
    "schema.item.imageInvert.hint": "全局总开关，本站覆盖（三态）可单独否决它。面板胶囊按钮 / 弹窗勾选走作用域感知写：常规态就是本开关；本站已被覆盖时它们的开合落在站点作用域",
    "schema.item.imagePolicy.label": "智能图片策略",
    "schema.item.imagePolicy.hint": "手动 Alt+点击 与学习规则始终优先",
    "schema.opt.imagePolicy.balanced": "平衡",
    "schema.opt.imagePolicy.balanced.desc": "正文与大图反色，封面网格与页面骨架跳过。",
    "schema.opt.imagePolicy.conservative": "保守",
    "schema.opt.imagePolicy.conservative.desc": "仅正文上下文与不小于 200 像素的大图参与。",
    "schema.opt.imagePolicy.aggressive": "激进（默认）",
    "schema.opt.imagePolicy.aggressive.desc": "默认。白底封面、缩略图、卡片与正文均按像素自动反色（最接近早期版本）。",
    "schema.item.imgGeneralLight.label": "全浅色通用自适应检测",
    "schema.item.imgGeneralLight.hint": "任何高明度浅底图表均自动识别反色",
    "schema.item.maskAware.label": "暗色遮罩感知",
    "schema.item.maskAware.hint": "祖先有暗色蒙层且合成后已足够暗时不再反色图片，避免破坏原有合成观感；关闭立即回到旧行为并重扫",
    "schema.item.imgPresets.label": "预设浅色色卡",
    "schema.item.imgPresets.hint": "点击启用或禁用对应浅色系",
    "schema.item.imgCustomColor.label": "目标色图拾色器",
    "schema.item.imgCustomColor.hint": "点击色块唤出调色盘",
    "schema.item.imgTolerance.label": "目标色容差",
    "schema.item.imgTolerance.hint": "色图匹配置信范围",
    "schema.item.imgLumCutoff.label": "浅色明度线",
    "schema.item.imgLumCutoff.hint": "判定浅色背景的明度底线",
    "schema.item.imgAreaThreshold.label": "浅色面积占比",
    "schema.item.imgAreaThreshold.hint": "触发反色的浅底面积比例",
    "schema.item.imgAreaThreshold.unit": "%",
    "schema.item.minImgSize.label": "正文图最小尺寸",
    "schema.item.minImgSize.hint": "小于此长宽的图标不反色",
    "schema.item.minImgSize.unit": "像素",
    "schema.item.imgFxMode.label": "图片特效模式",
    "schema.item.imgFxMode.hint": "部分反色与特效的呈现方式",
    "schema.opt.imgFxMode.full": "完整反色",
    "schema.opt.imgFxMode.full.desc": "整图经标准滤镜反色，悬停可查看原图。",
    "schema.opt.imgFxMode.luma": "亮度反色",
    "schema.opt.imgFxMode.luma.desc": "仅反色高于明度线且低饱和的浅色像素。",
    "schema.opt.imgFxMode.key": "键色反色",
    "schema.opt.imgFxMode.key.desc": "仅反色接近目标键色的像素。",
    "schema.opt.imgFxMode.rect": "区域反色",
    "schema.opt.imgFxMode.rect.desc": "按 Alt+Shift+拖拽框选的区域反色。",
    "schema.opt.imgFxMode.grayscale": "灰度化",
    "schema.opt.imgFxMode.grayscale.desc": "整图去色成为黑白。",
    "schema.opt.imgFxMode.sepia": "怀旧泛黄",
    "schema.opt.imgFxMode.sepia.desc": "整图呈泛黄暖调。",
    "schema.opt.imgFxMode.brightness": "提亮",
    "schema.opt.imgFxMode.brightness.desc": "整图提升亮度。",
    "schema.opt.imgFxMode.custom": "自定义",
    "schema.opt.imgFxMode.custom.desc": "按画面滤镜参数逐像素处理。",
    "schema.item.imgFxParams.lumCutoff.label": "亮度反色 · 明度线",
    "schema.item.imgFxParams.lumCutoff.hint": "仅反色高于该明度的像素",
    "schema.item.imgFxParams.satCutoff.label": "亮度反色 · 饱和上限",
    "schema.item.imgFxParams.satCutoff.hint": "低于该饱和度的像素才参与",
    "schema.item.imgFxParams.keyColor.label": "键色反色 · 目标色",
    "schema.item.imgFxParams.keyColor.hint": "仅反色接近该颜色的像素",
    "schema.item.imgFxParams.keyTol.label": "键色反色 · 容差",
    "schema.item.imgFxParams.keyTol.hint": "与键色的颜色距离容差",
    "schema.item.animatedDetect.label": "动图全帧谱分析",
    "schema.item.animMixedPolicy.label": "混合型动图",
    "schema.item.animMixedPolicy.hint": "整段动画里深浅场景都有的情况。注意：CSS 滤镜无法按时序切换，所以默认保持原样；「按多数帧」只是一种近似，不是逐帧反色",
    "schema.opt.animMixedPolicy.keep": "保持原样",
    "schema.opt.animMixedPolicy.keep.desc": "推荐：不做半吊子的近似。",
    "schema.opt.animMixedPolicy.majority": "按多数帧近似",
    "schema.opt.animMixedPolicy.majority.desc": "白帧占多数才反色 —— 整段会一起反，不会跟着动图切。",
    "schema.item.animAllLightRatio.label": "全浅判定门",
    "schema.item.animAllLightRatio.hint": '白帧占比达到此值才算"整段都是浅色动画"',
    "schema.item.frameSampleCap.label": "谱分析帧上限",
    "schema.item.frameSampleCap.hint": "最多解多少帧（超出按等间隔抽帧，不是只解开头几帧）",
    "schema.item.frameSampleCap.unit": "帧",
    "schema.group.region": "区域反色",
    "schema.item.regionSegment.label": "区域分割（内核）",
    "schema.item.regionSegment.hint": "按连通区域自动判定，而不是整图一刀切；关闭时零分割调用、零属性写入",
    "schema.item.regionGridN.label": "分割网格",
    "schema.item.regionGridN.hint": "降采样网格 N×N：越大越细，耗时越高",
    "schema.item.regionGridN.unit": "格",
    "schema.item.regionMinAreaRatio.label": "最小连通域面积",
    "schema.item.regionMinAreaRatio.hint": "小于该占比的碎块不单独处理（保守大块策略）",
    "schema.item.regionMinAreaRatio.unit": "%",
    "schema.item.regionKRects.label": "矢量矩形上限",
    "schema.item.regionKRects.hint": "矢量快路径的矩形数上限；0 表示只保留退化的零矩形表达",
    "schema.item.regionKRects.unit": "个",
    "schema.item.regionRender.label": "部分反色渲染层",
    "schema.item.regionRender.hint": "用覆盖层呈现「部分反色」；关闭时零覆盖层、零新增节点",
    "schema.item.regionStaticOnly.label": "仅静态图",
    "schema.item.regionStaticOnly.hint": "视频 / GIF 不挂覆盖层，规避场景渐变时的掩码滞后",
    "schema.item.regionHeartbeatMs.label": "掩码心跳",
    "schema.item.regionHeartbeatMs.hint": "视频 / GIF 的掩码重算间隔",
    "schema.item.regionHeartbeatMs.unit": "ms",
    "schema.item.regionOverlayMax.label": "覆盖层上限",
    "schema.item.regionOverlayMax.hint": "同时存在的覆盖层数量上限",
    "schema.item.regionOverlayMax.unit": "个",
    "schema.item.regionCorrect.label": "区域纠正模式",
    "schema.item.regionCorrect.hint": "在已挂上区域层的图上点一下，翻转那一块的判定（Esc 退出）",
    "schema.item.regionCalibrate.label": "用纠正数据自校准",
    "schema.item.regionCalibrate.hint": "累积到足够的纠正样本后，只自动微调「最小连通域面积」这一个参数",
    "schema.item.regionCalibrateMinSamples.label": "累积门（样本数）",
    "schema.item.regionCalibrateMinSamples.hint": "纠正样本达到该数量才评估一次校准",
    "schema.item.regionCalibrateMinSamples.unit": "个",
    "schema.item.regionCalibrateStep.label": "单次调整幅度上限",
    "schema.item.regionCalibrateStep.hint": "每次校准允许的最大步长（面积门占比）",
    "schema.item.regionCalibrateStep.unit": "%",
    "schema.group.video": "视频反色",
    "schema.item.autoDetect.label": "视频智能自动反色检测",
    "schema.item.autoDetect.hint": "与面板头部「智能:开/关」胶囊按钮是同一个开关；关闭后不再自动判定视频是否白底，只保留手动「视频:开/关」",
    "schema.item.videoFxMode.label": "视频特效引擎",
    "schema.item.videoFxMode.hint": "决定视频反色的呈现路径",
    "schema.opt.videoFxMode.off": "关闭",
    "schema.opt.videoFxMode.off.desc": "走标准滤镜路径，兼容性最好。",
    "schema.opt.videoFxMode.full": "完整反色",
    "schema.opt.videoFxMode.full.desc": "显卡加速逐帧呈现完整反色。",
    "schema.opt.videoFxMode.luma": "亮度反色",
    "schema.opt.videoFxMode.luma.desc": "显卡加速逐帧仅反色浅色像素。",
    "schema.opt.videoFxMode.key": "键色反色",
    "schema.opt.videoFxMode.key.desc": "显卡加速逐帧反色接近键色的像素。",
    "schema.item.sampleIntervalMs.label": "检测采样周期",
    "schema.item.sampleIntervalMs.hint": "后台探测频次，支持逐帧检测时自动逐帧",
    "schema.item.sampleIntervalMs.unit": "毫秒",
    "schema.item.whiteThreshold.label": "白底面积占比",
    "schema.item.whiteThreshold.hint": "触发视频反色的面积阈值",
    "schema.item.whiteThreshold.unit": "%",
    "schema.item.lumThreshold.label": "明度判定线",
    "schema.item.lumThreshold.hint": "判定为白底的亮度下限",
    "schema.item.exitHysteresisMs.label": "退出防抖延迟",
    "schema.item.exitHysteresisMs.hint": "离开白底画面时的缓冲确认时长",
    "schema.item.exitHysteresisMs.unit": "毫秒",
    "schema.item.videoTune.enabled.label": "启用画面调节",
    "schema.item.videoTune.enabled.hint": "对所有视频生效：调亮度对比度饱和度暖色黑白，关闭时零开销",
    "schema.item.videoTune.brightness.label": "画面调节 · 亮度",
    "schema.item.videoTune.brightness.hint": "降低亮度护眼，1 为原样",
    "schema.item.videoTune.contrast.label": "画面调节 · 对比度",
    "schema.item.videoTune.contrast.hint": "画面明暗反差",
    "schema.item.videoTune.saturate.label": "画面调节 · 饱和度",
    "schema.item.videoTune.saturate.hint": "色彩浓淡，0 为黑白感",
    "schema.item.videoTune.warmth.label": "画面调节 · 暖色",
    "schema.item.videoTune.warmth.hint": "暖黄夜读色调",
    "schema.item.videoTune.grayscale.label": "画面调节 · 黑白",
    "schema.item.videoTune.grayscale.hint": "去色程度",
    "schema.item.timelineMode.label": "时间线记忆",
    "schema.item.timelineMode.hint": "反色片段按视频指纹记忆，重放时提前布防",
    "schema.opt.timelineMode.off": "关闭",
    "schema.opt.timelineMode.off.desc": "不做时间线记忆。",
    "schema.opt.timelineMode.reference": "参考",
    "schema.opt.timelineMode.reference.desc": "自动提前布防，手动操作始终优先。",
    "schema.opt.timelineMode.takeover": "接管",
    "schema.opt.timelineMode.takeover.desc": "时间线记忆直接控制反色。",
    "schema.item.frameSequence.label": "帧序列判定",
    "schema.item.frameSequence.hint": '用最近几帧的滑动窗做判定：① 转场白闪不再误触发反色；② 明确在涨的跨阈帧提前一帧切换（感知上"场景一变颜色就对了"）。关闭则回到单帧判定',
    "schema.item.frameWindow.label": "序列窗帧数",
    "schema.item.frameWindow.hint": "窗口越大越稳、反应越慢（至少 3 帧才启用两个门）",
    "schema.item.frameWindow.unit": "帧",
    "schema.item.sceneDelta.label": "场景跃变门",
    "schema.item.sceneDelta.hint": '相邻帧白占比变化超过此值才算"场景变了"（提前切换的依据）',
    "schema.item.flashWhiteSkip.label": "转场白闪不切换",
    "schema.item.flashWhiteSkip.hint": "转场常有一两帧接近纯白：窗口内白帧占比不足时判为闪光，不触发反色（避免一闪一闪）",
    "schema.item.videoSameFrameSync.label": "同帧零延迟判定（WebGL）",
    "schema.item.videoSameFrameSync.hint": "视频帧像素可读时，在绘制上屏前同步判定并切换反色，消除 1~2 帧白闪延迟；跨域/DRM 视频自动回退 CSS 路径",
    "schema.item.videoSwitchCooldownMs.label": "连续快切冷却",
    "schema.item.videoSwitchCooldownMs.hint": "自动路径两次反色切换的最短间隔，抑制连续快速切换造成的灰闪/白闪（0 为不限）",
    "schema.item.videoSwitchCooldownMs.unit": "ms",
    "schema.item.videoSeekMask.label": "拖动进度条瞬时压暗",
    "schema.item.videoSeekMask.hint": "seeking 期间临时压暗视频画面，seeked 并完成首帧判定后立即恢复（600ms 硬超时防卡黑）",
    "schema.item.videoPrefetchScan.label": "后台流式预检（实验）",
    "schema.item.videoPrefetchScan.hint": "仅对同源/放行 CORS、非 DRM、非直播的有限时长视频生效，提前扫描前方窗口写入时间线；会增加额外带宽与解码开销，默认关闭",
    "schema.group.shield": "原色屏蔽",
    "schema.item.shieldColors.label": "屏蔽列表",
    "schema.item.shieldColors.hint": "加入列表的原始颜色永不转换，背景替换与图片反色都会跳过，适合保护品牌色与警示色",
    "schema.item.shieldColors.addLabel": "添加屏蔽颜色",
    "schema.item.shieldColors.emptyText": "暂无屏蔽颜色",
    "schema.group.site": "本站设置",
    "schema.item.rulesEnabled.label": "内置种子规则",
    "schema.item.rulesEnabled.hint": "内置站点规则库作为兜底层，学习规则优先于它",
    "schema.item.learnHits.label": "学习命中阈值",
    "schema.item.learnHits.hint": "同一特征手动修正达此次数后自动生效",
    "schema.item.learnHits.unit": "次",
    "schema.item.elementRules.label": "元素级规则",
    "schema.item.elementRules.hint": "按元素特征强制反色或保持原色，优先于自动判断与学习规则（本站维度的规则请在目标站点的页面内面板里添加）",
    "schema.item.elementRules.addLabel": "添加规则",
    "schema.item.elementRules.removeLabel": "删除",
    "schema.item.elementRules.emptyText": "暂无元素规则 —— 添加后对匹配元素强制生效。",
    "schema.fieldOpt.elementRules.scope.all": "全部站点",
    "schema.fieldOpt.elementRules.action.invert": "强制反色",
    "schema.fieldOpt.elementRules.action.protect": "保持原色",
    "schema.fieldOpt.elementRules.action.recolor": "局部改色",
    "schema.field.elementRules.selector.placeholder": "元素特征，如 .ad-banner",
    "schema.alias.elementRules.pattern.*": "全部站点",
    "schema.alias.elementRules.action.invert": "反色",
    "schema.alias.elementRules.action.protect": "保护",
    "schema.alias.elementRules.action.recolor": "改色",
    "schema.group.lists": "站点名单",
    "schema.item.siteMode.label": "站点管理模式",
    "schema.item.siteMode.hint": "控制脚本在哪些站点生效",
    "schema.opt.siteMode.all": "全部启用",
    "schema.opt.siteMode.all.desc": "所有站点默认启用。",
    "schema.opt.siteMode.blacklist": "黑名单",
    "schema.opt.siteMode.blacklist.desc": "名单内站点停用，其余站点启用。",
    "schema.opt.siteMode.whitelist": "白名单",
    "schema.opt.siteMode.whitelist.desc": "仅名单内站点启用，其余停用。",
    "schema.item.siteBlacklist.label": "黑名单域名",
    "schema.item.siteBlacklist.hint": "每行一个，如 *.163.com",
    "schema.item.siteWhitelist.label": "白名单域名",
    "schema.item.siteWhitelist.hint": "每行一个",
    "schema.group.theme": "动态主题调节",
    "schema.item.flashGuardLevel.label": "加载前保护（防白闪）",
    "schema.item.flashGuardLevel.hint": "页面起步即铺深色底消除白闪；「元素遮罩」档另对新插入的媒体先深色占位，判定后放行。默认开启，用户脚本与扩展均在 document-start 启动",
    "schema.opt.flashGuardLevel.off": "关闭",
    "schema.opt.flashGuardLevel.off.desc": "不做任何加载前介入。",
    "schema.opt.flashGuardLevel.document": "文档黑底",
    "schema.opt.flashGuardLevel.document.desc": "仅文档级黑底。",
    "schema.opt.flashGuardLevel.media": "文档黑底 + 元素遮罩",
    "schema.opt.flashGuardLevel.media.desc": "另对新插入的媒体先深色占位，判定后放行（默认）。",
    "schema.item.maskPending.label": "元素遮罩（pending 遮罩）",
    "schema.item.maskPending.hint": 'media 档下对"本站已知会反色"的新插入媒体先用深色占住它的位置（不是把它藏起来——藏起来只会露出背后的白底），等判定出结果再放行。临时结论不算数，只有权威结论（或预算兜底）才摘罩；判定失败立即放行原图。三层预算兜底：总时长 / 元素数 / 单元素超时。按 Esc（有东西被遮住时）或点下方按钮可一次性显示全部并暂停本会话',
    "schema.item.maskBudgetMs.label": "遮罩总时长预算",
    "schema.item.maskBudgetMs.hint": '超过即全部摘罩放行（防"页面一直白/一直黑"）',
    "schema.item.maskBudgetMs.unit": "ms",
    "schema.item.maskMaxElements.label": "遮罩元素数上限",
    "schema.item.maskMaxElements.hint": "同时最多遮住多少个元素（超出部分不打标）",
    "schema.item.maskMaxElements.unit": "个",
    "schema.item.siteInvertRate.label": "本站启用门 · 历史反色率",
    "schema.item.siteInvertRate.hint": "上次在本站的反色率超过此值判定为高反色率站点（首访也会先遮罩避免白色占位）",
    "schema.item.bgTone.label": "色调",
    "schema.item.bgTone.hint": "背景与边框的主题基调",
    "schema.opt.bgTone.pure-black": "纯黑",
    "schema.opt.bgTone.pure-black.desc": "默认基调，纯黑背景，对比最强。",
    "schema.opt.bgTone.dark-gray": "深灰",
    "schema.opt.bgTone.dark-gray.desc": "纯黑抬升为深灰底，长时间阅读更柔和。",
    "schema.opt.bgTone.warm-black": "暖黑",
    "schema.opt.bgTone.warm-black.desc": "低色温暖底，夜间护眼。",
    "schema.item.bgBrightness.label": "页面亮度",
    "schema.item.bgBrightness.hint": "动态主题生成配色的整体亮度倍率",
    "schema.item.bgBrightness.unit": "倍",
    "schema.item.bgContrast.label": "页面对比度",
    "schema.item.bgContrast.hint": "动态主题生成配色的整体对比度倍率",
    "schema.item.bgContrast.unit": "倍",
    "schema.group.readability": "字体与可读性",
    "schema.item.fontOverride.label": "字体覆盖",
    "schema.item.fontOverride.hint": "全站强制使用所选字体，代码块与图标不受影响",
    "schema.item.fontFamilyPreset.label": "字体风格",
    "schema.item.fontFamilyPreset.hint": "字体覆盖开启时使用的字体族",
    "schema.opt.fontFamilyPreset.sans": "无衬线",
    "schema.opt.fontFamilyPreset.sans.desc": "系统默认无衬线，界面最清晰。",
    "schema.opt.fontFamilyPreset.serif": "衬线",
    "schema.opt.fontFamilyPreset.serif.desc": "宋体质感，适合长文阅读。",
    "schema.opt.fontFamilyPreset.mono": "等宽",
    "schema.opt.fontFamilyPreset.mono.desc": "等宽字体，代码风格。",
    "schema.opt.fontFamilyPreset.rounded": "圆体",
    "schema.opt.fontFamilyPreset.rounded.desc": "圆滑字形，柔和护眼。",
    "schema.item.textStroke.label": "文字描边",
    "schema.item.textStroke.hint": "给正文文字加细描边提升对比，0 为关闭",
    "schema.item.textStroke.unit": "px",
    "schema.group.schedule": "定时模式",
    "schema.item.scheduleEnabled.label": "定时启停",
    "schema.item.scheduleEnabled.hint": "仅在设定时段自动启用反色，时段外自动停用 (每分钟热切换)",
    "schema.item.scheduleStart.label": "开始时刻",
    "schema.item.scheduleStart.hint": "进入启用时段的小时",
    "schema.item.scheduleEnd.label": "结束时刻",
    "schema.item.scheduleEnd.hint": "退出启用时段的小时 (可跨零点)",
    "schema.group.actions": "元素动作与撤销",
    "schema.item.actions.hide.enabled.label": "元素屏蔽 (hide)",
    "schema.item.actions.hide.enabled.hint": "Alt+Shift+点击 屏蔽该元素：首次=临时（仅本会话），再点=恢复，第三次=永久（写规则）。Alt+Shift+Z 一键恢复本页临时屏蔽。作用域：元素 · 生效时机：立即",
    "schema.item.actions.mask.enabled.label": "遮罩 (mask)",
    "schema.item.actions.mask.enabled.hint": "Alt+M 给鼠标所在元素加/取消遮罩；鼠标移入自动揭开，Shift+移入永久解除。作用域：元素 · 生效时机：立即",
    "schema.item.maskStyle.label": "遮罩风格",
    "schema.item.maskStyle.hint": "新加的遮罩使用的预设（已加的遮罩不受影响）",
    "schema.opt.maskStyle.dim": "暗色半透明",
    "schema.opt.maskStyle.dim.desc": "压暗但保留轮廓 —— 「暂时不想看」。",
    "schema.opt.maskStyle.solid": "全遮挡",
    "schema.opt.maskStyle.solid.desc": "完全盖住 —— 屏蔽干扰区。",
    "schema.opt.maskStyle.frost": "毛玻璃",
    "schema.opt.maskStyle.frost.desc": "模糊化 —— 保留色块与布局感。",
    "schema.item.maskHoverOpacity.label": "悬停揭开程度",
    "schema.item.maskHoverOpacity.hint": "鼠标移到遮罩上时剩下的不透明度：越小揭开越彻底（0 = 完全揭开）",
    "schema.item.maskBlur.label": "毛玻璃模糊半径",
    "schema.item.maskBlur.hint": "仅「毛玻璃」风格生效",
    "schema.item.maskBlur.unit": "px",
    "schema.item.actions.dim.enabled.label": "全页压暗 (dim)",
    "schema.item.actions.dim.enabled.hint": "整页盖一层压暗蒙层（比反色温和，不改内容颜色，不拦点击）。作用域：全页 · 生效时机：立即",
    "schema.item.pageDimOpacity.label": "压暗不透明度",
    "schema.item.pageDimOpacity.hint": "0 = 不压暗，0.9 = 接近全黑（移入鼠标可临时揭开）",
    "schema.item.undoEnabled.label": "撤销 (Alt+Z)",
    "schema.item.undoEnabled.hint": "把脚本自动做出的结论入「撤销栈」，Alt+Z 逐个回退；批量处理时给一个带「撤销」按钮的提示。仅内存、只记自动结论（手动点击与元素规则不入栈）。作用域：全页 · 生效时机：立即",
    "schema.item.undoStackSize.label": "撤销栈容量",
    "schema.item.undoStackSize.hint": "可回退的最大步数（仅内存，不落盘）",
    "schema.item.undoStackSize.unit": "步",
    "schema.item.actionToast.label": "操作提示条",
    "schema.item.actionToast.hint": "批量处理 ≥3 个元素时弹一条带「撤销」按钮的提示（单张不弹，避免噪音）。作用域：全页 · 生效时机：立即",
    "schema.item.errorSentinel.label": "误反哨兵",
    "schema.item.errorSentinel.hint": "记录你的手动修正：同一张图 24 小时内被还原 2 次给出说明，同一类元素被还原 3 次提示可一键固化。只记录与提示，不自动写规则。作用域：本站 · 生效时机：立即",
    "schema.item.learnGrading.label": "hits 分级（强 / 弱规则）",
    "schema.item.learnGrading.hint": "默认关。开启后：命中 ≥ 强规则门 的学习规则保持现有优先级；已生效但未达强门的规则降为「弱规则」，只能覆盖像素判定、不再压过内置种子规则。开启会改变既有学习规则的行为，故默认关",
    "schema.item.learnStrongHits.label": "强规则门",
    "schema.item.learnStrongHits.hint": "命中多少次算「强规则」（仅分级开启时有效）",
    "schema.item.learnStrongHits.unit": "次",
    "schema.item.learnDemote.label": "负反馈降级",
    "schema.item.learnDemote.hint": "规则命中后若你手动覆盖该元素：该规则命中数归 1；连续 2 次被覆盖则自动禁用（可在 本站规则 列表里点「恢复」）。只减少错误自动化",
    "schema.item.shapePrior.label": "形状跨站先验",
    "schema.item.shapePrior.hint": "最弱兜底来源（默认关）：某「元素长相」在 ≥N 个不同站点上结论一致时，对新站同形元素直接给出结论。位置在所有种子规则之后、像素判定之前 —— 不是「像素缺失时才生效」，此处如实标注",
    "schema.item.shapeMinHosts.label": "形状先验门",
    "schema.item.shapeMinHosts.hint": "至少几个不同站点结论一致才采用",
    "schema.item.shapeMinHosts.unit": "站",
    "schema.item.calibrateAuto.label": "阈值自校准（自动收紧）",
    "schema.item.calibrateAuto.hint": "按你的手动修正自动收紧本站判定阈值 —— 只会收紧（减少误反）；放松只在面板给建议、需你点按钮。可用上方「恢复本站默认阈值」撤销"
  };

  // src/i18n/zh-CN.js
  var zh_CN_default = {
    ...schema_zh_default,
    "app.name": "智能反色",
    "app.settingsTitle": "智能反色 · 设置",
    "variant.full": "合体",
    "variant.image": "图片",
    "variant.video": "视频",
    "variant.fullLong": "合体版 (full)",
    "variant.imageLong": "图片版 (image)",
    "variant.videoLong": "视频版 (video)",
    "tab.filter": "反色",
    "tab.sites": "本站",
    "tab.more": "更多",
    "tab.site": "本站",
    "tab.global": "全局",
    "tier.basic": "基础设置",
    "tier.all": "全部（含高级）",
    "tier.basicShort": "基础",
    "tier.allShort": "全部",
    "search.placeholder": "搜索设置项（如：白闪、视频、预检、区域、遮罩、定时）",
    "search.panelPlaceholder": "搜索设置区块或关键词",
    "search.ariaLabel": "搜索设置",
    "overview.ariaLabel": "核心定位与能力概览",
    "overview.role.k": "定位与共存",
    "overview.role.v": "媒体反色专精 + 抢先兜底",
    "overview.role.sub": "检测到 Dark Reader / Better Darker Docs 等暗色插件时自动让出页级改色；否则保留抢先黑底兜底。",
    "overview.guard.k": "防白闪与遮罩",
    "overview.guard.sub": "文档黑底与媒体前景压黑占位同步生效，避免白色占位闪屏；判定落定后同帧切换。",
    "overview.guard.media": "文档黑底 + 媒体遮罩",
    "overview.guard.document": "仅文档黑底",
    "overview.guard.off": "已关闭",
    "overview.video.k": "视频防护",
    "overview.video.sub": "WebGL 可读视频同帧零延迟判定；DRM、严格 CORS 与直播流受浏览器限制无法预检未来帧（见 LIMITATIONS.md）。",
    "overview.video.manual": "手动模式",
    "overview.video.sameFrame": "同帧零延迟",
    "overview.video.standard": "常规检测",
    "overview.video.prefetchSuffix": " + 预检",
    "overview.rules.k": "规则机制",
    "overview.rules.v": "通用视觉先验优先",
    "overview.rules.sub": "不再依赖穷举站点决策树；靠像素/几何/语义先验 + 手动点击学习，内置规则仅保留少量硬例外。",
    "options.countAll": "全部 {total} 项",
    "options.countShown": "显示 {shown} / 共 {total} 项",
    "options.groupCount": "{shown} / {total} 项",
    "options.hourFmt": "{hour} 时",
    "options.noteTitle": "说明：",
    "options.noteBody": "默认展示高频「基础设置」，切换到「全部（含高级）」或直接输入关键词即可访问全部参数。本页与页面内面板、工具栏弹窗共用同一份设计 token、控件库与 svi:prefs 存储，任意一处修改会即时同步至已打开页面。浏览器底层硬边界（DRM 加密视频、严格 CORS 视频、直播流、浏览器内部页）已完整公开在仓库 LIMITATIONS.md。",
    "options.emptyQuery": "未找到匹配「{query}」的设置项",
    "options.unimplementedKind": "未实现的控件类型: {kind}（{key}）",
    "options.ruleSelectorRequired": "请先填写元素特征",
    "options.ruleExists": "该元素规则已存在",
    "options.ruleAdded": "元素规则已添加",
    "options.ruleRemoved": "元素规则已删除",
    "options.schemaUnavailable": "设置清单不可用（构建产物缺失）",
    "options.storageUnavailable": "扩展存储不可用（本页需以扩展页方式打开）",
    "options.saveFailedUnavailable": "保存失败：扩展存储不可用",
    "options.savedLocalFallback": "已保存到本地存储（云同步受限）",
    "options.saveFailedAll": "保存失败（云同步受限且本地写入也失败）",
    "status.loading": "读取中…",
    "status.ready": "已就绪",
    "status.readyDefault": "已就绪（未读到已存偏好，按默认值显示）",
    "status.saving": "保存中…",
    "status.saved": "已保存",
    "popup.unavailable": "本页不可用（浏览器内部页面，或内容脚本尚未加载）",
    "popup.presetTitle": "反色预设",
    "popup.softGray": "柔和灰",
    "popup.amoled": "夜间纯黑",
    "popup.policyLabel": "智能图片策略",
    "popup.imgFxLabel": "图片特效模式",
    "popup.imgInvertLabel": "图片反色",
    "popup.scopeBadge": "本站",
    "popup.scopeBadgeTitle": "本站覆盖在生效: 此开关经作用域感知写落到本站（三态卡可显式控制作用域）",
    "popup.hoverLabel": "悬停显示原图",
    "popup.sitePower": "本站反色",
    "popup.sitePowerHint": "停用后本页完全不受影响",
    "popup.sitePowerAria": "本站反色开关",
    "popup.currentSite": "当前站点",
    "popup.listsTitle": "站点名单",
    "popup.siteModeLabel": "管理模式",
    "popup.siteCountsLabel": "名单条目",
    "popup.overriddenLabel": "本站有覆盖",
    "popup.overriddenFmt": "{count} 个站点",
    "popup.listEmpty": "（名单为空，可在设置面板里维护）",
    "popup.countsFmt": "已反色图片 {inverted} · 特效图 {fx} · 背景图 {bginv} · 视频 {video} / 共 {img} 图",
    "popup.siteCountsFmt": "黑名单 {blacklist} · 白名单 {whitelist}",
    "popup.settingsTitle": "设置",
    "popup.openSettings": "打开页面内完整设置面板",
    "popup.openOptions": "打开扩展设置页",
    "popup.resetSite": "清除本站覆盖（回到继承）",
    "popup.resetCleared": "已清除本站覆盖",
    "popup.resetNone": "本站没有覆盖",
    "popup.resetFail": "清除失败（本页不可用）",
    "popup.versionLabel": "扩展版本",
    "popup.variantLabel": "构建变体",
    "popup.fullSettingsLabel": "完整设置项",
    "popup.fullSettingsValue": "基础 / 全部（含搜索）",
    "popup.limitsLabel": "能力边界",
    "popup.limitsValue": "见仓库 LIMITATIONS.md",
    "lang.label": "界面语言",
    "lang.auto": "跟随浏览器",
    "lang.zh": "简体中文",
    "lang.en": "English",
    "empty.search": "未找到匹配的设置项",
    "empty.tier": "当前层级无可显示设置项",
    "ui.offBadge": "已停用 · 点击恢复",
    "ui.offBadgeTitle": "本站反色已停用，点击立即恢复",
    "ui.pillAria": "反色控制面板开关",
    "ui.cardTitle": "智能反色控制",
    "ui.statusInit": "初始化中",
    "ui.closePanel": "关闭面板",
    "ui.close": "关闭",
    "ui.videoOff": "视频:关",
    "ui.videoOn": "视频:开",
    "ui.autoOn": "智能:开",
    "ui.autoOff": "智能:关",
    "ui.imgOn": "图片:开",
    "ui.imgOff": "图片:关",
    "ui.bgOff": "背景:关",
    "ui.bgOn": "背景:开",
    "ui.pip": "画中画",
    "ui.pipTitle": "处理后的画面在画中画窗口播放",
    "ui.openPanel": "打开设置面板",
    "ui.footerVideo": "Alt+I 视频",
    "ui.footerAuto": "Alt+A 智能",
    "ui.footerImg": "Alt+点击 图片",
    "ui.toastImgOn": "本页图片反色已开启",
    "ui.toastImgOff": "本页图片反色已关闭",
    "ui.toastBgOn": "本站背景替换已开启",
    "ui.toastBgOff": "本站背景替换已关闭",
    "ui.toastSiteOn": "本站反色已开启 (热生效)",
    "ui.toastSiteOff": "本站反色已停用 (热生效)",
    "ui.verTitle": "当前运行脚本版本 (与 GreasyFork/GitHub 发布页比对可判断是否旧版)",
    "ui.dockCenter": "居中",
    "ui.dockLeft": "靠左",
    "ui.dockRight": "靠右",
    "ui.perfSample": "探测单次耗时: ~0.003ms",
    "ui.resetDefaults": "恢复默认值",
    "ui.confirmReset": "确认将所有参数恢复为出厂默认值吗？",
    "ui.doneClose": "完成并关闭",
    "ui.toastWidthSaved": "面板宽度已记忆",
    "ui.secAppearanceTitle": "外观与画面",
    "ui.secAppearanceDesc": "整体反色风格与观感微调",
    "ui.secImageTitle": "图片反色",
    "ui.secImageDesc": "决定哪些图片反色以及反色方式",
    "ui.secRegionTitle": "区域反色（部分反色）",
    "ui.secRegionDesc": "按连通区域自动判定哪块该反色；默认全关，关闭时与 v5.0.0 行为完全一致",
    "ui.secVideoTitle": "视频",
    "ui.secVideoDesc": "视频反色引擎与画面调节",
    "ui.secActionsTitle": "元素动作",
    "ui.secActionsDesc": "把插件从「反色器」扩成页面媒体治理层；会改动页面观感的新动作默认关闭",
    "ui.secShieldTitle": "原色屏蔽",
    "ui.secShieldDesc": "这些颜色永不转换",
    "ui.secMediaTitle": "当前页媒体 / 已处理",
    "ui.secMediaDesc": "排查被改动的媒体，并逐项还原或固化规则",
    "ui.toastAnimOn": "动图谱分析已开启",
    "ui.toastAnimOff": "动图谱分析已关闭",
    "ui.toastRegionCorrectOn": "已进入区域纠正模式：点一下切换该区域判定，Esc 退出",
    "ui.toastRegionCorrectSwitchOff": "先打开「区域纠正模式」开关",
    "ui.toastRegionCorrectNoLayer": "当前页还没有挂上区域层的图（先开内核与渲染层）",
    "ui.toastRegionCorrectFail": "进入区域纠正模式失败，请重试",
    "ui.toastRegionCleared": "已清空区域纠正数据",
    "ui.toastRegionRolledBack": "已回滚面积门到默认值",
    "ui.toastFrameSeqOn": "帧序列判定已开启",
    "ui.toastFrameSeqOff": "帧序列判定已关闭（回到单帧判定）",
    "ui.toastFlashWhiteOn": "转场白闪门已开启",
    "ui.toastFlashWhiteOff": "转场白闪门已关闭",
    "ui.toastSameFrameOn": "已开启同帧零延迟判定",
    "ui.toastSameFrameOff": "已关闭同帧零延迟判定",
    "ui.toastSeekMaskOn": "已开启拖动压暗保护",
    "ui.toastSeekMaskOff": "已关闭拖动压暗保护",
    "ui.toastPrefetchOn": "已开启后台流式预检（仅限无 DRM/CORS 可读视频）",
    "ui.toastPrefetchOff": "已关闭后台流式预检",
    "ui.toastHideOn": "元素屏蔽已启用",
    "ui.toastHideOff": "元素屏蔽已关闭（本页标记已拆除）",
    "ui.toastMaskOn": "遮罩已启用",
    "ui.toastMaskOff": "遮罩已关闭（本页遮罩已拆除）",
    "ui.toastMaskCleared": "已清除本页全部遮罩",
    "ui.toastDimOn": "全页压暗已开启",
    "ui.toastDimOff": "全页压暗已关闭",
    "ui.toastPeekOn": "悬停复原已开启",
    "ui.toastPeekOff": "悬停复原已关闭",
    "ui.toastSafeMode": "安全模式：已关闭全部会改动页面观感的动作",
    "ui.toastUndoOn": "撤销已启用",
    "ui.toastUndoOff": "撤销已关闭（撤销栈已清空）",
    "ui.toastActionToastOn": "操作提示条已开启",
    "ui.toastActionToastOff": "操作提示条已关闭",
    "ui.toastSentinelOn": "误反哨兵已开启",
    "ui.toastSentinelOff": "误反哨兵已关闭",
    "ui.toastLearnGradingOn": "hits 分级已开启（弱规则不再压过种子规则）",
    "ui.toastLearnGradingOff": "hits 分级已关闭（回到原优先级）",
    "ui.toastLearnDemoteOn": "负反馈降级已开启",
    "ui.toastLearnDemoteOff": "负反馈降级已关闭",
    "ui.toastShapePriorOn": "形状先验已开启",
    "ui.toastShapePriorOff": "形状先验已关闭",
    "ui.toastCalResetOk": "已恢复本站默认阈值",
    "ui.toastCalResetNone": "本站没有被校准过",
    "ui.toastCalAutoOn": "已开启自动收紧",
    "ui.toastCalAutoOff": "已关闭自动收紧（仅展示建议）",
    "ui.toastCalNone": "当前无需校准（{reason}）",
    "ui.toastCalTighten": "已收紧本站判定阈值",
    "ui.toastCalLoosen": "已放松本站判定阈值",
    "ui.toastCalFail": "校准失败",
    "ui.toastRuleUrlRequired": "请先填入规则包链接",
    "ui.toastRuleUrlInvalid": "请填入 https:// 规则包链接（本地调试允许 127.0.0.1/localhost）",
    "ui.toastRuleFetching": "正在拉取规则包…",
    "ui.toastRuleBadJson": "导入失败: 不是有效 JSON",
    "ui.toastRuleBadPack": "导入失败: 不是有效的规则包",
    "ui.toastRuleMerged": "规则包已合并导入",
    "ui.toastRuleExported": "规则文件已开始下载",
    "ui.toastExportFail": "导出失败",
    "ui.toastExportFailMsg": "导出失败: {msg}",
    "ui.toastImportFailMsg": "导入失败: {msg}",
    "ui.toastImportReadErr": "导入失败: 文件读取或解析错误",
    "ui.toastBackupDownloaded": "备份文件已开始下载",
    "ui.toastBackupImported": "已导入 {count} 个数据项 (部分需刷新页面后生效)",
    "ui.toastBackupBad": "导入失败: 文件内容不是有效的备份数据",
    "ui.confirmClearAll": "确认清空全部本地数据吗？\n(学习规则、时间线记忆与偏好将重置, 早期版本遗留键保留)",
    "ui.toastClearAllDone": "本地数据已清空 (学习数据与时间线已重置)",
    "ui.confirmClearStats": "确认清空本地统计数据吗？(偏好设置不受影响)",
    "ui.toastClearStatsDone": "本地统计已清空",
    "ui.toastBgRescan": "已重扫本页背景",
    "ui.toastBgNotOn": "背景替换未开启",
    "ui.toastMediaCollected": "已采集当前页媒体",
    "ui.toastMediaRefreshed": "已刷新已处理列表",
    "ui.toastRestoredCount": "已还原 {count} 项",
    "ui.toastRestoredNone": "没有可还原的记录",
    "ui.toastSiteImgDisabled": "本站已不再自动反色图片（仍可 Alt+点击单独反色）",
    "ui.toastMediaNoToggle": "该媒体暂不支持切换 (可尝试 定位 后 Alt+点击)",
    "ui.toastPinDisconnected": "该元素已不在页面上，无法固化",
    "ui.toastPinNoSelector": "固化失败：该元素没有可用的选择器",
    "ui.toastPinOk": "已固化「{label}」· 立即生效（可在 本站规则 里删除）",
    "ui.toastPinFail": "固化失败",
    "ui.toastStatsCopied": "统计已复制到剪贴板",
    "ui.toastStatsCopyFail": "复制失败, 请使用下载统计",
    "ui.toastStatsDownloaded": "统计文件已开始下载",
    "ui.toastDownloadFail": "下载失败",
    "ui.info.presets": "预设浅色色卡，点击启用或禁用对应浅色系：",
    "ui.info.fxReplace": "特效以替换图方式呈现：悬停查看原图，Alt+点击临时还原，Alt+Shift+拖拽框选区域。",
    "ui.info.noImageDecoder": "本浏览环境不支持 ImageDecoder，动图将按静态图判定（取当前显示的那一帧）。",
    "ui.info.regionIntro": "一张图里既有该反色的浅底、又有不该动的彩色内容时，整图反色两边都错。本区块是「按区域自动判定」的全部开关。",
    "ui.nav.enterRegionCorrect": "进入区域纠正模式",
    "ui.nav.enterRegionCorrectHint": "自动挑选当前页最大的一张「已挂上区域层」的图进入纠正",
    "ui.btn.add": "添加",
    "ui.empty.noColor": "暂无颜色"
  };

  // src/i18n/schema-en.js
  var schema_en_default = {
    "schema.group.appearance": "Appearance & Visuals",
    "schema.item.presetId.label": "Invert Preset",
    "schema.item.presetId.hint": "Overall color tone",
    "schema.opt.presetId.soft-gray": "Soft Gray",
    "schema.opt.presetId.amoled": "AMOLED Black",
    "schema.opt.presetId.custom": "Custom",
    "schema.item.hoverRestore.label": "Hover to Show Original",
    "schema.item.hoverRestore.hint": "Temporarily show original image on hover and restore inversion on leave",
    "schema.item.brightness.label": "Brightness",
    "schema.item.brightness.hint": "Darkening adjustment after inversion",
    "schema.item.contrast.label": "Contrast",
    "schema.item.contrast.hint": "Crispness of text and lines",
    "schema.item.saturate.label": "Saturation",
    "schema.item.saturate.hint": "Reduce or boost color intensity",
    "schema.item.hueRotate.label": "Hue Rotate",
    "schema.item.hueRotate.hint": "Color spectrum rotation correction",
    "schema.item.hueRotate.unit": "°",
    "schema.item.transitionMs.label": "Transition Duration",
    "schema.item.transitionMs.hint": "Set to 0 ms for instant switching without fade",
    "schema.item.transitionMs.unit": "ms",
    "schema.group.image": "Image Inversion",
    "schema.item.imageInvert.label": "Image Inversion (Master)",
    "schema.item.imageInvert.hint": "Global master toggle; per-site override can negate it. Capsule button and popup checkbox write in scope-aware mode.",
    "schema.item.imagePolicy.label": "Smart Image Policy",
    "schema.item.imagePolicy.hint": "Manual Alt+Click and learned rules always take precedence",
    "schema.opt.imagePolicy.balanced": "Balanced",
    "schema.opt.imagePolicy.balanced.desc": "Inverts article/large images while skipping cover grids and layout shells.",
    "schema.opt.imagePolicy.conservative": "Conservative",
    "schema.opt.imagePolicy.conservative.desc": "Only article context images >= 200 px are considered.",
    "schema.opt.imagePolicy.aggressive": "Aggressive (Default)",
    "schema.opt.imagePolicy.aggressive.desc": "Default. Pixel-analyzes white covers, thumbnails, cards, and article images (closest to early versions).",
    "schema.item.imgGeneralLight.label": "General Light-Background Detection",
    "schema.item.imgGeneralLight.hint": "Automatically detect and invert any high-luminance light-background chart or diagram",
    "schema.item.maskAware.label": "Dark Overlay Awareness",
    "schema.item.maskAware.hint": "Skip inverting images already darkened by an ancestor overlay scrim",
    "schema.item.imgPresets.label": "Preset Light Color Cards",
    "schema.item.imgPresets.hint": "Click to enable or disable target light background colors",
    "schema.item.imgCustomColor.label": "Target Color Picker",
    "schema.item.imgCustomColor.hint": "Click swatch to open color palette",
    "schema.item.imgTolerance.label": "Target Color Tolerance",
    "schema.item.imgTolerance.hint": "Color distance matching range",
    "schema.item.imgLumCutoff.label": "Light Luminance Cutoff",
    "schema.item.imgLumCutoff.hint": "Minimum luminance to classify a background as light",
    "schema.item.imgAreaThreshold.label": "Light Area Threshold",
    "schema.item.imgAreaThreshold.hint": "Minimum light background area ratio to trigger inversion",
    "schema.item.imgAreaThreshold.unit": "%",
    "schema.item.minImgSize.label": "Minimum Content Image Size",
    "schema.item.minImgSize.hint": "Skip icons smaller than this width/height",
    "schema.item.minImgSize.unit": "px",
    "schema.item.imgFxMode.label": "Image FX Mode",
    "schema.item.imgFxMode.hint": "Rendering mode for partial inversion and image effects",
    "schema.opt.imgFxMode.full": "Full Invert",
    "schema.opt.imgFxMode.full.desc": "Standard full-image CSS inversion with hover restore.",
    "schema.opt.imgFxMode.luma": "Luma Invert",
    "schema.opt.imgFxMode.luma.desc": "Invert only bright, low-saturation pixels.",
    "schema.opt.imgFxMode.key": "Key-Color Invert",
    "schema.opt.imgFxMode.key.desc": "Invert only pixels close to the target key color.",
    "schema.opt.imgFxMode.rect": "Region Rect Invert",
    "schema.opt.imgFxMode.rect.desc": "Invert rectangular regions selected via Alt+Shift+Drag.",
    "schema.opt.imgFxMode.grayscale": "Grayscale",
    "schema.opt.imgFxMode.grayscale.desc": "Desaturate the entire image to monochrome.",
    "schema.opt.imgFxMode.sepia": "Sepia",
    "schema.opt.imgFxMode.sepia.desc": "Apply a warm vintage sepia tone.",
    "schema.opt.imgFxMode.brightness": "Brightness Boost",
    "schema.opt.imgFxMode.brightness.desc": "Increase overall image brightness.",
    "schema.opt.imgFxMode.custom": "Custom",
    "schema.opt.imgFxMode.custom.desc": "Process pixels using custom filter parameters.",
    "schema.item.imgFxParams.lumCutoff.label": "Luma Invert · Luminance Cutoff",
    "schema.item.imgFxParams.lumCutoff.hint": "Only invert pixels brighter than this value",
    "schema.item.imgFxParams.satCutoff.label": "Luma Invert · Max Saturation",
    "schema.item.imgFxParams.satCutoff.hint": "Only include pixels below this saturation",
    "schema.item.imgFxParams.keyColor.label": "Key-Color Invert · Target Color",
    "schema.item.imgFxParams.keyColor.hint": "Only invert pixels close to this color",
    "schema.item.imgFxParams.keyTol.label": "Key-Color Invert · Tolerance",
    "schema.item.imgFxParams.keyTol.hint": "Color distance tolerance from target key color",
    "schema.item.animatedDetect.label": "Animated Image Spectrum Analysis",
    "schema.item.animMixedPolicy.label": "Mixed Animated Images",
    "schema.item.animMixedPolicy.hint": "Animations containing both light and dark scenes. CSS filters cannot switch per frame, so keeping original is the safe default.",
    "schema.opt.animMixedPolicy.keep": "Keep Original",
    "schema.opt.animMixedPolicy.keep.desc": "Recommended: avoid half-baked approximations.",
    "schema.opt.animMixedPolicy.majority": "Majority Frame Approx",
    "schema.opt.animMixedPolicy.majority.desc": "Invert the whole animation if most sampled frames are light.",
    "schema.item.animAllLightRatio.label": "All-Light Gate Ratio",
    "schema.item.animAllLightRatio.hint": "Minimum light frame ratio to treat the animation as fully light",
    "schema.item.frameSampleCap.label": "Spectrum Frame Cap",
    "schema.item.frameSampleCap.hint": "Maximum frames to decode (evenly strided across the whole animation)",
    "schema.item.frameSampleCap.unit": "frames",
    "schema.group.region": "Region Inversion",
    "schema.item.regionSegment.label": "Region Segmentation (Kernel)",
    "schema.item.regionSegment.hint": "Classify connected components instead of whole-image inversion; zero work when off",
    "schema.item.regionGridN.label": "Segmentation Grid",
    "schema.item.regionGridN.hint": "Downsampled N×N grid: larger is finer but slower",
    "schema.item.regionGridN.unit": "cells",
    "schema.item.regionMinAreaRatio.label": "Min Component Area",
    "schema.item.regionMinAreaRatio.hint": "Ignore tiny fragments smaller than this area ratio",
    "schema.item.regionMinAreaRatio.unit": "%",
    "schema.item.regionKRects.label": "Vector Rect Cap",
    "schema.item.regionKRects.hint": "Max rectangles for vector fast path; 0 disables rect fast path",
    "schema.item.regionKRects.unit": "rects",
    "schema.item.regionRender.label": "Partial Invert Overlay Layer",
    "schema.item.regionRender.hint": "Render partial inversion via overlay; zero extra DOM nodes when off",
    "schema.item.regionStaticOnly.label": "Static Images Only",
    "schema.item.regionStaticOnly.hint": "Do not mount overlays on video/GIF to avoid mask lag on scene changes",
    "schema.item.regionHeartbeatMs.label": "Mask Heartbeat",
    "schema.item.regionHeartbeatMs.hint": "Mask recomputation interval for video/GIF",
    "schema.item.regionHeartbeatMs.unit": "ms",
    "schema.item.regionOverlayMax.label": "Overlay Limit",
    "schema.item.regionOverlayMax.hint": "Maximum concurrent region overlays",
    "schema.item.regionOverlayMax.unit": "overlays",
    "schema.item.regionCorrect.label": "Region Correction Mode",
    "schema.item.regionCorrect.hint": "Click any connected region to flip its verdict (Esc to exit)",
    "schema.item.regionCalibrate.label": "Auto-Calibrate from Corrections",
    "schema.item.regionCalibrate.hint": "After enough samples, adjust only the min component area ratio",
    "schema.item.regionCalibrateMinSamples.label": "Calibration Sample Gate",
    "schema.item.regionCalibrateMinSamples.hint": "Minimum correction samples before evaluating calibration",
    "schema.item.regionCalibrateMinSamples.unit": "samples",
    "schema.item.regionCalibrateStep.label": "Max Calibration Step",
    "schema.item.regionCalibrateStep.hint": "Maximum area-ratio step per calibration pass",
    "schema.item.regionCalibrateStep.unit": "%",
    "schema.group.video": "Video Inversion",
    "schema.item.autoDetect.label": "Auto Video Inversion Detection",
    "schema.item.autoDetect.hint": 'Same toggle as the capsule "Auto" button; when off, only manual video toggle applies',
    "schema.item.videoFxMode.label": "Video FX Engine",
    "schema.item.videoFxMode.hint": "Rendering path for video inversion",
    "schema.opt.videoFxMode.off": "Off (CSS Filter)",
    "schema.opt.videoFxMode.off.desc": "Standard CSS filter path with best compatibility.",
    "schema.opt.videoFxMode.full": "Full Invert (WebGL)",
    "schema.opt.videoFxMode.full.desc": "GPU-accelerated frame-by-frame full inversion.",
    "schema.opt.videoFxMode.luma": "Luma Invert (WebGL)",
    "schema.opt.videoFxMode.luma.desc": "GPU-accelerated inversion of light pixels only.",
    "schema.opt.videoFxMode.key": "Key-Color Invert (WebGL)",
    "schema.opt.videoFxMode.key.desc": "GPU-accelerated inversion of pixels near key color.",
    "schema.item.sampleIntervalMs.label": "Sampling Interval",
    "schema.item.sampleIntervalMs.hint": "Background probe interval; uses per-frame callback when supported",
    "schema.item.sampleIntervalMs.unit": "ms",
    "schema.item.whiteThreshold.label": "White Background Area Threshold",
    "schema.item.whiteThreshold.hint": "Minimum bright-area ratio to trigger video inversion",
    "schema.item.whiteThreshold.unit": "%",
    "schema.item.lumThreshold.label": "Luminance Threshold",
    "schema.item.lumThreshold.hint": "Minimum luminance for a pixel to count as white background",
    "schema.item.exitHysteresisMs.label": "Exit Hysteresis Delay",
    "schema.item.exitHysteresisMs.hint": "Confirmation delay before exiting inversion on darker scenes",
    "schema.item.exitHysteresisMs.unit": "ms",
    "schema.item.videoTune.enabled.label": "Enable Video Fine-Tuning",
    "schema.item.videoTune.enabled.hint": "Apply brightness/contrast/saturation/warmth/grayscale to all videos; zero overhead when off",
    "schema.item.videoTune.brightness.label": "Video Tune · Brightness",
    "schema.item.videoTune.brightness.hint": "Lower brightness for eye comfort (1 = unchanged)",
    "schema.item.videoTune.contrast.label": "Video Tune · Contrast",
    "schema.item.videoTune.contrast.hint": "Light/dark contrast balance",
    "schema.item.videoTune.saturate.label": "Video Tune · Saturation",
    "schema.item.videoTune.saturate.hint": "Color intensity (0 = monochrome)",
    "schema.item.videoTune.warmth.label": "Video Tune · Warmth",
    "schema.item.videoTune.warmth.hint": "Warm night-reading tint",
    "schema.item.videoTune.grayscale.label": "Video Tune · Grayscale",
    "schema.item.videoTune.grayscale.hint": "Desaturation strength",
    "schema.item.timelineMode.label": "Timeline Memory",
    "schema.item.timelineMode.hint": "Remember inverted segments per video fingerprint to pre-arm on replay",
    "schema.opt.timelineMode.off": "Off",
    "schema.opt.timelineMode.off.desc": "Do not record or replay timeline segments.",
    "schema.opt.timelineMode.reference": "Reference",
    "schema.opt.timelineMode.reference.desc": "Pre-arm automatically while keeping manual control highest priority.",
    "schema.opt.timelineMode.takeover": "Takeover",
    "schema.opt.timelineMode.takeover.desc": "Timeline memory directly controls inversion state.",
    "schema.item.frameSequence.label": "Frame Sequence Decision",
    "schema.item.frameSequence.hint": "Sliding window across recent frames to ignore transition flashes and anticipate scene changes",
    "schema.item.frameWindow.label": "Sequence Window Size",
    "schema.item.frameWindow.hint": "Larger window is steadier but slower (minimum 3 frames to enable both gates)",
    "schema.item.frameWindow.unit": "frames",
    "schema.item.sceneDelta.label": "Scene Jump Gate",
    "schema.item.sceneDelta.hint": "Adjacent-frame white-ratio delta to recognize a scene jump",
    "schema.item.flashWhiteSkip.label": "Skip Transition White Flashes",
    "schema.item.flashWhiteSkip.hint": "Ignore brief 1–2 frame pure-white flashes during transitions",
    "schema.item.videoSameFrameSync.label": "Same-Frame Zero-Latency Sync (WebGL)",
    "schema.item.videoSameFrameSync.hint": "When pixels are readable, judge and invert before presenting the frame to eliminate 1–2 frame white flash",
    "schema.item.videoSwitchCooldownMs.label": "Rapid-Switch Cooldown",
    "schema.item.videoSwitchCooldownMs.hint": "Minimum gap between automatic toggles to prevent flicker (0 = unlimited)",
    "schema.item.videoSwitchCooldownMs.unit": "ms",
    "schema.item.videoSeekMask.label": "Dim While Seeking",
    "schema.item.videoSeekMask.hint": "Temporarily dim video while seeking until first post-seek decision (600 ms safety timeout)",
    "schema.item.videoPrefetchScan.label": "Background Prefetch Scan (Experimental)",
    "schema.item.videoPrefetchScan.hint": "Only for same-origin/CORS-enabled, non-DRM, finite-duration VOD videos; uses extra bandwidth and decoding",
    "schema.group.shield": "Color Shielding",
    "schema.item.shieldColors.label": "Shielded Colors",
    "schema.item.shieldColors.hint": "Original colors listed here are never altered by background replacement or image inversion",
    "schema.item.shieldColors.addLabel": "Add Shield Color",
    "schema.item.shieldColors.emptyText": "No shielded colors yet",
    "schema.group.site": "Site Settings",
    "schema.item.rulesEnabled.label": "Built-in Seed Rules",
    "schema.item.rulesEnabled.hint": "Fallback seed rule library; learned rules always take precedence",
    "schema.item.learnHits.label": "Learning Hit Threshold",
    "schema.item.learnHits.hint": "Auto-apply after this many manual corrections on the same pattern",
    "schema.item.learnHits.unit": "hits",
    "schema.item.elementRules.label": "Element-Level Rules",
    "schema.item.elementRules.hint": "Force invert or protect elements by selector, overriding auto and learned rules (use in-page panel for site-scoped rules)",
    "schema.item.elementRules.addLabel": "Add Rule",
    "schema.item.elementRules.removeLabel": "Remove",
    "schema.item.elementRules.emptyText": "No element rules yet — matching elements will be forced.",
    "schema.fieldOpt.elementRules.scope.all": "All Sites",
    "schema.fieldOpt.elementRules.action.invert": "Force Invert",
    "schema.fieldOpt.elementRules.action.protect": "Keep Original",
    "schema.fieldOpt.elementRules.action.recolor": "Local Recolor",
    "schema.field.elementRules.selector.placeholder": "CSS selector, e.g. .ad-banner",
    "schema.alias.elementRules.pattern.*": "All Sites",
    "schema.alias.elementRules.action.invert": "Invert",
    "schema.alias.elementRules.action.protect": "Protect",
    "schema.alias.elementRules.action.recolor": "Recolor",
    "schema.group.lists": "Site Lists",
    "schema.item.siteMode.label": "Site Activation Mode",
    "schema.item.siteMode.hint": "Control which sites the extension/userscript runs on",
    "schema.opt.siteMode.all": "All Sites",
    "schema.opt.siteMode.all.desc": "Enabled on all sites by default.",
    "schema.opt.siteMode.blacklist": "Blacklist",
    "schema.opt.siteMode.blacklist.desc": "Disabled on listed sites, enabled elsewhere.",
    "schema.opt.siteMode.whitelist": "Whitelist",
    "schema.opt.siteMode.whitelist.desc": "Enabled only on listed sites.",
    "schema.item.siteBlacklist.label": "Blacklist Domains",
    "schema.item.siteBlacklist.hint": "One pattern per line, e.g. *.example.com",
    "schema.item.siteWhitelist.label": "Whitelist Domains",
    "schema.item.siteWhitelist.hint": "One pattern per line",
    "schema.group.theme": "Dynamic Theme & Guard",
    "schema.item.flashGuardLevel.label": "Pre-Load Flash Guard",
    "schema.item.flashGuardLevel.hint": 'Paint dark backdrop at document-start to prevent white flash; "Media Mask" also dims newly inserted media until decided',
    "schema.opt.flashGuardLevel.off": "Off",
    "schema.opt.flashGuardLevel.off.desc": "No pre-load intervention.",
    "schema.opt.flashGuardLevel.document": "Dark Backdrop Only",
    "schema.opt.flashGuardLevel.document.desc": "Document-level dark backdrop only.",
    "schema.opt.flashGuardLevel.media": "Dark Backdrop + Media Mask",
    "schema.opt.flashGuardLevel.media.desc": "Also mask new media with dark placeholder until settled (default).",
    "schema.item.maskPending.label": "Pending Media Mask",
    "schema.item.maskPending.hint": "Mask newly inserted media on high-invert sites until an authoritative verdict arrives (bounded by time, count, and timeout budgets; press Esc to release)",
    "schema.item.maskBudgetMs.label": "Mask Total Time Budget",
    "schema.item.maskBudgetMs.hint": "Release all masks after this budget to avoid stuck dark placeholders",
    "schema.item.maskBudgetMs.unit": "ms",
    "schema.item.maskMaxElements.label": "Mask Element Limit",
    "schema.item.maskMaxElements.hint": "Maximum elements masked simultaneously",
    "schema.item.maskMaxElements.unit": "els",
    "schema.item.siteInvertRate.label": "Site Gate · Historical Invert Rate",
    "schema.item.siteInvertRate.hint": "Sites exceeding this invert rate qualify as high-invert sites for early masking",
    "schema.item.bgTone.label": "Theme Tone",
    "schema.item.bgTone.hint": "Base tone for dynamic backgrounds and borders",
    "schema.opt.bgTone.pure-black": "Pure Black",
    "schema.opt.bgTone.pure-black.desc": "Default tone with maximum contrast.",
    "schema.opt.bgTone.dark-gray": "Dark Gray",
    "schema.opt.bgTone.dark-gray.desc": "Softer dark gray base for long reading sessions.",
    "schema.opt.bgTone.warm-black": "Warm Black",
    "schema.opt.bgTone.warm-black.desc": "Low-temperature warm base for night comfort.",
    "schema.item.bgBrightness.label": "Page Brightness",
    "schema.item.bgBrightness.hint": "Overall brightness multiplier for generated dynamic theme colors",
    "schema.item.bgBrightness.unit": "×",
    "schema.item.bgContrast.label": "Page Contrast",
    "schema.item.bgContrast.hint": "Overall contrast multiplier for generated dynamic theme colors",
    "schema.item.bgContrast.unit": "×",
    "schema.group.readability": "Fonts & Readability",
    "schema.item.fontOverride.label": "Font Override",
    "schema.item.fontOverride.hint": "Force selected font family across the site while preserving code and icon fonts",
    "schema.item.fontFamilyPreset.label": "Font Style",
    "schema.item.fontFamilyPreset.hint": "Font family used when font override is enabled",
    "schema.opt.fontFamilyPreset.sans": "Sans-serif",
    "schema.opt.fontFamilyPreset.sans.desc": "Clean system sans-serif for UI clarity.",
    "schema.opt.fontFamilyPreset.serif": "Serif",
    "schema.opt.fontFamilyPreset.serif.desc": "Classic serif style suited for long reading.",
    "schema.opt.fontFamilyPreset.mono": "Monospace",
    "schema.opt.fontFamilyPreset.mono.desc": "Fixed-width code-style typography.",
    "schema.opt.fontFamilyPreset.rounded": "Rounded",
    "schema.opt.fontFamilyPreset.rounded.desc": "Soft rounded glyphs for gentle reading.",
    "schema.item.textStroke.label": "Text Stroke",
    "schema.item.textStroke.hint": "Add subtle text stroke to boost contrast (0 = off)",
    "schema.item.textStroke.unit": "px",
    "schema.group.schedule": "Schedule Mode",
    "schema.item.scheduleEnabled.label": "Scheduled Enable/Disable",
    "schema.item.scheduleEnabled.hint": "Automatically enable only during configured hours (checked every minute)",
    "schema.item.scheduleStart.label": "Start Hour",
    "schema.item.scheduleStart.hint": "Hour to enter active window",
    "schema.item.scheduleEnd.label": "End Hour",
    "schema.item.scheduleEnd.hint": "Hour to leave active window (may wrap past midnight)",
    "schema.group.actions": "Element Actions & Undo",
    "schema.item.actions.hide.enabled.label": "Element Hide (hide)",
    "schema.item.actions.hide.enabled.hint": "Alt+Shift+Click cycles temporary hide, restore, and permanent hide rule. Alt+Shift+Z restores temporary hides.",
    "schema.item.actions.mask.enabled.label": "Element Mask (mask)",
    "schema.item.actions.mask.enabled.hint": "Alt+M toggles mask on hovered element; hover reveals, Shift+hover permanently removes.",
    "schema.item.maskStyle.label": "Mask Style",
    "schema.item.maskStyle.hint": "Preset for newly added masks (existing masks stay unchanged)",
    "schema.opt.maskStyle.dim": "Dark Dim",
    "schema.opt.maskStyle.dim.desc": "Darken while keeping contours visible.",
    "schema.opt.maskStyle.solid": "Solid Cover",
    "schema.opt.maskStyle.solid.desc": "Completely cover distracting regions.",
    "schema.opt.maskStyle.frost": "Frosted Glass",
    "schema.opt.maskStyle.frost.desc": "Blur while preserving layout blocks.",
    "schema.item.maskHoverOpacity.label": "Hover Reveal Opacity",
    "schema.item.maskHoverOpacity.hint": "Remaining opacity on hover (0 = fully revealed)",
    "schema.item.maskBlur.label": "Frost Blur Radius",
    "schema.item.maskBlur.hint": "Applies only to Frosted Glass style",
    "schema.item.maskBlur.unit": "px",
    "schema.item.actions.dim.enabled.label": "Page Dim (dim)",
    "schema.item.actions.dim.enabled.hint": "Cover page with a non-blocking dimming overlay gentler than inversion",
    "schema.item.pageDimOpacity.label": "Dim Opacity",
    "schema.item.pageDimOpacity.hint": "0 = none, 0.9 = near black (hover reveals temporarily)",
    "schema.item.undoEnabled.label": "Undo Stack (Alt+Z)",
    "schema.item.undoEnabled.hint": "Record automatic decisions in memory so Alt+Z steps them back one by one",
    "schema.item.undoStackSize.label": "Undo Stack Capacity",
    "schema.item.undoStackSize.hint": "Maximum in-memory undo steps",
    "schema.item.undoStackSize.unit": "steps",
    "schema.item.actionToast.label": "Action Toast Bar",
    "schema.item.actionToast.hint": "Show an Undo toast when batch-processing >= 3 elements",
    "schema.item.errorSentinel.label": "Mis-Inversion Sentinel",
    "schema.item.errorSentinel.hint": "Track repeated manual overrides on the same image/class and suggest pinning a rule (never auto-writes)",
    "schema.item.learnGrading.label": "Hit Grading (Strong / Weak Rules)",
    "schema.item.learnGrading.hint": "Off by default. When on, learned rules below the strong threshold only override pixel decisions, not seed rules.",
    "schema.item.learnStrongHits.label": "Strong Rule Gate",
    "schema.item.learnStrongHits.hint": "Hits required to qualify as a strong rule",
    "schema.item.learnStrongHits.unit": "hits",
    "schema.item.learnDemote.label": "Negative-Feedback Demotion",
    "schema.item.learnDemote.hint": "Reset hits to 1 on manual override; disable automatically after 2 consecutive overrides",
    "schema.item.shapePrior.label": "Cross-Site Shape Prior",
    "schema.item.shapePrior.hint": "Weakest fallback (off by default): apply consensus verdict when the same shape matches across >= N sites",
    "schema.item.shapeMinHosts.label": "Shape Prior Site Gate",
    "schema.item.shapeMinHosts.hint": "Minimum distinct sites agreeing on the verdict",
    "schema.item.shapeMinHosts.unit": "sites",
    "schema.item.calibrateAuto.label": "Threshold Auto-Calibration (Tighten Only)",
    "schema.item.calibrateAuto.hint": "Automatically tighten site thresholds from manual corrections to reduce false positives; loosening always asks first"
  };

  // src/i18n/en.js
  var en_default = {
    ...schema_en_default,
    "app.name": "Smart Invert",
    "app.settingsTitle": "Smart Invert · Settings",
    "variant.full": "Full",
    "variant.image": "Image",
    "variant.video": "Video",
    "variant.fullLong": "Full (full)",
    "variant.imageLong": "Image Only (image)",
    "variant.videoLong": "Video Only (video)",
    "tab.filter": "Invert",
    "tab.sites": "Site",
    "tab.more": "More",
    "tab.site": "Site",
    "tab.global": "Global",
    "tier.basic": "Basic",
    "tier.all": "All (Advanced)",
    "tier.basicShort": "Basic",
    "tier.allShort": "All",
    "search.placeholder": "Search settings (e.g. flash, video, prefetch, region, mask, schedule)",
    "search.panelPlaceholder": "Search sections or keywords",
    "search.ariaLabel": "Search settings",
    "overview.ariaLabel": "Core Role and Capability Overview",
    "overview.role.k": "Role & Coexistence",
    "overview.role.v": "Media-First + Proactive Fallback",
    "overview.role.sub": "Yields page-level dark theming when Dark Reader / Better Darker Docs is active; otherwise keeps proactive dark fallback.",
    "overview.guard.k": "Flash Guard & Mask",
    "overview.guard.sub": "Dark root backdrop and brightness-0 media mask prevent white placeholders until decisions settle on the same frame.",
    "overview.guard.media": "Dark Backdrop + Media Mask",
    "overview.guard.document": "Dark Backdrop Only",
    "overview.guard.off": "Off",
    "overview.video.k": "Video Protection",
    "overview.video.sub": "Same-frame WebGL sync for readable video; DRM, strict CORS and live streams cannot be pre-scanned (see LIMITATIONS.md).",
    "overview.video.manual": "Manual Mode",
    "overview.video.sameFrame": "Same-Frame Zero Latency",
    "overview.video.standard": "Standard Detection",
    "overview.video.prefetchSuffix": " + Prefetch",
    "overview.rules.k": "Rule Engine",
    "overview.rules.v": "Generic Visual Priors First",
    "overview.rules.sub": "Relies on pixel/geometry/semantic priors + one-click learning instead of hardcoded site trees.",
    "options.countAll": "All {total} items",
    "options.countShown": "Showing {shown} / {total} items",
    "options.groupCount": "{shown} / {total}",
    "options.hourFmt": "{hour}:00",
    "options.noteTitle": "Note: ",
    "options.noteBody": "High-frequency Basic settings are shown by default. Switch to All (Advanced) or type a keyword to access every setting. This page shares design tokens, controls, and svi:prefs storage with the in-page panel and popup; changes sync immediately to open tabs. Platform limits (DRM, strict CORS, live streams, internal browser pages) are documented in LIMITATIONS.md.",
    "options.emptyQuery": 'No settings match "{query}"',
    "options.unimplementedKind": "Unimplemented control kind: {kind} ({key})",
    "options.ruleSelectorRequired": "Please enter an element selector first",
    "options.ruleExists": "This element rule already exists",
    "options.ruleAdded": "Element rule added",
    "options.ruleRemoved": "Element rule removed",
    "options.schemaUnavailable": "Settings schema unavailable (missing build artifact)",
    "options.storageUnavailable": "Extension storage unavailable (open as an extension page)",
    "options.saveFailedUnavailable": "Save failed: extension storage unavailable",
    "options.savedLocalFallback": "Saved to local storage (sync unavailable)",
    "options.saveFailedAll": "Save failed (both sync and local writes failed)",
    "status.loading": "Loading…",
    "status.ready": "Ready",
    "status.readyDefault": "Ready (using defaults)",
    "status.saving": "Saving…",
    "status.saved": "Saved",
    "popup.unavailable": "Unavailable on this page (internal browser page or script not injected yet)",
    "popup.presetTitle": "Preset",
    "popup.softGray": "Soft Gray",
    "popup.amoled": "AMOLED Black",
    "popup.policyLabel": "Smart Image Policy",
    "popup.imgFxLabel": "Image FX Mode",
    "popup.imgInvertLabel": "Image Inversion",
    "popup.scopeBadge": "Site",
    "popup.scopeBadgeTitle": "Site override active: this toggle writes to the current site scope",
    "popup.hoverLabel": "Hover to Show Original",
    "popup.sitePower": "Enable on this site",
    "popup.sitePowerHint": "Leave this site untouched when disabled",
    "popup.sitePowerAria": "Site power toggle",
    "popup.currentSite": "Current Site",
    "popup.listsTitle": "Site Lists",
    "popup.siteModeLabel": "Activation Mode",
    "popup.siteCountsLabel": "List Entries",
    "popup.overriddenLabel": "Site Overrides",
    "popup.overriddenFmt": "{count} sites",
    "popup.listEmpty": "(Empty — edit lists in the settings panel)",
    "popup.countsFmt": "Inverted {inverted} · FX {fx} · BgImg {bginv} · Video {video} / {img} imgs",
    "popup.siteCountsFmt": "Blacklist {blacklist} · Whitelist {whitelist}",
    "popup.settingsTitle": "Settings",
    "popup.openSettings": "Open in-page settings panel",
    "popup.openOptions": "Open extension settings",
    "popup.resetSite": "Clear site overrides",
    "popup.resetCleared": "Site overrides cleared",
    "popup.resetNone": "No overrides on this site",
    "popup.resetFail": "Clear failed (page unavailable)",
    "popup.versionLabel": "Version",
    "popup.variantLabel": "Variant",
    "popup.fullSettingsLabel": "Full Settings",
    "popup.fullSettingsValue": "Basic / All (with search)",
    "popup.limitsLabel": "Limitations",
    "popup.limitsValue": "See LIMITATIONS.md",
    "lang.label": "Language",
    "lang.auto": "Auto",
    "lang.zh": "简体中文",
    "lang.en": "English",
    "empty.search": "No matching settings found",
    "empty.tier": "No settings in current tier",
    "ui.offBadge": "Disabled · Click to Resume",
    "ui.offBadgeTitle": "Inversion is disabled on this site; click to re-enable",
    "ui.pillAria": "Smart Invert control panel toggle",
    "ui.cardTitle": "Smart Invert Control",
    "ui.statusInit": "Initializing",
    "ui.closePanel": "Close Panel",
    "ui.close": "Close",
    "ui.videoOff": "Video: Off",
    "ui.videoOn": "Video: On",
    "ui.autoOn": "Auto: On",
    "ui.autoOff": "Auto: Off",
    "ui.imgOn": "Image: On",
    "ui.imgOff": "Image: Off",
    "ui.bgOff": "Bg: Off",
    "ui.bgOn": "Bg: On",
    "ui.pip": "PiP",
    "ui.pipTitle": "Play processed video in Picture-in-Picture",
    "ui.openPanel": "Open Settings Panel",
    "ui.footerVideo": "Alt+I Video",
    "ui.footerAuto": "Alt+A Auto",
    "ui.footerImg": "Alt+Click Image",
    "ui.toastImgOn": "Image inversion enabled on this page",
    "ui.toastImgOff": "Image inversion disabled on this page",
    "ui.toastBgOn": "Background replacement enabled on this site",
    "ui.toastBgOff": "Background replacement disabled on this site",
    "ui.toastSiteOn": "Site inversion enabled",
    "ui.toastSiteOff": "Site inversion disabled",
    "ui.verTitle": "Running script version (compare with release page)",
    "ui.dockCenter": "Center",
    "ui.dockLeft": "Left",
    "ui.dockRight": "Right",
    "ui.perfSample": "Probe latency: ~0.003ms",
    "ui.resetDefaults": "Reset Defaults",
    "ui.confirmReset": "Reset all settings to factory defaults?",
    "ui.doneClose": "Done & Close",
    "ui.toastWidthSaved": "Panel width saved",
    "ui.secAppearanceTitle": "Appearance & Visuals",
    "ui.secAppearanceDesc": "Overall inversion style and visual fine-tuning",
    "ui.secImageTitle": "Image Inversion",
    "ui.secImageDesc": "Choose which images to invert and how",
    "ui.secRegionTitle": "Region Inversion (Partial)",
    "ui.secRegionDesc": "Classify connected components automatically; off by default",
    "ui.secVideoTitle": "Video",
    "ui.secVideoDesc": "Video inversion engine and visual adjustments",
    "ui.secActionsTitle": "Element Actions",
    "ui.secActionsDesc": "Page media governance actions (disabled by default)",
    "ui.secShieldTitle": "Color Shielding",
    "ui.secShieldDesc": "Colors listed here are never transformed",
    "ui.secMediaTitle": "Page Media / Processed",
    "ui.secMediaDesc": "Inspect modified media, revert items, or pin rules",
    "ui.toastAnimOn": "Animated spectrum analysis enabled",
    "ui.toastAnimOff": "Animated spectrum analysis disabled",
    "ui.toastRegionCorrectOn": "Region correction active: click a region to flip it (Esc to exit)",
    "ui.toastRegionCorrectSwitchOff": "Enable Region Correction Mode first",
    "ui.toastRegionCorrectNoLayer": "No images with region overlays on this page yet",
    "ui.toastRegionCorrectFail": "Failed to enter region correction mode",
    "ui.toastRegionCleared": "Region correction data cleared",
    "ui.toastRegionRolledBack": "Min area ratio rolled back to default",
    "ui.toastFrameSeqOn": "Frame sequence decision enabled",
    "ui.toastFrameSeqOff": "Frame sequence decision disabled",
    "ui.toastFlashWhiteOn": "Transition flash guard enabled",
    "ui.toastFlashWhiteOff": "Transition flash guard disabled",
    "ui.toastSameFrameOn": "Same-frame zero-latency sync enabled",
    "ui.toastSameFrameOff": "Same-frame zero-latency sync disabled",
    "ui.toastSeekMaskOn": "Seek dim protection enabled",
    "ui.toastSeekMaskOff": "Seek dim protection disabled",
    "ui.toastPrefetchOn": "Background prefetch scan enabled (CORS/non-DRM VOD only)",
    "ui.toastPrefetchOff": "Background prefetch scan disabled",
    "ui.toastHideOn": "Element hide enabled",
    "ui.toastHideOff": "Element hide disabled (markers cleared)",
    "ui.toastMaskOn": "Element mask enabled",
    "ui.toastMaskOff": "Element mask disabled (masks cleared)",
    "ui.toastMaskCleared": "All masks on this page cleared",
    "ui.toastDimOn": "Page dim enabled",
    "ui.toastDimOff": "Page dim disabled",
    "ui.toastPeekOn": "Hover restore enabled",
    "ui.toastPeekOff": "Hover restore disabled",
    "ui.toastSafeMode": "Safe mode: disabled all visual-altering actions",
    "ui.toastUndoOn": "Undo stack enabled",
    "ui.toastUndoOff": "Undo stack disabled and cleared",
    "ui.toastActionToastOn": "Action toast bar enabled",
    "ui.toastActionToastOff": "Action toast bar disabled",
    "ui.toastSentinelOn": "Mis-inversion sentinel enabled",
    "ui.toastSentinelOff": "Mis-inversion sentinel disabled",
    "ui.toastLearnGradingOn": "Hit grading enabled (weak rules yield to seed rules)",
    "ui.toastLearnGradingOff": "Hit grading disabled",
    "ui.toastLearnDemoteOn": "Negative-feedback demotion enabled",
    "ui.toastLearnDemoteOff": "Negative-feedback demotion disabled",
    "ui.toastShapePriorOn": "Cross-site shape prior enabled",
    "ui.toastShapePriorOff": "Cross-site shape prior disabled",
    "ui.toastCalResetOk": "Site thresholds restored to defaults",
    "ui.toastCalResetNone": "No calibration recorded for this site",
    "ui.toastCalAutoOn": "Auto-tighten enabled",
    "ui.toastCalAutoOff": "Auto-tighten disabled (suggestions only)",
    "ui.toastCalNone": "No calibration needed ({reason})",
    "ui.toastCalTighten": "Site thresholds tightened",
    "ui.toastCalLoosen": "Site thresholds loosened",
    "ui.toastCalFail": "Calibration failed",
    "ui.toastRuleUrlRequired": "Please enter a rule pack URL first",
    "ui.toastRuleUrlInvalid": "Please enter an https:// rule pack URL (localhost allowed for dev)",
    "ui.toastRuleFetching": "Fetching rule pack…",
    "ui.toastRuleBadJson": "Import failed: invalid JSON",
    "ui.toastRuleBadPack": "Import failed: invalid rule pack",
    "ui.toastRuleMerged": "Rule pack merged",
    "ui.toastRuleExported": "Rules file download started",
    "ui.toastExportFail": "Export failed",
    "ui.toastExportFailMsg": "Export failed: {msg}",
    "ui.toastImportFailMsg": "Import failed: {msg}",
    "ui.toastImportReadErr": "Import failed: could not read or parse file",
    "ui.toastBackupDownloaded": "Backup download started",
    "ui.toastBackupImported": "Imported {count} entries (some apply after reload)",
    "ui.toastBackupBad": "Import failed: invalid backup file",
    "ui.confirmClearAll": "Clear all local data? (learned rules, timeline memory, and preferences will reset)",
    "ui.toastClearAllDone": "All local data cleared",
    "ui.confirmClearStats": "Clear local statistics? (preferences are kept)",
    "ui.toastClearStatsDone": "Local statistics cleared",
    "ui.toastBgRescan": "Page background rescanned",
    "ui.toastBgNotOn": "Background replacement is not active",
    "ui.toastMediaCollected": "Page media collected",
    "ui.toastMediaRefreshed": "Processed media list refreshed",
    "ui.toastRestoredCount": "Reverted {count} items",
    "ui.toastRestoredNone": "Nothing to revert",
    "ui.toastSiteImgDisabled": "Auto image inversion disabled on this site",
    "ui.toastMediaNoToggle": "This media cannot be toggled directly",
    "ui.toastPinDisconnected": "Element is no longer in the DOM",
    "ui.toastPinNoSelector": "Pin failed: no stable selector available",
    "ui.toastPinOk": 'Pinned "{label}" (manage under Site Rules)',
    "ui.toastPinFail": "Pin failed",
    "ui.toastStatsCopied": "Statistics copied to clipboard",
    "ui.toastStatsCopyFail": "Copy failed; please download statistics instead",
    "ui.toastStatsDownloaded": "Statistics download started",
    "ui.toastDownloadFail": "Download failed",
    "ui.info.presets": "Preset light swatches — click to enable or disable each light color family:",
    "ui.info.fxReplace": "Effects render via replacement image: hover to preview original, Alt+Click to temporarily restore, Alt+Shift+Drag to select a region.",
    "ui.info.noImageDecoder": "ImageDecoder is unavailable in this browser; animated images fall back to single-frame static detection.",
    "ui.info.regionIntro": "When an image contains both light backgrounds and colorful subjects, whole-image inversion gets one side wrong. Configure per-region auto segmentation here.",
    "ui.nav.enterRegionCorrect": "Enter Region Correction Mode",
    "ui.nav.enterRegionCorrectHint": "Automatically selects the largest region-rendered image on this page to correct",
    "ui.btn.add": "Add",
    "ui.empty.noColor": "No colors"
  };

  // src/i18n/index.js
  var LOCALES = Object.freeze({ "zh-CN": zh_CN_default, en: en_default });
  var LOCALE_STORAGE_KEY = "svi:locale";
  var activeLocale = null;
  function normalizeLocale(raw) {
    if (!raw) return null;
    const s = String(raw).toLowerCase();
    if (s === "auto") return null;
    if (s.indexOf("zh") === 0) return "zh-CN";
    if (s.indexOf("en") === 0) return "en";
    return null;
  }
  function getStoredLocalePref() {
    try {
      if (typeof localStorage !== "undefined") {
        return localStorage.getItem(LOCALE_STORAGE_KEY) || "auto";
      }
    } catch {
    }
    return "auto";
  }
  function detectLocale() {
    const saved = normalizeLocale(getStoredLocalePref());
    if (saved) return saved;
    try {
      if (typeof chrome !== "undefined" && chrome.i18n && typeof chrome.i18n.getUILanguage === "function") {
        const hit = normalizeLocale(chrome.i18n.getUILanguage());
        if (hit) return hit;
      }
    } catch {
    }
    try {
      if (typeof navigator !== "undefined") {
        const hit = normalizeLocale(navigator.language || navigator.languages && navigator.languages[0]);
        if (hit) return hit;
      }
    } catch {
    }
    return "zh-CN";
  }
  function getLocale() {
    if (!activeLocale) activeLocale = detectLocale();
    return activeLocale;
  }
  function setLocale(loc) {
    const norm = normalizeLocale(loc);
    activeLocale = norm || detectLocale();
    try {
      if (typeof localStorage !== "undefined") {
        if (loc === "auto" || !norm) localStorage.removeItem(LOCALE_STORAGE_KEY);
        else localStorage.setItem(LOCALE_STORAGE_KEY, norm);
      }
    } catch {
    }
    return activeLocale;
  }
  function interpolate(str, vars) {
    if (!vars || typeof str !== "string") return str;
    return str.replace(/\{([A-Za-z0-9_]+)\}/g, (m, k) => Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k]) : m);
  }
  function t(key, fallback, vars) {
    const loc = getLocale();
    const dict = LOCALES[loc] || zh_CN_default;
    let val;
    if (dict && Object.prototype.hasOwnProperty.call(dict, key)) val = dict[key];
    else if (Object.prototype.hasOwnProperty.call(zh_CN_default, key)) val = zh_CN_default[key];
    else val = fallback !== void 0 ? fallback : key;
    return interpolate(val, vars);
  }
  function tSchemaGroup(group) {
    if (!group) return "";
    return t("schema.group." + group.id, group.title);
  }
  function tSchemaItem(item) {
    if (!item) return item;
    const k = item.key;
    const out = Object.assign({}, item, {
      label: t("schema.item." + k + ".label", item.label),
      hint: item.hint ? t("schema.item." + k + ".hint", item.hint) : "",
      unit: item.unit ? t("schema.item." + k + ".unit", item.unit) : ""
    });
    if (item.addLabel) out.addLabel = t("schema.item." + k + ".addLabel", item.addLabel);
    if (item.removeLabel) out.removeLabel = t("schema.item." + k + ".removeLabel", item.removeLabel);
    if (item.emptyText) out.emptyText = t("schema.item." + k + ".emptyText", item.emptyText);
    if (Array.isArray(item.options)) {
      out.options = item.options.map((o) => {
        const optLabel = t("schema.opt." + k + "." + o[0], o[1]);
        if (o.length >= 3 && o[2]) {
          return [o[0], optLabel, t("schema.opt." + k + "." + o[0] + ".desc", o[2])];
        }
        return [o[0], optLabel];
      });
    }
    if (Array.isArray(item.fields)) {
      out.fields = item.fields.map((f) => {
        const nf = Object.assign({}, f);
        if (f.placeholder) nf.placeholder = t("schema.field." + k + "." + f.key + ".placeholder", f.placeholder);
        if (Array.isArray(f.options)) {
          nf.options = f.options.map((o) => [o[0], t("schema.fieldOpt." + k + "." + f.key + "." + o[0], o[1])]);
        }
        return nf;
      });
    }
    if (Array.isArray(item.display)) {
      out.display = item.display.map((d) => {
        if (!d.alias) return d;
        const na = {};
        for (const [ak, av] of Object.entries(d.alias)) {
          na[ak] = t("schema.alias." + k + "." + d.key + "." + ak, av);
        }
        return Object.assign({}, d, { alias: na });
      });
    }
    return out;
  }
  var _zhToEnMap = null;
  function getZhToEnMap() {
    if (_zhToEnMap) return _zhToEnMap;
    const map = /* @__PURE__ */ new Map();
    const zhAll = DICT["zh-CN"] || {};
    const enAll = DICT.en || {};
    for (const k of Object.keys(zhAll)) {
      const zv = zhAll[k];
      const ev = enAll[k];
      if (typeof zv === "string" && typeof ev === "string" && zv && !map.has(zv)) {
        map.set(zv, ev);
      }
    }
    _zhToEnMap = map;
    return map;
  }
  function tText(text) {
    if (typeof text !== "string" || !text) return text;
    if (getLocale() !== "en") return text;
    const mapped = getZhToEnMap().get(text);
    return mapped !== void 0 ? mapped : text;
  }

  // src/core/ui-controls-schema.js
  /*! v6.4-SETTINGS-SCHEMA-START */
  var SVI_SETTINGS_SCHEMA = [
    { id: "appearance", title: "外观与画面", items: [
      { key: "presetId", tier: "basic", kind: "select", label: "反色预设", hint: "整体配色取向", options: [["soft-gray", "柔和灰"], ["amoled", "夜间纯黑"], ["custom", "自定义"]] },
      { key: "hoverRestore", tier: "basic", kind: "toggle", label: "悬停显示原图", hint: "悬停已反色图片时临时显示原图，移出后恢复反色视图" },
      { key: "brightness", kind: "slider", label: "画面亮度", hint: "反色后的暗化微调", min: 0.5, max: 1.5, step: 0.01, unit: "" },
      { key: "contrast", kind: "slider", label: "画面对比度", hint: "文字线条锐利度", min: 0.5, max: 1.5, step: 0.01, unit: "" },
      { key: "saturate", kind: "slider", label: "色彩饱和度", hint: "消除或保留颜色", min: 0, max: 2, step: 0.01, unit: "" },
      { key: "hueRotate", kind: "slider", label: "色相旋转", hint: "校正颜色谱系", min: 0, max: 360, step: 1, unit: "°" },
      { key: "transitionMs", tier: "basic", kind: "slider", label: "过渡动画时长", hint: "设为 0 毫秒即直接切换无渐变", min: 0, max: 1e3, step: 10, unit: "毫秒" }
      // bgReplace 的全局默认**刻意仍未上设置页**: 面板侧它的唯一入口是胶囊按钮「背景:开/关」三态
      //   (写的是站点覆盖, 不是这个全局键), 而 R1b 的双向断言要求「schema 的键必须在面板里也有落点」
      //   —— 上设置页就等于造出一个面板没有的设置项。这属既有 IA 缺口（全局默认只能靠导入改）,
      //   不属 R2 的面板重建范围, 如实登记在 test.js 例外表里, 不在此处擅自扩范围。
    ] },
    { id: "image", title: "图片反色", items: [
      // 面板**没有**给这个总开关建行：它由面板头部的胶囊快捷按钮「图片:开/关」承载（同一处 state 写点）。
      // 这里补上设置项 —— 标签取自 DEFAULT_PREFS 对该字段的注释，没有自造语义。
      { key: "imageInvert", tier: "basic", kind: "toggle", label: "图片反色（总开关）", hint: "全局总开关，本站覆盖（三态）可单独否决它。面板胶囊按钮 / 弹窗勾选走作用域感知写：常规态就是本开关；本站已被覆盖时它们的开合落在站点作用域" },
      { key: "imagePolicy", tier: "basic", kind: "select", label: "智能图片策略", hint: "手动 Alt+点击 与学习规则始终优先", options: [["aggressive", "激进（默认）", "默认。白底封面、缩略图、卡片与正文均按像素自动反色（最接近早期版本）。"], ["balanced", "平衡", "正文与大图反色，封面网格与页面骨架跳过。"], ["conservative", "保守", "仅正文上下文与不小于 200 像素的大图参与。"]] },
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
      { key: "animAllLightRatio", kind: "slider", label: "全浅判定门", hint: '白帧占比达到此值才算"整段都是浅色动画"', min: 0.6, max: 1, step: 0.05, unit: "" },
      { key: "frameSampleCap", kind: "slider", label: "谱分析帧上限", hint: "最多解多少帧（超出按等间隔抽帧，不是只解开头几帧）", min: 4, max: 200, step: 4, unit: "帧" }
    ] },
    { id: "region", title: "区域反色", items: [
      { key: "regionSegment", kind: "toggle", label: "区域分割（内核）", hint: "按连通区域自动判定，而不是整图一刀切；关闭时零分割调用、零属性写入" },
      { key: "regionGridN", kind: "slider", label: "分割网格", hint: "降采样网格 N×N：越大越细，耗时越高", min: 8, max: 32, step: 1, unit: "格" },
      { key: "regionMinAreaRatio", kind: "slider", label: "最小连通域面积", hint: "小于该占比的碎块不单独处理（保守大块策略）", min: 0.5, max: 20, step: 0.5, unit: "%", scale: 100 },
      { key: "regionKRects", kind: "slider", label: "矢量矩形上限", hint: "矢量快路径的矩形数上限；0 表示只保留退化的零矩形表达", min: 0, max: 8, step: 1, unit: "个" },
      { key: "regionRender", kind: "toggle", label: "部分反色渲染层", hint: "用覆盖层呈现「部分反色」；关闭时零覆盖层、零新增节点" },
      { key: "regionStaticOnly", kind: "toggle", label: "仅静态图", hint: "视频 / GIF 不挂覆盖层，规避场景渐变时的掩码滞后" },
      { key: "regionHeartbeatMs", kind: "slider", label: "掩码心跳", hint: "视频 / GIF 的掩码重算间隔", min: 200, max: 5e3, step: 100, unit: "ms" },
      { key: "regionOverlayMax", kind: "slider", label: "覆盖层上限", hint: "同时存在的覆盖层数量上限", min: 1, max: 50, step: 1, unit: "个" },
      { key: "regionCorrect", kind: "toggle", label: "区域纠正模式", hint: "在已挂上区域层的图上点一下，翻转那一块的判定（Esc 退出）" },
      { key: "regionCalibrate", kind: "toggle", label: "用纠正数据自校准", hint: "累积到足够的纠正样本后，只自动微调「最小连通域面积」这一个参数" },
      { key: "regionCalibrateMinSamples", kind: "slider", label: "累积门（样本数）", hint: "纠正样本达到该数量才评估一次校准", min: 1, max: 50, step: 1, unit: "个" },
      { key: "regionCalibrateStep", kind: "slider", label: "单次调整幅度上限", hint: "每次校准允许的最大步长（面积门占比）", min: 0.1, max: 5, step: 0.1, unit: "%", scale: 100 }
    ] },
    { id: "video", title: "视频反色", items: [
      // 同上：这个总开关在面板里是头部胶囊按钮「智能:开/关」（stateMachine.onUserToggleAuto），没有行定义
      { key: "autoDetect", tier: "basic", kind: "toggle", label: "视频智能自动反色检测", hint: "与面板头部「智能:开/关」胶囊按钮是同一个开关；关闭后不再自动判定视频是否白底，只保留手动「视频:开/关」" },
      { key: "videoFxMode", tier: "basic", kind: "select", label: "视频特效引擎", hint: "决定视频反色的呈现路径", options: [["off", "关闭", "走标准滤镜路径，兼容性最好。"], ["full", "完整反色", "显卡加速逐帧呈现完整反色。"], ["luma", "亮度反色", "显卡加速逐帧仅反色浅色像素。"], ["key", "键色反色", "显卡加速逐帧反色接近键色的像素。"]] },
      { key: "sampleIntervalMs", kind: "slider", label: "检测采样周期", hint: "后台探测频次，支持逐帧检测时自动逐帧", min: 50, max: 2e3, step: 25, unit: "毫秒" },
      { key: "whiteThreshold", kind: "slider", label: "白底面积占比", hint: "触发视频反色的面积阈值", min: 30, max: 95, step: 1, unit: "%" },
      { key: "lumThreshold", kind: "slider", label: "明度判定线", hint: "判定为白底的亮度下限", min: 160, max: 250, step: 1, unit: "" },
      { key: "exitHysteresisMs", kind: "slider", label: "退出防抖延迟", hint: "离开白底画面时的缓冲确认时长", min: 200, max: 5e3, step: 100, unit: "毫秒" },
      { key: "videoTune.enabled", kind: "toggle", label: "启用画面调节", hint: "对所有视频生效：调亮度对比度饱和度暖色黑白，关闭时零开销" },
      { key: "videoTune.brightness", kind: "slider", label: "画面调节 · 亮度", hint: "降低亮度护眼，1 为原样", min: 0.3, max: 1.7, step: 0.01, unit: "" },
      { key: "videoTune.contrast", kind: "slider", label: "画面调节 · 对比度", hint: "画面明暗反差", min: 0.3, max: 1.7, step: 0.01, unit: "" },
      { key: "videoTune.saturate", kind: "slider", label: "画面调节 · 饱和度", hint: "色彩浓淡，0 为黑白感", min: 0, max: 2, step: 0.01, unit: "" },
      { key: "videoTune.warmth", kind: "slider", label: "画面调节 · 暖色", hint: "暖黄夜读色调", min: 0, max: 1, step: 0.05, unit: "" },
      { key: "videoTune.grayscale", kind: "slider", label: "画面调节 · 黑白", hint: "去色程度", min: 0, max: 1, step: 0.05, unit: "" },
      { key: "timelineMode", tier: "basic", kind: "select", label: "时间线记忆", hint: "反色片段按视频指纹记忆，重放时提前布防", options: [["off", "关闭", "不做时间线记忆。"], ["reference", "参考", "自动提前布防，手动操作始终优先。"], ["takeover", "接管", "时间线记忆直接控制反色。"]] },
      { key: "frameSequence", kind: "toggle", label: "帧序列判定", hint: '用最近几帧的滑动窗做判定：① 转场白闪不再误触发反色；② 明确在涨的跨阈帧提前一帧切换（感知上"场景一变颜色就对了"）。关闭则回到单帧判定' },
      { key: "frameWindow", kind: "slider", label: "序列窗帧数", hint: "窗口越大越稳、反应越慢（至少 3 帧才启用两个门）", min: 2, max: 8, step: 1, unit: "帧" },
      { key: "sceneDelta", kind: "slider", label: "场景跃变门", hint: '相邻帧白占比变化超过此值才算"场景变了"（提前切换的依据）', min: 0.1, max: 0.9, step: 0.05, unit: "" },
      { key: "flashWhiteSkip", kind: "toggle", label: "转场白闪不切换", hint: "转场常有一两帧接近纯白：窗口内白帧占比不足时判为闪光，不触发反色（避免一闪一闪）" },
      { key: "videoSameFrameSync", tier: "basic", kind: "toggle", label: "同帧零延迟判定（WebGL）", hint: "视频帧像素可读时，在绘制上屏前同步判定并切换反色，消除 1~2 帧白闪延迟；跨域/DRM 视频自动回退 CSS 路径" },
      { key: "videoSwitchCooldownMs", kind: "slider", label: "连续快切冷却", hint: "自动路径两次反色切换的最短间隔，抑制连续快速切换造成的灰闪/白闪（0 为不限）", min: 0, max: 1e3, step: 20, unit: "ms" },
      { key: "videoSeekMask", tier: "basic", kind: "toggle", label: "拖动进度条瞬时压暗", hint: "seeking 期间临时压暗视频画面，seeked 并完成首帧判定后立即恢复（600ms 硬超时防卡黑）" },
      { key: "videoPrefetchScan", kind: "toggle", label: "后台流式预检（实验）", hint: "仅对同源/放行 CORS、非 DRM、非直播的有限时长视频生效，提前扫描前方窗口写入时间线；会增加额外带宽与解码开销，默认关闭" }
    ] },
    // 原色屏蔽 (v6.4 R2b 补): shieldColors 此前是面板**手写 DOM** 的色卡列表控件,
    //   机械抽取抓不到它 → R2b 起由 SviControls.colorList 承载, 两处同一份形状声明。
    { id: "shield", title: "原色屏蔽", items: [
      { key: "shieldColors", kind: "colorList", label: "屏蔽列表", hint: "加入列表的原始颜色永不转换，背景替换与图片反色都会跳过，适合保护品牌色与警示色", addLabel: "添加屏蔽颜色", emptyText: "暂无屏蔽颜色" }
    ] },
    { id: "site", title: "本站设置", items: [
      { key: "rulesEnabled", kind: "toggle", label: "内置种子规则", hint: "内置站点规则库作为兜底层，学习规则优先于它" },
      { key: "learnHits", kind: "slider", label: "学习命中阈值", hint: "同一特征手动修正达此次数后自动生效", min: 2, max: 6, step: 1, unit: "次" },
      // 元素级规则 (v6.4 R2b 补): 面板侧由 SviControls.listEditor 承载 (此前是手写表单 + 手写列表刷新)。
      //   **作用域差异如实标注**: 面板在本站打开, 故能提供「本站 / 全部站点」两档; 设置页不与任何站点绑定,
      //   因此这里只给「全部站点」一档 —— 本站维度的规则请在页面内面板上、于目标站点添加。
      {
        key: "elementRules",
        kind: "listEditor",
        label: "元素级规则",
        hint: "按元素特征强制反色或保持原色，优先于自动判断与学习规则（本站维度的规则请在目标站点的页面内面板里添加）",
        addLabel: "添加规则",
        removeLabel: "删除",
        emptyText: "暂无元素规则 —— 添加后对匹配元素强制生效。",
        fields: [
          { key: "scope", kind: "select", value: "all", options: [["all", "全部站点"]] },
          { key: "action", kind: "select", value: "invert", options: [["invert", "强制反色"], ["protect", "保持原色"], ["recolor", "局部改色"]] },
          { key: "selector", kind: "text", placeholder: "元素特征，如 .ad-banner" }
        ],
        display: [
          { key: "pattern", cls: "svi-learned-action", alias: { "*": "全部站点" } },
          { key: "selector", cls: "svi-learned-stem", titleKey: "selector" },
          { key: "action", cls: "svi-learned-action", alias: { invert: "反色", protect: "保护", recolor: "改色" }, aliasCls: { protect: "protect", recolor: "recolor" } }
        ]
      }
    ] },
    { id: "lists", title: "站点名单", items: [
      { key: "siteMode", tier: "basic", kind: "select", label: "站点管理模式", hint: "控制脚本在哪些站点生效", options: [["all", "全部启用", "所有站点默认启用。"], ["blacklist", "黑名单", "名单内站点停用，其余站点启用。"], ["whitelist", "白名单", "仅名单内站点启用，其余停用。"]] },
      { key: "siteBlacklist", tier: "basic", kind: "text", label: "黑名单域名", hint: "每行一个，如 *.163.com", rows: 3 },
      { key: "siteWhitelist", tier: "basic", kind: "text", label: "白名单域名", hint: "每行一个", rows: 3 }
    ] },
    { id: "theme", title: "动态主题调节", items: [
      { key: "flashGuardLevel", tier: "basic", kind: "select", label: "加载前保护（防白闪）", hint: "页面起步即铺深色底消除白闪；「元素遮罩」档另对新插入的媒体先深色占位，判定后放行。默认开启，用户脚本与扩展均在 document-start 启动", options: [["off", "关闭", "不做任何加载前介入。"], ["document", "文档黑底", "仅文档级黑底。"], ["media", "文档黑底 + 元素遮罩", "另对新插入的媒体先深色占位，判定后放行（默认）。"]] },
      { key: "maskPending", kind: "toggle", label: "元素遮罩（pending 遮罩）", hint: 'media 档下对"本站已知会反色"的新插入媒体先用深色占住它的位置（不是把它藏起来——藏起来只会露出背后的白底），等判定出结果再放行。临时结论不算数，只有权威结论（或预算兜底）才摘罩；判定失败立即放行原图。三层预算兜底：总时长 / 元素数 / 单元素超时。按 Esc（有东西被遮住时）或点下方按钮可一次性显示全部并暂停本会话' },
      { key: "maskBudgetMs", kind: "slider", label: "遮罩总时长预算", hint: '超过即全部摘罩放行（防"页面一直白/一直黑"）', min: 200, max: 5e3, step: 100, unit: "ms" },
      { key: "maskMaxElements", kind: "slider", label: "遮罩元素数上限", hint: "同时最多遮住多少个元素（超出部分不打标）", min: 1, max: 500, step: 1, unit: "个" },
      { key: "siteInvertRate", kind: "slider", label: "本站启用门 · 历史反色率", hint: "上次在本站的反色率超过此值判定为高反色率站点（首访也会先遮罩避免白色占位）", min: 0.05, max: 0.95, step: 0.05, unit: "" },
      { key: "bgTone", kind: "select", label: "色调", hint: "背景与边框的主题基调", options: [["pure-black", "纯黑", "默认基调，纯黑背景，对比最强。"], ["dark-gray", "深灰", "纯黑抬升为深灰底，长时间阅读更柔和。"], ["warm-black", "暖黑", "低色温暖底，夜间护眼。"]] },
      { key: "bgBrightness", kind: "slider", label: "页面亮度", hint: "动态主题生成配色的整体亮度倍率", min: 0.6, max: 1.4, step: 0.05, unit: "倍" },
      { key: "bgContrast", kind: "slider", label: "页面对比度", hint: "动态主题生成配色的整体对比度倍率", min: 0.7, max: 1.5, step: 0.05, unit: "倍" }
    ] },
    { id: "readability", title: "字体与可读性", items: [
      { key: "fontOverride", tier: "basic", kind: "toggle", label: "字体覆盖", hint: "全站强制使用所选字体，代码块与图标不受影响" },
      { key: "fontFamilyPreset", kind: "select", label: "字体风格", hint: "字体覆盖开启时使用的字体族", options: [["sans", "无衬线", "系统默认无衬线，界面最清晰。"], ["serif", "衬线", "宋体质感，适合长文阅读。"], ["mono", "等宽", "等宽字体，代码风格。"], ["rounded", "圆体", "圆滑字形，柔和护眼。"]] },
      { key: "textStroke", kind: "slider", label: "文字描边", hint: "给正文文字加细描边提升对比，0 为关闭", min: 0, max: 1, step: 0.05, unit: "px" }
    ] },
    { id: "schedule", title: "定时模式", items: [
      { key: "scheduleEnabled", tier: "basic", kind: "toggle", label: "定时启停", hint: "仅在设定时段自动启用反色，时段外自动停用 (每分钟热切换)" },
      // v0.6.15 (design.md D9) 登记: scheduleStart/End 在面板侧是 buildScheduleSection 运行时内联的
      //   0~23 裸 select（非行工厂），设置页侧走 kind:"hour" 同构重建 —— 行为一致、形态分叉，刻意保留。
      { key: "scheduleStart", kind: "hour", label: "开始时刻", hint: "进入启用时段的小时" },
      { key: "scheduleEnd", kind: "hour", label: "结束时刻", hint: "退出启用时段的小时 (可跨零点)" }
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
      { key: "calibrateAuto", kind: "toggle", label: "阈值自校准（自动收紧）", hint: "按你的手动修正自动收紧本站判定阈值 —— 只会收紧（减少误反）；放松只在面板给建议、需你点按钮。可用上方「恢复本站默认阈值」撤销" }
    ] }
    // 数据与备份: （本区块无可直接承载的偏好项）
    // 当前页媒体: （本区块无可直接承载的偏好项）
  ];
  /*! v6.4-SETTINGS-SCHEMA-END */
  /*! v6.4-CONTROLS-START */
  var SviControls = {
    // 基础元素构造器: attrs 支持 class/style/on*/常用属性; children 支持 字符串/节点/数组/null
    h(tag, attrs, ...children) {
      const el = document.createElement(tag);
      if (attrs) {
        for (const key of Object.keys(attrs)) {
          const v = attrs[key];
          if (v == null || v === false) continue;
          if (key === "class") {
            el.className = String(v);
          } else if (key === "style" && typeof v === "string") {
            el.style.cssText = v;
          } else if (key.length > 2 && key.indexOf("on") === 0 && typeof v === "function") {
            el.addEventListener(key.slice(2).toLowerCase(), v);
          } else if (key === "text") {
            el.textContent = String(v);
          } else if (key === "checked" || key === "value" || key === "selected" || key === "disabled") {
            try {
              el[key] = v;
            } catch (e) {
              el.setAttribute(key, String(v));
            }
          } else if (key === "min" || key === "max" || key === "step" || key === "placeholder" || key === "rows" || key === "title" || key === "id" || key === "type" || key === "colspan") {
            el.setAttribute(key, String(v));
          } else {
            el.setAttribute(key, String(v));
          }
        }
      }
      const appendAll = (kids) => {
        for (const c of kids) {
          if (c == null || c === false) continue;
          if (Array.isArray(c)) {
            appendAll(c);
            continue;
          }
          if (typeof c === "string" || typeof c === "number") {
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
      return this.h(
        "div",
        { class: "svi-modal-label-box", style: "width:auto;" },
        this.h("div", { class: "svi-modal-label", text: label }),
        hint ? this.h("div", { class: "svi-modal-hint", text: hint }) : null
      );
    },
    // 区块: 标题行 + 行集合 (sync 收集)
    //   v6.4 R2d: 第 4 个参数是**图标名**(ICONS 的键) —— 区块标题此前带 emoji, 现改为内联 SVG。
    //   图标挂在标题 span **内部的最前**, 故 `.svi-sec-title span` 的 textContent 仍是纯标题文字
    //   (扩展设置页与 E2E 都按这个选择器读标题, SVG 不含文本节点, 不受影响)。
    // 区块标题行 (`.svi-sec-title` 的**唯一构造点**): 标题前可带内联 SVG 图标。
    //   v6.4 R2d: 图标挂在标题 span **内部最前**, 故 `.svi-sec-title span` 的 textContent 仍是纯标题文字
    //   (扩展设置页与 E2E 都按这个选择器读标题; SVG 不含文本节点, 不受影响)。
    sectionTitle(text, iconName) {
      const title = this.h("div", { class: "svi-sec-title" });
      const span = this.h("span", { text: String(text) });
      const ic = iconName ? this.icon(iconName, "", "svi-sec-icon") : null;
      if (ic) span.insertBefore(ic, span.firstChild || null);
      title.appendChild(span);
      return title;
    },
    // 区块: 标题行 + 行集合 (sync 收集); 第 4 个参数是图标名 (见 sectionTitle)
    section(title, hint, id, iconName) {
      const el = this.h("div", { class: "svi-modal-section", id: id || "" });
      const secTitle = this.sectionTitle(title, iconName);
      if (hint) secTitle.appendChild(this.h("span", { text: hint, style: "font-size:10px; color:var(--svi-text-dim);" }));
      el.appendChild(secTitle);
      const syncs = [];
      return {
        el,
        add(row) {
          if (row && row.row) {
            el.appendChild(row.row);
            if (typeof row.sync === "function") syncs.push(row.sync);
          } else if (row && row.nodeType === 1) {
            el.appendChild(row);
          }
          return row;
        },
        syncAll() {
          for (const s of syncs) {
            try {
              s();
            } catch (e) {
            }
          }
        }
      };
    },
    // 开关行
    toggleRow(label, hint, getVal, onSet) {
      const row = this.h("div", { class: "svi-site-check-row" });
      const cb = this.h("input", { type: "checkbox", class: "svi-check" });
      cb.addEventListener("change", () => onSet(cb.checked));
      row.append(this.labelBox(label, hint), cb);
      return {
        row,
        sync() {
          cb.checked = !!getVal();
        }
      };
    },
    // 滑动条 + 数值双向联动行 (v2.0 makeRow 的组件化)
    sliderRow(label, hint, getVal, onSet, min, max, step, unit) {
      const row = this.h("div", { class: "svi-modal-row" });
      const slider = this.h("input", { type: "range", class: "svi-modal-slider", min: String(min), max: String(max), step: String(step) });
      const numInput = this.h("input", { type: "number", class: "svi-modal-num-input", min: String(min), max: String(max), step: String(step) });
      const syncVal = (val, fromSlider) => {
        let n = parseFloat(val);
        if (isNaN(n)) return;
        n = Math.max(min, Math.min(max, n));
        if (!fromSlider) slider.value = String(n);
        numInput.value = String(n);
        onSet(n);
      };
      slider.addEventListener("input", () => syncVal(slider.value, true));
      numInput.addEventListener("input", () => syncVal(numInput.value, false));
      const controls = this.h("div", { class: "svi-modal-controls" }, slider, numInput);
      if (unit) controls.appendChild(this.h("span", { class: "svi-modal-unit", text: unit }));
      row.append(this.labelBox(label, hint), controls);
      return {
        row,
        sync() {
          const v = getVal();
          slider.value = String(v);
          numInput.value = String(v);
        }
      };
    },
    // 下拉选择行 (v3.3: 选项只留短名, 说明经 describe 字段在选项下方动态呈现)
    selectRow(label, hint, options, getVal, onSet) {
      const row = this.h("div", { class: "svi-modal-row" });
      const select = this.h("select", { class: "svi-modal-select" });
      for (const opt of options) {
        const o = this.h("option", { value: opt.v });
        o.textContent = opt.label;
        select.appendChild(o);
      }
      const describe = this.h("div", { class: "svi-row-describe" });
      const syncDescribe = () => {
        const cur = options.find((o) => String(o.v) === String(select.value));
        const text = cur && cur.describe ? cur.describe : "";
        describe.textContent = text;
        describe.style.display = text ? "" : "none";
      };
      select.addEventListener("change", () => onSet(select.value));
      select.addEventListener("change", syncDescribe);
      row.append(this.labelBox(label, hint), select, describe);
      return {
        row,
        select,
        sync() {
          select.value = String(getVal());
          syncDescribe();
        }
      };
    },
    // 色卡网格 (含同步); items: [{id, label, color, dark?}]
    chipRow(items, isActive, onToggle) {
      const grid = this.h("div", { class: "svi-color-chips-grid" });
      const chips = {};
      for (const item of items) {
        const chip = this.h("div", { class: "svi-color-chip" });
        const swatch = this.h("div", {
          class: "svi-color-chip-swatch",
          // 色卡描边走 token (item.color 本身是数据: 它描述被处理的画面, 见 R2c 的判定)
          style: "background: " + (item.color || "#ffffff") + (item.dark ? "; border-color: rgba(var(--svi-white-rgb), 0.3);" : "") + ";"
        });
        const label = this.h("span", { text: item.label });
        const check = this.icon("check", "", "svi-color-chip-check") || this.h("span", { class: "svi-color-chip-check" });
        chip.append(swatch, label, check);
        chip.addEventListener("click", () => onToggle(item.id));
        chips[item.id] = chip;
        grid.appendChild(chip);
      }
      return {
        row: grid,
        chips,
        sync() {
          for (const item of items) {
            if (chips[item.id]) chips[item.id].classList.toggle("active", !!isActive(item.id));
          }
        }
      };
    },
    // 按钮行 buttons: [{label, onClick, primary, danger, block}]
    btnRow(buttons) {
      const row = this.h("div", { class: "svi-btn-row-actions" });
      for (const b of buttons) {
        const btn = this.h("button", {
          class: "svi-mini-btn" + (b.primary ? "" : "") + (b.danger ? " danger" : "")
        });
        const ic = b.icon ? this.icon(b.icon, "", "svi-btn-icon") : null;
        if (ic) btn.appendChild(ic);
        btn.appendChild(this.h("span", { text: String(b.label == null ? "" : b.label) }));
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          b.onClick(e);
        });
        row.appendChild(btn);
      }
      return { row, sync() {
      } };
    },
    // 多行文本输入 (label + hint + textarea)
    textRow(label, hint, value, rows, onInput, placeholder) {
      const row = this.h("div", {});
      if (label) row.appendChild(this.labelBox(label, hint));
      const ta = this.h("textarea", { class: "svi-modal-textarea", rows: String(rows || 3) });
      if (placeholder) ta.placeholder = placeholder;
      ta.addEventListener("change", () => onInput(ta.value));
      row.appendChild(ta);
      return {
        row,
        ta,
        sync() {
          ta.value = value();
        }
      };
    },
    // 提示行 (动态文本走 textContent)
    infoLine(text, cls) {
      text = tText(text);
      const el = this.h("div", { class: cls || "svi-hint-line" });
      el.textContent = String(text == null ? "" : text);
      return {
        row: el,
        el,
        setText(t2) {
          el.textContent = String(t2 == null ? "" : t2);
        },
        sync() {
        }
      };
    },
    // 拾色器行 (label + native color input; v3.3: 色值仅悬浮提示, 界面不显示十六进制)
    pickerRow(label, hint, getVal, onSet) {
      const row = this.h("div", { class: "svi-color-picker-row" });
      const labelBox = this.h(
        "div",
        { class: "svi-color-picker-label" },
        this.h("span", { text: label }),
        hint ? this.h("span", { text: hint, style: "font-size:10px; color:var(--svi-text-dim);" }) : null
      );
      const previewCircle = this.h("div", { class: "svi-color-preview-circle" });
      const previewBox = this.h("div", { class: "svi-color-preview-box" }, previewCircle);
      const native = this.h("input", { type: "color", class: "svi-color-input-native" });
      native.addEventListener("input", () => onSet(native.value));
      const wrap = this.h("div", { class: "svi-color-input-wrap" }, native, previewBox);
      row.append(labelBox, wrap);
      return {
        row,
        native,
        sync() {
          const v = getVal() || "#ffffff";
          native.value = v;
          previewCircle.style.background = v;
          previewBox.title = v.toUpperCase();
        }
      };
    },
    // ---- v6.4 新增控件 (DR 词汇表的其余部分; 三处消费点共用同一 DOM 语义) ----
    //   全部走既有 class 词汇与 token 变量 —— 不在 JS 里写颜色字面量 (那种漂移 test.js 会抓)。
    // 分组卡: 标题 + 描述 + 控件槽 (popup / options 的主要骨架)
    group(title, desc, id) {
      const g = this.section(title, "", id);
      if (desc) g.el.appendChild(this.h("div", { class: "svi-modal-hint", text: desc }));
      return g;
    },
    // 多态开关: 多个互斥档位 (chip 形态)
    multiSwitch(label, hint, options, getVal, onSet) {
      const row = this.h("div", { class: "svi-modal-row" }, this.labelBox(label, hint));
      const wrap = this.h("div", { class: "svi-chip-wrap" });
      const chips = [];
      for (const opt of options) {
        const chip = this.h("button", { type: "button", class: "svi-chip", text: opt.label });
        chip.addEventListener("click", () => {
          onSet(opt.value);
          sync();
        });
        chips.push({ chip, value: opt.value });
        wrap.appendChild(chip);
      }
      const sync = () => {
        const cur = getVal();
        for (const c of chips) c.chip.classList.toggle("active", c.value === cur);
      };
      row.appendChild(wrap);
      sync();
      return { row, sync };
    },
    // 导航按钮 (进入子页 / 打开设置页)
    navButton(label, hint, onClick) {
      const btn = this.h("button", { type: "button", class: "svi-btn svi-btn-nav", text: label });
      btn.addEventListener("click", onClick);
      const row = this.h("div", { class: "svi-modal-row" }, this.labelBox(label, hint), btn);
      return { row, sync: () => {
      } };
    },
    // 重置按钮
    resetButton(label, hint, onReset) {
      const btn = this.h("button", { type: "button", class: "svi-btn svi-btn-reset", text: label });
      btn.addEventListener("click", onReset);
      const row = this.h("div", { class: "svi-modal-row" }, this.labelBox(label, hint), btn);
      return { row, sync: () => {
      } };
    },
    // 折叠面板: 标题行可点, 内容默认收起
    collapsible(title, hint, collapsed) {
      const el = this.h("div", { class: "svi-modal-section svi-collapsible" });
      const head = this.h(
        "div",
        { class: "svi-sec-title svi-collapsible-head" },
        this.h("span", { text: title }),
        hint ? this.h("span", { class: "svi-collapsible-hint", text: hint }) : null
      );
      const body = this.h("div", { class: "svi-collapsible-body" });
      let open = collapsed !== true;
      const apply = () => {
        body.style.display = open ? "" : "none";
        head.classList.toggle("open", open);
      };
      head.addEventListener("click", () => {
        open = !open;
        apply();
      });
      apply();
      el.appendChild(head);
      el.appendChild(body);
      const syncs = [];
      return {
        el,
        add(row) {
          if (row && row.row) {
            body.appendChild(row.row);
            if (typeof row.sync === "function") syncs.push(row.sync);
          } else if (row && row.nodeType === 1) {
            body.appendChild(row);
          }
          return row;
        },
        syncAll() {
          for (const f of syncs) {
            try {
              f();
            } catch (e) {
            }
          }
        },
        setOpen(v) {
          open = !!v;
          apply();
        }
      };
    },
    // 消息条 (诊断 / 提示; 三种语义色由 token 提供)
    messageBar(text, kind) {
      const k = kind === "error" ? "error" : kind === "warn" ? "warn" : kind === "ok" ? "ok" : "info";
      return this.h("div", { class: "svi-msg svi-msg-" + k, text });
    },
    // 复选行 (checkbox; 与开关语义不同: 可多选、无即时副作用)
    checkRow(label, hint, getVal, onSet) {
      const box = this.h("input", { type: "checkbox", class: "svi-check" });
      const setVal = () => {
        box.checked = getVal() === true;
      };
      box.addEventListener("change", () => onSet(box.checked));
      setVal();
      const row = this.h("div", { class: "svi-modal-row" }, this.labelBox(label, hint), box);
      return { row, sync: setVal };
    },
    // 颜色选择: 原生取色器 + 十六进制输入 (与既有 pickerRow 同源, 供 popup/options 复用)
    colorPicker(label, hint, getVal, onSet) {
      return this.pickerRow(label, hint, getVal, onSet);
    },
    // 快捷键录入: 聚焦后按组合键即录 (不引入任何绘制手势)
    shortcutRow(label, hint, getVal, onSet) {
      const input = this.h("input", { type: "text", class: "svi-input svi-shortcut", readonly: "readonly" });
      const setVal = () => {
        input.value = String(getVal() || "");
      };
      input.addEventListener("keydown", (ev) => {
        try {
          ev.preventDefault();
          const parts = [];
          if (ev.ctrlKey) parts.push("Ctrl");
          if (ev.altKey) parts.push("Alt");
          if (ev.shiftKey) parts.push("Shift");
          const k = ev.key && ev.key.length === 1 ? ev.key.toUpperCase() : ev.key;
          if (k && ["Control", "Alt", "Shift", "Meta"].indexOf(k) < 0) parts.push(k);
          if (!parts.length) return;
          onSet(parts.join("+"));
          setVal();
        } catch (e) {
        }
      });
      setVal();
      const row = this.h("div", { class: "svi-modal-row" }, this.labelBox(label, hint), input);
      return { row, sync: setVal };
    },
    // ---- v6.4 R2b 新增控件 (面板「自建 DOM」区收口所需的两类 + 图标) ----
    // 内联图标: 一律 SVG + fill:currentColor (颜色随 token / 继承色走, 不用 emoji 字形)。
    //   模板是**冻结的静态常量** (无插值 → 不构成注入面); 图标名不认识时返回 null,
    //   由调用点决定降级 (绝不抛异常 —— 一个缺失的图标不该让整块面板构建失败)。
    icon(name, title, cls) {
      const svg = this.ICONS ? this.ICONS[name] : null;
      if (!svg) return null;
      const span = this.h("span", { class: cls ? "svi-icon " + cls : "svi-icon", title: title || "" });
      try {
        const NS = "http://www.w3.org/2000/svg";
        const svgEl = document.createElementNS(NS, "svg");
        const openTag = svg.match(/<svg\s+([^>]*)>/i);
        if (openTag) {
          for (const m of openTag[1].matchAll(/([\w:-]+)="([^"]*)"/g)) {
            svgEl.setAttribute(m[1], m[2]);
          }
        }
        for (const m of svg.matchAll(/<(path|circle|rect|line|polyline|polygon)\s+([^>]*?)\s*\/?>(?:<\/\1>)?/gi)) {
          const child = document.createElementNS(NS, m[1].toLowerCase());
          for (const a of m[2].matchAll(/([\w:-]+)="([^"]*)"/g)) {
            child.setAttribute(a[1], a[2]);
          }
          svgEl.appendChild(child);
        }
        if (svgEl.childNodes.length) {
          span.appendChild(svgEl);
          return span;
        }
      } catch (e) {
      }
      try {
        span.innerHTML = svg;
      } catch (e) {
      }
      return span;
    },
    // 颜色列表 (色卡增删): getList → ['#rrggbb', ...]; onChange(nextArray) 收**整份新列表**。
    //   为什么收整份而不是「增一项 / 删一项」: 两个动作都落在同一个存储键上, 且都要触发一次重扫,
    //   让调用点自己决定怎么持久化 (面板 = savePrefs + 重扫; 设置页 = 写 prefs)。
    //   控件只负责「把列表画出来 + 把用户的新列表交回去」(与其余行工厂同一种 {row, sync} 契约)。
    colorList(label, hint, getList, onChange, opts) {
      label = tText(label);
      hint = tText(hint);
      const o = opts || {};
      const addLabel = tText(o.addLabel || "添加");
      const emptyText = tText(o.emptyText || "暂无颜色");
      const read = () => {
        const v = getList();
        return Array.isArray(v) ? v.slice() : [];
      };
      const box = this.h("div", { class: "svi-color-list" });
      const native = this.h("input", { type: "color", class: "svi-color-input-native", value: o.value || "#ffffff" });
      const previewCircle = this.h("div", { class: "svi-color-preview-circle" });
      previewCircle.style.background = native.value;
      native.addEventListener("input", () => {
        previewCircle.style.background = native.value;
      });
      const wrap = this.h(
        "div",
        { class: "svi-color-input-wrap" },
        native,
        this.h("div", { class: "svi-color-preview-box" }, previewCircle)
      );
      const addBtn = this.h("button", { class: "svi-mini-btn", text: addLabel });
      const form = this.h(
        "div",
        { class: "svi-color-picker-row" },
        this.h("div", { class: "svi-color-picker-label" }, this.h("span", { text: addLabel })),
        this.h("div", { class: "svi-color-picker-controls" }, wrap, addBtn)
      );
      const row = this.h("div", { class: "svi-modal-row" }, this.labelBox(label, hint), box, form);
      const render = () => {
        box.textContent = "";
        const cur = read();
        if (!cur.length) {
          box.appendChild(this.h("div", { class: "svi-hint-line", text: emptyText }));
          return;
        }
        cur.forEach((hex, idx) => {
          const hexText = String(hex);
          const dot = this.h("span", { class: "svi-color-dot" });
          if (/^#[0-9a-fA-F]{6}$/.test(hexText)) dot.style.backgroundColor = hexText;
          const x = this.icon("close", "移除", "svi-shield-x") || this.h("span", { class: "svi-shield-x", text: "移除" });
          x.addEventListener("click", () => {
            const next = read();
            next.splice(idx, 1);
            onChange(next);
            render();
          });
          box.appendChild(this.h("span", { class: "svi-shield-chip" }, dot, this.h("span", { text: hexText }), x));
        });
      };
      addBtn.addEventListener("click", () => {
        const hex = String(native.value || "");
        const cur = read();
        if (!/^#[0-9a-fA-F]{6}$/.test(hex) || cur.indexOf(hex) >= 0) return;
        onChange(cur.concat(hex));
        render();
      });
      render();
      return { row, sync: render };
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
      const box = this.h("div", { class: "svi-list-box" });
      const inputs = {};
      const inputOrder = [];
      const form = this.h("div", { class: s.formCls || "svi-er-form" });
      for (const f of fields) {
        if (f.kind === "select") {
          const sel = this.h("select", { class: "svi-modal-select" });
          const opts = Array.isArray(f.options) ? f.options : [];
          for (const opt of opts) sel.appendChild(this.h("option", { value: opt[0], text: opt[1] }));
          sel.value = f.value != null ? String(f.value) : String((opts[0] || [""])[0]);
          inputs[f.key] = sel;
          inputOrder.push(f.key);
          form.appendChild(sel);
        } else {
          const inp = this.h("input", { type: "text", class: "svi-modal-text", placeholder: f.placeholder || "" });
          inputs[f.key] = inp;
          inputOrder.push(f.key);
          form.appendChild(inp);
        }
      }
      const addBtn = this.h("button", { class: "svi-mini-btn", text: s.addLabel || "添加" });
      form.appendChild(addBtn);
      const row = this.h("div", { class: "svi-modal-row" }, this.labelBox(label, hint), box, form);
      const render = () => {
        box.textContent = "";
        const cur = read();
        if (!cur.length) {
          box.appendChild(this.h("div", { class: "svi-hint-line", text: s.emptyText || "暂无条目" }));
          return;
        }
        cur.forEach((item, idx) => {
          const line = this.h("div", { class: "svi-learned-row" });
          for (const seg of display) {
            const raw = String(item && item[seg.key] != null ? item[seg.key] : "");
            const aliasMap = seg.alias || {};
            const clsMap = seg.aliasCls || {};
            const text = Object.prototype.hasOwnProperty.call(aliasMap, raw) ? aliasMap[raw] : raw;
            const el = this.h("span", { class: (seg.cls || "") + (clsMap[raw] ? " " + clsMap[raw] : ""), text });
            if (seg.titleKey) el.title = String(item && item[seg.titleKey] || "");
            line.appendChild(el);
          }
          const del = this.h("button", { class: "svi-mini-btn danger", text: s.removeLabel || "删除" });
          del.addEventListener("click", (ev) => {
            ev.stopPropagation();
            if (s.onRemove) s.onRemove(idx);
            render();
          });
          line.appendChild(del);
          box.appendChild(line);
        });
      };
      addBtn.addEventListener("click", () => {
        const values = {};
        for (const key of inputOrder) values[key] = String(inputs[key].value == null ? "" : inputs[key].value);
        if (s.onAdd && s.onAdd(values) === false) return;
        for (const key of inputOrder) {
          if (String(inputs[key].tagName || "").toLowerCase() === "input") inputs[key].value = "";
        }
        render();
      });
      render();
      return { row, sync: render };
    }
  };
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
    clock: '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><circle cx="8" cy="8" r="6" stroke="currentColor" stroke-width="1.4" fill="none"/><path d="M8 4.3 V8.2 L10.7 10" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>'
  });
  /*! v6.4-CONTROLS-END */

  // src/core/ui-controller.js
  var UIController = class {
    constructor() {
      this.stateMachine = null;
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
      this.shieldCtl = null;
      this.elementRulesCtl = null;
      this.statsGrid = null;
      this.rowSyncs = [];
      this.bound = false;
      this.siteOff = false;
      this.activeTab = "site";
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
      if (this.root) return;
      this.root = document.createElement("div");
      this.root.className = "svi-capsule-root";
      this.offBadge = document.createElement("button");
      this.offBadge.className = "svi-off-badge";
      this.offBadge.appendChild(SviControls.icon("power", "", "svi-btn-icon"));
      this.offBadge.appendChild(SviControls.h("span", { text: t("ui.offBadge", "已停用 · 点击恢复") }));
      this.offBadge.title = t("ui.offBadgeTitle", "本站反色已停用，点击立即恢复");
      this.offBadge.addEventListener("click", (e) => {
        e.stopPropagation();
        this.setSitePower(true);
      });
      this.pill = document.createElement("button");
      this.pill.type = "button";
      this.pill.className = "svi-trigger-pill";
      this.pill.setAttribute("aria-label", t("ui.pillAria", "反色控制面板开关"));
      this.dot = document.createElement("div");
      this.dot.className = "svi-status-dot";
      this.pill.appendChild(this.dot);
      this.panel = document.createElement("div");
      this.panel.className = "svi-panel-card";
      const header = document.createElement("div");
      header.className = "svi-card-header";
      const title = document.createElement("span");
      title.textContent = t("ui.cardTitle", "智能反色控制");
      this.statusBadge = document.createElement("span");
      this.statusBadge.className = "svi-card-status-badge";
      this.statusBadge.textContent = t("ui.statusInit", "初始化中");
      this.cardCloseBtn = document.createElement("button");
      this.cardCloseBtn.type = "button";
      this.cardCloseBtn.className = "svi-card-close";
      this.cardCloseBtn.setAttribute("data-svi-close", "");
      this.cardCloseBtn.title = t("ui.closePanel", "关闭面板");
      this.cardCloseBtn.appendChild(SviControls.icon("close", "", "svi-close-icon"));
      this.cardCloseBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        this.togglePanel(false);
      });
      const headerRight = document.createElement("span");
      headerRight.className = "svi-card-header-right";
      headerRight.append(this.statusBadge, this.cardCloseBtn);
      header.append(title, headerRight);
      const btnRow = document.createElement("div");
      btnRow.className = "svi-btn-row svi-btn-row-4";
      this.invertBtn = document.createElement("button");
      this.invertBtn.className = "svi-action-btn";
      this.invertBtn.textContent = t("ui.videoOff", "视频:关");
      this.invertBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        if (this.stateMachine) this.stateMachine.onUserToggleInvert();
      });
      this.autoBtn = document.createElement("button");
      this.autoBtn.className = "svi-action-btn";
      this.autoBtn.textContent = t("ui.autoOn", "智能:开");
      this.autoBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        if (this.stateMachine) this.stateMachine.onUserToggleAuto();
      });
      this.imgBtn = document.createElement("button");
      this.imgBtn.className = "svi-action-btn";
      this.imgBtn.textContent = t("ui.imgOn", "图片:开");
      this.imgBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        const imgOnNow = !!state.imageInvert && getSiteProfile().imageInvert !== false;
        this.setImagesEffective(!imgOnNow);
      });
      this.bgBtn = document.createElement("button");
      this.bgBtn.className = "svi-action-btn";
      this.bgBtn.textContent = t("ui.bgOff", "背景:关");
      this.bgBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        this.toggleSiteBgReplace();
      });
      btnRow.append(this.invertBtn, this.autoBtn, this.imgBtn, this.bgBtn);
      if (typeof document !== "undefined" && document.pictureInPictureEnabled) {
        this.pipBtn = document.createElement("button");
        this.pipBtn.className = "svi-pip-btn";
        this.pipBtn.textContent = t("ui.pip", "画中画");
        this.pipBtn.title = t("ui.pipTitle", "处理后的画面在画中画窗口播放");
        this.pipBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          const vfx = window.__svi && window.__svi.engines ? window.__svi.engines.videoFx : null;
          if (vfx) vfx.openPiP();
        });
        btnRow.appendChild(this.pipBtn);
      }
      const presetRow = document.createElement("div");
      presetRow.className = "svi-preset-row";
      Object.values(PRESETS).forEach((p) => {
        const btn = document.createElement("button");
        btn.className = "svi-preset-btn";
        btn.textContent = p.name;
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          if (this.stateMachine) this.stateMachine.onUserSelectPreset(p.id);
        });
        this.presetBtns[p.id] = btn;
        presetRow.appendChild(btn);
      });
      const modalBtn = document.createElement("button");
      modalBtn.className = "svi-open-modal-btn";
      modalBtn.appendChild(SviControls.icon("gear", "", "svi-btn-icon"));
      modalBtn.appendChild(SviControls.h("span", { text: t("ui.openPanel", "打开设置面板") }));
      modalBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        this.openSettingsModal();
      });
      const footer = document.createElement("div");
      footer.className = "svi-card-footer";
      footer.append(
        SviControls.h("span", { text: t("ui.footerVideo", "Alt+I 视频") }),
        SviControls.h("span", { text: t("ui.footerAuto", "Alt+A 智能") }),
        SviControls.h("span", { text: t("ui.footerImg", "Alt+点击 图片") })
      );
      this.panel.append(header, btnRow, presetRow, modalBtn, footer);
      this.root.append(this.pill, this.panel, this.offBadge);
      try {
        const host = document.body || document.documentElement;
        if (host) host.appendChild(this.root);
        whenBodyReady(() => {
          try {
            if (this.root && document.body && this.root.parentNode !== document.body) document.body.appendChild(this.root);
          } catch (e) {
          }
        });
      } catch (e) {
      }
      this.pill.addEventListener("click", (e) => {
        e.stopPropagation();
        if (this.siteOff) {
          this.setSitePower(true);
          return;
        }
        this.togglePanel();
      });
      document.addEventListener("click", (e) => {
        if (!this.root.contains(e.target)) {
          this.panel.classList.remove("show");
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
      const siteForced = !!(ov && ov.imageInvert !== void 0);
      const globalOn = state.imageInvert !== false;
      const effNow = globalOn && (!siteForced || ov.imageInvert !== false);
      if (effNow === desiredOn) return;
      if (desiredOn) {
        if (!globalOn) {
          state.imageInvert = true;
          savePrefs();
        }
        if (siteForced && ov.imageInvert === false) {
          delete ov.imageInvert;
          if (!Object.keys(ov).length) delete state.siteOverrides[host];
          savePrefs();
        }
      } else if (siteForced && ov.imageInvert !== false) {
        ov.imageInvert = false;
        savePrefs();
      } else if (!siteForced && globalOn) {
        state.imageInvert = false;
        savePrefs();
      }
      updateImageFilterCss();
      try {
        window.__svi_image_engine && window.__svi_image_engine.clearCacheAndRescan();
      } catch (e) {
      }
      this.syncVisuals();
      if (this.capCards) this.refreshCapCards();
      showToast(desiredOn ? t("ui.toastImgOn", "本页图片反色已开启") : t("ui.toastImgOff", "本页图片反色已关闭"));
    }
    toggleSiteBgReplace() {
      const host = profileKey();
      const profile = getSiteProfile();
      const ov = state.siteOverrides[host] || (state.siteOverrides[host] = {});
      ov.bgReplace = !profile.bgReplace;
      savePrefs();
      applyPageDarkForSite(ov.bgReplace);
      this.syncVisuals();
      showToast(ov.bgReplace ? t("ui.toastBgOn", "本站背景替换已开启") : t("ui.toastBgOff", "本站背景替换已关闭"));
    }
    // ==========================================
    // 高级设置模态窗口 (全部区块经 ui 组件库构建; v3.3 信息架构重排)
    // 顺序: 外观与画面 → 图片反色 → 视频 → 站点与规则 → 颜色保护 → 当前页媒体 → 数据与备份 → 操作技巧
    // ==========================================
    buildSettingsModal() {
      this.modalMask = document.createElement("div");
      this.modalMask.className = "svi-modal-mask";
      const win = document.createElement("div");
      win.className = "svi-modal-window";
      this.modalWindow = win;
      const header = document.createElement("div");
      header.className = "svi-modal-header";
      const _mt = document.createElement("div");
      _mt.className = "svi-modal-title";
      _mt.appendChild(document.createElement("span"));
      const _mc = document.createElement("button");
      _mc.className = "svi-modal-close";
      _mc.setAttribute("data-svi-close", "");
      header.appendChild(_mt);
      header.appendChild(_mc);
      try {
        const tSpan = header.querySelector(".svi-modal-title span");
        if (tSpan) tSpan.textContent = t("app.name", "智能反色");
        const tIcon = SviControls.icon("bolt", "", "svi-title-icon");
        if (tSpan && tIcon) tSpan.insertBefore(tIcon, tSpan.firstChild);
        const cBtn = header.querySelector(".svi-modal-close");
        if (cBtn) cBtn.title = t("ui.close", "关闭");
        const cIcon = SviControls.icon("close", "", "svi-close-icon");
        if (cBtn && cIcon) cBtn.appendChild(cIcon);
      } catch (e) {
      }
      try {
        const titleEl = header.querySelector(".svi-modal-title");
        const verEl = document.createElement("span");
        verEl.className = "svi-modal-ver";
        verEl.textContent = "v" + SCRIPT_VERSION;
        verEl.title = t("ui.verTitle", "当前运行脚本版本 (与 GreasyFork/GitHub 发布页比对可判断是否旧版)");
        titleEl.appendChild(verEl);
      } catch (e) {
      }
      header.querySelector(".svi-modal-close").addEventListener("click", () => {
        this.closeSettingsModal();
      });
      this.layoutBtns = {};
      const layoutSwitch = document.createElement("div");
      layoutSwitch.className = "svi-layout-switch";
      for (const [key, label] of [["center", t("ui.dockCenter", "居中")], ["left", t("ui.dockLeft", "靠左")], ["right", t("ui.dockRight", "靠右")]]) {
        const b = document.createElement("button");
        b.className = "svi-layout-btn";
        b.textContent = label;
        b.addEventListener("click", () => {
          state.settingsLayout = key;
          savePrefs();
          this.applySettingsLayout();
        });
        this.layoutBtns[key] = b;
        layoutSwitch.appendChild(b);
      }
      header.insertBefore(layoutSwitch, header.querySelector(".svi-modal-close"));
      const body = document.createElement("div");
      body.className = "svi-modal-body";
      body.appendChild(this.buildPowerBanner());
      const tabsBar = document.createElement("div");
      tabsBar.className = "svi4-tabs";
      const sitePanel = document.createElement("div");
      sitePanel.className = "svi4-panel";
      const globalPanel = document.createElement("div");
      globalPanel.className = "svi4-panel";
      const mkTab = (key, label) => {
        const b = document.createElement("button");
        b.className = "svi4-tab";
        b.textContent = label;
        b.addEventListener("click", () => this.switchTab(key));
        this.tabBtns[key] = b;
        tabsBar.appendChild(b);
      };
      mkTab("site", t("tab.site", "本站"));
      mkTab("global", t("tab.global", "全局"));
      sitePanel.appendChild(this.buildSiteSection());
      sitePanel.appendChild(this.buildMediaSection());
      const panelToolbar = document.createElement("div");
      panelToolbar.className = "svi4-toolbar";
      const tierGroup = document.createElement("div");
      tierGroup.className = "svi4-tier-group";
      const tierBasic = document.createElement("button");
      tierBasic.type = "button";
      tierBasic.className = "svi4-tier-btn";
      tierBasic.textContent = t("tier.basicShort", "基础");
      const tierAll = document.createElement("button");
      tierAll.type = "button";
      tierAll.className = "svi4-tier-btn active";
      tierAll.textContent = t("tier.allShort", "全部");
      tierGroup.append(tierBasic, tierAll);
      const panelSearch = document.createElement("input");
      panelSearch.type = "search";
      panelSearch.className = "svi4-search";
      panelSearch.placeholder = t("search.panelPlaceholder", "搜索设置区块或关键词");
      panelSearch.setAttribute("aria-label", t("search.ariaLabel", "搜索设置"));
      const langSel = document.createElement("select");
      langSel.className = "svi4-lang-select";
      langSel.setAttribute("aria-label", t("lang.label", "界面语言"));
      for (const [lv, ll] of [["auto", t("lang.auto", "跟随浏览器")], ["zh-CN", t("lang.zh", "简体中文")], ["en", t("lang.en", "English")]]) {
        const opt = document.createElement("option");
        opt.value = lv;
        opt.textContent = ll;
        langSel.appendChild(opt);
      }
      langSel.value = getStoredLocalePref();
      langSel.addEventListener("change", () => {
        setLocale(langSel.value);
        try {
          const oldMask = this.modalMask;
          if (oldMask && oldMask.parentNode) oldMask.parentNode.removeChild(oldMask);
          this.modalMask = null;
          this.openSettingsModal();
        } catch (e) {
        }
      });
      panelToolbar.append(tierGroup, panelSearch, langSel);
      globalPanel.appendChild(panelToolbar);
      const globalSections = [
        [this.buildAppearanceSection(), "basic"],
        [this.buildImageSection(), "basic"],
        [this.buildRegionSection(), "advanced"],
        // v6.6: 区域反色 (自动部分反色内核 v6-1/2/3)
        [this.buildVideoSection(), "basic"],
        [this.buildActionsSection(), "advanced"],
        // v5.0: 元素动作
        [this.buildReadabilitySection(), "advanced"],
        [this.buildDynamicThemeSection(), "basic"],
        [this.buildSiteListsSection(), "basic"],
        [this.buildSchedulerSection(), "advanced"],
        [this.buildShieldSection(), "advanced"],
        [this.buildDataSection(), "advanced"],
        [this.buildTipsBlock(), "basic"]
      ];
      for (const [secEl, tier] of globalSections) {
        if (secEl && secEl.dataset) secEl.dataset.sviPanelTier = tier;
        globalPanel.appendChild(secEl);
      }
      let panelTier = "all";
      const applyPanelFilter = () => {
        const q = String(panelSearch.value || "").trim().toLowerCase();
        tierBasic.classList.toggle("active", panelTier === "basic");
        tierAll.classList.toggle("active", panelTier === "all");
        for (const [secEl, tier] of globalSections) {
          if (!secEl) continue;
          const tierOk = !!q || panelTier === "all" || tier === "basic";
          const textOk = !q || String(secEl.textContent || "").toLowerCase().indexOf(q) !== -1;
          secEl.style.display = tierOk && textOk ? "" : "none";
        }
      };
      tierBasic.addEventListener("click", () => {
        panelTier = "basic";
        applyPanelFilter();
      });
      tierAll.addEventListener("click", () => {
        panelTier = "all";
        applyPanelFilter();
      });
      panelSearch.addEventListener("input", applyPanelFilter);
      body.append(tabsBar, sitePanel, globalPanel);
      this.sitePanelEl = sitePanel;
      this.globalPanelEl = globalPanel;
      this.switchTab(this.activeTab);
      const footer = document.createElement("div");
      footer.className = "svi-modal-footer";
      this.modalPerf = document.createElement("div");
      this.modalPerf.className = "svi-modal-perf";
      this.modalPerf.appendChild(SviControls.icon("bolt", "", "svi-btn-icon"));
      this.modalPerf.appendChild(SviControls.h("span", { text: t("ui.perfSample", "探测单次耗时: ~0.003ms") }));
      const actions = document.createElement("div");
      actions.className = "svi-footer-actions";
      const resetBtn = document.createElement("button");
      resetBtn.className = "svi-btn-reset";
      resetBtn.textContent = t("ui.resetDefaults", "恢复默认值");
      resetBtn.addEventListener("click", () => {
        if (confirm(t("ui.confirmReset", "确认将所有参数恢复为出厂默认值吗？"))) {
          this.stateMachine.resetDefaults();
        }
      });
      const doneBtn = document.createElement("button");
      doneBtn.className = "svi-btn-done";
      doneBtn.textContent = t("ui.doneClose", "完成并关闭");
      doneBtn.addEventListener("click", () => {
        this.closeSettingsModal();
      });
      actions.append(resetBtn, doneBtn);
      footer.append(this.modalPerf, actions);
      win.append(header, body, footer);
      this.modalMask.appendChild(win);
      document.body.appendChild(this.modalMask);
      this.modalMask.addEventListener("click", (e) => {
        if (e.target === this.modalMask) {
          this.closeSettingsModal();
        }
      });
      document.addEventListener("click", (e) => {
        if (!this.modalMask.classList.contains("show")) return;
        if (!this.modalMask.classList.contains("docked")) return;
        if (this.modalWindow.contains(e.target)) return;
        if (this.root && this.root.contains(e.target)) return;
        this.closeSettingsModal();
      }, true);
      document.addEventListener("keydown", (e) => {
        if (e.key !== "Escape") return;
        try {
          if (pendingMask.count > 0) {
            pendingMask.escape();
            return;
          }
        } catch (err) {
        }
        try {
          if (window.__svi_image_engine && typeof window.__svi_image_engine.cancelRegionMask === "function" && window.__svi_image_engine.cancelRegionMask()) return;
        } catch (err) {
        }
        try {
          if (this.modalMask.classList.contains("show")) {
            this.closeSettingsModal();
            return;
          }
        } catch (err) {
        }
        try {
          if (this.panel.classList.contains("show")) this.togglePanel(false);
        } catch (err) {
        }
      });
      this.modalControls = {
        syncAll: () => {
          for (const s of this.rowSyncs) {
            try {
              s();
            } catch (e) {
            }
          }
        }
      };
      this.dragHandle = document.createElement("div");
      this.dragHandle.className = "svi-drag-handle";
      win.appendChild(this.dragHandle);
      this.dragHandle.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        const layout = state.settingsLayout === "left" ? "left" : "right";
        const startX = e.clientX;
        const startW = this.modalWindow.getBoundingClientRect().width;
        const onMove = (ev) => {
          const delta = layout === "left" ? ev.clientX - startX : startX - ev.clientX;
          const w = Math.max(320, Math.min(600, Math.round(startW + delta)));
          state.settingsWidth = w;
          this.modalWindow.style.setProperty("--svi-settings-w", w + "px");
        };
        const onUp = () => {
          document.removeEventListener("pointermove", onMove);
          document.removeEventListener("pointerup", onUp);
          savePrefs();
          showToast(t("ui.toastWidthSaved", "面板宽度已记忆"));
        };
        document.addEventListener("pointermove", onMove);
        document.addEventListener("pointerup", onUp);
      });
      this.applySettingsLayout();
    }
    // v3.3: 应用设置页布局形态 (居中 / 靠左停靠 / 靠右停靠)
    applySettingsLayout() {
      if (!this.modalMask || !this.modalWindow) return;
      const layout = ["left", "right"].indexOf(state.settingsLayout) !== -1 ? state.settingsLayout : "center";
      this.modalWindow.classList.toggle("layout-left", layout === "left");
      this.modalWindow.classList.toggle("layout-right", layout === "right");
      this.modalMask.classList.toggle("docked", layout !== "center");
      this.modalWindow.style.setProperty("--svi-settings-w", (state.settingsWidth || 420) + "px");
      if (this.dragHandle) {
        this.dragHandle.className = "svi-drag-handle " + (layout === "left" ? "right-edge" : "left-edge");
        this.dragHandle.style.display = layout === "center" ? "none" : "";
      }
      for (const key of Object.keys(this.layoutBtns || {})) {
        this.layoutBtns[key].classList.toggle("active", key === layout);
      }
    }
    // ==========================================
    // v3.3 模态区块: 外观与画面 (预设 + 悬停还原 + 画面滤镜 + 过渡)
    // ==========================================
    buildAppearanceSection() {
      const sec = SviControls.section(t("ui.secAppearanceTitle", "外观与画面"), t("ui.secAppearanceDesc", "整体反色风格与观感微调"), "svi-sec-appearance", "palette");
      const presetChipRow = SviControls.chipRow(
        Object.values(PRESETS).map((p) => ({
          id: p.id,
          label: p.name,
          // v6.4 R2c 判定: 这两个色值是**数据**不是主题 —— 它们是"反色预设会把页面压成什么底色"的示意,
          //   与 IMG_COLOR_PRESETS 同类（描述被处理的画面, 不描述面板自身观感）。刻意不换成 token:
          //   换成 token 会让色卡与实际效果不符（amoled 就是纯黑）。见 test.js 的 R2c 白名单。
          color: p.id === "amoled" ? "#000000" : "#1e293b",
          dark: true
        })),
        (id) => state.presetId === id,
        (id) => this.stateMachine.onUserSelectPreset(id)
      );
      sec.add(presetChipRow);
      this.rowSyncs.push(() => presetChipRow.sync());
      const hoverRow = SviControls.toggleRow(
        "悬停显示原图",
        "默认关闭。开启后悬停已反色图片时临时显示原图，移出后恢复反色视图（与动作区的「悬停复原 (peek)」是同一个开关）",
        () => state.hoverRestore === true,
        (v) => {
          state.hoverRestore = v === true;
          savePrefs();
          updateImageFilterCss();
        }
      );
      sec.add(hoverRow);
      this.rowSyncs.push(() => hoverRow.sync());
      const bRow = SviControls.sliderRow("画面亮度", "反色后的暗化微调", () => state.brightness, (n) => {
        state.brightness = n;
        this.stateMachine.onCustomParamChange();
      }, 0.5, 1.5, 0.01, "");
      const cRow = SviControls.sliderRow("画面对比度", "文字线条锐利度", () => state.contrast, (n) => {
        state.contrast = n;
        this.stateMachine.onCustomParamChange();
      }, 0.5, 1.5, 0.01, "");
      const sRow = SviControls.sliderRow("色彩饱和度", "消除或保留颜色", () => state.saturate, (n) => {
        state.saturate = n;
        this.stateMachine.onCustomParamChange();
      }, 0, 2, 0.01, "");
      const hRow = SviControls.sliderRow("色相旋转", "校正颜色谱系", () => state.hueRotate, (n) => {
        state.hueRotate = n;
        this.stateMachine.onCustomParamChange();
      }, 0, 360, 1, "°");
      const transRow = SviControls.sliderRow("过渡动画时长", "设为 0 毫秒即直接切换无渐变", () => state.transitionMs, (n) => {
        state.transitionMs = n;
        this.stateMachine.onUpdateTransition(n);
      }, 0, 1e3, 10, "毫秒");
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
      const sec = SviControls.section(t("ui.secImageTitle", "图片反色"), t("ui.secImageDesc", "决定哪些图片反色以及反色方式"), "svi-sec-image", "image");
      const policyRow = SviControls.selectRow(
        "智能图片策略",
        "手动 Alt+点击 与学习规则始终优先",
        [
          { v: "balanced", label: "平衡", describe: "默认。正文与大图反色，封面网格与页面骨架跳过。" },
          { v: "conservative", label: "保守", describe: "仅正文上下文与不小于 200 像素的大图参与。" },
          { v: "aggressive", label: "激进", describe: "仅按尺寸判断，最接近早期版本的行为。" }
        ],
        () => state.imagePolicy || "balanced",
        (v) => {
          state.imagePolicy = v;
          savePrefs();
          window.__svi_image_engine?.clearCacheAndRescan();
        }
      );
      sec.add(policyRow);
      this.rowSyncs.push(() => policyRow.sync());
      const generalLightRow = SviControls.toggleRow(
        "全浅色通用自适应检测",
        "任何高明度浅底图表均自动识别反色",
        () => state.imgGeneralLight !== false,
        (v) => {
          state.imgGeneralLight = v;
          savePrefs();
          window.__svi_image_engine?.clearCacheAndRescan();
        }
      );
      sec.add(generalLightRow);
      this.rowSyncs.push(() => generalLightRow.sync());
      const maskAwareRow = SviControls.toggleRow(
        "暗色遮罩感知",
        "祖先有暗色蒙层且合成后已足够暗时不再反色图片，避免破坏原有合成观感；关闭立即回到旧行为并重扫",
        () => state.maskAware !== false,
        (v) => {
          state.maskAware = v;
          savePrefs();
          window.__svi_image_engine?.clearCacheAndRescan();
          try {
            const bgEng = window.__svi && window.__svi.engines ? window.__svi.engines.bgImage : null;
            if (bgEng && typeof bgEng.sweep === "function") bgEng.sweep();
          } catch (e) {
          }
        }
      );
      sec.add(maskAwareRow);
      this.rowSyncs.push(() => maskAwareRow.sync());
      sec.add(SviControls.infoLine("预设浅色色卡，点击启用或禁用对应浅色系："));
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
      const customPicker = SviControls.pickerRow(
        "目标色图拾色器",
        "点击色块唤出调色盘",
        () => state.imgCustomColor || "#ffffff",
        (hex) => {
          state.imgCustomColor = hex;
          savePrefs();
          window.__svi_image_engine?.clearCacheAndRescan();
        }
      );
      sec.add(customPicker);
      this.rowSyncs.push(() => customPicker.sync());
      const imgTolRow = SviControls.sliderRow("目标色容差", "色图匹配置信范围", () => state.imgTolerance, (n) => {
        state.imgTolerance = n;
        savePrefs();
        window.__svi_image_engine?.clearCacheAndRescan();
      }, 10, 80, 1, "");
      const imgLumRow = SviControls.sliderRow("浅色明度线", "判定浅色背景的明度底线", () => state.imgLumCutoff, (n) => {
        state.imgLumCutoff = n;
        savePrefs();
        window.__svi_image_engine?.clearCacheAndRescan();
      }, 150, 240, 1, "");
      const imgAreaRow = SviControls.sliderRow("浅色面积占比", "触发反色的浅底面积比例", () => state.imgAreaThreshold, (n) => {
        state.imgAreaThreshold = n;
        savePrefs();
        window.__svi_image_engine?.clearCacheAndRescan();
      }, 25, 90, 1, "%");
      const minSizeRow = SviControls.sliderRow("正文图最小尺寸", "小于此长宽的图标不反色", () => state.minImgSize, (n) => {
        state.minImgSize = n;
        savePrefs();
        window.__svi_image_engine?.clearCacheAndRescan();
      }, 32, 300, 4, "像素");
      [imgTolRow, imgLumRow, imgAreaRow, minSizeRow].forEach((r) => {
        sec.add(r);
        this.rowSyncs.push(() => r.sync());
      });
      const imgFxModeRow = SviControls.selectRow(
        "图片特效模式",
        "部分反色与特效的呈现方式",
        IMG_FX_MODES,
        () => state.imgFxMode,
        (v) => {
          state.imgFxMode = v;
          savePrefs();
          window.__svi_image_engine?.clearCacheAndRescan();
        }
      );
      sec.add(imgFxModeRow);
      this.rowSyncs.push(() => imgFxModeRow.sync());
      const lumRow = SviControls.sliderRow("亮度反色 · 明度线", "仅反色高于该明度的像素", () => state.imgFxParams.lumCutoff, (n) => {
        state.imgFxParams.lumCutoff = n;
        savePrefs();
        window.__svi_image_engine?.clearCacheAndRescan();
      }, 100, 255, 1, "");
      sec.add(lumRow);
      this.rowSyncs.push(() => lumRow.sync());
      const satRow = SviControls.sliderRow("亮度反色 · 饱和上限", "低于该饱和度的像素才参与", () => state.imgFxParams.satCutoff, (n) => {
        state.imgFxParams.satCutoff = n;
        savePrefs();
        window.__svi_image_engine?.clearCacheAndRescan();
      }, 0, 1, 0.01, "");
      sec.add(satRow);
      this.rowSyncs.push(() => satRow.sync());
      const keyPicker = SviControls.pickerRow(
        "键色反色 · 目标色",
        "仅反色接近该颜色的像素",
        () => state.imgFxParams.keyColor || "#ffffff",
        (hex) => {
          state.imgFxParams.keyColor = hex;
          savePrefs();
          window.__svi_image_engine?.clearCacheAndRescan();
        }
      );
      sec.add(keyPicker);
      this.rowSyncs.push(() => keyPicker.sync());
      const tolRow = SviControls.sliderRow("键色反色 · 容差", "与键色的颜色距离容差", () => state.imgFxParams.keyTol, (n) => {
        state.imgFxParams.keyTol = n;
        savePrefs();
        window.__svi_image_engine?.clearCacheAndRescan();
      }, 10, 160, 1, "");
      sec.add(tolRow);
      this.rowSyncs.push(() => tolRow.sync());
      sec.add(SviControls.infoLine("特效以替换图方式呈现：悬停查看原图，Alt+点击临时还原，Alt+Shift+拖拽框选区域。"));
      const animSupported = typeof ImageDecoder === "function";
      if (!animSupported) {
        sec.add(SviControls.infoLine("本浏览环境不支持 ImageDecoder，动图将按静态图判定（取当前显示的那一帧）。"));
      }
      const animRow = SviControls.toggleRow(
        "动图全帧谱分析",
        "对 GIF / 动画 WebP / APNG 解出全部（抽样）帧算亮度谱，再判断整段动画该不该反色。此前动图只按一帧判死，换景后会一直错。" + (animSupported ? "" : "（当前环境不支持，此项无效）"),
        () => state.animatedDetect !== false,
        (on) => {
          state.animatedDetect = !!on;
          savePrefs();
          showToast(on ? t("ui.toastAnimOn", "动图谱分析已开启") : t("ui.toastAnimOff", "动图谱分析已关闭"));
        }
      );
      sec.add(animRow);
      this.rowSyncs.push(() => animRow.sync());
      const mixedRow = SviControls.selectRow(
        "混合型动图",
        "整段动画里深浅场景都有的情况。注意：CSS 滤镜无法按时序切换，所以默认保持原样；「按多数帧」只是一种近似，不是逐帧反色",
        [
          { v: "keep", label: "保持原样", describe: "推荐：不做半吊子的近似。" },
          { v: "majority", label: "按多数帧近似", describe: "白帧占多数才反色 —— 整段会一起反，不会跟着动图切。" }
        ],
        () => state.animMixedPolicy,
        (v) => {
          state.animMixedPolicy = v;
          savePrefs();
        }
      );
      sec.add(mixedRow);
      this.rowSyncs.push(() => mixedRow.sync());
      const animRatioRow = SviControls.sliderRow(
        "全浅判定门",
        '白帧占比达到此值才算"整段都是浅色动画"',
        () => state.animAllLightRatio,
        (v) => {
          state.animAllLightRatio = v;
          savePrefs();
        },
        0.6,
        1,
        0.05,
        ""
      );
      sec.add(animRatioRow);
      this.rowSyncs.push(() => animRatioRow.sync());
      const animCapRow = SviControls.sliderRow(
        "谱分析帧上限",
        "最多解多少帧（超出按等间隔抽帧，不是只解开头几帧）",
        () => state.frameSampleCap,
        (v) => {
          state.frameSampleCap = Math.round(v);
          savePrefs();
        },
        4,
        200,
        4,
        "帧"
      );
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
      const sec = SviControls.section(t("ui.secRegionTitle", "区域反色（部分反色）"), t("ui.secRegionDesc", "按连通区域自动判定哪块该反色；默认全关，关闭时与 v5.0.0 行为完全一致"), "svi-sec-region");
      sec.add(SviControls.infoLine("一张图里既有该反色的浅底、又有不该动的彩色内容时，整图反色两边都错。本区块是「按区域自动判定」的全部开关。"));
      const segmentRow = SviControls.toggleRow(
        "区域分割（内核）",
        "按连通区域自动判定，而不是整图一刀切；关闭时零分割调用、零属性写入",
        () => state.regionSegment === true,
        (v) => {
          state.regionSegment = v;
          savePrefs();
          if (window.__svi_image_engine) window.__svi_image_engine.clearCacheAndRescan();
        }
      );
      sec.add(segmentRow);
      this.rowSyncs.push(() => segmentRow.sync());
      const gridRow = SviControls.sliderRow(
        "分割网格",
        "降采样网格 N×N：越大越细，耗时越高",
        () => state.regionGridN,
        (n) => {
          state.regionGridN = Math.round(n);
          savePrefs();
          if (window.__svi_image_engine) window.__svi_image_engine.clearCacheAndRescan();
        },
        8,
        32,
        1,
        "格"
      );
      sec.add(gridRow);
      this.rowSyncs.push(() => gridRow.sync());
      const minAreaRow = SviControls.sliderRow(
        "最小连通域面积",
        "小于该占比的碎块不单独处理（保守大块策略）",
        () => Math.round(Number(state.regionMinAreaRatio) * 1e3) / 10,
        (pct) => {
          state.regionMinAreaRatio = Math.round(Number(pct) * 10) / 1e3;
          savePrefs();
          if (window.__svi_image_engine) window.__svi_image_engine.clearCacheAndRescan();
        },
        0.5,
        20,
        0.5,
        "%"
      );
      sec.add(minAreaRow);
      this.rowSyncs.push(() => minAreaRow.sync());
      const kRowsRow = SviControls.sliderRow(
        "矢量矩形上限",
        "矢量快路径的矩形数上限；0 表示只保留退化的零矩形表达",
        () => state.regionKRects,
        (n) => {
          state.regionKRects = Math.round(n);
          savePrefs();
          if (window.__svi_image_engine) window.__svi_image_engine.clearCacheAndRescan();
        },
        0,
        8,
        1,
        "个"
      );
      sec.add(kRowsRow);
      this.rowSyncs.push(() => kRowsRow.sync());
      const renderRow = SviControls.toggleRow(
        "部分反色渲染层",
        "用覆盖层呈现「部分反色」；关闭时零覆盖层、零新增节点",
        () => state.regionRender === true,
        (v) => {
          state.regionRender = v;
          savePrefs();
          if (state.regionRender !== true) {
            try {
              RegionRenderEngine.unmountAll("switch-off");
            } catch (e) {
            }
          }
          if (window.__svi_image_engine) window.__svi_image_engine.clearCacheAndRescan();
        }
      );
      sec.add(renderRow);
      this.rowSyncs.push(() => renderRow.sync());
      const staticOnlyRow = SviControls.toggleRow(
        "仅静态图",
        "视频 / GIF 不挂覆盖层，规避场景渐变时的掩码滞后",
        () => state.regionStaticOnly === true,
        (v) => {
          state.regionStaticOnly = v;
          savePrefs();
          if (window.__svi_image_engine) window.__svi_image_engine.clearCacheAndRescan();
        }
      );
      sec.add(staticOnlyRow);
      this.rowSyncs.push(() => staticOnlyRow.sync());
      const heartbeatRow = SviControls.sliderRow(
        "掩码心跳",
        "视频 / GIF 的掩码重算间隔",
        () => state.regionHeartbeatMs,
        (n) => {
          state.regionHeartbeatMs = Math.round(n);
          savePrefs();
        },
        200,
        5e3,
        100,
        "ms"
      );
      sec.add(heartbeatRow);
      this.rowSyncs.push(() => heartbeatRow.sync());
      const overlayMaxRow = SviControls.sliderRow(
        "覆盖层上限",
        "同时存在的覆盖层数量上限",
        () => state.regionOverlayMax,
        (n) => {
          state.regionOverlayMax = Math.round(n);
          savePrefs();
        },
        1,
        50,
        1,
        "个"
      );
      sec.add(overlayMaxRow);
      this.rowSyncs.push(() => overlayMaxRow.sync());
      const correctRow = SviControls.toggleRow(
        "区域纠正模式",
        "在已挂上区域层的图上点一下，翻转那一块的判定（Esc 退出）",
        () => state.regionCorrect === true,
        (v) => {
          state.regionCorrect = v;
          savePrefs();
          if (state.regionCorrect !== true) {
            try {
              RegionCorrection.exit();
            } catch (e) {
            }
          }
        }
      );
      sec.add(correctRow);
      this.rowSyncs.push(() => correctRow.sync());
      const enterRow = SviControls.navButton("进入区域纠正模式", "自动挑选当前页最大的一张「已挂上区域层」的图进入纠正", () => {
        const r = this.regionCorrectionEntry();
        if (r.ok) showToast(t("ui.toastRegionCorrectOn", "已进入区域纠正模式：点一下切换该区域判定，Esc 退出"));
        else if (r.reason === "switch-off") showToast(t("ui.toastRegionCorrectSwitchOff", "先打开「区域纠正模式」开关"));
        else if (r.reason === "no-layer") showToast(t("ui.toastRegionCorrectNoLayer", "当前页还没有挂上区域层的图（先开内核与渲染层）"));
        else showToast(t("ui.toastRegionCorrectFail", "进入区域纠正模式失败，请重试"));
      });
      sec.add(enterRow);
      const calibrateRow = SviControls.toggleRow(
        "用纠正数据自校准",
        "累积到足够的纠正样本后，只自动微调「最小连通域面积」这一个参数",
        () => state.regionCalibrate === true,
        (v) => {
          state.regionCalibrate = v;
          savePrefs();
        }
      );
      sec.add(calibrateRow);
      this.rowSyncs.push(() => calibrateRow.sync());
      const samplesRow = SviControls.sliderRow(
        "累积门（样本数）",
        "纠正样本达到该数量才评估一次校准",
        () => state.regionCalibrateMinSamples,
        (n) => {
          state.regionCalibrateMinSamples = Math.round(n);
          savePrefs();
        },
        1,
        50,
        1,
        "个"
      );
      sec.add(samplesRow);
      this.rowSyncs.push(() => samplesRow.sync());
      const stepRow = SviControls.sliderRow(
        "单次调整幅度上限",
        "每次校准允许的最大步长（面积门占比）",
        () => Math.round(Number(state.regionCalibrateStep) * 1e3) / 10,
        (pct) => {
          state.regionCalibrateStep = Math.round(Number(pct) * 10) / 1e3;
          savePrefs();
        },
        0.1,
        5,
        0.1,
        "%"
      );
      sec.add(stepRow);
      this.rowSyncs.push(() => stepRow.sync());
      const diagEl = SviControls.h(
        "div",
        { class: "svi-modal-row" },
        SviControls.h("div", { class: "svi-hint-line" }),
        SviControls.h("div", { class: "svi-hint-line" })
      );
      sec.add(diagEl);
      const syncDiag = () => {
        const lines = ["", ""];
        try {
          const d = RegionCorrection.diagnostics();
          const last = d.calibration && d.calibration.last;
          const parts = ["累积纠正样本：" + d.samples + " 条"];
          if (d.active) parts.push("纠正模式：进行中（Esc 退出）");
          if (last) {
            const when = new Date(last.at).toLocaleString();
            parts.push("最近一次参数变化：" + when + " · " + (last.direction === "rollback" ? "回滚" : "校准") + " · " + Number(last.from).toFixed(4) + " → " + Number(last.to).toFixed(4) + "（" + (last.samples || 0) + " 个样本）");
          } else {
            parts.push("最近一次参数变化：无");
          }
          lines[0] = parts.join("　·　");
        } catch (e) {
          lines[0] = "纠正诊断读取失败";
        }
        try {
          const md = regionDiagnostics();
          const degradeParts = Object.keys(md.degrade).filter((k) => md.degrade[k] > 0).map((k) => k + "×" + md.degrade[k]);
          const rd = RegionRenderEngine.diagnostics();
          lines[1] = [
            "分割：" + md.segmented + " 次 / 平均 " + md.avgMs.toFixed(2) + "ms",
            "缓存命中率：" + (md.cacheHitRate * 100).toFixed(0) + "%（" + md.hits + "/" + (md.hits + md.misses) + "，表内 " + md.cacheSize + "）",
            "降级：" + (degradeParts.length ? degradeParts.join(" ") : "无"),
            "覆盖层：" + rd.overlays + "/" + rd.max + (rd.suspended ? "（挂起 " + rd.suspended + "）" : "")
          ].join("　·　");
        } catch (e) {
          lines[1] = "分割诊断读取失败";
        }
        const nodes = diagEl.children;
        for (let i = 0; i < nodes.length && i < lines.length; i++) {
          if (nodes[i]) nodes[i].textContent = lines[i];
        }
      };
      syncDiag();
      this.rowSyncs.push(syncDiag);
      const clearRow = SviControls.resetButton("清空纠正数据", "清空已累积的纠正样本（当前渲染结果不受影响）", () => {
        try {
          RegionCorrection.clearSamples();
        } catch (e) {
        }
        syncDiag();
        showToast(t("ui.toastRegionCleared", "已清空区域纠正数据"));
      });
      sec.add(clearRow);
      const rollbackRow = SviControls.resetButton("回滚面积门到默认值", "把「最小连通域面积」还原为默认值（单次校准的逆操作）", () => {
        try {
          regionCalibrateRollback();
        } catch (e) {
        }
        syncDiag();
        if (window.__svi_image_engine) window.__svi_image_engine.clearCacheAndRescan();
        try {
          if (this.modalControls && this.modalControls.syncAll) this.modalControls.syncAll();
        } catch (e) {
        }
        showToast(t("ui.toastRegionRolledBack", "已回滚面积门到默认值"));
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
        if (!RegionCorrection.enabled()) return { ok: false, reason: "switch-off" };
        let best = null;
        let bestArea = 0;
        RegionRenderEngine.mounts.forEach((rec, el) => {
          try {
            if (!rec || !rec.built) return;
            if (!el || !el.isConnected) return;
            const r = el.getBoundingClientRect();
            const area = r.width * r.height;
            if (area > bestArea) {
              bestArea = area;
              best = el;
            }
          } catch (e) {
          }
        });
        if (!best) return { ok: false, reason: "no-layer" };
        return { ok: RegionCorrection.enter(best) !== false, reason: "ok" };
      } catch (e) {
        return { ok: false, reason: "error" };
      }
    }
    // ==========================================
    // v3.3 模态区块: 视频 (特效引擎 + 智能算法 + 画面调节 + 时间线记忆)
    // ==========================================
    buildVideoSection() {
      const sec = SviControls.section(t("ui.secVideoTitle", "视频"), t("ui.secVideoDesc", "视频反色引擎与画面调节"), "svi-sec-video", "video");
      const vfx = window.__svi && window.__svi.engines ? window.__svi.engines.videoFx : null;
      const gpuOk = !vfx || vfx.available;
      if (gpuOk) {
        const vfxModeRow = SviControls.selectRow(
          "视频特效引擎",
          "决定视频反色的呈现路径",
          [
            { v: "off", label: "关闭", describe: "走标准滤镜路径，兼容性最好。" },
            { v: "full", label: "完整反色", describe: "显卡加速逐帧呈现完整反色。" },
            { v: "luma", label: "亮度反色", describe: "显卡加速逐帧仅反色浅色像素。" },
            { v: "key", label: "键色反色", describe: "显卡加速逐帧反色接近键色的像素。" }
          ],
          () => state.videoFxMode,
          (v) => {
            state.videoFxMode = v;
            savePrefs();
            try {
              const hil = window.__svi && window.__svi.engines ? window.__svi.engines.hil : null;
              if (hil) hil.probe && hil.probe.applyFilterToCurrent();
            } catch (e) {
            }
          }
        );
        sec.add(vfxModeRow);
        this.rowSyncs.push(() => vfxModeRow.sync());
      } else {
        sec.add(SviControls.infoLine("当前环境不支持显卡加速，视频特效引擎已停用，将走标准滤镜路径。"));
      }
      const intervalRow = SviControls.sliderRow("检测采样周期", "后台探测频次，支持逐帧检测时自动逐帧", () => state.sampleIntervalMs, (n) => {
        state.sampleIntervalMs = n;
        this.stateMachine.onUpdateInterval(n);
      }, 50, 2e3, 25, "毫秒");
      const whiteRow = SviControls.sliderRow("白底面积占比", "触发视频反色的面积阈值", () => state.whiteThreshold, (n) => {
        state.whiteThreshold = n;
        savePrefs();
      }, 30, 95, 1, "%");
      const lumRow = SviControls.sliderRow("明度判定线", "判定为白底的亮度下限", () => state.lumThreshold, (n) => {
        state.lumThreshold = n;
        savePrefs();
      }, 160, 250, 1, "");
      const hystRow = SviControls.sliderRow("退出防抖延迟", "离开白底画面时的缓冲确认时长", () => state.exitHysteresisMs, (n) => {
        state.exitHysteresisMs = n;
        savePrefs();
      }, 200, 5e3, 100, "毫秒");
      [intervalRow, whiteRow, lumRow, hystRow].forEach((r) => {
        sec.add(r);
        this.rowSyncs.push(() => r.sync());
      });
      const tuneChanged = () => {
        savePrefs();
        applyVideoTune();
      };
      const tuneRows = [
        SviControls.toggleRow(
          "启用画面调节",
          "对所有视频生效：调亮度对比度饱和度暖色黑白，关闭时零开销",
          () => state.videoTune && state.videoTune.enabled === true,
          (v) => {
            state.videoTune.enabled = v;
            tuneChanged();
          }
        ),
        SviControls.sliderRow(
          "画面调节 · 亮度",
          "降低亮度护眼，1 为原样",
          () => state.videoTune.brightness,
          (v) => {
            state.videoTune.brightness = v;
            tuneChanged();
          },
          0.3,
          1.7,
          0.01,
          ""
        ),
        SviControls.sliderRow(
          "画面调节 · 对比度",
          "画面明暗反差",
          () => state.videoTune.contrast,
          (v) => {
            state.videoTune.contrast = v;
            tuneChanged();
          },
          0.3,
          1.7,
          0.01,
          ""
        ),
        SviControls.sliderRow(
          "画面调节 · 饱和度",
          "色彩浓淡，0 为黑白感",
          () => state.videoTune.saturate,
          (v) => {
            state.videoTune.saturate = v;
            tuneChanged();
          },
          0,
          2,
          0.01,
          ""
        ),
        SviControls.sliderRow(
          "画面调节 · 暖色",
          "暖黄夜读色调",
          () => state.videoTune.warmth,
          (v) => {
            state.videoTune.warmth = v;
            tuneChanged();
          },
          0,
          1,
          0.05,
          ""
        ),
        SviControls.sliderRow(
          "画面调节 · 黑白",
          "去色程度",
          () => state.videoTune.grayscale,
          (v) => {
            state.videoTune.grayscale = v;
            tuneChanged();
          },
          0,
          1,
          0.05,
          ""
        )
      ];
      for (const r of tuneRows) sec.add(r);
      sec.add(SviControls.btnRow([
        { label: "护眼", onClick: () => {
          Object.assign(state.videoTune, { enabled: true, brightness: 0.85, contrast: 1, saturate: 1, warmth: 0.15, grayscale: 0 });
          tuneChanged();
          this.modalControls && this.modalControls.syncAll();
        } },
        { label: "夜间", onClick: () => {
          Object.assign(state.videoTune, { enabled: true, brightness: 0.7, contrast: 1, saturate: 0.9, warmth: 0.25, grayscale: 0 });
          tuneChanged();
          this.modalControls && this.modalControls.syncAll();
        } },
        { label: "鲜艳", onClick: () => {
          Object.assign(state.videoTune, { enabled: true, brightness: 1, contrast: 1.05, saturate: 1.35, warmth: 0, grayscale: 0 });
          tuneChanged();
          this.modalControls && this.modalControls.syncAll();
        } },
        { label: "还原", onClick: () => {
          Object.assign(state.videoTune, { enabled: false, brightness: 1, contrast: 1, saturate: 1, warmth: 0, grayscale: 0 });
          tuneChanged();
          this.modalControls && this.modalControls.syncAll();
        } }
      ]));
      for (const r of tuneRows) this.rowSyncs.push(() => r.sync());
      const timelineRow = SviControls.selectRow(
        "时间线记忆",
        "反色片段按视频指纹记忆，重放时提前布防",
        [
          { v: "off", label: "关闭", describe: "不做时间线记忆。" },
          { v: "reference", label: "参考", describe: "自动提前布防，手动操作始终优先。" },
          { v: "takeover", label: "接管", describe: "时间线记忆直接控制反色。" }
        ],
        () => state.timelineMode,
        (v) => {
          state.timelineMode = v;
          savePrefs();
        }
      );
      sec.add(timelineRow);
      this.rowSyncs.push(() => timelineRow.sync());
      const seqRow = SviControls.toggleRow(
        "帧序列判定",
        '用最近几帧的滑动窗做判定：① 转场白闪不再误触发反色；② 明确在涨的跨阈帧提前一帧切换（感知上"场景一变颜色就对了"）。关闭则回到单帧判定',
        () => state.frameSequence !== false,
        (on) => {
          state.frameSequence = !!on;
          savePrefs();
          showToast(on ? t("ui.toastFrameSeqOn", "帧序列判定已开启") : t("ui.toastFrameSeqOff", "帧序列判定已关闭（回到单帧判定）"));
        }
      );
      sec.add(seqRow);
      this.rowSyncs.push(() => seqRow.sync());
      const seqWinRow = SviControls.sliderRow(
        "序列窗帧数",
        "窗口越大越稳、反应越慢（至少 3 帧才启用两个门）",
        () => state.frameWindow,
        (v) => {
          state.frameWindow = Math.round(v);
          savePrefs();
        },
        2,
        8,
        1,
        "帧"
      );
      sec.add(seqWinRow);
      this.rowSyncs.push(() => seqWinRow.sync());
      const sceneDeltaRow = SviControls.sliderRow(
        "场景跃变门",
        '相邻帧白占比变化超过此值才算"场景变了"（提前切换的依据）',
        () => state.sceneDelta,
        (v) => {
          state.sceneDelta = v;
          savePrefs();
        },
        0.1,
        0.9,
        0.05,
        ""
      );
      sec.add(sceneDeltaRow);
      this.rowSyncs.push(() => sceneDeltaRow.sync());
      const flashRow = SviControls.toggleRow(
        "转场白闪不切换",
        "转场常有一两帧接近纯白：窗口内白帧占比不足时判为闪光，不触发反色（避免一闪一闪）",
        () => state.flashWhiteSkip !== false,
        (on) => {
          state.flashWhiteSkip = !!on;
          savePrefs();
          showToast(on ? t("ui.toastFlashWhiteOn", "转场白闪门已开启") : t("ui.toastFlashWhiteOff", "转场白闪门已关闭"));
        }
      );
      sec.add(flashRow);
      this.rowSyncs.push(() => flashRow.sync());
      const sameFrameRow = SviControls.toggleRow(
        "同帧零延迟判定（WebGL）",
        "视频帧像素可读时，在绘制上屏前同步判定并切换反色，消除 1~2 帧白闪延迟；跨域/DRM 视频自动回退 CSS 路径",
        () => state.videoSameFrameSync !== false,
        (on) => {
          state.videoSameFrameSync = !!on;
          savePrefs();
          showToast(on ? t("ui.toastSameFrameOn", "已开启同帧零延迟判定") : t("ui.toastSameFrameOff", "已关闭同帧零延迟判定"));
        }
      );
      sec.add(sameFrameRow);
      this.rowSyncs.push(() => sameFrameRow.sync());
      const cooldownRow = SviControls.sliderRow(
        "连续快切冷却",
        "自动路径两次反色切换的最短间隔，抑制连续快速切换造成的灰闪/白闪（0 为不限）",
        () => state.videoSwitchCooldownMs,
        (v) => {
          state.videoSwitchCooldownMs = Math.round(v);
          savePrefs();
        },
        0,
        1e3,
        20,
        "ms"
      );
      sec.add(cooldownRow);
      this.rowSyncs.push(() => cooldownRow.sync());
      const seekMaskRow = SviControls.toggleRow(
        "拖动进度条瞬时压暗",
        "seeking 期间临时压暗视频画面，seeked 并完成首帧判定后立即恢复（600ms 硬超时防卡黑）",
        () => state.videoSeekMask !== false,
        (on) => {
          state.videoSeekMask = !!on;
          savePrefs();
          showToast(on ? t("ui.toastSeekMaskOn", "已开启拖动压暗保护") : t("ui.toastSeekMaskOff", "已关闭拖动压暗保护"));
        }
      );
      sec.add(seekMaskRow);
      this.rowSyncs.push(() => seekMaskRow.sync());
      const prefetchRow = SviControls.toggleRow(
        "后台流式预检（实验）",
        "仅对同源/放行 CORS、非 DRM、非直播的有限时长视频生效，提前扫描前方窗口写入时间线；会增加额外带宽与解码开销，默认关闭",
        () => state.videoPrefetchScan === true,
        (on) => {
          state.videoPrefetchScan = !!on;
          savePrefs();
          if (!on) {
            try {
              window.__svi && window.__svi.engines && window.__svi.engines.prefetch && window.__svi.engines.prefetch.stop(true);
            } catch (e) {
            }
          }
          showToast(on ? t("ui.toastPrefetchOn", "已开启后台流式预检（仅限无 DRM/CORS 可读视频）") : t("ui.toastPrefetchOff", "已关闭后台流式预检"));
        }
      );
      sec.add(prefetchRow);
      this.rowSyncs.push(() => prefetchRow.sync());
      return sec.el;
    }
    // ==========================================
    // v3.3 模态区块: 操作技巧
    // ==========================================
    buildTipsBlock() {
      const sec = document.createElement("div");
      sec.className = "svi-modal-section";
      sec.id = "svi-sec-tips";
      sec.appendChild(SviControls.sectionTitle("操作技巧", "bulb"));
      const tips = [
        ["Alt + 鼠标左键", "在网页任意图片或矢量图上点击，可单独强制反色或复原，选择会被记住。"],
        ["Alt + Shift + 拖拽", "区域反色模式下在图片上框选局部反色区域。"],
        ["鼠标悬停", "移至已反色的图片上方时自动显示原始颜色，移出后恢复。"]
      ];
      for (const [key, desc] of tips) {
        const line = document.createElement("div");
        line.className = "svi-tip-line";
        const k = document.createElement("b");
        k.textContent = key;
        const d = document.createElement("span");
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
      this.smartRulesBox.textContent = "";
      const host = profileKey();
      const rules = ruleLearner.rulesFor(host);
      const active = new Set(ruleLearner.activeRules(host).map((r) => r.stem));
      if (!rules.length) {
        const empty = document.createElement("div");
        empty.className = "svi-hint-line";
        empty.textContent = "暂无学习规则 —— 在图片上 Alt+点击即可教它。";
        this.smartRulesBox.appendChild(empty);
      }
      for (const rule of rules) {
        const row = document.createElement("div");
        row.className = "svi-learned-row";
        const stem = document.createElement("span");
        stem.className = "svi-learned-stem";
        stem.textContent = rule.stem;
        const action = document.createElement("span");
        action.className = "svi-learned-action" + (rule.action === "protect" ? " protect" : "");
        action.textContent = rule.action === "protect" ? "保护" : "反色";
        const hits = document.createElement("span");
        hits.className = "svi-learned-hits";
        const strength = ruleLearner.ruleStrength(rule);
        const STR_ZH = { strong: "强规则", weak: "弱规则", disabled: rule.disabled ? "已降级禁用" : "未达阈值" };
        hits.textContent = rule.hits + " 次 · " + (STR_ZH[strength] || strength);
        const del = document.createElement("button");
        del.className = "svi-mini-btn danger";
        del.textContent = "删除";
        del.addEventListener("click", (e) => {
          e.stopPropagation();
          ruleLearner.deleteRule(host, rule.stem);
          this.refreshSmartSection();
          window.__svi_image_engine?.clearCacheAndRescan();
        });
        if (rule.disabled) {
          const rst = document.createElement("button");
          rst.className = "svi-mini-btn";
          rst.textContent = "恢复";
          rst.addEventListener("click", (e) => {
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
      if (this.smartHint) {
        const tl = timelineLearner;
        const keys = Object.keys(tl.data).filter((k) => k.indexOf(host + "|") === 0);
        const segs = keys.reduce((acc, k) => acc + (tl.data[k] && tl.data[k].segs && tl.data[k].segs.length || 0), 0);
        this.smartHint.setText(keys.length ? `时间线记忆: 本站已记忆 ${keys.length} 个视频 / ${segs} 个反色片段 (模式: ${state.timelineMode})。` : `时间线记忆: 本站暂无记忆片段 (模式: ${state.timelineMode})。`);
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
      const sec = SviControls.section(t("ui.secActionsTitle", "元素动作"), t("ui.secActionsDesc", "把插件从「反色器」扩成页面媒体治理层；会改动页面观感的新动作默认关闭"), "svi-sec-actions", "pointer");
      const refresh = () => {
        try {
          syncMaskVars();
        } catch (e) {
        }
        if (this.actionsDiag) this.actionsDiag.setText("当前启用动作：" + enabledActions().join(" / "));
        const d = sourceDistribution(processedLog.items);
        if (this.dataLoopDiag) {
          this.dataLoopDiag.setText("本页判定来源：" + (d.total ? d.total + " 项 · " + Object.keys(d.byReason).map((k) => (REASON_ZH[k] || k) + "×" + d.byReason[k]).join(" / ") : "本页尚未处理任何元素"));
        }
        if (this.calibDiag) this.calibDiag.setText(this.calibText());
        if (this.modalControls) this.modalControls.syncAll();
      };
      const teardown = (id) => {
        const attr = ACTIONS[id] && ACTIONS[id].attr;
        if (!attr) return;
        try {
          document.querySelectorAll("[" + attr + "]").forEach((el) => ACTIONS[id].revert(el));
        } catch (e) {
        }
      };
      const hideRow = SviControls.toggleRow(
        "元素屏蔽 (hide)",
        "Alt+Shift+点击 屏蔽该元素：首次=临时（仅本会话），再点=恢复，第三次=永久（写规则）。Alt+Shift+Z 一键恢复本页临时屏蔽。作用域：元素 · 生效时机：立即",
        () => actionEnabled("hide"),
        (on) => {
          state.actions.hide.enabled = !!on;
          savePrefs();
          if (!on) teardown("hide");
          showToast(on ? t("ui.toastHideOn", "元素屏蔽已启用") : t("ui.toastHideOff", "元素屏蔽已关闭（本页标记已拆除）"));
          refresh();
        }
      );
      sec.add(hideRow);
      this.rowSyncs.push(() => hideRow.sync());
      const maskRow = SviControls.toggleRow(
        "遮罩 (mask)",
        "Alt+M 给鼠标所在元素加/取消遮罩；鼠标移入自动揭开，Shift+移入永久解除。作用域：元素 · 生效时机：立即",
        () => actionEnabled("mask"),
        (on) => {
          state.actions.mask.enabled = !!on;
          savePrefs();
          if (!on) {
            teardown("mask");
            try {
              document.querySelectorAll("[data-svi-mask-region]").forEach((n) => n.remove());
            } catch (e) {
            }
          }
          showToast(on ? t("ui.toastMaskOn", "遮罩已启用") : t("ui.toastMaskOff", "遮罩已关闭（本页遮罩已拆除）"));
          refresh();
        }
      );
      sec.add(maskRow);
      this.rowSyncs.push(() => maskRow.sync());
      const maskStyleRow = SviControls.selectRow(
        "遮罩风格",
        "新加的遮罩使用的预设（已加的遮罩不受影响）",
        [
          { v: "dim", label: "暗色半透明", describe: "压暗但保留轮廓 —— 「暂时不想看」。" },
          { v: "solid", label: "全遮挡", describe: "完全盖住 —— 屏蔽干扰区。" },
          { v: "frost", label: "毛玻璃", describe: "模糊化 —— 保留色块与布局感。" }
        ],
        () => state.maskStyle,
        (v) => {
          state.maskStyle = v;
          savePrefs();
          refresh();
        }
      );
      sec.add(maskStyleRow);
      this.rowSyncs.push(() => maskStyleRow.sync());
      const hoverOpRow = SviControls.sliderRow(
        "悬停揭开程度",
        "鼠标移到遮罩上时剩下的不透明度：越小揭开越彻底（0 = 完全揭开）",
        () => state.maskHoverOpacity,
        (v) => {
          state.maskHoverOpacity = v;
          savePrefs();
          syncMaskVars();
        },
        0,
        1,
        0.05,
        ""
      );
      sec.add(hoverOpRow);
      this.rowSyncs.push(() => hoverOpRow.sync());
      const blurRow = SviControls.sliderRow(
        "毛玻璃模糊半径",
        "仅「毛玻璃」风格生效",
        () => state.maskBlur,
        (v) => {
          state.maskBlur = v;
          savePrefs();
          syncMaskVars();
        },
        0,
        24,
        1,
        "px"
      );
      sec.add(blurRow);
      this.rowSyncs.push(() => blurRow.sync());
      sec.add(SviControls.btnRow([
        // Step B (R15): armRegionMask 同样只在引擎上 —— 旧 this.armRegionMask() 是死调用
        //   （点菜单项必抛 TypeError, refresh 都走不到）。显式委托 + try/catch。
        { label: "区域遮罩（拖拽）", onClick: () => {
          try {
            if (window.__svi_image_engine && typeof window.__svi_image_engine.armRegionMask === "function") {
              window.__svi_image_engine.armRegionMask();
            }
          } catch (e) {
          }
          refresh();
        } },
        { label: "清除全部遮罩", onClick: () => {
          teardown("mask");
          try {
            document.querySelectorAll("[data-svi-mask-region]").forEach((n) => n.remove());
          } catch (e) {
          }
          showToast(t("ui.toastMaskCleared", "已清除本页全部遮罩"));
        } }
      ]));
      const dimRow = SviControls.toggleRow(
        "全页压暗 (dim)",
        "整页盖一层压暗蒙层（比反色温和，不改内容颜色，不拦点击）。作用域：全页 · 生效时机：立即",
        () => actionEnabled("dim"),
        (on) => {
          state.actions.dim.enabled = !!on;
          savePrefs();
          ACTIONS.dim[on ? "apply" : "revert"]();
          showToast(on ? t("ui.toastDimOn", "全页压暗已开启") : t("ui.toastDimOff", "全页压暗已关闭"));
          refresh();
        }
      );
      sec.add(dimRow);
      this.rowSyncs.push(() => dimRow.sync());
      const dimOpRow = SviControls.sliderRow(
        "压暗不透明度",
        "0 = 不压暗，0.9 = 接近全黑（移入鼠标可临时揭开）",
        () => state.pageDimOpacity,
        (v) => {
          state.pageDimOpacity = v;
          savePrefs();
          syncMaskVars();
        },
        0,
        0.9,
        0.05,
        ""
      );
      sec.add(dimOpRow);
      this.rowSyncs.push(() => dimOpRow.sync());
      const peekRow = SviControls.toggleRow(
        "悬停复原 (peek)",
        "通用门：被遮罩的元素与图片反色在鼠标移入时临时还原。与「图片反色 · 悬停显示原图」是同一个开关。作用域：全页 · 生效时机：立即",
        () => actionEnabled("peek"),
        (on) => {
          state.hoverRestore = on === true;
          savePrefs();
          try {
            document.documentElement.classList.toggle("svi-hover-restore", !!on);
          } catch (e) {
          }
          ACTIONS.peek[on ? "apply" : "revert"]();
          showToast(on ? t("ui.toastPeekOn", "悬停复原已开启") : t("ui.toastPeekOff", "悬停复原已关闭"));
          refresh();
        }
      );
      sec.add(peekRow);
      this.rowSyncs.push(() => peekRow.sync());
      sec.add(SviControls.btnRow([
        { label: "安全模式（只留反色）", onClick: () => {
          state.actions.hide.enabled = false;
          state.actions.mask.enabled = false;
          state.actions.dim.enabled = false;
          savePrefs();
          teardown("hide");
          teardown("mask");
          try {
            document.querySelectorAll("[data-svi-mask-region]").forEach((n) => n.remove());
          } catch (e) {
          }
          ACTIONS.dim.revert();
          showToast(t("ui.toastSafeMode", "安全模式：已关闭全部会改动页面观感的动作"));
          refresh();
        } },
        // R15 同族修复 (11-07): restoreAllHidden 只在引擎上 —— 旧 this. 死调用让菜单项
        //   「恢复本页临时屏蔽」一点击就抛 TypeError, refresh 都走不到。显式委托。
        { label: "恢复本页临时屏蔽", onClick: () => {
          try {
            const eng = window.__svi_image_engine;
            if (eng && typeof eng.restoreAllHidden === "function") eng.restoreAllHidden();
          } catch (e) {
          }
          refresh();
        } }
      ]));
      const undoRow = SviControls.toggleRow(
        "撤销 (Alt+Z)",
        "把脚本自动做出的结论入「撤销栈」，Alt+Z 逐个回退；批量处理时给一个带「撤销」按钮的提示。仅内存、只记自动结论（手动点击与元素规则不入栈）。作用域：全页 · 生效时机：立即",
        () => state.undoEnabled !== false,
        (on) => {
          state.undoEnabled = !!on;
          savePrefs();
          if (!on) undoStack.items.length = 0;
          showToast(on ? t("ui.toastUndoOn", "撤销已启用") : t("ui.toastUndoOff", "撤销已关闭（撤销栈已清空）"));
          refresh();
        }
      );
      sec.add(undoRow);
      this.rowSyncs.push(() => undoRow.sync());
      const undoSizeRow = SviControls.sliderRow(
        "撤销栈容量",
        "可回退的最大步数（仅内存，不落盘）",
        () => state.undoStackSize,
        (v) => {
          state.undoStackSize = Math.round(v);
          savePrefs();
        },
        1,
        100,
        1,
        "步"
      );
      sec.add(undoSizeRow);
      this.rowSyncs.push(() => undoSizeRow.sync());
      const toastRow = SviControls.toggleRow(
        "操作提示条",
        "批量处理 ≥3 个元素时弹一条带「撤销」按钮的提示（单张不弹，避免噪音）。作用域：全页 · 生效时机：立即",
        () => state.actionToast !== false,
        (on) => {
          state.actionToast = !!on;
          savePrefs();
          if (!on) hideActionToast();
          showToast(on ? t("ui.toastActionToastOn", "操作提示条已开启") : t("ui.toastActionToastOff", "操作提示条已关闭"));
        }
      );
      sec.add(toastRow);
      this.rowSyncs.push(() => toastRow.sync());
      const sentinelRow = SviControls.toggleRow(
        "误反哨兵",
        "记录你的手动修正：同一张图 24 小时内被还原 2 次给出说明，同一类元素被还原 3 次提示可一键固化。只记录与提示，不自动写规则。作用域：本站 · 生效时机：立即",
        () => state.errorSentinel !== false,
        (on) => {
          state.errorSentinel = !!on;
          savePrefs();
          showToast(on ? t("ui.toastSentinelOn", "误反哨兵已开启") : t("ui.toastSentinelOff", "误反哨兵已关闭"));
        }
      );
      sec.add(sentinelRow);
      this.rowSyncs.push(() => sentinelRow.sync());
      const dist = sourceDistribution(processedLog.items);
      this.dataLoopDiag = SviControls.infoLine("本页判定来源：" + (dist.total ? dist.total + " 项 · " + Object.keys(dist.byReason).map((k) => (REASON_ZH[k] || k) + "×" + dist.byReason[k]).join(" / ") : "本页尚未处理任何元素"));
      sec.add(this.dataLoopDiag);
      const gradingRow = SviControls.toggleRow(
        "hits 分级（强 / 弱规则）",
        "默认关。开启后：命中 ≥ 强规则门 的学习规则保持现有优先级；已生效但未达强门的规则降为「弱规则」，只能覆盖像素判定、不再压过内置种子规则。开启会改变既有学习规则的行为，故默认关",
        () => state.learnGrading === true,
        (on) => {
          state.learnGrading = !!on;
          savePrefs();
          try {
            window.__svi_image_engine && window.__svi_image_engine.clearCacheAndRescan();
          } catch (e) {
          }
          showToast(on ? t("ui.toastLearnGradingOn", "hits 分级已开启（弱规则不再压过种子规则）") : t("ui.toastLearnGradingOff", "hits 分级已关闭（回到原优先级）"));
          refresh();
        }
      );
      sec.add(gradingRow);
      this.rowSyncs.push(() => gradingRow.sync());
      const strongRow = SviControls.sliderRow(
        "强规则门",
        "命中多少次算「强规则」（仅分级开启时有效）",
        () => state.learnStrongHits,
        (v) => {
          state.learnStrongHits = Math.round(v);
          savePrefs();
        },
        2,
        20,
        1,
        "次"
      );
      sec.add(strongRow);
      this.rowSyncs.push(() => strongRow.sync());
      const demoteRow = SviControls.toggleRow(
        "负反馈降级",
        "规则命中后若你手动覆盖该元素：该规则命中数归 1；连续 2 次被覆盖则自动禁用（可在 本站规则 列表里点「恢复」）。只减少错误自动化",
        () => state.learnDemote !== false,
        (on) => {
          state.learnDemote = !!on;
          savePrefs();
          showToast(on ? t("ui.toastLearnDemoteOn", "负反馈降级已开启") : t("ui.toastLearnDemoteOff", "负反馈降级已关闭"));
        }
      );
      sec.add(demoteRow);
      this.rowSyncs.push(() => demoteRow.sync());
      const shapeRow = SviControls.toggleRow(
        "形状跨站先验",
        "最弱兜底来源（默认关）：某「元素长相」在 ≥N 个不同站点上结论一致时，对新站同形元素直接给出结论。位置在所有种子规则之后、像素判定之前 —— 不是「像素缺失时才生效」，此处如实标注",
        () => state.shapePrior === true,
        (on) => {
          state.shapePrior = !!on;
          savePrefs();
          try {
            window.__svi_image_engine && window.__svi_image_engine.clearCacheAndRescan();
          } catch (e) {
          }
          showToast(on ? t("ui.toastShapePriorOn", "形状先验已开启") : t("ui.toastShapePriorOff", "形状先验已关闭"));
          refresh();
        }
      );
      sec.add(shapeRow);
      this.rowSyncs.push(() => shapeRow.sync());
      const shapeMinRow = SviControls.sliderRow(
        "形状先验门",
        "至少几个不同站点结论一致才采用",
        () => state.shapeMinHosts,
        (v) => {
          state.shapeMinHosts = Math.round(v);
          savePrefs();
        },
        2,
        20,
        1,
        "站"
      );
      sec.add(shapeMinRow);
      this.rowSyncs.push(() => shapeMinRow.sync());
      this.calibDiag = SviControls.infoLine(this.calibText());
      sec.add(this.calibDiag);
      sec.add(SviControls.btnRow([
        { label: "应用校准建议", onClick: () => this.applyCalibration() },
        { label: "恢复本站默认阈值", onClick: () => {
          if (calibrate.reset(profileKey())) {
            showToast(t("ui.toastCalResetOk", "已恢复本站默认阈值"));
            refresh();
          } else showToast(t("ui.toastCalResetNone", "本站没有被校准过"));
        } }
      ]));
      const calibRow = SviControls.toggleRow(
        "阈值自校准（自动收紧）",
        "按你的手动修正自动收紧本站判定阈值 —— 只会收紧（减少误反）；放松只在面板给建议、需你点按钮。可用上方「恢复本站默认阈值」撤销",
        () => state.calibrateAuto !== false,
        (on) => {
          state.calibrateAuto = !!on;
          savePrefs();
          showToast(on ? t("ui.toastCalAutoOn", "已开启自动收紧") : t("ui.toastCalAutoOff", "已关闭自动收紧（仅展示建议）"));
        }
      );
      sec.add(calibRow);
      this.rowSyncs.push(() => calibRow.sync());
      this.siteDistDiag = SviControls.infoLine(this.siteDistText());
      sec.add(this.siteDistDiag);
      this.shapeBox = document.createElement("div");
      sec.el.appendChild(this.shapeBox);
      this.refreshShapeTable();
      this.actionsDiag = SviControls.infoLine("当前启用动作：" + enabledActions().join(" / "));
      sec.add(this.actionsDiag);
      return sec.el;
    }
    // v5.3 校准建议文案 (面板)
    calibText() {
      try {
        const host = profileKey();
        const s = calibrate.suggest(host);
        const st = corrections.stats(host);
        const DIR = { tighten: "建议收紧", loosen: "建议放松（需手动）" };
        return "阈值校准：误反 " + st.falseInvert + " 次 / 误保 " + st.falseKeep + " 次" + (s.direction ? " · " + (DIR[s.direction] || s.direction) + "（" + s.reason + "）" : " · 无需调整（" + s.reason + "）") + (calibrate.calibrated(host) ? " · 本站已校准过" : "");
      } catch (e) {
        return "阈值校准：不可用";
      }
    }
    applyCalibration() {
      try {
        const host = profileKey();
        const s = calibrate.suggest(host);
        if (!s.direction) {
          showToast(t("ui.toastCalNone", "当前无需校准（" + s.reason + "）", { reason: s.reason }));
          return;
        }
        if (calibrate.apply(host, s.direction)) {
          showToast(s.direction === "tighten" ? t("ui.toastCalTighten", "已收紧本站判定阈值") : t("ui.toastCalLoosen", "已放松本站判定阈值"));
          if (this.calibDiag) this.calibDiag.setText(this.calibText());
        } else {
          showToast(t("ui.toastCalFail", "校准失败"));
        }
      } catch (e) {
        showToast(t("ui.toastCalFail", "校准失败"));
      }
    }
    // v5.3: 元素动作区块的诊断行刷新 (判定来源分布 / 阈值校准 / 启用动作)。
    // 由 openSettingsModal 调用 —— 诊断行必须随打开刷新, 不得停留在构建时的旧值。
    refreshActionsSection() {
      try {
        const d = sourceDistribution(processedLog.items);
        if (this.dataLoopDiag) {
          this.dataLoopDiag.setText("本页判定来源：" + (d.total ? d.total + " 项 · " + Object.keys(d.byReason).map((k) => (REASON_ZH[k] || k) + "×" + d.byReason[k]).join(" / ") : "本页尚未处理任何元素"));
        }
        if (this.calibDiag) this.calibDiag.setText(this.calibText());
        if (this.actionsDiag) this.actionsDiag.setText("当前启用动作：" + enabledActions().join(" / "));
        if (this.siteDistDiag) this.siteDistDiag.setText(this.siteDistText());
        this.refreshShapeTable();
      } catch (e) {
      }
    }
    // v5.3 全站维度累积 (只读聚合 stats 计数器 + 累积 log, 不重新采集)
    siteDistText() {
      try {
        const c = StatsManager.counters || {};
        const byReason = {};
        for (const e of StatsManager.log || []) {
          const r = e && (e.reason || e.type) || "unknown";
          byReason[r] = (byReason[r] || 0) + 1;
        }
        const top = Object.keys(byReason).sort((a, b) => byReason[b] - byReason[a]).slice(0, 5).map((k) => (REASON_ZH[k] || SKIP_REASON_ZH[k] || k) + "×" + byReason[k]).join(" / ");
        const st = corrections.stats(profileKey());
        return "全站累积：已分析 " + (c.imagesAnalyzed || 0) + " · 已反色 " + (c.imagesInverted || 0) + " · 本站误反还原 " + (st.falseInvert || 0) + (top ? " · 累积原因 top: " + top : "");
      } catch (e) {
        return "全站累积：不可用";
      }
    }
    // v5.3 形状先验表 (面板): 展示计数与涉及站点数, 支持逐个移除
    refreshShapeTable() {
      try {
        if (!this.shapeBox) return;
        this.shapeBox.textContent = "";
        const head = document.createElement("div");
        head.className = "svi-hint-line";
        head.textContent = state.shapePrior === true ? "形状先验表（已启用 · 门槛 " + state.shapeMinHosts + " 站）：" : "形状先验表（未启用，仅记录 —— 开关在上方）：";
        this.shapeBox.appendChild(head);
        const shapes = shapeStore.list().sort((a, b) => b.invert + b.keep - (a.invert + a.keep)).slice(0, 12);
        if (!shapes.length) {
          const empty = document.createElement("div");
          empty.className = "svi-hint-line";
          empty.textContent = "暂无形状记录 —— 手动修正或学习规则命中时会自动积累。";
          this.shapeBox.appendChild(empty);
          return;
        }
        for (const s of shapes) {
          const row = document.createElement("div");
          row.className = "svi-learned-row";
          const sig = document.createElement("span");
          sig.className = "svi-learned-stem";
          sig.textContent = s.sig;
          const cnt = document.createElement("span");
          cnt.className = "svi-learned-hits";
          cnt.textContent = "反色 " + s.invert + " / 原样 " + s.keep + " · " + s.hostCount + " 站";
          const del = document.createElement("button");
          del.className = "svi-mini-btn danger";
          del.textContent = "移除";
          del.addEventListener("click", (ev) => {
            ev.stopPropagation();
            shapeStore.remove(s.sig);
            this.refreshShapeTable();
          });
          row.append(sig, cnt, del);
          this.shapeBox.appendChild(row);
        }
      } catch (e) {
      }
    }
    // v5.5: 元素遮罩诊断行刷新 (与动作区块诊断同理 —— 必须随打开刷新)
    refreshPendingDiag() {
      try {
        const gate = pendingMaskGate();
        if (this.pendingDiag) {
          this.pendingDiag.setText("本站元素遮罩：" + (state.flashGuardLevel === "media" ? gate.armed ? "已启用（" + gate.reason + "）" : "未启用（" + gate.reason + "）" : "未启用（当前档位不是「文档黑底 + 元素遮罩」）"));
        }
        if (this.maskStatsDiag) {
          const c = StatsManager.counters || {};
          this.maskStatsDiag.setText("遮罩诊断：本会话已武装 " + (pendingMask.armed ? "是" : "否") + " · 当前遮住 " + pendingMask.count + " 个 · 平均遮罩时长 " + pendingMask.avgMs() + "ms · 预算超限 " + (c.maskBudgetExceeded || 0) + " 次 · 失败放行 " + (c.maskSettleFailures || 0) + " 次" + (runtime.maskPaused ? " · 本会话已暂停（Esc）" : ""));
        }
      } catch (e) {
      }
    }
    buildDataSection() {
      const sec = document.createElement("div");
      sec.className = "svi-modal-section";
      sec.id = "svi-sec-stats";
      sec.appendChild(SviControls.sectionTitle("数据与备份", "save"));
      this.storageBadgeLine = document.createElement("div");
      this.storageBadgeLine.className = "svi-modal-row";
      sec.appendChild(this.storageBadgeLine);
      sec.appendChild(SviControls.infoLine("规则文件：站点名单、本站设置、元素规则、学习规则与屏蔽色，可在任意页面之间传递。").row);
      sec.appendChild(SviControls.btnRow([
        { label: "导出规则文件", onClick: () => this.exportRulesFile() },
        { label: "导入并合并", onClick: () => this.importRulesFile(false) },
        { label: "导入并替换", onClick: () => this.importRulesFile(true) }
      ]).row);
      sec.appendChild(SviControls.infoLine("规则分发：填入 svi-rules 规则包链接拉取合并（重复条目自动去重，可重复导入）；学习成果包只含修正特征与命中数，可安全分享。").row);
      const packRow = document.createElement("div");
      sec.appendChild(SviControls.infoLine("以下为手动导入通道：需联网拉取，仅在你点击按钮时执行；脚本不会在启动或扫描时自动联网。").row);
      packRow.className = "svi-er-form";
      const packInput = document.createElement("input");
      packInput.type = "text";
      packInput.className = "svi-modal-text";
      packInput.placeholder = "规则包链接，如 https://example.com/svi-pack.import.json";
      const packBtn = document.createElement("button");
      packBtn.type = "button";
      packBtn.className = "svi-mini-btn";
      packBtn.textContent = "从链接导入";
      packBtn.addEventListener("click", () => {
        const url = packInput.value.trim();
        if (!url) {
          showToast(t("ui.toastRuleUrlRequired", "请先填入规则包链接"));
          return;
        }
        this.importRulesFromUrl(url);
      });
      packRow.appendChild(packInput);
      packRow.appendChild(packBtn);
      sec.appendChild(packRow);
      sec.appendChild(SviControls.btnRow([
        { label: "导出学习成果", onClick: () => this.exportLearnedPack() }
      ]).row);
      sec.appendChild(SviControls.infoLine("全量备份：全部偏好与本地数据的完整存档。").row);
      sec.appendChild(SviControls.btnRow([
        { label: "导出备份", onClick: () => this.exportStorageJson() },
        { label: "导入备份", onClick: () => this.importStorageJson() },
        {
          label: "清空本地数据",
          danger: true,
          onClick: () => {
            if (confirm(t("ui.confirmClearAll", "确认清空全部本地数据吗？\n(学习规则、时间线记忆与偏好将重置, 早期版本遗留键保留)"))) {
              Store.clearNamespace();
              ruleLearner.data = {};
              timelineLearner.data = {};
              this.refreshDataSection();
              showToast(t("ui.toastClearAllDone", "本地数据已清空 (学习数据与时间线已重置)"));
            }
          }
        }
      ]).row);
      this.storageKeysBox = document.createElement("div");
      sec.appendChild(this.storageKeysBox);
      const statsSubTitle = document.createElement("div");
      statsSubTitle.className = "svi-sub-title";
      statsSubTitle.textContent = "本地统计";
      sec.appendChild(statsSubTitle);
      this.statsGrid = document.createElement("div");
      this.statsGrid.className = "svi-stats-grid";
      sec.appendChild(this.statsGrid);
      sec.appendChild(SviControls.btnRow([
        { label: "复制统计", onClick: () => this.copyStatsJson() },
        { label: "下载统计", onClick: () => this.downloadStatsJson() },
        {
          label: "清空统计",
          danger: true,
          onClick: () => {
            if (confirm(t("ui.confirmClearStats", "确认清空本地统计数据吗？(偏好设置不受影响)"))) {
              StatsManager.clear();
              this.refreshDataSection();
              showToast(t("ui.toastClearStatsDone", "本地统计已清空"));
            }
          }
        }
      ]).row);
      this.fileHintLine = SviControls.infoLine("");
      sec.appendChild(this.fileHintLine.row);
      sec.appendChild(SviControls.infoLine("数据仅保存在浏览器本地并支持云同步通道，绝不自动上传；导出完全由你手动触发。").row);
      this.refreshDataSection();
      return sec;
    }
    refreshDataSection() {
      if (this.storageBadgeLine) {
        this.storageBadgeLine.textContent = "";
        const label = document.createElement("span");
        label.className = "svi-modal-label";
        label.textContent = "存储位置";
        const badge = document.createElement("span");
        badge.className = "svi-backend-badge";
        const names = {
          "chrome-sync": "浏览器云同步",
          "chrome-local": "浏览器本地",
          "gm": "油猴脚本存储",
          "local": "页面本地存储",
          "memory": "临时内存"
        };
        badge.textContent = names[Store.backend] || "浏览器本地";
        this.storageBadgeLine.append(label, badge);
      }
      if (this.storageKeysBox) {
        this.storageKeysBox.textContent = "";
        const entries = Store.describe();
        if (!entries.length) {
          const empty = document.createElement("div");
          empty.className = "svi-hint-line";
          empty.textContent = "暂无本地数据";
          this.storageKeysBox.appendChild(empty);
        }
        const KEY_ZH = {
          "svi:prefs": "偏好设置",
          "svi:overrides": "手动覆盖记忆",
          "svi:learned": "学习规则",
          "svi:timeline": "时间线记忆",
          "svi:stats": "本地统计"
        };
        for (const item of entries) {
          const row = document.createElement("div");
          row.className = "svi-store-key-row";
          const name = document.createElement("span");
          name.className = "svi-store-key-name";
          name.textContent = KEY_ZH[item.key] || item.key;
          name.title = item.key;
          const size = document.createElement("span");
          size.className = "svi-store-key-size";
          size.textContent = item.bytes + "B";
          const del = document.createElement("button");
          del.className = "svi-mini-btn danger";
          del.textContent = "删除";
          del.addEventListener("click", (e) => {
            e.stopPropagation();
            const logical = item.key.replace(/^svi:/, "");
            Store.remove(logical);
            Store.flush();
            this.refreshDataSection();
            showToast("已删除 " + (KEY_ZH[item.key] || item.key));
          });
          row.append(name, size, del);
          this.storageKeysBox.appendChild(row);
        }
      }
      if (this.statsGrid) {
        this.statsGrid.textContent = "";
        for (const entry of StatsManager.statEntries()) {
          const cell = document.createElement("div");
          cell.className = "svi-stats-cell";
          const label = document.createElement("span");
          label.className = "svi-stats-label";
          label.textContent = entry.label;
          const value = document.createElement("span");
          value.className = "svi-stats-value";
          value.textContent = entry.value;
          cell.append(label, value);
          this.statsGrid.appendChild(cell);
        }
      }
      if (this.fileHintLine) {
        let onFile = false;
        try {
          onFile = location.protocol === "file:";
        } catch (e) {
        }
        if (onFile && runtime.fileAccessBlocked) {
          this.fileHintLine.setText("本地文件页面：浏览器需允许油猴访问文件网址，否则文件图片无法分析。");
        } else if (onFile) {
          this.fileHintLine.setText("当前为本地文件页面：已启用兼容模式分析本地图片。");
        } else {
          this.fileHintLine.setText("");
        }
      }
    }
    // ==========================================
    // v3.3 规则文件导出与导入 (文件友好: 站点名单 / 本站设置 / 元素规则 / 学习规则 / 屏蔽色)
    // ==========================================
    exportRulesFile() {
      try {
        const payload = {
          kind: "svi-rules",
          schema: 1,
          version: SCRIPT_VERSION,
          exportedAt: (/* @__PURE__ */ new Date()).toISOString(),
          rules: {
            siteMode: state.siteMode || "all",
            siteBlacklist: (state.siteBlacklist || []).slice(),
            siteWhitelist: (state.siteWhitelist || []).slice(),
            siteOverrides: JSON.parse(JSON.stringify(state.siteOverrides || {})),
            elementRules: normalizeElementRules(state.elementRules),
            shieldColors: (state.shieldColors || []).slice(),
            bgExcludeSelectors: (state.bgExcludeSelectors || []).slice(),
            learned: JSON.parse(JSON.stringify(ruleLearner.data || {})),
            // v5.3: 形状先验一并导出, 但**只带计数不带 host 名**(脱敏: host 名属浏览痕迹)
            shapes: shapeStore.list().map((s) => ({ sig: s.sig, invert: s.invert, keep: s.keep, hostCount: s.hostCount }))
          }
        };
        if (downloadJsonFile("svi-rules-" + (/* @__PURE__ */ new Date()).toISOString().slice(0, 10) + ".json", payload)) {
          showToast("规则文件已开始下载");
        } else {
          showToast("导出失败");
        }
      } catch (e) {
        showToast("导出失败: " + e.message);
      }
    }
    // v4.5: 从链接拉取 svi-rules 规则包并合并 (分发订阅通道; GM 通道绕开页面 CSP)。
    // 合并幂等去重 → 直接执行, 不经 confirm (内容脚本对话框不可依赖)。
    // 允许 https 或环回 http (本地 http-server 网关工作流)。
    async importRulesFromUrl(url) {
      const target = String(url || "").trim();
      const okUrl = /^(https:\/\/\S+|http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/\S+)/i.test(target);
      if (!okUrl) {
        showToast(t("ui.toastRuleUrlInvalid", "请填入 https:// 规则包链接（本地调试允许 127.0.0.1/localhost）"));
        return;
      }
      showToast(t("ui.toastRuleFetching", "正在拉取规则包…"));
      try {
        const text = await gmFetchText(target);
        let parsed;
        try {
          parsed = JSON.parse(text);
        } catch (e) {
          showToast(t("ui.toastRuleBadJson", "导入失败: 不是有效 JSON"));
          return;
        }
        const rules = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed.rules || parsed : null;
        if (!rules || typeof rules !== "object" || Array.isArray(rules)) {
          showToast(t("ui.toastRuleBadPack", "导入失败: 不是有效的规则包"));
          return;
        }
        this.applyRulesPayload(rules, false);
        showToast(t("ui.toastRuleMerged", "规则包已合并导入"));
      } catch (e) {
        showToast(t("ui.toastImportFailMsg", "导入失败: " + e.message, { msg: e.message }));
      }
    }
    // v4.5: 仅导出学习成果 (Alt+点击修正积累) —— 隐私安全小包, 只含 host/特征/动作/命中数
    exportLearnedPack() {
      try {
        const learned = JSON.parse(JSON.stringify(ruleLearner.data || {}));
        if (!Object.keys(learned).length) {
          showToast("暂无学习成果 (Alt+点击修正积累后可导出)");
          return;
        }
        const payload = {
          kind: "svi-rules",
          schema: 1,
          version: SCRIPT_VERSION,
          exportedAt: (/* @__PURE__ */ new Date()).toISOString(),
          rules: { learned }
        };
        if (downloadJsonFile("svi-learned-pack-" + (/* @__PURE__ */ new Date()).toISOString().slice(0, 10) + ".json", payload)) {
          showToast("学习成果包已开始下载");
        } else {
          showToast("导出失败");
        }
      } catch (e) {
        showToast("导出失败: " + e.message);
      }
    }
    importRulesFile(replace) {
      pickJsonFile((parsed) => {
        try {
          const rules = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed.rules || parsed : null;
          if (!rules || typeof rules !== "object" || Array.isArray(rules)) {
            showToast("导入失败: 不是有效的规则文件");
            return;
          }
          const msg = replace ? "确认用文件中的规则整体替换当前规则吗？\n(文件中包含的各类规则将被覆盖, 文件中未包含的保持不变)" : "确认将文件中的规则合并进当前规则吗？\n(重复条目自动去重, 站点设置以文件为准, 学习规则保留命中更高者)";
          let preview = "";
          try {
            if (!replace && rules && rules.learned && typeof rules.learned === "object") {
              let conflicts = 0;
              let total = 0;
              for (const h of Object.keys(rules.learned)) {
                const inc = rules.learned[h];
                if (!inc || !Array.isArray(inc.rules)) continue;
                const local = ruleLearner.data[h] && ruleLearner.data[h].rules || [];
                const dry = mergeRulesInto(local, inc.rules);
                conflicts += dry.conflicts;
                total += inc.rules.length;
              }
              if (total) {
                preview = "\n\n将合并 " + total + " 条学习规则，其中 " + conflicts + " 条与本机方向冲突（冲突时保留命中数更高的一方，不累加）。";
              }
            }
          } catch (e) {
          }
          if (!confirm(msg + preview)) return;
          this.applyRulesPayload(rules, replace === true);
          showToast(replace ? "规则已替换导入" : "规则已合并导入");
        } catch (e) {
          showToast("导入失败: " + e.message);
        }
      }, () => showToast("导入失败: 文件读取或解析错误"));
    }
    // 规则载荷应用 (replace=true: 逐组覆盖文件中包含的组; false: 合并去重)
    applyRulesPayload(rules, replace) {
      const has = (k) => rules[k] !== void 0;
      const strList = (v) => Array.isArray(v) ? v.filter((s) => typeof s === "string" && s.trim()) : null;
      const uniq = (list) => {
        const seen = /* @__PURE__ */ new Set();
        const out = [];
        for (const item of list) {
          const k = JSON.stringify(item);
          if (!seen.has(k)) {
            seen.add(k);
            out.push(item);
          }
        }
        return out;
      };
      const sanitizeLearned = (src) => {
        const out = {};
        if (!src || typeof src !== "object" || Array.isArray(src)) return out;
        for (const host of Object.keys(src)) {
          const hd = src[host];
          const list = hd && Array.isArray(hd.rules) ? hd.rules : [];
          const clean = [];
          for (const r of list) {
            if (!r || typeof r.stem !== "string" || !r.stem) continue;
            clean.push({
              stem: r.stem,
              action: r.action === "protect" ? "protect" : "invert",
              hits: Math.max(0, Math.round(Number(r.hits) || 0)),
              lastAt: Number(r.lastAt) || 0
            });
          }
          if (clean.length) out[host] = { rules: clean.slice(-100) };
        }
        return out;
      };
      const mergeLearned = (inc) => {
        for (const host of Object.keys(inc)) {
          const hd = ruleLearner._hostData(host);
          hd.rules = mergeRulesInto(hd.rules, inc[host].rules).rules;
          if (hd.rules.length > 100) {
            hd.rules.sort((a, b) => (a.lastAt || 0) - (b.lastAt || 0));
            hd.rules = hd.rules.slice(-100);
          }
        }
        ruleLearner.persist();
      };
      const mergeShapes = (inc) => {
        if (!Array.isArray(inc)) return;
        try {
          const d = shapeStore.load();
          for (const s of inc) {
            if (!s || !s.sig) continue;
            const rec = d[s.sig] && typeof d[s.sig] === "object" ? d[s.sig] : { invert: 0, keep: 0, hosts: {} };
            if (!rec.hosts || typeof rec.hosts !== "object") rec.hosts = {};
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
        } catch (e) {
        }
      };
      if (replace) {
        if (has("siteMode") && ["all", "blacklist", "whitelist"].indexOf(rules.siteMode) !== -1) state.siteMode = rules.siteMode;
        const bl = strList(rules.siteBlacklist);
        if (bl) state.siteBlacklist = uniq(bl);
        const wl = strList(rules.siteWhitelist);
        if (wl) state.siteWhitelist = uniq(wl);
        if (has("siteOverrides") && rules.siteOverrides && typeof rules.siteOverrides === "object" && !Array.isArray(rules.siteOverrides)) {
          state.siteOverrides = {};
          for (const p of Object.keys(rules.siteOverrides)) {
            const inc = rules.siteOverrides[p];
            if (inc && typeof inc === "object" && !Array.isArray(inc)) state.siteOverrides[p] = Object.assign({}, inc);
          }
        }
        if (has("elementRules")) state.elementRules = normalizeElementRules(rules.elementRules);
        const sc = strList(rules.shieldColors);
        if (sc) state.shieldColors = uniq(sc.filter((c) => /^#[0-9a-fA-F]{6}$/.test(c)));
        const be = strList(rules.bgExcludeSelectors);
        if (be) state.bgExcludeSelectors = uniq(be);
        if (has("learned")) ruleLearner.data = sanitizeLearned(rules.learned);
      } else {
        state.siteBlacklist = uniq((state.siteBlacklist || []).concat(strList(rules.siteBlacklist) || []));
        state.siteWhitelist = uniq((state.siteWhitelist || []).concat(strList(rules.siteWhitelist) || []));
        if (rules.siteOverrides && typeof rules.siteOverrides === "object" && !Array.isArray(rules.siteOverrides)) {
          for (const p of Object.keys(rules.siteOverrides)) {
            const inc = rules.siteOverrides[p];
            if (!inc || typeof inc !== "object" || Array.isArray(inc)) continue;
            state.siteOverrides[p] = Object.assign({}, state.siteOverrides[p] || {}, inc);
          }
        }
        state.elementRules = normalizeElementRules((state.elementRules || []).concat(Array.isArray(rules.elementRules) ? rules.elementRules : []));
        state.shieldColors = uniq((state.shieldColors || []).concat((strList(rules.shieldColors) || []).filter((c) => /^#[0-9a-fA-F]{6}$/.test(c))));
        state.bgExcludeSelectors = uniq((state.bgExcludeSelectors || []).concat(strList(rules.bgExcludeSelectors) || []));
        mergeLearned(sanitizeLearned(rules.learned));
        mergeShapes(rules.shapes);
      }
      savePrefs();
      window.__svi_image_engine?.clearCacheAndRescan();
      updateImageFilterCss();
      try {
        applyPageDarkForSite(getSiteProfile().bgReplace === true);
      } catch (e) {
      }
      this.refreshSiteSection();
      this.refreshElementRules();
      this.refreshSmartSection();
      this.refreshDataSection();
      this.refreshShieldSection();
      this.syncVisuals();
    }
    exportStorageJson() {
      const payload = { schema: 1, exportedAt: (/* @__PURE__ */ new Date()).toISOString(), version: SCRIPT_VERSION, store: Store.exportAll() };
      if (downloadJsonFile("svi-storage-" + (/* @__PURE__ */ new Date()).toISOString().slice(0, 10) + ".json", payload)) {
        showToast(t("ui.toastBackupDownloaded", "备份文件已开始下载"));
      } else {
        showToast(t("ui.toastExportFail", "导出失败"));
      }
    }
    importStorageJson() {
      pickJsonFile((parsed) => {
        try {
          const payload = parsed && parsed.store ? parsed.store : parsed;
          const n = Store.importAll(payload);
          Store.flush();
          this.refreshDataSection();
          showToast(t("ui.toastBackupImported", "已导入 " + n + " 个数据项 (部分需刷新页面后生效)", { count: n }));
        } catch (e) {
          showToast(t("ui.toastBackupBad", "导入失败: 文件内容不是有效的备份数据"));
        }
      }, () => showToast(t("ui.toastImportReadErr", "导入失败: 文件读取或解析错误")));
    }
    // ==========================================
    // v2.0 模态区块: 站点与规则 (v3.3: 并入元素级规则与学习规则子块)
    // ==========================================
    buildSiteSection() {
      const sec = document.createElement("div");
      sec.className = "svi-modal-section";
      sec.id = "svi-sec-site";
      const secTitle = SviControls.sectionTitle("本站能力", "globe");
      const siteHostSpan = document.createElement("span");
      siteHostSpan.id = "svi-site-host";
      siteHostSpan.style.cssText = "font-size:10px; color:var(--svi-text-dim);";
      secTitle.appendChild(siteHostSpan);
      sec.appendChild(secTitle);
      const host = profileKey();
      const getOv = () => state.siteOverrides[host] || (state.siteOverrides[host] = {});
      this.siteRowSyncs = [];
      sec.appendChild(this.buildCapabilityCards());
      const siteFxRow = SviControls.selectRow(
        "本站图片特效",
        "仅作用于当前站点的图片特效模式",
        [{ v: "", label: "跟随全局", describe: "使用图片反色区块中设置的全局特效模式。" }].concat(
          IMG_FX_MODES.map((m) => ({ v: m.v, label: m.label, describe: m.describe + "仅本站生效。" }))
        ),
        () => getOv().imgFxMode || "",
        (v) => {
          if (v) {
            getOv().imgFxMode = v;
          } else {
            delete getOv().imgFxMode;
          }
          savePrefs();
          window.__svi_image_engine?.clearCacheAndRescan();
        }
      );
      sec.appendChild(siteFxRow.row);
      this.siteRowSyncs.push(siteFxRow.sync);
      const erCtl = SviControls.listEditor(
        "元素级规则",
        "按元素特征强制反色或保持原色，优先于自动判断与学习规则",
        {
          formCls: "svi-er-form",
          addLabel: "添加规则",
          emptyText: "暂无元素规则 —— 添加后对匹配元素强制生效。",
          getList: () => Array.isArray(state.elementRules) ? state.elementRules : [],
          fields: [
            { key: "scope", kind: "select", value: "site", options: [["site", "本站"], ["all", "全部站点"]] },
            { key: "action", kind: "select", value: "invert", options: [["invert", "强制反色"], ["protect", "保持原色"], ["recolor", "局部改色"]] },
            { key: "selector", kind: "text", placeholder: "元素特征，如 .ad-banner" }
          ],
          display: [
            { key: "pattern", cls: "svi-learned-action", alias: { "*": "全部站点" } },
            { key: "selector", cls: "svi-learned-stem", titleKey: "selector" },
            { key: "action", cls: "svi-learned-action", alias: { invert: "反色", protect: "保护", recolor: "改色" }, aliasCls: { protect: "protect", recolor: "recolor" } }
          ],
          onAdd: (values) => {
            const selector = String(values.selector || "").trim();
            if (!selector) {
              showToast("请先填写元素特征");
              return false;
            }
            const pattern = values.scope === "all" ? "*" : host;
            const action = values.action === "protect" ? "protect" : values.action === "recolor" ? "recolor" : "invert";
            const list = Array.isArray(state.elementRules) ? state.elementRules : state.elementRules = [];
            if (list.some((r) => r && r.pattern === pattern && r.selector === selector && r.action === action)) {
              showToast("该元素规则已存在");
              return false;
            }
            list.push({ id: hash32(pattern + "|" + selector + "|" + action + "|" + Date.now()), pattern, selector, action, note: "", createdAt: Date.now() });
            if (list.length > 200) state.elementRules = list.slice(-200);
            savePrefs();
            window.__svi_image_engine?.clearCacheAndRescan();
            try {
              const bgEng = window.__svi && window.__svi.engines ? window.__svi.engines.bgImage : null;
              if (bgEng && typeof bgEng.sweep === "function") bgEng.sweep();
            } catch (e) {
            }
            showToast("元素规则已添加");
            return true;
          },
          onRemove: (idx) => {
            const list = Array.isArray(state.elementRules) ? state.elementRules : [];
            list.splice(idx, 1);
            savePrefs();
            window.__svi_image_engine?.clearCacheAndRescan();
            try {
              const bgEng = window.__svi && window.__svi.engines ? window.__svi.engines.bgImage : null;
              if (bgEng && typeof bgEng.sweep === "function") bgEng.sweep();
            } catch (e) {
            }
          }
        }
      );
      this.elementRulesCtl = erCtl;
      sec.appendChild(erCtl.row);
      const learnTitle = document.createElement("div");
      learnTitle.className = "svi-sub-title";
      learnTitle.textContent = "学习规则";
      sec.appendChild(learnTitle);
      const seedRow = SviControls.toggleRow(
        "内置种子规则",
        "内置站点规则库作为兜底层，学习规则优先于它",
        () => state.rulesEnabled !== false,
        (v) => {
          state.rulesEnabled = v;
          savePrefs();
        }
      );
      sec.appendChild(seedRow.row);
      this.siteRowSyncs.push(seedRow.sync);
      const learnRow = SviControls.sliderRow("学习命中阈值", "同一特征手动修正达此次数后自动生效", () => state.learnHits, (n) => {
        state.learnHits = Math.round(n);
        savePrefs();
      }, 2, 6, 1, "次");
      sec.appendChild(learnRow.row);
      this.siteRowSyncs.push(learnRow.sync);
      sec.appendChild(SviControls.infoLine("本站已学习规则（Alt+点击修正积累）：").row);
      this.smartRulesBox = document.createElement("div");
      sec.appendChild(this.smartRulesBox);
      this.smartHint = SviControls.infoLine("");
      sec.appendChild(this.smartHint.row);
      this.refreshSmartSection();
      this.ruleSummary = document.createElement("div");
      this.ruleSummary.className = "svi-hint-line";
      sec.appendChild(this.ruleSummary);
      const rescanBtns = SviControls.btnRow([{
        icon: "refresh",
        label: "重扫本页背景",
        onClick: () => {
          const engine = window.__svi && window.__svi.engines ? window.__svi.engines.bgReplace : null;
          if (engine && engine.active) {
            engine.rescan();
            showToast(t("ui.toastBgRescan", "已重扫本页背景"));
          } else {
            showToast(t("ui.toastBgNotOn", "背景替换未开启"));
          }
        }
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
      const hostEl = document.getElementById("svi-site-host");
      if (hostEl) hostEl.textContent = "当前站点: " + host;
      for (const s of this.siteRowSyncs || []) {
        try {
          s();
        } catch (e) {
        }
      }
      if (this.ruleSummary) {
        const r = profile.builtin;
        const ovNote = profile.overridePattern ? " · 已应用本站自定义覆盖" : "";
        if (r) {
          this.ruleSummary.textContent = "";
          const b = document.createElement("b");
          b.textContent = r.name;
          this.ruleSummary.append(
            SviControls.h("span", { text: "内置规则: " }),
            b,
            SviControls.h("span", { text: ` · 保护选择器 ${r.protect.length} · 强制反色 ${r.forceInvert.length} · 背景图选择器 ${r.bgImageSelectors.length}${ovNote}` })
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
      const sec = SviControls.section(t("ui.secShieldTitle", "原色屏蔽"), t("ui.secShieldDesc", "这些颜色永不转换"), "svi-sec-shield");
      const ctl = SviControls.colorList(
        "屏蔽列表",
        "加入列表的原始颜色永不转换，背景替换与图片反色都会跳过，适合保护品牌色与警示色",
        () => Array.isArray(state.shieldColors) ? state.shieldColors : [],
        (next) => {
          state.shieldColors = next;
          savePrefs();
          window.__svi_image_engine?.clearCacheAndRescan();
        },
        { addLabel: "添加屏蔽颜色", emptyText: "暂无屏蔽颜色" }
      );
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
      const sec = SviControls.section(t("ui.secMediaTitle", "当前页媒体 / 已处理"), t("ui.secMediaDesc", "排查被改动的媒体，并逐项还原或固化规则"), "svi-sec-media", "layers");
      this.mediaShownCount = 200;
      this.mediaView = this.mediaView || "processed";
      sec.add(SviControls.btnRow([
        { icon: "list", label: "已处理", onClick: () => {
          this.mediaView = "processed";
          this.mediaShownCount = 200;
          this.refreshMediaSection();
        } },
        { icon: "layers", label: "全部媒体", onClick: () => {
          this.mediaView = "all";
          this.mediaShownCount = 200;
          this.refreshMediaSection();
        } }
      ]));
      sec.add(SviControls.btnRow([
        {
          icon: "refresh",
          label: "采集/刷新列表",
          onClick: () => {
            this.mediaShownCount = 200;
            this.refreshMediaSection();
            showToast(this.mediaView === "all" ? t("ui.toastMediaCollected", "已采集当前页媒体") : t("ui.toastMediaRefreshed", "已刷新已处理列表"));
          }
        },
        {
          icon: "undo",
          label: "全部还原",
          onClick: () => {
            const n = undoLast(undoMax());
            this.refreshMediaSection();
            showToast(n ? t("ui.toastRestoredCount", "已还原 " + n + " 项", { count: n }) : t("ui.toastRestoredNone", "没有可还原的记录"));
          }
        },
        {
          icon: "block",
          label: "本站不自动反色图片",
          onClick: () => {
            const ov = state.siteOverrides = state.siteOverrides || {};
            const key = profileKey();
            const cur = ov[key] && typeof ov[key] === "object" ? ov[key] : {};
            cur.imageInvert = false;
            ov[key] = cur;
            savePrefs();
            try {
              window.__svi_image_engine && window.__svi_image_engine.clearCacheAndRescan();
            } catch (e) {
            }
            showToast(t("ui.toastSiteImgDisabled", "本站已不再自动反色图片（仍可 Alt+点击单独反色）"));
          }
        }
      ]));
      this.mediaListBox = document.createElement("div");
      sec.el.appendChild(this.mediaListBox);
      this.mediaSummary = SviControls.infoLine("");
      sec.add(this.mediaSummary);
      const empty = document.createElement("div");
      empty.className = "svi-hint-line";
      empty.textContent = "尚未刷新 —— 点上方「采集/刷新列表」列出内容。「已处理」= 脚本本次会话改过什么（含原因与一键固化）；「全部媒体」= 页面上有什么。";
      this.mediaListBox.appendChild(empty);
      return sec.el;
    }
    // 媒体状态文本: 已反色 / 原样 / 跳过:原因 (决策快照驱动)
    mediaStateText(el) {
      try {
        if (el.getAttribute("data-svi-fx") && el.getAttribute("data-svi-fx-off") !== "true") return "已反色 (特效)";
        if (el.getAttribute("data-svi-fx-off") === "true") return "已还原 (杀停)";
        if (el.getAttribute("data-svi-inverted") === "true") return "已反色";
        if (el.getAttribute("data-svi-bginv") === "true") return "已反色";
        if (el.dataset && el.dataset.sviPoster === "light" && !el.classList.contains("svi-playing")) return "已反色 (海报)";
        const src = getMediaSrc(el);
        const engine = window.__svi_image_engine;
        const d = src && engine ? engine.decisionBySrc.get(src) : null;
        if (d && d.verdict === "skip") return "跳过:" + (SKIP_REASON_ZH[d.reason] || d.reason);
        if (d && d.verdict === "keep" && d.reason === "masked-dark") return "原样 (遮罩已暗)";
        if (d && d.verdict === "keep") return "原样";
        if (el.hasAttribute && el.hasAttribute("data-svi-failed")) return "分析失败 (待重试)";
        return "未处理";
      } catch (e) {
        return "未知";
      }
    }
    // 采集当前页媒体 (预算 400): img/video/canvas/svg/image/input-image + 背景图元素 + Shadow DOM
    collectPageMedia(budget) {
      const cap = budget || 400;
      const seen = /* @__PURE__ */ new Set();
      const out = [];
      const push = (el, type) => {
        try {
          if (!el || el.nodeType !== 1 || seen.has(el) || out.length >= cap) return;
          seen.add(el);
          out.push({ el, type });
        } catch (e) {
        }
      };
      try {
        const root = document.body || document.documentElement;
        if (!root || !root.querySelectorAll) return out;
        root.querySelectorAll('img, video, canvas, svg, image, input[type="image" i]').forEach((el) => {
          push(el, String(el.tagName).toLowerCase());
        });
        root.querySelectorAll("[data-svi-bginv]").forEach((el) => push(el, "bg"));
        const bgEng = window.__svi && window.__svi.engines ? window.__svi.engines.bgImage : null;
        if (bgEng && typeof bgEng.candidateSelector === "function") {
          try {
            const styleScanCap = 1500;
            let styleScanned = 0;
            root.querySelectorAll(bgEng.candidateSelector()).forEach((el) => {
              if (el.nodeType !== 1) return;
              if (styleScanned >= styleScanCap || out.length >= cap) return;
              styleScanned++;
              let bg = "";
              try {
                bg = window.getComputedStyle(el).backgroundImage || "";
              } catch (e) {
                return;
              }
              if (bg && bg.indexOf("url(") !== -1) push(el, "bg");
            });
          } catch (e) {
          }
        }
        ShadowDomRegistry.forEachRoot((sr) => {
          try {
            sr.querySelectorAll('img, video, canvas, svg, image, input[type="image" i]').forEach((el) => {
              push(el, String(el.tagName).toLowerCase());
            });
          } catch (e) {
          }
        });
      } catch (e) {
      }
      return out;
    }
    buildMediaRow(item) {
      const el = item.el;
      const row = document.createElement("div");
      row.className = "svi-media-row";
      const type = document.createElement("span");
      type.className = "svi-media-type";
      const TYPE_ZH = { img: "图片", video: "视频", canvas: "画布", svg: "矢量图", image: "矢量图", input: "输入图", bg: "背景图" };
      type.textContent = TYPE_ZH[item.type] || item.type;
      const size = mediaClientSize(el);
      let src = "";
      try {
        src = getMediaSrc(el) || "";
      } catch (e) {
        src = "";
      }
      if (!src && el.getAttribute) {
        try {
          src = (el.getAttribute("style") || "").slice(0, 60);
        } catch (e) {
          src = "";
        }
      }
      src = String(src).replace(/^data:[^,]*/, "data:…");
      if (src.length > 36) src = src.slice(0, 36) + "…";
      const meta = document.createElement("span");
      meta.className = "svi-media-meta";
      meta.textContent = size[0] + "×" + size[1] + " · " + src;
      const stateText = this.mediaStateText(el);
      const state2 = document.createElement("span");
      state2.className = "svi-media-state" + (stateText.indexOf("已反色") === 0 ? " inverted" : "") + (stateText.indexOf("跳过") === 0 ? " skipped" : "");
      state2.textContent = stateText;
      const actions = document.createElement("span");
      actions.className = "svi-media-actions";
      const toggleBtn = document.createElement("button");
      toggleBtn.className = "svi-mini-btn";
      toggleBtn.textContent = stateText.indexOf("已反色") === 0 ? "复原" : "反色";
      toggleBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        const engine = window.__svi_image_engine;
        if (engine && engine.toggleMediaOverride(el)) {
          this.refreshMediaSection();
        } else {
          showToast(t("ui.toastMediaNoToggle", "该媒体暂不支持切换 (可尝试 定位 后 Alt+点击)"));
        }
      });
      const locateBtn = document.createElement("button");
      locateBtn.className = "svi-mini-btn";
      locateBtn.textContent = "定位";
      locateBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        this.locateMedia(el);
      });
      actions.append(toggleBtn, locateBtn);
      row.append(type, meta, state2, actions);
      row._sviTarget = el;
      return row;
    }
    refreshMediaSection() {
      if (!this.mediaListBox) return;
      if (this.mediaView === "processed") {
        this.refreshProcessedSection();
        return;
      }
      this.mediaListBox.textContent = "";
      const items = this.collectPageMedia(400);
      if (!items.length) {
        const empty = document.createElement("div");
        empty.className = "svi-hint-line";
        empty.textContent = "本页未检测到媒体元素。";
        this.mediaListBox.appendChild(empty);
        if (this.mediaSummary) this.mediaSummary.setText("共 0 个媒体");
        return;
      }
      const shown = items.slice(0, Math.max(1, this.mediaShownCount || 200));
      for (const item of shown) {
        this.mediaListBox.appendChild(this.buildMediaRow(item));
      }
      if (items.length > shown.length) {
        const moreBtn = document.createElement("button");
        moreBtn.className = "svi-mini-btn";
        moreBtn.textContent = "加载更多 (剩余 " + (items.length - shown.length) + " 个)";
        moreBtn.addEventListener("click", () => {
          this.mediaShownCount += 200;
          this.refreshMediaSection();
        });
        this.mediaListBox.appendChild(moreBtn);
      }
      if (this.mediaSummary) {
        this.mediaSummary.setText("共 " + items.length + " 个媒体" + (items.length > shown.length ? " (已显示前 " + shown.length + " 个)" : "") + " · 状态随决策实时变化");
      }
    }
    // ==========================================
    // v5.2「已处理」视图 (任务 v5-2 R3 / R4)
    //   与「全部媒体」的本质区别: 这里列的是"脚本本次会话改了什么", 不是"页面上有什么"。
    //   每项可 切换(反退) / 定位 / 固化规则 —— 用户不必回到页面上寻找出问题的那张图。
    // ==========================================
    refreshProcessedSection() {
      if (!this.mediaListBox) return;
      this.mediaListBox.textContent = "";
      processedLog.prune();
      const now = Date.now();
      const items = processedLog.items.slice().reverse();
      items.sort((a, b) => {
        const ra = a.rechecked && now - (a.recheckedAt || 0) < 5e3 ? 1 : 0;
        const rb = b.rechecked && now - (b.recheckedAt || 0) < 5e3 ? 1 : 0;
        return rb - ra;
      });
      if (!items.length) {
        const empty = document.createElement("div");
        empty.className = "svi-hint-line";
        empty.textContent = "本次会话尚未处理任何元素。脚本自动处理、Alt+点击、Alt+Shift+点击（屏蔽）、Alt+M（遮罩）都会出现在这里。";
        this.mediaListBox.appendChild(empty);
        if (this.mediaSummary) this.mediaSummary.setText("已处理 0 项 · 可撤销 " + undoStack.items.length + " 项");
        return;
      }
      const shown = items.slice(0, Math.max(1, this.mediaShownCount || 200));
      for (const e of shown) this.mediaListBox.appendChild(this.buildProcessedRow(e));
      if (items.length > shown.length) {
        const moreBtn = document.createElement("button");
        moreBtn.className = "svi-mini-btn";
        moreBtn.textContent = "加载更多 (剩余 " + (items.length - shown.length) + " 项)";
        moreBtn.addEventListener("click", () => {
          this.mediaShownCount += 200;
          this.refreshProcessedSection();
        });
        this.mediaListBox.appendChild(moreBtn);
      }
      if (this.mediaSummary) {
        this.mediaSummary.setText("已处理 " + items.length + " 项 · 可撤销 " + undoStack.items.length + " 项" + (items.length > shown.length ? " (已显示前 " + shown.length + " 项)" : "") + " · 「固化」= 写成本站规则立即生效");
      }
    }
    buildProcessedRow(entry) {
      const el = entry.el;
      const row = document.createElement("div");
      row.className = "svi-media-row";
      const ACT_ZH = {
        invert: "反色",
        bgInvert: "背景反色",
        hide: "屏蔽",
        mask: "遮罩",
        dim: "压暗",
        keep: "保持",
        peek: "悬停复原"
      };
      const type = document.createElement("span");
      type.className = "svi-media-type";
      type.textContent = ACT_ZH[entry.actionId] || entry.actionId || "—";
      let src = String(entry.src || "").replace(/^data:[^,]*/, "data:…");
      if (src.length > 26) src = src.slice(0, 26) + "…";
      let when = "";
      try {
        when = new Date(entry.at).toLocaleTimeString();
      } catch (e) {
        when = "";
      }
      const meta = document.createElement("span");
      meta.className = "svi-media-meta";
      meta.textContent = (entry.stem || "(无可用选择器)") + " · " + when + (src ? " · " + src : "");
      const state2 = document.createElement("span");
      state2.className = "svi-media-state";
      const rzh = REASON_ZH[entry.reason] || entry.reason || "未知";
      const rechecked = entry.rechecked && Date.now() - (entry.recheckedAt || 0) < 5e3;
      state2.textContent = rechecked ? "已复检改判 · 原为 " + rzh : rzh;
      const actions = document.createElement("span");
      actions.className = "svi-media-actions";
      const undoBtn = document.createElement("button");
      undoBtn.className = "svi-mini-btn";
      undoBtn.textContent = "还原";
      undoBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        undoEntry(entry);
        const i = processedLog.items.indexOf(entry);
        if (i >= 0) processedLog.items.splice(i, 1);
        const j = undoStack.items.indexOf(entry);
        if (j >= 0) undoStack.items.splice(j, 1);
        this.refreshProcessedSection();
      });
      const locateBtn = document.createElement("button");
      locateBtn.className = "svi-mini-btn";
      locateBtn.textContent = "定位";
      locateBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        this.locateMedia(el);
      });
      const fixBtn = document.createElement("button");
      fixBtn.className = "svi-mini-btn";
      fixBtn.textContent = "固化";
      fixBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        this.fixRuleFor(entry);
      });
      actions.append(undoBtn, locateBtn, fixBtn);
      row.append(type, meta, state2, actions);
      row._sviTarget = el;
      return row;
    }
    // 固化: 把这次处理的结论写成本站规则并**立即生效** (hits 直接抬到 learnHits, 不必再点 2 次)
    fixRuleFor(entry) {
      try {
        const el = entry.el;
        if (!el || !el.isConnected) {
          showToast(t("ui.toastPinDisconnected", "该元素已不在页面上，无法固化"));
          return;
        }
        const action = entry.actionId === "hide" ? "hide" : entry.actionId === "mask" ? "mask" : "protect";
        const rule = ruleLearner.record(profileKey(), el, action, true);
        if (!rule) {
          showToast(t("ui.toastPinNoSelector", "固化失败：该元素没有可用的选择器"));
          return;
        }
        const label = { hide: "永久屏蔽", mask: "遮罩", protect: "永不反色" }[action] || action;
        showToast(t("ui.toastPinOk", "已固化「" + label + "」· 立即生效（可在 本站规则 里删除）", { label }));
        this.refreshProcessedSection();
      } catch (e) {
        showToast(t("ui.toastPinFail", "固化失败"));
      }
    }
    // 定位: scrollIntoView 居中 + 1.2s 描边闪烁 (仅 outline, 绝不改布局)
    locateMedia(el) {
      try {
        if (!el || el.nodeType !== 1) return;
        if (typeof el.scrollIntoView === "function") {
          el.scrollIntoView({ block: "center", behavior: "smooth" });
        }
        el.classList.add("svi-locate-flash");
        setTimeout(() => {
          try {
            el.classList.remove("svi-locate-flash");
          } catch (e) {
          }
        }, 1200);
      } catch (e) {
      }
    }
    async copyStatsJson() {
      const text = JSON.stringify(StatsManager.exportJson(), null, 2);
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(text);
          showToast(t("ui.toastStatsCopied", "统计已复制到剪贴板"));
          return;
        }
        throw new Error("clipboard unavailable");
      } catch (e) {
        try {
          const ta = document.createElement("textarea");
          ta.value = text;
          document.body.appendChild(ta);
          ta.select();
          document.execCommand("copy");
          document.body.removeChild(ta);
          showToast(t("ui.toastStatsCopied", "统计已复制到剪贴板"));
        } catch (e2) {
          showToast(t("ui.toastStatsCopyFail", "复制失败, 请使用下载统计"));
        }
      }
    }
    downloadStatsJson() {
      if (downloadJsonFile("svi-stats-" + (/* @__PURE__ */ new Date()).toISOString().slice(0, 10) + ".json", StatsManager.exportJson())) {
        showToast(t("ui.toastStatsDownloaded", "统计文件已开始下载"));
      } else {
        showToast(t("ui.toastDownloadFail", "下载失败"));
      }
    }
    openSettingsModal() {
      this.modalMask.classList.add("show");
      this.panel.classList.remove("show");
      if (this.modalControls) this.modalControls.syncAll();
      this.refreshSiteSection();
      this.refreshElementRules();
      this.refreshShieldSection();
      this.refreshDataSection();
      this.refreshSmartSection();
      this.refreshActionsSection();
      this.refreshPendingDiag();
      this.updateStatusBadge();
    }
    closeSettingsModal() {
      this.modalMask.classList.remove("show");
    }
    // Step B (R1): 可选 force 参 —— 不传保持"点药丸切换"语义; 传 false = 显式关闭
    //   (关闭按钮 / Esc 路径用), 传 true = 显式打开。既有无参调用点行为不变。
    togglePanel(force) {
      const show = force === void 0 ? !this.panel.classList.contains("show") : !!force;
      this.panel.classList.toggle("show", show);
      if (show) {
        this.updateStatusBadge();
      }
    }
    updateStatusBadge() {
      if (!this.statusBadge || !this.stateMachine) return;
      const sm = this.stateMachine;
      const isCors = sm.detector ? sm.detector.isCorsRestricted : true;
      this.dot.className = "svi-status-dot";
      this.statusBadge.className = "svi-card-status-badge";
      if (isCors) {
        this.dot.classList.add("cors-warn");
        this.statusBadge.classList.add("yellow");
        this.statusBadge.textContent = "跨域视频手动";
      } else if (state.autoDetect) {
        if (runtime.invertActive) {
          this.dot.classList.add("active-auto");
          this.statusBadge.classList.add("green");
          this.statusBadge.textContent = runtime.userRejectedScene ? "手动反色中" : "智能白底反色中";
        } else {
          this.statusBadge.textContent = runtime.userRejectedScene ? "人工保持原样" : "正常画面感知中";
        }
      } else {
        if (runtime.invertActive) {
          this.dot.classList.add("active-manual");
          this.statusBadge.classList.add("blue");
          this.statusBadge.textContent = "手动反色开启";
        } else {
          this.statusBadge.textContent = "反色已关闭";
        }
      }
      if (this.modalPerf && sm.detector && sm.detector.lastDurationMs > 0) {
        this.modalPerf.textContent = "";
        this.modalPerf.appendChild(SviControls.icon("bolt", "", "svi-btn-icon"));
        this.modalPerf.appendChild(SviControls.h("span", { text: `探测单次耗时: ~${sm.detector.lastDurationMs.toFixed(3)}ms (极致无感)` }));
      }
    }
    // ===== v4.0: 站点电源 / 页签 / 能力卡片 (全部热生效) =====
    setSitePower(v) {
      const host = profileKey();
      const ov = state.siteOverrides[host] || (state.siteOverrides[host] = {});
      ov.enabled = v;
      savePrefs();
      evaluateSitePower();
      this.refreshPowerUi();
      this.refreshCapCards();
      this.syncVisuals();
      showToast(v ? t("ui.toastSiteOn", "本站反色已开启 (热生效)") : t("ui.toastSiteOff", "本站反色已停用 (热生效)"));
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
      } catch (e) {
      }
      if (had) {
        savePrefs();
        evaluateSitePower();
        try {
          updateImageFilterCss();
        } catch (e) {
        }
        try {
          window.__svi_image_engine && window.__svi_image_engine.clearCacheAndRescan();
        } catch (e) {
        }
        this.refreshPowerUi();
        try {
          this.refreshCapCards();
        } catch (e) {
        }
        try {
          this.syncVisuals();
        } catch (e) {
        }
      }
      return had;
    }
    setSiteOffState(off) {
      this.siteOff = off;
      if (this.root) this.root.classList.toggle("svi-site-off", off);
      try {
        if (this.pill) {
          this.pill.title = off ? "本站反色已停用，点击恢复" : "反色控制面板";
          this.pill.setAttribute("aria-label", off ? "本站反色已停用，点击恢复" : "反色控制面板开关");
        }
      } catch (e) {
      }
    }
    refreshPowerUi() {
      let on = true;
      try {
        on = getSiteProfile().enabled !== false && scheduleActiveNow();
      } catch (e) {
      }
      if (this.powerSwitch) {
        this.powerSwitch.classList.toggle("on", on);
        this.powerSwitch.setAttribute("aria-checked", on ? "true" : "false");
      }
      if (this.powerStatus) {
        let text = on ? "反色运行中 · 关闭立即热生效" : "本站已停用 · 开启立即热生效";
        try {
          if (getSiteProfile().enabled !== false && !scheduleActiveNow()) {
            text = "定时模式: 当前时段已停用 · 可在全局页签调整";
          }
        } catch (e) {
        }
        this.powerStatus.textContent = text;
      }
    }
    buildPowerBanner() {
      const banner = document.createElement("div");
      banner.className = "svi4-power";
      const info = document.createElement("div");
      info.className = "svi4-power-info";
      const hostEl = document.createElement("div");
      hostEl.className = "svi4-host";
      let hostStr = "当前站点";
      try {
        hostStr = profileKey() || "本地文件";
      } catch (e) {
      }
      hostEl.textContent = hostStr;
      const statusEl = document.createElement("div");
      statusEl.className = "svi4-power-status";
      this.powerStatus = statusEl;
      info.append(hostEl, statusEl);
      const sw = document.createElement("button");
      sw.className = "svi4-switch";
      sw.setAttribute("role", "switch");
      sw.title = "本站电源: 热生效";
      sw.addEventListener("click", () => {
        this.setSitePower(getSiteProfile().enabled === false);
      });
      this.powerSwitch = sw;
      banner.append(info, sw);
      this.refreshPowerUi();
      return banner;
    }
    switchTab(key) {
      this.activeTab = key === "global" ? "global" : "site";
      if (this.sitePanelEl && this.globalPanelEl) {
        this.sitePanelEl.style.display = this.activeTab === "site" ? "" : "none";
        this.globalPanelEl.style.display = this.activeTab === "global" ? "" : "none";
      }
      for (const k of Object.keys(this.tabBtns)) {
        this.tabBtns[k].classList.toggle("active", k === this.activeTab);
      }
    }
    triStateOf(key) {
      let v;
      try {
        v = (state.siteOverrides[profileKey()] || {})[key];
      } catch (e) {
      }
      if (v === true) return "on";
      if (v === false) return "off";
      return "inherit";
    }
    buildCapabilityCards() {
      const defs = [
        { key: "imageInvert", icon: "image", name: "图片反色" },
        { key: "videoInvert", icon: "video", name: "视频反色" },
        { key: "bgReplace", icon: "moon", name: "背景替换" }
      ];
      const grid = document.createElement("div");
      grid.className = "svi4-cards";
      this.capCards = {};
      for (const d of defs) {
        const card = document.createElement("button");
        card.className = "svi4-card";
        card.title = "点击切换: 跟随全局 → 本站强制开 → 本站强制关 (热生效)";
        const icon = SviControls.icon(d.icon, "", "svi4-card-icon") || document.createElement("span");
        const name = document.createElement("span");
        name.className = "svi4-card-name";
        name.textContent = d.name;
        const stateEl = document.createElement("span");
        stateEl.className = "svi4-card-state";
        card.append(icon, name, stateEl);
        card.addEventListener("click", () => this.cycleTriState(d.key));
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
      if (cur === "inherit") ov[key] = true;
      else if (cur === "on") ov[key] = false;
      else delete ov[key];
      if (!Object.keys(ov).length) delete state.siteOverrides[host];
      savePrefs();
      try {
        if (key === "imageInvert") {
          updateImageFilterCss();
          window.__svi_image_engine && window.__svi_image_engine.clearCacheAndRescan();
        } else if (key === "bgReplace") {
          applyPageDarkForSite(getSiteProfile().bgReplace === true);
        } else if (key === "videoInvert" && getSiteProfile().videoInvert === false && runtime.invertActive) {
          const hil = window.__svi && window.__svi.engines ? window.__svi.engines.hil : null;
          if (hil) {
            runtime.invertActive = false;
            try {
              const cv = hil.probe && hil.probe.currentVideo;
              if (cv && hil.timeline) hil.timeline.recordEnd(cv);
            } catch (e) {
            }
            try {
              const cv2 = hil.probe && hil.probe.currentVideo;
              if (cv2) {
                cv2.style.removeProperty("filter");
                cv2.style.removeProperty("transition");
              }
            } catch (e) {
            }
            this.syncVisuals();
          }
        }
      } catch (e) {
      }
      this.refreshCapCards();
    }
    refreshCapCards() {
      for (const [key, stateEl] of Object.entries(this.capCards)) {
        const st = this.triStateOf(key);
        const card = stateEl.parentElement;
        card.classList.remove("st-on", "st-off");
        let eff = false;
        try {
          const p = getSiteProfile();
          if (key === "imageInvert") eff = p.imageInvert !== false;
          else if (key === "videoInvert") eff = p.videoInvert !== false;
          else eff = p.bgReplace === true;
        } catch (e) {
        }
        if (st === "on") {
          card.classList.add("st-on");
          stateEl.textContent = "本站强制开";
        } else if (st === "off") {
          card.classList.add("st-off");
          stateEl.textContent = "本站强制关";
        } else {
          stateEl.textContent = eff ? "跟随全局 · 开" : "跟随全局 · 关";
        }
      }
    }
    // v4.1: 全局页签的字体与可读性 (全部热生效)
    buildReadabilitySection() {
      const sec = document.createElement("div");
      sec.className = "svi-modal-section";
      sec.id = "svi-sec-readability";
      sec.appendChild(SviControls.sectionTitle("字体与可读性", "font"));
      const fontRow = SviControls.toggleRow(
        "字体覆盖",
        "全站强制使用所选字体，代码块与图标不受影响",
        () => state.fontOverride === true,
        (v) => {
          state.fontOverride = v;
          savePrefs();
          updateFontCss();
        }
      );
      sec.appendChild(fontRow.row);
      this.rowSyncs.push(fontRow.sync);
      const famRow = SviControls.selectRow(
        "字体风格",
        "字体覆盖开启时使用的字体族",
        [
          { v: "sans", label: "无衬线", describe: "系统默认无衬线，界面最清晰。" },
          { v: "serif", label: "衬线", describe: "宋体质感，适合长文阅读。" },
          { v: "mono", label: "等宽", describe: "等宽字体，代码风格。" },
          { v: "rounded", label: "圆体", describe: "圆滑字形，柔和护眼。" }
        ],
        () => state.fontFamilyPreset || "sans",
        (v) => {
          state.fontFamilyPreset = v;
          savePrefs();
          updateFontCss();
        }
      );
      sec.appendChild(famRow.row);
      this.rowSyncs.push(famRow.sync);
      const strokeRow = SviControls.sliderRow(
        "文字描边",
        "给正文文字加细描边提升对比，0 为关闭",
        () => state.textStroke,
        (n) => {
          state.textStroke = n;
          savePrefs();
          updateFontCss();
        },
        0,
        1,
        0.05,
        "px"
      );
      sec.appendChild(strokeRow.row);
      this.rowSyncs.push(strokeRow.sync);
      return sec;
    }
    // v4.2 P1/P2: 全局页签的动态主题调节 (桶配色生成参数; 变更立即重扫热生效)
    buildDynamicThemeSection() {
      const sec = document.createElement("div");
      sec.className = "svi-modal-section";
      sec.id = "svi-sec-dynamic";
      sec.appendChild(SviControls.sectionTitle("动态主题调节", "moon"));
      sec.appendChild(SviControls.infoLine("作用于背景替换引擎的生成配色 (非滤镜路径)；仅当本站卡片开启「背景替换」时可见效果，变更立即重扫生效。").row);
      const fgRow = SviControls.selectRow(
        "加载前保护（防白闪）",
        "页面起步即铺深色底消除白闪；「元素遮罩」档另对新插入的媒体先深色占位，判定后放行。默认开启，用户脚本与扩展均在 document-start 启动",
        [
          { v: "off", label: "关闭", describe: "不做任何加载前介入。" },
          { v: "document", label: "文档黑底", describe: "仅文档级黑底。" },
          { v: "media", label: "文档黑底 + 元素遮罩", describe: "另对新插入的媒体先深色占位，判定后放行（默认）。" }
        ],
        () => state.flashGuardLevel || "media",
        (v) => {
          state.flashGuardLevel = v;
          state.flashGuard = v !== "off";
          savePrefs();
          if (v === "off") {
            try {
              window.__svi && window.__svi.flashGuardOff && window.__svi.flashGuardOff();
            } catch (e) {
            }
            try {
              pendingMask.settleAll("level-off");
            } catch (e) {
            }
          }
          showToast(v === "off" ? "加载前保护已关闭" : v === "media" ? "已开启元素遮罩（自下次页面加载生效）" : "已切到文档黑底");
        }
      );
      sec.appendChild(fgRow.row);
      this.rowSyncs.push(fgRow.sync);
      const gateInfo = (() => {
        try {
          return pendingMaskGate();
        } catch (e) {
          return { armed: false, reason: "不可用" };
        }
      })();
      this.pendingDiag = SviControls.infoLine("本站元素遮罩：" + (state.flashGuardLevel === "media" ? gateInfo.armed ? "已启用（" + gateInfo.reason + "）" : "未启用（" + gateInfo.reason + "）" : "未启用（当前档位不是「文档黑底 + 元素遮罩」）"));
      sec.appendChild(this.pendingDiag.row);
      const pendRow = SviControls.toggleRow(
        "元素遮罩（pending 遮罩）",
        'media 档下对"本站已知会反色"的新插入媒体先遮住（visibility:hidden），判定完成即放行。三层预算兜底：总时长 / 元素数 / 单元素超时；判定失败立即放行原图。按 Esc（有东西被遮住时）或点下方按钮可一次性显示全部并暂停本会话',
        () => state.maskPending !== false,
        (on) => {
          state.maskPending = !!on;
          savePrefs();
          if (!on) {
            try {
              pendingMask.settleAll("switch-off");
            } catch (e) {
            }
          }
          showToast(on ? "元素遮罩已开启（自下次页面加载生效）" : "元素遮罩已关闭（本页已全部放行）");
          this.refreshPendingDiag();
        }
      );
      sec.appendChild(pendRow.row);
      this.rowSyncs.push(() => pendRow.sync());
      const maskBudgetRow = SviControls.sliderRow(
        "遮罩总时长预算",
        '超过即全部摘罩放行（防"页面一直白/一直黑"）',
        () => state.maskBudgetMs,
        (v) => {
          state.maskBudgetMs = Math.round(v);
          savePrefs();
        },
        200,
        5e3,
        100,
        "ms"
      );
      sec.appendChild(maskBudgetRow.row);
      this.rowSyncs.push(() => maskBudgetRow.sync());
      const maskMaxRow = SviControls.sliderRow(
        "遮罩元素数上限",
        "同时最多遮住多少个元素（超出部分不打标）",
        () => state.maskMaxElements,
        (v) => {
          state.maskMaxElements = Math.round(v);
          savePrefs();
        },
        1,
        500,
        1,
        "个"
      );
      sec.appendChild(maskMaxRow.row);
      this.rowSyncs.push(() => maskMaxRow.sync());
      const rateRow = SviControls.sliderRow(
        "本站启用门 · 历史反色率",
        "上次在本站的反色率超过此值判定为高反色率站点（首访也会先遮罩避免白色占位）",
        () => state.siteInvertRate,
        (v) => {
          state.siteInvertRate = v;
          savePrefs();
        },
        0.05,
        0.95,
        0.05,
        ""
      );
      sec.appendChild(rateRow.row);
      this.rowSyncs.push(() => rateRow.sync());
      sec.appendChild(SviControls.btnRow([
        { label: "立即显示全部（并暂停本会话）", onClick: () => {
          pendingMask.escape();
          this.refreshPendingDiag();
        } },
        { label: "本站强制启用 / 取消", onClick: () => {
          const host = profileKey();
          const ov = state.siteOverrides = state.siteOverrides || {};
          const cur = ov[host] && typeof ov[host] === "object" ? ov[host] : ov[host] = {};
          cur.pendingMask = cur.pendingMask === "on" ? "off" : "on";
          savePrefs();
          showToast(cur.pendingMask === "on" ? "本站已强制启用元素遮罩" : "本站已设为不遮");
          this.refreshPendingDiag();
        } }
      ]).row);
      this.maskStatsDiag = SviControls.infoLine("");
      sec.appendChild(this.maskStatsDiag.row);
      this.refreshPendingDiag();
      const rescanBgr = () => {
        try {
          const bgr = window.__svi && window.__svi.engines ? window.__svi.engines.bgReplace : null;
          if (bgr && typeof bgr.rescan === "function") bgr.rescan();
        } catch (e) {
        }
      };
      const toneRow = SviControls.selectRow(
        "色调",
        "背景与边框的主题基调",
        [
          { v: "pure-black", label: "纯黑", describe: "默认基调，纯黑背景，对比最强。" },
          { v: "dark-gray", label: "深灰", describe: "纯黑抬升为深灰底，长时间阅读更柔和。" },
          { v: "warm-black", label: "暖黑", describe: "低色温暖底，夜间护眼。" }
        ],
        () => state.bgTone || "pure-black",
        (v) => {
          state.bgTone = v;
          savePrefs();
          rescanBgr();
        }
      );
      sec.appendChild(toneRow.row);
      this.rowSyncs.push(toneRow.sync);
      const brightRow = SviControls.sliderRow(
        "页面亮度",
        "动态主题生成配色的整体亮度倍率",
        () => state.bgBrightness,
        (n) => {
          state.bgBrightness = n;
          savePrefs();
          rescanBgr();
        },
        0.6,
        1.4,
        0.05,
        "倍"
      );
      sec.appendChild(brightRow.row);
      this.rowSyncs.push(brightRow.sync);
      const contrastRow = SviControls.sliderRow(
        "页面对比度",
        "动态主题生成配色的整体对比度倍率",
        () => state.bgContrast,
        (n) => {
          state.bgContrast = n;
          savePrefs();
          rescanBgr();
        },
        0.7,
        1.5,
        0.05,
        "倍"
      );
      sec.appendChild(contrastRow.row);
      this.rowSyncs.push(contrastRow.sync);
      return sec;
    }
    // v4.2 P5: 全局页签的定时模式 (接入站点电源主闸, 跨零点热切换)
    buildSchedulerSection() {
      const sec = document.createElement("div");
      sec.className = "svi-modal-section";
      sec.id = "svi-sec-scheduler";
      sec.appendChild(SviControls.sectionTitle("定时模式", "clock"));
      const hours = [];
      for (let h = 0; h < 24; h++) hours.push({ v: String(h), label: h + " 时", describe: "" });
      const schedRow = SviControls.toggleRow(
        "定时启停",
        "仅在设定时段自动启用反色，时段外自动停用 (每分钟热切换)",
        () => state.scheduleEnabled === true,
        (v) => {
          state.scheduleEnabled = v;
          savePrefs();
          evaluateSitePower();
          this.refreshPowerUi();
        }
      );
      sec.appendChild(schedRow.row);
      this.rowSyncs.push(schedRow.sync);
      const startRow = SviControls.selectRow(
        "开始时刻",
        "进入启用时段的小时",
        hours,
        () => String(Math.round(Number(state.scheduleStart) || 0)),
        (v) => {
          state.scheduleStart = Math.round(Number(v)) || 0;
          savePrefs();
          evaluateSitePower();
          this.refreshPowerUi();
        }
      );
      sec.appendChild(startRow.row);
      this.rowSyncs.push(startRow.sync);
      const endRow = SviControls.selectRow(
        "结束时刻",
        "退出启用时段的小时 (可跨零点)",
        hours,
        () => String(Math.round(Number(state.scheduleEnd) || 0)),
        (v) => {
          state.scheduleEnd = Math.round(Number(v)) || 0;
          savePrefs();
          evaluateSitePower();
          this.refreshPowerUi();
        }
      );
      sec.appendChild(endRow.row);
      this.rowSyncs.push(endRow.sync);
      return sec;
    }
    // v4.0: 全局页签的站点名单 (自旧站点区块迁入; 变更热生效)
    buildSiteListsSection() {
      const sec = document.createElement("div");
      sec.className = "svi-modal-section";
      sec.id = "svi-sec-lists";
      sec.appendChild(SviControls.sectionTitle("站点名单", "list"));
      const modeRow = SviControls.selectRow(
        "站点管理模式",
        "控制脚本在哪些站点生效",
        [
          { v: "all", label: "全部启用", describe: "所有站点默认启用。" },
          { v: "blacklist", label: "黑名单", describe: "名单内站点停用，其余站点启用。" },
          { v: "whitelist", label: "白名单", describe: "仅名单内站点启用，其余停用。" }
        ],
        () => state.siteMode || "all",
        (v) => {
          state.siteMode = v;
          savePrefs();
          updateImageFilterCss();
          evaluateSitePower();
        }
      );
      sec.appendChild(modeRow.row);
      this.modeSelect = modeRow.select;
      this.siteRowSyncs.push(modeRow.sync);
      const blackRow = SviControls.textRow(null, null, () => (state.siteBlacklist || []).join("\n"), 3, (val) => {
        const lines = val.split(/\n+/).map((s) => s.trim()).filter(Boolean);
        state.siteBlacklist = lines;
        savePrefs();
        updateImageFilterCss();
        evaluateSitePower();
      }, "黑名单域名，每行一个，如 *.163.com");
      sec.appendChild(blackRow.row);
      this.blacklistTa = blackRow.ta;
      this.siteRowSyncs.push(blackRow.sync);
      const whiteRow = SviControls.textRow(null, null, () => (state.siteWhitelist || []).join("\n"), 3, (val) => {
        const lines = val.split(/\n+/).map((s) => s.trim()).filter(Boolean);
        state.siteWhitelist = lines;
        savePrefs();
        updateImageFilterCss();
        evaluateSitePower();
      }, "白名单域名，每行一个");
      sec.appendChild(whiteRow.row);
      this.whitelistTa = whiteRow.ta;
      this.siteRowSyncs.push(whiteRow.sync);
      return sec;
    }
    syncVisuals() {
      if (this.invertBtn) {
        this.invertBtn.textContent = runtime.invertActive ? t("ui.videoOn", "视频:开") : t("ui.videoOff", "视频:关");
        this.invertBtn.classList.toggle("active", runtime.invertActive);
      }
      if (this.autoBtn) {
        this.autoBtn.textContent = state.autoDetect ? t("ui.autoOn", "智能:开") : t("ui.autoOff", "智能:关");
        this.autoBtn.classList.toggle("active", state.autoDetect);
      }
      if (this.imgBtn) {
        const imgOn = !!state.imageInvert && getSiteProfile().imageInvert !== false;
        this.imgBtn.textContent = imgOn ? t("ui.imgOn", "图片:开") : t("ui.imgOff", "图片:关");
        this.imgBtn.classList.toggle("active", imgOn);
      }
      if (this.bgBtn) {
        const bgrOn = !!getSiteProfile().bgReplace;
        this.bgBtn.textContent = bgrOn ? t("ui.bgOn", "背景:开") : t("ui.bgOff", "背景:关");
        this.bgBtn.classList.toggle("active", bgrOn);
      }
      Object.entries(this.presetBtns).forEach(([id, btn]) => {
        btn.classList.toggle("selected", state.presetId === id);
      });
      this.updateStatusBadge();
    }
    bindShortcuts() {
      window.addEventListener("keydown", (e) => {
        const tag = e.target.tagName ? e.target.tagName.toLowerCase() : "";
        if (tag === "input" || tag === "textarea" || e.target.isContentEditable) return;
        if (e.altKey && (e.key === "i" || e.key === "I")) {
          e.preventDefault();
          if (this.stateMachine) this.stateMachine.onUserToggleInvert();
        } else if (e.altKey && (e.key === "a" || e.key === "A")) {
          e.preventDefault();
          if (this.stateMachine) this.stateMachine.onUserToggleAuto();
        } else if (e.altKey && !e.shiftKey && (e.key === "m" || e.key === "M")) {
          e.preventDefault();
          if (!actionEnabled("mask")) {
            showToast("遮罩未启用（设置 → 元素动作）");
            return;
          }
          try {
            const eng = window.__svi_image_engine;
            const target = eng ? eng.hoverTarget : null;
            if (!target) {
              showToast("请先把鼠标移到目标元素上，再按 Alt+M");
              return;
            }
            if (eng && typeof eng.toggleMask === "function") eng.toggleMask(target);
          } catch (err) {
          }
        } else if (e.altKey && e.shiftKey && (e.key === "z" || e.key === "Z")) {
          e.preventDefault();
          try {
            const eng = window.__svi_image_engine;
            if (eng && typeof eng.restoreAllHidden === "function") eng.restoreAllHidden();
          } catch (err) {
          }
        } else if (e.altKey && !e.shiftKey && (e.key === "z" || e.key === "Z")) {
          e.preventDefault();
          if (state.undoEnabled === false) {
            showToast("撤销已关闭（设置 → 元素动作）");
            return;
          }
          const done = undoLast(1);
          showToast(done ? "已撤销 1 项 · 还可撤销 " + undoStack.items.length + " 项" : "没有可撤销的记录");
        }
      });
    }
    bindFullscreen() {
      const handleFullscreen = () => {
        const isFullscreen = !!(document.fullscreenElement || document.webkitFullscreenElement || document.mozFullScreenElement);
        this.root.classList.toggle("svi-hidden-fullscreen", false);
        if (isFullscreen) {
          this.panel.classList.remove("show");
          this.closeSettingsModal();
        }
      };
      document.addEventListener("fullscreenchange", handleFullscreen);
      document.addEventListener("webkitfullscreenchange", handleFullscreen);
      document.addEventListener("mozfullscreenchange", handleFullscreen);
    }
    initDraggable() {
      const el = this.root;
      const pill = this.pill;
      const setPosition = (x, y, edge) => {
        el.style.top = `${y}px`;
        if (edge === "left") {
          el.style.left = "0px";
          el.style.right = "auto";
          el.classList.add("left-edge");
          pill.classList.add("left-edge");
        } else {
          el.style.right = "0px";
          el.style.left = "auto";
          el.classList.remove("left-edge");
          pill.classList.remove("left-edge");
        }
      };
      const savedY = state.pos.y || Math.round(window.innerHeight * 0.45);
      const savedEdge = state.pos.edge || "right";
      setPosition(0, savedY, savedEdge);
      let isDragging = false;
      let startY = 0;
      let originY = 0;
      pill.addEventListener("mousedown", (e) => {
        isDragging = true;
        startY = e.clientY;
        originY = el.getBoundingClientRect().top;
        document.body.style.userSelect = "none";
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
          document.body.style.userSelect = "";
          document.removeEventListener("mousemove", onMouseMove);
          document.removeEventListener("mouseup", onMouseUp);
          const finalY = el.getBoundingClientRect().top;
          const finalEdge = ev.clientX < window.innerWidth / 2 ? "left" : "right";
          setPosition(0, finalY, finalEdge);
          state.pos = { y: finalY, edge: finalEdge };
          savePrefs();
        };
        document.addEventListener("mousemove", onMouseMove);
        document.addEventListener("mouseup", onMouseUp);
      });
    }
  };

  // src/core/boot.js
  var _booted = false;
  var pendingMaskGate = () => ({ armed: false, reason: "未初始化" });
  var bootEngines = () => {
  };
  function boot() {
    if (_booted) return;
    _booted = true;
    if (!claimOwnership()) {
      window.__svi = {
        dormant: true,
        version: SCRIPT_VERSION
      };
      console.info("[SmartInvert] 检测到另一实例 (userscript/插件) 已接管本页, 本实例休眠启动");
      return;
    }
    injectStyles();
    ShadowDomRegistry.install();
    function setupFlashGuard() {
      try {
        if (state.flashGuardLevel === "off") return;
        const de = document.documentElement;
        if (!de) return;
        const prof = getSiteProfile();
        if (prof.enabled === false) return;
        if (!de.dataset.sviFlashguard) {
          de.dataset.sviFlashguard = "1";
          const st2 = document.createElement("style");
          st2.id = "svi-flashguard";
          st2.textContent = "html[data-svi-flashguard],html[data-svi-flashguard] body,html[data-svi-flashguard] #main,html[data-svi-flashguard] #content,html[data-svi-flashguard] #app{background:#000!important;color-scheme:dark!important}";
          (document.head || de).appendChild(st2);
        }
        const st = document.getElementById("svi-flashguard");
        let done = false;
        const t0 = Date.now();
        const iv = setInterval(() => {
          if (!de.hasAttribute("data-svi-bgr-on")) return;
          if (document.body && document.body.hasAttribute("data-svi-bgr-bg") || Date.now() - t0 > 8e3) off();
        }, 50);
        const off = () => {
          if (done) return;
          done = true;
          clearInterval(iv);
          try {
            st.remove();
          } catch (e) {
          }
          delete de.dataset.sviFlashguard;
          try {
            const bgr = window.__svi && window.__svi.engines ? window.__svi.engines.bgReplace : null;
            if (bgr && bgr.active && document.body) {
              bgr.processSubtree(document.documentElement, 8);
              bgr.applyCss();
            }
          } catch (e) {
          }
        };
        if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
          window.addEventListener("load", () => {
            if (!de.hasAttribute("data-svi-bgr-on") || document.body && document.body.hasAttribute("data-svi-bgr-bg") || Date.now() - t0 > 8e3) off();
          }, { once: true });
        }
        setTimeout(off, 1e4);
      } catch (e) {
      }
    }
    whenRootReady(setupFlashGuard);
    function tagInlineMedia(node) {
      if (!node || node.nodeType !== 1) return;
      try {
        const tag = String(node.tagName || "").toLowerCase();
        if (tag === "img") pendingMask.tag(node);
        else if (tag === "video" && node.getAttribute && node.getAttribute("poster")) pendingMask.tag(node);
        if (node.querySelectorAll) {
          node.querySelectorAll("img, video[poster]").forEach((el) => pendingMask.tag(el));
        }
      } catch (e) {
      }
    }
    function setupPendingMask() {
      try {
        if (state.flashGuardLevel !== "media" || state.maskPending === false) return;
        if (runtime.maskPaused) return;
        const de = document.documentElement;
        if (!de) return;
        if (de.hasAttribute("data-svi-masking") && pendingMask.armed) return;
        const gate = pendingMaskGate();
        if (!gate.armed) {
          runtime.pendingMaskReason = gate.reason;
          return;
        }
        runtime.pendingMaskReason = gate.reason;
        de.setAttribute("data-svi-masking", "1");
        pendingMask.armed = true;
        StatsManager.count("maskArmed");
        try {
          if (document.documentElement) {
            const cur = document.documentElement.querySelectorAll ? document.documentElement.querySelectorAll("img, video[poster]") : [];
            for (const el of cur) pendingMask.tag(el);
          }
        } catch (e) {
        }
        try {
          const mo = new MutationObserver((records) => {
            for (const m of records) {
              if (m.type !== "childList") continue;
              for (const n of m.addedNodes) tagInlineMedia(n);
            }
          });
          mo.observe(document, { childList: true, subtree: true });
          pendingMask.observer = mo;
        } catch (e) {
        }
      } catch (e) {
      }
    }
    pendingMaskGate = function pendingMaskGate2() {
      try {
        const host = profileKey();
        const prof = getSiteProfile();
        let hasForceInvert = false;
        try {
          hasForceInvert = Array.isArray(prof.forceInvert) && prof.forceInvert.length > 0;
        } catch (e) {
        }
        let hasLearnedInvert = false;
        try {
          hasLearnedInvert = ruleLearner.activeRules(host, void 0).some((r) => r.action === "invert");
        } catch (e) {
        }
        const st = siteMediaStore.stats(host);
        let override;
        try {
          const ov = (state.siteOverrides || {})[host];
          if (ov && typeof ov === "object" && (ov.pendingMask === "on" || ov.pendingMask === "off")) {
            override = ov.pendingMask;
          }
        } catch (e) {
        }
        return maskShouldArm(host, {
          override,
          hasForceInvert,
          hasLearnedInvert,
          seen: st.seen,
          inverted: st.inverted,
          minSeen: state.siteMinSeen,
          rateThreshold: state.siteInvertRate
        });
      } catch (e) {
        return { armed: false, reason: "门判定失败" };
      }
    };
    whenRootReady(setupPendingMask);
    const sviFlashGuardOff = function() {
      try {
        const st = document.getElementById("svi-flashguard");
        if (st && st.parentNode) st.parentNode.removeChild(st);
        if (document.documentElement) delete document.documentElement.dataset.sviFlashguard;
      } catch (e) {
      }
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
      console.warn("[SmartInvert] Site profile resolve failed:", e);
      try {
        siteProfile = resolveSiteProfile(location.hostname);
      } catch (e2) {
        siteProfile = resolveSiteProfile("");
      }
    }
    whenRootReady(updateImageFilterCss);
    whenRootReady(updateFontCss);
    StatsManager.load();
    whenRootReady(() => {
      try {
        syncMaskVars();
        setPeekGate(actionEnabled("peek"));
        if (actionEnabled("dim")) applyPageDim(true);
      } catch (e) {
      }
    });
    window.__svi = {
      version: SCRIPT_VERSION,
      variant: SVI_VARIANT,
      runtime,
      // v6.6 样式挂载契约 (单测/bench 契约): 唯一挂载入口 + 根就绪重放
      mountStyleNode,
      whenRootReady,
      sviStyleRoot,
      // v4.6: prefs 改为动态 getter —— Store.onRemoteLoaded 重指派 state 后,
      // 调试/单测句柄始终引用活状态, 消除句柄脱钩
      get prefs() {
        return state;
      },
      get profile() {
        return getSiteProfile();
      },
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
      invalidateProfileCache: () => {
        try {
          profileCache.clear();
        } catch (e) {
        }
      },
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
      engines: {}
    };
    window.__svi.flashGuardOff = sviFlashGuardOff;
    try {
      const reapplyPrefsFromStore = () => {
        try {
          setState(loadState());
          siteMediaStore.data = null;
          updateImageFilterCss();
          applyVideoTune();
          updateFontCss();
          syncMaskVars();
          setPeekGate(actionEnabled("peek"));
          if (actionEnabled("dim")) applyPageDim(true);
          else applyPageDim(false);
          setupPendingMask();
        } catch (e) {
        }
      };
      Store.onRemoteLoaded = reapplyPrefsFromStore;
      Store.init();
      if (typeof chrome !== "undefined" && chrome && chrome.storage && chrome.storage.onChanged) {
        const PREFIX_FOR_SUB = SVI_PREFIX;
        const areaNameOf = (b) => b === "chrome-local" ? "local" : "sync";
        let resyncTimer = null;
        chrome.storage.onChanged.addListener((changes, areaName) => {
          try {
            if (!changes || areaName !== areaNameOf(Store.backend)) return;
            const prefPrefix = PREFIX_FOR_SUB + "prefs";
            let hit = false;
            for (const k of Object.keys(changes)) {
              if (k === prefPrefix || k.indexOf(prefPrefix + ".") === 0 || k.indexOf(prefPrefix + "#") === 0) {
                hit = true;
                break;
              }
            }
            if (!hit) return;
            if (resyncTimer) clearTimeout(resyncTimer);
            resyncTimer = setTimeout(async () => {
              resyncTimer = null;
              try {
                if (!Store.ready) return;
                const changed = await Store.resyncLogical("prefs");
                if (changed) reapplyPrefsFromStore();
              } catch (e) {
              }
            }, 120);
          } catch (e) {
          }
        });
      }
    } catch (e) {
    }
    const siteEnabledAtBoot = siteProfile.enabled !== false;
    runtime.siteActive = siteEnabledAtBoot;
    const uiController = new UIController();
    window.__svi.ui = uiController;
    if (IS_TOP_FRAME) {
      whenRootReady(() => {
        try {
          if (!uiController.root) uiController.buildUI();
        } catch (e) {
        }
      });
    }
    if (IS_TOP_FRAME && typeof chrome !== "undefined" && chrome && chrome.runtime && chrome.runtime.onMessage) {
      try {
        chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
          try {
            if (!msg || typeof msg.type !== "string" || msg.type.indexOf("svi-") !== 0) return void 0;
            if (msg.type === "svi-get-snapshot") {
              const profile = getSiteProfile();
              sendResponse({
                ok: true,
                dormant: !!window.__svi.dormant,
                version: SCRIPT_VERSION,
                variant: SVI_VARIANT,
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
                imageInvertScoped: !!(profile.override && profile.override.imageInvert !== void 0),
                hoverRestore: state.hoverRestore === true,
                counts: {
                  img: document.images ? document.images.length : 0,
                  inverted: document.querySelectorAll('[data-svi-inverted="true"]').length,
                  fx: document.querySelectorAll("[data-svi-fx]").length,
                  bginv: document.querySelectorAll('[data-svi-bginv="true"]').length,
                  video: document.querySelectorAll("video").length
                },
                // v6.4: 站点名单的只读摘要（popup 的「站点」页签渲染用）。
                // 只**新增**字段，既有字段一律不动 —— 老 popup / 老调用方零影响。
                siteMode: state.siteMode || "all",
                blacklistCount: (state.siteBlacklist || []).length,
                whitelistCount: (state.siteWhitelist || []).length,
                overriddenSites: Object.keys(state.siteOverrides || {}).length,
                listPreview: ((state.siteMode === "whitelist" ? state.siteWhitelist : state.siteBlacklist) || []).slice(0, 4)
              });
            } else if (msg.type === "svi-site-power") {
              uiController.setSitePower(msg.on !== false);
              sendResponse({ ok: true, siteActive: runtime.siteActive !== false });
            } else if (msg.type === "svi-set-pref") {
              const key = String(msg.key || "");
              const v = msg.value;
              if (key === "imagePolicy" && ["balanced", "conservative", "aggressive"].indexOf(v) !== -1) {
                state.imagePolicy = v;
                savePrefs();
                try {
                  window.__svi_image_engine && window.__svi_image_engine.clearCacheAndRescan();
                } catch (e) {
                }
              } else if (key === "imgFxMode" && ["full", "luma", "key", "rect", "grayscale", "sepia", "brightness", "custom"].indexOf(v) !== -1) {
                state.imgFxMode = v;
                savePrefs();
                try {
                  window.__svi_image_engine && window.__svi_image_engine.clearCacheAndRescan();
                } catch (e) {
                }
              } else if (key === "presetId" && (v === "soft-gray" || v === "amoled")) {
                try {
                  uiController.stateMachine && uiController.stateMachine.onUserSelectPreset(v);
                } catch (e) {
                  state.presetId = v;
                  savePrefs();
                  updateImageFilterCss();
                }
              } else if (key === "hoverRestore") {
                state.hoverRestore = v === true;
                savePrefs();
                updateImageFilterCss();
              } else if (key === "imageInvert") {
                uiController.setImagesEffective(v !== false);
              } else {
                sendResponse({ ok: false, error: "unknown key: " + key });
                return void 0;
              }
              sendResponse({ ok: true });
            } else if (msg.type === "svi-site-reset") {
              const had = uiController.resetSiteOverrides();
              sendResponse({ ok: true, cleared: !!had, siteActive: runtime.siteActive !== false });
            } else if (msg.type === "svi-open-settings") {
              uiController.openSettingsModal();
              sendResponse({ ok: true });
            } else {
              sendResponse({ ok: false, error: "unknown type" });
            }
          } catch (e) {
            try {
              sendResponse({ ok: false, error: String(e) });
            } catch (e2) {
            }
          }
          return void 0;
        });
      } catch (e) {
      }
    }
    bootEngines = function bootEngines2() {
      if (window.__svi.enginesBooted) return;
      window.__svi.enginesBooted = true;
      whenBodyReady(() => {
        try {
          ShadowDomRegistry.collectExisting(1e3);
        } catch (e) {
        }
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
            applyVideoTune();
          } catch (e) {
            console.warn("[SmartInvert] VideoProbeManager init failed:", e);
          }
          try {
            detector = new LuminanceDetector();
            window.__svi.engines.detector = detector;
          } catch (e) {
            console.warn("[SmartInvert] LuminanceDetector init failed:", e);
          }
          try {
            videoFxEngine = new VideoFxEngine(probeManager);
            window.__svi.engines.videoFx = videoFxEngine;
          } catch (e) {
            console.warn("[SmartInvert] VideoFxEngine init failed:", e);
          }
          try {
            prefetchScanner = new VideoPrefetchScanner(timelineLearner);
            window.__svi.engines.prefetch = prefetchScanner;
          } catch (e) {
            console.warn("[SmartInvert] VideoPrefetchScanner init failed:", e);
          }
          try {
            stateMachine = new HILStateMachine(probeManager, detector, uiController, videoFxEngine);
            window.__svi.engines.hil = stateMachine;
          } catch (e) {
            console.warn("[SmartInvert] HILStateMachine init failed:", e);
          }
        }
        if (VARIANT_IMAGE_ENABLED) {
          try {
            imageEngine = new ImageInvertEngine();
            window.__svi.engines.image = imageEngine;
          } catch (e) {
            console.warn("[SmartInvert] ImageInvertEngine init failed:", e);
          }
          try {
            imageFxEngine = new ImageFxEngine();
            window.__svi.engines.imageFx = imageFxEngine;
          } catch (e) {
            console.warn("[SmartInvert] ImageFxEngine init failed:", e);
          }
          try {
            bgImageEngine = new BgImageEngine();
            window.__svi.engines.bgImage = bgImageEngine;
          } catch (e) {
            console.warn("[SmartInvert] BgImageEngine init failed:", e);
          }
          try {
            mediaCoverage = new MediaCoverageEngine();
            window.__svi.engines.mediaCoverage = mediaCoverage;
          } catch (e) {
            console.warn("[SmartInvert] MediaCoverageEngine init failed:", e);
          }
        }
        try {
          bgrEngine = new BackgroundReplaceEngine();
          window.__svi.engines.bgReplace = bgrEngine;
        } catch (e) {
          console.warn("[SmartInvert] BackgroundReplaceEngine init failed:", e);
        }
        if (IS_TOP_FRAME) {
          try {
            uiController.bindStateMachine(stateMachine);
          } catch (e) {
            console.warn("[SmartInvert] UI init failed:", e);
          }
        }
        try {
          if (getSiteProfile().bgReplace && bgrEngine) {
            applyPageDarkForSite(true);
          }
        } catch (e) {
        }
      });
    };
    if (siteEnabledAtBoot) {
      bootEngines();
    } else if (IS_TOP_FRAME) {
      window.__svi.disabled = true;
      console.info("[SmartInvert] 本站点已被用户设置禁用 (胶囊为电源态, 可热启用)");
      whenBodyReady(() => {
        try {
          uiController.buildUI();
        } catch (e) {
        }
        try {
          uiController.setSiteOffState(true);
        } catch (e) {
        }
      });
    }
    setInterval(() => {
      try {
        StatsManager.flush();
      } catch (e) {
      }
    }, 3e4);
    setInterval(() => {
      try {
        evaluateSitePower();
      } catch (e) {
      }
      try {
        window.__svi.ui && window.__svi.ui.refreshPowerUi();
      } catch (e) {
      }
    }, 6e4);
    function flushEverything() {
      try {
        StatsManager.flush();
      } catch (e) {
      }
      try {
        flushPrefsNow();
      } catch (e) {
      }
      try {
        Store.flush({ asUnload: true });
      } catch (e) {
      }
    }
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        flushEverything();
      }
    });
    if (typeof window.addEventListener === "function") {
      window.addEventListener("pagehide", () => {
        flushEverything();
      });
    }
  }

  // src/core/state-prefs.js
  var FONT_STACKS = {
    sans: '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif',
    serif: '"Noto Serif SC", "Source Han Serif SC", Georgia, "SimSun", serif',
    mono: 'ui-monospace, "Cascadia Code", Consolas, "JetBrains Mono", "Microsoft YaHei", monospace',
    rounded: '"HarmonyOS Sans SC", "MiSans", "PingFang SC", "YouYuan", "幼圆", "Microsoft YaHei", sans-serif'
  };
  var state = JSON.parse(JSON.stringify(DEFAULT_PREFS));
  function setState(next) {
    state = next;
    return state;
  }
  function initStatePrefs() {
    state = loadState();
    try {
      Store.migrateLegacy();
    } catch (e) {
    }
    try {
      Store.applyBackendPref();
    } catch (e) {
    }
    return state;
  }
  function loadState() {
    const defaults = JSON.parse(JSON.stringify(DEFAULT_PREFS));
    let stored = null;
    let fromLegacy = false;
    try {
      const nsPrefs = Store.get("prefs", null);
      if (nsPrefs && typeof nsPrefs === "object") {
        stored = nsPrefs;
      } else {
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
      if (!e || e.name !== "SecurityError") console.warn("[SmartInvert] Failed to load prefs:", e);
      stored = null;
    }
    const safeStored = stored && typeof stored === "object" ? stored : {};
    const merged = { ...defaults, ...safeStored };
    merged.imgPresets = { ...defaults.imgPresets, ...safeStored.imgPresets || {} };
    merged.imgFxParams = { ...defaults.imgFxParams, ...safeStored.imgFxParams || {} };
    merged.siteOverrides = { ...safeStored.siteOverrides || {} };
    merged.pos = { ...defaults.pos, ...safeStored.pos || {} };
    if (!Array.isArray(merged.siteBlacklist)) merged.siteBlacklist = [];
    if (!Array.isArray(merged.siteWhitelist)) merged.siteWhitelist = [];
    if (!Array.isArray(merged.bgExcludeSelectors)) merged.bgExcludeSelectors = [];
    if (!Array.isArray(merged.shieldColors)) merged.shieldColors = [];
    merged.shieldColors = merged.shieldColors.filter((c) => typeof c === "string" && /^#[0-9a-fA-F]{6}$/.test(c));
    if (!merged.manualOverrides || typeof merged.manualOverrides !== "object" || Array.isArray(merged.manualOverrides)) {
      merged.manualOverrides = {};
    }
    if (merged.siteMode !== "all" && merged.siteMode !== "blacklist" && merged.siteMode !== "whitelist") {
      merged.siteMode = "all";
    }
    if (["full", "luma", "key", "rect", "grayscale", "sepia", "brightness", "custom"].indexOf(merged.imgFxMode) === -1) {
      merged.imgFxMode = "full";
    }
    merged.imgFxParams.lumCutoff = clampNumber(merged.imgFxParams.lumCutoff, 100, 255, 190);
    merged.imgFxParams.satCutoff = clampNumber(merged.imgFxParams.satCutoff, 0, 1, 0.3);
    merged.imgFxParams.keyTol = clampNumber(merged.imgFxParams.keyTol, 10, 160, 60);
    if (typeof merged.imgFxParams.keyColor !== "string" || !/^#[0-9a-fA-F]{6}$/.test(merged.imgFxParams.keyColor)) {
      merged.imgFxParams.keyColor = "#ffffff";
    }
    if (["off", "full", "luma", "key"].indexOf(merged.videoFxMode) === -1) merged.videoFxMode = "off";
    if (["off", "reference", "takeover"].indexOf(merged.timelineMode) === -1) merged.timelineMode = "reference";
    merged.learnHits = Math.round(clampNumber(merged.learnHits, 2, 6, 2));
    if (merged.storeBackend !== "local" && merged.storeBackend !== "auto") merged.storeBackend = "auto";
    if (["balanced", "conservative", "aggressive"].indexOf(merged.imagePolicy) === -1) merged.imagePolicy = "balanced";
    merged.hoverRestore = merged.hoverRestore === true;
    merged.eagerScanBudget = Math.round(clampNumber(merged.eagerScanBudget, 10, 500, 80));
    merged.localFirstDecide = merged.localFirstDecide !== false;
    merged.videoTune = { ...defaults.videoTune, ...safeStored.videoTune || {} };
    merged.videoTune.enabled = merged.videoTune.enabled === true;
    merged.videoTune.brightness = clampNumber(merged.videoTune.brightness, 0.3, 1.7, 1);
    merged.videoTune.contrast = clampNumber(merged.videoTune.contrast, 0.3, 1.7, 1);
    merged.videoTune.saturate = clampNumber(merged.videoTune.saturate, 0, 2, 1);
    merged.videoTune.warmth = clampNumber(merged.videoTune.warmth, 0, 1, 0);
    merged.videoTune.grayscale = clampNumber(merged.videoTune.grayscale, 0, 1, 0);
    if (["center", "left", "right"].indexOf(merged.settingsLayout) === -1) merged.settingsLayout = "center";
    merged.settingsWidth = Math.round(clampNumber(merged.settingsWidth, 320, 600, 420));
    merged.elementRules = normalizeElementRules(merged.elementRules);
    merged.fontOverride = merged.fontOverride === true;
    if (!FONT_STACKS[merged.fontFamilyPreset]) merged.fontFamilyPreset = "sans";
    {
      const strokeN = Number(merged.textStroke);
      merged.textStroke = isNaN(strokeN) ? 0 : Math.max(0, Math.min(1, strokeN));
    }
    if (["pure-black", "dark-gray", "warm-black"].indexOf(merged.bgTone) === -1) merged.bgTone = "pure-black";
    merged.bgBrightness = clampNumber(merged.bgBrightness, 0.6, 1.4, 1);
    merged.bgContrast = clampNumber(merged.bgContrast, 0.7, 1.5, 1);
    merged.scheduleEnabled = merged.scheduleEnabled === true;
    merged.scheduleStart = Math.round(clampNumber(merged.scheduleStart, 0, 23, 21));
    merged.scheduleEnd = Math.round(clampNumber(merged.scheduleEnd, 0, 23, 7));
    merged.flashGuard = merged.flashGuard !== false;
    merged.maskAware = merged.maskAware !== false;
    {
      const a = merged.actions && typeof merged.actions === "object" && !Array.isArray(merged.actions) ? merged.actions : {};
      const sub = (k) => a[k] && typeof a[k] === "object" && !Array.isArray(a[k]) ? a[k] : {};
      merged.actions = {
        hide: { enabled: sub("hide").enabled === true, scope: sub("hide").scope === "rule" ? "rule" : "session" },
        mask: { enabled: sub("mask").enabled === true },
        dim: { enabled: sub("dim").enabled === true }
      };
      if (["solid", "dim", "frost"].indexOf(merged.maskStyle) === -1) merged.maskStyle = "dim";
      merged.maskHoverOpacity = clampNumber(merged.maskHoverOpacity, 0, 1, 0.15);
      merged.maskBlur = clampNumber(merged.maskBlur, 0, 40, 8);
      merged.pageDimOpacity = clampNumber(merged.pageDimOpacity, 0, 0.9, 0.35);
    }
    merged.undoEnabled = merged.undoEnabled !== false;
    merged.undoStackSize = Math.round(clampNumber(merged.undoStackSize, 1, 100, 30));
    merged.actionToast = merged.actionToast !== false;
    merged.errorSentinel = merged.errorSentinel !== false;
    merged.learnGrading = merged.learnGrading === true;
    merged.learnStrongHits = Math.round(clampNumber(merged.learnStrongHits, 2, 50, 5));
    merged.learnDemote = merged.learnDemote !== false;
    merged.shapePrior = merged.shapePrior === true;
    merged.shapeMinHosts = Math.round(clampNumber(merged.shapeMinHosts, 2, 20, 3));
    merged.calibrateAuto = merged.calibrateAuto !== false;
    merged.calibrateMinSamples = Math.round(clampNumber(merged.calibrateMinSamples, 1, 50, 5));
    merged.falseInvertRate = clampNumber(merged.falseInvertRate, 0.1, 0.9, 0.3);
    merged.frameSequence = merged.frameSequence !== false;
    merged.frameWindow = Math.round(clampNumber(merged.frameWindow, 2, 8, 3));
    merged.sceneDelta = clampNumber(merged.sceneDelta, 0.1, 0.9, 0.35);
    merged.flashWindowRatio = clampNumber(merged.flashWindowRatio, 0.2, 0.9, 0.5);
    merged.flashWhiteSkip = merged.flashWhiteSkip !== false;
    merged.animatedDetect = merged.animatedDetect !== false;
    if (["keep", "majority"].indexOf(merged.animMixedPolicy) === -1) merged.animMixedPolicy = "keep";
    merged.animAllLightRatio = clampNumber(merged.animAllLightRatio, 0.6, 1, 0.9);
    merged.frameSampleCap = Math.round(clampNumber(merged.frameSampleCap, 4, 200, 60));
    merged.animDecodeBudgetMs = Math.round(clampNumber(merged.animDecodeBudgetMs, 10, 300, 40));
    merged.animRecheckMs = Math.round(clampNumber(merged.animRecheckMs, 5, 600, 30));
    const rawLevel = safeStored && typeof safeStored === "object" ? safeStored.flashGuardLevel : void 0;
    if (["off", "document", "media"].indexOf(rawLevel) === -1) {
      merged.flashGuardLevel = merged.flashGuard === false ? "off" : "media";
    } else {
      merged.flashGuardLevel = rawLevel;
    }
    merged.flashGuard = merged.flashGuardLevel !== "off";
    merged.maskPending = merged.maskPending !== false;
    merged.maskBudgetMs = Math.round(clampNumber(merged.maskBudgetMs, 200, 5e3, 1200));
    merged.maskMaxElements = Math.round(clampNumber(merged.maskMaxElements, 1, 500, 80));
    merged.maskSettleTimeoutMs = Math.round(clampNumber(merged.maskSettleTimeoutMs, 200, 5e3, 800));
    merged.siteInvertRate = clampNumber(merged.siteInvertRate, 0.05, 0.95, 0.35);
    merged.siteMinSeen = Math.round(clampNumber(merged.siteMinSeen, 1, 50, 5));
    merged.regionSegment = merged.regionSegment === true;
    merged.regionGridN = Math.round(clampNumber(merged.regionGridN, 8, 32, 16));
    merged.regionMinAreaRatio = clampNumber(merged.regionMinAreaRatio, 0.01, 0.25, 0.03);
    merged.regionKRects = Math.round(clampNumber(merged.regionKRects, 0, 8, 3));
    merged.regionRender = merged.regionRender === true;
    merged.regionHeartbeatMs = Math.round(clampNumber(merged.regionHeartbeatMs, 200, 5e3, 1e3));
    merged.regionOverlayMax = Math.round(clampNumber(merged.regionOverlayMax, 1, 50, 8));
    merged.regionStaticOnly = merged.regionStaticOnly === true;
    merged.regionCorrect = merged.regionCorrect === true;
    merged.regionCalibrate = merged.regionCalibrate === true;
    merged.regionCalibrateMinSamples = Math.round(clampNumber(merged.regionCalibrateMinSamples, 2, 100, 5));
    merged.regionCalibrateStep = clampNumber(merged.regionCalibrateStep, 1e-3, 0.05, 5e-3);
    merged.videoSameFrameSync = merged.videoSameFrameSync !== false;
    merged.videoSwitchCooldownMs = Math.round(clampNumber(merged.videoSwitchCooldownMs, 0, 1e3, 180));
    merged.videoSeekMask = merged.videoSeekMask !== false;
    merged.videoPrefetchScan = merged.videoPrefetchScan === true;
    delete merged.invertActive;
    let overrides = Store.get("overrides", null);
    const modernOverrides = overrides && typeof overrides === "object" && !Array.isArray(overrides) ? overrides : null;
    if (!modernOverrides || Object.keys(modernOverrides).length === 0) {
      const legacyOverrides = {};
      let hasLegacy = false;
      if (safeStored && safeStored.manualOverrides && typeof safeStored.manualOverrides === "object" && !Array.isArray(safeStored.manualOverrides)) {
        Object.assign(legacyOverrides, safeStored.manualOverrides);
        hasLegacy = hasLegacy || Object.keys(safeStored.manualOverrides).length > 0;
      }
      try {
        const rawLegacy = localStorage.getItem(PREFS_KEY) || localStorage.getItem(LEGACY_KEY);
        if (rawLegacy) {
          const parsedLegacy = JSON.parse(rawLegacy);
          const mo = parsedLegacy && parsedLegacy.manualOverrides;
          if (mo && typeof mo === "object" && !Array.isArray(mo)) {
            Object.assign(legacyOverrides, mo);
            hasLegacy = hasLegacy || Object.keys(mo).length > 0;
          }
        }
      } catch (e) {
      }
      overrides = hasLegacy ? legacyOverrides : modernOverrides || {};
    } else {
      overrides = modernOverrides;
    }
    merged.manualOverrides = overrides;
    if (fromLegacy) {
      try {
        localStorage.setItem(PREFS_KEY, JSON.stringify(merged));
      } catch (e) {
      }
    }
    return merged;
  }
  function clampNumber(v, min, max, def) {
    const n = Number(v);
    if (!isFinite(n)) return def;
    return Math.max(min, Math.min(max, n));
  }
  function normalizeElementRules(list) {
    const src = Array.isArray(list) ? list.slice(-200) : [];
    const out = [];
    const seen = /* @__PURE__ */ new Set();
    for (const raw of src) {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
      const pattern = String(raw.pattern || "").trim();
      const selector = String(raw.selector || "").trim();
      const action = raw.action === "protect" ? "protect" : raw.action === "invert" ? "invert" : raw.action === "recolor" ? "recolor" : "";
      if (!pattern || !selector || !action) continue;
      const id = String(raw.id || hash32(pattern + "|" + selector + "|" + action));
      if (seen.has(id)) continue;
      seen.add(id);
      out.push({
        id,
        pattern,
        selector,
        action,
        note: typeof raw.note === "string" ? raw.note : "",
        createdAt: Number(raw.createdAt) || 0
      });
    }
    return out;
  }
  var savePrefsTimer = null;
  var prefsRevision = 0;
  function savePrefs() {
    prefsRevision++;
    clearTimeout(savePrefsTimer);
    savePrefsTimer = setTimeout(flushPrefsNow, 300);
  }
  function flushPrefsNow() {
    clearTimeout(savePrefsTimer);
    savePrefsTimer = null;
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(state));
    } catch (e) {
      console.warn("[SmartInvert] Failed to save prefs:", e);
    }
    try {
      const prefsCopy = Object.assign({}, state);
      delete prefsCopy.manualOverrides;
      Store.set("prefs", prefsCopy);
      Store.set("overrides", state.manualOverrides || {});
    } catch (e) {
    }
  }
  function getActiveFilter() {
    if (state.presetId === "custom") {
      const b = Number(state.brightness || 0.92).toFixed(2);
      const c = Number(state.contrast || 0.9).toFixed(2);
      const s = Number(state.saturate || 1).toFixed(2);
      const h = Math.round(state.hueRotate || 180);
      return `invert(1) hue-rotate(${h}deg) brightness(${b}) contrast(${c}) saturate(${s})`;
    }
    const p = PRESETS[state.presetId];
    return p ? p.filter : PRESETS["soft-gray"].filter;
  }
  function updateImageFilterCss() {
    const f = getActiveFilter();
    const t2 = state.transitionMs && state.transitionMs > 0 ? `filter ${state.transitionMs}ms cubic-bezier(0.4, 0, 0.2, 1)` : "none";
    const profile = getSiteProfile();
    const imgOn = !!state.imageInvert && runtime.siteActive !== false && profile.enabled !== false && profile.imageInvert !== false;
    const rootEl = document.documentElement;
    if (rootEl && rootEl.classList && rootEl.style) {
      rootEl.style.setProperty("--svi-img-filter", f);
      rootEl.style.setProperty("--svi-img-transition", t2);
      rootEl.classList.toggle("svi-img-invert-on", imgOn);
      rootEl.classList.toggle("svi-hover-restore", state.hoverRestore === true);
    }
    const bodyEl = document.body;
    if (bodyEl && bodyEl.classList) {
      bodyEl.classList.toggle("svi-img-invert-on", imgOn);
    }
  }
  function buildVideoTuneFilter(t2) {
    if (!t2 || t2.enabled !== true) return "";
    const clamp = (v, lo, hi, def) => {
      const n = Number(v);
      if (isNaN(n)) return def;
      return Math.min(hi, Math.max(lo, n));
    };
    const parts = [];
    const b = clamp(t2.brightness, 0.3, 1.7, 1);
    const c = clamp(t2.contrast, 0.3, 1.7, 1);
    const s = clamp(t2.saturate, 0, 2, 1);
    const w = clamp(t2.warmth, 0, 1, 0);
    const g = clamp(t2.grayscale, 0, 1, 0);
    if (Math.abs(b - 1) > 1e-3) parts.push(`brightness(${b.toFixed(2)})`);
    if (Math.abs(c - 1) > 1e-3) parts.push(`contrast(${c.toFixed(2)})`);
    if (Math.abs(s - 1) > 1e-3) parts.push(`saturate(${s.toFixed(2)})`);
    if (w > 1e-3) parts.push(`sepia(${w.toFixed(2)})`);
    if (g > 1e-3) parts.push(`grayscale(${g.toFixed(2)})`);
    return parts.join(" ");
  }
  function applyVideoTune() {
    const tuneFilter = buildVideoTuneFilter(state.videoTune);
    if (document.documentElement) {
      document.documentElement.style.setProperty("--svi-video-tune", tuneFilter || "none");
      document.documentElement.classList.toggle("svi-video-tune", !!tuneFilter);
    }
    const probe = window.__svi && window.__svi.engines ? window.__svi.engines.video : null;
    if (probe && probe.currentVideo) {
      probe.applyFilterToCurrent();
    }
  }
  function stripSviSideEffects() {
    try {
      document.querySelectorAll(
        "[data-svi-inverted], [data-svi-bginv], [data-svi-checked-src], [data-svi-fx], [data-svi-fx-off], [data-svi-checked], [data-svi-bgr-bg], [data-svi-bgr-bd], [data-svi-bgr-fg], [data-svi-region]"
      ).forEach((el) => {
        el.removeAttribute("data-svi-inverted");
        el.removeAttribute("data-svi-bginv");
        el.removeAttribute("data-svi-checked-src");
        el.removeAttribute("data-svi-fx");
        el.removeAttribute("data-svi-fx-off");
        el.removeAttribute("data-svi-checked");
        el.removeAttribute("data-svi-bgr-bg");
        el.removeAttribute("data-svi-bgr-bd");
        el.removeAttribute("data-svi-bgr-fg");
        el.removeAttribute("data-svi-region");
      });
      document.querySelectorAll(".svi-fx-overlay").forEach((el) => {
        try {
          el.remove();
        } catch (e) {
        }
      });
      document.querySelectorAll(".svi-region-overlay").forEach((el) => {
        try {
          el.remove();
        } catch (e) {
        }
      });
      try {
        RegionRenderEngine.unmountAll("site-off");
      } catch (e) {
      }
      document.querySelectorAll(".svi-playing, .svi-fx-hover").forEach((el) => {
        try {
          el.classList.remove("svi-playing", "svi-fx-hover");
        } catch (e) {
        }
      });
      try {
        document.documentElement.classList.remove("svi-font-on", "svi-stroke-on");
        document.documentElement.removeAttribute("data-svi-bgr-partial");
      } catch (e) {
      }
      document.querySelectorAll("video[data-svi-poster]").forEach((v) => {
        if (v.dataset) delete v.dataset.sviPoster;
      });
    } catch (e) {
    }
  }
  function applySitePower(on) {
    const eng = window.__svi && window.__svi.engines || {};
    if (!on) {
      if (runtime.siteActive === false) return;
      runtime.siteActive = false;
      const hil = eng.hil || null;
      if (hil && runtime.invertActive) {
        runtime.invertActive = false;
        try {
          const cv = hil.probe && hil.probe.currentVideo;
          if (cv && hil.timeline) hil.timeline.recordEnd(cv);
        } catch (e) {
        }
      }
      try {
        const cv = hil && hil.probe && hil.probe.currentVideo;
        if (cv) {
          cv.style.removeProperty("filter");
          cv.style.removeProperty("transition");
        }
      } catch (e) {
      }
      try {
        eng.videoFx && eng.videoFx.teardown();
      } catch (e) {
      }
      stripSviSideEffects();
      try {
        updateImageFilterCss();
      } catch (e) {
      }
      try {
        document.documentElement.classList.remove("svi-video-tune");
        document.documentElement.style.setProperty("--svi-video-tune", "none");
      } catch (e) {
      }
      try {
        applyPageDarkForSite(false);
      } catch (e) {
      }
      try {
        window.__svi.ui && window.__svi.ui.setSiteOffState(true);
      } catch (e) {
      }
    } else {
      if (runtime.siteActive === true) return;
      runtime.siteActive = true;
      if (!window.__svi.enginesBooted) {
        bootEngines();
      } else {
        try {
          window.__svi_image_engine && window.__svi_image_engine.clearCacheAndRescan();
        } catch (e) {
        }
        try {
          const bg = eng.bgImage;
          if (bg && typeof bg.sweep === "function") bg.sweep();
        } catch (e) {
        }
        try {
          applyPageDarkForSite(getSiteProfile().bgReplace === true);
        } catch (e) {
        }
      }
      try {
        updateImageFilterCss();
      } catch (e) {
      }
      try {
        applyVideoTune();
      } catch (e) {
      }
      try {
        updateFontCss();
      } catch (e) {
      }
      try {
        window.__svi.ui && window.__svi.ui.setSiteOffState(false);
      } catch (e) {
      }
      try {
        window.__svi.ui && window.__svi.ui.syncVisuals();
      } catch (e) {
      }
    }
  }
  function scheduleActiveNow() {
    if (!state.scheduleEnabled) return true;
    const h = (/* @__PURE__ */ new Date()).getHours();
    const s = Math.round(Number(state.scheduleStart) || 0);
    const e = Math.round(Number(state.scheduleEnd) || 0);
    if (s === e) return true;
    return s < e ? h >= s && h < e : h >= s || h < e;
  }
  function evaluateSitePower() {
    let on = true;
    try {
      on = getSiteProfile().enabled !== false && scheduleActiveNow();
    } catch (e) {
    }
    applySitePower(on);
  }
  function updateFontCss() {
    if (!document.documentElement) return;
    const on = state.fontOverride === true && runtime.siteActive !== false;
    const strokePx = Number(state.textStroke) || 0;
    const strokeOn = strokePx > 1e-3 && runtime.siteActive !== false;
    document.documentElement.style.setProperty("--svi-font-family", FONT_STACKS[state.fontFamilyPreset] || FONT_STACKS.sans);
    document.documentElement.style.setProperty("--svi-text-stroke", strokePx.toFixed(2) + "px");
    document.documentElement.classList.toggle("svi-font-on", on);
    document.documentElement.classList.toggle("svi-stroke-on", strokeOn);
  }

  // src/core/store.js
  var Store = {
    PREFIX: SVI_PREFIX,
    backend: "memory",
    // 'chrome-sync' | 'chrome-local' | 'gm' | 'local' | 'memory'
    mirror: /* @__PURE__ */ new Map(),
    // 逻辑键 → 已解析值 (内存镜像)
    pending: /* @__PURE__ */ new Set(),
    // 待落盘的逻辑键集合
    flushTimer: null,
    ready: false,
    useChunking: false,
    // chrome.storage.sync 单条 8KB 配额 → 大值分片
    CHUNK_SIZE: 7e3,
    // 每片 JSON 字符数 (预留元数据余量)
    _api: null,
    // 同步后端适配器 {get, set, remove, keys}
    _indexKey: "svi:index",
    // GM 后端无枚举 API → 维护键索引
    // ===== v6.4 R2e: 跨界面偏好同步 —— 版本旁路键 + 装载观察 =====
    // 症状 (R1b 实测): options 写 13 → 旧页 pagehide 整份回写 8 → 新值被覆盖。
    // 根因: 旧页的镜像**陈旧**(它从不知道 13), 而卸载时它无条件把内存里那份整份写回。
    // 本层做两件事:
    //   ① 旁路版本键 `svi:<逻辑键>.rev` (= 写入时刻毫秒时间戳)。为什么用旁路键而不是把版本塞进
    //      值里: 值的形状是**外部契约**(options 页渲染、规则包/备份导入导出都直接读它), 加外壳会
    //      一次性破坏兼容; 旁路键是纯加法, 老读者无视它。
    //   ② 记录"本标签页最后观察到的版本" `_revSeen`, 供两条通道使用: 卸载路径的仲裁 (见 flush 的
    //      opts.asUnload) 与 storage.onChanged 订阅 (见 §24 的跨界面同步接线)。
    _revSeen: /* @__PURE__ */ new Map(),
    // 逻辑键 → 最后观察到的版本号
    revKeyOf(logical) {
      return logical + ".rev";
    },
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
      } catch (e) {
        return 0;
      }
    },
    // 卸载路径的仲裁判据: 远端版本**比本页观察到的更新** → 本页已过期, 不许回写。
    staleForUnload(logical) {
      const seen = this._revSeen.get(logical) || 0;
      return this.readRevSync(logical) > seen;
    },
    // —— 后端探测 (一次性, boot 时; storeBackend 偏好由 applyBackendPref 在状态载入后应用) ——
    detectBackend() {
      try {
        if (typeof chrome !== "undefined" && chrome && chrome.storage && chrome.storage.sync) return "chrome-sync";
        if (typeof chrome !== "undefined" && chrome && chrome.storage && chrome.storage.local) return "chrome-local";
      } catch (e) {
      }
      if (typeof GM_getValue === "function" && typeof GM_setValue === "function") return "gm";
      try {
        if (typeof localStorage !== "undefined") return "local";
      } catch (e) {
      }
      return "memory";
    },
    // 用户强制本地后端 (storeBackend='local') 时降级重连 (放弃 chrome/GM 云同步)
    applyBackendPref() {
      try {
        if (state && state.storeBackend === "local" && this.backend !== "local" && this.backend !== "memory") {
          this.mirror.clear();
          this.pending.clear();
          this.backend = "local";
          this.useChunking = false;
          this._api = this._makeLocalApi();
          this.loadFromBackendSync();
        }
      } catch (e) {
      }
    },
    // —— 同步后端适配器 (闭包捕获前缀, 避免调用方 this 漂移) ——
    _makeLocalApi() {
      const P = this.PREFIX;
      return {
        get(k) {
          try {
            return localStorage.getItem(P + k);
          } catch (e) {
            return null;
          }
        },
        set(k, v) {
          try {
            localStorage.setItem(P + k, v);
          } catch (e) {
          }
        },
        remove(k) {
          try {
            localStorage.removeItem(P + k);
          } catch (e) {
          }
        },
        keys() {
          const out = [];
          try {
            for (let i = 0; i < localStorage.length; i++) {
              const k = localStorage.key(i);
              if (k && k.indexOf(P) === 0) out.push(k.slice(P.length));
            }
          } catch (e) {
          }
          return out;
        }
      };
    },
    _makeGmApi() {
      const P = this.PREFIX;
      const IDX = this._indexKey;
      return {
        get(k) {
          try {
            const v = GM_getValue(P + k);
            return v == null ? null : String(v);
          } catch (e) {
            return null;
          }
        },
        set(k, v) {
          try {
            GM_setValue(P + k, v);
          } catch (e) {
          }
        },
        remove(k) {
          try {
            GM_deleteValue(P + k);
          } catch (e) {
          }
        },
        keys() {
          const out = [];
          try {
            const idx = GM_getValue(IDX);
            if (typeof idx === "string" && idx) {
              for (const k of JSON.parse(idx)) out.push(String(k));
            }
          } catch (e) {
          }
          return out;
        }
      };
    },
    _makeMemoryApi() {
      const mem = /* @__PURE__ */ new Map();
      return {
        get(k) {
          return mem.has(k) ? mem.get(k) : null;
        },
        set(k, v) {
          mem.set(k, v);
        },
        remove(k) {
          mem.delete(k);
        },
        keys() {
          return Array.from(mem.keys());
        }
      };
    },
    // chrome.storage 异步适配 (仅插件内容脚本使用; userscript 无 chrome.storage)。
    // 回调内消费 chrome.runtime.lastError (配额满等), 避免控制台告警; set 返回是否成功,
    // 供 flush 的 sync→local 配额降级 (writeLogicalAsync → _degradeToLocal) 判定。
    _makeChromeApi(area) {
      const P = this.PREFIX;
      const lastError = () => {
        try {
          return typeof chrome !== "undefined" && chrome && chrome.runtime && chrome.runtime.lastError || null;
        } catch (e) {
          return null;
        }
      };
      return {
        async get(k) {
          const key = P + k;
          return new Promise((resolve) => {
            try {
              area.get(key, (res) => {
                if (lastError()) {
                  resolve(null);
                  return;
                }
                const v = res && res[key];
                resolve(v == null ? null : String(v));
              });
            } catch (e) {
              resolve(null);
            }
          });
        },
        async set(k, v) {
          return new Promise((resolve) => {
            try {
              area.set({ [P + k]: v }, () => resolve(!lastError()));
            } catch (e) {
              resolve(false);
            }
          });
        },
        async remove(k) {
          return new Promise((resolve) => {
            try {
              area.remove(P + k, () => resolve(!lastError()));
            } catch (e) {
              resolve(false);
            }
          });
        },
        async keys() {
          return new Promise((resolve) => {
            try {
              area.get(null, (res) => {
                if (lastError()) {
                  resolve([]);
                  return;
                }
                const out = [];
                for (const k of Object.keys(res || {})) {
                  if (k.indexOf(P) === 0) out.push(k.slice(P.length));
                }
                resolve(out);
              });
            } catch (e) {
              resolve([]);
            }
          });
        }
      };
    },
    // —— 启动 (同步部分): local/gm/memory 后端立即装载镜像;
    //     chrome 后端保持 ready=false, 由 init() 异步装载 (否则 init 会因 ready 提前返回,
    //     chrome.storage 永远不会读写 —— 插件版持久化将完全失效) ——
    bootSync() {
      this.backend = this.detectBackend();
      this.useChunking = this.backend === "chrome-sync";
      if (this.backend === "local") {
        this._api = this._makeLocalApi();
      } else if (this.backend === "gm") {
        this._api = this._makeGmApi();
      } else if (this.backend === "memory") {
        this._api = this._makeMemoryApi();
      }
      if (this._api) {
        this.loadFromBackendSync();
        this.ready = true;
      }
      return this.backend;
    },
    loadFromBackendSync() {
      try {
        const keys = this._api.keys();
        const metaKeys = /* @__PURE__ */ new Set();
        const plain = /* @__PURE__ */ new Set();
        for (const k of keys) {
          if (k.endsWith(".meta")) metaKeys.add(k.slice(0, -5));
          else if (k.endsWith(".rev")) this._revSeen.set(k.slice(0, -4), Number(this._api.get(k)) || 0);
          else plain.add(k);
        }
        for (const logical of /* @__PURE__ */ new Set([...metaKeys, ...plain])) {
          const raw = this.readRaw(logical);
          if (raw == null) continue;
          try {
            this.mirror.set(logical, JSON.parse(raw));
          } catch (e) {
          }
        }
        if (this.backend === "gm") this._syncGmIndex();
      } catch (e) {
      }
    },
    readRaw(logical) {
      try {
        const metaRaw = this._api.get(logical + ".meta");
        if (metaRaw) {
          const meta = JSON.parse(metaRaw);
          let s = "";
          for (let i = 0; i < (meta.chunks || 0); i++) {
            const part = this._api.get(logical + "#" + i);
            if (part == null) return null;
            s += part;
          }
          return s;
        }
      } catch (e) {
      }
      return this._api.get(logical);
    },
    _syncGmIndex() {
      try {
        const idx = /* @__PURE__ */ new Set();
        try {
          const raw = GM_getValue(this._indexKey);
          if (typeof raw === "string" && raw) {
            for (const k of JSON.parse(raw)) idx.add(String(k));
          }
        } catch (e) {
        }
        for (const k of this.mirror.keys()) idx.add(k);
        GM_setValue(this._indexKey, JSON.stringify(Array.from(idx)));
      } catch (e) {
      }
    },
    // —— 异步初始化 (chrome.storage 后端; userscript 环境直接完成) ——
    async init() {
      if (this.ready) return this.backend;
      if (!this._api) {
        this.backend = this.detectBackend();
      }
      this.useChunking = this.backend === "chrome-sync";
      if (this.backend === "chrome-sync" || this.backend === "chrome-local") {
        if (!this._api) {
          const area = this.backend === "chrome-sync" ? chrome.storage.sync : chrome.storage.local;
          this._api = this._makeChromeApi(area);
        }
        try {
          const keys = await this._api.keys();
          const metaKeys = /* @__PURE__ */ new Set();
          const plain = /* @__PURE__ */ new Set();
          for (const k of keys) {
            if (k.endsWith(".meta")) metaKeys.add(k.slice(0, -5));
            else if (k.endsWith(".rev")) {
              try {
                this._revSeen.set(k.slice(0, -4), Number(await this._api.get(k)) || 0);
              } catch (e) {
              }
            } else plain.add(k);
          }
          for (const logical of /* @__PURE__ */ new Set([...metaKeys, ...plain])) {
            const raw = await this.readRawAsync(logical);
            if (raw == null) continue;
            try {
              this.mirror.set(logical, JSON.parse(raw));
            } catch (e) {
            }
          }
        } catch (e) {
        }
      } else if (!this._api) {
        this.bootSync();
        return this.backend;
      }
      this.ready = true;
      this._remoteLoaded = true;
      try {
        this.migrateLegacy();
      } catch (e) {
      }
      if (this.pending.size) this._scheduleFlushSoon();
      if (typeof this.onRemoteLoaded === "function") {
        try {
          this.onRemoteLoaded();
        } catch (e) {
        }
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
        try {
          remoteRev = Number(await this._api.get(this.revKeyOf(logical))) || 0;
        } catch (e) {
        }
        const seen = this._revSeen.get(logical) || 0;
        if (remoteRev && remoteRev < seen) return false;
        const cur = this.mirror.get(logical);
        if (cur !== void 0 && JSON.stringify(cur) === raw) {
          if (remoteRev > seen) this._revSeen.set(logical, remoteRev);
          return false;
        }
        this.mirror.set(logical, JSON.parse(raw));
        if (remoteRev > seen) this._revSeen.set(logical, remoteRev);
        return true;
      } catch (e) {
        return false;
      }
    },
    async readRawAsync(logical) {
      try {
        const metaRaw = await this._api.get(logical + ".meta");
        if (metaRaw) {
          const meta = JSON.parse(metaRaw);
          let s = "";
          for (let i = 0; i < (meta.chunks || 0); i++) {
            const part = await this._api.get(logical + "#" + i);
            if (part == null) return null;
            s += part;
          }
          return s;
        }
      } catch (e) {
      }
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
        if (c >= 55296 && c <= 56319 && i + 1 < raw.length) {
          bytes = 4;
          advance = 2;
        } else if (c < 128) bytes = 1;
        else if (c < 2048) bytes = 2;
        else bytes = 3;
        if (acc + bytes > budget) {
          parts.push(raw.slice(start, i));
          start = i;
          acc = 0;
          continue;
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
      try {
        this.pending.add(logical);
      } catch (e) {
      }
      if (this.backend === "chrome-local" || this._degradedToLocal) {
        this._scheduleFlushSoon();
        return;
      }
      try {
        if (typeof chrome === "undefined" || !chrome || !chrome.storage || !chrome.storage.local) return;
        this._degradedToLocal = true;
        this.backend = "chrome-local";
        this.useChunking = false;
        this._api = this._makeChromeApi(chrome.storage.local);
        Promise.resolve(this._api.set(logical, JSON.stringify(value))).catch(() => {
        });
        for (const k of this.mirror.keys()) this.pending.add(k);
        this._scheduleFlushSoon();
        try {
          console.warn("[SmartInvert] chrome.storage.sync 配额受限, 已降级到 chrome.storage.local (数据不丢失)");
        } catch (e) {
        }
      } catch (e) {
      }
    },
    _scheduleFlushSoon() {
      if (this._degradeTimer) return;
      this._degradeTimer = setTimeout(() => {
        this._degradeTimer = null;
        try {
          this.flush();
        } catch (e) {
        }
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
        this.flushTimer = setTimeout(() => this.flush(), 400);
      }
    },
    remove(key) {
      this.mirror.delete(key);
      this.pending.add(key);
      this._removed = this._removed || /* @__PURE__ */ new Set();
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
      const removed = this._removed || /* @__PURE__ */ new Set();
      this._removed = /* @__PURE__ */ new Set();
      this._writeChunksSync = (logical, raw) => {
        this._clearChunksSync(logical);
        const parts = this.chunkRaw(raw);
        this._api.set(logical + ".meta", JSON.stringify({ chunks: parts.length, bytes: raw.length }));
        for (let i = 0; i < parts.length; i++) this._api.set(logical + "#" + i, parts[i]);
        this._api.remove(logical);
      };
      this._clearChunksSync = (logical) => {
        try {
          const metaRaw = this._api.get ? this._api.get(logical + ".meta") : null;
          if (metaRaw && typeof metaRaw === "string") {
            const meta = JSON.parse(metaRaw);
            for (let i = 0; i < (meta.chunks || 0) + 8; i++) this._api.remove(logical + "#" + i);
            this._api.remove(logical + ".meta");
          }
        } catch (e) {
        }
      };
      const writeLogical = (logical, value) => {
        const raw = JSON.stringify(value);
        if (this.useChunking && raw.length > this.CHUNK_SIZE) {
          this._writeChunksSync(logical, raw);
        } else {
          this._clearChunksSync(logical);
          this._api.set(logical, raw);
        }
      };
      for (const logical of jobs) {
        try {
          if (removed.has(logical) && !this.mirror.has(logical)) {
            if (this.backend === "chrome-sync" || this.backend === "chrome-local") {
              removeLogicalAsync(this, logical);
            } else {
              this._clearChunksSync(logical);
              this._api.remove(logical);
            }
            continue;
          }
          if (!this.mirror.has(logical)) continue;
          if (this.backend === "chrome-sync" || this.backend === "chrome-local") {
            writeLogicalAsync(this, logical, this.mirror.get(logical), asUnload);
          } else {
            if (asUnload && this.staleForUnload(logical)) {
              try {
                console.warn("[SmartInvert] 卸载回写已跳过: 远端 " + logical + " 比本页新 (跨界面同步仲裁)");
              } catch (e) {
              }
              continue;
            }
            writeLogical(logical, this.mirror.get(logical));
            const rev = this.nextRev(logical);
            try {
              this._api.set(this.revKeyOf(logical), String(rev));
            } catch (e) {
            }
            this._revSeen.set(logical, rev);
            if (this.backend === "gm") this._syncGmIndex();
          }
        } catch (e) {
        }
      }
      function writeLogicalAsync(store, logical, value, asUnload2) {
        const raw = JSON.stringify(value);
        Promise.resolve().then(async () => {
          if (asUnload2) {
            let remoteRev = 0;
            try {
              remoteRev = Number(await store._api.get(store.revKeyOf(logical))) || 0;
            } catch (e) {
            }
            if (remoteRev > (store._revSeen.get(logical) || 0)) {
              try {
                console.warn("[SmartInvert] 卸载回写已跳过: 远端 " + logical + " 比本页新 (跨界面同步仲裁)");
              } catch (e) {
              }
              return;
            }
          }
          if (store.useChunking && raw.length > store.CHUNK_SIZE) {
            const parts = store.chunkRaw(raw);
            try {
              const oldMeta = await store._api.get(logical + ".meta");
              if (oldMeta) {
                const m = JSON.parse(oldMeta);
                for (let i = 0; i < (m.chunks || 0) + 8; i++) await store._api.remove(logical + "#" + i);
                await store._api.remove(logical + ".meta");
              }
            } catch (e) {
            }
            const okMeta = await store._api.set(logical + ".meta", JSON.stringify({ chunks: parts.length, bytes: raw.length }));
            if (!okMeta) {
              store._degradeToLocal(logical, value);
              return;
            }
            for (let i = 0; i < parts.length; i++) {
              const ok = await store._api.set(logical + "#" + i, parts[i]);
              if (!ok) {
                store._degradeToLocal(logical, value);
                return;
              }
            }
            await store._api.remove(logical);
          } else {
            const ok = await store._api.set(logical, raw);
            if (!ok) {
              store._degradeToLocal(logical, value);
              return;
            }
          }
          const rev = store.nextRev(logical);
          try {
            await store._api.set(store.revKeyOf(logical), String(rev));
          } catch (e) {
          }
          store._revSeen.set(logical, rev);
        }).catch(() => {
        });
      }
      function removeLogicalAsync(store, logical) {
        Promise.resolve().then(async () => {
          try {
            const metaRaw = await store._api.get(logical + ".meta");
            if (metaRaw) {
              try {
                const meta = JSON.parse(metaRaw);
                for (let i = 0; i < (meta.chunks || 0) + 8; i++) await store._api.remove(logical + "#" + i);
                await store._api.remove(logical + ".meta");
              } catch (e) {
              }
            }
          } catch (e) {
          }
          await store._api.remove(logical);
        }).catch(() => {
        });
      }
    },
    // —— 存储管理 UI 支持 ——
    describe() {
      const out = [];
      for (const k of this.mirror.keys()) {
        let bytes = 0;
        let preview = "";
        try {
          const raw = JSON.stringify(this.mirror.get(k));
          bytes = raw ? raw.length : 0;
          preview = raw ? raw.slice(0, 60) : "";
        } catch (e) {
        }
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
      if (!obj || typeof obj !== "object" || Array.isArray(obj)) return 0;
      let n = 0;
      for (const fullKey of Object.keys(obj)) {
        if (typeof fullKey !== "string" || fullKey.indexOf(this.PREFIX) !== 0) continue;
        const logical = fullKey.slice(this.PREFIX.length);
        if (!logical || logical.endsWith(".meta") || logical.indexOf("#") !== -1) continue;
        try {
          this.set(logical, obj[fullKey]);
          n++;
        } catch (e) {
        }
      }
      return n;
    },
    clearNamespace() {
      const keys = this.mirror.keys();
      for (const k of Array.from(keys)) this.remove(k);
      try {
        for (const k of this._api.keys()) {
          if (k.endsWith(".meta") || k.indexOf("#") !== -1) this._api.remove(k);
        }
      } catch (e) {
      }
      this.flush();
    },
    // —— 遗留键迁移 (v2.0 → svi: 命名空间; 遗留键永不删除, 便于回滚) ——
    migrateLegacy() {
      if ((this.backend === "chrome-sync" || this.backend === "chrome-local") && !this._remoteLoaded) return false;
      if (this.mirror.has("prefs")) return false;
      let legacy = null;
      try {
        const raw = localStorage.getItem(PREFS_KEY) || localStorage.getItem(LEGACY_KEY);
        if (raw) legacy = JSON.parse(raw);
      } catch (e) {
        legacy = null;
      }
      if (legacy && typeof legacy === "object" && !Array.isArray(legacy)) {
        const mo = legacy.manualOverrides;
        const prefsCopy = Object.assign({}, legacy);
        delete prefsCopy.manualOverrides;
        this.set("prefs", prefsCopy);
        if (mo && typeof mo === "object" && !Array.isArray(mo)) this.set("overrides", mo);
      }
      try {
        const sraw = localStorage.getItem(STATS_KEY);
        if (sraw && !this.mirror.has("stats")) this.set("stats", JSON.parse(sraw));
      } catch (e) {
      }
      return true;
    },
    // —— 测试钩子: 替换后端适配器 (Node 单测 chrome.storage 模拟用) ——
    __useBackend(name, api) {
      this.backend = name;
      this.useChunking = name === "chrome-sync";
      this._api = api;
      this.ready = true;
    }
  };

  // src/entry/userscript.js
  Store.bootSync();
  initStatePrefs();
  ruleLearner.reload();
  timelineLearner.reload();
  boot();
  if (typeof window !== "undefined" && window.__svi && !window.__svi.dormant) {
    window.__svi.settingsSchema = SVI_SETTINGS_SCHEMA;
    window.__svi.i18n = { getLocale, setLocale, t, tSchemaGroup, tSchemaItem };
  }
})();
})();
