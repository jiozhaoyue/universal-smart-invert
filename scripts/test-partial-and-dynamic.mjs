#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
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

const GM_SHIM = `
(function(){
  const __s = Object.create(null);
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
  window.GM_xmlhttpRequest = () => {};
  window.GM = { getValue: async (k,d)=>window.GM_getValue(k,d), setValue: async (k,v)=>window.GM_setValue(k,v), deleteValue: async (k)=>window.GM_deleteValue(k), addStyle: window.GM_addStyle };
})();
`;

const TEST_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<title>2-Layer Partial & Dynamic Video Verification</title>
<style>
  body { margin:0; padding:24px; background:#0d1117; color:#e6edf3; font-family:system-ui,sans-serif; }
  h2 { margin:0 0 12px; font-size:16px; color:#58a6ff; }
  .grid { display:grid; grid-template-columns:1fr 1fr; gap:24px; }
  .box { position:relative; background:#161b22; border:1px solid #30363d; border-radius:12px; padding:14px; }
  .stage { position:relative; width:540px; height:300px; overflow:hidden; border-radius:8px; }
  img, video { display:block; width:540px; height:300px; object-fit:fill; }
  .meta { margin-top:8px; font-size:12px; color:#8b949e; font-family:monospace; }
</style>
</head>
<body>
  <div class="grid">
    <div class="box">
      <h2>1. 规则分屏强对比图（左白底图 + 右深色暗区）</h2>
      <div class="stage"><img id="img-regular" alt="regular-split" /></div>
      <div class="meta" id="meta-regular">pending...</div>
    </div>
    <div class="box">
      <h2>2. 不规则强对比图（深色背景 + 异形白色星形/圆块）</h2>
      <div class="stage"><img id="img-irregular" alt="irregular-blob" /></div>
      <div class="meta" id="meta-irregular">pending...</div>
    </div>
    <div class="box">
      <h2>3. 强对比分屏实时播放视频（左暗色 IDE + 右白底文档）</h2>
      <div class="stage"><video id="vid-split" autoplay muted playsinline></video></div>
      <div class="meta" id="meta-vid-split">pending...</div>
    </div>
    <div class="box">
      <h2>4. 动态播放视频（暗场 → 平滑渐白 → 纯白 → 暗场）</h2>
      <div class="stage"><video id="vid-dyn" autoplay muted playsinline></video></div>
      <div class="meta" id="meta-vid-dyn">pending...</div>
    </div>
  </div>
<script>
// Generate Scene 1: Regular 50/50 split image (Left pure white diagram, Right deep dark UI)
(function(){
  const c = document.createElement('canvas'); c.width = 560; c.height = 320;
  const g = c.getContext('2d');
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, 280, 320);
  g.fillStyle = '#111111'; g.font = 'bold 22px sans-serif';
  g.fillText('WHITE DIAGRAM', 45, 70);
  g.strokeStyle = '#1f2937'; g.lineWidth = 3;
  g.strokeRect(40, 110, 200, 70); g.strokeRect(40, 210, 200, 70);
  g.fillText('Node A -> Node B', 48, 152);
  g.fillStyle = '#101827'; g.fillRect(280, 0, 280, 320);
  g.fillStyle = '#38bdf8'; g.fillRect(310, 50, 220, 40);
  g.fillStyle = '#e2e8f0'; g.font = 'bold 20px sans-serif';
  g.fillText('DARK NATIVE SIDE', 325, 160);
  g.fillStyle = '#22c55e'; g.beginPath(); g.arc(420, 240, 45, 0, Math.PI*2); g.fill();
  document.getElementById('img-regular').src = c.toDataURL('image/png');
})();

// Generate Scene 2: Irregular white star + speech bubble on deep dark background
(function(){
  const c = document.createElement('canvas'); c.width = 560; c.height = 320;
  const g = c.getContext('2d');
  g.fillStyle = '#0f172a'; g.fillRect(0, 0, 560, 320);
  g.fillStyle = '#1e293b';
  for (let i = 0; i < 6; i++) g.fillRect(20 + i*90, 20, 60, 280);
  // Irregular 5-point star + big circle blob in pure white
  g.fillStyle = '#ffffff';
  g.beginPath();
  const cx = 280, cy = 160;
  for (let i = 0; i < 10; i++) {
    const r = (i % 2 === 0) ? 135 : 68;
    const a = -Math.PI/2 + i * Math.PI / 5;
    if (i === 0) g.moveTo(cx + r*Math.cos(a), cy + r*Math.sin(a));
    else g.lineTo(cx + r*Math.cos(a), cy + r*Math.sin(a));
  }
  g.closePath(); g.fill();
  g.fillStyle = '#111111'; g.font = 'bold 18px sans-serif';
  g.fillText('IRREGULAR WHITE', 202, 165);
  document.getElementById('img-irregular').src = c.toDataURL('image/png');
})();

// Generate Scene 3: Split-screen live playing video (Left dark IDE + Right blinding white doc)
(function(){
  const c = document.createElement('canvas'); c.width = 560; c.height = 320;
  const g = c.getContext('2d');
  let t = 0;
  function draw() {
    t++;
    // Left dark IDE
    g.fillStyle = '#0d1117'; g.fillRect(0, 0, 280, 320);
    g.fillStyle = '#79c0ff'; g.font = '15px monospace';
    g.fillText('const mode = "dark";', 20, 60);
    g.fillStyle = '#a5d6ff'; g.fillText('frame: ' + t, 20, 100);
    g.fillStyle = '#3fb950'; g.fillRect(20, 130, 120 + (t % 80), 16);
    // Right blinding white doc
    g.fillStyle = '#ffffff'; g.fillRect(280, 0, 280, 320);
    g.fillStyle = '#111111'; g.font = 'bold 20px sans-serif';
    g.fillText('WHITE DOC PANEL', 320, 80);
    g.fillStyle = '#333333'; g.font = '14px sans-serif';
    g.fillText('Live playing frame #' + t, 320, 140);
    g.fillRect(320, 180, 180, 6);
    g.fillRect(320, 210, 150, 6);
    requestAnimationFrame(draw);
  }
  draw();
  const v = document.getElementById('vid-split');
  v.srcObject = c.captureStream(30);
  v.play().catch(()=>{});
})();

// Generate Scene 4: Dynamic playing video controlled via window.__setDynPhase(phase)
window.__dynPhase = 'dark';
(function(){
  const c = document.createElement('canvas'); c.width = 560; c.height = 320;
  const g = c.getContext('2d');
  let fade = 0;
  function draw() {
    if (window.__dynPhase === 'dark') fade = 0;
    else if (window.__dynPhase === 'fade') fade = Math.min(1, fade + 0.08);
    else if (window.__dynPhase === 'white') fade = 1;
    const v = Math.round(16 + fade * 239);
    g.fillStyle = 'rgb(' + v + ',' + v + ',' + v + ')';
    g.fillRect(0, 0, 560, 320);
    g.fillStyle = fade > 0.5 ? '#111111' : '#e5e7eb';
    g.font = 'bold 26px sans-serif';
    g.fillText('PHASE: ' + window.__dynPhase.toUpperCase() + ' (' + Math.round(fade*100) + '%)', 90, 170);
    requestAnimationFrame(draw);
  }
  draw();
  const vid = document.getElementById('vid-dyn');
  vid.srcObject = c.captureStream(30);
  vid.play().catch(()=>{});
})();
</script>
</body>
</html>`;

async function main() {
  const userScript = fs.readFileSync(USERSCRIPT_PATH, 'utf8');
  const port = 19450 + Math.floor(Math.random() * 400);
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'svi-partial-'));
  const chrome = spawn(chromePath, [
    '--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
    '--autoplay-policy=no-user-gesture-required',
    `--remote-debugging-port=${port}`, '--window-size=1320,860',
    `--user-data-dir=${userDataDir}`,
  ], { stdio: 'ignore' });

  let cdp;
  try {
    let wsUrl = null;
    for (let i = 0; i < 40; i++) {
      await sleep(200);
      try {
        const list = JSON.parse(await httpGet(`http://127.0.0.1:${port}/json/list`));
        const page = list.find((x) => x.type === 'page' && x.webSocketDebuggerUrl);
        if (page) { wsUrl = page.webSocketDebuggerUrl; break; }
      } catch {}
    }
    if (!wsUrl) throw new Error('Failed to attach CDP');
    cdp = new SimpleWS(wsUrl);
    let cid = 0;
    const pending = new Map();
    await new Promise((res, rej) => {
      cdp.onopen = res; cdp.onerror = rej;
      cdp.onmessage = (ev) => {
        const m = JSON.parse(ev.data);
        if (m.id && pending.has(m.id)) {
          const { resolve, reject } = pending.get(m.id);
          pending.delete(m.id);
          if (m.error) reject(m.error); else resolve(m.result);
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
    await send('Emulation.setDeviceMetricsOverride', { width: 1320, height: 860, deviceScaleFactor: 1, mobile: false });
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });

    await send('Page.navigate', { url: 'https://example.com/' });
    await sleep(1500);
    const tree = await send('Page.getFrameTree');
    await send('Page.setDocumentContent', { frameId: tree.frameTree.frame.id, html: TEST_HTML });
    await sleep(1200);
    await send('Runtime.evaluate', { expression: GM_SHIM + '\n' + userScript });
    await sleep(3500);

    // Explicitly trigger split-video region sync on #vid-split AND dynamic fade test on #vid-dyn
    const eval1 = await send('Runtime.evaluate', {
      returnByValue: true,
      expression: `(() => {
        const svi = window.__svi;
        const imgR = document.getElementById('img-regular');
        const imgI = document.getElementById('img-irregular');
        const vidS = document.getElementById('vid-split');
        // Ensure split video is evaluated by 2-layer region engine
        if (svi && svi.regionRenderSyncVideo) svi.regionRenderSyncVideo(vidS, 0.5);
        const describeEl = (el) => {
          const stage = el.parentElement;
          const overlays = stage ? stage.querySelectorAll('.svi-region-overlay').length : 0;
          const ov = stage ? stage.querySelector('.svi-region-overlay') : null;
          const ovStyle = ov ? getComputedStyle(ov) : null;
          return {
            hasRegionAttr: el.hasAttribute('data-svi-region'),
            elFilter: getComputedStyle(el).filter,
            overlayCount: overlays,
            overlayBackdrop: ovStyle ? ovStyle.backdropFilter : 'none',
            overlayClip: ovStyle ? ovStyle.clipPath : 'none',
            overlayMask: ovStyle ? (ovStyle.maskImage !== 'none' ? 'png-alpha-mask' : 'none') : 'none',
          };
        };
        const rReg = describeEl(imgR);
        const rIrr = describeEl(imgI);
        const rVid = describeEl(vidS);
        document.getElementById('meta-regular').textContent = JSON.stringify(rReg);
        document.getElementById('meta-irregular').textContent = JSON.stringify(rIrr);
        document.getElementById('meta-vid-split').textContent = JSON.stringify(rVid);
        const diag = {
          href: location.href,
          siteActive: svi && svi.runtime && svi.runtime.siteActive,
          vidReady: vidS.readyState,
          vidW: vidS.videoWidth,
          vidH: vidS.videoHeight,
          vidGrid: svi && svi.regionGridFromVideo ? !!svi.regionGridFromVideo(vidS, 32) : false,
          vidMask: (() => { try { const g = svi.regionGridFromVideo(vidS, 32); return g ? svi.buildRegionMask(g) : null; } catch(e){ return String(e); } })(),
          imgRAttr: imgR.getAttribute('data-svi-checked-src') ? 'checked' : 'unchecked',
          imgRMask: (() => { try { return svi.regionDiagnostics ? svi.regionDiagnostics() : null; } catch(e){ return String(e); } })(),
          regLastDegrade: svi && svi.RegionRenderEngine ? svi.RegionRenderEngine.lastDegradeReason : null,
          dynDet: (() => { try { return svi.engines.detector.detect(document.getElementById('vid-dyn')); } catch(e){ return String(e); } })(),
        };
        return { rReg, rIrr, rVid, regionRender: svi && svi.prefs && svi.prefs.regionRender, diag };
      })()`
    });

    // Now test dynamic video fade-to-white transition latency on #vid-dyn
    const dynRes = await send('Runtime.evaluate', {
      returnByValue: true,
      awaitPromise: true,
      expression: `(async () => {
        const svi = window.__svi;
        const vid = document.getElementById('vid-dyn');
        const vidS = document.getElementById('vid-split');
        if (vidS) vidS.pause();
        if (svi && svi.engines && svi.engines.video) {
          svi.engines.video.currentVideo = vid;
        }
        if (svi && svi.engines && svi.engines.hil) {
          svi.engines.hil.setInvertState(vid, false, 'test-reset');
        }
        window.__dynPhase = 'dark';
        await new Promise(r => setTimeout(r, 400));
        const beforeDark = !!(svi && svi.runtime && svi.runtime.invertActive);
        const t0 = performance.now();
        window.__dynPhase = 'fade';
        let switchedMs = -1;
        for (let i = 0; i < 40; i++) {
          await new Promise(r => setTimeout(r, 50));
          if (svi && svi.engines && svi.engines.hil) svi.engines.hil.onFrame(vid);
          if (svi && svi.runtime && svi.runtime.invertActive) {
            switchedMs = Math.round(performance.now() - t0);
            break;
          }
        }
        const afterFadeFilter = getComputedStyle(vid).filter;
        document.getElementById('meta-vid-dyn').textContent =
          'beforeDark=' + beforeDark + ' switchedMs=' + switchedMs + 'ms filter=' + afterFadeFilter;
        return { beforeDark, switchedMs, afterFadeFilter };
      })()`
    });

    const shot = await send('Page.captureScreenshot', { format: 'png' });
    const shotPath = path.join(OUT_DIR, 'partial-and-dynamic.png');
    fs.writeFileSync(shotPath, Buffer.from(shot.data, 'base64'));

    console.log('[partial-and-dynamic] Results:', JSON.stringify({
      scenes: eval1.result.value,
      dynamicVideo: dynRes.result.value,
      screenshot: path.relative(ROOT, shotPath),
    }, null, 2));
  } finally {
    try { cdp && cdp.close(); } catch {}
    try { chrome.kill('SIGKILL'); } catch {}
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
