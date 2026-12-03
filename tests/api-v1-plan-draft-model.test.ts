/**
 * `plan_mode` 草案：模型撰写为主，确定性派生为显式降级（2026-11-28）。
 *
 * 这里钉住的不是「计划写得好不好」，而是四件可验证的事：
 *   1. 有模型时，持久化的助手消息正文就是模型输出（外加一行来源标注），
 *      闸门 `plan_provenance === "model"`，`GET /messages/{id}` 读得回；
 *   2. 模型 5xx / 空回 / 超短回 → 显式降级为确定性草案并标注
 *      `plan_provenance === "deterministic_fallback"`；
 *   3. `disable_fallbacks` 下不许降级：抛 `FallbackDisabledError`；
 *   4. 批准轮仍以 6000 字符为上限把草案正文喂给引擎，来源随行进入 trace。
 *
 * 模型端点由本进程的 fetch 拦截器提供，不发真实请求。
 */
import "./support/owned-db-env";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import { resolve } from "node:path";
import { PrismaClient } from "@prisma/client";
import { ownedDbDir } from "./support/owned-db-env";
import { assemblePlanDraft, draftPlanForPrompt } from "../src/lib/api-keys/plan-draft";
import { FallbackDisabledError } from "../src/lib/agent/fail-closed";
import {
  executePublicTaskTurn,
  promptWithApprovedPlan,
  type PublicTaskTurnInput,
} from "../src/lib/api-keys/task-turn";

process.env.NODE_ENV = "test";
process.env.BIOMNI_TEST_MODE = "1";
process.env.BIOMNI_CONTROL_PROXY = "0";
process.env.BIOMNI_CHAT_LLM = "0";
process.env.BIOMNI_AGENT_PIPELINES = "";
process.env.HPC_ADAPTER = "mock";
process.env.BIOMNI_MAINTENANCE = "0";
delete process.env.BIOMNI_AGENT_PROTOCOL;
delete process.env.BIOMNI_A1_KERNEL;
delete process.env.BIOMNI_A1_KERNEL_URL;
delete process.env.BIOMNI_A1_KERNEL_TOKEN;
delete process.env.BIOMNI_A1_CHAT_URL;
delete process.env.BIOMNI_A1_CHAT_TOKEN;

const OWNER = "u-plan-model-owner";
const PROJECT = "p-plan-model";

const MODEL_BASE = "http://127.0.0.1:59991/v1";
const MODEL_MD = [
  "# 差异表达分析计划",
  "",
  "## 目标",
  "识别两组样本之间的差异表达基因，并给出可复核的候选清单。",
  "",
  "## 步骤",
  "1. **输入与设计校验**",
  "   - 做什么：核对表达矩阵、分组表与样本数。",
  "   - 验收标准：样本与分组一一对应，无缺失分组。",
  "2. **运行差异表达**",
  "   - 做什么：按目录参数执行差异表达分析。",
  "   - 验收标准：输出差异基因表与统计摘要。",
  "3. **产物验收**",
  "   - 做什么：逐项核对交付产物与阈值说明。",
  "   - 验收标准：产物齐全且阈值可追溯。",
  "",
  "## 风险与待确认",
  "- 输入文件尚未提供，执行前需要调用方补齐。",
  "",
  "## 预期产物",
  "- 差异基因表",
  "- 分析报告",
].join("\n");

const realFetch = globalThis.fetch;
let modelHandler: (url: string, init?: RequestInit) => Promise<Response>;
const modelRequests: Array<{ url: string; body: Record<string, unknown> }> = [];

