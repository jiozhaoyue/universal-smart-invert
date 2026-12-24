import { runtime } from './config-constants.ts';
import { ShadowDomRegistry } from './shadow-dom.ts';
import { buildVideoTuneFilter, getActiveFilter, state } from './state-prefs.ts';
import { getMediaSrc } from './utils-actions.ts';
import { regionRenderTryMount, regionRenderUnmount } from './media-coverage-region.ts';

  // ==========================================
  // 8. 主视频探针 (VideoProbeManager)
  // ==========================================
  export class VideoProbeManager {
    [key: string]: any;
    constructor() {
      this.currentVideo = null;
      this.observers = [];
      this.initObserver();
    }

    initObserver() {
      this._mutTimer = null;
      const observer = new MutationObserver((mutations) => {
        let hasVideoNode = false;
        for (let i = 0; i < mutations.length; i++) {
          const added = mutations[i].addedNodes;
          for (let j = 0; j < added.length; j++) {
            const n = added[j] as any;
            if (!n || n.nodeType !== 1) continue;
            const tag = n.tagName ? String(n.tagName).toLowerCase() : '';
            if (tag === 'video' || tag === 'bwp-video' || (n.querySelector && n.querySelector('video'))) {
              hasVideoNode = true;
              break;
            }
          }
          if (hasVideoNode) break;
        }
        if (hasVideoNode) {
          clearTimeout(this._mutTimer);
          this._mutTimer = null;
          this.updateActiveVideo();
          return;
        }
        if (!this._mutTimer) {
          this._mutTimer = setTimeout(() => {
            this._mutTimer = null;
            this.updateActiveVideo();
          }, 80);
        }
      });
      observer.observe(document.body || document.documentElement, {
        childList: true,
        subtree: true,
      });
      this.observers.push(observer);
    }

    findBestVideo() {
      const seen = new Set<any>();
      const allVideos = [];
      const addNode = (el) => {
        if (el && !seen.has(el)) { seen.add(el); allVideos.push(el); }
      };
      try { document.querySelectorAll('video').forEach(addNode); } catch (e) { /* ignore */ }
      // 覆盖开放 Shadow Root 内的 <video> 与 B 站 WASM HEVC 播放器 (<bwp-video> canvas)
      try {
        if (ShadowDomRegistry && ShadowDomRegistry.roots) {
          for (const root of ShadowDomRegistry.roots as any) {
            try { root.querySelectorAll && root.querySelectorAll('video, bwp-video canvas').forEach(addNode); } catch (e) { /* ignore */ }
          }
        }
      } catch (e) { /* ignore */ }
      try { document.querySelectorAll('bwp-video canvas, .bpx-player-video-wrap canvas').forEach(addNode); } catch (e) { /* ignore */ }
      if (!allVideos.length) return null;

      let best = null;
      let highestScore = -1;

      for (const v of allVideos) {
        const rect = v.getBoundingClientRect();
        if (rect.width < 220 || rect.height < 140) continue;
        const isCanvas = String(v.tagName || '').toLowerCase() === 'canvas';
        if (isCanvas && (!v.width || !v.height)) continue;

        let score = rect.width * rect.height;
        if (isCanvas) {
          score += 15000000;
        } else if (!v.paused && !v.ended && v.currentTime > 0) {
          score += 20000000;
        } else if (v.readyState >= 2 && v.videoWidth > 0) {
          score += 5000000;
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
        try {
          const hil = window.__svi && window.__svi.engines ? window.__svi.engines.hil : null;
          if (hil && typeof hil.onVideoChanged === 'function') hil.onVideoChanged(this.currentVideo);
        } catch (e) { /* ignore */ }
        if (this.currentVideo && runtime.invertActive) {
          this.applyFilterToCurrent();
        }
      }
      return this.currentVideo;
    }

    applyFilterToCurrent() {
      if (!this.currentVideo) return;
      // 0.7.2-rc.1 两层局部反色接管时，底层 <video> 严禁再挂整帧 filter，避免双重反色
      if (this.currentVideo.hasAttribute && this.currentVideo.hasAttribute('data-svi-region')) {
        this.currentVideo.style.removeProperty('filter');
        return;
      }
      // v3.0: GPU 覆盖层接管时抑制 CSS 滤镜 (由 VideoFxEngine 渲染, 防止双重处理)
      // 0.7.1 真·同帧零延迟直通: 开启 videoSameFrameSync 且处于自动模式时，即使 invertActive=false
      //       也保持 WebGL Canvas 持续接管并由 renderFrame 当帧直通原色 (u_mode=-1)，消除切换首帧延迟
      const vfx = (window.__svi && window.__svi.engines) ? window.__svi.engines.videoFx : null;
      const keepSameFrame = !!(state.videoSameFrameSync !== false && state.autoDetect && !runtime.userRejectedScene);
      if (vfx && vfx.available && vfx.state && vfx.state.smartMatte && vfx.handles(this.currentVideo)) {
        this.currentVideo.style.removeProperty('filter');
        return;
      }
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

