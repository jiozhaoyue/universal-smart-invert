// src/entry/extension-sw.ts — Direct TypeScript source for extension/sw.js (compiled by esbuild)
// MV3 Service Worker: cross-origin image fetch helper for WebGL / Canvas pixel analysis.
// Store compliance (TEL-04):
//   - Strictly uses credentials: 'omit' (never reads or forwards cookies / auth headers).
//   - Enforces Content-Type media allowlist (image/* or application/octet-stream) and byte cap.
const SVI_MAX_BYTES = 12 * 1024 * 1024;
const SVI_ALLOWED_MIME_RE = /^(?:image\/[a-z0-9.+-]+|application\/octet-stream)$/i;

export function isAllowedMediaContentType(rawHeader: string | null | undefined): boolean {
  const mime = String(rawHeader || '').split(';')[0].trim().toLowerCase();
  if (!mime) return false;
  return SVI_ALLOWED_MIME_RE.test(mime);
}

const SVI_API: any = (typeof browser !== 'undefined' && browser && browser.runtime)
  ? browser
  : (typeof chrome !== 'undefined' ? chrome : null);

function uint8ToBase64(bytes: Uint8Array): string {
  const CHUNK = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const sub = bytes.subarray(i, i + CHUNK);
    binary += String.fromCharCode.apply(null, Array.from(sub));
  }
  return btoa(binary);
}

if (SVI_API && SVI_API.runtime && SVI_API.runtime.onMessage) {
  SVI_API.runtime.onMessage.addListener((msg: any, _sender: any, sendResponse: (res: any) => void) => {
    if (!msg || msg.type !== 'svi:fetchImage') return false;
    const url = typeof msg.url === 'string' ? msg.url.trim() : '';
    if (!url || !/^https?:\/\//i.test(url)) {
      sendResponse({ ok: false, error: 'invalid-url' });
      return false;
    }

    (async () => {
      try {
        const res = await fetch(url, { credentials: 'omit', redirect: 'follow' });
        if (!res.ok) {
          sendResponse({ ok: false, status: res.status });
          return;
        }
        const ctHeader = res.headers.get('content-type') || '';
        if (!isAllowedMediaContentType(ctHeader)) {
          sendResponse({ ok: false, error: 'disallowed-content-type' });
          return;
        }
        const clHeader = res.headers.get('content-length');
        if (clHeader && Number(clHeader) > SVI_MAX_BYTES) {
          sendResponse({ ok: false, error: 'too-large' });
          return;
        }
        const buf = await res.arrayBuffer();
        if (buf.byteLength > SVI_MAX_BYTES) {
          sendResponse({ ok: false, error: 'too-large' });
          return;
        }
        const mime = ctHeader.split(';')[0].trim() || 'image/png';
        const dataUrl = 'data:' + mime + ';base64,' + uint8ToBase64(new Uint8Array(buf));
        sendResponse({ ok: true, dataUrl });
      } catch (e: any) {
        sendResponse({ ok: false, error: String((e && e.message) || e) });
      }
    })();

    return true;
  });
}
