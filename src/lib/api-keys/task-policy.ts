/**
 * Task-level execution policy for the public API (`CreateTaskRequest` flags).
 *
 * The captured contract defines three task switches. They are not request-time
 * decorations: each one is consumed by the turn runner
 * (`src/lib/api-keys/task-turn.ts`), and the decision is recorded in
 * `Conversation.context.apiPolicy` so a later turn (and the caller) can see what
 * the task was started with.
 *
 * - `disable_fallbacks` — the turn refuses to run on a model the task did not
 *   ask for. The engine resolves `BIOAGENT_MODEL_{STANDARD,FAST,MAX}` per tier
 *   and otherwise silently keeps the deployment default
 *   (`src/lib/agent/biomni/model-tier.ts:117-125`,
 *   `src/lib/agent/engine.ts:590-600`). With this switch on, "no tier override"
 *   is a failure (`fallback_disabled`), not a downgrade.
 * - `plan_mode` — an approval gate. The first dispatch runs a plan-only pass:
 *   it drafts a plan, persists it as an assistant message and records the gate
 *   (`apiPlanGate.plan_message_id`); nothing executes until the caller's next
 *   message approves it. The draft is model-written by default
 *   (`src/lib/agent/plan-turn.ts`, one tool-free completion); when no usable
 *   model answer exists it degrades to the deterministic draft and the gate
 *   says so (`plan_provenance: "deterministic_fallback"`), unless
 *   `disable_fallbacks` is on, in which case the turn fails closed. That
 *   approval turn reads the draft back and passes it as the task input, so the
 *   caller approves a written plan rather than a bare instruction
 *   (`src/lib/api-keys/plan-draft.ts`).
 * - `auto_mode` — the auto-continue policy: the plan gate is approved up front
 *   instead of waiting for the caller. Auto mode is what upstream's composer
 *   toggle means ("run end to end instead of stopping for intermediate
 *   confirmation").
 */

import { normalizeModelTier, resolveTierModel, type ModelTier } from "@/lib/agent/biomni/model-tier";
import { resolveLlmConfig } from "@/lib/agent/llm-client";
import type { PlanProvenance } from "./plan-draft";

export type PublicTaskPolicy = {
  planMode: boolean;
  autoMode: boolean;
  disableFallbacks: boolean;
};

export const DEFAULT_TASK_POLICY: PublicTaskPolicy = {
  planMode: false,
  autoMode: false,
  disableFallbacks: false,
};

