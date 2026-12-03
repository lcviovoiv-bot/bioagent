"use client";

import { loadAppQueryIndex, UNCAPTURED_QUERY_ERROR, type AppQueryIndex } from "./app-bridge";
import { isAtlasTargetCaptured } from "./atlas-profile-sql";
import { ATLAS_ZH } from "./atlas-zh";

/**
 * 「这个靶点有没有采集快照」的界面标注（D2）。
 *
 * 生产 Atlas 是 iframe 里的上游 bundle（`public/bioagent-apps/atlas/index.html`），
 * 表格行由 bundle 自己渲染，所以标注只能注入到它渲染出来的 DOM 里：
 *
 *   - 未采集行：基因名弱化 + 一个「未采集」小标记；
 *   - 点未采集行：拦掉这次跳转并给出原因——否则 bundle 会路由到
 *     `/targets/<gene>.html`，`app.query` 未命中后整页被错误边界替换成
 *     "This page could not be loaded" + 内部字符串 `query snapshot not captured`
 *     （「Try again」还是错的方向，且 147 行表格被整个顶掉）。
 *
 * 判定用的是 `atlas-profile-sql.ts` 里那份 bundle 自己的 SQL 模板 + 父桥的
 * `isTargetCaptured`，与点击时 `app.query` 的匹配口径同源（见该文件注释）。
 * 索引拿不到时一律返回「未知」：不标注、不拦截——未知不等于未采集。
 *
 * 注入方式刻意做到「零子节点」：只给 `.target-cell-inner` 写两个 data 属性，
 * 标记由 CSS `::after` 的 `attr()` 渲染。行节点是 React 管理的（排序/筛选/翻页会
 * 复用或重建），往里 append 子元素迟早会被 reconcile 抹掉，极端时还可能让 React
 * 的 removeChild 撞上不认识的节点。属性同值不写，幂等天然成立；行被整体替换后，
 * MutationObserver 再扫一遍就能补回。
 */

const STYLE_ID = "bioagent-capture-theme";
/** 打在 `.target-cell-inner` 上：`"1"` = 未采集。 */
const MARK_ATTR = "data-bio-capture";
/** 徽标文案（`::after { content: attr(...) }`），随语言切换更新。 */
const LABEL_ATTR = "data-bio-capture-label";
/** bundle 的 `<tr>` 自带原样基因符号，见 index-ClxJF_0i.js（`"data-gene-symbol":H.geneId`）。 */
const ROW_SYMBOL_ATTR = "data-gene-symbol";
const REASON_ID = "bioagentCaptureReason";
const CELL_CLASS = "target-cell-inner";
const GENE_LINK_CLASS = "gene-link";

const BADGE_TEXT = "Not captured";
const REASON_TEXT =
  "This target has no captured profile snapshot yet, so its expression and genetic evidence are unavailable.";

/**
 * 只动基因名与标记的视觉权重，不碰表格布局/尺度：颜色降级 + 不可点光标。
 * `!important` 是为了压过 bundle 自己的 `tbody td:first-child a.gene-link` 蓝色。
 *
 * 唯一的尺寸调整：bundle 把首列固定成 100px（border-box，内容区 80px）且
 * `overflow:hidden`，而「基因名 + 未采集」在 5 个字符以上就会把标记裁掉。
 * 加宽到 132px 只影响这一列（表格本身横向滚动），否则标记等于不可见。
 *
 * 原因提示是一条固定在视口底部的状态条，挂在 `document.body` 下（不在 React 的
 * 容器里），所以既不参与行 reconcile，也不影响表格排版。
 */
