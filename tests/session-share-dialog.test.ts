import assert from "node:assert/strict";
import { test } from "node:test";
import React, { act, createElement, useState } from "react";
import { JSDOM } from "jsdom";

test("session share dialog creates, reloads, changes access, copies and revokes its link", async (t) => {
  const dom = new JSDOM('<div id="root"></div>', { url: "http://localhost", pretendToBeVisual: true });
  const descriptors = new Map<string, PropertyDescriptor | undefined>();
  function install(name: string, value: unknown) {
    descriptors.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { value, writable: true, configurable: true });
  }
  install("window", dom.window);
  for (const key of ["document", "navigator", "Node", "Element", "HTMLElement", "HTMLInputElement", "MutationObserver", "CustomEvent", "localStorage"] as const) {
    install(key, dom.window[key]);
  }
  install("getComputedStyle", dom.window.getComputedStyle.bind(dom.window));
  install("requestAnimationFrame", dom.window.requestAnimationFrame.bind(dom.window));
  install("cancelAnimationFrame", dom.window.cancelAnimationFrame.bind(dom.window));
  install("IS_REACT_ACT_ENVIRONMENT", true);
  t.after(() => {
    dom.window.close();
    for (const [name, previous] of descriptors) {
      if (previous) Object.defineProperty(globalThis, name, previous);
      else Reflect.deleteProperty(globalThis, name);
    }
  });

  type Link = { token: string; url: string; access: string; previewFileIds: string[]; invitedUserIds: string[] };
  let current: Link | null = null;
  let olderLink: Link | null = null;
  let releaseStatus: ((response: Response) => void) | undefined;
  let holdInitialStatus = true;
  const requests: { method: string; body: Record<string, unknown> }[] = [];
  let failMethod = "GET";
  let clipboard = "";
  Object.defineProperty(dom.window.navigator, "clipboard", { value: { writeText: async (value: string) => { clipboard = value; } } });
  install("fetch", async (url: string, options: RequestInit = {}) => {
    const method = options.method ?? "GET";
    const body = JSON.parse(String(options.body ?? "{}"));
    requests.push({ method, body });
    if (url.includes("statusOnly=1")) {
      if (holdInitialStatus) return new Promise<Response>((resolve) => { releaseStatus = resolve; });
      return Response.json({ isShared: Boolean(current || olderLink) });
    }
    if (method === failMethod) return Response.json({ error: "qa_failure" }, { status: 503 });
    if (method === "GET") return Response.json({
      links: [current, olderLink].filter(Boolean),
      eligibleFiles: [{ id: "file-a", name: "a.csv" }, { id: "file-b", name: "b.csv" }, { id: "file-c", name: "c.csv" }],
      inviteCandidates: [{ userId: "qa-member", name: "QA member" }],
    });
    if (method === "DELETE") {
      if (current && url.endsWith(current.token)) current = null;
      else olderLink = null;
      return Response.json({ revoked: true });
    }
    current = { ...current, ...body, token: "fixture", url: "https://example.test/share/fixture" };
    return Response.json({ link: current });
  });

  const [{ createRoot }, { ShareDialog, SessionShareContent, useSessionShareStatus }, { ChatTopbar }, { ReplayFiles }] = await Promise.all([
    import("react-dom/client"), import("../src/components/workbench/biomni/SessionShareDialog"),
    import("../src/components/workbench/biomni/shell"),
    import("../src/app/share/[token]/ReplayFiles"),
  ]);
  const root = createRoot(document.querySelector("#root")!);
  function TaskHeader() {
    const [open, setOpen] = useState(false);
    const { isShared, onSharedChange } = useSessionShareStatus("qa-task");
    return createElement(React.Fragment, null,
      createElement(ChatTopbar, { projectName: "Project", taskTitle: "Sample", isShared, onShare: () => setOpen(true) }),
      createElement(ShareDialog, { open, onClose: () => setOpen(false), title: "Sample", conversationId: "qa-task", onSharedChange }),
    );
  }
  async function reload(key: number) {
    await act(async () => root.render(createElement(TaskHeader, { key })));
  }
  function closeButton() {
    return document.querySelector<HTMLButtonElement>('button[aria-label="关闭"]')!;
  }
  function assertShared(expected: boolean) {
    const trigger = button(expected ? "已分享" : "分享");
    assert.equal(Boolean(trigger.querySelector(".bg-emerald-500")), expected);
  }
  function button(text: string) {
    const result = [...document.querySelectorAll("button")].find((item) => item.textContent === text);
    assert.ok(result, text);
    return result;
  }
  function control(text: string) {
    const result = [...document.querySelectorAll("label")].find((item) => item.textContent?.includes(text))?.querySelector("input");
    assert.ok(result, text);
    return result;
  }
  function primaryButton(filename: string) {
    const result = control(filename).closest("label")?.parentElement?.querySelector("button");
    assert.ok(result, filename);
    return result;
  }
  async function click(node: HTMLElement) {
    await act(async () => node.click());
  }
  try {
    await reload(1);
    assertShared(false);
    await click(button("分享"));
    assert.match(document.querySelector('[role="alert"]')!.textContent!, /未能加载/);
    failMethod = "";
    await click(button("重试"));
    assert.equal(control("包含BioAgent").checked, true);
    assert.equal(control("Anyone with the link").checked, true);
    assert.equal(control("a.csv").checked, false);
    await click(control("a.csv"));
    await click(control("包含BioAgent"));
    assert.equal(document.body.textContent!.includes("a.csv"), false);
    await click(control("包含BioAgent"));
    assert.equal(control("a.csv").checked, false);
    await click(control("b.csv"));
    await click(closeButton());
    await click(button("分享"));
    assert.equal(control("b.csv").checked, false);
    await click(control("b.csv"));
    assert.equal(document.querySelector("button[title='Set as the primary tab']"), null);
    await click(control("a.csv"));
    assert.equal(primaryButton("b.csv").textContent, "Primary Tab");
    await click(primaryButton("a.csv"));
    await click(control("c.csv"));
    assert.equal(primaryButton("a.csv").getAttribute("aria-pressed"), "true");
    await click(control("a.csv"));
    assert.match(document.body.textContent!, /Select which file should open in the primary tab/);
    assert.equal(primaryButton("b.csv").textContent, "Set primary");
    assert.equal(primaryButton("c.csv").textContent, "Set primary");
    await click(primaryButton("c.csv"));
    await click(control("c.csv"));
    await click(control("a.csv"));
    assert.equal(primaryButton("b.csv").textContent, "Primary Tab");
    await click(primaryButton("a.csv"));
    await click(button("创建分享链接"));
    assertShared(true);
    assert.ok(releaseStatus);
    await act(async () => releaseStatus!(Response.json({ isShared: false })));
    assertShared(true);
    assert.deepEqual(requests.find((request) => request.method === "POST")?.body, {
      conversationId: "qa-task", access: "anyone", includeFiles: true, previewFileIds: ["file-b", "file-a"], activeFileId: "file-a", invitedUserIds: [],
    });
    assert.equal(document.querySelectorAll('a[target="_blank"]').length, 2);
    assert.equal(document.querySelectorAll("button[aria-label='复制链接']").length, 1);
    await click(button("复制链接"));
    assert.equal(clipboard, "https://example.test/share/fixture");
    failMethod = "PATCH";
    await click(control("Only invited users"));
    assert.equal(control("Anyone with the link").checked, true);
    assert.match(document.querySelector('[role="alert"]')!.textContent!, /未能保存/);
    failMethod = "";
    await click(control("Only invited users"));
    assert.match(document.body.textContent!, /只有你能查看/);
    await click(control("QA member"));
    assert.deepEqual(requests.at(-1)?.body, { token: "fixture", access: "invited", invitedUserIds: ["qa-member"] });
    await click(closeButton());
    holdInitialStatus = false;
    await reload(2);
    assertShared(true);
    olderLink = { token: "older", url: "https://example.test/share/older", access: "anyone", previewFileIds: [], invitedUserIds: [] };
    await click(button("已分享"));
    assert.equal(control("Only invited users").checked, true);
    assert.equal(control("QA member").checked, true);
    failMethod = "DELETE";
    await click(button("撤销"));
    assertShared(true);
    assert.ok(document.querySelector("input[readonly]"));
    assert.match(document.querySelector('[role="alert"]')!.textContent!, /撤销失败/);
    failMethod = "";
    await click(button("撤销"));
    assertShared(true);
    assert.equal(document.querySelector<HTMLInputElement>("input[readonly]")?.value, olderLink.url);
    await click(button("撤销"));
    assertShared(false);
    assert.equal(control("b.csv").checked, false);
    assert.equal(control("Anyone with the link").checked, true);
    await reload(3);
    assertShared(false);
    await act(async () => root.render(createElement(SessionShareContent, { conversationId: "embedded-task", title: "Embedded" })));
    assert.equal(document.querySelector("[role=dialog]"), null);
    assert.equal(control("b.csv").checked, false);
    await click(control("a.csv"));
    await click(control("b.csv"));
    await click(primaryButton("b.csv"));
    await click(control("包含BioAgent"));
    await click(button("创建分享链接"));
    assert.deepEqual(requests.at(-1)?.body, {
      conversationId: "embedded-task", access: "anyone", includeFiles: false, previewFileIds: [], activeFileId: null, invitedUserIds: [],
    });

    const files = ["one", "two"].map(id => ({ id, name: id + ".bin", url: "/fixture/" + id, size: 4 }));
    const previewProps = { files, previewFileIds: ["one", "two"], activeFileId: "two" };
    const tabs = () => [...document.querySelectorAll<HTMLButtonElement>("[aria-label='文件预览'] button")];
    await act(async () => root.render(createElement(ReplayFiles, { key: 1, ...previewProps })));
    assert.deepEqual(tabs().map(tab => tab.textContent), ["one.bin", "two.bin"]);
    assert.equal(tabs()[1].getAttribute("aria-pressed"), "true");
    await click(tabs()[0]);
    assert.equal(tabs()[0].getAttribute("aria-pressed"), "true");
    await act(async () => root.render(createElement(ReplayFiles, { key: 2, ...previewProps })));
    assert.equal(tabs()[1].getAttribute("aria-pressed"), "true");
    await act(async () => root.render(createElement(ReplayFiles, { key: 3, ...previewProps, activeFileId: undefined })));
    assert.equal(tabs()[0].getAttribute("aria-pressed"), "true");
  } finally {
    await act(async () => root.unmount());
  }
});
