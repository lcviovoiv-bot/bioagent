import React, { act } from "react";
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { JSDOM } from "jsdom";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { SearchParamsContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";

async function verifyComposer(surface: "quick task" | "Atlas", t: TestContext) {
  const url = surface === "Atlas" ? "http://localhost/workbench/apps/target-atlas" : "http://localhost/new";
  const dom = new JSDOM("<div id='root'></div>", { url, pretendToBeVisual: true });
  const oldGlobals = new Map<string, PropertyDescriptor | undefined>();
  function setGlobal(name: string, value: unknown) {
    oldGlobals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  }

  setGlobal("window", dom.window);
  setGlobal("document", dom.window.document);
  for (const name of ["Node", "Element", "HTMLElement", "CustomEvent", "MutationObserver"] as const) {
    setGlobal(name, dom.window[name]);
  }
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
  const requests: { query: string; attachmentIds: string[]; autoStart?: boolean }[] = [];
  const upload = Promise.withResolvers<Response>();
  setGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (url === "/api/projects") {
      return Response.json({ files: [
        { id: "file-first", name: "input.csv", kind: "data" },
        { id: "file-selected", name: "input.csv", kind: "data" },
      ] });
    }
    if (url === "/api/files") return upload.promise;
    if (url === "/api/chat" && init?.body) requests.push(JSON.parse(String(init.body)));
    return Response.json({ conversationId: "created" });
  });
  t.after(() => {
    for (const [name, descriptor] of oldGlobals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
    dom.window.close();
  });

  const [{ createRoot }, { NewTaskView }, { AppChatColumn }] = await Promise.all([
    import("react-dom/client"),
    import("../src/components/workbench/biomni/NewTaskView"),
    import("../src/components/workbench/biomni/atlas/AppChatColumn"),
  ]);
  const navigations: string[] = [];
  const router = {
    push(href: string) { navigations.push(href); },
    prefetch() {},
  } as NonNullable<React.ContextType<typeof AppRouterContext>>;
  const root = createRoot(document.querySelector("#root")!);
  try {
    await act(async () => root.render(
      <AppRouterContext.Provider value={router}>
        <SearchParamsContext.Provider value={new URLSearchParams()}>
          {surface === "Atlas"
            ? <AppChatColumn welcome="Welcome" bullets={[]} hint="Hint" />
            : <NewTaskView showCapabilities={false} />}
        </SearchParamsContext.Provider>
      </AppRouterContext.Provider>,
    ));
    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-testid="composer-add-trigger"]')!.click();
    });
    await act(async () => {
      const option = Array.from(document.querySelectorAll<HTMLButtonElement>("button"))
        .find((button) => /从已上传文件选择|Select from uploaded files/.test(button.textContent ?? ""));
      assert.ok(option);
      option.click();
    });
    await act(async () => {
      const rows = document.querySelectorAll<HTMLElement>('[data-testid="composer-picker-row"]');
      assert.equal(rows.length, 2);
      rows[1].click();
    });
    await act(async () => {
      const add = Array.from(document.querySelectorAll<HTMLButtonElement>("button"))
        .find((button) => /^(添加|Add) \(1\)$/.test(button.textContent?.trim() ?? ""));
      assert.ok(add);
      add.click();
    });
    const uploadInput = document.querySelector<HTMLInputElement>('[data-testid="composer-file-input"]')!;
    Object.defineProperty(uploadInput, "files", { value: [new File(["test"], "delayed.csv")] });
    await act(async () => uploadInput.dispatchEvent(new dom.window.Event("change", { bubbles: true })));
    assert.match(document.body.textContent ?? "", /上传中…/);
    const field = document.querySelector("textarea")!;
    field.value = "  用表格总结结果  ";
    const enter = (isComposing: boolean) => field.dispatchEvent(new dom.window.KeyboardEvent("keydown", {
      key: "Enter", bubbles: true, cancelable: true, isComposing,
    }));
    await act(async () => { enter(false); });
    assert.deepEqual(requests, [], "Enter must wait for pending upload IDs");
    await act(async () => {
      upload.resolve(Response.json({ file: { id: "file-delayed", name: "delayed.csv" } }));
    });
    field.value = "  用表格总结结果  ";
    await act(async () => { enter(true); });
    assert.deepEqual(requests, []);
    await act(async () => { enter(false); });
    assert.equal(requests.length, 1);
    assert.match(requests[0].query, /用表格总结结果$/);
    assert.deepEqual(requests[0].attachmentIds, ["file-selected", "file-delayed"]);
    // AppChatColumn mirrors TaskShell: Auto defaults on when available → autoStart true.
    if (surface === "Atlas") assert.equal(requests[0].autoStart, true);
    assert.deepEqual(navigations, ["/workbench/t/created"]);
  } finally {
    await act(async () => root.unmount());
  }
}

