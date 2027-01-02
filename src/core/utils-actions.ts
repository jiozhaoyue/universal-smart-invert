import { profileCache } from './site-rules.ts';
import { CHROME_CONTEXT_SELECTOR, CONTENT_CONTEXT_SELECTOR, closestContextHit, runtime } from './config-constants.ts';
import { Store } from './store.ts';
import { savePrefs, state } from './state-prefs.ts';
import { selectorStem } from './fx-math.ts';
import { ruleLearner } from './rule-learner.ts';
import { StatsManager } from './stats-manager.ts';

  // ==========================================
  // 4. 通用工具函数 (颜色 / 模式匹配 / 调度 / 手动覆盖)
  // ==========================================
  export function parseColorString(str) {
    if (!str || typeof str !== 'string') return null;
    const s = str.trim().toLowerCase();
    if (s === 'transparent' || s === 'none') return [0, 0, 0, 0];
    if (s.startsWith('#')) {
      const hex = s.slice(1);
      if (hex.length === 3) {
        return [
          parseInt(hex[0] + hex[0], 16),
          parseInt(hex[1] + hex[1], 16),
          parseInt(hex[2] + hex[2], 16),
          1
        ];
      }
      if (hex.length === 6) {
        return [
          parseInt(hex.substring(0, 2), 16),
          parseInt(hex.substring(2, 4), 16),
          parseInt(hex.substring(4, 6), 16),
          1
        ];
      }
      if (hex.length === 8) {
        return [
          parseInt(hex.substring(0, 2), 16),
          parseInt(hex.substring(2, 4), 16),
          parseInt(hex.substring(4, 6), 16),
          parseInt(hex.substring(6, 8), 16) / 255
        ];
      }
      return null;
    }
    const m = s.match(/^rgba?\(([^)]+)\)$/);
    if (m) {
      const parts = m[1].split(/[,\s/]+/).filter((x) => x.length > 0);
      if (parts.length >= 3) {
        const r = Math.max(0, Math.min(255, Math.round(parseFloat(parts[0]) || 0)));
        const g = Math.max(0, Math.min(255, Math.round(parseFloat(parts[1]) || 0)));
        const b = Math.max(0, Math.min(255, Math.round(parseFloat(parts[2]) || 0)));
        let a = 1;
        if (parts.length > 3) {
          a = parts[3].endsWith('%') ? (parseFloat(parts[3]) || 0) / 100 : (parseFloat(parts[3]) || 0);
        }
        return [r, g, b, Math.max(0, Math.min(1, a))];
      }
    }
    return null;
  }

  // ITU-R BT.601 快速整数明度 (0 ~ 255)
  export function relLuminance(r, g, b) {
    return (r * 77 + g * 150 + b * 29) >> 8;
  }

  export function rgbToHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const l = (max + min) / 2;
    let h = 0;
    let s = 0;
    if (max !== min) {
      const d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      switch (max) {
        case r: h = (g - b) / d + (g < b ? 6 : 0); break;
        case g: h = (b - r) / d + 2; break;
        default: h = (r - g) / d + 4;
      }
      h *= 60;
    }
    return [h, s * 100, l * 100];
  }

  export function hslToRgb(h, s, l) {
    s /= 100; l /= 100;
    const k = (n) => (n + h / 30) % 12;
    const a = s * Math.min(l, 1 - l);
    const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
    return [
      Math.round(f(0) * 255),
      Math.round(f(8) * 255),
      Math.round(f(4) * 255)
    ];
  }

  // 浅色 → 深色映射: 保留色相, 明度反转并限制在 [8, 92], 饱和度压到 48 以内 (纯函数)
  export function mapLightToDark(r, g, b) {
    const hsl = rgbToHsl(r, g, b);
    const l2 = Math.min(92, Math.max(8, 100 - hsl[2]));
    const s2 = Math.min(hsl[1], 48);
    return hslToRgb(hsl[0], s2, l2);
  }

  // 深色 → 浅色映射 (文字用, 与背景映射互为镜像)
  export function mapDarkToLight(r, g, b) {
    const hsl = rgbToHsl(r, g, b);
    const l2 = Math.min(92, Math.max(8, 100 - hsl[2]));
    const s2 = Math.min(hsl[1], 48);
    return hslToRgb(hsl[0], s2, l2);
  }

  // 边框映射: 映射为中间偏暗的色调, 保证深色底上仍可见
  export function mapBorderToDark(r, g, b) {
    const hsl = rgbToHsl(r, g, b);
    const l2 = Math.min(46, Math.max(18, 100 - hsl[2]));
    const s2 = Math.min(hsl[1], 40);
    return hslToRgb(hsl[0], s2, l2);
  }

  // ===== v4.2 P1/P2: 动态深色主题调节 (纯函数, 单测契约) =====
  // 默认参数 (pure-black/1/1) 恒等 —— 既有桶配色与 bench 登录块隔离场景不受影响。
  // tone 只染背景/边框 (文字用 'pure-black' 传入以保持可读), brightness/contrast 作用于全部。
  export function applyDynamicThemeAdjust(rgb, tone, brightness, contrast) {
    let r = rgb[0], g = rgb[1], b = rgb[2];
    if (tone === 'dark-gray') {
      // 抬底: 深色端不低于 ~#1a1c20 一带, 纯黑改深灰, 长时间阅读更柔和 (微冷偏防脏灰)
      const floor = 26;
      const lum = Math.min(r, Math.min(g, b));
      if (lum < floor) {
        const lift = floor - lum;
        r += lift; g += lift; b += lift + 2;
      }
    } else if (tone === 'warm-black') {
      // 暖色夜档: 压蓝增红, 近似低色温护眼
      b *= 0.82; g *= 0.94; r *= 1.04;
    }
    const bMul = Number(brightness);
    const cMul = Number(contrast);
    if (bMul === 1 && cMul === 1) {
      return [
        Math.max(0, Math.min(255, Math.round(r))),
        Math.max(0, Math.min(255, Math.round(g))),
        Math.max(0, Math.min(255, Math.round(b))),
      ];
    }
    const bm = (isNaN(bMul) ? 1 : Math.max(0.6, Math.min(1.4, bMul))) - 1;
    const cm = isNaN(cMul) ? 1 : Math.max(0.7, Math.min(1.5, cMul));
    const off = bm * 96;
    return [
      Math.max(0, Math.min(255, Math.round((r - 128) * cm + 128 + off))),
      Math.max(0, Math.min(255, Math.round((g - 128) * cm + 128 + off))),
      Math.max(0, Math.min(255, Math.round((b - 128) * cm + 128 + off))),
    ];
  }

  export function quantizeRgb(rgb) {
    return [
      Math.max(0, Math.min(255, Math.round(rgb[0] / 8) * 8)),
      Math.max(0, Math.min(255, Math.round(rgb[1] / 8) * 8)),
      Math.max(0, Math.min(255, Math.round(rgb[2] / 8) * 8))
    ];
  }

  export function rgbToHex(rgb) {
    return '#' + rgb.slice(0, 3).map((v) => v.toString(16).padStart(2, '0')).join('');
  }

  export function bucketKey(rgb) {
    return rgbToHex(quantizeRgb(rgb));
  }

  // 原色屏蔽判定: 各通道差值均不超过容差即视为命中 (默认容差 24)
  export function isShieldedColor(rgb: any, shieldList: any, tolerance?: any) {
    const tol = typeof tolerance === 'number' ? tolerance : 24;
    if (!rgb || !Array.isArray(shieldList) || shieldList.length === 0) return false;
    for (let i = 0; i < shieldList.length; i++) {
      const sc = shieldList[i];
      if (Math.abs(rgb[0] - sc[0]) <= tol && Math.abs(rgb[1] - sc[1]) <= tol && Math.abs(rgb[2] - sc[2]) <= tol) {
        return true;
      }
    }
    return false;
  }

  export function parseShieldColors(list) {
    const out = [];
    if (!Array.isArray(list)) return out;
    for (const c of list) {
      if (typeof c !== 'string') continue;
      const rgb = parseColorString(c);
      if (rgb) out.push([rgb[0], rgb[1], rgb[2]]);
    }
    return out;
  }

  // 域名模式匹配: '*.163.com' 与 '163.com' 均匹配本域+子域 (点边界后缀匹配); 'mail.163.com' 仅精确匹配
  export function hostMatchesPattern(host, pattern) {
    if (!host || !pattern || typeof pattern !== 'string') return false;
    const h = String(host).toLowerCase().replace(/\.$/, '');
    const p = pattern.trim().toLowerCase();
    if (!p) return false;
    if (p === '*' || p === '*.*') return true;
    if (p.startsWith('*.')) {
      const base = p.slice(2);
      if (!base) return false;
      return h === base || h.endsWith('.' + base);
    }
    if (p.includes('*')) {
      try {
        const re = new RegExp('^' + p.split('*').map((seg) => seg.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$');
        return re.test(h);
      } catch (e) {
        return false;
      }
    }
    // 已带子域的完整主机名 (≥3 段): 仅精确匹配
    if (p.split('.').length >= 3) {
      return h === p;
    }
    return h === p || h.endsWith('.' + p);
  }

  function safeMatches(el, selectors) {
    if (!el || !Array.isArray(selectors) || selectors.length === 0) return false;
    try {
      return el.matches(selectors.join(','));
    } catch (e) {
      return false;
    }
  }

  // 元素级规则首条命中 (数组顺序即优先级; 规则列表来自站点档案, pattern 已按主机过滤)
  export function firstMatchingElementRule(el, rules) {
    if (!el || !Array.isArray(rules) || rules.length === 0) return null;
    for (const rule of rules) {
      if (rule && safeMatches(el, [rule.selector])) return rule;
    }
    return null;
  }

  // ==========================================
  // v4.6 暗色遮罩上下文 (纯函数, 无副作用, 只读) —— 任务 v4.6-4
  // 场景: 祖先容器存在绘制在媒体之上的暗色半透明蒙层 (::after/::before 覆盖层、
  //   兄弟覆盖层节点、低不透明度媒体叠深色实底), 合成观感已暗 —— 此时按媒体自身
  //   像素反色会破坏站点设计的合成效果 (用户: 「视觉还好, 但原图是亮的」)。
  // 注意: 祖先容器"自身背景"绘制在图片之下, 不构成蒙层 (对不透明媒体不可见), 不检测。
  // 预算 (C3): 祖先 ≤ MASK_VEIL_DEPTH 层; 目标 rect 至多读 1 次, 蒙层节点 rect 有界
  //   (兄弟 ≤4); 全程只读不写入, 连续批量读不触发多次强制布局。
  // 保守性 (C2/C4): 仅高置信形态判 masked; 白/浅蒙层绝不触发; 证据不足沿用旧管线;
  //   任何异常按"未检出"返回, 绝不抛错。
  // 返回 { masked, reason, veilLum, coverage } (纯诊断字段, 不含 DOM 引用)。
  // ==========================================
  const MASK_VEIL_DEPTH = 3;       // 祖先检查层数预算
  const MASK_VEIL_COVER_MIN = 0.8; // 蒙层对目标的几何覆盖率下限 (C4: 覆盖不足不触发)
  const MASK_COMPOSITE_MAX = 150;  // 最亮白像素经蒙层合成后的亮度上限 (低于即"观感已暗")

  // 合成观感: 最亮白 (255) 以 alpha 透明度混入亮度 lum 的蒙层后的合成亮度
  function maskCompositeWhite(alpha, lum) {
    return 255 * (1 - alpha) + lum * alpha;
  }

  // 从 backgroundImage 计算值评估渐变蒙层:
  // 仅当渐变整体具备实质压暗 (无透明/极低透明色标透出原图主体, 且平均合成亮度足够暗) 时才判为暗色蒙层。
  // 修复: B站/视频站点封面底部的 linear-gradient(180deg, rgba(0,0,0,0) 0%, rgba(0,0,0,0.8) 100%)
  // 含透明色标, 上半部分白底完全透亮, 绝不能把整张封面误判为 masked-dark。
  function maskStrongestGradientStop(bgImage) {
    if (!bgImage || typeof bgImage !== 'string' || bgImage.indexOf('gradient') === -1) return null;
    try {
      const hasTransparentKw = /(?:^|[,(\s])transparent(?:[,)\s]|$)/i.test(bgImage);
      const stops = bgImage.match(/rgba?\(([^)]+)\)/gi) || [];
      let count = 0;
      let minAlpha = hasTransparentKw ? 0 : 1;
      let compSum = 0;
      let lumSum = 0;
      let best = null;
      for (const raw of stops) {
        const nums = raw.match(/\d+\.?\d*/g);
        if (!nums || nums.length < 3) continue;
        const r = Number(nums[0]);
        const g = Number(nums[1]);
        const b = Number(nums[2]);
        if (!(r <= 255 && g <= 255 && b <= 255)) continue;
        const a = nums.length >= 4 ? Math.min(1, Math.max(0, Number(nums[3]))) : 1;
        const lum = relLuminance(r, g, b);
        const comp = maskCompositeWhite(a, lum);
        count++;
        if (a < minAlpha) minAlpha = a;
        compSum += comp;
        lumSum += lum;
        if (!best || comp < best.comp) best = { comp, alpha: a, lum };
      }
      if (!count || !best) return null;
      // 含透明/极低透明色标 (alpha <= 0.15) 说明只是局部渐变护底条, 主体区域未压暗
      if (minAlpha <= 0.15) return null;
      const avgComp = compSum / count;
      if (avgComp >= MASK_COMPOSITE_MAX) return null;
      return { comp: avgComp, alpha: minAlpha, lum: lumSum / count };
    } catch (e) { return null; }
  }

  // 解析蒙层有效不透明度; 隐藏 (display:none / visibility:hidden|collapse / opacity<=0.05) 返回 0。
  function maskVeilOpacity(cs) {
    if (!cs) return 0;
    if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse') return 0;
    const raw = cs.opacity;
    if (raw === '' || raw === undefined || raw === null) return 1;
    const op = parseFloat(raw);
    if (!isFinite(op)) return 1;
    return op <= 0.05 ? 0 : Math.min(1, op);
  }

  // 解析伪元素真实几何矩形: 若计算样式给出明确的 px 宽高则按其定位构造 (防 28x28 角标
  // 被宿主矩形放大为 100% 覆盖误判); 无法解析为 px 时保守回退到 hostRect。
  function maskPseudoRect(cs, hostRect) {
    if (!cs || !hostRect) return hostRect;
    const parsePx = (v) => {
      if (typeof v !== 'string') return NaN;
      const m = /^(-?\d+(?:\.\d+)?)px$/i.exec(v.trim());
      return m ? parseFloat(m[1]) : NaN;
    };
    const w = parsePx(cs.width);
    const h = parsePx(cs.height);
    if (!isFinite(w) || !isFinite(h) || w < 0 || h < 0) return hostRect;
    const l = parsePx(cs.left);
    const r = parsePx(cs.right);
    const t = parsePx(cs.top);
    const b = parsePx(cs.bottom);
    const left = isFinite(l) ? hostRect.left + l : (isFinite(r) ? hostRect.right - r - w : hostRect.left);
    const top = isFinite(t) ? hostRect.top + t : (isFinite(b) ? hostRect.bottom - b - h : hostRect.top);
    return { left, top, right: left + w, bottom: top + h, width: w, height: h };
  }

  // 单个蒙层节点的填充判定: 计算样式存在足够压暗的填充来源 (暗色纯色/暗渐变色标/
  // backdrop-filter 变暗)。返回 { comp, lum } 或 null。
  function maskVeilFill(cs) {
    try {
      const op = maskVeilOpacity(cs);
      if (op <= 0) return null;
      const bgC = parseColorString(cs.backgroundColor);
      if (bgC && bgC[3] > 0) {
        const effAlpha = Math.min(1, bgC[3] * op);
        const lum = relLuminance(bgC[0], bgC[1], bgC[2]);
        const comp = maskCompositeWhite(effAlpha, lum);
        if (comp < MASK_COMPOSITE_MAX) return { comp, lum };
      }
      const stop = maskStrongestGradientStop(cs.backgroundImage);
      if (stop) {
        const effComp = 255 * (1 - op) + stop.comp * op;
        if (effComp < MASK_COMPOSITE_MAX) return { comp: effComp, lum: stop.lum };
      }
      const bf = cs.backdropFilter || cs.webkitBackdropFilter || '';
      const mb = /brightness\(([\d.]+)\)/i.exec(String(bf));
      if (mb && op >= 0.5) {
        const factor = parseFloat(mb[1]);
        if (factor > 0 && factor < 0.6) return { comp: 255 * factor, lum: 255 * factor };
      }
    } catch (e) { /* ignore */ }
    return null;
  }

  // 层叠判定: 蒙层是否绘制在目标之上。目标为 static 时定位蒙层恒在其上;
  // 目标参与定位时按数值 z-index (auto 视作 0) 比较, 相同则绘制顺序在后者胜 (保守)。
  function maskPaintsAbove(targetCs, veilCs, veilPaintsLater) {
    try {
      if (targetCs.position === 'static') return true;
      const zt = parseInt(targetCs.zIndex, 10) || 0;
      const zv = parseInt(veilCs.zIndex, 10) || 0;
      return zv > zt || (zv === zt && !!veilPaintsLater);
    } catch (e) { return false; }
  }

  // 覆盖率: 蒙层矩形与目标矩形的交叠面积 / 目标面积
  function maskCoverage(veilRect, targetRect) {
    const x1 = Math.max(veilRect.left, targetRect.left);
    const y1 = Math.max(veilRect.top, targetRect.top);
    const x2 = Math.min(veilRect.right, targetRect.right);
    const y2 = Math.min(veilRect.bottom, targetRect.bottom);
    const w = x2 - x1;
    const h = y2 - y1;
    if (w <= 0 || h <= 0) return 0;
    return (w * h) / (targetRect.width * targetRect.height);
  }

  // 主入口: 检测元素是否处于"暗色蒙层上下文" (形态 1 祖先伪元素覆盖层 / 形态 2 兄弟
  // 覆盖层节点 / 形态 3 低不透明度叠深底)。决策管线仅在拦截"自动反色"时消费本结果。
  export function maskedDarkContext(el) {
    const res = { masked: false, reason: '', veilLum: 0, coverage: 0 };
    try {
      if (!el || el.nodeType !== 1 || typeof el.getBoundingClientRect !== 'function') return res;
      const targetRect = el.getBoundingClientRect();
      if (!(targetRect.width > 4 && targetRect.height > 4)) return res;

      // 形态 3: 媒体自身低不透明度叠在直接容器深色实底上 (opacity 合成压暗)
      const parent = el.parentElement;
      if (parent && parent.nodeType === 1) {
        const selfOp = parseFloat(window.getComputedStyle(el).opacity);
        if (selfOp < 0.9) {
          const bgC = parseColorString(window.getComputedStyle(parent).backgroundColor);
          if (bgC && bgC[3] >= 0.9) {
            const lum = relLuminance(bgC[0], bgC[1], bgC[2]);
            if (maskCompositeWhite(selfOp, lum) < MASK_COMPOSITE_MAX) {
              res.masked = true;
              res.reason = 'self-opacity-over-dark';
              res.veilLum = lum;
              res.coverage = 1;
              return res;
            }
          }
        }
      }

      // 形态 1/2: 沿祖先 (≤3 层) 查找绘制在目标之上的暗色覆盖蒙层
      const targetCs = window.getComputedStyle(el);
      let node = el.parentElement;
      for (let depth = 0; node && node.nodeType === 1 && depth < MASK_VEIL_DEPTH; depth++) {
        const hostRect = node.getBoundingClientRect();

        // 形态 1: 祖先的 ::after / ::before 定位覆盖层 (几何以宿主矩形近似, inset:0 铺满)
        for (let pi = 0; pi < 2; pi++) {
          const pseudo = pi === 0 ? '::after' : '::before';
          if (pseudo === '::before' && node === document.documentElement && node.dataset && node.dataset.sviFlashguard) continue;
          const cs = window.getComputedStyle(node, pseudo);
          if (!cs || cs.content === 'none' || cs.position === 'static') continue;
          const fill = maskVeilFill(cs);
          if (!fill) continue;
          const cover = maskCoverage(maskPseudoRect(cs, hostRect), targetRect);
          if (cover < MASK_VEIL_COVER_MIN) continue;
          if (!maskPaintsAbove(targetCs, cs, pi === 0)) continue;
          res.masked = true;
          res.reason = 'ancestor-veil';
          res.veilLum = fill.lum;
          res.coverage = cover;
          return res;
        }

        // 形态 2 (仅第一层容器): 兄弟绝对定位覆盖层节点 (rect 读取有界 ≤4)
        if (depth === 0 && node.children) {
          const kids = node.children;
          let rectReads = 0;
          for (let i = 0; i < kids.length && rectReads < 4; i++) {
            const sib = kids[i];
            if (!sib || sib === el || sib.nodeType !== 1) continue;
            let scs = null;
            try { scs = window.getComputedStyle(sib); } catch (e) { continue; }
            if (!scs || (scs.position !== 'absolute' && scs.position !== 'fixed')) continue;
            const fill = maskVeilFill(scs);
            if (!fill) continue;
            rectReads++;
            const cover = maskCoverage(sib.getBoundingClientRect(), targetRect);
            if (cover < MASK_VEIL_COVER_MIN) continue;
            if (!maskPaintsAbove(targetCs, scs, true)) continue;
            res.masked = true;
            res.reason = 'sibling-veil';
            res.veilLum = fill.lum;
            res.coverage = cover;
            return res;
          }
        }

        node = node.parentElement;
      }
    } catch (e) { /* 保守: 任何异常按未检出处理 */ }
    return res;
  }

  function debounce(fn, waitMs) {
    let t = null;
    return function (...args) {
      clearTimeout(t);
      t = setTimeout(() => fn.apply(this, args), waitMs);
    };
  }

  export function requestIdle(fn, timeoutMs) {
    const timeout = timeoutMs || 1500;
    // 硬兜底: 无头/CDP/重载环境下 rIC 可能被无限推迟 (实测 4s+ 不触发),
    // rIC 与 setTimeout 双通道竞速, 无论哪条先到都保证执行且只执行一次。
    let done = false;
    const run = () => { if (done) return; done = true; fn(); };
    if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
      window.requestIdleCallback(run, { timeout });
      setTimeout(run, timeout + 100);
    } else {
      setTimeout(fn, timeout);
    }
  }

  // 鲁棒启动: body 未就绪时等待其出现 (最多 3s), 之后优雅放弃
  //
  // v4.6.1: 由 setInterval(50ms) 轮询改为 MutationObserver 事件驱动。
  //   实测 (document_start 注入时序, 即扩展形态): 轮询使回调平均晚到 50ms 才起跑
  //   (三次复现 50/52/53ms), 而引擎构造本身仅约 10ms —— 即首屏图片判定被这一项
  //   推迟约 50ms, 是当时最大的单项可归因延迟。
  //   MutationObserver 捕获 body 插入后立即触发 (实测 16ms), 无轮询粒度损失。
  //   保留 50ms 间隔的轮询作为兜底: 覆盖 MutationObserver 不可用的环境;
  //   并保留硬超时, 保证任何情况下都有界收敛。
  export function whenBodyReady(cb: any, timeoutMs?: any) {
    const timeout = timeoutMs || 3000;
    if (document.body) {
      cb();
      return;
    }
    let done = false;
    let timer = null;
    let pollTimer = null;
    let mo = null;
    const startedAt = Date.now();
    const finish = () => {
      if (done) return;
      done = true;
      if (timer) { clearTimeout(timer); timer = null; }
      if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
      if (mo) { try { mo.disconnect(); } catch (e) { /* ignore */ } mo = null; }
      cb();
    };
    // 事件驱动主路径: body 出现即触发 (无轮询粒度损失)
    //
    // v4.6.1 关键细节: 必须 observe(document), 不能 observe(document.documentElement)。
    //   实测 (document_start 时序): 此刻 document.documentElement 仍是 **null**
    //   (document 处于 loading、html 元素尚未创建), observe(null) 会抛
    //   "parameter 1 is not of type 'Node'" → 观察器静默失效 → 退化回 50ms 轮询
    //   (这正是首次修复未生效的原因, 已由 dev/probe-diag-bodyready.js 证实)。
    //   observe(document) 在该时刻合法, 实测 16ms 即捕获到 body 出现。
    try {
      if (typeof MutationObserver === 'function') {
        mo = new MutationObserver(() => { if (document.body) finish(); });
        mo.observe(document, { childList: true, subtree: true });
      }
    } catch (e) { mo = null; }
    // 轮询兜底: 仅当观察器不可用、或 body 在观察器启动前已插入 (时序竞争) 时命中
    pollTimer = setInterval(() => {
      if (document.body) { finish(); return; }
      if (Date.now() - startedAt >= timeout) finish();
    }, 50);
    // 硬超时: 与轮询的 timeout 判断互为兜底, 保证一定收敛
    timer = setTimeout(finish, timeout + 100);
  }

  export function manualOverrideKey(host, src) {
    return host + '|' + src;
  }

  // 站点档案键: file:// 页面统一归并为 'file:' (本地文件无有意义主机名)
  export function profileKey() {
    try {
      if (location.protocol === 'file:') return 'file:';
    } catch (e) { /* ignore */ }
    return location.hostname || '';
  }

  // 32 位字符串散列 (djb2) → 8 位十六进制; 用于 src 指纹 / fx 样式 id
  export function hash32(str) {
    let h = 5381;
    const s = String(str == null ? '' : str);
    for (let i = 0; i < s.length; i++) {
      h = ((h << 5) + h + s.charCodeAt(i)) | 0;
    }
    return (h >>> 0).toString(16).padStart(8, '0');
  }

  // 媒体元素统一取源: img(currentSrc) / SVG image(href) / input[type=image](src) / data-src 兜底
  export function getMediaSrc(el) {
    try {
      if (!el) return '';
      if (typeof el.currentSrc === 'string' && el.currentSrc) return el.currentSrc;
      if (el.href && typeof el.href.baseVal === 'string' && el.href.baseVal) return el.href.baseVal;
      if (typeof el.src === 'string' && el.src) return el.src;
      if (typeof el.getAttribute === 'function') {
        return el.getAttribute('data-src') || el.getAttribute('data-original') || el.getAttribute('href') || '';
      }
    } catch (e) { /* ignore */ }
    return '';
  }

  // 元素渲染尺寸 (clientWidth 为 0 的 SVG image / input 等回退 getBoundingClientRect)
  export function mediaClientSize(el) {
    let w = el.clientWidth || 0;
    let h = el.clientHeight || 0;
    if ((!w || !h) && typeof el.getBoundingClientRect === 'function') {
      try {
        const rect = el.getBoundingClientRect();
        w = w || Math.round(rect.width) || 0;
        h = h || Math.round(rect.height) || 0;
      } catch (e) { /* ignore */ }
    }
    if ((!w || !h) && typeof el.getBoundingClientRect !== 'function') {
      w = w || el.naturalWidth || el.width || 0;
      h = h || el.naturalHeight || el.height || 0;
    }
    return [w || 0, h || 0];
  }

  // 手动覆盖写入: FIFO 上限 cap (默认 400)
  export function addManualOverride(store, key, value, cap) {
    const max = cap || 400;
    if (!store || typeof store !== 'object' || !key) return;
    delete store[key];
    store[key] = value;
    const keys = Object.keys(store);
    if (keys.length > max) {
      const remove = keys.slice(0, keys.length - max);
      for (const k of remove) delete store[k];
    }
  }

  // ===== v4.6 Alt+点击手动结论防覆盖层 =====
  // 元素级手动标记读取 (无 src 的 canvas/背景元素也受保护):
  // data-svi-manual="invert|restore" 由 toggleMediaOverride 点击时同帧写入
  export function manualStateFor(el) {
    try {
      // 守卫放宽为能力检测: 测试桩/跨壳元素可能没有 nodeType (只要求可读写属性)
      if (!el || typeof el.getAttribute !== 'function') return null;
      const m = el.getAttribute('data-svi-manual');
      if (m === 'invert') return true;
      if (m === 'restore') return false;
      const src = getMediaSrc(el);
      if (src) {
        const ov = state.manualOverrides[manualOverrideKey(profileKey(), src)];
        if (ov === 'invert') return true;
        if (ov === 'restore') return false;
      }
    } catch (e) { /* ignore */ }
    return null;
  }

  // ==========================================
  // 4.7 v5.0 元素动作注册表 (Action Registry) —— 唯一解析入口 + 唯一写入仲裁
  //     设计: .trellis/tasks/09-25-v5-action-registry/design.md §D-1 / §D-3
  //
  //     SOURCES: 有序来源表, 顺序即优先级, stage 标签对应调用点位置。
  //       真实链 (已核对现行 decideImage, 非推测):
  //         stage 'override' : manual → elementRule
  //         ──【决策快照 decisionBySrc 命中即早退, 位置不得移动】──
  //         stage 'rule'     : learned → seedProtect → faviconSkip → seedForceInvert
  //       小元素门 / 策略门 / 像素管线不进本表 (保持原样)。
  //
  //     resolveStage(el, ctx, stage) → { verdict, source, reason, force?, params? } | null
  //       verdict: 'invert' | 'keep' | 'skip' (沿用现行三值语义)
  //       返回 null = 本阶段无人认领 (override 段 → 继续走快照; rule 段 → 继续走门与像素)
  //
  //     arbitrate(el, candidate): 手动结论幂等占优 (v4.6 C2/C3 通用化)。
  //       两条例外 (manual 自身 / fx-mutex 机械摘除) 原样保留, 不得扩大。
  //
  //     ACTIONS: 元素动作执行器表。本阶段只有 invert / keep 两个,
  //       invert.apply 原样复用现有 applyInvertState 写点 (不复制逻辑)。
  // ==========================================

  // 仲裁直写例外 (v4.6 实测得出, 不得扩大)
  const ARBITRATE_BYPASS = { manual: 1, 'fx-mutex': 1 };

  // 动作级手动结论作用域 (v5.0 阶段 B): 每种动作有自己的"用户手动表态"属性。
  //   invert / bgInvert / keep 沿用 v4.6 的 data-svi-manual (属性 ∪ src 键), 语义不变;
  //   hide / mask 各自独立, 因为"手动藏了"与"手动反色了"是两件事, 不能共用一个状态位。
  //   on/off 的语义: on = 该动作被用户定为生效, off = 用户定为不生效。
  export const ACTION_MANUAL_SCOPE = {
    hide: { attr: 'data-svi-manual-hide', on: 'hide', off: 'show' },
    mask: { attr: 'data-svi-manual-mask', on: 'mask', off: 'clear' },
  };

  // 读取某动作的元素级手动结论: true = 手动定为生效, false = 手动定为不生效, null = 无表态
  export function readActionManual(el, scope) {
    try {
      if (!el || typeof el.getAttribute !== 'function') return null;
      const v = el.getAttribute(scope.attr);
      if (v === scope.on) return true;
      if (v === scope.off) return false;
    } catch (e) { /* ignore */ }
    return null;
  }

  // 候选写入的单一仲裁门。
  //   verdict 语义 (v5.0): 'invert' = 该候选动作生效, 'keep' = 该候选动作不生效。
  //   对 invert / bgInvert 而言与字面一致; 对 hide / mask 而言 'invert' 即"藏起来 / 盖住"。
  //   手动态: candidate.actionId 决定用哪个手动作用域 (缺省 = invert 家族的 v4.6 语义)。
  export function arbitrate(el, candidate) {
    const c = {
      verdict: candidate.verdict || 'keep',
      reason: candidate.reason || 'pixel',
      force: !!candidate.force,
      params: candidate.params,
      source: candidate.source,
      actionId: candidate.actionId,
    };
    if (!ARBITRATE_BYPASS[c.reason]) {
      let manual = null;
      const aid = c.actionId;
      if (!aid || aid === 'invert' || aid === 'bgInvert' || aid === 'keep') {
        manual = manualStateFor(el); // v4.6 语义: 属性 ∪ src 键
      } else {
        const scope = ACTION_MANUAL_SCOPE[aid];
        manual = scope ? readActionManual(el, scope) : manualStateFor(el);
      }
      if (manual !== null) {
        c.verdict = manual ? 'invert' : 'keep';
        c.reason = 'manual';
        c.source = 'manual';
      }
    }
    return c;
  }

  // 元素级动作写点 (v5.0 阶段 B): 属性门为单值的动作 (hide / mask / peek) 共用。
  //   onValue: 生效时写入的属性值 (缺省 'true')
  function applyFlagAction(el: any, actionId: any, wantOn: any, reason: any, onValue?: any) {
    if (!el || typeof el.setAttribute !== 'function' || typeof el.getAttribute !== 'function') return reason || '';
    const c = arbitrate(el, {
      verdict: wantOn ? 'invert' : 'keep',
      reason: reason,
      actionId: actionId,
    });
    const on = c.verdict === 'invert';
    try {
      if (on) el.setAttribute(ACTIONS[actionId].attr, onValue === undefined ? 'true' : onValue);
      else el.removeAttribute(ACTIONS[actionId].attr);
    } catch (e) { /* ignore */ }
    return c.reason;
  }

  // 背景图反色写点 (v5.0 A13): data-svi-bginv 的写入/摘除, 与 applyInvertState 同构
  // (经 arbitrate 保留手动结论幂等占优)。BgImageEngine 原有手动分支是"读手动→直接写",
  // 这里改为"写前仲裁", 两者对既有数据等价 (markManual 同帧写入属性与 src 键, 结论一致)。
  function applyBgInvertState(el, wantInvert, reason) {
    if (!el || typeof el.setAttribute !== 'function' || typeof el.getAttribute !== 'function') return reason || '';
    const c = arbitrate(el, { verdict: wantInvert ? 'invert' : 'keep', reason: reason });
    try {
      if (c.verdict === 'invert') el.setAttribute('data-svi-bginv', 'true');
      else el.removeAttribute('data-svi-bginv');
    } catch (e) { /* ignore */ }
    return c.reason;
  }

  // 元素动作执行器表 (v5.0)
  //   attr: 该动作的属性门 (null = 不写属性, 见 design §D-2 keep)
  //   apply / revert 必须幂等、不抛异常、不查布局
  export const ACTIONS = {
    invert: {
      id: 'invert',
      attr: 'data-svi-inverted',
      defaultEnabled: true,
      apply(el, params, source) { return applyInvertState(el, true, source || 'pixel'); },
      revert(el) { return applyInvertState(el, false, 'pixel'); }, // 仍过仲裁: 规则驱动的还原不得压过手动结论
      isActive(el) {
        return !!el && typeof el.getAttribute === 'function' && el.getAttribute('data-svi-inverted') === 'true';
      },
    },
    // v5.0 A13: 背景图反色 —— 属性门 / 写点独立于 invert, 但共用同一仲裁与同一来源表。
    //   原 BgImageEngine 自带一套 manualStateFor + firstMatchingElementRule 的窄链,
    //   是 AC-1「不存在第二处独立优先级判定」的最后一处违例, 此处收口。
    bgInvert: {
      id: 'bgInvert',
      attr: 'data-svi-bginv',
      defaultEnabled: true,
      apply(el, params, source) { return applyBgInvertState(el, true, source || 'pixel'); },
      revert(el) { return applyBgInvertState(el, false, 'pixel'); },
      isActive(el) {
        return !!el && typeof el.getAttribute === 'function' && el.getAttribute('data-svi-bginv') === 'true';
      },
    },
    keep: {
      id: 'keep',
      attr: null, // v5.0 决策: keep 不写属性 (否则全动作关闭时会增加页面属性写入, 破坏 AC-3)
      defaultEnabled: true,
      apply(el, params, source) { return applyInvertState(el, false, source || 'pixel'); },
      revert() { /* keep 无副作用, 无操作 */ },
      isActive() { return false; },
    },

    // ===== v5.0 阶段 B 新增动作 (全部 defaultEnabled: false, 保守) =====
    // hide: 元素屏蔽。scope='session' 临时 (仅本会话) | 'rule' 永久 (由学习规则承载)
    hide: {
      id: 'hide',
      attr: 'data-svi-hidden',
      scope: 'element',
      defaultEnabled: false,
      apply(el, params, source) {
        const s = (params && params.scope) === 'rule' ? 'rule' : 'session';
        return applyFlagAction(el, 'hide', true, source || 'manual', s);
      },
      revert(el) { return applyFlagAction(el, 'hide', false, 'pixel'); },
      isActive(el) {
        return !!el && typeof el.getAttribute === 'function' && el.getAttribute('data-svi-hidden') !== null;
      },
    },
    // mask: 遮罩 (全遮挡 / 暗色半透明 / 毛玻璃)。属性值即预设 id, 参数走 :root 变量 (无 inline style)
    mask: {
      id: 'mask',
      attr: 'data-svi-masked',
      scope: 'element',
      defaultEnabled: false,
      apply(el, params, source) {
        const style = (params && params.style) || state.maskStyle || 'dim';
        return applyFlagAction(el, 'mask', true, source || 'manual', isMaskStyle(style) ? style : 'dim');
      },
      revert(el) { return applyFlagAction(el, 'mask', false, 'pixel'); },
      isActive(el) {
        return !!el && typeof el.getAttribute === 'function' && el.getAttribute('data-svi-masked') !== null;
      },
    },
    // dim: 全页温和压暗 (比反色温和; 与 bgReplace 互斥时 dim 优先)
    dim: {
      id: 'dim',
      attr: null,
      scope: 'page',
      defaultEnabled: false,
      apply() { return applyPageDim(true); },
      revert() { return applyPageDim(false); },
      isActive() { return !!pageDimNode; },
    },
    // peek: 悬停复原的通用门 (页级类 html.svi-peek-on; 由现有 hoverRestore 偏好驱动, 不新增开关)
    peek: {
      id: 'peek',
      attr: null,
      scope: 'page',
      defaultEnabled: true,
      apply() { return setPeekGate(true); },
      revert() { return setPeekGate(false); },
      isActive() {
        try { return !!(document.documentElement && document.documentElement.classList.contains('svi-peek-on')); } catch (e) { return false; }
      },
    },
  };

  // 遮罩风格预设 (唯一定义处) —— v5-5 加载前 pending 遮罩必须复用本表, 不得另行定义。
  //   on/off 语义见 arbitrate 注释; CSS 由 injectStyles 内的 :root 变量 + [data-svi-masked] 规则消费。
  //   v6.4 R2c: 遮罩色改走 token —— 它此前写死 `#0f172a`(旧配色时代的深板岩), 换到 DR 深青调后
  //   与面板/模态的底色已经不同源了(实测漂移), 故改为引用 --svi-bg-deep。
  //   注: 值经 syncMaskVars 写成 `--svi-mask-<id>-color`, CSS 再消费一层 var() —— 嵌套 var() 合法。
  export const MASK_PRESETS = {
    solid: { id: 'solid', name: '全遮挡', color: 'var(--svi-bg-deep)', opacity: 1.0, blur: 0, hoverOpacity: 0.15 },
    dim: { id: 'dim', name: '暗色半透明', color: 'var(--svi-bg-deep)', opacity: 0.75, blur: 0, hoverOpacity: 0.15 },
    frost: { id: 'frost', name: '毛玻璃', color: 'var(--svi-bg-deep)', opacity: 0.35, blur: 8, hoverOpacity: 0.05 },
  };

  function isMaskStyle(id) {
    return Object.prototype.hasOwnProperty.call(MASK_PRESETS, String(id));
  }

  // 遮罩伪元素可用性检测 (design §D-4)。元素 ::after 已被站点占用时不改站点 DOM 去塞独立层,
  // 而是**跳过该元素的遮罩**并提示 —— 往站点元素里 append 子节点会改动其 DOM 结构
  // (影响 :first-child/:last-child 选择器与站点脚本的 childNodes 假设), 与本项目
  // 「绝不触碰站点结构」的纪律冲突。只在用户施加遮罩时查一次, 不进热路径。
  export function maskPseudoAvailable(el) {
    try {
      const view = document.defaultView;
      if (!view || typeof view.getComputedStyle !== 'function') return true; // 无法检测 → 乐观放行
      const cs = view.getComputedStyle(el, '::after');
      if (!cs) return true;
      const c = cs.content;
      if (c === undefined || c === null) return true;
      const s = String(c).trim();
      return !(s && s !== 'none' && s !== 'normal');
    } catch (e) {
      return true;
    }
  }

  // ===== 动作开关矩阵 (v5.0) —— 动作"是否启用"的唯一读取点 =====
  //   UI / 引擎 / 触发器一律经此判断, 不得各自读 state.actions 或自行推断,
  //   否则新增动作时会出现多处开关判定而漂移 (v5.0 AC-2)。
  export function actionEnabled(id) {
    try {
      // peek 的单一真源是既有 hoverRestore 偏好 (键名与语义不变) —— 刻意不新增开关,
      // 避免"两个开关控制同一件事"互相打架 (v3.1 R5 已有该偏好的行与回显契约)
      if (id === 'peek') return state.hoverRestore === true;
      // invert 家族是现状主路径, 恒由 actionEnabled 返回 true;
      // 其真实开关是 imageInvert / profile.imageInvert (现有语义, 不在此表重复控制)
      if (id === 'invert' || id === 'bgInvert' || id === 'keep') return true;
      const a = state.actions && state.actions[id];
      return !!(a && a.enabled);
    } catch (e) { return false; }
  }

  // 当前启用的动作 id 列表 (诊断/UI 用)
  export function enabledActions() {
    return Object.keys(ACTIONS).filter((id) => actionEnabled(id));
  }

  // 元素级动作 (hide / mask) 的规则查询 —— 供不具备完整 rule 段语义的调用方使用 (如 BgImageEngine)。
  //  走同一来源表 (resolveStage), 只把结果过滤为元素级动作, 不新增第二处规则读取点。
  //  ctx 刻意只给 src='' : protect / forceInvert / favicon 三条需要 ctx 的来源自然不会命中,
  //  等价于"只查学习规则中的元素级动作"。
  export function resolveElementAction(el) {
    const c = resolveStage(el, { src: '' }, 'rule');
    if (c && (c.actionId === 'hide' || c.actionId === 'mask')) return c;
    return null;
  }

  // 已解析候选的落点 (v5.0): 按 actionId 派发到对应执行器, 并尊重 actionEnabled。
  //  动作关闭时执行 revert 以确保不留残留标记 (开关即回滚)。
  export function applyResolvedAction(el, cand) {
    const aid = cand.actionId || 'invert';
    const act = ACTIONS[aid];
    if (!act) return false;
    if (!actionEnabled(aid)) {
      try { act.revert(el); } catch (e) { /* ignore */ }
      return false;
    }
    try {
      if (cand.verdict === 'invert') act.apply(el, cand.params, cand.reason);
      else act.revert(el);
    } catch (e) { /* ignore */ }
    // v5.3: 记下是哪条学习规则命中的 —— 用户随后覆盖它时用于负反馈降级 (design D-2)
    if (el && typeof el.setAttribute === 'function' && cand.stem && state.learnDemote !== false) {
      try { el.setAttribute('data-svi-rule-stem', cand.stem); } catch (e2) { /* ignore */ }
    }
    // v5.3: 形状先验的学习来源 —— 规则命中的结论同样是"跨站可泛化"的证据 (design D-4)
    if (cand.reason === 'learned' && el) {
      try {
        const sig = shapeSignature(el);
        if (sig) shapeStore.bump(sig, cand.verdict === 'invert' ? 'invert' : 'keep', profileKey());
      } catch (e2) { /* ignore */ }
    }
    // v5.2: 元素级动作被施加时同样进会话日志与撤销栈
    if (cand.verdict === 'invert' && (aid === 'hide' || aid === 'mask')) {
      recordProcessed(el, aid, cand.reason, '');
      pushUndo({ el: el, src: '', actionId: aid, reason: cand.reason, at: Date.now() });
    }
    return true;
  }

  // v5.3 自动收紧 (design D-3): 只朝"减少误反"的方向自动动作; 放松必须用户点。
  export function maybeAutoCalibrate() {
    try {
      if (state.calibrateAuto === false) return;
      const host = profileKey();
      const s = calibrate.suggest(host);
      if (s.direction !== 'tighten') return;
      if (calibrate.apply(host, 'tighten')) {
        showToast('已按你的修正自动收紧本站判定（' + s.reason + '）· 可在 元素动作 里恢复默认');
      }
    } catch (e) { /* ignore */ }
  }

  // v5.3 判定来源分布 (纯函数, 单测契约): 从会话日志聚合, 不重新扫描页面
  export function sourceDistribution(entries) {
    const out = { byReason: {}, byAction: {}, total: 0 };
    try {
      for (const e of (entries || [])) {
        if (!e) continue;
        const r = e.reason || 'unknown';
        const a = e.actionId || 'invert';
        out.byReason[r] = (out.byReason[r] || 0) + 1;
        out.byAction[a] = (out.byAction[a] || 0) + 1;
        out.total += 1;
      }
    } catch (e) { /* ignore */ }
    return out;
  }

  // v5.3 规则合并 (纯函数, 单测契约; design D-5)
  //   一致 → hits 取**大**(不累加); 冲突 → 保留 hits 高者 (相等留本地); 新条目 → 追加。
  //   取大而非累加的理由: 累加会让一份分享的规则包变成**权重放大器** ——
  //   反复导入同一文件即可把某条规则刷成强规则, 这是可被利用的污染。
  export function mergeRulesInto(localRules, incomingRules) {
    const map = new Map();
    for (const r of (localRules || [])) {
      if (r && r.stem) map.set(r.stem, { stem: r.stem, action: r.action, hits: r.hits || 0, lastAt: r.lastAt || 0 });
    }
    let conflicts = 0;
    let added = 0;
    for (const r of (incomingRules || [])) {
      if (!r || !r.stem) continue;
      const prev = map.get(r.stem);
      if (!prev) {
        map.set(r.stem, { stem: r.stem, action: r.action, hits: r.hits || 0, lastAt: r.lastAt || 0 });
        added += 1;
        continue;
      }
      if (prev.action === r.action) {
        prev.hits = Math.max(prev.hits, r.hits || 0);
        prev.lastAt = Math.max(prev.lastAt, r.lastAt || 0);
      } else {
        conflicts += 1;
        if ((r.hits || 0) > (prev.hits || 0)) {
          map.set(r.stem, { stem: r.stem, action: r.action, hits: r.hits || 0, lastAt: r.lastAt || 0 });
        }
      }
    }
    return { rules: Array.from(map.values()), conflicts: conflicts, added: added };
  }

  // ===== 页级动作的 DOM 载体 (v5.0 阶段 B) =====
  //   dim: 一个 fixed 全页层 (pointer-events:none, z-index 低于胶囊/面板/弹窗)
  //   peek: html 上的类门 (与现有 html.svi-hover-restore 同一偏好驱动, 见 ACTIONS.peek 注释)
  let pageDimNode = null;

  export function applyPageDim(on) {
    try {
      if (!on) {
        if (pageDimNode) {
          try { pageDimNode.remove(); } catch (e) { /* ignore */ }
          pageDimNode = null;
        }
        return 'dim-off';
      }
      if (pageDimNode) return 'dim-on';
      const node = document.createElement('div');
      node.className = 'svi-page-dim';
      node.setAttribute('aria-hidden', 'true');
      (document.body || document.documentElement).appendChild(node);
      pageDimNode = node;
      return 'dim-on';
    } catch (e) {
      return 'dim-error';
    }
  }

  export function setPeekGate(on) {
    try {
      const de = document.documentElement;
      if (!de) return '';
      de.classList.toggle('svi-peek-on', !!on);
    } catch (e) { /* ignore */ }
    return on ? 'peek-on' : 'peek-off';
  }

  // 遮罩参数的 CSS 变量同步 —— JS 侧 MASK_PRESETS 是唯一真源, CSS 只消费变量
  // (避免预设值在 JS 与 CSS 两处重复定义而漂移; 同时不用 inline style, 遵守属性写点收口纪律)
  export function syncMaskVars() {
    try {
      const de = document.documentElement;
      if (!de || !de.style) return;
      for (const id of Object.keys(MASK_PRESETS)) {
        const p = MASK_PRESETS[id];
        de.style.setProperty('--svi-mask-' + id + '-color', p.color);
        de.style.setProperty('--svi-mask-' + id + '-opacity', String(p.opacity));
        de.style.setProperty('--svi-mask-' + id + '-blur', (p.blur || 0) + 'px');
        de.style.setProperty('--svi-mask-' + id + '-hover', String(p.hoverOpacity));
      }
      // 用户可调全局旋钮 (面板): 悬停揭开后的不透明度 / 毛玻璃模糊半径
      const hover = typeof state.maskHoverOpacity === 'number' ? state.maskHoverOpacity : 0.15;
      const blur = typeof state.maskBlur === 'number' ? state.maskBlur : 8;
      de.style.setProperty('--svi-mask-hover', String(Math.max(0, Math.min(1, hover))));
      de.style.setProperty('--svi-mask-blur-user', Math.max(0, Math.min(40, blur)) + 'px');
      de.style.setProperty('--svi-mask-dim-rest', String(Math.max(0, Math.min(1, typeof state.pageDimOpacity === 'number' ? state.pageDimOpacity : 0.35))));
    } catch (e) { /* ignore */ }
  }

  // 有序来源表。stage: 'override' (快照前) | 'rule' (快照后)
  // 顺序即优先级, 不得重排; 新增来源只改本表, 不改调用点 (v5.0 AC-1 唯一性)。
  export const SOURCES = [
    // —— stage 'override' (决策快照之前) ——
    {
      // v5.0 A13: 元素属性手动结论 (data-svi-manual) —— 服务无 src 的元素 (canvas / 背景图元素),
      //   这类元素没有 src 键可查, 属性是唯一真源。置于 manual 之前: 属性是 per-element 的一手证据,
      //   且与写点 arbitrate 的读取顺序 (manualStateFor 先读属性) 保持一致。
      id: 'manualElement', stage: 'override',
      resolve(el, ctx) {
        if (!el || typeof el.getAttribute !== 'function') return null;
        const m = el.getAttribute('data-svi-manual');
        if (m === 'invert') return { verdict: 'invert', reason: 'manual', force: true };
        if (m === 'restore') return { verdict: 'keep', reason: 'manual', force: true };
        return null;
      },
    },
    {
      id: 'manual', stage: 'override',
      resolve(el, ctx) {
        const src = ctx && ctx.src;
        if (!src) return null;
        const ov = state.manualOverrides[manualOverrideKey(profileKey(), src)];
        if (ov === 'invert') return { verdict: 'invert', reason: 'manual', force: true };
        if (ov === 'restore') return { verdict: 'keep', reason: 'manual', force: true };
        return null;
      },
    },
    {
      id: 'elementRule', stage: 'override',
      resolve(el, ctx) {
        const erule = firstMatchingElementRule(el, (ctx && ctx.elementRules) || []);
        if (!erule) return null;
        // v5.0 A13: 透传原始 rule.action —— 调用方需要区分动作集之外的动作
        // (当前唯一: 'recolor' 局部改色, 由 backgroundReplace 引擎处理, 不属 ACTIONS)。
        // 本来源仍是 firstMatchingElementRule 的唯一调用点 (AC-1 唯一性)。
        const action = erule.action === 'invert' ? 'invert' : (erule.action === 'keep' || erule.action === 'protect' ? 'keep' : erule.action);
        return { verdict: action === 'invert' ? 'invert' : 'keep', action: action, reason: 'element-rule', force: true };
      },
    },

    // —— stage 'rule' (决策快照之后; 顺序 learned → seedProtect → faviconSkip → seedForceInvert) ——
    //   注意 favicon 判定夹在 protect 与 forceInvert 之间, 是现行代码的实际顺序, 不得合并或重排。
    //   v5.3 分级: learnGrading 关时只有 `learned` 生效 (表内容与 v5-1 生效集合一致, 零回归);
    //   开时换成 learnedStrong (种子之前) + learnedWeak (种子之后、像素门之前) ——
    //   恰好实现"弱规则只能覆盖像素结论, 不能压过种子"。
    {
      id: 'learned', stage: 'rule',
      enabled: () => !learnGradingOn(),
      resolve(el) { return learnedResolve(el); },
    },
    {
      id: 'learnedStrong', stage: 'rule',
      enabled: () => learnGradingOn(),
      resolve(el) { return learnedResolve(el, 'strong'); },
    },
    {
      id: 'seedProtect', stage: 'rule',
      resolve(el, ctx) {
        if (safeMatches(el, (ctx && ctx.protect) || [])) return { verdict: 'keep', reason: 'protected' };
        return null;
      },
    },
    {
      id: 'faviconSkip', stage: 'rule',
      resolve(el, ctx) {
        const src = ctx && ctx.src;
        if (src && /\.(ico|cur)(\?.*)?$/i.test(src)) return { verdict: 'skip', reason: 'favicon' };
        return null;
      },
    },
    {
      id: 'seedForceInvert', stage: 'rule',
      resolve(el, ctx) {
        if (safeMatches(el, (ctx && ctx.forceInvert) || [])) return { verdict: 'invert', reason: 'seed-force' };
        return null;
      },
    },
    {
      // v5.3 (design D-1): 弱学习规则 —— 只能在所有种子之后、像素门之前出结论。
      // 语义提示: 这**不是** PRD R4 写的"仅像素证据缺失时生效"(现有管线上无法表达,
      // 该段必然抢在像素之前), 面板与 README 如实写明, 不假装等价。
      id: 'learnedWeak', stage: 'rule',
      enabled: () => learnGradingOn(),
      resolve(el) { return learnedResolve(el, 'weak'); },
    },
    {
      // v5.3 (design D-4): 形状先验 —— 最弱兜底, 位置在所有规则之后; 默认关。
      id: 'shapePrior', stage: 'rule',
      enabled: () => state.shapePrior === true,
      resolve(el, ctx) { return shapePriorResolve(el, ctx); },
    },
  ];

  export function resolveStage(el, ctx, stage) {
    for (let i = 0; i < SOURCES.length; i++) {
      const s = SOURCES[i];
      if (s.stage !== stage) continue;
      // v5.3: 来源可按开关参与或退场 (enabled() 缺省 = 恒参与)。
      //   分级/形状先验都靠这一点做到"关时不改变生效集合"。
      if (typeof s.enabled === 'function') {
        let on = false;
        try { on = !!s.enabled(); } catch (e) { on = false; }
        if (!on) continue;
      }
      let r = null;
      try { r = s.resolve(el, ctx || {}); } catch (e) { r = null; }
      if (r) {
        if (!r.source) r.source = s.id;
        return r;
      }
    }
    return null;
  }

  // 当前生效的来源 id 列表 (按 stage 分组) —— 单测与面板用它核验"关时集合不变"。
  export function effectiveSourceIds(stage) {
    const out = [];
    for (const s of SOURCES) {
      if (stage && s.stage !== stage) continue;
      if (typeof s.enabled === 'function') {
        let on = false;
        try { on = !!s.enabled(); } catch (e) { on = false; }
        if (!on) continue;
      }
      out.push(s.id);
    }
    return out;
  }

  export function learnGradingOn() {
    return state.learnGrading === true;
  }

  // 学习规则来源的统一解析 (design D-1): strength 缺省表示"不分级"(即 v5-1 语义)
  export function learnedResolve(el: any, strength?: any) {
    const rule = ruleLearner.decideRuleFor(profileKey(), el, strength);
    if (!rule) return null;
    const a = rule.action;
    if (a === 'invert') return { verdict: 'invert', reason: 'learned', actionId: 'invert', stem: rule.stem };
    if (a === 'protect') return { verdict: 'keep', reason: 'learned', actionId: 'invert', stem: rule.stem };
    // v5.0 阶段 B: 学习规则可承载元素级动作 (由『永久屏蔽』/『遮罩』写入)
    if (a === 'hide') return { verdict: 'invert', reason: 'learned', actionId: 'hide', stem: rule.stem };
    if (a === 'mask') return { verdict: 'invert', reason: 'learned', actionId: 'mask', stem: rule.stem };
    return null;
  }

  // 形状先验来源 (design D-4; 默认关)。命中条件: 该形状在 >= shapeMinHosts 个不同 host 上
  // 方向一致, 且当前 host 没有更具体的规则命中。
  export function shapePriorResolve(el: any, _ctx?: any) {
    try {
      const sig = shapeSignature(el);
      if (!sig) return null;
      const rec = shapeStore.get(sig);
      if (!rec) return null;
      const minHosts = Math.max(2, Math.min(20, Number(state.shapeMinHosts) || 3));
      if ((rec.hosts ? Object.keys(rec.hosts).length : 0) < minHosts) return null;
      if (rec.invert > rec.keep) return { verdict: 'invert', reason: 'shape-prior' };
      if (rec.keep > rec.invert) return { verdict: 'keep', reason: 'shape-prior' };
      return null;
    } catch (e) {
      return null;
    }
  }

  // 反色状态写点唯一收口 (v4.6 C3): 所有决策来源的 data-svi-inverted 写入/摘除一律经此门。
  // 规则 (v4.6 C2): 非 manual 来源写入前先解析手动结论 —— 手动结论存在则以其为准 (幂等占优),
  // 杜绝 fx 投递回调 / canvas 首扫 / 重扫把用户 Alt+点击结论拉回。
  // 例外: reason='manual' (手动本身) 与 'fx-mutex' (fx 投递与滤镜互斥的机械摘除) 直写。
  // 返回实际生效的原因码 ('manual' = 发生了手动占优改写)。
  // v5.0: 仲裁逻辑提升至 arbitrate() (单一实现), 本函数改为其调用方。
  export function applyInvertState(el: any, wantInvert: any, reason?: any) {
    // 守卫放宽为能力检测: 测试桩/跨壳元素可能没有 nodeType (只要求可读写属性)
    if (!el || typeof el.setAttribute !== 'function' || typeof el.getAttribute !== 'function') return reason || '';
    const c = arbitrate(el, {
      verdict: wantInvert ? 'invert' : 'keep',
      reason: reason,
    });
    const want = c.verdict === 'invert';
    const why = c.reason;
    try {
      const cur = el.getAttribute('data-svi-inverted') === 'true';
      if (cur !== want) {
        if (want) {
          el.setAttribute('data-svi-inverted', 'true');
          try { StatsManager.count('imagesInverted'); } catch (e2) { /* ignore */ }
        } else {
          el.removeAttribute('data-svi-inverted');
        }
      }
    } catch (e) { /* ignore */ }
    return why;
  }
  // v4.6 baseline 原实现见 git 历史 (commit 3dcbb1a 的 applyInvertState) —— 未以注释保留:
  // 其内部的 `/* ignore */` 会提前闭合外层块注释, 属已知语法陷阱。

  // ==========================================
  // 4.8 v5.0 撤销栈 / 可交互提示 / 误反哨兵 (任务 v5-2)
  //   设计: .trellis/tasks/09-25-v5-review-undo/design.md §D-1 / §D-2 / §D-3 / §D-6
  //   撤销栈**仅内存** (标签页隔离, 与 runtime 同纪律), 且只收"脚本自动做出的"结论 ——
  //   手动 (manual) 与用户显式元素规则 (element-rule) 是用户意志, 提供"撤销用户自己"没有语义。
  // ==========================================

  // 非自动来源 (不入撤销栈)。本项目的 reason 码同时充当来源标签 (v5.1 SOURCES 的设计)。
  const NON_AUTO_REASONS = { manual: 1, 'element-rule': 1 };

  export function isAutoReason(reason) {
    return !NON_AUTO_REASONS[reason];
  }

  export const undoStack = { items: [] };

  export function undoMax() {
    return Math.max(1, Math.min(100, Number(state.undoStackSize) || 30));
  }

  // 入栈 (仅自动结论; 手动动作与 keep/skip 不入栈 —— 后者没有可见状态可回退)
  export function pushUndo(entry) {
    try {
      if (state.undoEnabled === false) return;
      if (!entry || !isAutoReason(entry.reason)) return;
      undoStack.items.push(entry);
      const m = undoMax();
      if (undoStack.items.length > m) undoStack.items.splice(0, undoStack.items.length - m);
      scheduleUndoToast();
    } catch (e) { /* ignore */ }
  }

  // 撤销 = **反事实回退** (design §D-2): 摘除标记 + 删除决策快照 + 清 checked 标记并重扫。
  // 刻意不写成"改成 keep" —— 那会把一个从未被脚本判定的元素错误地钉成 keep。
  // 撤销 = **反事实回退 + 持久化用户否决** (§D-2 的修正, 见 implement.md「与计划的偏离」)。
  //
  // 只摘属性 + 删快照是**不够**的: 像素证据没变, 下一次扫描会得到完全相同的结论, 撤销随即被
  // 撤销掉 —— 那就等于没撤销 (正是用户抱怨的"错了只能手动点")。因此默认还写一条"用户否决"
  // 结论 (与 Alt+点击还原同语义), 使其真正持久。
  //   remember=false → 只做机械回退 (不写结论), 供内部工具使用; 用户可见路径一律 true。
  export function undoEntry(e: any, remember?: any) {
    if (!e) return false;
    const act = ACTIONS[e.actionId || 'invert'];
    try { if (act && e.el && typeof e.el.getAttribute === 'function') act.revert(e.el); } catch (err) { /* ignore */ }
    // 清掉 checked 标记 —— 纯 DOM 操作, 不得依赖引擎在场 (测试桩里没有引擎)
    try { if (e.el && typeof e.el.removeAttribute === 'function') e.el.removeAttribute('data-svi-checked-src'); } catch (err) { /* ignore */ }

    if (remember !== false) {
      try {
        if (e.actionId === 'invert' || e.actionId === 'bgInvert' || !e.actionId) {
          if (e.src) addManualOverride(state.manualOverrides, manualOverrideKey(profileKey(), e.src), 'restore', 400);
          if (e.el && typeof e.el.setAttribute === 'function') e.el.setAttribute('data-svi-manual', 'restore');
          savePrefs();
        } else if (e.actionId === 'hide' && e.el) {
          e.el.setAttribute('data-svi-manual-hide', 'show');
        } else if (e.actionId === 'mask' && e.el) {
          e.el.setAttribute('data-svi-manual-mask', 'clear');
        }
      } catch (err) { /* ignore */ }
    }

    const eng = (window.__svi && window.__svi.engines) ? window.__svi.engines.image : null;
    if (eng) {
      try { if (e.src) eng.decisionBySrc.delete(e.src); } catch (err) { /* ignore */ }
      try { if (e.el) eng.observe(e.el); } catch (err) { /* ignore */ }
    }
    return true;
  }

  // 撤销最近 n 条 (LIFO 逆序)。返回实际撤销条数。
  export function undoLast(n) {
    const want = Math.max(1, Number(n) || 1);
    let done = 0;
    for (let i = 0; i < want; i++) {
      const e = undoStack.items.pop();
      if (!e) break;
      if (undoEntry(e)) done++;
    }
    return done;
  }

  // ===== 可交互提示 (独立节点, 刻意不复用 showToast —— 后者 pointer-events:none 且被 v4.6 断言覆盖) =====
  export function hideActionToast() {
    try {
      const box = document.getElementById('svi-action-toast');
      if (box) { box.style.opacity = '0'; box.style.pointerEvents = 'none'; }
    } catch (e) { /* ignore */ }
  }

  export function showActionToast(msg: any, actionLabel: any, onAction: any, timeoutMs?: any) {
    if (state.actionToast === false) return null;
    try {
      let box = document.getElementById('svi-action-toast');
      if (!box) {
        box = document.createElement('div');
        box.id = 'svi-action-toast';
        box.style.cssText = `
          position: fixed;
          bottom: 30px;
          left: 50%;
          transform: translateX(-50%);
          background: rgba(var(--svi-bg-rgb), 0.94);
          color: var(--svi-text-strong);
          padding: 7px 10px 7px 14px;
          border-radius: 20px;
          font-size: 12px;
          font-weight: 500;
          border: 1px solid var(--svi-outline);
          box-shadow: 0 4px 16px rgba(var(--svi-black-rgb), 0.5);
          z-index: 2147483647;
          display: flex;
          align-items: center;
          gap: 10px;
          transition: opacity 0.2s ease;
          opacity: 0;
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        `;
        (document.body || document.documentElement).appendChild(box);
      }
      box.textContent = '';
      const span = document.createElement('span');
      span.textContent = String(msg == null ? '' : msg);
      box.appendChild(span);
      if (actionLabel && typeof onAction === 'function') {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.textContent = String(actionLabel);
        btn.style.cssText = 'background:rgba(var(--svi-fg-rgb),0.18);color:var(--svi-fg);border:1px solid rgba(var(--svi-fg-rgb),0.45);'
          + 'border-radius:12px;padding:3px 10px;font-size:12px;font-weight:600;cursor:pointer;font-family:inherit;';
        btn.addEventListener('click', (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          try { onAction(); } catch (err) { /* ignore */ }
          hideActionToast();
        });
        box.appendChild(btn);
      }
      box.style.pointerEvents = 'auto';
      box.style.opacity = '1';
      clearTimeout(box._timer);
      box._timer = setTimeout(() => hideActionToast(), timeoutMs || 4000);
      return box;
    } catch (e) {
      try { showToast(msg); } catch (e2) { /* ignore */ }
      return null;
    }
  }

  // 批量提示: **只在批量发生时提示** (单张自动反色不弹 —— 现状本就不弹, 每张都弹会变成噪音)。
  // 阈值 3; 收集窗口 150ms (跨 flush 的相邻决策也能合并进同一条)。
  const undoBatch = { n: 0, timer: null };
  function scheduleUndoToast() {
    if (state.actionToast === false) return;
    undoBatch.n += 1;
    if (undoBatch.timer) return;
    undoBatch.timer = setTimeout(() => {
      undoBatch.timer = null;
      const n = undoBatch.n;
      undoBatch.n = 0;
      if (n < 3) return;
      showActionToast('已自动处理 ' + n + ' 个元素', '撤销', () => {
        const done = undoLast(n);
        showToast(done ? ('已撤销 ' + done + ' 个') : '没有可撤销的记录');
      });
    }, 150);
  }

  // ===== 误反/误保哨兵记录器 (design §D-6; v5-3 阈值自校准读同一份数据) =====
  const CORRECTIONS_KEY = 'corrections';
  const SENTINEL_WINDOW_MS = 24 * 3600 * 1000;

  export const corrections = {
    data: null,
    load() {
      if (this.data) return this.data;
      let d = null;
      try { d = Store.get(CORRECTIONS_KEY, null); } catch (e) { d = null; }
      if (!d || typeof d !== 'object' || Array.isArray(d)) d = {};
      this.data = d;
      return d;
    },
    host(h) {
      const d = this.load();
      const k = String(h == null ? '' : h);
      let hd = d[k];
      if (!hd || typeof hd !== 'object' || Array.isArray(hd)) hd = {};
      if (typeof hd.falseInvert !== 'number') hd.falseInvert = 0;
      if (typeof hd.falseKeep !== 'number') hd.falseKeep = 0;
      if (!hd.perSrc || typeof hd.perSrc !== 'object' || Array.isArray(hd.perSrc)) hd.perSrc = {};
      if (!hd.perStem || typeof hd.perStem !== 'object' || Array.isArray(hd.perStem)) hd.perStem = {};
      d[k] = hd;
      return hd;
    },
    // kind: 'falseInvert' (被判反色但用户还原) | 'falseKeep' (被判不反但用户强制反色)
    // 返回 { srcHits, stemHits } —— 供哨兵判阈 (窗口内命中数)
    bump(h, kind, src, stem) {
      if (state.errorSentinel === false) return null;
      try {
        const hd = this.host(h);
        const now = Date.now();
        if (kind === 'falseKeep') hd.falseKeep = (hd.falseKeep || 0) + 1;
        else hd.falseInvert = (hd.falseInvert || 0) + 1;
        hd.at = now;
        const tick = (bag, key) => {
          if (!key) return 0;
          const prev = bag[key];
          const rec = (prev && now - (prev.at || 0) < SENTINEL_WINDOW_MS) ? { n: (prev.n || 0) + 1, at: now } : { n: 1, at: now };
          bag[key] = rec;
          return rec.n;
        };
        const srcHits = tick(hd.perSrc, src);
        const stemHits = tick(hd.perStem, stem);
        // perSrc / perStem 各自有界 (LRU 200), 防无界增长
        const cap = (bag) => {
          const keys = Object.keys(bag);
          if (keys.length <= 200) return;
          keys.sort((a, b) => (bag[a].at || 0) - (bag[b].at || 0));
          for (const k of keys.slice(0, keys.length - 200)) delete bag[k];
        };
        cap(hd.perSrc);
        cap(hd.perStem);
        this.persist();
        return { srcHits: srcHits, stemHits: stemHits };
      } catch (e) {
        return null;
      }
    },
    // 只读访问 (面板展示 / v5-3 自校准)
    stats(h) {
      try {
        const hd = this.host(h);
        return { falseInvert: hd.falseInvert || 0, falseKeep: hd.falseKeep || 0, at: hd.at || 0 };
      } catch (e) {
        return { falseInvert: 0, falseKeep: 0, at: 0 };
      }
    },
    persist() {
      try { Store.set(CORRECTIONS_KEY, this.load()); } catch (e) { /* ignore */ }
    },
  };

  // ===== v5.2「本页已处理」会话日志 =====
  //   与「全部媒体」视图的区别: 前者是"脚本这次改了什么", 后者是"页面上有什么"。
  //   仅内存; 持元素引用但**每次入栈先 prune 掉已脱离文档的**, 且容量 300 —— 有界且随标签页释放。
  export const processedLog = {
    items: [],
    MAX: 300,
    prune() {
      this.items = this.items.filter((x) => { try { return !!(x.el && x.el.isConnected); } catch (e) { return false; } });
    },
    push(e) {
      this.items.push(e);
      if (this.items.length > this.MAX) this.items.splice(0, this.items.length - this.MAX);
    },
    clear() { this.items.length = 0; },
  };

  // 反色侧原因码中文映射 (刻意**不合并**进 SKIP_REASON_ZH —— 那张表的键是"跳过原因", 语义不同)
  export const REASON_ZH = {
    pixel: '像素判定',
    // v6.0 区域分割来源 (阶段 6 接缝新增的 reason 码; source 仍是 'pixel', 不改 SOURCES 形状)
    region: '区域分割判定',
    learned: '学习规则',
    protected: '种子保护',
    'seed-force': '种子强制反色',
    favicon: 'favicon',
    'element-rule': '本站元素规则',
    manual: '手动结论',
    'masked-dark': '暗色遮罩否决（保持原样）',
    'transparent-light': '透明底（保持原样）',
    'hidden-rule': '学习规则 · 屏蔽',
    'mask-rule': '学习规则 · 遮罩',
    // v5.4 动图三条 (面板与分布聚合共用)
    'animated-light': '动图 · 全帧浅色',
    'animated-dark': '动图 · 全帧深色',
    'animated-mixed': '动图 · 混合场景（默认保持原样，不支持逐帧切换）',
    'animated-empty': '动图 · 未能取到帧',
    'shape-prior': '形状先验（跨站）',
    skip: '跳过',
  };

  // ==========================================
  // 4.9 v5.5 加载前遮罩 (0.7.0 修复前景像素真遮罩)
  //     设计: .trellis/tasks/09-25-v5-mask-guard/design.md
  //
  //     **形态说明**: 用户脚本与扩展均已设为 document-start；扩展形态可稳定抢在首帧前
  //     完成文档黑底与媒体遮罩，油猴脚本受管理器注入时机影响可能略晚，详见 LIMITATIONS.md。
  // ==========================================
  const SITE_MEDIA_KEY = 'siteMedia';
  const SITE_MEDIA_MAX = 200;

  export const siteMediaStore = {
    data: null,
    pending: 0,
    flushTimer: null,
    load() {
      if (this.data) return this.data;
      let d = null;
      try { d = Store.get(SITE_MEDIA_KEY, null); } catch (e) { d = null; }
      if (!d || typeof d !== 'object' || Array.isArray(d)) d = {};
      this.data = d;
      return d;
    },
    host(h) {
      const d = this.load();
      const k = String(h == null ? '' : h);
      let hd = d[k];
      if (!hd || typeof hd !== 'object' || Array.isArray(hd)) hd = {};
      if (typeof hd.seen !== 'number') hd.seen = 0;
      if (typeof hd.inverted !== 'number') hd.inverted = 0;
      d[k] = hd;
      return hd;
    },
    // 决策落点调用。写入走 1s 去抖 —— 首屏可能连落几十条决策, 逐条落盘没意义。
    record(h, inverted) {
      try {
        const hd = this.host(h);
        hd.seen = (hd.seen || 0) + 1;
        if (inverted) hd.inverted = (hd.inverted || 0) + 1;
        hd.at = Date.now();
        const d = this.load();
        const keys = Object.keys(d);
        if (keys.length > SITE_MEDIA_MAX) {
          keys.sort((a, b) => (d[a].at || 0) - (d[b].at || 0));
          for (const k of keys.slice(0, keys.length - SITE_MEDIA_MAX)) delete d[k];
        }
        if (this.flushTimer) return;
        this.flushTimer = setTimeout(() => {
          this.flushTimer = null;
          this.persist();
        }, 1000);
      } catch (e) { /* ignore */ }
    },
    rate(h) {
      try {
        const hd = this.host(h);
        return hd.seen > 0 ? (hd.inverted / hd.seen) : 0;
      } catch (e) { return 0; }
    },
    stats(h) {
      try {
        const hd = this.host(h);
        return { seen: hd.seen || 0, inverted: hd.inverted || 0, at: hd.at || 0 };
      } catch (e) { return { seen: 0, inverted: 0, at: 0 }; }
    },
    persist() { try { Store.set(SITE_MEDIA_KEY, this.load()); } catch (e) { /* ignore */ } },
  };

  // 本站"已知会反色"门 (纯函数, 单测契约): 四类条件任一即可。**首访站点一律不遮**。
  export function maskShouldArm(host, opts) {
    const o = opts || {};
    try {
      if (o.override === 'off') return { armed: false, reason: '本站已被你设为不遮' };
      if (o.override === 'on') return { armed: true, reason: '本站被你强制启用' };
      if (o.hasForceInvert) return { armed: true, reason: '本站内置规则含强制反色选择器' };
      if (o.hasLearnedInvert) return { armed: true, reason: '本站存在学习到的反色规则' };
      const seen = Number(o.seen) || 0;
      const minSeen = Math.max(1, Math.min(50, Number(o.minSeen) || 5));
      const rate = seen > 0 ? (Number(o.inverted) || 0) / seen : 0;
      const th = typeof o.rateThreshold === 'number' ? o.rateThreshold : 0.35;
      const pct = Math.round(rate * 100);
      // 抢先深色 / 零白色占位: 首访也武装, 判定结果或预算兜底后立即放行
      if (seen >= minSeen && rate >= th) {
        return { armed: true, reason: '上次本站反色率 ' + pct + '%（≥' + Math.round(th * 100) + '%）' };
      }
      if (seen > 0) return { armed: true, reason: '上次本站反色率 ' + pct + '% 未达门，但为避免白色占位仍先遮罩' };
      return { armed: true, reason: '本站尚无历史记录，先遮罩避免白色占位' };
    } catch (e) {
      return { armed: false, reason: '门判定失败' };
    }
  }

  // ===== 元素级 pending 遮罩 =====
  //   打标阶段是**同步热路径**: 只写属性, **绝不读布局** (不调 gBCR / gComputedStyle)。
  export const pendingMask = {
    armed: false,
    count: 0,
    settled: 0,
    totalMs: 0,
    t0: 0,
    bgTimer: null,
    elTimers: null,
    observer: null,
    // 已打标元素的集合 (有界: 受 maskMaxElements 约束)。
    //   settleAll 走它而不是全文档 querySelector —— 更快, 且不依赖 DOM 查询能力 (可单测)。
    pending: new Set(),
    tag(el) {
      try {
        if (!this.armed || runtime.maskPaused) return false;
        if (!el || typeof el.setAttribute !== 'function' || typeof el.getAttribute !== 'function') return false;
        if (el.getAttribute('data-svi-pending') !== null || el.getAttribute('data-svi-settled') !== null) return false;
        // 用户已表态的元素直接放行 (不打标, 也不留 settled——它本来就不该被藏)
        if (el.getAttribute('data-svi-manual') !== null) return false;
        const strict = state.strictImageVeil === true;
        const max = strict ? 5000 : Math.max(1, Math.min(500, Number(state.maskMaxElements) || 80));
        if (this.count >= max) {
          if (!this._over) {
            this._over = true;
            StatsManager.count('maskBudgetExceeded');
          }
          return false;
        }
        if (!this.t0) this.t0 = Date.now();
        el.setAttribute('data-svi-pending', '');
        this.pending.add(el);
        this.count += 1;
        // 严格防白闪全黑遮罩模式(可选项): 不触发 1200ms 全局提前摘罩, 宁可等反色完成也绝不闪白
        if (!strict && !this.bgTimer) {
          this.bgTimer = setTimeout(() => {
            this.bgTimer = null;
            this.settleAll('budget');
          }, Math.max(200, Math.min(5000, Number(state.maskBudgetMs) || 1200)));
        }
        // 单元素超时兜底 (strict 模式放宽至 15000ms 防死图卡黑, 并监听 error 立即放行)
        try {
          this.elTimers = this.elTimers || new Set();
          const elTimeout = strict ? 15000 : Math.max(200, Math.min(5000, Number(state.maskSettleTimeoutMs) || 800));
          const t = setTimeout(() => {
            this.elTimers.delete(t);
            this.settle(el, 'timeout');
          }, elTimeout);
          this.elTimers.add(t);
          if (strict && typeof el.addEventListener === 'function') {
            el.addEventListener('error', () => { this.settle(el, 'error'); }, { once: true });
          }
        } catch (e) { /* ignore */ }
        return true;
      } catch (e) { return false; }
    },
    // 严格防白闪全黑遮罩模式下, 懒加载/灯箱切图换 src 时重新武装遮罩
    rearm(el: any) {
      try {
        if (!this.armed || runtime.maskPaused || state.strictImageVeil !== true) return false;
        if (!el || typeof el.removeAttribute !== 'function') return false;
        if (el.getAttribute('data-svi-manual') !== null) return false;
        el.removeAttribute('data-svi-settled');
        return this.tag(el);
      } catch (e) { return false; }
    },
    settle(el: any, reason?: any) {
      try {
        if (!el || typeof el.getAttribute !== 'function') return false;
        if (el.getAttribute('data-svi-pending') === null) return false;
        el.removeAttribute('data-svi-pending');
        el.setAttribute('data-svi-settled', String(reason || '1'));
        this.pending.delete(el);
        this.count = Math.max(0, this.count - 1);
        this.settled += 1;
        if (this.t0) { this.totalMs += Date.now() - this.t0; this.t0 = 0; }
        return true;
      } catch (e) { return false; }
    },
    settleAll(reason) {
      try {
        if (this.bgTimer) { clearTimeout(this.bgTimer); this.bgTimer = null; }
        if (this.elTimers) {
          for (const t of this.elTimers) clearTimeout(t);
          this.elTimers.clear();
        }
        let n = 0;
        for (const el of Array.from(this.pending)) {
          if (this.settle(el, reason)) n += 1;
        }
        // 兜底: 集合可能漏掉(极端情况下的跨壳元素), 再按属性扫一遍
        try {
          document.querySelectorAll('[data-svi-pending]').forEach((el) => { if (this.settle(el, reason)) n += 1; });
        } catch (e) { /* ignore */ }
        this.pending.clear();
        this.count = 0;
        this.t0 = 0;
        if (reason === 'budget') StatsManager.count('maskBudgetExceeded');
        return n;
      } catch (e) { return 0; }
    },
    avgMs() {
      return this.settled > 0 ? Math.round(this.totalMs / this.settled) : 0;
    },
    // 逃生: Esc / 胶囊按钮 —— 摘除全部并**本会话暂停**
    escape() {
      const n = this.settleAll('escape');
      runtime.maskPaused = true;
      try { if (this.observer) this.observer.disconnect(); } catch (e) { /* ignore */ }
      showToast('已显示全部内容 · 本会话不再遮罩');
      return n;
    },
  };

  // ===== v5.3 形状签名与跨站先验 (design D-4) =====
  //   形状 = 与 host 解耦的元素"长相": tag + 排序后前 3 个 class 词元 + 尺寸桶 + 上下文词元。
  //   目的: 让"某个 host 上学到的结论"对新 host 上的同形元素形成**最弱先验** (冷启动加速)。
  //   刻意不用 getBoundingClientRect (只读 clientWidth/Height, 不触发强制布局)。
  const SHAPE_KEY = 'shapes';
  export const SHAPE_MAX = 500;
  const SHAPE_MAX_HOSTS = 20;

  export function shapeSizeBucket(el) {
    try {
      const w = (el && (el.clientWidth || 0)) || 0;
      const h = (el && (el.clientHeight || 0)) || 0;
      const max = Math.max(w, h);
      if (!max) return '0';
      if (max < 32) return 'xs';
      if (max < 96) return 's';
      if (max < 240) return 'm';
      if (max < 640) return 'l';
      return 'xl';
    } catch (e) { return '0'; }
  }

  function shapeCtxToken(el) {
    try {
      if (closestContextHit(el, CONTENT_CONTEXT_SELECTOR)) return 'content';
      if (closestContextHit(el, CHROME_CONTEXT_SELECTOR)) return 'chrome';
    } catch (e) { /* ignore */ }
    return 'unknown';
  }

  // 稳定签名: 同元素多次调用必须得到同一字符串 (class 先排序, 取前 3)
  export function shapeSignature(el) {
    try {
      if (!el) return '';
      const tag = String(el.tagName || '').toLowerCase();
      if (!tag) return '';
      let cls = [];
      if (el.className && typeof el.className === 'object' && el.className.baseVal !== undefined) {
        cls = String(el.className.baseVal || '').trim().split(/\s+/).filter(Boolean);
      } else if (typeof el.className === 'string') {
        cls = el.className.trim().split(/\s+/).filter(Boolean);
      }
      cls = cls.slice().sort().slice(0, 3);
      return tag + '|' + cls.join('.') + '|' + shapeSizeBucket(el) + '|' + shapeCtxToken(el);
    } catch (e) { return ''; }
  }

  export const shapeStore = {
    data: null,
    load() {
      if (this.data) return this.data;
      let d = null;
      try { d = Store.get(SHAPE_KEY, null); } catch (e) { d = null; }
      if (!d || typeof d !== 'object' || Array.isArray(d)) d = {};
      this.data = d;
      return d;
    },
    get(sig) { try { return this.load()[sig] || null; } catch (e) { return null; } },
    // action: 'invert' | 'keep'。host 只做去重计数 (先验门要求"不同 host 数")
    bump(sig, action, host) {
      if (!sig) return null;
      try {
        const d = this.load();
        let rec = d[sig];
        if (!rec || typeof rec !== 'object' || Array.isArray(rec)) rec = { invert: 0, keep: 0, hosts: {} };
        if (!rec.hosts || typeof rec.hosts !== 'object' || Array.isArray(rec.hosts)) rec.hosts = {};
        if (action === 'invert') rec.invert = (rec.invert || 0) + 1;
        else if (action === 'keep') rec.keep = (rec.keep || 0) + 1;
        if (host) rec.hosts[String(host)] = Date.now();
        rec.at = Date.now();
        d[sig] = rec;
        // 有界: 条目 LRU 500, 每条 host 表上限 20 (防无界增长)
        const keys = Object.keys(d);
        if (keys.length > SHAPE_MAX) {
          keys.sort((a, b) => (d[a].at || 0) - (d[b].at || 0));
          for (const k of keys.slice(0, keys.length - SHAPE_MAX)) delete d[k];
        }
        const hk = Object.keys(rec.hosts);
        if (hk.length > SHAPE_MAX_HOSTS) {
          hk.sort((a, b) => (rec.hosts[a] || 0) - (rec.hosts[b] || 0));
          for (const k of hk.slice(0, hk.length - SHAPE_MAX_HOSTS)) delete rec.hosts[k];
        }
        this.persist();
        return rec;
      } catch (e) { return null; }
    },
    list() {
      const d = this.load();
      return Object.keys(d).map((sig) => {
        const r = d[sig] || {};
        return {
          sig: sig,
          invert: r.invert || 0,
          keep: r.keep || 0,
          hostCount: Object.keys(r.hosts || {}).length,
        };
      });
    },
    remove(sig) {
      const d = this.load();
      if (d[sig]) { delete d[sig]; this.persist(); return true; }
      return false;
    },
    persist() { try { Store.set(SHAPE_KEY, this.load()); } catch (e) { /* ignore */ } },
  };

  // ===== v5.3 阈值自校准建议 (design D-3: **只自动收紧**, 放松需手动) =====
  export const calibrate = {
    // 返回 { direction: 'tighten'|'loosen'|null, step, samples, rate, reason }
    suggest(host) {
      try {
        const st = corrections.stats(host);
        const total = (st.falseInvert || 0) + (st.falseKeep || 0);
        const min = Math.max(1, Math.min(50, Number(state.calibrateMinSamples) || 5));
        if (total < min) return { direction: null, step: 0, samples: total, rate: 0, reason: '样本不足' };
        const rate = (st.falseInvert || 0) / total;
        const th = typeof state.falseInvertRate === 'number' ? state.falseInvertRate : 0.3;
        if (rate > th) {
          return { direction: 'tighten', step: 3, samples: total, rate: rate, reason: '误反占比 ' + Math.round(rate * 100) + '% > ' + Math.round(th * 100) + '%' };
        }
        if (rate < (1 - th) && st.falseKeep >= min) {
          return { direction: 'loosen', step: 3, samples: total, rate: rate, reason: '误保占比 ' + Math.round((1 - rate) * 100) + '% > ' + Math.round(th * 100) + '%' };
        }
        return { direction: null, step: 0, samples: total, rate: rate, reason: '无需调整' };
      } catch (e) {
        return { direction: null, step: 0, samples: 0, rate: 0, reason: '计算失败' };
      }
    },
    // 应用一次校准: 写站点覆盖的阈值字段。
    //
    // **必须区分两条路径的阈值** —— 图片浅色判定用的是 imgLumCutoff / imgAreaThreshold / imgTolerance,
    // 而 whiteThreshold / lumThreshold 是**视频**的。误反计数不区分来源, 所以两侧一起收紧。
    apply(host, direction) {
      try {
        if (direction !== 'tighten' && direction !== 'loosen') return false;
        const sign = direction === 'tighten' ? 1 : -1;
        const ov = (state.siteOverrides = state.siteOverrides || {});
        const cur = (ov[host] && typeof ov[host] === 'object') ? ov[host] : {};
        const step = (v, def, lo, hi) => {
          const base = typeof v === 'number' ? v : def;
          return Math.round(Math.max(lo, Math.min(hi, base + sign * 3)) * 10) / 10;
        };
        // 图片侧: 抬高明度线 + 抬高面积门 = 更少图片被判"浅色" (收紧)
        cur.imgLumCutoff = step(cur.imgLumCutoff, Number(state.imgLumCutoff) || 180, 150, 215);
        cur.imgAreaThreshold = step(cur.imgAreaThreshold, Number(state.imgAreaThreshold) || 48, 30, 75);
        // 视频侧
        cur.whiteThreshold = step(cur.whiteThreshold, Number(state.whiteThreshold) || 60, 45, 80);
        cur.lumThreshold = step(cur.lumThreshold, Number(state.lumThreshold) || 210, 190, 230);
        cur.calibratedAt = Date.now();
        ov[host] = cur;
        savePrefs();
        // 触发后重置样本窗 (防震荡): 清掉本 host 的误反/误保计数, 保留 perSrc/perStem 供哨兵用
        try {
          const hd = corrections.host(host);
          hd.falseInvert = 0;
          hd.falseKeep = 0;
          corrections.persist();
        } catch (e2) { /* ignore */ }
        try { profileCache.clear(); } catch (e2) { /* ignore */ }
        try {
          const eng = window.__svi && window.__svi.engines ? window.__svi.engines.image : null;
          if (eng && typeof eng.clearCacheAndRescan === 'function') eng.clearCacheAndRescan();
        } catch (e2) { /* ignore */ }
        return true;
      } catch (e) {
        return false;
      }
    },
    // 恢复默认 (清掉站点级阈值覆盖)
    reset(host) {
      try {
        const ov = state.siteOverrides || {};
        const cur = ov[host];
        if (!cur || typeof cur !== 'object') return false;
        delete cur.imgLumCutoff;
        delete cur.imgAreaThreshold;
        delete cur.whiteThreshold;
        delete cur.lumThreshold;
        delete cur.calibratedAt;
        if (!Object.keys(cur).length) delete ov[host];
        savePrefs();
        try { profileCache.clear(); } catch (e2) { /* ignore */ }
        try {
          const eng = window.__svi && window.__svi.engines ? window.__svi.engines.image : null;
          if (eng && typeof eng.clearCacheAndRescan === 'function') eng.clearCacheAndRescan();
        } catch (e2) { /* ignore */ }
        return true;
      } catch (e) { return false; }
    },
    // 本 host 是否已被校准过 (面板展示)
    calibrated(host) {
      try {
        const cur = (state.siteOverrides || {})[host];
        return !!(cur && typeof cur.calibratedAt === 'number');
      } catch (e) { return false; }
    },
  };

  // 记一条"本页已处理" (同时供撤销栈与列表使用)
  export function recordProcessed(el: any, actionId: any, reason?: any, src?: any) {
    try {
      processedLog.prune();
      let stem = '';
      try { stem = selectorStem(el); } catch (e) { stem = ''; }
      processedLog.push({
        el: el,
        actionId: actionId,
        reason: reason || '',
        at: Date.now(),
        stem: stem,
        src: src || '',
      });
    } catch (e) { /* ignore */ }
  }

  export function showToast(msg) {
    let toast = null;
    try { toast = document.getElementById('svi-toast'); } catch (e) { return; }
    if (!toast) {
      try {
        toast = document.createElement('div');
        toast.id = 'svi-toast';
        toast.style.cssText = `
          position: fixed;
          bottom: 30px;
          left: 50%;
          transform: translateX(-50%);
          background: rgba(var(--svi-bg-rgb), 0.92);
          color: var(--svi-fg);
          padding: 6px 14px;
          border-radius: 20px;
          font-size: 12px;
          font-weight: 500;
          border: 1px solid var(--svi-outline);
          box-shadow: 0 4px 16px rgba(var(--svi-black-rgb), 0.5);
          z-index: 2147483647;
          pointer-events: none;
          transition: opacity 0.2s ease;
          opacity: 0;
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        `;
        (document.body || document.documentElement).appendChild(toast);
      } catch (e) {
        return;
      }
    }
    toast.textContent = msg;
    toast.style.opacity = '1';
    clearTimeout(toast._timer);
    toast._timer = setTimeout(() => {
      toast.style.opacity = '0';
    }, 1600);
  }

  export function extractCssUrls(bgValue) {
    const out = [];
    if (!bgValue || typeof bgValue !== 'string') return out;
    const re = /url\((['"]?)([^'")]+)\1\)/g;
    let m;
    while ((m = re.exec(bgValue)) !== null) {
      out.push(m[2].trim());
      if (out.length >= 5) break;
    }
    return out;
  }

  export function loadImageEl(url, timeoutMs) {
    const timeout = timeoutMs || 8000;
    return new Promise((resolve, reject) => {
      const im = new Image();
      let settled = false;
      const to = setTimeout(() => {
        if (!settled) {
          settled = true;
          reject(new Error('image load timeout'));
        }
      }, timeout);
      im.onload = () => {
        if (!settled) {
          settled = true;
          clearTimeout(to);
          resolve(im);
        }
      };
      im.onerror = () => {
        if (!settled) {
          settled = true;
          clearTimeout(to);
          reject(new Error('image load error'));
        }
      };
      im.src = url;
    });
  }

  // JSON 文件落盘 (统一下载通道): 全量备份 / 统计导出 / 规则文件共用
  export function downloadJsonFile(filename, obj) {
    try {
      const data = JSON.stringify(obj, null, 2);
      const blob = new Blob([data], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      (document.body || document.documentElement).appendChild(a);
      a.click();
      setTimeout(() => {
        URL.revokeObjectURL(url);
        a.remove();
      }, 500);
      return true;
    } catch (e) {
      return false;
    }
  }

  // JSON 文件选取 (统一上传通道): 读入文本解析后回调; 解析/读取失败走 onFail
  export function pickJsonFile(onParsed, onFail) {
    try {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = 'application/json,.json';
      input.addEventListener('change', () => {
        const file = input.files && input.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
          try {
            onParsed(JSON.parse(String(reader.result)));
          } catch (e) {
            if (typeof onFail === 'function') onFail(e);
          }
        };
        reader.onerror = () => {
          if (typeof onFail === 'function') onFail(reader.error || new Error('file read failed'));
        };
        reader.readAsText(file);
      });
      input.click();
      return true;
    } catch (e) {
      if (typeof onFail === 'function') onFail(e);
      return false;
    }
  }

