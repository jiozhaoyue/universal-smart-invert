// src/entry/extension-settings-schema.ts — Direct TS bundle for extension/settings-schema.js
import { SVI_SETTINGS_SCHEMA } from '../core/ui-controls-schema.ts';
import { DEFAULT_PREFS, IMG_COLOR_PRESETS, PRESETS } from '../core/config-constants.ts';

const SVI_DEFAULTS = DEFAULT_PREFS;
const SVI_IMG_COLOR_PRESETS = IMG_COLOR_PRESETS.map((c: any) => ({
  id: c.id,
  name: c.name,
  color: c.color,
}));

const SVI_PRESET_PARAMS: Record<string, { brightness: number; contrast: number; saturate: number; hueRotate: number }> = {};
for (const p of Object.values(PRESETS) as any[]) {
  SVI_PRESET_PARAMS[p.id] = {
    brightness: p.brightness,
    contrast: p.contrast,
    saturate: p.saturate,
    hueRotate: p.hueRotate,
  };
}

if (typeof window !== 'undefined') {
  window.SVI_SETTINGS_SCHEMA = SVI_SETTINGS_SCHEMA;
  window.SVI_DEFAULTS = SVI_DEFAULTS;
  window.SVI_IMG_COLOR_PRESETS = SVI_IMG_COLOR_PRESETS;
  window.SVI_PRESET_PARAMS = SVI_PRESET_PARAMS;
}
