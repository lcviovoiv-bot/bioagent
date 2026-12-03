/**
 * Real default subagent runner (WP7-d, third step).
 *
 * `subagent-executor.ts` owns the lifecycle and refuses to spend when no runner is
 * configured. This module supplies the *real* single-turn runner the owner asked
 * for, and it reuses the two existing channels instead of inventing new ones:
 *
 *   model call  → `chatCompletion()` (`src/lib/agent/llm-client.ts`), the same
 *                 provider/model/credential profile the dialogue uses; the model
 *                 name comes from `resolveTierModel()` (`biomni/model-tier.ts`),
 *                 tier defaults to `standard`.
 *   billing     → the chat channel in `engine.ts:1230-1235`: conversation.jobId →
 *                 the running `TaskBill` → `addTokenFen(billId, tokenFen)`. Cost is
 *                 `tokenFenFromUsage(totalTokens)` (1 fen / 200 tokens, min 1).
 *                 No new wallet/ledger table and no AgentRun funding freeze.
 *
 * Budget guard: `budgetFen * 200` tokens is the hard token allowance. The prompt is
 * measured in UTF-8 bytes (a conservative upper bound on BPE tokens), so
 * `max_tokens = allowance - promptBytes`; if that leaves less than
 * `MIN_OUTPUT_TOKENS` the call is refused *before* spending. A provider that still
 * returns more usage than the allowance is billed for what it actually used and
 * reported as `budget_exceeded` (the spend already happened; the caller must not
 * treat it as success).
 *
 * Billing target is resolved *before* the model call. When the parent conversation
 * has no running bill (no chat job / bill already closed) the runner fails closed
 * with `billing_unavailable` instead of producing an unrecorded model charge.
 *
 * Enablement: `BIOMNI_SUBAGENT_RUNNER=default`. Anything else (including
 * unset) keeps the executor fail-closed.
 */

import {
  LlmConfigError,
  LlmRequestError,
  chatCompletion,
  resolveLlmConfig,
  type LlmCompletion,
  type LlmConfig,
  type LlmEnvironment,
  type LlmMessage,
} from "./llm-client";
import { tokenFenFromUsage } from "./llm";
import { resolveTierModel, type ModelTier } from "./biomni/model-tier";
import { MAX_PROMPT_CHARS } from "./subagent";
import type { SubagentRunner, SubagentRunnerResult, SubagentTaskRecord } from "./subagent-executor";

export const SUBAGENT_RUNNER_ENV = "BIOMNI_SUBAGENT_RUNNER";
export const SUBAGENT_TIER_ENV = "BIOMNI_SUBAGENT_MODEL_TIER";
export const SUBAGENT_MAX_OUTPUT_ENV = "BIOMNI_SUBAGENT_MAX_OUTPUT_TOKENS";

/** Cost conversion mirror of `tokenFenFromUsage` (1 fen per 200 tokens). */
export const TOKENS_PER_FEN = 200;
/** The runner never asks for more than this many completion tokens. */
export const DEFAULT_MAX_OUTPUT_TOKENS = 1024;
/** Below this many completion tokens the call is not worth making. */
export const MIN_OUTPUT_TOKENS = 16;
/** Hard cap on the operator-tunable completion ceiling. */
export const OUTPUT_TOKENS_CEILING = 4096;
/** Parent context is a summary, not a transcript. */
const MAX_PARENT_CONTEXT_CHARS = 600;

export type SubagentLlmCall = (input: {
  system: string;
  user: string;
  config: LlmConfig;
  maxOutputTokens: number;
}) => Promise<{ text: string; totalTokens: number }>;

export type SubagentBillingTarget = { billId: string; jobId: string };

export type DefaultSubagentRunnerDeps = {
  env?: LlmEnvironment;
  /** Caller-specified tier; invalid values normalise to `standard`. */
  tier?: string;
  /** Resolve the provider/profile tuple; throws `LlmConfigError` when unset. */
  resolveConfig?: (env: LlmEnvironment) => LlmConfig;
  /** Injected model call (tests); defaults to `chatCompletion`. */
  llmCall?: SubagentLlmCall;
  /** Injected billing-target lookup; defaults to conversation → running TaskBill. */
  resolveBillingTarget?: (task: SubagentTaskRecord) => Promise<SubagentBillingTarget | null>;
  /** Injected token-fen write; defaults to `addTokenFen`. */
  recordTokenFen?: (target: SubagentBillingTarget, tokenFen: number, task: SubagentTaskRecord) => Promise<void>;
  /** Injected parent-context summary; defaults to the parent run's plan summary. */
  loadParentContext?: (task: SubagentTaskRecord) => Promise<string>;
  /** Operator ceiling for completion tokens (clamped to OUTPUT_TOKENS_CEILING). */
  maxOutputTokens?: number;
};

