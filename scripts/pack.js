'use strict';
/*
 * scripts/pack.js — deterministic, zero-dependency packager for Chromium (.zip) & Firefox (.xpi).
 * Chromium ZIPs come from Chromium zero-warning dirs (extension/, dist/variants/{image,video}/).
 * Firefox XPIs come from Firefox zero-warning dirs (dist/firefox/{full,image,video}/).
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { buildZip, readCentralDirectory, crc32 } = require(path.join(__dirname, 'lib', 'zip.js'));

const ROOT = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT, 'dist');

function fail(msg) {
  console.error('[pack] ERROR: ' + msg);
  process.exit(1);
}

function collectFiles(dir, baseDir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collectFiles(full, baseDir));
    else if (entry.isFile()) out.push(path.relative(baseDir, full).split(path.sep).join('/'));
  }
  return out;
}

function packAndVerify(srcDir, outPaths) {
  const manifestPath = path.join(srcDir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) fail(path.relative(ROOT, manifestPath) + ' not found — run: npm run build');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  if (!manifest.version) fail('manifest.json missing version');

  const files = collectFiles(srcDir, srcDir);
  if (!files.includes('manifest.json')) fail('manifest.json missing from ' + srcDir);
  const entries = files.map((name) => ({ name, data: fs.readFileSync(path.join(srcDir, ...name.split('/'))) }));
  const zip = buildZip(entries);

  fs.mkdirSync(DIST_DIR, { recursive: true });
  for (const outPath of outPaths) {
    fs.writeFileSync(outPath, zip);
    const cd = readCentralDirectory(fs.readFileSync(outPath));
    if (cd.count !== entries.length) fail('central directory count mismatch');
    for (let i = 0; i < entries.length; i++) {
      if (cd.entries[i].name !== entries[i].name || cd.entries[i].method !== 0 ||
          cd.entries[i].size !== entries[i].data.length || cd.entries[i].crc !== crc32(entries[i].data)) {
        fail('archive integrity check failed for ' + entries[i].name);
      }
    }
  }
  return { count: entries.length, bytes: zip.length };
}

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function main() {
  const fullDir = path.join(ROOT, 'extension');
  const ver = JSON.parse(fs.readFileSync(path.join(fullDir, 'manifest.json'), 'utf8')).version;

  const packed = [];
  const jobs = [
    { label: 'chromium-full', dir: fullDir, outputs: [path.join(DIST_DIR, `universal-smart-invert-extension-v${ver}.zip`), path.join(DIST_DIR, 'universal-smart-invert-extension-full.zip')] },
    { label: 'chromium-image', dir: path.join(DIST_DIR, 'variants', 'image'), outputs: [path.join(DIST_DIR, 'universal-smart-invert-extension-image.zip')] },
    { label: 'chromium-video', dir: path.join(DIST_DIR, 'variants', 'video'), outputs: [path.join(DIST_DIR, 'universal-smart-invert-extension-video.zip')] },
    { label: 'firefox-full', dir: path.join(DIST_DIR, 'firefox', 'full'), outputs: [path.join(DIST_DIR, 'universal-smart-invert-firefox-full.xpi')] },
    { label: 'firefox-image', dir: path.join(DIST_DIR, 'firefox', 'image'), outputs: [path.join(DIST_DIR, 'universal-smart-invert-firefox-image.xpi')] },
    { label: 'firefox-video', dir: path.join(DIST_DIR, 'firefox', 'video'), outputs: [path.join(DIST_DIR, 'universal-smart-invert-firefox-video.xpi')] },
  ];

  for (const j of jobs) {
    if (!fs.existsSync(path.join(j.dir, 'manifest.json'))) continue;
    const res = packAndVerify(j.dir, j.outputs);
    console.log(`[pack] ${j.label}: ${res.count} files (${res.bytes} bytes) -> ${j.outputs.map((p) => path.basename(p)).join(', ')} [CRC OK]`);
    packed.push(...j.outputs);
  }

  // Chrome Web Store / Edge Add-ons store-ready archive (strips dev manifest "key" per TEL-05)
  const chromiumFullDir = path.join(ROOT, 'extension');
  if (fs.existsSync(path.join(chromiumFullDir, 'manifest.json'))) {
    const os = require('os');
    const stageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'svi-cws-stage-'));
    try {
      fs.cpSync(chromiumFullDir, stageDir, { recursive: true });
      const stagedManifestPath = path.join(stageDir, 'manifest.json');
      const m = JSON.parse(fs.readFileSync(stagedManifestPath, 'utf8'));
      delete m.key;
      fs.writeFileSync(stagedManifestPath, JSON.stringify(m, null, 2) + '\n', 'utf8');
      const storeOut = path.join(DIST_DIR, 'universal-smart-invert-chrome-store.zip');
      const res = packAndVerify(stageDir, [storeOut]);
      console.log(`[pack] chromium-store (key-stripped): ${res.count} files (${res.bytes} bytes) -> ${path.basename(storeOut)} [CRC OK]`);
      packed.push(storeOut);
    } finally {
      fs.rmSync(stageDir, { recursive: true, force: true });
    }
  }

  const checksumTargets = [
    path.join(ROOT, 'universal-smart-invert.user.js'),
    path.join(DIST_DIR, 'variants', 'universal-smart-invert.image.user.js'),
    path.join(DIST_DIR, 'variants', 'universal-smart-invert.video.user.js'),
    ...packed.filter((p) => !/-v\d/.test(path.basename(p))),
  ].filter((p) => fs.existsSync(p));

  const sums = checksumTargets.map((p) => `${sha256File(p)}  ${path.basename(p)}`).sort().join('\n') + '\n';
  fs.writeFileSync(path.join(DIST_DIR, 'SHA256SUMS.txt'), sums, 'utf8');
  console.log(`[pack] wrote dist/SHA256SUMS.txt (${checksumTargets.length} artifacts)`);
}

main();
