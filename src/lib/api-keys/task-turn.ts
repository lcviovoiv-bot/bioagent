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
 */

import { after } from "next/server";
import type { PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db";
import { runZhisheng } from "@/lib/agent/engine";
import { normalizeModelTier, type ModelTier } from "@/lib/agent/biomni/model-tier";

export type PublicTaskTurnDb = Pick<PrismaClient, "conversation" | "message">;

export type PublicTaskTurnInput = {
  conversationId: string;
  userId: string;
  /** The user turn already persisted by the route; reused, never duplicated. */
  userMessageId: string;
  prompt: string;
  /** Task-level tier fixed at creation (`CreateTaskRequest.model`). */
  modelTier?: ModelTier;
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

function errorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.slice(0, 200);
}

/**
 * Run one task turn and settle its status. Never throws: a background turn's
 * failure belongs to the task record, not to an HTTP response nobody reads.
 */
export async function executePublicTaskTurn(
  input: PublicTaskTurnInput,
  deps: PublicTaskTurnDeps = {},
): Promise<void> {
  const db = deps.db ?? prisma;
  const run = deps.run ?? runPublicTaskTurn;
  const startedAt = new Date().toISOString();
  if (deps.begin !== false) {
    await beginPublicTaskTurn(db, {
      conversationId: input.conversationId,
      userId: input.userId,
      modelTier: input.modelTier,
      startedAt,
    }).catch(() => undefined);
  }
  try {
    const result = await run(input);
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
    void work;
  }
  return work;
}

/**
 * Default runner: the exact engine entry `/api/chat` calls. `mode:
 * "orchestrate"` is the analysis surface; A1 execution, billing and artifact
 * collection are all the engine's existing path.
 */
export const runPublicTaskTurn: PublicTaskTurnRunner = async (input) => {
  const startedAt = new Date();
  const tier = input.modelTier ? normalizeModelTier(input.modelTier) : undefined;
  await runZhisheng({
    query: input.prompt,
    userId: input.userId,
    conversationId: input.conversationId,
    mode: "orchestrate",
    ...(tier ? { modelTier: tier } : {}),
    persistedUserMessageId: input.userMessageId,
  });
  const assistant = await prisma.message.findFirst({
    where: { conversationId: input.conversationId, role: "assistant", createdAt: { gte: startedAt } },
    orderBy: { createdAt: "desc" },
    select: { id: true },
  });
  return { assistantMessageId: assistant?.id ?? null };
};

/** Read the task-level tier the create request fixed, if any. */
export function taskModelTierFromContext(context: string | null | undefined): ModelTier | undefined {
  if (typeof context !== "string" || !context.trim()) return undefined;
  const raw = parseContext(context).model;
  return typeof raw === "string" ? normalizeModelTier(raw) : undefined;
}
