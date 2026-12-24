import tokensCss from '../styles/tokens.css';
import panelCssTemplate from '../styles/panel.css';
import { getPlatformAddStyle } from '../platform/runtime.ts';
import { mountStyleNode } from './site-rules.ts';

  // ==========================================
  // 6. 样式注入 (极简胶囊、控制卡片、高级设置弹窗)
  // ==========================================
  export function injectStyles() {
    const css = panelCssTemplate.replace('/* SVI_TOKENS_PLACEHOLDER */', '/* v6.4-TOKENS-START */\n' + tokensCss.trim() + '\n/* v6.4-TOKENS-END */');

    const addStyle = getPlatformAddStyle();
    if (typeof addStyle === 'function') {
      try {
        addStyle(css);
        return;
      } catch (e) {
        // document-start 阶段若宿主 GM_addStyle 因根节点未就绪抛错，平滑降级到排队挂载
      }
    }
    const el = document.createElement('style');
    el.textContent = css;
    mountStyleNode(el);
  }