function contextRecord(context: string | null | undefined): Record<string, unknown> | null {
  if (typeof context !== "string" || !context.trim()) return null;
  try {
    const parsed: unknown = JSON.parse(context);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Read the policy a task was created with; absent means every switch is off. */
export function taskPolicyFromContext(context: string | null | undefined): PublicTaskPolicy {
  const raw = contextRecord(context)?.apiPolicy;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ...DEFAULT_TASK_POLICY };
  const row = raw as Record<string, unknown>;
  return {
    planMode: row.planMode === true,
    autoMode: row.autoMode === true,
    disableFallbacks: row.disableFallbacks === true,
  };
}

/** Persist the policy next to the task's other context; unrelated keys survive. */
export function contextWithPolicy(context: string | null | undefined, policy: PublicTaskPolicy): string {
  const base = contextRecord(context) ?? {};
  return JSON.stringify({
    ...base,
    apiPolicy: {
      planMode: policy.planMode,
      autoMode: policy.autoMode,
      disableFallbacks: policy.disableFallbacks,
    },
  });
}

export type PlanGate = {
  status: "pending" | "approved";
  created_at: string;
  plan_message_id: string | null;
  /**
   * Whether the draft was model-written or the deterministic fallback. Optional
   * on disk: gates written before `plan_provenance` existed have no field, and
   * those drafts were all deterministic, so they read back as
   * `"deterministic_fallback"`.
   */
  plan_provenance: PlanProvenance;
  approved_at?: string;
};

export function planGateFromContext(context: string | null | undefined): PlanGate | null {
  const raw = contextRecord(context)?.apiPlanGate;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const row = raw as Record<string, unknown>;
  if (row.status !== "pending" && row.status !== "approved") return null;
  if (typeof row.created_at !== "string" || !row.created_at) return null;
  return {
    status: row.status,
    created_at: row.created_at,
    plan_message_id: typeof row.plan_message_id === "string" ? row.plan_message_id : null,
    plan_provenance: row.plan_provenance === "model" ? "model" : "deterministic_fallback",
    ...(typeof row.approved_at === "string" ? { approved_at: row.approved_at } : {}),
  };
}

export function contextWithPlanGate(context: string | null | undefined, gate: PlanGate): string {
  const base = contextRecord(context) ?? {};
  return JSON.stringify({ ...base, apiPlanGate: gate });
}

/**
 * 会话级字段（INV-02 E1-2 / E1-10 / E1-13）。全部落 `Conversation.context` 的
 * `apiSession` 里，不新增表列：这些是"这一轮要用什么"，不是新的领域实体。
 *
 * 之所以要写下来而不是当场消费完就丢：`GET /tasks/{id}` 与后续消息都要按
 * 创建时的选择继续跑（同一个任务不能第一条消息是 A3 第二条变 A2）。
 */
export type ApiSessionFields = {
  sessionMode: string;
  agentRuntime: string | null;
  toolMode: string | null;
  creationContext: string;
  submitInitialMessage: boolean;
  agentSwarm: boolean;
  attachedFiles: string[];
  attachedSkills: string[];
  attachedResources: string[];
  referencedTasks: string[];
};

/** 创建请求定死的模型选择（`llm` / `model_profile` / 旧 `model` 至多一个）。 */
export type ApiModelSelection = {
  llm: string | null;
  modelProfile: string | null;
  /** 历史 `model` 档位，仅兼容旧调用方。 */
  tier: string | null;
};

/**
 * 把创建请求的三块元数据一次写进 context：`apiPolicy` / `apiSession` / `apiModel`。
 * 其余键原样保留（`model`、`apiTurn` 等由别的路径写）。
 */
export function contextWithApiCreate(
  context: string | null | undefined,
  input: { policy: PublicTaskPolicy; session: ApiSessionFields; model: ApiModelSelection },
): string {
  const base = contextRecord(context) ?? {};
  return JSON.stringify({
    ...base,
    apiPolicy: {
      planMode: input.policy.planMode,
      autoMode: input.policy.autoMode,
      disableFallbacks: input.policy.disableFallbacks,
    },
    apiSession: { ...input.session },
    apiModel: { ...input.model },
  });
}

/** 读回创建时定死的模型选择（后续消息据此保持同一个直连模型 / 档位）。 */
export function apiModelFromContext(context: string | null | undefined): ApiModelSelection {
  const raw = contextRecord(context)?.apiModel;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { llm: null, modelProfile: null, tier: null };
  const row = raw as Record<string, unknown>;
  return {
    llm: typeof row.llm === "string" ? row.llm : null,
    modelProfile: typeof row.modelProfile === "string" ? row.modelProfile : null,
    tier: typeof row.tier === "string" ? row.tier : null,
  };
}

/** 读回会话级字段；缺省时按创建默认值（`agent` / `conversation`）补齐。 */
export function apiSessionFromContext(context: string | null | undefined): ApiSessionFields {
  const raw = contextRecord(context)?.apiSession;
  const row = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const list = (value: unknown): string[] =>
    Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];
  return {
    sessionMode: typeof row.sessionMode === "string" ? row.sessionMode : "agent",
    agentRuntime: typeof row.agentRuntime === "string" ? row.agentRuntime : null,
    toolMode: typeof row.toolMode === "string" ? row.toolMode : null,
    creationContext: typeof row.creationContext === "string" ? row.creationContext : "conversation",
    submitInitialMessage: row.submitInitialMessage === true,
    agentSwarm: row.agentSwarm === true,
    attachedFiles: list(row.attachedFiles),
    attachedSkills: list(row.attachedSkills),
    attachedResources: list(row.attachedResources),
    referencedTasks: list(row.referencedTasks),
  };
}

/**
 * Stable code the failed task reports when a fallback was refused.
 *
 * Defined next to the engine because the engine's tool loop throws the same
 * refusal; re-exported here so the public-API surface keeps one import site.
 */
export { FALLBACK_DISABLED, FallbackDisabledError } from "@/lib/agent/fail-closed";
import { FallbackDisabledError } from "@/lib/agent/fail-closed";

/**
 * Fail closed when the requested tier has no explicit model.
 *
 * `model` is fixed at task creation, so the tier the caller asked for is a
 * promise. If the deployment has no `BIOAGENT_MODEL_<TIER>` for it, the engine
 * would silently run the default model — a fallback. With `disable_fallbacks`
 * the turn must fail instead. A tier that *is* configured also needs a usable
 * primary provider config; a broken provider is a refusal, never a drift to
 * whichever credential happens to be set.
 */
export function assertPrimaryModel(tier: ModelTier | undefined, env: NodeJS.ProcessEnv = process.env): void {
  const resolved = resolveTierModel(normalizeModelTier(tier), env);
  if (resolved.source !== "env") throw new FallbackDisabledError();
  try {
    if (!resolveLlmConfig(env).apiKey) throw new FallbackDisabledError();
  } catch {
    throw new FallbackDisabledError();
  }
}
