import { test } from "node:test";
import assert from "node:assert/strict";
import { LlmConfigError, LlmRequestError, type LlmConfig } from "../src/lib/agent/llm-client";
import { tokenFenFromUsage } from "../src/lib/agent/llm";
import {
  DEFAULT_MAX_OUTPUT_TOKENS,
  MIN_OUTPUT_TOKENS,
  OUTPUT_TOKENS_CEILING,
  TOKENS_PER_FEN,
  createDefaultSubagentRunner,
  subagentRunnerFromEnv,
  type DefaultSubagentRunnerDeps,
  type SubagentBillingTarget,
} from "../src/lib/agent/subagent-runner-default";
import type { SubagentRunner, SubagentRunnerInput, SubagentTaskRecord } from "../src/lib/agent/subagent-executor";

const NOW = new Date("2026-11-09T12:00:00.000Z");

const CONFIG: LlmConfig = {
  provider: "openai-compatible",
  model: "deepseek-chat",
  source: "Custom",
  temperature: 0.3,
  baseUrl: "https://api.deepseek.com/v1/chat/completions",
  apiKey: "test-key",
  timeoutMs: 5000,
  anthropicVersion: "2023-06-01",
};

const BILLING: SubagentBillingTarget = { billId: "bill-1", jobId: "job-1" };

function task(overrides: Partial<SubagentTaskRecord> = {}): SubagentTaskRecord {
  return {
    id: "task-1",
    userId: "user-1",
    parentRunId: "run-1",
    conversationId: "conv-1",
    seq: 0,
    name: "文献核查",
    role: "researcher",
    prompt: "核对这三条引文是否支持结论",
    status: "running",
    resultText: "",
    errorCode: "",
    traceJson: "[]",
    budgetFen: 50,
    depth: 1,
    createdAt: NOW,
    startedAt: NOW,
    finishedAt: null,
    ...overrides,
  };
}

type LlmCall = NonNullable<DefaultSubagentRunnerDeps["llmCall"]>;

type Harness = {
  runner: SubagentRunner;
  calls: {
    llm: number;
    billedFen: number[];
    steps: { kind: string; text: string }[];
    lastLlm: Parameters<LlmCall>[0] | null;
  };
};

function harness(options: {
  env?: Record<string, string | undefined>;
  llm?: (input: Parameters<LlmCall>[0]) => Promise<{ text: string; totalTokens: number }>;
  resolveConfig?: () => LlmConfig;
  billing?: SubagentBillingTarget | null;
  billingThrows?: boolean;
  parentContext?: string;
  maxOutputTokens?: number;
} = {}): Harness {
  const calls: Harness["calls"] = { llm: 0, billedFen: [], steps: [], lastLlm: null };
  const runner = createDefaultSubagentRunner({
    env: options.env ?? {},
    resolveConfig: options.resolveConfig ?? (() => CONFIG),
    llmCall: async (input) => {
      calls.llm += 1;
      calls.lastLlm = input;
      if (options.llm) return options.llm(input);
      return { text: "结论：三条引文均支持该结论。", totalTokens: 300 };
    },
    resolveBillingTarget: async () => (options.billing === undefined ? BILLING : options.billing),
    recordTokenFen: async (_target, tokenFen) => {
      calls.billedFen.push(tokenFen);
      if (options.billingThrows) throw new Error("wallet is read-only");
    },
    loadParentContext: async () => options.parentContext ?? "pipeline=demo-pipeline; status=done",
    maxOutputTokens: options.maxOutputTokens,
  });
  return { runner, calls };
}

async function invoke(runner: SubagentRunner, budgetFen = 50, row = task()) {
  const steps: { kind: string; text: string }[] = [];
  const input: SubagentRunnerInput = {
    task: row,
    budgetFen,
    emit: async (step) => {
      steps.push(step);
    },
  };
  return { result: await runner(input), steps };
}

test("a bounded single turn returns text and records the existing token-fen channel", async () => {
  const h = harness();
  const { result, steps } = await invoke(h.runner, 50);

  assert.deepEqual(result, { ok: true, text: "结论：三条引文均支持该结论。" });
  assert.equal(h.calls.llm, 1);
  assert.deepEqual(h.calls.billedFen, [tokenFenFromUsage(300)]);
  const llm = h.calls.lastLlm;
  assert.ok(llm);
  assert.equal(llm.config.model, "deepseek-chat");
  assert.equal(llm.maxOutputTokens, DEFAULT_MAX_OUTPUT_TOKENS);
  assert.match(llm.system, /受限子代理/);
  assert.match(llm.system, /研究核查/);
  assert.match(llm.system, /pipeline=demo-pipeline/);
  assert.equal(llm.user, "核对这三条引文是否支持结论");
  assert.equal(steps.length, 1);
  assert.equal(steps[0].kind, "thinking");
  assert.match(steps[0].text, /model=deepseek-chat/);
  assert.match(steps[0].text, /budgetFen=50/);
});

test("max_tokens is bounded by the budget allowance, not only by the operator ceiling", async () => {
  const h = harness({ maxOutputTokens: 4096 });
  await invoke(h.runner, 3); // 600 tokens allowance
  const llm = h.calls.lastLlm;
  assert.ok(llm);
  const promptBytes = new TextEncoder().encode(llm.system).length + new TextEncoder().encode(llm.user).length;
  assert.equal(llm.maxOutputTokens, 3 * TOKENS_PER_FEN - promptBytes);
  assert.ok(llm.maxOutputTokens >= MIN_OUTPUT_TOKENS);
  assert.ok(llm.maxOutputTokens < 4096);
});

