// scripts/audit-ui-shots.mjs — Headless Chrome visual & overflow audit for options.html, popup.html, and in-page panel.
import { spawn } from 'child_process';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SHOTS_DIR = path.join(ROOT, 'dev', 'shots');
fs.mkdirSync(SHOTS_DIR, { recursive: true });

const CHROME_PATH = process.env.SVI_CHROME_PATH
  || ['/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((p) => fs.existsSync(p));
if (!CHROME_PATH) {
  console.error('[audit-ui] No Chrome/Chromium found');
  process.exit(1);
}

const CDP_PORT = 9345;
const HTTP_PORT = 8795;
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.css': 'text/css', '.png': 'image/png' };

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  if (urlPath === '/probe.html') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>audit</title></head><body style="background:#0f161b;color:#eee;padding:24px"><h1>UI Audit</h1></body></html>');
    return;
  }
  const extRoot = path.resolve(ROOT, 'extension');
  const filePath = path.resolve(extRoot, urlPath.replace(/^\/+/, ''));
  const rel = path.relative(extRoot, filePath);
  if (!rel.startsWith('..') && !path.isAbsolute(rel) && fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
    res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream' });
    fs.createReadStream(filePath).pipe(res);
    return;
  }
  res.writeHead(404);
  res.end('not found');
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const getJson = (p) => new Promise((resolve, reject) => {
  http.get({ host: '127.0.0.1', port: CDP_PORT, path: p }, (res) => {
    let b = '';
    res.on('data', (c) => (b += c));
    res.on('end', () => { try { resolve(JSON.parse(b)); } catch (e) { reject(e); } });
  }).on('error', reject);
});

let chrome;
let userDataDir;

