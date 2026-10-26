import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { summarizeDataReport } from "../src/lib/data/summarize";

const report = { headline: "数据已检查", profiles: [], crossIssues: [], readyFor: [] };

function configure(t: TestContext) {
  const oldKey = process.env.LLM_API_KEY;
  process.env.LLM_API_KEY = "synthetic";
  t.after(() => {
    if (oldKey === undefined) delete process.env.LLM_API_KEY;
    else process.env.LLM_API_KEY = oldKey;
  });
}

function completion(text: string, tokens?: number) {
  return new Response(JSON.stringify({
    id: "synthetic", object: "chat.completion", created: 1, model: "deepseek-chat",
    choices: [{ index: 0, message: { role: "assistant", content: text }, finish_reason: "stop" }],
    ...(tokens === undefined ? {} : {
      usage: { prompt_tokens: tokens - 1, completion_tokens: 1, total_tokens: tokens },
    }),
  }), { headers: { "Content-Type": "application/json" } });
}

test("summary retains completed usage and grounding rejection when repair fails", async (t) => {
  configure(t);
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    if (++calls === 1) return completion("共有 64102 个样本。", 601);
    return new Response(JSON.stringify({ error: { message: "unavailable" } }), {
      status: 503, headers: { "Content-Type": "application/json" },
    });
  });
  const result = await summarizeDataReport(report);
  assert.equal(calls, 2);
  assert.equal(result.tokenFen, 4);
  assert.equal(result.grounded, false);
  assert.equal(result.violations?.length, 1);
  assert.match(result.violations![0], /64102/);
  assert.ok(result.reply.includes(report.headline));
  assert.ok(!result.reply.includes("64102"));
});

test("summary sums both completed attempts when the repair succeeds", async (t) => {
  configure(t);
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => ++calls === 1
    ? completion("共有 64102 个样本。", 201)
    : completion("请按问题清单修正后再提交。", 200));
  const result = await summarizeDataReport(report);
  assert.equal(calls, 2);
  assert.equal(result.tokenFen, 3);
  assert.equal(result.grounded, true);
  assert.equal(result.reply, "请按问题清单修正后再提交。");
});

test("summary fallback retains both completed attempts and both grounding rejections", async (t) => {
  configure(t);
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    return completion("共有 64102 个样本。", 201);
  });
  const result = await summarizeDataReport(report);
  assert.equal(calls, 2);
  assert.equal(result.tokenFen, 3);
  assert.equal(result.grounded, false);
  assert.equal(result.violations?.length, 2);
});

test("failed repair does not estimate missing usage from the completed attempt", async (t) => {
  configure(t);
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    if (++calls === 1) return completion("共有 64102 个样本。");
    throw new Error("synthetic transport failure");
  });
  const result = await summarizeDataReport(report);
  assert.equal(calls, 2);
  // No known usage is available. This does not establish that the sends were free.
  assert.equal(result.tokenFen, 0);
  assert.equal(result.grounded, false);
  assert.equal(result.violations?.length, 1);
});

test("cancellation during repair preserves the stable cancellation error", async (t) => {
  configure(t);
  const controller = new AbortController();
  let calls = 0;
  t.mock.method(globalThis, "fetch", async (_url: unknown, init: RequestInit) => {
    if (++calls === 1) return completion("共有 64102 个样本。", 601);
    controller.abort(new Error("private cancellation reason"));
    throw init.signal!.reason;
  });
  await assert.rejects(() => summarizeDataReport(report, controller.signal), {
    name: "AgentModelHttpError", message: "agent_model_request_aborted",
  });
  assert.equal(calls, 2);
});
