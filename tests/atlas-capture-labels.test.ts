/**
 * D2：Atlas 表格行的采集状态标注（iframe 注入层）。
 *
 * 生产 Atlas 是 iframe 里的上游 bundle，行由 bundle 渲染，所以这里用最小 DOM stub
 * 验证注入层的契约：
 *   1. 未采集行打标（只写 data 属性 + CSS ::after，零子节点），已采集行不打标；
 *   2. 未采集行点击/Enter 被拦下并给出原因，已采集/未知放行（不改变修复前行为）；
 *   3. 幂等 + 观察器兜住分页/搜索/行节点整体替换；
 *   4. 详情页错误边界里的内部错误串换成人能读的空状态说明。
 *
 * fixture 照真实 DOM 结构：`tr[data-gene-symbol] > td[data-row-idx] >
 * div.target-cell-inner > a.gene-link`（见 index-ClxJF_0i.js）。
 * 不引入 jsdom：`tests/atlas-frame-localize.test.ts` 同样是这个 stub 风格。
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  applyCaptureLabels,
  disposeAtlasCapture,
  handleCaptureClick,
  handleCaptureKey,
  watchAtlasCapture,
  type CaptureLookup,
} from "../src/components/workbench/biomni/atlas/capture-labels";

// ---------------------------------------------------------------------------
// 最小 DOM stub
// ---------------------------------------------------------------------------

class MiniText {
  readonly nodeType = 3;
  constructor(public value: string) {}

  get textContent(): string {
    return this.value;
  }

  set textContent(next: string) {
    this.value = next;
  }
}

class MiniElement {
  readonly nodeType = 1;
  readonly children: (MiniElement | MiniText)[] = [];
  readonly attrs = new Map<string, string>();
  parentElement: MiniElement | null = null;
  /** 写属性次数：用来证明「同值不写」。 */
  attrWrites = 0;
  private text = "";

  constructor(readonly tagName: string) {}

  appendChild(node: MiniElement | MiniText): void {
    if (node instanceof MiniElement) node.parentElement = this;
    this.children.push(node);
  }

  remove(): void {
    const parent = this.parentElement;
    if (!parent) return;
    const index = parent.children.indexOf(this);
    if (index >= 0) parent.children.splice(index, 1);
    this.parentElement = null;
  }

  removeChild(node: MiniElement): void {
    const index = this.children.indexOf(node);
    if (index >= 0) this.children.splice(index, 1);
    node.parentElement = null;
  }

  getAttribute(name: string): string | null {
    return this.attrs.has(name) ? this.attrs.get(name)! : null;
  }

  setAttribute(name: string, value: string): void {
    this.attrWrites += 1;
    this.attrs.set(name, value);
  }

  removeAttribute(name: string): void {
    this.attrWrites += 1;
    this.attrs.delete(name);
  }

  get id(): string {
    return this.getAttribute("id") ?? "";
  }

  set id(value: string) {
    this.setAttribute("id", value);
  }

  get textContent(): string {
    if (this.children.length === 0) return this.text;
    return this.children.map((child) => child.textContent).join("");
  }

  set textContent(value: string) {
    this.children.length = 0;
    this.text = value;
  }
}

type MiniListener = (event: unknown) => void;

class MiniDocument {
  readonly documentElement = new MiniElement("html");
  readonly head = new MiniElement("head");
  readonly body = new MiniElement("body");
  readonly URL = "about:srcdoc";
  private readonly listeners = new Map<string, MiniListener[]>();

  constructor() {
    this.documentElement.appendChild(this.head);
    this.documentElement.appendChild(this.body);
  }

  createElement(tagName: string): MiniElement {
    return new MiniElement(tagName);
  }

  getElementById(id: string): MiniElement | null {
    return this.elements().find((el) => el.getAttribute("id") === id) ?? null;
  }

  querySelectorAll(selector: string): MiniElement[] {
    if (selector === "*") return this.elements();
    if (/^[a-z]+$/.test(selector)) return this.elements().filter((el) => el.tagName === selector);
    return [];
  }

