# Universal Smart Invert

<p align="center">
  <img src="https://img.shields.io/badge/version-0.7.1-blue.svg?style=flat-square" alt="Version">
  <img src="https://img.shields.io/badge/license-AGPL--3.0-green.svg?style=flat-square" alt="License">
  <img src="https://img.shields.io/badge/Tampermonkey-Supported-orange.svg?style=flat-square" alt="Tampermonkey">
  <img src="https://img.shields.io/badge/Extension-MV3%20Chrome%20%7C%20Edge%20%7C%20Firefox-teal.svg?style=flat-square" alt="Extension">
  <img src="https://img.shields.io/badge/PRs-Welcome-brightgreen.svg?style=flat-square" alt="PRs Welcome">
</p>

An independent, **media-first smart inversion tool** for HTML5 videos, bright diagrams, SVGs, and background images — available as both a **Userscript** and an **MV3 browser extension (Chrome / Edge / Firefox)**.

- **Relationship with Dark Reader / DocsAfterDark / Better Darker Docs**: Standalone and **not** a required companion plugin. When an external dark-theme extension is detected, Universal Smart Invert yields page-level background replacement automatically and focuses strictly on media. When none is present, it keeps a lightweight proactive flash-guard fallback.
- **Publicly documented hard limits**: DRM-protected videos, strict CORS videos, and live streams **cannot** be pre-scanned by any compliant browser script or extension. See **[LIMITATIONS.md](LIMITATIONS.md)**.

[中文文档](README.md) · [Browser Limitations (LIMITATIONS.md)](LIMITATIONS.md) · [Publishing Guide](PUBLISHING.md)

---

## Isomorphic Architecture & Build Variants (`src/` → `esbuild`)

From **one canonical `src/` tree (25 modular source files + `src/userscript.meta.txt`)**, **`esbuild`** (`npm run build` / `scripts/build.mjs`) compiles both the **Userscript** and the **MV3 Browser Extension / CRX** across 3 variants:

| Variant | Artifacts | Use Case |
| :--- | :--- | :--- |
| **Full (default `full`)** | `universal-smart-invert.user.js` · `extension/` | Video + Image smart inversion + flash-guard fallback |
| **Image-only (`image`)** | `dist/variants/universal-smart-invert.image.user.js` · `dist/variants/image/` | Diagrams/SVGs/background images with zero video polling/rVFC overhead |
| **Video-only (`video`)** | `dist/variants/universal-smart-invert.video.user.js` · `dist/variants/video/` | Smart video invert, same-frame sync, cooldown, timeline with zero full-page image scanning |

> Always edit `src/` and run `npm run build` (enforced byte-for-byte by `test.js`). Verify runtime engine isolation with `npm run test:variants`.

---

## What's New in 0.7.0

1. **True Zero-White Pending Mask & Hand-off Fix**
   - Pending media elements now apply both `background: var(--svi-bg)` and `filter: brightness(0)` so already-decoded white images never flash bright before a decision settles.
   - `BackgroundReplaceEngine.startScan()` checks media dominance before removing `#svi-flashguard`, then executes the first scan chunk + `applyCss()` synchronously in the same task.
2. **Same-Frame Video Sync, Cooldown, Seek Mask & Experimental Prefetch**
   - **Same-frame WebGL sync** (on by default): evaluates luminance *before* drawing the WebGL frame so inversion happens on the exact same rendered frame (falls back cleanly for CORS/DRM video).
   - **Rapid-switch cooldown** (`videoSwitchCooldownMs`, default `180ms`): prevents gray/white strobe during rapid cuts.
   - **Seek dimming guard** (`videoSeekMask`, default on): dims briefly while seeking and clears immediately after `seeked` + re-evaluation (600ms hard cap).
   - **Experimental background prefetch** (`videoPrefetchScan`, OFF by default): works only on same-origin/CORS, non-DRM, finite-duration videos; degrades cleanly with recorded reasons otherwise.
3. **Generic Visual Priors (No Endless Site-Rule Trees)**
   - Primary decisions rely on pixel luminance/saturation, geometry/aspect ratio, circular avatar shape, and standard HTML semantics (`article`, `main`, `pre`, `figure`, `svg`, `<video>`), plus one-click user learning.
   - Built-in rules (`rules/svi-rule-library.json`) serve only as a thin exception patch layer (e.g., danmaku overlays, `docs.google.com` editor canvas).
4. **Tiered Settings UI (Basic / All + Search)**
   - The extension options page (`options.html`) defaults to **18 Basic settings**, with a one-click toggle to **All (97 settings across 11 groups)**, live search, quick group jump buttons, and an overview status strip.
   - Popup, options page, and in-page panel share one single source of truth for design tokens, `SviControls`, and `svi:prefs` storage.
   - **i18n (`zh-CN` / `en`)**: True ES Module `src/i18n/` bundled by `esbuild` into `extension/i18n.js`, plus MV3 `_locales/{zh_CN,en}/messages.json` and a live language switcher in `options.html`.

---

## Hard Browser Limitations

See **[LIMITATIONS.md](LIMITATIONS.md)** for full details and diagnostic commands.

- **Impossible by browser design**: Reading or pre-fetching future frames from **DRM videos (EME: Widevine/FairPlay/PlayReady)**, **strict CORS videos without `crossOrigin`**, and **live streams (`duration === Infinity`)**.
- **Internal browser pages**: `chrome://`, `edge://`, `about:`, and extension stores block content scripts.
- **No automatic network telemetry**: All preferences, learned rules, and stats stay local.

---

## Installation

- **Userscript**: Install [universal-smart-invert.user.js](universal-smart-invert.user.js) (or a variant under `dist/variants/`) via Tampermonkey, Violentmonkey, or ScriptCat.
- **Extension (Chrome / Edge / Firefox)**:
  1. Run `node scripts/build-extension.js` (or `node scripts/build-variants.js`).
  2. Open `chrome://extensions` (`edge://extensions`), enable Developer Mode.
  3. Load unpacked from `extension/`.

---

## Verification Commands

```bash
node --check universal-smart-invert.user.js
node test.js
node test-browser.js
node test-extension.js
npx web-ext lint --source-dir=extension
node scripts/build-variants.js && node scripts/pack.js
```

---

## License

Licensed under [AGPL-3.0-or-later](LICENSE).
