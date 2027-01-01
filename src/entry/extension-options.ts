// src/entry/extension-options.ts — MV3 Extension Options Page
export {};
// options.js — 扩展设置页（v6.4 R1b：按 SVI_SETTINGS_SCHEMA 渲染**全部**设置项）。
//
// 三份东西全部来自构建期抽块，本文件自己**不写**设置清单、不写控件、不写控件样式：
//   settings-schema.js — 设置项单一真源（分组 / 键路径 / 控件种类 / 标签 / 范围）+ 默认值 + 浅色色卡
//   ui-controls.js     — SviControls 控件库（页面内面板用的同一套工厂）
//   options.html 里注入的面板 CSS — 控件样式（唯一的样式实现点）
//
// 存储口径（与内容脚本的 Store **同一份协议**，见 universal-smart-invert.user.js §2）：
//   · 逻辑键 `prefs` → 物理键 `svi:prefs`
//   · chrome.storage.sync 下超 CHUNK_SIZE 的值走分片：`svi:prefs.meta` = {chunks,bytes} + `svi:prefs#i`
//   · 后端链 sync → local（内容脚本在 sync 配额受限时会整体降级到 local，故读取两处都要试）
//
// 跨界面同步口径（v6.4 R2e 起）：
//   本页每次写入后盖 `svi:prefs.rev`（写入时刻的毫秒时间戳，旁路版本键）。
//   内容脚本**订阅了** `chrome.storage.onChanged`，收到偏好变更就读版本做新旧仲裁，
//   比它观察到的更新才采纳 —— 于是开着的页面会**即时跟随**本页的改动，而它之后那次
//   「卸载时整份回写」写的就是新值而不是旧值（这正是 R1b 实测到的覆盖缺陷的根治点）。
'use strict';

