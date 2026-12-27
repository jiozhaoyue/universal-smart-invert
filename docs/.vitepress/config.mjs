import { defineConfig } from 'vitepress';

export default defineConfig({
  base: '/universal-smart-invert/',
  cleanUrls: true,
  ignoreDeadLinks: true,
  rewrites: {
    'index.en.md': 'en/index.md',
  },
  locales: {
    root: {
      label: '简体中文',
      lang: 'zh-CN',
      title: 'Universal Smart Invert',
      description: '全站智能反色与暗黑护眼油猴脚本（支持图片/视频独立变体）',
      themeConfig: {
        nav: [{ text: '首页', link: '/' }, { text: 'GitHub', link: 'https://github.com/jiozhaoyue/universal-smart-invert' }],
      },
    },
    en: {
      label: 'English',
      lang: 'en-US',
      title: 'Universal Smart Invert',
      description: 'Universal smart dark-mode & media-safe inversion userscript',
      themeConfig: {
        nav: [{ text: 'Home', link: '/en/' }, { text: 'GitHub', link: 'https://github.com/jiozhaoyue/universal-smart-invert' }],
      },
    },
  },
  themeConfig: {
    search: { provider: 'local' },
    socialLinks: [{ icon: 'github', link: 'https://github.com/jiozhaoyue/universal-smart-invert' }],
  },
});
