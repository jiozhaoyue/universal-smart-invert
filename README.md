# Universal Smart Invert（全网通用智能视频与图片反色）

[![CI](https://github.com/jiozhaoyue/universal-smart-invert/actions/workflows/ci.yml/badge.svg)](https://github.com/jiozhaoyue/universal-smart-invert/actions/workflows/ci.yml)
[![Release](https://github.com/jiozhaoyue/universal-smart-invert/actions/workflows/release.yml/badge.svg)](https://github.com/jiozhaoyue/universal-smart-invert/releases/latest)
[![Docs](https://img.shields.io/badge/Docs-GitHub%20Pages-0ea5e9)](https://jiozhaoyue.github.io/universal-smart-invert/)
[![License](https://img.shields.io/badge/License-AGPL--3.0--or--later-blue.svg)](LICENSE)

[简体中文](README.md) ｜ [English](README_EN.md) ｜ [在线文档站（中/英）](https://jiozhaoyue.github.io/universal-smart-invert/)

**一句话说明**：装了 Dark Reader 之后，网页文字暗了，但**白底 PPT 视频、白底封面、白底流程图、论文公式、动图以及 Dark Reader 管不到的独立 SVG / PDF / `file://` 本地文件**仍然刺眼——本项目将它们全部智能补齐变暗，同时严格保护真实照片、暗色画面与 NSFW 站点不被误反。

## 一键安装（稳定自动更新）

| 形态 | 变体 | 下载 / 安装入口 |
|---|---|---|
| 油猴脚本（ScriptCat / Tampermonkey） | 全功能（图 + 视频 + 非网页） | [点击安装 / 自动更新](https://github.com/jiozhaoyue/universal-smart-invert/releases/latest/download/universal-smart-invert.user.js) |
| 油猴脚本 | 仅图片版 | [`universal-smart-invert.image.user.js`](https://github.com/jiozhaoyue/universal-smart-invert/releases/latest/download/universal-smart-invert.image.user.js) |
| 油猴脚本 | 仅视频版 | [`universal-smart-invert.video.user.js`](https://github.com/jiozhaoyue/universal-smart-invert/releases/latest/download/universal-smart-invert.video.user.js) |
| Chromium / Edge MV3 扩展 | full / image / video ZIP | [GitHub Releases](https://github.com/jiozhaoyue/universal-smart-invert/releases/latest) |
| Firefox MV3 扩展 | full / image / video XPI | [GitHub Releases](https://github.com/jiozhaoyue/universal-smart-invert/releases/latest) |

## 核心能力

1. **与 Dark Reader 互补全覆盖**：覆盖白底视频、缩略图/封面、CSS `background-image`、Open Shadow DOM 媒体、2D `<canvas>`、B 站 WASM `<bwp-video>`，以及独立打开的 `.svg`、`image/*`、`.pdf`、纯文本与 `file://` 本地文件。
2. **两层叠加局部反色（规则与不规则形状，图片 + 视频通用）**：面对「左白底 PPT + 右实拍照片」或「暗底不规则白块」等强对比混合画面时，底层原生媒体保持不动，仅在顶层叠加单张 `backdrop-filter: invert() hue-rotate(180deg)` 遮罩层（规则矩形走 `clip-path` 矢量分解，不规则形状走 `mask-image` Alpha 位图遮罩）。
3. **多格式二进制魔数嗅探与动图光谱分类**：支持真实 JPEG、PNG（含多 `IDAT` 分层 PNG 与 8-bit 索引 `tRNS` PNG）、APNG（含 `.png` 伪装扩展名 `acTL/fcTL`）、静态/动态 GIF、静态/动态 WebP（`VP8X`/`ANIM`/`ANMF`）、AVIF、JXL 与多种 SVG 嵌入形态。静态 WebP/AVIF 落回静态像素与局部遮罩管线；混合动图默认保真不乱闪。
4. **动态视频零白闪预测与跨域污染隔离**：`requestVideoFrameCallback` 逐帧采样 + 渐白上升预测；当同页存在无 CORS 跨域 `<video>` 触发 `SecurityError` 时自动重建未污染离屏画布，确保同页其他正常/CORS 视频不受连带污染。
5. **纯源码同构与 `document_start` 防白闪通道**：Chromium / Firefox MV3 扩展内置 `document_start` 抢先深色与首访防白闪遮罩通道，油猴脚本与双平台扩展均由单一 TypeScript `src/` 经 `esbuild` 编译裁剪生成。
6. **二维站点黑白名单矩阵与双语 i18n**：规则集中于 [`rules/site-matrix.txt`](rules/site-matrix.txt)（`<allow|block>:<all|image|video|nonweb> <pattern>`）；内嵌面板、扩展 Popup、Options 页与文档站全部支持中/英文实时切换（101 项双语配置 Schema 100% 对齐）。

## 实物驱动 TDD 测试体系与云 CI

本仓已完成**实物驱动 TDD 改造**，所有核心断言均以**入仓的真实无版权二进制媒体（CC0-1.0 / Public Domain，与 AGPL-3.0 完全兼容）**及**真实无头 Chromium 渲染结果**为准：

- **39 个跟踪入仓的真实与容器级素材**（总计约 2.0 MiB，见 [`tests/fixtures/manifest.json`](tests/fixtures/manifest.json) 与 [`tests/fixtures/LICENSES.md`](tests/fixtures/LICENSES.md)）：涵盖 Wikimedia Commons CC0 实拍照片、NASA 公共领域深空图、真实白底科学图表、真实 APNG/GIF 动图、多 `IDAT` 分层 PNG、8-bit 索引 PNG8+tRNS、静态/动态 WebP、AVIF、多种 SVG，以及 MP4（H.264）/ WebM（VP9）高对比、渐白转场、分屏、9:16 竖屏不规则与真实实拍短视频。
- **多文件模块化测试页 + 三源跨域模拟架构**（[`tests/lib/fixture-server.js`](tests/lib/fixture-server.js) 与 [`tests/fixtures/pages/`](tests/fixtures/pages/)）：
  - **Origin A（同源主站）**：托管 6 个专题测试页、`<picture>`/`srcset`/`blob:`、CSS 背景、Open Shadow DOM、2D `<canvas>`、SPA 动态挂载与同源 `<iframe>`。
  - **Origin B（跨域无 CORS 源）**：不返回 `Access-Control-Allow-Origin`，真实复现浏览器 `SecurityError` Tainted Canvas 降级路径。
  - **Origin C（跨域有 CORS 源）**：返回完整 CORS 与 `Range` 响应头，真实验证 `crossorigin="anonymous"` 图片、无固有尺寸 SVG（GitHub Camo）与跨域视频。
- **GitHub Actions 云 CI 自动门禁**（[`.github/workflows/ci.yml`](.github/workflows/ci.yml)）：每次 Push / PR 自动运行 `typecheck` → `build` → 单元测试 → 三变体隔离 → 39 份实物二进制与三源契约测试（`npm run test:fixtures`）→ `pack` → `web-ext lint` → Chromium 真浏览器 6 大实物 E2E 套件（`npm run test:tdd:e2e`）→ 真 MV3 扩展 E2E（`test-extension.js`）。

## 本地开发与验证

```bash
npm ci
npm run verify           # typecheck + build + 单测 + 三变体 + 实物二进制契约 + pack
npm run test:tdd         # 实物二进制契约 + 无头 Chromium 6 套件多源跨域 E2E
npm run test:extension   # Chromium 真 MV3 扩展 E2E
npm run fixtures:serve   # 启动本地三源测试沙盒，浏览器手动目测 6 个专题页
```

## 文档与扩展阅读

- [在线文档站（深色主题 · 中英双语）](https://jiozhaoyue.github.io/universal-smart-invert/)
- [架构与核心算法说明](docs/architecture.html)
- [TDD 实物测试矩阵与素材许可](tests/fixtures/LICENSES.md)
- [二维规则矩阵说明](rules/README.md) · [已知边界与限制](LIMITATIONS.md) · [发布说明](PUBLISHING.md)

## 常见问题（FAQ）

- **当前版本是多少？** 脚本与扩展版本号均与 `@version` 一致（当前 **0.7.2-rc.9**）。
- **设置项有多少？** 内嵌控制面板、扩展 Popup 与 Options 页共享同一份双语 Schema，包含全部 101 项设置，支持中/英文实时切换。
- **如何快速覆盖单张图片或某站点？** 悬停媒体按 `Alt + 点击` 即可切换并记住规则，或在 [`rules/site-matrix.txt`](rules/site-matrix.txt) 中维护 `allow|block:all|image|video|nonweb` 规则。

## 开源协议

[AGPL-3.0-or-later](LICENSE)
