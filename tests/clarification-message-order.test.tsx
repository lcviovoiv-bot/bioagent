import React, { act } from "react";
import { after, before, it } from "node:test";
import assert from "node:assert/strict";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";

let dom: import("jsdom").JSDOM;
let createRoot: typeof import("react-dom/client").createRoot;
let ChatView: typeof import("../src/components/workbench/biomni/BiomniWorkbench").ChatView;
const previous = new Map<string, PropertyDescriptor | undefined>();
const router = {
  back() {}, forward() {}, refresh() {}, push() {}, replace() {}, prefetch() {},
} as React.ContextType<typeof AppRouterContext>;

before(async () => {
  const { JSDOM } = await import("jsdom");
  dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "http://localhost/workbench" });
  const values: Record<string, unknown> = {
    window: dom.window, document: dom.window.document, navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement, Element: dom.window.Element, localStorage: dom.window.localStorage,
    IS_REACT_ACT_ENVIRONMENT: true, fetch: globalThis.fetch,
    // `Event` / `CustomEvent` 必须换成本 jsdom 的构造函数：组件收尾时用
    // `window.dispatchEvent(new Event("bioagent:sessions-changed"))` 通知侧栏重载，
    // 而 `Event` 若沿用 Node 全局，jsdom 的 dispatchEvent 会抛
    // 「parameter 1 is not of type 'Event'」。那个异常发生在 SSE settle 的回调里、
    // 且此时 settle 已置位，于是被流客户端静默吞掉 → finish() 后半段的
    // `loadMessages()` 永不执行 → 「发完一轮应该再拉一次权威 transcript」这件事
    // 在测试里根本没发生，下面三条时序用例就会以「GET 1 exists」这类假红收场。
    // 换掉以后它们断言的仍然是**实现真实行为**，不是给测试打补丁。
    Event: dom.window.Event, CustomEvent: dom.window.CustomEvent,
  };
  for (const [key, value] of Object.entries(values)) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }
  // jsdom leaves `innerText` undefined, and the composer is a contenteditable
  // whose input/Enter handlers read it (visible-text semantics for Shift+Enter
  // breaks). Map it to `textContent` on this test document only.
  Object.defineProperty(dom.window.HTMLElement.prototype, "innerText", {
    configurable: true,
    get(this: HTMLElement) {
      return this.textContent;
    },
    set(this: HTMLElement, value: string) {
      this.textContent = value;
    },
  });
  ({ createRoot } = await import("react-dom/client"));
  ({ ChatView } = await import("../src/components/workbench/biomni/BiomniWorkbench"));
});

