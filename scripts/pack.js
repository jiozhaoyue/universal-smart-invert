'use strict';
/*
 * scripts/pack.js — deterministic, zero-dependency packager for all MV3 extension variants.
 *
 * Packs every built variant (full from extension/, image & video from dist/variants/{image,video}/)
 * with manifest.json at archive root (ready to unzip and load as an unpacked extension in
 * Chrome/Edge/Brave/Opera/Vivaldi, or load as .xpi in Firefox), verifies the central directory
 * and CRC32 of every archive, and writes dist/SHA256SUMS.txt.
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
    if (entry.isDirectory()) {
      out.push(...collectFiles(full, baseDir));
    } else if (entry.isFile()) {
      out.push(path.relative(baseDir, full).split(path.sep).join('/'));
    }
  }
  return out;
}

function packAndVerify(srcDir, outPaths) {
  const manifestPath = path.join(srcDir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    fail(path.relative(ROOT, manifestPath) + ' not found — run: npm run build');
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  if (!manifest.version) fail(path.relative(ROOT, manifestPath) + ' has no version field');

  const files = collectFiles(srcDir, srcDir);
  if (!files.includes('manifest.json')) fail('manifest.json missing from ' + path.relative(ROOT, srcDir));

  const entries = files.map((name) => ({
    name,
    data: fs.readFileSync(path.join(srcDir, ...name.split('/'))),
  }));
  const zip = buildZip(entries);

  fs.mkdirSync(DIST_DIR, { recursive: true });
  for (const outPath of outPaths) {
    fs.writeFileSync(outPath, zip);
    const written = fs.readFileSync(outPath);
    const cd = readCentralDirectory(written);
    if (cd.count !== entries.length) fail(`central directory count ${cd.count} != ${entries.length}`);
    for (let i = 0; i < entries.length; i++) {
      if (cd.entries[i].name !== entries[i].name) fail(`entry ${i} name mismatch`);
      if (cd.entries[i].method !== 0) fail(`entry ${cd.entries[i].name} is not stored-mode`);
      if (cd.entries[i].size !== entries[i].data.length) fail(`entry ${cd.entries[i].name} size mismatch`);
      if (cd.entries[i].crc !== crc32(entries[i].data)) fail(`entry ${cd.entries[i].name} crc mismatch`);
    }
  }
  return { version: manifest.version, count: entries.length, bytes: zip.length, files };
}

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function main() {
  const fullDir = path.join(ROOT, 'extension');
  if (!fs.existsSync(path.join(fullDir, 'manifest.json'))) {
    fail('extension/manifest.json not found — run: npm run build');
  }
  const fullManifest = JSON.parse(fs.readFileSync(path.join(fullDir, 'manifest.json'), 'utf8'));
  const ver = fullManifest.version;

  const packed = [];
  const targets = [
    {
      name: 'full',
      dir: fullDir,
      outputs: [
        path.join(DIST_DIR, `universal-smart-invert-extension-v${ver}.zip`),
        path.join(DIST_DIR, 'universal-smart-invert-extension-full.zip'),
        path.join(DIST_DIR, 'universal-smart-invert-firefox-full.xpi'),
      ],
    },
    {
      name: 'image',
      dir: path.join(DIST_DIR, 'variants', 'image'),
      outputs: [
        path.join(DIST_DIR, 'universal-smart-invert-extension-image.zip'),
        path.join(DIST_DIR, 'universal-smart-invert-firefox-image.xpi'),
      ],
    },
    {
      name: 'video',
      dir: path.join(DIST_DIR, 'variants', 'video'),
      outputs: [
        path.join(DIST_DIR, 'universal-smart-invert-extension-video.zip'),
        path.join(DIST_DIR, 'universal-smart-invert-firefox-video.xpi'),
      ],
    },
  ];

  for (const t of targets) {
    if (t.name !== 'full' && !fs.existsSync(path.join(t.dir, 'manifest.json'))) continue;
    const res = packAndVerify(t.dir, t.outputs);
    console.log(`[pack] ${t.name}: ${res.count} files (${res.bytes} bytes) -> ${t.outputs.map((p) => path.basename(p)).join(', ')} [CRC OK]`);
    packed.push(...t.outputs);
  }

  // Write SHA256SUMS.txt covering release-ready artifacts in dist/ + root userscript
  const checksumTargets = [
    path.join(ROOT, 'universal-smart-invert.user.js'),
    path.join(DIST_DIR, 'variants', 'universal-smart-invert.image.user.js'),
    path.join(DIST_DIR, 'variants', 'universal-smart-invert.video.user.js'),
    ...packed.filter((p) => !/-v\d/.test(path.basename(p))),
  ].filter((p) => fs.existsSync(p));

  const sums = checksumTargets
    .map((p) => `${sha256File(p)}  ${path.basename(p)}`)
    .sort()
    .join('\n') + '\n';
  fs.writeFileSync(path.join(DIST_DIR, 'SHA256SUMS.txt'), sums, 'utf8');
  console.log(`[pack] wrote dist/SHA256SUMS.txt (${checksumTargets.length} artifacts)`);
}

main();
