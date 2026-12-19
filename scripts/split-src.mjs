// scripts/split-src.mjs — one-shot lossless splitter from universal-smart-invert.user.js into src/
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SRC_FILE = path.join(ROOT, 'universal-smart-invert.user.js');
const OUT_DIR = path.join(ROOT, 'src');
const CORE_DIR = path.join(OUT_DIR, 'core');

const SLUGS = {
  1: '01-config-constants',
  2: '02-store',
  3: '03-state-prefs',
  4: '04-utils-actions',
  5: '05-site-rules',
  6: '06-styles',
  7: '07-shadow-dom',
  8: '08-video-probe',
  9: '09-luminance-detector',
  10: '10-timeline-learner',
  11: '11-hil-state-machine',
  12: '12-image-pixels',
  13: '13-fx-math',
  14: '14-rule-learner',
  15: '15-image-invert-engine',
  16: '16-image-fx-engine',
  17: '17-video-fx-engine',
  18: '18-bg-image-engine',
  19: '19-bg-replace-engine',
  20: '20-media-coverage-region',
  21: '21-stats-manager',
  22: '22-ui-controls-schema',
  23: '23-ui-controller',
  24: '24-boot',
};

const raw = fs.readFileSync(SRC_FILE, 'utf8');
const metaMatch = /^(\/\/ ==UserScript==[\s\S]*?\/\/ ==\/UserScript==)\n?/.exec(raw);
if (!metaMatch) throw new Error('userscript metadata block not found');
const metaText = metaMatch[1] + '\n';
const afterMeta = raw.slice(metaMatch[0].length);

// Locate all top-level numbered section banners (preceded by // ===...)
const bannerRe = /^  \/\/ =+\n  \/\/ (\d+)\. .*\n/gm;
const cuts = [];
let m;
while ((m = bannerRe.exec(afterMeta)) !== null) {
  const num = Number(m[1]);
  if (SLUGS[num]) {
    cuts.push({ num, start: m.index, slug: SLUGS[num] });
  }
}
if (cuts.length !== 24) {
  throw new Error(`Expected 24 top-level sections, found ${cuts.length}: ${cuts.map((c) => c.num).join(',')}`);
}

fs.mkdirSync(CORE_DIR, { recursive: true });
fs.writeFileSync(path.join(OUT_DIR, 'userscript.meta.txt'), metaText, 'utf8');

const prelude = afterMeta.slice(0, cuts[0].start);
fs.writeFileSync(path.join(CORE_DIR, '00-iife-open.js'), prelude, 'utf8');

const files = ['00-iife-open.js'];
for (let i = 0; i < cuts.length; i++) {
  const cur = cuts[i];
  const end = i + 1 < cuts.length ? cuts[i + 1].start : afterMeta.length;
  const chunk = afterMeta.slice(cur.start, end);
  const filename = `${cur.slug}.js`;
  fs.writeFileSync(path.join(CORE_DIR, filename), chunk, 'utf8');
  files.push(filename);
}

// Verify lossless round-trip byte equality before writing index
const rebuilt = metaText + files.map((f) => fs.readFileSync(path.join(CORE_DIR, f), 'utf8')).join('');
if (rebuilt !== raw) {
  throw new Error(`Round-trip mismatch! raw=${raw.length} rebuilt=${rebuilt.length}`);
}

fs.writeFileSync(path.join(OUT_DIR, 'modules.json'), JSON.stringify({
  schema: 1,
  note: 'Canonical ordered source modules compiled via esbuild (scripts/build.mjs)',
  meta: 'userscript.meta.txt',
  coreDir: 'core',
  modules: files,
}, null, 2) + '\n', 'utf8');

console.log(`[split-src] OK — ${files.length} modules + userscript.meta.txt, lossless byte-identical (${raw.length} bytes)`);
