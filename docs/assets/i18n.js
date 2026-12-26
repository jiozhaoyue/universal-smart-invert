(function () {
  'use strict';
  const STORAGE_KEY = 'usi_docs_lang';

  function detectLang() {
    const q = new URLSearchParams(window.location.search).get('lang');
    if (q === 'en' || q === 'zh') {
      try { localStorage.setItem(STORAGE_KEY, q); } catch (_) {}
      return q;
    }
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved === 'en' || saved === 'zh') return saved;
    } catch (_) {}
    return (navigator.language || '').toLowerCase().startsWith('zh') ? 'zh' : 'en';
  }

  function applyLang(lang) {
    document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
    document.querySelectorAll('[data-zh][data-en]').forEach((el) => {
      el.innerHTML = el.getAttribute(lang === 'zh' ? 'data-zh' : 'data-en');
    });
    const btn = document.getElementById('lang-toggle');
    if (btn) btn.textContent = lang === 'zh' ? 'English' : '简体中文';
    try { localStorage.setItem(STORAGE_KEY, lang); } catch (_) {}
  }

  let current = detectLang();
  function init() {
    applyLang(current);
    const btn = document.getElementById('lang-toggle');
    if (btn) {
      btn.addEventListener('click', () => {
        current = current === 'zh' ? 'en' : 'zh';
        applyLang(current);
      });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
