import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { chatCompletionStream, type LlmConfig } from "../src/lib/agent/llm-client";

const base = (provider: "openai-compatible" | "anthropic"): LlmConfig => ({
  provider,
  model: provider === "anthropic" ? "claude-sonnet-4-5" : "synthetic",
  source: provider === "anthropic" ? "Anthropic" : "Custom",
  temperature: 0.7,
  baseUrl: provider === "anthropic" ? "https://api.anthropic.com/v1/messages" : "https://model.invalid/v1/chat/completions",
  apiKey: "synthetic-key",
  timeoutMs: 30_000,
  anthropicVersion: "2023-06-01",
});

function sseResponse(frames: string[]): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(frames.join("")));
      controller.close();
    },
  });
  return new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } });
}

describe("streaming completion", () => {
  it("normalises OpenAI-compatible text and reasoning deltas and usage", async () => {
    let body: Record<string, unknown> = {};
    const fetchImpl = (async (_url: string, init: { body: string }) => {
      body = JSON.parse(init.body);
      return sseResponse([
        'data: {"choices":[{"delta":{"reasoning_content":"plan "}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"<think>plan </think><solution>ok</solution>"}}]}\n\n',
        'data: {"choices":[],"usage":{"total_tokens":12}}\n\n',
        "data: [DONE]\n\n",
      ]);
    }) as unknown as typeof fetch;
    const events: string[] = [];
    const out = await chatCompletionStream({
      config: base("openai-compatible"),
      messages: [{ role: "user", content: "hi" }],
      fetchImpl,
      onEvent: (event) => events.push(`${event.type}:${event.text}`),
    });
    assert.equal(out.text, "<think>plan </think><solution>ok</solution>");
    assert.equal(out.reasoning, "plan ");
    assert.equal(out.totalTokens, 12);
    assert.deepEqual(events, ["reasoning:plan ", "text:<think>plan </think><solution>ok</solution>"]);
    assert.equal(body.stream, true);
    assert.deepEqual(body.stream_options, { include_usage: true });
  });

  it("normalises Anthropic thinking/text deltas and both usage events", async () => {
    const fetchImpl = (async () => sseResponse([
      'event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":3}}}\n\n',
      'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"plan"}}\n\n',
      'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"<think>plan</think><solution>ok</solution>"}}\n\n',
      'event: message_delta\ndata: {"type":"message_delta","usage":{"output_tokens":7}}\n\n',
      // A real Anthropic stream always closes with message_stop; the transport
      // treats a stream that ends without it as truncated.
      'event: message_stop\ndata: {"type":"message_stop"}\n\n',
    ])) as unknown as typeof fetch;
    const out = await chatCompletionStream({
      config: base("anthropic"),
      messages: [{ role: "user", content: "hi" }],
      fetchImpl,
    });
    assert.equal(out.text, "<think>plan</think><solution>ok</solution>");
    assert.equal(out.reasoning, "plan");
    assert.equal(out.totalTokens, 10);
  });

  it("surfaces provider rejection without retrying", async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls += 1;
      return new Response("private body", { status: 503 });
    }) as unknown as typeof fetch;
    await assert.rejects(
      () => chatCompletionStream({ config: base("openai-compatible"), messages: [], fetchImpl }),
      /llm_provider_rejected_503/,
    );
    assert.equal(calls, 1);
  });
});
