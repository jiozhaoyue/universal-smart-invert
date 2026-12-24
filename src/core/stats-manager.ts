import { SCRIPT_VERSION, STATS_KEY } from './config-constants.ts';
import { Store } from './store.ts';
import { state } from './state-prefs.ts';
import { processedLog, sourceDistribution } from './utils-actions.ts';

  // ==========================================
  // 21. 本地数据统计管理器 (StatsManager) —— 仅本地存储, 绝不自动上传
  // ==========================================
  export const StatsManager = {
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

