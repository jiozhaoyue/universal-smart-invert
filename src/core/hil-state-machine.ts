import { DEFAULT_PREFS, PRESETS, runtime } from './config-constants.ts';
import { applyVideoTune, savePrefs, state, updateImageFilterCss } from './state-prefs.ts';
import { showToast } from './utils-actions.ts';
import { getSiteProfile } from './site-rules.ts';
import { timelineLearner } from './timeline-learner.ts';
import { frameSequenceDecision, mediaDominantViewport } from './fx-math.ts';
import { applyPageDarkForSite } from './bg-replace-engine.ts';
import { regionRenderOnSceneChange, regionRenderSyncVideo, regionRenderUnmount } from './media-coverage-region.ts';
import { StatsManager } from './stats-manager.ts';

  // ==========================================
  // 11. 无对抗人机协同状态机 (HILStateMachine) —— 视频状态仅存 runtime (标签页隔离)
  //     v3.0: rVFC 逐帧采样 (检测→滤镜延迟 ≤ ~2 合成帧), 250ms 轮询保留为无 rVFC 时的回退;
  //     时间线记忆预布防 + 媒体主导判定 (视频占屏 ≥55% 时挂起背景扫描)
  // ==========================================
  export class HILStateMachine {
    [key: string]: any;
    constructor(probe, detector, ui, videoFx) {
      this.probe = probe;
      this.detector = detector;
      this.ui = ui;
      this.videoFx = videoFx || null;
      this.timer = null;
      this.timeline = timelineLearner;
      // 媒体主导判定状态
      this.domCount = 0;
      this.lastDominantAt = 0;
      this.mediaDominant = false;
      this.lastWhiteAt = 0;      // rVFC 路径的时间维迟滞
      this.lastSwitchAt = 0;     // 0.7.0 连续快切冷却时间戳
      this._lastWhiteRatio = 0;  // 上一帧白占比 (用于硬切快速退出)
      this._boundSeekVideo = null;
      this._seekTimer = null;
      this._frameLoopRunning = false;
      this._partialHitCount = 0;
      this._partialActive = false;
      this._lastPartialQualifyAt = 0;
      this._lastPausedSampleKey = '';
      this.startLoop();
      this.startFrameLoop();
    }

    // 0.7.0 seek 瞬时压暗保护: 拖动进度条跨场景跳转时临时压暗，seeked 或 600ms 超时即撤，防止刺眼白闪
    bindSeekGuard(video) {
      if (!video || this._boundSeekVideo === video || typeof video.addEventListener !== 'function') return;
      this._boundSeekVideo = video;
      const clearSeek = () => {
        if (this._seekTimer) { clearTimeout(this._seekTimer); this._seekTimer = null; }
        try { video.removeAttribute('data-svi-seeking'); } catch (e) { /* ignore */ }
      };
      const onSeeking = () => {
        if (state.videoSeekMask === false || !state.autoDetect) return;
        const prof = getSiteProfile();
        if (prof.enabled === false || prof.videoInvert === false || prof.disableVideoAuto) return;
        try { video.setAttribute('data-svi-seeking', '1'); } catch (e) { /* ignore */ }
        if (this._seekTimer) clearTimeout(this._seekTimer);
        this._seekTimer = setTimeout(clearSeek, 600);
      };
      const onSeeked = () => {
        // 先跑一次即时判定再揭罩 (同帧尽可能对齐目标场景)
        try {
          if (state.autoDetect && this.detector) {
            const r = this.detector.detect(video);
            if (r) {
              this._seq = [r.whiteRatio];
              this.applySceneResult(r, true, true);
            }
          }
        } catch (e) { /* ignore */ }
        clearSeek();
      };
      const onImmediateFrame = () => {
        try {
          if (state.autoDetect && this.detector) {
            const r = this.detector.detect(video);
            if (r) {
              this._seq = [r.whiteRatio];
              this.applySceneResult(r, true, true);
            }
          }
        } catch (e) { /* ignore */ }
      };
      const onEmptied = () => {
        this._seq = [];
        clearSeek();
      };
      try {
        video.addEventListener('seeking', onSeeking);
        video.addEventListener('seeked', onSeeked);
        video.addEventListener('loadedmetadata', onImmediateFrame);
        video.addEventListener('loadeddata', onImmediateFrame);
        video.addEventListener('playing', onImmediateFrame);
        video.addEventListener('canplay', onImmediateFrame);
        video.addEventListener('ratechange', onImmediateFrame);
        video.addEventListener('emptied', onEmptied);
      } catch (e) { /* ignore */ }
    }

    // 视频切换即时响应 (切集 / Shorts / SPA 换播放器): 零延迟重绑 rVFC 与首帧探测
    onVideoChanged(video) {
      this._seq = [];
      this._lastWhiteRatio = 0;
      this._partialHitCount = 0;
      this._partialActive = false;
      this._lastPartialQualifyAt = 0;
      this._lastPausedSampleKey = '';
      if (!video) return;
      this.bindSeekGuard(video);
      try {
        if (state.autoDetect && this.detector) {
          const r = this.detector.detect(video);
          if (r) {
            this._seq = [r.whiteRatio];
            this.applySceneResult(r, true, true);
          }
        }
      } catch (e) { /* ignore */ }
      if (this._frameLoopRunning) {
        this._frameLoopRunning = false;
        this.startFrameLoop();
      }
    }

    // —— 统一反色状态迁移 (所有生效路径经此收口; 时间线在生效期间记录片段) ——
    setInvertState(video, active, source) {
      if (runtime.invertActive === active) {
        if (active && this.timeline && source !== 'timeline-stop') {
          // 保持生效: 确保片段记录已开启 (如自动路径先于手动开启)
          if (!this.timeline.recording) this.timeline.recordStart(video);
        }
        return;
      }
      // 0.7.0 连续快速切换冷却: 仅约束自动检测路径 (手动 / 时间线 / seek 即时切不受阻)
      // 0.7.2-rc.1 冷却仅延缓退出反色 (!active)，进入反色 (active=true) 零延迟立即切入
      if (source === 'auto' && !active) {
        const cooldown = Math.max(0, Math.min(1000, Number(state.videoSwitchCooldownMs) || 0));
        if (cooldown > 0 && this.lastSwitchAt && (Date.now() - this.lastSwitchAt < cooldown)) {
          return;
        }
      }
      runtime.invertActive = active;
      this.lastSwitchAt = Date.now();
      // v6.2: 反色状态发生变化 = v5-4 意义上的"场景变了" → 通知区域层重算掩码 (节流在引擎里)。
      //   放在这里是因为这是**所有**视频状态迁移的唯一收口; 关开关时这一行只是一次布尔判断。
      try { if (active) regionRenderOnSceneChange(video); } catch (e) { /* ignore */ }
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
        const interval = state.sampleIntervalMs || 80;
        this.timer = setTimeout(run, interval);
      };
      this.timer = setTimeout(run, state.sampleIntervalMs || 80);
    }

    // rVFC 逐帧检测循环 (Chromium); 无 rVFC 的浏览器退回 250ms 轮询 (v2.0 语义)
    startFrameLoop() {
      if (this._frameLoopRunning) return;
      const hasRvfc = (() => {
        try {
          return typeof HTMLVideoElement !== 'undefined' &&
            'requestVideoFrameCallback' in HTMLVideoElement.prototype;
        } catch (e) { return false; }
      })();
      if (!hasRvfc) return;
      this._frameLoopRunning = true;
      const loop = () => {
        let video = null;
        try { video = this.probe && this.probe.currentVideo; } catch (e) { /* ignore */ }
        if (!video) {
          this._rvfcTimer = setTimeout(loop, 120);
          return;
        }
        try {
          video.requestVideoFrameCallback(() => {
            try { this.onFrame(video); } catch (e) { /* ignore */ }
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
      if (state.frameSequence === false) return r; // 回退开关: 回到单帧判 (v5.3 语义)
      const win = Math.max(2, Math.min(8, Number(state.frameWindow) || 3));
      this._seq = this._seq || [];
      this._seq.push(r.whiteRatio);
      while (this._seq.length > win) this._seq.shift();
      let threshold = (state.whiteThreshold || 60) / 100;
      try {
        const prof = getSiteProfile();
        if (typeof prof.whiteThreshold === 'number') threshold = prof.whiteThreshold / 100;
      } catch (e) { /* ignore */ }
      const d = frameSequenceDecision(this._seq, {
        threshold: threshold,
        sceneDelta: state.sceneDelta,
        flashRatio: state.flashWindowRatio,
      });
      if (!d.ready) return Object.assign({}, r, { seq: d });
      // 门 1: 转场白闪 → 改判 normal (不切换)
      if (state.flashWhiteSkip !== false && d.whiteFlash && r.scene === 'white_slide') {
        StatsManager.count('flashWhiteSkips');
        return Object.assign({}, r, { scene: 'normal', seq: d, seqNote: 'white-flash' });
      }
      // 门 2: 明确在涨的跨阈帧 → 提前判白 (不等下一帧确认)
      if (d.earlySwitch && r.scene === 'normal') {
        StatsManager.count('earlySwitches');
        return Object.assign({}, r, { scene: 'white_slide', seq: d, seqNote: 'early' });
      }
      return Object.assign({}, r, { seq: d });
    }

    onFrame(video) {
      if (!video || document.hidden) return;
      if (runtime.siteActive === false) return; // v4.2: 站点电源/定时档挂起闸
      const now = Date.now();
      this._lastFrameAt = now; // rVFC 链活性标记 (轮询互斥判定 + 死链复活看门狗)
      // 性能优化: 按 sampleIntervalMs 节流同步 getImageData GPU→CPU 读回 (60Hz → ~10Hz)，消除 1080p60 掉帧
      const minSampleMs = Math.max(50, Math.min(250, Number(state.sampleIntervalMs) || 100));
      if (this._lastSampleAt && (now - this._lastSampleAt < minSampleMs)) return;
      this._lastSampleAt = now;
      this.bindSeekGuard(video);
      this.updateMediaDominance(video);
      const profile = getSiteProfile();
      if (profile.enabled === false || profile.videoInvert === false) return;
      this.applyTimeline(video, runtime.userRejectedScene);
      if (!state.autoDetect || profile.disableVideoAuto || (this.detector && this.detector.isVideoCorsRestricted ? this.detector.isVideoCorsRestricted(video) : (this.detector && this.detector.isCorsRestricted))) return;
      if (!this.detector) return;
      if (this.detector && !this.detector.isCorsRestricted) {
        // 0.7.1: 视频就绪且开启同帧直通时，确保 WebGL 覆盖层持续在线
        if (state.videoFxMode !== 'off' && state.videoSameFrameSync !== false && !runtime.userRejectedScene) {
          this.probe && this.probe.applyFilterToCurrent();
        }
      }
      const result = this.detectSequenced(video); // v5.4: 帧序列判定
      if (!result) return;
      this.applySceneResult(result, true);
    }

    tick() {
      if (!this.probe) return;
      if (runtime.siteActive === false) return; // v4.2: 站点电源/定时档挂起闸
      const profile = getSiteProfile();
      if (profile.enabled === false || profile.videoInvert === false) return;

      // 页面隐藏时暂停视频采样, 节省后台资源
      if (document.hidden) return;

      const video = this.probe.updateActiveVideo();
      if (!video) return;

      this.bindSeekGuard(video);
      this.updateMediaDominance(video);
      this.applyTimeline(video, runtime.userRejectedScene);
      // 0.7.0 实验模式: 按需驱动后台流式预检 (默认关闭，遇 DRM/CORS/直播自动降级)
      try {
        const pf = window.__svi && window.__svi.engines ? window.__svi.engines.prefetch : null;
        if (pf) pf.startFor(video);
      } catch (e) { /* ignore */ }

      if (!state.autoDetect || profile.disableVideoAuto || (this.detector && this.detector.isVideoCorsRestricted ? this.detector.isVideoCorsRestricted(video) : (this.detector && this.detector.isCorsRestricted))) {
        this.ui && this.ui.updateStatusBadge();
        return;
      }
      if (!this.detector) return;

      // 暂停态同帧静默去重: 暂停且时间轴与尺寸未变时绝不以 80ms 频次重复触发采样/重挂，根除暂停爆闪
      const isPausedVideo = !!(video && video.paused === true && String(video.tagName || '').toLowerCase() === 'video');
      if (isPausedVideo) {
        const pKey = String(video.currentSrc || video.src || '') + '|' + Math.round((video.currentTime || 0) * 100)
          + '|' + (video.clientWidth || 0) + 'x' + (video.clientHeight || 0)
          + '|' + String(runtime.userRejectedScene || '') + '|' + String(state.regionRender === true);
        if (this._lastPausedSampleKey === pKey) {
          this.ui && this.ui.updateStatusBadge();
          return;
        }
        this._lastPausedSampleKey = pKey;
      } else {
        this._lastPausedSampleKey = '';
      }

      const result = this.detectSequenced(video); // v5.4: 与 onFrame 共用同一判定 (避免两路结论抖动)
      if (!result) {
        this.ui && this.ui.updateStatusBadge();
        return;
      }
      // 双路互斥 (R3): rVFC 正在逐帧采样同一播放中的视频时, 轮询不再重复检测。
      // 链失活 (视频切换后旧回调永不触发等, >2s 无新帧) → 轮询自动接管, 语义不变。
      if (this._frameLoopRunning && !video.paused &&
          Date.now() - (this._lastFrameAt || 0) < 2000) {
        this.maybeReviveFrameLoop();
        this.ui && this.ui.updateStatusBadge();
        return;
      }
      // rVFC 存在时, 检测结果统一走时间维退出迟滞 (逐帧计数会膨胀 normalSceneCount,
      // 把 1.5s 防抖压缩到 ~200ms, 造成场景闪烁回退); 无 rVFC 浏览器保持 v2.0 计数语义
      this.applySceneResult(result, this._frameLoopRunning ? true : false);
      if (typeof result.whiteRatio === 'number') this._lastWhiteRatio = result.whiteRatio;
      this.ui && this.ui.updateStatusBadge();
    }

    // rVFC 死链复活看门狗: 挂起的回调所在视频已停止呈现帧 (被移除/切换) 时,
    // 逐帧循环会永久卡死 → 限频重建 (10s 一次; 播放中且 >3s 无帧才触发)
    maybeReviveFrameLoop() {
      if (!this._frameLoopRunning || document.hidden) return;
      const video = this.probe && this.probe.currentVideo;
      if (!video || video.paused) return;
      const now = Date.now();
      if (now - (this._lastFrameAt || 0) < 3000) return;
      if (now - (this._lastReviveAt || 0) < 10000) return;
      this._lastReviveAt = now;
      this._frameLoopRunning = false;
      this.startFrameLoop();
    }

    // 场景判定结果应用; timeBased=true 时使用时间维退出迟滞 (rVFC 高频路径); immediate=true 跳过退出迟滞与冷却 (seeked)
    applySceneResult(result: any, timeBased?: any, immediate?: any) {
      const newScene = result.scene;
      // 0.7.2-rc.5 严格分屏白底文档帧局部反色 (如一半白PPT/文档 + 一半暗IDE):
      // 严禁对普通视频画面、天空、衣物、字幕或小面积桌面菜单误触局部反色；
      // 必须满足低饱和纸白占比 ≥26% 且存在 ≥20% 连续大块纸白区（核心 ≥12%）才激活，带帧间防抖与暂停静默
      try {
        const vid = this.probe && this.probe.currentVideo;
        if (vid && state.regionRender === true && state.regionStaticOnly !== true && typeof result.whiteRatio === 'number') {
          const wr = result.whiteRatio;
          const hasPaperStats = typeof result.paperWhiteRatio === 'number';
          const pwr = hasPaperStats ? result.paperWhiteRatio : wr;
          const blockRatio = hasPaperStats ? (result.largestPaperBlockRatio || 0) : wr;
          const coreRatio = hasPaperStats ? (result.largestPaperCoreRatio || 0) : wr;
          const darkColorRatio = typeof result.darkColorRatio === 'number' ? result.darkColorRatio : Math.max(0, 1 - pwr);
          const vfx = this.videoFx || (window.__svi && window.__svi.engines ? window.__svi.engines.videoFx : null);
          const tagL = String(vid.tagName || '').toLowerCase();
          const isGpuEligible = (tagL === 'video' || tagL === 'canvas');
          const userBlocked = runtime.userRejectedScene === 'white_slide';
          // 逻辑优化: 当画面整体已由浅白主导且暗/彩色保护区 <28% 时，直接晋升零开销全屏 CSS 反色，绝不卡在局部 WebGL 里漏白
          const preferFullScreen = (newScene === 'white_slide' && (darkColorRatio < 0.28 || pwr >= 0.66))
            || (pwr >= 0.72 && darkColorRatio < 0.25);
          const qualifiesPartial = !userBlocked && !preferFullScreen && pwr >= 0.24 && pwr < 0.74 && blockRatio >= 0.18 && coreRatio >= 0.10 && darkColorRatio >= 0.20;
          const keepPartial = !userBlocked && !preferFullScreen && pwr >= 0.18 && pwr < 0.78 && blockRatio >= 0.14 && darkColorRatio >= 0.16;
          const now = Date.now();
          let wantPartial = false;
          if (qualifiesPartial) {
            this._partialHitCount = (this._partialHitCount || 0) + 1;
            this._lastPartialQualifyAt = now;
            if (immediate || this._partialActive || this._partialHitCount >= 2) {
              wantPartial = true;
            }
          } else if (this._partialActive && keepPartial && !immediate && (now - (this._lastPartialQualifyAt || 0) < 350)) {
            wantPartial = true;
          } else {
            this._partialHitCount = 0;
          }

          const prevPwr = typeof this._lastPaperWhiteRatio === 'number' ? this._lastPaperWhiteRatio : pwr;
          const pwrDelta = Math.abs(pwr - prevPwr);
          this._lastPaperWhiteRatio = pwr;
          if (wantPartial) {
            this._partialActive = true;
            if (isGpuEligible && vfx && vfx.available && state.videoFxMode === 'off' && typeof vfx.syncSmartMatte === 'function') {
              if (pwrDelta >= 0.025 && typeof vfx.notifyMotionBurst === 'function') {
                vfx.notifyMotionBurst(350);
              }
              if (vfx.syncSmartMatte(vid, true, result.paperMask16 || null)) {
                if (vid.hasAttribute && vid.hasAttribute('data-svi-region')) regionRenderUnmount(vid, 'gpu-matte');
                vid.style.removeProperty('filter');
                if (runtime.invertActive) this.setInvertState(vid, false, 'region-takeover');
                this.ui && this.ui.updateStatusBadge();
                return;
              }
            }
            if (immediate || !this._lastVideoRegionAt || (now - this._lastVideoRegionAt >= 250)) {
              this._lastVideoRegionAt = now;
              if (regionRenderSyncVideo(vid, pwr)) {
                if (runtime.invertActive) this.setInvertState(vid, false, 'region-takeover');
                else this.probe && this.probe.applyFilterToCurrent();
                this.ui && this.ui.updateStatusBadge();
                return;
              }
            } else if (vid.hasAttribute && vid.hasAttribute('data-svi-region')) {
              return;
            }
          } else {
            this._partialActive = false;
            if (vfx && vfx.state && vfx.state.smartMatte && typeof vfx.syncSmartMatte === 'function') {
              vfx.syncSmartMatte(vid, false);
            }
            if (vid.hasAttribute && vid.hasAttribute('data-svi-region')) {
              regionRenderUnmount(vid, 'whole-or-dark');
            }
          }
        }
      } catch (e) { /* ignore */ }

      if (newScene !== runtime.currentDetectedScene) {
        runtime.currentDetectedScene = newScene;
        if (runtime.userRejectedScene && runtime.userRejectedScene !== newScene) {
          runtime.userRejectedScene = null;
        }
      }

      if (newScene === 'white_slide') {
        runtime.normalSceneCount = 0;
        this.lastWhiteAt = Date.now();
        if (runtime.userRejectedScene === 'white_slide') {
          this.ui && this.ui.updateStatusBadge();
          return;
        }
        if (!runtime.invertActive) {
          this.setInvertState(this.probe && this.probe.currentVideo, true, immediate ? 'seek' : 'auto');
          StatsManager.count('videoAutoActivations');
          StatsManager.record('video-auto', 'white_slide 激活');
        }
      } else {
        // 仅轮询路径递增计数: rVFC 逐帧调用 (timeBased=true) 若也计数,
        // 会把基于 250ms tick 的退出防抖压缩到几帧, 造成场景闪烁
        if (!timeBased) runtime.normalSceneCount++;
        if (runtime.userRejectedScene === 'normal') {
          this.ui && this.ui.updateStatusBadge();
          return;
        }
        if (runtime.invertActive) {
          const wrNow = typeof result.whiteRatio === 'number' ? result.whiteRatio : 0;
          const cutDelta = Math.max(0.15, Number(state.sceneDelta) || 0.35);
          const isHardDarkCut = wrNow < 0.25 && (this._lastWhiteRatio - wrNow) >= cutDelta;
          if (immediate || isHardDarkCut) {
            this.setInvertState(this.probe && this.probe.currentVideo, false, immediate ? 'seek' : 'auto');
            StatsManager.record('video-auto', immediate ? 'seek 恢复 normal 画面' : '硬切快退 normal 画面');
          } else if (timeBased) {
            const hysteresisMs = state.exitHysteresisMs || 1500;
            if (Date.now() - this.lastWhiteAt >= hysteresisMs) {
              this.setInvertState(this.probe && this.probe.currentVideo, false, 'auto');
              StatsManager.record('video-auto', '恢复 normal 画面');
            }
          } else {
            const hysteresisMs = state.exitHysteresisMs || 1500;
            const exitTicks = Math.max(2, Math.round(hysteresisMs / (state.sampleIntervalMs || 250)));
            if (runtime.normalSceneCount >= exitTicks) {
              this.setInvertState(this.probe && this.probe.currentVideo, false, 'auto');
              StatsManager.record('video-auto', '恢复 normal 画面');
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
        if (action === 'arm') {
          this.timeline.armedBy = 'timeline';
          this.setInvertState(video, true, 'timeline');
        } else if (action === 'disarm') {
          this.timeline.armedBy = null;
          this.setInvertState(video, false, 'timeline-stop');
        }
      } catch (e) { /* ignore */ }
    }

    // 媒体主导判定: 播放中的视频占视口 ≥55% 连续 3 次采样 → 挂起背景扫描, 恢复需持续 10s
    updateMediaDominance(video) {
      try {
        const dominant = !!video && !video.paused && !video.ended &&
          mediaDominantViewport(video) >= 0.55;
        if (dominant) {
          this.domCount++;
          this.lastDominantAt = Date.now();
        } else {
          this.domCount = 0;
        }
        if (this.domCount >= 3) this.mediaDominant = true;
        if (this.mediaDominant && Date.now() - this.lastDominantAt >= 10000) {
          this.mediaDominant = false;
        }
      } catch (e) { /* ignore */ }
    }

    onUserToggleInvert() {
      const profile = getSiteProfile();
      if (profile.videoInvert === false) {
        showToast('本站已禁用视频反色');
        return;
      }
      const video = this.probe && this.probe.currentVideo;
      const next = !runtime.invertActive;
      if (next) {
        this.timeline && (this.timeline.armedBy = 'manual');
      } else {
        this.timeline && (this.timeline.armedBy = null);
      }
      this.timeline && this.timeline.noteManualToggle();
      runtime.userRejectedScene = runtime.currentDetectedScene;
      this.setInvertState(video, next, 'manual');
      // 视频反色状态仅存内存 (标签页隔离), 绝不写库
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
      state.presetId = 'custom';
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
      // 背景替换引擎与重置后的站点档案重新对齐 (防止按钮显示"关"而引擎仍在运行)
      try { applyPageDarkForSite(getSiteProfile().bgReplace === true); } catch (e) { /* ignore */ }
    }
  }

