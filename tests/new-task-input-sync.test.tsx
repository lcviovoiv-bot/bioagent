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

  const [{ createRoot }, { NewTaskView }, { AppChatColumn }, { DRAFT_CONVERSATION_ID: draftId }] = await Promise.all([
    import("react-dom/client"),
    import("../src/components/workbench/biomni/NewTaskView"),
    import("../src/components/workbench/biomni/atlas/AppChatColumn"),
    import("../src/components/workbench/biomni/task/draft"),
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
    /** Controlled textarea: the value only survives a re-render once React owns it. */
    const type = (text: string) => {
      field.value = text;
      field.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    };
    const enter = (isComposing: boolean) => field.dispatchEvent(new dom.window.KeyboardEvent("keydown", {
      key: "Enter", bubbles: true, cancelable: true, isComposing,
    }));
    await act(async () => { type("  用表格总结结果  "); enter(false); });
    assert.deepEqual(requests, [], "Enter must wait for pending upload IDs");
    assert.deepEqual(navigations, [], "and must not leave the page either");
    await act(async () => {
      upload.resolve(Response.json({ file: { id: "file-delayed", name: "delayed.csv" } }));
    });
    await act(async () => { type("  用表格总结结果  "); enter(true); });
    assert.deepEqual(navigations, [], "a composing Enter must not send");
    await act(async () => { enter(false); });
    if (surface === "quick task") {
      // The new-task page no longer waits for a synchronous turn: it stashes the
      // turn and navigates, and the task page runs it over SSE.
      assert.deepEqual(requests, [], "the new-task page hands the turn to the task page");
      assert.deepEqual(navigations, [`/workbench/t/${draftId}`]);
      const stashed = JSON.parse(dom.window.sessionStorage.getItem(`bioagent:draft:${draftId}`) ?? "null") as
        { query: string; attachments: { id: string }[] } | null;
      assert.ok(stashed, "the turn must be stashed for the task page");
      assert.match(stashed.query, /用表格总结结果$/);
      assert.deepEqual(stashed.attachments.map((file) => file.id), ["file-selected", "file-delayed"]);
    } else {
      assert.equal(requests.length, 1);
      assert.match(requests[0].query, /用表格总结结果$/);
      assert.deepEqual(requests[0].attachmentIds, ["file-selected", "file-delayed"]);
      // The Auto switch was retired with the plan layer: no request carries autoStart.
      assert.equal("autoStart" in requests[0], false);
      assert.deepEqual(navigations, ["/workbench/t/created"]);
    }
  } finally {
    await act(async () => root.unmount());
  }
}

test("quick task sends the live textarea text and selected file ID after composition ends", (t) =>
  verifyComposer("quick task", t));

test("Atlas sends the selected file ID and opens the new task", (t) =>
  verifyComposer("Atlas", t));
test("Atlas AppChatColumn offers no confirmation switch and sends no autoStart", async (t) => {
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
  const requests: Record<string, unknown>[] = [];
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
  try {
    await act(async () => root.render(
      <AppRouterContext.Provider value={router}>
        <SearchParamsContext.Provider value={new URLSearchParams()}>
          <AppChatColumn welcome="Welcome" bullets={[]} hint="Hint" />
        </SearchParamsContext.Provider>
      </AppRouterContext.Provider>,
    ));
    // Every turn already runs end to end, so the composer has nothing to switch:
    // the Auto toggle and the autoStart request field are both retired.
    assert.equal(document.querySelector('button[role="switch"]'), null, "the Auto switch is retired");
    const field = document.querySelector("textarea")!;
    field.value = "no switch";
    await act(async () => {
      field.dispatchEvent(new dom.window.KeyboardEvent("keydown", {
        key: "Enter", bubbles: true, cancelable: true,
      }));
    });
    assert.equal(requests.length, 1);
    assert.equal("autoStart" in requests[0], false, "the chat request no longer carries autoStart");
  } finally {
    await act(async () => root.unmount());
  }
});
