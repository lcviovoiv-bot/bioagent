"use client";

import { ATLAS_ZH } from "./atlas-zh";

const STYLE_ID = "bioagent-atlas-theme";
const OBSERVER_KEY = "__bioagentAtlasObserver";

/** 复刻页外壳的底色/强调色覆盖：把原产品的羊皮纸黄与橄榄绿换成 DSH 蓝。 */
const THEME_CSS = `
  html {
    filter: hue-rotate(160deg) saturate(0.85);
    background: #ffffff !important;
  }
  body { background: #ffffff !important; color: #0F1115; }
`;

function collectTextPairs(): [string, string][] {
  return Object.entries(ATLAS_ZH).filter(([en]) => en.length > 1);
}

/** 把 iframe 文档里的英文文案换成中文（原地修改文本节点与属性）。 */
function translateDoc(doc: Document) {
  const map = new Map(collectTextPairs());
  const walker = doc.createTreeWalker(doc.body ?? doc.documentElement, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  while (walker.nextNode()) nodes.push(walker.currentNode as Text);
  for (const node of nodes) {
    const raw = node.nodeValue ?? "";
    const key = raw.trim();
    if (!key) continue;
    const zh = map.get(key);
    if (!zh) continue;
    node.nodeValue = raw.replace(key, zh);
  }

  // 属性：placeholder / title / aria-label / alt
  const attrs = ["placeholder", "title", "aria-label", "alt"];
  for (const el of Array.from(doc.querySelectorAll("*"))) {
    for (const attr of attrs) {
      const value = el.getAttribute(attr);
      if (!value) continue;
      const zh = map.get(value.trim());
      if (zh) el.setAttribute(attr, zh);
    }
  }

  // 下拉选项
  for (const option of Array.from(doc.querySelectorAll("option"))) {
    const key = (option.textContent ?? "").trim();
    const zh = map.get(key);
    if (zh) option.textContent = zh;
  }
}

/**
 * 语言切换时对嵌入的复刻应用做本地化：
 * - zh：注入主题覆盖样式 + 逐节点翻译，并用 MutationObserver 兜住后续渲染；
 * - en：移除注入的样式与监听，保留原产品英文外观。
 */
export function applyFrameLocalization(iframe: HTMLIFrameElement | null, locale: string) {
  const doc = iframe?.contentDocument;
  if (!doc) return;

  const win = iframe?.contentWindow as (Window & { [OBSERVER_KEY]?: MutationObserver }) | null;

  if (locale === "en") {
    doc.getElementById(STYLE_ID)?.remove();
    if (win?.[OBSERVER_KEY]) {
      win[OBSERVER_KEY]!.disconnect();
      delete win[OBSERVER_KEY];
    }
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
    const observer = new MutationObserver(() => translateDoc(doc));
    observer.observe(doc.body, { childList: true, subtree: true, characterData: true });
    win[OBSERVER_KEY] = observer;
  }
}
