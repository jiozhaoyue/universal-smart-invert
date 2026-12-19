# 全网通用智能视频与图片反色 (Universal Smart Invert)

<p align="center">
  <img src="https://img.shields.io/badge/version-0.7.1-blue.svg?style=flat-square" alt="Version">
  <img src="https://img.shields.io/badge/license-AGPL--3.0-green.svg?style=flat-square" alt="License">
  <img src="https://img.shields.io/badge/Tampermonkey-Supported-orange.svg?style=flat-square" alt="Tampermonkey">
  <img src="https://img.shields.io/badge/Extension-MV3%20Chrome%20%7C%20Edge%20%7C%20Firefox-teal.svg?style=flat-square" alt="Extension">
  <img src="https://img.shields.io/badge/PRs-Welcome-brightgreen.svg?style=flat-square" alt="PRs Welcome">
</p>

一款**独立运行、以媒体反色为专精核心**的开源工具，支持 **Tampermonkey/ScriptCat 油猴脚本**与 **MV3 浏览器扩展（Chrome / Edge / Firefox）**。

- 专注解决：**网课/编程/教程视频中刺眼的白底 PPT**，以及**技术文档/论文里高亮刺眼的白底架构图、流程图与 SVG**。
- 与 **Dark Reader / DocsAfterDark / Better Darker Docs** 的关系：**不是它们的强制依赖或子插件**，完全独立运行；检测到页面已装外部暗色插件时**自动让出页级改色**、专注图片与视频反色；无外部暗色插件时**保留轻量抢先防白闪兜底**。
- **能力边界公开透明**：DRM 版权视频、严格 CORS 跨域视频与直播流等**浏览器底层绝对做不到的场景**，详见 [LIMITATIONS.md](LIMITATIONS.md)。

[English README](README_EN.md) · [能力边界与硬限制 (LIMITATIONS.md)](LIMITATIONS.md) · [发布说明](PUBLISHING.md)

---

## 一、同构架构与三大构建变体（`src/` → `esbuild`）

项目采用**唯一源码 `src/`（25 个职责模块 + `src/userscript.meta.txt`）→ `esbuild` 同构编译**架构（`npm run build` / `scripts/build.mjs`），**油猴脚本与 MV3 扩展/CRX 均为最终编译产物**，一套代码产出全部目标与变体：

| 变体 | 编译产物 | 适用场景 |
| :--- | :--- | :--- |
| **合体版（默认 `full`）** | `universal-smart-invert.user.js` · `extension/` | 同时需要视频 + 图片智能反色与抢先防白闪兜底 |
| **纯图片专精（`image`）** | `dist/variants/universal-smart-invert.image.user.js` · `dist/variants/image/` | 只处理白底图表/SVG/背景图/区域反色，**零视频轮询/rVFC 开销** |
| **纯视频专精（`video`）** | `dist/variants/universal-smart-invert.video.user.js` · `dist/variants/video/` | 只处理视频白底检测/同帧判定/快切冷却/时间线，**零全页图片扫描开销** |

> 变体通过构建常量 `SVI_BUILD_VARIANT` 控制，不会分叉两套仓库；扩展管理页默认合体版保持固定 ID `laldjilafbegbdkjoaamjpcljjmanohe`。运行 `npm run test:variants` 可自动化验证各变体运行期引擎隔离。
> 仅修改 `src/` 目录，改动后执行 `npm run build` 同步所有编译产物（`test.js` 强校验 `src/` 与产物逐字节一致）。

---

## 二、0.7.0 核心改进

### 1. 抢先防白闪与真·零白占位
- **修复图片前景未遮罩缺陷**：旧版 `[data-svi-pending]` 仅设 `background`，已解码的白图前景像素依然闪白；`0.7.0` 同时施加 `background: var(--svi-bg)` 与 `filter: brightness(0)` 压黑前景，保留占位矩形、零布局抖动、不透明掉背后白底，判定落定后同帧无缝切换。
- **修复守卫提前摘除白闪窗口**：`BackgroundReplaceEngine.startScan()` 现在先确认非媒体主导，再摘除 `#svi-flashguard` 并**同步执行首片采样与 `applyCss()`**，在同一任务内完成交接。
- 扩展形态运行于 `document_start`（用户脚本 `@run-at document-start`），可稳定抢先在首帧前挂载深色背景与前景压黑遮罩（两者注入时机差异见 [LIMITATIONS.md](LIMITATIONS.md)）。

