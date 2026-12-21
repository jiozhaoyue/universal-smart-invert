#!/usr/bin/env node
// scripts/verify-media-sites.mjs — Real Chromium screenshot & DOM verification across public no-login media websites.
// Prioritizes the userscript (universal-smart-invert.user.js) with full ScriptCat-compatible GM APIs,
// and also supports loading unpacked ScriptCat (--scriptcat-dir=/path/to/scriptcat) on VPS/local machines.
import { spawn } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import net from 'net';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SITES_PATH = path.join(ROOT, 'scripts', 'media-sites.json');
const USERSCRIPT_PATH = path.join(ROOT, 'universal-smart-invert.user.js');
const OUT_DIR = path.join(ROOT, 'dev', 'media-shots');
fs.mkdirSync(OUT_DIR, { recursive: true });

const args = process.argv.slice(2);
const filterIds = args.filter((a) => !a.startsWith('--'));
const scriptcatDirArg = (args.find((a) => a.startsWith('--scriptcat-dir=')) || '').split('=')[1] || '';
const chromePath = process.env.SVI_CHROME_PATH
  || ['/usr/bin/chromium', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium-browser'].find((p) => fs.existsSync(p));

if (!chromePath) {
  console.error('[verify-media] No Chrome/Chromium binary found');
  process.exit(1);
}

// Zero-dependency RFC6455 WebSocket client (works on Node 18+)
class SimpleWS {
  constructor(wsUrl) {
    const u = new URL(wsUrl);
    this.handlers = { open: [], message: [], error: [], close: [] };
    this.buf = Buffer.alloc(0);
    this.upgraded = false;
    this.sock = net.connect(Number(u.port || 80), u.hostname, () => {
      const key = crypto.randomBytes(16).toString('base64');
      this.sock.write(
        `GET ${u.pathname}${u.search} HTTP/1.1\r\nHost: ${u.host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n` +
        `Sec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`
      );
    });
    this.sock.on('data', (chunk) => {
      this.buf = Buffer.concat([this.buf, chunk]);
      if (!this.upgraded) {
        const idx = this.buf.indexOf('\r\n\r\n');
        if (idx === -1) return;
        this.buf = this.buf.subarray(idx + 4);
        this.upgraded = true;
        this._emit('open');
      }
      this._parseFrames();
    });
    this.sock.on('error', (e) => this._emit('error', e));
    this.sock.on('close', () => this._emit('close'));
  }
  _emit(ev, data) {
    if (this['on' + ev]) this['on' + ev](data);
    for (const fn of this.handlers[ev] || []) fn(data);
  }
  _parseFrames() {
    while (this.buf.length >= 2) {
      const b0 = this.buf[0], b1 = this.buf[1];
      const opcode = b0 & 0x0f;
      let len = b1 & 0x7f, offset = 2;
      if (len === 126) {
        if (this.buf.length < 4) return;
        len = this.buf.readUInt16BE(2); offset = 4;
      } else if (len === 127) {
        if (this.buf.length < 10) return;
        len = Number(this.buf.readBigUInt64BE(2)); offset = 10;
      }
      if (this.buf.length < offset + len) return;
      const payload = this.buf.subarray(offset, offset + len);
      this.buf = this.buf.subarray(offset + len);
      if (opcode === 1) this._emit('message', { data: payload.toString('utf8') });
      else if (opcode === 9) this._sendFrame(payload, 0x8a);
      else if (opcode === 8) this.close();
    }
  }
  _sendFrame(payload, firstByte = 0x81) {
    const mask = crypto.randomBytes(4);
    const len = payload.length;
    let hdr;
    if (len < 126) hdr = Buffer.from([firstByte, 0x80 | len]);
    else if (len < 65536) { hdr = Buffer.alloc(4); hdr[0] = firstByte; hdr[1] = 0x80 | 126; hdr.writeUInt16BE(len, 2); }
    else { hdr = Buffer.alloc(10); hdr[0] = firstByte; hdr[1] = 0x80 | 127; hdr.writeBigUInt64BE(BigInt(len), 2); }
    const masked = Buffer.alloc(len);
    for (let i = 0; i < len; i++) masked[i] = payload[i] ^ mask[i & 3];
    this.sock.write(Buffer.concat([hdr, mask, masked]));
  }
  send(str) { this._sendFrame(Buffer.from(str, 'utf8'), 0x81); }
  close() { try { this.sock.end(); } catch {} }
}

const httpGet = (url) => new Promise((res, rej) => {
  http.get(url, (r) => {
    let d = '';
    r.on('data', (c) => (d += c));
    r.on('end', () => res(d));
  }).on('error', rej);
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ScriptCat-compatible GM_* / GM.* runtime shim for deterministic headless CDP userscript testing
const SCRIPTCAT_GM_SHIM = `
(function(){
  const __store = Object.create(null);
  window.unsafeWindow = window;
  window.GM_info = { scriptHandler: 'ScriptCat', version: '1.5.2', script: { name: 'Universal Smart Invert' } };
  window.GM_getValue = (k, d) => (k in __store ? __store[k] : d);
  window.GM_setValue = (k, v) => { __store[k] = v; };
  window.GM_deleteValue = (k) => { delete __store[k]; };
  window.GM_listValues = () => Object.keys(__store);
  window.GM_registerMenuCommand = () => 1;
  window.GM_addStyle = (css) => {
    const s = document.createElement('style');
    s.textContent = css;
    const mount = () => { (document.head || document.documentElement).appendChild(s); };
    if (document.head || document.documentElement) mount();
    else document.addEventListener('DOMContentLoaded', mount, { once: true });
    return s;
  };
  const __xhrPending = new Map();
  let __xhrSeq = 0;
  window.__sviGmXhrResolve = (id, ok, status, ct, b64, errMsg) => {
    const cb = __xhrPending.get(id);
    if (!cb) return;
    __xhrPending.delete(id);
    if (!ok) { cb.onerror && cb.onerror(new Error(errMsg || 'xhr failed')); return; }
    try {
      const bin = atob(b64);
      const u8 = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      const resp = cb.responseType === 'blob' ? new Blob([u8], { type: ct || 'application/octet-stream' }) : new TextDecoder().decode(u8);
      cb.onload && cb.onload({ status, response: resp, responseHeaders: '' });
    } catch (e) { cb.onerror && cb.onerror(e); }
  };
  const xhrImpl = (opts) => {
    const o = opts || {};
    const id = ++__xhrSeq;
    __xhrPending.set(id, o);
    if (typeof window.__sviGmXhr === 'function') {
      window.__sviGmXhr(JSON.stringify({ id, url: o.url, headers: o.headers || {} }));
      return;
    }
    fetch(o.url, { credentials: 'omit' }).then(async (r) => {
      const buf = await r.arrayBuffer();
      const ct = r.headers.get('content-type') || 'application/octet-stream';
      const resp = o.responseType === 'blob' ? new Blob([buf], { type: ct }) : new TextDecoder().decode(buf);
      o.onload && o.onload({ status: r.status, response: resp, responseHeaders: '' });
    }).catch((e) => { o.onerror && o.onerror(e); });
  };
  window.GM_xmlhttpRequest = xhrImpl;
  window.GM = {
    getValue: async (k, d) => window.GM_getValue(k, d),
    setValue: async (k, v) => window.GM_setValue(k, v),
    deleteValue: async (k) => window.GM_deleteValue(k),
    xmlHttpRequest: xhrImpl,
    addStyle: window.GM_addStyle,
  };
})();
`;

async function main() {
  const catalog = JSON.parse(fs.readFileSync(SITES_PATH, 'utf8'));
  const sites = filterIds.length
    ? catalog.sites.filter((s) => filterIds.includes(s.id))
    : catalog.sites;
  const userScript = fs.readFileSync(USERSCRIPT_PATH, 'utf8');
  const port = 19310 + Math.floor(Math.random() * 500);
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'svi-media-verify-'));
  const chromeArgs = [
    '--headless=new',
    '--no-sandbox',
    '--disable-gpu',
    '--disable-dev-shm-usage',
    '--ignore-certificate-errors',
    '--autoplay-policy=no-user-gesture-required',
    '--user-agent=Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    `--remote-debugging-port=${port}`,
    '--window-size=1440,900',
    `--user-data-dir=${userDataDir}`,
  ];
  // Userscript injected directly at document_start via CDP with ScriptCat-compatible GM API shim

  const chrome = spawn(chromePath, chromeArgs, { stdio: 'ignore' });
  let cdp;
  const results = [];

  try {
    let wsUrl = null;
    for (let i = 0; i < 50; i++) {
      await sleep(200);
      try {
        const list = JSON.parse(await httpGet(`http://127.0.0.1:${port}/json/list`));
        const page = list.find((x) => x.type === 'page' && x.webSocketDebuggerUrl);
        if (page) { wsUrl = page.webSocketDebuggerUrl; break; }
      } catch {}
    }
    if (!wsUrl) throw new Error('Failed to attach to Chromium CDP');

    cdp = new SimpleWS(wsUrl);
    let cid = 0;
    const pending = new Map();
    let pageErrors = [];
    await new Promise((res, rej) => {
      cdp.onopen = res;
      cdp.onerror = rej;
      cdp.onmessage = (ev) => {
        const m = JSON.parse(ev.data);
        if (m.id && pending.has(m.id)) {
          const { resolve, reject } = pending.get(m.id);
          pending.delete(m.id);
          if (m.error) reject(m.error); else resolve(m.result);
        } else if (m.method === 'Runtime.bindingCalled' && m.params.name === '__sviGmXhr') {
          (async () => {
            let req;
            try { req = JSON.parse(m.params.payload); } catch { return; }
            try {
              const hdrs = Object.assign({
                'User-Agent': 'Mozilla/5.0 (compatible; Google-Agent; +https://developers.google.com/crawling/docs/crawlers-fetchers/google-agent)'
              }, req.headers || {});
              const r = await fetch(req.url, { headers: hdrs, redirect: 'follow' });
              const ab = await r.arrayBuffer();
              const b64 = Buffer.from(ab).toString('base64');
              const ct = r.headers.get('content-type') || 'application/octet-stream';
              send('Runtime.evaluate', {
                expression: `window.__sviGmXhrResolve && window.__sviGmXhrResolve(${req.id}, true, ${r.status}, ${JSON.stringify(ct)}, ${JSON.stringify(b64)}, "")`
              }).catch(() => {});
            } catch (err) {
              send('Runtime.evaluate', {
                expression: `window.__sviGmXhrResolve && window.__sviGmXhrResolve(${req.id}, false, 0, "", "", ${JSON.stringify(String(err))})`
              }).catch(() => {});
            }
          })();
        } else if (m.method === 'Runtime.exceptionThrown') {
          const desc = m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text || '';
          if (/SmartInvert|svi|TrustedHTML/i.test(desc)) pageErrors.push(desc);
        }
      };
    });
    const send = (method, params = {}, timeoutMs = 15000) => new Promise((resolve, reject) => {
      const id = ++cid;
      const timer = setTimeout(() => { if (pending.has(id)) { pending.delete(id); reject(new Error(`CDP timeout: ${method}`)); } }, timeoutMs);
      pending.set(id, { resolve: (v) => { clearTimeout(timer); resolve(v); }, reject: (e) => { clearTimeout(timer); reject(e); } });
      cdp.send(JSON.stringify({ id, method, params }));
    });

    await send('Page.enable');
    await send('Runtime.enable');
    await send('Runtime.addBinding', { name: '__sviGmXhr' });
    await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
    if (!scriptcatDirArg) {
      await send('Page.addScriptToEvaluateOnNewDocument', { source: SCRIPTCAT_GM_SHIM + '\n' + userScript });
    }

    for (const site of sites) {
      pageErrors = [];
      const t0 = Date.now();
      let navErr = '';
      try {
        const nav = await send('Page.navigate', { url: site.url });
        navErr = nav.errorText || '';
      } catch (e) {
        navErr = String(e.message || e);
      }
      await sleep(site.category === 'video-platform' ? 9000 : 5500);

      // Scroll slightly to trigger lazy-loaded media/covers, then scroll back to top
      try {
        await send('Runtime.evaluate', { expression: 'window.scrollTo(0, 400);' });
        await sleep(1200);
        await send('Runtime.evaluate', { expression: 'window.scrollTo(0, 0);' });
        await sleep(3000);
      } catch {}

      let metrics = null;
      try {
        const ev = await send('Runtime.evaluate', {
          returnByValue: true,
          expression: `(() => {
            const svi = window.__svi;
            const imgs = [...document.querySelectorAll('img')];
            const visibleImgs = imgs.filter(i => {
              const r = i.getBoundingClientRect();
              return r.width >= 48 && r.height >= 48;
            });
            const invertedImgs = imgs.filter(i => i.getAttribute('data-svi-inverted') === 'true');
            const bgInverted = document.querySelectorAll('[data-svi-bg-inverted="true"]').length;
            const videos = [...document.querySelectorAll('video, bwp-video canvas')];
            const invertedVideos = videos.filter(v => (getComputedStyle(v).filter || '').includes('invert('));
            const capsule = !!document.querySelector('.svi-capsule-root, #svi-capsule');
            return {
              title: document.title, contentType: document.contentType || '', docFilter: (getComputedStyle(document.documentElement).filter || 'none'), sviNonWeb: document.documentElement.getAttribute('data-svi-nonweb') || '',
              finalUrl: location.href,
              hasSvi: !!svi,
              version: svi && svi.version,
              imagePolicy: svi && svi.prefs ? svi.prefs.imagePolicy : null,
              capsuleVisible: capsule,
              totalImgs: imgs.length,
              visibleImgs: visibleImgs.length,
              invertedImgs: invertedImgs.length,
              bgInverted,
              videoCount: videos.length,
              invertedVideos: invertedVideos.length,
              videoInvertActive: !!(svi && svi.runtime && svi.runtime.invertActive),
              sampleInvertedSrcs: invertedImgs.slice(0, 5).map(i => (i.currentSrc || i.src || '').slice(0, 90)),
            };
          })()`
        });
        metrics = ev.result?.value || null;
      } catch (e) {
        metrics = { evalError: String(e) };
      }

      const shotFile = path.join(OUT_DIR, `${site.id}.png`);
      try {
        const shot = await send('Page.captureScreenshot', { format: 'png' });
        fs.writeFileSync(shotFile, Buffer.from(shot.data, 'base64'));
      } catch {}

      const rec = {
        id: site.id,
        name: site.name,
        category: site.category,
        url: site.url,
        navErr,
        elapsedMs: Date.now() - t0,
        sviErrors: pageErrors.slice(0, 5),
        metrics,
        screenshot: path.relative(ROOT, shotFile),
      };
      results.push(rec);
      const status = navErr ? `NAV_ERR(${navErr})` : (pageErrors.length ? `ERR(${pageErrors.length})` : 'OK');
      console.log(
        `[verify-media] ${site.id.padEnd(22)} | ${status.padEnd(10)} | ` +
        `imgs=${metrics?.visibleImgs ?? '-'} invImg=${metrics?.invertedImgs ?? '-'} bgInv=${metrics?.bgInverted ?? '-'} ` +
        `vid=${metrics?.videoCount ?? '-'} invVid=${metrics?.invertedVideos ?? '-'} nonweb=${metrics?.sviNonWeb || '-'} docF=${(metrics?.docFilter || 'none').slice(0,18)} | ${metrics?.title?.slice(0, 32) || metrics?.contentType || ''}`
      );
    }

    const reportPath = path.join(OUT_DIR, 'report.json');
    fs.writeFileSync(reportPath, JSON.stringify({ generatedAt: new Date().toISOString(), mode: scriptcatDirArg ? 'scriptcat-ext' : 'userscript-scriptcat-shim', results }, null, 2));
    console.log(`\n[verify-media] Saved ${results.length} screenshots + report -> ${reportPath}`);
  } finally {
    try { cdp && cdp.close(); } catch {}
    try { chrome.kill('SIGKILL'); } catch {}
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
  }
}

main().catch((e) => {
  console.error('[verify-media] Fatal:', e);
  process.exit(1);
});
