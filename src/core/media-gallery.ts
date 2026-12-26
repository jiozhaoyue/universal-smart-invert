import { t } from "../i18n/index.ts";
import { ShadowDomRegistry } from "./shadow-dom.ts";
import { SKIP_REASON_ZH } from "./image-pixels.ts";
import { extractCssUrls, getMediaSrc, mediaClientSize, showToast } from "./utils-actions.ts";
import { SviControls } from "./ui-controls-schema.ts";

// ==========================================
// 统一媒体收集画廊 (MediaGallery — 猫抓 / AIX 风格媒体页)
// 解决页面存在覆盖层/遮罩层导致无法点击的问题：
// 统一收集当前页全部图片、背景图、矢量图、视频与画布，
// 在独立深色网格画廊页中实时预览、筛选，点击卡片即刻切换原网页对应元素的反色状态。
// ==========================================

export interface GalleryMediaItem {
  el: any;
  type: string;
  src: string;
  w: number;
  h: number;
  alt: string;
  host: string;
  filename: string;
}

function isOwnUiNode(el: any): boolean {
  try {
    if (!el || el.nodeType !== 1) return true;
    if (el.closest && el.closest("#svi-root, #svi-gallery-overlay, .svi-modal-overlay, .svi-capsule-root")) return true;
  } catch (e) { /* ignore */ }
  return false;
}

function isInvertedNow(el: any): boolean {
  try {
    if (!el || !el.getAttribute) return false;
    if (el.getAttribute("data-svi-fx") && el.getAttribute("data-svi-fx-off") !== "true") return true;
    if (el.getAttribute("data-svi-inverted") === "true") return true;
    if (el.getAttribute("data-svi-bginv") === "true") return true;
    if (el.dataset && el.dataset.sviPoster === "light" && !el.classList.contains("svi-playing")) return true;
  } catch (e) { /* ignore */ }
  return false;
}

function getManualState(el: any): string {
  try {
    return (el && el.getAttribute && el.getAttribute("data-svi-manual")) || "";
  } catch (e) { return ""; }
}

function describeMediaState(el: any): { text: string; kind: "inverted" | "manual-invert" | "manual-restore" | "skipped" | "keep" | "pending" } {
  try {
    const manual = getManualState(el);
    if (el.getAttribute("data-svi-fx") && el.getAttribute("data-svi-fx-off") !== "true") {
      return { text: manual === "invert" ? t("gallery.stateManualFx", "手动特效反色") : t("gallery.stateFx", "已反色 (特效)"), kind: manual === "invert" ? "manual-invert" : "inverted" };
    }
    if (el.getAttribute("data-svi-fx-off") === "true") {
      return { text: t("gallery.stateManualRestore", "手动原色"), kind: "manual-restore" };
    }
    if (el.getAttribute("data-svi-inverted") === "true" || el.getAttribute("data-svi-bginv") === "true") {
      return manual === "invert"
        ? { text: t("gallery.stateManualInvert", "手动反色"), kind: "manual-invert" }
        : { text: t("gallery.stateInverted", "已反色"), kind: "inverted" };
    }
    if (manual === "restore") {
      return { text: t("gallery.stateManualRestore", "手动原色"), kind: "manual-restore" };
    }
    if (el.dataset && el.dataset.sviPoster === "light" && !el.classList.contains("svi-playing")) {
      return { text: t("gallery.statePoster", "已反色 (海报)"), kind: "inverted" };
    }
    const src = getMediaSrc(el);
    const engine = (window as any).__svi_image_engine;
    const d = (src && engine && engine.decisionBySrc) ? engine.decisionBySrc.get(src) : null;
    if (d && d.verdict === "skip") {
      return { text: t("gallery.stateSkipPrefix", "跳过:") + (SKIP_REASON_ZH[d.reason] || d.reason), kind: "skipped" };
    }
    if (d && d.verdict === "keep" && d.reason === "masked-dark") {
      return { text: t("gallery.stateMasked", "原样 (遮罩已暗)"), kind: "keep" };
    }
    if (d && d.verdict === "keep") {
      return { text: t("gallery.stateKeep", "原样"), kind: "keep" };
    }
    if (el.hasAttribute && el.hasAttribute("data-svi-failed")) {
      return { text: t("gallery.stateFailed", "分析失败"), kind: "pending" };
    }
    return { text: t("gallery.statePending", "未处理"), kind: "pending" };
  } catch (e) {
    return { text: t("gallery.statePending", "未处理"), kind: "pending" };
  }
}

