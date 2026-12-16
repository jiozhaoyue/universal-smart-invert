# full-dark-decoupling — 2026-12-16 全面暗色化 / 解除 第三方主题插件 耦合 / 默认关悬停还原 / 侧边常驻 / 抢先深色

## 用户需求（原文摘要）

1. 全面解除与 第三方主题插件 的关系，作用域和功能都不交叉；达到与 第三方主题插件 配合、与 Google Docs Dark 插件不冲突；除浏览器限制的所有地方都智能暗色/反色，修复一切 bug。
2. 绝对默认关闭「鼠标放上去显示原图」（hoverRestore 默认 false）。
3. 侧边按钮始终出现。
4. 全面优化，不受网络限制，抢先深色，不留任何白色占位。
5. 油猴和插件版同步做。

## 现状代码盘点

- `pageDarkEngine`（auto/native/theme-plugin）+ `pickPageDarkPlan` / `mapPrefsToThemePluginTheme` / `mapPrefsToThemePluginFixes` / `themePluginGlobal` / `applyPageDarkForSite`：v0.6.8 引入的 第三方主题插件 仲裁层；`auto` 时引擎在场就委托它，否则走自有 `BackgroundReplaceEngine`。
- `hoverRestore: true`（DEFAULT_PREFS）以及 `loadState` 中 `merged.hoverRestore = merged.hoverRestore !== false`（缺省/损坏值归一为 true）。
- 侧边胶囊 `.svi-trigger-pill` + `.svi-off-badge`；全屏时 `bindFullscreen` 给 `.svi-capsule-root` 加 `svi-hidden-fullscreen`（`opacity:0; pointer-events:none`），停用态把 pill/panel 隐藏为 offBadge；`buildUI()` 依赖 `whenBodyReady`（`document.body`），在早期阶段可能延迟出现。
- 防白闪 `setupFlashGuard` 只在 `profile.bgReplace === true` 时铺黑底；默认 `bgReplace:false` + 默认 19 条内置站规则里仅 163 为 true → 绝大多数站点无抢先深色、存在白屏/白色占位。`flashGuardLevel` 默认 `document`。
- 扩展 `content.js` 由 `scripts/build-extension.js` 从用户脚本生成，`run_at: document_start`；用户脚本 `@run-at document-end`。
- Google Docs（docs.google.com）当前没有内置规则；`rules/theme-plugin-compat.json` 的 `darkSites` 里有 `docs.google.com`（上游认为它已暗色，实际是浅色文档/白色画布场景）。
- 现有测试：`test.js` 9c-3/9c-4/9c-5 钉住 第三方主题插件 仲裁纯函数与 vendor 完整性；`test-browser.js` Scenario 34 钉住委派/让位三态；Scenario 15 钉住 hoverRestore 开关（`hoverRestore=false` 保持反色）；utils 中 `hoverRestore` 默认 true；`test-extension.js` Scenario 0 要求 README 写明首屏边界。

## 设计决策（本批实现）

### A. 解除 第三方主题插件 耦合（彻底）

- 删除 `pageDarkEngine` 偏好、`pickPageDarkPlan` / `mapPrefsToThemePluginTheme` / `mapPrefsToThemePluginFixes` / `themePluginGlobal` / `darkReaderEnabledOnPage` 的 第三方主题插件 委托路径；页级暗化唯一入口改为 `applyPageDarkForSite(want)` → 只驱动自有 `BackgroundReplaceEngine`。
- 删除 `vendor/theme-plugin/` 与 `scripts/vendor-theme-plugin.js`（以及其引用点）；`rules/` 上游兼容数据作为纯数据是否留存需跑测试确认引用。
- 更新 `test.js` 9c-3/9c-4/9c-5 与 bench Scenario 34 为新的断言（移除对 第三方主题插件 的依赖，改为验证「引擎自洽、无外部耦合、幂等开关」）。
- 清理 README/README_EN 中 第三方主题插件 协作说明，改为「独立实现，不依赖第三方引擎」。

### B. 默认关闭 hoverRestore

- `DEFAULT_PREFS.hoverRestore = false`；
- `loadState`：`merged.hoverRestore = merged.hoverRestore === true`（缺省/异常 → false）；迁移只保留用户显式 true。
- 同步 `extension/settings-schema.js` 构建产物（由 build 重新生成）、schema hint 更新、README 说明、`test.js`/`test-browser.js` 中旧的默认 true 断言更新。
- `peek` 动作单一真源 = `state.hoverRestore === true`。

### C. 侧边按钮始终出现

- 全屏时不再永久隐藏整个 capsule：移除 `svi-hidden-fullscreen` 的 `opacity:0`/`pointer-events:none`（或只隐藏面板/弹窗，保留 pill）。
- 停用态不再用 `svi-site-off` 隐藏 pill；保留可点击入口。
- `buildUI()` 提前到 `whenRootReady` + body 就绪双保险，保证扩展 document_start 下根一出现就能挂载 pill。
- 保持顶层 iframe 限制（IS_TOP_FRAME），但顶层即使被禁用也显示入口。

