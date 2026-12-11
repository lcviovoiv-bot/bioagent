import React, { act } from "react";
import { after, before, it } from "node:test";
import assert from "node:assert/strict";

/**
 * 降级提示条的渲染契约 —— 断言的是**站点产物里的那一份 DOM**。
 *
 * 这段组件是从 biomni 任务页 chunk（`app/(app)/projects/[projectId]/tasks/[taskId]/page`）
 * 的 `r3` 组件逐属性抄过来的，所以这里守的是"抄得没走样"：
 *
 *   - `role="status"` + `data-testid="model-switch-notice"`（站点的选择器与无障碍语义）
 *   - 图标是 `ArrowLeftRight`（`lucide-arrow-left-right`），尺寸 `h-3.5 w-3.5`
 *   - 文案在 `<p class="min-w-0 flex-1">` 里，ICU `select` 必须被解析掉
 *   - 关闭按钮用站点那句 `dismiss` 文案做 aria-label，且**只调回调**（不做本地持久化）
 */

let dom: import("jsdom").JSDOM;
let createRoot: typeof import("react-dom/client").createRoot;
let ModelSwitchBanner: typeof import("../src/components/workbench/biomni/task/ModelSwitchBanner").ModelSwitchBanner;
const previous = new Map<string, PropertyDescriptor | undefined>();

/** 站点 chunk 里那个 div 的 className 原文（去掉尾部空格后逐字比对）。 */
const SITE_CLASS =
  "mb-2 flex items-center gap-3 rounded-lg border border-border bg-muted/50 px-3.5 py-2 text-sm";

before(async () => {
  const { JSDOM } = await import("jsdom");
  dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "http://localhost/workbench" });
  const values: Record<string, unknown> = {
    window: dom.window,
    document: dom.window.document,
    navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement,
    Element: dom.window.Element,
    Node: dom.window.Node,
    localStorage: dom.window.localStorage,
    IS_REACT_ACT_ENVIRONMENT: true,
    Event: dom.window.Event,
    CustomEvent: dom.window.CustomEvent,
  };
  for (const [key, value] of Object.entries(values)) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }
  ({ createRoot } = await import("react-dom/client"));
  ({ ModelSwitchBanner } = await import("../src/components/workbench/biomni/task/ModelSwitchBanner"));
});

after(() => {
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else delete (globalThis as Record<string, unknown>)[key];
  }
  dom?.window.close();
});

/** 挂载一次，返回容器（调用方负责 act 包裹）。 */
async function mount(props: {
  modelSwitch: React.ComponentProps<typeof ModelSwitchBanner>["modelSwitch"];
  onDismiss?: () => void;
  className?: string;
}) {
  const host = dom.window.document.createElement("div");
  dom.window.document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(React.createElement(ModelSwitchBanner, { onDismiss: () => {}, ...props }));
  });
  return { host, root };
}

it("DOM 结构与站点一致：role / testid / 类名 / 图标 / 文案容器", async () => {
  const { host, root } = await mount({
    modelSwitch: { reason: "capacity", from: "旧模型", to: "新模型", scope: "session", code: null },
  });

  const notice = host.querySelector('[data-testid="model-switch-notice"]');
  assert.ok(notice, "缺 data-testid=model-switch-notice");
  assert.equal(notice.getAttribute("role"), "status");
  assert.equal(notice.className, SITE_CLASS, "类名与站点不一致（顺序也算）");

  // 图标：站点用的是 ArrowLeftRight，不是 ArrowRightLeft。
  const icon = notice.querySelector("svg");
  assert.ok(icon, "缺图标");
  assert.match(icon.getAttribute("class") ?? "", /lucide-arrow-left-right/);
  assert.match(icon.getAttribute("class") ?? "", /h-3\.5 w-3\.5 shrink-0 text-muted-foreground/);
  assert.equal(icon.getAttribute("aria-hidden"), "true");

  // 文案容器：站点的 <p class="min-w-0 flex-1">，不是 span。
  const paragraph = notice.querySelector("p");
  assert.ok(paragraph, "文案不在 <p> 里");
  assert.equal(paragraph.className, "min-w-0 flex-1");

  await act(async () => root.unmount());
});

it("四类文案都渲染成完整句子，不残留 ICU 语法", async () => {
  for (const reason of ["capacity", "context", "safety", "unusableResponse"] as const) {
    const { host, root } = await mount({
      modelSwitch: { reason, from: "旧模型", to: "新模型", scope: "session", code: null },
    });
    const text = host.textContent ?? "";
    assert.match(text, /旧模型/, `${reason} 缺 from`);
    assert.match(text, /新模型/, `${reason} 缺 to`);
    assert.match(text, /余下部分/, `${reason} 应说本次任务余下部分`);
    assert.doesNotMatch(text, /select,/, `${reason} 把 ICU 语法漏到界面上了`);
    assert.doesNotMatch(text, /\{|\}/, `${reason} 有未替换的占位符`);
    await act(async () => root.unmount());
  }
});

it("scope=turn 时说的是这一轮，不是余下部分", async () => {
  const { host, root } = await mount({
    modelSwitch: { reason: "capacity", from: "旧模型", to: "新模型", scope: "turn", code: null },
  });
  const text = host.textContent ?? "";
  assert.match(text, /这一轮/);
  assert.doesNotMatch(text, /余下部分/);
  await act(async () => root.unmount());
});

it("关闭按钮：站点那句 aria-label，类名照抄，点了只调回调", async () => {
  let dismissed = 0;
  const { host, root } = await mount({
    modelSwitch: { reason: "safety", from: "旧模型", to: "新模型", scope: "session", code: null },
    onDismiss: () => {
      dismissed += 1;
    },
  });
  const button = host.querySelector("button");
  assert.ok(button, "缺关闭按钮");
  assert.equal(button.getAttribute("type"), "button");
  assert.equal(button.getAttribute("aria-label"), "关闭模型切换提示");
  assert.equal(
    button.className,
    "-mr-1 shrink-0 rounded-sm p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus:outline-none focus:ring-2 focus:ring-ring",
  );
  // 关闭图标同为 h-3.5 w-3.5 的 X。
  assert.match(button.querySelector("svg")?.getAttribute("class") ?? "", /lucide-x/);

  await act(async () => {
    button.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
  });
  assert.equal(dismissed, 1, "点击必须把关闭交给上层状态机");
  // 组件本身不做持久化：父级不给新状态，它就还在。
  assert.ok(host.querySelector('[data-testid="model-switch-notice"]'));
  await act(async () => root.unmount());
});

it("调用方传的横向留白只追加，不覆盖站点类名", async () => {
  const { host, root } = await mount({
    modelSwitch: { reason: "context", from: "a", to: "b", scope: "session", code: null },
    className: "mx-8",
  });
  const notice = host.querySelector('[data-testid="model-switch-notice"]');
  // `cn()` 只做去重合并，不重排：站点那段原样在前，追加的留白在后。
  assert.equal(notice?.className, `${SITE_CLASS} mx-8`);
  await act(async () => root.unmount());
});
