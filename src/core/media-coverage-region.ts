import { Store } from './store.ts';
import { savePrefs, state } from './state-prefs.ts';
import { applyInvertState, profileKey, requestIdle, showToast } from './utils-actions.ts';
import { ShadowDomRegistry } from './shadow-dom.ts';
import { REGION_DEFAULTS, analyzeSrc, buildRegionMask, regionCellGrid, buildBgGuardInfo, deriveRegionExpr, evaluateImagePixels, getEvalPrefs, passesCoverGuard, regionByElement, regionBySrc, regionCache, regionCacheDelete, regionComponents, regionCoverage, regionMaskKeyFor, regionMaskTake, validateRegionMask } from './image-pixels.ts';
import { selectorStem } from './fx-math.ts';
import { mediaDominanceActive } from './video-fx-engine.ts';
import { StatsManager } from './stats-manager.ts';

  // ==========================================
  // 20. 媒体覆盖引擎 (MediaCoverageEngine - R8: canvas / 视频海报)
  //     canvas: 变更驱动 + 空闲扫描 (预算 100/轮), 渲染 ≥120×80 且未污染才评估;
  //     海报: 复用图片解码链评估, 浅色 → data-svi-poster (播放即由 play 事件摘除滤镜);
  //     绝不触碰 .svi-fx-overlay 画布 (特效引擎自有的 GPU 画布)
  // ==========================================
  export class MediaCoverageEngine {
    [key: string]: any;
    constructor() {
      this.checked = new WeakSet();     // 已判定 canvas (DOM 引用级, 无泄漏)
      this.posterCache = new Map();     // poster url → isLight (LRU 100)
      this.pendingNodes = new Set<any>();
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
      for (const node of nodes as any[]) {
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
        this._posterInflight = this._posterInflight || new Set<any>();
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
          const _vt = e.target as any; if (_vt && _vt.tagName === 'VIDEO') _vt.classList.add('svi-playing');
        } catch (err) { /* ignore */ }
      }, true);
      document.addEventListener('pause', (e) => {
        try {
          const _vt = e.target as any; if (_vt && _vt.tagName === 'VIDEO') _vt.classList.remove('svi-playing');
        } catch (err) { /* ignore */ }
      }, true);
      document.addEventListener('ended', (e) => {
        try {
          const _vt = e.target as any; if (_vt && _vt.tagName === 'VIDEO') _vt.classList.remove('svi-playing');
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
  export const REGION_RENDER_DEGRADES = {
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
  export function regionContentRect(natW, natH, boxW, boxH, fit, posX, posY) {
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
  export function regionBoxGrid(mask, rect, elemW, elemH, outN) {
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
  export function regionRenderExpr(mask, rect, elemW, elemH, opts) {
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
  export function regionRootVerdict(styles) {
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
  export function regionMutexVerdict(el: any, st?: any) {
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

  export const RegionRenderEngine = {
    mounts: new Map(),        // Element → 记录
    epoch: 0,                 // 偏好变更递增 → 祖先链探测缓存失效
    rootCache: (typeof WeakMap === 'function') ? new WeakMap() : null,
    seq: 0,                   // clipPath id 序号

    enabled() {
      return state.regionRender === true;
    },

    maxOverlays() {
      return Math.max(1, Math.min(80, Math.round(Number(state.regionOverlayMax) || 40)));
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
      // 弹窗/全屏灯箱渐入动画期间 opacity<1 是瞬态，严禁永久缓存为失败导致退化全图反色
      if (verdict.reason !== 'ancestor-opacity' && this.rootCache && typeof this.rootCache.set === 'function') {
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
      // 0.7.2-rc.1 严格保证单元素最多 1 张覆盖层（底层媒体 + 顶层单遮罩 = 严格两层）
      let node = (rec && rec.node) || (el.__sviRegionOverlay && el.__sviRegionOverlay.isConnected ? el.__sviRegionOverlay : null);
      if (!node || !node.isConnected) {
        node = doc.createElement('div');
        node.className = 'svi-region-overlay';
        node.setAttribute('aria-hidden', 'true');
      }
      if (rec && rec.clip && rec.clip.svg && rec.clip.svg.parentNode) {
        try { rec.clip.svg.parentNode.removeChild(rec.clip.svg); } catch (e) { /* ignore */ }
      }
      el.__sviRegionOverlay = node;
      node._sviTarget = el;
      try {
        const siblings = anc.querySelectorAll('.svi-region-overlay');
        for (let si = 0; si < siblings.length; si++) {
          if (siblings[si] !== node && siblings[si]._sviTarget === el) siblings[si].remove();
        }
      } catch (e) { /* ignore */ }
      let leftPx = el.offsetLeft || 0;
      let topPx = el.offsetTop || 0;
      try {
        if (typeof el.getBoundingClientRect === 'function' && typeof anc.getBoundingClientRect === 'function') {
          const er = el.getBoundingClientRect();
          const ar = anc.getBoundingClientRect();
          if (er.width > 0 && er.height > 0 && (ar.width > 0 || ar.height > 0)) {
            leftPx = Math.round(er.left - ar.left + (anc.scrollLeft || 0));
            topPx = Math.round(er.top - ar.top + (anc.scrollTop || 0));
          }
        }
      } catch (e) { /* fallback to offsetLeft/Top */ }
      if (node.style.position !== 'absolute') node.style.position = 'absolute';
      const nextLeft = leftPx + 'px';
      const nextTop = topPx + 'px';
      const nextW = elemW + 'px';
      const nextH = elemH + 'px';
      if (node.style.left !== nextLeft) node.style.left = nextLeft;
      if (node.style.top !== nextTop) node.style.top = nextTop;
      if (node.style.width !== nextW) node.style.width = nextW;
      if (node.style.height !== nextH) node.style.height = nextH;
      node.style.pointerEvents = 'none';
      node.style.userSelect = 'none';
      node.style.touchAction = 'none';
      node.style.zIndex = this.isVideo(el) ? '2' : '1';
      node.style.borderRadius = 'inherit';
      // 滤镜串**只引用变量**, 不写字面量 —— 与整图路径逐字符一致由构造保证 (PRD R1 的 AC)
      const bfVal = 'var(--svi-img-filter, ' + REGION_FILTER_FALLBACK + ')';
      if (node.style.backdropFilter !== bfVal) {
        node.style.backdropFilter = bfVal;
        try { node.style.setProperty('-webkit-backdrop-filter', bfVal); } catch (e) { /* ignore */ }
      }

      // —— 掩码表达 (design D2 / 偏离 1: 用同步 data URL, 不用异步 blob) ——
      let maskEl = null;
      // 0.7.2-rc.1 统一走 mask-image Alpha 位图遮罩（规避 Chromium backdrop-filter + SVG clip-path evenodd 贴边失效缺陷，
      // 且规则矩形与不规则异形共用同一套两层合成路径；carve-light 且无手工纠正时保留 rawLight 细尖端）
      const maskCells = (mask.polarity === 'carve-light' && mask.rawLight && mask.rawLight.length === built.cells.length && !built.corrected)
        ? mask.rawLight
        : built.cells;
      // 掩码指纹去重: 格网未变时严禁重设 mask-image data URL，彻底根除 Chromium 异步重解导致的持续爆闪
      let maskHash = 2166136261 ^ (built.n | 0);
      for (let mi = 0; mi < maskCells.length; mi++) {
        maskHash ^= maskCells[mi] ? 1 : 0;
        maskHash = Math.imul(maskHash, 16777619) >>> 0;
      }
      const maskSig = built.n + ':' + maskCells.length + ':' + maskHash.toString(36);
      if (node._sviMaskSig !== maskSig || !node.maskUrl) {
        try { while (node.firstChild) node.removeChild(node.firstChild); } catch (e) { /* ignore */ }
        const url = this.encodeBitmap(maskCells, built.n, doc);
        if (url) {
          node.style.setProperty('-webkit-mask-image', 'url("' + url + '")');
          node.style.setProperty('mask-image', 'url("' + url + '")');
          node.style.setProperty('-webkit-mask-size', '100% 100%');
          node.style.setProperty('mask-size', '100% 100%');
          node.style.setProperty('mask-repeat', 'no-repeat');
          node.style.clipPath = 'none';
          node.maskUrl = url;
          node._sviMaskSig = maskSig;
        } else {
          maskEl = this.makeClip(built.expr, doc);
          node.style.setProperty('mask-image', 'none');
          node.style.setProperty('-webkit-mask-image', 'none');
          node.style.clipPath = 'url(#' + maskEl.id + ')';
          node.maskUrl = '';
          node._sviMaskSig = '';
        }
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
        // 平滑上采样抗锯齿: 避免低分辨率 16×16 网格直接拉伸出"狗牙"阶梯
        const outN = Math.min(128, Math.max(n, n * 4));
        if (outN > n && typeof ctx.drawImage === 'function') {
          try {
            const up = doc.createElement('canvas');
            up.width = outN;
            up.height = outN;
            const uctx = up.getContext('2d');
            if (uctx) {
              uctx.imageSmoothingEnabled = true;
              if ('imageSmoothingQuality' in uctx) uctx.imageSmoothingQuality = 'high';
              try {
                if ('filter' in uctx) uctx.filter = 'blur(0.35px)';
              } catch (ef) { /* ignore */ }
              uctx.drawImage(cv, 0, 0, outN, outN);
              try { if ('filter' in uctx) uctx.filter = 'none'; } catch (ef) { /* ignore */ }
              return up.toDataURL('image/png');
            }
          } catch (e2) { /* fallback to base canvas */ }
        }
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
      try { if (el && el.__sviRegionOverlay) { if (el.__sviRegionOverlay.parentNode) el.__sviRegionOverlay.parentNode.removeChild(el.__sviRegionOverlay); el.__sviRegionOverlay = null; } } catch (e) { /* ignore */ }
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
      if (why === 'heartbeat' && this.isVideo(el) && el && el.paused === true) return true;
      this.lastRecalcReason = why || 'manual';
      // 键优先用**当下**重算的 (元素可能已加载完成/尺寸变了), 旧键只作兜底
      let liveKey = '';
      try { liveKey = regionMaskKeyFor(el); } catch (e) { /* ignore */ }
      const key = liveKey || rec.key;
      let grid = null;
      try {
        if (this.isVideo(el)) {
          grid = regionGridFromVideo(el, 32);
        } else {
          const r = await analyzeSrc(rec.src, el, getEvalPrefs(), true);
          grid = r && r.grid;
        }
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
      // 0.7.2-rc.2 已挂载时原地刷新 mask-image 与几何，零拆装零闪烁
      if (this.mounts.has(el)) {
        return this.mount(el, mask, rec.src);
      }
      return this.mount(el, mask, rec.src);
    },

    // ---- 视频/GIF 重算调度 (R6 / design D6) ----
    //   为什么必须低频: 掩码重算要重新采样一帧 (analyzeSrc), 逐帧做等于把判定拖进热路径。
    //   帧间沿用旧掩码是**安全的** —— backdrop-filter 由合成器逐帧重采样 (探针已验),
    //   所以滞后的只是"哪块该反", 反色本身仍是实时的。
    isVideo(el) { return !!(el && (el.tagName === 'VIDEO' || (el.tagName === 'CANVAS' && el.closest && el.closest('bwp-video, .bpx-player-video-wrap')))); },

    // 动图判定: 优先用已落库的动图决策记录 (animDecisions / animated-*), 否则退化为多格式扩展名/dataURI 启发式
    isAnimated(el, src) {
      try {
        const eng = (window.__svi && window.__svi.engines) ? window.__svi.engines.image : null;
        if (eng && eng.animDecisions && src && eng.animDecisions.has(src)) return true;
        const d = (eng && eng.decisionBySrc && src) ? eng.decisionBySrc.get(src) : null;
        if (d && d.reason && String(d.reason).indexOf('animated-') === 0) return true;
      } catch (e) { /* ignore */ }
      const url = String(src || '');
      if (/^data:image\/(gif|webp|apng|avif|jxl)/i.test(url)) return true;
      return /\.(gif|apng|webp|avif|jxl)(\?|#|$)/i.test(url);
    },

    scheduleFor(el, src) {
      const rec = this.mounts.get(el);
      if (!rec) return false;
      // 「仅静态图」降级开关: 视频/GIF 不挂覆盖层 (规避场景渐变时的掩码滞后 —— 这是 D5 的已知代价)
      if (state.regionStaticOnly === true && (this.isVideo(el) || this.isAnimated(el, src))) return false;
      if (!this.isVideo(el) && !this.isAnimated(el, src)) return false; // 静态图无需调度
      this.watchMediaEvents();
      const period = Math.max(200, Math.min(5000, Math.round(Number(state.regionHeartbeatMs) || 1000)));
      if (rec.timer && rec._timerPeriod === period) return true;
      try { clearInterval(rec.timer); } catch (e) { /* ignore */ }
      rec._timerPeriod = period;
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
      Array.from(this.mounts.keys()).forEach((el: any) => {
        try { if (!el.isConnected) { this.unmount(el, 'detached'); n++; } } catch (e) { /* ignore */ }
      });
      if (this._suspended) {
        Array.from(this._suspended.keys()).forEach((el: any) => {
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

  // 0.7.2-rc.1 视频实时局部反色采样: 直接将当前播放帧绘制到离屏小画布并生成 N×N 亮度格网 (支持规则与不规则区域)
  let _vidRegionCanvas = null;
  let _vidRegionCtx = null;
  export function regionGridFromVideo(video, n) {
    try {
      if (!video) return null;
      const isCanvas = String(video.tagName || '').toLowerCase() === 'canvas';
      if (isCanvas) {
        if (!video.width || !video.height) return null;
      } else {
        if (video.readyState < 2 || !video.videoWidth || !video.videoHeight) return null;
      }
      const N = Math.max(8, Math.min(64, Number(n) || 32));
      if (!_vidRegionCanvas) {
        _vidRegionCanvas = document.createElement('canvas');
        _vidRegionCtx = _vidRegionCanvas.getContext('2d', { willReadFrequently: true });
      }
      if (!_vidRegionCtx) return null;
      if (_vidRegionCanvas.width !== N || _vidRegionCanvas.height !== N) {
        _vidRegionCanvas.width = N;
        _vidRegionCanvas.height = N;
      }
      _vidRegionCtx.drawImage(video, 0, 0, N, N);
      const data = _vidRegionCtx.getImageData(0, 0, N, N).data;
      const evalPrefs = getEvalPrefs ? getEvalPrefs() : {};
      const g = regionCellGrid(data, N, evalPrefs);
      if (!g || !g.cells || !g.opaque) return null;
      let light = 0;
      for (let i = 0; i < g.cells.length; i++) if (g.cells[i]) light++;
      return { cellLight: g.cells, gw: N, gh: N, opaque: g.opaque, ratio: light / g.opaque };
    } catch (e) {
      return null;
    }
  }

  // 视频两层叠加局部反色同步: 底层原生 <video> 不动 + 顶层单张 backdrop-filter 遮罩层 (clip-path 规则矩形 / mask-image 不规则图形)
  export function regionRenderSyncVideo(video, whiteRatio) {
    if (!RegionRenderEngine.enabled() || !video || state.regionStaticOnly === true) {
      if (video && RegionRenderEngine.mounts.has(video)) RegionRenderEngine.unmount(video, 'disabled');
      return false;
    }
    if (typeof whiteRatio === 'number' && (whiteRatio < 0.24 || whiteRatio >= 0.88)) {
      if (RegionRenderEngine.mounts.has(video)) RegionRenderEngine.unmount(video, 'whole-or-dark');
      return false;
    }
    const grid = regionGridFromVideo(video, 32);
    if (!grid) return false;
    const mask = buildRegionMask(grid, { wholeRatioHigh: 0.88, wholeRatioLow: 0.24, minAreaRatio: 0.10 });
    if (!mask || mask.source !== 'region') {
      if (RegionRenderEngine.mounts.has(video)) RegionRenderEngine.unmount(video, 'not-region');
      return false;
    }
    const ok = RegionRenderEngine.mount(video, mask, '');
    return !!ok;
  }

  export function regionRenderTryMount(el: any, src?: any) {
    if (!RegionRenderEngine.enabled()) return false;
    try {
      const tag = String((el && el.tagName) || '').toLowerCase();
      if (tag && tag !== 'video') {
        const rect = (typeof el.getBoundingClientRect === 'function') ? el.getBoundingClientRect() : null;
        const rw = Math.round((rect && rect.width) || el.clientWidth || 0);
        const rh = Math.round((rect && rect.height) || el.clientHeight || 0);
        if ((rw > 0 || rh > 0) && (Math.max(rw, rh) < 180 || Math.min(rw, rh) < 100)) return false;
      }
    } catch (e) { /* ignore */ }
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
  export function regionRenderUnmount(el: any, why?: any) {
    return RegionRenderEngine.unmount(el, why || 'keep');
  }

  // 视频场景跃变入口 (被视频状态机的 setInvertState 调用; 节流与降级都在引擎里)
  export function regionRenderOnSceneChange(el) {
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
  export function regionCellFromPoint(x, y, n, boxW, boxH) {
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
  export function regionDiffFromFlip(ours, n, cellIndex, flips) {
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
  export function regionDiffStats(ours, corrected) {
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
  export function regionCalibrationAdvice(samples, current, opts) {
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
  export function regionCalibrationState() {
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
  export function regionCalibrateNow(opts?: any) {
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
  export function regionCalibrateRollback() {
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

  export const regionCorrectionStore = {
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

  export const RegionCorrection = {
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
  export function regionCorrectionPatch(el, src, built) {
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

