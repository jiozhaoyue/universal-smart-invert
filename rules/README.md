# rules/ — 解耦外置规则包（仿 Dark Reader 配置分离架构）

核心引擎（`src/core/`）默认**零硬编码站点规则**（`BUILTIN_RULES = []`，`rulesEnabled = false`），所有反色判定由真实像素亮度与视觉算法驱动。

本目录保存**可选外置规则配置**与导出产物：

| 文件 | 来源 / 生成命令 | 用途 |
|---|---|---|
| `official-site-rules.json` | 外置官方兼容规则源（手动维护） | 仅包含保护性选择器（播放器控件、弹幕层、头像、编辑器画布），**严禁包含任何盲目 `forceInvert` 规则** |
| `svi-pack.import.json` | `node scripts/export-rules-pack.js` | **单文件可选导入包**：用户在设置 → 数据与备份 →「导入并合并 / 从链接导入」按需启用 |
| `svi-rule-library.json` | `node scripts/export-rule-library.js` | 官方兼容规则库完整快照（供外部工具或文档参考） |
| `site-matrix.txt` | 二维媒体维度矩阵 | 维护 `allow|block:all|image|video|nonweb` 维度级开关（含独立 SVG / PDF / `file://` 非网页支持） |

## 硬性不变量（行为逻辑单测强制把关）

1. 核心运行时 `BUILTIN_RULES` 默认必须为空数组，20+ 主流站点默认 `resolveSiteProfile(host)` 均不带任何硬编码 `forceInvert` / `protect`。
2. 外置官方包 `official-site-rules.json` 与 `svi-pack.import.json` 严禁包含任何盲目 `forceInvert` 或 `action: "invert"` 元素规则。
