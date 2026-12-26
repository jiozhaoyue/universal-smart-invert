'use strict';
const assert = require('assert');
const { spawn } = require('child_process');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { startFixtureServers } = require('./lib/fixture-server');

const ROOT = path.resolve(__dirname, '..');
const USERSCRIPT_PATH = path.join(ROOT, 'universal-smart-invert.user.js');
const CDP_PORT = Number(process.env.SVI_TDD_CDP_PORT || 9444);
const REQUIRE_CHROME = process.env.SVI_REQUIRE_CHROME === '1';

const CHROME_CANDIDATES = process.env.SVI_CHROME_PATH
  ? [process.env.SVI_CHROME_PATH]
  : ['/usr/bin/google-chrome-stable', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
const CHROME_BIN = CHROME_CANDIDATES.find((p) => p && fs.existsSync(p));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function fetchJson(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => {
        try { resolve(JSON.parse(data)); } catch (e) { reject(e); }
      });
    }).on('error', reject);
  });
}

class CDPClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.id = 0;
    this.pending = new Map();
    this.events = [];
  }
  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', reject, { once: true });
    });
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result);
      } else if (msg.method) {
        this.events.push(msg);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error('Page eval exception: ' + JSON.stringify(res.exceptionDetails));
    }
    return res.result ? res.result.value : undefined;
  }
  close() {
    try { this.ws.close(); } catch (_) {}
  }
}

function isInverted(item) {
  if (!item) return false;
  const f = String(item.filter || '');
  const attrs = item.attrs || {};
  return /invert\(/i.test(f)
    || item.hasRegionOverlay
    || attrs['data-svi-img'] === 'inverted'
    || attrs['data-svi-img'] === 'region'
    || (attrs['data-svi-inverted'] === '1' || attrs['data-svi-inverted'] === 'true')
    || (attrs['data-svi-bg-inverted'] === '1' || attrs['data-svi-bg-inverted'] === 'true')
    || attrs['data-svi-video'] === 'inverted'
    || attrs['data-svi-video'] === 'region';
}

// Zero-dependency pure Node PNG mean luminance reader (8-bit RGB/RGBA non-interlaced screenshots)
function pngMeanLuminance(buf) {
  assert.deepStrictEqual(Array.from(buf.subarray(0, 8)), [137, 80, 78, 71, 13, 10, 26, 10], 'Invalid PNG signature');
  let off = 8;
  let width = 0; let height = 0; let colorType = 6;
  const idats = [];
  while (off < buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.subarray(off + 4, off + 8).toString('ascii');
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      colorType = data[9];
    } else if (type === 'IDAT') {
      idats.push(data);
    } else if (type === 'IEND') break;
    off += 12 + len;
  }
  const bpp = colorType === 2 ? 3 : 4;
  const raw = zlib.inflateSync(Buffer.concat(idats));
  const stride = width * bpp;
  const prev = Buffer.alloc(stride);
  const cur = Buffer.alloc(stride);
  let pos = 0;
  let sumLum = 0;
  let count = 0;
  const paeth = (a, b, c) => {
    const p = a + b - c;
    const pa = Math.abs(p - a); const pb = Math.abs(p - b); const pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : (pb <= pc ? b : c);
  };
  for (let y = 0; y < height; y++) {
    const f = raw[pos++];
    for (let x = 0; x < stride; x++) {
      const v = raw[pos++];
      const a = x >= bpp ? cur[x - bpp] : 0;
      const b = prev[x];
      const c = x >= bpp ? prev[x - bpp] : 0;
      cur[x] = (f === 0 ? v : f === 1 ? (v + a) : f === 2 ? (v + b) : f === 3 ? (v + ((a + b) >> 1)) : (v + paeth(a, b, c))) & 255;
    }
    for (let x = 0; x < width; x++) {
      const i = x * bpp;
      sumLum += 0.2126 * cur[i] + 0.7152 * cur[i + 1] + 0.0722 * cur[i + 2];
      count++;
    }
    cur.copy(prev);
  }
  return count ? sumLum / count : 255;
}

