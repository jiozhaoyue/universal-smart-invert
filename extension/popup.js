// popup.js — 扩展工具栏弹窗（v6.4 R3：三页签「反色 / 本站 / 更多」，采用统一信息架构）。
// Talks to the content script through the sv*-prefixed onMessage channel
// (see the boot section of universal-smart-invert.user.js). Every command
// reuses the settings panel's own handlers, so semantics cannot diverge.
'use strict';

const SVI_DEFAULTS = {
  "enabled": true,
  "autoDetect": true,
  "imageInvert": true,
  "presetId": "soft-gray",
  "imgGeneralLight": true,
  "imgPresets": {
    "white": true,
    "gray": true,
    "cream": true,
    "coolBlue": true
  },
  "imgCustomColor": "#ffffff",
  "imgTolerance": 35,
  "imgLumCutoff": 180,
  "imgAreaThreshold": 48,
  "minImgSize": 48,
  "brightness": 0.92,
  "contrast": 0.9,
  "saturate": 1,
  "hueRotate": 180,
  "transitionMs": 0,
  "sampleIntervalMs": 250,
  "whiteThreshold": 60,
  "lumThreshold": 210,
  "exitHysteresisMs": 1500,
  "settingsOpen": false,
  "advancedOpen": false,
  "pos": {
    "x": null,
    "y": null,
    "edge": "right"
  },
  "siteMode": "all",
  "siteBlacklist": [],
  "siteWhitelist": [],
  "siteOverrides": {},
  "rulesEnabled": true,
  "shieldColors": [],
  "manualOverrides": {},
  "statsEnabled": true,
  "bgReplace": true,
  "bgExcludeSelectors": [],
  "imgFxMode": "full",
  "imgFxParams": {
    "lumCutoff": 190,
    "satCutoff": 0.3,
    "keyColor": "#ffffff",
    "keyTol": 60
  },
  "videoFxMode": "off",
  "timelineMode": "reference",
  "learnHits": 2,
  "storeBackend": "auto",
  "imagePolicy": "aggressive",
  "hoverRestore": false,
  "eagerScanBudget": 80,
  "fontOverride": false,
  "fontFamilyPreset": "sans",
  "textStroke": 0,
  "bgTone": "pure-black",
  "bgBrightness": 1,
  "bgContrast": 1,
  "scheduleEnabled": false,
  "scheduleStart": 21,
  "scheduleEnd": 7,
  "flashGuard": true,
  "maskAware": true,
  "videoTune": {
    "enabled": false,
    "brightness": 1,
    "contrast": 1,
    "saturate": 1,
    "warmth": 0,
    "grayscale": 0
  },
  "settingsLayout": "center",
  "settingsWidth": 420,
  "elementRules": [],
  "localFirstDecide": true,
  "actions": {
    "hide": {
      "enabled": false,
      "scope": "session"
    },
    "mask": {
      "enabled": false
    },
    "dim": {
      "enabled": false
    }
  },
  "maskStyle": "dim",
  "maskHoverOpacity": 0.15,
  "maskBlur": 8,
  "pageDimOpacity": 0.35,
  "undoEnabled": true,
  "undoStackSize": 30,
  "actionToast": true,
  "errorSentinel": true,
  "learnGrading": false,
  "learnStrongHits": 5,
  "learnDemote": true,
  "shapePrior": false,
  "shapeMinHosts": 3,
  "calibrateAuto": true,
  "calibrateMinSamples": 5,
  "falseInvertRate": 0.3,
  "frameSequence": true,
  "frameWindow": 3,
  "sceneDelta": 0.35,
  "flashWindowRatio": 0.5,
  "flashWhiteSkip": true,
  "animatedDetect": true,
  "animMixedPolicy": "keep",
  "animAllLightRatio": 0.9,
  "frameSampleCap": 60,
  "animDecodeBudgetMs": 40,
  "animRecheckMs": 30,
  "flashGuardLevel": "media",
  "maskPending": true,
  "maskBudgetMs": 1200,
  "maskMaxElements": 80,
  "maskSettleTimeoutMs": 800,
  "siteInvertRate": 0.35,
  "siteMinSeen": 5,
  "regionSegment": false,
  "regionGridN": 16,
  "regionMinAreaRatio": 0.03,
  "regionKRects": 3,
  "regionRender": false,
  "regionHeartbeatMs": 1000,
  "regionOverlayMax": 8,
  "regionStaticOnly": false,
  "regionCorrect": false,
  "regionCalibrate": false,
  "regionCalibrateMinSamples": 5,
  "regionCalibrateStep": 0.005,
  "videoSameFrameSync": true,
  "videoSwitchCooldownMs": 180,
  "videoSeekMask": true,
  "videoPrefetchScan": false
};

