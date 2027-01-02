import { SVI_VARIANT as SVI_BUILD_VARIANT, VARIANT_IMAGE_ENABLED, VARIANT_VIDEO_ENABLED } from '../shared/variant.ts';

  // ==========================================
  // 1. 配置与常量定义
  // ==========================================
  export const SCRIPT_VERSION = '0.7.2-rc.9';

  // 静默日志门控: 正常浏览零控制台输出，仅当 window.__svi_debug === true 时打印诊断日志
  export function debugInfo(...args) {
    try {
      if (typeof globalThis !== 'undefined' && globalThis.__svi_debug === true && typeof console !== 'undefined' && console.info) {
        console.info(...args);
      }
    } catch (e) { /* ignore */ }
  }
  export function debugWarn(...args) {
    try {
      if (typeof globalThis !== 'undefined' && globalThis.__svi_debug === true && typeof console !== 'undefined' && console.warn) {
        console.warn(...args);
      }
    } catch (e) { /* ignore */ }
  }
  // 构建变体门: full(合体版) | image(纯图片专精) | video(纯视频专精)。
  // scripts/build-variants.js 在派生构建时替换本常量；主真源始终为 'full'。
  export { SVI_BUILD_VARIANT, VARIANT_IMAGE_ENABLED, VARIANT_VIDEO_ENABLED };
  export const PREFS_KEY = 'universal_smart_invert_v4';   // v2.0 遗留偏好键 (迁移源, 迁移后原样保留以便回滚)
  export const LEGACY_KEY = 'universal_smart_invert_v3';  // v1.x 旧键 (仅读取迁移, 保留不删以便回滚)
  export const STATS_KEY = 'universal_smart_invert_stats_v1'; // v2.0 遗留统计键 (保留写入以兼容回滚)
  export const SVI_PREFIX = 'svi:';                       // v3.0 统一存储命名空间 (全部经 Store 读写)

  export const PRESETS = {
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

  export const IMG_COLOR_PRESETS = [
    { id: 'white', name: '标准纯白', color: '#FFFFFF', rgb: [255, 255, 255] },
    { id: 'gray', name: '纸质浅灰', color: '#F5F5F5', rgb: [245, 245, 245] },
    { id: 'cream', name: '米黄暖白', color: '#FAF0E6', rgb: [250, 240, 230] },
    { id: 'coolBlue', name: '冷调淡蓝', color: '#F0F8FF', rgb: [240, 248, 255] },
  ];

  // v3.3: 图片特效模式清单 (设置页图片区与本站覆盖两处下拉共用; describe 为选中后的动态说明)
  export const IMG_FX_MODES = [
    { v: 'full', label: '完整反色', describe: '整图经标准滤镜反色，悬停可查看原图。' },
    { v: 'luma', label: '亮度反色', describe: '仅反色高于明度线且低饱和的浅色像素。' },
    { v: 'key', label: '键色反色', describe: '仅反色接近目标键色的像素。' },
    { v: 'rect', label: '区域反色', describe: '按 Alt+Shift+拖拽框选的区域反色。' },
    { v: 'grayscale', label: '灰度化', describe: '整图去色成为黑白。' },
    { v: 'sepia', label: '怀旧泛黄', describe: '整图呈泛黄暖调。' },
    { v: 'brightness', label: '提亮', describe: '整图提升亮度。' },
    { v: 'custom', label: '自定义', describe: '按画面滤镜参数逐像素处理。' },
  ];

  export function hexToRgb(hex) {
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

  // 三层反色管线强度档位 (默认 standard 出厂调教好: UI/黑字纸底整块无白边反色 + 实物高光软压暗)
  export const INVERT_STRENGTH_PROFILES = {
    conservative: {
      id: 'conservative',
      lumCutoff: 215,
      satCutoff: 0.14,
      closeRadius: 1.6,
      minAreaRatio: 0.04,
      protectDim: 0.22,
      cornerRefine: 0.25,
    },
    standard: {
      id: 'standard',
      lumCutoff: 192,
      satCutoff: 0.24,
      closeRadius: 2.6,
      minAreaRatio: 0.02,
      protectDim: 0.14,
      cornerRefine: 0.55,
    },
    enhanced: {
      id: 'enhanced',
      lumCutoff: 174,
      satCutoff: 0.34,
      closeRadius: 3.4,
      minAreaRatio: 0.005,
      protectDim: 0.10,
      cornerRefine: 0.80,
    },
    aggressive: {
      id: 'aggressive',
      lumCutoff: 155,
      satCutoff: 0.45,
      closeRadius: 4.2,
      minAreaRatio: 0.001,
      protectDim: 0.06,
      cornerRefine: 1.00,
    },
  };

  export const GPU_PERF_TIERS = {
    eco:      { maxHeight: 720,  dprCap: 1.0,  guideRes: 64,  guideIntervalMs: 120, textProtect: 0 },
    balanced: { maxHeight: 1080, dprCap: 1.25, guideRes: 96,  guideIntervalMs: 66,  textProtect: 1 },
    quality:  { maxHeight: 1440, dprCap: 1.5,  guideRes: 128, guideIntervalMs: 40,  textProtect: 1 },
    ultra:    { maxHeight: 2160, dprCap: 2.5,  guideRes: 192, guideIntervalMs: 16,  textProtect: 1 },
  };

  export const DEFAULT_PREFS = {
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
    sampleIntervalMs: 80,
    whiteThreshold: 50,
    lumThreshold: 200,
    exitHysteresisMs: 1500,

    settingsOpen: false,
    advancedOpen: false,
    pos: { x: null, y: null, edge: 'right' }, // 悬浮胶囊位置

    // ===== v2.0 新增偏好 =====
    siteMode: 'all',           // 站点管理模式: 'all' | 'blacklist' | 'whitelist'
    siteBlacklist: [],         // 黑名单域名模式: 'example.com', '*.163.com'
    siteWhitelist: [],         // 白名单域名模式
    siteOverrides: {},         // 本站覆盖: { '<pattern>': { enabled, videoInvert, imageInvert, bgReplace, imgFxMode, excludeSelectors: [], shieldColors: [] } }
    rulesEnabled: false,       // 外置/种子站点规则默认关闭（核心引擎零硬编码，纯像素算法驱动）
    shieldColors: [],          // 全局原色屏蔽列表 ('#rrggbb')
    manualOverrides: {},       // Alt+点击手动覆盖记忆: { '<host>|<src>': 'invert' | 'restore' | {rect} } (FIFO 上限 400; 落盘至 svi:overrides)
    statsEnabled: true,        // 本地数据统计开关
    bgReplace: false,          // 页级暗化全局默认关闭 (按站点按需开启; 避免抢先涂黑 body 骗过 Dark Reader 原生深色检测导致假深色)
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
    imagePolicy: 'aggressive', // 图片反色策略 (R4): 'aggressive'(默认: 白底封面/卡片/正文全走像素判定) | 'balanced'(跳过封面网格) | 'conservative'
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
    invertStrength: 'standard', // 反色强度档位: 'conservative'(保守护原画) | 'standard'(标准推荐, 默认) | 'enhanced'(增强深抠) | 'aggressive'(激进全浅压黑)
    portraitProtect: true,     // 保人像反背景: 识别现实照片与二次元立绘肤色及主体内部区域，仅反色外部浅色背景而不损坏人像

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
    telemetryEnabled: false,   // 可选匿名工程遥测开关 (TEL-01: 全平台默认关闭)
    telemetryEndpoint: '',     // 可选 HTTPS 边缘脱敏遥测网关端点 (留空则零网络请求)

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
    strictImageVeil: false,      // 可选项(默认关): 反色完成前全黑遮罩完全遮住图片(含懒加载/切图/异步GPU抠图), 宁可稍晚显示也零白闪
    docPipInvert: true,          // 文档画中画小窗(Document PiP, 如 asmr.one 歌词小窗)浅底自动反色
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
    regionRender: true,         // 部分反色渲染总开关 (关时零覆盖层/零新增节点)
    regionHeartbeatMs: 250,      // 视频/GIF 掩码重算心跳 (100 ~ 5000)
    regionOverlayMax: 40,        // 全局覆盖层上限 (1 ~ 80)
    prefsSchemaVersion: 722,     // 0.7.2-rc.2 旧偏好自动迁移版本标记
    regionStaticOnly: false,     // 仅静态图 (视频/GIF 不挂覆盖层, 规避场景渐变时的掩码滞后)
    // ===== v6.3 纠正与自校准 —— 默认全关 (不纠正也完全可用) =====
    regionCorrect: false,        // 区域纠正模式 (默认关; 需用户主动进入)
    regionCalibrate: false,      // 用纠正数据自校准 (默认关)
    regionCalibrateMinSamples: 5, // 累积门: 样本数达到才评估
    regionCalibrateStep: 0.005,  // 单次调整幅度上限 (面积门步长)

    // ===== 0.7.0 视频同帧零延迟判定、快切冷却与实验预检 =====
    videoSameFrameSync: true,    // WebGL 可读视频在绘制上屏前同帧判定并切换 u_mode（零帧延迟）
    gpuPerfTier: 'auto',          // GPU 性能分级: auto | eco | balanced | quality | ultra
    gpuMaxHeight: 0,             // WebGL 覆盖层垂直分辨率上限 (0=跟随性能分级 | 720 | 1080 | 1440 | 2160)
    gpuGuideIntervalMs: 0,       // FBO 引导图刷新间隔 ms (0=跟随性能分级 | 16..250)
    gpuAutoDowngrade: true,      // 连续帧渲染超时 (>12ms) 自动降档防掉帧
    videoSwitchCooldownMs: 180,  // 连续快速切换最短冷却时长 (ms, 0~1000)，抑制快切灰闪/白闪
    videoSeekMask: true,         // seek 拖动期间瞬时压暗保护，避免跨场景跳变白闪
    videoPrefetchScan: false,    // 实验模式: 对同源/CORS 非 DRM 有限时长视频后台预检未来窗口
  };

  // 运行时状态 (仅存于内存, 每个标签页独立, 绝不写入存储 —— 标签页隔离)
  export const runtime: Record<string, any> = {
    invertActive: false,          // 视频反色当前是否生效
    currentDetectedScene: 'normal',
    userRejectedScene: null,
    normalSceneCount: 0,
    fileAccessBlocked: false,     // file:// 页面且文件访问被拦截 (UI 显示一次性提示)
    fxTransformsInFlight: 0,      // 图片特效当前并发数 (诊断)
    maskPaused: false,            // v5.5: 用户按过 Esc/胶囊逃生 → 本会话不再遮罩 (仅内存, 不落盘)
  };

  // 智能小元素屏蔽上下文选择器 (p0)
  export const CONTENT_CONTEXT_SELECTOR = 'article, main, [role="main"], [class*="markdown"], [class*="article"], [class*="content"], [class*="prose"], .post-content, .rich-text, .comment-content';
  export const CHROME_CONTEXT_SELECTOR = 'nav, header, footer, aside, [role="banner"], [class*="logo"], [class*="icon"], [aria-hidden="true"]';
  export const META_ICON_RE = /(avatar|user-pic|profile-pic|emoji|emoticon|captcha|\/avatars?\/)/;

  // v4.5: 上下文命中必须排除 html/body —— 子串选择器 ([class*="content"]) 会命中文档根上的
  // 框架类 (实测: Wikipedia 在 <html> 上挂 vector-feature-limited-width-CONTENT-enabled,
  // 全页图片因此全部误判"正文上下文", 策略门/页头保护整体失效)。
  export function closestContextHit(el, selector) {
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
  export const LOGIN_SELECTORS = [
    '[class*="login" i]',
    '[id*="login" i]',
    '[class*="signin" i]',
    '[class*="LoginPanel"]',
    'form[action*="login" i]',
    '[class*="passport"]',
  ];

  // 背景替换扫描跳过的媒体/资源标签 (绝不触碰 img/video/svg/canvas/iframe)
  export const BGR_SKIP_TAGS_RE = /^(img|video|svg|canvas|iframe|script|style|link|noscript|meta|template)$/i;

