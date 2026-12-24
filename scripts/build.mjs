// scripts/build.mjs — True TypeScript Isomorphic Build Pipeline powered by esbuild.
// Compiles ONE canonical TypeScript src/ tree directly into:
//   - Userscript artifacts: universal-smart-invert.user.js (full) + dist/userscript/*.user.js + dist/variants/*.user.js
//   - Chromium MV3 Extension artifacts (zero Chrome warnings): extension/ (full) + dist/variants/{image,video}/
//   - Firefox MV3 Extension artifacts (zero web-ext warnings): dist/firefox/{full,image,video}/
//
// Features:
//   - Compile-time dead-code elimination for image/video variants via esbuild stub-aliasing plugin
//   - Production minification (keepNames: true) for extension bundles (override with --no-minify)
//   - Direct modular .css & .txt imports (zero regex slicing)
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';
import esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SRC_DIR = path.join(ROOT, 'src');
const MODULES_JSON = path.join(SRC_DIR, 'modules.json');
const USERSCRIPT_OUT = path.join(ROOT, 'universal-smart-invert.user.js');
const DIST_US_DIR = path.join(ROOT, 'dist', 'userscript');
const DIST_VAR_DIR = path.join(ROOT, 'dist', 'variants');
const DIST_FF_DIR = path.join(ROOT, 'dist', 'firefox');
const BUILD_EXT = path.join(__dirname, 'build-extension.js');

const argVal = (name, def) => {
  const hit = process.argv.find((a) => a.indexOf(`--${name}=`) === 0);
  return hit ? hit.split('=')[1].trim() : def;
};

const TARGET = argVal('target', 'all');
const VARIANT_OPT = argVal('variant', 'all');
const MINIFY_EXT = !process.argv.includes('--no-minify');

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

const VIDEO_ONLY_MODS = new Set([
  'video-probe.ts',
  'luminance-detector.ts',
  'timeline-learner.ts',
  'hil-state-machine.ts',
  'video-fx-engine.ts',
]);

const IMAGE_ONLY_MODS = new Set([
  'image-invert-engine.ts',
  'image-fx-engine.ts',
  'bg-image-engine.ts',
]);

function variantTreeShakePlugin(variant) {
  if (variant === 'full') return null;
  const targetSet = variant === 'image' ? VIDEO_ONLY_MODS : IMAGE_ONLY_MODS;
  const stubFile = path.join(SRC_DIR, 'platform', 'stubs', variant === 'image' ? 'video-stub.ts' : 'image-stub.ts');
  return {
    name: `svi-variant-treeshake-${variant}`,
    setup(build) {
      build.onResolve({ filter: /\.ts$/ }, (args) => {
        const base = path.basename(args.path);
        if (targetSet.has(base)) {
          return { path: stubFile };
        }
        return null;
      });
    },
  };
}

function loadMetaAndCount() {
  const manifest = JSON.parse(fs.readFileSync(MODULES_JSON, 'utf8'));
  const metaText = fs.readFileSync(path.join(SRC_DIR, manifest.meta), 'utf8');
  return {
    metaText,
    entryFile: path.join(SRC_DIR, manifest.entry || 'entry/userscript.ts'),
    extensionEntryFile: path.join(SRC_DIR, manifest.extensionEntry || 'entry/extension-content.ts'),
    moduleCount: manifest.modules.length,
  };
}

function applyVariantMeta(metaText, variant) {
  if (variant === 'full') return metaText;
  const meta = VARIANT_META[variant];
  return metaText
    .replace(/^(\/\/ @name\s+).*$/m, `$1${meta.name}`)
    .replace(/^(\/\/ @name:zh-CN\s+).*$/m, `$1${meta.nameZh}`)
    .replace(/^(\/\/ @name:en\s+).*$/m, `$1${meta.nameEn}`)
    .replace(/^(\/\/ @name:ext\s+).*$/m, `$1${meta.name}`)
    .replace(/^(\/\/ @description\s+)(.*)$/m, `$1$2${meta.descSuffix}`);
}

async function bundleEntry(entryFile, variant, target, extra = {}) {
  const plugin = variantTreeShakePlugin(variant);
  const res = await esbuild.build({
    entryPoints: [entryFile],
    bundle: true,
    loader: { '.txt': 'text', '.css': 'text' },
    format: 'iife',
    target: 'es2020',
    write: false,
    charset: 'utf8',
    legalComments: 'inline',
    plugins: plugin ? [plugin] : [],
    define: {
      __SVI_VARIANT__: JSON.stringify(variant),
      __SVI_TARGET__: JSON.stringify(target),
    },
    ...extra,
  });
  return res.outputFiles[0].text;
}

