import SITE_MATRIX_RAW from '../../rules/site-matrix.txt';
import { debugWarn } from './config-constants.ts';
import { prefsRevision, state } from './state-prefs.ts';
import { hostMatchesPattern, profileKey } from './utils-actions.ts';

  // ==========================================
  // 5. 内置站点规则库与站点档案解析 (BUILTIN_RULES & SiteProfile)
  //    v3.0: 内置规则降级为"种子/兜底"层 —— 学习规则 (RuleLearner) 优先于它
  // ==========================================
  
  // ==========================================
  // 0.7.2-rc.1 二维站点规则矩阵 (allow|block × all|image|video|nonweb)
  //   纯注释分组：parser 忽略所有 # 注释行，代码中零硬编码分类。
  // ==========================================
  export function parseMatrixRules(text) {
    const out = {
      allow: { all: [], image: [], video: [], nonweb: [] },
      block: { all: [], image: [], video: [], nonweb: [] },
    };
    const lines = String(text || '').split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const raw = lines[i].trim();
      if (!raw || raw.startsWith('#')) continue;
      const parts = raw.split(/\s+/);
      if (parts.length < 2) continue;
      const spec = parts[0].toLowerCase().split(':');
      if (spec.length !== 2) continue;
      const action = spec[0];
      const scope = spec[1];
      const pattern = parts[1].toLowerCase();
      if ((action === 'allow' || action === 'block') && out[action][scope]) {
        out[action][scope].push(pattern);
      }
    }
    return out;
  }

  export const SITE_MATRIX_RULES = parseMatrixRules(SITE_MATRIX_RAW);

  function _matchMatrixPattern(pat, host, href, ct) {
    if (!pat) return false;
    if (pat.indexOf('/') !== -1 && pat.indexOf('://') === -1) {
      // MIME type pattern (e.g. image/svg+xml, image/*, application/pdf)
      if (!ct) return false;
      if (pat.endsWith('/*')) return ct.startsWith(pat.slice(0, -1));
      return ct === pat;
    }
    if (pat.indexOf('*') !== -1) {
      // Simple glob on href (e.g. *.svg, file://*)
      const esc = pat.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
      try { return new RegExp('^' + esc + '$', 'i').test(href) || new RegExp(esc + '$', 'i').test(href.split('?')[0]); } catch (e) { return false; }
    }
    // Hostname suffix match
    if (!host) return false;
    return host === pat || host.endsWith('.' + pat);
  }

  export function matchMatrixForPage(hostname, href, contentType) {
    const host = String(hostname || '').toLowerCase();
    const url = String(href || '').toLowerCase();
    const ct = String(contentType || '').toLowerCase().split(';')[0].trim();
    const isNonWeb = !!(
      (ct && ct !== 'text/html' && ct !== 'application/xhtml+xml')
      || url.startsWith('file://')
      || /\.(svg|pdf)(\?|#|$)/i.test(url)
    );
    const res = { isNonWeb, image: null, video: null, nonweb: null };
    const scopes = ['all', 'image', 'video', 'nonweb'];
    const applyAction = (action) => {
      for (let si = 0; si < scopes.length; si++) {
        const sc = scopes[si];
        const list = SITE_MATRIX_RULES[action][sc] || [];
        for (let i = 0; i < list.length; i++) {
          if (_matchMatrixPattern(list[i], host, url, ct)) {
            if (sc === 'all') {
              res.image = action;
              res.video = action;
              res.nonweb = action;
            } else {
              res[sc] = action;
            }
          }
        }
      }
    };
    // allow first, then block wins on conflict for safety (e.g. NSFW / photography / maps)
    applyAction('allow');
    applyAction('block');
    return res;
  }

  export const BUILTIN_RULES: any[] = [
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
      bgReplace: false,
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
      disableVideoAuto: false,
      bgReplace: false,
    },
    {
      pattern: 'douyin.com',
      name: '抖音',
      protect: ['.xg-controls', '.xgplayer'],
      forceInvert: [],
      bgImageSelectors: [],
      disableVideoAuto: false,
      bgReplace: false,
    },
    {
      pattern: 'iqiyi.com',
      name: '爱奇艺',
      protect: ['.iqp-player-interface'],
      forceInvert: [],
      bgImageSelectors: [],
      disableVideoAuto: false,
      bgReplace: false,
    },
    {
      pattern: 'youku.com',
      name: '优酷',
      protect: ['.kui-control-bar'],
      forceInvert: [],
      bgImageSelectors: [],
      disableVideoAuto: false,
      bgReplace: false,
    },
    {
      pattern: 'v.qq.com',
      name: '腾讯视频',
      protect: ['.txp_player_controls', '.txp-popup'],
      forceInvert: [],
      bgImageSelectors: [],
      disableVideoAuto: false,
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
  export function resolveSiteProfile(host) {
    const rule = state.rulesEnabled === false ? null : findBuiltinRule(host);
    const overrideEntry = findUserOverride(host);
    const override = overrideEntry ? overrideEntry.override : null;

    const profile: Record<string, any> = {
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
  export const profileCache = new Map();

  export function getSiteProfile() {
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

  export function sviStyleRoot() {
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

  export function mountStyleNode(el) {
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

  export function whenRootReady(fn) {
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
        debugWarn('[SmartInvert] 样式节点挂载失败 (根已就绪但 appendChild 未成功): #' + (nodes[i].id || '(无 id)'));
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
          debugWarn(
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