after(() => {
  dom?.window.close();
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

function snapshot(label: string, status: "pending" | "submitted" = "pending") {
  let reads = 0;
  return {
    get reads() { return reads; },
    body: {
      get messages() {
        reads += 1;
        return [{
          id: label, role: "assistant", content: label,
          cards: [{ kind: "clarification", version: 1, id: "card-1", title: "Confirm source",
            questions: [{ id: "source", title: "Source", type: "single", required: true,
              allowCustomAnswer: false, options: [{ id: "counts", label: "Counts" }] }] }],
          clarificationState: { cardId: "card-1", status },
        }];
      },
    },
  };
}

async function mount(t: import("node:test").TestContext) {
  const requests: { id: string; response: ReturnType<typeof deferred<Response>> }[] = [];
  const posts: unknown[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "http://localhost");
    if (url.pathname === "/api/chat" && init?.method !== "POST") {
      const response = deferred<Response>();
      requests.push({ id: url.searchParams.get("conversationId")!, response });
      // Intentionally never observe AbortSignal: correctness must survive late responses.
      return response.promise;
    }
    if (url.pathname === "/api/chat/stream" && init?.method === "POST") {
      posts.push(JSON.parse(String(init.body)));
      return new Response('event: done\ndata: {}\n\n', {
        headers: { "Content-Type": "text/event-stream" },
      });
    }
    if (url.pathname === "/api/chat" && init?.method === "POST") {
      posts.push(JSON.parse(String(init.body)));
      return Response.json({});
    }
    if (url.pathname === "/api/projects") return Response.json({ files: [] });
    // The workbench shell mounts OrgChangelogBell, whose mount effect requests
    // both of these before the conversation's own GET. Shapes mirror
    // src/app/api/changelogs/latest/route.ts (a single entry or `null`, never a
    // list) and src/app/api/changelogs/read/route.ts (`readReceipt`).
    if (url.pathname === "/api/changelogs/latest") {
      return new Response("null", {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (url.pathname === "/api/changelogs/read") {
      return Response.json({ last_read_at: null, dismissed_ids: [], synced_at: new Date(0).toISOString() });
    }
    throw new Error(`Unexpected fetch: ${url}`);
  }) as typeof fetch;
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  let mounted = true;
  const unmount = async () => {
    if (mounted) { await act(async () => root.unmount()); mounted = false; }
  };
  t.after(async () => { await unmount(); container.remove(); });
  const render = async (id: string) => {
    await act(async () => root.render(
      <AppRouterContext.Provider value={router}><ChatView conversationId={id} taskTitle="Order test" /></AppRouterContext.Provider>,
    ));
    // The mount effect schedules its initial GET on the next window timer tick.
    await act(async () => { await new Promise<void>((done) => dom.window.setTimeout(done, 0)); });
  };
  const resolve = async (index: number, body: unknown) => {
    assert.ok(requests[index], `GET ${index} exists`);
    await act(async () => requests[index].response.resolve({ ok: true, json: async () => body } as Response));
  };
  const send = async () => {
    // The composer input is a contenteditable textbox (`data-testid`), not a
    // <textarea> — since 61ba6756 the captured-Biomni composer matches the
    // archive field. Text enters through `onInput` reading `innerText`.
    const field = container.querySelector<HTMLDivElement>('[data-testid="task-composer-input"]');
    assert.ok(field);
    await act(async () => {
      field!.textContent = "new query";
      field!.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    });
    await act(async () => field!.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  };
  return { container, render, resolve, requests, posts, send, unmount };
}

it("a newer same-conversation GET wins when an older pending snapshot arrives last", async (t) => {
  const view = await mount(t);
  await view.render("A");
  await view.send();
  assert.deepEqual(view.requests.map((request) => request.id), ["A", "A"]);
  await view.resolve(1, snapshot("current submitted", "submitted").body);
  const stale = snapshot("stale pending");
  await view.resolve(0, stale.body);
  assert.equal(stale.reads, 0, "stale payload never reaches the state mapping");
  assert.match(view.container.textContent!, /current submitted/);
  assert.doesNotMatch(view.container.textContent!, /stale pending/);
  assert.equal(view.container.querySelector("[data-clarification-status]")?.getAttribute("data-clarification-status"), "submitted");
});

it("a prior conversation GET cannot replace the selected conversation", async (t) => {
  const view = await mount(t);
  await view.render("A");
  await view.render("B");
  await view.resolve(1, snapshot("selected B").body);
  const stale = snapshot("old A");
  await view.resolve(0, stale.body);
  assert.equal(stale.reads, 0);
  assert.match(view.container.textContent!, /selected B/);
  assert.doesNotMatch(view.container.textContent!, /old A/);
});

it("a successful clarification POST reload stays authoritative over an older GET", async (t) => {
  const view = await mount(t);
  await view.render("A");
  await view.send();
  await view.resolve(1, snapshot("answer this card").body);
  // Options are Biomni intake radios (not buttons); submit remains a button.
  const counts = [...view.container.querySelectorAll('input[type="radio"]')].find((entry) => {
    const label = entry.closest("label");
    return label?.textContent?.includes("Counts");
  });
  assert.ok(counts, "Counts option exists (expected submit/counts affordance after pending card loads)");
  await act(async () => counts.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })));
  const submit = [...view.container.querySelectorAll("button")].find((entry) => entry.textContent?.trim() === "提交");
  assert.ok(submit, "Submit button exists (expected submit/counts affordance after POST reload wins over stale GET)");
  await act(async () => submit.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })));
  assert.equal(view.requests.length, 3, "successful clarification POST reloads messages");
  assert.equal((view.posts[1] as { conversationId: string }).conversationId, "A");
  assert.equal((view.posts[1] as { clarification: { cardId: string } }).clarification.cardId, "card-1");
  await view.resolve(2, snapshot("authoritative submitted", "submitted").body);
  const stale = snapshot("old pending");
  await view.resolve(0, stale.body);
  assert.equal(stale.reads, 0);
  assert.match(view.container.textContent!, /authoritative submitted/);
  assert.equal(view.container.querySelector("[data-clarification-status]")?.getAttribute("data-clarification-status"), "submitted");
});