async function buildUserscript(metaText, entryFile, variant) {
  const mOut = applyVariantMeta(metaText, variant);
  const bundledBody = await bundleEntry(entryFile, variant, 'userscript');
  const fullText = mOut + '\n' + bundledBody;
  fs.mkdirSync(DIST_US_DIR, { recursive: true });
  const distFile = path.join(DIST_US_DIR, `universal-smart-invert.${variant}.user.js`);
  fs.writeFileSync(distFile, fullText, 'utf8');
  if (variant === 'full') {
    fs.writeFileSync(USERSCRIPT_OUT, fullText, 'utf8');
    console.log(`[build] TS->esbuild userscript(full) -> universal-smart-invert.user.js (${fullText.length} bytes)`);
  } else {
    fs.mkdirSync(DIST_VAR_DIR, { recursive: true });
    const varFile = path.join(DIST_VAR_DIR, `universal-smart-invert.${variant}.user.js`);
    fs.writeFileSync(varFile, fullText, 'utf8');
    console.log(`[build] TS->esbuild userscript(${variant}) -> dist/variants/universal-smart-invert.${variant}.user.js (${fullText.length} bytes)`);
  }
}

async function buildExtensionBundles(extensionEntryFile, variant) {
  const chromiumDir = variant === 'full' ? path.join(ROOT, 'extension') : path.join(DIST_VAR_DIR, variant);
  const firefoxDir = path.join(DIST_FF_DIR, variant);
  fs.mkdirSync(chromiumDir, { recursive: true });
  fs.mkdirSync(firefoxDir, { recursive: true });

  const entries = [
    { src: extensionEntryFile, out: 'content.js', banner: '// GENERATED by scripts/build.mjs from src/entry/extension-content.ts' },
    { src: path.join(SRC_DIR, 'entry', 'extension-sw.ts'), out: 'sw.js', banner: '// GENERATED by scripts/build.mjs from src/entry/extension-sw.ts' },
    { src: path.join(SRC_DIR, 'entry', 'extension-popup.ts'), out: 'popup.js', banner: '// GENERATED by scripts/build.mjs from src/entry/extension-popup.ts' },
    { src: path.join(SRC_DIR, 'entry', 'extension-options.ts'), out: 'options.js', banner: '// GENERATED by scripts/build.mjs from src/entry/extension-options.ts' },
    { src: path.join(SRC_DIR, 'entry', 'extension-ui-controls.ts'), out: 'ui-controls.js', banner: '// GENERATED by scripts/build.mjs from src/entry/extension-ui-controls.ts' },
    { src: path.join(SRC_DIR, 'entry', 'extension-settings-schema.ts'), out: 'settings-schema.js', banner: '// GENERATED by scripts/build.mjs from src/entry/extension-settings-schema.ts' },
    { src: path.join(SRC_DIR, 'entry', 'i18n-bundle.ts'), out: 'i18n.js', banner: '// GENERATED by scripts/build.mjs from src/entry/i18n-bundle.ts' },
  ];

  let contentBytes = 0;
  await Promise.all(entries.map(async (item) => {
    const code = await bundleEntry(item.src, variant, 'extension', {
      minify: MINIFY_EXT,
      keepNames: true,
      banner: { js: item.banner },
    });
    if (item.out === 'content.js') contentBytes = code.length;
    fs.writeFileSync(path.join(chromiumDir, item.out), code, 'utf8');
    fs.writeFileSync(path.join(firefoxDir, item.out), code, 'utf8');
  }));

  // Emit browser-specific zero-warning manifest + HTML/locales/icons for BOTH Chromium & Firefox
  execFileSync(process.execPath, [BUILD_EXT, '--assets-only', `--variant=${variant}`, '--browser=chromium', `--out=${chromiumDir}`], { stdio: 'inherit' });
  execFileSync(process.execPath, [BUILD_EXT, '--assets-only', `--variant=${variant}`, '--browser=firefox', `--out=${firefoxDir}`], { stdio: 'inherit' });
  console.log(`[build] TS->esbuild extension(${variant}) -> ${path.relative(ROOT, chromiumDir)}/ + ${path.relative(ROOT, firefoxDir)}/ (content.js=${contentBytes}B, minify=${MINIFY_EXT})`);
}

async function main() {
  const t0 = Date.now();
  const { metaText, entryFile, extensionEntryFile, moduleCount } = loadMetaAndCount();
  const variants = VARIANT_OPT === 'all' ? ['full', 'image', 'video'] : [VARIANT_OPT];

  if (TARGET === 'userscript' || TARGET === 'all') {
    for (const variant of variants) {
      await buildUserscript(metaText, entryFile, variant);
    }
  }

  if (TARGET === 'extension' || TARGET === 'all') {
    for (const variant of variants) {
      await buildExtensionBundles(extensionEntryFile, variant);
    }
  }

  console.log(`[build] DONE (${moduleCount} TS core modules, esbuild ${esbuild.version}, ${Date.now() - t0}ms)`);
}

main().catch((err) => {
  console.error('[build] FAILED:', err && err.stack ? err.stack : err);
  process.exit(1);
});
