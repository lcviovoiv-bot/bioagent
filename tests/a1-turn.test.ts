import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { runStrictA1Turn, strictA1WorkerConfig } from "../src/lib/agent/biomni/a1-turn";

describe("strict A1 turn", () => {
  it("runs the loop, merges thinking per round, and closes the executor", async () => {
    const script = [
      "<think>inspect</think><execute>print(1)</execute>",
      "<think>done</think><solution>answer</solution>",
    ];
    let i = 0;
    let closed = false;
    const results = await runStrictA1Turn({
      query: "q",
      conversationId: "conv_1",
      history: [{ role: "assistant", content: "prior" }],
      context: { projectId: "p1" },
      complete: async (_messages, onDelta) => {
        const text = script[Math.min(i, script.length - 1)];
        i += 1;
        onDelta(text);
        return { text, totalTokens: 2 };
      },
      executor: {
        execute: async () => ({ ok: true, runtime: "python", stdout: "1\n", stderr: "", exitCode: 0, timedOut: false }),
        close: async () => { closed = true; },
      },
    });
    assert.equal(results.reply, "answer");
    assert.equal(results.totalTokens, 4);
    assert.equal(results.rounds, 2);
    assert.equal(results.thinking.length, 2);
    assert.match(results.thinking[0].text, /inspect/);
    assert.match(results.thinking[1].text, /done/);
    assert.ok(results.events.some((event) => event.type === "execute"));
    assert.ok(results.events.some((event) => event.type === "observation"));
    assert.equal(closed, true);
  });

  it("closes the executor even when the model fails", async () => {
    let closed = false;
    await assert.rejects(() => runStrictA1Turn({
      query: "q",
      conversationId: "conv_1",
      history: [],
      context: {},
      complete: async () => { throw new Error("provider down"); },
      executor: { execute: async () => ({ ok: true, runtime: "python", stdout: "", stderr: "", exitCode: 0, timedOut: false }), close: async () => { closed = true; } },
    }), /provider down/);
    assert.equal(closed, true);
  });

  it("requires worker configuration when no test executor is supplied", async () => {
    const keys = ["BIOGENIUS_A1_KERNEL", "BIOGENIUS_AGENT_PROTOCOL", "BIOGENIUS_A1_KERNEL_URL", "BIOGENIUS_A1_KERNEL_TOKEN", "BIOGENIUS_A1_CHAT_URL", "BIOGENIUS_A1_CHAT_TOKEN"] as const;
    const previous = new Map(keys.map((key) => [key, process.env[key]]));
    const restore = () => {
      for (const key of keys) {
        const value = previous.get(key);
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    };
    try {
      for (const key of keys) delete process.env[key];
      await assert.rejects(() => runStrictA1Turn({
        query: "q", conversationId: "conv_1", history: [], context: {},
      }), /a1_kernel_configuration_unavailable/);
      process.env.BIOGENIUS_A1_KERNEL = "off";
      process.env.BIOGENIUS_AGENT_PROTOCOL = "biomni-a1";
      await assert.rejects(() => runStrictA1Turn({
        query: "q", conversationId: "conv_1", history: [], context: {},
      }), /a1_worker_configuration_unavailable/);
    } finally {
      restore();
    }
  });

  it("builds a worker config only when both URL and token exist", () => {
    assert.equal(strictA1WorkerConfig("c1", {}), undefined);
    assert.equal(strictA1WorkerConfig("c1", { BIOGENIUS_A1_CHAT_URL: "http://127.0.0.1:18792" }), undefined);
    const config = strictA1WorkerConfig("c1", {
      BIOGENIUS_A1_CHAT_URL: "http://127.0.0.1:18792",
      BIOGENIUS_A1_CHAT_TOKEN: "x".repeat(32),
      BIOGENIUS_A1_CHAT_TIMEOUT_MS: "1234",
    });
    assert.equal(config?.baseUrl, "http://127.0.0.1:18792");
    assert.equal(config?.sessionId, "c1");
    assert.equal(config?.timeoutMs, 1234);
  });
});