function modelReply(content: string): Response {
  return new Response(
    JSON.stringify({ choices: [{ message: { role: "assistant", content } }], usage: { total_tokens: 64 } }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

function failReply(status: number): Response {
  return new Response(JSON.stringify({ error: { message: "boom" } }), {
    status,
    headers: { "content-type": "application/json" },
  });
}

globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (url.endsWith("/chat/completions")) {
    const raw = typeof init?.body === "string" ? init.body : "{}";
    let body: Record<string, unknown> = {};
    try {
      body = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      /* keep empty; the assertion below will still see no tools */
    }
    modelRequests.push({ url, body });
    return modelHandler(url, init);
  }
  return realFetch(input as RequestInfo, init);
}) as typeof fetch;

let prisma: PrismaClient;
let apiKey = "";
let tasksRoute: typeof import("../src/app/api/v1/experimental/tasks/route");
let taskRoute: typeof import("../src/app/api/v1/experimental/tasks/[id]/route");
let messageRoute: typeof import("../src/app/api/v1/experimental/tasks/[id]/messages/[messageId]/route");

function request(url: string, init: { method?: string; body?: unknown } = {}): Request {
  const headers = new Headers({ authorization: `Bearer ${apiKey}` });
  if (init.body !== undefined) headers.set("content-type", "application/json");
  return new Request("http://localhost" + url, {
    method: init.method ?? "GET",
    headers,
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
  });
}

function params<T extends Record<string, string>>(value: T) {
  return { params: Promise.resolve(value) };
}

async function json<T>(response: Response): Promise<T> {
  return (await response.json()) as T;
}

async function createTask(body: Record<string, unknown>): Promise<{ id: string; status: string }> {
  const response = await tasksRoute.POST(
    request("/api/v1/experimental/tasks", { method: "POST", body: { project_id: PROJECT, ...body } }),
  );
  assert.equal(response.status, 201, await response.clone().text());
  return (await response.json()) as { id: string; status: string };
}

type Gate = { status: string; plan_message_id: string | null; plan_provenance?: string };

async function waitForGate(id: string, timeoutMs = 10_000): Promise<Gate | null> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const row = await prisma.conversation.findUniqueOrThrow({ where: { id }, select: { context: true } });
    const gate = (JSON.parse(row.context || "{}") as { apiPlanGate?: Gate }).apiPlanGate;
    if (gate) return gate;
    await new Promise((done) => setTimeout(done, 25));
  }
  return null;
}

/** Every model credential goes away so the fallback path is deterministic. */
function clearModelEnv() {
  for (const key of Object.keys(process.env)) {
    if (/^(BIOMNI_LLM|BIOMNI_SOURCE|BIOMNI_CUSTOM_|LLM_|DEEPSEEK_|OPENAI_|ANTHROPIC_|BIOAGENT_MODEL_)/.test(key)) {
      delete process.env[key];
    }
  }
}

