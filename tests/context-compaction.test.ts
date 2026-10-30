import { it } from "node:test";
import assert from "node:assert/strict";
import { compactContext, resolveContextCompactionConfig, serializedContextUtf8Bytes } from "../src/lib/agent/context-compaction";
import { runScientificDialogue } from "../src/lib/agent/scientific-dialogue";
import type { LlmMessage, LlmConfig } from "../src/lib/agent/llm-client";

const config = { enabled: true, maxInputUtf8Bytes: 5000 };
const base: LlmMessage[] = [{ role: "system", content: "approval required" }, { role: "user", content: "旧历史".repeat(3000) }, { role: "user", content: "facts" }, { role: "user", content: "current question" }];
it("defaults off, validates independently, and counts UTF8 serialization rather than characters", () => {
  assert.deepEqual(resolveContextCompactionConfig({}), { enabled: false, maxInputUtf8Bytes: undefined });
  assert.equal(compactContext({ messages: base, tools: [], protectedMessageIndices: [] }).messages, base);
  for (const env of [{ BIOMNI_CONTEXT_COMPACTION_ENABLED: "1" }, { BIOMNI_CONTEXT_COMPACTION_ENABLED: "true" }, { BIOMNI_CONTEXT_MAX_INPUT_UTF8_BYTES: "NaN" }]) assert.throws(() => resolveContextCompactionConfig(env));
  assert.equal(serializedContextUtf8Bytes(base, []), Buffer.byteLength(JSON.stringify({ messages: base, tools: [] }), "utf8"));
});
it("omits old data with provenance, preserves current facts/query and never mutates originals", () => {
  const result = compactContext({ messages: base, tools: [], protectedMessageIndices: [0, 2, 3], config });
  assert.match(result.messages[1].content!, /source_sha256=[a-f0-9]{64}/);
  assert.deepEqual(result.messages.slice(2), base.slice(2));
  assert.equal(base[1].content, "旧历史".repeat(3000));
  assert.equal(result.audit?.omittedMessageCount, 1);
  assert.ok(!JSON.stringify(result.audit).includes("current question"));
  assert.deepEqual(compactContext({ messages: base, tools: [], protectedMessageIndices: [0, 2, 3], config }), result);
  assert.throws(() => compactContext({ messages: base, tools: [], protectedMessageIndices: [0, 1, 2, 3], config }), /required_context_exceeds_budget/);
  assert.throws(() => compactContext({ messages: base, tools: [{ type: "function", function: { name: "large", description: "x".repeat(6000) } }], protectedMessageIndices: [0, 2, 3], config }), /required_context_exceeds_budget/);
});
it("uses injected provider-body bytes, optional real counter, and does not run hooks when disabled", () => {
  let measurements = 0;
  const result = compactContext({ messages: base, tools: [], protectedMessageIndices: [0, 2, 3], config,
    measurement: "provider_request_body_utf8_bytes", measurePayload: messages => { measurements++; return serializedContextUtf8Bytes(messages, []) + 1000; }, tokenCounter: () => 42 });
  assert.equal(result.audit?.measurement, "provider_request_body_utf8_bytes");
  assert.equal(result.audit?.afterUtf8Bytes, serializedContextUtf8Bytes(result.messages, []) + 1000);
  assert.equal(result.audit?.measuredInputTokens, 42);
  assert.ok(measurements >= 2);
  const disabled = compactContext({ messages: base, tools: [], protectedMessageIndices: [], config: { enabled: false }, measurePayload: () => { throw new Error("disabled measurement"); }, tokenCounter: () => { throw new Error("disabled counter"); } });
  assert.equal(disabled.messages, base); assert.equal(disabled.audit, undefined);
  assert.throws(() => compactContext({ messages: base, tools: [], protectedMessageIndices: [], config, measurePayload: () => NaN }), /invalid_byte_count/);
});
const exchange = (id: string, content: string): LlmMessage[] => [{ role: "assistant", content: "", tool_calls: [{ id, type: "function", function: { name: "read", arguments: "{}" } }] }, { role: "tool", tool_call_id: id, content }];
it("retains tool call/result pairs and ordering, preserves latest results, rejects broken sequences", () => {
  const messages = [...base.slice(2), ...exchange("a", "tool data".repeat(2000)), ...exchange("b", "latest")];
  const result = compactContext({ messages, tools: [], protectedMessageIndices: [0, 1], config });
  assert.deepEqual(result.messages[2], messages[2]);
  assert.equal(result.messages[3].role, "tool");
  assert.equal(result.messages[3].tool_call_id, "a");
  assert.deepEqual(result.messages.slice(4), messages.slice(4));
  assert.throws(() => compactContext({ messages: messages.slice(0, 3), tools: [], protectedMessageIndices: [], config }), /invalid_tool_sequence/);
  assert.throws(() => compactContext({ messages: exchange("huge", "x".repeat(6000)), tools: [], protectedMessageIndices: [], config }), /required_context_exceeds_budget/);
});

