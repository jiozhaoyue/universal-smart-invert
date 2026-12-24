// src/entry/userscript.js — True ES Module entry bundled by esbuild into universal-smart-invert.user.js
import { Store } from '../core/store.ts';
import { initStatePrefs } from '../core/state-prefs.ts';
import { ruleLearner } from '../core/rule-learner.ts';
import { timelineLearner } from '../core/timeline-learner.ts';
import { SVI_SETTINGS_SCHEMA } from '../core/ui-controls-schema.ts';
import { getLocale, setLocale, t, tSchemaGroup, tSchemaItem } from '../i18n/index.ts';
import { boot } from '../core/boot.ts';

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
