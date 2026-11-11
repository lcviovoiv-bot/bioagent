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
  for (const name of ["Node", "Element", "HTMLElement", "navigator", "localStorage"] as const) {
    install(name, dom.window[name]);
  }
  install("getComputedStyle", dom.window.getComputedStyle.bind(dom.window));
  install("self", globalThis);
  install("IS_REACT_ACT_ENVIRONMENT", true);
  install("requestAnimationFrame", dom.window.requestAnimationFrame.bind(dom.window));
  install("cancelAnimationFrame", dom.window.cancelAnimationFrame.bind(dom.window));
  const streams: Array<{
    body: { query: string; conversationId: string };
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
  const textarea = () => document.querySelector("textarea")!;
  const enter = (field: HTMLTextAreaElement, isComposing = false) => field.dispatchEvent(
    new dom.window.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, isComposing }),
  );
  try {
    await act(async () => render("one"));
    await act(async () => {
      const field = textarea();
      field.value = "  总结结果  ";
      enter(field, true);
      assert.equal(streams.length, 0);
      enter(field);
      enter(field);
    });
    assert.deepEqual(streams.map(({ body }) => [body.conversationId, body.query]), [["one", "总结结果"]]);

    await act(async () => { streams[0].resolve(new Response(null, { status: 500 })); });
    await act(async () => { textarea().value = "retry"; enter(textarea()); });
    assert.equal(streams[1].body.query, "retry");
    await act(async () => { document.querySelector<HTMLButtonElement>('button[aria-label="Stop"]')!.click(); });
    assert.equal(streams[1].signal?.aborted, true);
    await act(async () => { textarea().value = "after stop"; enter(textarea()); });
    assert.equal(streams[2].body.query, "after stop");
    await act(async () => render("two"));
    assert.equal(streams[2].signal?.aborted, true);
    await act(async () => { textarea().value = "next task"; enter(textarea()); });
    assert.deepEqual([streams[3].body.conversationId, streams[3].body.query], ["two", "next task"]);
  } finally {
    await act(async () => root.unmount());
  }
});
