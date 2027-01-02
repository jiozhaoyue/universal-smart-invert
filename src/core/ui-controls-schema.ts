import { tText } from '../i18n/index.ts';
  // ==========================================
  // 22. UI 组件库 (R5: 去重全部模态/面板构建; 行返回 {row, sync()}, 区块聚合 syncAll)
  //     XSS 加固: 动态数据一律 textContent/DOM API, 绝不 innerHTML 插值
  // ==========================================
  /*! v6.4-SETTINGS-SCHEMA-START */
  // v6.4 R1: 设置项的**单一真源**（分组 / 控件 / 标签 / 范围）。
  // 真源在用户脚本内，构建时由 scripts/build-extension.js 抽给扩展设置页（options）。
  // 断言的键面：每条 item 的 key 必须存在于 DEFAULT_PREFS；`kind` 决定用哪个控件渲染。
  // 注意：这里的标签文案**照搬面板自身的行定义**（构建期机械抽取，非另写一份），R2 面板重建后两处同源。
  export const SVI_SETTINGS_SCHEMA = [
    { id: "appearance", title: "画面外观", items: [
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
      { key: "imagePolicy", tier: "basic", kind: "select", label: "智能图片策略", hint: "手动 Alt+点击 与学习规则始终优先", options: [["aggressive", "激进（默认）", "默认。白底封面、缩略图、卡片与正文均按像素自动反色（最接近早期版本）。"], ["balanced", "平衡", "正文与大图反色，封面网格与页面骨架跳过。"], ["conservative", "保守", "仅正文上下文与不小于 200 像素的大图参与。"]] },
      { key: "imgGeneralLight", tier: "basic", kind: "toggle", label: "全浅色通用自适应检测", hint: "任何高明度浅底图表均自动识别反色" },
      { key: "maskAware", kind: "toggle", label: "暗色遮罩感知", hint: "祖先有暗色蒙层且合成后已足够暗时不再反色图片，避免破坏原有合成观感；关闭立即回到旧行为并重扫" },
      { key: "invertStrength", tier: "basic", kind: "select", label: "反色强度", hint: "从保守护原画到激进深抠四档联动；默认标准档已做文字闭运算保真与亮实物软压暗", options: [["conservative", "保守（护原画）", "稳反纯白/浅灰 UI 栏与文档底，海报与实物保原色并施加 22% 高光软压暗防刺眼。"], ["standard", "标准（推荐）", "默认出厂调教。UI 与低饱和黑字纸底整块无白边反色，彩色场景与实物保原色并柔和压暗。"], ["enhanced", "增强（深抠背景）", "放宽饱和度与小区域门槛，下探浅色海面与细碎边角，仅保留明确高饱和主体与人像。"], ["aggressive", "激进（全浅压黑）", "最大限度吞并亮色背景与细碎缝隙，极亮插画或复杂边缘可能出现轻微色偏。"]] },
      { key: "portraitProtect", tier: "basic", kind: "toggle", label: "保人像反背景", hint: "开启后识别现实照片与二次元立绘肤色及主体内部区域，仅反色外部浅色背景而不损坏人像；关闭后恢复常规反色" },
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
      { key: "gpuPerfTier", tier: "basic", kind: "select", label: "GPU 性能分级", hint: "按显卡算力自动或手动分级控制 WebGL 分辨率上限、FBO 引导刷新率与文字边缘保护", options: [["auto", "自动分级", "按显卡型号与核心数自动定档，掉帧时平滑降档。"], ["eco", "省电 / 核显", "720p 上限 + 64×64 引导图 + 8Hz 刷新，最低 GPU 占用。"], ["balanced", "均衡", "1080p 自适应 + 96×96 引导图 + 15Hz 刷新 + 4-tap 文字保护。"], ["quality", "高画质", "1440p (2K) 高清 + 128×128 引导图 + 25Hz 刷新。"], ["ultra", "极致 / 独显", "2160p (4K) 上限 + 192×192 引导图 + 60Hz 逐帧刷新。"]] },
      { key: "gpuMaxHeight", kind: "select", label: "GPU 覆盖层分辨率上限", hint: "限制 WebGL 视频局部反色画布的垂直分辨率上限（0 为跟随性能分级）", options: [["0", "跟随分级", "使用当前 GPU 性能分级的默认分辨率上限。"], ["720", "720p", "适合核显或低功耗本，像素填充量减半以上。"], ["1080", "1080p", "标准全高清，兼顾文字清晰度与 60fps 流畅度。"], ["1440", "1440p", "2K 高分屏独显档位。"], ["2160", "2160p (4K)", "4K 超高清独显档位，全屏无损锐利。"]] },
      { key: "gpuGuideIntervalMs", kind: "slider", label: "GPU 引导图刷新间隔", hint: "局部反色区域引导 FBO 的刷新间隔（0=跟随分级；上屏渲染仍保持原生 60fps）", min: 0, max: 250, step: 10, unit: "ms" },
      { key: "gpuAutoDowngrade", kind: "toggle", label: "掉帧自动降档保护", hint: "自动分级下连续多帧 WebGL 渲染耗时超过 12ms 时平滑降档，优先保住视频 60fps 流畅度" },
      { key: "videoSwitchCooldownMs", kind: "slider", label: "连续快切冷却", hint: "自动路径两次反色切换的最短间隔，抑制连续快速切换造成的灰闪/白闪（0 为不限）", min: 0, max: 1000, step: 20, unit: "ms" },
      { key: "videoSeekMask", tier: "basic", kind: "toggle", label: "拖动进度条瞬时压暗", hint: "seeking 期间临时压暗视频画面，seeked 并完成首帧判定后立即恢复（600ms 硬超时防卡黑）" },
      { key: "videoPrefetchScan", kind: "toggle", label: "后台流式预检（实验）", hint: "仅对同源/放行 CORS、非 DRM、非直播的有限时长视频生效，提前扫描前方窗口写入时间线；会增加额外带宽与解码开销，默认关闭" },
    ] },
    // 原色屏蔽 (v6.4 R2b 补): shieldColors 此前是面板**手写 DOM** 的色卡列表控件,
    //   机械抽取抓不到它 → R2b 起由 SviControls.colorList 承载, 两处同一份形状声明。
    { id: "shield", title: "原色屏蔽", items: [
      { key: "shieldColors", kind: "colorList", label: "屏蔽列表", hint: "加入列表的原始颜色永不转换，背景替换与图片反色都会跳过，适合保护品牌色与警示色", addLabel: "添加屏蔽颜色", emptyText: "暂无屏蔽颜色" },
    ] },
    { id: "site", title: "站点规则", items: [
      { key: "rulesEnabled", kind: "toggle", label: "可选站点种子规则", hint: "默认关闭（核心零硬编码）；仅在加载外部种子规则包后生效" },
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
    { id: "guard", title: "加载保护", items: [
      { key: "flashGuardLevel", tier: "basic", kind: "select", label: "加载前保护（防白闪）", hint: "页面起步即铺深色底消除白闪；「元素遮罩」档另对新插入的媒体先深色占位，判定后放行。默认开启，用户脚本与扩展均在 document-start 启动", options: [["off", "关闭", "不做任何加载前介入。"], ["document", "文档黑底", "仅文档级黑底。"], ["media", "文档黑底 + 元素遮罩", "另对新插入的媒体先深色占位，判定后放行（默认）。"]] },
      { key: "maskPending", kind: "toggle", label: "元素遮罩（pending 遮罩）", hint: "media 档下对\"本站已知会反色\"的新插入媒体先用深色占住它的位置（不是把它藏起来——藏起来只会露出背后的白底），等判定出结果再放行。临时结论不算数，只有权威结论（或预算兜底）才摘罩；判定失败立即放行原图。三层预算兜底：总时长 / 元素数 / 单元素超时。按 Esc（有东西被遮住时）或点下方按钮可一次性显示全部并暂停本会话" },
      { key: "strictImageVeil", tier: "basic", kind: "toggle", label: "反色前全黑遮罩（严格零白闪）", hint: "可选项（默认关闭）：在图片完成检测与反色渲染（含懒加载、切图与异步 GPU 抠图）前始终以纯黑完全遮住，宁可稍晚显示也绝不闪白；按 Esc 可随时一键揭开" },
      { key: "docPipInvert", tier: "basic", kind: "toggle", label: "文档画中画小窗反色（Document PiP）", hint: "自动检测并反色浅底的文档画中画小窗（如歌词/字幕浮窗），避免主站深色时小窗刺眼白底" },
      { key: "maskBudgetMs", kind: "slider", label: "遮罩总时长预算", hint: "超过即全部摘罩放行（防\"页面一直白/一直黑\"）", min: 200, max: 5000, step: 100, unit: "ms" },
      { key: "maskMaxElements", kind: "slider", label: "遮罩元素数上限", hint: "同时最多遮住多少个元素（超出部分不打标）", min: 1, max: 500, step: 1, unit: "个" },
      { key: "siteInvertRate", kind: "slider", label: "本站启用门 · 历史反色率", hint: "上次在本站的反色率超过此值判定为高反色率站点（首访也会先遮罩避免白色占位）", min: 0.05, max: 0.95, step: 0.05, unit: "" },
    ] },
    { id: "theme", title: "动态主题", items: [
      { key: "bgTone", kind: "select", label: "色调", hint: "背景与边框的主题基调", options: [["pure-black", "纯黑", "默认基调，纯黑背景，对比最强。"], ["dark-gray", "深灰", "纯黑抬升为深灰底，长时间阅读更柔和。"], ["warm-black", "暖黑", "低色温暖底，夜间护眼。"]] },
      { key: "bgBrightness", kind: "slider", label: "页面亮度", hint: "动态主题生成配色的整体亮度倍率", min: 0.6, max: 1.4, step: 0.05, unit: "倍" },
      { key: "bgContrast", kind: "slider", label: "页面对比度", hint: "动态主题生成配色的整体对比度倍率", min: 0.7, max: 1.5, step: 0.05, unit: "倍" },
    ] },
    { id: "readability", title: "字体排版", items: [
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
    { id: "actions", title: "元素动作", items: [
      { key: "actions.hide.enabled", kind: "toggle", label: "元素屏蔽 (hide)", hint: "Alt+Shift+点击 屏蔽该元素：首次=临时（仅本会话），再点=恢复，第三次=永久（写规则）。Alt+Shift+Z 一键恢复本页临时屏蔽。作用域：元素 · 生效时机：立即" },
      { key: "actions.mask.enabled", kind: "toggle", label: "遮罩 (mask)", hint: "Alt+M 给鼠标所在元素加/取消遮罩；鼠标移入自动揭开，Shift+移入永久解除。作用域：元素 · 生效时机：立即" },
      { key: "maskStyle", kind: "select", label: "遮罩风格", hint: "新加的遮罩使用的预设（已加的遮罩不受影响）", options: [["dim", "暗色半透明", "压暗但保留轮廓 —— 「暂时不想看」。"], ["solid", "全遮挡", "完全盖住 —— 屏蔽干扰区。"], ["frost", "毛玻璃", "模糊化 —— 保留色块与布局感。"]] },
      { key: "maskHoverOpacity", kind: "slider", label: "悬停揭开程度", hint: "鼠标移到遮罩上时剩下的不透明度：越小揭开越彻底（0 = 完全揭开）", min: 0, max: 1, step: 0.05, unit: "" },
      { key: "maskBlur", kind: "slider", label: "毛玻璃模糊半径", hint: "仅「毛玻璃」风格生效", min: 0, max: 24, step: 1, unit: "px" },
      { key: "actions.dim.enabled", kind: "toggle", label: "全页压暗 (dim)", hint: "整页盖一层压暗蒙层（比反色温和，不改内容颜色，不拦点击）。作用域：全页 · 生效时机：立即" },
      { key: "pageDimOpacity", kind: "slider", label: "压暗不透明度", hint: "0 = 不压暗，0.9 = 接近全黑（移入鼠标可临时揭开）", min: 0, max: 0.9, step: 0.05, unit: "" },
    ] },
    { id: "undo", title: "操作撤销", items: [
      { key: "undoEnabled", kind: "toggle", label: "撤销 (Alt+Z)", hint: "把脚本自动做出的结论入「撤销栈」，Alt+Z 逐个回退；批量处理时给一个带「撤销」按钮的提示。仅内存、只记自动结论（手动点击与元素规则不入栈）。作用域：全页 · 生效时机：立即" },
      { key: "undoStackSize", kind: "slider", label: "撤销栈容量", hint: "可回退的最大步数（仅内存，不落盘）", min: 1, max: 100, step: 1, unit: "步" },
      { key: "actionToast", kind: "toggle", label: "操作提示条", hint: "批量处理 ≥3 个元素时弹一条带「撤销」按钮的提示（单张不弹，避免噪音）。作用域：全页 · 生效时机：立即" },
      { key: "errorSentinel", kind: "toggle", label: "误反哨兵", hint: "记录你的手动修正：同一张图 24 小时内被还原 2 次给出说明，同一类元素被还原 3 次提示可一键固化。只记录与提示，不自动写规则。作用域：本站 · 生效时机：立即" },
    ] },
    { id: "learning", title: "智能学习", items: [
      { key: "learnGrading", kind: "toggle", label: "hits 分级（强 / 弱规则）", hint: "默认关。开启后：命中 ≥ 强规则门 的学习规则保持现有优先级；已生效但未达强门的规则降为「弱规则」，只能覆盖像素判定、不再压过内置种子规则。开启会改变既有学习规则的行为，故默认关" },
      { key: "learnStrongHits", kind: "slider", label: "强规则门", hint: "命中多少次算「强规则」（仅分级开启时有效）", min: 2, max: 20, step: 1, unit: "次" },
      { key: "learnDemote", kind: "toggle", label: "负反馈降级", hint: "规则命中后若你手动覆盖该元素：该规则命中数归 1；连续 2 次被覆盖则自动禁用（可在 本站规则 列表里点「恢复」）。只减少错误自动化" },
      { key: "shapePrior", kind: "toggle", label: "形状跨站先验", hint: "最弱兜底来源（默认关）：某「元素长相」在 ≥N 个不同站点上结论一致时，对新站同形元素直接给出结论。位置在所有种子规则之后、像素判定之前 —— 不是「像素缺失时才生效」，此处如实标注" },
      { key: "shapeMinHosts", kind: "slider", label: "形状先验门", hint: "至少几个不同站点结论一致才采用", min: 2, max: 20, step: 1, unit: "站" },
      { key: "calibrateAuto", kind: "toggle", label: "阈值自校准（自动收紧）", hint: "按你的手动修正自动收紧本站判定阈值 —— 只会收紧（减少误反）；放松只在面板给建议、需你点按钮。可用上方「恢复本站默认阈值」撤销" },
      { key: "telemetryEnabled", kind: "toggle", label: "匿名诊断遥测", hint: "默认关闭。开启后仅按日聚合发送决策漏斗、人工修正与耗时分桶计数，零 IP、零 URL、零页面内容" },
      { key: "telemetryEndpoint", kind: "string", label: "遥测网关端点", hint: "可选 HTTPS 边缘脱敏网关地址（留空则零网络请求）" },
    ] },
    // 数据管理: （本区块无可直接承载的偏好项）
    // 当前页媒体: （本区块无可直接承载的偏好项）
  ];
  /*! v6.4-SETTINGS-SCHEMA-END */

  /*! v6.4-CONTROLS-START */
  export const SviControls: Record<string, any> = {
    _tr(s) {
      if (typeof tText === 'function') return tText(s);
      if (typeof window !== 'undefined' && window.__sviI18n && typeof window.__sviI18n.tText === 'function') return window.__sviI18n.tText(s);
      return s;
    },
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

    // 解耦复用: 按 ID / Key 查表并由单一 Schema 真源渲染标准控件行 (内嵌面板与设置页共用)
    getSchemaGroup(groupId) {
      for (let i = 0; i < SVI_SETTINGS_SCHEMA.length; i++) {
        if (SVI_SETTINGS_SCHEMA[i].id === groupId) return SVI_SETTINGS_SCHEMA[i];
      }
      return null;
    },

    getSchemaItem(key) {
      for (let i = 0; i < SVI_SETTINGS_SCHEMA.length; i++) {
        const items = SVI_SETTINGS_SCHEMA[i].items || [];
        for (let j = 0; j < items.length; j++) {
          if (items[j].key === key) return items[j];
        }
      }
      return null;
    },

    renderSchemaRow(item, getVal, onSet, opts) {
      if (!item) return null;
      const o = opts || {};
      const label = o.label != null ? o.label : this._tr(item.label || '');
      const hint = o.hint != null ? o.hint : this._tr(item.hint || '');
      if (item.kind === 'toggle') return this.toggleRow(label, hint, getVal, onSet);
      if (item.kind === 'slider') {
        const scale = item.scale || 1;
        const unit = o.unit != null ? o.unit : this._tr(item.unit || '');
        return this.sliderRow(label, hint,
          () => {
            const raw = getVal();
            return scale !== 1 ? Math.round(raw * scale * 1000) / 1000 : raw;
          },
          (v) => onSet(scale !== 1 ? v / scale : v),
          item.min, item.max, item.step, unit);
      }
      if (item.kind === 'select') {
        const list = o.options || (item.options || []).map((x) => ({ v: x[0], label: this._tr(x[1]), describe: x[2] ? this._tr(x[2]) : '' }));
        return this.selectRow(label, hint, list, getVal, onSet);
      }
      if (item.kind === 'color') return this.colorPicker(label, hint, getVal, onSet);
      if (item.kind === 'text') return this.textRow(label, hint, getVal, item.rows || 3, onSet, o.placeholder || '');
      if (item.kind === 'hour') {
        const hrs = [];
        for (let h = 0; h < 24; h++) {
          const s = (h < 10 ? '0' : '') + h + ':00';
          hrs.push({ v: String(h), label: s, describe: '' });
        }
        return this.selectRow(label, hint, hrs, () => String(getVal()), (v) => onSet(parseInt(v, 10) || 0));
      }
      return null;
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
      text = this._tr(text);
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
      // 优先纯 DOM createElementNS 构造 SVG，兼容 YouTube/Google 等 Trusted Types 严格站点
      try {
        const NS = 'http://www.w3.org/2000/svg';
        const svgEl = document.createElementNS(NS, 'svg');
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
      } catch (e) { /* fallback */ }
      try {
        if (typeof DOMParser === 'function') {
          const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
          const el = doc && doc.documentElement;
          if (el && el.tagName && el.tagName.toLowerCase() === 'svg') {
            span.appendChild(document.importNode ? document.importNode(el, true) : el);
          }
        }
      } catch (e) { /* SVG DOMParser fallback */ }
      return span;
    },

    // 颜色列表 (色卡增删): getList → ['#rrggbb', ...]; onChange(nextArray) 收**整份新列表**。
    //   为什么收整份而不是「增一项 / 删一项」: 两个动作都落在同一个存储键上, 且都要触发一次重扫,
    //   让调用点自己决定怎么持久化 (面板 = savePrefs + 重扫; 设置页 = 写 prefs)。
    //   控件只负责「把列表画出来 + 把用户的新列表交回去」(与其余行工厂同一种 {row, sync} 契约)。
    colorList(label, hint, getList, onChange, opts) {
      label = this._tr(label); hint = this._tr(hint);
      const o = opts || {};
      const addLabel = this._tr(o.addLabel || '添加');
      const emptyText = this._tr(o.emptyText || '暂无颜色');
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
  /*! v6.4-CONTROLS-END */

  // v6.4 R2a: 旧 `ui` 转发垫片已删除 —— 面板 118 处调用点直接走 SviControls.*,
  //   控件的 DOM 构造全文件只有这一处实现 (单测断言 `ui.*` 调用点为 0, 防垫片复活)。