  addEventListener(type: string, listener: MiniListener): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  removeEventListener(type: string, listener: MiniListener): void {
    const list = this.listeners.get(type) ?? [];
    const index = list.indexOf(listener);
    if (index >= 0) list.splice(index, 1);
    this.listeners.set(type, list);
  }

  listenerCount(type: string): number {
    return (this.listeners.get(type) ?? []).length;
  }

  dispatchClick(target: EventTarget | null): { prevented: number; stopped: number } {
    const tally = { prevented: 0, stopped: 0 };
    const event = {
      target,
      preventDefault: () => {
        tally.prevented += 1;
      },
      stopPropagation: () => {
        tally.stopped += 1;
      },
    };
    for (const listener of [...(this.listeners.get("click") ?? [])]) listener(event);
    return tally;
  }

  dispatchKeyDown(target: EventTarget | null, key: string): { prevented: number; stopped: number } {
    const tally = { prevented: 0, stopped: 0 };
    const event = {
      target,
      key,
      preventDefault: () => {
        tally.prevented += 1;
      },
      stopPropagation: () => {
        tally.stopped += 1;
      },
    };
    for (const listener of [...(this.listeners.get("keydown") ?? [])]) listener(event);
    return tally;
  }

  private elements(): MiniElement[] {
    const out: MiniElement[] = [];
    const visit = (node: MiniElement | MiniText) => {
      if (node instanceof MiniText) return;
      out.push(node);
      node.children.forEach(visit);
    };
    visit(this.documentElement);
    return out;
  }
}

const observers: MiniMutationObserver[] = [];

class MiniMutationObserver {
  private readonly callback: () => void;
  observing = false;

  constructor(callback: () => void) {
    this.callback = callback;
    observers.push(this);
  }

  observe(): void {
    this.observing = true;
  }

  disconnect(): void {
    this.observing = false;
  }

  fire(): void {
    if (this.observing) this.callback();
  }
}

(globalThis as unknown as Record<string, unknown>).MutationObserver = MiniMutationObserver;

const asDocument = (doc: MiniDocument) => doc as unknown as Document;
const asTarget = (el: MiniElement) => el as unknown as EventTarget;

/** 复刻 bundle 的行结构；`link=false` 时渲染成 bundle 的 `.gene-label` 非链接格。 */
function row(doc: MiniDocument, symbol: string, link = true) {
  const tr = doc.createElement("tr");
  tr.setAttribute("data-gene-symbol", symbol);
  tr.setAttribute("id", `target-row-${symbol.toLowerCase()}`);
  const td = doc.createElement("td");
  td.setAttribute("data-row-idx", "0");
  const inner = doc.createElement("div");
  inner.setAttribute("class", "target-cell-inner");
  const name = doc.createElement(link ? "a" : "span");
  name.setAttribute("class", link ? "gene-link" : "gene-label");
  if (link) name.setAttribute("href", `/targets/${symbol}.html`);
  name.textContent = symbol;
  inner.appendChild(name);
  td.appendChild(inner);
  tr.appendChild(td);
  doc.body.appendChild(tr);
  return { tr, td, inner, name };
}

const capturedFrom = (symbols: string[]): CaptureLookup => {
  const set = new Set(symbols);
  return (symbol) => set.has(symbol);
};

const MARK = "data-bio-capture";
const LABEL = "data-bio-capture-label";

// ---------------------------------------------------------------------------
// 1. 行标注（零子节点）
// ---------------------------------------------------------------------------

