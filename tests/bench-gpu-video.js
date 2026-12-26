#!/usr/bin/env node
/**
 * Real-Chromium GPU Tier & Video Logic Benchmark
 * - Tests frosted-glass split-screen detection + 16x16 connected-component sky isolation
 * - Tests full-screen white PPT promotion to zero-overhead CSS filter
 * - Benchmarks LuminanceDetector + VideoFxEngine across eco / balanced / quality / ultra tiers at 1080p
 */
"use strict";

const assert = require("assert");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");

const ROOT = path.resolve(__dirname, "..");
const USERSCRIPT_PATH = path.join(ROOT, "universal-smart-invert.user.js");
const CDP_PORT = 19442;
const REQUIRE_CHROME = process.env.SVI_REQUIRE_CHROME === "1";

function findChrome() {
  if (process.env.SVI_CHROME_PATH && fs.existsSync(process.env.SVI_CHROME_PATH)) return process.env.SVI_CHROME_PATH;
  for (const p of ["/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable"]) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

function fetchJson(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let data = "";
      res.on("data", (c) => (data += c));
      res.on("end", () => { try { resolve(JSON.parse(data)); } catch (e) { reject(e); } });
    }).on("error", reject);
  });
}

class CDPClient {
  constructor(wsUrl) { this.wsUrl = wsUrl; this.ws = null; this.seq = 0; this.pending = new Map(); }
  connect() {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(this.wsUrl);
      this.ws = ws;
      ws.addEventListener("open", () => resolve());
      ws.addEventListener("error", (e) => reject(e));
      ws.addEventListener("message", (ev) => {
        const msg = JSON.parse(String(ev.data));
        if (msg.id && this.pending.has(msg.id)) {
          const { resolve: res, reject: rej } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if (msg.error) rej(new Error(msg.error.message || JSON.stringify(msg.error)));
          else res(msg.result);
        }
      });
    });
  }
  send(method, params = {}) {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expr) {
    const r = await this.send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error("Page eval exception: " + JSON.stringify(r.exceptionDetails));
    return r.result ? r.result.value : undefined;
  }
  close() { try { this.ws && this.ws.close(); } catch (_) {} }
}

