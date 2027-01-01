# Universal Smart Invert

[![CI](https://github.com/jiozhaoyue/universal-smart-invert/actions/workflows/ci.yml/badge.svg)](https://github.com/jiozhaoyue/universal-smart-invert/actions/workflows/ci.yml)
[![Release](https://github.com/jiozhaoyue/universal-smart-invert/releases/latest)](https://github.com/jiozhaoyue/universal-smart-invert/releases/latest)
[![Docs](https://img.shields.io/badge/Docs-GitHub%20Pages-0ea5e9)](https://jiozhaoyue.github.io/universal-smart-invert/)
[![License](https://img.shields.io/badge/License-AGPL--3.0--or--later-blue.svg)](LICENSE)

[简体中文](README.md) · [English](README_EN.md) · [在线文档站（中 / 英）](https://jiozhaoyue.github.io/universal-smart-invert/)

**像 Dark Reader 一样守护眼睛——专攻 Dark Reader 管不到的白底媒体。**  
智能检测并暗化全网白底 PPT 视频、白底封面、白底架构图、论文公式、动图及独立打开的 SVG / PDF / `file://` 本地文件，同时严格保护真实照片与深色界面截图不被误反。

---

## 安装

| 形态 | 变体 | 下载 / 安装 |
|---|---|---|
| 油猴脚本（ScriptCat / Tampermonkey） | 全功能（图 + 视频 + 非网页） | [一键安装 / 自动更新](https://github.com/jiozhaoyue/universal-smart-invert/releases/latest/download/universal-smart-invert.user.js) |
| 油猴脚本 | 仅图片版 | [`universal-smart-invert.image.user.js`](https://github.com/jiozhaoyue/universal-smart-invert/releases/latest/download/universal-smart-invert.image.user.js) |
| 油猴脚本 | 仅视频版 | [`universal-smart-invert.video.user.js`](https://github.com/jiozhaoyue/universal-smart-invert/releases/latest/download/universal-smart-invert.video.user.js) |
| Chromium / Edge MV3 扩展 | full / image / video ZIP | [GitHub Releases](https://github.com/jiozhaoyue/universal-smart-invert/releases/latest) |
| Firefox MV3 扩展 | full / image / video XPI | [GitHub Releases](https://github.com/jiozhaoyue/universal-smart-invert/releases/latest) |

## 核心设计原则（仿 Dark Reader 配置解耦）

- **本体零硬编码站点规则**：核心引擎默认**不内置任何域名级硬编码规则**（`BUILTIN_RULES = []`、`rulesEnabled = false`），所有反色判定均由真实像素亮度、梯度遮罩分析与二进制格式嗅探驱动——彻底杜绝「站内暗色截图被死规则误反」的顽疾。
- **可选外置官方规则包**：保护性选择器（播放器控制栏、弹幕层、头像、编辑器画布等）独立维护在 [`rules/official-site-rules.json`](rules/official-site-rules.json) 与 [`rules/svi-pack.import.json`](rules/svi-pack.import.json)，按需导入或订阅，且经自动化逻辑测试强制保证**零盲目 `forceInvert` 规则**。
- **行为逻辑测试门禁**：单测直接以行为断言校验 20+ 主流域名在默认态下的零硬编码与暗/亮图判定不变量，杜绝仅靠脆弱正则敷衍检查。

## 核心功能

1. **媒体收集画廊（`Alt + G`，猫抓 / AIX 风格）**  
   一键收集当前页所有 `<img>`、`<video>`、`<canvas>`、`<svg>`、`background-image` 及 Shadow DOM 媒体（无视页面遮罩/覆盖层），在同一深色面板中**点击缩略图即刻切换页面对应元素反色**，支持搜索、按状态筛选、隐藏小图、单元素定位高亮与批量反色/还原。
2. **四层覆盖层穿透（`Alt + 点击`）**  
   依次通过 `composedPath()` → `elementsFromPoint()`（递归穿透 Shadow DOM）→ 叠层容器几何命中 → CSS 背景图回退，直接穿透 B 站等视频卡片遮罩层精确切换底层封面。
3. **透明渐变护底条豁免与封面像素直判**  
   正确识别仅在底部压暗角标、主体透明的渐变遮罩（如 `linear-gradient(180deg, rgba(0,0,0,0) 0%, rgba(0,0,0,0.8) 100%)`），不再误判白底封面为暗遮罩；白底封面自动反色，深色/实拍封面保持原样。
4. **两层叠加局部反色（图片 + 视频通用）**  
   面对「左白底 PPT + 右实拍/暗色 IDE」等混合画面，底层原生媒体保持不动，仅在顶层叠加单张 `backdrop-filter: invert() hue-rotate(180deg)` 遮罩（规则矩形走 `clip-path`，不规则形状走 `mask-image`）。内置可选「保人像反背景」通道（覆盖现实照片与二次元立绘肤色及主体内部封闭浅色区），仅反色外部浅色背景而不损坏人像。
5. **多格式二进制魔数嗅探 & 动态视频零白闪**  
   直接解析真实字节头识别 JPEG / PNG（多 IDAT & 8-bit tRNS）/ APNG / GIF / WebP（静态与 ANIM）/ AVIF / JXL / SVG；`requestVideoFrameCallback` 逐帧采样 + 渐白上升预测 + 跨域污染画布隔离重建。
6. **纯源码同构 & 非网页媒体全覆盖**  
   单一 TypeScript `src/` 经 `esbuild` 编译产出油猴三变体与 Chromium / Firefox MV3 扩展，内置 `document_start` 防白闪通道，覆盖独立 `.svg`、`.pdf`、`image/*` 与 `file://` 本地媒体文件。

## 快捷键

| 快捷键 | 动作 |
|---|---|
| `Alt + G` | 打开 / 关闭「媒体收集画廊」（一页查看并点击反色全页媒体） |
| `Alt + 点击` | 穿透遮罩层，直接切换光标下方媒体元素的反色状态并记忆 |
| `Esc` | 关闭媒体收集画廊或控制面板 |

## 实物驱动 TDD 与云 CI

- **39 份入仓无版权真实二进制素材**（CC0-1.0 / Public Domain，见 [`tests/fixtures/manifest.json`](tests/fixtures/manifest.json) 与 [`tests/fixtures/LICENSES.md`](tests/fixtures/LICENSES.md)）+ **三源跨域模拟服务器**（同源 / 无 CORS / 有 CORS）。
- **GitHub Actions 全自动门禁**（[`.github/workflows/ci.yml`](.github/workflows/ci.yml)）：`typecheck` → `build` → 行为逻辑单测 → 三变体隔离 → 39 份实物契约 → `pack` → `web-ext lint` → 无头 Chromium E2E。

```bash
npm ci
npm run verify           # typecheck + build + 行为逻辑单测 + 三变体 + 实物契约 + pack
npm run test:tdd         # 实物二进制契约 + 无头 Chromium 6 套件多源跨域 E2E
npm run test:extension   # Chromium 真 MV3 扩展 E2E
```

## 文档

- [在线文档站（深色主题 · 中英双语）](https://jiozhaoyue.github.io/universal-smart-invert/)
- [架构与核心算法](docs/architecture.html) · [规则解耦与 FAQ](docs/rules.html) · [实物 TDD 矩阵](docs/tdd.html)
- [外置规则库说明](rules/README.md) · [已知边界与限制](LIMITATIONS.md) · [发布说明](PUBLISHING.md)

## 常见问题（FAQ）

- **设置项有多少？** 内嵌控制面板、扩展 Popup 与 Options 页共享同一份双语 Schema，包含全部 105 项设置，支持中/英文实时切换。
- **隐私与遥测说明**：像素分析 100% 本地完成，Service Worker 跨域取图强制 `credentials: 'omit'` 与媒体类型白名单；可选匿名诊断遥测全平台默认关闭，详情见 [PRIVACY.md](PRIVACY.md) / [PRIVACY_EN.md](PRIVACY_EN.md) 与 [infra/telemetry-worker/README.md](infra/telemetry-worker/README.md)。
- **当前版本是多少？** 脚本与扩展版本号均与 `@version` 一致（当前 **0.7.2-rc.9**）。
- **为什么默认不内置站点强制反色规则？** 仿 Dark Reader 配置解耦架构，核心引擎保持零硬编码，杜绝站内暗色截图被死规则误反；需要保护性站点适配时可在设置中导入 `rules/svi-pack.import.json`。
- **有遮罩层的封面怎么快速反色？** 按 `Alt + 点击` 直接四层穿透遮罩切换，或按 `Alt + G` 打开媒体收集画廊一页直点。

## 开源协议

[AGPL-3.0-or-later](LICENSE)