const CAPTURE_CSS = `
thead th:first-child,
tbody td:first-child {
  width: 132px;
  min-width: 132px;
}
tbody td:first-child:has(.target-cell-inner[${MARK_ATTR}="1"]) {
  cursor: not-allowed;
}
.target-cell-inner[${MARK_ATTR}="1"] a.gene-link {
  color: #8a93a0 !important;
  font-weight: 400;
  cursor: not-allowed;
  text-decoration: none;
}
.target-cell-inner[${MARK_ATTR}="1"] a.gene-link:hover {
  color: #8a93a0 !important;
  text-decoration: none;
}
.target-cell-inner[${MARK_ATTR}="1"]::after {
  content: attr(${LABEL_ATTR});
  display: inline-block;
  margin-left: 6px;
  padding: 0 5px;
  border: 1px solid #c9d1dc;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 500;
  line-height: 16px;
  color: #6b7787;
  white-space: nowrap;
  vertical-align: middle;
}
#${REASON_ID} {
  position: fixed;
  left: 50%;
  bottom: 18px;
  transform: translateX(-50%);
  z-index: 2147483000;
  max-width: min(560px, calc(100vw - 32px));
  padding: 8px 14px;
  border: 1px solid #c9d1dc;
  border-radius: 8px;
  background: #ffffff;
  box-shadow: 0 6px 20px rgba(15, 17, 21, 0.12);
  font-size: 12px;
  line-height: 1.5;
  color: #3b372f;
}
`;

/** `true` 已采集 / `false` 未采集 / `undefined` 未知（索引还没到或没有索引）。 */
export type CaptureLookup = (symbol: string) => boolean | undefined;

/** 与 `At.tsx` / `t()` 相同的回落方式：没有中文条目就保持英文。 */
function localize(locale: string, en: string): string {
  return locale === "en" ? en : (ATLAS_ZH[en] ?? en);
}

function hasClass(element: Element, name: string): boolean {
  return (element.getAttribute("class") ?? "").split(/\s+/).includes(name);
}

function closestTag(node: Element | null, tagName: string): Element | null {
  let current = node;
  while (current) {
    if (current.tagName?.toLowerCase() === tagName) return current;
    current = current.parentElement;
  }
  return null;
}

function firstDescendant(root: Element, predicate: (element: Element) => boolean): Element | null {
  for (const child of Array.from(root.children)) {
    if (predicate(child)) return child;
    const nested = firstDescendant(child, predicate);
    if (nested) return nested;
  }
  return null;
}

function ensureStyle(doc: Document): void {
  if (doc.getElementById(STYLE_ID)) return;
  const style = doc.createElement("style");
  style.id = STYLE_ID;
  style.textContent = CAPTURE_CSS;
  (doc.head ?? doc.documentElement)?.appendChild(style);
}

/**
 * 一次标注扫描。幂等：属性仅在不同时才写；已采集行会撤掉标记。
 * 行符号优先取 `data-gene-symbol`（bundle 的 `<tr>` 自带），取不到才回落到
 * 链接文本——**不解析整格文本**，那里还有 `.gene-label` 这种非链接单元格。
 */
export function applyCaptureLabels(doc: Document, isCaptured: CaptureLookup, locale: string): void {
  ensureStyle(doc);
  explainUncapturedDetail(doc, locale);
  const label = localize(locale, BADGE_TEXT);
  for (const row of Array.from(doc.querySelectorAll("tr"))) {
    const symbol = (row.getAttribute(ROW_SYMBOL_ATTR) ?? "").trim();
    if (!symbol) continue;
    const captured = isCaptured(symbol);
    if (captured === undefined) continue;
    const cell = firstDescendant(row, (element) => hasClass(element, CELL_CLASS));
    if (!cell) continue;
    if (captured) {
      if (cell.getAttribute(MARK_ATTR) !== null) cell.removeAttribute(MARK_ATTR);
      if (cell.getAttribute(LABEL_ATTR) !== null) cell.removeAttribute(LABEL_ATTR);
      continue;
    }
    if (cell.getAttribute(MARK_ATTR) !== "1") cell.setAttribute(MARK_ATTR, "1");
    if (cell.getAttribute(LABEL_ATTR) !== label) cell.setAttribute(LABEL_ATTR, label);
  }
}

/**
 * 从点击/按键目标找到「这一行 + 它的符号」。命中面只认两种元素：
 * 基因链接本身，或已打标的单元格（徽标是伪元素，点它时 target 就是单元格）。
 */
