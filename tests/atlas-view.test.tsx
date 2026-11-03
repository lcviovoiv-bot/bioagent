import React from "react";
import { test } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { AtlasView, loadAtlasStatus } from "../src/components/workbench/biomni/AtlasView";

test("late response after cancellation cannot overwrite the active application", async () => {
  const original = globalThis.fetch;
  const pending: Array<(value: Response) => void> = [];
  globalThis.fetch = (() => new Promise<Response>((resolve) => pending.push(resolve))) as typeof fetch;
  try {
    const old = new AbortController();
    const current = new AbortController();
    const messages: string[] = [];
    const oldRequest = loadAtlasStatus("target-atlas", old.signal, (value) => messages.push(value));
    old.abort();
    const newRequest = loadAtlasStatus("mjff", current.signal, (value) => messages.push(value));
    pending[1](Response.json({ status: "unavailable", reason: "当前应用尚未接入" }));
    await newRequest;
    pending[0](Response.json({ status: "unavailable", reason: "旧响应" }));
    await oldRequest;
    assert.deepEqual(messages, ["当前应用尚未接入"]);
  } finally { globalThis.fetch = original; }
});

test("status and reason are rendered safely and titles identify each application", async () => {
  const original = globalThis.fetch;
  try {
    for (const [response, expected] of [
      [new Response(null, { status: 403 }), "您没有权限查看此应用。"],
      [new Response(null, { status: 503 }), "服务暂不可用，请稍后重试。"],
      [Response.json({ status: "unavailable", reason: { arbitrary: true } }), "数据状态未知。"],
    ] as const) {
      globalThis.fetch = (async () => response) as typeof fetch;
      const messages: string[] = [];
      await loadAtlasStatus("mjff", new AbortController().signal, (value) => messages.push(value));
      assert.deepEqual(messages, [expected]);
    }
    assert.match(renderToStaticMarkup(<AtlasView appId="target-atlas" />), /Target Atlas/);
    assert.match(renderToStaticMarkup(<AtlasView appId="mjff" />), /MJFF T2T Parkinson/);
  } finally { globalThis.fetch = original; }
});
