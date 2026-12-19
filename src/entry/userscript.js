// src/entry/userscript.js — True ES Module entry bundled by esbuild into universal-smart-invert.user.js
import { Store } from '../core/store.js';
import { initStatePrefs } from '../core/state-prefs.js';
import { ruleLearner } from '../core/rule-learner.js';
import { timelineLearner } from '../core/timeline-learner.js';
import { SVI_SETTINGS_SCHEMA } from '../core/ui-controls-schema.js';
import { getLocale, setLocale, t, tSchemaGroup, tSchemaItem } from '../i18n/index.js';
import { boot } from '../core/boot.js';

// Deterministic side-effect order (zero module-eval TDZ across circular ES module edges)
Store.bootSync();
initStatePrefs();
ruleLearner.reload();
timelineLearner.reload();
boot();

if (typeof window !== 'undefined' && window.__svi && !window.__svi.dormant) {
  window.__svi.settingsSchema = SVI_SETTINGS_SCHEMA;
  window.__svi.i18n = { getLocale, setLocale, t, tSchemaGroup, tSchemaItem };
}
