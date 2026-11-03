import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { llmApiKey, llmConfigured, tokenFenFromUsage } from "../src/lib/agent/llm";

describe("tokenFenFromUsage", () => {
  it("charges at least 1 fen and rounds tokens/200 up", () => {
    assert.equal(tokenFenFromUsage(1), 1);
    assert.equal(tokenFenFromUsage(200), 1);
    assert.equal(tokenFenFromUsage(201), 2);
  });
});

describe("llmApiKey", () => {
  it("prefers LLM_API_KEY over DEEPSEEK_API_KEY", () => {
    const prevLlm = process.env.LLM_API_KEY;
    const prevDs = process.env.DEEPSEEK_API_KEY;
    try {
      process.env.LLM_API_KEY = "sk-llm";
      process.env.DEEPSEEK_API_KEY = "sk-ds";
      assert.equal(llmApiKey(), "sk-llm");
      assert.equal(llmConfigured(), true);
    } finally {
      if (prevLlm === undefined) delete process.env.LLM_API_KEY;
      else process.env.LLM_API_KEY = prevLlm;
      if (prevDs === undefined) delete process.env.DEEPSEEK_API_KEY;
      else process.env.DEEPSEEK_API_KEY = prevDs;
    }
  });
});
