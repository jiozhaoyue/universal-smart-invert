import tokensCss from '../styles/tokens.css';
import panelCssTemplate from '../styles/panel.css';
import { getPlatformAddStyle } from '../platform/runtime.ts';
import { mountStyleNode } from './site-rules.ts';

  // ==========================================
  // 6. 样式注入 (极简胶囊、控制卡片、高级设置弹窗)
  // ==========================================
  let _cachedMainCss = '';
  function buildMainCss() {
    if (!_cachedMainCss) {
      _cachedMainCss = panelCssTemplate.replace('/* SVI_TOKENS_PLACEHOLDER */', '/* v6.4-TOKENS-START */\n' + tokensCss.trim() + '\n/* v6.4-TOKENS-END */');
    }
    return _cachedMainCss;
  }

  function hasLiveSviStyle() {
    try {
      const byId = document.getElementById('svi-main-style');
      if (byId && byId.isConnected) return true;
      const styles = document.querySelectorAll ? document.querySelectorAll('style') : [];
      for (let i = 0; i < styles.length; i++) {
        const t = styles[i].textContent || '';
        if (t.indexOf('svi-img-invert-on') !== -1) {
          if (!styles[i].id) styles[i].id = 'svi-main-style';
          return true;
        }
      }
    } catch (e) { /* ignore */ }
    return false;
  }

  export function ensureMainStylesMounted() {
    if (hasLiveSviStyle()) return;
    const el = document.createElement('style');
    el.id = 'svi-main-style';
    el.textContent = buildMainCss();
    mountStyleNode(el);
  }

  export function injectStyles() {
    const css = buildMainCss();
    const addStyle = getPlatformAddStyle();
    if (typeof addStyle === 'function') {
      try {
        const res: any = addStyle(css);
        if (res && res.nodeType === 1 && !res.id) res.id = 'svi-main-style';
        if ((res && res.isConnected) || hasLiveSviStyle()) return;
      } catch (e) {
        // document-start 阶段若宿主 GM_addStyle 因根节点未就绪抛错，平滑降级到排队挂载
      }
    }
    const el = document.createElement('style');
    el.id = 'svi-main-style';
    el.textContent = css;
    mountStyleNode(el);
  }

