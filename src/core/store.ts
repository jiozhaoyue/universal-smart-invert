import { LEGACY_KEY, PREFS_KEY, STATS_KEY, SVI_PREFIX, debugWarn } from './config-constants.ts';
import { state } from './state-prefs.ts';

  // ==========================================
  // 2. 浏览器存储抽象层 (Store - R6: 云同步就绪 + 存储管理)
  //    后端链: chrome.storage.sync → GM_getValue/GM_setValue → localStorage
  //    异步后端 + 同步镜像: 读取零成本, 写入 400ms 防抖批量落盘
  //    命名空间: 全部持久化状态位于 'svi:' 前缀之下; 遗留键迁移后原样保留 (可回滚)
  // ==========================================
  export const Store: any = {
    PREFIX: SVI_PREFIX,
    backend: 'memory',            // 'chrome-sync' | 'chrome-local' | 'gm' | 'local' | 'memory'
    mirror: new Map(),            // 逻辑键 → 已解析值 (内存镜像)
    pending: new Set(),           // 待落盘的逻辑键集合
    flushTimer: null,
    ready: false,
    useChunking: false,           // chrome.storage.sync 单条 8KB 配额 → 大值分片
    CHUNK_SIZE: 7000,             // 每片 JSON 字符数 (预留元数据余量)
    _api: null,                   // 同步后端适配器 {get, set, remove, keys}
    _indexKey: 'svi:index',       // GM 后端无枚举 API → 维护键索引

    // ===== v6.4 R2e: 跨界面偏好同步 —— 版本旁路键 + 装载观察 =====
    // 症状 (R1b 实测): options 写 13 → 旧页 pagehide 整份回写 8 → 新值被覆盖。
    // 根因: 旧页的镜像**陈旧**(它从不知道 13), 而卸载时它无条件把内存里那份整份写回。
    // 本层做两件事:
    //   ① 旁路版本键 `svi:<逻辑键>.rev` (= 写入时刻毫秒时间戳)。为什么用旁路键而不是把版本塞进
    //      值里: 值的形状是**外部契约**(options 页渲染、规则包/备份导入导出都直接读它), 加外壳会
    //      一次性破坏兼容; 旁路键是纯加法, 老读者无视它。
    //   ② 记录"本标签页最后观察到的版本" `_revSeen`, 供两条通道使用: 卸载路径的仲裁 (见 flush 的
    //      opts.asUnload) 与 storage.onChanged 订阅 (见 §24 的跨界面同步接线)。
    _revSeen: new Map(),          // 逻辑键 → 最后观察到的版本号

    revKeyOf(logical) { return logical + '.rev'; },

    // 下一个版本号: **严格单调** (毫秒时间戳, 但保证比本键已观察到的版本大)。
    //   为什么不能直接用 Date.now(): 同一毫秒内的两次写入会得到相同的版本号, 于是
    //   "远端比自己新" 这个判据为假 —— 别的界面会**忽略**这次更新 (而值其实变了)。
    //   残留边界如实标注: 两个界面在**同一毫秒**各自首次写入同一键时, 版本号仍可能相同;
    //   那一档由订阅侧的"按值判变更"兜住 (见 resyncLogical), 因此不会漏掉更新。
    nextRev(logical) {
      const now = Date.now();
      const seen = this._revSeen.get(logical) || 0;
      return now > seen ? now : seen + 1;
    },

    // 取远端版本 (同步后端直接读; chrome 后端由调用方 await 异步读)
    readRevSync(logical) {
      try {
        const v = this._api && this._api.get ? this._api.get(this.revKeyOf(logical)) : null;
        return Number(v) || 0;
      } catch (e) { return 0; }
    },

    // 卸载路径的仲裁判据: 远端版本**比本页观察到的更新** → 本页已过期, 不许回写。
    staleForUnload(logical) {
      const seen = this._revSeen.get(logical) || 0;
      return this.readRevSync(logical) > seen;
    },

    // —— 后端探测 (一次性, boot 时; storeBackend 偏好由 applyBackendPref 在状态载入后应用) ——
    detectBackend() {
      try {
        if (typeof chrome !== 'undefined' && chrome && chrome.storage && chrome.storage.sync) return 'chrome-sync';
        if (typeof chrome !== 'undefined' && chrome && chrome.storage && chrome.storage.local) return 'chrome-local';
      } catch (e) { /* ignore */ }
      if (typeof GM_getValue === 'function' && typeof GM_setValue === 'function') return 'gm';
      try { if (typeof localStorage !== 'undefined') return 'local'; } catch (e) { /* ignore */ }
      return 'memory';
    },

    // 用户强制本地后端 (storeBackend='local') 时降级重连 (放弃 chrome/GM 云同步)
    applyBackendPref() {
      try {
        if (state && state.storeBackend === 'local' && this.backend !== 'local' && this.backend !== 'memory') {
          this.mirror.clear();
          this.pending.clear();
          this.backend = 'local';
          this.useChunking = false;
          this._api = this._makeLocalApi();
          this.loadFromBackendSync();
        }
      } catch (e) { /* ignore */ }
    },

    // —— 同步后端适配器 (闭包捕获前缀, 避免调用方 this 漂移) ——
    _makeLocalApi() {
      const P = this.PREFIX;
      return {
        get(k) { try { return localStorage.getItem(P + k); } catch (e) { return null; } },
        set(k, v) { try { localStorage.setItem(P + k, v); } catch (e) { /* 配额满: 静默降级 */ } },
        remove(k) { try { localStorage.removeItem(P + k); } catch (e) { /* ignore */ } },
        keys() {
          const out = [];
          try {
            for (let i = 0; i < localStorage.length; i++) {
              const k = localStorage.key(i);
              if (k && k.indexOf(P) === 0) out.push(k.slice(P.length));
            }
          } catch (e) { /* ignore */ }
          return out;
        },
      };
    },

    _makeGmApi() {
      const P = this.PREFIX;
      const IDX = this._indexKey;
      return {
        get(k) { try { const v = GM_getValue(P + k); return v == null ? null : String(v); } catch (e) { return null; } },
        set(k, v) { try { GM_setValue(P + k, v); } catch (e) { /* ignore */ } },
        remove(k) { try { GM_deleteValue(P + k); } catch (e) { /* ignore */ } },
        keys() {
          const out = [];
          try {
            const idx = GM_getValue(IDX);
            if (typeof idx === 'string' && idx) {
              for (const k of JSON.parse(idx)) out.push(String(k));
            }
          } catch (e) { /* ignore */ }
          return out;
        },
      };
    },

    _makeMemoryApi() {
      const mem = new Map();
      return {
        get(k) { return mem.has(k) ? mem.get(k) : null; },
        set(k, v) { mem.set(k, v); },
        remove(k) { mem.delete(k); },
        keys() { return Array.from(mem.keys()); },
      };
    },

    // chrome.storage 异步适配 (仅插件内容脚本使用; userscript 无 chrome.storage)。
    // 回调内消费 chrome.runtime.lastError (配额满等), 避免控制台告警; set 返回是否成功,
    // 供 flush 的 sync→local 配额降级 (writeLogicalAsync → _degradeToLocal) 判定。
    _makeChromeApi(area) {
      const P = this.PREFIX;
      const lastError = () => {
        try {
          return (typeof chrome !== 'undefined' && chrome && chrome.runtime && chrome.runtime.lastError) || null;
        } catch (e) { return null; }
      };
      return {
        async get(k) {
          const key = P + k;
          return new Promise((resolve) => {
            try {
              area.get(key, (res) => {
                if (lastError()) { resolve(null); return; }
                const v = res && res[key];
                resolve(v == null ? null : String(v));
              });
            } catch (e) { resolve(null); }
          });
        },
        async set(k, v) {
          return new Promise((resolve) => {
            try {
              area.set({ [P + k]: v }, () => resolve(!lastError()));
            } catch (e) { resolve(false); }
          });
        },
        async remove(k) {
          return new Promise((resolve) => {
            try {
              area.remove(P + k, () => resolve(!lastError()));
            } catch (e) { resolve(false); }
          });
        },
        async keys() {
          return new Promise((resolve) => {
            try {
              area.get(null, (res) => {
                if (lastError()) { resolve([]); return; }
                const out = [];
                for (const k of Object.keys(res || {})) {
                  if (k.indexOf(P) === 0) out.push(k.slice(P.length));
                }
                resolve(out);
              });
            } catch (e) { resolve([]); }
          });
        },
      };
    },

    // —— 启动 (同步部分): local/gm/memory 后端立即装载镜像;
    //     chrome 后端保持 ready=false, 由 init() 异步装载 (否则 init 会因 ready 提前返回,
    //     chrome.storage 永远不会读写 —— 插件版持久化将完全失效) ——
    bootSync() {
      this.backend = this.detectBackend();
      this.useChunking = this.backend === 'chrome-sync';
      if (this.backend === 'local') {
        this._api = this._makeLocalApi();
      } else if (this.backend === 'gm') {
        this._api = this._makeGmApi();
      } else if (this.backend === 'memory') {
        this._api = this._makeMemoryApi();
      }
      if (this._api) {
        this.loadFromBackendSync();
        this.ready = true; // 仅同步后端在此完成装载
      }
      return this.backend;
    },

    loadFromBackendSync() {
      try {
        // 记录分片清单键 (svi:K.meta) → 重组
        const keys = this._api.keys();
        const metaKeys = new Set();
        const plain = new Set();
        for (const k of keys) {
          if (k.endsWith('.meta')) metaKeys.add(k.slice(0, -5));
          else if (k.endsWith('.rev')) this._revSeen.set(k.slice(0, -4), Number(this._api.get(k)) || 0); // v6.4 R2e: 版本旁路键不进镜像
          else plain.add(k);
        }
        for (const logical of new Set([...metaKeys, ...plain])) {
          const raw = this.readRaw(logical);
          if (raw == null) continue;
          try { this.mirror.set(logical, JSON.parse(raw)); } catch (e) { /* 坏值跳过 */ }
        }
        if (this.backend === 'gm') this._syncGmIndex();
      } catch (e) { /* ignore */ }
    },

    readRaw(logical) {
      // 分片读取: 存在 svi:K.meta 时按分片重组, 否则读 svi:K
      try {
        const metaRaw = this._api.get(logical + '.meta');
        if (metaRaw) {
          const meta = JSON.parse(metaRaw);
          let s = '';
          for (let i = 0; i < (meta.chunks || 0); i++) {
            const part = this._api.get(logical + '#' + i);
            if (part == null) return null;
            s += part;
          }
          return s;
        }
      } catch (e) { /* 分片读取失败 → 退回整值 */ }
      return this._api.get(logical);
    },

    _syncGmIndex() {
      // 重建键索引: 已有索引 ∪ 镜像键 (否则 GM_setValue 新写入的键永远不会进入索引,
      // 下次启动 keys() 枚举不到 → 数据丢失)
      try {
        const idx = new Set();
        try {
          const raw = GM_getValue(this._indexKey);
          if (typeof raw === 'string' && raw) {
            for (const k of JSON.parse(raw)) idx.add(String(k));
          }
        } catch (e) { /* 旧索引缺失/损坏: 从镜像重建 */ }
        for (const k of this.mirror.keys()) idx.add(k);
        GM_setValue(this._indexKey, JSON.stringify(Array.from(idx)));
      } catch (e) { /* ignore */ }
    },

    // —— 异步初始化 (chrome.storage 后端; userscript 环境直接完成) ——
    async init() {
      if (this.ready) return this.backend;
      if (!this._api) {
        this.backend = this.detectBackend();
      }
      this.useChunking = this.backend === 'chrome-sync';
      if (this.backend === 'chrome-sync' || this.backend === 'chrome-local') {
        if (!this._api) {
          const area = this.backend === 'chrome-sync' ? chrome.storage.sync : chrome.storage.local;
          this._api = this._makeChromeApi(area);
        }
        try {
          const keys = await this._api.keys();
          const metaKeys = new Set();
          const plain = new Set();
          for (const k of keys) {
            if (k.endsWith('.meta')) metaKeys.add(k.slice(0, -5));
            else if (k.endsWith('.rev')) { // v6.4 R2e: 版本旁路键不进镜像
              try { this._revSeen.set(k.slice(0, -4), Number(await this._api.get(k)) || 0); } catch (e) { /* ignore */ }
            } else plain.add(k);
          }
          for (const logical of new Set([...metaKeys, ...plain])) {
            const raw = await this.readRawAsync(logical);
            if (raw == null) continue;
            try { this.mirror.set(logical, JSON.parse(raw)); } catch (e) { /* ignore */ }
          }
        } catch (e) { /* ignore */ }
      } else if (!this._api) {
        this.bootSync();
        return this.backend;
      }
      this.ready = true;
      this._remoteLoaded = true;
      // chrome 后端: 远端命名空间装载完成后再做遗留迁移 (此时 mirror 反映云端:
      // 云端已有 svi:prefs → 跳过, 避免本地遗留键每次启动覆盖云端新数据; 云端为空 → 迁移一次)
      try { this.migrateLegacy(); } catch (e) { /* ignore */ }
      if (this.pending.size) this._scheduleFlushSoon(); // init 前排队的写入现在落盘
      if (typeof this.onRemoteLoaded === 'function') {
        try { this.onRemoteLoaded(); } catch (e) { /* ignore */ }
      }
      return this.backend;
    },

    // v6.4 R2e: 从一次**外部写入**(storage.onChanged) 把该逻辑键的最新值拉回镜像。
    //   返回 true = 确实变了 (调用方据此重放页级动作态); false = 没变 / 过时事件 / 读不到。
    //   判据分两层, 各有明确分工:
    //     · 版本号 —— 只用来**排除过时事件** (比本页已观察到的更旧 → 丢弃);
    //     · 值本身 —— 才是"变没变"的判据。
    //   为什么不能只看版本号: 两个界面在同一毫秒各写一次会拿到相同版本号, 只看版本会把
    //   后一次当成"自己的回声"而漏掉。按值比较则一定会采纳, 也不会自激 (本页自己的写入
    //   与镜像一致 → 判为无变化)。
    async resyncLogical(logical) {
      try {
        const raw = await this.readRawAsync(logical);
        if (raw == null) return false;
        let remoteRev = 0;
        try { remoteRev = Number(await this._api.get(this.revKeyOf(logical))) || 0; } catch (e) { /* ignore */ }
        const seen = this._revSeen.get(logical) || 0;
        if (remoteRev && remoteRev < seen) return false;   // 过时事件 (例如导入旧备份触发的批量变更)
        const cur = this.mirror.get(logical);
        if (cur !== undefined && JSON.stringify(cur) === raw) {
          if (remoteRev > seen) this._revSeen.set(logical, remoteRev);
          return false;                                     // 值没变 (含本页自己写入的回声)
        }
        this.mirror.set(logical, JSON.parse(raw));
        if (remoteRev > seen) this._revSeen.set(logical, remoteRev);
        return true;
      } catch (e) { return false; }
    },

    async readRawAsync(logical) {
      try {
        const metaRaw = await this._api.get(logical + '.meta');
        if (metaRaw) {
          const meta = JSON.parse(metaRaw);
          let s = '';
          for (let i = 0; i < (meta.chunks || 0); i++) {
            const part = await this._api.get(logical + '#' + i);
            if (part == null) return null;
            s += part;
          }
          return s;
        }
      } catch (e) { /* ignore */ }
      return this._api.get(logical);
    },

    // —— 分片切分: 按 UTF-8 字节预算 (而非字符数) 切片, 保证含中文等多字节内容的
    //     分片也不超 chrome.storage.sync 单条 8192 字节配额 ——
    chunkRaw(raw) {
      const budget = this.CHUNK_SIZE;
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
        if (acc + bytes > budget) {
          parts.push(raw.slice(start, i));
          start = i;
          acc = 0;
          continue; // 当前字符作为新片首字符重新计入
        }
        acc += bytes;
        i += advance;
      }
      if (start < raw.length) parts.push(raw.slice(start));
      return parts;
    },

    // sync 配额失败 (单条 8KB / 总量 100KB) → 降级 chrome.storage.local 重写,
    // 绝不抛错: 镜像仍是数据源, 失败键与其余镜像键重新排队落盘到 local。
    _degradeToLocal(logical, value) {
      try { this.pending.add(logical); } catch (e) { /* ignore */ }
      if (this.backend === 'chrome-local' || this._degradedToLocal) {
        this._scheduleFlushSoon();
        return;
      }
      try {
        if (typeof chrome === 'undefined' || !chrome || !chrome.storage || !chrome.storage.local) return;
        this._degradedToLocal = true;
        this.backend = 'chrome-local';
        this.useChunking = false; // local 无单条 8KB 限制
        this._api = this._makeChromeApi(chrome.storage.local);
        Promise.resolve(this._api.set(logical, JSON.stringify(value))).catch(() => { /* ignore */ });
        for (const k of this.mirror.keys()) this.pending.add(k); // 其余键也迁到 local
        this._scheduleFlushSoon();
        try { debugWarn('[SmartInvert] chrome.storage.sync 配额受限, 已降级到 chrome.storage.local (数据不丢失)'); } catch (e) { /* ignore */ }
      } catch (e) { /* ignore */ }
    },

    _scheduleFlushSoon() {
      if (this._degradeTimer) return;
      this._degradeTimer = setTimeout(() => {
        this._degradeTimer = null;
        try { this.flush(); } catch (e) { /* ignore */ }
      }, 50);
    },

    // —— 同步 API (镜像读写, 零成本) ——
    get(key, def) {
      if (this.mirror.has(key)) return this.mirror.get(key);
      return def;
    },

    set(key, val) {
      this.mirror.set(key, val);
      this.pending.add(key);
      if (!this.flushTimer) {
        this.flushTimer = setTimeout(() => this.flush(), 400); // 防抖批量落盘
      }
    },

    remove(key) {
      this.mirror.delete(key);
      this.pending.add(key);
      this._removed = this._removed || new Set();
      this._removed.add(key);
      if (!this.flushTimer) {
        this.flushTimer = setTimeout(() => this.flush(), 400);
      }
    },

    keys() {
      return Array.from(this.mirror.keys());
    },

    // —— 落盘: 同步后端直接写; chrome 后端异步写 (含 8KB 分片 + 配额降级) ——
    //   opts.asUnload = true 表示这次落盘来自**页面卸载路径**(pagehide / visibilitychange→hidden)。
    //   那条路径会把内存里那份偏好**整份**写回, 因此必须做版本仲裁: 若远端比本页观察到的更新
    //   (别的界面刚写过), 本页已过期 → 跳过该键, 否则会把新值覆盖回旧值 (R1b 实测的正是这一条)。
    //   常规写入**不做**这个判断: 镜像靠 storage.onChanged 订阅保持新鲜, 此时"最后写入者胜"
    //   等价于合并; 而在这里跳过会让用户刚做的那次修改静默丢失。
    flush(opts) {
      const asUnload = !!(opts && opts.asUnload);
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
      if (!this.pending.size || !this._api) return;
      const jobs = Array.from(this.pending);
      this.pending.clear();
      const removed = this._removed || new Set();
      this._removed = new Set();

      // 同步后端分片写入/清理 (旧分片/旧清单先清理, 防止缩容后残留脏分片)
      this._writeChunksSync = (logical, raw) => {
        this._clearChunksSync(logical);
        const parts = this.chunkRaw(raw);
        this._api.set(logical + '.meta', JSON.stringify({ chunks: parts.length, bytes: raw.length }));
        for (let i = 0; i < parts.length; i++) this._api.set(logical + '#' + i, parts[i]);
        this._api.remove(logical); // 移除可能存在的旧整值, 避免双写歧义
      };
      this._clearChunksSync = (logical) => {
        try {
          const metaRaw = this._api.get ? this._api.get(logical + '.meta') : null;
          if (metaRaw && typeof metaRaw === 'string') {
            const meta = JSON.parse(metaRaw);
            for (let i = 0; i < (meta.chunks || 0) + 8; i++) this._api.remove(logical + '#' + i);
            this._api.remove(logical + '.meta');
          }
        } catch (e) { /* ignore */ }
      };

      const writeLogical = (logical, value) => {
        const raw = JSON.stringify(value);
        if (this.useChunking && raw.length > this.CHUNK_SIZE) {
          this._writeChunksSync(logical, raw);
        } else {
          // 清理历史分片 (若有)
          this._clearChunksSync(logical);
          this._api.set(logical, raw);
        }
      };

      for (const logical of jobs) {
        try {
          if (removed.has(logical) && !this.mirror.has(logical)) {
            if (this.backend === 'chrome-sync' || this.backend === 'chrome-local') {
              removeLogicalAsync(this, logical); // 分片键: meta + #i + 整值一并清理
            } else {
              this._clearChunksSync(logical);
              this._api.remove(logical);
            }
            continue;
          }
          if (!this.mirror.has(logical)) continue;
          if (this.backend === 'chrome-sync' || this.backend === 'chrome-local') {
            writeLogicalAsync(this, logical, this.mirror.get(logical), asUnload);
          } else {
            if (asUnload && this.staleForUnload(logical)) {
              try { debugWarn('[SmartInvert] 卸载回写已跳过: 远端 ' + logical + ' 比本页新 (跨界面同步仲裁)'); } catch (e) { /* ignore */ }
              continue;
            }
            writeLogical(logical, this.mirror.get(logical));
            const rev = this.nextRev(logical);
            try { this._api.set(this.revKeyOf(logical), String(rev)); } catch (e) { /* ignore */ }
            this._revSeen.set(logical, rev);
            if (this.backend === 'gm') this._syncGmIndex();
          }
        } catch (e) { /* 单键失败不阻塞其它键 */ }
      }

      // chrome 异步写封装 (独立函数, 避免闭包引用混乱); 配额失败 → 降级 local
      function writeLogicalAsync(store, logical, value, asUnload) {
        const raw = JSON.stringify(value);
        Promise.resolve().then(async () => {
          // v6.4 R2e: 卸载路径先做版本仲裁 (chrome 后端只能异步读版本键)
          if (asUnload) {
            let remoteRev = 0;
            try { remoteRev = Number(await store._api.get(store.revKeyOf(logical))) || 0; } catch (e) { /* ignore */ }
            if (remoteRev > (store._revSeen.get(logical) || 0)) {
              try { debugWarn('[SmartInvert] 卸载回写已跳过: 远端 ' + logical + ' 比本页新 (跨界面同步仲裁)'); } catch (e) { /* ignore */ }
              return;
            }
          }
          if (store.useChunking && raw.length > store.CHUNK_SIZE) {
            const parts = store.chunkRaw(raw);
            // 先清理旧分片 (含缩容残留), 再写新清单与分片
            try {
              const oldMeta = await store._api.get(logical + '.meta');
              if (oldMeta) {
                const m = JSON.parse(oldMeta);
                for (let i = 0; i < (m.chunks || 0) + 8; i++) await store._api.remove(logical + '#' + i);
                await store._api.remove(logical + '.meta');
              }
            } catch (e) { /* ignore */ }
            const okMeta = await store._api.set(logical + '.meta', JSON.stringify({ chunks: parts.length, bytes: raw.length }));
            if (!okMeta) { store._degradeToLocal(logical, value); return; }
            for (let i = 0; i < parts.length; i++) {
              const ok = await store._api.set(logical + '#' + i, parts[i]);
              if (!ok) { store._degradeToLocal(logical, value); return; }
            }
            await store._api.remove(logical);
          } else {
            const ok = await store._api.set(logical, raw);
            if (!ok) { store._degradeToLocal(logical, value); return; }
          }
          // v6.4 R2e: 值写成功后落版本旁路键, 并记入本页观察值 —— 本页自己的写入不该被自己
          //   (或后来者误判) 当成"远端更新"。版本写在值之后: 版本先落而值没落, 会让别的界面
          //   以为有更新而去读一个旧值。
          const rev = store.nextRev(logical);
          try { await store._api.set(store.revKeyOf(logical), String(rev)); } catch (e) { /* ignore */ }
          store._revSeen.set(logical, rev);
        }).catch(() => { /* ignore */ });
      }

      // chrome 异步删除封装: 分片值必须连 meta/#i 一起清, 否则下次启动会从残留分片
      // 重组出已被删除的旧值 (删除"复活")
      function removeLogicalAsync(store, logical) {
        Promise.resolve().then(async () => {
          try {
            const metaRaw = await store._api.get(logical + '.meta');
            if (metaRaw) {
              try {
                const meta = JSON.parse(metaRaw);
                for (let i = 0; i < (meta.chunks || 0) + 8; i++) await store._api.remove(logical + '#' + i);
                await store._api.remove(logical + '.meta');
              } catch (e) { /* ignore */ }
            }
          } catch (e) { /* ignore */ }
          await store._api.remove(logical);
        }).catch(() => { /* ignore */ });
      }
    },

    // —— 存储管理 UI 支持 ——
    describe() {
      const out = [];
      for (const k of this.mirror.keys()) {
        let bytes = 0;
        let preview = '';
        try {
          const raw = JSON.stringify(this.mirror.get(k));
          bytes = raw ? raw.length : 0;
          preview = raw ? raw.slice(0, 60) : '';
        } catch (e) { /* ignore */ }
        out.push({ key: this.PREFIX + k, bytes, preview });
      }
      return out;
    },

    exportAll() {
      const out = {};
      for (const k of this.mirror.keys()) {
        out[this.PREFIX + k] = this.mirror.get(k);
      }
      return out;
    },

    importAll(obj) {
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return 0;
      let n = 0;
      for (const fullKey of Object.keys(obj)) {
        if (typeof fullKey !== 'string' || fullKey.indexOf(this.PREFIX) !== 0) continue;
        const logical = fullKey.slice(this.PREFIX.length);
        if (!logical || logical.endsWith('.meta') || logical.indexOf('#') !== -1) continue;
        try { this.set(logical, obj[fullKey]); n++; } catch (e) { /* ignore */ }
      }
      return n;
    },

    clearNamespace() {
      const keys = this.mirror.keys();
      for (const k of Array.from(keys)) this.remove(k);
      // 兜底: 清理镜像之外可能残留的命名空间键 (分片/meta)
      try {
        for (const k of this._api.keys()) {
          if (k.endsWith('.meta') || k.indexOf('#') !== -1) this._api.remove(k);
        }
      } catch (e) { /* ignore */ }
      this.flush();
    },

    // —— 遗留键迁移 (v2.0 → svi: 命名空间; 遗留键永不删除, 便于回滚) ——
    migrateLegacy() {
      // chrome 异步后端: 远端命名空间未装载完成前绝不迁移
      // (mirror 为空会被误判为"首次运行", 本地遗留键将每次启动覆盖云端数据)
      if ((this.backend === 'chrome-sync' || this.backend === 'chrome-local') && !this._remoteLoaded) return false;
      if (this.mirror.has('prefs')) return false;
      let legacy = null;
      try {
        const raw = localStorage.getItem(PREFS_KEY) || localStorage.getItem(LEGACY_KEY);
        if (raw) legacy = JSON.parse(raw);
      } catch (e) { legacy = null; }
      if (legacy && typeof legacy === 'object' && !Array.isArray(legacy)) {
        const mo = legacy.manualOverrides;
        const prefsCopy = Object.assign({}, legacy);
        delete prefsCopy.manualOverrides;
        this.set('prefs', prefsCopy);
        if (mo && typeof mo === 'object' && !Array.isArray(mo)) this.set('overrides', mo);
      }
      try {
        const sraw = localStorage.getItem(STATS_KEY);
        if (sraw && !this.mirror.has('stats')) this.set('stats', JSON.parse(sraw));
      } catch (e) { /* ignore */ }
      return true;
    },

    // —— 测试钩子: 替换后端适配器 (Node 单测 chrome.storage 模拟用) ——
    __useBackend(name, api) {
      this.backend = name;
      this.useChunking = name === 'chrome-sync';
      this._api = api;
      this.ready = true;
    },
  };

  // 由 src/entry/userscript.js 的启动序列显式调用 Store.bootSync()，保证 ES Module 加载期零副作用。


