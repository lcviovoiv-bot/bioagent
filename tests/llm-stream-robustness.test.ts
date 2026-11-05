/**
 * Robustness tests for the model streaming transport (`chatCompletionStream`).
 *
 * Fake `fetch` responses only: no provider, no credentials, no network. These
 * are the failures the strict A1 loop actually meets on a real link — a provider
 * that reports an error mid-stream, a stream that is cut before the provider's
 * completion marker (so the answer would be silently truncated), a very long
 * thinking stream, an abort while the model is talking, and a timeout.
 */
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  chatCompletionStream,
  LlmRequestError,
  type LlmConfig,
  type LlmStreamEvent,
} from "../src/lib/agent/llm-client";

const encoder = new TextEncoder();

function openAiConfig(overrides: Partial<LlmConfig> = {}): LlmConfig {
  return {
    provider: "openai-compatible",
    model: "fake-model",
    source: "Custom",
    temperature: 0,
    baseUrl: "http://127.0.0.1:9/v1/chat/completions",
    apiKey: "fake-key",
    timeoutMs: 5000,
    anthropicVersion: "2023-06-01",
    ...overrides,
  };
}

function anthropicConfig(overrides: Partial<LlmConfig> = {}): LlmConfig {
  return openAiConfig({
    provider: "anthropic",
    baseUrl: "http://127.0.0.1:9/v1/messages",
    ...overrides,
  });
}

const delta = (patch: Record<string, unknown>) =>
  `data: ${JSON.stringify({ choices: [{ delta: patch }] })}\n\n`;
const usage = (total: number) =>
  `data: ${JSON.stringify({ choices: [], usage: { total_tokens: total } })}\n\n`;
const finish = (reason: string) =>
  `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: reason }] })}\n\n`;
const DONE = "data: [DONE]\n\n";

type StreamStub = {
  state: { cancelled: number };
  response: Response;
  fetchImpl: typeof fetch;
  init: () => RequestInit | undefined;
};

function streamStub(chunks: string[], options: { hang?: boolean; status?: number } = {}): StreamStub {
  const state = { cancelled: 0 };
  let captured: RequestInit | undefined;
  let stream: ReadableStreamDefaultController<Uint8Array> | null = null;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      stream = controller;
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      if (!options.hang) controller.close();
    },
    cancel() {
      state.cancelled += 1;
    },
  });
  const response = new Response(body, {
    status: options.status ?? 200,
    headers: { "content-type": "text/event-stream" },
  });
  const fetchImpl = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    captured = init;
    // A real fetch errors the body reader when the request signal aborts.
    init?.signal?.addEventListener("abort", () => {
      try {
        stream?.error(new DOMException("aborted", "AbortError"));
      } catch {
        /* already closed */
      }
    }, { once: true });
    return response;
  }) as typeof fetch;
  return { state, response, fetchImpl, init: () => captured };
}

const events: LlmStreamEvent[] = [];
function collect(event: LlmStreamEvent) {
  events.push(event);
}

afterEach(() => {
  events.length = 0;
  delete process.env.BIOGENIUS_LLM_STREAM_END_CHECK;
});

describe("OpenAI-compatible streaming", () => {
  it("streams text and reasoning, reports usage and marks the request as streaming", async () => {
    const stub = streamStub([
      delta({ reasoning_content: "think " }),
      delta({ reasoning_content: "more" }),
      delta({ content: "The " }),
      delta({ content: "answer" }),
      delta({ content: "." }),
      finish("stop"),
      usage(31),
      DONE,
    ]);
    const result = await chatCompletionStream({
      messages: [{ role: "user", content: "q" }],
      config: openAiConfig(),
      fetchImpl: stub.fetchImpl,
      onEvent: collect,
    });

    assert.equal(result.text, "The answer.");
    assert.equal(result.reasoning, "think more");
    assert.equal(result.totalTokens, 31);
    assert.deepEqual(events.map((event) => event.type), ["reasoning", "reasoning", "text", "text", "text"]);

    const init = stub.init();
    assert.equal(init?.method, "POST");
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    assert.equal(body.stream, true);
    assert.deepEqual(body.stream_options, { include_usage: true });
    assert.equal(body.model, "fake-model");
  });

  it("accepts finish_reason as the end of the stream even without [DONE]", async () => {
    const stub = streamStub([delta({ content: "ok" }), finish("stop")]);
    const result = await chatCompletionStream({
      messages: [{ role: "user", content: "q" }],
      config: openAiConfig(),
      fetchImpl: stub.fetchImpl,
    });
    assert.equal(result.text, "ok");
  });

  it("surfaces a provider error frame instead of returning the partial answer", async () => {
    const stub = streamStub([
      delta({ content: "partial" }),
      `data: ${JSON.stringify({ error: { message: "overloaded", type: "server_error" } })}\n\n`,
    ], { hang: true });
    await assert.rejects(
      chatCompletionStream({
        messages: [{ role: "user", content: "q" }],
        config: openAiConfig(),
        fetchImpl: stub.fetchImpl,
        onEvent: collect,
      }),
      (error: unknown) => error instanceof LlmRequestError && error.code === "provider_rejected",
    );
    assert.deepEqual(events.map((event) => event.text), ["partial"], "the caller saw the tokens before the failure");
    assert.ok(stub.state.cancelled >= 1, "the body reader is released after a provider error");
  });

  it("rejects a stream that ends without the completion marker as truncated", async () => {
    const stub = streamStub([delta({ content: "<execute>print(40 + 2)" })]);
    await assert.rejects(
      chatCompletionStream({
        messages: [{ role: "user", content: "q" }],
        config: openAiConfig(),
        fetchImpl: stub.fetchImpl,
        onEvent: collect,
      }),
      (error: unknown) => error instanceof LlmRequestError && error.code === "stream_truncated",
    );
  });

  it("rejects a frame cut mid-JSON as truncated", async () => {
    const stub = streamStub(['data: {"choices":[{"delta":{"content":"half']);
    await assert.rejects(
      chatCompletionStream({
        messages: [{ role: "user", content: "q" }],
        config: openAiConfig(),
        fetchImpl: stub.fetchImpl,
      }),
      (error: unknown) => error instanceof LlmRequestError && error.code === "stream_truncated",
    );
  });

  it("honours the end-check opt-out for providers behind a marker-stripping proxy", async () => {
    process.env.BIOGENIUS_LLM_STREAM_END_CHECK = "0";
    const stub = streamStub([delta({ content: "ok" })]);
    const result = await chatCompletionStream({
      messages: [{ role: "user", content: "q" }],
      config: openAiConfig(),
      fetchImpl: stub.fetchImpl,
    });
    assert.equal(result.text, "ok");
  });

  it("parses CRLF frames written by a normalising proxy", async () => {
    const crlfDelta = `data: ${JSON.stringify({ choices: [{ delta: { content: "ok" } }] })}\r\n\r\n`;
    const stub = streamStub([crlfDelta, "data: [DONE]\r\n\r\n"]);
    const result = await chatCompletionStream({
      messages: [{ role: "user", content: "q" }],
      config: openAiConfig(),
      fetchImpl: stub.fetchImpl,
    });
    assert.equal(result.text, "ok");
  });
});