describe("applyCaptureLabels", () => {
  it("未采集行打标、已采集行不打标，且都不插入子节点", () => {
    const doc = new MiniDocument();
    const app = row(doc, "APP");
    const trem2 = row(doc, "TREM2");

    applyCaptureLabels(asDocument(doc), capturedFrom(["APP", "PSEN1"]), "zh");

    assert.equal(app.inner.getAttribute(MARK), null, "已采集行不打标");
    assert.equal(app.inner.getAttribute(LABEL), null);
    assert.equal(app.inner.children.length, 1, "不往 React 管理的单元格里插节点");
    assert.equal(trem2.inner.children.length, 1);

    assert.equal(trem2.inner.getAttribute(MARK), "1");
    assert.equal(trem2.inner.getAttribute(LABEL), "未采集");
  });

  it("英文界面下标签用英文", () => {
    const doc = new MiniDocument();
    const trem2 = row(doc, "TREM2");
    applyCaptureLabels(asDocument(doc), capturedFrom([]), "en");
    assert.equal(trem2.inner.getAttribute(LABEL), "Not captured");
  });

  it("没有 a.gene-link 的行（gene-label）也能按 data-gene-symbol 打标", () => {
    const doc = new MiniDocument();
    const apoe = row(doc, "APOE", false);
    applyCaptureLabels(asDocument(doc), capturedFrom([]), "zh");
    assert.equal(apoe.inner.getAttribute(MARK), "1");
  });

  it("幂等：重复标注不新增属性写入，切语言只改 label", () => {
    const doc = new MiniDocument();
    const trem2 = row(doc, "TREM2");
    const document_ = asDocument(doc);
    applyCaptureLabels(document_, capturedFrom([]), "zh");
    const writesAfterFirst = trem2.inner.attrWrites;
    applyCaptureLabels(document_, capturedFrom([]), "zh");
    assert.equal(trem2.inner.attrWrites, writesAfterFirst, "同值不写");

    applyCaptureLabels(document_, capturedFrom([]), "en");
    assert.equal(trem2.inner.getAttribute(LABEL), "Not captured");
    assert.equal(trem2.inner.attrWrites, writesAfterFirst + 1);
  });

  it("样式只注入一次", () => {
    const doc = new MiniDocument();
    row(doc, "TREM2");
    applyCaptureLabels(asDocument(doc), capturedFrom([]), "zh");
    applyCaptureLabels(asDocument(doc), capturedFrom([]), "zh");
    const styles = doc.head.children.filter(
      (child) => child instanceof MiniElement && child.tagName === "style",
    );
    assert.equal(styles.length, 1);
  });

  it("索引未知（undefined）时不打标也不抛错", () => {
    const doc = new MiniDocument();
    const trem2 = row(doc, "TREM2");
    assert.doesNotThrow(() => applyCaptureLabels(asDocument(doc), () => undefined, "zh"));
    assert.equal(trem2.inner.getAttribute(MARK), null);
    assert.equal(trem2.inner.getAttribute(LABEL), null);
  });

  it("状态翻转：已采集 → 未采集 → 已采集", () => {
    const doc = new MiniDocument();
    const trem2 = row(doc, "TREM2");
    const document_ = asDocument(doc);

    applyCaptureLabels(document_, capturedFrom([]), "zh");
    assert.equal(trem2.inner.getAttribute(MARK), "1");

    applyCaptureLabels(document_, capturedFrom(["TREM2"]), "zh");
    assert.equal(trem2.inner.getAttribute(MARK), null);
    assert.equal(trem2.inner.getAttribute(LABEL), null);

    applyCaptureLabels(document_, capturedFrom([]), "zh");
    assert.equal(trem2.inner.getAttribute(MARK), "1");
    assert.equal(trem2.inner.getAttribute(LABEL), "未采集");
  });
});

// ---------------------------------------------------------------------------
// 2. 详情页兜底：未采集错误页换成可读的空状态说明
// ---------------------------------------------------------------------------

