// src/i18n/index.js — Standard ES Module i18n runtime (shared across userscript & MV3 extension)
import zhCN from './zh-CN.js';
import en from './en.js';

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

export function detectLocale() {
  try {
    if (typeof localStorage !== 'undefined') {
      const saved = normalizeLocale(localStorage.getItem(LOCALE_STORAGE_KEY));
      if (saved) return saved;
    }
  } catch { /* ignore */ }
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

export function t(key, fallback) {
  const loc = getLocale();
  const dict = LOCALES[loc] || zhCN;
  if (dict && Object.prototype.hasOwnProperty.call(dict, key)) return dict[key];
  if (Object.prototype.hasOwnProperty.call(zhCN, key)) return zhCN[key];
  return fallback !== undefined ? fallback : key;
}

export function applyDomI18n(root) {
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
  return count;
}
