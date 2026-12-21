#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const USERSCRIPT_PATH = path.join(ROOT, 'universal-smart-invert.user.js');
const OUT_DIR = path.join(ROOT, 'dev', 'media-shots');
fs.mkdirSync(OUT_DIR, { recursive: true });

const chromePath = ['/usr/bin/chromium', '/usr/bin/google-chrome'].find((p) => fs.existsSync(p));
if (!chromePath) throw new Error('Chromium not found');

const UA = 'Mozilla/5.0 (compatible; Google-Agent; +https://developers.google.com/crawling/docs/crawlers-fetchers/google-agent)';

class SimpleWS {
  constructor(wsUrl) {
    const u = new URL(wsUrl);
    this.buf = Buffer.alloc(0);
    this.sock = net.connect(Number(u.port), u.hostname, () => {
      const key = crypto.randomBytes(16).toString('base64');
      this.sock.write(
        `GET ${u.pathname}${u.search} HTTP/1.1\r\nHost: ${u.host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`
      );
    });
    let upgraded = false;
    this.sock.on('data', (chunk) => {
      this.buf = Buffer.concat([this.buf, chunk]);
      if (!upgraded) {
        const idx = this.buf.indexOf('\r\n\r\n');
        if (idx === -1) return;
        upgraded = true;
        this.buf = this.buf.slice(idx + 4);
        this.onopen && this.onopen();
      }
      this._drain();
    });
    this.sock.on('error', (e) => this.onerror && this.onerror(e));
  }
  _drain() {
    while (this.buf.length >= 2) {
      const b0 = this.buf[0], b1 = this.buf[1];
      let len = b1 & 0x7f, off = 2;
      if (len === 126) { if (this.buf.length < 4) return; len = this.buf.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (this.buf.length < 10) return; len = Number(this.buf.readBigUInt64BE(2)); off = 10; }
      if (this.buf.length < off + len) return;
      const payload = this.buf.slice(off, off + len);
      this.buf = this.buf.slice(off + len);
      const opcode = b0 & 0x0f;
      if (opcode === 0x1) this.onmessage && this.onmessage({ data: payload.toString('utf8') });
      else if (opcode === 0x9) this._sendFrame(payload, 0x8a);
    }
  }
  _sendFrame(payload, firstByte) {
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
  http.get(url, (r) => { let d = ''; r.on('data', (c) => d += c); r.on('end', () => res(d)); }).on('error', rej);
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function fetchUrlBuffer(url, referer, redirects = 0) {
  return new Promise((resolve) => {
    if (redirects > 4) return resolve({ ok: false, status: 0 });
    try {
      const u = new URL(url);
      const mod = u.protocol === 'https:' ? https : http;
      const req = mod.request(u, {
        method: 'GET',
        headers: {
          'User-Agent': UA,
          ...(referer ? { Referer: referer } : {}),
          Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
        },
        timeout: 8000,
        rejectUnauthorized: false,
      }, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          const next = new URL(res.headers.location, url).href;
          res.resume();
          return resolve(fetchUrlBuffer(next, referer, redirects + 1));
        }
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const buf = Buffer.concat(chunks);
          resolve({
            ok: res.statusCode >= 200 && res.statusCode < 300,
            status: res.statusCode,
            ct: res.headers['content-type'] || 'application/octet-stream',
            b64: buf.toString('base64'),
          });
        });
      });
      req.on('error', () => resolve({ ok: false, status: 0 }));
      req.on('timeout', () => { req.destroy(); resolve({ ok: false, status: 0 }); });
      req.end();
    } catch {
      resolve({ ok: false, status: 0 });
    }
  });
}