(function () {
  const C = window.SviControls;
  const SCHEMA = window.SVI_SETTINGS_SCHEMA || [];
  const DEFAULTS: Record<string, any> = window.SVI_DEFAULTS || {};
  const CARDS = window.SVI_IMG_COLOR_PRESETS || [];

  const PREFIX = 'svi:';      // 与内容脚本 SVI_PREFIX 同值
  const LOGICAL = 'prefs';
  const CHUNK_SIZE = 7000;    // 与内容脚本 Store.CHUNK_SIZE 同值（test.js 有断言：两处必须相等）
  const DEBOUNCE_MS = 300;    // 与内容脚本 savePrefs 的防抖时长同值

  const root = document.getElementById('svi-options-root');
  const statusEl = document.getElementById('status');
  const verEl = document.getElementById('ver');
  const tierBasicBtn = document.getElementById('tier-basic');
  const tierAllBtn = document.getElementById('tier-all');
  const searchEl = document.getElementById('opt-search') as HTMLInputElement | null;
  const countEl = document.getElementById('opt-count');
  const navEl = document.getElementById('opt-nav');
  const ovGuardEl = document.getElementById('ov-guard');
  const ovVideoEl = document.getElementById('ov-video');
  const langSelectEl = document.getElementById('lang-select') as HTMLSelectElement | null;
  const I18N = window.__sviI18n || null;
  const tr = (key: string, fallback?: any, vars?: any) => (I18N && typeof I18N.t === 'function' ? I18N.t(key, fallback, vars) : (fallback !== undefined ? fallback : key));
  const locGroup = (g) => (I18N && typeof I18N.tSchemaGroup === 'function' ? I18N.tSchemaGroup(g) : g.title);
  const locItem = (it) => (I18N && typeof I18N.tSchemaItem === 'function' ? I18N.tSchemaItem(it) : it);

  let viewTier = 'basic'; // basic | all
  let searchQuery = '';

  // ============================================================
  // 1. 存储桥（Store 协议的最小复刻：只碰 prefs 一个逻辑键）
  // ============================================================
  function areaList() {
    const out = [];
    try { if (chrome && chrome.storage && chrome.storage.sync) out.push({ name: 'sync', area: chrome.storage.sync, chunk: true }); } catch (e) { /* ignore */ }
    try { if (chrome && chrome.storage && chrome.storage.local) out.push({ name: 'local', area: chrome.storage.local, chunk: false }); } catch (e) { /* ignore */ }
    return out;
  }

  const lastErr = () => { try { return (chrome && chrome.runtime && chrome.runtime.lastError) || null; } catch (e) { return null; } };

  const getOne = (area, k) => new Promise((resolve) => {
    try {
      area.get(PREFIX + k, (res) => {
        if (lastErr()) { resolve(null); return; }
        const v = res ? res[PREFIX + k] : null;
        resolve(v == null ? null : String(v));
      });
    } catch (e) { resolve(null); }
  });

  const setOne = (area, k, v) => new Promise((resolve) => {
    try { area.set({ [PREFIX + k]: v }, () => resolve(!lastErr())); } catch (e) { resolve(false); }
  });

  const removeOne = (area, k) => new Promise((resolve) => {
    try { area.remove(PREFIX + k, () => resolve(!lastErr())); } catch (e) { resolve(false); }
  });

  // 分片切分：按 **UTF-8 字节**预算切片（与 Store.chunkRaw 逐条同规则），
  // 保证含中文的分片也不超 chrome.storage.sync 单条 8192 字节配额。
  function chunkRaw(raw) {
    const budget = CHUNK_SIZE;
    const parts = [];
    let start = 0;
    let acc = 0;
    let i = 0;
    while (i < raw.length) {
      const c = raw.charCodeAt(i);
      let bytes;
      let advance = 1;
      if (c >= 0xD800 && c <= 0xDBFF && i + 1 < raw.length) { bytes = 4; advance = 2; }
      else if (c < 0x80) bytes = 1;
      else if (c < 0x800) bytes = 2;
      else bytes = 3;
      if (acc + bytes > budget) { parts.push(raw.slice(start, i)); start = i; acc = 0; continue; }
      acc += bytes;
      i += advance;
    }
    if (start < raw.length) parts.push(raw.slice(start));
    return parts;
  }

  async function clearChunks(area) {
    const metaRaw = await getOne(area, LOGICAL + '.meta');
    if (!metaRaw) return;
    try {
      const meta = JSON.parse(String(metaRaw));
      for (let i = 0; i < (meta.chunks || 0) + 8; i++) await removeOne(area, LOGICAL + '#' + i);
    } catch (e) { /* 坏 meta 也照样清 meta 键 */ }
    await removeOne(area, LOGICAL + '.meta');
  }

  async function readLogical(area) {
    const metaRaw = await getOne(area, LOGICAL + '.meta');
    if (metaRaw) {
      try {
        const meta = JSON.parse(String(metaRaw));
        let s = '';
        for (let i = 0; i < (meta.chunks || 0); i++) {
          const part = await getOne(area, LOGICAL + '#' + i);
          if (part == null) return null; // 分片不全 → 视为没有（绝不半份拼出来）
          s += part;
        }
        return s;
      } catch (e) { /* 坏 meta → 退回整值 */ }
    }
    return getOne(area, LOGICAL);
  }

  async function writeLogical(target, raw) {
    if (target.chunk && raw.length > CHUNK_SIZE) {
      const parts = chunkRaw(raw);
      await clearChunks(target.area);
      if (!(await setOne(target.area, LOGICAL + '.meta', JSON.stringify({ chunks: parts.length, bytes: raw.length })))) return false;
      for (let i = 0; i < parts.length; i++) {
        if (!(await setOne(target.area, LOGICAL + '#' + i, parts[i]))) return false;
      }
      await removeOne(target.area, LOGICAL); // 清掉可能存在的旧整值，避免双写歧义
      return true;
    }
    const ok = await setOne(target.area, LOGICAL, raw);
    if (!ok) return false;
    await clearChunks(target.area); // 缩容后残留的分片会让下次读取拼出旧值
    return true;
  }

  // ============================================================
  // 2. 页面状态（读到 + 本地改动 → 去抖整对象写回）
  // ============================================================
  let prefs = {};
  let target = null;       // 落盘目标（优先 sync）
  let writeTimer = null;

  function setStatus(text, cls) {
    if (!statusEl) return;
    statusEl.textContent = text;
    statusEl.className = cls || '';
  }

  async function load() {
    for (const a of areaList()) {
      const raw = await readLogical(a.area);
      if (raw == null) continue;
      try {
        const obj = JSON.parse(String(raw));
        if (obj && typeof obj === 'object' && !Array.isArray(obj)) { prefs = obj; target = a; return true; }
      } catch (e) { /* 坏值 → 试下一个后端 */ }
    }
    const list = areaList();
    target = list.length ? list[0] : null;
    return false;
  }

  function scheduleSave() {
    setStatus(tr('status.saving', '保存中…'), '');
    clearTimeout(writeTimer);
    writeTimer = setTimeout(flush, DEBOUNCE_MS);
  }

  async function flush() {
    writeTimer = null;
    if (!target) { setStatus(tr('options.saveFailedUnavailable', '保存失败：扩展存储不可用'), 'err'); return; }
    const raw = JSON.stringify(prefs);
    if (await writeLogical(target, raw)) { await stampRev(target); setStatus(tr('status.saved', '已保存'), 'ok'); return; }
    // sync 写失败（配额 / 限流）→ 再往 local 写一份兜底，但**不**改 target：
    // 下次改动仍优先写 sync，一旦恢复，主源就回到 sync（与内容脚本的 backend 链一致）。
    const local = areaList().find((a) => a.name === 'local');
    if (local && local !== target && await writeLogical(local, raw)) { await stampRev(local); setStatus(tr('options.savedLocalFallback', '已保存到本地存储（云同步受限）'), ''); return; }
    setStatus(tr('options.saveFailedAll', '保存失败（云同步受限且本地写入也失败）'), 'err');
  }

  // v6.4 R2e: 盖上**版本旁路键** —— 内容脚本的跨界面同步靠它做新旧仲裁：
  //   每次写入后把 svi:prefs.rev 设为写入时刻，开着的页面收到 onChanged 事件后会读它，
  //   只在"比自己观察到的更新"时才采纳。没有这个键，内容脚本就无法区分
  //   「别的界面刚写的」与「它自己刚写的（会自激）」以及「批量导入的陈旧事件」。
  //   顺序: **值写成功之后**再盖版本 —— 反过来会让别的界面以为有新值而去读一个旧值。
  async function stampRev(area) {
    try { await setOne(area.area, 'prefs.rev', String(Date.now())); } catch (e) { /* ignore */ }
  }

  // ============================================================
  // 3. 键路径读写（支持点号路径，如 videoTune.brightness / actions.hide.enabled）
  // ============================================================
  function getPath(obj, path) {
    const ps = String(path).split('.');
    let cur = obj;
    for (const k of ps) {
      if (cur == null || typeof cur !== 'object') return undefined;
      cur = cur[k];
    }
    return cur;
  }

  function setPath(obj, path, val) {
    const ps = String(path).split('.');
    let cur = obj;
    for (let i = 0; i < ps.length - 1; i++) {
      if (cur[ps[i]] == null || typeof cur[ps[i]] !== 'object') cur[ps[i]] = {};
      cur = cur[ps[i]];
    }
    cur[ps[ps.length - 1]] = val;
  }

  // 值缺失时用 DEFAULT_PREFS 的同一路径兜底（schema 每个键都有默认值，单测把关）
  function readVal(item) {
    const v = getPath(prefs, item.key);
    return v === undefined ? getPath(DEFAULTS, item.key) : v;
  }

  function writeVal(item, v) {
    setPath(prefs, item.key, v);
    scheduleSave();
  }

  const round = (n, d) => { const p = Math.pow(10, d); return Math.round(n * p) / p; };

  // v0.6.15 (design.md D7): 画面微调四键 —— 脚本侧 getActiveFilter 只在 presetId==='custom'
  //   时消费它们（A 面板的同款滑杆动一下就 onCustomParamChange 置 custom）。本页此前只写裸键、
  //   从不写 presetId，四条滑杆是死控件：能拖能存盘、零效果。写滑杆时联动置 custom（下方），
  //   选回预设时反向联动：把四键重置成预设值（与 onUserSelectPreset 同语义）。
  const TUNE_KEYS = ['brightness', 'contrast', 'saturate', 'hueRotate'];
  const PRESET_PARAMS = (typeof window.SVI_PRESET_PARAMS === 'object' && window.SVI_PRESET_PARAMS) || null;
  const rowCtl: Record<string, any> = {}; // item.key → 行控件句柄（sync 回显用；buildItem 填充）

  // ============================================================
  // 4. 按 schema 渲染（每个 item → 一个 SviControls 控件）
  // ============================================================
  //   kind 词汇与工厂的对应关系（schema 的 kind 是枚举，不认识的 kind 必须显式报错而不是静默跳过）
  const KINDS = {
    toggle(item) {
      return C.toggleRow(item.label, item.hint, () => !!readVal(item), (v) => writeVal(item, !!v));
    },
    slider(item) {
      const sc = Number(item.scale) || 1;
      const num = () => { const n = Number(readVal(item)); return isFinite(n) ? n : (Number(item.min) || 0); };
      return C.sliderRow(item.label, item.hint,
        () => round(num() * sc, 3),
        (v) => {
          writeVal(item, sc === 1 ? v : round(v / sc, 4));
          // v0.6.15 (D7): 微调四键写值时联动置 custom，让 getActiveFilter 真正消费这组值
          if (TUNE_KEYS.indexOf(item.key) !== -1 && getPath(prefs, 'presetId') !== 'custom') {
            setPath(prefs, 'presetId', 'custom');
            const pc = rowCtl.presetId;
            if (pc && pc.sync) pc.sync(); // 「反色预设」下拉回显为「自定义」
          }
        },
        item.min, item.max, item.step, item.unit || '');
    },
    select(item) {
      const opts = (item.options || []).map((o) => ({ v: o[0], label: o[1], describe: o[2] || '' }));
      return C.selectRow(item.label, item.hint, opts,
        () => String(readVal(item)),
        (v) => {
          writeVal(item, v);
          // v0.6.15 (D7): 选回预设时重置四键为该预设值（与脚本侧 onUserSelectPreset 同语义，
          //   否则「选回预设 → 拖滑杆 → custom」会用陈旧参数拼滤镜）；同时回显四条滑杆。
          if (item.key === 'presetId' && PRESET_PARAMS && PRESET_PARAMS[v]) {
            for (const k of TUNE_KEYS) {
              setPath(prefs, k, PRESET_PARAMS[v][k]);
              const rc = rowCtl[k];
              if (rc && rc.sync) rc.sync();
            }
          }
        });
    },
    // 时刻：面板里也是运行时构造的 0~23 数组（buildScheduleSection 内联），此处同构重建
    hour(item) {
      const hours = [];
      for (let h = 0; h < 24; h++) hours.push({ v: String(h), label: tr('options.hourFmt', h + ' 时', { hour: h }), describe: '' });
      return C.selectRow(item.label, item.hint, hours,
        () => String(Math.round(Number(readVal(item)) || 0)),
        (v) => writeVal(item, Math.round(Number(v)) || 0));
    },
    // 多行域名名单：存储是数组，界面是每行一条（与面板 textRow 的读写语义逐条一致）
    text(item) {
      return C.textRow(item.label, item.hint,
        () => (Array.isArray(readVal(item)) ? readVal(item).join('\n') : ''),
        item.rows || 3,
        (s) => writeVal(item, String(s).split(/\n+/).map((x) => x.trim()).filter(Boolean)),
        '');
    },
    string(item) {
      const inp = C.h('input', {
        type: 'text',
        class: 'svi-modal-text',
        placeholder: 'https://',
      });
      const sync = () => { inp.value = String(readVal(item) || ''); };
      sync();
      inp.addEventListener('change', () => writeVal(item, String(inp.value || '').trim().slice(0, 256)));
      const row = C.h('div', { class: 'svi-modal-row' }, C.labelBox(item.label, item.hint), inp);
      if (item.key === 'telemetryEndpoint') {
        const pre = C.h('pre', {
          class: 'svi-telemetry-preview',
          style: 'margin:6px 0 0;padding:8px 10px;border-radius:6px;background:var(--svi-surface);border:1px solid var(--svi-border);font-family:ui-monospace,monospace;font-size:11px;line-height:1.45;max-height:180px;overflow:auto;white-space:pre-wrap;word-break:break-all;color:var(--svi-text);',
        });
        const statusLine = C.h('div', { class: 'svi-hint-line', style: 'margin-top:6px;' });
        const renderPreview = () => {
          const enabled = readVal({ key: 'telemetryEnabled' }) === true;
          const ep = String(readVal(item) || '').trim();
          const fallbackPayload = {
            schema: 1,
            day: new Date().toISOString().slice(0, 10),
            meta: {
              v: (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.getManifest) ? chrome.runtime.getManifest().version : '0.7.2',
              variant: 'full',
              target: 'extension',
              strength: String(getPath(prefs, 'invertStrength') || 'standard'),
              portraitProtect: getPath(prefs, 'portraitProtect') !== false,
              regionRender: getPath(prefs, 'regionRender') === true,
            },
            decisions: {},
            regrets: {},
            perf: { lt10: 0, ms10_50: 0, ms50_200: 0, gt200: 0, fallbacks: {} },
          };
          const showSnap = (snap) => {
            const pJson = (snap && snap.pendingJson) ? snap.pendingJson : JSON.stringify(fallbackPayload, null, 2);
            const lastJson = (snap && snap.lastSentJson) ? snap.lastSentJson : '';
            const evCount = (snap && Number(snap.pendingEvents)) || 0;
            statusLine.textContent = tr('options.telemetryInspectStatus',
              '遥测明文审阅（无需抓包）：当前' + (enabled ? '已开启' : '已关闭') + ' · 待发送事件 ' + evCount + ' 条 · 端点 ' + (ep || '未配置（零网络请求）'));
            pre.textContent = lastJson
              ? ('// 待上传明文 JSON:\n' + pJson + '\n\n// 最近一次已发送明文 JSON:\n' + lastJson)
              : ('// 待上传明文 JSON（实发内容逐字节一致）:\n' + pJson);
          };
          try {
            const st = (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) ? chrome.storage.local : null;
            if (st && typeof st.get === 'function') {
              st.get(['svi:telemetry_preview'], (res) => showSnap(res && res['svi:telemetry_preview']));
              return;
            }
          } catch { /* ignore */ }
          showSnap(null);
        };
        const refreshBtn = C.h('button', { type: 'button', class: 'svi-mini-btn', text: tr('options.telemetryRefresh', '刷新明文预览') });
        refreshBtn.addEventListener('click', renderPreview);
        const btnWrap = C.h('div', { style: 'margin-top:6px;display:flex;gap:6px;' }, refreshBtn);
        row.appendChild(statusLine);
        row.appendChild(pre);
        row.appendChild(btnWrap);
        renderPreview();
      }
      return { row, sync };
    },
    color(item) {
      // 空值由控件自己兜底（pickerRow 内部有 '#' 头部默认，且那是它的单一实现点）
      return C.pickerRow(item.label, item.hint, () => String(readVal(item) || ''), (v) => writeVal(item, v));
    },
    // 色卡多选（如「预设浅色色卡」）：候选项来自构建期抽出的 IMG_COLOR_PRESETS
    chipsOf(item) {
      return C.chipRow(
        CARDS.map((c) => ({ id: c.id, label: c.name, color: c.color })),
        (id) => { const m = getPath(prefs, item.key); return !!(m && typeof m === 'object' && m[id]); },
        (id) => {
          const m = getPath(prefs, item.key);
          const next = (m && typeof m === 'object') ? m : {};
          next[id] = !next[id];
          writeVal(item, next);
        });
    },
    // 颜色列表 (色卡增删): 存储是字符串数组, 控件交回**整份新列表**
    colorList(item) {
      return C.colorList(item.label, item.hint,
        () => { const v = readVal(item); return Array.isArray(v) ? v : []; },
        (next) => writeVal(item, next),
        { addLabel: item.addLabel || '添加', emptyText: item.emptyText || '暂无颜色' });
    },
    // 结构化列表增删 (元素级规则): 字段与只读行的形状全部来自 schema, 页面只提供「行为」
    listEditor(item) {
      const readList = () => { const v = readVal(item); return Array.isArray(v) ? v.slice() : []; };
      const normAction = (a) => (a === 'protect' ? 'protect' : (a === 'recolor' ? 'recolor' : 'invert'));
      return C.listEditor(item.label, item.hint, {
        formCls: item.formCls || 'svi-er-form',
        addLabel: item.addLabel, removeLabel: item.removeLabel, emptyText: item.emptyText,
        getList: readList,
        fields: item.fields, display: item.display,
        onAdd: (values) => {
          const selector = String(values.selector || '').trim();
          if (!selector) { setStatus(tr('options.ruleSelectorRequired', '请先填写元素特征'), 'err'); return false; }
          // 设置页不与任何站点绑定 → 只建「全部站点」规则; 本站维度的规则在页面内面板上添加
          const pattern = '*';
          const action = normAction(values.action);
          const list = readList();
          if (list.some((r) => r && r.pattern === pattern && r.selector === selector && r.action === action)) {
            setStatus(tr('options.ruleExists', '该元素规则已存在'), 'err');
            return false;
          }
          // 刻意不写 id: 它由内容脚本的 normalizeElementRules **单点派生** (hash32 pattern|selector|action),
          // 在扩展页再写一份 hash32 就是第二个实现点。落盘后再由内容脚本归一即可。
          list.push({ pattern, selector, action, note: '', createdAt: Date.now() });
          writeVal(item, list.slice(-200));
          setStatus(tr('options.ruleAdded', '元素规则已添加'), 'ok');
          return true;
        },
        onRemove: (idx) => {
          const list = readList();
          list.splice(idx, 1);
          writeVal(item, list);
          setStatus(tr('options.ruleRemoved', '元素规则已删除'), 'ok');
        },
      });
    },
  };

  let synced = [];

  function updateOverview() {
    if (ovGuardEl) {
      const lv = getPath(prefs, 'flashGuardLevel') !== undefined ? getPath(prefs, 'flashGuardLevel') : getPath(DEFAULTS, 'flashGuardLevel');
      ovGuardEl.textContent = lv === 'media'
        ? tr('overview.guard.media', '文档黑底 + 媒体遮罩')
        : (lv === 'document' ? tr('overview.guard.document', '仅文档黑底') : tr('overview.guard.off', '已关闭'));
    }
    if (ovVideoEl) {
      const autoOn = (getPath(prefs, 'autoDetect') !== undefined ? getPath(prefs, 'autoDetect') : getPath(DEFAULTS, 'autoDetect')) !== false;
      const syncOn = (getPath(prefs, 'videoSameFrameSync') !== undefined ? getPath(prefs, 'videoSameFrameSync') : getPath(DEFAULTS, 'videoSameFrameSync')) !== false;
      const pfOn = (getPath(prefs, 'videoPrefetchScan') !== undefined ? getPath(prefs, 'videoPrefetchScan') : getPath(DEFAULTS, 'videoPrefetchScan')) === true;
      ovVideoEl.textContent = !autoOn
        ? tr('overview.video.manual', '手动模式')
        : (syncOn ? tr('overview.video.sameFrame', '同帧零延迟') : tr('overview.video.standard', '常规检测'))
          + (pfOn ? tr('overview.video.prefetchSuffix', ' + 预检') : '');
    }
  }

  function itemMatches(item, q) {
    if (!q) return true;
    const localized = locItem(item);
    const hay = [item.key, item.label, item.hint || '', localized.label, localized.hint || ''].join(' ').toLowerCase();
    return hay.indexOf(q) !== -1;
  }

  function buildItem(item) {
    const make = KINDS[item.kind];
    if (!make) {
      // 显式失败：schema 里出现没实现过的 kind 时必须看得见（静默跳过 = 设置项凭空消失）
      return C.infoLine(tr('options.unimplementedKind', '未实现的控件类型: ' + item.kind + '（' + item.key + '）', { kind: item.kind, key: item.key }), 'svi-msg svi-msg-error');
    }
    const ctl = make(locItem(item));
    rowCtl[item.key] = ctl; // v0.6.15 (D7): presetId ↔ 微调四键联动时按键回显
    const rowEl = ctl.row || ctl.el;
    if (rowEl && rowEl.dataset) rowEl.dataset.sviKey = item.key; // E2E / 单测的稳定锚点
    return ctl;
  }

  function build(forceAll?: any) {
    if (!root) return 0;
    root.textContent = '';
    if (navEl) navEl.textContent = '';
    synced = [];
    for (const k of Object.keys(rowCtl)) delete rowCtl[k]; // 重建后旧句柄全部作废

    const q = String(searchQuery || '').trim().toLowerCase();
    const showAll = !!forceAll || viewTier === 'all' || !!q;
    let totalAll = 0;
    let shown = 0;
    const groupNodes = [];

    for (const group of SCHEMA) {
      totalAll += group.items.length;
      const items = group.items.filter((it) => {
        if (!itemMatches(it, q)) return false;
        if (!showAll && it.tier !== 'basic') return false;
        return true;
      });
      if (!items.length) continue;

      const startCollapsed = !q && viewTier === 'all';
      const gTitle = locGroup(group);
      const card = C.collapsible(gTitle, tr('options.groupCount', items.length + ' / ' + group.items.length + ' 项', { shown: items.length, total: group.items.length }), startCollapsed);
      card.el.id = 'opt-group-' + group.id;
      for (const item of items) {
        card.add(buildItem(item));
        shown++;
      }
      synced.push(card);
      root.appendChild(card.el);
      groupNodes.push({ id: group.id, title: gTitle, n: items.length, el: card.el });
    }

    if (navEl && groupNodes.length) {
      for (const g of groupNodes) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'svi-opt-nav-btn';
        b.textContent = g.title + ' (' + g.n + ')';
        b.addEventListener('click', () => {
          try { g.el.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (e) { g.el.scrollIntoView(); }
        });
        navEl.appendChild(b);
      }
    }

    if (!shown) {
      const empty = document.createElement('div');
      empty.className = 'svi-opt-empty';
      empty.textContent = q
        ? tr('options.emptyQuery', '未找到匹配「' + searchQuery.trim() + '」的设置项', { query: searchQuery.trim() })
        : tr('empty.tier', '当前层级无可显示设置项');
      root.appendChild(empty);
    }

    if (countEl) {
      countEl.textContent = (showAll && !q)
        ? tr('options.countAll', '全部 ' + totalAll + ' 项', { total: totalAll })
        : tr('options.countShown', '显示 ' + shown + ' / 共 ' + totalAll + ' 项', { shown, total: totalAll });
    }
    updateOverview();
    if (window.__sviOptions) window.__sviOptions.visibleCount = shown;
    return shown;
  }

  function syncAll() {
    for (const card of synced) card.syncAll();
    updateOverview();
  }

  function bindToolbar() {
    const setTier = (t) => {
      viewTier = t;
      if (tierBasicBtn) tierBasicBtn.setAttribute('aria-pressed', t === 'basic' ? 'true' : 'false');
      if (tierAllBtn) tierAllBtn.setAttribute('aria-pressed', t === 'all' ? 'true' : 'false');
      build();
      syncAll();
    };
    if (tierBasicBtn) tierBasicBtn.addEventListener('click', () => setTier('basic'));
    if (tierAllBtn) tierAllBtn.addEventListener('click', () => setTier('all'));
    if (langSelectEl && I18N) {
      try {
        const saved = localStorage.getItem('svi:locale');
        langSelectEl.value = saved || 'auto';
      } catch (e) { /* ignore */ }
      langSelectEl.addEventListener('change', () => {
        I18N.setLocale(langSelectEl.value);
        I18N.applyDomI18n(document);
        build();
        syncAll();
        setStatus(tr('status.ready', '已就绪'), 'ok');
      });
    }
    if (searchEl) {
      searchEl.addEventListener('input', () => {
        searchQuery = searchEl.value || '';
        build();
        syncAll();
      });
    }
  }

  // ============================================================
  // 5. 启动
  // ============================================================
  (async function main() {
    if (verEl) {
      try { verEl.textContent = 'v' + (chrome.runtime.getManifest().version || ''); } catch (e) { /* ignore */ }
    }
    if (!root) return;
    if (!C || !SCHEMA.length) {
      setStatus(tr('options.schemaUnavailable', '设置清单不可用（构建产物缺失）'), 'err');
      return;
    }
    const found = await load();
    if (!target) {
      setStatus(tr('options.storageUnavailable', '扩展存储不可用（本页需以扩展页方式打开）'), 'err');
      return;
    }
    const totalItems = SCHEMA.reduce((acc, g) => acc + g.items.length, 0);
    bindToolbar();
    if (I18N && typeof I18N.applyDomI18n === 'function') I18N.applyDomI18n(document);
    const count = build();
    syncAll();
    setStatus(found ? tr('status.ready', '已就绪') : tr('status.readyDefault', '已就绪（未读到已存偏好，按默认值显示）'), found ? 'ok' : '');
    // 调试 / E2E 句柄（只读 + 立即落盘；不参与页面逻辑）
    window.__sviOptions = {
      schemaGroups: SCHEMA.length,
      itemCount: totalItems,
      visibleCount: count,
      defaultKeys: Object.keys(DEFAULTS).length,
      storageArea: () => (target ? target.name : null),
      prefs: () => prefs,
      saveNow: flush,
      render: build,
      setTier: (t) => { viewTier = t === 'all' ? 'all' : 'basic'; build(); syncAll(); },
    };
  })();
})();
