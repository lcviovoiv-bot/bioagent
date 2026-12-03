import assert from "node:assert/strict";
import { test } from "node:test";
import { act, createElement } from "react";
import { JSDOM } from "jsdom";

test("project grant is opt-in, scoped to the displayed project and reconciled after a lost response", async (t) => {
  const dom = new JSDOM('<div id="root"></div>', { url: "http://localhost" });
  const originals = new Map<string, PropertyDescriptor | undefined>();
  function install(name: string, value: unknown) {
    originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  install("window", dom.window);
  install("document", dom.window.document);
  install("localStorage", dom.window.localStorage);
  install("IS_REACT_ACT_ENVIRONMENT", true);
  let shared = false;
  let getStatus = 503;
  let dropResponse = true;
  let project = "current-project";
  const writes: unknown[] = [];
  install("fetch", async (url: string, opts: RequestInit) => {
    assert.equal(url, "/api/conversations/task%2Fone/project-sharing");
    if (opts.method === "PATCH") {
      const payload = JSON.parse(String(opts.body));
      writes.push(payload);
      if (payload.projectId !== project) return new Response(null, { status: 409 });
      shared = payload.shared;
      if (dropResponse) throw new Error("response lost after commit");
    } else if (getStatus !== 200) return new Response(null, { status: getStatus });
    return Response.json({ shared, projectId: project });
  });
  const { createRoot } = await import("react-dom/client");
  const { TaskProjectSharing } = await import("../src/components/workbench/biomni/TaskProjectSharing");
  const root = createRoot(document.getElementById("root")!);
  t.after(async () => {
    await act(async () => root.unmount());
    dom.window.close();
    for (const [name, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  });
  const toggle = () => document.querySelector<HTMLButtonElement>('[role="switch"][aria-label="向项目成员共享此任务"]');
  const mount = (key: number) => act(async () => {
    root.render(createElement(TaskProjectSharing, { key, projectId: "current-project", conversationId: "task/one" }));
  });
  await mount(1);
  assert.equal(toggle(), null);
  const retry = [...document.querySelectorAll("button")].find(button => button.textContent === "重试");
  assert.ok(retry);
  getStatus = 200;
  await act(async () => retry.click());
  assert.equal(toggle()?.getAttribute("aria-checked"), "false");
  assert.deepEqual(writes, []);
  await act(async () => toggle()!.click());
  assert.deepEqual(writes, [{ shared: true, projectId: "current-project" }]);
  assert.equal(toggle()?.getAttribute("aria-checked"), "true");
  assert.ok(document.querySelector('[role="alert"]'));
  dropResponse = false;
  await act(async () => toggle()!.click());
  assert.deepEqual(writes[1], { shared: false, projectId: "current-project" });
  assert.equal(toggle()?.getAttribute("aria-checked"), "false");
  assert.equal(document.querySelector('[role="alert"]'), null);
  project = "another-project";
  await act(async () => toggle()!.click());
  assert.equal(toggle(), null);
  assert.match(document.body.textContent!, /任务所属的项目已更改/);
  await mount(2);
  assert.equal(toggle(), null);
  assert.match(document.body.textContent!, /任务所属的项目已更改/);
  getStatus = 404;
  await mount(3);
  assert.equal(document.getElementById("root")?.textContent, "");
});
