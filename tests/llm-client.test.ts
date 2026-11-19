import { it } from "node:test";
import assert from "node:assert/strict";
import { chatCompletion, resolveLlmConfig, type LlmConfig } from "../src/lib/agent/llm-client";

const parameterEnv = { LLM_MODEL: "test-model", LLM_SOURCE: "Custom", LLM_BASE_URL: "https://model.invalid/v1", LLM_API_KEY: "synthetic" };
const completionResponse = () => new Response(JSON.stringify({ choices: [{ message: { role: "assistant", content: "done" } }] }));

it("sends explicitly configured output and effort parameters without changing defaults", async () => {
  for (const configured of [false, true]) {
    const config = resolveLlmConfig({ ...parameterEnv, ...(configured ? { LLM_MAX_OUTPUT_TOKENS: "32768", LLM_REASONING_EFFORT: "high", BIOMNI_TEMPERATURE: "0.1" } : {}) });
    await chatCompletion({ config, messages: [], fetchImpl: async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      // 未显式配置时发送上游 llm.py 对 Anthropic/Custom 硬编码的 8192，而不是省略字段。
      assert.equal(body.max_tokens, configured ? 32768 : 8192);
      assert.equal(body.reasoning_effort, configured ? "high" : undefined);
      assert.equal(body.temperature, configured ? 0.1 : 0.7);
      assert.equal(body.effort, undefined);
      return completionResponse();
    } });
  }
});

it("validates generation settings before sending, including untyped direct configs", async () => {
  const base = resolveLlmConfig(parameterEnv);
  let calls = 0;
  const fetchImpl: typeof fetch = async () => { calls++; return completionResponse(); };
  for (const value of [null, NaN, Infinity, 0, -1, 1.5, 131073, true, "32768", [], {}]) {
    await assert.rejects(chatCompletion({ config: { ...base, maxOutputTokens: value } as LlmConfig, messages: [], fetchImpl }), /llm_config_invalid_max_output_tokens/);
  }
  for (const value of [null, true, 2, "HIGH", [], {}, "secret-invalid-value"]) {
    await assert.rejects(chatCompletion({ config: { ...base, maxOutputTokens: 32768, reasoningEffort: value } as LlmConfig, messages: [], fetchImpl }), error => error instanceof Error && error.message === "llm_config_invalid_reasoning_effort");
  }
  for (const value of ["0", "-1", "1.5", "Infinity", "invalid-secret", "131073"]) {
    assert.throws(() => resolveLlmConfig({ ...parameterEnv, LLM_MAX_OUTPUT_TOKENS: value }), /llm_config_invalid_max_output_tokens/);
  }
  for (const effort of ["none", "low", "medium", "high"]) {
    assert.throws(() => resolveLlmConfig({ ...parameterEnv, LLM_REASONING_EFFORT: effort }), /llm_config_reasoning_output_limit_required/);
    assert.equal(resolveLlmConfig({ ...parameterEnv, LLM_MAX_OUTPUT_TOKENS: "1", LLM_REASONING_EFFORT: effort }).reasoningEffort, effort);
  }
  assert.equal(resolveLlmConfig({ ...parameterEnv, LLM_MAX_OUTPUT_TOKENS: "131072" }).maxOutputTokens, 131072);
  assert.equal(calls, 0);
});

it("rejects effort for Anthropic and the content-only official DeepSeek transport", async () => {
  for (const env of [{ ANTHROPIC_API_KEY: "synthetic" }, { DEEPSEEK_API_KEY: "synthetic" }, { ...parameterEnv, LLM_BASE_URL: "https://api.deepseek.com/v1/" }]) {
    for (const effort of ["none", "high"]) {
      assert.throws(() => resolveLlmConfig({ ...env, LLM_MAX_OUTPUT_TOKENS: "32768", LLM_REASONING_EFFORT: effort }), /llm_config_unsupported_reasoning_effort/);
      await assert.rejects(chatCompletion({ config: { ...resolveLlmConfig(env), maxOutputTokens: 32768, reasoningEffort: effort as "none" | "high" }, messages: [], fetchImpl: async () => { assert.fail("must reject before network"); } }), /llm_config_unsupported_reasoning_effort/);
    }
  }
});

it("preserves the Anthropic default output limit and supports an explicit override", async () => {
  for (const maxOutputTokens of [undefined, 32768]) {
    await chatCompletion({ config: { ...resolveLlmConfig({ ANTHROPIC_API_KEY: "synthetic" }), maxOutputTokens }, messages: [], fetchImpl: async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      assert.equal(body.max_tokens, maxOutputTokens ?? 8192);
      assert.equal(body.reasoning_effort, undefined);
      return new Response(JSON.stringify({ content: [{ type: "text", text: "done" }] }));
    } });
  }
});

