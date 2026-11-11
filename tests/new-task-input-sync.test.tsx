import React, { act } from "react";
import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { SearchParamsContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";

test("quick task sends the live textarea text after input composition ends", async (t) => {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost/new", pretendToBeVisual: true });
  const oldGlobals = new Map<string, PropertyDescriptor | undefined>();
  function setGlobal(name: string, value: unknown) {
    oldGlobals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  }

  setGlobal("window", dom.window);
  setGlobal("document", dom.window.document);
  for (const name of ["Node", "Element", "HTMLElement"] as const) setGlobal(name, dom.window[name]);
  setGlobal("getComputedStyle", dom.window.getComputedStyle.bind(dom.window));
  setGlobal("navigator", dom.window.navigator);
  setGlobal("localStorage", dom.window.localStorage);
  setGlobal("self", globalThis);
  setGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  setGlobal("requestAnimationFrame", dom.window.requestAnimationFrame.bind(dom.window));
  setGlobal("cancelAnimationFrame", dom.window.cancelAnimationFrame.bind(dom.window));
  setGlobal("requestIdleCallback", (run: (deadline: { didTimeout: boolean; timeRemaining: () => number }) => void) =>
    setTimeout(() => run({ didTimeout: false, timeRemaining: () => 0 }), 0));
  setGlobal("cancelIdleCallback", clearTimeout);
  const queries: string[] = [];
  setGlobal("fetch", async (_: string, init?: RequestInit) => {
    if (init?.body) queries.push(JSON.parse(String(init.body)).query);
    return Response.json({ conversationId: "created" });
  });
  t.after(() => {
    for (const [name, descriptor] of oldGlobals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
    dom.window.close();
  });

  const [{ createRoot }, { NewTaskView }] = await Promise.all([
    import("react-dom/client"),
    import("../src/components/workbench/biomni/NewTaskView"),
  ]);
  const router = { push() {}, prefetch() {} } as NonNullable<React.ContextType<typeof AppRouterContext>>;
  const root = createRoot(document.querySelector("#root")!);
  try {
    await act(async () => root.render(
      <AppRouterContext.Provider value={router}>
        <SearchParamsContext.Provider value={new URLSearchParams()}>
          <NewTaskView showCapabilities={false} />
        </SearchParamsContext.Provider>
      </AppRouterContext.Provider>,
    ));
    const field = document.querySelector("textarea")!;
    field.value = "  用表格总结结果  ";
    const enter = (isComposing: boolean) => field.dispatchEvent(new dom.window.KeyboardEvent("keydown", {
      key: "Enter", bubbles: true, cancelable: true, isComposing,
    }));
    await act(async () => { enter(true); });
    assert.deepEqual(queries, []);
    await act(async () => { enter(false); });
    assert.deepEqual(queries, ["用表格总结结果"]);
  } finally {
    await act(async () => root.unmount());
  }
});