function captureHit(node: EventTarget | null): { symbol: string } | null {
  let current = node as Element | null;
  while (current && typeof current.getAttribute === "function") {
    const onLink = hasClass(current, GENE_LINK_CLASS);
    const onMarkedCell = hasClass(current, CELL_CLASS) && current.getAttribute(MARK_ATTR) === "1";
    if (onLink || onMarkedCell) {
      const row = closestTag(current, "tr");
      const symbol = (row?.getAttribute(ROW_SYMBOL_ATTR) ?? "").trim();
      return symbol ? { symbol } : null;
    }
    current = current.parentElement;
  }
  return null;
}

function clearReason(doc: Document): void {
  const reason = doc.getElementById(REASON_ID);
  if (reason) reason.remove();
}

function showReason(doc: Document, locale: string): void {
  const text = localize(locale, REASON_TEXT);
  let reason = doc.getElementById(REASON_ID);
  if (!reason) {
    reason = doc.createElement("div");
    reason.id = REASON_ID;
    reason.setAttribute("role", "status");
    reason.setAttribute("aria-live", "polite");
    (doc.body ?? doc.documentElement)?.appendChild(reason);
  }
  if (reason.textContent !== text) reason.textContent = text;
}

/**
 * 兜底：没走表格（2×2 点、直接打开 `/targets/<gene>.html`）时，bundle 会在
 * `app.query` 失败后抛出错误边界，渲染
 *
 *   This page could not be loaded
 *   The data could not be loaded. Try again.
 *   query snapshot not captured        ← 内部字符串，且暗示「重试有用」
 *
 * 未采集是**重试也修不好**的，所以把那一行内部字符串换成人能读的原因。
 * 只认这一条精确文本：其它错误（超时、网络）原样保留，不做解释性改写。
 * 改写后文本不再等于该串，天然幂等。
 */
function explainUncapturedDetail(doc: Document, locale: string): void {
  const text = localize(locale, REASON_TEXT);
  for (const paragraph of Array.from(doc.querySelectorAll("p"))) {
    if ((paragraph.textContent ?? "").trim() !== UNCAPTURED_QUERY_ERROR) continue;
    if (paragraph.textContent !== text) paragraph.textContent = text;
  }
}

export type CaptureClickEvent = {
  target: EventTarget | null;
  preventDefault: () => void;
  stopPropagation: () => void;
};

/**
 * 点击守卫：未采集的基因名不跳转，并给出原因。返回是否拦下。
 *
 * 监听在 document 的捕获阶段：bundle 的 React 路由监听挂在容器上，
 * 用 `preventDefault` + `stopPropagation` 让这次点击到不了它，页面不会切到
 * 那个注定失败、并且会把整张表顶掉的档案页。已采集/未知一律放行，
 * 行为与修复前完全一致（APP / PSEN1 走原路径）。
 */
export function handleCaptureClick(
  doc: Document,
  event: CaptureClickEvent,
  isCaptured: CaptureLookup,
  locale: string,
): boolean {
  const hit = captureHit(event.target);
  if (!hit) return false;
  if (isCaptured(hit.symbol) !== false) return false;
  event.preventDefault();
  event.stopPropagation();
  showReason(doc, locale);
  return true;
}

/**
 * 键盘守卫。`<a>` 上的 Enter 本来会合成一次 click（同样被上面的守卫拦下），
 * 但 bundle 换成 `div[role=button]` 之类的实现时就不会了；这里显式兜住
 * Enter / 空格，并且只在未采集行上 `preventDefault`，不影响已采集行的可达性。
 */
export function handleCaptureKey(
  doc: Document,
  event: { target: EventTarget | null; key: string; preventDefault: () => void; stopPropagation: () => void },
  isCaptured: CaptureLookup,
  locale: string,
): boolean {
  if (event.key !== "Enter" && event.key !== " " && event.key !== "Spacebar") return false;
  const hit = captureHit(event.target);
  if (!hit) return false;
  if (isCaptured(hit.symbol) !== false) return false;
  event.preventDefault();
  event.stopPropagation();
  showReason(doc, locale);
  return true;
}

type CaptureState = {
  observer: MutationObserver;
  isCaptured: CaptureLookup;
  locale: string;
  running: boolean;
  onClick: (event: Event) => void;
  onKeyDown: (event: Event) => void;
};

