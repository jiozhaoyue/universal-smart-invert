# Universal Smart Invert

[![CI](https://github.com/jiozhaoyue/universal-smart-invert/actions/workflows/ci.yml/badge.svg)](https://github.com/jiozhaoyue/universal-smart-invert/actions/workflows/ci.yml)
[![Release](https://github.com/jiozhaoyue/universal-smart-invert/actions/workflows/release.yml/badge.svg)](https://github.com/jiozhaoyue/universal-smart-invert/releases/latest)
[![Docs](https://img.shields.io/badge/Docs-GitHub%20Pages-0ea5e9)](https://jiozhaoyue.github.io/universal-smart-invert/)
[![License](https://img.shields.io/badge/License-AGPL--3.0--or--later-blue.svg)](LICENSE)

[English](README_EN.md) ｜ [简体中文](README.md) ｜ [Docs Site (ZH / EN)](https://jiozhaoyue.github.io/universal-smart-invert/?lang=en)

**In plain English**: Dark Reader darkens web pages, but **blinding-white lecture videos, white thumbnails, diagrams, formulas, animated images, and standalone SVGs / PDFs / `file://` documents** still flash pure white. Universal Smart Invert fills every gap Dark Reader cannot touch while keeping real photos, dark scenes, and NSFW sites untouched.

## Install (Stable Auto-Update URLs)

| Target | Variant | Link |
|---|---|---|
| Userscript (ScriptCat / Tampermonkey) | Full (Image + Video + Non-Web) | [Install / Auto-Update](https://github.com/jiozhaoyue/universal-smart-invert/releases/latest/download/universal-smart-invert.user.js) |
| Userscript | Image-Only | [`universal-smart-invert.image.user.js`](https://github.com/jiozhaoyue/universal-smart-invert/releases/latest/download/universal-smart-invert.image.user.js) |
| Userscript | Video-Only | [`universal-smart-invert.video.user.js`](https://github.com/jiozhaoyue/universal-smart-invert/releases/latest/download/universal-smart-invert.video.user.js) |
| Chromium / Edge MV3 Extension | full / image / video ZIP | [GitHub Releases](https://github.com/jiozhaoyue/universal-smart-invert/releases/latest) |
| Firefox MV3 Extension | full / image / video XPI | [GitHub Releases](https://github.com/jiozhaoyue/universal-smart-invert/releases/latest) |

## Key Features

1. **Complete Dark Reader Companion**: Covers white videos, thumbnails/covers, CSS `background-image`, Open Shadow DOM media, 2D `<canvas>`, Bilibili WASM `<bwp-video>`, plus standalone `.svg`, `image/*`, `.pdf`, plain text, and `file://` documents.
2. **2-Layer Regional Partial Inversion (Regular & Irregular Shapes, Images + Videos)**: For high-contrast mixed scenes (half white slide + half real photo, or an irregular white region on dark space), Layer 1 keeps the native media untouched while a single Layer 2 `backdrop-filter: invert() hue-rotate(180deg)` overlay masks only the bright region (`clip-path` rectangles or `mask-image` alpha bitmaps).
3. **Binary Multi-Format Sniffing & Animated Spectrum Classification**: Handles real JPEG, PNG (including multi-`IDAT` layered PNG and 8-bit indexed `tRNS` PNG), APNG (including `.png`-disguised `acTL/fcTL`), static/animated GIF, static/animated WebP (`VP8X`/`ANIM`/`ANMF`), AVIF, JXL, and all SVG embed modes. Static WebP/AVIF fall cleanly into the static pixel & regional mask pipeline; mixed animations default to keep without flicker.
4. **Zero-Flash Predictive Video Inversion & Tainted-Canvas Isolation**: `requestVideoFrameCallback` frame sampling + rising fade-in prediction. If a no-CORS cross-origin `<video>` taints the sampling canvas with `SecurityError`, the detector immediately recreates an untainted offscreen canvas so clean/CORS videos on the same page remain unaffected.
5. **2D Site Matrix Rules & Full Bilingual i18n**: Rules live in [`rules/site-matrix.txt`](rules/site-matrix.txt) (`<allow|block>:<all|image|video|nonweb> <pattern>`). The in-page panel, MV3 popup, options page, and docs site all support live Chinese/English switching across all 101 settings.

## Real-Media TDD Architecture & Cloud CI

This repository uses a **real-fixture TDD suite** grounded in tracked, unrestricted **CC0-1.0 / Public Domain** binary media (100% compatible with AGPL-3.0-or-later) and real headless Chromium rendering:

- **39 Tracked Real & Container-Authentic Fixtures** (~2.0 MiB total; see [`tests/fixtures/manifest.json`](tests/fixtures/manifest.json) and [`tests/fixtures/LICENSES.md`](tests/fixtures/LICENSES.md)): Wikimedia Commons CC0 real photos, NASA Public Domain deep-space imagery, real white-background scientific diagrams, real APNG/GIF animations, multi-`IDAT` layered PNG, PNG8+tRNS, static & animated WebP, AVIF, SVG variants, and compact H.264 MP4 / VP9 WebM clips (white PPT, dark-to-white fade, 50/50 split, 9:16 irregular vertical, and live-action CC0 footage).
- **Multi-File Modular HTML Testbed + 3-Origin Cross-Origin Server** ([`tests/lib/fixture-server.js`](tests/lib/fixture-server.js), [`tests/fixtures/pages/`](tests/fixtures/pages/)):
  - **Origin A (Same-Origin)**: 6 modular pages covering all image formats, contrast/irregular shapes, video codecs, SVG embed modes, CSS backgrounds, Open Shadow DOM, 2D `<canvas>`, dynamic SPA injection, and same-origin `<iframe>`.
  - **Origin B (Cross-Origin NO-CORS)**: Omits `Access-Control-Allow-Origin` to trigger authentic browser `SecurityError` tainted-canvas degradation.
  - **Origin C (Cross-Origin WITH CORS)**: Serves full CORS + HTTP `Range` headers for `crossorigin="anonymous"` images, no-size camo SVGs, and cross-origin videos.
- **Automated GitHub Actions CI** ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)): Runs `typecheck`, `build`, unit/contract tests, 3-variant isolation, binary fixture & 3-origin verification (`npm run test:fixtures`), deterministic packaging, `web-ext lint`, real Chromium 6-suite TDD E2E (`npm run test:tdd:e2e`), and unpacked MV3 Extension E2E (`test-extension.js`).

## Local Development & Verification

```bash
npm ci
npm run verify           # typecheck + build + unit + variants + binary fixture contract + pack
npm run test:tdd         # binary fixture contract + real Chromium 6-suite multi-origin E2E
npm run test:extension   # unpacked Chromium MV3 extension E2E
npm run fixtures:serve   # start local 3-origin TDD sandbox for interactive inspection
```

## Documentation

- [Online Docs Site (Dark Theme · Bilingual ZH/EN)](https://jiozhaoyue.github.io/universal-smart-invert/?lang=en)
- [Fixture License & Attribution Registry](tests/fixtures/LICENSES.md)
- [2D Site Rules Matrix](rules/README.md) · [Limitations](LIMITATIONS.md) · [Publishing Guide](PUBLISHING.md)

## License

[AGPL-3.0-or-later](LICENSE)
