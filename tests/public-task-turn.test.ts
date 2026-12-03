/**
 * Public API task turns: the state machine the poller depends on.
 *
 * `POST /tasks` / `POST /tasks/{id}/messages` persist the prompt and then run
 * the chat engine after the response. These tests pin the bookkeeping around
 * that turn (running -> completed/failed, preserved context) and that the
 * engine is handed the already-persisted user message instead of appending a
 * duplicate.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  beginPublicTaskTurn,
  executePublicTaskTurn,
  finishPublicTaskTurn,
  schedulePublicTaskTurn,
  taskModelTierFromContext,
  type PublicTaskTurnDb,
  type PublicTaskTurnInput,
} from "../src/lib/api-keys/task-turn";
import { taskStatusFromContext, taskTurnFromContext, taskView } from "../src/lib/api-keys/public-view";

const CONV = "conv-1";
const USER = "user-1";
const AT = new Date("2026-11-24T10:00:00.000Z");

function fakeDb(initialContext = "{}") {
  let context = initialContext;
  let updates = 0;
  const db = {
    conversation: {
      findFirst: async (args: { where: { id: string; userId: string } }) =>
        args.where.id === CONV && args.where.userId === USER ? { id: CONV, context } : null,
      update: async (args: { where: { id: string }; data: { context: string } }) => {
        updates += 1;
        context = args.data.context;
        return { id: args.where.id };
      },
    },
    message: { findFirst: async () => null },
  } as unknown as PublicTaskTurnDb;
  return {
    db,
    context: () => context,
    parsed: () => JSON.parse(context) as Record<string, any>,
    updates: () => updates,
  };
}

const input: PublicTaskTurnInput = {
  conversationId: CONV,
  userId: USER,
  userMessageId: "msg-user-1",
  prompt: "check BRCA1 variants",
  modelTier: "max",
};

test("a turn records running, then completed with the assistant message", async () => {
  const harness = fakeDb('{"model":"max"}');
  let statusWhileRunning = "";
  await executePublicTaskTurn(input, {
    db: harness.db,
    run: async (turn) => {
      statusWhileRunning = taskTurnFromContext(harness.context())?.status ?? "";
      assert.equal(turn.userMessageId, "msg-user-1");
      assert.equal(turn.prompt, "check BRCA1 variants");
      assert.equal(turn.modelTier, "max");
      return { assistantMessageId: "msg-assistant-1" };
    },
  });

  assert.equal(statusWhileRunning, "running");
  const turn = taskTurnFromContext(harness.context());
  assert.equal(turn?.status, "completed");
  assert.equal(turn?.assistantMessageId, "msg-assistant-1");
  assert.equal(typeof turn?.startedAt, "string");
  assert.equal(typeof turn?.endedAt, "string");
  // The task-level tier survives the turn bookkeeping.
  assert.equal(harness.parsed().model, "max");
  assert.equal(taskStatusFromContext(harness.context()), "completed");
  assert.equal(taskView({ id: CONV, title: "t", createdAt: AT, projectId: "p1", context: harness.context() }).status, "completed");
});

test("a failed turn settles as failed and never throws", async () => {
  const harness = fakeDb();
  await assert.doesNotReject(() =>
    executePublicTaskTurn(input, {
      db: harness.db,
      run: async () => {
        throw new Error(`worker down ${"x".repeat(400)}`);
      },
    }),
  );
  const turn = taskTurnFromContext(harness.context());
  assert.equal(turn?.status, "failed");
  assert.ok(turn?.error?.startsWith("worker down"));
  assert.ok((turn?.error?.length ?? 0) <= 200);
  assert.equal(taskStatusFromContext(harness.context()), "failed");
});

test("a deleted task ignores the bookkeeping writes", async () => {
  const db = {
    conversation: {
      findFirst: async () => null,
      update: async () => {
        throw new Error("must not update a missing task");
      },
    },
    message: { findFirst: async () => null },
  } as unknown as PublicTaskTurnDb;
  await beginPublicTaskTurn(db, { conversationId: CONV, userId: USER, startedAt: AT.toISOString() });
  await finishPublicTaskTurn(db, {
    conversationId: CONV,
    userId: USER,
    status: "completed",
    startedAt: AT.toISOString(),
  });
});

test("begin preserves unrelated context and the earlier cancelled flag", async () => {
  const harness = fakeDb('{"cancelled":true,"model":"fast"}');
  await beginPublicTaskTurn(harness.db, {
    conversationId: CONV,
    userId: USER,
    modelTier: "fast",
    startedAt: AT.toISOString(),
  });
  const context = harness.parsed();
  assert.equal(context.cancelled, true);
  assert.equal(context.model, "fast");
  assert.equal(context.apiTurn.status, "running");
  // A cancelled task still reports cancelled, not running.
  assert.equal(taskStatusFromContext(harness.context()), "cancelled");
});

test("scheduling outside a request scope still runs the turn", async () => {
  const harness = fakeDb();
  const work = schedulePublicTaskTurn(input, {
    db: harness.db,
    run: async () => ({ assistantMessageId: null }),
  });
  await work;
  assert.equal(taskTurnFromContext(harness.context())?.status, "completed");
  assert.equal(taskTurnFromContext(harness.context())?.assistantMessageId, undefined);
});

test("task tier is read back from the conversation context", () => {
  assert.equal(taskModelTierFromContext('{"model":"max"}'), "max");
  assert.equal(taskModelTierFromContext('{"model":"unknown"}'), "standard");
  assert.equal(taskModelTierFromContext("{}"), undefined);
  assert.equal(taskModelTierFromContext("not json"), undefined);
  assert.equal(taskModelTierFromContext(null), undefined);
});
