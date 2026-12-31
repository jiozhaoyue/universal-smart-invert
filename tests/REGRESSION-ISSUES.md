# 真实世界回归问题台账（脱敏）

本文件记录手动反馈并已复现的真实站点/媒体回归问题，用于防止同类问题重复回退，并驱动离线 TDD 夹具覆盖。

## 脱敏口径

- **仅在 URL、域名、账号路径或真实媒体本身包含敏感信息时脱敏**（如私有链接、鉴权参数、个人隐私内容、敏感媒体画面）；通用公开技术文档 URL（如 `code.visualstudio.com`、GitHub、MDN）与公开可复现 DOM/CSS 模式直接原样保留，不做过度脱敏。

## 已入仓回归清单

| ID | 来源 / 场景（脱敏） | 症状 | 根因 | 修复提交 | 回归覆盖 |
|---|---|---|---|---|---|
| REG-001 | `https://code.visualstudio.com/api/working-with-extensions/publishing-extension#verify-a-publisher`（公开技术文档） | `#verify-a-publisher` 等章节的全部白底截图未反色 | `.expandable-image-wrapper::after` 是 `width: 28px; height: 28px; bottom: 8px; right: 8px; background: rgba(0,0,0,.6); opacity: 0` 的仅悬停放大镜角标；`maskedDarkContext` 未检查 `display`/`visibility`/`opacity` 且用宿主 `hostRect` 代替伪元素真实几何矩形，导致所有已判亮图（`cache: true`）被 `masked-dark` 误否决 | `4015e71` | `test.js`（4 条断言）+ `tests/fixtures/pages/overlays-and-veils.html`（Suite 7） |
| REG-002 | 视频站点卡片底栏渐变护底条（公开常见布局模式） | 白底视频封面底部带 `linear-gradient(180deg, rgba(0,0,0,0) 0%, rgba(0,0,0,0.8) 100%)` 时未反色 | 旧版 `maskStrongestGradientStop` 只取最暗色标，把顶部完全透明的局部护底条误判为整图 `masked-dark` | `1ec8e79` | `test.js`（渐变护底条回归）+ `tests/fixtures/pages/overlays-and-veils.html`（Suite 7） |
| REG-003 | 带兄弟透明/渐变遮罩层的视频卡片 | `Alt+点击` 无法切换被遮罩层盖住的 `<img>` | 仅检查 `e.target` 未穿透覆盖层 | `1ec8e79` | `test.js`（`elementsFromPoint` 穿透断言） |
| REG-004 | GitHub README 深色架构图/徽章 | 深色图被盲目规则误反 | 站点规则 `forceInvert` 越权覆盖像素判定 | `1ec8e79` | `test.js`（零盲目 `forceInvert`） |
| REG-005 | 小尺寸 / 圆形徽章（如 64×64 成就徽章） | 局部反色切出 16×16 狗牙锯齿 | 误用 `naturalWidth` 放行小图且未排除圆形徽章进入粗网格局部反色 | `36ee6a5` | `test.js`（尺寸与圆形徽章门控） |
| REG-006 | `bgReplace` / `flashGuard` 与 Dark Reader 共存 | 抢先涂黑 `body` 骗过 Dark Reader 原生深色检测，导致页面假深色或双重反色 | 文档底色写入过早干扰第三方暗色插件的 `detectDarkTheme` | `603856f` / `1acad8a` | `test.js`（Dark Reader 共存门控） |
| REG-007 | 跨域无 CORS 媒体（tainted canvas） | 视频/图片采样抛 `SecurityError` 污染同页后续干净画布 | `decodeToCanvas` / `LuminanceDetector` 未隔离重建污染画布或缺少回退 | `b0e275f` / `ce28f05` | `tests/fixtures/pages/cross-origin.html`（Suite 6） |
| REG-008 | 动画 WebP / APNG / AVIF / JXL 多帧及单帧静态图 | 静态 `.webp/.avif/.jxl` 被动图分支提前短路，或多帧图缺 MIME 嗅探 | 未做帧数 `<= 1` 回落与魔数 MIME 嗅探 | `6decf98` | `tests/fixtures/pages/images-formats.html`（Suite 1） |
| REG-009 | 细亮外框混合图（`carve-light` 区域分割） | 外层薄亮框在形态学开闭运算中被误吞 | 区域分割边界条件过度侵蚀外框 | `7e2103f` | `tests/fixtures/pages/images-contrast-irregular.html`（Suite 2） |
| REG-010 | 懒加载首屏外图片在 CI/长页面未触发扫描 | `IntersectionObserver` 未到达视口导致下面图片未判定 | 测试未滚动触发且需验证 `loading="lazy"` 唤醒链 | `d09d5d8` | `tests/tdd-e2e-real.js`（全页滚动 settle） |
| REG-011 | `https://linux.do/raw/3454118`（Discourse 纯文本 `text/plain` 端点） | 纯文字页面被强制施加整页反色（与原生深色模式/Dark Reader/背景替换叠加导致双重反色或文字发黑） | `rules/site-matrix.txt` 误将 `text/plain`、`application/xml`、`text/xml` 纳入 `allow:nonweb`，`matchMatrixForPage` 把全部非 HTML 判为 `isNonWeb`，且 `setupNonWebMediaInvert` 未检查站点启停与外部暗色主题便对 `documentElement` 强制写入 `filter: invert(0.92)` | 本提交 | `test.js`（REG-011 矩阵与 `setupNonWebMediaInvert` 运行期正反例断言） |

## 新增规范

每次收到新的手动反馈 issue 后，按以下三步闭环入仓：

1. 在上表追加 `REG-xxx`（按脱敏口径保留公开技术 URL/模式，敏感信息脱敏为占位符）。
2. 在 `tests/fixtures/pages/` 对应页面复现该真实 DOM/CSS/媒体结构（严禁只测裸 `<img>` 或只 mock `getComputedStyle`）。
3. 在 `test.js` 与 `tests/tdd-e2e-real.js` 补齐正反例断言并跑通全量校验。
