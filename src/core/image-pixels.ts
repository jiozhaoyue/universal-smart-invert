import { getPlatformXhr } from '../platform/runtime.ts';
import { CHROME_CONTEXT_SELECTOR, CONTENT_CONTEXT_SELECTOR, IMG_COLOR_PRESETS, META_ICON_RE, closestContextHit, hexToRgb, runtime } from './config-constants.ts';
import { state } from './state-prefs.ts';
import { getMediaSrc, mediaClientSize, parseShieldColors, profileKey } from './utils-actions.ts';
import { getSiteProfile } from './site-rules.ts';
import { isPortraitSkinPixel, resolveInvertStrengthProfile, selectorStem } from './fx-math.ts';
import { StatsManager } from './stats-manager.ts';

  // ==========================================
  // 12. 图片像素分析与解码链 (star-history/camo 跨域修复核心)
  // ==========================================
  // v4.5: GM 文本拉取 (规则包订阅/分发通道) —— 用户脚本走 GM_xmlhttpRequest 绕开页面 CSP,
  // 插件形态经预置 fetch shim (text 响应), 失败时调用方降级提示。
  export function gmFetchText(url) {
    return new Promise<any>((resolve, reject) => {
      const gmXhr = getPlatformXhr();
      if (!gmXhr) {
        fetch(url).then((res) => {
          if (!res.ok) { reject(new Error('HTTP ' + res.status)); return; }
          return res.text().then(resolve);
        }).catch(() => reject(new Error('network error')));
        return;
      }
      gmXhr({
        method: 'GET',
        url,
        responseType: 'text',
        timeout: 20000,
        onload: (r) => {
          if (r && r.status === 200 && typeof r.response === 'string') resolve(r.response);
          else reject(new Error('HTTP ' + (r && r.status)));
        },
        onerror: () => reject(new Error('network error')),
        ontimeout: () => reject(new Error('timeout')),
      });
    });
  }

  export function gmFetchBlob(url) {
    return new Promise<any>((resolve, reject) => {
      const gmXhr = getPlatformXhr();

      // file:// 页面: fetch(file:) 被 Chrome 禁止 → GM 专属通道 (需浏览器允许油猴访问文件)
      const isFileUrl = /^file:/i.test(String(url || ''));
      if (isFileUrl && !gmXhr) {
        reject(new Error('file: URL requires GM fetch (grant browser extension file access)'));
        return;
      }

      if (gmXhr) {
        let reqHeaders;
        try {
          if (typeof location !== 'undefined' && location.href && /^https?:/i.test(location.href)) {
            reqHeaders = { Referer: location.href };
          }
        } catch (e) { /* ignore */ }
        gmXhr({
          method: 'GET',
          url: url,
          headers: reqHeaders,
          responseType: 'blob',
          timeout: 8000,
          onload: (res) => {
            if (res.status >= 200 && res.status < 300 && res.response) {
              resolve(res.response);
            } else {
              reject(new Error(`GM_xhr HTTP ${res.status}`));
            }
          },
          onerror: (err) => reject(err),
          ontimeout: () => reject(new Error('GM_xhr timeout'))
        });
        return;
      }

      if (typeof fetch === 'function') {
        // 无 GM/SW 跨域通道时仅允许拉取同源/data:/blob:，严禁在页面发跨域 fetch 污染控制台 CORS 报错
        let safeFetch = /^(data:|blob:)/i.test(String(url || ''));
        if (!safeFetch) {
          try {
            if (typeof location !== 'undefined' && location.origin) {
              safeFetch = new URL(String(url || ''), location.href).origin === location.origin;
            }
          } catch (e) { safeFetch = false; }
        }
        if (!safeFetch) {
          reject(new Error('cross-origin fetch skipped'));
          return;
        }
        fetch(url)
          .then((r) => {
            if (!r.ok) throw new Error(`fetch HTTP ${r.status}`);
            return r.blob();
          })
          .then(resolve)
          .catch(reject);
        return;
      }

      reject(new Error('No network fetcher available'));
    });
  }

  // 图片浅色判定的**单像素谓词**及其预算上下文 —— 唯一真源。
  //   整图判定 (evaluateImagePixelStats) 与 v6.0 区域分割的逐格判定 (regionCellGrid) 必须
  //   共用本谓词: 各写一份必然漂移 (.trellis/spec/frontend/quality-guidelines.md v5.4 §2
  //   「两条采样路径必须共用同一判定函数」)。
  //   ctx 预先把色卡 / 容差 / 屏蔽色算好 —— 这些在逐像素循环里重算是纯浪费。
  export function buildLightTestCtx(s) {
    const p = s || state;
    const activePresets = [];
    if (p.imgPresets) {
      for (const pr of IMG_COLOR_PRESETS) {
        if (p.imgPresets[pr.id]) activePresets.push(pr.rgb);
      }
    }
    return {
      generalLight: p.imgGeneralLight !== false,
      lumCutoff: p.imgLumCutoff || 180,
      toleranceSq: ((p.imgTolerance || 35) * 2.55) ** 2,
      activePresets: activePresets,
      customRgb: p.imgCustomColor ? hexToRgb(p.imgCustomColor) : null,
      shieldRgb: parseShieldColors(p.shieldColors),
      portraitProtect: !!(p && p.portraitProtect === true),
    };
  }

  // 单像素分类: -1 = 完全不参与判定 (透明); 0 = 计入不透明但**非浅色**(含被原色屏蔽的);
  //   1 = 浅色。
  //   -1 与 0 的区别是有意的: 透明像素**不**计入 opaqueCount, 被屏蔽的**计入** ——
  //   这是 evaluateImagePixelStats 的既有语义, 抽取时必须逐字保留 (分母不同会改结论)。
  export function classifyLightPixel(r, g, b, a, ctx) {
    if (a < 64) return -1; // 忽略透明像素

    // 原色屏蔽: 命中屏蔽列表的像素永不参与浅色判定 (但仍计入不透明)
    const shieldRgb = ctx.shieldRgb;
    if (shieldRgb.length) {
      for (let si = 0; si < shieldRgb.length; si++) {
        const sc = shieldRgb[si];
        if (Math.abs(r - sc[0]) <= 24 && Math.abs(g - sc[1]) <= 24 && Math.abs(b - sc[2]) <= 24) return 0;
      }
    }

    const lum = (r * 77 + g * 150 + b * 29) >> 8;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const sat = max === 0 ? 0 : (max - min) / max;

    // 0. 保人像模式: 现实与二次元肤色像素始终归为前景，不计入浅色背景
    if (ctx.portraitProtect && isPortraitSkinPixel(r, g, b)) return 0;

    // 1. 全浅色通用自适应
    if (ctx.generalLight && lum >= ctx.lumCutoff && sat <= 0.38) return 1;

    // 2. 匹配预设色卡
    for (let j = 0; j < ctx.activePresets.length; j++) {
      const pc = ctx.activePresets[j];
      if ((r - pc[0]) ** 2 + (g - pc[1]) ** 2 + (b - pc[2]) ** 2 <= ctx.toleranceSq) return 1;
    }
    // 3. 匹配自定义色图选色
    const customRgb = ctx.customRgb;
    if (customRgb && (r - customRgb[0]) ** 2 + (g - customRgb[1]) ** 2 + (b - customRgb[2]) ** 2 <= ctx.toleranceSq) return 1;

    return 0;
  }

  // 半透明暗色遮罩白底 / 亮白弹窗双峰检测 (纯函数，覆盖 8x8 / 16x16 / 全尺寸采样)
  // 识别两类真实深色需求:
  //   A) 暗色半透明遮罩白底 (lum 92..195 平坦低饱和主峰 >=34%) + 未遮罩亮白弹窗 (>=6%), 合计 >=50%
  //   B) 整图暗色遮罩白底 (lum 105..178 平坦低饱和主峰 >=55% + 深色文字笔画 >=2% + 整体低饱和)
  // 严格排除: 纯深色 UI (lum < 92)、纯灰无字块、半白半黑混图、高饱和彩色照片
  export function detectScrimModalStats(data, ctxOrState) {
    const empty = { isScrim: false, hasModal: false, scrimScale: 0, scrimRatio: 0, modalRatio: 0, scrimLum: 0 };
    if (!data || data.length < 64) return empty;
    const ctx = (ctxOrState && typeof ctxOrState.lumCutoff === 'number' && Array.isArray(ctxOrState.shieldRgb))
      ? ctxOrState
      : buildLightTestCtx(ctxOrState || state);
    if (!ctx.generalLight) return empty;

    const midMax = Math.max(174, Math.min(198, (ctx.lumCutoff || 180) + 6));
    const bins = new Int32Array(32);
    let opaqueCount = 0;
    let totalSat = 0;
    let midNeutralCount = 0;

    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3];
      if (a < 64) continue;
      opaqueCount++;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const mx = r > g ? (r > b ? r : b) : (g > b ? g : b);
      const mn = r < g ? (r < b ? r : b) : (g < b ? g : b);
      const sat = mx === 0 ? 0 : (mx - mn) / mx;
      totalSat += sat;
      if (ctx.portraitProtect && isPortraitSkinPixel(r, g, b)) continue;
      const lum = (r * 77 + g * 150 + b * 29) >> 8;
      if (sat <= 0.22 && lum >= 92 && lum <= midMax) {
        midNeutralCount++;
        const bi = lum >> 3;
        if (bi >= 0 && bi < 32) bins[bi]++;
      }
    }

    if (opaqueCount < 16 || midNeutralCount / opaqueCount < 0.28) return empty;
    const meanSat = totalSat / opaqueCount;
    if (meanSat > 0.24) return empty;

    // 寻找 8 阶直方图主峰 (相邻 2 格平滑避免桶边界劈裂)
    let bestBin = -1;
    let bestSum = 0;
    for (let bi = 11; bi <= 24; bi++) {
      const s2 = bins[bi] + (bi > 0 ? bins[bi - 1] : 0) + (bi < 31 ? bins[bi + 1] : 0);
      if (s2 > bestSum) {
        bestSum = s2;
        bestBin = bi;
      }
    }
    if (bestBin < 0 || bestSum <= 0) return empty;
    const roughPeak = bestBin * 8 + 4;

    // 第二遍精确统计: 平坦遮罩带占比、高光白弹窗占比、深色文字笔画占比、精确遮罩亮度
    let bandCount = 0;
    let bandLumSum = 0;
    let bandUpperMax = roughPeak;
    let modalCount = 0;
    let darkInkCount = 0;
    const modalFloor = Math.max(216, roughPeak + 42);
    const inkCeil = roughPeak - 32;

    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 64) continue;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const mx = r > g ? (r > b ? r : b) : (g > b ? g : b);
      const mn = r < g ? (r < b ? r : b) : (g < b ? g : b);
      const sat = mx === 0 ? 0 : (mx - mn) / mx;
      const lum = (r * 77 + g * 150 + b * 29) >> 8;
      if (sat <= 0.24 && Math.abs(lum - roughPeak) <= 22) {
        bandCount++;
        bandLumSum += lum;
        if (lum > bandUpperMax && lum <= roughPeak + 16) bandUpperMax = lum;
      } else if (sat <= 0.22 && lum >= modalFloor) {
        modalCount++;
      } else if (lum <= inkCeil) {
        darkInkCount++;
      }
    }

    const scrimRatio = bandCount / opaqueCount;
    const modalRatio = modalCount / opaqueCount;
    const darkInkRatio = darkInkCount / opaqueCount;
    const peakLum = bandCount > 0 ? (bandLumSum / bandCount) * 0.6 + bandUpperMax * 0.4 : roughPeak;
    const scrimScale = Math.max(0.36, Math.min(0.80, peakLum / 255));

    // 模式 A: 暗色遮罩白底 + 亮白弹窗 (如 PanSou / 网页模态对话框截图)
    if (scrimRatio >= 0.34 && modalRatio >= 0.06 && (scrimRatio + modalRatio) >= 0.50) {
      return { isScrim: true, hasModal: true, scrimScale, scrimRatio, modalRatio, scrimLum: Math.round(peakLum) };
    }
    // 模式 B: 整图暗色遮罩白底 (无亮弹窗，平坦灰白背景 + 深色文字笔画)
    if (scrimRatio >= 0.55 && meanSat <= 0.18 && peakLum >= 105 && peakLum <= 178 && darkInkRatio >= 0.02) {
      return { isScrim: true, hasModal: false, scrimScale, scrimRatio, modalRatio, scrimLum: Math.round(peakLum) };
    }
    return empty;
  }

  export function evaluateImagePixelStats(data, s = state) {
    const areaThreshold = (s.imgAreaThreshold || 48) / 100;
    const ctx = buildLightTestCtx(s);

    let lightCount = 0;
    let opaqueCount = 0;

    for (let i = 0; i < data.length; i += 4) {
      const cls = classifyLightPixel(data[i], data[i + 1], data[i + 2], data[i + 3], ctx);
      if (cls === -1) continue; // 透明像素: 不计入 opaqueCount
      opaqueCount++;
      if (cls === 1) lightCount++;
    }

    // v4.5: 返回统计 (lightRatio = 亮像素/不透明像素) —— 自动反色的"白底主导"证据
    if (opaqueCount < 8) return { isLight: false, lightRatio: 0 };
    const lightRatio = lightCount / opaqueCount;
    if (lightRatio >= areaThreshold) {
      return { isLight: true, lightRatio };
    }
    // 半透明暗色遮罩白底 / 弹窗检测: 遮罩把白底压到 lum 105~178 导致常规阈值漏检，此处识别并透传去遮罩参数
    const scrim = detectScrimModalStats(data, ctx);
    if (scrim.isScrim) {
      return { isLight: true, lightRatio: Math.max(lightRatio, scrim.scrimRatio + scrim.modalRatio), scrim };
    }
    return { isLight: false, lightRatio };
  }

  // 兼容导出契约 (window.__svi.evaluateImagePixels): 只返回布尔判定
  export function evaluateImagePixels(data, s = state) {
    return evaluateImagePixelStats(data, s).isLight;
  }

  // 将任意可绘制对象 (img/video/bitmap) 采样为像素数据; 跨域污染时抛错
  function sampleDrawable(drawable, size = 8) {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(drawable, 0, 0, size, size);
    const imgData = ctx.getImageData(0, 0, size, size);
    const d = imgData.data;
    let opaqueCount = 0;
    for (let i = 3; i < d.length; i += 4) {
      if (d[i] >= 64) opaqueCount++;
    }
    return { data: d, opaqueCount };
  }

  // blob 解码: createImageBitmap (独立 try/catch) 失败时, 临时 <img> + objectURL 兜底 —— star-history/camo 修复核心
  async function decodeBlobSample(blob, size = 16) {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });

    let decoded = false;
    if (typeof createImageBitmap === 'function') {
      try {
        const bitmap = await createImageBitmap(blob);
        try {
          ctx.drawImage(bitmap, 0, 0, size, size);
          decoded = true;
        } finally {
          if (bitmap && typeof bitmap.close === 'function') bitmap.close();
        }
      } catch (e) {
        // Chrome 对很多 SVG blob (尤其是无固有尺寸的) 会拒绝 createImageBitmap,
        // 这里必须吞掉异常, 让下方临时 <img> 解码链继续执行
        decoded = false;
      }
    }

    if (!decoded) {
      const objUrl = URL.createObjectURL(blob as Blob);
      try {
        const tempImg: any = await new Promise<any>((resolve, reject) => {
          const im = new Image();
          im.onload = () => resolve(im);
          im.onerror = () => reject(new Error('Temp img decode failed'));
          im.src = objUrl;
        });
        ctx.drawImage(tempImg, 0, 0, size, size);
      } finally {
        URL.revokeObjectURL(objUrl);
      }
    }

    const imgData = ctx.getImageData(0, 0, size, size);
    const d = imgData.data;
    let opaqueCount = 0;
    for (let i = 3; i < d.length; i += 4) {
      if (d[i] >= 64) opaqueCount++;
    }
    return { data: d, opaqueCount };
  }

  // v4.3: 不透明像素平均亮度 (0~255, -1=无不透明像素) —— 反色决策的证据强度 (sanity 门用)
  function meanLuminance(data) {
    let sum = 0;
    let n = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] <= 128) continue;
      sum += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
      n++;
    }
    return n ? sum / n : -1;
  }

  // 统一解码链: 本地采样 → 跨域污染或空白采样 (SVG/alpha 嫌疑) → blob 回退 (GM/fetch → 嵌套解码)
  // v6.0: 第 4 参 wantGrid —— 区域分割启用时以 regionGridN 采样, 并在返回值上附带逐格判定网格。
  //   缺省 false 时采样尺寸与分母**完全不变** (本地 8 / blob 16), 与 v5.0.0 行为逐字节一致。
  export async function analyzeSrc(src, drawable, prefsState = state, wantGrid = false) {
    // 网格模式下的采样尺寸 (state.regionGridN 已由 loadState 钳制到 8~32)
    const gridN = wantGrid ? Math.max(8, Math.min(32, Math.round(state.regionGridN || 16))) : 0;
    const localSize = gridN || 8;
    const blobSize = gridN || 16;

    let sample = null;
    // v6.0: 失败根因 (fail) 与 ok 一起返回 —— 区域分割的契约要求降级原因**显式可观测**
    //   (design §10 / 不变量 I4)。对既有调用方零影响 (它们只看 ok)。
    //   优先级: taint (污染画布) > no-pixels (没有可用像素) > cross-origin (无可采样元素) > decode。
    let localFail = '';
    if (drawable) {
      try {
        sample = sampleDrawable(drawable, localSize);
      } catch (e) {
        sample = null; // SecurityError / tainted canvas
        localFail = 'taint';
      }
      if (!sample) localFail = localFail || 'cross-origin';
      else if (sample.opaqueCount < 8) localFail = 'no-pixels';
    } else {
      localFail = 'cross-origin';
    }

    if (sample && sample.opaqueCount >= 8) {
      const st = evaluateImagePixelStats(sample.data, prefsState);
      const out: any = { ok: true, isLight: st.isLight, lightRatio: st.lightRatio, scrim: st.scrim || null, meanLum: meanLuminance(sample.data), opaqueRatio: sample.opaqueCount / (localSize * localSize), viaFallback: false };
      if (gridN) {
        const g = regionCellGrid(sample.data, gridN, prefsState);
        out.grid = { gw: gridN, gh: gridN, cellLight: g.cells, ratio: regionGridRatio(g.cells, g.opaque), skinCells: g.skinCells || null, skinCount: g.skinCount || 0, opaque: g.opaque, rawBrightCount: g.rawBrightCount || 0, darkCount: g.darkCount || 0 };
      }
      return out;
    }

    StatsManager.count('taintFallbacks');
    try {
      const blob = await gmFetchBlob(src);
      const sb = await decodeBlobSample(blob, blobSize);
      if (sb.opaqueCount < 8) return { ok: false, fail: 'no-pixels' };
      const st = evaluateImagePixelStats(sb.data, prefsState);
      const out: any = { ok: true, isLight: st.isLight, lightRatio: st.lightRatio, scrim: st.scrim || null, meanLum: meanLuminance(sb.data), opaqueRatio: sb.opaqueCount / (blobSize * blobSize), viaFallback: true };
      if (gridN) {
        const g = regionCellGrid(sb.data, gridN, prefsState);
        out.grid = { gw: gridN, gh: gridN, cellLight: g.cells, ratio: regionGridRatio(g.cells, g.opaque), skinCells: g.skinCells || null, skinCount: g.skinCount || 0, opaque: g.opaque, rawBrightCount: g.rawBrightCount || 0, darkCount: g.darkCount || 0 };
      }
      return out;
    } catch (e) {
      // file:// 页面且本地文件访问被拦 → 记录一次性 UI 提示 (不崩溃, 优雅降级)
      try {
        if (location.protocol === 'file:') runtime.fileAccessBlocked = true;
      } catch (e2) { /* ignore */ }
      return { ok: false, fail: localFail || 'decode' };
    }
  }

  // 特效解码: 以图片自然分辨率解码到离屏 canvas (上限 maxDim 4096; 超限缩放), 供逐像素变换
  // 跨域污染时回退 GM blob 全尺寸解码链; 失败返回 null (调用方回退 CSS 全滤镜)
  export async function decodeToCanvas(drawable, src, maxDim) {
    const cap = maxDim || 4096;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;

    let nw = 0;
    let nh = 0;
    try {
      nw = (drawable && (drawable.naturalWidth || drawable.videoWidth || drawable.width)) || 0;
      nh = (drawable && (drawable.naturalHeight || drawable.videoHeight || drawable.height)) || 0;
    } catch (e) { /* ignore */ }

    if (nw > 0 && nh > 0) {
      const scale = Math.min(1, cap / nw, cap / nh);
      canvas.width = Math.max(1, Math.round(nw * scale));
      canvas.height = Math.max(1, Math.round(nh * scale));
      try {
        ctx.drawImage(drawable, 0, 0, canvas.width, canvas.height);
        // drawImage 不会对跨域图抛 SecurityError，必须显式探测 getImageData 校验画布未被污染，
        // 否则会返回 tainted canvas 导致 WebGL texImage2D / toBlob 抛错并阻断 gmFetchBlob 回退
        ctx.getImageData(0, 0, 1, 1);
        return { canvas, ctx };
      } catch (e) {
        // tainted: 走 blob 解码链
      }
    }

    // blob 全尺寸解码 (跨域 / 自然尺寸未知)
    try {
      const blob = await gmFetchBlob(src);
      const objUrl = URL.createObjectURL(blob as Blob);
      try {
        const tempImg: any = await new Promise<any>((resolve, reject) => {
          const im = new Image();
          im.onload = () => resolve(im);
          im.onerror = () => reject(new Error('decode failed'));
          im.src = objUrl;
        });
        const bw = tempImg.naturalWidth || 0;
        const bh = tempImg.naturalHeight || 0;
        if (!bw || !bh) return null;
        const scale = Math.min(1, cap / bw, cap / bh);
        canvas.width = Math.max(1, Math.round(bw * scale));
        canvas.height = Math.max(1, Math.round(bh * scale));
        ctx.drawImage(tempImg, 0, 0, canvas.width, canvas.height);
        return { canvas, ctx };
      } finally {
        URL.revokeObjectURL(objUrl);
      }
    } catch (e) {
      try {
        if (location.protocol === 'file:') runtime.fileAccessBlocked = true;
      } catch (e2) { /* ignore */ }
      return null;
    }
  }

  const LOGO_META_RE = /(?:^|[\s_\-/])(site-?logo|brand-?logo|header-?logo|nav-?logo|logo-?(?:big|small|mobile|dark|light|mark|img)|favicon|site-?icon|brand-?icon|achievement(?:-?badge)?|user-?badge|profile-?badge|badge-?(?:icon|img|sidebar|card))(?:$|[\s_\-/.])/i;

  // 智能小元素屏蔽判定 (p0, 纯函数, 输入为普通对象便于单测)
  export function classifySmallElement(info) {
    const w = info.w | 0;
    const h = info.h | 0;
    const maxDim = Math.max(w, h);
    const minDim = Math.min(w, h);

    // 1. 元数据图标特征 (头像/表情/验证码/站点 Logo 等) → 跳过; 例外: 正文上下文且渲染尺寸 ≥ 48px
    if (META_ICON_RE.test(info.meta || '') && !(info.isContentContext && maxDim >= 48)) {
      return { skip: true, reason: 'meta-icon' };
    }
    if (LOGO_META_RE.test(info.meta || '') && !info.isContentContext) {
      return { skip: true, reason: 'meta-icon' };
    }

    // 2. 小尺寸 + (同 src 重复 ≥ 3 次 或 处于导航/页头/图标等页面骨架上下文) → 跳过
    if (w > 0 && h > 0 && maxDim < 96) {
      const repeated = (info.srcOccurrences | 0) >= 3;
      const chrome = !info.isContentContext && !!info.isChromeContext;
      if (repeated) return { skip: true, reason: 'repeated-small' };
      if (chrome) return { skip: true, reason: 'chrome-small' };
    }
    // 2.5 宽条形页头/导航栏品牌 Logo (如 Discourse/Linux.do #site-logo 120×36): 短边 ≤64 且位于骨架区
    if (w > 0 && h > 0 && !info.isContentContext && info.isChromeContext && minDim <= 64 && maxDim <= 360) {
      return { skip: true, reason: 'chrome-small' };
    }

    // 3. 尺寸硬门槛 (正文上下文也不豁免)
    if ((w > 0 && w < 24) || (h > 0 && h < 24)) {
      return { skip: true, reason: 'tiny' };
    }
    const min = info.minImgSize || 48;
    if (w > 0 && h > 0 && w < min && h < min) {
      return { skip: true, reason: 'below-min' };
    }

    return { skip: false, reason: 'ok' };
  }

  // 从真实媒体元素构建 classifySmallElement 的输入 (img / SVG image / input[type=image])
  export function buildClassifyInfo(img, srcCountMap) {
    const src = getMediaSrc(img);
    let meta = '';
    try {
      const cls = (typeof img.className === 'string')
        ? img.className
        : (img.className && img.className.baseVal !== undefined ? img.className.baseVal : '');
      meta = (cls + ' ' + (img.id || '') + ' ' + (img.alt || '') + ' ' + (img.getAttribute('role') || '')).toLowerCase();
    } catch (e) { /* ignore */ }
    // v4.5: URL 路径段并入元数据 (如 /avatars/xxx) —— 头像目录是比 class 更可靠的特征
    try {
      const u = new URL(src, location.href);
      meta += ' ' + u.pathname.toLowerCase();
    } catch (e) { /* ignore */ }

    const size = mediaClientSize(img);
    const w = size[0];
    const h = size[1];

    let isContent = false;
    let isChrome = false;
    try { isContent = !!closestContextHit(img, CONTENT_CONTEXT_SELECTOR); } catch (e) { /* ignore */ }
    try { isChrome = !!closestContextHit(img, CHROME_CONTEXT_SELECTOR); } catch (e) { /* ignore */ }

    // v3.1 R4: 策略门所需的扩展上下文 (每次决策对当前 DOM 快照计算一次, 与决策一同缓存,
    // 后续 DOM 变化绝不翻转已定决策 —— F3 修复的核心约束)
    const extChrome = detectChromeContext(img);
    const gridSiblings = detectGridSiblings(img);

    return {
      w: w || 0,
      h: h || 0,
      meta,
      srcOccurrences: (src && srcCountMap && srcCountMap.get(src)) || (src ? 1 : 0),
      isContentContext: isContent,
      isChromeContext: isChrome,
      minImgSize: state.minImgSize || 48,
      // v3.1 扩展字段 (passesImagePolicy 输入)
      maxDim: Math.max(w || 0, h || 0),
      contentContext: isContent,
      chromeContext: isChrome || extChrome,
      gridSiblings,
      policy: state.imagePolicy || 'balanced',
    };
  }

  // —— v0.6.7: 封面/骨架豁免 (纯函数, 单测契约) ——
  // 这是 passesImagePolicy 的**结构性**子集: 只取"内容上下文 / 网格贴图 / 页面骨架"三条判据,
  // 刻意**不含**尺寸与策略档位 —— 背景图路径的尺寸语义与 <img> 不同 (评论缩略图刻意要反,
  // 见站点档案 bgImageSelectors)。
  //
  // **为什么必须是单一实现点**: 背景图引擎原只有一道 ≥32×32 尺寸门, 于是同一张浅色图
  // 用 <img> 渲染会被判"封面→跳过", 用 background-image 渲染却按像素亮暗直接反色 ——
  // 两条路径各写一份策略必然漂移, 那就是"B站收藏夹/播放列表封面被整张反色"的根因
  // (卡片封面、网格缩略图、页面骨架装饰在中文站点普遍用 background-image 渲染)。
  export function passesCoverGuard(info) {
    if (!info) return true;
    if (info.contentContext) return true;            // 正文上下文放行 (与 passesImagePolicy 同序)
    if ((info.gridSiblings | 0) >= 4) return false;  // 网格重复贴图
    if (info.chromeContext) return false;            // 页面骨架 / 卡片 / 封面容器
    return true;
  }

  // —— v3.1 R4: 智能图片策略 (纯函数, 导出 window.__svi 供单测) ——
  // 输入 info: { maxDim, contentContext, chromeContext, gridSiblings, policy }
  // - aggressive  : v3.0 行为 (仅 classifySmallElement 尺寸门, 策略恒通过)
  // - conservative: 正文上下文 OR maxDim ≥ 200
  // - balanced    : 正文上下文 OR (maxDim ≥ 96 且 通过封面/骨架豁免)
  export function passesImagePolicy(info) {
    const policy = (info && info.policy) || 'balanced';
    if (policy === 'aggressive') return true;
    if (info.contentContext) return true;
    const maxDim = Math.max((info.maxDim | 0), 0);
    if (policy === 'conservative') return maxDim >= 200;
    // balanced —— 结构性三条统一委托 passesCoverGuard (唯一定义处)
    if (maxDim < 96) return false;
    return passesCoverGuard(info);
  }

  // —— 0.7.0 通用视觉与语义先验 (零名单、零网站类名依赖，导出 window.__svi 供单测) ——
  // 替代「手写网站/选择器决策树」：仅凭几何比例、圆角、HTML 标准语义容器与媒体类型给出软先验。
  // 返回 { hint: 'protect' | 'diagram' | 'neutral', score: number, reason: string }
  export function genericMediaPrior(el) {
    if (!el || el.nodeType !== 1) return { hint: 'neutral', score: 0, reason: 'no-el' };
    try {
      const tag = String(el.tagName || '').toLowerCase();
      const size = mediaClientSize(el);
      const w = size[0] || Number(el.naturalWidth) || 0;
      const h = size[1] || Number(el.naturalHeight) || 0;
      const maxDim = Math.max(w, h);
      const ratio = (w > 0 && h > 0) ? (w / h) : 1;
      // 1) 圆形小/中图 (头像特征): 几乎正方形 + 高圆角
      if (maxDim > 0 && maxDim <= 180 && ratio >= 0.8 && ratio <= 1.25) {
        try {
          const cs = typeof window !== 'undefined' && window.getComputedStyle ? window.getComputedStyle(el) : null;
          if (cs && cs.borderRadius) {
            const br = String(cs.borderRadius);
            const pct = br.match(/([0-9.]+)%/);
            const px = br.match(/([0-9.]+)px/);
            if ((pct && parseFloat(pct[1]) >= 45) || (px && maxDim > 0 && parseFloat(px[1]) >= maxDim * 0.42)) {
              return { hint: 'protect', score: -0.6, reason: 'round-avatar' };
            }
          }
        } catch (e) { /* ignore */ }
      }
      // 2) 极小图标
      if (maxDim > 0 && maxDim < 32) {
        return { hint: 'protect', score: -0.5, reason: 'tiny-icon' };
      }
      // 2.5) 页头/导航栏品牌 Logo (含宽幅 Logo，避免把局部白条误抠成锯齿)
      const minDim = Math.min(w, h);
      const inBanner = !!(el.closest && el.closest('header, nav, [role="banner"], .d-header, a[href="/"]'));
      const inArticle = !!(el.closest && el.closest('article, .post-content, .markdown-body, [role="article"]'));
      if (inBanner && !inArticle && minDim > 0 && minDim <= 64 && maxDim <= 360) {
        return { hint: 'protect', score: -0.6, reason: 'brand-logo' };
      }
      // 3) 语义文档容器内的矢量图 / 中大图 (架构图、公式、论文插图)
      const inDoc = !!(el.closest && el.closest('article, main, pre, figure, code, [role="article"], [role="main"]'));
      if (tag === 'svg' && maxDim >= 64) {
        return { hint: 'diagram', score: inDoc ? 0.7 : 0.4, reason: inDoc ? 'doc-svg' : 'large-svg' };
      }
      if (inDoc && maxDim >= 180) {
        return { hint: 'diagram', score: 0.45, reason: 'doc-figure' };
      }
      return { hint: 'neutral', score: 0, reason: 'none' };
    } catch (e) {
      return { hint: 'neutral', score: 0, reason: 'err' };
    }
  }

  // 网格分组计数 (纯函数, 导出单测): 同父容器内同标签且尺寸 ±8px 的元素分组计数 (含自身);
  // siblings: [{ w, h, tag }] —— ownTag 与 w/h 由 DOM 包装层 (detectGridSiblings) 提供
  export function countGridGroup(ownW, ownH, ownTag, siblings) {
    if (!ownW || !ownH) return 0;
    let count = 1;
    const list = Array.isArray(siblings) ? siblings : [];
    for (const s of list) {
      if (!s || s.tag !== ownTag) continue;
      const w = s.w | 0;
      const h = s.h | 0;
      if (!w || !h) continue;
      if (Math.abs(w - ownW) <= 8 && Math.abs(h - ownH) <= 8) count++;
    }
    return count;
  }

  // 网格重复检测 (DOM 包装): 同一父容器内同标签同尺寸兄弟 ≥4 → 网格贴图
  // (设计 §4 字面语义: 仅统计同父同级; 卡片结构 (a>img 封面) 由 chrome-context 启发式覆盖)
  function detectGridSiblings(el) {
    try {
      if (!el || !el.parentElement) return 0;
      const size = mediaClientSize(el);
      if (!size[0] || !size[1]) return 0;
      const tag = String(el.tagName || '').toUpperCase();
      let count = 1;
      const kids = el.parentElement.children || [];
      for (const sib of kids) {
        if (!sib || sib === el) continue;
        if (String(sib.tagName || '').toUpperCase() !== tag) continue;
        const s = mediaClientSize(sib);
        if (s[0] && s[1] && Math.abs(s[0] - size[0]) <= 8 && Math.abs(s[1] - size[1]) <= 8) count++;
      }
      return count;
    } catch (e) {
      return 0;
    }
  }

  // chrome-context 扩展检测 (v3.1, 不用 :has): 基础骨架选择器之外,
  // 追加 卡片/封面类名提示 ([class*="card"]/["cover"]) 与 单图链接锚 (a 仅包裹一张媒体图) 模式;
  // 仅作用于策略门 (classifySmallElement 的 chrome-small 判定维持 v3.0 基础选择器语义, 零回归)
  function detectChromeContext(el) {
    try { if (closestContextHit(el, CHROME_CONTEXT_SELECTOR)) return true; } catch (e) { /* ignore */ }
    try {
      let node = el.parentElement;
      let hops = 0;
      while (node && node !== document.body && node !== document.documentElement && hops < 6) {
        hops++;
        const cls = (typeof node.className === 'string')
          ? node.className
          : (node.className && node.className.baseVal !== undefined ? node.className.baseVal : '');
        const hint = String(cls || '') + ' ' + String(node.id || '');
        if (/card|cover/i.test(hint)) return true;
        if (node.tagName && String(node.tagName).toUpperCase() === 'A') {
          let mediaCount = 0;
          let childCount = 0;
          const kids = node.children || [];
          childCount = kids.length;
          for (const k of kids) {
            const t = String((k && k.tagName) || '').toUpperCase();
            if (t === 'IMG' || t === 'SVG' || t === 'IMAGE' || t === 'CANVAS' || t === 'VIDEO' || t === 'PICTURE' || t === 'SOURCE') mediaCount++;
          }
          if (childCount === 1 && mediaCount === 1) return true; // a > img:only-child 封面链接
        }
        node = node.parentElement;
      }
    } catch (e) { /* ignore */ }
    return false;
  }

  // 背景图侧的守卫输入 (buildClassifyInfo 的兄弟, 纯读取 + 与 <img> 路径同源复用检测器)。
  // 刻意只喂 passesCoverGuard 真正读的字段, **不**复用 classifySmallElement 的全部门 ——
  // tiny / below-min / repeated-small 会改变背景图既有行为 (评论缩略图刻意要反), 属另一件事。
  // meta 并入背景 URL 的路径段: 头像目录 (/face/、/avatar/) 是比 class 更可靠的特征。
  export function buildBgGuardInfo(el, url) {
    let content = false;
    let chrome = false;
    let grid = 0;
    let meta = '';
    try { content = !!closestContextHit(el, CONTENT_CONTEXT_SELECTOR); } catch (e) { /* ignore */ }
    try { chrome = detectChromeContext(el); } catch (e) { /* ignore */ }
    try { grid = detectGridSiblings(el); } catch (e) { grid = 0; }
    try {
      const cls = (typeof el.className === 'string')
        ? el.className
        : (el.className && el.className.baseVal !== undefined ? el.className.baseVal : '');
      meta = (String(cls || '') + ' ' + String(el.id || '')).toLowerCase();
    } catch (e) { /* ignore */ }
    try {
      // URL 路径段并入元数据 —— 与 buildClassifyInfo 同源手法: /face/、/avatars/ 这类
      // 目录特征是比 class 更可靠的头像证据 (B站头像正是 background-image)。
      meta += ' ' + new URL(url || '', location.href).pathname.toLowerCase();
    } catch (e) { /* ignore */ }
    return {
      contentContext: content,
      chromeContext: chrome,
      gridSiblings: grid,
      metaIcon: META_ICON_RE.test(meta),
    };
  }

  // 跳过原因中文映射 (当前页媒体面板展示用)
  export const SKIP_REASON_ZH = {
    'meta-icon': '头像/图标',
    'repeated-small': '重复小图',
    'chrome-small': '页面骨架小图',
    'tiny': '尺寸过小',
    'below-min': '低于最小尺寸',
    'favicon': 'favicon',
    'policy': '策略跳过',
    'analysis-failed': '分析失败',
    'bg-cover': '封面/骨架（保持原样）',
  };

  // 合并站点级原色屏蔽后的求值偏好快照
  export function getEvalPrefs() {
    const profile = getSiteProfile();
    let out = state;
    if (profile.shieldColors && profile.shieldColors.length) {
      out = Object.assign({}, out, { shieldColors: profile.shieldColors });
    }
    // v5.3: 站点级阈值覆盖 (阈值自校准写入) —— 缺省时保持全局值, 不额外分配
    if (typeof profile.imgLumCutoff === 'number' || typeof profile.imgAreaThreshold === 'number'
      || typeof profile.imgTolerance === 'number') {
      out = Object.assign({}, out, {
        imgLumCutoff: typeof profile.imgLumCutoff === 'number' ? profile.imgLumCutoff : out.imgLumCutoff,
        imgAreaThreshold: typeof profile.imgAreaThreshold === 'number' ? profile.imgAreaThreshold : out.imgAreaThreshold,
        imgTolerance: typeof profile.imgTolerance === 'number' ? profile.imgTolerance : out.imgTolerance,
      });
    }
    return out;
  }

  // ==========================================
  // 12.5 v6.0 区域分割内核 (任务 v6-1) —— 掩码契约 + 构造 / 校验 / 纯函数骨架
  //   本片只落地「契约与骨架」: 不接任何调用点、不渲染、不改 DOM 观感、不新增属性写入。
  //   契约冻结后由 v6-2 (渲染层) 与 v6-3 (纠正回路) 消费; 两者**不得**重新实现分割。
  //   设计依据: .trellis/tasks/09-25-v6-auto-region/design.md §3 契约 / §4 管线 / §5 双门
  //
  //   为什么放在像素管线段: 区域判定的输入就是这一段的采样与双特征口径。v5.4 契约要求
  //   「两条采样路径必须共用同一判定函数」, 故本段只做**局部化**, 不新建判定路径,
  //   也不新建第二条解码链; 双特征口径一律经 getEvalPrefs() 读取 (图片路径的唯一读取点,
  //   含站点级阈值覆盖透传 —— 「透了才生效」)。
  // ==========================================

  // 契约版本 —— 消费方必须校验; 版本不符视为不可用 (降级为整图判定)
  export const REGION_MASK_VERSION = 1;

  // 面积门的默认值 —— 同时是**双门阈值的来源**: 抠掉的量连「最小特征块」都不到时,
  //   既不值得进分割, 也不值得挂掩码层。故 双门上界 = 1 - 本值, 双门下界 = 本值。
  const REGION_MIN_AREA_RATIO = 0.03;

  // 区域分割参数默认值 —— **单一真源** (v6-3 的「一键回滚到默认参数」即回滚到本对象)
  //   注意: 这些默认值必须与 DEFAULT_PREFS.region* 及 loadState 的钳制默认一致;
  //   loadState 侧刻意内联字面量以避开 TDZ, 故三处的一致性由 test.js 断言把关。
  export const REGION_DEFAULTS = {
    gridN: 16,            // 降采样网格 N×N (8 ~ 32)
    minAreaRatio: REGION_MIN_AREA_RATIO, // 最小连通域面积门 (D3「保守大块」: 占全图比例)
    kRects: 3,            // 矢量快路径的矩形数上限 K
    // 双门阈值 —— **不用 0.90/0.10**, 用 0.97/0.03。理由与实测 (2026-09-25 裁决, implement.md 偏离 7):
    //   ① 门 1 量的是「整图有多单色」, 但它真正要问的是「有没有值得分割的东西」——
    //      嵌入内容只要 ≥3% 就该被保原色, 而 0.90 让「浅色占比 0.902 的图」(= 一块 9.8% 的
    //      彩色插图/logo/二维码) 在进分割前就被短路成整图反色, 正是 PRD 背景点名要防的事。
    //      实测: 16×16、浅底 + 5×5 嵌入块 → 浅色占比 0.902 ≥ 0.90 → 门 1 直接整图反色。
    //   ② 门 2 量的是「抠掉了多少」, 与门 1 不同量, 但**同一个数值口径**: 抠掉的量 < 最小特征块
    //      ⟺ 一格都没抠掉 (因为任何存活的特征块都 ≥ 面积门)。所以两门用同一对阈值是自洽的。
    //   ③ 与面积门硬耦合 (1 - minAreaRatio), 改一处即两处同步 —— 杜绝两个 0.97 各自漂移。
    //   代价: 浅色占比 0.90~0.97 的图会多付一次 N×N 分割 (实测见 test.js 的 v6.0 阶段 3 bench,
    //   16×16 量级远低于内部 16ms 预算)。若实测证明该代价不可接受, 改这两个数即可回退。
    wholeRatioHigh: 1 - REGION_MIN_AREA_RATIO,   // 门 1 上侧: 整图浅色占比 ≥ 此值 → 直接整图反色
    wholeRatioLow: REGION_MIN_AREA_RATIO,        // 门 1 下侧: ≤ 此值 → 直接不反色
    segmentRatioHigh: 1 - REGION_MIN_AREA_RATIO, // 门 2 上侧: 抠除后覆盖率 ≥ 此值 → 退回整图反色
    segmentRatioLow: REGION_MIN_AREA_RATIO,      // 门 2 下侧: ≤ 此值 → 退回不反色
  };

  // 精确矩形分解的搜索节点预算 (性能护栏, 不是可调参数, 故不进 REGION_DEFAULTS)。
  //   触顶的唯一后果是**退到位图表达** (慢一点点, 但正确性不变) —— 绝不产出错误掩码。
  const REGION_RECT_NODE_BUDGET = 4096;

  // 单图掩码构建的内部时限 (同上: 安全阀, 不是用户参数)。
  //   超时的后果是**退化为整图判定** (design §10 budget 行), 由 regionMaskTake 落实。
  const REGION_BUILD_BUDGET_MS = 16;

  // 合法来源集合 (契约 §3 的 source 字段)
  const REGION_SOURCES = { region: 1, whole: 1, none: 1, degraded: 1 };

  // data (逐格 0/1) 的 1 占比 —— coverage 的**唯一**算法, 保证不变量 I6
  export function regionCoverage(data) {
    if (!data || !data.length) return 0;
    let n = 0;
    for (let i = 0; i < data.length; i++) { if (data[i]) n++; }
    return n / data.length;
  }

  // 把 N×N 采样切成 N×N 格, 逐格跑**同一套**单像素谓词 —— 区域分割的判定输入。
  //   每格 = 一个降采样像素。由于 drawImage 的降采样是**区域平均**, 每格代表源图的一小块
  //   而不是单点采样, 因此逐格判定是有意义的 (这也是为什么逐格不需要再自己算占比)。
  //
  //   为什么直接调 classifyLightPixel 而不是 evaluateImagePixelStats:
  //   后者的 `opaqueCount < 8` 是**聚合级**策略守卫 (整图样本太少不足以判定), **不是谓词
  //   的一部分**。拿它做逐格判定会让每一格都返回 isLight:false (单像素 opaqueCount 恒为 1)。
  //   共用谓词本体才是规范 v5.4 §2 说的「同源」。
  //
  //   返回 { cells, opaque } —— opaque 是**不透明**格数, 与整图口径一致地当分母。
  export function regionCellGrid(data, size, prefsState) {
    const ctx = buildLightTestCtx(prefsState || state);
    const cells = new Uint8Array(size * size);
    const skinCells = ctx.portraitProtect ? new Uint8Array(size * size) : null;
    let opaque = 0;
    let skinCount = 0;
    let rawBrightCount = 0;
    let darkCount = 0;
    for (let i = 0; i < cells.length; i++) {
      const o = i * 4;
      const a = data[o + 3];
      const r = data[o], g = data[o + 1], b = data[o + 2];
      const cls = classifyLightPixel(r, g, b, a, ctx);
      if (cls === -1) continue; // 透明格: 与整图口径一致, 不计入不透明
      opaque++;
      const lum = (r * 77 + g * 150 + b * 29) >> 8;
      if (lum >= 180) rawBrightCount++;
      if (lum < 140) darkCount++;
      if (cls === 1) {
        cells[i] = 1;
      } else if (skinCells && isPortraitSkinPixel(r, g, b)) {
        skinCells[i] = 1;
        skinCount++;
      }
    }
    return skinCells
      ? { cells: cells, opaque: opaque, skinCells: skinCells, skinCount: skinCount, rawBrightCount: rawBrightCount, darkCount: darkCount }
      : { cells: cells, opaque: opaque, rawBrightCount: rawBrightCount, darkCount: darkCount };
  }

  // 网格的整图浅色占比 —— 与 evaluateImagePixelStats 的 lightRatio **同口径**
  //   (分母是**不透明**格数, 不是总格数; 用总格数会让含透明区的图系统性偏低)。
  export function regionGridRatio(cells, opaque) {
    if (!opaque || !cells || !cells.length) return 0;
    let light = 0;
    for (let i = 0; i < cells.length; i++) { if (cells[i]) light++; }
    return light / opaque;
  }

  // ---- 形态学 (3×3, 8 邻域) ----
  //   网格只有 8×8 ~ 32×32 量级 (≤1024 格), 直接在小 Uint8Array 上做, 成本可忽略。
  //   邻接度必须与 regionComponents 保持一致 (都用 8 邻域) —— 否则"先开后连"的语义会拧:
  //   开运算按 8 邻域拆掉的东西, 可能按 4 邻域本来就断开, 面积门就会算错。
  export function regionDilate(cells, gw, gh) {
    const out = new Uint8Array(cells.length);
    for (let y = 0; y < gh; y++) {
      for (let x = 0; x < gw; x++) {
        if (!cells[y * gw + x]) continue;
        for (let dy = -1; dy <= 1; dy++) {
          const yy = y + dy;
          if (yy < 0 || yy >= gh) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx;
            if (xx < 0 || xx >= gw) continue;
            out[yy * gw + xx] = 1;
          }
        }
      }
    }
    return out;
  }

  // 腐蚀: **边界复制** (越界取最近的边缘格), 不是按背景处理。
  //   为什么: 按背景处理会让触边对象被收缩, 而在 close = erode(dilate(...)) 里会造出一圈
  //   0 值边界环 —— 那一环面积够大 (16×16 下 60 格) 会被面积门当成"特征大块"抠掉,
  //   后果是**图片最外一圈永远不被反色** (白底幻灯片会出现一圈白框)。实测抓到, 见
  //   test.js 的形态学断言。掩码语义上图片边缘不是"背景", 边缘格就是边界, 复制是正确的
  //   有限域约定 (等同 scipy.ndimage 的 mode='nearest')。
  export function regionErode(cells, gw, gh) {
    const out = new Uint8Array(cells.length);
    for (let y = 0; y < gh; y++) {
      for (let x = 0; x < gw; x++) {
        let all = 1;
        for (let dy = -1; dy <= 1 && all; dy++) {
          const yy = Math.min(gh - 1, Math.max(0, y + dy));
          for (let dx = -1; dx <= 1; dx++) {
            const xx = Math.min(gw - 1, Math.max(0, x + dx));
            if (!cells[yy * gw + xx]) { all = 0; break; }
          }
        }
        out[y * gw + x] = all;
      }
    }
    return out;
  }

  export function regionClose(cells, gw, gh) { return regionErode(regionDilate(cells, gw, gh), gw, gh); }
  export function regionOpen(cells, gw, gh) { return regionDilate(regionErode(cells, gw, gh), gw, gh); }

  // 连通域标记 (8 邻域)。返回 [{ idx: number[], area: number }], 只含值等于 target 的连通域。
  //   用显式队列的迭代 BFS —— 网格上限 1024 格, 递归会爆栈。
  // 2D 可分离形态学闭运算 (先膨胀后腐蚀): 桥接浅色纸面上的细深色文字笔画与封闭孔洞，大块深色实体保持原状
  export function morphCloseBinaryGrid(cells, gw, gh, radius) {
    const rad = Math.max(0, Math.min(4, Math.round(radius || 0)));
    const len = gw * gh;
    if (!rad || len <= 0) return Uint8Array.from(cells);
    const dilH = new Uint8Array(len);
    for (let y = 0; y < gh; y++) {
      const row = y * gw;
      for (let x = 0; x < gw; x++) {
        let v = 0;
        const x0 = Math.max(0, x - rad);
        const x1 = Math.min(gw - 1, x + rad);
        for (let xx = x0; xx <= x1; xx++) {
          if (cells[row + xx]) { v = 1; break; }
        }
        dilH[row + x] = v;
      }
    }
    const dil = new Uint8Array(len);
    for (let y = 0; y < gh; y++) {
      const y0 = Math.max(0, y - rad);
      const y1 = Math.min(gh - 1, y + rad);
      for (let x = 0; x < gw; x++) {
        let v = 0;
        for (let yy = y0; yy <= y1; yy++) {
          if (dilH[yy * gw + x]) { v = 1; break; }
        }
        dil[y * gw + x] = v;
      }
    }
    const eroH = new Uint8Array(len);
    for (let y = 0; y < gh; y++) {
      const row = y * gw;
      for (let x = 0; x < gw; x++) {
        let v = 1;
        const x0 = Math.max(0, x - rad);
        const x1 = Math.min(gw - 1, x + rad);
        for (let xx = x0; xx <= x1; xx++) {
          if (!dil[row + xx]) { v = 0; break; }
        }
        eroH[row + x] = v;
      }
    }
    const out = new Uint8Array(len);
    for (let y = 0; y < gh; y++) {
      const y0 = Math.max(0, y - rad);
      const y1 = Math.min(gh - 1, y + rad);
      for (let x = 0; x < gw; x++) {
        let v = 1;
        for (let yy = y0; yy <= y1; yy++) {
          if (!eroH[yy * gw + x]) { v = 0; break; }
        }
        out[y * gw + x] = v;
      }
    }
    return out;
  }

  export function regionComponents(cells, target, gw, gh) {
    const seen = new Uint8Array(cells.length);
    const queue = new Int32Array(cells.length);
    const comps = [];
    for (let s = 0; s < cells.length; s++) {
      if (seen[s] || cells[s] !== target) continue;
      let head = 0;
      let tail = 0;
      queue[tail++] = s;
      seen[s] = 1;
      const idx = [];
      while (head < tail) {
        const i = queue[head++];
        idx.push(i);
        const x = i % gw;
        const y = (i / gw) | 0;
        for (let dy = -1; dy <= 1; dy++) {
          const yy = y + dy;
          if (yy < 0 || yy >= gh) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx;
            if (xx < 0 || xx >= gw) continue;
            const j = yy * gw + xx;
            if (seen[j] || cells[j] !== target) continue;
            seen[j] = 1;
            queue[tail++] = j;
          }
        }
      }
      comps.push({ idx: idx, area: idx.length });
    }
    return comps;
  }

  // 默认方向 (design §4 ④, **不得搞反**) + 面积门。
  //   carve-color (整图偏浅, 主场景): 反色 = 全图 ∖ (面积达标的「非浅色」连通域)
  //   carve-light (整图偏深, 对偶):   反色 = 面积达标的「浅色」连通域
  //
  //   为什么 carve-color 要反过来做 (先找大块再取补, 而不是直接找"该反色的格"):
  //   白底黑字里字与字之间的白缝若被单独识别成区块, 会产生碎裂掩码; 先找大面积彩色/深色块
  //   再取补, 得到的是「大块连续」的反色区域。
  //
  //   面积门的语义 = 「小块跟随邻域多数」: 面积不足的特征块**不进** big 表, 于是 carve-color 里
  //   它们跟着多数走(被反色), carve-light 里也跟多数走(不被反色)。不需要单独再写一遍跟随逻辑。
  export function regionCarve(cells, gw, gh, opts) {
    const o = opts || REGION_DEFAULTS;
    const ratio = regionCoverage(cells);
    const polarity = ratio > 0.5 ? 'carve-color' : 'carve-light';
    const minArea = Math.max(1, Math.round(o.minAreaRatio * gw * gh));

    // 特征集 F —— **形态学必须施加在"要被连通域分析的那个集合"上**, 而不是笼统地施加在 cells 上。
    //   carve-color 分析的是「非浅色」集, carve-light 分析的是「浅色」集。
    //   (初版把 close→open 施加在 cells 上: 对 carve-light 恰好等价, 对 carve-color 是**反的** ——
    //    open 侵蚀浅色集反而制造出更多非浅色格, 等于把噪点喂给面积门。)
    const F = new Uint8Array(cells.length);
    if (polarity === 'carve-color') {
      for (let i = 0; i < F.length; i++) F[i] = cells[i] ? 0 : 1;
    } else {
      for (let i = 0; i < F.length; i++) F[i] = cells[i] ? 1 : 0;
    }

    // **先开后闭** (2026-09-25 用户裁决, implement.md 偏离 5): 开运算(去细碎/细线) → 闭运算(填小洞)。
    //   顺序不可颠倒的原因, 实测教训 (原设计写的是「先闭后开」, 是错的):
    //   闭运算的第一步是**膨胀**, 它会把行距 ≤2 格的多条 1 格厚文字带合并成一条实心带,
    //   之后的开运算只能腐蚀不能拆开 —— 结果是「白底黑字整片文字区」被当成一个大特征块抠掉,
    //   文字保持原色 → 整图反色后白字印在白底上(实为深底) → **文字消失**。
    //   实测数据: 16×16 网格, 5 条 1 格厚文字带 → 先闭后开被抠 60/60; 先开后闭被抠 0/60。
    //   先开后闭还让下面那句「厚度门挡细笔划」**真的成立** (先闭后开时它只是注释里的一厢情愿):
    const work = regionClose(regionOpen(F, gw, gh), gw, gh);

    const big = new Uint8Array(cells.length);
    const comps = regionComponents(work, 1, gw, gh);
    for (let c = 0; c < comps.length; c++) {
      if (comps[c].area < minArea) continue;
      const idx = comps[c].idx;
      for (let k = 0; k < idx.length; k++) big[idx[k]] = 1;
    }

    // 贴边浅色外框保活 (carve-light): 深色主体四周 1 格厚的浅色留白在粗网格下会被 3×3 regionOpen 腐蚀清零;
    // 若原始浅色集存在接触 ≥3 条图边且外缘覆盖 ≥45% 的连续外框, 保留其进入 GPU 逐像素抠图。
    if (polarity === 'carve-light' && gw >= 4 && gh >= 4) {
      const perimTotal = 2 * gw + 2 * gh - 4;
      const rawComps = regionComponents(F, 1, gw, gh);
      for (let c = 0; c < rawComps.length; c++) {
        const comp = rawComps[c];
        if (comp.area < minArea) continue;
        let perimHits = 0;
        let topCnt = 0;
        let bottomCnt = 0;
        let leftCnt = 0;
        let rightCnt = 0;
        for (let k = 0; k < comp.idx.length; k++) {
          const i = comp.idx[k];
          const x = i % gw;
          const y = (i / gw) | 0;
          const onT = y === 0;
          const onB = y === gh - 1;
          const onL = x === 0;
          const onR = x === gw - 1;
          if (onT || onB || onL || onR) perimHits++;
          if (onT) topCnt++;
          if (onB) bottomCnt++;
          if (onL) leftCnt++;
          if (onR) rightCnt++;
        }
        const edgesTouched = (topCnt >= 2 ? 1 : 0) + (bottomCnt >= 2 ? 1 : 0) + (leftCnt >= 2 ? 1 : 0) + (rightCnt >= 2 ? 1 : 0);
        if (edgesTouched >= 3 && perimHits / perimTotal >= 0.45) {
          for (let k = 0; k < comp.idx.length; k++) big[comp.idx[k]] = 1;
        }
      }
    }

    // 保人像判定门禁:
    //   1) 极亮无暗部暖底页 (rawBrightRatio >= 0.85 且 darkRatio <= 0.06, 如米白/暖纸 UI 截图) 不是满画幅人像;
    //   2) 真实人像主体需具备一定比例且连续的肤色连通块 (skinRatio >= 0.04 且最大连续肤色块 >= 4 格),
    //      防止 B 站桌面截图等多卡片页中零散小封面里的小人脸误触发外缘洪泛(只反外圈、文字糊掉)。
    const isUltraBrightPage = (typeof o.rawBrightRatio === 'number' && typeof o.darkRatio === 'number'
      && o.rawBrightRatio >= 0.85 && o.darkRatio <= 0.06);
    let hasPortrait = false;
    if (!isUltraBrightPage && o.portraitProtect && o.skinCells && o.skinCount > 0 && o.skinCells.length === cells.length) {
      const skinRatio = o.skinCount / Math.max(1, cells.length);
      if (skinRatio >= 0.04) {
        const skinComps = regionComponents(o.skinCells, 1, gw, gh);
        let maxSkinArea = 0;
        for (let sc = 0; sc < skinComps.length; sc++) {
          if (skinComps[sc].area > maxSkinArea) maxSkinArea = skinComps[sc].area;
        }
        const minSkinBlob = Math.max(2, Math.round(0.015 * gw * gh));
        hasPortrait = maxSkinArea >= minSkinBlob;
      }
    }

    // 多卡片 UI / 网页截图直通整图反色门禁 (carve-color 且非人像):
    //   如 B 站桌面截图: 浅色页面底上分布多张中小尺寸暗/彩封面卡片, 无单一巨幅照片主图。
    //   强行精细抠图会令 192x192 引导图过渡带糊掉小字且仅反外圈; 退回整图 CSS 反色可保持 100% 原生清晰度。
    if (polarity === 'carve-color' && !hasPortrait) {
      // 在未闭运算桥接的原始非浅色集 F 上统计独立卡片数量，防止 16x16 闭运算把相邻小封面粘连成一整条
      const rawFg = regionComponents(F, 1, gw, gh);
      let rawCardCount = 0;
      let maxRawArea = 0;
      for (let c = 0; c < rawFg.length; c++) {
        if (rawFg[c].area < minArea) continue;
        rawCardCount++;
        if (rawFg[c].area > maxRawArea) maxRawArea = rawFg[c].area;
      }
      const maxRawRatio = maxRawArea / Math.max(1, cells.length);
      if (rawCardCount >= 3 && maxRawRatio < 0.18) {
        big.fill(0);
      }
    }
    if (hasPortrait && polarity === 'carve-color') {
      const rawFgComps = regionComponents(F, 1, gw, gh);
      for (let c = 0; c < rawFgComps.length; c++) {
        const idx = rawFgComps[c].idx;
        let touchesSkin = false;
        for (let k = 0; k < idx.length; k++) {
          if (o.skinCells[idx[k]]) { touchesSkin = true; break; }
        }
        if (touchesSkin) {
          for (let k = 0; k < idx.length; k++) big[idx[k]] = 1;
        }
      }
    }

    const data = new Uint8Array(cells.length);
    if (polarity === 'carve-color') {
      for (let i = 0; i < data.length; i++) data[i] = big[i] ? 0 : 1; // 反色 = 全图 ∖ 大块
    } else {
      for (let i = 0; i < data.length; i++) data[i] = big[i] ? 1 : 0; // 反色 = 只有大块
    }

    // 保人像边界连通背景泛洪: 检测到人像主体时，仅反色与画布外缘连通的外部浅色背景，
    // 主体轮廓内部包裹的眼白、牙齿、白衣领、高光等封闭浅色区自动保持原色。
    if (hasPortrait) {
      const reachable = new Uint8Array(cells.length);
      const q = new Int32Array(cells.length);
      let head = 0;
      let tail = 0;
      for (let y = 0; y < gh; y++) {
        for (let x = 0; x < gw; x++) {
          if (x !== 0 && x !== gw - 1 && y !== 0 && y !== gh - 1) continue;
          const idx = y * gw + x;
          if (data[idx] && !reachable[idx]) {
            reachable[idx] = 1;
            q[tail++] = idx;
          }
        }
      }
      while (head < tail) {
        const i = q[head++];
        const x = i % gw;
        const y = (i / gw) | 0;
        for (let dy = -1; dy <= 1; dy++) {
          const yy = y + dy;
          if (yy < 0 || yy >= gh) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx;
            if (xx < 0 || xx >= gw) continue;
            const j = yy * gw + xx;
            if (data[j] && !reachable[j]) {
              reachable[j] = 1;
              q[tail++] = j;
            }
          }
        }
      }
      for (let i = 0; i < data.length; i++) {
        if (data[i] && !reachable[i]) data[i] = 0;
      }

      // 人像纯浅底背景门禁 (与 WebGL filterPortraitBorderLightMask 同构):
      // 仅当外缘存在环绕主体的开放浅底(周长 >= 42%、>=3 边 >=25% 或对向双边 >=45%、>=2 角为浅底)才保留局部反色，
      // 满画幅插画/CG/摄影(单侧白发、白衣、亮缝)直接判无浅底并整图保持原色。
      const perimTotal = Math.max(1, 2 * gw + 2 * gh - 4);
      let topCnt = 0, botCnt = 0, leftCnt = 0, rightCnt = 0, perimHits = 0;
      for (let x = 0; x < gw; x++) {
        if (data[x]) { topCnt++; perimHits++; }
        if (data[(gh - 1) * gw + x]) { botCnt++; perimHits++; }
      }
      for (let y = 1; y < gh - 1; y++) {
        if (data[y * gw]) { leftCnt++; perimHits++; }
        if (data[y * gw + (gw - 1)]) { rightCnt++; perimHits++; }
      }
      if (data[0]) leftCnt++;
      if (data[(gh - 1) * gw]) leftCnt++;
      if (data[gw - 1]) rightCnt++;
      if (data[gh * gw - 1]) rightCnt++;
      const topR = topCnt / gw;
      const botR = botCnt / gw;
      const leftR = leftCnt / gh;
      const rightR = rightCnt / gh;
      const perimR = perimHits / perimTotal;
      const edgesStrong = (topR >= 0.25 ? 1 : 0) + (botR >= 0.25 ? 1 : 0) + (leftR >= 0.25 ? 1 : 0) + (rightR >= 0.25 ? 1 : 0);
      const oppEdges = (leftR >= 0.45 && rightR >= 0.45) || (topR >= 0.45 && botR >= 0.45);
      const corners = (data[0] ? 1 : 0) + (data[gw - 1] ? 1 : 0) + (data[(gh - 1) * gw] ? 1 : 0) + (data[gh * gw - 1] ? 1 : 0);
      const hasBackdrop = perimR >= 0.42 && (edgesStrong >= 3 || oppEdges) && corners >= 2;
      if (!hasBackdrop) {
        data.fill(0);
        return { data: data, polarity: polarity, minArea: minArea, feature: F, portraitNoBackdrop: true };
      }
    }

    return { data: data, polarity: polarity, minArea: minArea, feature: F, portraitNoBackdrop: false };
  }

  // ---- 表达选择 (契约 §6 / R6) ----

  // 精确矩形铺满: 用 ≤ kMax 个**互不相交**的矩形把 set 恰好铺满 (并集 === set, 一格不多不少)。
  //   返回矩形数组 [{x,y,w,h}] (格坐标) 或 null (铺不出来 / 超预算)。
  //
  //   为什么必须**互不相交**: 消费方用 clip-path 的多边形 / mask-image 的矩形叠加渲染,
  //   重叠子路径在 nonzero 与 evenodd 两种填充规则下语义分叉 (可能互相抵消), 互不相交就没有二义性。
  //   为什么必须**精确**: R6 的 AC 要求「两种表达在同一掩码上的渲染结果像素级等价」, 而
  //   design §6 原稿的「面积偏差 < 2% 容差即认为等价」是**近似**——近似不可能像素级等价,
  //   二者只能取一。取 PRD 的 AC, 故本实现只做精确分解 (见 implement.md 偏离 8)。
  //
  //   算法 (为什么枢轴一定是矩形左上角): 每次取**行主序第一个未覆盖格**作枢轴。因为:
  //   ① 矩形不含 set 外的格 (精确); ② 互不相交 (已覆盖的格不能再进新矩形);
  //   ③ 行主序在枢轴之前的格要么已覆盖, 要么本来就不在 set 内。
  //   若矩形左上角在枢轴左边 (同一行) → 必然含枢轴左侧那个格 → 它已覆盖 → 违反 ②;
  //   若在枢轴上方 (更早的行) → 整行都在枢轴之前 → 同为已覆盖 → 违反 ②。
  //   故左上角 === 枢轴本身, 候选集只剩「以枢轴为左上、完全落在 set 内的所有矩形」。
  //   深度上限 kMax (默认 3) + 「剩余格数 / 单矩形最大面积」下界剪枝, 网格 ≤1024 格下开销可忽略。
  export function regionRectsExact(set, gw, gh, kMax, budget) {
    let remaining = 0;
    for (let i = 0; i < set.length; i++) { if (set[i]) remaining++; }
    if (remaining === 0) return [];
    if (kMax <= 0) return null;

    const pending = Uint8Array.from(set); // 尚未被铺满的目标格
    const rects = [];
    const nodes = { n: 0 };
    const nodeMax = budget || REGION_RECT_NODE_BUDGET;

    function fill(x, y, w, h, val) {
      for (let yy = y; yy < y + h; yy++) {
        const row = yy * gw;
        for (let xx = x; xx < x + w; xx++) pending[row + xx] = val;
      }
    }

    function solve(left) {
      if (left === 0) return true;
      if (rects.length >= kMax) return false;
      if (++nodes.n > nodeMax) return false;

      let pivot = -1;
      for (let i = 0; i < pending.length; i++) { if (pending[i]) { pivot = i; break; } }
      if (pivot < 0) return true;
      const x0 = pivot % gw;
      const y0 = (pivot / gw) | 0;

      // 枚举以枢轴为左上的候选矩形: width[h-1] = 前 h 行都成立的连续宽度
      const width = [];
      const cand = [];
      let maxArea = 0;
      for (let h = 1; y0 + h <= gh; h++) {
        const row = (y0 + h - 1) * gw;
        let w = 0;
        while (x0 + w < gw && pending[row + x0 + w]) w++;
        if (w === 0) break;
        const limit = h === 1 ? w : Math.min(width[h - 2], w);
        width[h - 1] = limit;
        for (let ww = limit; ww >= 1; ww--) { // 大矩形优先: 更早得到少矩形的解
          const area = ww * h;
          if (area > maxArea) maxArea = area;
          cand.push([ww, h, area]);
        }
      }
      if (!cand.length) return false;

      // 下界剪枝: 就算每次都用上最大矩形也铺不完 → 直接失败
      const slots = kMax - rects.length;
      if (Math.ceil(left / maxArea) > slots) return false;

      cand.sort(function (a, b) { return b[2] - a[2]; });
      for (let c = 0; c < cand.length; c++) {
        const w = cand[c][0];
        const h = cand[c][1];
        fill(x0, y0, w, h, 0);
        rects.push({ x: x0, y: y0, w: w, h: h });
        if (solve(left - w * h)) return true;
        rects.pop();
        fill(x0, y0, w, h, 1);
        if (nodes.n > nodeMax) return false;
      }
      return false;
    }

    return solve(remaining) ? rects : null;
  }

  // 掩码 → 渲染就绪表达 (契约 §6 / R6 / 不变量 I7·I8)。
  //   优先试**少数侧** (覆盖率高 → 洞式 holes; 低 → 孤岛式 islands), 失败再试另一侧;
  //   两侧都铺不出来才落位图。这样「整图反色 + 挖一个洞」与「深底 + 圈一块孤岛」都能走矢量快路径,
  //   消费方不需要分支 (只读 expr.kind)。
  export function deriveRegionExpr(data, gw, gh, opts) {
    const o = opts || REGION_DEFAULTS;
    const gwv = Math.max(1, Math.round(gw || o.gridN));
    const ghv = Math.max(1, Math.round(gh || gwv));
    const cov = regionCoverage(data);
    // 全反 / 全不反 都能用**零个**矩形精确表达 → 走矢量快路径, 省一次位图解码
    if (cov === 1) return { kind: 'holes', holes: [] };
    if (cov === 0) return { kind: 'islands', polys: [] };

    const kMax = Math.max(0, Math.round(o.kRects != null ? o.kRects : REGION_DEFAULTS.kRects));
    const firstHoles = cov >= 0.5;
    for (let pass = 0; pass < 2; pass++) {
      const wantHoles = pass === 0 ? firstHoles : !firstHoles;
      const set = new Uint8Array(data.length);
      for (let i = 0; i < data.length; i++) {
        set[i] = wantHoles ? (data[i] ? 0 : 1) : (data[i] ? 1 : 0);
      }
      const rects = regionRectsExact(set, gwv, ghv, kMax, o.rectBudget);
      if (rects) {
        // 归一化 0~1 (契约 §3: 与渲染尺寸无关, 供 objectBoundingBox 口径消费)
        const norm = [];
        for (let r = 0; r < rects.length; r++) {
          const q = rects[r];
          norm.push({ x: q.x / gwv, y: q.y / ghv, w: q.w / gwv, h: q.h / ghv });
        }
        return wantHoles ? { kind: 'holes', holes: norm } : { kind: 'islands', polys: norm };
      }
    }

    const bytes = new Uint8Array(data.length);
    for (let i = 0; i < data.length; i++) bytes[i] = data[i] ? 255 : 0;
    return { kind: 'bitmap', bytes: bytes };
  }

  // 构造 RegionMask —— **唯一构造入口**。
  //   data 是权威数据; coverage 与 expr 一律由 data 派生 (调用方不得自己算, 否则 I6/I8 会漂)。
  //   source 语义:
  //     'whole'    整图反色   → data 全 1
  //     'none'     不反色     → data 全 0
  //     'region'   走完分割   → 必须传入 data, 且 coverage 落在 (0,1) 开区间
  //     'degraded' 读不到像素 → 退化为整图结论 + degrade.reason (必填)
  export function makeRegionMask(opts) {
    const o = opts || {};
    const gw = Math.max(1, Math.round(o.gw || REGION_DEFAULTS.gridN));
    const gh = Math.max(1, Math.round(o.gh || gw));
    const source = REGION_SOURCES[o.source] ? o.source : 'region';

    let data;
    if (o.data && o.data.length === gw * gh) {
      data = Uint8Array.from(o.data);
    } else {
      data = new Uint8Array(gw * gh);
      if (source === 'whole') data.fill(1);
    }

    let degrade = (o.degrade && typeof o.degrade === 'object')
      ? { reason: String(o.degrade.reason || 'unknown') }
      : null;
    // I4: degraded 必须带原因, 缺失时补一个显式的 'unknown' 而不是静默放行
    if (source === 'degraded' && !degrade) degrade = { reason: 'unknown' };

    return {
      v: REGION_MASK_VERSION,
      key: String(o.key || ''),
      gw: gw,
      gh: gh,
      data: data,
      coverage: regionCoverage(data),
      polarity: o.polarity === 'carve-light' ? 'carve-light' : 'carve-color',
      source: source,
      degrade: degrade,
      rawLight: o.rawLight || null,
      expr: o.expr || deriveRegionExpr(data, gw, gh, o.exprOpts),
    };
  }

  // 契约校验 —— 覆盖 design §3.1 的 I0~I7。返回 { ok, errors[] }。
  //   v6-2 / v6-3 消费任何掩码前必须先过这一道 (防契约漂移), 不通过即按降级处理。
  export function validateRegionMask(m) {
    const errs = [];
    if (!m || typeof m !== 'object') return { ok: false, errors: ['mask 不是对象'] };
    if (m.v !== REGION_MASK_VERSION) errs.push('I0 契约版本不符: ' + m.v);
    if (!REGION_SOURCES[m.source]) errs.push('I0 source 非法: ' + m.source);
    const gw = m.gw;
    const gh = m.gh;
    if (!Number.isInteger(gw) || !Number.isInteger(gh) || gw <= 0 || gh <= 0) {
      errs.push('I1 网格尺寸非法: ' + gw + 'x' + gh);
    } else if (!(m.data instanceof Uint8Array) || m.data.length !== gw * gh) {
      errs.push('I1 data 长度不等于 gw*gh');
    }
    if (errs.length) return { ok: false, errors: errs };

    const cov = regionCoverage(m.data);
    if (Math.abs(cov - m.coverage) > 1e-9) errs.push('I6 coverage 与 data 不一致');
    if (m.source === 'whole' && cov !== 1) errs.push('I2 whole 要求 data 全 1');
    if (m.source === 'none' && cov !== 0) errs.push('I3 none 要求 data 全 0');
    if (m.source === 'degraded' && !m.degrade) errs.push('I4 degraded 必须带 degrade');
    if (m.source === 'region') {
      if (m.degrade !== null) errs.push('I5 region 不得带 degrade');
      if (!(cov > 0 && cov < 1)) errs.push('I5 region 要求 coverage ∈ (0,1)');
    }
    if (!m.expr || !m.expr.kind) errs.push('I7 expr 缺失');
    else {
      // I7 / I8: 矢量表达必须与 data 严格互译 (矩形并集 === 目标集合, 互不相交)。
      //   这一条是「两种表达渲染结果像素级等价」的**可证明前提** —— 若矢量与 data 已经不一致,
      //   下游再怎么渲染都不可能等价。校验成本 O(格数) ≤ 1024, 消费方每次挂掩码前都跑得起。
      const kind = m.expr.kind;
      if (kind === 'holes' || kind === 'islands') {
        const rects = kind === 'holes' ? m.expr.holes : m.expr.polys;
        if (!Array.isArray(rects)) {
          errs.push('I7 矢量表达缺矩形数组');
        } else {
          const cover = new Uint8Array(m.data.length);
          for (let r = 0; r < rects.length; r++) {
            const q = rects[r];
            if (!q || typeof q.x !== 'number' || typeof q.y !== 'number'
              || typeof q.w !== 'number' || typeof q.h !== 'number'
              || !isFinite(q.x) || !isFinite(q.y) || !isFinite(q.w) || !isFinite(q.h)
              || q.w <= 0 || q.h <= 0) { errs.push('I7 矩形字段非法: ' + r); break; }
            const x0 = Math.round(q.x * gw);
            const y0 = Math.round(q.y * gh);
            const x1 = x0 + Math.round(q.w * gw);
            const y1 = y0 + Math.round(q.h * gh);
            if (x0 < 0 || y0 < 0 || x1 > gw || y1 > gh) { errs.push('I7 矩形越界: ' + r); break; }
            for (let yy = y0; yy < y1; yy++) {
              for (let xx = x0; xx < x1; xx++) {
                const j = yy * gw + xx;
                if (cover[j]) { errs.push('I7 矩形重叠: ' + r); yy = y1; break; }
                cover[j] = 1;
              }
            }
            if (errs.length) break;
          }
          if (!errs.length) {
            // 目标集合: holes = 保持原色的格 (data 的补集), islands = 反色的格 (data 本身)
            for (let i = 0; i < cover.length; i++) {
              const want = (kind === 'holes') ? (m.data[i] ? 0 : 1) : (m.data[i] ? 1 : 0);
              if (cover[i] !== want) { errs.push('I8 矢量表达与 data 不一致 (第 ' + i + ' 格)'); break; }
            }
          }
        }
      } else if (kind === 'bitmap') {
        if (!(m.expr.bytes instanceof Uint8Array) || m.expr.bytes.length !== gw * gh) {
          errs.push('I7 位图长度不等于 gw*gh');
        }
      } else {
        errs.push('I7 未知的 expr.kind: ' + kind);
      }
    }
    return { ok: errs.length === 0, errors: errs };
  }

  // 区域分割主入口 —— **纯函数** (无副作用、同输入同输出; v6-2 的帧间沿用依赖这一点)。
  //   grid: { gw, gh, cellLight: Uint8Array(逐格 lightLike 0/1), ratio: 整图 lightLike 占比 }
  //         传 null 表示读不到像素 (跨域 / 解码失败)。
  //   已落地: 读不到像素的降级 + 门 1 + 分区判定(形态学/连通域/面积门/默认方向) + 门 2
  //   + 表达选择 (deriveRegionExpr: ≤K 个矩形精确分解优先走 holes/islands 矢量快路径, 超限回退 bitmap)。
  export function buildRegionMask(grid, opts) {
    const o = Object.assign({}, REGION_DEFAULTS, opts || {});
    const key = String((opts && opts.key) || '');

    // 读不到像素 → degraded, 由消费方退化为整图判定
    //   (设计 §10: 判定失败必放行, 绝不「拿不到像素就乱挂掩码」)
    //   具体原因由调用侧给 (taint / decode / cross-origin / no-pixels / budget); 缺省 no-pixels
    //   —— 原因只是**标注**, 不改变「退化为整图」这条行为。
    if (!grid || !grid.cellLight || !grid.cellLight.length) {
      return makeRegionMask({
        key: key, gw: o.gridN, gh: o.gridN, source: 'degraded',
        degrade: { reason: o.degradeReason || 'no-pixels' },
      });
    }

    const gw = grid.gw || o.gridN;
    const gh = grid.gh || gw;
    const ratio = (typeof grid.ratio === 'number' && !isNaN(grid.ratio))
      ? grid.ratio
      : regionCoverage(grid.cellLight);

    const opaqueDenom = (typeof grid.opaque === 'number' && grid.opaque > 0) ? grid.opaque : grid.cellLight.length;
    const rawBrightRatio = (typeof grid.rawBrightCount === 'number' && opaqueDenom > 0) ? (grid.rawBrightCount / opaqueDenom) : null;
    const darkRatio = (typeof grid.darkCount === 'number' && opaqueDenom > 0) ? (grid.darkCount / opaqueDenom) : null;
    // 极亮无暗部暖底页 (如暖米白/纸底 UI 图): 即使暖色被肤色规则误碰也直接走整图反色, 绝不误判为无浅底人像
    if (rawBrightRatio !== null && darkRatio !== null && rawBrightRatio >= 0.85 && darkRatio <= 0.06) {
      return makeRegionMask({ key: key, gw: gw, gh: gh, source: 'whole' });
    }

    // 门 1 (进分割前): 整图高度一致 → 直接退化为整图, **零分割开销**
    if (ratio >= o.wholeRatioHigh || ratio <= o.wholeRatioLow) {
      return makeRegionMask({ key: key, gw: gw, gh: gh, source: ratio >= o.wholeRatioHigh ? 'whole' : 'none' });
    }

    // 分区判定 (形态学 + 连通域 + 面积门 + 默认方向 + 可选保人像)
    const extraOpts: any = {};
    if (grid.skinCells && grid.skinCount > 0) { extraOpts.skinCells = grid.skinCells; extraOpts.skinCount = grid.skinCount; }
    if (rawBrightRatio !== null) extraOpts.rawBrightRatio = rawBrightRatio;
    if (darkRatio !== null) extraOpts.darkRatio = darkRatio;
    const carveOpts = Object.keys(extraOpts).length ? Object.assign({}, o, extraOpts) : o;
    const carved = regionCarve(grid.cellLight, gw, gh, carveOpts);

    // 门 2 (分割后): 抠除量退到两端 → 退回整图, **连掩码层都不产出**。
    //   阈值**独立于门 1** (默认 0.97 / 0.03, 见 REGION_DEFAULTS 的注释与 implement.md 偏离 7):
    //   门 1 量的是「整图有多单色」, 门 2 量的是「抠掉了多少」—— 两者不是同一个量, 不该共用 0.90。
    const cov = regionCoverage(carved.data);
    if (cov >= o.segmentRatioHigh || cov <= o.segmentRatioLow) {
      const mOut: any = makeRegionMask({ key: key, gw: gw, gh: gh, source: cov >= o.segmentRatioHigh ? 'whole' : 'none' });
      if (carved.portraitNoBackdrop) mOut.portraitNoBackdrop = true;
      return mOut;
    }

    // 两道门之间 → 真正的区域掩码。coverage 必然落在 (segmentRatioLow, segmentRatioHigh) 开区间,
    //   而它必然 ⊂ (0,1), 满足不变量 I5。
    return makeRegionMask({
      key: key, gw: gw, gh: gh, source: 'region',
      polarity: carved.polarity, data: carved.data,
      // 表达选择的参数 (K 值等) 走**同一份合并后的 opts** —— 这样 state.regionKRects 才能真正生效
      exprOpts: o,
      rawLight: grid.cellLight,
    });
  }

  // ---- 掩码缓存 (契约 §8 / R8) ----
  //   键 = `${host}|${selectorStem}|${nw}x${nh}`: host 复用现有 profileKey() (站点/配置维度),
  //   stem 复用 selectorStem() (元素词干) —— **不新建键体系**; 尺寸用**固有**尺寸
  //   (naturalWidth/Height) 而非 clientWidth/Height: 归一化掩码走 objectBoundingBox 口径,
  //   与渲染尺寸无关, 用固有尺寸才不会因布局变化抖动/击穿缓存。
  //   LRU 上限 200, 对齐 ImageFxEngine.lruMax 的既有先例。
  //   淘汰**不需要 revoke**: 本片不产出 blob URL (位图表达是字节数组, 编码与对象 URL 属 v6-2);
  //   若 v6-2 起缓存里出现 blobUrl, 必须按 design §8 补 pendingRevoke (留待 v6-2)。
  //   失效: 参数/阈值变更经 clearCacheAndRescan 统一清空 (见那里的 regionCacheClear())。
  export const REGION_CACHE_MAX = 200;
  export const regionCache = new Map();   // key → RegionMask (Map 插入序即 LRU 序)
  const regionSession = {          // 本会话实时诊断量 (「面板只读诊断行」的数据源)
    segmented: 0,                  // 真正执行了分区判定的次数 (过门 1)
    buildMs: 0,                    // 掩码构建累计耗时 (含门 1 直接退出的廉价情形)
    hits: 0,
    misses: 0,
    evictions: 0,
    byReason: {},                  // 降级次数, 按 degrade.reason 分别计
  };

  const regionNow = () => ((typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now());

  export function regionMaskKey(host, stem, nw, nh) {
    return String(host || '') + '|' + String(stem || '') + '|'
      + Math.round(nw || 0) + 'x' + Math.round(nh || 0);
  }

  export function regionCacheClear() {
    regionCache.clear();
    regionBySrc.clear();
  }

  // 定点失效一个键 (重算调度必须先失效再重算, 否则会命中旧值 —— 那正是"沿用"的语义)
  export function regionCacheDelete(key) {
    if (!key) return false;
    return regionCache.delete(String(key));
  }

  // 降级原因 → StatsManager 计数键 (固定键集, 不动态拼名 —— 对齐 freshCounters 的既有约定)
  const REGION_DEGRADE_COUNTERS = {
    taint: 'regionDegradeTaint',
    decode: 'regionDegradeDecode',
    'cross-origin': 'regionDegradeCrossOrigin',
    'no-pixels': 'regionDegradeNoPixels',
    budget: 'regionDegradeBudget',
    unknown: 'regionDegradeUnknown',
  };

  // 掩码取用入口 (薄外壳, **唯一**该被调用点使用的一层)。分工:
  //   buildRegionMask 保持**纯函数** (design §7 要求 v6-2 的帧间调度可安全复用同一份输入),
  //   一切副作用 —— 缓存读写、计数、计时 —— 全部收在这里。
  //   为什么缓存放在这里而不是 buildRegionMask 里面: 纯函数里做缓存会让「同输入同输出」
  //   变成「同输入同输出(首次)」, 破坏 v6-2 依赖的可重放性。
  export function regionMaskTake(grid, opts) {
    // 与 buildRegionMask 同一套默认值 —— 门限判定 (下面数 regionSegmented) 必须与内核一致,
    //   否则「过门 1」的判定会用 undefined 比较而恒为 false, 计数静默失效。
    //   用户可调项从这里注入 state (R9: 网格粒度 / 面积门 / 矢量 K 值都可读写):
    //   内核读的是 opts, state 是**唯一**来源 —— 面板 (v6-4) 只需改 state 就能生效。
    const strengthProf = resolveInvertStrengthProfile(state.invertStrength);
    const baseMinArea = state.regionMinAreaRatio != null ? state.regionMinAreaRatio : REGION_DEFAULTS.minAreaRatio;
    const effMinArea = (strengthProf.id === 'enhanced' || strengthProf.id === 'aggressive')
      ? Math.min(baseMinArea, strengthProf.minAreaRatio)
      : (strengthProf.id === 'conservative' ? Math.max(baseMinArea, strengthProf.minAreaRatio) : baseMinArea);
    const o = Object.assign({}, REGION_DEFAULTS, {
      gridN: state.regionGridN != null ? state.regionGridN : REGION_DEFAULTS.gridN,
      portraitProtect: state.portraitProtect !== false,
      invertStrength: strengthProf.id,
      minAreaRatio: effMinArea,
      kRects: state.regionKRects != null ? state.regionKRects : REGION_DEFAULTS.kRects,
    }, opts || {});
    const key = String(o.key || '');
    if (key) {
      const hit = regionCache.get(key);
      if (hit) {
        regionCache.delete(key);      // LRU 提升
        regionCache.set(key, hit);
        regionSession.hits++;
        StatsManager.count('regionCacheHits');
        return hit;
      }
    }
    regionSession.misses++;
    StatsManager.count('regionCacheMisses');

    const t0 = regionNow();
    let mask = buildRegionMask(grid, o);
    const elapsed = regionNow() - t0;
    regionSession.buildMs += elapsed;

    // 预算门 (design §10 的 budget 行): 正确但**太慢**的分割不许拖住调用方 → 退化为整图判定。
    //   这是内部安全阀 (不是用户参数), 默认 16ms —— 正常图在 16×16 网格上远低于此值。
    //   本片不渲染, 此举的可见后果只是计数与来源标签; 但它把这条路径**接通并可观测**,
    //   v6-2 挂掩码层时不会第一次遇到它。
    if (mask.source === 'region' && elapsed > (o.buildBudgetMs != null ? o.buildBudgetMs : REGION_BUILD_BUDGET_MS)) {
      mask = makeRegionMask({ key: key, gw: mask.gw, gh: mask.gh, source: 'degraded', degrade: { reason: 'budget' } });
    }

    // 过门 1 = 真的执行了分区判定 (无论门 2 最终是否把它退回整图)
    const cells = grid && grid.cellLight;
    if (cells && cells.length) {
      const ratio = (typeof grid.ratio === 'number' && !isNaN(grid.ratio))
        ? grid.ratio
        : regionCoverage(cells);
      if (ratio < o.wholeRatioHigh && ratio > o.wholeRatioLow) {
        regionSession.segmented++;
        StatsManager.count('regionSegmented');
      }
    }
    if (mask.source === 'whole') StatsManager.count('regionWhole');
    else if (mask.source === 'none') StatsManager.count('regionNone');
    if (mask.source === 'degraded') {
      const why = (mask.degrade && mask.degrade.reason) || 'unknown';
      regionSession.byReason[why] = (regionSession.byReason[why] || 0) + 1;
      StatsManager.count(REGION_DEGRADE_COUNTERS[why] || REGION_DEGRADE_COUNTERS.unknown);
    }

    // degraded **不写缓存**: 失败多半是暂时的 (下一轮解码可能成功), 把失败锁进缓存会让它一直失败。
    //   这同时保证「跨域失败页」不会污染同键的成功路径 (bench 里那条零掩码断言的另一半)。
    if (key && mask.source !== 'degraded') {
      regionCache.set(key, mask);
      while (regionCache.size > REGION_CACHE_MAX) {
        regionCache.delete(regionCache.keys().next().value);
        regionSession.evictions++;
        StatsManager.count('regionCacheEvictions');
      }
    }
    return mask;
  }

  // 只读诊断快照 (PRD R9 的「面板只读诊断行」数据源; 渲染属 v6-4 的 UI 重建)。
  //   只读、无副作用 —— 面板每次展开现算, 不引入新的持久化字段。
  export function regionDiagnostics() {
    const total = regionSession.hits + regionSession.misses;
    return {
      segmented: regionSession.segmented,
      avgMs: regionSession.segmented ? regionSession.buildMs / regionSession.segmented : 0,
      degrade: Object.assign({}, regionSession.byReason),
      cacheHitRate: total ? regionSession.hits / total : 0,
      cacheSize: regionCache.size,
      hits: regionSession.hits,
      misses: regionSession.misses,
      evictions: regionSession.evictions,
    };
  }

  // ---- 与 Action Registry 的接缝 (design §9 / 阶段 6) ----

  // 区域掩码的键: `${host}|${元素词干}|${固有尺寸}` (design §8)。
  //   元素侧**只读固有尺寸属性**, 不碰 getComputedStyle / 布局查询 —— 区域判定不进热路径。
  export function regionMaskKeyFor(el) {
    let nw = 0;
    let nh = 0;
    let stem = '';
    let srcTag = '';
    try {
      nw = (el && (el.naturalWidth || el.videoWidth || el.width)) || 0;
      nh = (el && (el.naturalHeight || el.videoHeight || el.height)) || 0;
    } catch (e) { /* ignore */ }
    try { stem = selectorStem(el); } catch (e) { stem = ''; }
    // 0.7.2-rc.2 必须纳入图片/视频真实 src 哈希，防止同尺寸/同类名列表封面 (如 B 站推荐流 336x190 卡片) 共享同一张缓存掩码
    try {
      const rawSrc = el && (el.currentSrc || el.src || (typeof el.getAttribute === 'function' && el.getAttribute('src')) || '');
      if (rawSrc) {
        let h = 2166136261;
        const s = String(rawSrc);
        for (let i = 0; i < s.length; i++) {
          h ^= s.charCodeAt(i);
          h = Math.imul(h, 16777619) >>> 0;
        }
        srcTag = '#' + h.toString(36);
      }
    } catch (e) { /* ignore */ }
    return regionMaskKey(profileKey(), stem + srcTag, nw, nh);
  }

  // 元素 → 掩码的直接关联。**为什么需要它**: 渲染层要用"这次判定刚算出来的那份掩码",
  //   而按字符串键 (host|词干|固有尺寸) 重新查表会**漂移** —— 判定时机可能早于图片加载完成,
  //   那时 naturalWidth/Height 还是 0, 键与挂载时机算出来的不同 → 查不到 → 覆盖层静默不挂。
  //   实测踩到 (implement.md 偏离 3): 同一张 SVG 被 object-fit 盒与 transform 祖先包着的那两张
  //   决策为 'region' 却拿不到层。按元素直连就没有这个问题 (WeakMap, 元素消失即自动回收)。
  export const regionByElement = (typeof WeakMap === 'function') ? new WeakMap() : null;
  // src → 掩码。**为什么还需要这一层**: decideImage 的决策是**按 src 复用**的
  //   (decisionBySrc), 同一张图出现在第二个元素上时直接重放结论、不会再算一次网格,
  //   于是"元素直连"和"按字符串键"都查不到那份掩码 → 第二个元素静默不挂层。
  //   实测踩到 (implement.md 偏离 3): 同一张 SVG 被 object-fit 盒 / transform 祖先包着的两张
  //   决策为 'region' 却没有覆盖层。掩码本身只由**图像内容**决定, 与元素无关, 故按 src 直连是成立的。
  export const regionBySrc = new Map();
  const REGION_SRC_MAP_MAX = 200;

  // 区域结论的 reason 决断 —— 接缝的全部内容。
  //   本片**不渲染** (覆盖层属 v6-2), 所以这里的唯一作用是把来源标签从 'pixel' 换成 'region':
  //   反色结论本身与整图路径逐字一致, 用户可见变化为零, 只有在诊断计数与撤销栈里能看到来源。
  //   区域模式关闭 → 直接返回 'pixel', **不进入该分支** (design §9: 关闭时行为与 v5.0.0 一致)。
  //   grid 缺失 (像素结论来自决策缓存) 时**只查表不构建** —— 绝不为了一个标签重算分割,
  //   那会让 decide-once 的缓存快路径凭空变贵。
  //   注意 reason 码不改 SOURCES 表形状: 'region' 只是像素路径内部的一支 (source 仍是 'pixel')。
  export function regionReasonFor(el, grid, src) {
    if (state.regionSegment !== true) return 'pixel';
    const key = regionMaskKeyFor(el);
    const mask = grid ? regionMaskTake(grid, { key: key }) : regionCache.get(key);
    if (mask && regionByElement) {
      // 判定与掩码同时落两份"直连": 元素级 (本次决策) + src 级 (同图的其他元素复用决策时用)
      try { regionByElement.set(el, mask); } catch (e) { /* ignore */ }
      if (src && mask.source === 'region') {
        try {
          regionBySrc.set(String(src), mask);
          while (regionBySrc.size > REGION_SRC_MAP_MAX) {
            regionBySrc.delete(regionBySrc.keys().next().value);
          }
        } catch (e) { /* ignore */ }
      }
    }
    return (mask && mask.source === 'region') ? 'region' : 'pixel';
  }

