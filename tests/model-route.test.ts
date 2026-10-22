import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  BIOMNI_PROVIDER_CAPABILITIES,
  BIOMNI_SOURCES,
  checkCapabilities,
  credentialStatus,
  detectSource,
  makeUsageRecord,
  reactPolicy,
  resolveModelRoute,
} from "@/lib/agent/biomni/model-route";

describe("detectSource (transcribed from upstream get_llm)", () => {
  it("detects the eight upstream source families", () => {
    assert.equal(detectSource("claude-3-5-sonnet-20241022"), "Anthropic");
    assert.equal(detectSource("gpt-4o"), "OpenAI");
    assert.equal(detectSource("gpt-oss-7b"), "Ollama");
    assert.equal(detectSource("azure-gpt-4"), "AzureOpenAI");
    assert.equal(detectSource("gemini-1.5-pro"), "Gemini");
    assert.equal(detectSource("llama-3.1-70b"), "Ollama");
    assert.equal(detectSource("anthropic.claude-3"), "Bedrock");
    assert.equal(detectSource("deepseek-chat"), "Ollama");
    assert.equal(detectSource("groq-llama"), "Groq");
  });

  it("falls through to Custom when nothing matches (upstream base_url fallback)", () => {
    assert.equal(detectSource("some-unknown-model"), "Custom");
    assert.equal(detectSource("my-model", "http://localhost:8000/v1"), "Custom");
  });
});

describe("checkCapabilities", () => {
  it("flags stop for providers that reject it", () => {
    const ollama = checkCapabilities("Ollama", { stop: true });
    assert.equal(ollama.ok, false);
    assert.deepEqual(ollama.missing, ["stop"]);

    const azure = checkCapabilities("AzureOpenAI", { stop: true });
    assert.equal(azure.ok, false);
    assert.deepEqual(azure.missing, ["stop"]);
  });

  it("accepts tool-calling for tool-capable providers", () => {
    assert.equal(checkCapabilities("Anthropic", { toolCalling: true }).ok, true);
    assert.equal(checkCapabilities("OpenAI", { toolCalling: true }).ok, true);
  });

  it("is ok for an empty request", () => {
    assert.equal(checkCapabilities("Ollama", {}).ok, true);
  });
});

describe("credentialStatus", () => {
  it("blocks a credentialed provider when the secret is absent", () => {
    const s = credentialStatus("Anthropic", false);
    assert.equal(s.required, true);
    assert.equal(s.blocked, true);
  });

  it("does not require a credential for Ollama", () => {
    const s = credentialStatus("Ollama", false);
    assert.equal(s.required, false);
    assert.equal(s.blocked, false);
  });
});

describe("resolveModelRoute (explicit fallback)", () => {
  const env = { credentialsPresent: { Anthropic: true }, required: { toolCalling: true } };

  it("picks the first candidate that passes", () => {
    const r = resolveModelRoute(
      [{ model: "claude-3-5-sonnet-20241022" }, { model: "gpt-4o" }],
      env,
    );
    assert.equal(r.ok, true);
    if (r.ok) assert.equal(r.route.source, "Anthropic");
  });

  it("falls back when a candidate lacks credentials", () => {
    // Anthropic credential present, but first candidate is OpenAI (absent).
    const r = resolveModelRoute(
      [{ model: "gpt-4o" }, { model: "claude-3-5-sonnet-20241022" }],
      env,
    );
    assert.equal(r.ok, true);
    if (r.ok) {
      assert.equal(r.route.source, "Anthropic");
      assert.equal(r.route.fallbackLog.length, 1);
      assert.match(r.route.fallbackLog[0].reason, /缺少凭据/);
    }
  });

  it("fails closed when every candidate is blocked", () => {
    const r = resolveModelRoute([{ model: "gpt-4o" }], {
      credentialsPresent: {},
      required: {},
    });
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.fallbackLog.length, 1);
  });

  it("records capability skips", () => {
    // Ollama has no credential requirement but also no stop support.
    const r = resolveModelRoute([{ model: "llama-3.1-70b" }], {
      credentialsPresent: {},
      required: { stop: true },
    });
    assert.equal(r.ok, false);
    if (!r.ok) assert.match(r.fallbackLog[0].reason, /能力缺失/);
  });
});

describe("makeUsageRecord", () => {
  it("computes total from parts when not supplied", () => {
    const u = makeUsageRecord({
      model: "gpt-4o",
      source: "OpenAI",
      promptTokens: 100,
      completionTokens: 30,
    });
    assert.equal(u.totalTokens, 130);
  });

  it("keeps caller-supplied values unchanged and never invents", () => {
    const u = makeUsageRecord({ model: "claude-x", source: "Anthropic" });
    assert.equal(u.promptTokens, null);
    assert.equal(u.completionTokens, null);
    assert.equal(u.totalTokens, null);
  });

  it("normalises NaN / negative / fractional tokens to null (no ledger poisoning)", () => {
    const u = makeUsageRecord({
      model: "gpt-4o",
      source: "OpenAI",
      promptTokens: NaN,
      completionTokens: -5,
    });
    assert.equal(u.promptTokens, null);
    assert.equal(u.completionTokens, null);
    assert.equal(u.totalTokens, null);
  });

  it("normalises fractional tokens to null", () => {
    const u = makeUsageRecord({
      model: "gpt-4o",
      source: "OpenAI",
      promptTokens: 10.5,
      completionTokens: 20,
    });
    assert.equal(u.promptTokens, null);
    assert.equal(u.completionTokens, 20);
    assert.equal(u.totalTokens, null); // 因为 prompt 被归一化为 null，无法从 parts 求和
  });
});

describe("reactPolicy (namespace-orthogonal)", () => {
  it("allows ReAct for tool-capable providers", () => {
    const p = reactPolicy("OpenAI", { maxToolRounds: 4 });
    assert.equal(p.allowed, true);
    assert.equal(p.namespaceUntouched, true);
  });

  it("allows ReAct for a local Ollama provider and never touches the namespace", () => {
    const p = reactPolicy("Ollama", { maxToolRounds: 4 });
    assert.equal(p.allowed, true);
    assert.equal(p.namespaceUntouched, true);
  });

  it("disables ReAct when the round budget is zero", () => {
    const p = reactPolicy("Anthropic", { maxToolRounds: 0 });
    assert.equal(p.allowed, false);
  });
});

describe("capability matrix integrity", () => {
  it("covers all eight sources", () => {
    assert.equal(BIOMNI_SOURCES.length, 8);
    for (const s of BIOMNI_SOURCES) {
      assert.ok(BIOMNI_PROVIDER_CAPABILITIES[s], `missing ${s}`);
    }
  });
});
