import { test } from "node:test";
import assert from "node:assert/strict";
import { summarizeDataReport } from "../src/lib/data/summarize";
import { diagnoseFailureWithLlm } from "../src/lib/agent/revise";

const report = { headline: "数据已检查", profiles: [], crossIssues: [], readyFor: [] };
const job = { id: "synthetic", pipelineId: "bulk-rnaseq-v1", error: "failed", logTail: "", params: {} };

test("pre-cancelled summary and revision never send a request or expose the abort reason", async (t) => {
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => { calls++; throw new Error("unexpected send"); });
  const controller = new AbortController();
  controller.abort(new Error("private cancellation reason"));
  for (const request of [
    () => summarizeDataReport(report, controller.signal),
    () => diagnoseFailureWithLlm(job, { apiKey: "synthetic", signal: controller.signal }),
  ]) {
    await assert.rejects(request, { message: "agent_model_request_aborted" });
  }
  assert.equal(calls, 0);
});

test("summary sends once on retryable provider failure", async (t) => {
  const oldKey = process.env.LLM_API_KEY;
  process.env.LLM_API_KEY = "synthetic";
  t.after(() => { if (oldKey === undefined) delete process.env.LLM_API_KEY; else process.env.LLM_API_KEY = oldKey; });
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    return new Response(JSON.stringify({ error: { message: "unavailable" } }), {
      status: 503, headers: { "Content-Type": "application/json" },
    });
  });
  const result = await summarizeDataReport(report);
  assert.equal(calls, 1);
  assert.equal(result.tokenFen, 0);
  assert.ok(result.reply.includes(report.headline));
});

test("summary propagates cancellation during the SDK request without retrying", async (t) => {
  const oldKey = process.env.LLM_API_KEY;
  process.env.LLM_API_KEY = "synthetic";
  t.after(() => { if (oldKey === undefined) delete process.env.LLM_API_KEY; else process.env.LLM_API_KEY = oldKey; });
  const controller = new AbortController();
  let calls = 0;
  t.mock.method(globalThis, "fetch", async (_url: unknown, init: RequestInit) => {
    calls++;
    assert.ok(init.signal);
    controller.abort(new Error("private reason"));
    throw init.signal!.reason;
  });
  await assert.rejects(() => summarizeDataReport(report, controller.signal), { message: "agent_model_request_aborted" });
  assert.equal(calls, 1);
});

test("summary retains only known usage when a grounding repair fails", async (t) => {
  const oldKey = process.env.LLM_API_KEY;
  process.env.LLM_API_KEY = "synthetic";
  t.after(() => { if (oldKey === undefined) delete process.env.LLM_API_KEY; else process.env.LLM_API_KEY = oldKey; });
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    return new Response(JSON.stringify(calls === 1 ? {
      id: "synthetic", object: "chat.completion", created: 0, model: "synthetic",
      choices: [{ index: 0, message: { role: "assistant", content: "你的文件包含 999991 个样本。" }, finish_reason: "stop" }],
      usage: { prompt_tokens: 400, completion_tokens: 200, total_tokens: 600 },
    } : { error: { message: "unavailable" } }), {
      status: calls === 1 ? 200 : 503, headers: { "Content-Type": "application/json" },
    });
  });
  const result = await summarizeDataReport(report);
  assert.equal(calls, 2);
  assert.equal(result.tokenFen, 3);
  assert.equal(result.grounded, false);
  assert.ok(result.violations?.length);
});

test("revision cancellation remains connected after response headers", async (t) => {
  const controller = new AbortController();
  let calls = 0;
  t.mock.method(globalThis, "fetch", async (_url: unknown, init: RequestInit) => {
    calls++;
    assert.equal(init.redirect, "error");
    const signal = init.signal!;
    return {
      ok: true,
      json: () => new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
        controller.abort(new Error("private reason"));
      }),
    } as Response;
  });
  await assert.rejects(() => diagnoseFailureWithLlm(job, {
    apiKey: "synthetic", baseUrl: "https://provider.invalid", signal: controller.signal,
  }), { message: "agent_model_request_aborted" });
  assert.equal(calls, 1);
});

test("revision timeout covers a stalled response body and never resends", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let calls = 0;
  t.mock.method(globalThis, "fetch", async (_url: unknown, init: RequestInit) => {
    calls++;
    const signal = init.signal!;
    return {
      ok: true,
      json: () => new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
        t.mock.timers.tick(20_000);
      }),
    } as Response;
  });
  assert.equal(await diagnoseFailureWithLlm(job, { apiKey: "synthetic" }), null);
  assert.equal(calls, 1);
});