/**
 * 每个 iframe document 一份状态。用 WeakMap 而不是 window 上的字符串键：
 * iframe 重载会换 document，旧观察器随旧 document 一起被回收，不会串到新页。
 */
const states = new WeakMap<Document, CaptureState>();

function run(doc: Document, state: CaptureState): void {
  if (state.running) return;
  state.running = true;
  try {
    applyCaptureLabels(doc, state.isCaptured, state.locale);
  } finally {
    state.running = false;
  }
}

/** 装上观察器与点击/按键守卫（幂等）。分页/搜索重渲染后标记会自动补回。 */
export function watchAtlasCapture(doc: Document, isCaptured: CaptureLookup, locale: string): void {
  const existing = states.get(doc);
  if (existing) {
    existing.isCaptured = isCaptured;
    existing.locale = locale;
    run(doc, existing);
    return;
  }
  const state: CaptureState = {
    isCaptured,
    locale,
    running: false,
    // childList：分页/搜索/改列会重建或复用行节点；characterData：错误边界把内部
    // 字符串原位写进 <p> 时没有 childList 变化。两类写入都幂等，执行一次即收敛。
    observer: new MutationObserver(() => run(doc, state)),
    onClick: (event) => {
      // 点到别处就撤掉上一条原因，避免状态条一直挂在底部。
      if (!handleCaptureClick(doc, event, state.isCaptured, state.locale)) clearReason(doc);
    },
    onKeyDown: (event) => {
      handleCaptureKey(doc, event as KeyboardEvent, state.isCaptured, state.locale);
    },
  };
  state.observer.observe(doc.body ?? doc.documentElement, {
    childList: true,
    subtree: true,
    characterData: true,
  });
  doc.addEventListener("click", state.onClick, true);
  doc.addEventListener("keydown", state.onKeyDown, true);
  states.set(doc, state);
  run(doc, state);
}

/** 拆掉观察器与守卫（组件卸载；iframe 被移除时也可不调用）。 */
export function disposeAtlasCapture(doc: Document | null | undefined): void {
  if (!doc) return;
  const state = states.get(doc);
  if (!state) return;
  state.observer.disconnect();
  doc.removeEventListener("click", state.onClick, true);
  doc.removeEventListener("keydown", state.onKeyDown, true);
  clearReason(doc);
  states.delete(doc);
}

/** 每个索引只算一次每个符号的哈希：一遍扫描 147 行 × 13 KB SQL 不值得反复做。 */
const indexMemo = new WeakMap<AppQueryIndex, Map<string, boolean>>();

function capturedLookup(index: AppQueryIndex | undefined): CaptureLookup {
  if (!index) return () => undefined;
  let memo = indexMemo.get(index);
  if (!memo) {
    memo = new Map<string, boolean>();
    indexMemo.set(index, memo);
  }
  const store = memo;
  return (symbol) => {
    const cached = store.get(symbol);
    if (cached !== undefined) return cached;
    const value = isAtlasTargetCaptured(index, symbol);
    store.set(symbol, value);
    return value;
  };
}

/**
 * AppFrame 的入口：拿到索引后按 document 装标注。
 *
 * 索引是异步的（约 0.2 KB，桥在 boot 时已经预热过，通常立刻命中）。索引加载期间
 * 不标注也不拦截，避免把「还没加载完」误判成「未采集」。
 */
export function installAtlasCaptureLabels(iframe: HTMLIFrameElement | null, locale: string): void {
  const doc = iframe?.contentDocument;
  if (!doc || !doc.body) return;
  // 尚未导航的 about:blank 上没有表格；等 onLoad 再装，避免把观察器挂到即将被替换的 document 上。
  if (doc.URL === "about:blank") return;

  const existing = states.get(doc);
  if (existing) {
    existing.locale = locale;
    run(doc, existing);
    return;
  }

  void loadAppQueryIndex("target-atlas").then((index) => {
    const current = iframe?.contentDocument;
    if (!current || !current.body) return;
    const lookup = capturedLookup(index);
    const state = states.get(current);
    if (state) {
      state.isCaptured = lookup;
      state.locale = locale;
      run(current, state);
      return;
    }
    watchAtlasCapture(current, lookup, locale);
  });
}
