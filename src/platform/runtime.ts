// src/platform/runtime.ts — Unified isomorphic platform bridge (Userscript GM_* vs MV3 Extension SW)
import { SVI_TARGET } from '../shared/variant.ts';

export type XhrAdapter = (opts: GmXhrOptions) => void;
export type StyleAdapter = (css: string) => void;

export interface PlatformBridge {
  extMode?: boolean;
  xhr?: XhrAdapter;
  addStyle?: StyleAdapter;
}

let _xhrAdapter: XhrAdapter | null = null;
let _styleAdapter: StyleAdapter | null = null;
let _extMode = SVI_TARGET === 'extension';

export function registerPlatformBridge(bridge: PlatformBridge): void {
  if (typeof bridge.extMode === 'boolean') _extMode = bridge.extMode;
  if (bridge.xhr) _xhrAdapter = bridge.xhr;
  if (bridge.addStyle) _styleAdapter = bridge.addStyle;
}

export function isExtensionMode(): boolean {
  return _extMode || SVI_TARGET === 'extension' || (typeof EXT_MODE !== 'undefined' && !!EXT_MODE);
}

export function getPlatformXhr(): XhrAdapter | null {
  if (_xhrAdapter) return _xhrAdapter;
  if (typeof GM_xmlhttpRequest === 'function') return GM_xmlhttpRequest;
  if (typeof GM !== 'undefined' && GM && typeof GM.xmlHttpRequest === 'function') return GM.xmlHttpRequest;
  return null;
}

export function getPlatformAddStyle(): StyleAdapter | null {
  if (_styleAdapter) return _styleAdapter;
  if (typeof GM_addStyle === 'function') return GM_addStyle;
  return null;
}
