// src/i18n/index.js — Standard ES Module i18n runtime (shared across userscript & MV3 extension)
import zhCN from './zh-CN.ts';
import en from './en.ts';

export const LOCALES = Object.freeze({ 'zh-CN': zhCN, en });
export const LOCALE_STORAGE_KEY = 'svi:locale';

let activeLocale = null;

function normalizeLocale(raw) {
  if (!raw) return null;
  const s = String(raw).toLowerCase();
  if (s === 'auto') return null;
  if (s.indexOf('zh') === 0) return 'zh-CN';
  if (s.indexOf('en') === 0) return 'en';
  return null;
}

export function getStoredLocalePref() {
  try {
    if (typeof localStorage !== 'undefined') {
      return localStorage.getItem(LOCALE_STORAGE_KEY) || 'auto';
    }
  } catch { /* ignore */ }
  return 'auto';
}

export function detectLocale() {
  const saved = normalizeLocale(getStoredLocalePref());
  if (saved) return saved;
  try {
    if (typeof chrome !== 'undefined' && chrome.i18n && typeof chrome.i18n.getUILanguage === 'function') {
      const hit = normalizeLocale(chrome.i18n.getUILanguage());
      if (hit) return hit;
    }
  } catch { /* ignore */ }
  try {
    if (typeof navigator !== 'undefined') {
      const hit = normalizeLocale(navigator.language || (navigator.languages && navigator.languages[0]));
      if (hit) return hit;
    }
  } catch { /* ignore */ }
  return 'zh-CN';
}

export function getLocale() {
  if (!activeLocale) activeLocale = detectLocale();
  return activeLocale;
}

export function setLocale(loc) {
  const norm = normalizeLocale(loc);
  activeLocale = norm || detectLocale();
  try {
    if (typeof localStorage !== 'undefined') {
      if (loc === 'auto' || !norm) localStorage.removeItem(LOCALE_STORAGE_KEY);
      else localStorage.setItem(LOCALE_STORAGE_KEY, norm);
    }
  } catch { /* ignore */ }
  return activeLocale;
}

function interpolate(str: any, vars?: any) {
  if (!vars || typeof str !== 'string') return str;
  return str.replace(/\{([A-Za-z0-9_]+)\}/g, (m, k) => (
    Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k]) : m
  ));
}

export function t(key: string, fallback?: any, vars?: any) {
  const loc = getLocale();
  const dict = LOCALES[loc] || zhCN;
  let val;
  if (dict && Object.prototype.hasOwnProperty.call(dict, key)) val = dict[key];
  else if (Object.prototype.hasOwnProperty.call(zhCN, key)) val = zhCN[key];
  else val = fallback !== undefined ? fallback : key;
  return interpolate(val, vars);
}

export function tSchemaGroup(group) {
  if (!group) return '';
  return t('schema.group.' + group.id, group.title);
}

export function tSchemaItem(item) {
  if (!item) return item;
  const k = item.key;
  const out = Object.assign({}, item, {
    label: t('schema.item.' + k + '.label', item.label),
    hint: item.hint ? t('schema.item.' + k + '.hint', item.hint) : '',
    unit: item.unit ? t('schema.item.' + k + '.unit', item.unit) : '',
  });
  if (item.addLabel) out.addLabel = t('schema.item.' + k + '.addLabel', item.addLabel);
  if (item.removeLabel) out.removeLabel = t('schema.item.' + k + '.removeLabel', item.removeLabel);
  if (item.emptyText) out.emptyText = t('schema.item.' + k + '.emptyText', item.emptyText);
  if (Array.isArray(item.options)) {
    out.options = item.options.map((o) => {
      const optLabel = t('schema.opt.' + k + '.' + o[0], o[1]);
      if (o.length >= 3 && o[2]) {
        return [o[0], optLabel, t('schema.opt.' + k + '.' + o[0] + '.desc', o[2])];
      }
      return [o[0], optLabel];
    });
  }
  if (Array.isArray(item.fields)) {
    out.fields = item.fields.map((f) => {
      const nf = Object.assign({}, f);
      if (f.placeholder) nf.placeholder = t('schema.field.' + k + '.' + f.key + '.placeholder', f.placeholder);
      if (Array.isArray(f.options)) {
        nf.options = f.options.map((o) => [o[0], t('schema.fieldOpt.' + k + '.' + f.key + '.' + o[0], o[1])]);
      }
      return nf;
    });
  }
  if (Array.isArray(item.display)) {
    out.display = item.display.map((d) => {
      if (!d.alias) return d;
      const na = {};
      for (const [ak, av] of Object.entries(d.alias)) {
        na[ak] = t('schema.alias.' + k + '.' + d.key + '.' + ak, av);
      }
      return Object.assign({}, d, { alias: na });
    });
  }
  return out;
}

export function applyDomI18n(root?: any) {
  const scope = root || (typeof document !== 'undefined' ? document : null);
  if (!scope || !scope.querySelectorAll) return 0;
  let count = 0;
  scope.querySelectorAll('[data-i18n]').forEach((el) => {
    const k = el.getAttribute('data-i18n');
    if (k) { el.textContent = t(k, el.textContent); count++; }
  });
  scope.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
    const k = el.getAttribute('data-i18n-placeholder');
    if (k) { el.setAttribute('placeholder', t(k, el.getAttribute('placeholder') || '')); count++; }
  });
  scope.querySelectorAll('[data-i18n-title]').forEach((el) => {
    const k = el.getAttribute('data-i18n-title');
    if (k) { el.setAttribute('title', t(k, el.getAttribute('title') || '')); count++; }
  });
  scope.querySelectorAll('[data-i18n-aria-label]').forEach((el) => {
    const k = el.getAttribute('data-i18n-aria-label');
    if (k) { el.setAttribute('aria-label', t(k, el.getAttribute('aria-label') || '')); count++; }
  });
  return count;
}

let _zhToEnMap = null;
function getZhToEnMap() {
  if (_zhToEnMap) return _zhToEnMap;
  const map = new Map();
  const zhAll = LOCALES['zh-CN'] || {};
  const enAll = LOCALES.en || {};
  for (const k of Object.keys(zhAll)) {
    const zv = zhAll[k];
    const ev = enAll[k];
    if (typeof zv === 'string' && typeof ev === 'string' && zv && !map.has(zv)) {
      map.set(zv, ev);
    }
  }
  _zhToEnMap = map;
  return map;
}

export function tText(text) {
  if (typeof text !== 'string' || !text) return text;
  if (getLocale() !== 'en') return text;
  const mapped = getZhToEnMap().get(text);
  return mapped !== undefined ? mapped : text;
}
