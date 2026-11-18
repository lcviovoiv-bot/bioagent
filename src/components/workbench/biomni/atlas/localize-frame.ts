"use client";

import { ATLAS_ZH } from "./atlas-zh";

const STYLE_ID = "bioagent-atlas-theme";
const OBSERVER_KEY = "__bioagentAtlasObserver";
const SCHEDULED_KEY = "__bioagentAtlasScheduled";

/** 复刻页外壳的底色/强调色覆盖：把原产品的羊皮纸黄与橄榄绿换成 DSH 蓝。 */
const THEME_CSS = `
  html {
    filter: hue-rotate(160deg) saturate(0.85);
    background: #ffffff !important;
  }
  body { background: #ffffff !important; color: #0F1115; }
`;

/**
 * 词表在模块加载时一次性过滤/建表：单字符键（如 `vs`、`Target`）没有翻译价值，
 * 而 observer 回调可能高频触发，不能每次都重建 Map。
 *
 * `en !== zh` 是对自映射的第二道保险：即使将来有人删掉 translateDoc 里的
 * `zh === key` 判断，键值相同的条目也进不了这张表，不会产生同值写入。
 */
const TEXT_MAP: ReadonlyMap<string, string> = new Map(
  Object.entries(ATLAS_ZH).filter(([en, zh]) => en.length > 1 && en !== zh),
);

const ATTRS = ["placeholder", "title", "aria-label", "alt"] as const;

interface AtlasFrameWindow extends Window {
  [OBSERVER_KEY]?: MutationObserver;
  [SCHEDULED_KEY]?: boolean;
}

/**
 * 把 iframe 文档里的英文文案换成中文（原地修改文本节点与属性）。
 *
 * 幂等是硬约束：MutationObserver 观察了 `characterData`，同值赋值同样会入队
 * mutation record 并再次触发本函数，自映射词条（key === value）会因此变成
 * 死循环。所以这里只在"译文确实不同"时写 DOM。
 */
export function translateDoc(doc: Document, map: ReadonlyMap<string, string> = TEXT_MAP) {
  const walker = doc.createTreeWalker(doc.body ?? doc.documentElement, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  while (walker.nextNode()) nodes.push(walker.currentNode as Text);
  for (const node of nodes) {
    const raw = node.nodeValue ?? "";
    const key = raw.trim();
    if (!key) continue;
    const zh = map.get(key);
    // 自映射（zh === key）直接跳过，不产生任何写入。
    if (!zh || zh === key) continue;
    const next = raw.replace(key, zh);
    if (next !== raw) node.nodeValue = next;
  }

  // 属性：placeholder / title / aria-label / alt
  for (const el of Array.from(doc.querySelectorAll("*"))) {
    for (const attr of ATTRS) {
      const value = el.getAttribute(attr);
      if (!value) continue;
      const key = value.trim();
      const zh = map.get(key);
      if (!zh || zh === key || zh === value) continue;
      el.setAttribute(attr, zh);
    }
  }

  // 下拉选项
  for (const option of Array.from(doc.querySelectorAll("option"))) {
    const key = (option.textContent ?? "").trim();
    const zh = map.get(key);
    if (!zh || zh === key) continue;
    if (option.textContent !== zh) option.textContent = zh;
  }
}

/**
 * 把观察器回调合并到下一帧：一次渲染产生的 N 条 mutation record 只跑一次翻译，
 * 并且用 `SCHEDULED_KEY` 做重入保护，避免回调链自我排队。
 */
function scheduleTranslate(doc: Document, win: AtlasFrameWindow) {
  if (win[SCHEDULED_KEY]) return;
  win[SCHEDULED_KEY] = true;
  const run = () => {
    win[SCHEDULED_KEY] = false;
    // 切到 en 时观察器被 disconnect，排队中的这一帧不应再翻译。
    if (!win[OBSERVER_KEY]) return;
    translateDoc(doc);
  };
  const raf = win.requestAnimationFrame;
  if (typeof raf === "function") raf.call(win, run);
  else win.setTimeout(run, 0);
}

/**
 * 语言切换时对嵌入的复刻应用做本地化：
 * - zh：注入主题覆盖样式 + 逐节点翻译，并用 MutationObserver 兜住后续渲染；
 * - en：移除注入的样式与监听，保留原产品英文外观。
 */
export function applyFrameLocalization(iframe: HTMLIFrameElement | null, locale: string) {
  const doc = iframe?.contentDocument;
  if (!doc) return;

  const win = iframe?.contentWindow as AtlasFrameWindow | null;

  if (locale === "en") {
    doc.getElementById(STYLE_ID)?.remove();
    if (win?.[OBSERVER_KEY]) {
      win[OBSERVER_KEY]!.disconnect();
      delete win[OBSERVER_KEY];
    }
    if (win) delete win[SCHEDULED_KEY];
    return;
  }

  if (!doc.getElementById(STYLE_ID)) {
    const style = doc.createElement("style");
    style.id = STYLE_ID;
    style.textContent = THEME_CSS;
    doc.head?.appendChild(style);
  }

  translateDoc(doc);

  if (win && !win[OBSERVER_KEY] && doc.body) {
    // 保留 characterData：应用会在原位更新数值/标签，这类改动不产生 childList
    // record。translateDoc 的幂等写保证回调不会再制造新的 mutation。
    const observer = new MutationObserver(() => scheduleTranslate(doc, win));
    observer.observe(doc.body, { childList: true, subtree: true, characterData: true });
    win[OBSERVER_KEY] = observer;
  }
}
