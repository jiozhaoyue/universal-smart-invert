# Universal Smart Invert（全网通用智能视频与图片反色）

[![CI](https://github.com/jiozhaoyue/universal-smart-invert/actions/workflows/ci.yml/badge.svg)](https://github.com/jiozhaoyue/universal-smart-invert/actions/workflows/ci.yml)
[![Release](https://github.com/jiozhaoyue/universal-smart-invert/actions/workflows/release.yml/badge.svg)](https://github.com/jiozhaoyue/universal-smart-invert/releases/latest)
[![Docs](https://img.shields.io/badge/Docs-GitHub%20Pages-0ea5e9)](https://jiozhaoyue.github.io/universal-smart-invert/)

**一句话说人话**：装了 Dark Reader 之后，网页文字黑了，但**白底 PPT 视频、白底封面、白底流程图、论文公式、以及 Dark Reader 管不到的独立 SVG / PDF / 本地文件**还是亮瞎眼——这个脚本就是专门把它们全部补齐变暗的，同时保证正常彩色照片、暗色画面和 NSFW 站点不被误反。

---

## 一键安装（稳定自动更新）

- **油猴脚本（推荐，ScriptCat 脚本猫 / Tampermonkey 通用）**：
  - 全功能版（图片 + 视频 + 非网页）：[**点击安装 / 自动更新**](https://github.com/jiozhaoyue/universal-smart-invert/releases/latest/download/universal-smart-invert.user.js)
  - 仅图片版：[`universal-smart-invert.image.user.js`](https://github.com/jiozhaoyue/universal-smart-invert/releases/latest/download/universal-smart-invert.image.user.js)
  - 仅视频版：[`universal-smart-invert.video.user.js`](https://github.com/jiozhaoyue/universal-smart-invert/releases/latest/download/universal-smart-invert.video.user.js)
- **浏览器扩展（MV3 ZIP，Chrome / Edge / Firefox）**：前往 [GitHub Releases](https://github.com/jiozhaoyue/universal-smart-invert/releases/latest) 下载对应变体压缩包。
- **在线文档站**：[https://jiozhaoyue.github.io/universal-smart-invert/](https://jiozhaoyue.github.io/universal-smart-invert/) ｜ [English README](README_EN.md)

---

## 核心能力（人话版）

1. **与 Dark Reader 互补全覆盖**：默认假设浏览器已开启 Dark Reader；本工具专攻 Dark Reader 管不到的区域——白底视频、白底封面/缩略图、CSS 背景图、Shadow DOM 媒体、B 站 WASM `<bwp-video>`，以及**独立打开的 `.svg`、`image/*`、`.pdf`、纯文本与 `file://` 本地文件**。
2. **两层叠加局部反色（支持规则与不规则图形，图片 + 视频通用）**：遇到「一半白底 PPT / 文档、一半深色 IDE / 照片」或「暗底上的不规则白块」等强对比混合画面时，**不整图暴力反色**，而是保持底层原生媒体不动，仅在顶层叠加**单张** `backdrop-filter: invert() hue-rotate(180deg)` 遮罩层（规则矩形走 `clip-path` 矢量分解，不规则形状走 `mask-image` Alpha 位图遮罩）——理论最简两层合成，白区变暗、暗区原色丝毫不伤。
3. **动态视频零白闪实时反色**：支持 `requestVideoFrameCallback` 逐帧检测 + 平滑渐白多帧上升预测 + 进入反色零冷却，暗画面切到白底 PPT 时提前切入，告别「先亮瞎半秒再变暗」。
4. **二维站点黑白名单矩阵（零硬编码分类）**：规则统一写在 [`rules/site-matrix.txt`](rules/site-matrix.txt)，格式为 `<allow|block>:<all|image|video|nonweb> <pattern>`。文件内仅用 `#` 注释行做人工说明，解析器完全忽略注释、代码中零硬编码分类。内置常见 NSFW 站点（默认不反色）、摄影图库、设计工具/地图、直播/影院、独立 SVG/PDF、技术文档、Discourse/Reddit 论坛与视频平台。
5. **纯源码 TypeScript 同构架构**：仓库主分支零编译产物，全部油猴三变体与 Chromium/Firefox 零警告 MV3 扩展三变体由单一 TypeScript `src/` + `rules/` 通过 `esbuild` 编译并裁剪生成（含 `document_start` 抢先深色与首访防白闪遮罩通道），GitHub Actions 每次推送均执行 `tsc` 双层类型检查、单测、三变体隔离测试、`web-ext lint` 零告警校验、Chromium 真扩展 E2E 并上传可直接解压加载的 `.zip` 与 Firefox `.xpi` 产物及 `SHA256SUMS.txt`。

---

## 本地开发与验证

```bash
npm ci
npm run typecheck        # TypeScript 全仓 + 严格子集类型检查
npm run build            # 生成 3 变体油猴 + Chromium/Firefox 双目标 MV3 扩展
npm run test             # 全量单元测试与漂移门禁
npm run test:variants    # full / image / video 三变体运行期隔离验证
node scripts/pack.js     # 打包 MV3 ZIP 并校验 CRC
npm run test:media       # 无头 Chromium 实测免登录公开媒体站并截图
```

---

## 常见问题（FAQ）

- **当前版本是多少？** 脚本与扩展版本号均与 `@version` 一致（当前 **0.7.2-rc.9**）。
- **设置项有多少？** 内嵌控制面板与扩展选项页共享同一份双语 Schema，包含全部 97 项设置（支持中英文实时切换，默认面板仅展示高频核心项）。
- **如何自定义某网站或某张图？** 悬停图片/视频按 `Alt + 点击` 可立即切换单元素反色并记住规则；或在 [`rules/site-matrix.txt`](rules/site-matrix.txt) 中按 `allow|block:all|image|video|nonweb` 增删行。

## 开源协议

[AGPL-3.0](LICENSE)
