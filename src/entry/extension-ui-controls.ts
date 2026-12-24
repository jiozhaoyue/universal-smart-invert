// src/entry/extension-ui-controls.ts — Direct TS bundle for extension/ui-controls.js
import { SviControls } from '../core/ui-controls-schema.ts';

if (typeof window !== 'undefined') {
  window.SviControls = SviControls;
}