### 2. 视频同帧零延迟判定、快切冷却与实验预检
- **同帧零延迟判定（WebGL，默认开启）**：在像素可读（同源/CORS 且非 DRM）的视频上，`VideoFxEngine` 在绘制到画布上屏**之前**同步完成明度采样并当帧切换 `u_mode`，消除传统 `rVFC` 先上屏后改滤镜造成的 1~2 帧白闪延迟。
- **连续快切冷却（`videoSwitchCooldownMs`，默认 180ms）**：抑制自动路径在 `白底 ↔ 普通画面` 连续快切时的灰闪/白闪抖动。
- **拖动进度条瞬时压暗（`videoSeekMask`，默认开启）**：`seeking` 期间临时压暗视频，`seeked` 并完成首帧判定后立即恢复（600ms 硬超时防卡黑）。
- **后台流式预检（`videoPrefetchScan`，实验模式，默认关闭）**：仅对同源/放行 CORS、非 DRM、非直播的有限时长视频生效，提前扫描前方窗口写入时间线；会增加额外带宽与解码开销，遇受限流立即自动退出并记录原因。

### 3. 通用视觉先验（告别穷举手写网站规则）
- **主判别路径不再依赖手写域名决策树**，而是靠：
  1. 像素与几何信号（感知明度占比、饱和度、尺寸与纵横比、圆形头像特征）
  2. 浏览器标准语义（`article`/`main`/`pre`/`figure`、SVG、HTML5 `<video>`、全屏/PiP）
  3. 一次点击学习（`Alt+点击` 自动提取形态特征先验，站点例外只需 3 态开关）
  4. **极薄硬例外补丁层**：`rules/svi-rule-library.json` 仅保留少量无法靠视觉区分的例外（如弹幕层、`docs.google.com` 编辑器画布）。

### 4. 分级设置前端（基础 / 全部含高级）
- 扩展设置页（`options.html`）重设计为**默认清爽的基础模式（18 项高频直觉设置）+ 可切换的「全部（含高级）」模式 + 实时搜索 + 分组快速跳转 + 顶部核心状态概览卡**。
- 三处界面（工具栏弹窗、独立设置页、页面内面板）依然严格**单一真源**：共用同一套 `--svi-*` 设计 token、同一套 `SviControls` 控件库与 `svi:prefs` 存储，任意一处修改即时同步到已打开页面。
- 独立设置页承载全部 97 项设置（11 个分组：18 项基础 + 79 项高级微调）。
- **双语国际化（i18n）**：内置真 ES Module `src/i18n/`（`zh-CN` / `en`）经 `esbuild` 打包为 `extension/i18n.js`，配合 MV3 官方 `_locales/{zh_CN,en}/messages.json`（`default_locale: "zh_CN"`），设置页顶部支持 `跟随浏览器 / 简体中文 / English` 实时切换。

---

## 三、能力边界与已知限制（公开透明）

> 完整说明见 **[LIMITATIONS.md](LIMITATIONS.md)**。以下为最关键的硬边界摘要：

| 场景 | 能否自动检测/预检未来帧 | 说明 |
| :--- | :---: | :--- |
| 同源 / 放行 CORS、非 DRM 有限时长视频 | **能** | 支持同帧零延迟判定；可选开启实验预检 |
| **DRM 版权视频（Netflix / 部分爱奇艺 / B站版权）** | **绝对不能** | 浏览器底层禁止访问解密后帧字节，仅支持手动 `Alt+I` 或 CSS 滤镜 |
| **严格 CORS 且无 `crossOrigin` 权限的视频** | **绝对不能** | 浏览器阻止像素读取，自动回退 CSS 滤镜 + 快切冷却 |
| **直播流（`duration === Infinity`）** | **绝对不能** | 无未来帧概念，仅支持实时判定 + 快切冷却 |
| **浏览器内部页 / 扩展商店** | **绝对不能** | `chrome://` / `edge://` / `about:` 内核硬拦截注入 |

