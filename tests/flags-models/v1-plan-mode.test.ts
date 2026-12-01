import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { createTaskErrorStatus, validateCreateTaskInput } from "../../src/lib/api-keys/task-input";
import {
  approvePlanGate,
  executePublicTaskTurn,
  willParkPlanGate,
  type PublicTaskTurnDb,
} from "../../src/lib/api-keys/task-turn";
import { planAwaitingApproval, taskStatusFromContext } from "../../src/lib/api-keys/public-view";
import { apiModelFromContext, apiSessionFromContext, planGateFromContext, taskPolicyFromContext } from "../../src/lib/api-keys/task-policy";

/**
 * `/api/v1` 收口测试：创建请求的字段契约（互斥 422 / max→premium / 会话级字段）
 * + `plan_mode` 闸门的真实状态机（停住 → `awaiting_approval` → 批准才执行）。
 *
 * `auto_mode` / `disable_fallbacks` 的执行链路在 `tests/api-v1-task-lifecycle.test.ts`
 * 已覆盖（本卡只补了 422 与字段），这里聚焦 **闸门状态**——`awaiting_approval`
 * 是本次新增的唯一公开状态，它必须从 `apiPlanGate.status` 推导，而不是猜。
 */

/** 没有可用模型时计划轮走确定性草案；测试要这个分支，所以先清掉凭据。 */
const LLM_ENV = ["DEEPSEEK_API_KEY", "LLM_API_KEY", "BIOMNI_CUSTOM_API_KEY", "BIOMNI_LLM", "BIOMNI_SOURCE"];
let saved: Record<string, string | undefined> = {};

before(() => {
  saved = {};
  for (const key of LLM_ENV) {
    saved[key] = process.env[key];
    delete process.env[key];
  }
});