/** 复刻 bundle 错误边界的结构：`main.atlas-page-state > p.atlas-page-state-detail`。 */
function errorPage(doc: MiniDocument, detail: string) {
  const main = doc.createElement("main");
  main.setAttribute("class", "atlas-page-state");
  const headline = doc.createElement("h1");
  headline.textContent = "This page could not be loaded";
  const generic = doc.createElement("p");
  generic.textContent = "The data could not be loaded. Try again.";
  const detailNode = doc.createElement("p");
  detailNode.setAttribute("class", "atlas-page-state-detail");
  detailNode.textContent = detail;
  main.appendChild(headline);
  main.appendChild(generic);
  main.appendChild(detailNode);
  doc.body.appendChild(main);
  return { main, detailNode };
}

describe("详情页空状态", () => {
  it("把内部错误串 query snapshot not captured 换成人能读的原因", () => {
    const doc = new MiniDocument();
    const page = errorPage(doc, "query snapshot not captured");
    applyCaptureLabels(asDocument(doc), capturedFrom([]), "zh");
    assert.equal(page.detailNode.textContent, "该靶点尚未采集档案快照，暂无表达与遗传证据。");
  });

  it("英文界面下用英文原因", () => {
    const doc = new MiniDocument();
    const page = errorPage(doc, "query snapshot not captured");
    applyCaptureLabels(asDocument(doc), capturedFrom([]), "en");
    assert.equal(
      page.detailNode.textContent,
      "This target has no captured profile snapshot yet, so its expression and genetic evidence are unavailable.",
    );
  });

  it("其它错误原样保留（超时/网络不该被解释成未采集）", () => {
    const doc = new MiniDocument();
    const page = errorPage(doc, "Database request failed (500).");
    applyCaptureLabels(asDocument(doc), capturedFrom([]), "zh");
    assert.equal(page.detailNode.textContent, "Database request failed (500).");
  });

  it("幂等：重复标注不会改第二次", () => {
    const doc = new MiniDocument();
    const page = errorPage(doc, "query snapshot not captured");
    const document_ = asDocument(doc);
    applyCaptureLabels(document_, capturedFrom([]), "zh");
    applyCaptureLabels(document_, capturedFrom([]), "zh");
    assert.equal(page.detailNode.textContent, "该靶点尚未采集档案快照，暂无表达与遗传证据。");
  });
});

// ---------------------------------------------------------------------------
// 3. 点击 / 键盘守卫
// ---------------------------------------------------------------------------

const clickEvent = (target: EventTarget) => {
  const tally = { prevented: 0, stopped: 0 };
  return {
    target,
    preventDefault: () => {
      tally.prevented += 1;
    },
    stopPropagation: () => {
      tally.stopped += 1;
    },
    tally,
  };
};

const keyEvent = (target: EventTarget, key: string) => {
  const tally = { prevented: 0, stopped: 0 };
  return {
    target,
    key,
    preventDefault: () => {
      tally.prevented += 1;
    },
    stopPropagation: () => {
      tally.stopped += 1;
    },
    tally,
  };
};

