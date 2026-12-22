#!/usr/bin/env node
import fs from 'fs';
import os from 'os';
import path from 'path';
import assert from 'assert';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const CHROME = process.env.SVI_CHROME_PATH || '/usr/bin/chromium';
const USERSCRIPT = fs.readFileSync(path.join(ROOT, 'universal-smart-invert.user.js'), 'utf8');
const EXT_DIR = path.join(ROOT, 'extension');

function launchChromePipe(extraArgs = []) {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'svi-rc4-'));
  const args = [
    '--headless=new',
    '--no-sandbox',
    '--disable-setuid-sandbox',
    '--disable-dev-shm-usage',
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--enable-webgl',
    '--ignore-gpu-blocklist',
    '--disable-gpu-sandbox',
    '--disable-background-timer-throttling',
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    '--remote-debugging-pipe',
    '--enable-unsafe-extension-debugging',
    '--allow-file-access-from-files',
    `--user-data-dir=${userDataDir}`,
    ...extraArgs,
    'about:blank',
  ];
  const proc = spawn(CHROME, args, { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'] });
  const writePipe = proc.stdio[3];
  const readPipe = proc.stdio[4];
  let seq = 0;
  const pending = new Map();
  let buf = Buffer.alloc(0);

  readPipe.on('data', (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    let nul;
    while ((nul = buf.indexOf(0)) !== -1) {
      const msgStr = buf.subarray(0, nul).toString('utf8');
      buf = buf.subarray(nul + 1);
      if (!msgStr) continue;
      try {
        const msg = JSON.parse(msgStr);
        if (msg.id && pending.has(msg.id)) {
          const { resolve, reject } = pending.get(msg.id);
          pending.delete(msg.id);
          if (msg.error) reject(new Error(`${msg.error.code}: ${msg.error.message}`));
          else resolve(msg.result);
        }
      } catch (e) { /* ignore */ }
    }
  });

  function send(method, params = {}, sessionId = undefined) {
    return new Promise((resolve, reject) => {
      const id = ++seq;
      const timer = setTimeout(() => {
        if (pending.has(id)) {
          pending.delete(id);
          reject(new Error(`CDP timeout: ${method}`));
        }
      }, 15000);
      pending.set(id, {
        resolve: (v) => { clearTimeout(timer); resolve(v); },
        reject: (e) => { clearTimeout(timer); reject(e); },
      });
      const payload = { id, method, params };
      if (sessionId) payload.sessionId = sessionId;
      writePipe.write(Buffer.concat([Buffer.from(JSON.stringify(payload)), Buffer.from([0])]));
    });
  }

  async function close() {
    try { proc.kill('SIGTERM'); } catch (e) { /* ignore */ }
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch (e) { /* ignore */ }
  }

  return { send, close, proc };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const WHITE_DOC_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="240">
  <rect width="400" height="240" fill="#ffffff"/>
  <rect x="24" y="24" width="352" height="20" fill="#1a1a1a"/>
  <rect x="24" y="64" width="280" height="14" fill="#333333"/>
  <rect x="24" y="96" width="320" height="14" fill="#333333"/>
</svg>`;

const MIXED_IMG_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="240">
  <rect x="0" y="0" width="220" height="240" fill="#ffffff"/>
  <text x="20" y="120" font-size="24" fill="#111111">PPT Slide</text>
  <rect x="220" y="0" width="180" height="240" fill="#1e3a8a"/>
  <circle cx="310" cy="120" r="55" fill="#e11d48"/>
</svg>`;

const DARK_PHOTO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="240">
  <rect width="400" height="240" fill="#141824"/>
  <circle cx="200" cy="120" r="70" fill="#2b4c7e"/>
</svg>`;

async function evalIn(send, sessionId, expression, awaitPromise = true) {
  const res = await send('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise,
  }, sessionId);
  if (res.exceptionDetails) {
    throw new Error('Page error: ' + JSON.stringify(res.exceptionDetails.exception || res.exceptionDetails));
  }
  return res.result ? res.result.value : undefined;
}

async function waitFor(send, sessionId, expr, timeoutMs = 6000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try {
      const ok = await evalIn(send, sessionId, expr, false);
      if (ok) return true;
    } catch (e) { /* retry */ }
    await sleep(60);
  }
  let diag = '';
  try {
    diag = JSON.stringify(await evalIn(send, sessionId, '({href:location.href,rs:document.readyState})', false));
  } catch (e) { diag = String(e); }
  throw new Error('waitFor timeout: ' + expr + ' | diag=' + diag);
}

async function run() {
  const tmpFileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'svi-local-'));
  const whiteSvgPath = path.join(tmpFileDir, 'white.svg');
  const whiteThumbPath = path.join(tmpFileDir, 'white.svg@320w_180h.webp');
  const mixedSvgPath = path.join(tmpFileDir, 'mixed.svg');
  const darkSvgPath = path.join(tmpFileDir, 'dark.svg');
  const mainHtmlPath = path.join(tmpFileDir, 'main.html');
  const darkHtmlPath = path.join(tmpFileDir, 'native-dark.html');

  const whiteData = `data:image/svg+xml;base64,${Buffer.from(WHITE_DOC_SVG).toString('base64')}`;
  const mixedData = `data:image/svg+xml;base64,${Buffer.from(MIXED_IMG_SVG).toString('base64')}`;
  const darkData = `data:image/svg+xml;base64,${Buffer.from(DARK_PHOTO_SVG).toString('base64')}`;

  fs.writeFileSync(whiteSvgPath, WHITE_DOC_SVG, 'utf8');
  fs.writeFileSync(whiteThumbPath, WHITE_DOC_SVG, 'utf8');
  fs.writeFileSync(mixedSvgPath, MIXED_IMG_SVG, 'utf8');
  fs.writeFileSync(darkSvgPath, DARK_PHOTO_SVG, 'utf8');

  fs.writeFileSync(mainHtmlPath, `<!doctype html><html><head><meta charset="utf-8"><title>SVI RC4 E2E</title></head>
  <body style="background:#111;color:#eee;margin:20px;">
    <div class="cover-card">
      <img id="cover-thumb" src="${whiteData}" width="320" height="180" style="display:block;" />
    </div>
    <img id="mixed-doc" src="${mixedData}" width="400" height="240" style="display:block;margin-top:16px;" />
    <img id="dark-photo" src="${darkData}" width="400" height="240" style="display:block;margin-top:16px;" />
    <img id="lazy-cover" data-src="${whiteData}" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" width="320" height="180" style="display:block;margin-top:16px;" />
    <div id="video-host" style="position:relative;width:320px;height:180px;margin-top:16px;">
      <video id="test-vid" width="320" height="180" muted playsinline autoplay></video>
    </div>
  </body></html>`, 'utf8');

  fs.writeFileSync(darkHtmlPath, `<!doctype html>
  <html style="color-scheme:dark;background:#0d1117">
  <head><meta charset="utf-8"><style class="darkreader darkreader--fallback"></style></head>
  <body style="background:#0d1117;color:#e6edf3"><main id="app"><h1>Native Dark Cloudflare-like Page</h1></main></body>
  </html>`, 'utf8');

  const chrome = launchChromePipe();
  try {
    const ver = await chrome.send('Browser.getVersion');
    console.log('[Browser]', ver.product);

    // ========== PART A: Userscript E2E (GPU Matte, Anti-Jaggy, Video Speed, 浮图秀, Lightbox, Covers, Local URLs) ==========
    const { targetInfos } = await chrome.send('Target.getTargets');
    const firstPage = targetInfos.find((t) => t.type === 'page');
    const targetId = firstPage ? firstPage.targetId : (await chrome.send('Target.createTarget', { url: 'file://' + mainHtmlPath })).targetId;
    const { sessionId } = await chrome.send('Target.attachToTarget', { targetId, flatten: true });
    await chrome.send('Page.enable', {}, sessionId);
    await chrome.send('Runtime.enable', {}, sessionId);
    await chrome.send('Page.navigate', { url: 'file://' + mainHtmlPath }, sessionId);
    await waitFor(chrome.send, sessionId, `document.readyState === 'complete' && !!document.getElementById('cover-thumb') && document.getElementById('cover-thumb').complete`);

    // Inject Userscript
    await evalIn(chrome.send, sessionId, USERSCRIPT, false);
    await sleep(700);

    // 1) Cover thumb, mixed doc (GPU matte), dark photo, and pointer-events pass-through
    const p1 = await evalIn(chrome.send, sessionId, `(async () => {
      const thumb = document.getElementById('cover-thumb');
      const mixed = document.getElementById('mixed-doc');
      const dark = document.getElementById('dark-photo');
      const r = thumb.getBoundingClientRect();
      const hitEl = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      const gpuOk = !!(window.__svi && window.__svi.engines && window.__svi.engines.imageFx && window.__svi.engines.imageFx.gpuMatteAvailable());
      return {
        thumbInverted: thumb.getAttribute('data-svi-inverted') === 'true' || !!thumb.getAttribute('data-svi-fx'),
        darkKept: dark.getAttribute('data-svi-inverted') !== 'true' && !dark.getAttribute('data-svi-fx'),
        mixedHandled: mixed.getAttribute('data-svi-inverted') === 'true' || !!mixed.getAttribute('data-svi-fx') || mixed.getAttribute('data-svi-region') === 'true',
        mixedUsesGpuFx: !!mixed.getAttribute('data-svi-fx'),
        pointerHitsOriginalImg: hitEl === thumb,
        gpuOk,
        profileKey: window.__svi.profileKey(),
      };
    })()`);
    console.log('[Userscript] 1. Covers + GPU + PointerPassThrough:', JSON.stringify(p1));
    assert.strictEqual(p1.thumbInverted, true, '封面白图必须反色');
    assert.strictEqual(p1.darkKept, true, '深色照片必须保持原色');
    assert.strictEqual(p1.mixedHandled, true, '混排图必须被处理');
    assert.strictEqual(p1.pointerHitsOriginalImg, true, '鼠标命中必须穿透直达原 img (保障浮图秀)');
    assert.strictEqual(p1.gpuOk, true, 'Chromium WebGL GPU 抠图管线必须可用');
    assert.strictEqual(p1.profileKey, 'file:', '本地 file:// 站点键应为 file:');

    // 2) Lazy-loaded cover swap (placeholder -> real white cover)
    const p2 = await evalIn(chrome.send, sessionId, `(async () => {
      const lazy = document.getElementById('lazy-cover');
      lazy.src = lazy.getAttribute('data-src');
      await new Promise((r) => setTimeout(r, 350));
      return {
        lazyInverted: lazy.getAttribute('data-svi-inverted') === 'true' || !!lazy.getAttribute('data-svi-fx'),
      };
    })()`);
    console.log('[Userscript] 2. Lazy Cover Swap:', JSON.stringify(p2));
    assert.strictEqual(p2.lazyInverted, true, '懒加载替换真实封面后必须自动反色');

    // 3) 浮图秀 (PhotoShow) floating preview + transform + Lightbox dark backdrop + src swap cleanup
    const p3 = await evalIn(chrome.send, sessionId, `(async () => {
      const thumb = document.getElementById('cover-thumb');
      thumb.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }));
      const t0 = performance.now();
      const psWrap = document.createElement('div');
      psWrap.id = 'photoShow-viewer';
      psWrap.style.cssText = 'position:fixed;top:20px;left:20px;z-index:2147483647;transform:scale(1.25) rotate(3deg);';
      const psImg = document.createElement('img');
      psImg.src = ${JSON.stringify(whiteData)};
      psImg.width = 400; psImg.height = 240;
      psWrap.appendChild(psImg);
      document.body.appendChild(psWrap);
      let reactMs = -1;
      for (let i = 0; i < 25; i++) {
        if (psImg.getAttribute('data-svi-inverted') === 'true' || psImg.getAttribute('data-svi-fx')) {
          reactMs = Math.round(performance.now() - t0);
          break;
        }
        await new Promise((r) => setTimeout(r, 10));
      }
      const noDriftingRegion = psImg.getAttribute('data-svi-region') !== 'true';

      const lb = document.createElement('div');
      lb.className = 'lightbox-modal';
      lb.setAttribute('role', 'dialog');
      lb.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.85);z-index:99999;display:flex;align-items:center;justify-content:center;';
      const lbImg = document.createElement('img');
      lbImg.src = ${JSON.stringify(whiteData)};
      lbImg.width = 400; lbImg.height = 240;
      lb.appendChild(lbImg);
      document.body.appendChild(lb);
      await new Promise((r) => setTimeout(r, 200));
      const lbWhiteInverted = lbImg.getAttribute('data-svi-inverted') === 'true' || !!lbImg.getAttribute('data-svi-fx');

      lbImg.src = ${JSON.stringify(darkData)};
      await new Promise((r) => setTimeout(r, 250));
      const lbDarkCleared = lbImg.getAttribute('data-svi-inverted') !== 'true' && !lbImg.getAttribute('data-svi-fx');

      psWrap.remove();
      lb.remove();
      return { reactMs, noDriftingRegion, lbWhiteInverted, lbDarkCleared };
    })()`);
    console.log('[Userscript] 3. PhotoShow + Lightbox + SrcSwap:', JSON.stringify(p3));
    assert.ok(p3.reactMs >= 0 && p3.reactMs <= 150, `浮图秀浮层反色延迟过高: ${p3.reactMs}ms`);
    assert.strictEqual(p3.noDriftingRegion, true, '浮图秀 transform 浮层禁止挂漂移区域覆盖层');
    assert.strictEqual(p3.lbWhiteInverted, true, '暗底灯箱内白底图必须反色(不被暗背景误否决)');
    assert.strictEqual(p3.lbDarkCleared, true, '灯箱切到深色图时旧反色/FX必须立即清除');

    // 4) Video Reaction Speed (dark -> white PPT -> hard-cut dark) + WebGL Smart Matte (96x96 separable FBO)
    const p4 = await evalIn(chrome.send, sessionId, `(async () => {
      const srcCv = document.createElement('canvas');
      srcCv.width = 320; srcCv.height = 180;
      const sctx = srcCv.getContext('2d');
      let mode = 'dark';
      const draw = () => {
        if (mode === 'dark') {
          sctx.fillStyle = '#111622'; sctx.fillRect(0, 0, 320, 180);
        } else if (mode === 'white') {
          sctx.fillStyle = '#ffffff'; sctx.fillRect(0, 0, 320, 180);
          sctx.fillStyle = '#111'; sctx.fillRect(30, 40, 200, 14);
        } else if (mode === 'split') {
          sctx.fillStyle = '#ffffff'; sctx.fillRect(0, 0, 160, 180);
          sctx.fillStyle = '#162030'; sctx.fillRect(160, 0, 160, 180);
        }
      };
      draw();
      const timer = setInterval(draw, 30);
      const vid = document.getElementById('test-vid');
      vid.srcObject = srcCv.captureStream(30);
      await vid.play();
      await new Promise((r) => setTimeout(r, 250));

      mode = 'white'; draw();
      const tIn0 = performance.now();
      let enterMs = -1;
      for (let i = 0; i < 60; i++) {
        if (window.__svi.runtime.invertActive === true || (window.__svi.engines.videoFx && window.__svi.engines.videoFx.state && window.__svi.engines.videoFx.state.active)) {
          enterMs = Math.round(performance.now() - tIn0);
          break;
        }
        await new Promise((r) => setTimeout(r, 15));
      }

      mode = 'dark'; draw();
      const tOut0 = performance.now();
      let exitMs = -1;
      for (let i = 0; i < 60; i++) {
        if (window.__svi.runtime.invertActive === false && !(window.__svi.engines.videoFx && window.__svi.engines.videoFx.state && window.__svi.engines.videoFx.state.active)) {
          exitMs = Math.round(performance.now() - tOut0);
          break;
        }
        await new Promise((r) => setTimeout(r, 15));
      }

      mode = 'split'; draw();
      await new Promise((r) => setTimeout(r, 300));
      const vfx = window.__svi.engines.videoFx;
      const smartMatteActive = !!(vfx && vfx.state && vfx.state.smartMatte && vfx.state.active);
      const guideRes = (vfx && vfx.state && vfx.state.program) ? vfx.state.program.guideRes : 0;

      clearInterval(timer);
      return { enterMs, exitMs, smartMatteActive, guideRes };
    })()`);
    console.log('[Userscript] 4. Video Speed + GPU SmartMatte:', JSON.stringify(p4));
    assert.ok(p4.enterMs >= 0 && p4.enterMs <= 300, `视频白底切入延迟过高: ${p4.enterMs}ms`);
    assert.ok(p4.exitMs >= 0 && p4.exitMs <= 400, `视频硬切暗景快退未生效(耗时 ${p4.exitMs}ms)`);
    assert.strictEqual(p4.smartMatteActive, true, '分屏视频必须启用 GPU 实时抠图');
    assert.strictEqual(p4.guideRes, 96, 'GPU 视频引导 FBO 应为 96x96 可分离管线');

    // 5) Local file:// standalone SVG auto-invert
    await chrome.send('Page.navigate', { url: 'file://' + whiteSvgPath }, sessionId);
    await waitFor(chrome.send, sessionId, `location.protocol === 'file:' && document.documentElement && document.documentElement.tagName.toLowerCase() === 'svg'`);
    await evalIn(chrome.send, sessionId, USERSCRIPT, false);
    await sleep(250);
    const p5Svg = await evalIn(chrome.send, sessionId, `({
      nonweb: document.documentElement.getAttribute('data-svi-nonweb'),
      filter: document.documentElement.style.filter,
    })`);
    console.log('[Userscript] 5. Local file:// SVG:', JSON.stringify(p5Svg));
    assert.strictEqual(p5Svg.nonweb, 'svg-inverted', '本地 file:// SVG 必须自动反色');

    // 6) Dark Reader Coexistence + FlashGuard Non-Pollution + Native Dark Site Anti-Whiteout
    await chrome.send('Page.navigate', { url: 'file://' + darkHtmlPath }, sessionId);
    await waitFor(chrome.send, sessionId, `document.readyState === 'complete' && !!document.getElementById('app')`);
    await evalIn(chrome.send, sessionId, USERSCRIPT, false);
    await sleep(300);
    const p6Dark = await evalIn(chrome.send, sessionId, `(async () => {
      const bodyBg = getComputedStyle(document.body).backgroundColor;
      const htmlBg = getComputedStyle(document.documentElement).backgroundColor;
      const fgStyle = document.getElementById('svi-flashguard');
      const extKindWithEmptyDr = window.__svi.externalDarkThemeKind();
      const bgrActiveBeforeDr = document.documentElement.hasAttribute('data-svi-bgr-on');
      // Simulate Dark Reader actually activating
      document.documentElement.setAttribute('data-darkreader-mode', 'dynamic');
      const extKindWithActiveDr = window.__svi.externalDarkThemeKind();
      document.body.appendChild(document.createElement('div'));
      await new Promise((r) => setTimeout(r, 100));
      const bgrYieldedAfterActiveDr = !document.documentElement.hasAttribute('data-svi-bgr-on');
      return {
        bodyBg,
        htmlBg,
        fgRuleSafe: !fgStyle || fgStyle.textContent.includes('::before'),
        extKindWithEmptyDr,
        bgrActiveBeforeDr,
        extKindWithActiveDr,
        bgrYieldedAfterActiveDr,
      };
    })()`);
    console.log('[Userscript] 6. DarkReader Coexistence + Native Dark Anti-Whiteout:', JSON.stringify(p6Dark));
    assert.strictEqual(p6Dark.bodyBg, 'rgb(13, 17, 23)', '原生深色站底色必须保持深色, 绝不变白');
    assert.strictEqual(p6Dark.htmlBg, 'rgb(13, 17, 23)', 'html 计算底色不得被 flashguard 污染成纯黑或反白');
    assert.strictEqual(p6Dark.fgRuleSafe, true, 'svi-flashguard 必须仅使用 ::before 伪元素遮幕');
    assert.strictEqual(p6Dark.extKindWithEmptyDr, null, '空 style.darkreader--fallback 不得误判为外部深色接管');
    assert.strictEqual(p6Dark.extKindWithActiveDr, 'external', 'Dark Reader 激活态必须正确识别');
    assert.strictEqual(p6Dark.bgrYieldedAfterActiveDr, true, 'Dark Reader 激活后 SVI 必须自动让权');

    await chrome.send('Target.closeTarget', { targetId });

    // ========== PART B: Real MV3 Extension E2E (Extensions.loadUnpacked + Options i18n zh-CN/en + Popup) ==========
    const { id: extId } = await chrome.send('Extensions.loadUnpacked', { path: EXT_DIR });
    console.log('[MV3 Ext] 7a. Loaded unpacked extension:', extId);
    assert.strictEqual(extId, 'laldjilafbegbdkjoaamjpcljjmanohe', '扩展 ID 必须与公钥真源一致');

    const { targetId: optTabId } = await chrome.send('Target.createTarget', { url: `chrome-extension://${extId}/options.html` });
    const { sessionId: optSid } = await chrome.send('Target.attachToTarget', { targetId: optTabId, flatten: true });
    await waitFor(chrome.send, optSid, `document.readyState === 'complete' && document.querySelectorAll('.svi-collapsible-head').length > 0`);
    const optRes = await evalIn(chrome.send, optSid, `(async () => {
      const readGroups = () => Array.from(document.querySelectorAll('.svi-collapsible-head > span:first-child')).map((s) => s.textContent.trim());
      const allBtn = document.getElementById('tier-all');
      if (allBtn) allBtn.click();
      await new Promise((r) => setTimeout(r, 150));
      const langSel = document.getElementById('lang-select');
      if (langSel) { langSel.value = 'zh-CN'; langSel.dispatchEvent(new Event('change')); }
      await new Promise((r) => setTimeout(r, 150));
      const zhGroups = readGroups();
      if (langSel) { langSel.value = 'en'; langSel.dispatchEvent(new Event('change')); }
      await new Promise((r) => setTimeout(r, 150));
      const enGroups = readGroups();
      const enHasCjk = enGroups.some((t) => /[\\u4e00-\\u9fff]/.test(t));
      return { zhGroups, enGroups, enHasCjk };
    })()`);
    console.log('[MV3 Ext] 7b. Options i18n (zh-CN / en):', JSON.stringify(optRes));
    assert.strictEqual(optRes.zhGroups.length, 14, '设置页必须渲染 14 个原子分类');
    assert.strictEqual(optRes.enGroups.length, 14, '英文设置页必须渲染 14 个原子分类');
    assert.strictEqual(optRes.enHasCjk, false, '英文模式下分组标题禁止残留中文');
    for (const t of [...optRes.zhGroups, ...optRes.enGroups]) {
      assert.ok(!/与|\band\b|&/i.test(t) && !/和/.test(t.replace(/柔和|饱和/g, '')), `分组标题含违禁连词: ${t}`);
    }
    await chrome.send('Target.closeTarget', { targetId: optTabId });

    // Popup smoke check
    const { targetId: popTabId } = await chrome.send('Target.createTarget', { url: `chrome-extension://${extId}/popup.html` });
    const { sessionId: popSid } = await chrome.send('Target.attachToTarget', { targetId: popTabId, flatten: true });
    await waitFor(chrome.send, popSid, `document.readyState === 'complete' && document.body && document.body.innerText.length > 10`);
    const popTitle = await evalIn(chrome.send, popSid, `document.title`, false);
    console.log('[MV3 Ext] 7c. Popup rendered:', popTitle);
    await chrome.send('Target.closeTarget', { targetId: popTabId });

    console.log('✓ ALL 7 RC4 CHROMIUM E2E SUITES PASSED (Userscript + Real MV3 Extension + Local file:// + GPU + Video + PhotoShow + DarkReader + i18n)!');
  } finally {
    await chrome.close();
    try { fs.rmSync(tmpFileDir, { recursive: true, force: true }); } catch (e) { /* ignore */ }
  }
}

run().catch((err) => {
  console.error('E2E FAILED:', err);
  process.exit(1);
});