async function main() {
  const chromeBin = findChrome();
  if (!chromeBin) {
    if (REQUIRE_CHROME) throw new Error("Chrome/Chromium binary not found");
    console.log("SKIP: Chrome/Chromium not found; skipping GPU benchmark");
    return;
  }
  assert.ok(fs.existsSync(USERSCRIPT_PATH), "Run `npm run build` first");
  const userscriptSrc = fs.readFileSync(USERSCRIPT_PATH, "utf8");

  const srv = http.createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(`<!doctype html><html><body style="margin:0;background:#0d1117;color:#e6edf3">
      <div id="host" style="position:relative;width:1280px;height:720px;">
        <canvas id="sim-vid" width="1920" height="1080" style="width:1280px;height:720px;display:block;"></canvas>
      </div>
      <div id="host-4k" style="position:relative;width:3840px;height:2160px;">
        <canvas id="sim-vid-4k" width="3840" height="2160" style="width:3840px;height:2160px;display:block;"></canvas>
      </div>
      <div id="host-lb" style="position:relative;width:1280px;height:960px;">
        <canvas id="sim-vid-lb" width="1920" height="1080" style="width:1280px;height:960px;object-fit:contain;display:block;"></canvas>
      </div>
    </body></html>`);
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const port = srv.address().port;

  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), "svi-bench-chrome-"));
  const chromeArgs = [
    "--headless=new",
    "--window-size=1440,900",
    "--no-first-run",
    "--no-default-browser-check",
    "--remote-debugging-port=" + CDP_PORT,
    "--user-data-dir=" + profileDir,
  ];
  if (process.env.SVI_CHROME_NO_SANDBOX === "1" || process.env.CI) {
    chromeArgs.unshift("--no-sandbox", "--disable-dev-shm-usage");
  }
  if (process.env.SVI_BENCH_HW_GPU !== "1") chromeArgs.push("--disable-gpu", "--enable-unsafe-swiftshader");
  chromeArgs.push("about:blank");

  const chrome = spawn(chromeBin, chromeArgs, { stdio: "ignore" });
  let cdp = null;
  try {
    let targets = null;
    for (let i = 0; i < 60; i++) {
      try {
        targets = await fetchJson("http://127.0.0.1:" + CDP_PORT + "/json/list");
        if (Array.isArray(targets) && targets.some((t) => t.type === "page")) break;
      } catch (_) {}
      await sleep(150);
    }
    const pageTarget = targets.find((t) => t.type === "page");
    cdp = new CDPClient(pageTarget.webSocketDebuggerUrl);
    await cdp.connect();
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");

    const shim = `
      window.GM_getValue = (k, d) => d;
      window.GM_setValue = () => {};
      window.GM_deleteValue = () => {};
      window.GM_listValues = () => [];
      window.GM_addStyle = (css) => { const s = document.createElement("style"); s.textContent = css; (document.head || document.documentElement).appendChild(s); return s; };
      window.GM_registerMenuCommand = () => {};
      window.GM_info = { script: { version: "0.7.2-rc.9" } };
    `;
    await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: shim + "\n" + userscriptSrc });
    await cdp.send("Page.navigate", { url: "http://127.0.0.1:" + port + "/" });
    await sleep(1200);

    const report = await cdp.eval(`(async () => {
      const svi = window.__svi;
      const det = svi.engines.detector;
      const vfx = svi.engines.videoFx;
      const hil = svi.engines.hil;
      const st = svi.prefs;
      const c = document.getElementById("sim-vid");
      const ctx = c.getContext("2d");

      // Draw Scenario A: Frosted-glass split screen (left: lum~196 frosted terminal; right: dark cherry blossom + small upper-right white sky cloud)
      function drawFrostedSplit() {
        ctx.fillStyle = "#1b2838";
        ctx.fillRect(0, 0, 1920, 1080);
        // Right cherry blossom colorful foliage
        ctx.fillStyle = "#d97bb0";
        ctx.fillRect(980, 40, 260, 420);
        ctx.fillStyle = "#4d7c3f";
        ctx.fillRect(1020, 460, 860, 320);
        // Small isolated bright white sky patch on upper-right (cols 12..14, rows 0..2)
        ctx.fillStyle = "#f2f4f7";
        ctx.fillRect(1420, 30, 260, 180);
        // Left frosted-glass light terminals (lum ~192..202, low saturation)
        ctx.fillStyle = "#c4c6ca";
        ctx.fillRect(20, 20, 910, 320);
        ctx.fillStyle = "#c9cbd0";
        ctx.fillRect(20, 360, 910, 360);
        ctx.fillStyle = "#c2c5c9";
        ctx.fillRect(20, 740, 910, 310);
        // Dark code text lines inside left windows
        ctx.fillStyle = "#2b303a";
        for (let y = 60; y < 1020; y += 28) {
          ctx.fillRect(60, y, 420 + ((y * 17) % 340), 6);
        }
      }

      // Draw Scenario B: Full-screen white PPT slide (85% white, 15% dark text)
      function drawFullWhitePpt() {
        ctx.fillStyle = "#f7f8fa";
        ctx.fillRect(0, 0, 1920, 1080);
        ctx.fillStyle = "#1f2328";
        ctx.fillRect(120, 110, 900, 48);
        for (let y = 240; y < 940; y += 56) {
          ctx.fillRect(140, y, 1300, 14);
        }
      }

      drawFrostedSplit();
      const splitDet = det.detect(c);
      const mask = splitDet.paperMask16;
      const leftCenterVal = mask[8 * 16 + 3];   // left frosted editor
      const rightSkyVal = mask[1 * 16 + 13];    // isolated upper-right sky cloud

      // Verify HIL logic for split vs full white
      svi.engines.video.currentVideo = c;
      st.regionRender = true;
      st.videoFxMode = "off";
      hil.applySceneResult(splitDet, true, true);
      const splitPartialActive = !!(vfx.state && vfx.state.smartMatte);

      drawFullWhitePpt();
      const pptDet = det.detect(c);
      hil.applySceneResult(pptDet, true, true);
      const pptPromotedToFullCss = !(vfx.state && vfx.state.smartMatte) && pptDet.scene === "white_slide";

      // Benchmark LuminanceDetector (100 samples)
      drawFrostedSplit();
      const detTimes = [];
      for (let i = 0; i < 100; i++) {
        const t0 = performance.now();
        det.detect(c);
        detTimes.push(performance.now() - t0);
      }
      detTimes.sort((a, b) => a - b);
      const detAvg = detTimes.reduce((a, b) => a + b, 0) / detTimes.length;
      const detP95 = detTimes[Math.floor(detTimes.length * 0.95)];

      // Benchmark VideoFxEngine across 4 GPU tiers (60 frames each at 1080p source)
      const tiers = ["eco", "balanced", "quality", "ultra"];
      const tierResults = [];
      for (const tier of tiers) {
        st.gpuPerfTier = tier;
        st.gpuMaxHeight = 0;
        st.gpuGuideIntervalMs = 0;
        vfx.teardown();
        const ok = vfx.syncSmartMatte(c, true, splitDet.paperMask16);
        const frameTimes = [];
        const baseNow = Date.now();
        for (let f = 0; f < 60; f++) {
          const t0 = performance.now();
          vfx.renderFrame(vfx.state);
          frameTimes.push(performance.now() - t0);
          await new Promise((r) => setTimeout(r, 4));
        }
        frameTimes.sort((a, b) => a - b);
        const avg = frameTimes.reduce((a, b) => a + b, 0) / frameTimes.length;
        const p95 = frameTimes[Math.floor(frameTimes.length * 0.95)];
        const stats = vfx.getPerfStats();
        tierResults.push({
          tier,
          ok,
          backing: stats.backingWidth + "x" + stats.backingHeight,
          guideRes: stats.guideRes,
          guideIntervalMs: stats.guideIntervalMs,
          guideUpdates: stats.guideUpdates,
          guideSkips: stats.guideSkips,
          avgMs: Number(avg.toFixed(3)),
          p95Ms: Number(p95.toFixed(3)),
          estMaxFps: avg > 0 ? Math.min(999, Math.round(1000 / avg)) : 999,
        });
      }

      // Verify 4K (2160p) backing resolution under ultra tier & explicit gpuMaxHeight=2160
      const c4k = document.getElementById("sim-vid-4k");
      const ctx4k = c4k.getContext("2d");
      ctx4k.fillStyle = "#1b2838";
      ctx4k.fillRect(0, 0, 3840, 2160);
      ctx4k.fillStyle = "#c4c6ca";
      ctx4k.fillRect(40, 40, 1820, 2080);
      st.gpuPerfTier = "ultra";
      st.gpuMaxHeight = 0;
      st.gpuGuideIntervalMs = 0;
      vfx.teardown();
      vfx.syncSmartMatte(c4k, true, splitDet.paperMask16);
      const t4kTimes = [];
      for (let f = 0; f < 15; f++) {
        const t0 = performance.now();
        vfx.renderFrame(vfx.state);
        t4kTimes.push(performance.now() - t0);
      }
      t4kTimes.sort((a, b) => a - b);
      const ultra4kStats = vfx.getPerfStats();
      const ultra4kAvg = t4kTimes.reduce((a, b) => a + b, 0) / t4kTimes.length;

      // Verify explicit gpuMaxHeight=2160 under balanced tier also unlocks 2160p
      st.gpuPerfTier = "balanced";
      st.gpuMaxHeight = 2160;
      vfx.positionOverlay();
      const manual2160Stats = vfx.getPerfStats();

      // Verify B1 (colorSpace/hdrActive telemetry) & B2 (motion-burst 60Hz guide cadence under eco 120ms tier)
      st.gpuPerfTier = "eco";
      st.gpuMaxHeight = 0;
      st.gpuGuideIntervalMs = 0;
      vfx.teardown();
      vfx.syncSmartMatte(c, true, splitDet.paperMask16);
      vfx.renderFrame(vfx.state);
      const beforeBurst = vfx.getPerfStats().guideUpdates;
      vfx.notifyMotionBurst(350);
      await new Promise((r) => setTimeout(r, 22));
      vfx.renderFrame(vfx.state);
      await new Promise((r) => setTimeout(r, 22));
      vfx.renderFrame(vfx.state);
      const afterBurstStats = vfx.getPerfStats();
      const burstCheck = {
        beforeBurst,
        afterBurst: afterBurstStats.guideUpdates,
        burstUpdates: afterBurstStats.guideBurstUpdates,
        motionBurstActive: afterBurstStats.motionBurstActive,
        colorSpace: afterBurstStats.colorSpace,
        hdrActive: afterBurstStats.hdrActive,
      };

      // Verify object-fit:contain letterbox alignment (16:9 content inside 1280x960 box -> 1280x720 centered at top:120px)
      const cLb = document.getElementById("sim-vid-lb");
      st.gpuPerfTier = "balanced";
      st.gpuMaxHeight = 0;
      vfx.teardown();
      vfx.syncSmartMatte(cLb, true, splitDet.paperMask16);
      const lbCanvas = vfx.state && vfx.state.canvas;
      const lbBox = lbCanvas ? {
        top: parseFloat(lbCanvas.style.top) || 0,
        left: parseFloat(lbCanvas.style.left) || 0,
        width: parseFloat(lbCanvas.style.width) || 0,
        height: parseFloat(lbCanvas.style.height) || 0,
      } : null;

      return {
        renderer: vfx.gpuRenderer,
        detectedTier: vfx.detectedTier,
        ultra4k: {
          backing: ultra4kStats.backingWidth + "x" + ultra4kStats.backingHeight,
          backingWidth: ultra4kStats.backingWidth,
          backingHeight: ultra4kStats.backingHeight,
          manual2160Backing: manual2160Stats.backingWidth + "x" + manual2160Stats.backingHeight,
          manual2160Height: manual2160Stats.backingHeight,
          avgMs: Number(ultra4kAvg.toFixed(3)),
        },
        burstCheck,
        letterbox: lbBox,
        splitDet: {
          paperWhiteRatio: Number(splitDet.paperWhiteRatio.toFixed(3)),
          darkColorRatio: Number(splitDet.darkColorRatio.toFixed(3)),
          largestPaperBlockRatio: Number(splitDet.largestPaperBlockRatio.toFixed(3)),
          leftCenterMask: leftCenterVal,
          rightSkyMask: rightSkyVal,
          splitPartialActive,
        },
        pptDet: {
          scene: pptDet.scene,
          paperWhiteRatio: Number(pptDet.paperWhiteRatio.toFixed(3)),
          darkColorRatio: Number(pptDet.darkColorRatio.toFixed(3)),
          pptPromotedToFullCss,
        },
        detector: {
          avgMs: Number(detAvg.toFixed(3)),
          p95Ms: Number(detP95.toFixed(3)),
          budgetAt60HzPct: Number(((detAvg * 60) / 10).toFixed(1)),
          budgetAt10HzPct: Number(((detAvg * 10) / 10).toFixed(1)),
        },
        tiers: tierResults,
      };
    })()`);

    // Assert logic correctness
    assert.ok(report.splitDet.paperWhiteRatio >= 0.30, "Frosted split-screen must detect >=30% paperWhiteRatio");
    assert.strictEqual(report.splitDet.leftCenterMask, 255, "Left frosted terminal must be in qualified 16x16 mask");
    assert.strictEqual(report.splitDet.rightSkyMask, 0, "Isolated upper-right white sky cloud must be excluded (0) from mask");
    assert.strictEqual(report.splitDet.splitPartialActive, true, "Frosted split-screen must activate GPU smartMatte");
    assert.strictEqual(report.pptDet.pptPromotedToFullCss, true, "Full white PPT must promote to full-screen CSS (not partial WebGL)");
    assert.strictEqual(report.ultra4k.backingHeight, 2160, "Ultra tier on 4K source must render at 2160p backing height");
    assert.strictEqual(report.ultra4k.manual2160Height, 2160, "Manual gpuMaxHeight=2160 must unlock 2160p backing height");
    assert.ok(report.letterbox && Math.abs(report.letterbox.height - 720) <= 1 && Math.abs(report.letterbox.top - 120) <= 1,
      "object-fit:contain 16:9 inside 1280x960 must align canvas to 1280x720 at top:120px, got " + JSON.stringify(report.letterbox));
    assert.ok(report.burstCheck && report.burstCheck.afterBurst >= report.burstCheck.beforeBurst + 2 && report.burstCheck.burstUpdates >= 2,
      "Motion burst must override eco 120ms throttle to 60Hz (16ms) guide refresh, got " + JSON.stringify(report.burstCheck));
    assert.ok(report.burstCheck.colorSpace === "srgb" || report.burstCheck.colorSpace === "display-p3",
      "colorSpace telemetry must be srgb or display-p3, got " + JSON.stringify(report.burstCheck));

    console.log("=== Universal Smart Invert GPU & Video Benchmark ===");
    console.log("GPU Renderer: " + report.renderer + " | Auto-Detected Tier: " + report.detectedTier);
    console.log("Split-Screen Logic: paperWhite=" + report.splitDet.paperWhiteRatio + ", darkColor=" + report.splitDet.darkColorRatio + ", leftMask=" + report.splitDet.leftCenterMask + ", rightSkyMask=" + report.splitDet.rightSkyMask + ", partialActive=" + report.splitDet.splitPartialActive);
    console.log("Full-PPT Promotion: scene=" + report.pptDet.scene + ", paperWhite=" + report.pptDet.paperWhiteRatio + ", darkColor=" + report.pptDet.darkColorRatio + ", fullCss=" + report.pptDet.pptPromotedToFullCss);
    console.log("LuminanceDetector (16x16): avg=" + report.detector.avgMs + "ms, p95=" + report.detector.p95Ms + "ms | CPU+Readback Budget: 60Hz=" + report.detector.budgetAt60HzPct + "% vs 10Hz=" + report.detector.budgetAt10HzPct + "%");
    console.log("Tier       | Backing    | Guide | Interval | Updates/Skips | Avg(ms) | P95(ms) | Est.FPS");
    for (const t of report.tiers) {
      console.log(
        [t.tier.padEnd(10), t.backing.padEnd(10), String(t.guideRes).padEnd(5), String(t.guideIntervalMs + "ms").padEnd(8), String(t.guideUpdates + "/" + t.guideSkips).padEnd(13), String(t.avgMs).padEnd(7), String(t.p95Ms).padEnd(7), String(t.estMaxFps)].join(" | ")
      );
    }
    console.log("4K (2160p) Ultra Backing: " + report.ultra4k.backing + " (avg=" + report.ultra4k.avgMs + "ms) | Manual 2160p: " + report.ultra4k.manual2160Backing);
    console.log("object-fit:contain Letterbox Align: " + JSON.stringify(report.letterbox));
    console.log("Motion-Burst & HDR Telemetry: " + JSON.stringify(report.burstCheck));
    console.log("✓ GPU tier benchmark (incl. 2160p 4K & letterbox align) & video logic assertions PASSED");
  } finally {
    if (cdp) cdp.close();
    try { chrome.kill("SIGTERM"); } catch (_) {}
    srv.close();
    try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch (_) {}
  }
}

main().catch((err) => {
  console.error("GPU benchmark failed:", err);
  process.exit(1);
});
