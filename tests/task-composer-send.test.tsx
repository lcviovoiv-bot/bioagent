import React, { act } from "react";
import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { SearchParamsContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";

test("task composer sends the current input once and recovers after failure, stop, or switching tasks", async (t) => {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost/t/one", pretendToBeVisual: true });
  const globals = new Map<string, PropertyDescriptor | undefined>();
  function install(name: string, value: unknown) {
    globals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  }
  install("window", dom.window);
  install("document", dom.window.document);
  for (const name of ["Node", "Element", "HTMLElement", "navigator", "localStorage", "CustomEvent"] as const) {
    install(name, dom.window[name]);
  }
  install("getComputedStyle", dom.window.getComputedStyle.bind(dom.window));
  // The composer is a contenteditable div and reads `innerText`; jsdom does not
  // implement it, so every keystroke would look empty and Enter would send "".
  Object.defineProperty(dom.window.HTMLElement.prototype, "innerText", {
    configurable: true,
    get(this: HTMLElement) { return this.textContent ?? ""; },
    set(this: HTMLElement, value: string) { this.textContent = value; },
  });
  install("self", globalThis);
  install("IS_REACT_ACT_ENVIRONMENT", true);
  install("requestAnimationFrame", dom.window.requestAnimationFrame.bind(dom.window));
  install("cancelAnimationFrame", dom.window.cancelAnimationFrame.bind(dom.window));
  const streams: Array<{
    body: { query: string; conversationId: string; attachmentIds?: string[]; skills?: string[] };
    resolve: (response: Response) => void;
    signal?: AbortSignal | null;
  }> = [];
  install("fetch", (url: string, init?: RequestInit) => {
    if (url !== "/api/chat/stream") return Promise.resolve(Response.json({ messages: [], projects: [], jobs: [] }));
    return new Promise<Response>((resolve, reject) => {
      streams.push({ body: JSON.parse(String(init?.body)), resolve, signal: init?.signal });
      init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
    });
  });
  t.after(() => {
    for (const [name, previous] of globals) {
      if (previous) Object.defineProperty(globalThis, name, previous);
      else Reflect.deleteProperty(globalThis, name);
    }
    dom.window.close();
  });

  const [{ createRoot }, { ChatView }] = await Promise.all([
    import("react-dom/client"),
    import("../src/components/workbench/biomni/task/TaskShell"),
  ]);
  const router = { push() {}, prefetch() {} } as NonNullable<React.ContextType<typeof AppRouterContext>>;
  const root = createRoot(document.querySelector("#root")!);
  const render = (conversationId: string) => root.render(
    <AppRouterContext.Provider value={router}>
      <SearchParamsContext.Provider value={new URLSearchParams()}>
        <ChatView conversationId={conversationId} taskTitle="Task" autoModeAvailable={false} />
      </SearchParamsContext.Provider>
    </AppRouterContext.Provider>,
  );
  // The Biomni composer is a contenteditable textbox, not a <textarea>.
  const field = () => document.querySelector<HTMLElement>('[data-testid="task-composer-input"]')!;
  const type = (text: string) => {
    const el = field();
    el.textContent = text;
    el.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  };
  const enter = (field: HTMLElement, isComposing = false) => field.dispatchEvent(
    new dom.window.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, isComposing }),
  );
  try {
    await act(async () => render("one"));
    // A sidebar upload must be scoped to its original conversation and reach the
    // real stream request, including deduplicated uploads that reuse the same ID.
    const { attachUploadedFilesToConversation, setConversationUploadPending } = await import("../src/lib/uploads/composer-events");
    await act(async () => {
      attachUploadedFilesToConversation("foreign", [{ id: "wrong", name: "foreign.csv", method: "direct" }]);
      attachUploadedFilesToConversation("one", [{ id: "file-a", name: "input.csv", method: "direct" }]);
      attachUploadedFilesToConversation("one", [{ id: "file-a", name: "input.csv", method: "direct", duplicate: true }]);
    });
    assert.equal(document.querySelectorAll('button[aria-label="移除 input.csv"]').length, 1);
    assert.ok(!document.body.textContent?.includes("foreign.csv"));
    await act(async () => document.querySelector<HTMLButtonElement>('[data-testid="composer-add-trigger"]')!.click());
    assert.ok(document.querySelector('[data-testid="composer-add-menu"]'));
    assert.match(document.querySelector('[data-testid="composer-add-menu"]')!.textContent!, /上传文件夹/);
    await act(async () => document.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    await act(async () => setConversationUploadPending("one", "pending-test", true));
    await act(async () => { type("wait for upload"); enter(field()); });
    assert.equal(streams.length, 0, "cannot start a model turn before its files finish uploading");
    await act(async () => setConversationUploadPending("one", "pending-test", false));
    await act(async () => {
      type("  总结结果  ");
      const el = field();
      enter(el, true);
      assert.equal(streams.length, 0);
      enter(el);
      enter(el);
    });
    assert.deepEqual(streams.map(({ body }) => [body.conversationId, body.query]), [["one", "总结结果"]]);

    assert.deepEqual(streams[0].body.attachmentIds, ["file-a"]);
    await act(async () => { streams[0].resolve(new Response(null, { status: 500 })); });
    await act(async () => { type("retry"); enter(field()); });
    assert.equal(streams[1].body.query, "retry");
    assert.equal(streams[1].body.attachmentIds, undefined);
    await act(async () => { document.querySelector<HTMLButtonElement>('button[aria-label="Stop"]')!.click(); });
    assert.equal(streams[1].signal?.aborted, true);
    await act(async () => { type("after stop"); enter(field()); });
    assert.equal(streams[2].body.query, "after stop");
    await act(async () => render("two"));
    assert.equal(streams[2].signal?.aborted, true);
    await act(async () => { type("next task"); enter(field()); });
    assert.deepEqual([streams[3].body.conversationId, streams[3].body.query], ["two", "next task"]);
  } finally {
    await act(async () => root.unmount());
  }
});