it("A to B to A uses a new generation even though the conversation id matches again", async (t) => {
  const view = await mount(t);
  await view.render("A");
  await view.render("B");
  await view.render("A");
  assert.deepEqual(view.requests.map((request) => request.id), ["A", "B", "A"]);
  await view.resolve(2, snapshot("new A", "submitted").body);
  const oldA = snapshot("first A");
  const oldB = snapshot("old B");
  await view.resolve(1, oldB.body);
  await view.resolve(0, oldA.body);
  assert.equal(oldA.reads + oldB.reads, 0);
  assert.match(view.container.textContent!, /new A/);
  assert.doesNotMatch(view.container.textContent!, /first A|old B/);
});

it("unmount invalidates an outstanding GET before it can map or update messages", async (t) => {
  const view = await mount(t);
  await view.render("A");
  await view.unmount();
  const late = snapshot("after unmount");
  await view.resolve(0, late.body);
  assert.equal(late.reads, 0, "no state mapping or setMessages after unmount");
  assert.equal(view.container.innerHTML, "");
});

it("a GET whose JSON parsing finishes late also loses to the latest read", async (t) => {
  const view = await mount(t);
  await view.render("A");
  const body = deferred<unknown>();
  await act(async () => view.requests[0].response.resolve({ ok: true, json: () => body.promise } as Response));
  await view.send();
  await view.resolve(1, snapshot("latest parsed", "submitted").body);
  const stale = snapshot("late json");
  await act(async () => body.resolve(stale.body));
  assert.equal(stale.reads, 0);
  assert.match(view.container.textContent!, /latest parsed/);
  assert.doesNotMatch(view.container.textContent!, /late json/);
});

it("blocked local storage does not crash the conversation on mount", async (t) => {
  const view = await mount(t);
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, get() { throw new Error("storage denied"); } });
  try {
    await view.render("A");
    assert.ok(view.container.querySelector('[data-testid="task-composer-input"]'), "conversation remains usable");
  } finally {
    if (original) Object.defineProperty(globalThis, "localStorage", original);
  }
});

/**
 * 「通知侧栏」是锦上添花，「重拉权威 transcript + 释放 sending」才是这一轮的收尾。
 * 前者抛异常绝不能把后者带走 —— 真实事故就是本文件的垫片缺 `Event` 时，jsdom 的
 * `dispatchEvent` 同步抛 `TypeError`，异常落在 `settle()` 已置位之后被流客户端静默
 * 吞掉，于是 `loadMessages()` 与 `resetSending()` 一起没执行：正文不刷新、composer
 * 卡在「分析中…」、用户再也发不出下一轮。
 *
 * 这条用例把这个异常**显式**注入一次，锁住两条契约：
 *   1. `sending` 会归位（composer 可再次输入）；
 *   2. 权威 transcript 仍然重拉（第二个 GET 照样发出，且能把正文换掉）。
 * 它同时是「别再删掉 `notifySessionsChangedOnce` 里的 try/catch`」的护栏。
 */
it("a throwing sidebar notification never strands the turn: sending resets and the transcript reloads", async (t) => {
  const view = await mount(t);
  await view.render("A");
  const originalDispatch = dom.window.dispatchEvent.bind(dom.window) as typeof dom.window.dispatchEvent;
  let notifyAttempts = 0;
  dom.window.dispatchEvent = ((event: Event) => {
    if (event.type === "bioagent:sessions-changed") {
      notifyAttempts += 1;
      throw new TypeError("parameter 1 is not of type 'Event'");
    }
    return originalDispatch(event);
  }) as typeof dom.window.dispatchEvent;
  t.after(() => { dom.window.dispatchEvent = originalDispatch; });

  await view.send();
  assert.ok(notifyAttempts >= 1, "sessions-changed 通知确实被调用过（否则这条用例没有测到守卫）");
  assert.deepEqual(
    view.requests.map((request) => request.id),
    ["A", "A"],
    "通知抛错后仍然要重拉权威 transcript",
  );

  await view.resolve(1, snapshot("after notify failure", "submitted").body);
  assert.match(view.container.textContent!, /after notify failure/);
  assert.doesNotMatch(view.container.textContent!, /对话意外中断|网络异常/, "通知失败不是对话失败，不能给用户报错误");
  const composer = view.container.querySelector('[data-testid="task-composer-input"]');
  assert.ok(composer, "composer 仍在");
  assert.notEqual(composer.getAttribute("aria-disabled"), "true", "sending 已归位，用户可以继续发下一轮");
});
