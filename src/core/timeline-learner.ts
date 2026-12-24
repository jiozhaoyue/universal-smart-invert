import { Store } from './store.ts';
import { state } from './state-prefs.ts';
import { hash32, profileKey } from './utils-actions.ts';
import { lookupSegment, mergeSegments } from './fx-math.ts';

  // ==========================================
  // 10. 时间线学习器 (TimelineLearner - R3 预测性视频反色)
  //     反色生效期间记录 [t0,t1] 片段, 按 duration|src指纹 归并持久化 (svi:timeline);
  //     重放时 reference 模式预布防 / takeover 模式直接接管, 手动切换 10s 反抢占
  // ==========================================
  class TimelineLearner {
    [key: string]: any;
    constructor() {
      this.data = {};
      this.recording = null;        // { key, fp, t0 }
      this.takeoverPauseUntil = 0;  // 手动切换后的反抢占窗口
      this.MAX_VIDEOS = 50;
      this.MAX_SEGS = 40;
      this.MERGE_GAP_MS = 2000;
    }

    reload() {
      this.data = Store.get('timeline', {});
      if (!this.data || typeof this.data !== 'object' || Array.isArray(this.data)) this.data = {};
      return this.data;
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
  export const timelineLearner = new TimelineLearner();