const $ = (id) => document.getElementById(id);
const I18N = window.__sviI18n || null;
const tr = (key, fallback, vars) => (I18N && typeof I18N.t === 'function' ? I18N.t(key, fallback, vars) : (fallback !== undefined ? fallback : key));

let tabId = null;

function send(msg) {
  return new Promise((resolve) => {
    try {
      chrome.tabs.sendMessage(tabId, msg, (res) => {
        void chrome.runtime.lastError; // no listener (browser pages) → resolve null
        resolve(res || null);
      });
    } catch (e) {
      resolve(null);
    }
  });
}

// —— 页签切换（v6.4 R3）：纯本地 UI 状态，不牵动任何协议 ——
const TABS = ['filter', 'sites', 'more'];
function selectTab(name) {
  if (TABS.indexOf(name) === -1) return;
  for (const t of TABS) {
    const btn = $('tab-btn-' + t);
    const panel = $('panel-' + t);
    const on = t === name;
    if (btn) btn.setAttribute('aria-selected', on ? 'true' : 'false');
    if (panel) panel.hidden = !on;
  }
}
function initTabs() {
  for (const t of TABS) {
    const btn = $('tab-btn-' + t);
    if (btn) btn.addEventListener('click', () => selectTab(t));
  }
}

async function loadSnapshot() {
  const snap = await send({ type: 'svi-get-snapshot' });
  const unavailable = !snap || !snap.ok || snap.dormant;
  document.body.classList.toggle('available', !unavailable);
  document.body.classList.toggle('unavailable', !!unavailable);
  if (unavailable) return;

  // 反色页签
  $('ver').textContent = 'v' + (snap.version || '');
  const vk = snap.variant || 'full';
  const variantLabel = tr('variant.' + vk, { full: '合体', image: '图片', video: '视频' }[vk] || vk);
  const variantLong = tr('variant.' + vk + 'Long', variantLabel + '版 (' + vk + ')');
  const vb = $('variant-badge');
  if (vb) { vb.textContent = variantLabel; vb.hidden = false; }
  $('power').checked = snap.siteActive !== false;
  // v0.6.15 (D5): 回退值引构建期注入的 SVI_DEFAULTS —— 此前这里内联第三份默认值字面量。
  $('policy').value = snap.imagePolicy || SVI_DEFAULTS.imagePolicy;
  $('imgfx').value = snap.imgFxMode || SVI_DEFAULTS.imgFxMode;
  // v0.6.16 (D8 作用域徽标): 本站 imageInvert 覆盖在场时亮「本站」徽标 ——
  //   让 setImagesEffective 的作用域感知开合看得见（不亮 = 常规态, 开关就是全局总开关）。
  $('imginv-scope').hidden = !snap.imageInvertScoped;
  $('imginv').checked = snap.imageOn !== false;
  $('hover').checked = snap.hoverRestore !== false;
  $('chip-soft-gray').classList.toggle('on', snap.presetId !== 'amoled');
  $('chip-amoled').classList.toggle('on', snap.presetId === 'amoled');

  // 本站页签
  $('host').textContent = snap.host || location.hostname || '';
  const c = snap.counts || {};
  $('counts').textContent = tr(
    'popup.countsFmt',
    `已反色图片 ${c.inverted || 0} · 特效图 ${c.fx || 0} · 背景图 ${c.bginv || 0} · 视频 ${c.video || 0} / 共 ${c.img || 0} 图`,
    { inverted: c.inverted || 0, fx: c.fx || 0, bginv: c.bginv || 0, video: c.video || 0, img: c.img || 0 }
  );
  const modeKey = snap.siteMode || 'all';
  const modeLabel = tr('schema.opt.siteMode.' + modeKey, { all: '全部启用', blacklist: '黑名单', whitelist: '白名单' }[modeKey] || '全部启用');
  $('site-mode').textContent = modeLabel;
  $('site-counts').textContent = tr(
    'popup.siteCountsFmt',
    `黑名单 ${snap.blacklistCount || 0} · 白名单 ${snap.whitelistCount || 0}`,
    { blacklist: snap.blacklistCount || 0, whitelist: snap.whitelistCount || 0 }
  );
  $('overridden').textContent = tr('popup.overriddenFmt', (snap.overriddenSites || 0) + ' 个站点', { count: snap.overriddenSites || 0 });
  const preview = Array.isArray(snap.listPreview) ? snap.listPreview : [];
  $('list-preview').textContent = preview.length
    ? preview.join(' · ') + (snap.siteMode === 'whitelist' ? (snap.whitelistCount > preview.length ? ' …' : '') : (snap.blacklistCount > preview.length ? ' …' : ''))
    : tr('popup.listEmpty', '（名单为空，可在设置面板里维护）');
  document.querySelector('.power-row').classList.toggle('off', snap.siteActive === false);

  // 更多页签
  $('ver-more').textContent = 'v' + (snap.version || '');
  const vm = $('variant-more');
  if (vm) vm.textContent = variantLong;
}

