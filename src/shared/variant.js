// src/shared/variant.js — Build-time variant flags injected via esbuild define
export const SVI_VARIANT = typeof __SVI_VARIANT__ !== 'undefined' ? __SVI_VARIANT__ : 'full';
export const VARIANT_IMAGE_ENABLED = SVI_VARIANT !== 'video';
export const VARIANT_VIDEO_ENABLED = SVI_VARIANT !== 'image';
export const SVI_TARGET = typeof __SVI_TARGET__ !== 'undefined' ? __SVI_TARGET__ : 'userscript';
