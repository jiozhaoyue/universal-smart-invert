import { hexToRgb, INVERT_STRENGTH_PROFILES } from './config-constants.ts';
import { getMediaSrc, relLuminance } from './utils-actions.ts';

  // ==========================================
  // 13. 纯效果变换数学 (R1/R2/R3/R4 —— 全部纯函数, 导出 window.__svi 供单测)
  // ==========================================

  // 单像素变换: 返回 [r,g,b] 或 null (null = 保留原像素)
  // mode: 'invert-full' | 'luma' | 'key' | 'rect' | 'grayscale' | 'sepia' | 'brightness' | 'custom'
  // rect 模式: 坐标边界由循环控制, 命中循环的像素一律全反色
  // 解析反色强度档位 (4 档预设，非法/缺省统一回退出厂调教的 standard 推荐档)
  export function resolveInvertStrengthProfile(strength) {
    const key = String(strength || 'standard');
    const prof = INVERT_STRENGTH_PROFILES[key] || INVERT_STRENGTH_PROFILES.standard;
    return {
      id: prof.id,
      lumCutoff: prof.lumCutoff,
      satCutoff: prof.satCutoff,
      closeRadius: prof.closeRadius,
      minAreaRatio: prof.minAreaRatio,
      protectDim: prof.protectDim,
      cornerRefine: prof.cornerRefine,
    };
  }

  // 保护区高亮软压暗 (Highlight Roll-off): 仅平滑压低 L > 0.55 的亮部，等比缩放 RGB 保持真实色相，暗部主体几乎不动
  export function applyHighlightRollOff(r, g, b, dimStrength) {
    const dim = typeof dimStrength === 'number' && dimStrength > 0 ? Math.min(0.6, dimStrength) : 0;
    if (dim <= 0) return [r, g, b];
    const lum = relLuminance(r, g, b) / 255;
    if (lum <= 0.55) return [r, g, b];
    const t = Math.max(0, Math.min(1, (lum - 0.55) / (0.96 - 0.55)));
    const smooth = t * t * (3 - 2 * t);
    const scale = 1 - dim * smooth;
    return [
      Math.max(0, Math.min(255, Math.round(r * scale))),
      Math.max(0, Math.min(255, Math.round(g * scale))),
      Math.max(0, Math.min(255, Math.round(b * scale))),
    ];
  }

  // 半透明暗色遮罩白底 + 弹窗像素真深色变换 (纯函数，与 WebGL FSH 着色器逐项同构)
  // isModal=true: 抬升深色卡片面 (#222630); isModal=false: 先 ÷scrimScale 去遮罩还原白底，再转深画布并重加暗罩
  export function transformScrimPixel(r, g, b, scrimScale, isModal, hasModal, opts) {
    const o = opts || {};
    const scale = Math.max(0.30, Math.min(0.85, Number(scrimScale) || 0.60));
    const br = typeof o.brightness === 'number' ? o.brightness : 0.92;
    const co = typeof o.contrast === 'number' ? o.contrast : 0.90;
    const sa = typeof o.saturate === 'number' ? o.saturate : 1.0;

    let cr = r / 255;
    let cg = g / 255;
    let cb = b / 255;
    if (!isModal) {
      cr = Math.min(1, cr / scale);
      cg = Math.min(1, cg / scale);
      cb = Math.min(1, cb / scale);
    }

    // 消除低色度灰阶细线的 JPEG 色偏
    const mx = Math.max(cr, cg, cb);
    const mn = Math.min(cr, cg, cb);
    const chroma = mx - mn;
    const lum = 0.2126 * cr + 0.7152 * cg + 0.0722 * cb;
    const ct = Math.max(0, Math.min(1, (chroma - 0.035) / (0.10 - 0.035)));
    const cSmooth = ct * ct * (3 - 2 * ct);
    cr = lum + (cr - lum) * cSmooth;
    cg = lum + (cg - lum) * cSmooth;
    cb = lum + (cb - lum) * cSmooth;

    // 色相保留反转 (与 GLSL mat3 hr 同构)
    const ir = 1 - cr;
    const ig = 1 - cg;
    const ib = 1 - cb;
    let rr = Math.max(0, Math.min(1, -0.574 * ir + 1.430 * ig + 0.144 * ib));
    let gg = Math.max(0, Math.min(1,  0.426 * ir + 0.430 * ig + 0.144 * ib));
    let bb = Math.max(0, Math.min(1,  0.426 * ir + 1.430 * ig - 0.856 * ib));

    if (isModal) {
      rr = rr * 0.80 + 0.125;
      gg = gg * 0.80 + 0.135;
      bb = bb * 0.80 + 0.158;
    } else {
      rr = rr * 0.80 + 0.075;
      gg = gg * 0.80 + 0.082;
      bb = bb * 0.80 + 0.098;
    }

    rr = Math.max(0, Math.min(1, (rr * br - 0.5) * co + 0.5));
    gg = Math.max(0, Math.min(1, (gg * br - 0.5) * co + 0.5));
    bb = Math.max(0, Math.min(1, (bb * br - 0.5) * co + 0.5));
    const il = 0.299 * rr + 0.587 * gg + 0.114 * bb;
    rr = Math.max(0, Math.min(1, il + (rr - il) * sa));
    gg = Math.max(0, Math.min(1, il + (gg - il) * sa));
    bb = Math.max(0, Math.min(1, il + (bb - il) * sa));

    if (!isModal) {
      const darkFactor = hasModal ? 0.54 : 0.96;
      rr *= darkFactor;
      gg *= darkFactor;
      bb *= darkFactor;
    }
    return [
      Math.max(0, Math.min(255, Math.round(rr * 255))),
      Math.max(0, Math.min(255, Math.round(gg * 255))),
      Math.max(0, Math.min(255, Math.round(bb * 255))),
    ];
  }

  // 双域人像/角色肤色像素检测 (覆盖现实全肤色 + 二次元浅粉/蜜桃/腮红肤色，严格排除纯白/灰纸/奶油黄/浅蓝背景)
  export function isPortraitSkinPixel(r, g, b) {
    if (r <= g || r <= b) return false;
    const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
    const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
    // 1) 现实人像通用肤色 (YCbCr + RGB 暖红主导)
    if (r > 95 && g > 40 && b > 20 && (r - g) >= 12 && cb >= 77 && cb <= 127 && cr >= 133 && cr <= 175) {
      return true;
    }
    // 2) 高亮白皙现实肤色 & 二次元/插画浅桃/微红肤色 (排除低饱和米白/奶油纸底如 #f8f0e0/#FAF0E6)
    if (r >= 195 && g >= 150 && b >= 125 && cb >= 92 && cb <= 130 && cr >= 132 && cr <= 162) {
      const mx = r;
      const mn = g < b ? g : b;
      const sat = mx === 0 ? 0 : (mx - mn) / mx;
      if (sat >= 0.105 && sat <= 0.48) {
        if ((r - b) >= 16 && (r - g) >= 11) return true;
        if ((r - g) >= 12 && (r - b) >= 14 && Math.abs(g - b) <= 22) return true;
      }
    }
    return false;
  }

  // WebGL GPU 抠图人像保眼白/内部高光过滤 (192x192 概率图原地形态学开运算 + 边缘连通洪泛 + 测地膨胀重建):
  //   输入 probRgba (RGBA Uint8Array: R=浅色非肤色概率, G=同R, B=暗笔画, A=肤色概率)。
  //   若图内肤色占比低于 minSkinRatio (非人像文档/截图/图表) 直接原样返回 applied=false，零副作用；
  //   若检测到人像，先用边缘钳位腐蚀切断白发/刘海与眼白间的窄缝并消除封闭眼白/牙齿/高光孤岛，
  //   再从画布四边洪泛保留真实开放浅底，最后在原始浅色域内做测地膨胀无白边贴合边缘，
  //   原位更新 probRgba (被排除区域 R=0, G=0, A=0；保留区域 R/G 维持原概率, A=255)。
  export function filterPortraitBorderLightMask(probRgba: Uint8Array, w: number, h: number, opts?: any) {
    const total = w * h;
    if (!probRgba || w <= 0 || h <= 0 || probRgba.length < total * 4) {
      return { applied: false, skinRatio: 0, keptRatio: 1 };
    }
    const o = opts || {};
    const minSkinRatio = typeof o.minSkinRatio === 'number' ? o.minSkinRatio : 0.035;
    const skinThresh = typeof o.skinThreshold === 'number' ? o.skinThreshold : 115;
    const probThresh = typeof o.probThreshold === 'number' ? o.probThreshold : 96;
    const openRadiusBase = typeof o.openRadius === 'number' ? o.openRadius : 4;

    let skinCount = 0;
    for (let i = 0; i < total; i++) {
      if (probRgba[(i << 2) + 3] >= skinThresh) skinCount++;
    }
    const skinRatio = skinCount / total;
    if (skinRatio < minSkinRatio) {
      return { applied: false, backdropOk: false, skinRatio, keptRatio: 1 };
    }

    const light = new Uint8Array(total);
    let lightCount = 0;
    for (let i = 0; i < total; i++) {
      if (probRgba[i << 2] >= probThresh) {
        light[i] = 1;
        lightCount++;
      }
    }
    if (lightCount === 0) {
      for (let i = 0; i < total; i++) {
        const o4 = i << 2;
        probRgba[o4] = 0;
        probRgba[o4 + 1] = 0;
        probRgba[o4 + 3] = 0;
      }
      return { applied: true, backdropOk: false, skinRatio, keptRatio: 0 };
    }

    const rad = Math.max(1, Math.round(openRadiusBase * Math.min(w, h) / 192));

    // 1) 边缘钳位 4-邻域腐蚀 rad 步: 保留接触画布外缘的宽开放浅底，切断窄缝并消去封闭眼白/高光
    let cur = light;
    let next = new Uint8Array(total);
    for (let step = 0; step < rad; step++) {
      for (let y = 0; y < h; y++) {
        const yU = y > 0 ? y - 1 : 0;
        const yD = y + 1 < h ? y + 1 : h - 1;
        const row = y * w;
        const rowU = yU * w;
        const rowD = yD * w;
        for (let x = 0; x < w; x++) {
          const i = row + x;
          if (!cur[i]) { next[i] = 0; continue; }
          const xL = x > 0 ? x - 1 : 0;
          const xR = x + 1 < w ? x + 1 : w - 1;
          next[i] = (cur[rowU + x] && cur[rowD + x] && cur[row + xL] && cur[row + xR]) ? 1 : 0;
        }
      }
      if (step === 0) {
        cur = next;
        if (step + 1 < rad) next = new Uint8Array(total);
      } else {
        const tmp = cur;
        cur = next;
        next = tmp;
      }
    }
    const eroded = cur;

    // 2) 画布四边连通 BFS 洪泛
    const reach = new Uint8Array(total);
    const q = new Int32Array(total);
    let head = 0;
    let tail = 0;
    for (let x = 0; x < w; x++) {
      const top = x;
      if (eroded[top] && !reach[top]) { reach[top] = 1; q[tail++] = top; }
      const bot = (h - 1) * w + x;
      if (eroded[bot] && !reach[bot]) { reach[bot] = 1; q[tail++] = bot; }
    }
    for (let y = 1; y < h - 1; y++) {
      const lft = y * w;
      if (eroded[lft] && !reach[lft]) { reach[lft] = 1; q[tail++] = lft; }
      const rgt = y * w + (w - 1);
      if (eroded[rgt] && !reach[rgt]) { reach[rgt] = 1; q[tail++] = rgt; }
    }
    while (head < tail) {
      const idx = q[head++];
      const x = idx % w;
      const y = (idx / w) | 0;
      if (x > 0) { const j = idx - 1; if (eroded[j] && !reach[j]) { reach[j] = 1; q[tail++] = j; } }
      if (x + 1 < w) { const j = idx + 1; if (eroded[j] && !reach[j]) { reach[j] = 1; q[tail++] = j; } }
      if (y > 0) { const j = idx - w; if (eroded[j] && !reach[j]) { reach[j] = 1; q[tail++] = j; } }
      if (y + 1 < h) { const j = idx + w; if (eroded[j] && !reach[j]) { reach[j] = 1; q[tail++] = j; } }
    }

    // 3) 受限测地膨胀 rad 步 (仅在原始 light 内扩张，恢复开放浅底精准贴边，绝不回渗眼白)
    let rec = reach;
    let recNext = new Uint8Array(total);
    for (let step = 0; step < rad; step++) {
      for (let y = 0; y < h; y++) {
        const yU = y > 0 ? y - 1 : 0;
        const yD = y + 1 < h ? y + 1 : h - 1;
        const row = y * w;
        const rowU = yU * w;
        const rowD = yD * w;
        for (let x = 0; x < w; x++) {
          const i = row + x;
          if (!light[i]) { recNext[i] = 0; continue; }
          if (rec[i]) { recNext[i] = 1; continue; }
          const xL = x > 0 ? x - 1 : 0;
          const xR = x + 1 < w ? x + 1 : w - 1;
          recNext[i] = (rec[rowU + x] || rec[rowD + x] || rec[row + xL] || rec[row + xR]) ? 1 : 0;
        }
      }
      const tmp = rec; rec = recNext; recNext = tmp;
    }

    // 4) 人像纯浅底背景门禁 (Portrait Backdrop Gate):
    //    仅当开放浅色区环绕画布外缘(周长占比 >= 42%、至少 3 边 >= 25% 或对向双边 >= 45%、且至少 2 个角为浅底)时
    //    才判定为「纯白/浅底人像/立绘」允许仅反色背景；满画幅插画/CG/摄影(仅单侧白发/白衣/亮缝)整图保留原色。
    const perimTotal = Math.max(1, 2 * w + 2 * h - 4);
    let topCnt = 0, botCnt = 0, leftCnt = 0, rightCnt = 0, perimHits = 0;
    for (let x = 0; x < w; x++) {
      if (rec[x]) { topCnt++; perimHits++; }
      if (rec[(h - 1) * w + x]) { botCnt++; perimHits++; }
    }
    for (let y = 1; y < h - 1; y++) {
      if (rec[y * w]) { leftCnt++; perimHits++; }
      if (rec[y * w + (w - 1)]) { rightCnt++; perimHits++; }
    }
    if (rec[0]) leftCnt++;
    if (rec[(h - 1) * w]) leftCnt++;
    if (rec[w - 1]) rightCnt++;
    if (rec[h * w - 1]) rightCnt++;

    const topR = topCnt / w;
    const botR = botCnt / w;
    const leftR = leftCnt / h;
    const rightR = rightCnt / h;
    const perimR = perimHits / perimTotal;
    const edgesStrong = (topR >= 0.25 ? 1 : 0) + (botR >= 0.25 ? 1 : 0) + (leftR >= 0.25 ? 1 : 0) + (rightR >= 0.25 ? 1 : 0);
    const oppEdges = (leftR >= 0.45 && rightR >= 0.45) || (topR >= 0.45 && botR >= 0.45);

    const cSize = Math.max(1, Math.round(4 * Math.min(w, h) / 192));
    const cornerHit = (x0: number, y0: number) => {
      let hits = 0, cnt = 0;
      for (let yy = y0; yy < Math.min(h, y0 + cSize); yy++) {
        for (let xx = x0; xx < Math.min(w, x0 + cSize); xx++) {
          cnt++;
          if (rec[yy * w + xx]) hits++;
        }
      }
      return cnt > 0 && hits * 2 >= cnt;
    };
    const corners = (cornerHit(0, 0) ? 1 : 0)
      + (cornerHit(Math.max(0, w - cSize), 0) ? 1 : 0)
      + (cornerHit(0, Math.max(0, h - cSize)) ? 1 : 0)
      + (cornerHit(Math.max(0, w - cSize), Math.max(0, h - cSize)) ? 1 : 0);
    const backdropOk = perimR >= 0.42 && (edgesStrong >= 3 || oppEdges) && corners >= 2;

    if (!backdropOk) {
      for (let i = 0; i < total; i++) {
        const o4 = i << 2;
        probRgba[o4] = 0;
        probRgba[o4 + 1] = 0;
        probRgba[o4 + 3] = 0;
      }
      return { applied: true, backdropOk: false, skinRatio, keptRatio: 0 };
    }

    let keptCount = 0;
    for (let i = 0; i < total; i++) {
      const o4 = i << 2;
      if (rec[i]) {
        probRgba[o4 + 3] = 255;
        keptCount++;
      } else {
        probRgba[o4] = 0;
        probRgba[o4 + 1] = 0;
        probRgba[o4 + 3] = 0;
      }
    }
    return { applied: true, backdropOk: true, skinRatio, keptRatio: keptCount / lightCount };
  }

  export function transformPixel(r, g, b, mode, params) {
    params = params || {};
    switch (mode) {
      case 'invert-full':
      case 'rect':
        return [255 - r, 255 - g, 255 - b];
      case 'luma': {
        const lum = relLuminance(r, g, b);
        const mx = Math.max(r, g, b);
        const mn = Math.min(r, g, b);
        const sat = mx === 0 ? 0 : (mx - mn) / mx;
        const lumCutoff = params.lumCutoff != null ? params.lumCutoff : 190;
        const satCutoff = params.satCutoff != null ? params.satCutoff : 0.30;
        const pDim = typeof params.protectDim === 'number' && params.protectDim > 0 ? params.protectDim : 0;
        if (params.portraitProtect === true && isPortraitSkinPixel(r, g, b)) {
          return pDim > 0 ? applyHighlightRollOff(r, g, b, pDim) : null;
        }
        if (lum >= lumCutoff && sat <= satCutoff) return [255 - r, 255 - g, 255 - b];
        return pDim > 0 ? applyHighlightRollOff(r, g, b, pDim) : null;
      }
      case 'key': {
        let keyRgb = params.keyRgb;
        if (!keyRgb && params.keyColor) keyRgb = hexToRgb(params.keyColor);
        if (!keyRgb) keyRgb = [255, 255, 255];
        const tol = params.keyTol != null ? params.keyTol : 60;
        const tol2 = params.tol2 != null ? params.tol2 : tol * tol;
        const d2 = (r - keyRgb[0]) * (r - keyRgb[0]) + (g - keyRgb[1]) * (g - keyRgb[1]) + (b - keyRgb[2]) * (b - keyRgb[2]);
        if (d2 <= tol2) return [255 - r, 255 - g, 255 - b];
        return null;
      }
      case 'grayscale': {
        const l = relLuminance(r, g, b);
        return [l, l, l];
      }
      case 'sepia': {
        return [
          Math.min(255, Math.round(0.393 * r + 0.769 * g + 0.189 * b)),
          Math.min(255, Math.round(0.349 * r + 0.686 * g + 0.168 * b)),
          Math.min(255, Math.round(0.272 * r + 0.534 * g + 0.131 * b)),
        ];
      }
      case 'brightness': {
        const f = params.brightness != null ? params.brightness : 1.0;
        return [
          Math.max(0, Math.min(255, Math.round(r * f))),
          Math.max(0, Math.min(255, Math.round(g * f))),
          Math.max(0, Math.min(255, Math.round(b * f))),
        ];
      }
      case 'custom': {
        // 复用偏好中的亮度/对比度/饱和度 (与 CSS 滤镜链同序: brightness → contrast → saturate)
        const br = params.brightness != null ? params.brightness : 1.0;
        const co = params.contrast != null ? params.contrast : 1.0;
        const sa = params.saturate != null ? params.saturate : 1.0;
        const lum = relLuminance(r, g, b);
        let rr = r * br;
        let gg = g * br;
        let bb = b * br;
        rr = (rr - 128) * co + 128;
        gg = (gg - 128) * co + 128;
        bb = (bb - 128) * co + 128;
        rr = lum + (rr - lum) * sa;
        gg = lum + (gg - lum) * sa;
        bb = lum + (bb - lum) * sa;
        return [
          Math.max(0, Math.min(255, Math.round(rr))),
          Math.max(0, Math.min(255, Math.round(gg))),
          Math.max(0, Math.min(255, Math.round(bb))),
        ];
      }
      default:
        return null;
    }
  }

  // 时间线片段归并: 排序后相邻 (间隔 ≤ gapMs) 或重叠片段合并; 纯函数不改入参
  export function mergeSegments(segs, gapMs) {
    const gap = gapMs == null ? 2000 : gapMs;
    const list = (Array.isArray(segs) ? segs : [])
      .filter((s) => Array.isArray(s) && isFinite(s[0]) && isFinite(s[1]) && s[1] >= s[0])
      .map((s) => [Number(s[0]), Number(s[1])])
      .sort((a, b) => (a[0] - b[0]) || (a[1] - b[1]));
    const out = [];
    for (const s of list) {
      const last = out[out.length - 1];
      if (last && s[0] - last[1] <= gap) {
        if (s[1] > last[1]) last[1] = s[1];
      } else {
        out.push([s[0], s[1]]);
      }
    }
    return out;
  }

  // 时间线查找: 返回包含 t 的片段 [t0,t1] (闭区间) 或 null
  export function lookupSegment(segs, t) {
    if (!Array.isArray(segs)) return null;
    for (const s of segs) {
      if (Array.isArray(s) && t >= s[0] && t <= s[1]) return s;
    }
    return null;
  }

  // 选择器词干: tag + 首个 class (无 class 时回退 #id) —— 自学习规则聚合键
  // (id 仅在无 class 时参与: id 每元素唯一, 恒加入会使同 class 修正永不聚合)
  export function selectorStem(el) {
    if (!el) return '';
    let tag = '';
    let id = '';
    let firstClass = '';
    try {
      tag = String(el.tagName || el.tagName === 0 ? el.tagName : '').toLowerCase();
      if (el.className && typeof el.className === 'object' && el.className.baseVal !== undefined) {
        // SVG 元素: className 为 SVGAnimatedString
        const cls = String(el.className.baseVal || '').trim().split(/\s+/).filter(Boolean);
        firstClass = cls[0] || '';
      } else if (typeof el.className === 'string') {
        const cls = el.className.trim().split(/\s+/).filter(Boolean);
        firstClass = cls[0] || '';
      }
      id = typeof el.id === 'string' ? el.id : '';
    } catch (e) { /* ignore */ }
    if (!tag) return '';
    if (firstClass) return tag + '.' + firstClass;
    if (id) return tag + '#' + id;
    return tag;
  }

  // 媒体主导视口占比: 视频面积 / 视口面积 (0..1); vw/vh 可注入 (纯度/单测)
  export function mediaDominantViewport(video: any, vw?: any, vh?: any) {
    let w = vw;
    let h = vh;
    if ((w == null || h == null) && typeof window !== 'undefined') {
      try {
        w = w == null ? window.innerWidth : w;
        h = h == null ? window.innerHeight : h;
      } catch (e) { /* ignore */ }
    }
    if (!w || !h || !video || typeof video.getBoundingClientRect !== 'function') return 0;
    try {
      const rect = video.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return 0;
      const ratio = (rect.width * rect.height) / (w * h);
      return Math.max(0, Math.min(1, ratio));
    } catch (e) {
      return 0;
    }
  }

  // ==========================================
  // 13.5 v5.4 提前判定纯函数 (帧序列 / 动图闸门 / 动图全帧谱)
  //      design: .trellis/tasks/09-25-v5-preload-decide/design.md §D-1 / §D-3 / §D-4
  //      三个都是纯函数 (单测契约), 热路径只做"查表 + 复用已有的一次采样", 不引入额外开销。
  // ==========================================

  // 帧序列判定。单帧判有两个问题:
  //   (1) 切换滞后 —— 要等帧真的变白才成立, 感知上是"白一下才变暗";
  //   (2) 转场白闪 —— 转场常有 1~2 帧接近纯白, 单帧判会误触发。
  // **只加两个门**: 其余情况两个门都返回 false (= 什么都不改), 这是把回归面压到最小的关键。
  export function frameSequenceDecision(win, opts) {
    const o = opts || {};
    const threshold = typeof o.threshold === 'number' ? o.threshold : 0.6;
    const sceneDelta = typeof o.sceneDelta === 'number' ? o.sceneDelta : 0.35;
    const flashRatio = typeof o.flashRatio === 'number' ? o.flashRatio : 0.5;
    const earlyTolerance = typeof o.earlyTolerance === 'number' ? o.earlyTolerance : 0.1;
    const out = { whiteFlash: false, earlySwitch: false, avg: 0, delta: 0, ready: false, whiteCount: 0 };
    const w = Array.isArray(win) ? win : [];
    if (w.length < 3) return out; // 至少 3 帧才谈得上"序列"
    out.ready = true;
    const last = w[w.length - 1];
    const prev = w[w.length - 2];
    out.delta = Math.abs(last - prev);
    out.avg = w.reduce((a, b) => a + b, 0) / w.length;
    out.whiteCount = w.filter((x) => x >= threshold).length;
    // 门 2 (提前切换) **先判** —— 明确的跨阈跃变优先于白闪门。
    //   否则"暗→白的真实场景切换"会与"转场白闪"撞在同一个窗口形态上被误压掉
    //   (两者在只看到当前帧时无法区分, 但跃变幅度可以区分)。
    if (prev < threshold && last >= threshold * (1 - earlyTolerance) && (last - prev) >= sceneDelta) {
      out.earlySwitch = true;
    } else if (w.length >= 3) {
      const prev2 = w[w.length - 3];
      const rising3 = prev2 < prev && prev < last;
      const rising4 = w.length >= 4 && w[w.length - 4] < prev2 && rising3 && (last - w[w.length - 4]) >= 0.35;
      // 预测平滑渐白转场（4帧持续上升，或3帧快速爬升逼近阈值但未落入弱白闪容忍带，或跨过白闪带）：提前切反色
      if (last >= threshold * 0.85 && (
        rising4
        || (rising3 && (last - prev2) >= 0.25 && last < threshold)
        || (rising3 && (last - prev2) >= 0.40 && last >= threshold + earlyTolerance)
      )) {
        out.earlySwitch = true;
      }
    }
    // 门 1 (转场白闪): 只压**证据薄弱**的白帧 —— 当前帧刚过阈值(落在容忍带内)、窗口内只有它是白的,
    //   且没发生明确跃变。大跃变的白帧交给门 2 (那是真的场景切换)。
    if (!out.earlySwitch && out.whiteCount === 1 && (out.whiteCount / w.length) < flashRatio
      && last >= threshold && last < (threshold + earlyTolerance)) {
      out.whiteFlash = true;
    }
    return out;
  }

  // 动图闸门 (廉价付费判断)。**保持纯函数**: 多时刻采样的结果由调用方传入,
  // 本函数不碰 DOM、不采样。
  const ANIM_EXT_RE = /\.(gif|apng|webp|avif|jxl)(\?|#|$)/i;
  const ANIM_DATA_RE = /^data:image\/(gif|webp|apng|avif|jxl)/i;

  // 多格式 MIME 魔数探测 (纯函数): 解决服务端返回空/octet-stream 导致 WebP/APNG/AVIF/JXL 被误当 GIF 解码
  export function sniffImageMime(bytes, fallback) {
    try {
      if (bytes && bytes.length >= 12) {
        if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) return 'image/gif';
        if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
          && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return 'image/webp';
        if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4E && bytes[3] === 0x47) return 'image/png';
        if (bytes[0] === 0xFF && bytes[1] === 0xD8 && bytes[2] === 0xFF) return 'image/jpeg';
        if ((bytes[0] === 0xFF && bytes[1] === 0x0A)
          || (bytes[4] === 0x4A && bytes[5] === 0x58 && bytes[6] === 0x4C && bytes[7] === 0x20)) return 'image/jxl';
        if (bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) {
          const brand = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]).toLowerCase();
          if (brand === 'avif' || brand === 'avis' || brand === 'mif1' || brand === 'msf1') return 'image/avif';
        }
        if (bytes[0] === 0x42 && bytes[1] === 0x4D) return 'image/bmp';
      }
    } catch (e) { /* ignore */ }
    const fb = String(fallback || '').toLowerCase();
    if (/^image\/(gif|webp|png|apng|avif|jxl|jpeg|bmp|svg\+xml)$/.test(fb)) return fb === 'image/apng' ? 'image/png' : fb;
    if (/\.webp(\?|#|$)/.test(fb)) return 'image/webp';
    if (/\.apng(\?|#|$)/.test(fb)) return 'image/png';
    if (/\.avif(\?|#|$)/.test(fb)) return 'image/avif';
    if (/\.jxl(\?|#|$)/.test(fb)) return 'image/jxl';
    if (/\.png(\?|#|$)/.test(fb)) return 'image/png';
    if (/\.gif(\?|#|$)/.test(fb)) return 'image/gif';
    if (/\.jpe?g(\?|#|$)/.test(fb)) return 'image/jpeg';
    return 'image/gif';
  }

  export function animatedProbe(el, opts) {
    const o = opts || {};
    try {
      if (!el) return { animated: false, reason: 'no-el' };
      const src = o.src || (typeof getMediaSrc === 'function' ? getMediaSrc(el) : '');
      if (!src) return { animated: false, reason: 'no-src' };
      if (ANIM_DATA_RE.test(src)) return { animated: true, reason: 'data-uri' };
      if (ANIM_EXT_RE.test(src)) return { animated: true, reason: 'extension' };
      const a = o.sampleA;
      const b = o.sampleB;
      if (typeof a === 'number' && typeof b === 'number'
        && Math.abs(a - b) >= (typeof o.deltaThreshold === 'number' ? o.deltaThreshold : 0.15)) {
        return { animated: true, reason: 'pixel-delta' };
      }
      return { animated: false, reason: 'static' };
    } catch (e) {
      return { animated: false, reason: 'error' };
    }
  }

  // 动图全帧谱三分类 (纯函数)。
  //   **混合型默认 keep** —— CSS filter / content:url 都无法按时序切换; 要真的逐帧反色得把
  //   GIF 交给 canvas 逐帧重绘 (成本高、跨域受限)。policy='majority' 时按多数帧近似,
  //   面板会如实标注"不支持逐帧切换", 不假装能做到。
  export function animatedSpectrum(frames, opts) {
    const o = opts || {};
    const threshold = typeof o.threshold === 'number' ? o.threshold : 0.6;
    const allLight = typeof o.allLightRatio === 'number' ? o.allLightRatio : 0.9;
    const policy = o.policy === 'majority' ? 'majority' : 'keep';
    const list = Array.isArray(frames) ? frames : [];
    const out = { frames: list.length, whiteFrames: 0, ratio: 0, verdict: 'keep', reason: 'animated-mixed' };
    if (!list.length) { out.reason = 'animated-empty'; return out; }
    out.whiteFrames = list.filter((x) => x >= threshold).length;
    out.ratio = out.whiteFrames / list.length;
    if (out.ratio >= allLight) { out.verdict = 'invert'; out.reason = 'animated-light'; return out; }
    if (out.ratio <= (1 - allLight)) { out.verdict = 'keep'; out.reason = 'animated-dark'; return out; }
    out.verdict = (policy === 'majority' && out.ratio >= 0.5) ? 'invert' : 'keep';
    out.reason = 'animated-mixed';
    return out;
  }

  // 分帧采样步长 (纯函数): 帧数超上限时按 stride 抽帧, 而不是只解前 N 帧
  // (只解前 N 帧会系统性偏向"开头是白底"的 GIF, 但动图的场景切换往往在后面)
  export function animatedStride(frameCount, cap) {
    const n = Math.max(1, Number(frameCount) || 0);
    const c = Math.max(1, Number(cap) || 1);
    return Math.max(1, Math.ceil(n / c));
  }