const ROLE_LABEL: Record<string, string> = {
  researcher: "研究核查",
  reviewer: "评审",
  planner: "规划",
};

function utf8Bytes(value: string): number {
  return new TextEncoder().encode(value).length;
}

function trimTo(value: string, max: number): string {
  return value.length > max ? value.slice(0, max) : value;
}

function integerFromEnv(env: LlmEnvironment, name: string): number | null {
  const raw = (env[name] ?? "").trim();
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function normalizeTier(value: string | undefined): ModelTier {
  return value === "fast" || value === "max" || value === "standard" ? value : "standard";
}

function configFailure(error: unknown): SubagentRunnerResult {
  if (error instanceof LlmConfigError) {
    return { ok: false, error: "subagent model is not configured", errorCode: `llm_config_${error.code}` };
  }
  return { ok: false, error: "subagent model is not configured", errorCode: "llm_config_unknown" };
}

function requestFailure(error: unknown): SubagentRunnerResult {
  if (error instanceof LlmRequestError) {
    return { ok: false, error: `model request failed: ${error.code}`, errorCode: `llm_request_${error.code}` };
  }
  const message = error instanceof Error ? error.message : "model request failed";
  return { ok: false, error: trimTo(message, 400), errorCode: "llm_request_unknown" };
}

function buildSystemPrompt(input: {
  task: SubagentTaskRecord;
  parentContext: string;
  maxSummaryChars: number;
}): string {
  const role = ROLE_LABEL[input.task.role] ?? input.task.role;
  return [
    `你是 BioAgent 的受限子代理（角色：${role}）。`,
    "你只执行父任务派发的一次有界单轮分析：不调用工具、不再派发子代理、不修改任何文件。",
    ...(input.task.parentRunId ? [`父运行：${input.task.parentRunId}`] : []),
    `父任务上下文摘要：${input.parentContext || "（无）"}`,
    `输出要求：直接给出可回传父任务的结论，不超过 ${input.maxSummaryChars} 字；不确定的内容明确写“不确定”。`,
  ].join("\n");
}

function defaultLlmCall(): SubagentLlmCall {
  return async ({ system, user, config, maxOutputTokens }) => {
    const messages: LlmMessage[] = [
      { role: "system", content: system },
      { role: "user", content: user },
    ];
    const completion: LlmCompletion = await chatCompletion({
      messages,
      config: { ...config, maxOutputTokens },
    });
    const text = typeof completion.message.content === "string" ? completion.message.content.trim() : "";
    return { text, totalTokens: completion.totalTokens };
  };
}

async function defaultResolveBillingTarget(task: SubagentTaskRecord): Promise<SubagentBillingTarget | null> {
  if (!task.conversationId) return null;
  const { prisma } = await import("@/lib/db");
  const conversation = await prisma.conversation.findFirst({
    where: { id: task.conversationId, userId: task.userId },
    select: { jobId: true },
  });
  if (!conversation?.jobId) return null;
  const bill = await prisma.taskBill.findFirst({
    where: { jobId: conversation.jobId, status: "running" },
    select: { id: true },
  });
  return bill ? { billId: bill.id, jobId: conversation.jobId } : null;
}

async function defaultRecordTokenFen(target: SubagentBillingTarget, tokenFen: number): Promise<void> {
  if (tokenFen <= 0) return;
  const { addTokenFen } = await import("@/lib/billing/wallet");
  await addTokenFen(target.billId, tokenFen);
}

async function defaultLoadParentContext(task: SubagentTaskRecord): Promise<string> {
  const { prisma } = await import("@/lib/db");
  const run = await prisma.agentRun.findFirst({
    where: { id: task.parentRunId, userId: task.userId },
    select: { status: true },
  });
  if (!run) return "";
  // The parent's contract is its sealed revision 1 — there is no plan row.
  const revision = await prisma.agentPlanRevision.findUnique({
    where: { runId_revision: { runId: task.parentRunId, revision: 1 } },
    select: { planJson: true },
  });
  if (!revision) return "";
  let snapshot: { pipelineId?: unknown; params?: unknown } = {};
  try {
    snapshot = JSON.parse(revision.planJson) as { pipelineId?: unknown; params?: unknown };
  } catch {
    return "";
  }
  const pipelineId = typeof snapshot.pipelineId === "string" ? snapshot.pipelineId : "";
  const paramsJson = JSON.stringify(snapshot.params ?? {});
  const params = paramsJson.length > 400 ? `${paramsJson.slice(0, 400)}…` : paramsJson;
  return trimTo(`pipeline=${pipelineId}; status=${run.status}; params=${params}`, MAX_PARENT_CONTEXT_CHARS);
}

/**
 * Build the real runner. Every dependency is injectable so tests never touch the
 * network, the database or the wallet; the defaults are the production channels.
 */
export function createDefaultSubagentRunner(deps: DefaultSubagentRunnerDeps = {}): SubagentRunner {
  const env = deps.env ?? process.env;
  const resolveConfig = deps.resolveConfig ?? resolveLlmConfig;
  const llmCall = deps.llmCall ?? defaultLlmCall();
  const resolveBillingTarget = deps.resolveBillingTarget ?? defaultResolveBillingTarget;
  const recordTokenFen = deps.recordTokenFen ?? defaultRecordTokenFen;
  const loadParentContext = deps.loadParentContext ?? defaultLoadParentContext;
  const operatorCeiling = Math.min(
    OUTPUT_TOKENS_CEILING,
    Math.max(MIN_OUTPUT_TOKENS, deps.maxOutputTokens ?? integerFromEnv(env, SUBAGENT_MAX_OUTPUT_ENV) ?? DEFAULT_MAX_OUTPUT_TOKENS),
  );

  return async (input) => {
    const { task, budgetFen, emit } = input;
    if (!Number.isSafeInteger(budgetFen) || budgetFen <= 0) {
      return {
        ok: false,
        error: "subagent budget is empty (no parent remaining budget to inherit)",
        errorCode: "budget_exhausted",
      };
    }

    let config: LlmConfig;
    try {
      config = resolveConfig(env);
    } catch (error) {
      return configFailure(error);
    }

    const tier = normalizeTier(deps.tier ?? env[SUBAGENT_TIER_ENV] ?? "standard");
    const tierModel = resolveTierModel(tier, env);
    // An operator tier env var picks the model; without one the resolved
    // provider/profile model stays authoritative (same behaviour as before tiers).
    const modelConfig: LlmConfig = {
      ...config,
      model: tierModel.source === "env" ? tierModel.model : config.model,
    };

    // Resolve the billing target BEFORE spending: without a running bill the
    // charge would be unrecorded, which is not allowed.
    let billing: SubagentBillingTarget | null = null;
    try {
      billing = await resolveBillingTarget(task);
    } catch {
      billing = null;
    }
    if (!billing) {
      return {
        ok: false,
        error: "no running conversation bill is available for this subagent",
        errorCode: "billing_unavailable",
      };
    }

    let parentContext = "";
    try {
      parentContext = trimTo(await loadParentContext(task), MAX_PARENT_CONTEXT_CHARS);
    } catch {
      parentContext = "";
    }

    const user = trimTo(task.prompt, MAX_PROMPT_CHARS);
    const system = buildSystemPrompt({
      task,
      parentContext,
      maxSummaryChars: Math.min(1200, Math.max(200, budgetFen * 4)),
    });
    const allowance = budgetFen * TOKENS_PER_FEN;
    const promptTokensUpperBound = utf8Bytes(system) + utf8Bytes(user);
    const budgetedOutput = allowance - promptTokensUpperBound;
    const maxOutputTokens = Math.min(operatorCeiling, budgetedOutput);
    if (maxOutputTokens < MIN_OUTPUT_TOKENS) {
      return {
        ok: false,
        error: `subagent budget ${budgetFen} fen cannot fit the prompt and a useful answer`,
        errorCode: "budget_too_small",
      };
    }

    await emit({
      kind: "thinking",
      text: `model=${modelConfig.model} tier=${tier} budgetFen=${budgetFen} max_tokens=${maxOutputTokens}`,
    });

    let completion: { text: string; totalTokens: number };
    try {
      completion = await llmCall({ system, user, config: modelConfig, maxOutputTokens });
    } catch (error) {
      return requestFailure(error);
    }

    const tokenFen = tokenFenFromUsage(completion.totalTokens);
    try {
      await recordTokenFen(billing, tokenFen, task);
    } catch (error) {
      return {
        ok: false,
        error: `model usage could not be recorded: ${error instanceof Error ? error.message : "billing write failed"}`,
        errorCode: "billing_record_failed",
      };
    }

    if (tokenFen > budgetFen) {
      return {
        ok: false,
        error: `model usage ${tokenFen} fen exceeded the ${budgetFen} fen budget`,
        errorCode: "budget_exceeded",
      };
    }
    const text = completion.text.trim();
    if (!text) {
      return { ok: false, error: "model returned an empty answer", errorCode: "empty_result" };
    }
    return { ok: true, text };
  };
}

/**
 * Enablement gate. `BIOMNI_SUBAGENT_RUNNER=default` (trimmed, case-insensitive)
 * → real runner; anything else → null so the executor stays fail-closed.
 */
export function subagentRunnerFromEnv(
  env: LlmEnvironment = process.env,
  deps: Omit<DefaultSubagentRunnerDeps, "env"> = {},
): SubagentRunner | null {
  const flag = (env[SUBAGENT_RUNNER_ENV] ?? "").trim().toLowerCase();
  if (flag !== "default") return null;
  return createDefaultSubagentRunner({ ...deps, env });
}
