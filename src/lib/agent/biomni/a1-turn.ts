import {
  chatCompletionStream,
  resolveLlmConfig,
  type LlmConfig,
  type LlmMessage,
} from "@/lib/agent/llm-client";
import type { DialogueThinking } from "@/lib/agent/scientific-dialogue";
import {
  runBiomniA1,
  type A1Completer,
  type A1Event,
  type A1Executor,
  type A1LoopResult,
} from "./a1-loop";
import { createA1WorkerExecutor, type A1WorkerExecutorConfig } from "./a1-worker-executor";
import { kernelA1Config, kernelA1Enabled, runKernelA1Turn } from "./a1-kernel-transport";

export type StrictA1TurnInput = {
  query: string;
  conversationId: string;
  history: { role: "user" | "assistant"; content: string }[];
  context: Record<string, unknown>;
  worker?: A1WorkerExecutorConfig;
  config?: LlmConfig;
  signal?: AbortSignal;
  onEvent?: (event: A1Event) => void;
  onUsage?: (totalTokens: number) => void;
  /** Test seams. Production omits both and uses the provider + worker. */
  complete?: A1Completer;
  executor?: A1Executor;
  /** Optional caller-owned kernel turn id for live smoke / correlation. */
  kernelTurnId?: string;
  /**
   * A5-b: names of the files staged for this kernel turn. The kernel prunes the
   * conversation data lake to exactly this set before the prompt is built.
   */
  kernelInputFiles?: string[];
};

export type StrictA1TurnResult = {
  reply: string;
  thinking: DialogueThinking[];
  events: A1Event[];
  totalTokens: number;
  rounds: number;
};

function toLlm(messages: { role: string; content: string }[]): LlmMessage[] {
  return messages.map((message) => ({
    role: message.role as LlmMessage["role"],
    content: message.content,
  }));
}

/** Merge streamed thinking deltas into one display/persistence step per round. */
function compactA1Events(events: A1Event[]): A1Event[] {
  const output: A1Event[] = [];
  let pending: { round: number; text: string } | null = null;
  const flush = () => {
    if (pending) output.push({ type: "thinking", round: pending.round, text: pending.text });
    pending = null;
  };
  for (const event of events) {
    if (event.type === "thinking") {
      if (pending && pending.round === event.round) pending.text += event.text;
      else {
        flush();
        pending = { round: event.round, text: event.text };
      }
      continue;
    }
    flush();
    output.push(event);
  }
  flush();
  return output;
}

function thinkingByRound(events: A1Event[]): DialogueThinking[] {
  const rounds = new Map<number, string>();
  for (const event of events) {
    if (event.type !== "thinking") continue;
    rounds.set(event.round, (rounds.get(event.round) ?? "") + event.text);
  }
  return [...rounds.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([round, text]) => ({ round, text: text.trim(), source: "narrative" as const }))
    .filter((step) => step.text.length > 0);
}

/**
 * One strict A1 chat turn. Model calls happen in this process (with the same
 * provider/credential resolution as the rest of the dialogue); generated code
 * goes to the worker's isolated persistent sandbox. No plan is drafted and no
 * credits are frozen.
 */
export async function runStrictA1Turn(input: StrictA1TurnInput): Promise<StrictA1TurnResult> {
  if (strictA1Transport() === "kernel") {
    const config = kernelA1Config();
    if (!config) {
      // Kernel is the default, but its URL/token (and the CHAT_* fallbacks)
      // are missing. An injected executor or a configured strict-loop worker
      // is the only fallback. Never continue into the plan/SKU dialogue.
      const loopReady = Boolean(input.executor || input.worker || strictA1WorkerConfig(input.conversationId));
      if (!loopReady) throw new Error("a1_kernel_configuration_unavailable");
    } else {
      const kernel = await runKernelA1Turn({
        query: input.query,
        conversationId: input.conversationId,
        history: input.history,
        signal: input.signal,
        onEvent: input.onEvent,
        config,
        turnId: input.kernelTurnId,
        inputFiles: input.kernelInputFiles,
      });
      // The upstream kernel does not expose provider token usage yet. Do not
      // invent a number; the caller's billing path must see zero.
      // Owner decision: a kernel turn records totalTokens=0 (no metering).
      input.onUsage?.(0);
      return {
        reply: kernel.reply,
        thinking: thinkingByRound(kernel.events),
        events: compactA1Events(kernel.events),
        totalTokens: 0,
        rounds: kernel.rounds,
      };
    }
  }

  const worker = input.worker;
  const executor = input.executor ?? (worker ? createA1WorkerExecutor(worker) : null);
  if (!executor) throw new Error("a1_worker_configuration_unavailable");
  // A test/seam completer does not need provider credentials.
  const config = input.complete ? input.config : (input.config ?? resolveLlmConfig());

  const complete: A1Completer = input.complete ?? (async (messages, onDelta, signal) => {
    if (!config) throw new Error("a1_model_configuration_unavailable");
    const result = await chatCompletionStream({
      messages: toLlm(messages),
      config,
      signal,
      onEvent: (event) => {
        if (event.type === "text") onDelta(event.text);
      },
    });
    return { text: result.text, totalTokens: result.totalTokens };
  });

  let loop: A1LoopResult;
  try {
    loop = await runBiomniA1({
      query: input.query,
      history: input.history,
      context: { conversationId: input.conversationId, ...input.context },
      complete,
      executor,
      signal: input.signal,
      onEvent: input.onEvent,
    });
  } finally {
    // The worker session is per turn. A later turn gets a fresh namespace; the
    // worker's idle reaper is the backstop if close itself fails.
    await executor.close?.().catch(() => undefined);
  }

  input.onUsage?.(loop.totalTokens);
  return {
    reply: loop.answer,
    thinking: thinkingByRound(loop.events),
    events: compactA1Events(loop.events),
    totalTokens: loop.totalTokens,
    rounds: loop.rounds,
  };
}

