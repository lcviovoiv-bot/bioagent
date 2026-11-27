/**
 * 公开任务 API 的执行策略单测（第 5 项：三个开关真正接到执行链路）。
 *
 * 这些断言不依赖数据库和模型：注入一个假的 conversation/message 表和一个
 * 记录器式 runner，直接观察「有没有跑轮次、跑了几次、以什么策略跑」。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  approvePlanGate,
  executePublicTaskTurn,
  willParkPlanGate,
  type PublicTaskTurnDb,
  type PublicTaskTurnInput,
} from "../src/lib/api-keys/task-turn";
import {
  assertPrimaryModel,
  FallbackDisabledError,
  planGateFromContext,
  taskPolicyFromContext,
  type PublicTaskPolicy,
} from "../src/lib/api-keys/task-policy";
import { taskStatusFromContext, taskTurnFromContext } from "../src/lib/api-keys/public-view";

const CONV = "conv-policy";
const USER = "user-policy";

const OFF: PublicTaskPolicy = { planMode: false, autoMode: false, disableFallbacks: false };

function fakeDb(initialContext = "{}") {
  let context = initialContext;
  const db = {
    conversation: {
      findFirst: async (args: { where: { id: string; userId: string } }) =>
        args.where.id === CONV && args.where.userId === USER ? { id: CONV, context } : null,
      update: async (args: { where: { id: string }; data: { context: string } }) => {
        context = args.data.context;
        return { id: args.where.id };
      },
    },
    message: { findFirst: async () => null },
  } as unknown as PublicTaskTurnDb;
  return { db, context: () => context };
}

const base: PublicTaskTurnInput = {
  conversationId: CONV,
  userId: USER,
  userMessageId: "msg-user-1",
  prompt: "analyze",
  modelTier: "max",
};

test("the policy is read back from the task context, absent means all off", () => {
  assert.deepEqual(taskPolicyFromContext("{}"), OFF);
  assert.deepEqual(taskPolicyFromContext(null), OFF);
  assert.deepEqual(taskPolicyFromContext("not json"), OFF);
  assert.deepEqual(
    taskPolicyFromContext('{"apiPolicy":{"planMode":true,"autoMode":true,"disableFallbacks":true}}'),
    { planMode: true, autoMode: true, disableFallbacks: true },
  );
  // Non-boolean junk does not switch anything on.
  assert.deepEqual(taskPolicyFromContext('{"apiPolicy":{"planMode":"yes"}}'), OFF);
});

test("disable_fallbacks fails closed when the requested tier has no explicit model", () => {
  assert.throws(
    () => assertPrimaryModel("max", { BIOMNI_LLM_MODEL: "base", BIOMNI_SOURCE: "openai", BIOMNI_CUSTOM_API_KEY: "k" }),
    FallbackDisabledError,
  );
  // The tier override alone is not enough: the primary provider needs a key.
  assert.throws(
    () => assertPrimaryModel("max", { BIOAGENT_MODEL_MAX: "tier-max", BIOMNI_LLM_MODEL: "base", BIOMNI_SOURCE: "openai" }),
    FallbackDisabledError,
  );
  // A configured tier with a usable provider passes.
  assert.doesNotThrow(() =>
    assertPrimaryModel("max", {
      BIOAGENT_MODEL_MAX: "tier-max",
      BIOMNI_LLM_MODEL: "base",
      BIOMNI_SOURCE: "openai",
      BIOMNI_CUSTOM_API_KEY: "k",
    }),
  );
});

test("willParkPlanGate: plan_mode stops, the approval message or auto_mode releases it", () => {
  const plan: PublicTaskPolicy = { ...OFF, planMode: true };
  assert.equal(willParkPlanGate({ policy: plan, context: "{}" }), true);
  assert.equal(willParkPlanGate({ policy: plan, context: "{}", planApproved: true }), false);
  assert.equal(willParkPlanGate({ policy: { ...plan, autoMode: true }, context: "{}" }), false);
  assert.equal(willParkPlanGate({ policy: plan, context: '{"apiPlanGate":{"status":"approved","created_at":"x"}}' }), false);
  assert.equal(willParkPlanGate({ policy: OFF, context: "{}" }), false);
});

test("a plain turn runs once in orchestrate mode", async () => {
  const harness = fakeDb();
  const modes: Array<string | undefined> = [];
  await executePublicTaskTurn(base, {
    db: harness.db,
    run: async (turn) => {
      modes.push(turn.mode);
      return { assistantMessageId: "msg-assistant-1" };
    },
  });
  assert.deepEqual(modes, ["orchestrate"]);
  assert.equal(taskTurnFromContext(harness.context())?.status, "completed");
});

test("disable_fallbacks refuses to run a turn on a fallback model", async () => {
  const harness = fakeDb('{"apiPolicy":{"disableFallbacks":true}}');
  let calls = 0;
  await executePublicTaskTurn(
    { ...base },
    {
      db: harness.db,
      run: async () => {
        calls += 1;
        return { assistantMessageId: null };
      },
    },
  );
  assert.equal(calls, 0, "fail-closed 必须在调用引擎之前");
  assert.equal(taskTurnFromContext(harness.context())?.status, "failed");
  assert.equal(taskTurnFromContext(harness.context())?.error, "fallback_disabled");
});

test("plan_mode parks the dispatch: the gate is written and nothing runs", async () => {
  const harness = fakeDb('{"apiPolicy":{"planMode":true}}');
  let calls = 0;
  await executePublicTaskTurn(base, {
    db: harness.db,
    run: async () => {
      calls += 1;
      return { assistantMessageId: "should-not-exist" };
    },
  });
  assert.equal(calls, 0);
  assert.equal(planGateFromContext(harness.context())?.status, "pending");
  // Nothing ran, so the task keeps reporting idle rather than a fake turn.
  assert.equal(taskStatusFromContext(harness.context()), "idle");
});

test("the approval message releases the parked turn", async () => {
  const harness = fakeDb('{"apiPolicy":{"planMode":true}}');
  await executePublicTaskTurn(base, { db: harness.db, run: async () => ({ assistantMessageId: null }) });
  assert.equal(planGateFromContext(harness.context())?.status, "pending");

  const approved = await approvePlanGate(harness.db, { conversationId: CONV, userId: USER });
  assert.equal(approved, true);
  assert.equal(planGateFromContext(harness.context())?.status, "approved");

  const modes: Array<string | undefined> = [];
  await executePublicTaskTurn(
    { ...base, planApproved: true },
    {
      db: harness.db,
      run: async (turn) => {
        modes.push(turn.mode);
        return { assistantMessageId: "msg-assistant-2" };
      },
    },
  );
  assert.deepEqual(modes, ["orchestrate"]);
  assert.equal(taskTurnFromContext(harness.context())?.status, "completed");
});

test("auto_mode approves the plan gate up front and continues", async () => {
  const harness = fakeDb('{"apiPolicy":{"planMode":true,"autoMode":true}}');
  let calls = 0;
  await executePublicTaskTurn(base, {
    db: harness.db,
    run: async () => {
      calls += 1;
      return { assistantMessageId: "msg-assistant-1" };
    },
  });
  assert.equal(calls, 1);
  const gate = planGateFromContext(harness.context());
  assert.equal(gate?.status, "approved");
  assert.equal(typeof gate?.approved_at, "string");
  assert.equal(taskTurnFromContext(harness.context())?.status, "completed");
});