---

## 四、快速安装

### 方式 1：油猴脚本（Tampermonkey / Violentmonkey / ScriptCat）
1. 安装管理器后，导入本仓的 [universal-smart-invert.user.js](universal-smart-invert.user.js)（或运行 `node scripts/build-variants.js` 后选用 `dist/variants/` 下的纯图片/纯视频版）。
2. 打开任意包含白底 PPT 视频或技术文档图表的网页即可自动工作。

### 方式 2：浏览器扩展（Chrome / Edge / Firefox）
1. 构建产物：`node scripts/build-extension.js`（或 `node scripts/build-variants.js` 同时生成三变体）。
2. 打开 `chrome://extensions`（Edge 为 `edge://extensions`），开启「开发者模式」。
3. 点击「加载已解压的扩展程序」，选择本仓的 `extension/` 目录。
4. 源码修改后可执行 `node scripts/watch-extension.js` 自动重建，并在扩展卡片点「重新加载」。

> 注意：Chrome / Edge 137+ 已忽略 `--load-extension` 参数，永久安装须通过浏览器扩展管理界面加载。

---

## 五、常用快捷键

| 快捷键 | 功能 |
| :--- | :--- |
| `Alt + I` | 切换当前视频反色（带无对抗场景记忆，同场景不反弹） |
| `Alt + A` | 开启 / 关闭视频智能自动检测 |
| `Alt + 鼠标左键` | 强制切换任意单张图片或 SVG 的反色 / 复原（记住选择） |
| `Alt + Z` | 撤销最近一次自动结论 |
| `Alt + M` | 给鼠标所在元素加 / 取消遮罩（`Shift+悬停` 永久解除） |
| `Alt + Shift + 点击` | 元素屏蔽三态循环（临时 → 恢复 → 永久） |
| `Alt + Shift + Z` | 恢复本页全部临时屏蔽 |
| `Esc` | 取消遮罩/区域框选武装态；若存在 loading pending 遮罩则立即全部放行 |

---

## 六、开发与验证门禁

```bash
node --check universal-smart-invert.user.js
node test.js                                  # 单元测试与单一真源/零 emoji 守卫
node test-browser.js                          # CDP 无头浏览器端到端套件
node test-extension.js                        # 真扩展侧载 E2E 套件
npx web-ext lint --source-dir=extension       # Mozilla addons-linter（须 0 errors）
node scripts/build-variants.js && node scripts/pack.js
```

---

## 七、常见问题（FAQ）

**Q：扩展版本号怎么核对？**
A：扩展 `manifest.json` 的 `version` 与用户脚本头部的 `@version` 一致（当前 **0.7.1**），每次发布由构建脚本与单测强制同步校验。

**Q：悬停图片会变回原图吗？**
A：默认**关闭**悬停显示原图（`hoverRestore: false`），避免鼠标划过时频繁闪烁；如需临时查看原图，可在弹窗或「基础设置」中开启。

**Q：我和 Dark Reader / DocsAfterDark 一起装会打架吗？**
A：不会。脚本启动时只读探测外部暗色插件特征，命中时自动让出页级背景替换，仅专注图片与视频反色。

**Q：为什么某部版权电影/直播不能提前预测白底 PPT？**
A：这是浏览器底层的 DRM / CORS / 直播流硬限制，任何合规扩展都无法突破，详细原因与诊断方法见 [LIMITATIONS.md](LIMITATIONS.md)。

**Q：设置项这么多会不会难找？**
A：不会。独立设置页默认只显示 18 项最常用「基础设置」，并配有顶部实时搜索与分组快速跳转；全部高级参数（包括区域反色内核、动作矩阵、阈值微调、实验预检）一键切换到「全部（含高级）」即可访问。

**Q：会上传我的浏览数据吗？**
A：不会。运行时零自动网络遥测，全部规则与统计仅存本地存储；唯一联网能力是用户手动点击导入规则包链接或跨域静态图片采样失败时的单图字节回退。

---

## 开源许可

本项目采用 [AGPL-3.0-or-later](LICENSE) 许可证开源。