$('power').addEventListener('change', async (e) => {
  const on = e.target.checked;
  await send({ type: 'svi-site-power', on });
  loadSnapshot();
});

$('policy').addEventListener('change', (e) => {
  send({ type: 'svi-set-pref', key: 'imagePolicy', value: e.target.value });
});

$('imgfx').addEventListener('change', (e) => {
  send({ type: 'svi-set-pref', key: 'imgFxMode', value: e.target.value });
});

$('imginv').addEventListener('change', (e) => {
  send({ type: 'svi-set-pref', key: 'imageInvert', value: e.target.checked });
});

$('hover').addEventListener('change', (e) => {
  send({ type: 'svi-set-pref', key: 'hoverRestore', value: e.target.checked });
});

for (const [chip, preset] of [['chip-soft-gray', 'soft-gray'], ['chip-amoled', 'amoled']]) {
  $(chip).addEventListener('click', async () => {
    await send({ type: 'svi-set-pref', key: 'presetId', value: preset });
    loadSnapshot();
  });
}

$('open-settings').addEventListener('click', async () => {
  await send({ type: 'svi-open-settings' });
  window.close();
});

// 扩展设置页：优先官方 API；极少数形态下不可用则退回开标签页
$('open-options').addEventListener('click', () => {
  try {
    if (chrome.runtime.openOptionsPage) { chrome.runtime.openOptionsPage(); window.close(); return; }
  } catch (e) { /* ignore */ }
  try { chrome.tabs.create({ url: chrome.runtime.getURL('options.html') }); window.close(); } catch (e) { /* ignore */ }
});

$('reset-site').addEventListener('click', async () => {
  const btn = $('reset-site');
  const res = await send({ type: 'svi-site-reset' });
  const old = btn.textContent;
  btn.textContent = res && res.ok
    ? (res.cleared ? tr('popup.resetCleared', '已清除本站覆盖') : tr('popup.resetNone', '本站没有覆盖'))
    : tr('popup.resetFail', '清除失败（本页不可用）');
  setTimeout(() => { btn.textContent = old; }, 1400);
  loadSnapshot();
});

(async () => {
  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    tabId = tabs && tabs[0] ? tabs[0].id : null;
  } catch (e) {
    tabId = null;
  }
  initTabs();
  loadSnapshot();
})();
