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
const BUILD_MJS = path.join(__dirname, 'build.mjs');

function main() {
  // Delegate to the single canonical esbuild ESM pipeline so variants share
  // compile-time __SVI_VARIANT__ define injection instead of string replacement.
  execFileSync(process.execPath, [BUILD_MJS, '--target=all', '--variant=all'], { stdio: 'inherit' });
  console.log('[build-variants] ALL 3 VARIANTS READY (full / image / video)');
}

main();
