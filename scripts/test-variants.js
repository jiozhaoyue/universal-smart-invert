'use strict';
/*
 * scripts/test-variants.js — runtime verification of full / image / video build variants.
 * Asserts that each specialized variant actually disables the opposite engine at runtime
 * instead of merely renaming manifest fields.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const BUILD_VARIANTS = path.join(__dirname, 'build-variants.js');

function runVariantInSandbox(filePath) {
  const code = fs.readFileSync(filePath, 'utf8');
  const noop = () => {};
  const makeEl = (tag) => ({
    tagName: String(tag || 'DIV').toUpperCase(),
    nodeType: 1,
    style: { setProperty: noop, removeProperty: noop, cssText: '' },
    dataset: {},
    classList: { add: noop, remove: noop, toggle: noop, contains: () => false },
    children: [],
    appendChild(c) { this.children.push(c); return c; },
    append(...cs) { this.children.push(...cs); },
    removeChild: noop,
    remove: noop,
    setAttribute(k, v) { this[k] = String(v); },
    getAttribute(k) { return this[k] !== undefined ? this[k] : null; },
    hasAttribute(k) { return this[k] !== undefined; },
    removeAttribute(k) { delete this[k]; },
    addEventListener: noop,
    removeEventListener: noop,
    querySelector: () => null,
    querySelectorAll: () => [],
    closest: () => null,
    matches: () => false,
    getContext: () => null,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0 }),
  });

  const storage = new Map();
  const doc = {
    readyState: 'complete',
    hidden: false,
    documentElement: makeEl('HTML'),
    head: makeEl('HEAD'),
    body: makeEl('BODY'),
    createElement: (t) => makeEl(t),
    createElementNS: (_ns, t) => makeEl(t),
    createTextNode: (t) => ({ nodeType: 3, textContent: t }),
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener: noop,
    removeEventListener: noop,
  };
  const win = {
    self: null,
    top: null,
    location: { hostname: 'example.com', href: 'https://example.com/', protocol: 'https:' },
    document: doc,
    navigator: { userAgent: 'variant-test' },
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k),
      key: (i) => Array.from(storage.keys())[i] || null,
      get length() { return storage.size; },
    },
    getComputedStyle: () => ({ backgroundColor: 'rgba(0, 0, 0, 0)', color: 'rgb(0, 0, 0)', borderColor: 'rgba(0, 0, 0, 0)', display: 'block', visibility: 'visible' }),
    addEventListener: noop,
    removeEventListener: noop,
    matchMedia: () => ({ matches: false, addEventListener: noop }),
    requestAnimationFrame: () => 0,
    cancelAnimationFrame: noop,
    setTimeout: () => 1,
    clearTimeout: noop,
    setInterval: () => 1,
    clearInterval: noop,
    MutationObserver: class { observe() {} disconnect() {} },
    IntersectionObserver: class { observe() {} disconnect() {} },
    ResizeObserver: class { observe() {} disconnect() {} },
    console: { log: noop, info: noop, warn: noop, error: noop },
    URL,
    Date,
    Math,
    JSON,
    Map,
    Set,
    WeakMap,
    WeakSet,
    Promise,
    Object,
    Array,
    Number,
    String,
    Boolean,
    RegExp,
    Error,
    TypeError,
    parseInt,
    parseFloat,
    isFinite,
    isNaN,
    encodeURIComponent,
    decodeURIComponent,
  };
  win.self = win;
  win.top = win;
  win.window = win;

  const ctx = vm.createContext(win);
  vm.runInContext(code, ctx, { filename: path.basename(filePath) });
  return win.__svi;
}

function main() {
  execFileSync(process.execPath, [BUILD_VARIANTS], { stdio: 'pipe' });

  const cases = [
    {
      name: 'full',
      file: path.join(ROOT, 'universal-smart-invert.user.js'),
      check(svi) {
        assert.strictEqual(svi.variant, 'full');
        assert.ok(svi.engines.video, 'full variant must boot video engine');
        assert.ok(svi.engines.hil, 'full variant must boot HILStateMachine');
        assert.ok(svi.engines.image, 'full variant must boot image engine');
        assert.ok(svi.engines.bgImage, 'full variant must boot bgImage engine');
      },
    },
    {
      name: 'image',
      file: path.join(ROOT, 'dist', 'variants', 'universal-smart-invert.image.user.js'),
      check(svi) {
        assert.strictEqual(svi.variant, 'image');
        assert.strictEqual(svi.engines.video, undefined, 'image variant must NOT boot video probe');
        assert.strictEqual(svi.engines.hil, undefined, 'image variant must NOT boot HILStateMachine');
        assert.strictEqual(svi.engines.prefetch, undefined, 'image variant must NOT boot VideoPrefetchScanner');
        assert.ok(svi.engines.image, 'image variant must boot image engine');
        assert.ok(svi.engines.bgImage, 'image variant must boot bgImage engine');
      },
    },
    {
      name: 'video',
      file: path.join(ROOT, 'dist', 'variants', 'universal-smart-invert.video.user.js'),
      check(svi) {
        assert.strictEqual(svi.variant, 'video');
        assert.ok(svi.engines.video, 'video variant must boot video probe');
        assert.ok(svi.engines.hil, 'video variant must boot HILStateMachine');
        assert.ok(svi.engines.prefetch, 'video variant must boot VideoPrefetchScanner');
        assert.strictEqual(svi.engines.image, undefined, 'video variant must NOT boot image engine');
        assert.strictEqual(svi.engines.bgImage, undefined, 'video variant must NOT boot bgImage engine');
        assert.strictEqual(svi.engines.mediaCoverage, undefined, 'video variant must NOT boot mediaCoverage');
      },
    },
  ];

  for (const c of cases) {
    assert.ok(fs.existsSync(c.file), 'missing variant file: ' + c.file);
    const svi = runVariantInSandbox(c.file);
    assert.ok(svi, c.name + ' variant did not export window.__svi');
    c.check(svi);
    console.log('[test-variants] ' + c.name + ' OK (variant=' + svi.variant + ', engines=' + Object.keys(svi.engines).sort().join(',') + ')');
  }
  console.log('✓ 三变体运行期验证通过 (full / image / video)');
}

main();