describe("handleCaptureClick", () => {
  it("未采集：拦下跳转并显示原因", () => {
    const doc = new MiniDocument();
    const trem2 = row(doc, "TREM2");
    applyCaptureLabels(asDocument(doc), capturedFrom([]), "zh");

    const event = clickEvent(asTarget(trem2.name));
    const blocked = handleCaptureClick(asDocument(doc), event, capturedFrom([]), "zh");

    assert.equal(blocked, true);
    assert.equal(event.tally.prevented, 1);
    assert.equal(event.tally.stopped, 1);
    const reason = doc.getElementById("bioagentCaptureReason");
    assert.ok(reason, "应出现原因说明");
    assert.equal(reason!.textContent, "该靶点尚未采集档案快照，暂无表达与遗传证据。");
  });

  it("已采集：完全放行，不 preventDefault、不写原因", () => {
    const doc = new MiniDocument();
    const app = row(doc, "APP");
    const event = clickEvent(asTarget(app.name));
    const blocked = handleCaptureClick(asDocument(doc), event, capturedFrom(["APP"]), "zh");

    assert.equal(blocked, false);
    assert.equal(event.tally.prevented, 0, "已采集行不得被任何 handler 影响");
    assert.equal(event.tally.stopped, 0);
    assert.equal(doc.getElementById("bioagentCaptureReason"), null);
  });

  it("索引未知：放行（保持修复前行为，不误拦）", () => {
    const doc = new MiniDocument();
    const trem2 = row(doc, "TREM2");
    const event = clickEvent(asTarget(trem2.name));
    const blocked = handleCaptureClick(asDocument(doc), event, () => undefined, "zh");
    assert.equal(blocked, false);
    assert.equal(event.tally.prevented, 0);
  });

  it("点「未采集」标记本身（伪元素宿主单元格）也给出同样的原因", () => {
    const doc = new MiniDocument();
    const trem2 = row(doc, "TREM2");
    applyCaptureLabels(asDocument(doc), capturedFrom([]), "zh");
    const event = clickEvent(asTarget(trem2.inner));

    const blocked = handleCaptureClick(asDocument(doc), event, capturedFrom([]), "zh");
    assert.equal(blocked, true);
    assert.equal(event.tally.prevented, 1);
    assert.ok(doc.getElementById("bioagentCaptureReason"));
  });

  it("点非基因格元素时不介入", () => {
    const doc = new MiniDocument();
    const cell = doc.createElement("td");
    doc.body.appendChild(cell);
    const blocked = handleCaptureClick(asDocument(doc), clickEvent(asTarget(cell)), capturedFrom([]), "zh");
    assert.equal(blocked, false);
  });
});

describe("handleCaptureKey", () => {
  it("未采集行 Enter / 空格被拦下并给出原因", () => {
    const doc = new MiniDocument();
    const trem2 = row(doc, "TREM2");
    applyCaptureLabels(asDocument(doc), capturedFrom([]), "zh");

    for (const key of ["Enter", " "]) {
      const event = keyEvent(asTarget(trem2.name), key);
      assert.equal(handleCaptureKey(asDocument(doc), event, capturedFrom([]), "zh"), true);
      assert.equal(event.tally.prevented, 1, `${key} 应被拦下`);
    }
    assert.ok(doc.getElementById("bioagentCaptureReason"));
  });

  it("已采集行 Enter 放行（键盘可达性不受影响）", () => {
    const doc = new MiniDocument();
    const app = row(doc, "APP");
    const event = keyEvent(asTarget(app.name), "Enter");
    assert.equal(handleCaptureKey(asDocument(doc), event, capturedFrom(["APP"]), "zh"), false);
    assert.equal(event.tally.prevented, 0);
  });

  it("其它按键一律忽略", () => {
    const doc = new MiniDocument();
    const trem2 = row(doc, "TREM2");
    const event = keyEvent(asTarget(trem2.name), "Tab");
    assert.equal(handleCaptureKey(asDocument(doc), event, capturedFrom([]), "zh"), false);
    assert.equal(event.tally.prevented, 0);
  });
});

// ---------------------------------------------------------------------------
// 4. 观察器 / 生命周期
// ---------------------------------------------------------------------------