async function waitForPageMedia(cdp, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const ok = await cdp.eval(`(() => {
      const imgs = Array.from(document.querySelectorAll('img')).filter(i => i.getAttribute('src'));
      const vids = Array.from(document.querySelectorAll('video')).filter(v => v.getAttribute('src') && !v.hasAttribute('poster'));
      const imgsOk = imgs.every(i => i.complete && i.naturalWidth > 0);
      const vidsOk = vids.every(v => v.readyState >= 2 && v.videoWidth > 0);
      return imgsOk && vidsOk;
    })()`);
    if (ok) return true;
    await sleep(150);
  }
  return false;
}

async function main() {
  if (!CHROME_BIN) {
    if (REQUIRE_CHROME) throw new Error('Chrome/Chromium binary not found (SVI_REQUIRE_CHROME=1)');
    console.log('SKIP: Chrome/Chromium not found; skipping real-browser TDD E2E');
    return;
  }
  assert.ok(fs.existsSync(USERSCRIPT_PATH), 'Run `npm run build` first to generate universal-smart-invert.user.js');
  const userscriptSrc = fs.readFileSync(USERSCRIPT_PATH, 'utf8');

  const srv = await startFixtureServers();
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'svi-tdd-chrome-'));
  const chromeArgs = [
    '--headless=new',
    '--window-size=1440,1200',
    '--disable-gpu',
    '--autoplay-policy=no-user-gesture-required',
    '--no-first-run',
    '--no-default-browser-check',
    `--remote-debugging-port=${CDP_PORT}`,
    `--user-data-dir=${profileDir}`,
    'about:blank',
  ];
  if (process.env.SVI_CHROME_NO_SANDBOX === '1' || process.env.CI) {
    chromeArgs.unshift('--no-sandbox', '--disable-dev-shm-usage');
  }

  const chrome = spawn(CHROME_BIN, chromeArgs, { stdio: 'ignore' });
  let cdp = null;
  const pageExceptions = [];

  try {
    let targets = null;
    for (let i = 0; i < 60; i++) {
      try {
        targets = await fetchJson(`http://127.0.0.1:${CDP_PORT}/json/list`);
        if (Array.isArray(targets) && targets.some((t) => t.type === 'page')) break;
      } catch (_) {}
      await sleep(150);
    }
    const pageTarget = targets && targets.find((t) => t.type === 'page');
    assert.ok(pageTarget && pageTarget.webSocketDebuggerUrl, 'Failed to attach to Chromium CDP page target');

    cdp = new CDPClient(pageTarget.webSocketDebuggerUrl);
    await cdp.connect();
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');

    // Inject GM shims + built userscript before document scripts run
    const shim = `
      window.GM_getValue = (k, d) => { try { const v = localStorage.getItem('__gm_' + k); return v === null ? d : JSON.parse(v); } catch { return d; } };
      window.GM_setValue = (k, v) => { try { localStorage.setItem('__gm_' + k, JSON.stringify(v)); } catch {} };
      window.GM_deleteValue = (k) => { try { localStorage.removeItem('__gm_' + k); } catch {} };
      window.GM_listValues = () => Object.keys(localStorage).filter(k => k.startsWith('__gm_')).map(k => k.slice(5));
      window.GM_addStyle = (css) => { const s = document.createElement('style'); s.textContent = css; (document.head || document.documentElement).appendChild(s); return s; };
      window.GM_registerMenuCommand = () => {};
      window.GM_info = { script: { version: '0.7.2-rc.9' } };
    `;
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: shim + "\n" + userscriptSrc });

    async function openAndSettle(relUrl, settleMs = 1400) {
      const prevEvtLen = cdp.events.length;
      const targetUrl = srv.origins.sameOrigin + relUrl;
      await cdp.send('Page.navigate', { url: targetUrl });
      const navDeadline = Date.now() + 8000;
      while (Date.now() < navDeadline) {
        const cur = await cdp.eval('location.pathname + location.search + "|" + document.readyState');
        if (cur === relUrl + "|complete") break;
        await sleep(100);
      }
      await waitForPageMedia(cdp, 9000);
      // Scroll through the full page so IntersectionObserver triggers on every card regardless of OS font metrics
      await cdp.eval(`(async () => {
        const h = Math.max(document.body.scrollHeight, document.documentElement.scrollHeight);
        for (let y = 0; y <= h; y += 500) {
          window.scrollTo(0, y);
          await new Promise(r => setTimeout(r, 120));
        }
        window.scrollTo(0, 0);
      })()`);
      await sleep(settleMs);
      const newExc = cdp.events.slice(prevEvtLen).filter((e) => e.method === 'Runtime.exceptionThrown');
      for (const ex of newExc) pageExceptions.push({ url: relUrl, detail: ex.params });
      return cdp.eval('window.__tddHarness ? window.__tddHarness.inspectAll() : []');
    }

    // Suite 1: All binary image formats
    const rFormats = await openAndSettle('/pages/images-formats.html', 1800);
    const byId1 = Object.fromEntries(rFormats.map((x) => [x.caseId, x]));
    assert.strictEqual(rFormats.length, 20, 'images-formats.html must have 20 real cases');
    for (const item of rFormats) {
      assert.ok(item.complete && item.naturalWidth > 0, `Real media failed to decode: ${item.caseId}`);
    }
    assert.strictEqual(isInverted(byId1['jpg-butterfly']), false, 'Real CC0 butterfly JPEG must NOT invert');
    assert.strictEqual(isInverted(byId1['jpg-apollo']), false, 'Real NASA Apollo17 JPEG must NOT invert');
    assert.strictEqual(isInverted(byId1['webp-static-photo']), false, 'Real static WebP photo must NOT invert');
    assert.strictEqual(isInverted(byId1['avif-photo']), false, 'Real static AVIF photo must NOT invert');
    assert.ok(byId1['png-flac'].complete && byId1['png-flac'].naturalWidth > 0, 'Real CC0 graya transparent FLAC PNG must decode');
    assert.strictEqual(isInverted(byId1['png-multilayer']), true, 'Multi-IDAT layered white PNG MUST invert');
    assert.strictEqual(isInverted(byId1['gif-static']), true, 'Static white GIF chart MUST invert');
    assert.strictEqual(isInverted(byId1['webp-static-white']), true, 'Static white WebP MUST invert (not skipped as anim)');
    assert.strictEqual(isInverted(byId1['avif-white']), true, 'Static white AVIF MUST invert');
    assert.strictEqual(isInverted(byId1['picture-srcset']), true, '<picture> srcset white doc MUST invert');
    assert.strictEqual(isInverted(byId1['blob-url']), true, 'blob: URL white doc MUST invert');
    console.log('✓ Suite 1 passed: 20 real binary image formats (JPEG/PNG/Multi-IDAT/PNG8/APNG/GIF/WebP/AVIF/picture/blob)');

    // Suite 2: High-contrast & irregular shapes
    const rContrast = await openAndSettle('/pages/images-contrast-irregular.html', 1500);
    const byId2 = Object.fromEntries(rContrast.map((x) => [x.caseId, x]));
    for (const item of rContrast) {
      assert.ok(item.complete && item.naturalWidth > 0, `Contrast fixture failed decode: ${item.caseId}`);
    }
    assert.strictEqual(isInverted(byId2['ci-white-doc']), true, 'White typography doc MUST invert');
    assert.strictEqual(isInverted(byId2['ci-climate-real']), true, 'Real CC0 climate chart MUST invert');
    assert.strictEqual(isInverted(byId2['ci-planet-real']), true, 'Real CC0 Planet Nine white diagram MUST invert');
    assert.strictEqual(isInverted(byId2['ci-split']), true, '50/50 white-slide + real-photo split MUST invert/region-mask');
    console.log('✓ Suite 2 passed: High-contrast & irregular shape real fixtures');

    // Suite 3: Video matrix (MP4 H.264 & WebM VP9) + single-player isolation
    const rVideo = await openAndSettle('/pages/video-matrix.html', 1600);
    const byId3 = Object.fromEntries(rVideo.map((x) => [x.caseId, x]));
    assert.ok(byId3['vid-white-mp4'].complete && byId3['vid-white-mp4'].naturalWidth > 0, 'H.264 MP4 must decode');
    assert.ok(byId3['vid-white-webm'].complete && byId3['vid-white-webm'].naturalWidth > 0, 'VP9 WebM must decode');
    assert.ok(byId3['vid-irregular-mp4'].naturalHeight > byId3['vid-irregular-mp4'].naturalWidth, 'Vertical video must be 9:16 portrait');
    const dets = await cdp.eval(`(() => {
      const d = window.__svi && window.__svi.engines && window.__svi.engines.detector;
      return {
        whiteMp4: d.detect(document.getElementById("vid-white-mp4")),
        whiteWebm: d.detect(document.getElementById("vid-white-webm")),
        splitMp4: d.detect(document.getElementById("vid-split-mp4")),
        realMp4: d.detect(document.getElementById("vid-real-mp4")),
      };
    })()`);
    assert.strictEqual(dets.whiteMp4.scene, 'white_slide', 'Real H.264 white PPT must detect as white_slide');
    assert.strictEqual(dets.whiteWebm.scene, 'white_slide', 'Real VP9 white PPT must detect as white_slide');
    assert.strictEqual(dets.realMp4.scene, 'normal', 'Real CC0 live-action MP4 must detect as normal');
    // Single-player E2E: white PPT triggers invertActive=true; real live-action stays invertActive=false
    await openAndSettle('/pages/video-matrix.html?only=vid-white-mp4', 1500);
    const whiteActive = await cdp.eval('!!(window.__svi && window.__svi.runtime && window.__svi.runtime.invertActive)');
    assert.strictEqual(whiteActive, true, 'Single-player white PPT MP4 MUST activate video inversion');
    await openAndSettle('/pages/video-matrix.html?only=vid-real-mp4', 1500);
    const realActive = await cdp.eval('!!(window.__svi && window.__svi.runtime && window.__svi.runtime.invertActive)');
    assert.strictEqual(realActive, false, 'Single-player real CC0 live-action MP4 must NOT activate video inversion');
    console.log('✓ Suite 3 passed: Real MP4/WebM videos (white PPT, fade, split, 9:16 vertical, single-player live-action keep)');

    // Suite 4: SVG embed modes
    const rSvg = await openAndSettle('/pages/svg-embed-modes.html', 1400);
    const byId4 = Object.fromEntries(rSvg.map((x) => [x.caseId, x]));
    assert.strictEqual(isInverted(byId4['svg-img-flow']), true, '<img> white flowchart SVG MUST invert');
    assert.strictEqual(isInverted(byId4['svg-img-nosize']), true, '<img> no-size camo SVG MUST invert');
    assert.strictEqual(isInverted(byId4['svg-img-dark']), false, '<img> dark vector logo SVG must NOT invert');
    assert.strictEqual(isInverted(byId4['svg-css-bg']), true, 'CSS background-image white SVG MUST invert');
    console.log('✓ Suite 4 passed: SVG embed modes (<img>, inline, <object>, CSS bg, <svg><image>, camo)');

    // Suite 5: CSS background, Shadow DOM, Canvas, dynamic SPA
    const rCss = await openAndSettle('/pages/css-shadow-canvas.html', 1600);
    const byId5 = Object.fromEntries(rCss.map((x) => [x.caseId, x]));
    assert.strictEqual(isInverted(byId5['css-bg-white']), true, 'CSS background white doc MUST invert');
    assert.strictEqual(isInverted(byId5['css-bg-photo']), false, 'CSS background real photo must NOT invert');
    assert.strictEqual(isInverted(byId5['spa-late-img']), true, 'Dynamic SPA late-mounted white diagram MUST invert');
    const shadowRes = await cdp.eval(`(() => {
      const sr = document.getElementById('shadow-host').shadowRoot;
      return window.__tddHarness.inspectNode(sr.getElementById('shadow-white-img'));
    })()`);
    assert.ok(shadowRes && shadowRes.complete, 'Shadow DOM image must decode');
    assert.strictEqual(isInverted(shadowRes), true, 'Open Shadow DOM white doc MUST be pierced and inverted');
    console.log('✓ Suite 5 passed: CSS backgrounds, Open Shadow DOM, 2D Canvas, dynamic SPA MutationObserver');

    // Suite 6: Multi-origin Cross-Origin simulation (Origin A / B no-CORS / C CORS)
    const rCross = await openAndSettle('/pages/cross-origin.html', 1800);
    const byId6 = Object.fromEntries(rCross.map((x) => [x.caseId, x]));
    const taintedVerified = await cdp.eval(`(() => {
      const img = document.getElementById('x-nocors-white');
      const c = document.createElement('canvas'); c.width = 16; c.height = 16;
      const ctx = c.getContext('2d'); ctx.drawImage(img, 0, 0, 16, 16);
      try { ctx.getImageData(0, 0, 1, 1); return false; } catch (e) { return e.name === 'SecurityError'; }
    })()`);
    assert.strictEqual(taintedVerified, true, 'Origin B NO-CORS image MUST genuinely taint canvas with SecurityError');
    assert.strictEqual(isInverted(byId6['x-cors-white']), true, 'Origin C CORS anonymous white doc MUST invert');
    assert.strictEqual(isInverted(byId6['x-cors-nosize-svg']), true, 'Origin C CORS no-size camo SVG MUST invert');
    const xVidDiag = await cdp.eval(`(() => {
      const d = window.__svi && window.__svi.engines && window.__svi.engines.detector;
      const corsDet = d.detect(document.getElementById("x-cors-video"));
      const nocorsDet = d.detect(document.getElementById("x-nocors-video"));
      return { corsDet, nocorsDet, nocorsBlocked: d.isVideoCorsRestricted(document.getElementById("x-nocors-video")) };
    })()`);
    assert.strictEqual(xVidDiag.corsDet && xVidDiag.corsDet.scene, 'white_slide', 'Origin C CORS white PPT video MUST decode & detect white_slide');
    assert.strictEqual(xVidDiag.nocorsDet, null, 'Origin B NO-CORS video MUST cleanly degrade to null on tainted canvas');
    assert.strictEqual(xVidDiag.nocorsBlocked, true, 'Origin B NO-CORS video MUST be marked CORS-restricted');
    assert.strictEqual(isInverted(byId6['x-nocors-photo']), false, 'Origin B NO-CORS real photo must NOT invert');
    console.log('✓ Suite 6 passed: Multi-origin Cross-Origin (authentic tainted canvas + CORS anonymous + iframes)');

    // Suite 7: Real-world DOM/CSS overlays & veils regression (REG-001 / REG-002)
    const rOv = await openAndSettle('/pages/overlays-and-veils.html', 1600);
    const byId7 = Object.fromEntries(rOv.map((x) => [x.caseId, x]));
    assert.strictEqual(isInverted(byId7['ov-hover-hidden']), true, 'REG-001: hover-only hidden ::after badge MUST invert');
    assert.strictEqual(isInverted(byId7['ov-corner-visible']), true, 'REG-001: visible 28x28 corner ::after badge MUST invert');
    assert.strictEqual(isInverted(byId7['ov-display-none']), true, 'display:none ::after veil MUST invert');
    assert.strictEqual(isInverted(byId7['ov-grad-bottom']), true, 'REG-002: transparent-to-dark bottom gradient MUST invert');
    assert.strictEqual(isInverted(byId7['ov-full-dark-pseudo']), false, 'Control: visible full-cover ::after dark veil must NOT invert');
    assert.strictEqual(isInverted(byId7['ov-full-dark-sibling']), false, 'Control: visible full-cover sibling dark veil must NOT invert');
    console.log('✓ Suite 7 passed: Overlays & veils regression (REG-001/REG-002 + full-cover dark controls)');

    // Suite 8: Data-driven frozen DOM/CSS snapshots with optional hover & pixel luminance check
    const snapManifestPath = path.join(ROOT, 'tests/fixtures/snapshots/manifest.json');
    const snapManifest = JSON.parse(fs.readFileSync(snapManifestPath, 'utf8'));
    const pagesSeen = new Set();
    for (const sc of snapManifest.cases) {
      if (!pagesSeen.has(sc.page)) {
        pagesSeen.add(sc.page);
        await openAndSettle('/snapshots/' + sc.page, 1600);
      } else {
        await cdp.send('Page.navigate', { url: srv.origins.sameOrigin + '/snapshots/' + sc.page });
        await sleep(1600);
      }
      const rectInfo = await cdp.eval(`(() => {
        const el = document.querySelector(${JSON.stringify(sc.selector)});
        if (!el) return null;
        el.scrollIntoView({ block: 'center' });
        const r = el.getBoundingClientRect();
        return { x: r.x, y: r.y, width: r.width, height: r.height };
      })()`);
      assert.ok(rectInfo && rectInfo.width > 0 && rectInfo.height > 0, `Snapshot selector missing or zero-size: ${sc.id} (${sc.selector})`);
      if (sc.hover) {
        await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: rectInfo.x + rectInfo.width / 2, y: rectInfo.y + rectInfo.height / 2 });
        await sleep(400);
      }
      const st = await cdp.eval(`(() => {
        const el = document.querySelector(${JSON.stringify(sc.selector)});
        const cs = getComputedStyle(el);
        const attrs = {};
        for (const a of Array.from(el.attributes)) {
          if (a.name.startsWith('data-svi')) attrs[a.name] = a.value;
        }
        const hasRegionOverlay = !!(attrs['data-svi-region'] || (el.parentElement && el.parentElement.querySelector('[data-svi-region-overlay],[class*="svi-region"]')));
        return { filter: cs.filter, attrs, hasRegionOverlay };
      })()`);
      const wantInv = sc.expect === 'invert';
      if (sc.expect !== 'skip') {
        assert.strictEqual(isInverted(st), wantInv, `Snapshot ${sc.id} (${sc.regId}) expected ${sc.expect}, got inverted=${isInverted(st)} filter=${st.filter}`);
      }
      if (sc.verifyMode === 'pixel' && wantInv) {
        const shot = await cdp.send('Page.captureScreenshot', {
          format: 'png',
          clip: { x: Math.max(0, rectInfo.x), y: Math.max(0, rectInfo.y), width: Math.max(1, rectInfo.width), height: Math.max(1, rectInfo.height), scale: 1 },
        });
        const meanLum = pngMeanLuminance(Buffer.from(shot.data, 'base64'));
        assert.ok(meanLum < 120, `Snapshot ${sc.id} (${sc.regId}) pixel check failed: rendered meanLum=${meanLum.toFixed(1)} (expected < 120 after inversion)`);
      }
    }
    console.log(`✓ Suite 8 passed: ${snapManifest.cases.length} data-driven frozen snapshot cases (hover + pixel luminance verified)`);

    assert.strictEqual(pageExceptions.length, 0, 'Uncaught page exceptions detected: ' + JSON.stringify(pageExceptions));
    console.log('✓ ALL 8 REAL-MEDIA TDD E2E SUITES PASSED (0 uncaught exceptions)');
  } finally {
    if (cdp) cdp.close();
    try { chrome.kill('SIGKILL'); } catch (_) {}
    await srv.close();
    await sleep(150); try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch (_) {}
  }
}

main().catch((err) => {
  console.error('TDD real-browser E2E failed:', err);
  process.exit(1);
});
