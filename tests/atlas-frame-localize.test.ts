/**
 * 回归测试：Atlas iframe 本地化的三条致死通路。
 *
 * 背景（P0，2026-11-18）：`applyFrameLocalization(iframe, "zh")` 里
 * `translateDoc` 对命中键无条件写 `nodeValue`，而词表曾有一条自映射
 * `"Target Atlas": "Target Atlas"`。同值写入在 DOM 规范下同样入队
 * `characterData` record，`MutationObserver` 回调再跑 `translateDoc`，
 * 于是微任务级自触发、饿死宏任务，渲染进程主线程冻结。
 *
 * 这里用一个最小 DOM stub（不引入 jsdom 依赖、不依赖浏览器）覆盖三条断言：
 *   1. 自映射键不产生任何写入（守卫）；
 *   2. 重复执行不再写 DOM（幂等）；
 *   3. N 次 mutation 合并为一次翻译（合并调度 + 重入保护）。
 * 真实浏览器行为（同值赋值是否真的产生 mutation）由 scripts/r4a-freeze-harness.mjs 验证。
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { applyFrameLocalization, translateDoc } from "../src/components/workbench/biomni/atlas/localize-frame";
import { ATLAS_ZH } from "../src/components/workbench/biomni/atlas/atlas-zh";

// ---------------------------------------------------------------------------
// 最小 DOM stub：只实现 localize-frame.ts 用到的 API
// ---------------------------------------------------------------------------

class MiniText {
  readonly nodeType = 3;
  value: string;
  /** 写入次数：与浏览器一致，**同值赋值也计一次**，用来证明"零写入"。 */
  writes = 0;
  parent: MiniElement | null = null;

  constructor(value: string) {
    this.value = value;
  }

  get nodeValue(): string {
    return this.value;
  }

  set nodeValue(next: string) {
    this.writes += 1;
    this.value = next;
  }

  get textContent(): string {
    return this.value;
  }
}

class MiniElement {
  readonly nodeType = 1;
  readonly children: (MiniElement | MiniText)[] = [];
  readonly attrs = new Map<string, string>();
  attrWrites = 0;
  textWrites = 0;
  parent: MiniElement | null = null;

  constructor(readonly tagName: string) {}

  append(...nodes: (MiniElement | MiniText)[]): this {
    for (const node of nodes) {
      node.parent = this;
      this.children.push(node);
    }
    return this;
  }

  appendChild(node: MiniElement): MiniElement {
    this.append(node);
    return node;
  }

  remove(): void {
    if (!this.parent) return;
    const index = this.parent.children.indexOf(this);
    if (index >= 0) this.parent.children.splice(index, 1);
    this.parent = null;
  }

  getAttribute(name: string): string | null {
    return this.attrs.has(name) ? this.attrs.get(name)! : null;
  }

  get id(): string {
    return this.getAttribute("id") ?? "";
  }

  set id(value: string) {
    this.attrs.set("id", value);
  }

  setAttribute(name: string, value: string): void {
    this.attrWrites += 1;
    this.attrs.set(name, value);
  }

  get textContent(): string {
    return this.children.map((child) => child.textContent).join("");
  }

  set textContent(value: string) {
    this.textWrites += 1;
    this.children.length = 0;
    if (value) this.append(new MiniText(value));
  }
}

class MiniDocument {
  readonly documentElement = new MiniElement("html");
  readonly head = new MiniElement("head");
  readonly body = new MiniElement("body");
  treeWalkCount = 0;

  constructor() {
    this.documentElement.append(this.head, this.body);
  }

  createElement(tagName: string): MiniElement {
    return new MiniElement(tagName);
  }

  getElementById(id: string): MiniElement | null {
    return this.elements().find((el) => el.getAttribute("id") === id) ?? null;
  }

  querySelectorAll(selector: string): MiniElement[] {
    const all = this.elements();
    if (selector === "*") return all;
    return all.filter((el) => el.tagName === selector);
  }

