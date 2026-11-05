/**
 * Robustness tests for the strict A1 turn (`runStrictA1Turn`), using its
 * test seams for the model and the sandbox — no provider, no worker, no DB.
 *
 * These cover the failure modes the SSE path sees at the turn boundary: an
 * abort while the sandbox runs, a provider that fails or truncates mid-answer,
 * and a very long thinking stream that must stay ordered and compact.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { runStrictA1Turn } from "../src/lib/agent/biomni/a1-turn";
import { LlmRequestError } from "../src/lib/agent/llm-client";
import type { A1Event } from "../src/lib/agent/biomni/a1-loop";

const okExecutor = (overrides: Partial<{ execute: () => Promise<never> }> = {}) => ({
  execute: overrides.execute ?? (async () => ({
    ok: true, runtime: "python", stdout: "1\n", stderr: "", exitCode: 0, timedOut: false,
  })),
  closed: false,
});

describe("strict A1 turn under abort", () => {
  it("stops after the sandbox returns and closes the executor", async () => {
    const controller = new AbortController();
    let closed = false;
    const events: A1Event[] = [];
    const executor = {
      execute: async () => {
        controller.abort(); // the browser cancelled while the code was running
        return { ok: true, runtime: "python", stdout: "1\n", stderr: "", exitCode: 0, timedOut: false };
      },
      close: async () => { closed = true; },
    };

    await assert.rejects(
      () => runStrictA1Turn({
        query: "q",
        conversationId: "conv_abort",
        history: [],
        context: {},
        signal: controller.signal,
        onEvent: (event) => events.push(event),
        complete: async () => ({ text: "<think>run</think><execute>print(1)</execute>", totalTokens: 3 }),
        executor,
      }),
      (error: unknown) => (error as Error).name === "AbortError",
    );

    assert.equal(closed, true, "the worker session is always released");
    assert.ok(events.some((event) => event.type === "execute"));
    assert.ok(!events.some((event) => event.type === "solution"), "an aborted turn never reports a solution");
  });

  it("does not start another model round once aborted", async () => {
    const controller = new AbortController();
    let modelCalls = 0;
    await assert.rejects(
      () => runStrictA1Turn({
        query: "q",
        conversationId: "conv_abort2",
        history: [],
        context: {},
        signal: controller.signal,
        complete: async () => {
          modelCalls += 1;
          controller.abort();
          return { text: "<think>partial", totalTokens: 1 };
        },
        executor: { execute: async () => ({ ok: true, runtime: "python", stdout: "", stderr: "", exitCode: 0, timedOut: false }) },
      }),
      (error: unknown) => (error as Error).name === "AbortError",
    );
    assert.equal(modelCalls, 1, "no extra provider call after the abort");
  });
});

describe("strict A1 turn under provider failure", () => {
  it("surfaces a truncated provider stream and returns no answer", async () => {
    const events: A1Event[] = [];
    let closed = false;
    await assert.rejects(
      () => runStrictA1Turn({
        query: "q",
        conversationId: "conv_truncated",
        history: [],
        context: {},
        onEvent: (event) => events.push(event),
        complete: async (_messages, onDelta) => {
          onDelta("<think>half");
          throw new LlmRequestError("stream_truncated");
        },
        executor: {
          execute: async () => ({ ok: true, runtime: "python", stdout: "", stderr: "", exitCode: 0, timedOut: false }),
          close: async () => { closed = true; },
        },
      }),
      (error: unknown) => error instanceof LlmRequestError && error.code === "stream_truncated",
    );
    assert.equal(closed, true);
    assert.ok(!events.some((event) => event.type === "solution"));
  });

  it("reports a parse error instead of inventing a solution for a cut answer", async () => {
    const events: A1Event[] = [];
    const result = await runStrictA1Turn({
      query: "q",
      conversationId: "conv_parse",
      history: [],
      context: {},
      onEvent: (event) => events.push(event),
      complete: async () => ({ text: "<think>half an answer", totalTokens: 4 }),
      executor: { execute: async () => ({ ok: true, runtime: "python", stdout: "", stderr: "", exitCode: 0, timedOut: false }) },
    });
    // Two malformed responses stop the loop with a stable failure code.
    assert.match(String(result.reply), /terminated/i);
    assert.ok(events.some((event) => event.type === "parse_error"));
    assert.ok(!events.some((event) => event.type === "solution"));
  });
});

describe("strict A1 turn with a very long thinking stream", () => {
  it("forwards every delta, keeps order, and compacts one thinking step per round", async () => {
    const deltas = 5000;
    const live: A1Event[] = [];
    const result = await runStrictA1Turn({
      query: "q",
      conversationId: "conv_long",
      history: [],
      context: {},
      onEvent: (event) => live.push(event),
      complete: async (_messages, onDelta) => {
        for (let index = 0; index < deltas; index += 1) onDelta(String(index % 10));
        const text = `<think>${"x".repeat(10)}</think><solution>done</solution>`;
        return { text, totalTokens: deltas };
      },
      executor: { execute: async () => ({ ok: true, runtime: "python", stdout: "", stderr: "", exitCode: 0, timedOut: false }) },
    });

    const thinking = live.filter((event) => event.type === "thinking");
    assert.equal(thinking.length, deltas, "every streamed delta reaches the SSE writer");
    assert.equal((thinking[0] as { text: string }).text, "0");
    assert.equal((thinking[deltas - 1] as { text: string }).text, String((deltas - 1) % 10));

    const persistedThinking = result.events.filter((event) => event.type === "thinking");
    assert.equal(persistedThinking.length, 1, "the stored transcript keeps one step per round");
    assert.equal((persistedThinking[0] as { text: string }).text, "0123456789".repeat(deltas / 10));
    assert.equal(result.reply, "done");
    assert.equal(result.thinking.length, 1);
  });
});
