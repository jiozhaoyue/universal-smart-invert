# 能力边界与浏览器硬限制（公开说明 / Limitations）

本文件**公开且如实**列出本项目（Universal Smart Invert `0.7.0`）受浏览器安全模型、媒体架构与合成器机制制约的**能力边界**——哪些能做到、哪些会降级、哪些**绝对做不到**以及原因。

我们拒绝隐瞒限制或做出无法兑现的承诺。

---

## 一、视频未来帧预检与精确反色：能力矩阵

| 场景 | 能否读取像素 | 能否提前预检未来帧（后台流式扫描） | 能否同帧零延迟反色（WebGL） | 实际行为与降级方案 |
| :--- | :---: | :---: | :---: | :--- |
| **同源 HTML5 `<video>`（如本地/同源 MP4）** | 能 | **能**（实验开关 `videoPrefetchScan`，默认关） | **能**（默认开启） | 绘制上屏前同步判定并切换；开启实验预检后可提前扫描前方窗口写入时间线 |
| **跨域但源站返回 CORS 头且 `<video>` 允许跨域** | 能 | **能**（受额外带宽/解码成本制约） | **能** | 同上；若响应缺失允许头则自动降级 |
| **受 DRM 保护的视频（EME：Widevine / FairPlay / PlayReady，如 Netflix、部分爱奇艺/B站版权内容）** | **绝对不能** | **绝对不能** | **绝对不能** | 浏览器底层禁止脚本访问解密后的字节或视频帧。只能依赖手动快捷键（`Alt+I`）、历史时间线记忆或 CSS 滤镜（不读像素） |
| **严格 CORS 限制且无 `crossOrigin` 权限的跨域视频** | **绝对不能** | **绝对不能** | **绝对不能** | `canvas` / `WebGL` 上传会被浏览器标记污染并抛出 `SecurityError`。脚本检测到后自动永久回退到 CSS `filter` 路径 + 快切冷却保护，避免黑屏挡板 |
| **直播流（Live / 无限时长 `duration === Infinity`）** | 视 CORS/DRM | **绝对不能** | 仅同源/CORS 且非 DRM | 直播流不存在“未来帧”概念，预检器直接返回 `reason: 'live'` 并退出；只能走实时检测 + 快切冷却 |
| **MSE `blob:` / `MediaStream` 视频流** | 视 CORS/DRM | **不支持** | 视 CORS/DRM | `blob:` 源无稳定可二次 `Range` 预取的 URL，预检器返回 `reason: 'mse-blob'` 并退出 |

---

## 二、绝对做不到的场景（浏览器底层硬边界）

1. **绕过 DRM 读取/预解码加密视频帧**
   - 受 EME 保护的版权视频在浏览器硬件/安全模块内解密，任何扩展或油猴脚本在合规前提下都**无法读取像素、无法提前抓取未来字节、无法做自动白底检测**。
   - **唯一可用方式**：手动开关（`Alt+I`）或对整段视频施加 CSS 滤镜。

2. **无 CORS 授权的跨域视频帧预检与像素采样**
   - 浏览器同源策略禁止对未授权跨域视频执行 `getImageData`、`texImage2D` 或跨源 `fetch` 解码。
   - 扩展后台脚本虽能代取静态图片字节（`host_permissions`），但**不**强行二次下载受保护的大型视频流。

3. **预知直播流的未来画面**
   - 直播画面尚未产生，不存在任何提前检测未来白底帧的可能性。

4. **在受限浏览器内部页面运行**
   - `chrome://`、`edge://`、`about:`、扩展商店（Chrome Web Store / Edge Add-ons / AMO）等页面由浏览器内核硬拦截，任何扩展与用户脚本都无法注入。

5. **油猴脚本形态的“绝对首帧零闪白”**
   - 用户脚本与扩展均已设为 `document-start`。扩展形态可稳定抢在首次绘制前挂上深色背景与前景压黑遮罩；油猴脚本受各脚本管理器（Tampermonkey / Violentmonkey / ScriptCat）自身调度时机影响，极端冷启动场景可能略晚于浏览器首次绘制。

6. **部分合成器隔离下的区域反色（`backdrop-filter`）**
   - 当目标元素祖先存在 `filter`、`opacity < 1`、`mix-blend-mode`、或元素处于全屏/画中画（Top Layer）时，覆盖层无法正确采样下层画面。渲染层会显式退回整图反色并提示降级原因，绝不静默失效。

7. **动态视频/GIF 区域掩码的零滞后跟随**
   - 开启区域反色（默认关闭）时，掩码按心跳间隔与场景跃变重算；画面渐变过程中“哪一块该反”可能短暂滞后，介意者可开启「仅静态图」。

---

## 三、已知权衡与实验性功能的代价

- **后台流式预检（`videoPrefetchScan`，默认关闭）**：
  - 仅在用户显式开启且满足上表“能”的条件时工作。
  - 会创建一个离屏静音 `<video>` 向前预取并抽样关键帧，产生**额外带宽与解码 CPU/GPU 开销**，因此**绝不默认开启**，且遇 `drm` / `cors` / `live` / `mse-blob` 立即自动退出并记录诊断原因（`window.__svi.engines.prefetch.diagnostics()`）。
- **外部暗色主题共存**：
  - 本项目在检测到 Dark Reader、Better Darker Docs 等外部暗色标记时，会**只读让出页级背景替换（`bgReplace`）**，仅专注图片/视频反色，避免双重反色冲突；但若外部插件使用本项目尚未收录的私有标记，可能会出现叠加反色，可在弹窗中关闭本站背景替换或将站点加入例外。
- **内置站点规则库**：
  - `rules/svi-rule-library.json` 仅保留少量无法靠视觉区分的硬例外（如弹幕层、特殊画布编辑器 `docs.google.com`），不再试图穷举全网网站；未知站点主要依赖视觉/几何/语义先验与你的手动点击学习。

---

## 四、如何核验当前视频为何未启用预检或同帧判定

在页面控制台查看：

```js
window.__svi.engines.prefetch?.diagnostics()
// 返回: { enabled, status: 'idle'|'scanning'|'degraded', reason, scannedSegs }
// 常见 reason: disabled | live | drm | cors | mse-blob | no-src | decode-error | seek-error
```

以及：

```js
window.__svi.engines.videoFx?.unavailableReason
// 若为 'video-tainted'，说明该视频受 CORS/DRM 限制，已自动回退 CSS 路径。
```

---

## English Summary

This project explicitly documents hard browser security and media boundaries rather than hiding them:

- **Impossible by browser design**: Reading pixels, prefetching future bytes, or pre-detecting white slides on **DRM-protected videos (EME / Widevine / FairPlay / PlayReady such as Netflix and licensed streaming content)**, **strict CORS cross-origin videos without `crossOrigin` headers**, and **live streams (`duration === Infinity`)**.
- **Automatic fallback**: For restricted videos, the extension safely falls back to CSS `filter` inversion, rapid-switch cooldown, and seek dimming protection — without breaking playback or triggering black-screen taint locks.
- **Experimental prefetch scanner (`videoPrefetchScan`, OFF by default)**: Works only on same-origin or CORS-enabled, non-DRM, finite-duration progressive videos because it adds extra bandwidth and decoding overhead.
- **Userscript vs. Extension timing**: Both run at `document-start`, but the MV3 browser extension provides more reliable pre-first-paint flash guard timing than userscript managers.
- **Restricted internal pages**: Browser internal pages (`chrome://`, `edge://`, `about:`) and extension stores block all content scripts.