it("does not silently retry or downgrade rejected generation parameters", async () => {
  let calls = 0;
  await assert.rejects(chatCompletion({ config: resolveLlmConfig({ ...parameterEnv, LLM_MAX_OUTPUT_TOKENS: "32768", LLM_REASONING_EFFORT: "high" }), messages: [], fetchImpl: async () => {
    calls++;
    return new Response(JSON.stringify({ error: { message: "secret-provider-detail", param: "reasoning_effort" } }), { status: 400 });
  } }), error => error instanceof Error && error.message === "llm_provider_rejected");
  assert.equal(calls, 1);
});

it("keeps the legacy DeepSeek credential/model/endpoint tuple together", () => {
  for (const env of [{ DEEPSEEK_API_KEY: "synthetic-old" }, { LLM_API_KEY: "synthetic-alias" }]) {
    const config = resolveLlmConfig(env);
    assert.equal(config.model, "deepseek-chat");
    assert.equal(config.baseUrl, "https://api.deepseek.com/chat/completions");
  }
});

it("gives Biomni profile precedence without sending a legacy credential to a new provider", () => {
  const config = resolveLlmConfig({ BIOMNI_LLM: "claude-sonnet-4-5", BIOMNI_SOURCE: "Anthropic", ANTHROPIC_API_KEY: "synthetic-anthropic", DEEPSEEK_MODEL: "legacy-model", DEEPSEEK_API_KEY: "must-not-leak" });
  assert.equal(config.provider, "anthropic");
  assert.equal(config.apiKey, "synthetic-anthropic");
  assert.equal(config.model, "claude-sonnet-4-5");
  assert.throws(() => resolveLlmConfig({ BIOMNI_LLM: "claude-sonnet-4-5", BIOMNI_SOURCE: "Anthropic", DEEPSEEK_API_KEY: "must-not-leak" }), /llm_config_missing_api_key/);
  assert.throws(() => resolveLlmConfig({ BIOMNI_LLM: "custom-model", BIOMNI_SOURCE: "Custom", BIOMNI_CUSTOM_API_KEY: "synthetic" }), /invalid_endpoint/);
});

it("supports an explicit generic profile and refuses credential-bearing or insecure endpoints", () => {
  const config = resolveLlmConfig({ LLM_MODEL: "custom-scientific-model", LLM_SOURCE: "Custom", LLM_BASE_URL: "https://model.invalid/v1", LLM_API_KEY: "synthetic" });
  assert.equal(config.baseUrl, "https://model.invalid/v1/chat/completions");
  for (const url of ["https://user:secret@model.invalid", "http://remote.invalid", "https://model.invalid/?key=secret"]) {
    assert.throws(() => resolveLlmConfig({ LLM_MODEL: "custom", LLM_BASE_URL: url, LLM_API_KEY: "synthetic" }), error => error instanceof Error && error.message === "llm_config_invalid_endpoint");
  }
});

it("uses existing content-only DeepSeek transport behavior and exact reported usage", async () => {
  const config = resolveLlmConfig({ DEEPSEEK_API_KEY: "synthetic" });
  const result = await chatCompletion({ config, messages: [{ role: "user", content: "hello" }], fetchImpl: async (_url, init) => {
    assert.equal(init?.redirect, "error");
    const body = JSON.parse(String(init?.body));
    assert.deepEqual(body.thinking, { type: "disabled" });
    return new Response(JSON.stringify({ choices: [{ message: { role: "assistant", content: "ready", tool_calls: null } }], usage: { total_tokens: 14 } }));
  } });
  assert.equal(result.totalTokens, 14);
  assert.equal(result.message.content, "ready");
});

it("normalizes Anthropic tool use with the same dynamic clarification schema", async () => {
  const config = resolveLlmConfig({ ANTHROPIC_API_KEY: "synthetic" });
  const result = await chatCompletion({ config, messages: [{ role: "system", content: "research" }, { role: "user", content: "design" }], tools: [{ type: "function", function: { name: "ask_clarification", parameters: { type: "object" } } }], fetchImpl: async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    assert.equal(body.system, "research");
    assert.equal(body.tools[0].name, "ask_clarification");
    assert.equal((init?.headers as Record<string, string>)["x-api-key"], "synthetic");
    return new Response(JSON.stringify({ role: "assistant", content: [{ type: "tool_use", id: "tool-1", name: "ask_clarification", input: { title: "Design" } }], usage: { input_tokens: 7, output_tokens: 3 } }));
  } });
  assert.equal(result.message.tool_calls?.[0].function.name, "ask_clarification");
  assert.equal(result.totalTokens, 10);
});

it("times out a stalled response body once and does not expose provider error details", async () => {
  const config = { ...resolveLlmConfig({ DEEPSEEK_API_KEY: "synthetic" }), timeoutMs: 20 };
  let calls = 0;
  await assert.rejects(() => chatCompletion({ config, messages: [], fetchImpl: async () => {
    calls++;
    return { ok: true, json: () => new Promise(() => {}) } as Response;
  } }), { message: "llm_request_timeout" });
  assert.equal(calls, 1);
  await assert.rejects(() => chatCompletion({ config, messages: [], fetchImpl: async () => new Response("private provider body", { status: 401 }) }), error => error instanceof Error && !/private|synthetic/.test(error.message));
});