describe("watchAtlasCapture", () => {
  it("每份 document 只装一个观察器与一套守卫，分页新增的行会被补标", () => {
    const doc = new MiniDocument();
    row(doc, "APP");
    const before = observers.length;

    watchAtlasCapture(asDocument(doc), capturedFrom(["APP"]), "zh");
    assert.equal(observers.length, before + 1);
    assert.equal(doc.listenerCount("click"), 1);
    assert.equal(doc.listenerCount("keydown"), 1);

    const trem2 = row(doc, "TREM2");
    observers[observers.length - 1].fire();

    assert.equal(trem2.inner.getAttribute(MARK), "1");
    assert.equal(trem2.inner.getAttribute(LABEL), "未采集");

    disposeAtlasCapture(asDocument(doc));
  });

  it("行节点被整体替换后重新打标（tbody 重建）", () => {
    const doc = new MiniDocument();
    const first = row(doc, "TREM2");
    watchAtlasCapture(asDocument(doc), capturedFrom([]), "zh");
    assert.equal(first.inner.getAttribute(MARK), "1");

    // bundle 重建 tbody：旧行整棵移除，新行是全新的节点。
    first.tr.remove();
    const rebuilt = row(doc, "APOE");
    assert.equal(rebuilt.inner.getAttribute(MARK), null, "新节点本来没有标记");
    observers[observers.length - 1].fire();

    assert.equal(rebuilt.inner.getAttribute(MARK), "1");
    assert.equal(rebuilt.inner.getAttribute(LABEL), "未采集");

    disposeAtlasCapture(asDocument(doc));
  });

  it("重复 watch 不叠加监听器，切语言只更新 label", () => {
    const doc = new MiniDocument();
    const trem2 = row(doc, "TREM2");
    const document_ = asDocument(doc);
    watchAtlasCapture(document_, capturedFrom([]), "zh");
    const before = observers.length;
    watchAtlasCapture(document_, capturedFrom([]), "en");

    assert.equal(observers.length, before, "复用已有观察器");
    assert.equal(doc.listenerCount("click"), 1);
    assert.equal(doc.listenerCount("keydown"), 1);
    assert.equal(trem2.inner.getAttribute(LABEL), "Not captured");

    disposeAtlasCapture(document_);
  });

  it("点击已采集行会清掉上一条原因提示", () => {
    const doc = new MiniDocument();
    const trem2 = row(doc, "TREM2");
    const app = row(doc, "APP");
    const document_ = asDocument(doc);
    watchAtlasCapture(document_, capturedFrom(["APP"]), "zh");

    assert.equal(doc.dispatchClick(asTarget(trem2.name)).prevented, 1);
    assert.ok(doc.getElementById("bioagentCaptureReason"));

    assert.equal(doc.dispatchClick(asTarget(app.name)).prevented, 0);
    assert.equal(doc.getElementById("bioagentCaptureReason"), null, "点到别处应撤掉提示");

    disposeAtlasCapture(document_);
  });

  it("dispose 之后不再拦点击/按键，也不再补标，并清掉提示", () => {
    const doc = new MiniDocument();
    const trem2 = row(doc, "TREM2");
    const document_ = asDocument(doc);
    watchAtlasCapture(document_, capturedFrom([]), "zh");
    const observer = observers[observers.length - 1];
    doc.dispatchClick(asTarget(trem2.name));
    assert.ok(doc.getElementById("bioagentCaptureReason"));

    disposeAtlasCapture(document_);

    assert.equal(doc.listenerCount("click"), 0);
    assert.equal(doc.listenerCount("keydown"), 0);
    assert.equal(observer.observing, false);
    assert.equal(doc.getElementById("bioagentCaptureReason"), null);
    assert.equal(doc.dispatchClick(asTarget(trem2.name)).prevented, 0);
  });

  it("dispose 幂等：没装过也不会抛", () => {
    assert.doesNotThrow(() => disposeAtlasCapture(asDocument(new MiniDocument())));
    assert.doesNotThrow(() => disposeAtlasCapture(null));
  });
});

// ---------------------------------------------------------------------------
// 5. 接线：AppFrame 必须真的调用注入层
// ---------------------------------------------------------------------------

describe("AppFrame 接线", () => {
  it("onLoad 与语言切换都会调用 installAtlasCaptureLabels，卸载时 dispose", () => {
    const source = readFileSync(
      new URL("../src/components/workbench/biomni/atlas/AppFrame.tsx", import.meta.url),
      "utf8",
    );
    assert.match(
      source,
      /import \{ disposeAtlasCapture, installAtlasCaptureLabels \} from "\.\/capture-labels"/,
    );
    assert.equal(
      (source.match(/installAtlasCaptureLabels\(iframeRef\.current, locale\)/g) ?? []).length,
      2,
      "onLoad 与 locale effect 各一处",
    );
    assert.match(source, /appId === "target-atlas"/);
    assert.match(source, /disposeAtlasCapture\(/);
  });
});
