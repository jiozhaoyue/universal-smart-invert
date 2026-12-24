import { isExtensionMode } from '../platform/runtime.ts';
  // ==========================================
  // 7. 共存握手与 Shadow DOM 注册 (R7/R9-core)
  //    首个启动者通过 documentElement.dataset.sviOwner 认领页面 (5s 心跳),
  //    另一方 (userscript/extension) 见到新鲜异类认领 → 休眠启动, 杜绝双重滤镜
  // ==========================================
  const OWNER_KIND = isExtensionMode() ? 'ext' : 'us';
  const OWNER_FRESH_MS = 10000;
  const OWNER_HEARTBEAT_MS = 5000;

  function readOwnerClaim() {
    try {
      const de = document.documentElement;
      if (!de || !de.dataset || typeof de.dataset.sviOwner !== 'string') return null;
      const parts = de.dataset.sviOwner.split('|');
      const kind = parts[0];
      const ts = Number(parts[1]);
      if (!kind || !isFinite(ts)) return null;
      return { kind, ts, fresh: (Date.now() - ts) <= OWNER_FRESH_MS };
    } catch (e) {
      return null;
    }
  }

  // 启动裁定: 存在新鲜异类认领 → false (休眠启动); 否则可认领
  export function claimOwnership() {
    const existing = readOwnerClaim();
    if (existing && existing.fresh && existing.kind !== OWNER_KIND) return false;
    try {
      const de = document.documentElement;
      if (de && de.dataset) {
        de.dataset.sviOwner = OWNER_KIND + '|' + Date.now();
        setInterval(() => {
          try {
            const cur = readOwnerClaim();
            if (!cur || cur.kind === OWNER_KIND) {
              de.dataset.sviOwner = OWNER_KIND + '|' + Date.now();
            }
          } catch (e) { /* ignore */ }
        }, OWNER_HEARTBEAT_MS);
      }
    } catch (e) { /* ignore */ }
    return true;
  }

  const EXT_UI_HOST_RE = /(?:immersive-translate|grammarly|darkreader|bitwarden|lastpass|1password|svi-capsule|svi-modal)/i;
  function isForeignExtensionHost(el) {
    try {
      if (!el) return false;
      const sig = String(el.tagName || '') + ' ' + String(el.id || '') + ' ' + String(typeof el.className === 'string' ? el.className : '');
      return EXT_UI_HOST_RE.test(sig);
    } catch (e) { return false; }
  }

  // Shadow DOM 注册表: attachShadow 幂等补丁 + 既有开放根收集 + 有界遍历
  export const ShadowDomRegistry = {
    roots: new Set(),
    patched: false,

    install() {
      if (this.patched) return;
      if (typeof Element === 'undefined' || !Element.prototype || !Element.prototype.attachShadow) return;
      this.patched = true;
      const registry = this;
      const original = Element.prototype.attachShadow;
      try {
        Element.prototype.attachShadow = function (...args) {
          const root = original.apply(this, args);
          try {
            if (root && !isForeignExtensionHost(this)) registry.roots.add(root);
          } catch (e) { /* ignore */ }
          return root;
        };
      } catch (e) {
        this.patched = false;
      }
    },

    // 补丁安装前已存在的开放根: 有界一次性收集 (≤1000 元素)
    collectExisting(budget) {
      const cap = budget || 1000;
      try {
        const root = document.body || document.documentElement;
        if (!root || !root.querySelectorAll) return;
        const all = root.querySelectorAll('*');
        const n = Math.min(all.length, cap);
        for (let i = 0; i < n; i++) {
          const sr = all[i].shadowRoot;
          if (sr && !isForeignExtensionHost(all[i])) this.roots.add(sr);
        }
      } catch (e) { /* ignore */ }
    },

    // 有界遍历: 最多 maxRoots 个根
    forEachRoot(cb: any, maxRoots?: any) {
      const cap = maxRoots || 20;
      let i = 0;
      for (const root of this.roots) {
        if (i >= cap) break;
        i++;
        try { cb(root); } catch (e) { /* ignore */ }
      }
    },
  };

