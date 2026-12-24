// Global build-time defines, Userscript GM APIs, and MV3 Browser Extension types.

declare const __SVI_VARIANT__: 'full' | 'image' | 'video';
declare const __SVI_TARGET__: 'userscript' | 'extension';
declare const EXT_MODE: boolean | undefined;

interface GmXhrOptions {
  method?: string;
  url: string;
  responseType?: 'blob' | 'text' | 'arraybuffer' | 'json';
  timeout?: number;
  headers?: Record<string, string>;
  data?: any;
  onload?: (res: { status: number; response: any; responseText?: string; responseHeaders?: string }) => void;
  onerror?: (err: any) => void;
  ontimeout?: () => void;
}

declare function GM_xmlhttpRequest(opts: GmXhrOptions): any;
declare function GM_addStyle(css: string): any;
declare function GM_getValue(key: string, defaultValue?: any): any;
declare function GM_setValue(key: string, value: any): void;
declare function GM_deleteValue(key: string): void;
declare const GM: {
  xmlHttpRequest?: (opts: GmXhrOptions) => any;
  getValue?: (key: string, defaultValue?: any) => Promise<any>;
  setValue?: (key: string, value: any) => Promise<void>;
  deleteValue?: (key: string) => Promise<void>;
} | undefined;

declare const chrome: any;
declare const browser: any;

interface Window {
  __svi?: any;
  __sviI18n?: any;
  SviControls?: any;
  SVI_SETTINGS_SCHEMA?: any[];
  SVI_DEFAULTS?: Record<string, any>;
  SVI_IMG_COLOR_PRESETS?: Array<{ id: string; name: string; color: string }>;
  SVI_PRESET_PARAMS?: Record<string, { brightness: number; contrast: number; saturate: number; hueRotate: number }>;
  SVI_BUILD_VARIANT?: string;
  __SVI_TEST_HOOKS__?: any;
}

interface HTMLVideoElement {
  requestVideoFrameCallback?: (cb: (now: number, metadata: any) => void) => number;
  cancelVideoFrameCallback?: (handle: number) => void;
}

declare module '*.txt' {
  const content: string;
  export default content;
}

interface Window {
  __svi_image_engine?: any;
  __svi_image_fx?: any;
  __svi_video_fx?: any;
  __svi_bg_engine?: any;
  __svi_bg_replace?: any;
  __svi_detector?: any;
  __svi_hil?: any;
  __svi_ui?: any;
}

interface Document {
  webkitFullscreenElement?: Element | null;
  mozFullScreenElement?: Element | null;
}

interface CSSStyleDeclaration {
  webkitBackdropFilter?: string;
}

interface HTMLDivElement {
  _sviTarget?: any;
}

interface HTMLElement {
  _timer?: any;
}

interface Window { __sviOptions?: any; }

declare module '*.css' {
  const content: string;
  export default content;
}
