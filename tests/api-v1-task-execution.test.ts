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
  promptWithApprovedPlan,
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
import { draftPlanForPrompt } from "../src/lib/api-keys/plan-draft";
import { messageView, taskStatusFromContext, taskTurnFromContext } from "../src/lib/api-keys/public-view";

const CONV = "conv-policy";
const USER = "user-policy";

// No plan test here may reach a real provider: this suite pins the labelled
// deterministic fallback. A model-written draft is covered by
// tests/api-v1-plan-draft-model.test.ts.
for (const key of Object.keys(process.env)) {
  if (/^(BIOMNI_LLM|BIOMNI_SOURCE|BIOMNI_CUSTOM_|LLM_|DEEPSEEK_|OPENAI_|ANTHROPIC_|BIOAGENT_MODEL_)/.test(key)) {
    delete process.env[key];
  }
}

const OFF: PublicTaskPolicy = { planMode: false, autoMode: false, disableFallbacks: false };

type FakeMessage = { id: string; conversationId: string; role: string; content: string; payload: string };

function fakeDb(initialContext = "{}") {
  let context = initialContext;
  let sequence = 0;
  const messages: FakeMessage[] = [];
  const db = {
    conversation: {
      findFirst: async (args: { where: { id: string; userId: string } }) =>
        args.where.id === CONV && args.where.userId === USER ? { id: CONV, context } : null,
      update: async (args: { where: { id: string }; data: { context: string } }) => {
        context = args.data.context;
        return { id: args.where.id };
      },
    },
    // 取号走参数化 SQL（message-columns.nextMessageIndexBase）。
    $queryRawUnsafe: async () => [{ maxIndex: 0, total: 0 }],
    message: {
      create: async (args: { data: Omit<FakeMessage, "id" | "payload"> & { payload?: string } }) => {
        const row: FakeMessage = {
          id: `msg-draft-${++sequence}`,
          conversationId: args.data.conversationId,
          role: args.data.role,
          content: args.data.content,
          payload: args.data.payload ?? "{}",
        };
        messages.push(row);
        return { id: row.id };
      },
      findFirst: async (args: { where?: { id?: string; conversationId?: string; role?: string } }) =>
        messages.find(
          (row) =>
            (!args.where?.id || row.id === args.where.id) &&
            (!args.where?.conversationId || row.conversationId === args.where.conversationId) &&
            (!args.where?.role || row.role === args.where.role),
        ) ?? null,
    },
  } as unknown as PublicTaskTurnDb;
  return { db, context: () => context, messages: () => messages };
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

test("plan_mode drafts a plan and parks: the gate points at a persisted plan message", async () => {
  const harness = fakeDb('{"apiPolicy":{"planMode":true}}');
  let calls = 0;
  await executePublicTaskTurn(
    { ...base, prompt: "规划一次差异表达分析" },
    {
      db: harness.db,
      run: async () => {
        calls += 1;
        return { assistantMessageId: "should-not-exist" };
      },
    },
  );
  assert.equal(calls, 0, "计划轮只出计划，不执行");
  const gate = planGateFromContext(harness.context());
  assert.equal(gate?.status, "pending");
  assert.equal(typeof gate?.plan_message_id, "string");
  // 没有可用模型 → 显式降级，闸门必须标注来源。
  assert.equal(gate?.plan_provenance, "deterministic_fallback");
  assert.equal(harness.messages().length, 1);
  const plan = harness.messages()[0];
  assert.equal(plan.role, "assistant");
  assert.equal(plan.id, gate?.plan_message_id);
  assert.match(plan.content, /计划草案/);
  assert.match(plan.content, /尚未执行/);
  assert.match(plan.content, /步骤/);
  assert.match(plan.content, /确定性派生/);
  // Nothing executed; with A05 plan-gate read model, a parked plan reports awaiting_approval.
  assert.equal(taskStatusFromContext(harness.context()), "awaiting_approval");
  // The plan is readable through the same projection GET /messages/{id} uses.
  const view = messageView({ ...plan, createdAt: new Date() }, CONV);
  assert.equal(view.role, "assistant");
  assert.equal(view.status, "completed");
  assert.equal(view.input?.user_message_id, "msg-user-1");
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

test("the approval turn receives the drafted plan as its input", async () => {
  const harness = fakeDb('{"apiPolicy":{"planMode":true}}');
  await executePublicTaskTurn(
    { ...base, prompt: "规划一次差异表达分析" },
    { db: harness.db, run: async () => ({ assistantMessageId: null }) },
  );
  const gate = planGateFromContext(harness.context());
  assert.equal(typeof gate?.plan_message_id, "string");
  const planText = harness.messages()[0].content;

  const prompts: string[] = [];
  const provenances: Array<string | undefined> = [];
  await executePublicTaskTurn(
    { ...base, prompt: "Looks good, proceed.", planApproved: true },
    {
      db: harness.db,
      run: async (turn) => {
        prompts.push(turn.prompt);
        provenances.push(turn.planProvenance);
        return { assistantMessageId: "msg-assistant-approved" };
      },
    },
  );
  assert.equal(prompts.length, 1);
  assert.ok(prompts[0].includes(planText), "批准轮必须拿到计划正文");
  assert.ok(prompts[0].includes("Looks good, proceed."), "批准消息本身仍保留在输入里");
  assert.match(prompts[0], /approved the plan below/i);
  // 降级草案的来源一路带到批准轮。
  assert.deepEqual(provenances, ["deterministic_fallback"]);
  assert.equal(taskTurnFromContext(harness.context())?.status, "completed");
});

test("plan_mode=false never drafts a plan: the normal turn is byte-identical", async () => {
  const harness = fakeDb();
  const prompts: string[] = [];
  await executePublicTaskTurn(
    { ...base, prompt: "规划一次差异表达分析" },
    {
      db: harness.db,
      run: async (turn) => {
        prompts.push(turn.prompt);
        return { assistantMessageId: "msg-assistant-1" };
      },
    },
  );
  assert.deepEqual(prompts, ["规划一次差异表达分析"]);
  assert.equal(harness.messages().length, 0);
  assert.equal(planGateFromContext(harness.context()), null);
});

test("auto_mode keeps its old behaviour: approved gate, one execution turn, no draft", async () => {
  const harness = fakeDb('{"apiPolicy":{"planMode":true,"autoMode":true}}');
  let calls = 0;
  await executePublicTaskTurn(
    { ...base, prompt: "规划并执行差异表达分析" },
    {
      db: harness.db,
      run: async () => {
        calls += 1;
        return { assistantMessageId: "msg-assistant-auto" };
      },
    },
  );
  assert.equal(calls, 1);
  assert.equal(harness.messages().length, 0, "auto_mode 不产生计划草案消息");
  const gate = planGateFromContext(harness.context());
  assert.equal(gate?.status, "approved");
  assert.equal(gate?.plan_message_id, null);
});

test("a draft is a structured plan, not the instruction echoed back", () => {
  const prompt = "规划一次差异表达分析";
  const draft = draftPlanForPrompt(prompt);
  assert.equal(draft.provenance, "catalog_pipeline");
  assert.equal(draft.pipeline?.id, "bulk-rnaseq-v1");
  assert.ok(draft.steps.length >= 3);
  assert.ok(draft.steps.some((step) => step.acceptance.includes("has_column:padj")));
  assert.notEqual(draft.markdown.trim(), prompt);
  assert.match(draft.markdown, /## 步骤/);
  assert.match(draft.markdown, /样本数/);
  assert.match(draft.markdown, /批准后才会运行/);
});

test("no catalog match is labelled as instruction breakdown, not an engine plan", () => {
  const draft = draftPlanForPrompt("帮我看看这个");
  assert.equal(draft.provenance, "instruction_breakdown");
  assert.equal(draft.pipeline, null);
  assert.match(draft.markdown, /指令结构化/);
  assert.match(draft.markdown, /不是引擎排出的工具序列/);
});

test("promptWithApprovedPlan leaves a turn without a plan untouched", () => {
  assert.equal(promptWithApprovedPlan("hi", ""), "hi");
  assert.equal(promptWithApprovedPlan("hi", "   "), "hi");
});
