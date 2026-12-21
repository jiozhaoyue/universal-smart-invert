import { state } from './state-prefs.js';
import { getSiteProfile } from './site-rules.js';

  // ==========================================
  // 9. 离屏极速采样检测器 (LuminanceDetector - < 5ms 无感优化)
  // ==========================================
  export class LuminanceDetector {
    constructor() {
      this.canvas = document.createElement('canvas');
      this.canvas.width = 16;
      this.canvas.height = 16;
      this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
      this.isCorsRestricted = false;
      this._corsMap = new WeakMap();
      this.lastDurationMs = 0;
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
          try { this._corsMap.set(video, this._videoSrcKey(video)); } catch (e2) { /* ignore */ }
          this.isCorsRestricted = true;
          console.info('[SmartInvert] Video is cross-origin restricted. Falling back to manual mode.');
        }
        return null;
      }
    }
  }

