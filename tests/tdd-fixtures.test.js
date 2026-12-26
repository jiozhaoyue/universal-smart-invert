'use strict';
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const path = require('path');
const esbuild = require('esbuild');
const { startFixtureServers, FIXTURES_ROOT } = require('./lib/fixture-server');

const ROOT = path.resolve(__dirname, '..');
const MANIFEST_PATH = path.join(FIXTURES_ROOT, 'manifest.json');
const LICENSES_PATH = path.join(FIXTURES_ROOT, 'LICENSES.md');

function loadSniffImageMime() {
  const res = esbuild.buildSync({
    entryPoints: [path.join(ROOT, 'src/core/fx-math.ts')],
    bundle: true,
    write: false,
    format: 'cjs',
    platform: 'node',
    target: 'node18',
    loader: { '.css': 'text', '.txt': 'text' },
  });
  const mod = { exports: {} };
  const fn = new Function('exports', 'require', 'module', res.outputFiles[0].text);
  fn(mod.exports, require, mod);
  assert.strictEqual(typeof mod.exports.sniffImageMime, 'function', 'sniffImageMime must be exported');
  return mod.exports.sniffImageMime;
}

function httpRequest(url, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
  });
}

async function main() {
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  const licensesMd = fs.readFileSync(LICENSES_PATH, 'utf8');
  const sniffImageMime = loadSniffImageMime();

  assert.strictEqual(manifest.compatibleWith, 'AGPL-3.0-or-later');
  assert.ok(manifest.files.length >= 35, `Expected >= 35 tracked fixtures, got ${manifest.files.length}`);
  assert.ok(manifest.totalBytes <= 5 * 1024 * 1024, `Fixture budget exceeded 5 MiB: ${manifest.totalBytes}`);

  const ALLOWED_LICENSES = new Set(['CC0-1.0', 'Public Domain']);
  let sumBytes = 0;

  for (const entry of manifest.files) {
    const fullPath = path.join(FIXTURES_ROOT, entry.path);
    assert.ok(fs.existsSync(fullPath), `Missing tracked fixture: ${entry.path}`);
    const buf = fs.readFileSync(fullPath);
    assert.strictEqual(buf.length, entry.bytes, `Byte mismatch for ${entry.path}`);
    sumBytes += buf.length;

    const sha = crypto.createHash('sha256').update(buf).digest('hex');
    assert.strictEqual(sha, entry.sha256, `SHA256 mismatch for ${entry.path}`);
    assert.ok(ALLOWED_LICENSES.has(entry.license), `Incompatible license for ${entry.path}: ${entry.license}`);
    assert.ok(licensesMd.includes(entry.path), `Missing from LICENSES.md: ${entry.path}`);

    // Real binary sniffing TDD assertions (passing misleading octet-stream fallback)
    if (['jpeg', 'png', 'apng', 'gif', 'webp', 'avif'].includes(entry.format)) {
      const expectedMime = entry.format === 'apng' ? 'image/png' : entry.mime;
      const sniffed = sniffImageMime(new Uint8Array(buf.subarray(0, 64)), 'application/octet-stream');
      assert.strictEqual(sniffed, expectedMime, `sniffImageMime failed on real bytes of ${entry.path}: got ${sniffed}, want ${expectedMime}`);
    }

    // Container-specific binary invariants
    if (entry.format === 'apng') {
      assert.ok(buf.includes(Buffer.from('acTL')), `APNG missing acTL chunk: ${entry.path}`);
      assert.ok(buf.includes(Buffer.from('fcTL')), `APNG missing fcTL chunk: ${entry.path}`);
    }
    if (entry.category === 'multilayer-png') {
      assert.ok(entry.idatChunks >= 6, `Multi-layer PNG must have >= 6 IDAT chunks: ${entry.path}`);
      assert.ok(buf.includes(Buffer.from('LayerCount')), `Multi-layer PNG missing LayerCount metadata: ${entry.path}`);
    }
    if (entry.category === 'indexed-trns-png') {
      assert.strictEqual(buf[25], 3, `PNG8 indexed must have IHDR color type 3: ${entry.path}`);
      assert.ok(buf.includes(Buffer.from('tRNS')), `PNG8 indexed missing tRNS chunk: ${entry.path}`);
    }
    if (entry.format === 'webp' && entry.animated) {
      assert.ok(buf.includes(Buffer.from('ANIM')), `Animated WebP missing ANIM chunk: ${entry.path}`);
      assert.ok(buf.includes(Buffer.from('ANMF')), `Animated WebP missing ANMF chunk: ${entry.path}`);
    }
    if (entry.format === 'webp' && !entry.animated) {
      assert.ok(!buf.includes(Buffer.from('ANIM')), `Static WebP must not contain ANIM chunk: ${entry.path}`);
    }
    if (entry.format === 'mp4') {
      assert.strictEqual(buf.subarray(4, 8).toString('ascii'), 'ftyp', `Invalid MP4 ftyp header: ${entry.path}`);
    }
    if (entry.format === 'webm') {
      assert.deepStrictEqual(Array.from(buf.subarray(0, 4)), [0x1a, 0x45, 0xdf, 0xa3], `Invalid WebM EBML header: ${entry.path}`);
    }
    if (entry.format === 'svg') {
      assert.ok(buf.toString('utf8').includes('<svg'), `Invalid SVG root tag: ${entry.path}`);
    }
  }
  assert.strictEqual(sumBytes, manifest.totalBytes, 'Manifest totalBytes mismatch');

  // Multi-origin server contract verification
  const srv = await startFixtureServers();
  try {
    const rMain = await httpRequest(srv.origins.sameOrigin + '/pages/index.html');
    assert.strictEqual(rMain.status, 200);
    assert.ok(rMain.body.toString('utf8').includes('TDD Real-Media Testbed Hub'));

    const rNoCors = await httpRequest(srv.origins.crossNoCors + '/media/derived/png-white-text-doc.png');
    assert.strictEqual(rNoCors.status, 200);
    assert.strictEqual(rNoCors.headers['access-control-allow-origin'], undefined, 'Origin B must NOT send ACAO');

    const rCors = await httpRequest(srv.origins.crossCors + '/media/derived/png-white-text-doc.png');
    assert.strictEqual(rCors.status, 200);
    assert.strictEqual(rCors.headers['access-control-allow-origin'], '*', 'Origin C MUST send ACAO: *');

    const rRange = await httpRequest(srv.origins.sameOrigin + '/media/video/video-white-ppt.mp4', { Range: 'bytes=0-1023' });
    assert.strictEqual(rRange.status, 206, 'Video Range request must return 206 Partial Content');
    assert.strictEqual(rRange.body.length, 1024);
  } finally {
    await srv.close();
  }

  // Snapshot manifest contract verification (REG-xxx ledger + size/purity budget)
  const snapDir = path.join(FIXTURES_ROOT, 'snapshots');
  const snapManifestPath = path.join(snapDir, 'manifest.json');
  const ledgerPath = path.join(ROOT, 'tests/REGRESSION-ISSUES.md');
  assert.ok(fs.existsSync(snapManifestPath), 'Missing tests/fixtures/snapshots/manifest.json');
  assert.ok(fs.existsSync(ledgerPath), 'Missing tests/REGRESSION-ISSUES.md');
  const snapManifest = JSON.parse(fs.readFileSync(snapManifestPath, 'utf8'));
  const ledgerText = fs.readFileSync(ledgerPath, 'utf8');
  const maxSnapBytes = Number(snapManifest.maxFileBytes || 102400);
  const seenSnapIds = new Set();
  for (const c of snapManifest.cases || []) {
    assert.ok(c.id && !seenSnapIds.has(c.id), `Duplicate or missing snapshot id: ${c.id}`);
    seenSnapIds.add(c.id);
    assert.ok(/^REG-\d{3,}$/.test(c.regId), `Invalid regId format: ${c.regId}`);
    assert.ok(ledgerText.includes(`| ${c.regId} |`), `Snapshot regId ${c.regId} not documented in tests/REGRESSION-ISSUES.md`);
    assert.ok(['invert', 'keep', 'skip'].includes(c.expect), `Invalid expect value for ${c.id}: ${c.expect}`);
    assert.ok(c.selector && typeof c.selector === 'string', `Missing selector for ${c.id}`);
    const pagePath = path.join(snapDir, c.page);
    assert.ok(pagePath.startsWith(snapDir) && fs.existsSync(pagePath), `Missing snapshot file: ${c.page}`);
    const htmlBuf = fs.readFileSync(pagePath);
    assert.ok(htmlBuf.length <= maxSnapBytes, `Snapshot ${c.page} exceeds budget: ${htmlBuf.length} > ${maxSnapBytes}`);
    const htmlText = htmlBuf.toString('utf8');
    assert.ok(!/<script\b[^>]*\bsrc=/i.test(htmlText), `Snapshot ${c.page} must not contain external <script src=...>`);
    const dataUris = htmlText.match(/data:image\/[a-z+]+;base64,[A-Za-z0-9+/=]{5500,}/gi) || [];
    assert.strictEqual(dataUris.length, 0, `Snapshot ${c.page} contains oversized inline base64 image (>4KB)`);
  }
  assert.ok((snapManifest.cases || []).length >= 1, 'snapshots/manifest.json must contain at least 1 case');
  console.log(`✓ Snapshot regression manifest contract passed (${snapManifest.cases.length} cases, max ${maxSnapBytes} bytes)`);

  console.log(`✓ TDD real-fixture binary & multi-origin contract passed (${manifest.files.length} files, ${(sumBytes / 1024).toFixed(1)} KiB)`);
}

main().catch((err) => {
  console.error('TDD fixture contract failed:', err);
  process.exit(1);
});