  createTreeWalker(root: MiniElement, _whatToShow: number) {
    this.treeWalkCount += 1;
    const texts: MiniText[] = [];
    const visit = (node: MiniElement | MiniText) => {
      if (node instanceof MiniText) texts.push(node);
      else node.children.forEach(visit);
    };
    visit(root);
    let index = -1;
    const walker = {
      currentNode: null as MiniText | null,
      nextNode(): boolean {
        index += 1;
        if (index >= texts.length) return false;
        walker.currentNode = texts[index];
        return true;
      },
    };
    return walker;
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

type MiniObserver = {
  observing: boolean;
  fireCount: number;
  observe: (target: unknown, options: unknown) => void;
  disconnect: () => void;
  fire: () => void;
};

const observers: MiniObserver[] = [];

class MiniMutationObserver implements MiniObserver {
  static last(): MiniObserver {
    const observer = observers.at(-1);
    assert.ok(observer, "还没有创建 MutationObserver");
    return observer;
  }

  observing = false;
  fireCount = 0;
  private readonly callback: () => void;

  constructor(callback: () => void) {
    this.callback = callback;
    observers.push(this);
  }

  observe(target: unknown, _options: unknown): void {
    void target;
    this.observing = true;
  }

  disconnect(): void {
    this.observing = false;
  }

  fire(): void {
    if (!this.observing) return;
    this.fireCount += 1;
    this.callback();
  }
}

(globalThis as unknown as Record<string, unknown>).NodeFilter = { SHOW_TEXT: 4 };
(globalThis as unknown as Record<string, unknown>).MutationObserver = MiniMutationObserver;

function el(tagName: string, text?: string, attrs: Record<string, string> = {}): MiniElement {
  const element = new MiniElement(tagName);
  for (const [name, value] of Object.entries(attrs)) element.attrs.set(name, value);
  if (text !== undefined) element.append(new MiniText(text));
  return element;
}

function makeFrame(doc: MiniDocument) {
  const win = {
    setTimeout: (fn: () => void, ms?: number) => setTimeout(fn, ms) as unknown as number,
    requestAnimationFrame: undefined as ((cb: () => void) => number) | undefined,
  };
  const iframe = { contentDocument: doc, contentWindow: win } as unknown as HTMLIFrameElement;
  return { iframe, win };
}

const asDocument = (doc: MiniDocument) => doc as unknown as Document;

const flush = async () => {
  await new Promise((resolve) => setTimeout(resolve, 25));
};

// ---------------------------------------------------------------------------
// 1. 词表自映射（补丁 A 的守门测试）
// ---------------------------------------------------------------------------

describe("atlas-zh 词表", () => {
  it("不再包含键值完全相同的自映射条目", () => {
    const selfMaps = Object.entries(ATLAS_ZH).filter(([key, value]) => key === value);
    assert.deepEqual(selfMaps, [], `自映射条目会触发观察器自激循环: ${JSON.stringify(selfMaps)}`);
  });

  it("不含空译文", () => {
    const empties = Object.entries(ATLAS_ZH).filter(([, value]) => value.trim() === "");
    assert.deepEqual(empties, []);
  });
});

// ---------------------------------------------------------------------------
// 2. 自映射守卫（补丁 B）
// ---------------------------------------------------------------------------

describe("translateDoc 自映射守卫", () => {
  it("命中自映射键时不写文本节点、不写属性、不写 option", () => {
    const doc = new MiniDocument();
    const heading = el("h1", "Brand Name");
    const input = el("input", undefined, { title: "Brand Name", placeholder: "Brand Name" });
    const option = el("option", "Brand Name");
    doc.body.append(heading, input, option);

    const selfMap = new Map([["Brand Name", "Brand Name"]]);
    translateDoc(asDocument(doc), selfMap);

    const text = heading.children[0] as MiniText;
    assert.equal(text.writes, 0, "自映射键不应产生 nodeValue 写入");
    assert.equal(text.nodeValue, "Brand Name");
    assert.equal(input.attrWrites, 0, "自映射键不应产生 setAttribute");
    assert.equal(option.textWrites, 0, "自映射键不应产生 textContent 写入");
  });

  it("真实词表对 'Target Atlas' 不做任何写入（品牌名回落英文）", () => {
    const doc = new MiniDocument();
    const heading = el("h1", "Target Atlas");
    doc.body.append(heading);

    translateDoc(asDocument(doc));

    const text = heading.children[0] as MiniText;
    assert.equal(text.writes, 0);
    assert.equal(text.nodeValue, "Target Atlas");
  });
});

// ---------------------------------------------------------------------------
// 3. 幂等（补丁 B）
// ---------------------------------------------------------------------------

describe("translateDoc 幂等", () => {
  it("第二轮不再写文本、属性与 option", () => {
    const doc = new MiniDocument();
    const heading = el("h1", "Column Weights");
    const input = el("input", undefined, { placeholder: "Search targets or synonyms..." });
    // option 的文本拆成两个文本节点：文本节点整串匹配不到词表，只有 option 分支能命中。
    const option = new MiniElement("option");
    option.append(new MiniText("Tar"), new MiniText("get"));
    // 真实页面里 option 只有一个文本节点：文本通道先翻译，option 分支因此不会写 textContent。
    const simpleOption = el("option", "Target");
    doc.body.append(heading, input, option, simpleOption);

    translateDoc(asDocument(doc));
    const text = heading.children[0] as MiniText;
    assert.equal(text.nodeValue, "列权重");
    assert.equal(text.writes, 1);
    assert.equal(input.getAttribute("placeholder"), "搜索靶点或同义词…");
    assert.equal(input.attrWrites, 1);
    assert.equal(option.textContent, "靶点");
    assert.equal(option.textWrites, 1);
    assert.equal(simpleOption.textContent, "靶点");
    assert.equal(simpleOption.textWrites, 0, "单文本节点 option 由文本通道翻译，不触发 option 分支");
    assert.equal((simpleOption.children[0] as MiniText).writes, 1);

    translateDoc(asDocument(doc));
    translateDoc(asDocument(doc));

    assert.equal(text.writes, 1, "已翻译文本不应被重复写入");
    assert.equal(input.attrWrites, 1, "已翻译属性不应被重复写入");
    assert.equal(option.textWrites, 1, "已翻译 option 不应被重复写入");
  });

  it("保留原有空白的文本节点写法不变（首轮仍可替换）", () => {
    const doc = new MiniDocument();
    doc.body.append(el("span", "  Column Weights  "));
    translateDoc(asDocument(doc));
    const text = doc.body.children[0].children[0] as MiniText;
    assert.equal(text.nodeValue, "  列权重  ");
    assert.equal(text.writes, 1);
  });
});

// ---------------------------------------------------------------------------
// 4. observer 合并调度（补丁 C）
// ---------------------------------------------------------------------------

describe("observer 合并调度", () => {
  it("连续 25 次 mutation 只追加一次 translateDoc（setTimeout 回退路径）", async () => {
    const doc = new MiniDocument();
    doc.body.append(el("h1", "Column Weights"));
    const { iframe } = makeFrame(doc);

    applyFrameLocalization(iframe, "zh");
    assert.equal(doc.treeWalkCount, 1, "applyFrameLocalization 先同步翻译一次");

    const observer = MiniMutationObserver.last();
    for (let i = 0; i < 25; i += 1) observer.fire();
    assert.equal(doc.treeWalkCount, 1, "合并窗口内不应同步重跑");

    await flush();
    assert.equal(doc.treeWalkCount, 2, "25 次回调只应合并成 1 次翻译");

    observer.fire();
    await flush();
    assert.equal(doc.treeWalkCount, 3, "调度标志必须在执行后复位");
  });

  it("优先使用 iframe 的 requestAnimationFrame", async () => {
    const doc = new MiniDocument();
    doc.body.append(el("h1", "Column Weights"));
    const { iframe, win } = makeFrame(doc);
    const queue: (() => void)[] = [];
    win.requestAnimationFrame = (cb: () => void) => {
      queue.push(cb);
      return queue.length;
    };

    applyFrameLocalization(iframe, "zh");
    const observer = MiniMutationObserver.last();
    observer.fire();
    observer.fire();

    assert.equal(queue.length, 1, "同一帧只应排一次");
    assert.equal(doc.treeWalkCount, 1);

    queue.shift()!();
    assert.equal(doc.treeWalkCount, 2);
    assert.equal(queue.length, 0);

    observer.fire();
    assert.equal(queue.length, 1, "回调执行后应可再次调度");
  });

  it("观察器保留 characterData，且回调不再自触发（幂等写红线）", async () => {
    const doc = new MiniDocument();
    doc.body.append(el("h1", "Target Atlas"));
    const { iframe } = makeFrame(doc);

    applyFrameLocalization(iframe, "zh");
    const observer = MiniMutationObserver.last();
    assert.equal(observer.observing, true);

    // 页面后续原位更新一句话：翻译一次即收敛，不应再次进入回调。
    const text = doc.body.children[0].children[0] as MiniText;
    text.nodeValue = "Column Weights";
    observer.fire();
    await flush();
    assert.equal(text.nodeValue, "列权重");
    assert.equal(text.writes, 2, "原文一次 + 译文一次");
  });
});

// ---------------------------------------------------------------------------
// 5. 对外行为不变（en 分支）
// ---------------------------------------------------------------------------

describe("applyFrameLocalization en 分支", () => {
  it("移除主题样式并断开观察器，排队中的调度不再翻译", async () => {
    const doc = new MiniDocument();
    doc.body.append(el("h1", "Column Weights"));
    doc.body.append(el("h2", "Target profile"));
    const { iframe } = makeFrame(doc);

    applyFrameLocalization(iframe, "zh");
    const observer = MiniMutationObserver.last();
    assert.ok(doc.getElementById("bioagent-atlas-theme"));
    const walksAfterSetup = doc.treeWalkCount;

    // zh 状态下排队一次，随即切到 en：这次排队不应再翻译。
    observer.fire();
    applyFrameLocalization(iframe, "en");
    await flush();

    assert.equal(observer.observing, false, "en 必须 disconnect observer");
    assert.equal(doc.treeWalkCount, walksAfterSetup, "切 en 后排队任务不得执行");

    observer.fire();
    await flush();
    assert.equal(doc.treeWalkCount, walksAfterSetup, "disconnect 后回调不应生效");
    assert.equal(doc.getElementById("bioagent-atlas-theme"), null, "en 必须移除主题样式");
  });

  it("重复调用 zh 不会重复注入样式或重复翻译首屏", () => {
    const doc = new MiniDocument();
    doc.body.append(el("h1", "Column Weights"));
    const { iframe } = makeFrame(doc);

    applyFrameLocalization(iframe, "zh");
    applyFrameLocalization(iframe, "zh");

    assert.equal(doc.querySelectorAll("style").length, 1);
    assert.equal((doc.body.children[0].children[0] as MiniText).writes, 1);
  });
});