function parseUrlLabel(src: string): { host: string; filename: string } {
  if (!src) return { host: "", filename: "" };
  if (/^data:/i.test(src)) return { host: "data:", filename: src.slice(0, 28) + "…" };
  if (/^blob:/i.test(src)) return { host: "blob:", filename: src.slice(-24) };
  try {
    const u = new URL(src, location.href);
    const segs = u.pathname.split("/").filter(Boolean);
    const tail = segs.length ? decodeURIComponent(segs[segs.length - 1]) : u.hostname;
    return { host: u.hostname, filename: tail || u.hostname };
  } catch (e) {
    return { host: "", filename: src.slice(0, 32) };
  }
}

export function collectGalleryMedia(budget = 600): GalleryMediaItem[] {
  const cap = Math.max(20, budget | 0);
  const seen = new Set<any>();
  const out: GalleryMediaItem[] = [];

  const push = (el: any, type: string, explicitSrc?: string) => {
    try {
      if (!el || el.nodeType !== 1 || seen.has(el) || out.length >= cap) return;
      if (isOwnUiNode(el)) return;
      seen.add(el);
      const sz = mediaClientSize(el);
      let w = sz[0] || 0;
      let h = sz[1] || 0;
      if (!w && !h && el.naturalWidth) {
        w = el.naturalWidth | 0;
        h = el.naturalHeight | 0;
      }
      if (w <= 1 && h <= 1) return;
      let src = explicitSrc || "";
      if (!src) {
        try { src = getMediaSrc(el) || ""; } catch (e) { src = ""; }
      }
      if (!src && type === "video") {
        try { src = el.poster || el.currentSrc || ""; } catch (e) { src = ""; }
      }
      if (!src && type === "bg" && window.getComputedStyle) {
        try {
          const urls = extractCssUrls(window.getComputedStyle(el).backgroundImage || "");
          if (urls.length) src = new URL(urls[0], location.href).href;
        } catch (e) { /* ignore */ }
      }
      let alt = "";
      try {
        alt = String(el.getAttribute("alt") || el.getAttribute("title") || el.getAttribute("aria-label") || "").trim();
      } catch (e) { alt = ""; }
      const { host, filename } = parseUrlLabel(src);
      out.push({ el, type, src, w, h, alt, host, filename });
    } catch (e) { /* ignore */ }
  };

  try {
    const root = document.body || document.documentElement;
    if (!root || !root.querySelectorAll) return out;

    // 1. 直接媒体标签 (穿透一切兄弟覆盖层/遮罩层)
    root.querySelectorAll("img, video, canvas, svg, image, input[type=\"image\" i]").forEach((el: any) => {
      push(el, String(el.tagName || "").toLowerCase());
    });

    // 2. 已反色背景图
    root.querySelectorAll("[data-svi-bginv]").forEach((el: any) => push(el, "bg"));

    // 3. 背景图引擎候选 + 常见卡片容器背景图扫描 (有界预算)
    const bgEng = (window as any).__svi && (window as any).__svi.engines ? (window as any).__svi.engines.bgImage : null;
    const selParts = ["[style*=\"background\"]"];
    if (bgEng && typeof bgEng.candidateSelector === "function") {
      try {
        const s = bgEng.candidateSelector();
        if (s) selParts.push(s);
      } catch (e) { /* ignore */ }
    }
    const bgSel = selParts.join(",");
    try {
      let scanned = 0;
      const scanCap = 1800;
      root.querySelectorAll(bgSel).forEach((el: any) => {
        if (scanned >= scanCap || out.length >= cap) return;
        if (seen.has(el) || isOwnUiNode(el)) return;
        scanned++;
        let bg = "";
        try { bg = window.getComputedStyle(el).backgroundImage || ""; } catch (e) { return; }
        if (!bg || bg.indexOf("url(") === -1) return;
        const urls = extractCssUrls(bg);
        if (!urls.length) return;
        let abs = urls[0];
        try { abs = new URL(urls[0], location.href).href; } catch (e) { /* keep */ }
        push(el, "bg", abs);
      });
    } catch (e) { /* ignore */ }

    // 4. Shadow DOM 媒体收集
    ShadowDomRegistry.forEachRoot((sr: any) => {
      try {
        sr.querySelectorAll("img, video, canvas, svg, image, input[type=\"image\" i], [data-svi-bginv]").forEach((el: any) => {
          const tag = String(el.tagName || "").toLowerCase();
          push(el, el.hasAttribute && el.hasAttribute("data-svi-bginv") ? "bg" : tag);
        });
      } catch (e) { /* ignore */ }
    });
  } catch (e) { /* ignore */ }

  return out;
}

