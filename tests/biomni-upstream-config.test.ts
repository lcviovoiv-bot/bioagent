/**
 * 上游 biomni 配置面的对齐测试。
 *
 * 依据是上游 `biomni/config.py`（`BiomniConfig` + `__post_init__`）、
 * `biomni/llm.py`（默认值）与 `docs/configuration.md`（键名/默认值）。
 * 这些断言故意写死上游的**字面值**（600 / 0.7 / true / false / 8192 / ./data），
 * 因为「照 biomni 的配置」的可验证含义就是：同一个 env 在本平台解析出与上游相同的值。
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  UPSTREAM_DEFAULT_PATH,
  UPSTREAM_DEFAULT_TEMPERATURE,
  UPSTREAM_DEFAULT_TIMEOUT_SECONDS,
  UPSTREAM_MAX_OUTPUT_TOKENS,
  UpstreamConfigError,
  upstreamBiomniConfig,
  upstreamExecTimeoutMs,
  upstreamMaxOutputTokens,
} from "../src/lib/agent/biomni/upstream-config";

const env = (extra: Record<string, string> = {}): NodeJS.ProcessEnv => ({ ...extra });

describe("upstream biomni config defaults", () => {
  it("matches upstream defaults when nothing is set", () => {
    const config = upstreamBiomniConfig(env());
    assert.equal(config.path, "./data");
    assert.equal(config.timeoutSeconds, 600);
    assert.equal(config.temperature, 0.7);
    assert.equal(config.useToolRetriever, true);
    assert.equal(config.commercialMode, false);
    assert.equal(config.llm, "");
    assert.equal(config.source, "");
    assert.equal(config.protocolsIoAccessToken, "");
    // 常量本身也要与上游一致：改动默认值必须连同上游依据一起改。
    assert.equal(UPSTREAM_DEFAULT_PATH, "./data");
    assert.equal(UPSTREAM_DEFAULT_TIMEOUT_SECONDS, 600);
    assert.equal(UPSTREAM_DEFAULT_TEMPERATURE, 0.7);
    assert.equal(UPSTREAM_MAX_OUTPUT_TOKENS, 8192);
  });

  it("prefers BIOMNI_PATH over BIOMNI_DATA_PATH, and falls back to the alias", () => {
    assert.equal(upstreamBiomniConfig(env({ BIOMNI_DATA_PATH: "/lake-a" })).path, "/lake-a");
    assert.equal(upstreamBiomniConfig(env({ BIOMNI_PATH: "/lake-b", BIOMNI_DATA_PATH: "/lake-a" })).path, "/lake-b");
  });

  it("reads the model from BIOMNI_LLM before BIOMNI_LLM_MODEL", () => {
    assert.equal(upstreamBiomniConfig(env({ BIOMNI_LLM_MODEL: "claude-sonnet-4-5" })).llm, "claude-sonnet-4-5");
    assert.equal(
      upstreamBiomniConfig(env({ BIOMNI_LLM: "claude-opus-4-1", BIOMNI_LLM_MODEL: "claude-sonnet-4-5" })).llm,
      "claude-opus-4-1",
    );
  });

  it("maps BIOMNI_TIMEOUT_SECONDS to the code-execution timeout in ms", () => {
    assert.equal(upstreamExecTimeoutMs(env()), 600_000);
    assert.equal(upstreamExecTimeoutMs(env({ BIOMNI_TIMEOUT_SECONDS: "1200" })), 1_200_000);
  });
});

describe("upstream biomni config parsing rules", () => {
  it("follows upstream `lower() == \"true\"` for booleans", () => {
    assert.equal(upstreamBiomniConfig(env({ BIOMNI_USE_TOOL_RETRIEVER: "true" })).useToolRetriever, true);
    // 上游是 `os.getenv(...).lower() == "true"`：大小写不敏感，但 `1`/`yes` 不算真。
    assert.equal(upstreamBiomniConfig(env({ BIOMNI_USE_TOOL_RETRIEVER: "TRUE" })).useToolRetriever, true);
    for (const value of ["1", "yes", "false"]) {
      assert.equal(upstreamBiomniConfig(env({ BIOMNI_USE_TOOL_RETRIEVER: value })).useToolRetriever, false, value);
    }
    // 上游 `if os.getenv(...)` 遇空串整段跳过 → 保持默认 true，而不是翻成 false。
    assert.equal(upstreamBiomniConfig(env({ BIOMNI_USE_TOOL_RETRIEVER: "" })).useToolRetriever, true);
    assert.equal(upstreamBiomniConfig(env({ BIOMNI_COMMERCIAL_MODE: "true" })).commercialMode, true);
    assert.equal(upstreamBiomniConfig(env({ BIOMNI_COMMERCIAL_MODE: "" })).commercialMode, false);
  });

  it("reads the protocols.io token from either upstream name", () => {
    assert.equal(upstreamBiomniConfig(env({ PROTOCOLS_IO_ACCESS_TOKEN: "a" })).protocolsIoAccessToken, "a");
    assert.equal(upstreamBiomniConfig(env({ BIOMNI_PROTOCOLS_IO_ACCESS_TOKEN: "b" })).protocolsIoAccessToken, "b");
    assert.equal(
      upstreamBiomniConfig(env({ PROTOCOLS_IO_ACCESS_TOKEN: "a", BIOMNI_PROTOCOLS_IO_ACCESS_TOKEN: "b" }))
        .protocolsIoAccessToken,
      "a",
    );
  });

  it("fails fast on a malformed timeout instead of silently defaulting", () => {
    // 上游是 `int(os.getenv(...))`，垃圾值会直接抛；静默回落会让线上跑成 600s 而不自知。
    assert.throws(() => upstreamBiomniConfig(env({ BIOMNI_TIMEOUT_SECONDS: "10m" })), (error: unknown) => {
      assert.ok(error instanceof UpstreamConfigError);
      assert.equal(error.key, "BIOMNI_TIMEOUT_SECONDS");
      assert.equal(error.reason, "not_integer");
      return true;
    });
    assert.throws(() => upstreamBiomniConfig(env({ BIOMNI_TIMEOUT_SECONDS: "0" })), /out_of_range/);
  });

  it("bounds temperature to the same 0..2 range the dialogue client accepts", () => {
    assert.equal(upstreamBiomniConfig(env({ BIOMNI_TEMPERATURE: "1.2" })).temperature, 1.2);
    assert.throws(() => upstreamBiomniConfig(env({ BIOMNI_TEMPERATURE: "hot" })), /not_number/);
    assert.throws(() => upstreamBiomniConfig(env({ BIOMNI_TEMPERATURE: "3" })), /out_of_range/);
  });

  it("derives max output tokens from the upstream source literal", () => {
    assert.equal(upstreamMaxOutputTokens("Anthropic"), 8192);
    assert.equal(upstreamMaxOutputTokens("Custom"), 8192);
    assert.equal(upstreamMaxOutputTokens("openai-compatible"), 8192);
    // 上游 OpenAI 分支不传 max_tokens，这里也必须不传，而不是补一个 8192。
    assert.equal(upstreamMaxOutputTokens("OpenAI"), undefined);
    assert.equal(upstreamMaxOutputTokens(""), undefined);
  });
});