test("the operator ceiling is clamped", async () => {
  const h = harness({ maxOutputTokens: 1_000_000 });
  await invoke(h.runner, 500);
  assert.equal(h.calls.lastLlm?.maxOutputTokens, OUTPUT_TOKENS_CEILING);
});

test("a configured tier selects the tier model; an invalid tier falls back to standard", async () => {
  const fast = harness({
    env: { BIOGENIUS_SUBAGENT_MODEL_TIER: "fast", BIOAGENT_MODEL_FAST: "fast-model" },
  });
  await invoke(fast.runner, 50);
  assert.equal(fast.calls.lastLlm?.config.model, "fast-model");

  const invalid = harness({
    env: { BIOGENIUS_SUBAGENT_MODEL_TIER: "turbo", BIOAGENT_MODEL_STANDARD: "standard-model" },
  });
  await invoke(invalid.runner, 50);
  assert.equal(invalid.calls.lastLlm?.config.model, "standard-model");
});

test("usage above the budget is recorded, then reported as budget_exceeded", async () => {
  // 5 fen = 1000 tokens allowance; the fake provider still returns 2000 tokens.
  const h = harness({ llm: async () => ({ text: "over budget", totalTokens: 2000 }) });
  const { result } = await invoke(h.runner, 5);

  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.errorCode, "budget_exceeded");
  assert.deepEqual(h.calls.billedFen, [tokenFenFromUsage(2000)]);
  assert.ok((h.calls.billedFen[0] ?? 0) > 5);
});

test("network and timeout errors are structured failures", async () => {
  for (const code of ["request_timeout", "provider_rejected", "request_failed"] as const) {
    const h = harness({
      llm: async () => {
        throw new LlmRequestError(code, code === "provider_rejected" ? 502 : undefined);
      },
    });
    const { result } = await invoke(h.runner, 50);
    assert.equal(result.ok, false);
    if (result.ok) continue;
    assert.equal(result.errorCode, `llm_request_${code}`);
    assert.deepEqual(h.calls.billedFen, []);
  }
  // An unexpected throw is also converted, never propagated.
  const thrown = harness({
    llm: async () => {
      throw new Error("socket hang up");
    },
  });
  const { result } = await invoke(thrown.runner, 50);
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.errorCode, "llm_request_unknown");
});

test("missing model configuration fails before any call", async () => {
  for (const code of ["missing_api_key", "invalid_endpoint", "missing_model"] as const) {
    const h = harness({
      resolveConfig: () => {
        throw new LlmConfigError(code);
      },
    });
    const { result } = await invoke(h.runner, 50);
    assert.equal(result.ok, false);
    if (result.ok) continue;
    assert.equal(result.errorCode, `llm_config_${code}`);
    assert.equal(h.calls.llm, 0);
    assert.deepEqual(h.calls.billedFen, []);
  }
});

test("an empty budget never calls the model", async () => {
  const h = harness();
  const { result } = await invoke(h.runner, 0);
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.errorCode, "budget_exhausted");
  assert.equal(h.calls.llm, 0);
  assert.deepEqual(h.calls.billedFen, []);
});

test("a budget that cannot fit the prompt and a useful answer is refused before spending", async () => {
  const h = harness();
  const { result } = await invoke(h.runner, 1, task({ prompt: "长".repeat(4000) }));
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.errorCode, "budget_too_small");
  assert.equal(h.calls.llm, 0);
  assert.deepEqual(h.calls.billedFen, []);
});

test("no running conversation bill means no model call", async () => {
  const h = harness({ billing: null });
  const { result } = await invoke(h.runner, 50);
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.errorCode, "billing_unavailable");
  assert.equal(h.calls.llm, 0);
  assert.deepEqual(h.calls.billedFen, []);
});

test("a billing write failure is reported after the spend (not silently ignored)", async () => {
  const h = harness({ billingThrows: true });
  const { result } = await invoke(h.runner, 50);
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.errorCode, "billing_record_failed");
  assert.equal(h.calls.llm, 1);
});

test("an empty model answer is an error but its usage is still recorded", async () => {
  const h = harness({ llm: async () => ({ text: "   ", totalTokens: 120 }) });
  const { result } = await invoke(h.runner, 50);
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.errorCode, "empty_result");
  assert.deepEqual(h.calls.billedFen, [tokenFenFromUsage(120)]);
});

test("the prompt is truncated to the contract limit", async () => {
  const h = harness();
  await invoke(h.runner, 300, task({ prompt: "x".repeat(5000) }));
  assert.equal(h.calls.lastLlm?.user.length, 4000);
});

test("the runner is enabled only by BIOGENIUS_SUBAGENT_RUNNER=default", () => {
  assert.equal(subagentRunnerFromEnv({}), null);
  assert.equal(subagentRunnerFromEnv({ BIOGENIUS_SUBAGENT_RUNNER: "" }), null);
  assert.equal(subagentRunnerFromEnv({ BIOGENIUS_SUBAGENT_RUNNER: "real" }), null);
  const enabled = subagentRunnerFromEnv({ BIOGENIUS_SUBAGENT_RUNNER: " DEFAULT " });
  assert.equal(typeof enabled, "function");
  // Enabled without credentials (and no injected deps) fails closed, offline.
  assert.ok(enabled);
});

test("the env-enabled runner fails closed without LLM credentials", async () => {
  const enabled = subagentRunnerFromEnv({ BIOGENIUS_SUBAGENT_RUNNER: "default" });
  assert.ok(enabled);
  const { result } = await invoke(enabled, 50);
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.match(result.errorCode, /^llm_config_/);
});