/**
 * Strict Biomni A1 protocol. Unset means `biomni-a1`.
 * `0`, `false`, and `off` opt out, as does any other explicit value.
 */
export function strictA1Enabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const value = env.BIOGENIUS_AGENT_PROTOCOL?.trim().toLowerCase();
  if (!value) return true;
  return value === "biomni-a1";
}

/**
 * Which strict transport the engine should use.
 *
 * The upstream kernel is the default (`kernelA1Enabled`). When that flag is
 * on but `BIOGENIUS_A1_KERNEL_URL`/`_TOKEN` (or the `BIOGENIUS_A1_CHAT_*`
 * fallbacks accepted by `kernelA1Config`) are missing, this does not return
 * `"off"` — `"off"` is the plan/SKU dialogue. It returns `"loop"` only when
 * the TypeScript worker env is set, and `"kernel"` otherwise so the turn
 * fails with `a1_kernel_configuration_unavailable`.
 *
 * `"off"` remains only when the kernel is explicitly off and
 * `BIOGENIUS_AGENT_PROTOCOL` is explicitly not `biomni-a1`. PR #599 removes
 * the plan dialogue; after that merge this `"off"` arm is unused.
 */
export type StrictA1Transport = "off" | "loop" | "kernel";

export function strictA1Transport(env: NodeJS.ProcessEnv = process.env): StrictA1Transport {
  if (kernelA1Enabled(env)) {
    if (kernelA1Config(env)) return "kernel";
    if (strictA1WorkerConfig("a1", env)) return "loop";
    return "kernel";
  }
  if (strictA1Enabled(env)) return "loop";
  return "off";
}

/** Operator-facing warning when the default kernel has no endpoint. */
export function a1KernelConfigurationWarning(env: NodeJS.ProcessEnv = process.env): string | undefined {
  if (!kernelA1Enabled(env) || kernelA1Config(env)) return undefined;
  if (strictA1WorkerConfig("a1", env)) {
    return "A1 kernel URL/token is not configured. This process uses the TypeScript strict loop because BIOGENIUS_A1_CHAT_URL and BIOGENIUS_A1_CHAT_TOKEN are set. It does not use the plan dialogue.";
  }
  return "A1 kernel URL/token is not configured and the TypeScript strict-loop worker is not configured. Turns fail with a1_kernel_configuration_unavailable instead of the plan dialogue. Set BIOGENIUS_A1_KERNEL_URL and BIOGENIUS_A1_KERNEL_TOKEN (token at least 32 characters), or BIOGENIUS_A1_CHAT_URL and BIOGENIUS_A1_CHAT_TOKEN.";
}

/** User-visible copy for a missing kernel endpoint or a missing loop worker. */
export function a1MissingPathMessage(code: string, language: "zh" | "en"): string | undefined {
  if (code === "a1_kernel_configuration_unavailable") {
    return language === "zh"
      ? "A1 内核未配置：缺少 BIOGENIUS_A1_KERNEL_URL 与令牌，严格循环的 worker（BIOGENIUS_A1_CHAT_URL 与令牌）也未配置。请在 biogenius.env 中补上后重试；已提交的信息会保留。本回合不会改走计划对话。"
      : "The A1 kernel is not configured: BIOGENIUS_A1_KERNEL_URL and its token are missing, and the strict-loop worker (BIOGENIUS_A1_CHAT_URL and token) is not configured either. Set them in biogenius.env and retry; your submitted information is preserved. This turn does not use the plan dialogue.";
  }
  if (code === "a1_worker_configuration_unavailable") {
    return language === "zh"
      ? "严格 A1 循环的 worker 未配置（BIOGENIUS_A1_CHAT_URL 与 BIOGENIUS_A1_CHAT_TOKEN）。请补上后重试；已提交的信息会保留。"
      : "The strict A1 loop worker is not configured (BIOGENIUS_A1_CHAT_URL and BIOGENIUS_A1_CHAT_TOKEN). Set them and retry; your submitted information is preserved.";
  }
  return undefined;
}

export function strictA1WorkerConfig(
  conversationId: string,
  env: NodeJS.ProcessEnv = process.env,
): A1WorkerExecutorConfig | undefined {
  const baseUrl = env.BIOGENIUS_A1_CHAT_URL?.trim();
  const token = env.BIOGENIUS_A1_CHAT_TOKEN?.trim();
  if (!baseUrl || !token) return undefined;
  const timeoutMs = Number(env.BIOGENIUS_A1_CHAT_TIMEOUT_MS || 900_000);
  const sessionId = (conversationId.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 120) || "chat");
  return {
    baseUrl,
    token,
    sessionId,
    timeoutMs: Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 900_000,
  };
}