const llmConfig: LlmConfig = { provider: "openai-compatible", model: "mock", source: "Custom", baseUrl: "https://model.invalid/v1/chat/completions", apiKey: "mock-only", temperature: 0, timeoutMs: 1000, anthropicVersion: "2023-06-01" };
for (const provider of ["openai-compatible", "anthropic"] as const) {
  it(`audits exact ${provider} fetch body UTF8 bytes before every send`, async () => {
    const originalFetch = globalThis.fetch;
    const auditedBytes: number[] = [];
    let requests = 0;
    try {
      globalThis.fetch = (async (_url, init) => {
        assert.equal(auditedBytes.length, requests + 1, "audit precedes request");
        assert.equal(auditedBytes[requests], Buffer.byteLength(String(init?.body), "utf8"));
        requests++;
        const first = requests === 1;
        const payload = provider === "anthropic"
          ? { content: first ? [{ type: "tool_use", id: "read-1", name: "list_uploaded_files", input: {} }] : [{ type: "text", text: "done" }], usage: { input_tokens: 1, output_tokens: 1 } }
          : { choices: [{ message: first ? { role: "assistant", tool_calls: [{ id: "read-1", type: "function", function: { name: "list_uploaded_files", arguments: "{}" } }] } : { role: "assistant", content: "done" } }], usage: { total_tokens: 2 } };
        return new Response(JSON.stringify(payload), { status: 200 });
      }) as typeof fetch;
      const result = await runScientificDialogue({ query: "保留当前问题：\"中文\"\n路径\\文件", history: [{ role: "user", content: "旧记录".repeat(100000) }], context: { approval: "必须审批", file: "研究\\data\n.csv" },
        config: { ...llmConfig, provider, maxOutputTokens: 2048 }, contextCompaction: { enabled: true, maxInputUtf8Bytes: 180000 },
        onCompaction: audit => { assert.equal(audit.measurement, "provider_request_body_utf8_bytes"); if (auditedBytes.length === 0) assert.equal(audit.omittedMessageCount, 1); auditedBytes.push(audit.afterUtf8Bytes); },
        runTool: async () => JSON.stringify({ observed: "列名：样本\n条件", permission: "data only" }) });
      assert.equal(result.reply, "done"); assert.equal(requests, 2);
    } finally { globalThis.fetch = originalFetch; }
  });
}
it("checks every model round, compacts old tools without reexecuting them, awaits audit and fails closed", async () => {
  const originalFetch = globalThis.fetch;
  let requests = 0, executions = 0, audits = 0;
  try {
    globalThis.fetch = (async (_url, init) => {
      requests++;
      assert.equal(audits, requests);
      const body = JSON.parse(String(init?.body));
      if (requests === 3) {
        const results = body.messages.filter((m: LlmMessage) => m.role === "tool");
        assert.match(results[0].content, /context omitted/);
        assert.equal(results[1].content, "y".repeat(100000));
      }
      return new Response(JSON.stringify({ choices: [{ message: requests < 3 ? { role: "assistant", tool_calls: [{ id: `call-${requests}`, type: "function", function: { name: "list_uploaded_files", arguments: "{}" } }] } : { role: "assistant", content: "done" } }], usage: { total_tokens: 1 } }), { status: 200 });
    }) as typeof fetch;
    const result = await runScientificDialogue({ query: "current", history: [], context: { approval: "required" }, config: llmConfig,
      contextCompaction: { enabled: true, maxInputUtf8Bytes: 180000 },
      onCompaction: async () => { await Promise.resolve(); audits++; },
      runTool: async () => { executions++; return (executions === 1 ? "x" : "y").repeat(100000); } });
    assert.equal(result.reply, "done"); assert.equal(executions, 2); assert.equal(requests, 3);
    const before = requests;
    await assert.rejects(runScientificDialogue({ query: "current", history: [], context: {}, config: llmConfig, contextCompaction: { enabled: true, maxInputUtf8Bytes: 180000 }, onCompaction: async () => { throw new Error("audit unavailable"); }, runTool: async () => "" }), /audit unavailable/);
    assert.equal(requests, before);
  } finally { globalThis.fetch = originalFetch; }
});

