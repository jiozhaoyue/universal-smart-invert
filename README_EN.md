# Universal Smart Invert

[![CI](https://github.com/jiozhaoyue/universal-smart-invert/actions/workflows/ci.yml/badge.svg)](https://github.com/jiozhaoyue/universal-smart-invert/actions/workflows/ci.yml)
[![Release](https://github.com/jiozhaoyue/universal-smart-invert/releases/latest)](https://github.com/jiozhaoyue/universal-smart-invert/releases/latest)
[![Docs](https://img.shields.io/badge/Docs-GitHub%20Pages-0ea5e9)](https://jiozhaoyue.github.io/universal-smart-invert/)
[![License](https://img.shields.io/badge/License-AGPL--3.0--or--later-blue.svg)](LICENSE)

[简体中文](README.md) · [English](README_EN.md) · [Documentation Site (EN / 中文)](https://jiozhaoyue.github.io/universal-smart-invert/)

**Dark Reader for the bright media Dark Reader cannot fix.**  
Intelligently darkens white-background lecture videos, thumbnails, architecture diagrams, academic formulas, animations, and standalone SVG / PDF / `file://` documents—while strictly preserving real photos and dark-mode UI screenshots.

---

## Install

| Target | Variant | Download / Install |
|---|---|---|
| Userscript (ScriptCat / Tampermonkey) | Full (Images + Video + Non-Web) | [One-Click Install / Auto-Update](https://github.com/jiozhaoyue/universal-smart-invert/releases/latest/download/universal-smart-invert.user.js) |
| Userscript | Image-Only | [`universal-smart-invert.image.user.js`](https://github.com/jiozhaoyue/universal-smart-invert/releases/latest/download/universal-smart-invert.image.user.js) |
| Userscript | Video-Only | [`universal-smart-invert.video.user.js`](https://github.com/jiozhaoyue/universal-smart-invert/releases/latest/download/universal-smart-invert.video.user.js) |
| Chromium / Edge MV3 Extension | full / image / video ZIP | [GitHub Releases](https://github.com/jiozhaoyue/universal-smart-invert/releases/latest) |
| Firefox MV3 Extension | full / image / video XPI | [GitHub Releases](https://github.com/jiozhaoyue/universal-smart-invert/releases/latest) |

## Core Philosophy (Dark Reader-Style Decoupled Architecture)

- **Zero Hardcoded Site Rules in Core**: The core engine ships with **zero domain-specific hardcoded rules** (`BUILTIN_RULES = []`, `rulesEnabled = false`). Every inversion verdict comes from real pixel luminance, gradient-veil analysis, and binary container sniffing—eliminating false inversions of dark screenshots on GitHub, Q&A, or docs sites.
- **Optional External Rule Packs**: Protective compatibility hints (player controls, danmaku overlays, avatars, editor canvases) live outside core in [`rules/official-site-rules.json`](rules/official-site-rules.json) and [`rules/svi-pack.import.json`](rules/svi-pack.import.json) as opt-in importable/subscribable packs—and are strictly guarded to contain **zero blind `forceInvert` rules**.
- **Behavioral Logic Guards (Not Regex)**: Automated tests verify runtime neutrality and dark/light decision invariants across 20+ real-world domains by executing the actual rule & pixel pipeline.

## Highlights

1. **Media Gallery (`Alt + G`, Cat-Catch / AIX Style)**  
   Collects all page `<img>`, `<video>`, `<canvas>`, `<svg>`, `background-image`, and Shadow DOM media in one dark modal—bypassing every overlay or mask. **Click any card to toggle inversion on the live page element**, with search, status filters, small-icon hiding, element locator, and batch invert/restore.
2. **4-Layer Overlay Piercing (`Alt + Click`)**  
   Resolves media through `composedPath()` → recursive `elementsFromPoint()` (including Shadow DOM) → bounding-box fallback inside stacked containers → CSS `background-image` fallback, cleanly piercing video card masks.
3. **Transparent-Top Gradient Veil Exemption**  
   Bottom-only dark stat bars (`linear-gradient(180deg, rgba(0,0,0,0) 0%, rgba(0,0,0,0.8) 100%)`) no longer falsely veto white-background covers; bright covers auto-invert while dark/photo covers stay untouched.
4. **2-Layer Regional Partial Inversion (Images & Video)**  
   For mixed frames (white slide beside a real photo or dark IDE), Layer 1 keeps native media untouched while Layer 2 masks only bright regions via `backdrop-filter: invert() hue-rotate(180deg)` (`clip-path` for rectangles, `mask-image` for irregular shapes). Includes an optional **Preserve Portraits on Light BG** mode covering realistic photos and anime/2D illustrations (skin tones and enclosed interior regions) so only outer light backgrounds invert.
5. **Binary Format Sniffing & Zero-Flash Video**  
   Sniffs true file headers for JPEG, PNG (multi-IDAT & 8-bit tRNS), APNG, GIF, static/animated WebP, AVIF, JXL, and SVG. Uses `requestVideoFrameCallback` rising-white prediction with automatic untainted offscreen canvas recovery on cross-origin `SecurityError`.
6. **Isomorphic TypeScript Build & Non-Web Media**  
   Single TypeScript `src/` tree compiled via `esbuild` into 3 Userscript variants and Chromium / Firefox MV3 extensions with `document_start` anti-flash protection and standalone `.svg` / `.pdf` / `image/*` / `file://` support.

## Shortcuts

| Shortcut | Action |
|---|---|
| `Alt + G` | Toggle **Media Gallery** (collect & click-to-invert all page media in one view) |
| `Alt + Click` | Pierce overlays and toggle inversion on the media element under the cursor |
| `Esc` | Close Media Gallery or control panel |

## Real-Media TDD & Cloud CI

```bash
npm ci
npm run verify           # typecheck + build + behavioral tests + variants + real fixtures + pack
npm run test:tdd         # 39 real CC0/PD binary fixtures + 6 headless Chromium multi-origin E2E suites
npm run test:extension   # Real Chromium MV3 extension E2E
```

## Documentation

- [Documentation Site (Dark Theme · Bilingual)](https://jiozhaoyue.github.io/universal-smart-invert/)
- [Architecture & Algorithms](docs/architecture.html) · [Decoupled Rules & FAQ](docs/rules.html) · [Real-Media TDD](docs/tdd.html)
- [External Rule Packs](rules/README.md) · [Known Limitations](LIMITATIONS.md) · [Publishing Guide](PUBLISHING.md)

## FAQ

- **What is the current version?** Userscript and extension versions track `@version` (**0.7.2-rc.9**).
- **Why are there zero hardcoded site rules in core?** Following Dark Reader’s decoupled config model, core stays pure pixel-first so dark screenshots never false-invert; optional protective packs live in `rules/svi-pack.import.json`.
- **How do I invert covers buried under overlays?** Use `Alt + Click` to pierce 4 layers of overlays, or press `Alt + G` to open the Media Gallery and click any item directly.

## License

[AGPL-3.0-or-later](LICENSE)
