/**
 * Public API task execution (WP7-b follow-up).
 *
 * `POST /experimental/tasks` and `POST /experimental/tasks/{id}/messages` used
 * to persist text only: the conversation recorded the prompt and answered
 * `201/200`, but no turn ever ran, so the task stayed `idle` forever and the
 * results list could never fill. This module dispatches the same engine turn
 * `/api/chat` uses (`runZhisheng`) and records the task's own running /
 * completed / failed state on the conversation so `GET /tasks/{id}` can be
 * polled to a terminal status without a schema change.
 *
 * The turn runs after the response (`after()`), matching the existing
 * `POST /tasks/{id}/review` route: an agent turn can outlive one HTTP request.
 * The route persists the user message first, so the engine is told to reuse
 * that row (`persistedUserMessageId`) instead of appending a duplicate.
 *
 * Everything the request carried reaches the engine, not just the text:
 * attached project files become `attachmentIds` (the kernel stages exactly
 * those bytes), a skill becomes `skills` (the dialogue loads its SKILL.md), and
 * the task policy decides the mode, the model fallback rule and whether a plan
 * gate continues automatically (see `task-policy.ts`).
 */

import { after } from "next/server";
import type { PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db";
import { runZhisheng } from "@/lib/agent/engine";
import { normalizeModelTier, type ModelTier } from "@/lib/agent/biomni/model-tier";
import {
  assertPrimaryModel,
  contextWithPlanGate,
  planGateFromContext,
  taskPolicyFromContext,
  type PlanGate,
  type PublicTaskPolicy,
} from "./task-policy";
import { assemblePlanDraft, draftPlanForPrompt, type PlanDraft, type PlanProvenance } from "./plan-draft";
import { draftPlanWithModel } from "@/lib/agent/plan-turn";
import { FALLBACK_DISABLED, FallbackDisabledError } from "@/lib/agent/fail-closed";
import { deriveMessageColumns, nextMessageIndexBase } from "@/lib/agent/message-columns";

// `$queryRawUnsafe` is part of the contract because persisting a turn needs the
// next `Message.messageIndex`, and that base comes from one aggregate query
// (`nextMessageIndexBase`) rather than a per-row scan. Test doubles must stub it.
export type PublicTaskTurnDb = Pick<PrismaClient, "conversation" | "message" | "$queryRawUnsafe">;

/** Engine mode for one dispatch; `orchestrate` (analysis) unless a caller picks another. */
export type PublicTaskTurnMode = "explore" | "orchestrate";

export type PublicTaskTurnInput = {
  conversationId: string;
  userId: string;
  /** The user turn already persisted by the route; reused, never duplicated. */
  userMessageId: string;
  prompt: string;
  /** Task-level tier fixed at creation (`CreateTaskRequest.model`). */
  modelTier?: ModelTier;
  /** Engine mode for this dispatch; defaults to `orchestrate`. */
  mode?: PublicTaskTurnMode;
  /** Project-file ids attached to this turn (`SendMessageRequest.file_ids`). */
  attachmentIds?: string[];
  /** Catalog skill slugs (`SendMessageRequest.skill`), already resolved. */
  skills?: string[];
  /**
   * `agent_swarm` of the create request (INV-02 E1-2). Only `=== true` starts a
   * swarm; the engine reads it as "this turn may dispatch child sessions".
   */
  agentSwarm?: boolean;
  /**
   * Task policy for this turn. Omitted on follow-ups: the policy is read back
   * from the conversation context the create route recorded.
   */
  policy?: PublicTaskPolicy;
  /** True when this message is the caller's approval of a pending plan gate. */
  planApproved?: boolean;
  /**
   * Provenance of the plan this turn executes (set by the turn itself on an
   * approval; omitted by callers). Stamped onto the assistant message so the
   * approved input's origin survives into the execution trace.
   */
  planProvenance?: PlanProvenance;
};

export type PublicTaskTurnRunner = (input: PublicTaskTurnInput) => Promise<{ assistantMessageId: string | null }>;

export type PublicTaskTurnDeps = {
  db?: PublicTaskTurnDb;
  run?: PublicTaskTurnRunner;
  /**
   * Skip the "running" write when the caller already did it before answering.
   * The message route sets it synchronously so a poll immediately after the
   * response cannot still read the previous turn's completed state.
   */
  begin?: boolean;
};

function parseContext(context: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(context || "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

async function ownedConversation(db: PublicTaskTurnDb, conversationId: string, userId: string) {
  return db.conversation.findFirst({
    where: { id: conversationId, userId },
    select: { id: true, context: true },
  });
}

/** Record that a turn is in flight. A deleted task is a no-op, not a crash. */
export async function beginPublicTaskTurn(
  db: PublicTaskTurnDb,
  input: { conversationId: string; userId: string; modelTier?: ModelTier; startedAt: string },
): Promise<void> {
  const conversation = await ownedConversation(db, input.conversationId, input.userId);
  if (!conversation) return;
  const context = parseContext(conversation.context);
  await db.conversation.update({
    where: { id: conversation.id },
    data: {
      context: JSON.stringify({
        ...context,
        ...(input.modelTier ? { model: input.modelTier } : {}),
        apiTurn: {
          status: "running",
          startedAt: input.startedAt,
          ...(input.modelTier ? { model: input.modelTier } : {}),
        },
      }),
    },
  });
}

/** Record the terminal state the poller reads from `GET /tasks/{id}`. */
export async function finishPublicTaskTurn(
  db: PublicTaskTurnDb,
  input: {
    conversationId: string;
    userId: string;
    status: "completed" | "failed";
    startedAt: string;
    assistantMessageId?: string | null;
    error?: string;
  },
): Promise<void> {
  const conversation = await ownedConversation(db, input.conversationId, input.userId);
  if (!conversation) return;
  const context = parseContext(conversation.context);
  await db.conversation.update({
    where: { id: conversation.id },
    data: {
      context: JSON.stringify({
        ...context,
        apiTurn: {
          status: input.status,
          startedAt: input.startedAt,
          endedAt: new Date().toISOString(),
          ...(input.assistantMessageId ? { assistantMessageId: input.assistantMessageId } : {}),
          ...(input.error ? { error: input.error } : {}),
        },
      }),
    },
  });
}

/** Replace one key of the conversation context without dropping the others. */
async function patchContext(
  db: PublicTaskTurnDb,
  input: { conversationId: string; userId: string },
  next: (context: string) => string,
): Promise<void> {
  const conversation = await ownedConversation(db, input.conversationId, input.userId);
  if (!conversation) return;
  await db.conversation.update({ where: { id: conversation.id }, data: { context: next(conversation.context) } });
}

/** Persist the plan gate. A deleted task is a no-op: the turn is already gone. */
async function writePlanGate(
  db: PublicTaskTurnDb,
  input: { conversationId: string; userId: string },
  gate: PlanGate,
): Promise<void> {
  await patchContext(db, input, (context) => contextWithPlanGate(context, gate)).catch(() => undefined);
}

/**
 * The caller approved a pending plan: record it before the execution turn runs,
 * so an immediate poll sees the gate released even if the turn is still going.
 */
export async function approvePlanGate(
  db: PublicTaskTurnDb,
  input: { conversationId: string; userId: string },
): Promise<boolean> {
  const conversation = await ownedConversation(db, input.conversationId, input.userId);
  if (!conversation) return false;
  const gate = planGateFromContext(conversation.context);
  if (!gate || gate.status !== "pending") return false;
  await writePlanGate(db, input, {
    ...gate,
    status: "approved",
    approved_at: new Date().toISOString(),
  });
  return true;
}

function errorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.slice(0, 200);
}

/** A plan is a normal assistant message; bound how much of it re-enters a turn. */
export const MAX_APPROVED_PLAN_CHARS = 6_000;

/**
 * Persist the draft as the assistant message the caller approves.
 *
 * Upstream has no plan field to write into (only the `plan_mode` boolean), so
 * the draft lives where every other agent output lives: a `Message` row that
 * `GET /messages/{id}` returns. The payload marks it as a completed public turn
 * and points `publicInput` at the instruction it plans, so the read model needs
 * no new field.
 */
async function persistPlanDraft(
  db: PublicTaskTurnDb,
  input: { conversationId: string; userMessageId: string },
  draft: PlanDraft,
): Promise<string | null> {
  const now = new Date().toISOString();
  try {
    const payload = JSON.stringify({
      publicPlan: {
        provenance: draft.provenance,
        title: draft.title,
        ...(draft.pipeline ? { pipeline_id: draft.pipeline.id } : {}),
      },
      publicInput: { user_message_id: input.userMessageId, file_ids: [] },
      publicTurn: { status: "completed", started_at: now, completed_at: now },
    });
    const indexBase = await nextMessageIndexBase(input.conversationId, db);
    const message = await db.message.create({
      data: {
        conversationId: input.conversationId,
        role: "assistant",
        content: draft.markdown,
        payload,
        ...deriveMessageColumns(payload, { index: indexBase + 1 }),
      },
      select: { id: true },
    });
    return message.id;
  } catch {
    // The gate still parks; it just has no draft to point at (old behaviour).
    return null;
  }
}

/** Read back the approved plan so the execution turn receives it as input. */
async function approvedPlanText(
  db: PublicTaskTurnDb,
  input: { conversationId: string },
  gate: PlanGate | null,
): Promise<string> {
  if (!gate?.plan_message_id) return "";
  try {
    const row = await db.message.findFirst({
      where: { id: gate.plan_message_id, conversationId: input.conversationId, role: "assistant" },
      select: { content: true },
    });
    const text = typeof row?.content === "string" ? row.content.trim() : "";
    return text.length > MAX_APPROVED_PLAN_CHARS ? text.slice(0, MAX_APPROVED_PLAN_CHARS) : text;
  } catch {
    return "";
  }
}

/**
 * The approval turn's input: the plan comes first, the approval message last.
 * This is what makes "approved" mean the drafted plan rather than a bare word.
 */
export function promptWithApprovedPlan(prompt: string, planText: string): string {
  const plan = planText.trim();
  if (!plan) return prompt;
  return [
    "The caller approved the plan below. Execute this plan; it is the task input.",
    "",
    plan,
    "",
    "---",
    "The caller's approval message:",
    prompt,
  ].join("\n");
}

/**
 * True when this dispatch must be parked at the plan gate instead of running.
 *
 * `plan_mode` is an approval gate: nothing executes until the caller's next
 * message approves it. `auto_mode` is the auto-continue policy that removes the
 * stop (upstream's "run end to end instead of stopping for intermediate
 * confirmation"), so with both on the task runs immediately.
 */
export function willParkPlanGate(input: {
  policy: PublicTaskPolicy;
  context: string | null | undefined;
  planApproved?: boolean;
}): boolean {
  if (!input.policy.planMode || input.planApproved === true) return false;
  if (planGateFromContext(input.context)) return false;
  return !input.policy.autoMode;
}

/**
 * Run one task turn and settle its status. Never throws: a background turn's
 * failure belongs to the task record, not to an HTTP response nobody reads.
 *
 * `plan_mode` parks the dispatch, but not empty-handed: the first dispatch
 * drafts a plan — model-written when a model is configured, otherwise the
 * labelled deterministic fallback — persists it as an assistant message, then
 * records the gate with `plan_message_id` and `plan_provenance`. Nothing
 * executes until the caller's approval message releases it; that turn reads the
 * draft back and passes it as the turn input. With `disable_fallbacks` a
 * missing model answer is refused instead of degraded.
 */
export async function executePublicTaskTurn(
  input: PublicTaskTurnInput,
  deps: PublicTaskTurnDeps = {},
): Promise<void> {
  const db = deps.db ?? prisma;
  const run = deps.run ?? runPublicTaskTurn;
  const startedAt = new Date().toISOString();
  const conversation = await ownedConversation(db, input.conversationId, input.userId);
  if (!conversation) return;
  const policy = input.policy ?? taskPolicyFromContext(conversation.context);
  const context = conversation.context;
  const gate = planGateFromContext(context);

  if (willParkPlanGate({ policy, context, planApproved: input.planApproved })) {
    // Plan-only pass: draft and persist the plan, execute nothing, and record
    // the message id so the approval turn has an object to approve.
    const drafted = await draftPlanWithModel({
      prompt: input.prompt,
      userId: input.userId,
      disableFallbacks: policy.disableFallbacks,
    });
    if (!drafted) {
      // Whether a missing model answer degrades is a policy decision, so it is
      // made here and not inside the model helper. With `disable_fallbacks`
      // the turn must refuse rather than silently ship a derived draft.
      if (policy.disableFallbacks) {
        await finishPublicTaskTurn(db, {
          conversationId: input.conversationId,
          userId: input.userId,
          status: "failed",
          startedAt,
          error: FALLBACK_DISABLED,
        }).catch(() => undefined);
        throw new FallbackDisabledError();
      }
      const fallback = draftPlanForPrompt(input.prompt);
      const planMessageId = await persistPlanDraft(
        db,
        { conversationId: input.conversationId, userMessageId: input.userMessageId },
        fallback,
      );
      await writePlanGate(db, input, {
        status: "pending",
        created_at: startedAt,
        plan_message_id: planMessageId,
        plan_provenance: "deterministic_fallback",
      });
      return;
    }
    const draft = assemblePlanDraft({ markdown: drafted.markdown, provenance: drafted.provenance });
    const planMessageId = await persistPlanDraft(
      db,
      { conversationId: input.conversationId, userMessageId: input.userMessageId },
      draft,
    );
    await writePlanGate(db, input, {
      status: "pending",
      created_at: startedAt,
      plan_message_id: planMessageId,
      plan_provenance: "model",
    });
    return;
  }
  // auto_mode: approve the gate up front and continue in this same dispatch.
  if (policy.planMode && policy.autoMode && !gate && input.planApproved !== true) {
    await writePlanGate(db, input, {
      status: "approved",
      created_at: startedAt,
      plan_message_id: null,
      // No draft exists on this path; the field is written so old and new
      // gates have the same shape.
      plan_provenance: "deterministic_fallback",
      approved_at: startedAt,
    });
  }

  if (deps.begin !== false) {
    await beginPublicTaskTurn(db, {
      conversationId: input.conversationId,
      userId: input.userId,
      modelTier: input.modelTier,
      startedAt,
    }).catch(() => undefined);
  }
  try {
    // Fail closed before any provider call: refusing a fallback is cheaper and
    // more honest than running the wrong model.
    if (policy.disableFallbacks) assertPrimaryModel(input.modelTier);

    // The approval turn is the plan's execution: the draft is the input, not a
    // decorative reference. Without a draft the message remains the input, as
    // before this feature. The gate's provenance rides along so the execution
    // trace can say whether a model or the fallback wrote the approved plan.
    const planText = input.planApproved ? await approvedPlanText(db, input, gate) : "";
    const planProvenance = input.planApproved ? (gate?.plan_provenance ?? "deterministic_fallback") : undefined;
    // Hand the resolved policy to the runner as well: on a follow-up message
    // the caller omits `policy`, and the runner still needs `disableFallbacks`.
    const result = await run({
      ...input,
      policy,
      ...(planProvenance ? { planProvenance } : {}),
      prompt: planText ? promptWithApprovedPlan(input.prompt, planText) : input.prompt,
      mode: input.mode ?? "orchestrate",
    });
    await finishPublicTaskTurn(db, {
      conversationId: input.conversationId,
      userId: input.userId,
      status: "completed",
      startedAt,
      assistantMessageId: result.assistantMessageId,
    }).catch(() => undefined);
  } catch (error) {
    await finishPublicTaskTurn(db, {
      conversationId: input.conversationId,
      userId: input.userId,
      status: "failed",
      startedAt,
      error: errorMessage(error),
    }).catch(() => undefined);
  }
}

/**
 * Register the turn to run after the response. Outside a Next request scope
 * (the route handlers are also invoked directly by tests) `after()` throws, so
 * the same promise is detached instead of dropping the turn.
 */
export function schedulePublicTaskTurn(
  input: PublicTaskTurnInput,
  deps: PublicTaskTurnDeps = {},
): Promise<void> {
  const work = executePublicTaskTurn(input, deps);
  try {
    after(() => work);
  } catch {
    // Detached: nobody awaits `work`, so an explicit refusal (e.g.
    // `FallbackDisabledError` on a plan turn) must not become an unhandled
    // rejection. Callers that await the returned promise still see it.
    void work.catch(() => undefined);
  }
  return work;
}

/**
 * Default runner: the exact engine entry `/api/chat` calls. `mode:
 * "orchestrate"` is the analysis surface; A1 execution, billing and artifact
 * collection are all the engine's existing path.
 *
 * After the turn this stamps the assistant message with what produced it — the
 * user message it answers and the files it carried — so `GET /messages/{id}`
 * can return the contract's `input` object without a schema change.
 */
export const runPublicTaskTurn: PublicTaskTurnRunner = async (input) => {
  const startedAt = new Date();
  const tier = input.modelTier ? normalizeModelTier(input.modelTier) : undefined;
  await runZhisheng({
    query: input.prompt,
    userId: input.userId,
    conversationId: input.conversationId,
    mode: input.mode ?? "orchestrate",
    ...(tier ? { modelTier: tier } : {}),
    ...(input.attachmentIds?.length ? { attachmentIds: input.attachmentIds } : {}),
    ...(input.skills?.length ? { skills: input.skills } : {}),
    ...(input.agentSwarm === true ? { agentSwarm: true } : {}),
    ...(input.policy?.disableFallbacks ? { disableFallbacks: true } : {}),
    persistedUserMessageId: input.userMessageId,
  });
  const assistant = await prisma.message.findFirst({
    where: { conversationId: input.conversationId, role: "assistant", createdAt: { gte: startedAt } },
    orderBy: { createdAt: "desc" },
    select: { id: true, payload: true },
  });
  if (assistant) {
    const payload = parseContext(assistant.payload);
    await prisma.message
      .update({
        where: { id: assistant.id },
        data: {
          payload: JSON.stringify({
            ...payload,
            publicInput: {
              user_message_id: input.userMessageId,
              file_ids: input.attachmentIds ?? [],
            },
            publicTurn: {
              status: "completed",
              started_at: startedAt.toISOString(),
              completed_at: new Date().toISOString(),
            },
            // Provenance of the plan this turn executed. Absent on ordinary
            // turns; present on an approval so the trace records whether the
            // input was model-written or the labelled fallback.
            ...(input.planProvenance ? { planExecution: { provenance: input.planProvenance } } : {}),
          }),
        },
      })
      .catch(() => undefined);
  }
  return { assistantMessageId: assistant?.id ?? null };
};

/** Read the task-level tier the create request fixed, if any. */
export function taskModelTierFromContext(context: string | null | undefined): ModelTier | undefined {
  if (typeof context !== "string" || !context.trim()) return undefined;
  const raw = parseContext(context).model;
  return typeof raw === "string" ? normalizeModelTier(raw) : undefined;
}
