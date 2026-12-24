// src/entry/extension-content.ts — True TypeScript MV3 Extension Content Script entrypoint
// Compiled directly by esbuild from src/ (zero string-slicing from userscript).
import { installExtensionBridge } from '../platform/extension-bridge.ts';
import { Store } from '../core/store.ts';
import { initStatePrefs } from '../core/state-prefs.ts';
import { ruleLearner } from '../core/rule-learner.ts';
import { timelineLearner } from '../core/timeline-learner.ts';
import { SVI_SETTINGS_SCHEMA } from '../core/ui-controls-schema.ts';
import { getLocale, setLocale, t, tSchemaGroup, tSchemaItem } from '../i18n/index.ts';
import { boot } from '../core/boot.ts';

installExtensionBridge();

// Deterministic side-effect order (identical to src/entry/userscript.ts)
Store.bootSync();
initStatePrefs();
ruleLearner.reload();
timelineLearner.reload();
boot();

if (typeof window !== 'undefined' && window.__svi && !window.__svi.dormant) {
  window.__svi.settingsSchema = SVI_SETTINGS_SCHEMA;
  window.__svi.i18n = { getLocale, setLocale, t, tSchemaGroup, tSchemaItem };
}
