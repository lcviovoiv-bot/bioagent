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
import { guardA1NativeToolCalls } from "./a1-native-tool-call";
import { kernelA1Config, kernelA1Enabled, runKernelA1Turn } from "./a1-kernel-transport";
import { upstreamExecTimeoutMs } from "./upstream-config";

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
  /**
   * 项目设置（Settings → Projects 三块）渲染成的一块文本 + 自动附加的技能 slug。
   * kernel 传输原样交给内核；loop 传输追加到自己的系统提示末尾（它是本进程
   * 拼的提示，能直接改）。
   */
  projectContext?: string;
  projectSkills?: string[];
  /**
   * 用户级记忆格式化后的一段文本。kernel 传输把它交给上游进程，本进程无法
   * 改写其系统提示，因此只有 loop 传输会注入（见 W10 报告的边界说明）。
   */
  userMemoryBlock?: string;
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
    if (!config) throw new Error("a1_kernel_configuration_unavailable");
    const kernel = await runKernelA1Turn({
      query: input.query,
      conversationId: input.conversationId,
      history: input.history,
      signal: input.signal,
      onEvent: input.onEvent,
      config,
      turnId: input.kernelTurnId,
      inputFiles: input.kernelInputFiles,
      projectContext: input.projectContext,
      projectSkills: input.projectSkills,
    });
    // The upstream kernel does not expose provider token usage yet. Do not
    // invent a number; the caller's billing path must see zero.
    input.onUsage?.(0);
    return {
      reply: kernel.reply,
      thinking: thinkingByRound(kernel.events),
      events: compactA1Events(kernel.events),
      totalTokens: 0,
      rounds: kernel.rounds,
    };
  }

  const worker = input.worker;
  const executor = input.executor ?? (worker ? createA1WorkerExecutor(worker) : null);
  if (!executor) throw new Error("a1_worker_configuration_unavailable");
  // A test/seam completer does not need provider credentials.
  const config = input.complete ? input.config : (input.config ?? resolveLlmConfig());

  const complete: A1Completer = input.complete ?? guardA1NativeToolCalls(async (messages, onDelta, signal) => {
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
      userMemoryBlock: input.userMemoryBlock,
      projectContext: input.projectContext,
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

/** Feature flag for the strict A1 chat protocol. Default remains the native
 *  tool-calling dialogue until the bridge has passed the release gates. */
export function strictA1Enabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.BIOMNI_AGENT_PROTOCOL === "biomni-a1";
}

/** Which strict transport the engine should use. Kernel wins when explicitly
 *  enabled; otherwise the existing TypeScript loop is the default-off path. */
export type StrictA1Transport = "off" | "loop" | "kernel";

export function strictA1Transport(env: NodeJS.ProcessEnv = process.env): StrictA1Transport {
  if (kernelA1Enabled(env)) return "kernel";
  if (strictA1Enabled(env)) return "loop";
  return "off";
}

export function strictA1WorkerConfig(
  conversationId: string,
  env: NodeJS.ProcessEnv = process.env,
): A1WorkerExecutorConfig | undefined {
  const baseUrl = env.BIOMNI_A1_CHAT_URL?.trim();
  const token = env.BIOMNI_A1_CHAT_TOKEN?.trim();
  if (!baseUrl || !token) return undefined;
  // 与内核传输同一口径：显式毫秒级 env > 上游 `BIOMNI_TIMEOUT_SECONDS`（默认 600s）。
  const upstreamTimeoutMs = upstreamExecTimeoutMs(env);
  const timeoutMs = Number(env.BIOMNI_A1_CHAT_TIMEOUT_MS || upstreamTimeoutMs);
  const sessionId = (conversationId.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 120) || "chat");
  return {
    baseUrl,
    token,
    sessionId,
    timeoutMs: Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : upstreamTimeoutMs,
  };
}