export class MediaGalleryController {
  overlay: HTMLElement | null = null;
  items: GalleryMediaItem[] = [];
  filterMode: "all" | "not-inverted" | "inverted" | "manual" | "skipped" | "bg" = "all";
  hideSmall = true;
  searchQuery = "";
  private callbacks: { onLocate?: (el: any) => void; onSyncExternal?: () => void } = {};
  private gridEl: HTMLElement | null = null;
  private statsEl: HTMLElement | null = null;
  private filterBtns: Record<string, HTMLButtonElement> = {};
  private escHandler: ((e: KeyboardEvent) => void) | null = null;

  constructor(opts?: { onLocate?: (el: any) => void; onSyncExternal?: () => void }) {
    this.callbacks = opts || {};
  }

  isOpen(): boolean {
    return !!(this.overlay && this.overlay.classList.contains("open"));
  }

  toggle(): void {
    if (this.isOpen()) this.close();
    else this.open();
  }

  open(): void {
    this.ensureDom();
    this.rescan();
    if (this.overlay) {
      this.overlay.classList.add("open");
      this.overlay.setAttribute("aria-hidden", "false");
    }
    if (!this.escHandler) {
      this.escHandler = (e: KeyboardEvent) => {
        if (e.key === "Escape" && this.isOpen()) {
          e.preventDefault();
          e.stopPropagation();
          this.close();
        }
      };
      window.addEventListener("keydown", this.escHandler, true);
    }
  }

  close(): void {
    if (this.overlay) {
      this.overlay.classList.remove("open");
      this.overlay.setAttribute("aria-hidden", "true");
    }
    if (this.escHandler) {
      window.removeEventListener("keydown", this.escHandler, true);
      this.escHandler = null;
    }
  }

  rescan(): void {
    this.items = collectGalleryMedia(600);
    this.renderGrid();
  }

