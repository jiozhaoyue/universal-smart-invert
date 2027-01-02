import { IMG_COLOR_PRESETS, IMG_FX_MODES, PRESETS, SCRIPT_VERSION, runtime } from './config-constants.ts';
import { Store } from './store.ts';
import { applyVideoTune, evaluateSitePower, normalizeElementRules, savePrefs, scheduleActiveNow, state, updateFontCss, updateImageFilterCss } from './state-prefs.ts';
import { ACTIONS, REASON_ZH, SHAPE_MAX, actionEnabled, calibrate, corrections, downloadJsonFile, enabledActions, getMediaSrc, hash32, hideActionToast, mediaClientSize, mergeRulesInto, pendingMask, pickJsonFile, processedLog, profileKey, shapeStore, showToast, sourceDistribution, syncMaskVars, undoEntry, undoLast, undoMax, undoStack, whenBodyReady } from './utils-actions.ts';
import { getSiteProfile } from './site-rules.ts';
import { ShadowDomRegistry } from './shadow-dom.ts';
import { timelineLearner } from './timeline-learner.ts';
import { SKIP_REASON_ZH, gmFetchText, regionDiagnostics } from './image-pixels.ts';
import { ruleLearner } from './rule-learner.ts';
import { applyPageDarkForSite } from './bg-replace-engine.ts';
import { RegionCorrection, RegionRenderEngine, regionCalibrateRollback } from './media-coverage-region.ts';
import { StatsManager } from './stats-manager.ts';
import { Telemetry } from './telemetry.ts';
import { SviControls } from './ui-controls-schema.ts';
import { MediaGalleryController } from './media-gallery.ts';
import { pendingMaskGate } from './boot.ts';
import { t, getStoredLocalePref, setLocale } from '../i18n/index.ts';

  // ==========================================
  // 23. 极简悬浮胶囊 UI 控制器与高级设置页 (全部区块经 SviControls 控件库构建)
  // ==========================================
  export class UIController {
    [key: string]: any;
    constructor() {
      this.stateMachine = null;
      // ===== v5.0: 元素动作触发器状态 (仅内存, 标签页隔离) =====
      // R15 同族清理 (11-07 全类审计): 本类不再持有 sessionHidden / hoverTarget / regionArmed
      //   —— 三者的真状态与唯一消费者都在 ImageInvertEngine（hide/遮罩的 apply、恢复、悬停跟踪、
      //   拖拽消费全在引擎侧 :8639-:8712 一带）; UI 侧旧字段只写不读, 恰恰是 Alt+M /
      //   Alt+Shift+Z / 菜单「恢复本页临时屏蔽」三处 this. 死调用的成因。一律显式委托引擎。
      this.root = null;
      this.pill = null;
      this.dot = null;
      this.panel = null;
      this.statusBadge = null;
      this.invertBtn = null;
      this.autoBtn = null;
      this.imgBtn = null;
      this.bgBtn = null;
      this.pipBtn = null;
      this.presetBtns = {};
      this.modalMask = null;
      this.modalPerf = null;
      this.modalControls = null;
      this.siteEnabledCb = null;
      this.siteImgCb = null;
      this.siteVideoCb = null;
      this.siteBgrCb = null;
      this.modeSelect = null;
      this.blacklistTa = null;
      this.whitelistTa = null;
      this.ruleSummary = null;
      // v6.4 R2b: 两处「自建 DOM」区块改为控件自持 —— 面板只留句柄, 刷新即 ctl.sync()
      this.shieldCtl = null;
      this.elementRulesCtl = null;
      this.statsGrid = null;
      this.rowSyncs = [];           // 全部组件行的 sync 函数 (syncAll 统一刷新)
      // v4.0: 站点电源 / 页签 / 能力卡片
      this.bound = false;
      this.siteOff = false;
      this.activeTab = 'site';
      this.tabBtns = {};
      this.mediaGallery = new MediaGalleryController({
        onLocate: (el) => this.locateMedia(el),
        onSyncExternal: () => { try { this.refreshMediaSection(); } catch (e) { /* ignore */ } },
      });
      this.capCards = {};
      this.powerSwitch = null;
      this.powerStatus = null;
      this.offBadge = null;
      this.sitePanelEl = null;
      this.globalPanelEl = null;
    }

    bindStateMachine(sm) {
      this.stateMachine = sm;
      if (!this.bound) {
        this.bound = true;
        this.buildUI();
        this.buildSettingsModal();
        this.bindShortcuts();
        this.bindFullscreen();
      }
      this.setSiteOffState(this.siteOff);
      this.syncVisuals();
    }

    buildUI() {
      if (this.root) return; // v4.0 幂等: 停用态预构建后, 电源热启用不重建

      this.root = document.createElement('div');
      this.root.className = 'svi-capsule-root';

      // v4.0: 停用态徽标 (站点电源关闭时胶囊折叠为此, 点击即热恢复)
      this.offBadge = document.createElement('button');
      this.offBadge.className = 'svi-off-badge';
      this.offBadge.appendChild(SviControls.icon('power', '', 'svi-btn-icon'));
      this.offBadge.appendChild(SviControls.h('span', { text: t('ui.offBadge', '已停用 · 点击恢复') }));
      this.offBadge.title = t('ui.offBadgeTitle', '本站反色已停用，点击立即恢复');
      this.offBadge.addEventListener('click', (e) => {
        e.stopPropagation();
        this.setSitePower(true);
      });

      // 贴边微型触发小药丸
      // Step B (09-28-ui-overhaul R1): div → button —— 修复实测缺陷「药丸不可键盘聚焦、
      //   无原生 button 语义、无 aria」（research/03 §4：pillIsButton:false）。
      this.pill = document.createElement('button');
      this.pill.type = 'button';
      this.pill.className = 'svi-trigger-pill';
      this.pill.setAttribute('aria-label', t('ui.pillAria', '反色控制面板开关'));
      this.dot = document.createElement('div');
      this.dot.className = 'svi-status-dot';
      this.pill.appendChild(this.dot);

      // 控制面板卡片
      this.panel = document.createElement('div');
      this.panel.className = 'svi-panel-card';

      // Header
      const header = document.createElement('div');
      header.className = 'svi-card-header';
      const title = document.createElement('span');
      title.textContent = t('ui.cardTitle', '智能反色控制');
      this.statusBadge = document.createElement('span');
      this.statusBadge.className = 'svi-card-status-badge';
      this.statusBadge.textContent = t('ui.statusInit', '初始化中');
      // Step B (09-28-ui-overhaul R1): 面板卡此前**没有任何关闭控件**（research/03 §4：
      //   closeCandidates 为空，唯一路径是 click-outside）。按 design §4 契约落
      //   声明式关闭入口 data-svi-close —— 语义 = click 使最近容器移除 show 类。
      this.cardCloseBtn = document.createElement('button');
      this.cardCloseBtn.type = 'button';
      this.cardCloseBtn.className = 'svi-card-close';
      this.cardCloseBtn.setAttribute('data-svi-close', '');
      this.cardCloseBtn.title = t('ui.closePanel', '关闭面板');
      this.cardCloseBtn.appendChild(SviControls.icon('close', '', 'svi-close-icon'));
      this.cardCloseBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.togglePanel(false);
      });
      const headerRight = document.createElement('span');
      headerRight.className = 'svi-card-header-right';
      headerRight.append(this.statusBadge, this.cardCloseBtn);
      header.append(title, headerRight);

      // 行1: 核心按钮 (视频 / 智能 / 图片 / 背景 / 画中画 —— 5 紧凑按钮)
      const btnRow = document.createElement('div');
      btnRow.className = 'svi-btn-row svi-btn-row-4';

      this.invertBtn = document.createElement('button');
      this.invertBtn.className = 'svi-action-btn';
      this.invertBtn.textContent = t('ui.videoOff', '视频:关');
      this.invertBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (this.stateMachine) this.stateMachine.onUserToggleInvert();
      });

      this.autoBtn = document.createElement('button');
      this.autoBtn.className = 'svi-action-btn';
      this.autoBtn.textContent = t('ui.autoOn', '智能:开');
      this.autoBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (this.stateMachine) this.stateMachine.onUserToggleAuto();
      });

      this.imgBtn = document.createElement('button');
      this.imgBtn.className = 'svi-action-btn';
      this.imgBtn.textContent = t('ui.imgOn', '图片:开');
      this.imgBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        // v0.6.15 (D1/D8): 展示是合成读，写也必须能达成合成态 —— 否则本站覆盖否决时
        //   这个按钮「点了没用」（点前点后按钮文字纹丝不动）。写法见 setImagesEffective。
        const imgOnNow = !!state.imageInvert && getSiteProfile().imageInvert !== false;
        this.setImagesEffective(!imgOnNow);
      });

      // 背景替换按钮: 切换当前站点的覆盖开关 (站点级)
      this.bgBtn = document.createElement('button');
      this.bgBtn.className = 'svi-action-btn';
      this.bgBtn.textContent = t('ui.bgOff', '背景:关');
      this.bgBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.toggleSiteBgReplace();
      });

      btnRow.append(this.invertBtn, this.autoBtn, this.imgBtn, this.bgBtn);

      // 画中画按钮 (仅当浏览器支持时创建; 独立类 svi-pip-btn, 同一行内视觉一致)
      if (typeof document !== 'undefined' && document.pictureInPictureEnabled) {
        this.pipBtn = document.createElement('button');
        this.pipBtn.className = 'svi-pip-btn';
        this.pipBtn.textContent = t('ui.pip', '画中画');
        this.pipBtn.title = t('ui.pipTitle', '处理后的画面在画中画窗口播放');
        this.pipBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          const vfx = (window.__svi && window.__svi.engines) ? window.__svi.engines.videoFx : null;
          if (vfx) vfx.openPiP();
        });
        btnRow.appendChild(this.pipBtn);
      }

      // 行2: 配色预设
      const presetRow = document.createElement('div');
      presetRow.className = 'svi-preset-row';
      Object.values(PRESETS).forEach((p) => {
        const btn = document.createElement('button');
        btn.className = 'svi-preset-btn';
        btn.textContent = p.name;
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (this.stateMachine) this.stateMachine.onUserSelectPreset(p.id);
        });
        this.presetBtns[p.id] = btn;
        presetRow.appendChild(btn);
      });

      // 行3: 打开详细参数设置页面按钮
      const modalBtn = document.createElement('button');
      modalBtn.className = 'svi-open-modal-btn';
      // v6.4 R2d: 图标 + 文字 (与其它按钮同一种构造)
      modalBtn.appendChild(SviControls.icon('gear', '', 'svi-btn-icon'));
      modalBtn.appendChild(SviControls.h('span', { text: t('ui.openPanel', '打开设置面板') }));
      modalBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.openSettingsModal();
      });

      // Footer: 快捷键提示
      const footer = document.createElement('div');
      footer.className = 'svi-card-footer';
      footer.append(
        SviControls.h('span', { text: t('ui.footerVideo', 'Alt+I 视频') }),
        SviControls.h('span', { text: t('ui.footerAuto', 'Alt+A 智能') }),
        SviControls.h('span', { text: t('ui.footerImg', 'Alt+点击 图片') }),
      );

      this.panel.append(header, btnRow, presetRow, modalBtn, footer);
      this.root.append(this.pill, this.panel, this.offBadge);
      // 侧边按钮始终出现: 根节点可用即挂载 (document-start 时 body 可能尚未创建, 先挂 html;
      // body 就绪后移到 body 下, 保证 UI 从不缺席)
      try {
        const host = document.body || document.documentElement;
        if (host) host.appendChild(this.root);
        whenBodyReady(() => {
          try {
            if (this.root && document.body && this.root.parentNode !== document.body) document.body.appendChild(this.root);
          } catch (e) { /* ignore */ }
        });
      } catch (e) { /* ignore */ }

      this.pill.addEventListener('click', (e) => {
        e.stopPropagation();
        if (this.siteOff) { this.setSitePower(true); return; }
        this.togglePanel();
      });

      document.addEventListener('click', (e) => {
        if (!this.root.contains(e.target)) {
          this.panel.classList.remove('show');
        }
      });

      this.initDraggable();
    }

    // v0.6.15 (design.md D1/D8): 图片反色快捷开关的**作用域感知写** —— 修「点了没用」死控态。
    //   展示侧（胶囊按钮 / popup 勾选）读的是合成态（全局 && 本站未否决），写侧原来却只写全局键：
    //   本站强制关时点「开」→ 全局翻转但合成态纹丝不动（真死控）。
    //   合成态是 AND 语义（全局是主门，站点覆盖只能否决），故写侧按「最近作用域能真正送达」取舍：
    //   · 点「开」：全局关着必须先开（主门）；站点否决（强制关）清回继承。一次点击必达本页开。
    //   · 点「关」：已有站点覆盖（强制开）→ 本站强制关（外科式，不动全局，修复前会波及全站）；
    //              常规态 → 全局总开关（既有契约不变形）。
    //   读/写两侧口径一致（D8: 胶囊与 popup 同读合成态）；popup 直发期望值时幂等短路。
    setImagesEffective(desiredOn) {
      desiredOn = desiredOn !== false;
      const host = profileKey();
      const ov = state.siteOverrides[host];
      const siteForced = !!(ov && ov.imageInvert !== undefined);
      const globalOn = state.imageInvert !== false;
      const effNow = globalOn && (!siteForced || ov.imageInvert !== false);
      if (effNow === desiredOn) return; // 合成态已到位（幂等路径）
      if (desiredOn) {
        if (!globalOn) { state.imageInvert = true; savePrefs(); } // AND 主门: 全局关着必须先开
        if (siteForced && ov.imageInvert === false) {
          delete ov.imageInvert; // 站点否决 → 清回继承
          if (!Object.keys(ov).length) delete state.siteOverrides[host];
          savePrefs();
        }
      } else if (siteForced && ov.imageInvert !== false) {
        ov.imageInvert = false; // 已有站点覆盖 → 本站强制关（外科式，不动全局）
        savePrefs();
      } else if (!siteForced && globalOn) {
        state.imageInvert = false; // 常规态: 全局总开关（既有契约不变）
        savePrefs();
      }
      // （本站强制关且合成态已关 → 无事可做）
      updateImageFilterCss();
      try { window.__svi_image_engine && window.__svi_image_engine.clearCacheAndRescan(); } catch (e) { /* ignore */ }
      this.syncVisuals();
      if (this.capCards) this.refreshCapCards();
      showToast(desiredOn ? t('ui.toastImgOn', '本页图片反色已开启') : t('ui.toastImgOff', '本页图片反色已关闭'));
    }

    toggleSiteBgReplace() {
      // v0.6.15: 覆盖键与 getSiteProfile / cycleTriState 同源 (profileKey) —— 裸用
      //   location.hostname 在 file: 页面上得 '' , 而读取侧永远走 profileKey() 的 'file:',
      //   覆盖会写进一个永远读不到的 '' 键 (本站背景开关在 file: 页面失效)。
      const host = profileKey();
      const profile = getSiteProfile();
      const ov = state.siteOverrides[host] || (state.siteOverrides[host] = {});
      ov.bgReplace = !profile.bgReplace;
      savePrefs();
      applyPageDarkForSite(ov.bgReplace);
      this.syncVisuals();
      showToast(ov.bgReplace ? t('ui.toastBgOn', '本站背景替换已开启') : t('ui.toastBgOff', '本站背景替换已关闭'));
    }

    // ==========================================
    // 高级设置模态窗口 (全部区块经 ui 组件库构建; v3.3 信息架构重排)
    // 顺序: 外观与画面 → 图片反色 → 视频 → 站点与规则 → 颜色保护 → 当前页媒体 → 数据与备份 → 操作技巧
    // ==========================================
    buildSettingsModal() {
      this.modalMask = document.createElement('div');
      this.modalMask.className = 'svi-modal-mask';

      const win = document.createElement('div');
      win.className = 'svi-modal-window';
      this.modalWindow = win;

      // 模态弹窗 Header
      const header = document.createElement('div');
      header.className = 'svi-modal-header';
      // v6.4 R2d: 静态骨架里不再有 emoji (骨架仍是常量字符串, 无插值); 图标建好后用 DOM 挂上 ——
      //   图标必须只有一处实现 (SviControls.icon), 不能在模板串里手写 <svg>。
      const _mt = document.createElement('div');
      _mt.className = 'svi-modal-title';
      _mt.appendChild(document.createElement('span'));
      const _mc = document.createElement('button');
      _mc.className = 'svi-modal-close';
      _mc.setAttribute('data-svi-close', '');
      header.appendChild(_mt);
      header.appendChild(_mc);
      try {
        const tSpan = header.querySelector('.svi-modal-title span');
        if (tSpan) tSpan.textContent = t('app.name', '智能反色');
        const tIcon = SviControls.icon('bolt', '', 'svi-title-icon');
        if (tSpan && tIcon) tSpan.insertBefore(tIcon, tSpan.firstChild);
        const cBtn = header.querySelector('.svi-modal-close') as HTMLElement | null;
        if (cBtn) cBtn.title = t('ui.close', '关闭');
        const cIcon = SviControls.icon('close', '', 'svi-close-icon');
        if (cBtn && cIcon) cBtn.appendChild(cIcon);
      } catch (e) { /* ignore */ }
      // v4.6 版本自检 (R-H4): 面板显著显示运行中脚本的版本号, 供用户与发布页比对排查旧版问题。
      // 不做远程版本检查 (禁止自动网络遥测), 仅本地展示。
      try {
        const titleEl = header.querySelector('.svi-modal-title');
        const verEl = document.createElement('span');
        verEl.className = 'svi-modal-ver';
        verEl.textContent = 'v' + SCRIPT_VERSION;
        verEl.title = t('ui.verTitle', '当前运行脚本版本 (与 GreasyFork/GitHub 发布页比对可判断是否旧版)');
        titleEl.appendChild(verEl);
      } catch (e) { /* ignore */ }
      header.querySelector('.svi-modal-close').addEventListener('click', () => {
        this.closeSettingsModal();
      });

      // v3.3: 布局形态切换 (居中窗口 / 靠左停靠 / 靠右停靠), 选择持久化
      this.layoutBtns = {};
      const layoutSwitch = document.createElement('div');
      layoutSwitch.className = 'svi-layout-switch';
      for (const [key, label] of [['center', t('ui.dockCenter', '居中')], ['left', t('ui.dockLeft', '靠左')], ['right', t('ui.dockRight', '靠右')]]) {
        const b = document.createElement('button');
        b.className = 'svi-layout-btn';
        b.textContent = label;
        b.addEventListener('click', () => {
          state.settingsLayout = key;
          savePrefs();
          this.applySettingsLayout();
        });
        this.layoutBtns[key] = b;
        layoutSwitch.appendChild(b);
      }
      header.insertBefore(layoutSwitch, header.querySelector('.svi-modal-close'));

      const body = document.createElement('div');
      body.className = 'svi-modal-body';

      // v4.0 IA: 电源横幅 (热生效) + 本站/全局双页签 —— 取代 v3.3 八区块单列长滚动
      body.appendChild(this.buildPowerBanner());

      const tabsBar = document.createElement('div');
      tabsBar.className = 'svi4-tabs';
      const sitePanel = document.createElement('div');
      sitePanel.className = 'svi4-panel';
      const globalPanel = document.createElement('div');
      globalPanel.className = 'svi4-panel';
      const mkTab = (key, label) => {
        const b = document.createElement('button');
        b.className = 'svi4-tab';
        b.textContent = label;
        b.addEventListener('click', () => this.switchTab(key));
        this.tabBtns[key] = b;
        tabsBar.appendChild(b);
      };
      mkTab('site', t('tab.site', '本站'));
      mkTab('global', t('tab.global', '全局'));

      // 本站页签: 能力卡片(三态热生效) + 本站特效 + 元素级规则 + 学习规则 + 当前页媒体
      sitePanel.appendChild(this.buildSiteSection());
      sitePanel.appendChild(this.buildMediaSection());

      // 全局页签: 外观 / 图片 / 区域反色 / 视频 / 元素动作 / 可读性 / 动态主题 / 站点名单 / 定时 / 颜色保护 / 数据与备份 / 技巧
      // 0.7.1 内嵌面板也同步支持「基础 / 全部」分层切换与实时搜索（默认全部可见，兼容旧操作习惯与探针）
      const panelToolbar = document.createElement('div');
      panelToolbar.className = 'svi4-toolbar';
      const tierGroup = document.createElement('div');
      tierGroup.className = 'svi4-tier-group';
      const tierBasic = document.createElement('button');
      tierBasic.type = 'button';
      tierBasic.className = 'svi4-tier-btn';
      tierBasic.textContent = t('tier.basicShort', '基础');
      const tierAll = document.createElement('button');
      tierAll.type = 'button';
      tierAll.className = 'svi4-tier-btn active';
      tierAll.textContent = t('tier.allShort', '全部');
      tierGroup.append(tierBasic, tierAll);

      const panelSearch = document.createElement('input');
      panelSearch.type = 'search';
      panelSearch.className = 'svi4-search';
      panelSearch.placeholder = t('search.panelPlaceholder', '搜索设置区块或关键词');
      panelSearch.setAttribute('aria-label', t('search.ariaLabel', '搜索设置'));
      const langSel = document.createElement('select');
      langSel.className = 'svi4-lang-select';
      langSel.setAttribute('aria-label', t('lang.label', '界面语言'));
      for (const [lv, ll] of [['auto', t('lang.auto', '跟随浏览器')], ['zh-CN', t('lang.zh', '简体中文')], ['en', t('lang.en', 'English')]]) {
        const opt = document.createElement('option');
        opt.value = lv;
        opt.textContent = ll;
        langSel.appendChild(opt);
      }
      langSel.value = getStoredLocalePref();
      langSel.addEventListener('change', () => {
        setLocale(langSel.value);
        try {
          const oldMask = this.modalMask;
          if (oldMask && oldMask.parentNode) oldMask.parentNode.removeChild(oldMask);
          this.modalMask = null;
          this.openSettingsModal();
        } catch (e) { /* ignore */ }
      });
      panelToolbar.append(tierGroup, panelSearch, langSel);
      globalPanel.appendChild(panelToolbar);

      const globalSections = [
        [this.buildAppearanceSection(), 'basic'],
        [this.buildImageSection(), 'basic'],
        [this.buildRegionSection(), 'advanced'], // v6.6: 区域反色 (自动部分反色内核 v6-1/2/3)
        [this.buildVideoSection(), 'basic'],
        [this.buildActionsSection(), 'advanced'], // v5.0: 元素动作
        [this.buildReadabilitySection(), 'advanced'],
        [this.buildDynamicThemeSection(), 'basic'],
        [this.buildSiteListsSection(), 'basic'],
        [this.buildSchedulerSection(), 'advanced'],
        [this.buildShieldSection(), 'advanced'],
        [this.buildDataSection(), 'advanced'],
        [this.buildTipsBlock(), 'basic'],
      ];
      for (const [secEl, tier] of globalSections) {
        if (secEl && secEl.dataset) secEl.dataset.sviPanelTier = tier;
        globalPanel.appendChild(secEl);
      }

      let panelTier = 'all';
      const applyPanelFilter = () => {
        const q = String(panelSearch.value || '').trim().toLowerCase();
        tierBasic.classList.toggle('active', panelTier === 'basic');
        tierAll.classList.toggle('active', panelTier === 'all');
        for (const [secEl, tier] of globalSections) {
          if (!secEl) continue;
          const tierOk = !!q || panelTier === 'all' || tier === 'basic';
          const textOk = !q || String(secEl.textContent || '').toLowerCase().indexOf(q) !== -1;
          secEl.style.display = (tierOk && textOk) ? '' : 'none';
        }
      };
      tierBasic.addEventListener('click', () => { panelTier = 'basic'; applyPanelFilter(); });
      tierAll.addEventListener('click', () => { panelTier = 'all'; applyPanelFilter(); });
      panelSearch.addEventListener('input', applyPanelFilter);

      body.append(tabsBar, sitePanel, globalPanel);
      this.sitePanelEl = sitePanel;
      this.globalPanelEl = globalPanel;
      this.switchTab(this.activeTab);

      // 模态弹窗 Footer
      const footer = document.createElement('div');
      footer.className = 'svi-modal-footer';

      this.modalPerf = document.createElement('div');
      this.modalPerf.className = 'svi-modal-perf';
      this.modalPerf.appendChild(SviControls.icon('bolt', '', 'svi-btn-icon'));
      this.modalPerf.appendChild(SviControls.h('span', { text: t('ui.perfSample', '探测单次耗时: ~0.003ms') }));

      const actions = document.createElement('div');
      actions.className = 'svi-footer-actions';

      const resetBtn = document.createElement('button');
      resetBtn.className = 'svi-btn-reset';
      resetBtn.textContent = t('ui.resetDefaults', '恢复默认值');
      resetBtn.addEventListener('click', () => {
        if (confirm(t('ui.confirmReset', '确认将所有参数恢复为出厂默认值吗？'))) {
          this.stateMachine.resetDefaults();
        }
      });

      const doneBtn = document.createElement('button');
      doneBtn.className = 'svi-btn-done';
      doneBtn.textContent = t('ui.doneClose', '完成并关闭');
      doneBtn.addEventListener('click', () => {
        this.closeSettingsModal();
      });

      actions.append(resetBtn, doneBtn);
      footer.append(this.modalPerf, actions);

      win.append(header, body, footer);
      this.modalMask.appendChild(win);
      document.body.appendChild(this.modalMask);

      // 点击遮罩外部关闭 (仅居中形态; 停靠形态遮罩透明, 由下方 document 监听处理)
      this.modalMask.addEventListener('click', (e) => {
        if (e.target === this.modalMask) {
          this.closeSettingsModal();
        }
      });

      // v3.3 停靠形态: 点击面板外部即关闭 (遮罩不拦截页面交互)
      document.addEventListener('click', (e) => {
        if (!this.modalMask.classList.contains('show')) return;
        if (!this.modalMask.classList.contains('docked')) return;
        if (this.modalWindow.contains(e.target)) return;
        if (this.root && this.root.contains(e.target)) return;
        this.closeSettingsModal();
      }, true);

      // Esc 关闭 (v5.0: 先取消区域遮罩武装态, 再关弹窗)
      // Step B (09-28-ui-overhaul R15): 旧代码 `this.cancelRegionMask()` 是**死调用** ——
      //   该方法只存在于 ImageInvertEngine（:8703 一带）, 本类从来没有; 每次 Esc 都在这里
      //   抛 TypeError, 后面的关模态永远走不到（实测: Esc 关不掉模态的根因, research/03）。
      //   修法 = 显式委托既有别名 `window.__svi_image_engine`（与 :13852 一带的惯例一致）,
      //   且**每一级独立 try/catch** —— 一处异常不得废掉整条关闭路径。
      document.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape') return;
        // v5.5 逃生: 只在"确实有东西被遮住"时接管 Esc —— 否则会抢掉关闭弹窗/取消区域遮罩
        try {
          if (pendingMask.count > 0) { pendingMask.escape(); return; }
        } catch (err) { /* 逃生失败也要继续走后面的关闭路径 */ }
        try {
          if (window.__svi_image_engine && typeof window.__svi_image_engine.cancelRegionMask === 'function'
              && window.__svi_image_engine.cancelRegionMask()) return;
        } catch (err) { /* ignore —— 继续后面的关闭路径 */ }
        try {
          if (this.modalMask.classList.contains('show')) {
            this.closeSettingsModal();
            return;
          }
        } catch (err) { /* ignore */ }
        // Step B (R1): 胶囊面板纳入 Esc 关闭（最末级 —— 模态在场时优先关模态）
        try {
          if (this.panel.classList.contains('show')) this.togglePanel(false);
        } catch (err) { /* ignore */ }
      });

      // 存储同步方法 (区块行 sync 聚合 → 一次全量刷新)
      this.modalControls = {
        syncAll: () => {
          for (const s of this.rowSyncs) {
            try { s(); } catch (e) { /* ignore */ }
          }
        },
      };

      // v3.3: 停靠宽度拖拽把手 (320 ~ 600px, 松手记忆)
      this.dragHandle = document.createElement('div');
      this.dragHandle.className = 'svi-drag-handle';
      win.appendChild(this.dragHandle);
      this.dragHandle.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        const layout = state.settingsLayout === 'left' ? 'left' : 'right';
        const startX = e.clientX;
        const startW = this.modalWindow.getBoundingClientRect().width;
        const onMove = (ev) => {
          const delta = layout === 'left' ? (ev.clientX - startX) : (startX - ev.clientX);
          const w = Math.max(320, Math.min(600, Math.round(startW + delta)));
          state.settingsWidth = w;
          this.modalWindow.style.setProperty('--svi-settings-w', w + 'px');
        };
        const onUp = () => {
          document.removeEventListener('pointermove', onMove);
          document.removeEventListener('pointerup', onUp);
          savePrefs();
          showToast(t('ui.toastWidthSaved', '面板宽度已记忆'));
        };
        document.addEventListener('pointermove', onMove);
        document.addEventListener('pointerup', onUp);
      });

      this.applySettingsLayout();
    }

    // v3.3: 应用设置页布局形态 (居中 / 靠左停靠 / 靠右停靠)
    applySettingsLayout() {
      if (!this.modalMask || !this.modalWindow) return;
      const layout = ['left', 'right'].indexOf(state.settingsLayout) !== -1 ? state.settingsLayout : 'center';
      this.modalWindow.classList.toggle('layout-left', layout === 'left');
      this.modalWindow.classList.toggle('layout-right', layout === 'right');
      this.modalMask.classList.toggle('docked', layout !== 'center');
      this.modalWindow.style.setProperty('--svi-settings-w', (state.settingsWidth || 420) + 'px');
      if (this.dragHandle) {
        this.dragHandle.className = 'svi-drag-handle ' + (layout === 'left' ? 'right-edge' : 'left-edge');
        this.dragHandle.style.display = layout === 'center' ? 'none' : '';
      }
      for (const key of Object.keys(this.layoutBtns || {})) {
        this.layoutBtns[key].classList.toggle('active', key === layout);
      }
    }

    // ==========================================
    // v3.3 模态区块: 外观与画面 (预设 + 悬停还原 + 画面滤镜 + 过渡)
    // ==========================================
    buildAppearanceSection() {
      const sec = SviControls.section(t('ui.secAppearanceTitle', '画面外观'), t('ui.secAppearanceDesc', '整体反色风格与观感微调'), 'svi-sec-appearance', 'palette');

      const presetChipRow = SviControls.chipRow(
        Object.values(PRESETS).map((p) => ({
          id: p.id,
          label: p.name,
          // v6.4 R2c 判定: 这两个色值是**数据**不是主题 —— 它们是"反色预设会把页面压成什么底色"的示意,
          //   与 IMG_COLOR_PRESETS 同类（描述被处理的画面, 不描述面板自身观感）。刻意不换成 token:
          //   换成 token 会让色卡与实际效果不符（amoled 就是纯黑）。见 test.js 的 R2c 白名单。
          color: p.id === 'amoled' ? '#000000' : '#1e293b',
          dark: true,
        })),
        (id) => state.presetId === id,
        (id) => this.stateMachine.onUserSelectPreset(id)
      );
      sec.add(presetChipRow);
      this.rowSyncs.push(() => presetChipRow.sync());

      // v0.6.15 (design.md D4): 这一行与 v5.0 的「悬停复原 (peek)」行是**同一个偏好键**（单一真源
      //   是既有 hoverRestore，刻意不新增开关）—— 两行互指，避免同键双行被误判成手误。
      const hoverRow = SviControls.toggleRow('悬停显示原图', '默认关闭。开启后悬停已反色图片时临时显示原图，移出后恢复反色视图（与动作区的「悬停复原 (peek)」是同一个开关）',
        () => state.hoverRestore === true,
        (v) => {
          state.hoverRestore = v === true;
          savePrefs();
          updateImageFilterCss();
        });
      sec.add(hoverRow);
      this.rowSyncs.push(() => hoverRow.sync());

      // 画面滤镜微调 (原折叠抽屉并入, 反色预设选「自定义」时逐项生效)
      const bRow = SviControls.sliderRow('画面亮度', '反色后的暗化微调', () => state.brightness, (n) => {
        state.brightness = n;
        this.stateMachine.onCustomParamChange();
      }, 0.50, 1.50, 0.01, '');
      const cRow = SviControls.sliderRow('画面对比度', '文字线条锐利度', () => state.contrast, (n) => {
        state.contrast = n;
        this.stateMachine.onCustomParamChange();
      }, 0.50, 1.50, 0.01, '');
      const sRow = SviControls.sliderRow('色彩饱和度', '消除或保留颜色', () => state.saturate, (n) => {
        state.saturate = n;
        this.stateMachine.onCustomParamChange();
      }, 0.00, 2.00, 0.01, '');
      const hRow = SviControls.sliderRow('色相旋转', '校正颜色谱系', () => state.hueRotate, (n) => {
        state.hueRotate = n;
        this.stateMachine.onCustomParamChange();
      }, 0, 360, 1, '°');
      const transRow = SviControls.sliderRow('过渡动画时长', '设为 0 毫秒即直接切换无渐变', () => state.transitionMs, (n) => {
        state.transitionMs = n;
        this.stateMachine.onUpdateTransition(n);
      }, 0, 1000, 10, '毫秒');
      [bRow, cRow, sRow, hRow, transRow].forEach((r) => {
        sec.add(r);
        this.rowSyncs.push(() => r.sync());
      });
      return sec.el;
    }

    // ==========================================
    // v3.3 模态区块: 图片反色 (策略 + 浅色检测 + 色图 + 特效参数)
    // ==========================================
    buildImageSection() {
      const sec = SviControls.section(t('ui.secImageTitle', '图片反色'), t('ui.secImageDesc', '决定哪些图片反色以及反色方式'), 'svi-sec-image', 'image');

      // 智能图片策略 (v3.3 选项净化: 短名 + 动态说明)
      const policyRow = SviControls.selectRow('智能图片策略', '手动 Alt+点击 与学习规则始终优先',
        [
          { v: 'balanced', label: '平衡', describe: '默认。正文与大图反色，封面网格与页面骨架跳过。' },
          { v: 'conservative', label: '保守', describe: '仅正文上下文与不小于 200 像素的大图参与。' },
          { v: 'aggressive', label: '激进', describe: '仅按尺寸判断，最接近早期版本的行为。' },
        ],
        () => state.imagePolicy || 'balanced',
        (v) => {
          state.imagePolicy = v;
          savePrefs();
          window.__svi_image_engine?.clearCacheAndRescan();
        });
      sec.add(policyRow);
      this.rowSyncs.push(() => policyRow.sync());

      const generalLightRow = SviControls.toggleRow('全浅色通用自适应检测', '任何高明度浅底图表均自动识别反色',
        () => state.imgGeneralLight !== false,
        (v) => {
          state.imgGeneralLight = v;
          savePrefs();
          window.__svi_image_engine?.clearCacheAndRescan();
        });
      sec.add(generalLightRow);
      this.rowSyncs.push(() => generalLightRow.sync());

      // v4.6: 暗色遮罩上下文感知 (任务 v4.6-4)。变更即全量重扫 (对齐元素规则编辑契约:
      // savePrefs → clearCacheAndRescan + 背景图 sweep), 关闭即完全回到旧行为 (回滚点 R2)
      const maskAwareRow = SviControls.toggleRow('暗色遮罩感知', '祖先有暗色蒙层且合成后已足够暗时不再反色图片，避免破坏原有合成观感；关闭立即回到旧行为并重扫',
        () => state.maskAware !== false,
        (v) => {
          state.maskAware = v;
          savePrefs();
          window.__svi_image_engine?.clearCacheAndRescan();
          try {
            const bgEng = window.__svi && window.__svi.engines ? window.__svi.engines.bgImage : null;
            if (bgEng && typeof bgEng.sweep === 'function') bgEng.sweep();
          } catch (e) { /* ignore */ }
        });
      sec.add(maskAwareRow);
      this.rowSyncs.push(() => maskAwareRow.sync());

      // 反色强度 (保守 → 标准推荐 → 增强 → 激进，默认出厂调教好)
      const invertStrengthRow = SviControls.selectRow('反色强度', '从保守护原画到激进深抠四档联动；默认标准档已做文字闭运算保真与亮实物软压暗',
        [
          { v: 'conservative', label: '保守（护原画）', describe: '稳反纯白/浅灰 UI 栏与文档底，海报与实物保原色并施加 22% 高光软压暗防刺眼。' },
          { v: 'standard', label: '标准（推荐）', describe: '默认出厂调教。UI 与低饱和黑字纸底整块无白边反色，彩色场景与实物保原色并柔和压暗。' },
          { v: 'enhanced', label: '增强（深抠背景）', describe: '放宽饱和度与小区域门槛，下探浅色海面与细碎边角，仅保留明确高饱和主体与人像。' },
          { v: 'aggressive', label: '激进（全浅压黑）', describe: '最大限度吞并亮色背景与细碎缝隙，极亮插画或复杂边缘可能出现轻微色偏。' },
        ],
        () => state.invertStrength || 'standard',
        (v) => {
          state.invertStrength = v;
          savePrefs();
          window.__svi_image_engine?.clearCacheAndRescan();
          try {
            const bgEng = window.__svi && window.__svi.engines ? window.__svi.engines.bgImage : null;
            if (bgEng && typeof bgEng.sweep === 'function') bgEng.sweep();
          } catch (e) { /* ignore */ }
        });
      sec.add(invertStrengthRow);
      this.rowSyncs.push(() => invertStrengthRow.sync());

      // 保人像反背景 (可选，支持现实照片与二次元立绘)
      const portraitProtectRow = SviControls.toggleRow('保人像反背景', '开启后识别现实照片与二次元立绘肤色及主体内部区域，仅反色外部浅色背景而不损坏人像；关闭后恢复常规反色',
        () => state.portraitProtect !== false,
        (v) => {
          state.portraitProtect = v;
          savePrefs();
          window.__svi_image_engine?.clearCacheAndRescan();
          try {
            const bgEng = window.__svi && window.__svi.engines ? window.__svi.engines.bgImage : null;
            if (bgEng && typeof bgEng.sweep === 'function') bgEng.sweep();
          } catch (e) { /* ignore */ }
        });
      sec.add(portraitProtectRow);
      this.rowSyncs.push(() => portraitProtectRow.sync());

      sec.add(SviControls.infoLine('预设浅色色卡，点击启用或禁用对应浅色系：'));
      const colorChipRow = SviControls.chipRow(
        IMG_COLOR_PRESETS.map((cp) => ({ id: cp.id, label: cp.name, color: cp.color })),
        (id) => !!(state.imgPresets && state.imgPresets[id]),
        (id) => {
          if (!state.imgPresets) state.imgPresets = {};
          state.imgPresets[id] = !state.imgPresets[id];
          savePrefs();
          window.__svi_image_engine?.clearCacheAndRescan();
        }
      );
      sec.add(colorChipRow);
      this.rowSyncs.push(() => colorChipRow.sync());

      const customPicker = SviControls.pickerRow('目标色图拾色器', '点击色块唤出调色盘',
        () => state.imgCustomColor || '#ffffff',
        (hex) => {
          state.imgCustomColor = hex;
          savePrefs();
          window.__svi_image_engine?.clearCacheAndRescan();
        });
      sec.add(customPicker);
      this.rowSyncs.push(() => customPicker.sync());

      // 浅色检测阈值精调 (原折叠抽屉并入)
      const imgTolRow = SviControls.sliderRow('目标色容差', '色图匹配置信范围', () => state.imgTolerance, (n) => {
        state.imgTolerance = n;
        savePrefs();
        window.__svi_image_engine?.clearCacheAndRescan();
      }, 10, 80, 1, '');
      const imgLumRow = SviControls.sliderRow('浅色明度线', '判定浅色背景的明度底线', () => state.imgLumCutoff, (n) => {
        state.imgLumCutoff = n;
        savePrefs();
        window.__svi_image_engine?.clearCacheAndRescan();
      }, 150, 240, 1, '');
      const imgAreaRow = SviControls.sliderRow('浅色面积占比', '触发反色的浅底面积比例', () => state.imgAreaThreshold, (n) => {
        state.imgAreaThreshold = n;
        savePrefs();
        window.__svi_image_engine?.clearCacheAndRescan();
      }, 25, 90, 1, '%');
      const minSizeRow = SviControls.sliderRow('正文图最小尺寸', '小于此长宽的图标不反色', () => state.minImgSize, (n) => {
        state.minImgSize = n;
        savePrefs();
        window.__svi_image_engine?.clearCacheAndRescan();
      }, 32, 300, 4, '像素');
      [imgTolRow, imgLumRow, imgAreaRow, minSizeRow].forEach((r) => {
        sec.add(r);
        this.rowSyncs.push(() => r.sync());
      });

      // 图片特效模式与参数 (v3.3 选项净化: 短名 + 动态说明)
      const imgFxModeRow = SviControls.selectRow('图片特效模式', '部分反色与特效的呈现方式',
        IMG_FX_MODES,
        () => state.imgFxMode,
        (v) => {
          state.imgFxMode = v;
          savePrefs();
          window.__svi_image_engine?.clearCacheAndRescan();
        });
      sec.add(imgFxModeRow);
      this.rowSyncs.push(() => imgFxModeRow.sync());

      const lumRow = SviControls.sliderRow('亮度反色 · 明度线', '仅反色高于该明度的像素', () => state.imgFxParams.lumCutoff, (n) => {
        state.imgFxParams.lumCutoff = n;
        savePrefs();
        window.__svi_image_engine?.clearCacheAndRescan();
      }, 100, 255, 1, '');
      sec.add(lumRow);
      this.rowSyncs.push(() => lumRow.sync());

      const satRow = SviControls.sliderRow('亮度反色 · 饱和上限', '低于该饱和度的像素才参与', () => state.imgFxParams.satCutoff, (n) => {
        state.imgFxParams.satCutoff = n;
        savePrefs();
        window.__svi_image_engine?.clearCacheAndRescan();
      }, 0, 1, 0.01, '');
      sec.add(satRow);
      this.rowSyncs.push(() => satRow.sync());

      const keyPicker = SviControls.pickerRow('键色反色 · 目标色', '仅反色接近该颜色的像素',
        () => state.imgFxParams.keyColor || '#ffffff',
        (hex) => {
          state.imgFxParams.keyColor = hex;
          savePrefs();
          window.__svi_image_engine?.clearCacheAndRescan();
        });
      sec.add(keyPicker);
      this.rowSyncs.push(() => keyPicker.sync());

      const tolRow = SviControls.sliderRow('键色反色 · 容差', '与键色的颜色距离容差', () => state.imgFxParams.keyTol, (n) => {
        state.imgFxParams.keyTol = n;
        savePrefs();
        window.__svi_image_engine?.clearCacheAndRescan();
      }, 10, 160, 1, '');
      sec.add(tolRow);
      this.rowSyncs.push(() => tolRow.sync());

      sec.add(SviControls.infoLine('特效以替换图方式呈现：悬停查看原图，Alt+点击临时还原，Alt+Shift+拖拽框选区域。'));

      // ===== v5.4 动图全帧谱 (GIF / 动画 WebP / APNG / AVIF) =====
      const animSupported = (typeof ImageDecoder === 'function');
      if (!animSupported) {
        sec.add(SviControls.infoLine('本浏览环境不支持 ImageDecoder，动图将按静态图判定（取当前显示的那一帧）。'));
      }
      const animRow = SviControls.toggleRow('动图全帧谱分析',
        '对 GIF / 动画 WebP / APNG 解出全部（抽样）帧算亮度谱，再判断整段动画该不该反色。'
        + '此前动图只按一帧判死，换景后会一直错。'
        + (animSupported ? '' : '（当前环境不支持，此项无效）'),
        () => state.animatedDetect !== false,
        (on) => { state.animatedDetect = !!on; savePrefs(); showToast(on ? t('ui.toastAnimOn', '动图谱分析已开启') : t('ui.toastAnimOff', '动图谱分析已关闭')); });
      sec.add(animRow);
      this.rowSyncs.push(() => animRow.sync());

      const mixedRow = SviControls.selectRow('混合型动图',
        '整段动画里深浅场景都有的情况。注意：CSS 滤镜无法按时序切换，所以默认保持原样；「按多数帧」只是一种近似，不是逐帧反色',
        [
          { v: 'keep', label: '保持原样', describe: '推荐：不做半吊子的近似。' },
          { v: 'majority', label: '按多数帧近似', describe: '白帧占多数才反色 —— 整段会一起反，不会跟着动图切。' },
        ],
        () => state.animMixedPolicy,
        (v) => { state.animMixedPolicy = v; savePrefs(); });
      sec.add(mixedRow);
      this.rowSyncs.push(() => mixedRow.sync());

      const animRatioRow = SviControls.sliderRow('全浅判定门', '白帧占比达到此值才算"整段都是浅色动画"',
        () => state.animAllLightRatio, (v) => { state.animAllLightRatio = v; savePrefs(); },
        0.6, 1, 0.05, '');
      sec.add(animRatioRow);
      this.rowSyncs.push(() => animRatioRow.sync());

      const animCapRow = SviControls.sliderRow('谱分析帧上限', '最多解多少帧（超出按等间隔抽帧，不是只解开头几帧）',
        () => state.frameSampleCap, (v) => { state.frameSampleCap = Math.round(v); savePrefs(); },
        4, 200, 4, '帧');
      sec.add(animCapRow);
      this.rowSyncs.push(() => animCapRow.sync());

      return sec.el;
    }

    // ==========================================
    // v6.6 模态区块: 区域反色 (自动部分反色 —— 内核 v6-1 / 渲染层 v6-2 / 纠正与自校准 v6-3)
    //
    // 为什么在这里补: v6 的三片把内核、渲染层与数据回路都做完了, 但**整套开关从未落到面板上**
    //   (静态核查实证: 12 个 `region*` 键在整个面板构建区间里零引用) —— 用户此前根本打不开
    //   这个功能, 只能靠控制台改偏好。本区块补齐 v6-3 PRD 明确要求的面板项:
    //   模式开关 / 自校准开关 / 清空纠正数据入口 / 只读诊断 / 一键回滚。
    //
    // 与设计的一致: v6-1/2/3 的开关语义、键名、默认值**一律不动**, 本区块只做呈现与入口;
    //   「区域纠正」不是绘制工具 (v6-3 D1 已裁决), 故入口是按钮而非任何手势。
    // ==========================================
    buildRegionSection() {
      const sec = SviControls.section(t('ui.secRegionTitle', '区域反色'), t('ui.secRegionDesc', '按连通区域自动判定哪块该反色；默认全关，关闭时与 v5.0.0 行为完全一致'), 'svi-sec-region');

      sec.add(SviControls.infoLine('一张图里既有该反色的浅底、又有不该动的彩色内容时，整图反色两边都错。本区块是「按区域自动判定」的全部开关。'));

      // —— 内核 (v6-1): 开与不开是两条管线 ——
      const segmentRow = SviControls.toggleRow('区域分割（内核）', '按连通区域自动判定，而不是整图一刀切；关闭时零分割调用、零属性写入',
        () => state.regionSegment === true,
        (v) => {
          state.regionSegment = v;
          savePrefs();
          if (window.__svi_image_engine) window.__svi_image_engine.clearCacheAndRescan();
        });
      sec.add(segmentRow);
      this.rowSyncs.push(() => segmentRow.sync());

      const gridRow = SviControls.sliderRow('分割网格', '降采样网格 N×N：越大越细，耗时越高', () => state.regionGridN,
        (n) => {
          state.regionGridN = Math.round(n);
          savePrefs();
          if (window.__svi_image_engine) window.__svi_image_engine.clearCacheAndRescan();
        }, 8, 32, 1, '格');
      sec.add(gridRow);
      this.rowSyncs.push(() => gridRow.sync());

      // 面积门以「百分比」呈现, 但**存储语义不变**(仍是占全图比例的小数, 键名与量纲不动)
      const minAreaRow = SviControls.sliderRow('最小连通域面积', '小于该占比的碎块不单独处理（保守大块策略）',
        () => Math.round(Number(state.regionMinAreaRatio) * 1000) / 10,
        (pct) => {
          state.regionMinAreaRatio = Math.round(Number(pct) * 10) / 1000;
          savePrefs();
          if (window.__svi_image_engine) window.__svi_image_engine.clearCacheAndRescan();
        }, 0.5, 20, 0.5, '%');
      sec.add(minAreaRow);
      this.rowSyncs.push(() => minAreaRow.sync());

      const kRowsRow = SviControls.sliderRow('矢量矩形上限', '矢量快路径的矩形数上限；0 表示只保留退化的零矩形表达',
        () => state.regionKRects,
        (n) => {
          state.regionKRects = Math.round(n);
          savePrefs();
          if (window.__svi_image_engine) window.__svi_image_engine.clearCacheAndRescan();
        }, 0, 8, 1, '个');
      sec.add(kRowsRow);
      this.rowSyncs.push(() => kRowsRow.sync());

      // —— 渲染层 (v6-2): 只在内核开着时才有意义 ——
      const renderRow = SviControls.toggleRow('部分反色渲染层', '用覆盖层呈现「部分反色」；关闭时零覆盖层、零新增节点',
        () => state.regionRender === true,
        (v) => {
          state.regionRender = v;
          savePrefs();
          if (state.regionRender !== true) {
            try { RegionRenderEngine.unmountAll('switch-off'); } catch (e) { /* ignore */ }
          }
          if (window.__svi_image_engine) window.__svi_image_engine.clearCacheAndRescan();
        });
      sec.add(renderRow);
      this.rowSyncs.push(() => renderRow.sync());

      const staticOnlyRow = SviControls.toggleRow('仅静态图', '视频 / GIF 不挂覆盖层，规避场景渐变时的掩码滞后',
        () => state.regionStaticOnly === true,
        (v) => {
          state.regionStaticOnly = v;
          savePrefs();
          if (window.__svi_image_engine) window.__svi_image_engine.clearCacheAndRescan();
        });
      sec.add(staticOnlyRow);
      this.rowSyncs.push(() => staticOnlyRow.sync());

      const heartbeatRow = SviControls.sliderRow('掩码心跳', '视频 / GIF 的掩码重算间隔', () => state.regionHeartbeatMs,
        (n) => { state.regionHeartbeatMs = Math.round(n); savePrefs(); }, 200, 5000, 100, 'ms');
      sec.add(heartbeatRow);
      this.rowSyncs.push(() => heartbeatRow.sync());

      const overlayMaxRow = SviControls.sliderRow('覆盖层上限', '同时存在的覆盖层数量上限', () => state.regionOverlayMax,
        (n) => { state.regionOverlayMax = Math.round(n); savePrefs(); }, 1, 50, 1, '个');
      sec.add(overlayMaxRow);
      this.rowSyncs.push(() => overlayMaxRow.sync());

      // —— 纠正与自校准 (v6-3): 数据回路, 不是绘制入口 ——
      const correctRow = SviControls.toggleRow('区域纠正模式', '在已挂上区域层的图上点一下，翻转那一块的判定（Esc 退出）',
        () => state.regionCorrect === true,
        (v) => {
          state.regionCorrect = v;
          savePrefs();
          if (state.regionCorrect !== true) {
            try { RegionCorrection.exit(); } catch (e) { /* ignore */ }
          }
        });
      sec.add(correctRow);
      this.rowSyncs.push(() => correctRow.sync());

      const enterRow = SviControls.navButton('进入区域纠正模式', '自动挑选当前页最大的一张「已挂上区域层」的图进入纠正', () => {
        const r = this.regionCorrectionEntry();
        if (r.ok) showToast(t('ui.toastRegionCorrectOn', '已进入区域纠正模式：点一下切换该区域判定，Esc 退出'));
        else if (r.reason === 'switch-off') showToast(t('ui.toastRegionCorrectSwitchOff', '先打开「区域纠正模式」开关'));
        else if (r.reason === 'no-layer') showToast(t('ui.toastRegionCorrectNoLayer', '当前页还没有挂上区域层的图（先开内核与渲染层）'));
        else showToast(t('ui.toastRegionCorrectFail', '进入区域纠正模式失败，请重试'));
      });
      sec.add(enterRow);

      const calibrateRow = SviControls.toggleRow('用纠正数据自校准', '累积到足够的纠正样本后，只自动微调「最小连通域面积」这一个参数',
        () => state.regionCalibrate === true,
        (v) => { state.regionCalibrate = v; savePrefs(); });
      sec.add(calibrateRow);
      this.rowSyncs.push(() => calibrateRow.sync());

      const samplesRow = SviControls.sliderRow('累积门（样本数）', '纠正样本达到该数量才评估一次校准', () => state.regionCalibrateMinSamples,
        (n) => { state.regionCalibrateMinSamples = Math.round(n); savePrefs(); }, 1, 50, 1, '个');
      sec.add(samplesRow);
      this.rowSyncs.push(() => samplesRow.sync());

      const stepRow = SviControls.sliderRow('单次调整幅度上限', '每次校准允许的最大步长（面积门占比）',
        () => Math.round(Number(state.regionCalibrateStep) * 1000) / 10,
        (pct) => { state.regionCalibrateStep = Math.round(Number(pct) * 10) / 1000; savePrefs(); }, 0.1, 5, 0.1, '%');
      sec.add(stepRow);
      this.rowSyncs.push(() => stepRow.sync());

      // 只读诊断 (v6-3 PRD: 累积样本数 / 最近一次校准时间与参数变化;
      //          v6-1 PRD/README: 分割次数 / 平均耗时 / 降级次数分原因 / 缓存命中率;
      //          v6-2: 覆盖层占用)
      const diagEl = SviControls.h('div', { class: 'svi-modal-row' },
        SviControls.h('div', { class: 'svi-hint-line' }),
        SviControls.h('div', { class: 'svi-hint-line' }));
      sec.add(diagEl);
      const syncDiag = () => {
        const lines = ['', ''];
        try {
          const d = RegionCorrection.diagnostics();
          const last = d.calibration && d.calibration.last;
          const parts = ['累积纠正样本：' + d.samples + ' 条'];
          if (d.active) parts.push('纠正模式：进行中（Esc 退出）');
          if (last) {
            const when = new Date(last.at).toLocaleString();
            parts.push('最近一次参数变化：' + when + ' · ' +
              (last.direction === 'rollback' ? '回滚' : '校准') + ' · ' +
              Number(last.from).toFixed(4) + ' → ' + Number(last.to).toFixed(4) +
              '（' + (last.samples || 0) + ' 个样本）');
          } else {
            parts.push('最近一次参数变化：无');
          }
          lines[0] = parts.join('　·　');
        } catch (e) {
          lines[0] = '纠正诊断读取失败';
        }
        try {
          const md = regionDiagnostics();
          const degradeParts = Object.keys(md.degrade)
            .filter((k) => md.degrade[k] > 0)
            .map((k) => k + '×' + md.degrade[k]);
          const rd = RegionRenderEngine.diagnostics();
          lines[1] = [
            '分割：' + md.segmented + ' 次 / 平均 ' + md.avgMs.toFixed(2) + 'ms',
            '缓存命中率：' + (md.cacheHitRate * 100).toFixed(0) + '%（' + md.hits + '/' + (md.hits + md.misses) + '，表内 ' + md.cacheSize + '）',
            '降级：' + (degradeParts.length ? degradeParts.join(' ') : '无'),
            '覆盖层：' + rd.overlays + '/' + rd.max + (rd.suspended ? '（挂起 ' + rd.suspended + '）' : ''),
          ].join('　·　');
        } catch (e) {
          lines[1] = '分割诊断读取失败';
        }
        const nodes = diagEl.children;
        for (let i = 0; i < nodes.length && i < lines.length; i++) {
          if (nodes[i]) nodes[i].textContent = lines[i];
        }
      };
      syncDiag();
      this.rowSyncs.push(syncDiag);

      const clearRow = SviControls.resetButton('清空纠正数据', '清空已累积的纠正样本（当前渲染结果不受影响）', () => {
        try { RegionCorrection.clearSamples(); } catch (e) { /* ignore */ }
        syncDiag();
        showToast(t('ui.toastRegionCleared', '已清空区域纠正数据'));
      });
      sec.add(clearRow);

      const rollbackRow = SviControls.resetButton('回滚面积门到默认值', '把「最小连通域面积」还原为默认值（单次校准的逆操作）', () => {
        try { regionCalibrateRollback(); } catch (e) { /* ignore */ }
        syncDiag();
        if (window.__svi_image_engine) window.__svi_image_engine.clearCacheAndRescan();
        try { if (this.modalControls && this.modalControls.syncAll) this.modalControls.syncAll(); } catch (e) { /* ignore */ }
        showToast(t('ui.toastRegionRolledBack', '已回滚面积门到默认值'));
      });
      sec.add(rollbackRow);

      return sec.el;
    }

    // v6.6: 区域纠正模式的可用入口 —— 自动挑一张「已挂上区域层且可见」的图进入纠正。
    //   为什么自动挑: v6-3 D1 已裁决部分反色是**全自动**、不存在用户手动划选入口; 纠正模式
    //   本身也不是绘制工具, 它只是「点一下翻转该连通域判定」的数据采集通道, 因此不需要
    //   先让用户指认是哪张图 —— 让用户从一堆图里挑反而更绕。
    regionCorrectionEntry() {
      try {
        if (!RegionCorrection.enabled()) return { ok: false, reason: 'switch-off' };
        let best = null;
        let bestArea = 0;
        RegionRenderEngine.mounts.forEach((rec, el) => {
          try {
            if (!rec || !rec.built) return;
            if (!el || !el.isConnected) return;
            const r = el.getBoundingClientRect();
            const area = r.width * r.height;
            if (area > bestArea) { bestArea = area; best = el; }
          } catch (e) { /* ignore */ }
        });
        if (!best) return { ok: false, reason: 'no-layer' };
        return { ok: RegionCorrection.enter(best) !== false, reason: 'ok' };
      } catch (e) {
        return { ok: false, reason: 'error' };
      }
    }

    // ==========================================
    // v3.3 模态区块: 视频 (特效引擎 + 智能算法 + 画面调节 + 时间线记忆)
    // ==========================================
    buildVideoSection() {
      const sec = SviControls.section(t('ui.secVideoTitle', '视频'), t('ui.secVideoDesc', '视频反色引擎与画面调节'), 'svi-sec-video', 'video');

      // 视频特效引擎 (显卡加速不可用时隐藏选项, 自动走标准滤镜路径)
      const vfx = (window.__svi && window.__svi.engines) ? window.__svi.engines.videoFx : null;
      const gpuOk = !vfx || vfx.available;
      if (gpuOk) {
        const vfxModeRow = SviControls.selectRow('视频特效引擎', '决定视频反色的呈现路径',
          [
            { v: 'off', label: '关闭', describe: '走标准滤镜路径，兼容性最好。' },
            { v: 'full', label: '完整反色', describe: '显卡加速逐帧呈现完整反色。' },
            { v: 'luma', label: '亮度反色', describe: '显卡加速逐帧仅反色浅色像素。' },
            { v: 'key', label: '键色反色', describe: '显卡加速逐帧反色接近键色的像素。' },
          ],
          () => state.videoFxMode,
          (v) => {
            state.videoFxMode = v;
            savePrefs();
            try {
              const hil = window.__svi && window.__svi.engines ? window.__svi.engines.hil : null;
              if (hil) hil.probe && hil.probe.applyFilterToCurrent();
            } catch (e) { /* ignore */ }
          });
        sec.add(vfxModeRow);
        this.rowSyncs.push(() => vfxModeRow.sync());
      } else {
        sec.add(SviControls.infoLine('当前环境不支持显卡加速，视频特效引擎已停用，将走标准滤镜路径。'));
      }

      // 视频智能算法与防抖 (原折叠抽屉并入)
      const intervalRow = SviControls.sliderRow('检测采样周期', '后台探测频次，支持逐帧检测时自动逐帧', () => state.sampleIntervalMs, (n) => {
        state.sampleIntervalMs = n;
        this.stateMachine.onUpdateInterval(n);
      }, 50, 2000, 25, '毫秒');
      const whiteRow = SviControls.sliderRow('白底面积占比', '触发视频反色的面积阈值', () => state.whiteThreshold, (n) => {
        state.whiteThreshold = n;
        savePrefs();
      }, 30, 95, 1, '%');
      const lumRow = SviControls.sliderRow('明度判定线', '判定为白底的亮度下限', () => state.lumThreshold, (n) => {
        state.lumThreshold = n;
        savePrefs();
      }, 160, 250, 1, '');
      const hystRow = SviControls.sliderRow('退出防抖延迟', '离开白底画面时的缓冲确认时长', () => state.exitHysteresisMs, (n) => {
        state.exitHysteresisMs = n;
        savePrefs();
      }, 200, 5000, 100, '毫秒');
      [intervalRow, whiteRow, lumRow, hystRow].forEach((r) => {
        sec.add(r);
        this.rowSyncs.push(() => r.sync());
      });

      // v3.2 视频画面调节 (独立于反色, 可组合)
      const tuneChanged = () => { savePrefs(); applyVideoTune(); };
      const tuneRows = [
        SviControls.toggleRow('启用画面调节', '对所有视频生效：调亮度对比度饱和度暖色黑白，关闭时零开销',
          () => state.videoTune && state.videoTune.enabled === true,
          (v) => { state.videoTune.enabled = v; tuneChanged(); }),
        SviControls.sliderRow('画面调节 · 亮度', '降低亮度护眼，1 为原样',
          () => state.videoTune.brightness, (v) => { state.videoTune.brightness = v; tuneChanged(); },
          0.3, 1.7, 0.01, ''),
        SviControls.sliderRow('画面调节 · 对比度', '画面明暗反差',
          () => state.videoTune.contrast, (v) => { state.videoTune.contrast = v; tuneChanged(); },
          0.3, 1.7, 0.01, ''),
        SviControls.sliderRow('画面调节 · 饱和度', '色彩浓淡，0 为黑白感',
          () => state.videoTune.saturate, (v) => { state.videoTune.saturate = v; tuneChanged(); },
          0, 2, 0.01, ''),
        SviControls.sliderRow('画面调节 · 暖色', '暖黄夜读色调',
          () => state.videoTune.warmth, (v) => { state.videoTune.warmth = v; tuneChanged(); },
          0, 1, 0.05, ''),
        SviControls.sliderRow('画面调节 · 黑白', '去色程度',
          () => state.videoTune.grayscale, (v) => { state.videoTune.grayscale = v; tuneChanged(); },
          0, 1, 0.05, ''),
      ];
      for (const r of tuneRows) sec.add(r);
      sec.add(SviControls.btnRow([
        { label: '护眼', onClick: () => { Object.assign(state.videoTune, { enabled: true, brightness: 0.85, contrast: 1, saturate: 1, warmth: 0.15, grayscale: 0 }); tuneChanged(); this.modalControls && this.modalControls.syncAll(); } },
        { label: '夜间', onClick: () => { Object.assign(state.videoTune, { enabled: true, brightness: 0.7, contrast: 1, saturate: 0.9, warmth: 0.25, grayscale: 0 }); tuneChanged(); this.modalControls && this.modalControls.syncAll(); } },
        { label: '鲜艳', onClick: () => { Object.assign(state.videoTune, { enabled: true, brightness: 1, contrast: 1.05, saturate: 1.35, warmth: 0, grayscale: 0 }); tuneChanged(); this.modalControls && this.modalControls.syncAll(); } },
        { label: '还原', onClick: () => { Object.assign(state.videoTune, { enabled: false, brightness: 1, contrast: 1, saturate: 1, warmth: 0, grayscale: 0 }); tuneChanged(); this.modalControls && this.modalControls.syncAll(); } },
      ]));
      for (const r of tuneRows) this.rowSyncs.push(() => r.sync());

      // 时间线记忆 (v3.3 选项净化: 短名 + 动态说明)
      const timelineRow = SviControls.selectRow('时间线记忆', '反色片段按视频指纹记忆，重放时提前布防',
        [
          { v: 'off', label: '关闭', describe: '不做时间线记忆。' },
          { v: 'reference', label: '参考', describe: '自动提前布防，手动操作始终优先。' },
          { v: 'takeover', label: '接管', describe: '时间线记忆直接控制反色。' },
        ],
        () => state.timelineMode,
        (v) => {
          state.timelineMode = v;
          savePrefs();
        });
      sec.add(timelineRow);
      this.rowSyncs.push(() => timelineRow.sync());

      // ===== v5.4 帧序列判定 (提前切换 + 转场白闪门) =====
      const seqRow = SviControls.toggleRow('帧序列判定',
        '用最近几帧的滑动窗做判定：① 转场白闪不再误触发反色；② 明确在涨的跨阈帧提前一帧切换（感知上"场景一变颜色就对了"）。关闭则回到单帧判定',
        () => state.frameSequence !== false,
        (on) => { state.frameSequence = !!on; savePrefs(); showToast(on ? t('ui.toastFrameSeqOn', '帧序列判定已开启') : t('ui.toastFrameSeqOff', '帧序列判定已关闭（回到单帧判定）')); });
      sec.add(seqRow);
      this.rowSyncs.push(() => seqRow.sync());

      const seqWinRow = SviControls.sliderRow('序列窗帧数', '窗口越大越稳、反应越慢（至少 3 帧才启用两个门）',
        () => state.frameWindow, (v) => { state.frameWindow = Math.round(v); savePrefs(); },
        2, 8, 1, '帧');
      sec.add(seqWinRow);
      this.rowSyncs.push(() => seqWinRow.sync());

      const sceneDeltaRow = SviControls.sliderRow('场景跃变门', '相邻帧白占比变化超过此值才算"场景变了"（提前切换的依据）',
        () => state.sceneDelta, (v) => { state.sceneDelta = v; savePrefs(); },
        0.1, 0.9, 0.05, '');
      sec.add(sceneDeltaRow);
      this.rowSyncs.push(() => sceneDeltaRow.sync());

      const flashRow = SviControls.toggleRow('转场白闪不切换',
        '转场常有一两帧接近纯白：窗口内白帧占比不足时判为闪光，不触发反色（避免一闪一闪）',
        () => state.flashWhiteSkip !== false,
        (on) => { state.flashWhiteSkip = !!on; savePrefs(); showToast(on ? t('ui.toastFlashWhiteOn', '转场白闪门已开启') : t('ui.toastFlashWhiteOff', '转场白闪门已关闭')); });
      sec.add(flashRow);
      this.rowSyncs.push(() => flashRow.sync());

      // ===== 0.7.0 视频同帧零延迟判定、快切冷却、seek 压暗与实验预检 =====
      const sameFrameRow = SviControls.toggleRow('同帧零延迟判定（WebGL）',
        '视频帧像素可读时，在绘制上屏前同步判定并切换反色，消除 1~2 帧白闪延迟；跨域/DRM 视频自动回退 CSS 路径',
        () => state.videoSameFrameSync !== false,
        (on) => { state.videoSameFrameSync = !!on; savePrefs(); showToast(on ? t('ui.toastSameFrameOn', '已开启同帧零延迟判定') : t('ui.toastSameFrameOff', '已关闭同帧零延迟判定')); });
      sec.add(sameFrameRow);
      this.rowSyncs.push(() => sameFrameRow.sync());

      const syncVfxLive = () => {
        try {
          const vfx = window.__svi_video_fx;
          if (vfx) {
            vfx.runtimeDowngradeTier = null;
            if (vfx.state) {
              const nextProf = vfx.resolveGpuProfile();
              const curGuideRes = vfx.state.program ? vfx.state.program.guideRes : 0;
              if (curGuideRes && curGuideRes !== nextProf.guideRes) {
                const vid = vfx.state.video;
                const wasSmart = !!vfx.state.smartMatte;
                const wasDesired = !!vfx.state.desired;
                const prevMask = vfx.state.mask16Buf ? new Uint8Array(vfx.state.mask16Buf) : null;
                vfx.teardown();
                if (vid) {
                  if (wasSmart) vfx.syncSmartMatte(vid, true, prevMask);
                  else vfx.sync(vid, wasDesired);
                }
              } else {
                vfx.state.guideDirty = true;
                vfx.positionOverlay();
              }
            }
          }
        } catch (e) { /* ignore */ }
      };

      const gpuTierRow = SviControls.selectRow('GPU 性能分级',
        '按显卡算力自动或手动分级控制 WebGL 分辨率上限、FBO 引导刷新率与文字边缘保护',
        [
          ['auto', '自动分级', '按显卡型号与核心数自动定档，掉帧时平滑降档。'],
          ['eco', '省电 / 核显', '720p 上限 + 64×64 引导图 + 8Hz 刷新，最低 GPU 占用。'],
          ['balanced', '均衡', '1080p 自适应 + 96×96 引导图 + 15Hz 刷新 + 4-tap 文字保护。'],
          ['quality', '高画质', '1440p (2K) 高清 + 128×128 引导图 + 25Hz 刷新。'],
          ['ultra', '极致 / 独显', '2160p (4K) 上限 + 192×192 引导图 + 60Hz 逐帧刷新。'],
        ],
        () => state.gpuPerfTier || 'auto',
        (v) => { state.gpuPerfTier = String(v || 'auto'); savePrefs(); syncVfxLive(); });
      sec.add(gpuTierRow);
      this.rowSyncs.push(() => gpuTierRow.sync());

      const gpuMaxHRow = SviControls.selectRow('GPU 覆盖层分辨率上限',
        '限制 WebGL 视频局部反色画布的垂直分辨率上限（0 为跟随性能分级）',
        [
          ['0', '跟随分级', '使用当前 GPU 性能分级的默认分辨率上限。'],
          ['720', '720p', '适合核显或低功耗本，像素填充量减半以上。'],
          ['1080', '1080p', '标准全高清，兼顾文字清晰度与 60fps 流畅度。'],
          ['1440', '1440p', '2K 高分屏独显档位。'],
          ['2160', '2160p (4K)', '4K 超高清独显档位，全屏无损锐利。'],
        ],
        () => String(state.gpuMaxHeight || 0),
        (v) => { state.gpuMaxHeight = Number(v) || 0; savePrefs(); syncVfxLive(); });
      sec.add(gpuMaxHRow);
      this.rowSyncs.push(() => gpuMaxHRow.sync());

      const gpuGuideRow = SviControls.sliderRow('GPU 引导图刷新间隔',
        '局部反色区域引导 FBO 的刷新间隔（0=跟随分级；上屏渲染仍保持原生 60fps）',
        () => state.gpuGuideIntervalMs || 0,
        (v) => { state.gpuGuideIntervalMs = Math.round(v); savePrefs(); syncVfxLive(); },
        0, 250, 10, 'ms');
      sec.add(gpuGuideRow);
      this.rowSyncs.push(() => gpuGuideRow.sync());

      const gpuDowngradeRow = SviControls.toggleRow('掉帧自动降档保护',
        '自动分级下连续多帧 WebGL 渲染耗时超过 12ms 时平滑降档，优先保住视频 60fps 流畅度',
        () => state.gpuAutoDowngrade !== false,
        (on) => { state.gpuAutoDowngrade = !!on; savePrefs(); syncVfxLive(); });
      sec.add(gpuDowngradeRow);
      this.rowSyncs.push(() => gpuDowngradeRow.sync());

      const cooldownRow = SviControls.sliderRow('连续快切冷却',
        '自动路径两次反色切换的最短间隔，抑制连续快速切换造成的灰闪/白闪（0 为不限）',
        () => state.videoSwitchCooldownMs,
        (v) => { state.videoSwitchCooldownMs = Math.round(v); savePrefs(); },
        0, 1000, 20, 'ms');
      sec.add(cooldownRow);
      this.rowSyncs.push(() => cooldownRow.sync());

      const seekMaskRow = SviControls.toggleRow('拖动进度条瞬时压暗',
        'seeking 期间临时压暗视频画面，seeked 并完成首帧判定后立即恢复（600ms 硬超时防卡黑）',
        () => state.videoSeekMask !== false,
        (on) => { state.videoSeekMask = !!on; savePrefs(); showToast(on ? t('ui.toastSeekMaskOn', '已开启拖动压暗保护') : t('ui.toastSeekMaskOff', '已关闭拖动压暗保护')); });
      sec.add(seekMaskRow);
      this.rowSyncs.push(() => seekMaskRow.sync());

      const prefetchRow = SviControls.toggleRow('后台流式预检（实验）',
        '仅对同源/放行 CORS、非 DRM、非直播的有限时长视频生效，提前扫描前方窗口写入时间线；会增加额外带宽与解码开销，默认关闭',
        () => state.videoPrefetchScan === true,
        (on) => {
          state.videoPrefetchScan = !!on;
          savePrefs();
          if (!on) {
            try { window.__svi && window.__svi.engines && window.__svi.engines.prefetch && window.__svi.engines.prefetch.stop(true); } catch (e) { /* ignore */ }
          }
          showToast(on ? t('ui.toastPrefetchOn', '已开启后台流式预检（仅限无 DRM/CORS 可读视频）') : t('ui.toastPrefetchOff', '已关闭后台流式预检'));
        });
      sec.add(prefetchRow);
      this.rowSyncs.push(() => prefetchRow.sync());

      return sec.el;
    }

    // ==========================================
    // v3.3 模态区块: 操作技巧
    // ==========================================
    buildTipsBlock() {
      const sec = document.createElement('div');
      sec.className = 'svi-modal-section';
      sec.id = 'svi-sec-tips';

      // v6.4 R2d: 标题走 SviControls.sectionTitle (唯一构造点), 不再手写 innerHTML
      sec.appendChild(SviControls.sectionTitle(t('ui.secTipsTitle', '操作技巧'), 'bulb'));

      const tips = [
        ['Alt + 鼠标左键', '在网页任意图片或矢量图上点击，可单独强制反色或复原，选择会被记住。'],
        ['Alt + Shift + 拖拽', '区域反色模式下在图片上框选局部反色区域。'],
        ['鼠标悬停', '移至已反色的图片上方时自动显示原始颜色，移出后恢复。'],
      ];
      for (const [key, desc] of tips) {
        const line = document.createElement('div');
        line.className = 'svi-tip-line';
        const k = document.createElement('b');
        k.textContent = key;
        const d = document.createElement('span');
        d.textContent = desc;
        line.append(k, d);
        sec.appendChild(line);
      }
      return sec;
    }

    // ==========================================
    // v3.0 学习规则列表刷新 (区块并入站点与规则; v3.3 保留刷新逻辑)
    // ==========================================
    refreshSmartSection() {
      if (!this.smartRulesBox) return;
      this.smartRulesBox.textContent = '';
      const host = profileKey();
      const rules = ruleLearner.rulesFor(host);
      const active = new Set(ruleLearner.activeRules(host).map((r) => r.stem));
      if (!rules.length) {
        const empty = document.createElement('div');
        empty.className = 'svi-hint-line';
        empty.textContent = '暂无学习规则 —— 在图片上 Alt+点击即可教它。';
        this.smartRulesBox.appendChild(empty);
      }
      for (const rule of rules) {
        const row = document.createElement('div');
        row.className = 'svi-learned-row';
        const stem = document.createElement('span');
        stem.className = 'svi-learned-stem';
        stem.textContent = rule.stem; // 存储层字符串 → textContent (XSS 加固)
        const action = document.createElement('span');
        action.className = 'svi-learned-action' + (rule.action === 'protect' ? ' protect' : '');
        action.textContent = rule.action === 'protect' ? '保护' : '反色';
        const hits = document.createElement('span');
        hits.className = 'svi-learned-hits';
        // v5.3: 显示分级 (强/弱/未生效) 与降级状态 —— 让 hits 真的"看得见"
        const strength = ruleLearner.ruleStrength(rule);
        const STR_ZH = { strong: '强规则', weak: '弱规则', disabled: rule.disabled ? '已降级禁用' : '未达阈值' };
        hits.textContent = rule.hits + ' 次 · ' + (STR_ZH[strength] || strength);
        const del = document.createElement('button');
        del.className = 'svi-mini-btn danger';
        del.textContent = '删除';
        del.addEventListener('click', (e) => {
          e.stopPropagation();
          ruleLearner.deleteRule(host, rule.stem);
          this.refreshSmartSection();
          window.__svi_image_engine?.clearCacheAndRescan();
        });
        if (rule.disabled) {
          const rst = document.createElement('button');
          rst.className = 'svi-mini-btn';
          rst.textContent = '恢复';
          rst.addEventListener('click', (e) => {
            e.stopPropagation();
            ruleLearner.restore(host, rule.stem);
            this.refreshSmartSection();
            window.__svi_image_engine?.clearCacheAndRescan();
          });
          row.append(stem, action, hits, rst, del);
        } else {
          row.append(stem, action, hits, del);
        }
        this.smartRulesBox.appendChild(row);
      }
      // 时间线记忆概览
      if (this.smartHint) {
        const tl = timelineLearner;
        const keys = Object.keys(tl.data).filter((k) => k.indexOf(host + '|') === 0);
        const segs = keys.reduce((acc, k) => acc + ((tl.data[k] && tl.data[k].segs && tl.data[k].segs.length) || 0), 0);
        this.smartHint.setText(keys.length
          ? `时间线记忆: 本站已记忆 ${keys.length} 个视频 / ${segs} 个反色片段 (模式: ${state.timelineMode})。`
          : `时间线记忆: 本站暂无记忆片段 (模式: ${state.timelineMode})。`);
      }
    }

    // ==========================================
    // v3.3 模态区块: 数据与备份 (规则文件 / 全量备份 / 本地统计, 合并原「存储」+「数据与反馈」)
    // ==========================================
    // ==========================================
    // v5.0 模态区块: 元素动作 (动作开关矩阵, 任务 v5-1 R6 / AC-2)
    //   每个动作一行: 总开关 + 作用域与生效时机写在提示文案里 + 参数入口。
    //   开关的**读取**一律经 actionEnabled(); 此处只负责写入, 不自行推断启用状态。
    // ==========================================
    buildActionsSection() {
      const sec = SviControls.section(t('ui.secActionsTitle', '元素动作'), t('ui.secActionsDesc', '把插件从「反色器」扩成页面媒体治理层；会改动页面观感的新动作默认关闭'), 'svi-sec-actions', 'pointer');

      const refresh = () => {
        try { syncMaskVars(); } catch (e) { /* ignore */ }
        if (this.actionsDiag) this.actionsDiag.setText('当前启用动作：' + enabledActions().join(' / '));
        // v5.3: 判定来源分布与校准建议随开关/规则变化实时刷新
        const d = sourceDistribution(processedLog.items);
        if (this.dataLoopDiag) {
          this.dataLoopDiag.setText('本页判定来源：' + (d.total
            ? (d.total + ' 项 · ' + Object.keys(d.byReason)
              .map((k) => (REASON_ZH[k] || k) + '×' + d.byReason[k]).join(' / '))
            : '本页尚未处理任何元素'));
        }
        if (this.calibDiag) this.calibDiag.setText(this.calibText());
        if (this.modalControls) this.modalControls.syncAll();
      };
      // 关闭某动作时拆除本页全部对应标记 (「开关即回滚」, 与 applyResolvedAction 语义一致)
      const teardown = (id) => {
        const attr = ACTIONS[id] && ACTIONS[id].attr;
        if (!attr) return;
        try {
          document.querySelectorAll('[' + attr + ']').forEach((el) => ACTIONS[id].revert(el));
        } catch (e) { /* ignore */ }
      };

      // —— hide: 元素屏蔽 ——
      const hideRow = SviControls.toggleRow('元素屏蔽 (hide)',
        'Alt+Shift+点击 屏蔽该元素：首次=临时（仅本会话），再点=恢复，第三次=永久（写规则）。Alt+Shift+Z 一键恢复本页临时屏蔽。作用域：元素 · 生效时机：立即',
        () => actionEnabled('hide'),
        (on) => {
          state.actions.hide.enabled = !!on;
          savePrefs();
          if (!on) teardown('hide');
          showToast(on ? t('ui.toastHideOn', '元素屏蔽已启用') : t('ui.toastHideOff', '元素屏蔽已关闭（本页标记已拆除）'));
          refresh();
        });
      sec.add(hideRow);
      this.rowSyncs.push(() => hideRow.sync());

      // —— mask: 遮罩 ——
      const maskRow = SviControls.toggleRow('遮罩 (mask)',
        'Alt+M 给鼠标所在元素加/取消遮罩；鼠标移入自动揭开，Shift+移入永久解除。作用域：元素 · 生效时机：立即',
        () => actionEnabled('mask'),
        (on) => {
          state.actions.mask.enabled = !!on;
          savePrefs();
          if (!on) {
            teardown('mask');
            try { document.querySelectorAll('[data-svi-mask-region]').forEach((n) => n.remove()); } catch (e) { /* ignore */ }
          }
          showToast(on ? t('ui.toastMaskOn', '遮罩已启用') : t('ui.toastMaskOff', '遮罩已关闭（本页遮罩已拆除）'));
          refresh();
        });
      sec.add(maskRow);
      this.rowSyncs.push(() => maskRow.sync());

      const maskStyleRow = SviControls.selectRow('遮罩风格', '新加的遮罩使用的预设（已加的遮罩不受影响）',
        [
          { v: 'dim', label: '暗色半透明', describe: '压暗但保留轮廓 —— 「暂时不想看」。' },
          { v: 'solid', label: '全遮挡', describe: '完全盖住 —— 屏蔽干扰区。' },
          { v: 'frost', label: '毛玻璃', describe: '模糊化 —— 保留色块与布局感。' },
        ],
        () => state.maskStyle,
        (v) => { state.maskStyle = v; savePrefs(); refresh(); });
      sec.add(maskStyleRow);
      this.rowSyncs.push(() => maskStyleRow.sync());

      const hoverOpRow = SviControls.sliderRow('悬停揭开程度', '鼠标移到遮罩上时剩下的不透明度：越小揭开越彻底（0 = 完全揭开）',
        () => state.maskHoverOpacity,
        (v) => { state.maskHoverOpacity = v; savePrefs(); syncMaskVars(); },
        0, 1, 0.05, '');
      sec.add(hoverOpRow);
      this.rowSyncs.push(() => hoverOpRow.sync());

      const blurRow = SviControls.sliderRow('毛玻璃模糊半径', '仅「毛玻璃」风格生效',
        () => state.maskBlur,
        (v) => { state.maskBlur = v; savePrefs(); syncMaskVars(); },
        0, 24, 1, 'px');
      sec.add(blurRow);
      this.rowSyncs.push(() => blurRow.sync());

      sec.add(SviControls.btnRow([
        // Step B (R15): armRegionMask 同样只在引擎上 —— 旧 this.armRegionMask() 是死调用
        //   （点菜单项必抛 TypeError, refresh 都走不到）。显式委托 + try/catch。
        { label: '区域遮罩（拖拽）', onClick: () => {
            try {
              if (window.__svi_image_engine && typeof window.__svi_image_engine.armRegionMask === 'function') {
                window.__svi_image_engine.armRegionMask();
              }
            } catch (e) { /* ignore */ }
            refresh();
          } },
        { label: '清除全部遮罩', onClick: () => {
            teardown('mask');
            try { document.querySelectorAll('[data-svi-mask-region]').forEach((n) => n.remove()); } catch (e) { /* ignore */ }
            showToast(t('ui.toastMaskCleared', '已清除本页全部遮罩'));
          } },
      ]));

      // —— dim: 全页压暗 ——
      const dimRow = SviControls.toggleRow('全页压暗 (dim)',
        '整页盖一层压暗蒙层（比反色温和，不改内容颜色，不拦点击）。作用域：全页 · 生效时机：立即',
        () => actionEnabled('dim'),
        (on) => {
          state.actions.dim.enabled = !!on;
          savePrefs();
          ACTIONS.dim[on ? 'apply' : 'revert']();
          showToast(on ? t('ui.toastDimOn', '全页压暗已开启') : t('ui.toastDimOff', '全页压暗已关闭'));
          refresh();
        });
      sec.add(dimRow);
      this.rowSyncs.push(() => dimRow.sync());

      const dimOpRow = SviControls.sliderRow('压暗不透明度', '0 = 不压暗，0.9 = 接近全黑（移入鼠标可临时揭开）',
        () => state.pageDimOpacity,
        (v) => { state.pageDimOpacity = v; savePrefs(); syncMaskVars(); },
        0, 0.9, 0.05, '');
      sec.add(dimOpRow);
      this.rowSyncs.push(() => dimOpRow.sync());

      // —— peek: 悬停复原 (与既有「悬停显示原图」同一偏好, 单一真源; 两行互指见 D4 登记) ——
      const peekRow = SviControls.toggleRow('悬停复原 (peek)',
        '通用门：被遮罩的元素与图片反色在鼠标移入时临时还原。与「图片反色 · 悬停显示原图」是同一个开关。作用域：全页 · 生效时机：立即',
        () => actionEnabled('peek'),
        (on) => {
          state.hoverRestore = on === true; // 单一真源: 既有偏好键名与语义不变
          savePrefs();
          try { document.documentElement.classList.toggle('svi-hover-restore', !!on); } catch (e) { /* ignore */ }
          ACTIONS.peek[on ? 'apply' : 'revert']();
          showToast(on ? t('ui.toastPeekOn', '悬停复原已开启') : t('ui.toastPeekOff', '悬停复原已关闭'));
          refresh();
        });
      sec.add(peekRow);
      this.rowSyncs.push(() => peekRow.sync());

      // —— 安全模式 ——
      sec.add(SviControls.btnRow([
        { label: '安全模式（只留反色）', onClick: () => {
            state.actions.hide.enabled = false;
            state.actions.mask.enabled = false;
            state.actions.dim.enabled = false;
            savePrefs();
            teardown('hide');
            teardown('mask');
            try { document.querySelectorAll('[data-svi-mask-region]').forEach((n) => n.remove()); } catch (e) { /* ignore */ }
            ACTIONS.dim.revert();
            showToast(t('ui.toastSafeMode', '安全模式：已关闭全部会改动页面观感的动作'));
            refresh();
          } },
        // R15 同族修复 (11-07): restoreAllHidden 只在引擎上 —— 旧 this. 死调用让菜单项
        //   「恢复本页临时屏蔽」一点击就抛 TypeError, refresh 都走不到。显式委托。
        { label: '恢复本页临时屏蔽', onClick: () => {
            try {
              const eng = window.__svi_image_engine;
              if (eng && typeof eng.restoreAllHidden === 'function') eng.restoreAllHidden();
            } catch (e) { /* ignore */ }
            refresh();
          } },
      ]));

      // —— v5.2 复查与撤销 ——
      const undoRow = SviControls.toggleRow('撤销 (Alt+Z)',
        '把脚本自动做出的结论入「撤销栈」，Alt+Z 逐个回退；批量处理时给一个带「撤销」按钮的提示。仅内存、只记自动结论（手动点击与元素规则不入栈）。作用域：全页 · 生效时机：立即',
        () => state.undoEnabled !== false,
        (on) => {
          state.undoEnabled = !!on;
          savePrefs();
          if (!on) undoStack.items.length = 0;
          showToast(on ? t('ui.toastUndoOn', '撤销已启用') : t('ui.toastUndoOff', '撤销已关闭（撤销栈已清空）'));
          refresh();
        });
      sec.add(undoRow);
      this.rowSyncs.push(() => undoRow.sync());

      const undoSizeRow = SviControls.sliderRow('撤销栈容量', '可回退的最大步数（仅内存，不落盘）',
        () => state.undoStackSize,
        (v) => { state.undoStackSize = Math.round(v); savePrefs(); },
        1, 100, 1, '步');
      sec.add(undoSizeRow);
      this.rowSyncs.push(() => undoSizeRow.sync());

      const toastRow = SviControls.toggleRow('操作提示条',
        '批量处理 ≥3 个元素时弹一条带「撤销」按钮的提示（单张不弹，避免噪音）。作用域：全页 · 生效时机：立即',
        () => state.actionToast !== false,
        (on) => {
          state.actionToast = !!on;
          savePrefs();
          if (!on) hideActionToast();
          showToast(on ? t('ui.toastActionToastOn', '操作提示条已开启') : t('ui.toastActionToastOff', '操作提示条已关闭'));
        });
      sec.add(toastRow);
      this.rowSyncs.push(() => toastRow.sync());

      const sentinelRow = SviControls.toggleRow('误反哨兵',
        '记录你的手动修正：同一张图 24 小时内被还原 2 次给出说明，同一类元素被还原 3 次提示可一键固化。只记录与提示，不自动写规则。作用域：本站 · 生效时机：立即',
        () => state.errorSentinel !== false,
        (on) => {
          state.errorSentinel = !!on;
          savePrefs();
          showToast(on ? t('ui.toastSentinelOn', '误反哨兵已开启') : t('ui.toastSentinelOff', '误反哨兵已关闭'));
        });
      sec.add(sentinelRow);
      this.rowSyncs.push(() => sentinelRow.sync());

      // —— v5.3 数据闭环：判定来源分布 / hits 分级 / 负反馈 / 形状先验 / 阈值校准 ——
      const dist = sourceDistribution(processedLog.items);
      this.dataLoopDiag = SviControls.infoLine('本页判定来源：' + (dist.total
        ? (dist.total + ' 项 · ' + Object.keys(dist.byReason)
          .map((k) => (REASON_ZH[k] || k) + '×' + dist.byReason[k]).join(' / '))
        : '本页尚未处理任何元素'));
      sec.add(this.dataLoopDiag);

      const gradingRow = SviControls.toggleRow('hits 分级（强 / 弱规则）',
        '默认关。开启后：命中 ≥ 强规则门 的学习规则保持现有优先级；已生效但未达强门的规则降为「弱规则」，只能覆盖像素判定、不再压过内置种子规则。开启会改变既有学习规则的行为，故默认关',
        () => state.learnGrading === true,
        (on) => {
          state.learnGrading = !!on;
          savePrefs();
          try { window.__svi_image_engine && window.__svi_image_engine.clearCacheAndRescan(); } catch (e) { /* ignore */ }
          showToast(on ? t('ui.toastLearnGradingOn', 'hits 分级已开启（弱规则不再压过种子规则）') : t('ui.toastLearnGradingOff', 'hits 分级已关闭（回到原优先级）'));
          refresh();
        });
      sec.add(gradingRow);
      this.rowSyncs.push(() => gradingRow.sync());

      const strongRow = SviControls.sliderRow('强规则门', '命中多少次算「强规则」（仅分级开启时有效）',
        () => state.learnStrongHits,
        (v) => { state.learnStrongHits = Math.round(v); savePrefs(); },
        2, 20, 1, '次');
      sec.add(strongRow);
      this.rowSyncs.push(() => strongRow.sync());

      const demoteRow = SviControls.toggleRow('负反馈降级',
        '规则命中后若你手动覆盖该元素：该规则命中数归 1；连续 2 次被覆盖则自动禁用（可在 本站规则 列表里点「恢复」）。只减少错误自动化',
        () => state.learnDemote !== false,
        (on) => { state.learnDemote = !!on; savePrefs(); showToast(on ? t('ui.toastLearnDemoteOn', '负反馈降级已开启') : t('ui.toastLearnDemoteOff', '负反馈降级已关闭')); });
      sec.add(demoteRow);
      this.rowSyncs.push(() => demoteRow.sync());

      const shapeRow = SviControls.toggleRow('形状跨站先验',
        '最弱兜底来源（默认关）：某「元素长相」在 ≥N 个不同站点上结论一致时，对新站同形元素直接给出结论。位置在所有种子规则之后、像素判定之前 —— 不是「像素缺失时才生效」，此处如实标注',
        () => state.shapePrior === true,
        (on) => {
          state.shapePrior = !!on;
          savePrefs();
          try { window.__svi_image_engine && window.__svi_image_engine.clearCacheAndRescan(); } catch (e) { /* ignore */ }
          showToast(on ? t('ui.toastShapePriorOn', '形状先验已开启') : t('ui.toastShapePriorOff', '形状先验已关闭'));
          refresh();
        });
      sec.add(shapeRow);
      this.rowSyncs.push(() => shapeRow.sync());

      const shapeMinRow = SviControls.sliderRow('形状先验门', '至少几个不同站点结论一致才采用',
        () => state.shapeMinHosts,
        (v) => { state.shapeMinHosts = Math.round(v); savePrefs(); },
        2, 20, 1, '站');
      sec.add(shapeMinRow);
      this.rowSyncs.push(() => shapeMinRow.sync());

      this.calibDiag = SviControls.infoLine(this.calibText());
      sec.add(this.calibDiag);
      sec.add(SviControls.btnRow([
        { label: '应用校准建议', onClick: () => this.applyCalibration() },
        { label: '恢复本站默认阈值', onClick: () => {
            if (calibrate.reset(profileKey())) { showToast(t('ui.toastCalResetOk', '已恢复本站默认阈值')); refresh(); }
            else showToast(t('ui.toastCalResetNone', '本站没有被校准过'));
          } },
      ]));

      const calibRow = SviControls.toggleRow('阈值自校准（自动收紧）',
        '按你的手动修正自动收紧本站判定阈值 —— 只会收紧（减少误反）；放松只在面板给建议、需你点按钮。可用上方「恢复本站默认阈值」撤销',
        () => state.calibrateAuto !== false,
        (on) => { state.calibrateAuto = !!on; savePrefs(); showToast(on ? t('ui.toastCalAutoOn', '已开启自动收紧') : t('ui.toastCalAutoOff', '已关闭自动收紧（仅展示建议）')); });
      sec.add(calibRow);
      this.rowSyncs.push(() => calibRow.sync());

      const telemetryRow = SviControls.toggleRow('匿名诊断遥测',
        '默认关闭。开启后仅按日聚合发送决策漏斗、人工修正与耗时分桶计数，零 IP、零 URL、零页面内容',
        () => state.telemetryEnabled === true,
        (on) => { state.telemetryEnabled = !!on; savePrefs(); showToast(on ? t('ui.toastTelemetryOn', '已开启匿名诊断遥测（仅发送聚合计数）') : t('ui.toastTelemetryOff', '已关闭匿名诊断遥测（零网络请求）')); });
      sec.add(telemetryRow);
      this.rowSyncs.push(() => telemetryRow.sync());

      const epInput = SviControls.h('input', { type: 'text', class: 'svi-modal-text', placeholder: 'https://' });
      const syncEp = () => { epInput.value = String(state.telemetryEndpoint || ''); };
      syncEp();
      epInput.addEventListener('change', () => { state.telemetryEndpoint = String(epInput.value || '').trim().slice(0, 256); savePrefs(); renderTelemetryPreview(); });
      const telemetryEpRow = { row: SviControls.h('div', { class: 'svi-modal-row' }, SviControls.labelBox('遥测网关端点', '可选 HTTPS 边缘脱敏网关地址（留空则零网络请求）'), epInput), sync: syncEp };
      sec.add(telemetryEpRow);
      this.rowSyncs.push(() => telemetryEpRow.sync());

      // TEL-08: 应用内明文遥测载荷透明审阅区（零抓包直看实际待上传/已发送原始 JSON）
      const telemetryStatus = SviControls.h('div', { class: 'svi-hint-line' });
      const telemetryPre = SviControls.h('pre', {
        class: 'svi-telemetry-preview',
        style: 'margin:6px 0 0;padding:8px 10px;border-radius:6px;background:var(--svi-surface);border:1px solid var(--svi-border);font-family:ui-monospace,monospace;font-size:11px;line-height:1.45;max-height:180px;overflow:auto;white-space:pre-wrap;word-break:break-all;color:var(--svi-text);',
      });
      const renderTelemetryPreview = () => {
        const snap = Telemetry.inspectSnapshot();
        telemetryStatus.textContent = '遥测明文审阅（无需抓包）：当前' + (snap.enabled ? '已开启' : '已关闭')
          + ' · 待发送事件 ' + snap.pendingEvents + ' 条'
          + ' · 端点 ' + (snap.endpoint || '未配置（零网络请求）');
        telemetryPre.textContent = snap.lastSentJson
          ? ('// 待上传明文 JSON:\n' + snap.pendingJson + '\n\n// 最近一次已发送明文 JSON:\n' + snap.lastSentJson)
          : ('// 待上传明文 JSON（实发内容逐字节一致）:\n' + snap.pendingJson);
      };
      renderTelemetryPreview();
      const telemetryInspectBox = SviControls.h('div', { class: 'svi-modal-row' },
        telemetryStatus,
        telemetryPre,
        SviControls.btnRow([
          { label: '刷新明文预览', onClick: () => renderTelemetryPreview() },
          { label: '清空本地缓冲', onClick: () => { Telemetry.clearBuffer(); renderTelemetryPreview(); } },
        ]).row
      );
      sec.add({ row: telemetryInspectBox, sync: renderTelemetryPreview });
      this.rowSyncs.push(renderTelemetryPreview);

      // v5.3: 全站维度累积 + 形状先验表
      this.siteDistDiag = SviControls.infoLine(this.siteDistText());
      sec.add(this.siteDistDiag);
      this.shapeBox = document.createElement('div');
      sec.el.appendChild(this.shapeBox);
      this.refreshShapeTable();

      this.actionsDiag = SviControls.infoLine('当前启用动作：' + enabledActions().join(' / '));
      sec.add(this.actionsDiag);

      return sec.el;
    }

    // v5.3 校准建议文案 (面板)
    calibText() {
      try {
        const host = profileKey();
        const s = calibrate.suggest(host);
        const st = corrections.stats(host);
        const DIR = { tighten: '建议收紧', loosen: '建议放松（需手动）' };
        return '阈值校准：误反 ' + st.falseInvert + ' 次 / 误保 ' + st.falseKeep + ' 次'
          + (s.direction
            ? ' · ' + (DIR[s.direction] || s.direction) + '（' + s.reason + '）'
            : ' · 无需调整（' + s.reason + '）')
          + (calibrate.calibrated(host) ? ' · 本站已校准过' : '');
      } catch (e) {
        return '阈值校准：不可用';
      }
    }

    applyCalibration() {
      try {
        const host = profileKey();
        const s = calibrate.suggest(host);
        if (!s.direction) { showToast(t('ui.toastCalNone', '当前无需校准（' + s.reason + '）', { reason: s.reason })); return; }
        if (calibrate.apply(host, s.direction)) {
          showToast(s.direction === 'tighten' ? t('ui.toastCalTighten', '已收紧本站判定阈值') : t('ui.toastCalLoosen', '已放松本站判定阈值'));
          if (this.calibDiag) this.calibDiag.setText(this.calibText());
        } else {
          showToast(t('ui.toastCalFail', '校准失败'));
        }
      } catch (e) {
        showToast(t('ui.toastCalFail', '校准失败'));
      }
    }

    // v5.3: 元素动作区块的诊断行刷新 (判定来源分布 / 阈值校准 / 启用动作)。
    // 由 openSettingsModal 调用 —— 诊断行必须随打开刷新, 不得停留在构建时的旧值。
    refreshActionsSection() {
      try {
        const d = sourceDistribution(processedLog.items);
        if (this.dataLoopDiag) {
          this.dataLoopDiag.setText('本页判定来源：' + (d.total
            ? (d.total + ' 项 · ' + Object.keys(d.byReason)
              .map((k) => (REASON_ZH[k] || k) + '×' + d.byReason[k]).join(' / '))
            : '本页尚未处理任何元素'));
        }
        if (this.calibDiag) this.calibDiag.setText(this.calibText());
        if (this.actionsDiag) this.actionsDiag.setText('当前启用动作：' + enabledActions().join(' / '));
        if (this.siteDistDiag) this.siteDistDiag.setText(this.siteDistText());
        this.refreshShapeTable();
      } catch (e) { /* ignore */ }
    }

    // v5.3 全站维度累积 (只读聚合 stats 计数器 + 累积 log, 不重新采集)
    siteDistText() {
      try {
        const c = StatsManager.counters || {};
        const byReason = {};
        for (const e of (StatsManager.log || [])) {
          const r = (e && (e.reason || e.type)) || 'unknown';
          byReason[r] = (byReason[r] || 0) + 1;
        }
        const top = Object.keys(byReason)
          .sort((a, b) => byReason[b] - byReason[a])
          .slice(0, 5)
          .map((k) => (REASON_ZH[k] || SKIP_REASON_ZH[k] || k) + '×' + byReason[k])
          .join(' / ');
        const st = corrections.stats(profileKey());
        return '全站累积：已分析 ' + (c.imagesAnalyzed || 0)
          + ' · 已反色 ' + (c.imagesInverted || 0)
          + ' · 本站误反还原 ' + (st.falseInvert || 0)
          + (top ? ' · 累积原因 top: ' + top : '');
      } catch (e) {
        return '全站累积：不可用';
      }
    }

    // v5.3 形状先验表 (面板): 展示计数与涉及站点数, 支持逐个移除
    refreshShapeTable() {
      try {
        if (!this.shapeBox) return;
        this.shapeBox.textContent = '';
        const head = document.createElement('div');
        head.className = 'svi-hint-line';
        head.textContent = (state.shapePrior === true)
          ? ('形状先验表（已启用 · 门槛 ' + state.shapeMinHosts + ' 站）：')
          : ('形状先验表（未启用，仅记录 —— 开关在上方）：');
        this.shapeBox.appendChild(head);
        const shapes = shapeStore.list().sort((a, b) => (b.invert + b.keep) - (a.invert + a.keep)).slice(0, 12);
        if (!shapes.length) {
          const empty = document.createElement('div');
          empty.className = 'svi-hint-line';
          empty.textContent = '暂无形状记录 —— 手动修正或学习规则命中时会自动积累。';
          this.shapeBox.appendChild(empty);
          return;
        }
        for (const s of shapes) {
          const row = document.createElement('div');
          row.className = 'svi-learned-row';
          const sig = document.createElement('span');
          sig.className = 'svi-learned-stem';
          sig.textContent = s.sig; // 存储层字符串 → textContent (XSS 加固)
          const cnt = document.createElement('span');
          cnt.className = 'svi-learned-hits';
          cnt.textContent = '反色 ' + s.invert + ' / 原样 ' + s.keep + ' · ' + s.hostCount + ' 站';
          const del = document.createElement('button');
          del.className = 'svi-mini-btn danger';
          del.textContent = '移除';
          del.addEventListener('click', (ev) => {
            ev.stopPropagation();
            shapeStore.remove(s.sig);
            this.refreshShapeTable();
          });
          row.append(sig, cnt, del);
          this.shapeBox.appendChild(row);
        }
      } catch (e) { /* ignore */ }
    }

    // v5.5: 元素遮罩诊断行刷新 (与动作区块诊断同理 —— 必须随打开刷新)
    refreshPendingDiag() {
      try {
        const gate = pendingMaskGate();
        if (this.pendingDiag) {
          this.pendingDiag.setText('本站元素遮罩：'
            + (state.flashGuardLevel === 'media'
              ? (gate.armed ? ('已启用（' + gate.reason + '）') : ('未启用（' + gate.reason + '）'))
              : '未启用（当前档位不是「文档黑底 + 元素遮罩」）'));
        }
        if (this.maskStatsDiag) {
          const c = StatsManager.counters || {};
          this.maskStatsDiag.setText('遮罩诊断：本会话已武装 ' + (pendingMask.armed ? '是' : '否')
            + ' · 当前遮住 ' + pendingMask.count + ' 个'
            + ' · 平均遮罩时长 ' + pendingMask.avgMs() + 'ms'
            + ' · 预算超限 ' + (c.maskBudgetExceeded || 0) + ' 次'
            + ' · 失败放行 ' + (c.maskSettleFailures || 0) + ' 次'
            + (runtime.maskPaused ? ' · 本会话已暂停（Esc）' : ''));
        }
      } catch (e) { /* ignore */ }
    }

    buildDataSection() {      const sec = document.createElement('div');
      sec.className = 'svi-modal-section';
      sec.id = 'svi-sec-stats';

      sec.appendChild(SviControls.sectionTitle(t('ui.secDataTitle', '数据管理'), 'save'));

      // 存储后端徽章行
      this.storageBadgeLine = document.createElement('div');
      this.storageBadgeLine.className = 'svi-modal-row';
      sec.appendChild(this.storageBadgeLine);

      // —— 规则文件 ——
      sec.appendChild(SviControls.infoLine('规则文件：站点名单、本站设置、元素规则、学习规则与屏蔽色，可在任意页面之间传递。').row);
      sec.appendChild(SviControls.btnRow([
        { label: '导出规则文件', onClick: () => this.exportRulesFile() },
        { label: '导入并合并', onClick: () => this.importRulesFile(false) },
        { label: '导入并替换', onClick: () => this.importRulesFile(true) },
      ]).row);
      // v4.5: 分发通道 —— 链接拉取合并 (内联输入行; 内容脚本环境的 prompt/confirm 对话框
      // 不可依赖, 且合并本身幂等去重, 直接执行) + 仅学习成果的可分享小包
      sec.appendChild(SviControls.infoLine('规则分发：填入 svi-rules 规则包链接拉取合并（重复条目自动去重，可重复导入）；学习成果包只含修正特征与命中数，可安全分享。').row);
      const packRow = document.createElement('div');
      // v4.6 R5: 手动导入通道明示 (需联网; 脚本自身绝不在启动/扫描路径自动联网)
      sec.appendChild(SviControls.infoLine('以下为手动导入通道：需联网拉取，仅在你点击按钮时执行；脚本不会在启动或扫描时自动联网。').row);
      packRow.className = 'svi-er-form';
      const packInput = document.createElement('input');
      packInput.type = 'text';
      packInput.className = 'svi-modal-text';
      packInput.placeholder = '规则包链接，如 https://example.com/svi-pack.import.json';
      const packBtn = document.createElement('button');
      packBtn.type = 'button';
      packBtn.className = 'svi-mini-btn';
      packBtn.textContent = '从链接导入';
      packBtn.addEventListener('click', () => {
        const url = packInput.value.trim();
        if (!url) { showToast(t('ui.toastRuleUrlRequired', '请先填入规则包链接')); return; }
        this.importRulesFromUrl(url);
      });
      packRow.appendChild(packInput);
      packRow.appendChild(packBtn);
      sec.appendChild(packRow);
      sec.appendChild(SviControls.btnRow([
        { label: '导出学习成果', onClick: () => this.exportLearnedPack() },
      ]).row);

      // —— 全量备份 ——
      sec.appendChild(SviControls.infoLine('全量备份：全部偏好与本地数据的完整存档。').row);
      sec.appendChild(SviControls.btnRow([
        { label: '导出备份', onClick: () => this.exportStorageJson() },
        { label: '导入备份', onClick: () => this.importStorageJson() },
        {
          label: '清空本地数据',
          danger: true,
          onClick: () => {
            if (confirm(t('ui.confirmClearAll', '确认清空全部本地数据吗？\n(学习规则、时间线记忆与偏好将重置, 早期版本遗留键保留)'))) {
              Store.clearNamespace();
              ruleLearner.data = {};
              timelineLearner.data = {};
              this.refreshDataSection();
              showToast(t('ui.toastClearAllDone', '本地数据已清空 (学习数据与时间线已重置)'));
            }
          },
        },
      ]).row);

      // 键管理列表
      this.storageKeysBox = document.createElement('div');
      sec.appendChild(this.storageKeysBox);

      // —— 本地统计 (表格化网格) ——
      const statsSubTitle = document.createElement('div');
      statsSubTitle.className = 'svi-sub-title';
      statsSubTitle.textContent = '本地统计';
      sec.appendChild(statsSubTitle);
      this.statsGrid = document.createElement('div');
      this.statsGrid.className = 'svi-stats-grid';
      sec.appendChild(this.statsGrid);

      sec.appendChild(SviControls.btnRow([
        { label: '复制统计', onClick: () => this.copyStatsJson() },
        { label: '下载统计', onClick: () => this.downloadStatsJson() },
        {
          label: '清空统计',
          danger: true,
          onClick: () => {
            if (confirm(t('ui.confirmClearStats', '确认清空本地统计数据吗？(偏好设置不受影响)'))) {
              StatsManager.clear();
              this.refreshDataSection();
              showToast(t('ui.toastClearStatsDone', '本地统计已清空'));
            }
          },
        },
      ]).row);

      // file:// 访问提示 (一次性, 按需显示)
      this.fileHintLine = SviControls.infoLine('');
      sec.appendChild(this.fileHintLine.row);

      sec.appendChild(SviControls.infoLine('数据仅保存在浏览器本地并支持云同步通道，绝不自动上传；导出完全由你手动触发。').row);

      this.refreshDataSection();
      return sec;
    }

    refreshDataSection() {
      // 后端徽章 (v3.3: 后端名中文呈现)
      if (this.storageBadgeLine) {
        this.storageBadgeLine.textContent = '';
        const label = document.createElement('span');
        label.className = 'svi-modal-label';
        label.textContent = '存储位置';
        const badge = document.createElement('span');
        badge.className = 'svi-backend-badge';
        const names = {
          'chrome-sync': '浏览器云同步',
          'chrome-local': '浏览器本地',
          'gm': '油猴脚本存储',
          'local': '页面本地存储',
          'memory': '临时内存',
        };
        badge.textContent = names[Store.backend] || '浏览器本地';
        this.storageBadgeLine.append(label, badge);
      }
      // 键管理列表 (v3.3: 逻辑名中文呈现, 原键名进悬浮提示)
      if (this.storageKeysBox) {
        this.storageKeysBox.textContent = '';
        const entries = Store.describe();
        if (!entries.length) {
          const empty = document.createElement('div');
          empty.className = 'svi-hint-line';
          empty.textContent = '暂无本地数据';
          this.storageKeysBox.appendChild(empty);
        }
        const KEY_ZH = {
          'svi:prefs': '偏好设置',
          'svi:overrides': '手动覆盖记忆',
          'svi:learned': '学习规则',
          'svi:timeline': '时间线记忆',
          'svi:stats': '本地统计',
        };
        for (const item of entries) {
          const row = document.createElement('div');
          row.className = 'svi-store-key-row';
          const name = document.createElement('span');
          name.className = 'svi-store-key-name';
          name.textContent = KEY_ZH[item.key] || item.key;
          name.title = item.key;
          const size = document.createElement('span');
          size.className = 'svi-store-key-size';
          size.textContent = item.bytes + 'B';
          const del = document.createElement('button');
          del.className = 'svi-mini-btn danger';
          del.textContent = '删除';
          del.addEventListener('click', (e) => {
            e.stopPropagation();
            const logical = item.key.replace(/^svi:/, '');
            Store.remove(logical);
            Store.flush();
            this.refreshDataSection();
            showToast('已删除 ' + (KEY_ZH[item.key] || item.key));
          });
          row.append(name, size, del);
          this.storageKeysBox.appendChild(row);
        }
      }
      // 本地统计 (网格逐项渲染)
      if (this.statsGrid) {
        this.statsGrid.textContent = '';
        for (const entry of StatsManager.statEntries()) {
          const cell = document.createElement('div');
          cell.className = 'svi-stats-cell';
          const label = document.createElement('span');
          label.className = 'svi-stats-label';
          label.textContent = entry.label;
          const value = document.createElement('span');
          value.className = 'svi-stats-value';
          value.textContent = entry.value;
          cell.append(label, value);
          this.statsGrid.appendChild(cell);
        }
      }
      // file:// 提示
      if (this.fileHintLine) {
        let onFile = false;
        try { onFile = location.protocol === 'file:'; } catch (e) { /* ignore */ }
        if (onFile && runtime.fileAccessBlocked) {
          this.fileHintLine.setText('本地文件页面：浏览器需允许油猴访问文件网址，否则文件图片无法分析。');
        } else if (onFile) {
          this.fileHintLine.setText('当前为本地文件页面：已启用兼容模式分析本地图片。');
        } else {
          this.fileHintLine.setText('');
        }
      }
    }

    // ==========================================
    // v3.3 规则文件导出与导入 (文件友好: 站点名单 / 本站设置 / 元素规则 / 学习规则 / 屏蔽色)
    // ==========================================
    exportRulesFile() {
      try {
        const payload = {
          kind: 'svi-rules',
          schema: 1,
          version: SCRIPT_VERSION,
          exportedAt: new Date().toISOString(),
          rules: {
            siteMode: state.siteMode || 'all',
            siteBlacklist: (state.siteBlacklist || []).slice(),
            siteWhitelist: (state.siteWhitelist || []).slice(),
            siteOverrides: JSON.parse(JSON.stringify(state.siteOverrides || {})),
            elementRules: normalizeElementRules(state.elementRules),
            shieldColors: (state.shieldColors || []).slice(),
            bgExcludeSelectors: (state.bgExcludeSelectors || []).slice(),
            learned: JSON.parse(JSON.stringify(ruleLearner.data || {})),
            // v5.3: 形状先验一并导出, 但**只带计数不带 host 名**(脱敏: host 名属浏览痕迹)
            shapes: shapeStore.list().map((s) => ({ sig: s.sig, invert: s.invert, keep: s.keep, hostCount: s.hostCount })),
          },
        };
        if (downloadJsonFile('svi-rules-' + new Date().toISOString().slice(0, 10) + '.json', payload)) {
          showToast('规则文件已开始下载');
        } else {
          showToast('导出失败');
        }
      } catch (e) {
        showToast('导出失败: ' + e.message);
      }
    }

    // v4.5: 从链接拉取 svi-rules 规则包并合并 (分发订阅通道; GM 通道绕开页面 CSP)。
    // 合并幂等去重 → 直接执行, 不经 confirm (内容脚本对话框不可依赖)。
    // 允许 https 或环回 http (本地 http-server 网关工作流)。
    async importRulesFromUrl(url) {
      const target = String(url || '').trim();
      const okUrl = /^(https:\/\/\S+|http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/\S+)/i.test(target);
      if (!okUrl) { showToast(t('ui.toastRuleUrlInvalid', '请填入 https:// 规则包链接（本地调试允许 127.0.0.1/localhost）')); return; }
      showToast(t('ui.toastRuleFetching', '正在拉取规则包…'));
      try {
        const text = await gmFetchText(target);
        let parsed;
        try { parsed = JSON.parse(text); } catch (e) { showToast(t('ui.toastRuleBadJson', '导入失败: 不是有效 JSON')); return; }
        const rules = (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? (parsed.rules || parsed) : null;
        if (!rules || typeof rules !== 'object' || Array.isArray(rules)) { showToast(t('ui.toastRuleBadPack', '导入失败: 不是有效的规则包')); return; }
        this.applyRulesPayload(rules, false);
        showToast(t('ui.toastRuleMerged', '规则包已合并导入'));
      } catch (e) {
        showToast(t('ui.toastImportFailMsg', '导入失败: ' + e.message, { msg: e.message }));
      }
    }

    // v4.5: 仅导出学习成果 (Alt+点击修正积累) —— 隐私安全小包, 只含 host/特征/动作/命中数
    exportLearnedPack() {
      try {
        const learned = JSON.parse(JSON.stringify(ruleLearner.data || {}));
        if (!Object.keys(learned).length) { showToast('暂无学习成果 (Alt+点击修正积累后可导出)'); return; }
        const payload = {
          kind: 'svi-rules',
          schema: 1,
          version: SCRIPT_VERSION,
          exportedAt: new Date().toISOString(),
          rules: { learned },
        };
        if (downloadJsonFile('svi-learned-pack-' + new Date().toISOString().slice(0, 10) + '.json', payload)) {
          showToast('学习成果包已开始下载');
        } else {
          showToast('导出失败');
        }
      } catch (e) {
        showToast('导出失败: ' + e.message);
      }
    }

    importRulesFile(replace) {
      pickJsonFile((parsed) => {
        try {
          const rules = (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? (parsed.rules || parsed) : null;
          if (!rules || typeof rules !== 'object' || Array.isArray(rules)) {
            showToast('导入失败: 不是有效的规则文件');
            return;
          }
          const msg = replace
            ? '确认用文件中的规则整体替换当前规则吗？\n(文件中包含的各类规则将被覆盖, 文件中未包含的保持不变)'
            : '确认将文件中的规则合并进当前规则吗？\n(重复条目自动去重, 站点设置以文件为准, 学习规则保留命中更高者)';
          // v5.3: 合并预览 —— 先干跑一次算出"将合并多少条 / 其中多少条与本机冲突"
          let preview = '';
          try {
            if (!replace && rules && rules.learned && typeof rules.learned === 'object') {
              let conflicts = 0;
              let total = 0;
              for (const h of Object.keys(rules.learned)) {
                const inc = rules.learned[h];
                if (!inc || !Array.isArray(inc.rules)) continue;
                const local = (ruleLearner.data[h] && ruleLearner.data[h].rules) || [];
                const dry = mergeRulesInto(local, inc.rules);
                conflicts += dry.conflicts;
                total += inc.rules.length;
              }
              if (total) {
                preview = '\n\n将合并 ' + total + ' 条学习规则，其中 ' + conflicts
                  + ' 条与本机方向冲突（冲突时保留命中数更高的一方，不累加）。';
              }
            }
          } catch (e) { /* ignore */ }
          if (!confirm(msg + preview)) return;
          this.applyRulesPayload(rules, replace === true);
          showToast(replace ? '规则已替换导入' : '规则已合并导入');
        } catch (e) {
          showToast('导入失败: ' + e.message);
        }
      }, () => showToast('导入失败: 文件读取或解析错误'));
    }

    // 规则载荷应用 (replace=true: 逐组覆盖文件中包含的组; false: 合并去重)
    applyRulesPayload(rules, replace) {
      const has = (k) => rules[k] !== undefined;
      const strList = (v) => (Array.isArray(v) ? v.filter((s) => typeof s === 'string' && s.trim()) : null);
      const uniq = (list) => {
        const seen = new Set<any>();
        const out = [];
        for (const item of list) {
          const k = JSON.stringify(item);
          if (!seen.has(k)) { seen.add(k); out.push(item); }
        }
        return out;
      };
      const sanitizeLearned = (src) => {
        const out = {};
        if (!src || typeof src !== 'object' || Array.isArray(src)) return out;
        for (const host of Object.keys(src)) {
          const hd = src[host];
          const list = hd && Array.isArray(hd.rules) ? hd.rules : [];
          const clean = [];
          for (const r of list) {
            if (!r || typeof r.stem !== 'string' || !r.stem) continue;
            clean.push({
              stem: r.stem,
              action: r.action === 'protect' ? 'protect' : 'invert',
              hits: Math.max(0, Math.round(Number(r.hits) || 0)),
              lastAt: Number(r.lastAt) || 0,
            });
          }
          if (clean.length) out[host] = { rules: clean.slice(-100) };
        }
        return out;
      };
      const mergeLearned = (inc) => {        for (const host of Object.keys(inc)) {
          const hd = ruleLearner._hostData(host);
          // v5.3: 合并逻辑抽为纯函数 mergeRulesInto (单测契约) —— 语义与 v4.5 一致:
          // 一致取 hits 大者(不累加), 冲突保留 hits 高者, 相等留本地。行为零变化。
          hd.rules = mergeRulesInto(hd.rules, inc[host].rules).rules;
          if (hd.rules.length > 100) {
            hd.rules.sort((a, b) => (a.lastAt || 0) - (b.lastAt || 0));
            hd.rules = hd.rules.slice(-100);
          }
        }
        ruleLearner.persist();
      };

      // v5.3: 形状先验合并 —— 计数取 **max**(不累加), 理由与规则合并相同:
      // 累加会让一份分享的规则包变成权重放大器 (反复导入即可刷高先验强度)。
      // 导出侧已脱敏 (不带 host 名), 因此导入侧不还原 host 集合, 只取计数。
      const mergeShapes = (inc) => {
        if (!Array.isArray(inc)) return;
        try {
          const d = shapeStore.load();
          for (const s of inc) {
            if (!s || !s.sig) continue;
            const rec = (d[s.sig] && typeof d[s.sig] === 'object') ? d[s.sig] : { invert: 0, keep: 0, hosts: {} };
            if (!rec.hosts || typeof rec.hosts !== 'object') rec.hosts = {};
            rec.invert = Math.max(rec.invert || 0, Number(s.invert) || 0);
            rec.keep = Math.max(rec.keep || 0, Number(s.keep) || 0);
            rec.at = Date.now();
            d[s.sig] = rec;
          }
          const keys = Object.keys(d);
          if (keys.length > SHAPE_MAX) {
            keys.sort((a, b) => (d[a].at || 0) - (d[b].at || 0));
            for (const k of keys.slice(0, keys.length - SHAPE_MAX)) delete d[k];
          }
          shapeStore.persist();
        } catch (e) { /* ignore */ }
      };

      if (replace) {
        if (has('siteMode') && ['all', 'blacklist', 'whitelist'].indexOf(rules.siteMode) !== -1) state.siteMode = rules.siteMode;
        const bl = strList(rules.siteBlacklist);
        if (bl) state.siteBlacklist = uniq(bl);
        const wl = strList(rules.siteWhitelist);
        if (wl) state.siteWhitelist = uniq(wl);
        if (has('siteOverrides') && rules.siteOverrides && typeof rules.siteOverrides === 'object' && !Array.isArray(rules.siteOverrides)) {
          state.siteOverrides = {};
          for (const p of Object.keys(rules.siteOverrides)) {
            const inc = rules.siteOverrides[p];
            if (inc && typeof inc === 'object' && !Array.isArray(inc)) state.siteOverrides[p] = Object.assign({}, inc);
          }
        }
        if (has('elementRules')) state.elementRules = normalizeElementRules(rules.elementRules);
        const sc = strList(rules.shieldColors);
        if (sc) state.shieldColors = uniq(sc.filter((c) => /^#[0-9a-fA-F]{6}$/.test(c)));
        const be = strList(rules.bgExcludeSelectors);
        if (be) state.bgExcludeSelectors = uniq(be);
        if (has('learned')) ruleLearner.data = sanitizeLearned(rules.learned);
      } else {
        state.siteBlacklist = uniq((state.siteBlacklist || []).concat(strList(rules.siteBlacklist) || []));
        state.siteWhitelist = uniq((state.siteWhitelist || []).concat(strList(rules.siteWhitelist) || []));
        if (rules.siteOverrides && typeof rules.siteOverrides === 'object' && !Array.isArray(rules.siteOverrides)) {
          for (const p of Object.keys(rules.siteOverrides)) {
            const inc = rules.siteOverrides[p];
            if (!inc || typeof inc !== 'object' || Array.isArray(inc)) continue;
            state.siteOverrides[p] = Object.assign({}, state.siteOverrides[p] || {}, inc);
          }
        }
        state.elementRules = normalizeElementRules((state.elementRules || []).concat(Array.isArray(rules.elementRules) ? rules.elementRules : []));
        state.shieldColors = uniq((state.shieldColors || []).concat((strList(rules.shieldColors) || []).filter((c) => /^#[0-9a-fA-F]{6}$/.test(c))));
        state.bgExcludeSelectors = uniq((state.bgExcludeSelectors || []).concat(strList(rules.bgExcludeSelectors) || []));
        mergeLearned(sanitizeLearned(rules.learned));
        mergeShapes(rules.shapes); // v5.3: 形状先验合并 (计数取 max, 理由与规则同 —— 累加即权重放大器)
      }

      savePrefs();
      // 全链生效: 决策缓存重扫 + 滤镜样式 + 背景替换重评 + 区块刷新
      window.__svi_image_engine?.clearCacheAndRescan();
      updateImageFilterCss();
      try {
        applyPageDarkForSite(getSiteProfile().bgReplace === true);
      } catch (e) { /* ignore */ }
      this.refreshSiteSection();
      this.refreshElementRules();
      this.refreshSmartSection();
      this.refreshDataSection();
      this.refreshShieldSection();
      this.syncVisuals();
    }

    exportStorageJson() {
      const payload = { schema: 1, exportedAt: new Date().toISOString(), version: SCRIPT_VERSION, store: Store.exportAll() };
      if (downloadJsonFile('svi-storage-' + new Date().toISOString().slice(0, 10) + '.json', payload)) {
        showToast(t('ui.toastBackupDownloaded', '备份文件已开始下载'));
      } else {
        showToast(t('ui.toastExportFail', '导出失败'));
      }
    }

    importStorageJson() {
      pickJsonFile((parsed) => {
        try {
          const payload = parsed && parsed.store ? parsed.store : parsed;
          const n = Store.importAll(payload);
          Store.flush();
          this.refreshDataSection();
          showToast(t('ui.toastBackupImported', '已导入 ' + n + ' 个数据项 (部分需刷新页面后生效)', { count: n }));
        } catch (e) {
          showToast(t('ui.toastBackupBad', '导入失败: 文件内容不是有效的备份数据'));
        }
      }, () => showToast(t('ui.toastImportReadErr', '导入失败: 文件读取或解析错误')));
    }

    // ==========================================
    // v2.0 模态区块: 站点与规则 (v3.3: 并入元素级规则与学习规则子块)
    // ==========================================
    buildSiteSection() {
      const sec = document.createElement('div');
      sec.className = 'svi-modal-section';
      sec.id = 'svi-sec-site';

      const secTitle = SviControls.sectionTitle(t('ui.secSiteCapTitle', '站点能力'), 'globe');
      const siteHostSpan = document.createElement('span');
      siteHostSpan.id = 'svi-site-host';
      siteHostSpan.style.cssText = 'font-size:10px; color:var(--svi-text-dim);';
      secTitle.appendChild(siteHostSpan);
      sec.appendChild(secTitle);

      const host = profileKey();
      const getOv = () => (state.siteOverrides[host] || (state.siteOverrides[host] = {}));
      this.siteRowSyncs = [];

      // v4.0: 能力卡片取代旧四个本站开关 —— 三态循环 (跟随全局→强制开→强制关), 点击热生效
      sec.appendChild(this.buildCapabilityCards());

      // 本站图片特效模式 (跟随全局或单独指定; 「跟随全局」删除覆盖键)
      const siteFxRow = SviControls.selectRow('本站图片特效', '仅作用于当前站点的图片特效模式',
        [{ v: '', label: '跟随全局', describe: '使用图片反色区块中设置的全局特效模式。' }].concat(
          IMG_FX_MODES.map((m) => ({ v: m.v, label: m.label, describe: m.describe + '仅本站生效。' }))
        ),
        () => (getOv().imgFxMode || ''),
        (v) => {
          if (v) {
            getOv().imgFxMode = v;
          } else {
            delete getOv().imgFxMode;
          }
          savePrefs();
          window.__svi_image_engine?.clearCacheAndRescan();
        });
      sec.appendChild(siteFxRow.row);
      this.siteRowSyncs.push(siteFxRow.sync);

      // —— 元素级规则 (v3.3: 站点黑白名单之外的精细控制) ——
      //   v6.4 R2b: 由 listEditor 控件承载 (此前是本区块手写的表单 + 列表刷新两处 DOM)。
      //   形状 (字段顺序 / 文案 / 只读行的分段) 与设置页**同一份声明**, 行为由调用点注入。
      const erCtl = SviControls.listEditor(
        '元素级规则',
        '按元素特征强制反色或保持原色，优先于自动判断与学习规则',
        {
          formCls: 'svi-er-form',
          addLabel: '添加规则',
          emptyText: '暂无元素规则 —— 添加后对匹配元素强制生效。',
          getList: () => (Array.isArray(state.elementRules) ? state.elementRules : []),
          fields: [
            { key: 'scope', kind: 'select', value: 'site', options: [['site', '本站'], ['all', '全部站点']] },
            { key: 'action', kind: 'select', value: 'invert', options: [['invert', '强制反色'], ['protect', '保持原色'], ['recolor', '局部改色']] },
            { key: 'selector', kind: 'text', placeholder: '元素特征，如 .ad-banner' },
          ],
          display: [
            { key: 'pattern', cls: 'svi-learned-action', alias: { '*': '全部站点' } },
            { key: 'selector', cls: 'svi-learned-stem', titleKey: 'selector' },
            { key: 'action', cls: 'svi-learned-action', alias: { invert: '反色', protect: '保护', recolor: '改色' }, aliasCls: { protect: 'protect', recolor: 'recolor' } },
          ],
          onAdd: (values) => {
            const selector = String(values.selector || '').trim();
            if (!selector) {
              showToast('请先填写元素特征');
              return false;
            }
            const pattern = values.scope === 'all' ? '*' : host;
            const action = values.action === 'protect' ? 'protect' : (values.action === 'recolor' ? 'recolor' : 'invert');
            const list = Array.isArray(state.elementRules) ? state.elementRules : (state.elementRules = []);
            if (list.some((r) => r && r.pattern === pattern && r.selector === selector && r.action === action)) {
              showToast('该元素规则已存在');
              return false;
            }
            list.push({ id: hash32(pattern + '|' + selector + '|' + action + '|' + Date.now()), pattern, selector, action, note: '', createdAt: Date.now() });
            if (list.length > 200) state.elementRules = list.slice(-200);
            savePrefs();
            window.__svi_image_engine?.clearCacheAndRescan();
            try {
              const bgEng = window.__svi && window.__svi.engines ? window.__svi.engines.bgImage : null;
              if (bgEng && typeof bgEng.sweep === 'function') bgEng.sweep();
            } catch (e) { /* ignore */ }
            showToast('元素规则已添加');
            return true;
          },
          onRemove: (idx) => {
            const list = Array.isArray(state.elementRules) ? state.elementRules : [];
            list.splice(idx, 1);
            savePrefs();
            window.__svi_image_engine?.clearCacheAndRescan();
            try {
              const bgEng = window.__svi && window.__svi.engines ? window.__svi.engines.bgImage : null;
              if (bgEng && typeof bgEng.sweep === 'function') bgEng.sweep();
            } catch (e) { /* ignore */ }
          },
        });
      this.elementRulesCtl = erCtl;
      sec.appendChild(erCtl.row);

      // —— 学习规则 (v3.3 由独立「智能」区块并入; v4.0 站点名单移入全局页签) ——
      const learnTitle = document.createElement('div');
      learnTitle.className = 'svi-sub-title';
      learnTitle.textContent = '学习规则';
      sec.appendChild(learnTitle);

      const seedRow = SviControls.toggleRow('内置种子规则', '内置站点规则库作为兜底层，学习规则优先于它',
        () => state.rulesEnabled === true,
        (v) => {
          state.rulesEnabled = v;
          savePrefs();
        });
      sec.appendChild(seedRow.row);
      this.siteRowSyncs.push(seedRow.sync);

      const learnRow = SviControls.sliderRow('学习命中阈值', '同一特征手动修正达此次数后自动生效', () => state.learnHits, (n) => {
        state.learnHits = Math.round(n);
        savePrefs();
      }, 2, 6, 1, '次');
      sec.appendChild(learnRow.row);
      this.siteRowSyncs.push(learnRow.sync);

      sec.appendChild(SviControls.infoLine('本站已学习规则（Alt+点击修正积累）：').row);

      this.smartRulesBox = document.createElement('div');
      sec.appendChild(this.smartRulesBox);

      this.smartHint = SviControls.infoLine('');
      sec.appendChild(this.smartHint.row);
      this.refreshSmartSection();

      // 内置规则摘要
      this.ruleSummary = document.createElement('div');
      this.ruleSummary.className = 'svi-hint-line';
      sec.appendChild(this.ruleSummary);

      // 重扫本页背景按钮
      const rescanBtns = SviControls.btnRow([{
        icon: 'refresh', label: '重扫本页背景',
        onClick: () => {
          const engine = window.__svi && window.__svi.engines ? window.__svi.engines.bgReplace : null;
          if (engine && engine.active) {
            engine.rescan();
            showToast(t('ui.toastBgRescan', '已重扫本页背景'));
          } else {
            showToast(t('ui.toastBgNotOn', '背景替换未开启'));
          }
        },
      }]);
      sec.appendChild(rescanBtns.row);

      return sec;
    }

    // v3.3 元素级规则列表刷新 —— v6.4 R2b 起由 listEditor 控件自持渲染
    //   (只读行的分段形状与设置页同一份声明; 存储层字符串一律 textContent, XSS 加固不变)
    refreshElementRules() {
      if (this.elementRulesCtl) this.elementRulesCtl.sync();
    }

    refreshSiteSection() {
      const host = profileKey();
      const profile = getSiteProfile();
      const hostEl = document.getElementById('svi-site-host');
      if (hostEl) hostEl.textContent = '当前站点: ' + host;
      for (const s of this.siteRowSyncs || []) {
        try { s(); } catch (e) { /* ignore */ }
      }
      if (this.ruleSummary) {
        const r = profile.builtin;
        const ovNote = profile.overridePattern ? ' · 已应用本站自定义覆盖' : '';
        if (r) {
          this.ruleSummary.textContent = '';
          const b = document.createElement('b');
          b.textContent = r.name;
          // v6.4 R2d: 文本片段走 h('span', {text}) 而不是 createTextNode —— 面板侧的文本拼装
          //   统一到同一个构造点 (createTextNode 只在 h 内部出现一次), 少一类桩差异。
          this.ruleSummary.append(
            SviControls.h('span', { text: '内置规则: ' }),
            b,
            SviControls.h('span', { text: ` · 保护选择器 ${r.protect.length} · 强制反色 ${r.forceInvert.length} · 背景图选择器 ${r.bgImageSelectors.length}${ovNote}` })
          );
        } else {
          this.ruleSummary.textContent = `内置规则: 无 (通用智能检测)${ovNote}`;
        }
      }
    }

    // ==========================================
    // v2.0 模态区块: 原色屏蔽 (经 SviControls 控件库重建)
    // ==========================================
    buildShieldSection() {
      const sec = SviControls.section(t('ui.secShieldTitle', '原色屏蔽'), t('ui.secShieldDesc', '这些颜色永不转换'), 'svi-sec-shield');

      // v6.4 R2b: 由 colorList 控件承载 (此前是本区块手写的色卡列表 + 添加表单两处 DOM)。
      //   增 / 删都交回**整份新列表**, 调用点负责落盘与重扫 —— 控件不碰存储。
      const ctl = SviControls.colorList(
        '屏蔽列表',
        '加入列表的原始颜色永不转换，背景替换与图片反色都会跳过，适合保护品牌色与警示色',
        () => (Array.isArray(state.shieldColors) ? state.shieldColors : []),
        (next) => {
          state.shieldColors = next;
          savePrefs();
          window.__svi_image_engine?.clearCacheAndRescan();
        },
        { addLabel: '添加屏蔽颜色', emptyText: '暂无屏蔽颜色' });
      this.shieldCtl = ctl;
      sec.add(ctl);
      return sec.el;
    }

    refreshShieldSection() {
      if (this.shieldCtl) this.shieldCtl.sync();
    }

    // ==========================================
    // v3.1 R3 模态区块: 当前页媒体 (列出/反色/定位被遮挡无法点击的媒体)
    // 列表按需采集 (点击按钮触发, 启动零开销); 行内数据一律 textContent (XSS 加固)
    // ==========================================
    buildMediaSection() {
      const sec = SviControls.section(t('ui.secMediaTitle', '当前页媒体'), t('ui.secMediaDesc', '排查被改动的媒体，并逐项还原或固化规则'), 'svi-sec-media', 'layers');
      this.mediaShownCount = 200;
      this.mediaView = this.mediaView || 'processed'; // v5.2: 默认「已处理」视图

      sec.add(SviControls.btnRow([
        {
          icon: 'image',
          label: t('gallery.openBtn', '打开媒体收集画廊 (Alt+G)'),
          onClick: () => this.openMediaGallery(),
        },
      ]));

      // v5.2 双视图切换 (「全部媒体」= v3.1 原行为, 原样保留不回归)
      sec.add(SviControls.btnRow([
        { icon: 'list', label: '已处理', onClick: () => { this.mediaView = 'processed'; this.mediaShownCount = 200; this.refreshMediaSection(); } },
        { icon: 'layers', label: '全部媒体', onClick: () => { this.mediaView = 'all'; this.mediaShownCount = 200; this.refreshMediaSection(); } },
      ]));

      sec.add(SviControls.btnRow([
        {
          icon: 'refresh', label: '采集/刷新列表',
          onClick: () => {
            this.mediaShownCount = 200;
            this.refreshMediaSection();
            showToast(this.mediaView === 'all' ? t('ui.toastMediaCollected', '已采集当前页媒体') : t('ui.toastMediaRefreshed', '已刷新已处理列表'));
          },
        },
        {
          icon: 'undo', label: '全部还原',
          onClick: () => {
            // v5.2: 撤销栈内全部回退 (不触碰手动结论 —— undoEntry 经仲裁, 手动仍占优)
            const n = undoLast(undoMax());
            this.refreshMediaSection();
            showToast(n ? t('ui.toastRestoredCount', '已还原 ' + n + ' 项', { count: n }) : t('ui.toastRestoredNone', '没有可还原的记录'));
          },
        },
        {
          icon: 'block', label: '本站不自动反色图片',
          onClick: () => {
            const ov = (state.siteOverrides = state.siteOverrides || {});
            const key = profileKey();
            const cur = ov[key] && typeof ov[key] === 'object' ? ov[key] : {};
            cur.imageInvert = false;
            ov[key] = cur;
            savePrefs();
            try { window.__svi_image_engine && window.__svi_image_engine.clearCacheAndRescan(); } catch (e) { /* ignore */ }
            showToast(t('ui.toastSiteImgDisabled', '本站已不再自动反色图片（仍可 Alt+点击单独反色）'));
          },
        },
      ]));

      this.mediaListBox = document.createElement('div');
      sec.el.appendChild(this.mediaListBox);

      this.mediaSummary = SviControls.infoLine('');
      sec.add(this.mediaSummary);

      // 首次构建只渲染空态 (惰性采集, 避免启动时全页样式扫描)
      const empty = document.createElement('div');
      empty.className = 'svi-hint-line';
      empty.textContent = '尚未刷新 —— 点上方「采集/刷新列表」列出内容。'
        + '「已处理」= 脚本本次会话改过什么（含原因与一键固化）；「全部媒体」= 页面上有什么。';
      this.mediaListBox.appendChild(empty);
      return sec.el;
    }

    // 媒体状态文本: 已反色 / 原样 / 跳过:原因 (决策快照驱动)
    mediaStateText(el) {
      try {
        if (el.getAttribute('data-svi-fx') && el.getAttribute('data-svi-fx-off') !== 'true') return '已反色 (特效)';
        if (el.getAttribute('data-svi-fx-off') === 'true') return '已还原 (杀停)';
        if (el.getAttribute('data-svi-inverted') === 'true') return '已反色';
        if (el.getAttribute('data-svi-bginv') === 'true') return '已反色';
        if (el.dataset && el.dataset.sviPoster === 'light' && !el.classList.contains('svi-playing')) return '已反色 (海报)';
        const src = getMediaSrc(el);
        const engine = window.__svi_image_engine;
        const d = (src && engine) ? engine.decisionBySrc.get(src) : null;
        if (d && d.verdict === 'skip') return '跳过:' + (SKIP_REASON_ZH[d.reason] || d.reason);
        if (d && d.verdict === 'keep' && d.reason === 'masked-dark') return '原样 (遮罩已暗)'; // v4.6: 遮罩上下文否决可审计
        if (d && d.verdict === 'keep') return '原样';
        if (el.hasAttribute && el.hasAttribute('data-svi-failed')) return '分析失败 (待重试)';
        return '未处理';
      } catch (e) {
        return '未知';
      }
    }

    // 采集当前页媒体 (预算 400): img/video/canvas/svg/image/input-image + 背景图元素 + Shadow DOM
    collectPageMedia(budget) {
      const cap = budget || 400;
      const seen = new Set<any>();
      const out = [];
      const push = (el, type) => {
        try {
          if (!el || el.nodeType !== 1 || seen.has(el) || out.length >= cap) return;
          seen.add(el);
          out.push({ el, type });
        } catch (e) { /* ignore */ }
      };
      try {
        const root = document.body || document.documentElement;
        if (!root || !root.querySelectorAll) return out;
        root.querySelectorAll('img, video, canvas, svg, image, input[type="image" i]').forEach((el) => {
          push(el, String(el.tagName).toLowerCase());
        });
        root.querySelectorAll('[data-svi-bginv]').forEach((el) => push(el, 'bg'));
        // 背景图候选: 复用 BgImageEngine 的候选选择器 + 计算样式确认
        // (样式扫描有界: 最多检 1500 个候选, 对齐 BgImageEngine 的 sweep 预算)
        const bgEng = window.__svi && window.__svi.engines ? window.__svi.engines.bgImage : null;
        if (bgEng && typeof bgEng.candidateSelector === 'function') {
          try {
            const styleScanCap = 1500;
            let styleScanned = 0;
            root.querySelectorAll(bgEng.candidateSelector()).forEach((el) => {
              if (el.nodeType !== 1) return;
              if (styleScanned >= styleScanCap || out.length >= cap) return;
              styleScanned++;
              let bg = '';
              try { bg = window.getComputedStyle(el).backgroundImage || ''; } catch (e) { return; }
              if (bg && bg.indexOf('url(') !== -1) push(el, 'bg');
            });
          } catch (e) { /* ignore */ }
        }
        ShadowDomRegistry.forEachRoot((sr) => {
          try {
            sr.querySelectorAll('img, video, canvas, svg, image, input[type="image" i]').forEach((el) => {
              push(el, String(el.tagName).toLowerCase());
            });
          } catch (e) { /* ignore */ }
        });
      } catch (e) { /* ignore */ }
      return out;
    }

    buildMediaRow(item) {
      const el = item.el;
      const row = document.createElement('div');
      row.className = 'svi-media-row';

      const type = document.createElement('span');
      type.className = 'svi-media-type';
      const TYPE_ZH = { img: '图片', video: '视频', canvas: '画布', svg: '矢量图', image: '矢量图', input: '输入图', bg: '背景图' };
      type.textContent = TYPE_ZH[item.type] || item.type;

      const size = mediaClientSize(el);
      let src = '';
      try { src = getMediaSrc(el) || ''; } catch (e) { src = ''; }
      if (!src && el.getAttribute) {
        try { src = (el.getAttribute('style') || '').slice(0, 60); } catch (e) { src = ''; }
      }
      src = String(src).replace(/^data:[^,]*/, 'data:…');
      if (src.length > 36) src = src.slice(0, 36) + '…';

      const meta = document.createElement('span');
      meta.className = 'svi-media-meta';
      meta.textContent = size[0] + '×' + size[1] + ' · ' + src; // URL/样式来自页面 → textContent (XSS 加固)

      const stateText = this.mediaStateText(el);
      const state = document.createElement('span');
      state.className = 'svi-media-state'
        + (stateText.indexOf('已反色') === 0 ? ' inverted' : '')
        + (stateText.indexOf('跳过') === 0 ? ' skipped' : '');
      state.textContent = stateText;

      const actions = document.createElement('span');
      actions.className = 'svi-media-actions';
      const toggleBtn = document.createElement('button');
      toggleBtn.className = 'svi-mini-btn';
      toggleBtn.textContent = stateText.indexOf('已反色') === 0 ? '复原' : '反色';
      toggleBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const engine = window.__svi_image_engine;
        if (engine && engine.toggleMediaOverride(el)) {
          this.refreshMediaSection();
        } else {
          showToast(t('ui.toastMediaNoToggle', '该媒体暂不支持切换 (可尝试 定位 后 Alt+点击)'));
        }
      });
      const locateBtn = document.createElement('button');
      locateBtn.className = 'svi-mini-btn';
      locateBtn.textContent = '定位';
      locateBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        this.locateMedia(el);
      });
      actions.append(toggleBtn, locateBtn);

      row.append(type, meta, state, actions);
      row._sviTarget = el; // 调试/测试句柄 (JS 属性, 非 DOM 特性, 不入序列化)
      return row;
    }

    refreshMediaSection() {
      if (!this.mediaListBox) return;
      // v5.2: 双视图路由 —— 「已处理」(默认) / 「全部媒体」(v3.1 原行为)
      if (this.mediaView === 'processed') { this.refreshProcessedSection(); return; }
      this.mediaListBox.textContent = '';
      const items = this.collectPageMedia(400);
      if (!items.length) {
        const empty = document.createElement('div');
        empty.className = 'svi-hint-line';
        empty.textContent = '本页未检测到媒体元素。';
        this.mediaListBox.appendChild(empty);
        if (this.mediaSummary) this.mediaSummary.setText('共 0 个媒体');
        return;
      }
      const shown = items.slice(0, Math.max(1, this.mediaShownCount || 200));
      for (const item of shown) {
        this.mediaListBox.appendChild(this.buildMediaRow(item));
      }
      if (items.length > shown.length) {
        const moreBtn = document.createElement('button');
        moreBtn.className = 'svi-mini-btn';
        moreBtn.textContent = '加载更多 (剩余 ' + (items.length - shown.length) + ' 个)';
        moreBtn.addEventListener('click', () => {
          this.mediaShownCount += 200;
          this.refreshMediaSection();
        });
        this.mediaListBox.appendChild(moreBtn);
      }
      if (this.mediaSummary) {
        this.mediaSummary.setText('共 ' + items.length + ' 个媒体' + (items.length > shown.length ? ' (已显示前 ' + shown.length + ' 个)' : '') + ' · 状态随决策实时变化');
      }
    }

    // ==========================================
    // v5.2「已处理」视图 (任务 v5-2 R3 / R4)
    //   与「全部媒体」的本质区别: 这里列的是"脚本本次会话改了什么", 不是"页面上有什么"。
    //   每项可 切换(反退) / 定位 / 固化规则 —— 用户不必回到页面上寻找出问题的那张图。
    // ==========================================
    refreshProcessedSection() {
      if (!this.mediaListBox) return;
      this.mediaListBox.textContent = '';
      processedLog.prune();
      // v5.2: 复检改判的条目在 5s 内置顶 (让"脚本自己发现反错了"这件事可见)
      const now = Date.now();
      const items = processedLog.items.slice().reverse(); // 时间倒序 (最新在上)
      items.sort((a, b) => {
        const ra = (a.rechecked && now - (a.recheckedAt || 0) < 5000) ? 1 : 0;
        const rb = (b.rechecked && now - (b.recheckedAt || 0) < 5000) ? 1 : 0;
        return rb - ra; // 稳定排序: 同组保持时间倒序
      });
      if (!items.length) {
        const empty = document.createElement('div');
        empty.className = 'svi-hint-line';
        empty.textContent = '本次会话尚未处理任何元素。脚本自动处理、Alt+点击、Alt+Shift+点击（屏蔽）、Alt+M（遮罩）都会出现在这里。';
        this.mediaListBox.appendChild(empty);
        if (this.mediaSummary) this.mediaSummary.setText('已处理 0 项 · 可撤销 ' + undoStack.items.length + ' 项');
        return;
      }
      const shown = items.slice(0, Math.max(1, this.mediaShownCount || 200));
      for (const e of shown) this.mediaListBox.appendChild(this.buildProcessedRow(e));
      if (items.length > shown.length) {
        const moreBtn = document.createElement('button');
        moreBtn.className = 'svi-mini-btn';
        moreBtn.textContent = '加载更多 (剩余 ' + (items.length - shown.length) + ' 项)';
        moreBtn.addEventListener('click', () => {
          this.mediaShownCount += 200;
          this.refreshProcessedSection();
        });
        this.mediaListBox.appendChild(moreBtn);
      }
      if (this.mediaSummary) {
        this.mediaSummary.setText('已处理 ' + items.length + ' 项 · 可撤销 ' + undoStack.items.length + ' 项'
          + (items.length > shown.length ? ' (已显示前 ' + shown.length + ' 项)' : '')
          + ' · 「固化」= 写成本站规则立即生效');
      }
    }

    buildProcessedRow(entry) {
      const el = entry.el;
      const row = document.createElement('div');
      row.className = 'svi-media-row';

      const ACT_ZH = {
        invert: '反色', bgInvert: '背景反色', hide: '屏蔽', mask: '遮罩', dim: '压暗',
        keep: '保持', peek: '悬停复原',
      };
      const type = document.createElement('span');
      type.className = 'svi-media-type';
      type.textContent = ACT_ZH[entry.actionId] || entry.actionId || '—';

      let src = String(entry.src || '').replace(/^data:[^,]*/, 'data:…');
      if (src.length > 26) src = src.slice(0, 26) + '…';
      let when = '';
      try { when = new Date(entry.at).toLocaleTimeString(); } catch (e) { when = ''; }

      const meta = document.createElement('span');
      meta.className = 'svi-media-meta';
      // 选择器与 URL 均来自页面 → textContent (XSS 加固, 绝不 innerHTML)
      meta.textContent = (entry.stem || '(无可用选择器)') + ' · ' + when + (src ? ' · ' + src : '');

      const state = document.createElement('span');
      state.className = 'svi-media-state';
      const rzh = REASON_ZH[entry.reason] || entry.reason || '未知';
      const rechecked = entry.rechecked && (Date.now() - (entry.recheckedAt || 0)) < 5000;
      state.textContent = rechecked ? ('已复检改判 · 原为 ' + rzh) : rzh;

      const actions = document.createElement('span');
      actions.className = 'svi-media-actions';

      const undoBtn = document.createElement('button');
      undoBtn.className = 'svi-mini-btn';
      undoBtn.textContent = '还原';
      undoBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        undoEntry(entry); // 与 Alt+Z 同一路径 (反事实回退, 手动结论仍占优)
        const i = processedLog.items.indexOf(entry);
        if (i >= 0) processedLog.items.splice(i, 1);
        const j = undoStack.items.indexOf(entry);
        if (j >= 0) undoStack.items.splice(j, 1);
        this.refreshProcessedSection();
      });

      const locateBtn = document.createElement('button');
      locateBtn.className = 'svi-mini-btn';
      locateBtn.textContent = '定位';
      locateBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        this.locateMedia(el);
      });

      const fixBtn = document.createElement('button');
      fixBtn.className = 'svi-mini-btn';
      fixBtn.textContent = '固化';
      fixBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        this.fixRuleFor(entry);
      });

      actions.append(undoBtn, locateBtn, fixBtn);
      row.append(type, meta, state, actions);
      row._sviTarget = el;
      return row;
    }

    // 固化: 把这次处理的结论写成本站规则并**立即生效** (hits 直接抬到 learnHits, 不必再点 2 次)
    fixRuleFor(entry) {
      try {
        const el = entry.el;
        if (!el || !el.isConnected) { showToast(t('ui.toastPinDisconnected', '该元素已不在页面上，无法固化')); return; }
        const action = entry.actionId === 'hide' ? 'hide' : (entry.actionId === 'mask' ? 'mask' : 'protect');
        const rule = ruleLearner.record(profileKey(), el, action, true);
        if (!rule) { showToast(t('ui.toastPinNoSelector', '固化失败：该元素没有可用的选择器')); return; }
        const label = { hide: '永久屏蔽', mask: '遮罩', protect: '永不反色' }[action] || action;
        showToast(t('ui.toastPinOk', '已固化「' + label + '」· 立即生效（可在 本站规则 里删除）', { label }));
        this.refreshProcessedSection();
      } catch (e) {
        showToast(t('ui.toastPinFail', '固化失败'));
      }
    }

    // 定位: scrollIntoView 居中 + 1.2s 描边闪烁 (仅 outline, 绝不改布局)
    locateMedia(el) {
      try {
        if (!el || el.nodeType !== 1) return;
        if (typeof el.scrollIntoView === 'function') {
          el.scrollIntoView({ block: 'center', behavior: 'smooth' });
        }
        el.classList.add('svi-locate-flash');
        setTimeout(() => {
          try { el.classList.remove('svi-locate-flash'); } catch (e) { /* ignore */ }
        }, 1200);
      } catch (e) { /* ignore */ }
    }

    async copyStatsJson() {
      const text = JSON.stringify(StatsManager.exportJson(), null, 2);
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(text);
          showToast(t('ui.toastStatsCopied', '统计已复制到剪贴板'));
          return;
        }
        throw new Error('clipboard unavailable');
      } catch (e) {
        try {
          const ta = document.createElement('textarea');
          ta.value = text;
          document.body.appendChild(ta);
          ta.select();
          document.execCommand('copy');
          document.body.removeChild(ta);
          showToast(t('ui.toastStatsCopied', '统计已复制到剪贴板'));
        } catch (e2) {
          showToast(t('ui.toastStatsCopyFail', '复制失败, 请使用下载统计'));
        }
      }
    }

    downloadStatsJson() {
      if (downloadJsonFile('svi-stats-' + new Date().toISOString().slice(0, 10) + '.json', StatsManager.exportJson())) {
        showToast(t('ui.toastStatsDownloaded', '统计文件已开始下载'));
      } else {
        showToast(t('ui.toastDownloadFail', '下载失败'));
      }
    }

    openSettingsModal() {
      this.modalMask.classList.add('show');
      this.panel.classList.remove('show');
      if (this.modalControls) this.modalControls.syncAll();
      this.refreshSiteSection();
      this.refreshElementRules();
      this.refreshShieldSection();
      this.refreshDataSection();
      this.refreshSmartSection();
      // v5.3: 元素动作区块的诊断行必须在打开时刷新 —— 否则会停留在构建时的旧值
      // (与 v4.5 修过的"设置行不回显"是同一类缺陷)
      this.refreshActionsSection();
      this.refreshPendingDiag();
      // 当前页媒体列表保持惰性 (设计: 点击「采集/刷新列表」按钮才全页扫描, 打开面板零开销)
      this.updateStatusBadge();
    }

    closeSettingsModal() {
      this.modalMask.classList.remove('show');
    }

    // Step B (R1): 可选 force 参 —— 不传保持"点药丸切换"语义; 传 false = 显式关闭
    //   (关闭按钮 / Esc 路径用), 传 true = 显式打开。既有无参调用点行为不变。
    togglePanel(force?: any) {
      const show = force === undefined ? !this.panel.classList.contains('show') : !!force;
      this.panel.classList.toggle('show', show);
      if (show) {
        this.updateStatusBadge();
      }
    }

    updateStatusBadge() {
      if (!this.statusBadge || !this.stateMachine) return;
      const sm = this.stateMachine;
      const isCors = sm.detector ? sm.detector.isCorsRestricted : true;

      this.dot.className = 'svi-status-dot';
      this.statusBadge.className = 'svi-card-status-badge';

      if (isCors) {
        this.dot.classList.add('cors-warn');
        this.statusBadge.classList.add('yellow');
        this.statusBadge.textContent = '跨域视频手动';
      } else if (state.autoDetect) {
        if (runtime.invertActive) {
          this.dot.classList.add('active-auto');
          this.statusBadge.classList.add('green');
          this.statusBadge.textContent = runtime.userRejectedScene ? '手动反色中' : '智能白底反色中';
        } else {
          this.statusBadge.textContent = runtime.userRejectedScene ? '人工保持原样' : '正常画面感知中';
        }
      } else {
        if (runtime.invertActive) {
          this.dot.classList.add('active-manual');
          this.statusBadge.classList.add('blue');
          this.statusBadge.textContent = '手动反色开启';
        } else {
          this.statusBadge.textContent = '反色已关闭';
        }
      }

      if (this.modalPerf && sm.detector && sm.detector.lastDurationMs > 0) {
        this.modalPerf.textContent = '';
      this.modalPerf.appendChild(SviControls.icon('bolt', '', 'svi-btn-icon'));
      this.modalPerf.appendChild(SviControls.h('span', { text: `探测单次耗时: ~${sm.detector.lastDurationMs.toFixed(3)}ms (极致无感)` }));
      }
    }

    // ===== v4.0: 站点电源 / 页签 / 能力卡片 (全部热生效) =====
    setSitePower(v) {
      const host = profileKey();
      const ov = state.siteOverrides[host] || (state.siteOverrides[host] = {});
      ov.enabled = v;
      savePrefs();
      evaluateSitePower(); // 引擎层热切换 (含胶囊折叠/恢复与重启)
      this.refreshPowerUi();
      this.refreshCapCards();
      this.syncVisuals();
      showToast(v ? t('ui.toastSiteOn', '本站反色已开启 (热生效)') : t('ui.toastSiteOff', '本站反色已停用 (热生效)'));
    }

    // v6.4: 清除本站覆盖（本站三态项全部回到「继承」）。
    // 与面板里把三态项循环回继承时是**同一处状态操作**（`delete state.siteOverrides[host]` +
    // savePrefs + 热应用），故语义不分叉；popup 的「清除本站覆盖」复用它。
    resetSiteOverrides() {
      const host = profileKey();
      let had = false;
      try {
        if (state.siteOverrides && Object.prototype.hasOwnProperty.call(state.siteOverrides, host)) {
          delete state.siteOverrides[host];
          had = true;
        }
      } catch (e) { /* ignore */ }
      if (had) {
        savePrefs();
        evaluateSitePower();
        try { updateImageFilterCss(); } catch (e) { /* ignore */ }
        try { window.__svi_image_engine && window.__svi_image_engine.clearCacheAndRescan(); } catch (e) { /* ignore */ }
        this.refreshPowerUi();
        try { this.refreshCapCards(); } catch (e) { /* ignore */ }
        try { this.syncVisuals(); } catch (e) { /* ignore */ }
      }
      return had;
    }

    setSiteOffState(off) {
      this.siteOff = off;
      if (this.root) this.root.classList.toggle('svi-site-off', off);
      try {
        if (this.pill) {
          this.pill.title = off ? '本站反色已停用，点击恢复' : '反色控制面板';
          this.pill.setAttribute('aria-label', off ? '本站反色已停用，点击恢复' : '反色控制面板开关');
        }
      } catch (e) { /* ignore */ }
    }

    refreshPowerUi() {
      let on = true;
      try { on = getSiteProfile().enabled !== false && scheduleActiveNow(); } catch (e) { /* ignore */ }
      if (this.powerSwitch) {
        this.powerSwitch.classList.toggle('on', on);
        this.powerSwitch.setAttribute('aria-checked', on ? 'true' : 'false');
      }
      if (this.powerStatus) {
        let text = on ? '反色运行中 · 关闭立即热生效' : '本站已停用 · 开启立即热生效';
        try {
          if (getSiteProfile().enabled !== false && !scheduleActiveNow()) {
            text = '定时模式: 当前时段已停用 · 可在全局页签调整';
          }
        } catch (e) { /* ignore */ }
        this.powerStatus.textContent = text;
      }
    }

    buildPowerBanner() {
      const banner = document.createElement('div');
      banner.className = 'svi4-power';
      const info = document.createElement('div');
      info.className = 'svi4-power-info';
      const hostEl = document.createElement('div');
      hostEl.className = 'svi4-host';
      let hostStr = '当前站点';
      try { hostStr = profileKey() || '本地文件'; } catch (e) { /* ignore */ }
      hostEl.textContent = hostStr;
      const statusEl = document.createElement('div');
      statusEl.className = 'svi4-power-status';
      this.powerStatus = statusEl;
      info.append(hostEl, statusEl);
      const sw = document.createElement('button');
      sw.className = 'svi4-switch';
      sw.setAttribute('role', 'switch');
      sw.title = '本站电源: 热生效';
      sw.addEventListener('click', () => {
        this.setSitePower(getSiteProfile().enabled === false);
      });
      this.powerSwitch = sw;
      banner.append(info, sw);
      this.refreshPowerUi();
      return banner;
    }

    switchTab(key) {
      this.activeTab = key === 'global' ? 'global' : 'site';
      if (this.sitePanelEl && this.globalPanelEl) {
        this.sitePanelEl.style.display = this.activeTab === 'site' ? '' : 'none';
        this.globalPanelEl.style.display = this.activeTab === 'global' ? '' : 'none';
      }
      for (const k of Object.keys(this.tabBtns)) {
        this.tabBtns[k].classList.toggle('active', k === this.activeTab);
      }
    }

    triStateOf(key) {
      let v;
      try { v = (state.siteOverrides[profileKey()] || {})[key]; } catch (e) { /* ignore */ }
      if (v === true) return 'on';
      if (v === false) return 'off';
      return 'inherit';
    }

    buildCapabilityCards() {
      const defs = [
        { key: 'imageInvert', icon: 'image', name: '图片反色' },
        { key: 'videoInvert', icon: 'video', name: '视频反色' },
        { key: 'bgReplace', icon: 'moon', name: '背景替换' },
      ];
      const grid = document.createElement('div');
      grid.className = 'svi4-cards';
      this.capCards = {};
      for (const d of defs) {
        const card = document.createElement('button');
        card.className = 'svi4-card';
        card.title = '点击切换: 跟随全局 → 本站强制开 → 本站强制关 (热生效)';
        // v6.4 R2d: 图标走同一处实现 (SviControls.icon); 图标名不认识时退化为纯文字卡片
        const icon = SviControls.icon(d.icon, '', 'svi4-card-icon') || document.createElement('span');
        const name = document.createElement('span');
        name.className = 'svi4-card-name';
        name.textContent = d.name;
        const stateEl = document.createElement('span');
        stateEl.className = 'svi4-card-state';
        card.append(icon, name, stateEl);
        card.addEventListener('click', () => this.cycleTriState(d.key));
        this.capCards[d.key] = stateEl;
        grid.appendChild(card);
      }
      this.refreshCapCards();
      return grid;
    }

    cycleTriState(key) {
      const host = profileKey();
      const ov = state.siteOverrides[host] || (state.siteOverrides[host] = {});
      const cur = this.triStateOf(key);
      if (cur === 'inherit') ov[key] = true;
      else if (cur === 'on') ov[key] = false;
      else delete ov[key];
      if (!Object.keys(ov).length) delete state.siteOverrides[host];
      savePrefs();
      // 热应用对应引擎 (profile 已随 prefsRevision 重解析)
      try {
        if (key === 'imageInvert') {
          updateImageFilterCss();
          window.__svi_image_engine && window.__svi_image_engine.clearCacheAndRescan();
        } else if (key === 'bgReplace') {
          applyPageDarkForSite(getSiteProfile().bgReplace === true);
        } else if (key === 'videoInvert' && getSiteProfile().videoInvert === false && runtime.invertActive) {
          const hil = window.__svi && window.__svi.engines ? window.__svi.engines.hil : null;
          if (hil) {
            runtime.invertActive = false;
            try {
              const cv = hil.probe && hil.probe.currentVideo;
              if (cv && hil.timeline) hil.timeline.recordEnd(cv);
            } catch (e) { /* ignore */ }
            try {
              const cv2 = hil.probe && hil.probe.currentVideo;
              if (cv2) {
                cv2.style.removeProperty('filter');
                cv2.style.removeProperty('transition');
              }
            } catch (e) { /* ignore */ }
            this.syncVisuals();
          }
        }
      } catch (e) { /* ignore */ }
      this.refreshCapCards();
    }

    refreshCapCards() {
      for (const [key, stateEl] of Object.entries(this.capCards) as [string, any][]) {
        const st = this.triStateOf(key);
        const card = stateEl.parentElement;
        card.classList.remove('st-on', 'st-off');
        let eff = false;
        try {
          const p = getSiteProfile();
          if (key === 'imageInvert') eff = p.imageInvert !== false;
          else if (key === 'videoInvert') eff = p.videoInvert !== false;
          else eff = p.bgReplace === true;
        } catch (e) { /* ignore */ }
        if (st === 'on') {
          card.classList.add('st-on');
          stateEl.textContent = '本站强制开';
        } else if (st === 'off') {
          card.classList.add('st-off');
          stateEl.textContent = '本站强制关';
        } else {
          stateEl.textContent = eff ? '跟随全局 · 开' : '跟随全局 · 关';
        }
      }
    }

    // v4.1: 全局页签的字体与可读性 (全部热生效)
    buildReadabilitySection() {
      const sec = document.createElement('div');
      sec.className = 'svi-modal-section';
      sec.id = 'svi-sec-readability';

      sec.appendChild(SviControls.sectionTitle(t('ui.secTypographyTitle', '字体排版'), 'font'));

      const fontRow = SviControls.toggleRow('字体覆盖', '全站强制使用所选字体，代码块与图标不受影响',
        () => state.fontOverride === true,
        (v) => {
          state.fontOverride = v;
          savePrefs();
          updateFontCss();
        });
      sec.appendChild(fontRow.row);
      this.rowSyncs.push(fontRow.sync);

      const famRow = SviControls.selectRow('字体风格', '字体覆盖开启时使用的字体族',
        [
          { v: 'sans', label: '无衬线', describe: '系统默认无衬线，界面最清晰。' },
          { v: 'serif', label: '衬线', describe: '宋体质感，适合长文阅读。' },
          { v: 'mono', label: '等宽', describe: '等宽字体，代码风格。' },
          { v: 'rounded', label: '圆体', describe: '圆滑字形，柔和护眼。' },
        ],
        () => state.fontFamilyPreset || 'sans',
        (v) => {
          state.fontFamilyPreset = v;
          savePrefs();
          updateFontCss();
        });
      sec.appendChild(famRow.row);
      this.rowSyncs.push(famRow.sync);

      const strokeRow = SviControls.sliderRow('文字描边', '给正文文字加细描边提升对比，0 为关闭',
        () => state.textStroke,
        (n) => {
          state.textStroke = n;
          savePrefs();
          updateFontCss();
        }, 0, 1, 0.05, 'px');
      sec.appendChild(strokeRow.row);
      this.rowSyncs.push(strokeRow.sync);

      return sec;
    }

    // v4.2 P1/P2: 全局页签的动态主题调节 (桶配色生成参数; 变更立即重扫热生效)
    buildDynamicThemeSection() {
      const sec = document.createElement('div');
      sec.className = 'svi-modal-section';
      sec.id = 'svi-sec-dynamic';

      sec.appendChild(SviControls.sectionTitle(t('ui.secThemeTitle', '动态主题'), 'moon'));

      sec.appendChild(SviControls.infoLine('作用于背景替换引擎的生成配色 (非滤镜路径)；仅当本站卡片开启「背景替换」时可见效果，变更立即重扫生效。').row);

      // v5.5: 布尔 → 三档选择器 (旧值已由 loadState 无损迁移)
      const fgRow = SviControls.selectRow('加载前保护（防白闪）',
        '页面起步即铺深色底消除白闪；「元素遮罩」档另对新插入的媒体先深色占位，判定后放行。默认开启，用户脚本与扩展均在 document-start 启动',
        [
          { v: 'off', label: '关闭', describe: '不做任何加载前介入。' },
          { v: 'document', label: '文档黑底', describe: '仅文档级黑底。' },
          { v: 'media', label: '文档黑底 + 元素遮罩', describe: '另对新插入的媒体先深色占位，判定后放行（默认）。' },
        ],
        () => state.flashGuardLevel || 'media',
        (v) => {
          state.flashGuardLevel = v;
          state.flashGuard = v !== 'off'; // 派生值 (旧版本可读)
          savePrefs();
          if (v === 'off') {
            try { window.__svi && window.__svi.flashGuardOff && window.__svi.flashGuardOff(); } catch (e) { /* ignore */ }
            try { pendingMask.settleAll('level-off'); } catch (e) { /* ignore */ }
          }
          showToast(v === 'off' ? '加载前保护已关闭'
            : (v === 'media' ? '已开启元素遮罩（自下次页面加载生效）' : '已切到文档黑底'));
        });
      sec.appendChild(fgRow.row);
      this.rowSyncs.push(fgRow.sync);

      // 注意: 本方法的 sec 是**裸 div** (不是 ui.section), 必须 appendChild(x.row) ——
      // 不能用 sec.add(), 全模态窗口会构建失败 (初版踩过, bench 场景 1 立刻抓到)
      // ===== v5.5 元素遮罩 (仅 media 档生效) =====
      const gateInfo = (() => { try { return pendingMaskGate(); } catch (e) { return { armed: false, reason: '不可用' }; } })();
      this.pendingDiag = SviControls.infoLine('本站元素遮罩：'
        + (state.flashGuardLevel === 'media'
          ? (gateInfo.armed ? ('已启用（' + gateInfo.reason + '）') : ('未启用（' + gateInfo.reason + '）'))
          : '未启用（当前档位不是「文档黑底 + 元素遮罩」）'));
      sec.appendChild(this.pendingDiag.row);

      const pendRow = SviControls.toggleRow('元素遮罩（pending 遮罩）',
        'media 档下对"本站已知会反色"的新插入媒体先遮住（visibility:hidden），判定完成即放行。'
        + '三层预算兜底：总时长 / 元素数 / 单元素超时；判定失败立即放行原图。'
        + '按 Esc（有东西被遮住时）或点下方按钮可一次性显示全部并暂停本会话',
        () => state.maskPending !== false,
        (on) => {
          state.maskPending = !!on;
          savePrefs();
          if (!on) { try { pendingMask.settleAll('switch-off'); } catch (e) { /* ignore */ } }
          showToast(on ? '元素遮罩已开启（自下次页面加载生效）' : '元素遮罩已关闭（本页已全部放行）');
          this.refreshPendingDiag();
        });
      sec.appendChild(pendRow.row);
      this.rowSyncs.push(() => pendRow.sync());

      const strictVeilRow = SviControls.toggleRow('反色前全黑遮罩（严格零白闪）',
        '可选项（默认关闭）：在图片完成检测与反色渲染（含懒加载、切图与异步 GPU 抠图）前始终以纯黑完全遮住，宁可稍晚显示也绝不闪白；按 Esc 可随时一键揭开',
        () => state.strictImageVeil === true,
        (on) => {
          state.strictImageVeil = !!on;
          savePrefs();
          try { window.__svi && window.__svi.syncStrictImageVeil && window.__svi.syncStrictImageVeil(); } catch (e) { /* ignore */ }
          showToast(on ? '已开启反色前全黑遮罩（严格零白闪）' : '已关闭反色前全黑遮罩');
          this.refreshPendingDiag();
        });
      sec.appendChild(strictVeilRow.row);
      this.rowSyncs.push(() => strictVeilRow.sync());

      const docPipRow = SviControls.toggleRow('文档画中画小窗反色（Document PiP）',
        '自动检测并反色浅底的文档画中画小窗（如歌词/字幕浮窗），避免主站深色时小窗刺眼白底',
        () => state.docPipInvert !== false,
        (on) => {
          state.docPipInvert = !!on;
          savePrefs();
          try {
            const dpip = (typeof window !== 'undefined' && (window as any).documentPictureInPicture) || null;
            if (dpip && dpip.window && window.__svi && window.__svi.applyDocumentPiPDark) {
              window.__svi.applyDocumentPiPDark(dpip.window);
            }
          } catch (e) { /* ignore */ }
          showToast(on ? '已开启文档画中画小窗反色' : '已关闭文档画中画小窗反色');
        });
      sec.appendChild(docPipRow.row);
      this.rowSyncs.push(() => docPipRow.sync());

      const maskBudgetRow = SviControls.sliderRow('遮罩总时长预算', '超过即全部摘罩放行（防"页面一直白/一直黑"）',
        () => state.maskBudgetMs, (v) => { state.maskBudgetMs = Math.round(v); savePrefs(); },
        200, 5000, 100, 'ms');
      sec.appendChild(maskBudgetRow.row);
      this.rowSyncs.push(() => maskBudgetRow.sync());

      const maskMaxRow = SviControls.sliderRow('遮罩元素数上限', '同时最多遮住多少个元素（超出部分不打标）',
        () => state.maskMaxElements, (v) => { state.maskMaxElements = Math.round(v); savePrefs(); },
        1, 500, 1, '个');
      sec.appendChild(maskMaxRow.row);
      this.rowSyncs.push(() => maskMaxRow.sync());

      const rateRow = SviControls.sliderRow('本站启用门 · 历史反色率', '上次在本站的反色率超过此值判定为高反色率站点（首访也会先遮罩避免白色占位）',
        () => state.siteInvertRate, (v) => { state.siteInvertRate = v; savePrefs(); },
        0.05, 0.95, 0.05, '');
      sec.appendChild(rateRow.row);
      this.rowSyncs.push(() => rateRow.sync());

      sec.appendChild(SviControls.btnRow([
        { label: '立即显示全部（并暂停本会话）', onClick: () => {
            pendingMask.escape();
            this.refreshPendingDiag();
          } },
        { label: '本站强制启用 / 取消', onClick: () => {
            const host = profileKey();
            const ov = (state.siteOverrides = state.siteOverrides || {});
            const cur = (ov[host] && typeof ov[host] === 'object') ? ov[host] : (ov[host] = {});
            cur.pendingMask = (cur.pendingMask === 'on') ? 'off' : 'on';
            savePrefs();
            showToast(cur.pendingMask === 'on' ? '本站已强制启用元素遮罩' : '本站已设为不遮');
            this.refreshPendingDiag();
          } },
      ]).row);
      this.maskStatsDiag = SviControls.infoLine('');
      sec.appendChild(this.maskStatsDiag.row);
      this.refreshPendingDiag();

      const rescanBgr = () => {
        try {
          const bgr = window.__svi && window.__svi.engines ? window.__svi.engines.bgReplace : null;
          if (bgr && typeof bgr.rescan === 'function') bgr.rescan();
        } catch (e) { /* ignore */ }
      };

      const toneRow = SviControls.selectRow('色调', '背景与边框的主题基调',
        [
          { v: 'pure-black', label: '纯黑', describe: '默认基调，纯黑背景，对比最强。' },
          { v: 'dark-gray', label: '深灰', describe: '纯黑抬升为深灰底，长时间阅读更柔和。' },
          { v: 'warm-black', label: '暖黑', describe: '低色温暖底，夜间护眼。' },
        ],
        () => state.bgTone || 'pure-black',
        (v) => {
          state.bgTone = v;
          savePrefs();
          rescanBgr();
        });
      sec.appendChild(toneRow.row);
      this.rowSyncs.push(toneRow.sync);

      const brightRow = SviControls.sliderRow('页面亮度', '动态主题生成配色的整体亮度倍率',
        () => state.bgBrightness,
        (n) => {
          state.bgBrightness = n;
          savePrefs();
          rescanBgr();
        }, 0.6, 1.4, 0.05, '倍');
      sec.appendChild(brightRow.row);
      this.rowSyncs.push(brightRow.sync);

      const contrastRow = SviControls.sliderRow('页面对比度', '动态主题生成配色的整体对比度倍率',
        () => state.bgContrast,
        (n) => {
          state.bgContrast = n;
          savePrefs();
          rescanBgr();
        }, 0.7, 1.5, 0.05, '倍');
      sec.appendChild(contrastRow.row);
      this.rowSyncs.push(contrastRow.sync);

      return sec;
    }

    // v4.2 P5: 全局页签的定时模式 (接入站点电源主闸, 跨零点热切换)
    buildSchedulerSection() {
      const sec = document.createElement('div');
      sec.className = 'svi-modal-section';
      sec.id = 'svi-sec-scheduler';

      sec.appendChild(SviControls.sectionTitle(t('ui.secScheduleTitle', '定时模式'), 'clock'));

      const hours = [];
      for (let h = 0; h < 24; h++) hours.push({ v: String(h), label: h + ' 时', describe: '' });

      const schedRow = SviControls.toggleRow('定时启停', '仅在设定时段自动启用反色，时段外自动停用 (每分钟热切换)',
        () => state.scheduleEnabled === true,
        (v) => {
          state.scheduleEnabled = v;
          savePrefs();
          evaluateSitePower();
          this.refreshPowerUi();
        });
      sec.appendChild(schedRow.row);
      this.rowSyncs.push(schedRow.sync);

      const startRow = SviControls.selectRow('开始时刻', '进入启用时段的小时',
        hours, () => String(Math.round(Number(state.scheduleStart) || 0)),
        (v) => {
          state.scheduleStart = Math.round(Number(v)) || 0;
          savePrefs();
          evaluateSitePower();
          this.refreshPowerUi();
        });
      sec.appendChild(startRow.row);
      this.rowSyncs.push(startRow.sync);

      const endRow = SviControls.selectRow('结束时刻', '退出启用时段的小时 (可跨零点)',
        hours, () => String(Math.round(Number(state.scheduleEnd) || 0)),
        (v) => {
          state.scheduleEnd = Math.round(Number(v)) || 0;
          savePrefs();
          evaluateSitePower();
          this.refreshPowerUi();
        });
      sec.appendChild(endRow.row);
      this.rowSyncs.push(endRow.sync);

      return sec;
    }

    // v4.0: 全局页签的站点名单 (自旧站点区块迁入; 变更热生效)
    buildSiteListsSection() {
      const sec = document.createElement('div');
      sec.className = 'svi-modal-section';
      sec.id = 'svi-sec-lists';

      sec.appendChild(SviControls.sectionTitle(t('ui.secListsTitle', '站点名单'), 'list'));

      const modeRow = SviControls.selectRow('站点管理模式', '控制脚本在哪些站点生效',
        [
          { v: 'all', label: '全部启用', describe: '所有站点默认启用。' },
          { v: 'blacklist', label: '黑名单', describe: '名单内站点停用，其余站点启用。' },
          { v: 'whitelist', label: '白名单', describe: '仅名单内站点启用，其余停用。' },
        ],
        () => state.siteMode || 'all',
        (v) => {
          state.siteMode = v;
          savePrefs();
          updateImageFilterCss();
          evaluateSitePower();
        });
      sec.appendChild(modeRow.row);
      this.modeSelect = modeRow.select;
      this.siteRowSyncs.push(modeRow.sync);

      const blackRow = SviControls.textRow(null, null, () => (state.siteBlacklist || []).join('\n'), 3, (val) => {
        const lines = val.split(/\n+/).map((s) => s.trim()).filter(Boolean);
        state.siteBlacklist = lines;
        savePrefs();
        updateImageFilterCss();
        evaluateSitePower();
      }, '黑名单域名，每行一个，如 *.163.com');
      sec.appendChild(blackRow.row);
      this.blacklistTa = blackRow.ta;
      this.siteRowSyncs.push(blackRow.sync);

      const whiteRow = SviControls.textRow(null, null, () => (state.siteWhitelist || []).join('\n'), 3, (val) => {
        const lines = val.split(/\n+/).map((s) => s.trim()).filter(Boolean);
        state.siteWhitelist = lines;
        savePrefs();
        updateImageFilterCss();
        evaluateSitePower();
      }, '白名单域名，每行一个');
      sec.appendChild(whiteRow.row);
      this.whitelistTa = whiteRow.ta;
      this.siteRowSyncs.push(whiteRow.sync);

      return sec;
    }

    syncVisuals() {
      if (this.invertBtn) {
        this.invertBtn.textContent = runtime.invertActive ? t('ui.videoOn', '视频:开') : t('ui.videoOff', '视频:关');
        this.invertBtn.classList.toggle('active', runtime.invertActive);
      }

      if (this.autoBtn) {
        this.autoBtn.textContent = state.autoDetect ? t('ui.autoOn', '智能:开') : t('ui.autoOff', '智能:关');
        this.autoBtn.classList.toggle('active', state.autoDetect);
      }

      if (this.imgBtn) {
        const imgOn = !!state.imageInvert && getSiteProfile().imageInvert !== false;
        this.imgBtn.textContent = imgOn ? t('ui.imgOn', '图片:开') : t('ui.imgOff', '图片:关');
        this.imgBtn.classList.toggle('active', imgOn);
      }

      if (this.bgBtn) {
        const bgrOn = !!getSiteProfile().bgReplace;
        this.bgBtn.textContent = bgrOn ? t('ui.bgOn', '背景:开') : t('ui.bgOff', '背景:关');
        this.bgBtn.classList.toggle('active', bgrOn);
      }

      Object.entries(this.presetBtns).forEach(([id, btn]: [string, any]) => {
        btn.classList.toggle('selected', state.presetId === id);
      });

      this.updateStatusBadge();
    }

    bindShortcuts() {
      window.addEventListener('keydown', (e) => {
        const _kt = e.target as any; const tag = _kt && _kt.tagName ? _kt.tagName.toLowerCase() : '';
        if (tag === 'input' || tag === 'textarea' || (_kt && _kt.isContentEditable)) return;

        if (e.altKey && (e.key === 'i' || e.key === 'I')) {
          e.preventDefault();
          if (this.stateMachine) this.stateMachine.onUserToggleInvert();
        } else if (e.altKey && (e.key === 'a' || e.key === 'A')) {
          e.preventDefault();
          if (this.stateMachine) this.stateMachine.onUserToggleAuto();
        } else if (e.altKey && !e.shiftKey && (e.key === 'm' || e.key === 'M')) {
          // v5.0: Alt+M = 给「最近悬停元素」加/取消遮罩
          e.preventDefault();
          if (!actionEnabled('mask')) { showToast('遮罩未启用（设置 → 元素动作）'); return; }
          // R15 同族修复 (11-07 全类审计揪出): toggleMask 与 hoverTarget 跟踪都在引擎上
          //   （引擎 mouseover :8639 / toggleMask :8712）, UI 实例的 hoverTarget 只在构造时
          //   置 null 且从未更新 → 旧代码双层死: 永远提示"先移鼠标"; 即便有值也会在
          //   this.toggleMask 处 TypeError。改为取引擎的 hoverTarget 并显式委托。
          try {
            const eng = window.__svi_image_engine;
            const target = eng ? eng.hoverTarget : null;
            if (!target) { showToast('请先把鼠标移到目标元素上，再按 Alt+M'); return; }
            if (eng && typeof eng.toggleMask === 'function') eng.toggleMask(target);
          } catch (err) { /* ignore —— 快捷键异常不得打扰页面 */ }
        } else if (e.altKey && e.shiftKey && (e.key === 'z' || e.key === 'Z')) {
          // v5.0: Alt+Shift+Z = 恢复本页全部临时屏蔽元素
          e.preventDefault();
          // R15 同族修复: restoreAllHidden 与 sessionHidden 真表都在引擎上 —— 旧 this. 调用必 TypeError,
          //   **该快捷键自 v5.0 起从未真正生效过**。显式委托既有别名。
          try {
            const eng = window.__svi_image_engine;
            if (eng && typeof eng.restoreAllHidden === 'function') eng.restoreAllHidden();
          } catch (err) { /* ignore */ }
        } else if (e.altKey && !e.shiftKey && (e.key === 'z' || e.key === 'Z')) {
          // v5.2: Alt+Z = 撤销最近一次自动结论 (逐个回退, 可连按)
          e.preventDefault();
          if (state.undoEnabled === false) { showToast('撤销已关闭（设置 → 元素动作）'); return; }
          const done = undoLast(1);
          showToast(done ? ('已撤销 1 项 · 还可撤销 ' + undoStack.items.length + ' 项') : '没有可撤销的记录');
        } else if (e.altKey && !e.shiftKey && (e.key === 'g' || e.key === 'G')) {
          // Alt+G = 打开/关闭媒体收集画廊（猫抓/AIX 风格统一媒体页）
          e.preventDefault();
          this.toggleMediaGallery();
        }
      });
    }

    openMediaGallery() {
      try {
        if (this.mediaGallery) this.mediaGallery.open();
      } catch (e) { /* ignore */ }
    }

    toggleMediaGallery() {
      try {
        if (this.mediaGallery) this.mediaGallery.toggle();
      } catch (e) { /* ignore */ }
    }

    bindFullscreen() {
      const handleFullscreen = () => {
        const isFullscreen = !!(
          document.fullscreenElement ||
          document.webkitFullscreenElement ||
          document.mozFullScreenElement
        );
        // 侧边按钮始终可见: 全屏只收合面板/弹窗, 不隐藏胶囊入口
        this.root.classList.toggle('svi-hidden-fullscreen', false);
        if (isFullscreen) {
          this.panel.classList.remove('show');
          this.closeSettingsModal();
        }
      };
      document.addEventListener('fullscreenchange', handleFullscreen);
      document.addEventListener('webkitfullscreenchange', handleFullscreen);
      document.addEventListener('mozfullscreenchange', handleFullscreen);
    }

    initDraggable() {
      const el = this.root;
      const pill = this.pill;

      const setPosition = (x, y, edge) => {
        el.style.top = `${y}px`;
        if (edge === 'left') {
          el.style.left = '0px';
          el.style.right = 'auto';
          el.classList.add('left-edge');
          pill.classList.add('left-edge');
        } else {
          el.style.right = '0px';
          el.style.left = 'auto';
          el.classList.remove('left-edge');
          pill.classList.remove('left-edge');
        }
      };

      const savedY = state.pos.y || Math.round(window.innerHeight * 0.45);
      const savedEdge = state.pos.edge || 'right';
      setPosition(0, savedY, savedEdge);

      let isDragging = false;
      let startY = 0;
      let originY = 0;

      pill.addEventListener('mousedown', (e) => {
        isDragging = true;
        startY = e.clientY;
        originY = el.getBoundingClientRect().top;
        document.body.style.userSelect = 'none';

        const onMouseMove = (ev) => {
          if (!isDragging) return;
          const dy = ev.clientY - startY;
          let newY = originY + dy;
          newY = Math.max(20, Math.min(window.innerHeight - 60, newY));
          el.style.top = `${newY}px`;
        };

        const onMouseUp = (ev) => {
          if (!isDragging) return;
          isDragging = false;
          document.body.style.userSelect = '';
          document.removeEventListener('mousemove', onMouseMove);
          document.removeEventListener('mouseup', onMouseUp);

          const finalY = el.getBoundingClientRect().top;
          const finalEdge = ev.clientX < window.innerWidth / 2 ? 'left' : 'right';
          setPosition(0, finalY, finalEdge);
          state.pos = { y: finalY, edge: finalEdge };
          savePrefs();
        };

        document.addEventListener('mousemove', onMouseMove);
        document.addEventListener('mouseup', onMouseUp);
      });
    }
  }

