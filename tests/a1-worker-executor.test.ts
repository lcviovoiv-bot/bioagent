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
    // 配置未给 timeoutMs 时走上游 BiomniConfig.timeout_seconds 默认值（600s），
    // 不是本地另立的 900s。
    assert.equal(body.timeoutSeconds, 600);
    assert.equal((calls[0].init.headers as Record<string, string>).Authorization, `Bearer ${"x".repeat(32)}`);
  });

  const DISPATCH: Array<{ label: string; code: string; runtime: string; wire: string; sent: string }> = [
    { label: "plain python", code: "print(1)", runtime: "python", wire: "python", sent: "print(1)" },
    { label: "#!BASH script", code: "#!BASH\necho hi\nls -la", runtime: "bash", wire: "bash", sent: "echo hi\nls -la" },
    { label: "# Bash script marker", code: "# Bash script\necho hi", runtime: "bash", wire: "bash", sent: "echo hi" },
    { label: "#!CLI as one bash command", code: "#!CLI\necho a\n  echo b", runtime: "cli", wire: "bash", sent: "echo a echo b" },
    { label: "#!R", code: "#!R\nlibrary(stats)\nprint(1)", runtime: "r", wire: "r", sent: "library(stats)\nprint(1)" },
    { label: "# R code marker", code: "# R code\nx <- 1", runtime: "r", wire: "r", sent: "x <- 1" },
  ];
  for (const { label, code, runtime, wire, sent } of DISPATCH) {
    it(`sends ${label} to the worker as language=${wire} with the marker stripped`, async () => {
      const bodies: Array<Record<string, unknown>> = [];
      globalThis.fetch = (async (_url: string, init: RequestInit) => {
        bodies.push(JSON.parse(String(init.body)));
        return new Response(JSON.stringify({ status: "completed", text: "ok" }), { status: 200 });
      }) as typeof fetch;
      const out = await createA1WorkerExecutor(config).execute(code);
      assert.equal(out.ok, true);
      assert.equal(out.runtime, runtime);
      assert.equal(bodies.length, 1);
      assert.equal(bodies[0].language, wire);
      assert.equal(bodies[0].code, sent);
      assert.equal(bodies[0].sessionId, "conv_1");
    });
  }

  it("keeps one worker session across two #!R blocks and reports an R refusal as a failure", async () => {
    const seen: Array<{ sessionId: unknown; language: unknown; code: unknown }> = [];
    let rAvailable = true;
    const vars = new Map<string, number>();
    globalThis.fetch = (async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as { sessionId: string; language: string; code: string };
      seen.push(body);
      if (body.language === "r" && !rAvailable) {
        return new Response(JSON.stringify({ code: "a1_r_runtime_unavailable" }), { status: 503 });
      }
      const assign = /^(\w+) <- (\d+)$/.exec(body.code);
      if (assign) {
        vars.set(assign[1], Number(assign[2]));
        return new Response(JSON.stringify({ status: "completed", text: "" }), { status: 200 });
      }
      const cat = /^cat\((\w+) \+ (\d+)\)$/.exec(body.code);
      const value = cat ? vars.get(cat[1]) : undefined;
      return new Response(JSON.stringify({ status: "completed", text: String((value ?? NaN) + Number(cat?.[2])) }), { status: 200 });
    }) as typeof fetch;

    const executor = createA1WorkerExecutor(config);
    await executor.execute("#!R\nx <- 41");
    const second = await executor.execute("#!R\ncat(x + 1)");
    assert.equal(second.stdout, "42");
    assert.deepEqual(seen.map((entry) => entry.sessionId), ["conv_1", "conv_1"]);
    assert.deepEqual(seen.map((entry) => entry.language), ["r", "r"]);

    rAvailable = false;
    const refused = await executor.execute("#!R\ncat(x + 1)");
    assert.equal(refused.ok, false);
    assert.equal(refused.errorCode, "a1_r_runtime_unavailable");
    assert.equal(refused.stdout, "");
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
