# Privacy Policy (Universal Smart Invert)

Last updated: 2027-01-01

## 1. Core Principle
All visual analysis, backdrop detection, portrait protection, and dark-mode inversion performed by Universal Smart Invert run **100% locally inside your browser**. We do not collect, store, or transmit your browsing history, page content, image or video pixels, cookies, credentials, or any personally identifiable information (PII).

## 2. Permissions & Local Processing
- `storage`: Used solely to persist your preferences (such as inversion strength, portrait protection toggle, site allow/deny lists, and local rules).
- `<all_urls>`: Used solely to detect light-background media and apply local dark rendering on visited pages. When a cross-origin image requires pixel analysis for local Canvas/WebGL processing, the background Service Worker fetches it strictly with **`credentials: 'omit'`** (never sending cookies or authentication headers) and enforces a strict media `Content-Type` allowlist (`image/*` or `application/octet-stream`). Pixel buffers are processed locally in memory and immediately discarded.

## 3. Optional Anonymous Telemetry (Opt-In, Default OFF)
Telemetry is **disabled by default (`telemetryEnabled: false`) across all platforms** (Chrome, Edge, Firefox, and Userscript).
- **When disabled**: The extension makes **zero telemetry network requests** and zero background pings.
- **When explicitly enabled with a valid HTTPS endpoint**: Only locally aggregated anonymous engineering counters are sent, restricted to four allowlisted categories:
  1. Decision funnel counters (auto-invert hits, skip reasons, engine branches)
  2. Manual override counters (`regret_from` categories when you override an automatic decision)
  3. Latency buckets and fallback counters (`<10ms`, `10-50ms`, `50-200ms`, `>200ms`, render fallbacks)
  4. Runtime summary (extension version, build variant, platform type, and non-sensitive feature flags)
- **Strictly never collected**: IP addresses, URLs, hostnames/paths, page titles/content, media pixels, cookies, device fingerprints, or user identifiers.

## 4. Edge Privacy-Stripping Gateway & User Control
- Telemetry requests pass through a serverless edge gateway (Cloudflare Worker) that strips `CF-Connecting-IP`, `X-Forwarded-For`, `User-Agent`, `Referer`, and `Cookie` headers before validating and writing only allowlisted aggregate metrics.
- You can turn off **Anonymous Diagnostics** at any time in Settings, or clear/replace the **Telemetry Gateway Endpoint** with your own HTTPS endpoint.
- **In-App Transparent Payload Inspector (No Packet Capture Needed)**: Both the extension Options page and in-page settings panel include a live raw-JSON payload preview directly below the telemetry switch so you can inspect the exact pending and last-sent JSON text at any time and clear the local buffer with one click.

## 5. Open Source Transparency & Contact
All client telemetry code and edge gateway code are open source and auditable at [jiozhaoyue/universal-smart-invert](https://github.com/jiozhaoyue/universal-smart-invert). For privacy inquiries, please open an issue in the repository.
