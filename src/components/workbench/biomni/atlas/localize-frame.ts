"use client";

import { SUPPORT_MAILTO } from "@/lib/brand";

import { ATLAS_ZH } from "./atlas-zh";

const STYLE_ID = "bioagent-atlas-theme";
const OBSERVER_KEY = "__bioagentAtlasObserver";
const SCHEDULED_KEY = "__bioagentAtlasScheduled";
const LOCALE_KEY = "__bioagentAtlasZh";

/**
 * 复刻应用里任何非我方的 `mailto:` 联系链接都是上游残留（该 bundle 目前只有一处，
 * 就是 beta 提示）。邮箱是品牌元素而不是语言问题：bundle 一个字节都不改，zh / en
 * 两态都由本函数换成 `SUPPORT_MAILTO`。
 *
 * 刻意不写上游地址字面量：一来 `support@phylo.bio` 是公开品牌门禁的禁用串，
 * 二来上游换邮箱时这里不用跟着改。
 */
const SUPPORT_ADDRESS = SUPPORT_MAILTO.replace(/^mailto:/i, "");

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
  [LOCALE_KEY]?: boolean;
}

/**
 * 把复刻应用里的联系链接指向我方邮箱。
 *
 * 幂等：href 已经是 `SUPPORT_MAILTO` 时直接跳过；可见文本已是目标值时不写——
 * 同值写入会产生 childList mutation，被观察器收到后又排一帧。`zh` 为真时顺带把
 * 链接后面那个英文句点换成中文句号（原文是 `…issues to <a>mail</a>.` 三个兄弟节点）。
 */
export function rewriteBrandMailto(doc: Document, zh = false) {
  for (const el of Array.from(doc.querySelectorAll("a"))) {
    const href = (el.getAttribute("href") ?? "").trim();
    if (!/^mailto:/i.test(href) || href.toLowerCase() === SUPPORT_MAILTO.toLowerCase()) continue;
    el.setAttribute("href", SUPPORT_MAILTO);
    if ((el.textContent ?? "").trim() !== SUPPORT_ADDRESS) el.textContent = SUPPORT_ADDRESS;
    if (!zh) continue;
    const tail = el.nextSibling as Text | null;
    if (tail && tail.nodeType === 3 && (tail.nodeValue ?? "").trim() === ".") {
      tail.nodeValue = "。";
    }
  }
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
    // 观察器被 disconnect 后，排队中的这一帧不该再写 DOM。
    if (!win[OBSERVER_KEY]) return;
    const zh = win[LOCALE_KEY] !== false;
    // 品牌邮箱跟语言无关，两态都要兜住后续渲染（beta 提示是异步渲染出来的）。
    rewriteBrandMailto(doc, zh);
    if (zh) translateDoc(doc);
  };
  const raf = win.requestAnimationFrame;
  if (typeof raf === "function") raf.call(win, run);
  else win.setTimeout(run, 0);
}

/**
 * 语言切换时对嵌入的复刻应用做本地化：
 * - zh：注入主题覆盖样式 + 逐节点翻译，并用 MutationObserver 兜住后续渲染；
 * - en：移除注入的样式，保留原产品英文外观。
 *
 * 两态的公共动作是 `rewriteBrandMailto`：上游联系邮箱不是语言差异，en 用户同样
 * 不该被指到 `support@phylo.bio`。因此 en 也保留观察器（回调只改邮箱），否则
 * 异步渲染出来的 beta 提示会漏掉。
 */
export function applyFrameLocalization(iframe: HTMLIFrameElement | null, locale: string) {
  const doc = iframe?.contentDocument;
  if (!doc) return;

  const win = iframe?.contentWindow as AtlasFrameWindow | null;
  const zh = locale !== "en";
  if (win) win[LOCALE_KEY] = zh;

  rewriteBrandMailto(doc, zh);

  if (zh) {
    if (!doc.getElementById(STYLE_ID)) {
      const style = doc.createElement("style");
      style.id = STYLE_ID;
      style.textContent = THEME_CSS;
      doc.head?.appendChild(style);
    }
    translateDoc(doc);
  } else {
    doc.getElementById(STYLE_ID)?.remove();
  }

  if (win && !win[OBSERVER_KEY] && doc.body) {
    // 保留 characterData：应用会在原位更新数值/标签，这类改动不产生 childList
    // record。translateDoc / rewriteBrandMailto 的幂等写保证回调不会再制造新的 mutation。
    const observer = new MutationObserver(() => scheduleTranslate(doc, win));
    observer.observe(doc.body, { childList: true, subtree: true, characterData: true });
    win[OBSERVER_KEY] = observer;
  }
}