before(async () => {
  execFileSync(
    process.execPath,
    [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate", "--accept-data-loss"],
    { env: { ...process.env }, stdio: "pipe" },
  );
  clearModelEnv();
  Object.assign(process.env, {
    BIOMNI_SOURCE: "openai",
    BIOMNI_LLM_MODEL: "plan-model-under-test",
    BIOMNI_CUSTOM_BASE_URL: MODEL_BASE,
    BIOMNI_CUSTOM_API_KEY: "plan-model-test-key",
  });
  prisma = new PrismaClient();
  await prisma.user.create({
    data: {
      id: OWNER,
      nickname: OWNER,
      orgName: "plan-model",
      phone: "13900008201",
      wallet: { create: { availableFen: 50_000, frozenFen: 0 } },
    },
  });
  await prisma.project.create({ data: { id: PROJECT, userId: OWNER, name: "plan-model" } });
  const { generateApiKey } = await import("../src/lib/api-keys/key");
  const key = generateApiKey();
  apiKey = key.plaintext;
  await prisma.apiKey.create({
    data: {
      userId: OWNER,
      name: "plan-model",
      prefix: key.prefix,
      keyHash: key.keyHash,
      scopes: "tasks:read tasks:write projects:read projects:write",
    },
  });
  tasksRoute = await import("../src/app/api/v1/experimental/tasks/route");
  taskRoute = await import("../src/app/api/v1/experimental/tasks/[id]/route");
  messageRoute = await import("../src/app/api/v1/experimental/tasks/[id]/messages/[messageId]/route");
});

after(async () => {
  globalThis.fetch = realFetch;
  await prisma?.$disconnect().catch(() => undefined);
  try {
    rmSync(ownedDbDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {
    /* OS reclaims */
  }
});

describe("plan_mode 草案：模型撰写", () => {
  it("模型输出即草案正文，plan_provenance=model，GET /messages/{id} 读得回", async () => {
    modelRequests.length = 0;
    modelHandler = async () => modelReply(MODEL_MD);
    const task = await createTask({
      title: "plan-model",
      plan_mode: true,
      initial_messages: [{ role: "user", content: "规划一次差异表达分析" }],
    });

    const gate = await waitForGate(task.id);
    assert.equal(gate?.status, "pending");
    assert.equal(gate?.plan_provenance, "model");
    assert.equal(typeof gate?.plan_message_id, "string");

    // 只发一次模型请求，且不携带任何工具。
    assert.equal(modelRequests.length, 1, "计划轮只应调用一次模型");
    assert.equal(modelRequests[0].body.tools, undefined, "计划轮不允许传 tools");
    assert.equal(modelRequests[0].body.tool_choice, undefined);
    assert.ok(Number(modelRequests[0].body.max_tokens) <= 4096, "max_tokens 必须有上限");
    assert.ok(Number(modelRequests[0].body.temperature) < 1, "计划轮温度要低");

    const expected = assemblePlanDraft({ markdown: MODEL_MD, provenance: "model" });
    const row = await prisma.message.findFirstOrThrow({ where: { id: gate!.plan_message_id! } });
    assert.equal(row.role, "assistant");
    assert.equal(row.content, expected.markdown);
    assert.match(row.content, /草案由模型生成/);
    assert.ok(row.content.endsWith(MODEL_MD), "模型正文原样保留，不被确定性步骤污染");
    assert.ok(row.content.length <= 6_000);

    const read = await json<{ content: Array<{ type: string; text?: string }> }>(
      await messageRoute.GET(
        request(`/api/v1/experimental/tasks/${task.id}/messages/${row.id}`),
        params({ id: task.id, messageId: row.id }),
      ),
    );
    assert.equal(read.content[0].text, expected.markdown);

    // 计划轮不执行：仍然只有这一条助手消息，任务处于 awaiting_approval（A05 读模型）。
    assert.equal(await prisma.message.count({ where: { conversationId: task.id, role: "assistant" } }), 1);
    const parked = await json<{ status: string }>(
      await taskRoute.GET(request(`/api/v1/experimental/tasks/${task.id}`), params({ id: task.id })),
    );
    assert.equal(parked.status, "awaiting_approval");
  });

  it("模型 500 → 降级为确定性草案并标注 deterministic_fallback", async () => {
    modelHandler = async () => failReply(500);
    const prompt = "规划一次差异表达分析";
    const task = await createTask({
      title: "plan-model-500",
      plan_mode: true,
      initial_messages: [{ role: "user", content: prompt }],
    });

    const gate = await waitForGate(task.id);
    assert.equal(gate?.status, "pending");
    assert.equal(gate?.plan_provenance, "deterministic_fallback");
    const row = await prisma.message.findFirstOrThrow({ where: { id: gate!.plan_message_id! } });
    assert.equal(row.content, draftPlanForPrompt(prompt).markdown);
    assert.match(row.content, /确定性派生/);
    assert.doesNotMatch(row.content, /草案由模型生成/);
  });

  it("模型只回超短正文（<40 字符）→ 判失败并降级", async () => {
    modelHandler = async () => modelReply("好的，我来规划。");
    const task = await createTask({
      title: "plan-model-short",
      plan_mode: true,
      initial_messages: [{ role: "user", content: "规划一次差异表达分析" }],
    });

    const gate = await waitForGate(task.id);
    assert.equal(gate?.plan_provenance, "deterministic_fallback");
    const row = await prisma.message.findFirstOrThrow({ where: { id: gate!.plan_message_id! } });
    assert.doesNotMatch(row.content, /好的，我来规划。/);
    assert.match(row.content, /确定性派生/);
  });
});

describe("plan_mode 草案：disable_fallbacks 下不许降级", () => {
  it("模型 500 + disable_fallbacks → 抛 FallbackDisabledError，任务记失败", async () => {
    modelHandler = async () => failReply(500);
    const conversation = await prisma.conversation.create({
      data: {
        userId: OWNER,
        projectId: PROJECT,
        title: "plan-no-fallback",
        context: JSON.stringify({ apiPolicy: { planMode: true, autoMode: false, disableFallbacks: true } }),
      },
      select: { id: true },
    });

    await assert.rejects(
      executePublicTaskTurn(
        {
          conversationId: conversation.id,
          userId: OWNER,
          userMessageId: "msg-plan-refused",
          prompt: "规划一次差异表达分析",
          policy: { planMode: true, autoMode: false, disableFallbacks: true },
        },
        { db: prisma },
      ),
      (error: unknown) => {
        assert.ok(error instanceof FallbackDisabledError, "必须是 FallbackDisabledError");
        assert.equal((error as Error).name, "FallbackDisabledError");
        assert.equal((error as Error).message, "fallback_disabled");
        return true;
      },
    );

    assert.equal(
      await prisma.message.count({ where: { conversationId: conversation.id, role: "assistant" } }),
      0,
      "拒绝降级时不能落一份确定性草案",
    );
    const row = await prisma.conversation.findUniqueOrThrow({ where: { id: conversation.id }, select: { context: true } });
    const turn = (JSON.parse(row.context) as { apiTurn?: { status: string; error?: string } }).apiTurn;
    assert.equal(turn?.status, "failed");
    assert.equal(turn?.error, "fallback_disabled");
  });
});

describe("批准轮：草案正文作为输入，6000 字符上限不变", () => {
  it("7000+ 字符草案被截到 6000，来源随行进入批准轮", async () => {
    const longPlan = Array.from({ length: 900 }, (_, index) => `- 步骤 ${String(index).padStart(3, "0")} 的验收说明`).join("\n");
    assert.ok(longPlan.length > 7_000);
    const conversation = await prisma.conversation.create({
      data: { userId: OWNER, projectId: PROJECT, title: "plan-long" },
      select: { id: true },
    });
    const planMessage = await prisma.message.create({
      data: { conversationId: conversation.id, role: "assistant", content: longPlan },
      select: { id: true },
    });
    await prisma.conversation.update({
      where: { id: conversation.id },
      data: {
        context: JSON.stringify({
          apiPolicy: { planMode: true, autoMode: false, disableFallbacks: false },
          apiPlanGate: {
            status: "approved",
            created_at: new Date().toISOString(),
            plan_message_id: planMessage.id,
            plan_provenance: "model",
            approved_at: new Date().toISOString(),
          },
        }),
      },
    });

    const captured: PublicTaskTurnInput[] = [];
    await executePublicTaskTurn(
      {
        conversationId: conversation.id,
        userId: OWNER,
        userMessageId: "msg-approve",
        prompt: "Approved.",
        planApproved: true,
      },
      {
        db: prisma,
        run: async (turn) => {
          captured.push(turn);
          return { assistantMessageId: null };
        },
      },
    );

    assert.equal(captured.length, 1);
    assert.equal(captured[0].planProvenance, "model");
    const approved = captured[0].prompt;
    assert.equal(approved, promptWithApprovedPlan("Approved.", longPlan.slice(0, 6_000)));
    // 草案部分被截到 6000；包装文案（少量固定字符）不计入这个上限。
    assert.ok(approved.includes(longPlan.slice(0, 6_000)));
    assert.ok(!approved.includes(longPlan.slice(0, 6_001)));
    // 包装文案随调用方消息长度变化，所以用**同一条**批准消息算允许的额外字符。
    const wrapper = promptWithApprovedPlan("Approved.", "P").length - 1;
    assert.ok(approved.length <= 6_000 + wrapper);
  });

  it("旧 gate 没有 plan_provenance 时按 deterministic_fallback 处理", async () => {
    const conversation = await prisma.conversation.create({
      data: { userId: OWNER, projectId: PROJECT, title: "plan-legacy-gate" },
      select: { id: true },
    });
    const planMessage = await prisma.message.create({
      data: { conversationId: conversation.id, role: "assistant", content: "旧版草案正文，长度足以作为批准轮的输入。" },
      select: { id: true },
    });
    await prisma.conversation.update({
      where: { id: conversation.id },
      data: {
        context: JSON.stringify({
          apiPolicy: { planMode: true, autoMode: false, disableFallbacks: false },
          apiPlanGate: {
            status: "approved",
            created_at: new Date().toISOString(),
            plan_message_id: planMessage.id,
          },
        }),
      },
    });

    let seen: string | undefined;
    await executePublicTaskTurn(
      {
        conversationId: conversation.id,
        userId: OWNER,
        userMessageId: "msg-approve-legacy",
        prompt: "Approved.",
        planApproved: true,
      },
      {
        db: prisma,
        run: async (turn) => {
          seen = turn.planProvenance;
          return { assistantMessageId: null };
        },
      },
    );
    assert.equal(seen, "deterministic_fallback");
  });
});
