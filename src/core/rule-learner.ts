import { Store } from './store.ts';
import { state } from './state-prefs.ts';
import { selectorStem } from './fx-math.ts';

  // ==========================================
  // 14. 自学习规则引擎 (RuleLearner - R4: 学习手动修正, 告别手写规则)
  //     svi:learned = { [host]: { rules: [{stem, action: 'invert'|'protect', hits, lastAt}] } }
  //     优先级: 用户本站覆盖 > 学习规则 > 内置种子规则
  // ==========================================
  class RuleLearner {
    [key: string]: any;
    constructor() {
      this.data = {};
    }

    reload() {
      this.data = Store.get('learned', {});
      if (!this.data || typeof this.data !== 'object' || Array.isArray(this.data)) this.data = {};
      return this.data;
    }

    _hostData(host) {
      if (!this.data[host] || typeof this.data[host] !== 'object') {
        this.data[host] = { rules: [] };
      }
      if (!Array.isArray(this.data[host].rules)) this.data[host].rules = [];
      return this.data[host];
    }

    // 每次 Alt+点击调用: action = 'invert' (强制反色) | 'protect' (恢复原色)
    // v5.0: 扩展至 'hide' (永久屏蔽) | 'mask' (遮罩); immediate=true 时立即激活
    //   —— 用户显式选择的"永久/遮罩"语义不该再等 learnHits 次累计命中
    record(host: any, el: any, action: any, immediate?: any) {
      const stem = selectorStem(el);
      const ALLOWED_RULE_ACTIONS = { invert: 1, protect: 1, hide: 1, mask: 1 };
      if (!host || !stem || !ALLOWED_RULE_ACTIONS[action]) return null;
      const hd = this._hostData(host);
      let rule = hd.rules.find((r) => r.stem === stem);
      if (rule && rule.action === action) {
        rule.hits = (rule.hits || 0) + 1;
        rule.lastAt = Date.now();
      } else if (rule) {
        // 决策反转: 重置计数并更新动作
        rule.action = action;
        rule.hits = 1;
        rule.lastAt = Date.now();
      } else {
        rule = { stem, action, hits: 1, lastAt: Date.now() };
        hd.rules.push(rule);
      }
      if (immediate) {
        const min = Math.max(2, Number(state.learnHits) || 2);
        rule.hits = Math.max(rule.hits || 1, min);
      }
      // 每主机规则上限 100 (FIFO)
      if (hd.rules.length > 100) {
        hd.rules.sort((a, b) => (a.lastAt || 0) - (b.lastAt || 0));
        hd.rules = hd.rules.slice(hd.rules.length - 100);
      }
      this.persist();
      return rule;
    }

    // 命中次数达 learnHits 的规则才生效 (未达门 / 被降级禁用 → 不生效)
    // v5.3: 增加 strength 过滤 —— 'strong' | 'weak' | undefined(全部生效规则)
    activeRules(host: any, strength?: any) {
      const hd = this.data[host];
      if (!hd || !Array.isArray(hd.rules)) return [];
      const out = hd.rules.filter((r) => this.ruleStrength(r) !== 'disabled');
      if (!strength) return out;
      return out.filter((r) => this.ruleStrength(r) === strength);
    }

    // v5.3 分级 (design D-1): 强 = hits >= learnStrongHits (默认 5)
    //   'disabled' 有两个来源: 未达 learnHits 门 (从未生效) 与被负反馈降级禁用 (曾经生效)
    ruleStrength(rule) {
      if (!rule) return 'disabled';
      if (rule.disabled) return 'disabled';
      const min = Math.max(2, Number(state.learnHits) || 2);
      if ((rule.hits || 0) < min) return 'disabled';
      const strongMin = Math.max(min, Math.min(50, Number(state.learnStrongHits) || 5));
      return (rule.hits || 0) >= strongMin ? 'strong' : 'weak';
    }

    // v5.3 负反馈降级 (design D-2): 规则命中后被用户手动覆盖 → hits 归 1;
    // 连续 2 次 → disabled (保留在列表里可见, 可手动恢复)。
    demote(host, stem) {
      const hd = this.data[host];
      if (!hd || !Array.isArray(hd.rules)) return false;
      const rule = hd.rules.find((r) => r.stem === stem);
      if (!rule) return false;
      // 记住降级前的命中数 (只记一次) —— 「恢复」要还原它, 而不是把规则重置成最低强度
      if (typeof rule.hitsBeforeDemote !== 'number') rule.hitsBeforeDemote = rule.hits || 0;
      rule.demotes = (rule.demotes || 0) + 1;
      rule.hits = 1;
      rule.demotedAt = Date.now();
      if (rule.demotes >= 2) rule.disabled = true;
      this.persist();
      return true;
    }

    // 恢复被降级的规则 (面板按钮): 还原降级前的命中数, 而不是重置为最低值
    restore(host, stem) {
      const hd = this.data[host];
      if (!hd || !Array.isArray(hd.rules)) return false;
      const rule = hd.rules.find((r) => r.stem === stem);
      if (!rule) return false;
      rule.disabled = false;
      rule.demotes = 0;
      const min = Math.max(2, Number(state.learnHits) || 2);
      rule.hits = Math.max(min, typeof rule.hitsBeforeDemote === 'number' ? rule.hitsBeforeDemote : min);
      delete rule.hitsBeforeDemote;
      this.persist();
      return true;
    }

    // 消费接口: 返回 'invert' | 'protect' | 'hide' | 'mask' | null
    decideFor(host, el, strength) {
      const rule = this.decideRuleFor(host, el, strength);
      return rule ? rule.action : null;
    }

    // v5.3: 同样返回命中的规则对象 (调用方需要 stem 才能记负反馈)
    decideRuleFor(host, el, strength) {
      const stem = selectorStem(el);
      if (!stem) return null;
      const rules = this.activeRules(host, strength);
      for (const r of rules) {
        if (r.stem === stem) return r;
      }
      return null;
    }

    rulesFor(host) {
      const hd = this.data[host];
      return hd && Array.isArray(hd.rules) ? hd.rules.slice() : [];
    }

    deleteRule(host, stem) {
      const hd = this.data[host];
      if (!hd || !Array.isArray(hd.rules)) return false;
      const before = hd.rules.length;
      hd.rules = hd.rules.filter((r) => r.stem !== stem);
      if (hd.rules.length !== before) {
        this.persist();
        return true;
      }
      return false;
    }

    clearHost(host) {
      if (this.data[host]) {
        delete this.data[host];
        this.persist();
      }
    }

    persist() {
      try { Store.set('learned', this.data); } catch (e) { /* ignore */ }
    }
  }

  // 顶层实例 (启动引导与 UI 直接引用; 经 window.__svi.RuleLearner 暴露)
  export const ruleLearner = new RuleLearner();

  // ==========================================
  // 14.5 v4.6 本地证据分类 (R1/R2: 判定依据 = 本地已渲染状态, 与网络交付解耦)
  // ==========================================
  // 档位 (design.md §2):
  //   A  像素可读 (complete && naturalWidth>0)     → 既有像素管线 (analyzeSrc)
  //   B  像素未解码但有布局盒 (占位图/懒加载)      → 本地保守判定: 只允许 keep 或既有规则结论
  //   C  连布局都没有 (未布局/隐藏/零尺寸)         → 只登记 pending, 由 load/IO/Mutation 唤醒
  // 只读无副作用: 绝不写属性/样式, 盒尺寸一次性读取, 不做强制布局; 祖先上下文仅 ≤3 层。
  export function localEvidence(el) {
    const ev = {
      tier: 'C',
      hasDecodedPixels: false,
      box: { w: 0, h: 0 },
      visible: false,
      cssContext: { ancestorBg: null },          // 最近祖先背景 computed 串 (仅审计, 不参与反色决策)
      inlineHint: { width: null, height: null }, // 元素本地声明的尺寸提示 (弱网下先于字节可知)
    };
    if (!el || el.nodeType !== 1) return ev;

    // 已解码像素: img 系列看 complete+naturalWidth;
    // 无 complete 生命周期的媒体 (SVG <image> / input[type=image]) 视作本地可判
    // (与 v4.5 的 ready=true 分支对齐 —— 绝不落入档 C 等一个不会到来的 load)
    try {
      if (typeof el.complete === 'boolean') {
        ev.hasDecodedPixels = el.complete && (el.naturalWidth > 0);
      } else {
        ev.hasDecodedPixels = true;
      }
    } catch (e) { /* ignore */ }

    // 布局盒 + 可见性
    try {
      let w = 0;
      let h = 0;
      if (typeof el.getBoundingClientRect === 'function') {
        const rect = el.getBoundingClientRect();
        w = Math.round(rect.width) || 0;
        h = Math.round(rect.height) || 0;
      }
      if (!w || !h) {
        w = w || el.clientWidth || 0;
        h = h || el.clientHeight || 0;
      }
      ev.box.w = w;
      ev.box.h = h;
      ev.visible = w > 0 && h > 0;
    } catch (e) { /* ignore */ }

    // 内联尺寸提示 (HTML width/height 属性声明的本地尺寸)
    try {
      const aw = el.getAttribute ? el.getAttribute('width') : null;
      const ah = el.getAttribute ? el.getAttribute('height') : null;
      const num = (v) => (v != null && v !== '' && !isNaN(parseFloat(v)) ? Math.round(parseFloat(v)) : null);
      ev.inlineHint.width = num(aw);
      ev.inlineHint.height = num(ah);
    } catch (e) { /* ignore */ }

    // 有限层祖先背景上下文 (≤3 层; 只读 computed, 供审计与保守规则扩展)
    try {
      let node = el.parentElement;
      for (let i = 0; node && i < 3; i++, node = node.parentElement) {
        if (typeof window.getComputedStyle !== 'function') break;
        const bg = window.getComputedStyle(node).backgroundColor;
        if (bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent') {
          ev.cssContext.ancestorBg = bg;
          break;
        }
      }
    } catch (e) { /* ignore */ }

    ev.tier = ev.hasDecodedPixels ? 'A' : (ev.visible ? 'B' : 'C');
    return ev;
  }

  // 临时决策判定 (v4.6 C4/C5): 档 B 本地保守结论落快照时携带 provisional 标记 ——
  // 元素本地证据升级 (占位图解码完成) 时允许被权威结论 force 刷新; 同档输入绝不翻转。
  export function isProvisionalDecision(d) {
    return !!(d && d.provisional === true);
  }

