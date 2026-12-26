import { debugInfo } from './config-constants.ts';
import { state } from './state-prefs.ts';
import { getSiteProfile } from './site-rules.ts';

  // ==========================================
  // 9. 离屏极速采样检测器 (LuminanceDetector - < 5ms 无感优化)
  // ==========================================
  export class LuminanceDetector {
    [key: string]: any;
    constructor() {
      this.canvas = document.createElement('canvas');
      this.canvas.width = 16;
      this.canvas.height = 16;
      this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
      this.isCorsRestricted = false;
      this._corsMap = new WeakMap();
      this.lastDurationMs = 0;
      this._paperMask = new Uint8Array(256);
      this._bfsSeen = new Uint8Array(256);
      this._bfsQueue = new Int16Array(256);
    }

    _videoSrcKey(video) {
      try { return String(video.currentSrc || video.src || 'stream'); } catch (e) { return 'stream'; }
    }

    isVideoCorsRestricted(video) {
      if (!video) return false;
      try {
        const blockedSrc = this._corsMap.get(video);
        return blockedSrc !== undefined && blockedSrc === this._videoSrcKey(video);
      } catch (e) { return false; }
    }

    detect(video) {
      if (!video) return null;
      const isCanvas = String(video.tagName || '').toLowerCase() === 'canvas';
      if (isCanvas) {
        if (!video.width || !video.height) return null;
      } else {
        // 允许暂停态已解码首帧 (readyState >= 2) 参与检测，避免暂停白底 PPT/图表时不反色
        if (video.ended || video.readyState < 2) return null;
        if (typeof video.videoWidth === 'number' && video.videoWidth === 0) return null;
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
        const totalPixels = 256; // 16 * 16

        let whitePixelCount = 0;
        let nonWhiteCount = 0;
        let totalSaturation = 0;
        let paperWhiteCount = 0;

        // v5.3: 站点级阈值优先 (阈值自校准写入 siteOverrides → 档案透传);
        // getSiteProfile() 是按 (host, 偏好版本) 的 Map 命中, 单帧开销可忽略。
        let thresholdRatio = (state.whiteThreshold || 60) / 100;
        let lumCutoff = state.lumThreshold || 210;
        try {
          const prof = getSiteProfile();
          if (typeof prof.whiteThreshold === 'number') thresholdRatio = prof.whiteThreshold / 100;
          if (typeof prof.lumThreshold === 'number') lumCutoff = prof.lumThreshold;
        } catch (e) { /* ignore */ }
        const paperLumCutoff = Math.max(200, lumCutoff);
        const paperMask = this._paperMask;

        for (let i = 0, p = 0; i < data.length; i += 4, p++) {
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];

          // ITU-R BT.601 快速整数定点位运算明度 (全扫 256 像素 <0.02ms，严禁早退截断下半区 whiteRatio)
          const lum = (r * 77 + g * 150 + b * 29) >> 8;
          if (lum >= lumCutoff) {
            whitePixelCount++;
          } else {
            nonWhiteCount++;
          }

          const max = Math.max(r, g, b);
          const min = Math.min(r, g, b);
          const sat = max === 0 ? 0 : (max - min) / max;
          totalSaturation += sat;

          // 低饱和纸白像素判定 (严格过滤亮蓝天空、亮黄/肤色高光、彩色画面，专用于分屏白底文档判定)
          if (lum >= paperLumCutoff && sat <= 0.22) {
            paperMask[p] = 1;
            paperWhiteCount++;
          } else {
            paperMask[p] = 0;
          }
        }

        // 计算最大连通纸白块及其内部核心占比 (过滤零散高光、字幕条与小面积桌面菜单)
        let largestPaperBlock = 0;
        let largestPaperCore = 0;
        if (paperWhiteCount >= 32) {
          const seen = this._bfsSeen;
          const queue = this._bfsQueue;
          seen.fill(0);
          for (let s = 0; s < 256; s++) {
            if (!paperMask[s] || seen[s]) continue;
            let head = 0;
            let tail = 0;
            let area = 0;
            let core = 0;
            seen[s] = 1;
            queue[tail++] = s;
            while (head < tail) {
              const cur = queue[head++];
              area++;
              const cx = cur & 15;
              const cy = cur >> 4;
              let nbrs = 0;
              if (cx > 0 && paperMask[cur - 1]) {
                nbrs++;
                if (!seen[cur - 1]) { seen[cur - 1] = 1; queue[tail++] = cur - 1; }
              }
              if (cx < 15 && paperMask[cur + 1]) {
                nbrs++;
                if (!seen[cur + 1]) { seen[cur + 1] = 1; queue[tail++] = cur + 1; }
              }
              if (cy > 0 && paperMask[cur - 16]) {
                nbrs++;
                if (!seen[cur - 16]) { seen[cur - 16] = 1; queue[tail++] = cur - 16; }
              }
              if (cy < 15 && paperMask[cur + 16]) {
                nbrs++;
                if (!seen[cur + 16]) { seen[cur + 16] = 1; queue[tail++] = cur + 16; }
              }
              // 贴边格以 2 邻域算内部，非边格需 ≥3 个正交纸白邻域，剔除 1~2 格窄条与字幕
              const isEdge = (cx === 0 || cx === 15 || cy === 0 || cy === 15);
              if (nbrs >= (isEdge ? 2 : 3)) core++;
            }
            if (area > largestPaperBlock) {
              largestPaperBlock = area;
              largestPaperCore = core;
            }
          }
        }

        const whiteRatio = whitePixelCount / totalPixels;
        const avgSaturation = totalSaturation / totalPixels;
        const paperWhiteRatio = paperWhiteCount / totalPixels;
        const largestPaperBlockRatio = largestPaperBlock / totalPixels;
        const largestPaperCoreRatio = largestPaperCore / totalPixels;

        const isWhiteSlide = whiteRatio >= thresholdRatio && avgSaturation <= 0.35;
        this.lastDurationMs = performance.now() - t0;

        return {
          scene: isWhiteSlide ? 'white_slide' : 'normal',
          whiteRatio,
          avgSaturation,
          paperWhiteRatio,
          largestPaperBlockRatio,
          largestPaperCoreRatio,
          durationMs: this.lastDurationMs,
        };
      } catch (err) {
        if (err.name === 'SecurityError' || (err.message && err.message.includes('tainted'))) {
          try { this._corsMap.set(video, this._videoSrcKey(video)); } catch (e2) { /* ignore */ }
          // Recreate an untainted 16x16 sampling canvas so one tainted cross-origin video never poisons clean/CORS videos on the same page
          try {
            const fresh = document.createElement('canvas');
            fresh.width = 16;
            fresh.height = 16;
            this.canvas = fresh;
            this.ctx = fresh.getContext('2d', { willReadFrequently: true });
          } catch (e3) { /* ignore */ }
          this.isCorsRestricted = true;
          debugInfo('[SmartInvert] Video is cross-origin restricted. Falling back to manual mode.');
        }
        return null;
      }
    }
  }
