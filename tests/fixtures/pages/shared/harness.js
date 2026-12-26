(function () {
  'use strict';
  const origins = window.__TDD_ORIGINS || {
    sameOrigin: window.location.origin,
    crossNoCors: window.location.origin,
    crossCors: window.location.origin,
  };

  function resolveOriginUrl(kind, relPath) {
    const base = kind === 'nocors' ? origins.crossNoCors
      : kind === 'cors' ? origins.crossCors
      : origins.sameOrigin;
    return base + (relPath.startsWith('/') ? relPath : '/' + relPath);
  }

  function hydrateOrigins(root) {
    const scope = root || document;
    scope.querySelectorAll('[data-origin-src]').forEach((el) => {
      const kind = el.getAttribute('data-origin') || 'same';
      const rel = el.getAttribute('data-origin-src');
      const full = resolveOriginUrl(kind, rel);
      if (!/^https?:\/\//i.test(full)) return;
      if (el.tagName === 'VIDEO') {
        el.src = full;
      } else if (el.tagName === 'OBJECT') {
        el.data = full;
      } else if (el.tagName === 'IFRAME') {
        el.src = full;
      } else if (el.tagName === 'IMG') {
        el.src = full;
      } else {
        el.style.backgroundImage = `url("${full}")`;
      }
    });
  }

  function inspectNode(el) {
    if (!el) return null;
    const cs = window.getComputedStyle(el);
    const attrs = {};
    for (const a of Array.from(el.attributes || [])) {
      if (a.name.startsWith('data-svi') || a.name.startsWith('data-expect')) {
        attrs[a.name] = a.value;
      }
    }
    const parent = el.parentElement;
    const hasRegionOverlay = !!(
      (parent && parent.querySelector('[data-svi-region-overlay],[class*="svi-region"]'))
      || document.querySelector(`[data-svi-region-for="${el.id || ''}"]`)
      || attrs['data-svi-region']
      || attrs['data-svi-img'] === 'region'
      || attrs['data-svi-video'] === 'region'
    );
    return {
      tag: el.tagName,
      id: el.id || null,
      filter: cs.filter || 'none',
      backgroundImage: cs.backgroundImage || 'none',
      naturalWidth: el.naturalWidth || el.videoWidth || Math.round(el.getBoundingClientRect().width),
      naturalHeight: el.naturalHeight || el.videoHeight || Math.round(el.getBoundingClientRect().height),
      complete: el.tagName === 'IMG' ? (el.complete && el.naturalWidth > 0)
        : el.tagName === 'VIDEO' ? (el.readyState >= 2)
        : true,
      attrs,
      hasRegionOverlay,
    };
  }

  window.__tddHarness = {
    origins,
    resolveOriginUrl,
    hydrateOrigins,
    inspectNode,
    inspectAll(selector) {
      return Array.from(document.querySelectorAll(selector || '[data-tdd-case]')).map((el) => ({
        caseId: el.getAttribute('data-tdd-case'),
        expect: el.getAttribute('data-expect'),
        ...inspectNode(el),
      }));
    },
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => hydrateOrigins(document));
  } else {
    hydrateOrigins(document);
  }
})();
