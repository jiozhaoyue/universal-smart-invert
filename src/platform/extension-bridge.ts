// src/platform/extension-bridge.ts — Typed MV3 extension content-script bridge (SW cross-origin fetch + DOM style)
import { registerPlatformBridge } from './runtime.ts';

export function isSafePageFetch(url: string): boolean {
  try {
    const s = String(url || '');
    if (/^(data:|blob:)/i.test(s)) return true;
    if (typeof location === 'undefined' || !location.origin) return false;
    const u = new URL(s, location.href);
    return u.origin === location.origin;
  } catch {
    return false;
  }
}

function xhrViaSw(opts: GmXhrOptions, onFail: () => void): void {
  let settled = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const once = <T extends (...args: any[]) => void>(fn: T) => {
    return (...args: Parameters<T>) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      fn(...args);
    };
  };
  const fail = once(onFail);
  try {
    if (typeof chrome === 'undefined' || !chrome.runtime || typeof chrome.runtime.sendMessage !== 'function') {
      fail();
      return;
    }
    if (opts.timeout && opts.timeout > 0) timer = setTimeout(fail, opts.timeout);
    chrome.runtime.sendMessage({ type: 'svi-fetch-bytes', url: opts.url }, (res: any) => {
      const lastErr = typeof chrome.runtime.lastError !== 'undefined' ? chrome.runtime.lastError : null;
      if (lastErr || !res || !res.ok || typeof res.b64 !== 'string') {
        fail();
        return;
      }
      const done = once(() => {
        try {
          const bin = atob(res.b64);
          const u8 = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
          const blob = new Blob([u8], { type: res.type || 'application/octet-stream' });
          if (typeof opts.onload === 'function') opts.onload({ status: 200, response: blob, responseHeaders: '' });
        } catch (e) {
          if (typeof opts.onerror === 'function') opts.onerror(e);
        }
      });
      done();
    });
  } catch {
    fail();
  }
}

function xhrViaFetch(opts: GmXhrOptions): void {
  const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  if (ctrl && opts.timeout && opts.timeout > 0) {
    timer = setTimeout(() => {
      timedOut = true;
      try { ctrl.abort(); } catch { /* ignore */ }
    }, opts.timeout);
  }
  fetch(opts.url, { method: opts.method || 'GET', signal: ctrl ? ctrl.signal : undefined })
    .then((res): Promise<{ status: number; response: any }> => {
      if (opts.responseType === 'blob') {
        return res.blob().then((blob) => ({ status: res.status, response: blob }));
      }
      return res.text().then((text) => ({ status: res.status, response: text }));
    })
    .then((result) => {
      if (timer) clearTimeout(timer);
      if (typeof opts.onload === 'function') opts.onload(result);
    })
    .catch((err) => {
      if (timer) clearTimeout(timer);
      if (timedOut) {
        if (typeof opts.ontimeout === 'function') opts.ontimeout();
        return;
      }
      if (typeof opts.onerror === 'function') opts.onerror(err);
    });
}

export function extensionGmXhr(opts: GmXhrOptions): void {
  const o = opts || ({ url: '' } as GmXhrOptions);
  if (o.responseType !== 'blob' || o.method === 'POST') {
    xhrViaFetch(o);
    return;
  }
  if (isSafePageFetch(o.url)) {
    xhrViaFetch(o);
    return;
  }
  let fellBack = false;
  xhrViaSw(o, () => {
    if (fellBack) return;
    fellBack = true;
    // Cross-origin resources must NOT fall back to page fetch (avoids DevTools CORS spam)
    if (typeof o.onerror === 'function') o.onerror(new Error('cross-origin sw fetch unavailable'));
  });
}

export function extensionAddStyle(css: string): HTMLStyleElement {
  const existing = document.getElementById('svi-main-style') as HTMLStyleElement | null;
  if (existing && existing.isConnected) return existing;
  const root = document.head || document.documentElement;
  if (!root) throw new Error('document root not ready');
  const el = document.createElement('style');
  el.id = 'svi-main-style';
  el.textContent = String(css);
  root.appendChild(el);
  return el;
}

export function installExtensionBridge(): void {
  registerPlatformBridge({
    extMode: true,
    xhr: extensionGmXhr,
    addStyle: extensionAddStyle,
  });
}
