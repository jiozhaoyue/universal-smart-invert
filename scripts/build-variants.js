'use strict';
/*
 * scripts/build-variants.js — build full / image-only / video-only artifacts from ONE canonical source.
 *
 * Outputs:
 *   - extension/                                      (full extension, via build-extension.js)
 *   - dist/variants/image/                            (image-only MV3 extension)
 *   - dist/variants/video/                            (video-only MV3 extension)
 *   - dist/variants/universal-smart-invert.image.user.js
 *   - dist/variants/universal-smart-invert.video.user.js
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'universal-smart-invert.user.js');
const VARIANT_DIR = path.join(ROOT, 'dist', 'variants');
const BUILD_EXT = path.join(__dirname, 'build-extension.js');

const VARIANT_META = {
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

function emitUserscriptVariant(src, variant) {
  const meta = VARIANT_META[variant];
  let out = src;
  const markerRe = /\/\* SVI_VARIANT_START \*\/'full'\/\* SVI_VARIANT_END \*\//;
  if (!markerRe.test(out)) {
    throw new Error('SVI_VARIANT_START/END marker not found in universal-smart-invert.user.js');
  }
  out = out.replace(markerRe, `/* SVI_VARIANT_START */'${variant}'/* SVI_VARIANT_END */`);
  out = out.replace(/^(\/\/ @name\s+).*$/m, `$1${meta.name}`);
  out = out.replace(/^(\/\/ @name:zh-CN\s+).*$/m, `$1${meta.nameZh}`);
  out = out.replace(/^(\/\/ @name:en\s+).*$/m, `$1${meta.nameEn}`);
  out = out.replace(/^(\/\/ @name:ext\s+).*$/m, `$1${meta.name}`);
  out = out.replace(/^(\/\/ @description\s+)(.*)$/m, `$1$2${meta.descSuffix}`);
  fs.mkdirSync(VARIANT_DIR, { recursive: true });
  const target = path.join(VARIANT_DIR, `universal-smart-invert.${variant}.user.js`);
  fs.writeFileSync(target, out, 'utf8');
  console.log('[build-variants] wrote userscript: ' + path.relative(ROOT, target) + ' (' + out.length + ' bytes)');
}

function main() {
  const src = fs.readFileSync(SRC, 'utf8');
  // 1. Full extension (default)
  execFileSync(process.execPath, [BUILD_EXT], { stdio: 'inherit' });
  // 2. Specialized variants (extension + userscript)
  for (const variant of ['image', 'video']) {
    emitUserscriptVariant(src, variant);
    execFileSync(process.execPath, [BUILD_EXT, `--variant=${variant}`], { stdio: 'inherit' });
  }
  console.log('[build-variants] ALL 3 VARIANTS READY (full / image / video)');
}

main();
