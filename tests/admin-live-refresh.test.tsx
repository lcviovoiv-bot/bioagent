import assert from "node:assert/strict";
import { it } from "node:test";
import { JSDOM } from "jsdom";
import React, { act } from "react";
import { ADMIN_SESSION_EXPIRED_EVENT } from "../src/lib/admin/client";

it("refreshes visible admin data without overlapping requests and stops on expiration or unmount", async (t) => {
  const dom = new JSDOM("<!doctype html><div id='root'></div>", { pretendToBeVisual: true });
  const { window } = dom;
  const globals = { window, document: window.document, Event: window.Event, self: globalThis, IS_REACT_ACT_ENVIRONMENT: true };
  const originalGlobals = Object.entries(globals).map(([key, value]) => {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    return [key, original] as const;
  });
  const originalFetch = globalThis.fetch;
  let visible = true;
  Object.defineProperty(window.document, "visibilityState", { get: () => visible ? "visible" : "hidden" });
  const timers = new Map<number, () => void>();
  let timerId = 0;
  t.mock.method(window, "setInterval", (callback: () => void, delay: number) => {
    assert.equal(delay, 10_000);
    timers.set(++timerId, callback);
    return timerId;
  });
  t.mock.method(window, "clearInterval", (id: number) => timers.delete(id));

  const calls: { signal?: AbortSignal | null; resolve: (value: Response) => void }[] = [];
  globalThis.fetch = (input, init) => {
    if (String(input) === "/api/ops") return Promise.resolve(Response.json({}));
    assert.match(String(input), /^\/api\/ops\/biomni\/console\?/);
    return new Promise((resolve) => calls.push({ signal: init?.signal, resolve }));
  };
  const { createRoot } = await import("react-dom/client");
  const { AdminConsole } = await import("../src/components/admin/admin-console");
  const container = window.document.getElementById("root")!;
  let root = createRoot(container);
  const tick = () => { for (const callback of timers.values()) callback(); };
  const focus = () => window.dispatchEvent(new window.Event("focus"));
  const visibilityChange = () => window.document.dispatchEvent(new window.Event("visibilitychange"));
  const success = (count: number) => Response.json({
    section: "dashboard", title: "Dashboard", description: "", availability: "available",
    source: "fixture", generatedAt: "2026-11-11T12:00:00Z",
    columns: [], rows: [], total: 0, skip: 0, take: 25, metrics: [{ label: "累计任务", value: count }],
  });
  let expired = 0;
  window.addEventListener(ADMIN_SESSION_EXPIRED_EVENT, () => { expired += 1; });

  try {
    await act(async () => root.render(<AdminConsole section="dashboard" />));
    assert.equal(calls.length, 1);
    await act(async () => calls[0].resolve(success(17)));
    assert.match(container.textContent ?? "", /累计任务17/);

    visible = false;
    await act(async () => { tick(); focus(); visibilityChange(); });
    assert.equal(calls.length, 1);

    visible = true;
    await act(async () => { visibilityChange(); focus(); tick(); });
    assert.equal(calls.length, 2);
    assert.match(container.textContent ?? "", /累计任务17/);
    await act(async () => calls[1].resolve(success(28)));
    assert.match(container.textContent ?? "", /累计任务28/);

    await act(async () => tick());
    assert.equal(calls.length, 3);
    await act(async () => calls[2].resolve(new Response(null, { status: 401 })));
    assert.equal(expired, 1);
    assert.equal(timers.size, 0);
    assert.doesNotMatch(container.textContent ?? "", /累计任务28/);
    await act(async () => { tick(); focus(); visibilityChange(); });
    assert.equal(calls.length, 3);

    await act(async () => root.unmount());
    root = createRoot(container);
    await act(async () => root.render(<AdminConsole section="queue" />));
    assert.equal(calls.length, 4);
    assert.equal(timers.size, 1);
    await act(async () => root.unmount());
    assert.equal(calls[3].signal?.aborted, true);
    assert.equal(timers.size, 0);
    await act(async () => { calls[3].resolve(success(42)); tick(); focus(); visibilityChange(); });
    assert.equal(calls.length, 4);
  } finally {
    if (timers.size) await act(async () => root.unmount());
    globalThis.fetch = originalFetch;
    for (const [key, original] of originalGlobals) {
      if (original) Object.defineProperty(globalThis, key, original);
      else Reflect.deleteProperty(globalThis, key);
    }
    dom.window.close();
  }
});
