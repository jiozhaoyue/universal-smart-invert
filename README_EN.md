# Universal Smart Invert

[![CI](https://github.com/jiozhaoyue/universal-smart-invert/actions/workflows/ci.yml/badge.svg)](https://github.com/jiozhaoyue/universal-smart-invert/actions/workflows/ci.yml)
[![Release](https://github.com/jiozhaoyue/universal-smart-invert/actions/workflows/release.yml/badge.svg)](https://github.com/jiozhaoyue/universal-smart-invert/releases/latest)
[![Docs](https://img.shields.io/badge/Docs-GitHub%20Pages-0ea5e9)](https://jiozhaoyue.github.io/universal-smart-invert/)

**In plain English**: Dark Reader darkens web pages, but **blinding-white lecture videos, white thumbnails, diagrams, formulas, and standalone SVGs / PDFs / `file://` documents** still flash pure white. Universal Smart Invert fills every single gap Dark Reader can't touch—while leaving real photos, dark scenes, and NSFW sites untouched.

---

## Install (Stable Auto-Update URLs)

- **Userscript (ScriptCat / Tampermonkey — Recommended)**:
  - Full (Images + Videos + Non-Web): [**Install / Auto-Update**](https://github.com/jiozhaoyue/universal-smart-invert/releases/latest/download/universal-smart-invert.user.js)
  - Image-Only Variant: [`universal-smart-invert.image.user.js`](https://github.com/jiozhaoyue/universal-smart-invert/releases/latest/download/universal-smart-invert.image.user.js)
  - Video-Only Variant: [`universal-smart-invert.video.user.js`](https://github.com/jiozhaoyue/universal-smart-invert/releases/latest/download/universal-smart-invert.video.user.js)
- **MV3 Browser Extension (Chrome / Edge / Firefox)**: Download from [GitHub Releases](https://github.com/jiozhaoyue/universal-smart-invert/releases/latest).
- **Docs Site**: [https://jiozhaoyue.github.io/universal-smart-invert/](https://jiozhaoyue.github.io/universal-smart-invert/) ｜ [中文说明](README.md)

---

## Key Features

1. **Complete Dark Reader Companion**: Covers white videos, thumbnails/covers, CSS background images, Shadow DOM media, Bilibili WASM `<bwp-video>`, plus **non-web documents Dark Reader cannot touch** (`image/svg+xml`, `image/*`, `application/pdf`, `text/plain`, `file://*`).
2. **2-Layer Regional Partial Inversion (Regular & Irregular Shapes, Images + Live Videos)**: For high-contrast mixed scenes (e.g., half white slide + half dark IDE, or an irregular white diagram on a dark background), Layer 1 keeps the native media untouched while a single Layer 2 `backdrop-filter: invert() hue-rotate(180deg)` overlay masks only the bright region (`clip-path` exact rectangles for regular shapes, `mask-image` alpha PNG for irregular shapes).
3. **Zero-Flash Predictive Video Inversion**: `requestVideoFrameCallback` frame sampling + rising fade-in prediction + zero entry cooldown eliminates brief white flashes on dark-to-white transitions.
4. **2D Site Matrix Rules (`rules/site-matrix.txt`)**: `<allow|block>:<all|image|video|nonweb> <pattern>` with `#` comments purely for human readability (zero hardcoded categories in code). Includes NSFW defaults (`block:all`), photography, design/maps, live streams, non-web SVG/PDF, tech docs, Discourse/Reddit forums, and video platforms.
5. **Pure-Source Isomorphic Repo**: Zero compiled build artifacts in `main`. Every release compiles and publishes all 3 userscripts, all 3 MV3 extension ZIPs, and `SHA256SUMS.txt` automatically via GitHub Actions.

---

## Build & Verify

```bash
npm ci
npm run build
npm run test
npm run test:variants
node scripts/pack.js
npm run test:media
```

## License

[AGPL-3.0](LICENSE)