describe("Anthropic streaming", () => {
  it("streams thinking and text deltas and sums usage", async () => {
    const stub = streamStub([
      `data: ${JSON.stringify({ type: "message_start", message: { usage: { input_tokens: 5 } } })}\n\n`,
      `data: ${JSON.stringify({ type: "content_block_delta", delta: { type: "thinking_delta", thinking: "plan" } })}\n\n`,
      `data: ${JSON.stringify({ type: "content_block_delta", delta: { type: "text_delta", text: "answer" } })}\n\n`,
      `data: ${JSON.stringify({ type: "message_delta", usage: { output_tokens: 7 } })}\n\n`,
      `data: ${JSON.stringify({ type: "message_stop" })}\n\n`,
    ]);
    const result = await chatCompletionStream({
      messages: [{ role: "user", content: "q" }],
      config: anthropicConfig(),
      fetchImpl: stub.fetchImpl,
      onEvent: collect,
    });
    assert.equal(result.text, "answer");
    assert.equal(result.reasoning, "plan");
    assert.equal(result.totalTokens, 12);
    assert.deepEqual(events.map((event) => event.type), ["reasoning", "text"]);
  });

  it("surfaces an Anthropic error event", async () => {
    const stub = streamStub([
      `data: ${JSON.stringify({ type: "error", error: { type: "overloaded_error", message: "busy" } })}\n\n`,
    ]);
    await assert.rejects(
      chatCompletionStream({
        messages: [{ role: "user", content: "q" }],
        config: anthropicConfig(),
        fetchImpl: stub.fetchImpl,
      }),
      (error: unknown) => error instanceof LlmRequestError && error.code === "provider_rejected",
    );
  });

  it("rejects a stream that ends without message_stop", async () => {
    const stub = streamStub([
      `data: ${JSON.stringify({ type: "content_block_delta", delta: { type: "text_delta", text: "half" } })}\n\n`,
    ]);
    await assert.rejects(
      chatCompletionStream({
        messages: [{ role: "user", content: "q" }],
        config: anthropicConfig(),
        fetchImpl: stub.fetchImpl,
      }),
      (error: unknown) => error instanceof LlmRequestError && error.code === "stream_truncated",
    );
  });
});

describe("long thinking streams", () => {
  it("keeps 8000 reasoning deltas in order without quadratic copying", async () => {
    const count = 8000;
    const frames: string[] = [];
    for (let index = 0; index < count; index += 1) {
      frames.push(delta({ reasoning_content: index % 2 ? "b" : "a" }));
    }
    frames.push(delta({ content: "done" }));
    frames.push(DONE);
    const stub = streamStub([frames.join("")]);

    const received: string[] = [];
    const started = Date.now();
    const result = await chatCompletionStream({
      messages: [{ role: "user", content: "q" }],
      config: openAiConfig(),
      fetchImpl: stub.fetchImpl,
      onEvent: (event) => received.push(event.text),
    });
    const elapsed = Date.now() - started;

    assert.equal(received.length, count + 1);
    assert.equal(result.text, "done");
    assert.equal(result.reasoning?.length, count);
    assert.ok(elapsed < 5000, `long stream took ${elapsed}ms`);
  });
});

describe("abort and timeout", () => {
  it("aborts the model call mid-stream with request_aborted", async () => {
    const controller = new AbortController();
    const stub = streamStub([delta({ content: "one" }), delta({ content: "two" })], { hang: true });
    await assert.rejects(
      chatCompletionStream({
        messages: [{ role: "user", content: "q" }],
        config: openAiConfig(),
        fetchImpl: stub.fetchImpl,
        signal: controller.signal,
        onEvent: () => controller.abort(),
      }),
      (error: unknown) => error instanceof LlmRequestError && error.code === "request_aborted",
    );
  });

  it("times out a stalled stream with request_timeout", async () => {
    const stub = streamStub([], { hang: true });
    await assert.rejects(
      chatCompletionStream({
        messages: [{ role: "user", content: "q" }],
        config: openAiConfig({ timeoutMs: 40 }),
        fetchImpl: stub.fetchImpl,
      }),
      (error: unknown) => error instanceof LlmRequestError && error.code === "request_timeout",
    );
  });
});
