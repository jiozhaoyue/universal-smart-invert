// src/entry/i18n-bundle.js — True ES Module entry bundled by esbuild into extension/i18n.js
import {
  LOCALES,
  getStoredLocalePref,
  detectLocale,
  getLocale,
  setLocale,
  t,
  tSchemaGroup,
  tSchemaItem,
  applyDomI18n,
} from '../i18n/index.js';
import { SVI_VARIANT, SVI_TARGET, VARIANT_IMAGE_ENABLED, VARIANT_VIDEO_ENABLED } from '../shared/variant.js';

const api = {
  LOCALES,
  getStoredLocalePref,
  detectLocale,
  getLocale,
  setLocale,
  t,
  tSchemaGroup,
  tSchemaItem,
  applyDomI18n,
  variant: SVI_VARIANT,
  target: SVI_TARGET,
  imageEnabled: VARIANT_IMAGE_ENABLED,
  videoEnabled: VARIANT_VIDEO_ENABLED,
};

if (typeof window !== 'undefined') {
  window.__sviI18n = api;
  const run = () => { try { applyDomI18n(document); } catch {} };
  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run, { once: true });
    else run();
  }
}

export default api;