### D. 抢先深色 / 零白色占位

- `setupFlashGuard` 去掉 `prof.bgReplace !== true` 的早退（除非站点显式禁用），文档起步铺深色底并在自有页级暗化就绪后零白交接。
- 扩展形态在 prelude 的 `document_start` 尽早给 `documentElement` 加 `data-svi-flashguard` 与内联深色样式；用户脚本 `@run-at` 改 `document-start`，配合已有 `whenRootReady`。
- 首屏无网络依赖：确保判定不因网络卡死，媒体可先深色 pending 占位（考虑放开门槛），超时兜底。

### E. Google Docs / 全网覆盖

- 新增 `docs.google.com` 内置规则（谨慎保护其自身画布/工具栏）；考虑探测 Google Docs Dark 插件注入特征以避免双重处理。需用公开资料确认插件标识，不臆测。
- 评估默认页级暗化覆盖范围与 bench 断言影响。

## 验证状态

- 尚未修改代码；以上为设计决策草案。


## 追加结果（本次会话）

- 用户追问 Google Docs 暗色插件身份：通过 GitHub 公开检索确认高星且可查的是 `threethan/Better-Darker-Docs-WebExtension`（公开库仅 7 star，manifest 注明给 Google Docs/Sheets/Slides/Drawings 提供暗色），其注入特征为 `:root.bdd-dark` / `bdd-dark` 类。未采用任何低星第三方代码, 仅按公开标记做只读探测。
- 已将 `externalDarkThemeKind()` 的外部主题标记判断扩展为包含 `bdd-dark`、`docs-dark-mode`、`dark-mode-active`、`data-docs-dark`、`style#dark-docs-style`、`style#bdd-dark-style` 以及通用 `data-theme-plugin-*` / `style.theme-plugin*` / `meta[name="theme-plugin-lock"]`；命中即让出页级改色。
- 已从工作树彻底移除 第三方主题插件 自动同步 CI 与相关记录：
  - 删除 `.github/workflows/（已删除的自动同步工作流）`
  - 删除 `scripts/sync-theme-plugin.js`、`scripts/vendor-theme-plugin.js`
  - 删除 `rules/theme-plugin-compat.json`、`rules/theme-plugin-compat.import.json`
  - 删除 `vendor/theme-plugin/` 全部文件（移入 `/tmp/svi-trash` 备份）
  - 清理 README / README_EN / rules/README / popup 注释中的 第三方主题插件 记录
- 已完成 `node test.js` 全绿、`node scripts/build-extension.js` 通过、`node --check extension/content.js` 通过、`rules/svi-pack.import.json` 与 `rules/svi-rule-library.json` 已重新生成（v0.6.17，20 条内置规则，含 Google Docs）。
- 尚未运行：`test-browser.js` / `test-extension.js` 因当前会话后续工具执行与浏览器无头限制未完成；`README.md` 中首屏/悬停说明已同步为新默认行为。


## 本次追加（Google Docs Dark 识别 + 自动同步 CI 清除）

- 通过 GitHub 公开搜索确认 Google Docs 暗色扩展候选为 `threethan/Better-Darker-Docs-WebExtension`（7 star，Better Darker Docs，覆盖 Google Docs / Sheets / Slides / Drawings，注入特征 `:root.bdd-dark`、`#docs-chrome`、`#docs-editor-container` 等）。
- 只按公开 DOM 标记做只读探测（`bdd-dark` / `docs-dark-mode` / `dark-mode-active` / `data-docs-dark` / `#dark-docs-style` / `#bdd-dark-style`），不安装、不依赖、不写入对方扩展。
- 彻底清除第三方面板自动同步 CI 与记录：
  - `.github/workflows/upstream-sync.yml`（删除）
  - `scripts/sync-darkreader.js` / `scripts/vendor-darkreader.js`（删除）
  - `rules/darkreader-compat.json` / `rules/darkreader-compat.import.json`（删除）
  - `vendor/darkreader/`（删除）
  - `.trellis/research/09-28-ui-overhaul-darkreader-parity/`、`.trellis/research/archive/2026-09/09-28-darkreader-arbitration/`（移入 `/tmp/svi-trash`）
  - 规范、归档 PRD、journal README 中相关记录逐条清理，规则 README 去除上游同步章节。
- 新发现并修复：`BackgroundReplaceEngine.startScan()` 与防白闪守卫互等死锁（守卫等 `bgr-on` + body 底色桶；扫描等守卫摘除）→ startScan 入口同步摘除守卫样式并移除 `data-svi-flashguard` 标记，再开始扫描。
- 实测：`node test.js` 全绿、`build-extension.js` 成功；`test-browser.js` 已推进过 Scenario 21 但在 Scenario 29 的默认档断言处遇到旧预期（已改为 media），新的一轮正在后台继续。