// ScriptCat GM shim with real cross-origin GM_xmlhttpRequest via CDP binding __cdpGmFetch
const GM_SHIM = `
(function(){
  const __s = Object.create(null);
  // 模拟老版本升级用户的旧存储: imagePolicy='balanced' + regionRender=false + sampleIntervalMs=250
  __s['svi:prefs'] = JSON.stringify({
    imagePolicy: 'balanced',
    regionRender: false,
    regionOverlayMax: 8,
    sampleIntervalMs: 250,
    whiteThreshold: 60,
    lumThreshold: 210
  });
  window.unsafeWindow = window;
  window.GM_info = { scriptHandler: 'ScriptCat', version: '1.5.2', script: { name: 'Universal Smart Invert' } };
  window.GM_getValue = (k, d) => (k in __s ? __s[k] : d);
  window.GM_setValue = (k, v) => { __s[k] = v; };
  window.GM_deleteValue = (k) => { delete __s[k]; };
  window.GM_listValues = () => Object.keys(__s);
  window.GM_registerMenuCommand = () => 1;
  window.GM_addStyle = (css) => {
    const s = document.createElement('style'); s.textContent = css;
    (document.head || document.documentElement).appendChild(s); return s;
  };
  let __reqId = 0;
  window.__cdpGmCbs = Object.create(null);
  window.__cdpGmResolve = (id, res) => {
    const cb = window.__cdpGmCbs[id];
    delete window.__cdpGmCbs[id];
    if (!cb) return;
    if (res && res.ok && res.b64) {
      const bin = atob(res.b64);
      const arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      const blob = new Blob([arr], { type: res.ct || 'application/octet-stream' });
      cb.onload && cb.onload({ status: res.status, response: cb.responseType === 'blob' ? blob : new TextDecoder().decode(arr) });
    } else {
      cb.onload && cb.onload({ status: res ? res.status : 0, response: null });
    }
  };
  window.GM_xmlhttpRequest = (opts) => {
    const id = ++__reqId;
    window.__cdpGmCbs[id] = opts;
    if (typeof window.__cdpGmFetch === 'function') {
      window.__cdpGmFetch(JSON.stringify({ id, url: opts.url, referer: opts.headers && opts.headers.Referer }));
    } else {
      opts.onerror && opts.onerror(new Error('no bridge'));
    }
  };
  window.GM = {
    getValue: async (k,d)=>window.GM_getValue(k,d),
    setValue: async (k,v)=>window.GM_setValue(k,v),
    deleteValue: async (k)=>window.GM_deleteValue(k),
    addStyle: window.GM_addStyle,
    xmlHttpRequest: window.GM_xmlhttpRequest,
  };
})();
`;