  private getFilteredItems(): GalleryMediaItem[] {
    const q = this.searchQuery.trim().toLowerCase();
    return this.items.filter((it) => {
      if (this.hideSmall && Math.max(it.w, it.h) < 48) return false;
      const inv = isInvertedNow(it.el);
      const st = describeMediaState(it.el);
      if (this.filterMode === "inverted" && !inv) return false;
      if (this.filterMode === "not-inverted" && inv) return false;
      if (this.filterMode === "manual" && st.kind !== "manual-invert" && st.kind !== "manual-restore") return false;
      if (this.filterMode === "skipped" && st.kind !== "skipped") return false;
      if (this.filterMode === "bg" && it.type !== "bg") return false;
      if (q) {
        const hay = (it.src + " " + it.alt + " " + it.filename + " " + it.type).toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });
  }

  private updateStats(): void {
    if (!this.statsEl) return;
    let total = 0;
    let inv = 0;
    let manual = 0;
    for (const it of this.items) {
      if (this.hideSmall && Math.max(it.w, it.h) < 48) continue;
      total++;
      if (isInvertedNow(it.el)) inv++;
      const m = getManualState(it.el);
      if (m === "invert" || m === "restore") manual++;
    }
    this.statsEl.textContent = t(
      "gallery.statsFmt",
      `共  项 · 已反色  · 未反色  · 手动 `,
      { total, inverted: inv, normal: total - inv, manual }
    );
  }

  private applyBatch(wantInvert: boolean): void {
    const engine = (window as any).__svi_image_engine;
    if (!engine || typeof engine.toggleMediaOverride !== "function") return;
    const list = this.getFilteredItems();
    let changed = 0;
    for (const it of list) {
      const cur = isInvertedNow(it.el);
      if (cur !== wantInvert) {
        if (engine.toggleMediaOverride(it.el)) changed++;
      }
    }
    this.renderGrid();
    if (this.callbacks && this.callbacks.onSyncExternal) {
      try { this.callbacks.onSyncExternal(); } catch (e) { /* ignore */ }
    }
    showToast(
      changed
        ? t(wantInvert ? "gallery.toastBatchInvert" : "gallery.toastBatchRestore", wantInvert ? `已批量反色  项` : `已批量还原  项`, { count: changed })
        : t("gallery.toastBatchNone", "当前筛选内没有需要变更的媒体")
    );
  }

  private ensureDom(): void {
    if (this.overlay && document.documentElement.contains(this.overlay)) return;

    const overlay = document.createElement("div");
    overlay.id = "svi-gallery-overlay";
    overlay.className = "svi-gallery-overlay";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-hidden", "true");
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) this.close();
    });

    const dialog = document.createElement("div");
    dialog.className = "svi-gallery-dialog";

    // Header
    const header = document.createElement("div");
    header.className = "svi-gallery-header";

    const titleWrap = document.createElement("div");
    titleWrap.className = "svi-gallery-title-wrap";
    const titleIcon = SviControls.icon("layers", "", "svi-gallery-title-icon");
    const title = document.createElement("span");
    title.className = "svi-gallery-title";
    title.textContent = t("gallery.title", "媒体收集画廊");
    const stats = document.createElement("span");
    stats.className = "svi-gallery-stats";
    this.statsEl = stats;
    if (titleIcon) titleWrap.appendChild(titleIcon);
    titleWrap.append(title, stats);

    const headActions = document.createElement("div");
    headActions.className = "svi-gallery-head-actions";

    const searchInput = document.createElement("input");
    searchInput.type = "search";
    searchInput.className = "svi-gallery-search";
    searchInput.placeholder = t("gallery.searchPh", "搜索 URL / 文件名 / 描述...");
    searchInput.addEventListener("input", () => {
      this.searchQuery = searchInput.value || "";
      this.renderGrid();
    });

    const rescanBtn = document.createElement("button");
    rescanBtn.type = "button";
    rescanBtn.className = "svi-gallery-btn";
    const rfIc = SviControls.icon("refresh", "", "svi-ic");
    if (rfIc) rescanBtn.appendChild(rfIc);
    rescanBtn.appendChild(document.createTextNode(t("gallery.rescan", "重新扫描")));
    rescanBtn.addEventListener("click", () => {
      this.rescan();
      showToast(t("gallery.toastRescanned", "已重新扫描当前页媒体"));
    });

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "svi-gallery-btn svi-gallery-close";
    const clIc = SviControls.icon("close", t("gallery.close", "关闭"), "svi-ic");
    if (clIc) closeBtn.appendChild(clIc);
    else closeBtn.textContent = t("gallery.close", "关闭");
    closeBtn.title = t("gallery.closeEsc", "关闭 (Esc)");
    closeBtn.addEventListener("click", () => this.close());

    headActions.append(searchInput, rescanBtn, closeBtn);
    header.append(titleWrap, headActions);

    // Toolbar (filters + toggles + batch)
    const toolbar = document.createElement("div");
    toolbar.className = "svi-gallery-toolbar";

    const filterGroup = document.createElement("div");
    filterGroup.className = "svi-gallery-filters";
    const filterDefs: Array<[typeof this.filterMode, string]> = [
      ["all", t("gallery.filterAll", "全部")],
      ["not-inverted", t("gallery.filterNormal", "未反色")],
      ["inverted", t("gallery.filterInverted", "已反色")],
      ["manual", t("gallery.filterManual", "手动")],
      ["skipped", t("gallery.filterSkipped", "已跳过")],
      ["bg", t("gallery.filterBg", "背景图")],
    ];
    for (const [key, label] of filterDefs) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "svi-gallery-chip" + (this.filterMode === key ? " active" : "");
      btn.textContent = label;
      btn.addEventListener("click", () => {
        this.filterMode = key;
        for (const k of Object.keys(this.filterBtns)) {
          this.filterBtns[k].classList.toggle("active", k === key);
        }
        this.renderGrid();
      });
      this.filterBtns[key] = btn;
      filterGroup.appendChild(btn);
    }

    const toolRight = document.createElement("div");
    toolRight.className = "svi-gallery-tool-right";

    const hideSmallLabel = document.createElement("label");
    hideSmallLabel.className = "svi-gallery-check";
    const hideSmallInput = document.createElement("input");
    hideSmallInput.type = "checkbox";
    hideSmallInput.checked = this.hideSmall;
    hideSmallInput.addEventListener("change", () => {
      this.hideSmall = hideSmallInput.checked;
      this.renderGrid();
    });
    hideSmallLabel.append(hideSmallInput, document.createTextNode(t("gallery.hideSmall", "隐藏小图 (<48px)")));

    const batchInvBtn = document.createElement("button");
    batchInvBtn.type = "button";
    batchInvBtn.className = "svi-gallery-btn";
    batchInvBtn.textContent = t("gallery.batchInvert", "反色当前筛选");
    batchInvBtn.addEventListener("click", () => this.applyBatch(true));

    const batchResBtn = document.createElement("button");
    batchResBtn.type = "button";
    batchResBtn.className = "svi-gallery-btn";
    batchResBtn.textContent = t("gallery.batchRestore", "还原当前筛选");
    batchResBtn.addEventListener("click", () => this.applyBatch(false));

    toolRight.append(hideSmallLabel, batchInvBtn, batchResBtn);
    toolbar.append(filterGroup, toolRight);

    // Hint bar
    const tip = document.createElement("div");
    tip.className = "svi-gallery-tip";
    tip.textContent = t("gallery.tip", "点击任意媒体卡片即可直接切换原网页对应元素的反色状态（自动穿透遮罩/覆盖层并记忆）");

    // Grid
    const grid = document.createElement("div");
    grid.className = "svi-gallery-grid";
    this.gridEl = grid;

    dialog.append(header, toolbar, tip, grid);
    overlay.appendChild(dialog);
    (document.body || document.documentElement).appendChild(overlay);
    this.overlay = overlay;
  }

  private buildCard(item: GalleryMediaItem): HTMLElement {
    const card = document.createElement("div");
    card.className = "svi-gallery-card";

    const thumbWrap = document.createElement("div");
    thumbWrap.className = "svi-gallery-thumb-wrap";

    let previewNode: HTMLElement;
    if ((item.type === "img" || item.type === "bg" || item.type === "image" || item.type === "input") && item.src) {
      const img = document.createElement("img");
      img.className = "svi-gallery-thumb";
      img.loading = "lazy";
      img.decoding = "async";
      img.referrerPolicy = "no-referrer";
      img.src = item.src;
      img.alt = item.alt || item.filename || "";
      previewNode = img;
    } else if (item.type === "video" && item.src && !/\.(?:mp4|webm|m3u8|flv)(\?|$)/i.test(item.src)) {
      const img = document.createElement("img");
      img.className = "svi-gallery-thumb";
      img.loading = "lazy";
      img.src = item.src;
      previewNode = img;
    } else if (item.type === "canvas") {
      let dataUrl = "";
      try { dataUrl = item.el.toDataURL("image/png"); } catch (e) { dataUrl = ""; }
      if (dataUrl) {
        const img = document.createElement("img");
        img.className = "svi-gallery-thumb";
        img.src = dataUrl;
        previewNode = img;
      } else {
        const ph = document.createElement("div");
        ph.className = "svi-gallery-placeholder";
        ph.textContent = "CANVAS " + item.w + "×" + item.h;
        previewNode = ph;
      }
    } else {
      const ph = document.createElement("div");
      ph.className = "svi-gallery-placeholder";
      ph.textContent = item.type.toUpperCase() + " " + item.w + "×" + item.h;
      previewNode = ph;
    }

    const dimBadge = document.createElement("span");
    dimBadge.className = "svi-gallery-badge svi-gallery-badge-dim";
    const TYPE_TAG: Record<string, string> = { img: "IMG", bg: "BG", video: "VID", canvas: "CVS", svg: "SVG", image: "SVG", input: "IMG" };
    dimBadge.textContent = (TYPE_TAG[item.type] || item.type.toUpperCase()) + " " + item.w + "×" + item.h;

    const stateBadge = document.createElement("span");
    stateBadge.className = "svi-gallery-badge svi-gallery-badge-state";

    thumbWrap.append(previewNode, dimBadge, stateBadge);

    const footer = document.createElement("div");
    footer.className = "svi-gallery-card-foot";

    const nameEl = document.createElement("div");
    nameEl.className = "svi-gallery-card-name";
    nameEl.textContent = item.alt || item.filename || (item.type + " " + item.w + "×" + item.h);
    nameEl.title = item.src || nameEl.textContent;

    const actRow = document.createElement("div");
    actRow.className = "svi-gallery-card-actions";

    const toggleBtn = document.createElement("button");
    toggleBtn.type = "button";
    toggleBtn.className = "svi-mini-btn svi-gallery-act-toggle";

    const locateBtn = document.createElement("button");
    locateBtn.type = "button";
    locateBtn.className = "svi-mini-btn";
    locateBtn.textContent = t("gallery.locate", "定位");
    locateBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      this.close();
      if (this.callbacks && this.callbacks.onLocate) this.callbacks.onLocate(item.el);
    });

    actRow.append(toggleBtn, locateBtn);
    footer.append(nameEl, actRow);
    card.append(thumbWrap, footer);

    const syncCardUi = () => {
      const inv = isInvertedNow(item.el);
      const st = describeMediaState(item.el);
      card.classList.toggle("is-inverted", inv);
      card.classList.toggle("is-manual", st.kind === "manual-invert" || st.kind === "manual-restore");
      card.classList.toggle("is-skipped", st.kind === "skipped");
      previewNode.classList.toggle("svi-gallery-thumb-inv", inv);
      stateBadge.textContent = st.text;
      stateBadge.className = "svi-gallery-badge svi-gallery-badge-state st-" + st.kind;
      toggleBtn.textContent = inv ? t("gallery.restore", "复原") : t("gallery.invert", "反色");
    };

    const doToggle = (ev?: Event) => {
      if (ev) ev.stopPropagation();
      const engine = (window as any).__svi_image_engine;
      if (engine && typeof engine.toggleMediaOverride === "function" && engine.toggleMediaOverride(item.el)) {
        syncCardUi();
        this.updateStats();
        if (this.callbacks && this.callbacks.onSyncExternal) {
          try { this.callbacks.onSyncExternal(); } catch (e) { /* ignore */ }
        }
      } else {
        showToast(t("ui.toastMediaNoToggle", "该媒体暂不支持切换 (可尝试 定位 后 Alt+点击)"));
      }
    };

    card.addEventListener("click", doToggle);
    toggleBtn.addEventListener("click", doToggle);

    syncCardUi();
    return card;
  }

  private renderGrid(): void {
    if (!this.gridEl) return;
    this.updateStats();
    this.gridEl.textContent = "";
    const filtered = this.getFilteredItems();
    if (!filtered.length) {
      const empty = document.createElement("div");
      empty.className = "svi-gallery-empty";
      empty.textContent = t("gallery.empty", "当前筛选条件下没有匹配的媒体（可尝试取消「隐藏小图」或点「重新扫描」）");
      this.gridEl.appendChild(empty);
      return;
    }
    const frag = document.createDocumentFragment();
    for (const item of filtered) {
      frag.appendChild(this.buildCard(item));
    }
    this.gridEl.appendChild(frag);
  }
}
