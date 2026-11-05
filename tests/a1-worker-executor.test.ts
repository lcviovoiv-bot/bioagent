import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createA1WorkerExecutor } from "../src/lib/agent/biomni/a1-worker-executor";

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

const config = {
  baseUrl: "http://127.0.0.1:18792/",
  token: "x".repeat(32),
  sessionId: "conv_1",
};

describe("worker-backed A1 executor", () => {
  it("classifies the runtime, strips the marker and returns the real observation", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    globalThis.fetch = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ status: "completed", text: "42\n" }), { status: 200 });
    }) as typeof fetch;

    const executor = createA1WorkerExecutor(config);
    const out = await executor.execute("#!R\nprint(42)");
    assert.deepEqual(out, { ok: true, runtime: "r", stdout: "42\n", stderr: "", exitCode: 0, timedOut: false });
    assert.equal(calls[0].url, "http://127.0.0.1:18792/v1/chat/a1/exec");
    const body = JSON.parse(String(calls[0].init.body));
    assert.equal(body.sessionId, "conv_1");
    assert.equal(body.language, "r");
    assert.equal(body.code, "print(42)");
    assert.equal(body.timeoutSeconds, 900);
    assert.equal((calls[0].init.headers as Record<string, string>).Authorization, `Bearer ${"x".repeat(32)}`);
  });

  it("returns a stable failure code from a worker refusal", async () => {
    globalThis.fetch = (async () => new Response(JSON.stringify({ code: "chat_code_invalid" }), { status: 422 })) as typeof fetch;
    const executor = createA1WorkerExecutor(config);
    const out = await executor.execute("print(1)");
    assert.equal(out.ok, false);
    assert.equal(out.errorCode, "chat_code_invalid");
    assert.equal(out.stderr, "chat_code_invalid");
  });

  it("does not send an empty body to the worker", async () => {
    let called = 0;
    globalThis.fetch = (async () => { called += 1; return new Response("{}"); }) as typeof fetch;
    const executor = createA1WorkerExecutor(config);
    const out = await executor.execute("#!R\n   ");
    assert.equal(called, 0);
    assert.equal(out.ok, false);
    assert.equal(out.errorCode, "a1_execute_body_empty");
  });

  it("closes the worker session", async () => {
    const calls: string[] = [];
    globalThis.fetch = (async (url: string, init: RequestInit) => {
      calls.push(`${init.method} ${url}`);
      return new Response("{}", { status: 200 });
    }) as typeof fetch;
    const executor = createA1WorkerExecutor(config);
    await executor.close?.();
    assert.deepEqual(calls, ["DELETE http://127.0.0.1:18792/v1/chat/a1/session/conv_1"]);
  });
});