const VIDEO_BLOCKS_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<title>Live Video Block Partial Inversion & Rapid Cut Verification</title>
<style>
  body { margin:0; padding:24px; background:#0d1117; color:#e6edf3; font-family:system-ui,sans-serif; }
  h2 { margin:0 0 10px; font-size:15px; color:#58a6ff; }
  .grid { display:grid; grid-template-columns:1fr 1fr; gap:20px; }
  .box { position:relative; background:#161b22; border:1px solid #30363d; border-radius:12px; padding:14px; }
  .stage { position:relative; width:560px; height:320px; overflow:hidden; border-radius:8px; }
  video { display:block; width:560px; height:320px; object-fit:fill; }
  .meta { margin-top:8px; font-size:12px; color:#8b949e; font-family:monospace; }
</style>
</head>
<body>
  <div class="grid">
    <div class="box">
      <h2>A. 实时视频上下分块（上半暗色代码 + 下半白底文档）</h2>
      <div class="stage"><video id="vid-tb" autoplay muted playsinline></video></div>
      <div class="meta" id="meta-tb">pending...</div>
    </div>
    <div class="box">
      <h2>B. 实时视频异形白块（暗色底 + 不规则白色区域）</h2>
      <div class="stage"><video id="vid-irr" autoplay muted playsinline></video></div>
      <div class="meta" id="meta-irr">pending...</div>
    </div>
  </div>
<script>
  // Video A: Top dark IDE, Bottom white doc (tests full-256-pixel LuminanceDetector fix!)
  const cvA = document.createElement('canvas'); cvA.width = 560; cvA.height = 320;
  const ctxA = cvA.getContext('2d');
  let fA = 0;
  function drawA() {
    fA++;
    ctxA.fillStyle = '#0d1117'; ctxA.fillRect(0, 0, 560, 160);
    ctxA.fillStyle = '#58a6ff'; ctxA.font = 'bold 20px monospace';
    ctxA.fillText('TOP DARK IDE // frame ' + fA, 28, 70);
    ctxA.fillStyle = '#2ea043'; ctxA.fillRect(28, 100, 180, 18);
    ctxA.fillStyle = '#ffffff'; ctxA.fillRect(0, 160, 560, 160);
    ctxA.fillStyle = '#111111'; ctxA.font = 'bold 24px sans-serif';
    ctxA.fillText('BOTTOM WHITE SLIDE PANEL', 28, 220);
    ctxA.fillStyle = '#444444'; ctxA.font = '16px sans-serif';
    ctxA.fillText('Live playing frame #' + fA + ' (only bottom half should invert)', 28, 265);
    requestAnimationFrame(drawA);
  }
  drawA();
  const vidA = document.getElementById('vid-tb');
  vidA.srcObject = cvA.captureStream(24);
  vidA.play().catch(()=>{});

  // Video B: Dark bg + irregular white L-shape / circle cluster
  const cvB = document.createElement('canvas'); cvB.width = 560; cvB.height = 320;
  const ctxB = cvB.getContext('2d');
  let fB = 0;
  function drawB() {
    fB++;
    ctxB.fillStyle = '#101520'; ctxB.fillRect(0, 0, 560, 320);
    ctxB.fillStyle = '#38bdf8'; ctxB.font = 'bold 18px monospace';
    ctxB.fillText('DARK CANVAS #' + fB, 22, 42);
    // Irregular white polygon on right/center
    ctxB.fillStyle = '#ffffff';
    ctxB.beginPath();
    ctxB.arc(360, 160, 115, 0, Math.PI * 2);
    ctxB.fill();
    ctxB.fillRect(180, 190, 200, 95);
    ctxB.fillStyle = '#111111'; ctxB.font = 'bold 20px sans-serif';
    ctxB.fillText('WHITE REGION', 290, 165);
    ctxB.fillText('LIVE #' + fB, 210, 245);
    requestAnimationFrame(drawB);
  }
  drawB();
  const vidB = document.getElementById('vid-irr');
  vidB.srcObject = cvB.captureStream(24);
  vidB.play().catch(()=>{});
</script>
</body>
</html>`;

async function main() {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'svi-bili-'));
  const port = 9235;
  const chrome = spawn(chromePath, [
    '--headless=new',
    '--no-sandbox',
    '--ignore-certificate-errors',
    '--disable-gpu-sandbox',
    '--disable-dev-shm-usage',
    '--autoplay-policy=no-user-gesture-required',
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${userDataDir}`,
    '--window-size=1440,900',
    'about:blank',
  ], { stdio: 'ignore' });

  let ws;
  try {
    let target;
    for (let i = 0; i < 40; i++) {
      try {
        const list = JSON.parse(await httpGet(`http://127.0.0.1:${port}/json/list`));
        target = list.find((t) => t.type === 'page');
        if (target) break;
      } catch {}
      await sleep(150);
    }
    if (!target) throw new Error('CDP target not ready');

    ws = new SimpleWS(target.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });

    let cid = 0;
    const pending = new Map();
    const bindingHandlers = [];
    ws.onmessage = (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && pending.has(m.id)) {
        const p = pending.get(m.id);
        pending.delete(m.id);
        if (m.error) p.rej(new Error(m.error.message));
        else p.res(m.result);
      } else if (m.method === 'Runtime.bindingCalled') {
        for (const h of bindingHandlers) h(m.params);
      }
    };
    const cdp = (method, params = {}) => new Promise((res, rej) => {
      const id = ++cid;
      pending.set(id, { res, rej });
      ws.send(JSON.stringify({ id, method, params }));
    });

    await cdp('Page.enable');
    await cdp('Runtime.enable');
    await cdp('Runtime.addBinding', { name: '__cdpGmFetch' });
    await cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
    await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

    bindingHandlers.push(async (params) => {
      if (params.name !== '__cdpGmFetch') return;
      try {
        const { id, url, referer } = JSON.parse(params.payload);
        const r = await fetchUrlBuffer(url, referer);
        await cdp('Runtime.evaluate', {
          expression: `window.__cdpGmResolve(${id}, ${JSON.stringify(r)})`,
        }).catch(() => {});
      } catch {}
    });

    const userscript = fs.readFileSync(USERSCRIPT_PATH, 'utf8');

    // === TEST 1: Real Bilibili i0.hdslb.com covers inside exact Bilibili <picture>/card DOM + legacy prefs migration ===
    const biliHtml = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>Bilibili Real Covers Verification</title><style>
      body{margin:0;padding:24px;background:#18191c;color:#e3e5e7;font-family:system-ui,sans-serif;}
      h2{margin:0 0 14px;font-size:16px;color:#00aeec;}
      .reco_list{display:grid;grid-template-columns:repeat(3,336px);gap:18px;}
      .video-page-card-small{background:#222428;border-radius:8px;overflow:hidden;padding:10px;}
      .pic-box{position:relative;width:316px;height:178px;border-radius:6px;overflow:hidden;}
      .pic-box picture, .pic-box img{display:block;width:316px;height:178px;object-fit:cover;}
      .info{margin-top:8px;font-size:13px;}
    </style></head><body><h2>B站真实封面 (i0.hdslb.com .webp/.avif + picture 标签 + 老版本升级迁移)</h2><div class="reco_list">
      <div class="video-page-card-small"><div class="pic-box"><picture class="b-img__inner"><img src="https://i0.hdslb.com/bfs/archive/e142074c0e12fe30ce36facc8d40e7a446f4dfae.jpg@336w_190h_1c.webp" alt="OpenBSD"/></picture></div><div class="info">OpenBSD 封面 (.webp)</div></div>
      <div class="video-page-card-small"><div class="pic-box"><picture class="b-img__inner"><img src="https://i0.hdslb.com/bfs/archive/e8ad214e630d00349c9244011f7b547298a0e027.jpg@336w_190h_1c.webp" alt="Linux meme"/></picture></div><div class="info">Linux meme 封面 (.webp)</div></div>
      <div class="video-page-card-small"><div class="pic-box"><picture class="b-img__inner"><img src="https://i0.hdslb.com/bfs/archive/75ddad70f365b1f5b0ed19bb588396e6de58e9fd.jpg@336w_190h_1c.webp" alt="FreeBSD"/></picture></div><div class="info">FreeBSD 封面 (.webp)</div></div>
      <div class="video-page-card-small"><div class="pic-box"><picture class="b-img__inner"><img src="https://i0.hdslb.com/bfs/archive/dcaed9fb603ad28567a38dd05e3fb23bab818e2e.jpg@336w_190h_1c.webp" alt="Mac cmd"/></picture></div><div class="info">Mac Command 封面 (.webp)</div></div>
      <div class="video-page-card-small"><div class="pic-box"><picture class="b-img__inner"><img src="https://i0.hdslb.com/bfs/archive/963f4d4ce112ddd10bcae3aec6af7ed612b8c288.jpg@336w_190h_1c.webp" alt="HP-UX"/></picture></div><div class="info">HP-UX 封面 (.webp)</div></div>
      <div class="video-page-card-small"><div class="pic-box"><picture class="b-img__inner"><img id="white-cover-img" alt="Unix diagram"/></picture></div><div class="info">白底架构图封面 (.webp 模拟)</div></div>
    </div><script>
      (function(){
        const c = document.createElement('canvas'); c.width = 632; c.height = 356;
        const g = c.getContext('2d');
        g.fillStyle = '#ffffff'; g.fillRect(0, 0, 632, 356);
        g.strokeStyle = '#e5e7eb'; g.lineWidth = 1;
        for (let x = 0; x < 632; x += 28) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, 356); g.stroke(); }
        for (let y = 0; y < 356; y += 28) { g.beginPath(); g.moveTo(0, y); g.lineTo(632, y); g.stroke(); }
        g.fillStyle = '#111827'; g.font = 'bold 34px sans-serif';
        g.fillText('现代计算的家族树', 160, 110);
        g.font = 'bold 30px sans-serif';
        g.fillText('Unix、Linux 与 macOS', 140, 165);
        g.strokeStyle = '#111827'; g.lineWidth = 4;
        g.strokeRect(70, 205, 130, 80); g.strokeRect(250, 205, 130, 80); g.strokeRect(430, 205, 130, 80);
        g.font = 'bold 26px monospace';
        g.fillText('Unix', 102, 255); g.fillText('Linux', 278, 255); g.fillText('macOS', 456, 255);
        document.getElementById('white-cover-img').src = c.toDataURL('image/webp', 0.92);
      })();
    </script></body></html>`;
    const ft0 = await cdp('Page.getFrameTree');
    await cdp('Page.setDocumentContent', { frameId: ft0.frameTree.frame.id, html: biliHtml });
    await sleep(3000);
    await cdp('Runtime.evaluate', { expression: GM_SHIM });
    await cdp('Runtime.evaluate', { expression: userscript });
    await sleep(5000);

    const biliDiag = await cdp('Runtime.evaluate', {
      returnByValue: true,
      expression: `(() => {
        const svi = window.__svi;
        const eng = svi && svi.engines && svi.engines.image;
        const imgs = Array.from(document.querySelectorAll('img')).map((img) => {
          const r = img.getBoundingClientRect();
          const src = img.currentSrc || img.src || '';
          const dec = eng && eng.decisionBySrc ? eng.decisionBySrc.get(src) : null;
          return {
            w: Math.round(r.width), h: Math.round(r.height),
            nw: img.naturalWidth, nh: img.naturalHeight,
            alt: String(img.alt || '').slice(0, 32),
            src: src.slice(0, 80),
            inv: img.hasAttribute('data-svi-inverted'),
            reg: img.hasAttribute('data-svi-region'),
            dec: dec ? dec.verdict + ':' + dec.reason : null,
          };
        }).filter((x) => x.w >= 60 && x.h >= 40);
        const invImgs = imgs.filter((x) => x.inv || x.reg);
        return {
          title: document.title,
          migratedPolicy: svi && svi.prefs ? svi.prefs.imagePolicy : null,
          migratedRegionRender: svi && svi.prefs ? svi.prefs.regionRender : null,
          migratedInterval: svi && svi.prefs ? svi.prefs.sampleIntervalMs : null,
          totalVisibleImgs: imgs.length,
          invertedOrRegionCount: invImgs.length,
          regionOverlayCount: document.querySelectorAll('.svi-region-overlay').length,
          regionDiag: svi && svi.RegionRenderEngine ? svi.RegionRenderEngine.diagnostics() : null,
          invertedSamples: invImgs.slice(0, 8),
          allSamples: imgs.slice(0, 8),
        };
      })()`,
    });
    const biliShot = await cdp('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(OUT_DIR, 'bilibili-covers-live.png'), Buffer.from(biliShot.data, 'base64'));

    // === TEST 2: Live Video Block Partial Inversion (Top/Bottom split + Irregular shape) ===
    const frameTree = await cdp('Page.getFrameTree');
    await cdp('Page.setDocumentContent', { frameId: frameTree.frameTree.frame.id, html: VIDEO_BLOCKS_HTML });
    await sleep(600);
    await cdp('Runtime.evaluate', { expression: GM_SHIM });
    await cdp('Runtime.evaluate', { expression: userscript });
    await sleep(1200);

    const vidBlocksDiag = await cdp('Runtime.evaluate', {
      returnByValue: true,
      expression: `(() => {
        const svi = window.__svi;
        const vA = document.getElementById('vid-tb');
        const vB = document.getElementById('vid-irr');
        // Explicitly sync both live playing videos via regionRenderSyncVideo (just like HILStateMachine does for active video)
        const det = svi.engines && svi.engines.detector;
        const rA = det ? det.detect(vA) : null;
        const rB = det ? det.detect(vB) : null;
        if (rA) svi.regionRenderSyncVideo(vA, rA.whiteRatio);
        if (rB) svi.regionRenderSyncVideo(vB, rB.whiteRatio);
        const inspect = (v, r) => {
          const ovs = v.parentElement.querySelectorAll('.svi-region-overlay');
          const ov = ovs[0];
          return {
            whiteRatio: r ? Number(r.whiteRatio.toFixed(3)) : null,
            hasRegionAttr: v.hasAttribute('data-svi-region'),
            elFilter: getComputedStyle(v).filter,
            overlayCount: ovs.length,
            overlayMask: ov && ov.maskUrl ? 'png-alpha-mask' : 'none',
          };
        };
        const resA = inspect(vA, rA);
        const resB = inspect(vB, rB);
        document.getElementById('meta-tb').textContent = JSON.stringify(resA);
        document.getElementById('meta-irr').textContent = JSON.stringify(resB);
        return { topBottomVideo: resA, irregularVideo: resB };
      })()`,
    });
    await sleep(300);
    const vidShot = await cdp('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(OUT_DIR, 'video-blocks-live.png'), Buffer.from(vidShot.data, 'base64'));

    console.log(JSON.stringify({
      bilibiliLive: biliDiag.result.value,
      videoBlocksLive: vidBlocksDiag.result.value,
    }, null, 2));
  } finally {
    try { ws && ws.close(); } catch {}
    try { chrome.kill('SIGKILL'); } catch {}
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
