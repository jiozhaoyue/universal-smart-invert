// scripts/build.mjs — Isomorphic build pipeline powered by esbuild (evanw/esbuild).
// Compiles ONE canonical src/ tree into:
//   - Userscript artifacts: universal-smart-invert.user.js (full) + dist/userscript/*.user.js
//   - MV3 Extension artifacts: extension/ (full, Chrome/Edge/Firefox) + dist/variants/{image,video}/
//
// Usage:
//   node scripts/build.mjs --target=all|userscript|extension --variant=all|full|image|video
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';
import esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SRC_DIR = path.join(ROOT, 'src');
const CORE_DIR = path.join(SRC_DIR, 'core');
const MODULES_JSON = path.join(SRC_DIR, 'modules.json');
const USERSCRIPT_OUT = path.join(ROOT, 'universal-smart-invert.user.js');
const DIST_US_DIR = path.join(ROOT, 'dist', 'userscript');
const DIST_VAR_DIR = path.join(ROOT, 'dist', 'variants');
const BUILD_EXT = path.join(__dirname, 'build-extension.js');

const argVal = (name, def) => {
  const hit = process.argv.find((a) => a.indexOf(`--${name}=`) === 0);
  return hit ? hit.split('=')[1].trim() : def;
};

const TARGET = argVal('target', 'all');
const VARIANT_OPT = argVal('variant', 'all');

if (!['all', 'userscript', 'extension'].includes(TARGET)) {
  console.error(`[build] ERROR: unknown --target=${TARGET} (all|userscript|extension)`);
  process.exit(1);
}
if (!['all', 'full', 'image', 'video'].includes(VARIANT_OPT)) {
  console.error(`[build] ERROR: unknown --variant=${VARIANT_OPT} (all|full|image|video)`);
  process.exit(1);
}

const VARIANT_META = {
  full: null,
  image: {
    name: '智能图片反色 (Smart Image Invert)',
    nameZh: '智能图片反色',
    nameEn: 'Smart Image Invert',
    descSuffix: ' [纯图片专精变体]',
  },
  video: {
    name: '智能视频反色 (Smart Video Invert)',
    nameZh: '智能视频反色',
    nameEn: 'Smart Video Invert',
    descSuffix: ' [纯视频专精变体]',
  },
};

function assembleSource() {
  const manifest = JSON.parse(fs.readFileSync(MODULES_JSON, 'utf8'));
  const metaText = fs.readFileSync(path.join(SRC_DIR, manifest.meta), 'utf8');
  const body = manifest.modules
    .map((m) => fs.readFileSync(path.join(CORE_DIR, m), 'utf8'))
    .join('');
  return { metaText, body, moduleCount: manifest.modules.length };
}

function applyVariant(metaText, body, variant) {
  let mOut = metaText;
  let bOut = body;
  if (variant !== 'full') {
    const markerRe = /\/\* SVI_VARIANT_START \*\/'full'\/\* SVI_VARIANT_END \*\//;
    if (!markerRe.test(bOut)) {
      throw new Error('SVI_VARIANT_START/END marker not found in src/core modules');
    }
    bOut = bOut.replace(markerRe, `/* SVI_VARIANT_START */'${variant}'/* SVI_VARIANT_END */`);
    const meta = VARIANT_META[variant];
    mOut = mOut
      .replace(/^(\/\/ @name\s+).*$/m, `$1${meta.name}`)
      .replace(/^(\/\/ @name:zh-CN\s+).*$/m, `$1${meta.nameZh}`)
      .replace(/^(\/\/ @name:en\s+).*$/m, `$1${meta.nameEn}`)
      .replace(/^(\/\/ @name:ext\s+).*$/m, `$1${meta.name}`)
      .replace(/^(\/\/ @description\s+)(.*)$/m, `$1$2${meta.descSuffix}`);
  }
  return { metaText: mOut, body: bOut };
}

async function validateWithEsbuild(code, label) {
  // Compile/syntax-check via esbuild without stripping comments/markers required by downstream guards.
  await esbuild.transform(code, {
    loader: 'js',
    target: 'es2020',
    sourcefile: label,
    charset: 'utf8',
    legalComments: 'inline',
  });
}

async function buildUserscript(metaText, body, variant) {
  const v = applyVariant(metaText, body, variant);
  await validateWithEsbuild(v.body, `universal-smart-invert.${variant}.js`);
  const fullText = v.metaText + v.body;
  fs.mkdirSync(DIST_US_DIR, { recursive: true });
  const distFile = path.join(DIST_US_DIR, `universal-smart-invert.${variant}.user.js`);
  fs.writeFileSync(distFile, fullText, 'utf8');
  if (variant === 'full') {
    fs.writeFileSync(USERSCRIPT_OUT, fullText, 'utf8');
    console.log(`[build] esbuild userscript(full) -> universal-smart-invert.user.js (${fullText.length} bytes)`);
  } else {
    fs.mkdirSync(DIST_VAR_DIR, { recursive: true });
    const varFile = path.join(DIST_VAR_DIR, `universal-smart-invert.${variant}.user.js`);
    fs.writeFileSync(varFile, fullText, 'utf8');
    console.log(`[build] esbuild userscript(${variant}) -> dist/variants/universal-smart-invert.${variant}.user.js (${fullText.length} bytes)`);
  }
}

async function buildExtension(variant) {
  // build-extension.js reads the compiled full canonical file and emits MV3 artifacts
  // (manifest, injected tokens/CSS/schema, sw.js, popup/options, icons).
  const args = variant === 'full' ? [BUILD_EXT] : [BUILD_EXT, `--variant=${variant}`];
  execFileSync(process.execPath, args, { stdio: 'inherit' });
}

async function main() {
  const t0 = Date.now();
  const { metaText, body, moduleCount } = assembleSource();
  const variants = VARIANT_OPT === 'all' ? ['full', 'image', 'video'] : [VARIANT_OPT];

  // Always emit root full userscript first when extension target runs so extension is strictly derived from src/
  if (TARGET === 'userscript' || TARGET === 'all') {
    for (const variant of variants) {
      await buildUserscript(metaText, body, variant);
    }
  } else if (TARGET === 'extension') {
    await buildUserscript(metaText, body, 'full');
  }

  if (TARGET === 'extension' || TARGET === 'all') {
    for (const variant of variants) {
      await buildExtension(variant);
    }
  }

  console.log(`[build] DONE (${moduleCount} src modules, esbuild ${esbuild.version}, ${Date.now() - t0}ms)`);
}

main().catch((err) => {
  console.error('[build] FAILED:', err && err.stack ? err.stack : err);
  process.exit(1);
});