async function main() {
  await new Promise((r) => server.listen(HTTP_PORT, '127.0.0.1', r));
  userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'svi-ui-audit-'));
  chrome = spawn(CHROME_PATH, [
    `--remote-debugging-port=${CDP_PORT}`,
    `--user-data-dir=${userDataDir}`,
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--window-size=1280,900',
    'about:blank',
  ], { stdio: 'ignore' });

  let targets = null;
  for (let i = 0; i < 40; i++) {
    try { targets = await getJson('/json/list'); if (targets && targets.length) break; } catch {}
    await sleep(250);
  }
  if (!targets) throw new Error('CDP unreachable');
  const page = targets.find((t) => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });

  let seq = 0;
  const pending = new Map();
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
  };
  const send = (method, params = {}) => new Promise((res) => {
    const id = ++seq;
    pending.set(id, res);
    ws.send(JSON.stringify({ id, method, params }));
  });
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 300));
    return r.result?.result?.value;
  };
  const shot = async (name, full = false) => {
    const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: full });
    const out = path.join(SHOTS_DIR, `${name}.png`);
    fs.writeFileSync(out, Buffer.from(r.result.data, 'base64'));
    console.log(`[audit-ui] shot -> dev/shots/${name}.png`);
    return out;
  };

  await send('Runtime.enable');
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });

  // Inject minimal chrome.storage mock before loading extension HTML over HTTP
  const mockInit = `
    window.__sviMockStore = {};
    window.chrome = {
      runtime: { id: 'audit', getManifest: () => ({ version: '0.7.1' }), lastError: null, sendMessage: (_m, cb) => cb && cb(null), openOptionsPage: () => {} },
      storage: {
        sync: {
          get: (k, cb) => cb({ [k]: window.__sviMockStore[k] }),
          set: (obj, cb) => { Object.assign(window.__sviMockStore, obj); cb && cb(); },
          remove: (k, cb) => { delete window.__sviMockStore[k]; cb && cb(); },
        },
        local: {
          get: (k, cb) => cb({ [k]: window.__sviMockStore[k] }),
          set: (obj, cb) => { Object.assign(window.__sviMockStore, obj); cb && cb(); },
          remove: (k, cb) => { delete window.__sviMockStore[k]; cb && cb(); },
        },
      },
      tabs: { query: (_q, cb) => cb([{ id: 1 }]), sendMessage: (_t, _m, cb) => cb && cb(null) },
    };
  `;
  await send('Page.addScriptToEvaluateOnNewDocument', { source: mockInit });

  const report = {};

  // 1. options.html (basic mode)
  await send('Page.navigate', { url: `http://127.0.0.1:${HTTP_PORT}/options.html` });
  await sleep(900);
  report.optionsBasic = await ev(`(() => ({
    visible: window.__sviOptions?.visibleCount,
    total: window.__sviOptions?.itemCount,
    overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    sw: document.documentElement.scrollWidth,
    cw: document.documentElement.clientWidth,
    tierBasic: document.getElementById('tier-basic')?.getAttribute('aria-pressed'),
    bg: getComputedStyle(document.body).backgroundColor,
  }))()`);
  await shot('audit-071-options-basic', true);

  // 2. options.html (all mode)
  await ev(`document.getElementById('tier-all').click()`);
  await sleep(400);
  report.optionsAll = await ev(`(() => ({
    visible: window.__sviOptions?.visibleCount,
    overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    sw: document.documentElement.scrollWidth,
    cw: document.documentElement.clientWidth,
  }))()`);
  await shot('audit-071-options-all', false);

  // 3. options.html (narrow 420px mobile check)
  await send('Emulation.setDeviceMetricsOverride', { width: 420, height: 900, deviceScaleFactor: 1, mobile: true });
  await sleep(300);
  report.optionsNarrow = await ev(`(() => ({
    overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    sw: document.documentElement.scrollWidth,
    cw: document.documentElement.clientWidth,
  }))()`);
  await shot('audit-071-options-narrow', false);

  // 4. In-page settings panel (global tab + new toolbar)
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: `http://127.0.0.1:${HTTP_PORT}/probe.html` });
  await sleep(700);
  const src = fs.readFileSync(path.join(ROOT, 'universal-smart-invert.user.js'), 'utf8')
    .replace(/\/\/ ==UserScript==[\s\S]*?\/\/ ==\/UserScript==/, '').trim();
  await ev(src);
  await sleep(800);
  await ev(`window.__svi.ui.openSettingsModal(); (() => { const t = [...document.querySelectorAll('.svi4-tab')].find(b => b.textContent === '全局'); if (t) t.click(); })()`);
  await sleep(400);
  report.panelGlobalAll = await ev(`(() => {
    const win = document.querySelector('.svi-modal-window');
    return {
      hasToolbar: !!document.querySelector('.svi4-toolbar'),
      overflowX: win ? win.scrollWidth > win.clientWidth + 1 : null,
      visibleSections: [...document.querySelectorAll('[data-svi-panel-tier]')].filter(e => e.style.display !== 'none').length,
    };
  })()`);
  await shot('audit-071-panel-global', false);

  await ev(`document.querySelector('.svi4-tier-btn')?.click()`);
  await sleep(250);
  report.panelGlobalBasic = await ev(`(() => ({
    visibleSections: [...document.querySelectorAll('[data-svi-panel-tier]')].filter(e => e.style.display !== 'none').length,
  }))()`);

  const reportPath = path.join(SHOTS_DIR, 'audit-071-report.json');
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n', 'utf8');
  console.log('[audit-ui] REPORT:', JSON.stringify(report, null, 2));
  ws.close();

  if (report.optionsBasic.overflowX || report.optionsAll.overflowX || report.optionsNarrow.overflowX || report.panelGlobalAll.overflowX) {
    throw new Error('Horizontal overflow detected in UI audit!');
  }
}

main()
  .catch((e) => { console.error('[audit-ui] FAILED:', e); process.exitCode = 1; })
  .finally(() => {
    try { chrome?.kill(); } catch {}
    try { server.close(); } catch {}
    try { if (userDataDir) fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
  });