after(() => {
  for (const key of LLM_ENV) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

type ConversationRow = { id: string; userId: string; context: string | null; title: string | null; createdAt: Date; projectId: string | null };
type MessageRow = { id: string; conversationId: string; role: string; content: string };

/** 只实现 task-turn 实际用到的那几个方法，够驱动状态机。 */
function makeDb(seed: { id: string; userId: string; context: string | null }) {
  const conversations = new Map<string, ConversationRow>([
    [
      seed.id,
      { id: seed.id, userId: seed.userId, context: seed.context, title: null, createdAt: new Date("2026-11-30T00:00:00Z"), projectId: "p1" },
    ],
  ]);
  const messages: MessageRow[] = [];
  let seq = 0;

  const db = {
    conversation: {
      findFirst: async (args: { where: { id: string; userId: string } }) => {
        const row = conversations.get(args.where.id);
        if (!row || row.userId !== args.where.userId) return null;
        return { id: row.id, context: row.context };
      },
      update: async (args: { where: { id: string }; data: { context: string } }) => {
        const row = conversations.get(args.where.id);
        if (!row) throw new Error("conversation_missing");
        row.context = args.data.context;
        return row;
      },
    },
    message: {
      create: async (args: { data: { conversationId: string; role: string; content: string } }) => {
        const id = `msg_${++seq}`;
        messages.push({ id, conversationId: args.data.conversationId, role: args.data.role, content: args.data.content });
        return { id };
      },
      findFirst: async (args: { where: { id: string; conversationId: string } }) => {
        const row = messages.find((m) => m.id === args.where.id && m.conversationId === args.where.conversationId);
        return row ? { content: row.content } : null;
      },
    },
  };

  return { db: db as unknown as PublicTaskTurnDb, conversations, messages };
}

function contextWith(input: {
  planMode?: boolean;
  autoMode?: boolean;
  disableFallbacks?: boolean;
  gate?: { status: "pending" | "approved"; plan_message_id: string | null };
}): string {
  return JSON.stringify({
    apiPolicy: {
      planMode: input.planMode === true,
      autoMode: input.autoMode === true,
      disableFallbacks: input.disableFallbacks === true,
    },
    ...(input.gate
      ? {
          apiPlanGate: {
            status: input.gate.status,
            plan_message_id: input.gate.plan_message_id,
            created_at: "2026-11-30T00:00:00.000Z",
            plan_provenance: "model",
          },
        }
      : {}),
  });
}

const TURN = {
  conversationId: "c1",
  userId: "u1",
  userMessageId: "um1",
  prompt: "对这些 counts 做差异表达分析",
};

describe("POST /tasks 字段契约", () => {
  it("llm 与 model_profile 同时传是契约冲突 → 422", () => {
    const conflict = validateCreateTaskInput({ project_id: "p1", llm: "gpt-5.6", model_profile: "premium" });
    assert.equal(conflict.ok, false);
    if (!conflict.ok) {
      assert.equal(conflict.error, "model_profile_llm_conflict");
      assert.equal(createTaskErrorStatus(conflict.error), 422);
    }
    // 旧 `model` 档位与二者也互斥：三种写法只能留一种。
    const legacy = validateCreateTaskInput({ project_id: "p1", model: "max", model_profile: "premium" });
    assert.equal(legacy.ok, false);
    if (!legacy.ok) assert.equal(createTaskErrorStatus(legacy.error), 422);
  });

  it("其余字段错误仍是 400，不会被 422 吞掉", () => {
    const bad = validateCreateTaskInput({ project_id: "p1", model_profile: "turbo" });
    assert.equal(bad.ok, false);
    if (!bad.ok) {
      assert.equal(bad.error, "invalid_model_profile");
      assert.equal(createTaskErrorStatus(bad.error), 400);
    }
    const unknown = validateCreateTaskInput({ project_id: "p1", model_tier: "max" });
    assert.equal(unknown.ok, false);
    if (!unknown.ok) assert.equal(unknown.error, "unknown_field");
  });

  it("max → premium 兼容映射（不再回写 max）", () => {
    const mapped = validateCreateTaskInput({ project_id: "p1", model_profile: "max" });
    assert.equal(mapped.ok, true);
    if (mapped.ok) assert.equal(mapped.value.modelProfile, "premium");
    for (const profile of ["standard", "fast", "premium", "adaptive"]) {
      assert.equal(validateCreateTaskInput({ project_id: "p1", model_profile: profile }).ok, true);
    }
  });

  it("会话级字段齐全，缺省值按契约补齐", () => {
    const full = validateCreateTaskInput({
      project_id: "p1",
      agent_swarm: true,
      session_mode: "agent",
      agent_runtime: "a3",
      tool_mode: "code",
      creation_context: "onboarding",
      initial_messages: [{ content: "hi" }],
      submit_initial_message: true,
      attached_files: ["f_1"],
      attached_skills: ["bulk-rnaseq"],
      attached_resources: ["r_1"],
      referenced_tasks: ["t_9"],
    });
    assert.equal(full.ok, true);
    if (!full.ok) return;
    assert.equal(full.value.agentSwarm, true);
    assert.equal(full.value.agentRuntime, "a3");
    assert.equal(full.value.toolMode, "code");
    assert.equal(full.value.creationContext, "onboarding");
    assert.equal(full.value.submitInitialMessage, true);
    assert.deepEqual(full.value.attachedFiles, ["f_1"]);
    assert.deepEqual(full.value.attachedSkills, ["bulk-rnaseq"]);
    assert.deepEqual(full.value.attachedResources, ["r_1"]);
    assert.deepEqual(full.value.referencedTasks, ["t_9"]);

    const defaults = validateCreateTaskInput({ project_id: "p1" });
    assert.equal(defaults.ok, true);
    if (defaults.ok) {
      assert.equal(defaults.value.sessionMode, "agent");
      assert.equal(defaults.value.creationContext, "conversation");
      assert.equal(defaults.value.agentRuntime, null);
      assert.deepEqual(defaults.value.attachedFiles, []);
      assert.equal(defaults.value.autoMode, false);
    }
  });

  it("tool_mode 只属于 a3；submit_initial_message 不能空提交", () => {
    assert.equal(validateCreateTaskInput({ project_id: "p1", agent_runtime: "a2", tool_mode: "code" }).ok, false);
    assert.equal(validateCreateTaskInput({ project_id: "p1", submit_initial_message: true }).ok, false);
    assert.equal(validateCreateTaskInput({ project_id: "p1", agent_runtime: "a2" }).ok, true);
  });
});

describe("会话级字段落库与读回", () => {
  it("apiSession / apiModel 读回：缺省按创建默认值", () => {
    const session = apiSessionFromContext(JSON.stringify({ apiSession: { agentSwarm: true, agentRuntime: "a3" } }));
    assert.equal(session.agentSwarm, true);
    assert.equal(session.agentRuntime, "a3");
    assert.equal(session.sessionMode, "agent");
    assert.deepEqual(session.attachedFiles, []);

    assert.deepEqual(apiModelFromContext(null), { llm: null, modelProfile: null, tier: null });
    assert.equal(apiModelFromContext(JSON.stringify({ apiModel: { llm: "gpt-5.6" } })).llm, "gpt-5.6");
  });
});

describe("plan_mode 闸门状态机", () => {
  it("willParkPlanGate：只 plan 才停，plan+auto 或已批准都不停", () => {
    assert.equal(willParkPlanGate({ policy: taskPolicyFromContext(contextWith({ planMode: true })), context: null }), true);
    assert.equal(
      willParkPlanGate({ policy: taskPolicyFromContext(contextWith({ planMode: true, autoMode: true })), context: null }),
      false,
    );
    assert.equal(
      willParkPlanGate({ policy: taskPolicyFromContext(contextWith({ planMode: true })), context: null, planApproved: true }),
      false,
    );
  });

  it("计划轮：写计划消息 + pending 闸门，任务状态是 awaiting_approval，不跑引擎", async () => {
    const { db, conversations, messages } = makeDb({ id: "c1", userId: "u1", context: contextWith({ planMode: true }) });
    let ran = 0;
    await executePublicTaskTurn(TURN, {
      db,
      run: async () => {
        ran += 1;
        return { assistantMessageId: null };
      },
    });

    assert.equal(ran, 0, "计划轮不得执行引擎");
    const plan = messages.filter((m) => m.role === "assistant");
    assert.equal(plan.length, 1);
    const context = conversations.get("c1")?.context ?? null;
    const gate = planGateFromContext(context);
    assert.equal(gate?.status, "pending");
    assert.equal(gate?.plan_message_id, plan[0].id);
    // 没有可用模型 → 确定性草案，闸门必须如实标注，不能冒充模型计划。
    assert.equal(gate?.plan_provenance, "deterministic_fallback");
    assert.equal(planAwaitingApproval(context), true);
    assert.equal(taskStatusFromContext(context), "awaiting_approval");
  });

  it("disable_fallbacks 下计划轮失败闭合：不写降级草案，状态 failed", async () => {
    const { db, conversations, messages } = makeDb({
      id: "c1",
      userId: "u1",
      context: contextWith({ planMode: true, disableFallbacks: true }),
    });
    process.env.BIOAGENT_MODEL_STANDARD = "deepseek-chat";
    process.env.DEEPSEEK_API_KEY = "test-key";
    try {
      await assert.rejects(
        executePublicTaskTurn(TURN, { db, run: async () => ({ assistantMessageId: null }) }),
        /fallback_disabled/,
      );
    } finally {
      delete process.env.BIOAGENT_MODEL_STANDARD;
      delete process.env.DEEPSEEK_API_KEY;
    }
    assert.equal(messages.filter((m) => m.role === "assistant").length, 0, "不得写降级草案");
    const context = conversations.get("c1")?.context ?? null;
    assert.equal(planGateFromContext(context), null, "不得留下待批闸门");
    assert.equal(taskStatusFromContext(context), "failed");
  });

  it("批准轮：闸门转 approved，计划原文随提示词进引擎，状态回 completed", async () => {
    const { db, conversations, messages } = makeDb({
      id: "c1",
      userId: "u1",
      context: contextWith({ planMode: true, gate: { status: "pending", plan_message_id: null } }),
    });
    const planMessage = await db.message.create({
      data: { conversationId: "c1", role: "assistant", content: "# 计划\n1. [ ] 运行 DESeq2" },
    });
    conversations.set("c1", {
      ...conversations.get("c1")!,
      context: contextWith({ planMode: true, gate: { status: "pending", plan_message_id: planMessage.id } }),
    });
    // 消息路由在派发前就把闸门置为 approved。
    assert.equal(await approvePlanGate(db, { conversationId: "c1", userId: "u1" }), true);

    let prompt = "";
    await executePublicTaskTurn(
      { ...TURN, prompt: "批准，开始执行", planApproved: true },
      {
        db,
        run: async (input) => {
          prompt = input.prompt;
          return { assistantMessageId: "msg_done" };
        },
      },
    );

    assert.ok(prompt.includes("运行 DESeq2"), "批准轮应带计划原文");
    assert.ok(prompt.includes("批准，开始执行"), "批准轮应保留调用方的补充说明");
    const context = conversations.get("c1")?.context ?? null;
    assert.equal(planGateFromContext(context)?.status, "approved");
    assert.equal(taskStatusFromContext(context), "completed");
    assert.equal(messages.filter((m) => m.role === "assistant").length, 1, "批准轮不应再写一份计划");
  });
});