test("quick task sends the live textarea text and selected file ID after composition ends", (t) =>
  verifyComposer("quick task", t));

test("Atlas sends the selected file ID and opens the new task", (t) =>
  verifyComposer("Atlas", t));

test("Atlas AppChatColumn wires Auto toggle to autoStart and respects autoModeAvailable", async (t) => {
  const dom = new JSDOM("<div id='root'></div>", {
    url: "http://localhost/workbench/apps/target-atlas",
    pretendToBeVisual: true,
  });
  const oldGlobals = new Map<string, PropertyDescriptor | undefined>();
  function setGlobal(name: string, value: unknown) {
    oldGlobals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  }
  setGlobal("window", dom.window);
  setGlobal("document", dom.window.document);
  for (const name of ["Node", "Element", "HTMLElement", "CustomEvent", "MutationObserver"] as const) {
    setGlobal(name, dom.window[name]);
  }
  setGlobal("getComputedStyle", dom.window.getComputedStyle.bind(dom.window));
  setGlobal("navigator", dom.window.navigator);
  setGlobal("localStorage", dom.window.localStorage);
  setGlobal("self", globalThis);
  setGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  setGlobal("requestAnimationFrame", dom.window.requestAnimationFrame.bind(dom.window));
  setGlobal("cancelAnimationFrame", dom.window.cancelAnimationFrame.bind(dom.window));
  const requests: { query: string; autoStart?: boolean }[] = [];
  setGlobal("fetch", async (_url: string, init?: RequestInit) => {
    if (init?.body) requests.push(JSON.parse(String(init.body)));
    return Response.json({ conversationId: "created" });
  });
  t.after(() => {
    for (const [name, descriptor] of oldGlobals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
    dom.window.close();
  });

  const [{ createRoot }, { AppChatColumn }] = await Promise.all([
    import("react-dom/client"),
    import("../src/components/workbench/biomni/atlas/AppChatColumn"),
  ]);
  const router = {
    push() {},
    prefetch() {},
  } as NonNullable<React.ContextType<typeof AppRouterContext>>;
  const root = createRoot(document.querySelector("#root")!);
  const mount = (autoModeAvailable: boolean) => root.render(
    <AppRouterContext.Provider value={router}>
      <SearchParamsContext.Provider value={new URLSearchParams()}>
        {/* key forces a fresh composer so a prior successful submit cannot leave submitting stuck. */}
        <AppChatColumn key={String(autoModeAvailable)} welcome="Welcome" bullets={[]} hint="Hint" autoModeAvailable={autoModeAvailable} />
      </SearchParamsContext.Provider>
    </AppRouterContext.Provider>,
  );
  const send = async (text: string) => {
    const field = document.querySelector("textarea")!;
    // Mirror the sibling composer test: submit() reads the live textarea DOM value.
    field.value = text;
    await act(async () => {
      field.dispatchEvent(new dom.window.KeyboardEvent("keydown", {
        key: "Enter", bubbles: true, cancelable: true,
      }));
    });
  };

  try {
    await act(async () => mount(true));
    const autoSwitch = document.querySelector<HTMLButtonElement>('button[role="switch"][aria-label="自动"]');
    assert.ok(autoSwitch);
    assert.equal(autoSwitch.getAttribute("aria-checked"), "true");
    await act(async () => { autoSwitch.click(); });
    assert.equal(autoSwitch.getAttribute("aria-checked"), "false");
    await send("with auto off");
    assert.equal(requests.length, 1);
    assert.equal(requests[0].autoStart, false);

    requests.length = 0;
    await act(async () => mount(false));
    assert.equal(document.querySelector('button[role="switch"][aria-label="自动"]'), null);
    await send("capability off");
    assert.equal(requests.length, 1);
    assert.equal(requests[0].autoStart, false);
  } finally {
    await act(async () => root.unmount());
  }
});

