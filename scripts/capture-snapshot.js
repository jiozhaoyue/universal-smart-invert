#!/usr/bin/env node
'use strict';

// CLI: npm run fixture:capture -- <url> <selector> <reg-id> [options]
// Captures a frozen, self-contained DOM/CSS regression snapshot (<= 100 KB)
// from a live webpage using headless Chrome CDP, substitutes local CC0 media,
// updates tests/fixtures/snapshots/manifest.json, and ensures <reg-id> is
// registered in tests/REGRESSION-ISSUES.md.

const assert = require('assert');
const { spawn } = require('child_process');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SNAP_DIR = path.join(ROOT, 'tests/fixtures/snapshots');
const MANIFEST_PATH = path.join(SNAP_DIR, 'manifest.json');
const LEDGER_PATH = path.join(ROOT, 'tests/REGRESSION-ISSUES.md');
const DEFAULT_MEDIA = '/media/derived/png-white-text-doc.png';

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  '/usr/bin/google-chrome-stable',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].filter(Boolean);

function printUsage() {
  console.log([
    'Usage:',
    '  npm run fixture:capture -- <url> <selector> <reg-id> [options]',
    '',
    'Options:',
    '  --expect=invert|keep|skip   Expected verdict (default: invert)',
    '  --verify=pixel|attr         Verification mode (default: pixel)',
    '  --hover                     Move mouse over target in Suite 8',
    '  --sensitive                 Redact source URL as [REDACTED_URL:<reg-id>]',
    '  --media=/media/...          Local CC0 substitute image path',
    '  --id=<case-id>              Custom manifest case id',
    '  --page=<file.html>          Output HTML filename under snapshots/',
    '  --ancestors=<n>             Max ancestor elements to wrap (default: 4)',
  ].join('\n'));
}

function parseArgs(argv) {
  const positional = [];
  const opts = {
    expect: 'invert',
    verify: 'pixel',
    hover: false,
    sensitive: false,
    media: DEFAULT_MEDIA,
    id: '',
    page: '',
    ancestors: 4,
    help: false,
  };
  for (const arg of argv) {
    if (arg === '--help' || arg === '-h') opts.help = true;
    else if (arg === '--hover') opts.hover = true;
    else if (arg === '--sensitive') opts.sensitive = true;
    else if (arg.startsWith('--expect=')) opts.expect = arg.slice(9);
    else if (arg.startsWith('--verify=')) opts.verify = arg.slice(9);
    else if (arg.startsWith('--media=')) opts.media = arg.slice(8);
    else if (arg.startsWith('--id=')) opts.id = arg.slice(5);
    else if (arg.startsWith('--page=')) opts.page = arg.slice(7);
    else if (arg.startsWith('--ancestors=')) opts.ancestors = Math.max(0, Math.min(8, Number(arg.slice(12)) || 4));
    else if (arg.startsWith('--')) throw new Error('Unknown option: ' + arg);
    else positional.push(arg);
  }
  return { positional, opts };
}

function findChrome() {
  for (const c of CHROME_CANDIDATES) {
    if (fs.existsSync(c)) return c;
  }
  throw new Error('Chrome/Chromium binary not found. Set CHROME_PATH.');
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function httpGetJson(url) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (d) => { body += d; });
      res.on('end', () => {
        try { resolve(JSON.parse(body)); } catch (e) { reject(e); }
      });
    });
    req.on('error', reject);
    req.setTimeout(5000, () => { req.destroy(new Error('HTTP timeout: ' + url)); });
  });
}

async function waitForDevTools(port, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const targets = await httpGetJson(`http://127.0.0.1:${port}/json/list`);
      const page = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) return page.webSocketDebuggerUrl;
    } catch (_) {}
    await sleep(150);
  }
  throw new Error('Timed out waiting for Chrome DevTools on port ' + port);
}

class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.openPromise = new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', reject, { once: true });
    });
    this.ws.addEventListener('message', (ev) => {
      let msg;
      try { msg = JSON.parse(String(ev.data)); } catch (_) { return; }
      if (msg.id && this.pending.has(msg.id)) {
        const p = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) p.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else p.resolve(msg.result);
      }
    });
  }
  async ready() { await this.openPromise; }
  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression) {
    const res = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (res.exceptionDetails) {
      const desc = res.exceptionDetails.exception && res.exceptionDetails.exception.description;
      throw new Error(desc || res.exceptionDetails.text || 'Runtime.evaluate exception');
    }
    return res.result ? res.result.value : undefined;
  }
  close() {
    try { this.ws.close(); } catch (_) {}
  }
}

function slugify(s) {
  return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'case';
}

function escapeHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function sanitizeCssRule(cssText) {
  return String(cssText || '')
    .replace(/url\((?!\s*['"]?data:image\/svg)[^)]*\)/gi, 'none')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildCaptureExpression(selector, caseId, mediaPath, maxAncestors) {
  return `(() => {
    const target = document.querySelector(${JSON.stringify(selector)});
    if (!target) throw new Error('Selector not found on page: ' + ${JSON.stringify(selector)});
    const chain = [target];
    let cur = target.parentElement;
    while (cur && cur.tagName && cur.tagName.toLowerCase() !== 'html' && cur.tagName.toLowerCase() !== 'body' && chain.length <= ${maxAncestors}) {
      chain.push(cur);
      cur = cur.parentElement;
    }
    const rootEl = chain[chain.length - 1];
    const nodesForMatch = new Set(chain);
    for (const d of target.querySelectorAll('*')) {
      if (nodesForMatch.size > 200) break;
      nodesForMatch.add(d);
    }
    const stripPseudo = (sel) => sel
      .replace(/::?(?:before|after|hover|focus|focus-within|focus-visible|active|visited|placeholder|first-line|first-letter)\b/gi, '')
      .trim();
    const matchedRules = [];
    const seenCss = new Set();
    const collectRules = (ruleList) => {
      for (const rule of Array.from(ruleList || [])) {
        if (rule.cssRules && rule.media) {
          collectRules(rule.cssRules);
          continue;
        }
        if (rule.type !== 1 || !rule.selectorText) continue;
        const rawParts = rule.selectorText.split(',').map((p) => p.trim()).filter(Boolean);
        const hit = rawParts.some((part) => {
          const cleaned = stripPseudo(part);
          if (!cleaned) return false;
          try {
            for (const el of nodesForMatch) {
              if (el.matches && el.matches(cleaned)) return true;
            }
          } catch (_) {}
          return false;
        });
        if (!hit) continue;
        const sanitizedCss = rule.cssText;
        if (sanitizedCss && !seenCss.has(sanitizedCss)) {
          seenCss.add(sanitizedCss);
          matchedRules.push(sanitizedCss);
        }
      }
    };
    for (const sheet of Array.from(document.styleSheets || [])) {
      try { collectRules(sheet.cssRules); } catch (_) {}
    }
    // Clone subtree rooted at rootEl and mark exact target
    const targetTag = target.tagName;
    const origId = target.getAttribute('id');
    const markerAttr = 'data-usi-capture-target';
    target.setAttribute(markerAttr, '1');
    const clone = rootEl.cloneNode(true);
    target.removeAttribute(markerAttr);
    for (const bad of clone.querySelectorAll('script,iframe,noscript,object,embed,link[rel="stylesheet"]')) {
      bad.remove();
    }
    const allClone = [clone, ...Array.from(clone.querySelectorAll('*'))];
    let imgIdx = 0;
    let capturedTargetId = 'snap-' + ${JSON.stringify(caseId)};
    for (const el of allClone) {
      for (const attr of Array.from(el.attributes || [])) {
        if (/^on/i.test(attr.name)) el.removeAttribute(attr.name);
      }
      if (el.getAttribute(markerAttr) === '1') {
        el.removeAttribute(markerAttr);
        el.setAttribute('id', capturedTargetId);
      }
      if (el.tagName && el.tagName.toLowerCase() === 'img') {
        el.removeAttribute('srcset');
        el.removeAttribute('sizes');
        el.removeAttribute('loading');
        el.setAttribute('src', ${JSON.stringify(mediaPath)} + '?case=' + encodeURIComponent(${JSON.stringify(caseId)} + '-' + (imgIdx++)));
      }
    }
    return {
      title: document.title || '',
      html: clone.outerHTML,
      cssRules: matchedRules,
      targetSelector: '#' + capturedTargetId,
      origTag: targetTag.toLowerCase(),
      origId: origId || '',
      imgCount: imgIdx,
    };
  })()`;
}

function buildSnapshotHtml(captured, meta) {
  const sourceLabel = meta.sensitive ? `[REDACTED_URL:${meta.regId}]` : meta.url;
  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '  <meta charset="utf-8">',
    `  <title>${escapeHtml(meta.regId)} - ${escapeHtml(meta.caseId)}</title>`,
    '  <style>',
    '    :root { color-scheme: dark; }',
    '    body { background: #0f1117; color: #e5e7eb; font-family: system-ui, -apple-system, sans-serif; margin: 0; padding: 24px; }',
    '    .usi-snap-meta { font-size: 12px; color: #9ca3af; margin-bottom: 16px; }',
    '    .usi-snap-stage { display: inline-block; max-width: 100%; }',
    captured.css,
    '  </style>',
    '</head>',
    '<body>',
    `  <div class="usi-snap-meta">${escapeHtml(meta.regId)} | case: ${escapeHtml(meta.caseId)} | source: ${escapeHtml(sourceLabel)}</div>`,
    '  <div class="usi-snap-stage">',
    '    ' + captured.html,
    '  </div>',
    '</body>',
    '</html>',
    '',
  ].join('\n');
}

function ensureLedgerRow(regId, sourceLabel, caseId) {
  if (!fs.existsSync(LEDGER_PATH)) return false;
  const text = fs.readFileSync(LEDGER_PATH, 'utf8');
  if (text.includes(`| ${regId} |`)) return false;
  const row = `| ${regId} | ${sourceLabel} | 待补充现象 | 待补充根因 | 待修复 | tests/fixtures/snapshots/manifest.json（${caseId}） |`;
  const marker = '\n## 新增规范';
  const idx = text.indexOf(marker);
  const updated = idx >= 0
    ? text.slice(0, idx).replace(/\s*$/, '') + '\n' + row + '\n' + text.slice(idx)
    : text.replace(/\s*$/, '') + '\n' + row + '\n';
  fs.writeFileSync(LEDGER_PATH, updated, 'utf8');
  return true;
}

async function main() {
  const { positional, opts } = parseArgs(process.argv.slice(2));
  if (opts.help || positional.length < 3) {
    printUsage();
    process.exit(opts.help ? 0 : 1);
  }
  const [url, selector, rawRegId] = positional;
  const regId = rawRegId.toUpperCase();
  assert.ok(/^REG-\d{3,}$/.test(regId), 'Invalid reg-id format (expected REG-xxx): ' + rawRegId);
  assert.ok(['invert', 'keep', 'skip'].includes(opts.expect), 'Invalid --expect: ' + opts.expect);
  assert.ok(['pixel', 'attr'].includes(opts.verify), 'Invalid --verify: ' + opts.verify);

  fs.mkdirSync(SNAP_DIR, { recursive: true });
  const manifest = fs.existsSync(MANIFEST_PATH)
    ? JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'))
    : { schemaVersion: 1, maxFileBytes: 102400, cases: [] };
  const maxFileBytes = Number(manifest.maxFileBytes || 102400);

  const caseId = opts.id ? slugify(opts.id) : slugify(`${regId}-${selector}`);
  const pageFile = opts.page ? path.basename(opts.page) : `${slugify(regId)}-${caseId}.html`;
  const outPath = path.join(SNAP_DIR, pageFile);
  const sourceLabel = opts.sensitive ? `[REDACTED_URL:${regId}]` : url;

  const chromeBin = findChrome();
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'usi-snap-'));
  const debugPort = 20000 + Math.floor(Math.random() * 20000);
  const chrome = spawn(chromeBin, [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--disable-dev-shm-usage',
    `--remote-debugging-port=${debugPort}`,
    `--user-data-dir=${profileDir}`,
    'about:blank',
  ], { stdio: 'ignore' });

  let cdp;
  try {
    const wsUrl = await waitForDevTools(debugPort);
    cdp = new CdpClient(wsUrl);
    await cdp.ready();
    await cdp.send('Page.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    await cdp.send('Page.navigate', { url });
    const loadDeadline = Date.now() + 20000;
    while (Date.now() < loadDeadline) {
      const readyState = await cdp.eval('document.readyState').catch(() => '');
      if (readyState === 'complete') break;
      await sleep(300);
    }
    await sleep(800);
    const captured = await cdp.eval(buildCaptureExpression(selector, caseId, opts.media, opts.ancestors));
    captured.css = (captured.cssRules || []).map(sanitizeCssRule).filter(Boolean).join('\n');
    const html = buildSnapshotHtml(captured, { regId, caseId, url, sensitive: opts.sensitive });
    const byteLen = Buffer.byteLength(html, 'utf8');
    assert.ok(byteLen <= maxFileBytes, `Captured snapshot exceeds budget: ${byteLen} > ${maxFileBytes} bytes`);
    assert.ok(!/<script\b[^>]*\bsrc=/i.test(html), 'Captured snapshot unexpectedly contains <script src=...>');

    fs.writeFileSync(outPath, html, 'utf8');
    const entry = {
      id: caseId,
      regId,
      page: pageFile,
      selector: captured.targetSelector,
      expect: opts.expect,
      verifyMode: opts.verify,
      hover: opts.hover,
      source: sourceLabel,
    };
    const existingIdx = manifest.cases.findIndex((c) => c.id === caseId);
    if (existingIdx >= 0) manifest.cases[existingIdx] = entry;
    else manifest.cases.push(entry);
    fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2) + '\n', 'utf8');

    const ledgerAdded = ensureLedgerRow(regId, sourceLabel, caseId);
    console.log(`✓ Captured ${pageFile} (${byteLen} bytes, imgs replaced: ${captured.imgCount})`);
    console.log(`  manifest case: ${caseId} (${regId}) -> expect=${opts.expect}, verifyMode=${opts.verify}, hover=${opts.hover}`);
    if (ledgerAdded) console.log(`  added placeholder row ${regId} to tests/REGRESSION-ISSUES.md`);
  } finally {
    if (cdp) cdp.close();
    try { chrome.kill('SIGKILL'); } catch (_) {}
    try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch (_) {}
  }
}

main().catch((err) => {
  console.error('capture-snapshot failed:', err.message || err);
  process.exit(1);
});
