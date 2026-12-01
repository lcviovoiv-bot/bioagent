/**
 * 公开任务 API（/api/v1/experimental/tasks）验收：第 1–5 项（能力落地后）。
 *
 * 这份测试只钉「现在真实发生的行为」：
 *   1. 追问携带 `file_ids` / `skill`：文件进入本轮附件、技能按目录解析并执行；
 *   2. 任务详情返回契约的 `reviews` 与 `error`；
 *   3. 复核是写后读回：任务级 `reviews` 与消息正文都能读到复核结果；
 *   4. 消息块类型化：`tool_use` / `tool_result`、`status`、`input` 都从落库的事件流投影；
 *   5. `plan_mode` / `auto_mode` / `disable_fallbacks` 真正作用到执行链路。
 *
 * 契约来源：docs/biomni-rebuild/biomni-full-audit-20261107/openapi.json（Task /
 * SendMessageRequest / Message / TaskScientificReview）与
 * docs/biomni-parity/API-V1-ACCEPTANCE-20261126.md。
 */
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { PrismaClient } from "@prisma/client";
import { deploymentSkills } from "../src/lib/api-keys/skills";
import { appendReviewContext, settleReviewContext } from "../src/lib/api-keys/public-view";
import { taskPolicyFromContext } from "../src/lib/api-keys/task-policy";

const directory = mkdtempSync(join(tmpdir(), "api-v1-lifecycle-"));
const dbFile = join(directory, "lifecycle.db");
process.env.NODE_ENV = "test";
process.env.BIOMNI_TEST_MODE = "1";
process.env.BIOMNI_CONTROL_PROXY = "0";
process.env.DATABASE_URL = "file:" + dbFile.replaceAll("\\", "/");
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

const OWNER = "u-lifecycle-owner";
const PROJECT = "p-lifecycle";

let prisma: PrismaClient;
let apiKey = "";
let tasksRoute: typeof import("../src/app/api/v1/experimental/tasks/route");
let taskRoute: typeof import("../src/app/api/v1/experimental/tasks/[id]/route");
let messagesRoute: typeof import("../src/app/api/v1/experimental/tasks/[id]/messages/route");
let messageRoute: typeof import("../src/app/api/v1/experimental/tasks/[id]/messages/[messageId]/route");
let reviewRoute: typeof import("../src/app/api/v1/experimental/tasks/[id]/review/route");
let resultsRoute: typeof import("../src/app/api/v1/experimental/tasks/[id]/results/route");
let downloadRoute: typeof import("../src/app/api/v1/experimental/tasks/[id]/results/[resultId]/download/route");
let contentRoute: typeof import("../src/app/api/v1/experimental/files/[fileId]/content/route");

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
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  return (await response.json()) as T;
}

async function createTask(body: Record<string, unknown>): Promise<{ id: string; status: string }> {
  const response = await tasksRoute.POST(
    request("/api/v1/experimental/tasks", { method: "POST", body: { project_id: PROJECT, ...body } }),
  );
  assert.equal(response.status, 201, await response.clone().text());
  return (await response.json()) as { id: string; status: string };
}

async function waitForTerminal(id: string, timeoutMs = 20_000): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  let status = "running";
  while (Date.now() < deadline) {
    const response = await taskRoute.GET(request(`/api/v1/experimental/tasks/${id}`), params({ id }));
    assert.equal(response.status, 200, await response.clone().text());
    status = ((await response.json()) as { status: string }).status;
    if (status === "completed" || status === "failed" || status === "cancelled") return status;
    await new Promise((done) => setTimeout(done, 50));
  }
  return status;
}

type ReviewEntry = {
  type: string;
  status: string;
  created_at: string;
  message_id: string | null;
  error_message: string | null;
};

type TaskBody = {
  id: string;
  status: string;
  error: { type: string; code: string; message: string } | null;
  reviews: ReviewEntry[];
};

type MessageBody = {
  id: string;
  role: string;
  status?: string | null;
  started_at?: string;
  completed_at?: string;
  input?: { user_message_id: string | null; file_ids: string[] };
  content: Array<{ type: string; text?: string }>;
};

type TaskContext = {
  model?: string;
  apiTurn?: { status: string; error?: string };
  apiPolicy?: { planMode: boolean; autoMode: boolean; disableFallbacks: boolean };
  apiPlanGate?: { status: string; approved_at?: string; plan_message_id: string | null; plan_provenance?: string };
};

async function contextOf(id: string): Promise<TaskContext> {
  const row = await prisma.conversation.findUniqueOrThrow({ where: { id }, select: { context: true } });
  return JSON.parse(row.context || "{}") as TaskContext;
}

/** The plan gate is written by the detached dispatch; poll it like a caller would. */
async function waitForGate(id: string, timeoutMs = 10_000): Promise<TaskContext["apiPlanGate"] | null> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const gate = (await contextOf(id)).apiPlanGate;
    if (gate) return gate;
    await new Promise((done) => setTimeout(done, 25));
  }
  return null;
}

async function latestAssistant(id: string) {
  return prisma.message.findFirstOrThrow({
    where: { conversationId: id, role: "assistant" },
    orderBy: { createdAt: "desc" },
  });
}

/** Remove every model credential so preconditions are deterministic. */
function clearModelEnv() {
  for (const key of Object.keys(process.env)) {
    if (/^(BIOMNI_LLM|BIOMNI_SOURCE|BIOMNI_CUSTOM_|LLM_|DEEPSEEK_|OPENAI_|ANTHROPIC_|BIOAGENT_MODEL_)/.test(key)) {
      delete process.env[key];
    }
  }
}

before(async () => {
  new DatabaseSync(dbFile).close();
  execFileSync(
    process.execPath,
    [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate", "--accept-data-loss"],
    { env: { ...process.env }, stdio: "pipe" },
  );
  clearModelEnv();
  prisma = new PrismaClient();
  await prisma.user.create({
    data: {
      id: OWNER,
      nickname: OWNER,
      orgName: "lifecycle",
      phone: "13900008101",
      wallet: { create: { availableFen: 50_000, frozenFen: 0 } },
    },
  });
  await prisma.project.create({ data: { id: PROJECT, userId: OWNER, name: "lifecycle" } });
  const { generateApiKey } = await import("../src/lib/api-keys/key");
  const key = generateApiKey();
  apiKey = key.plaintext;
  await prisma.apiKey.create({
    data: {
      userId: OWNER,
      name: "lifecycle",
      prefix: key.prefix,
      keyHash: key.keyHash,
      scopes: "tasks:read tasks:write projects:read projects:write",
    },
  });
  tasksRoute = await import("../src/app/api/v1/experimental/tasks/route");
  taskRoute = await import("../src/app/api/v1/experimental/tasks/[id]/route");
  messagesRoute = await import("../src/app/api/v1/experimental/tasks/[id]/messages/route");
  messageRoute = await import("../src/app/api/v1/experimental/tasks/[id]/messages/[messageId]/route");
  reviewRoute = await import("../src/app/api/v1/experimental/tasks/[id]/review/route");
  resultsRoute = await import("../src/app/api/v1/experimental/tasks/[id]/results/route");
  downloadRoute = await import("../src/app/api/v1/experimental/tasks/[id]/results/[resultId]/download/route");
  contentRoute = await import("../src/app/api/v1/experimental/files/[fileId]/content/route");
});

after(async () => {
  await prisma?.$disconnect().catch(() => undefined);
  try { rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* OS reclaims */ }
  try { rmSync(join(process.cwd(), "blobs", OWNER), { recursive: true, force: true }); } catch { /* ignore */ }
});

describe("1. 追问携带 file_ids / skill", () => {
  it("file_ids 真的进入本轮附件：input.file_ids 读得回来，文件行不被丢弃", async () => {
    const task = await createTask({ title: "follow-up-files" });
    const file = await prisma.projectFile.create({
      data: {
        projectId: PROJECT,
        kind: "input",
        name: "variants.vcf",
        relPath: `${OWNER}/${PROJECT}/in/variants.vcf`,
        mime: "text/plain",
        size: BigInt(128),
        uploadMethod: "direct",
      },
    });

    const response = await messagesRoute.POST(
      request(`/api/v1/experimental/tasks/${task.id}/messages`, {
        method: "POST",
        body: { content: "看图", file_ids: [file.id] },
      }),
      params({ id: task.id }),
    );
    assert.equal(response.status, 200, await response.clone().text());
    assert.equal(await waitForTerminal(task.id), "completed");

    const assistant = await latestAssistant(task.id);
    const single = await json<{ input: { user_message_id: string; file_ids: string[] }; status: string }>(
      await messageRoute.GET(
        request(`/api/v1/experimental/tasks/${task.id}/messages/${assistant.id}`),
        params({ id: task.id, messageId: assistant.id }),
      ),
    );
    const userMessage = await prisma.message.findFirstOrThrow({
      where: { conversationId: task.id, role: "user" },
      orderBy: { createdAt: "desc" },
    });
    assert.deepEqual(single.input, { user_message_id: userMessage.id, file_ids: [file.id] });
    assert.equal(single.status, "completed");
  });

  it("读不到的文件按契约被跳过：消息照常发送，附件清单里没有它", async () => {
    const task = await createTask({ title: "follow-up-skip" });
    const response = await messagesRoute.POST(
      request(`/api/v1/experimental/tasks/${task.id}/messages`, {
        method: "POST",
        body: { content: "看图", file_ids: ["file_does_not_exist"] },
      }),
      params({ id: task.id }),
    );
    assert.equal(response.status, 200, await response.clone().text());
    assert.equal(await waitForTerminal(task.id), "completed");

    const assistant = await latestAssistant(task.id);
    const single = await json<{ input: { file_ids: string[] } }>(
      await messageRoute.GET(
        request(`/api/v1/experimental/tasks/${task.id}/messages/${assistant.id}`),
        params({ id: task.id, messageId: assistant.id }),
      ),
    );
    assert.deepEqual(single.input.file_ids, []);
  });

  it("skill 按目录解析并真正进入引擎（会话记录该技能）", async () => {
    const skill = deploymentSkills()[0];
    assert.ok(skill, "官方技能目录不能为空");
    const task = await createTask({ title: "follow-up-skill" });
    const response = await messagesRoute.POST(
      request(`/api/v1/experimental/tasks/${task.id}/messages`, {
        method: "POST",
        body: { content: "跑技能", skill: skill.id },
      }),
      params({ id: task.id }),
    );
    assert.equal(response.status, 200, await response.clone().text());
    assert.equal(await waitForTerminal(task.id), "completed");

    const conversation = await prisma.conversation.findUniqueOrThrow({
      where: { id: task.id },
      select: { skill: true },
    });
    assert.equal(conversation.skill, skill.id);
  });

  it("未知 skill 按契约 404 skill_not_found，不静默降级成普通消息", async () => {
    const task = await createTask({ title: "follow-up-bad-skill" });
    const response = await messagesRoute.POST(
      request(`/api/v1/experimental/tasks/${task.id}/messages`, {
        method: "POST",
        body: { content: "跑技能", skill: "no-such-skill" },
      }),
      params({ id: task.id }),
    );
    assert.equal(response.status, 404);
    assert.equal((await json<{ error: { code: string } }>(response)).error.code, "skill_not_found");
  });

  it("纯 content 仍然接受，字符串与 text 块数组都会归一成一条用户消息", async () => {
    const task = await createTask({ title: "plain" });
    const response = await messagesRoute.POST(
      request(`/api/v1/experimental/tasks/${task.id}/messages`, {
        method: "POST",
        body: { content: [{ type: "text", text: "第一段" }, { type: "text", text: "第二段" }] },
      }),
      params({ id: task.id }),
    );
    assert.equal(response.status, 200, await response.clone().text());
    const body = await json<{ user_message: { content: { type: string; text: string }[] } }>(response);
    assert.deepEqual(body.user_message.content, [{ type: "text", text: "第一段\n第二段" }]);
    assert.equal(await waitForTerminal(task.id), "completed");
  });
});

describe("2. 任务详情的 reviews 与 error", () => {
  it("Task 带 reviews（空数组）与 error（null），其余字段保持契约形状", async () => {
    const task = await createTask({ title: "shape" });
    const response = await taskRoute.GET(request(`/api/v1/experimental/tasks/${task.id}`), params({ id: task.id }));
    const view = await json<Record<string, unknown>>(response);
    assert.deepEqual(Object.keys(view).sort(), [
      "created_at", "error", "id", "platform", "project_id", "reviews", "status", "title", "type",
    ]);
    assert.deepEqual(view.reviews, []);
    assert.equal(view.error, null);
  });

  it("失败的 turn 投影出 error 对象（稳定 code，不回显原始异常文本）", async () => {
    const task = await createTask({ title: "failed" });
    await prisma.conversation.update({
      where: { id: task.id },
      data: {
        context: JSON.stringify({
          apiTurn: { status: "failed", startedAt: new Date().toISOString(), error: "provider_rejected" },
        }),
      },
    });
    const view = await json<TaskBody>(
      await taskRoute.GET(request(`/api/v1/experimental/tasks/${task.id}`), params({ id: task.id })),
    );
    assert.equal(view.status, "failed");
    assert.deepEqual(view.error, {
      type: "invalid_request_error",
      code: "provider_rejected",
      message: "provider_rejected",
    });
  });

  it("reviews 读回任务级复核台账（status / created_at / message_id / error_message）", async () => {
    const task = await createTask({ title: "review-list" });
    await prisma.conversation.update({
      where: { id: task.id },
      data: {
        context: appendReviewContext(
          JSON.stringify({}),
          {
            id: "rev_test",
            type: "scientific_review",
            status: "running",
            created_at: "2026-11-27T10:00:00.000Z",
            message_id: null,
            error_message: null,
          },
        ),
      },
    });
    const running = await json<TaskBody>(
      await taskRoute.GET(request(`/api/v1/experimental/tasks/${task.id}`), params({ id: task.id })),
    );
    assert.deepEqual(running.reviews, [
      {
        type: "scientific_review",
        status: "running",
        created_at: "2026-11-27T10:00:00.000Z",
        message_id: null,
        error_message: null,
      },
    ]);

    const row = await prisma.conversation.findUniqueOrThrow({ where: { id: task.id }, select: { context: true } });
    await prisma.conversation.update({
      where: { id: task.id },
      data: {
        context: settleReviewContext(row.context, { id: "rev_test", status: "failed", errorMessage: "review_model_failed" }),
      },
    });
    const failed = await json<TaskBody>(
      await taskRoute.GET(request(`/api/v1/experimental/tasks/${task.id}`), params({ id: task.id })),
    );
    assert.deepEqual(failed.reviews, [
      {
        type: "scientific_review",
        status: "failed",
        created_at: "2026-11-27T10:00:00.000Z",
        message_id: null,
        error_message: "review_model_failed",
      },
    ]);
  });
});

describe("3. 复核的写后读回", () => {
  it("running 中的复核：再调一次返回 running 而不是重开一个（也不撞模型前置）", async () => {
    const task = await createTask({ title: "review-running", initial_messages: [{ role: "user", content: "分析这些数据" }] });
    assert.equal(await waitForTerminal(task.id), "completed");
    const row = await prisma.conversation.findUniqueOrThrow({ where: { id: task.id }, select: { context: true } });
    await prisma.conversation.update({
      where: { id: task.id },
      data: {
        context: appendReviewContext(row.context, {
          id: "rev_running",
          type: "scientific_review",
          status: "running",
          created_at: "2026-11-27T10:00:00.000Z",
          message_id: null,
          error_message: null,
        }),
      },
    });

    const response = await reviewRoute.POST(
      request(`/api/v1/experimental/tasks/${task.id}/review`, { method: "POST" }),
      params({ id: task.id }),
    );
    assert.equal(response.status, 200, await response.clone().text());
    assert.deepEqual(await json(response), { type: "task_review", id: task.id, status: "running" });
    // 没有第二个 running 条目。
    const after = await json<TaskBody>(
      await taskRoute.GET(request(`/api/v1/experimental/tasks/${task.id}`), params({ id: task.id })),
    );
    assert.equal(after.reviews.length, 1);
  });

  it("没有材料时同步拒绝 422 review_material_missing（ack 不吞前置错误）", async () => {
    const task = await createTask({ title: "empty" });
    const response = await reviewRoute.POST(
      request(`/api/v1/experimental/tasks/${task.id}/review`, { method: "POST" }),
      params({ id: task.id }),
    );
    assert.equal(response.status, 422);
    assert.equal((await json<{ error: { code: string } }>(response)).error.code, "review_material_missing");
  });

  it("模型未配置时同步拒绝 503 review_model_unavailable", async () => {
    const task = await createTask({ title: "no-model", initial_messages: [{ role: "user", content: "分析这些数据" }] });
    assert.equal(await waitForTerminal(task.id), "completed");
    clearModelEnv();
    const response = await reviewRoute.POST(
      request(`/api/v1/experimental/tasks/${task.id}/review`, { method: "POST" }),
      params({ id: task.id }),
    );
    assert.equal(response.status, 503);
    assert.equal((await json<{ error: { code: string } }>(response)).error.code, "review_model_unavailable");
  });

  it("复核完成后：任务 reviews 与消息正文都读得回同一条结果", async () => {
    const task = await createTask({ title: "review-read", initial_messages: [{ role: "user", content: "分析这些数据" }] });
    assert.equal(await waitForTerminal(task.id), "completed");
    const reviewed = await latestAssistant(task.id);
    const review = { approach: ["分组合理"], materials: ["原始 CSV 可追溯"], hallucinations: [], limitations: ["缺重复实验"] };

    // 后台复核落库的真实形状：消息 payload.scienceReview + 任务级台账 done。
    const message = await prisma.message.findUniqueOrThrow({ where: { id: reviewed.id } });
    await prisma.message.update({
      where: { id: reviewed.id },
      data: { payload: JSON.stringify({ ...JSON.parse(message.payload || "{}"), scienceReview: review }) },
    });
    const row = await prisma.conversation.findUniqueOrThrow({ where: { id: task.id }, select: { context: true } });
    await prisma.conversation.update({
      where: { id: task.id },
      data: {
        context: settleReviewContext(
          appendReviewContext(row.context, {
            id: "rev_done",
            type: "scientific_review",
            status: "running",
            created_at: "2026-11-27T10:00:00.000Z",
            message_id: null,
            error_message: null,
          }),
          { id: "rev_done", status: "done", messageId: reviewed.id },
        ),
      },
    });

    const taskView = await json<TaskBody>(
      await taskRoute.GET(request(`/api/v1/experimental/tasks/${task.id}`), params({ id: task.id })),
    );
    assert.deepEqual(taskView.reviews, [
      {
        type: "scientific_review",
        status: "done",
        created_at: "2026-11-27T10:00:00.000Z",
        message_id: reviewed.id,
        error_message: null,
      },
    ]);

    const single = await json<{ content: Array<{ type: string; text?: string }> }>(
      await messageRoute.GET(
        request(`/api/v1/experimental/tasks/${task.id}/messages/${reviewed.id}`),
        params({ id: task.id, messageId: reviewed.id }),
      ),
    );
    const text = single.content.filter((block) => block.type === "text").map((block) => block.text ?? "").join("\n");
    assert.match(text, /^Scientific review/m);
    assert.match(text, /- 分组合理/);
    assert.match(text, /- 缺重复实验/);
  });
});

describe("4. 消息块类型化", () => {
  it("每条消息都有 status；助手消息还带 started_at / completed_at 与 input", async () => {
    const task = await createTask({ title: "blocks", initial_messages: [{ role: "user", content: "列出文件" }] });
    assert.equal(await waitForTerminal(task.id), "completed");

    const list = await json<{ data: MessageBody[] }>(
      await messagesRoute.GET(request(`/api/v1/experimental/tasks/${task.id}/messages`), params({ id: task.id })),
    );
    assert.ok(list.data.length >= 2);
    const assistant = list.data.find((message) => message.role === "assistant")!;
    assert.equal(assistant.status, "completed");
    assert.equal(typeof assistant.started_at, "string");
    assert.equal(typeof assistant.completed_at, "string");
    assert.deepEqual(assistant.input, {
      user_message_id: list.data.find((message) => message.role === "user")!.id,
      file_ids: [],
    });
    assert.deepEqual([...new Set(assistant.content.map((block) => block.type))], ["text"]);
  });

  it("助手 run 事件流的 tool_call / tool_result 投影成 tool_use / tool_result 块", async () => {
    const task = await createTask({ title: "blocks-tools", initial_messages: [{ role: "user", content: "加载技能" }] });
    assert.equal(await waitForTerminal(task.id), "completed");
    const assistant = await latestAssistant(task.id);
    const payload = JSON.parse(assistant.payload || "{}") as Record<string, unknown>;
    await prisma.message.update({
      where: { id: assistant.id },
      data: {
        payload: JSON.stringify({
          ...payload,
          traceEvents: [
            { type: "thinking", round: 1, text: "先加载技能" },
            { type: "tool_call", round: 1, id: "toolu_01", name: "Skill", args: { action: "load", name: "x" } },
            { type: "tool_result", round: 1, id: "toolu_01", name: "Skill", text: "# Skill: x" },
            { type: "answer", round: 1, text: assistant.content },
          ],
        }),
      },
    });

    const single = await json<{ content: Array<Record<string, unknown>> }>(
      await messageRoute.GET(
        request(`/api/v1/experimental/tasks/${task.id}/messages/${assistant.id}`),
        params({ id: task.id, messageId: assistant.id }),
      ),
    );
    const kinds = single.content.map((block) => block.type);
    assert.deepEqual(kinds, ["text", "tool_use", "tool_result"]);
    assert.deepEqual(single.content[1], {
      type: "tool_use",
      id: "toolu_01",
      name: "Skill",
      input: { action: "load", name: "x" },
    });
    assert.deepEqual(single.content[2], { type: "tool_result", tool_use_id: "toolu_01", content: "# Skill: x" });
  });
});

describe("5. plan_mode / auto_mode / disable_fallbacks", () => {
  it("三个开关写进任务 context，而不是校验后丢弃", async () => {
    const task = await createTask({
      title: "flags",
      model: "max",
      plan_mode: true,
      auto_mode: true,
      disable_fallbacks: true,
    });
    const context = await contextOf(task.id);
    assert.equal(context.model, "max");
    assert.deepEqual(taskPolicyFromContext(JSON.stringify(context)), {
      planMode: true,
      autoMode: true,
      disableFallbacks: true,
    });
  });

  it("plan_mode：先出计划草案并存成助手消息，批准后才执行", async () => {
    const task = await createTask({
      title: "plan",
      plan_mode: true,
      initial_messages: [{ role: "user", content: "规划一次差异表达分析" }],
    });
    // 201 不能声称正在运行：闸门没批准前没有执行轮次。
    assert.equal(task.status, "idle");

    const gate = await waitForGate(task.id);
    assert.equal(gate?.status, "pending");
    assert.equal(typeof gate?.plan_message_id, "string");
    // 本套测试清空了模型凭据：草案走显式降级，闸门与正文都必须标注来源。
    assert.equal(gate?.plan_provenance, "deterministic_fallback");
    // 计划轮本身就是一条持久化助手消息，能被 GET /messages/{id} 读回。
    assert.equal(await prisma.message.count({ where: { conversationId: task.id, role: "assistant" } }), 1);
    const planMessage = await prisma.message.findFirstOrThrow({ where: { id: gate!.plan_message_id! } });
    assert.equal(planMessage.role, "assistant");
    const planRead = await json<MessageBody>(
      await messageRoute.GET(
        request(`/api/v1/experimental/tasks/${task.id}/messages/${planMessage.id}`),
        params({ id: task.id, messageId: planMessage.id }),
      ),
    );
    const planText = planRead.content[0].text ?? "";
    assert.ok(planText.length > 0, "草案正文不能为空");
    assert.match(planText, /尚未执行/);
    assert.match(planText, /确定性派生/);

    const parked = await json<TaskBody>(
      await taskRoute.GET(request(`/api/v1/experimental/tasks/${task.id}`), params({ id: task.id })),
    );
    assert.equal(parked.status, "awaiting_approval", "停车期间不执行，如实报 awaiting_approval 而不是 running");

    const approval = await messagesRoute.POST(
      request(`/api/v1/experimental/tasks/${task.id}/messages`, {
        method: "POST",
        body: { content: "Looks good, please proceed with the plan." },
      }),
      params({ id: task.id }),
    );
    assert.equal(approval.status, 200);
    assert.equal(await waitForTerminal(task.id), "completed");

    const context = await contextOf(task.id);
    assert.equal(context.apiPlanGate.status, "approved");
    assert.equal(typeof context.apiPlanGate.approved_at, "string");
    assert.equal(context.apiPlanGate.plan_provenance, "deterministic_fallback");
    // 计划消息 + 批准后的执行消息。
    assert.equal(await prisma.message.count({ where: { conversationId: task.id, role: "assistant" } }), 2);
  });

  it("auto_mode：闸门不再等人，建任务即自动继续执行", async () => {
    const task = await createTask({
      title: "plan-auto",
      plan_mode: true,
      auto_mode: true,
      initial_messages: [{ role: "user", content: "规划并执行差异表达分析" }],
    });
    assert.equal(await waitForTerminal(task.id), "completed");

    const context = await contextOf(task.id);
    assert.equal(context.apiPlanGate.status, "approved");
    assert.equal(typeof context.apiPlanGate.approved_at, "string");
    assert.equal(await prisma.message.count({ where: { conversationId: task.id, role: "assistant" } }), 1);
  });

  it("disable_fallbacks：请求的档位没有显式模型时 fail-closed，不降级运行", async () => {
    clearModelEnv();
    const task = await createTask({
      title: "no-fallback",
      model: "max",
      disable_fallbacks: true,
      initial_messages: [{ role: "user", content: "跑一个分析" }],
    });
    assert.equal(await waitForTerminal(task.id), "failed");
    const view = await json<TaskBody>(
      await taskRoute.GET(request(`/api/v1/experimental/tasks/${task.id}`), params({ id: task.id })),
    );
    assert.equal(view.status, "failed");
    assert.deepEqual(view.error, {
      type: "invalid_request_error",
      code: "fallback_disabled",
      message: "fallback_disabled",
    });
  });

  it("disable_fallbacks：档位显式配置且 provider 可用时正常运行", async () => {
    process.env.BIOAGENT_MODEL_MAX = "tier-max-model";
    process.env.BIOMNI_LLM_MODEL = "base-model";
    process.env.BIOMNI_SOURCE = "openai";
    process.env.BIOMNI_CUSTOM_API_KEY = "test-key";
    try {
      const task = await createTask({
        title: "with-fallback-disabled",
        model: "max",
        disable_fallbacks: true,
        initial_messages: [{ role: "user", content: "跑一个分析" }],
      });
      assert.equal(await waitForTerminal(task.id), "completed");
      const view = await json<TaskBody>(
        await taskRoute.GET(request(`/api/v1/experimental/tasks/${task.id}`), params({ id: task.id })),
      );
      assert.equal(view.status, "completed");
      assert.equal(view.error, null);
    } finally {
      clearModelEnv();
    }
  });

  it("开关类型非法时 400 invalid_flags", async () => {
    const response = await tasksRoute.POST(
      request("/api/v1/experimental/tasks", {
        method: "POST",
        body: { project_id: PROJECT, plan_mode: "yes" },
      }),
    );
    assert.equal(response.status, 400);
    assert.equal((await json<{ error: { code: string } }>(response)).error.code, "invalid_flags");
  });
});

describe("贯穿链路：创建 → 追问 → 复核前置 → 结果下载 → 独立复算", () => {
  it("正文、CSV、ZIP、manifest、工具块与账务终态", async () => {
    const walletBefore = await prisma.userWallet.findUniqueOrThrow({ where: { userId: OWNER } });
    const task = await createTask({ title: "deliverables", initial_messages: [{ role: "user", content: "生成交付物" }] });
    assert.equal(await waitForTerminal(task.id), "completed");

    const followUp = await messagesRoute.POST(
      request(`/api/v1/experimental/tasks/${task.id}/messages`, { method: "POST", body: { content: "再导出表格" } }),
      params({ id: task.id }),
    );
    assert.equal(followUp.status, 200);
    assert.equal(await waitForTerminal(task.id), "completed");

    // 复核前置仍按真实条件拒绝（无模型），不伪造 findings。
    const review = await reviewRoute.POST(
      request(`/api/v1/experimental/tasks/${task.id}/review`, { method: "POST" }),
      params({ id: task.id }),
    );
    assert.equal(review.status, 503);

    const assistant = await latestAssistant(task.id);

    const payloadFiles = [
      { name: "result.csv", mime: "text/csv", body: "gene,score\nBRCA1,0.91\nTP53,0.44\n" },
      { name: "results.zip", mime: "application/zip", body: "PK\u0005\u0006" + "\u0000".repeat(18) },
    ];
    const manifest = {
      task_id: task.id,
      files: payloadFiles.map((file) => ({
        name: file.name,
        bytes: Buffer.byteLength(file.body, "utf8"),
        sha256: createHash("sha256").update(file.body, "utf8").digest("hex"),
      })),
    };
    const files = [
      ...payloadFiles,
      { name: "manifest.json", mime: "application/json", body: JSON.stringify(manifest, null, 2) },
    ];

    const artifacts: Array<Record<string, unknown>> = [];
    for (const file of files) {
      const relPath = `${OWNER}/${PROJECT}/out/${task.id}/${file.name}`;
      const full = join(process.cwd(), "blobs", ...relPath.split("/"));
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, file.body);
      const row = await prisma.projectFile.create({
        data: {
          projectId: PROJECT,
          kind: "output",
          name: file.name,
          relPath,
          mime: file.mime,
          size: BigInt(Buffer.byteLength(file.body, "utf8")),
          uploadMethod: "agent",
        },
      });
      artifacts.push({
        name: file.name,
        href: `/api/files/${relPath}`,
        size: Buffer.byteLength(file.body, "utf8"),
        mime: file.mime,
        kind: "output",
        fileId: row.id,
      });
    }
    await prisma.message.update({
      where: { id: assistant.id },
      data: { payload: JSON.stringify({ ...JSON.parse(assistant.payload || "{}"), artifacts }) },
    });

    const listed = await resultsRoute.GET(
      request(`/api/v1/experimental/tasks/${task.id}/results?with_urls=true`),
      params({ id: task.id }),
    );
    assert.equal(listed.status, 200, await listed.clone().text());
    const results = await json<{ data: { result_id: string; name: string; size_bytes: number; mime_type: string; download_url: string }[] }>(listed);
    assert.deepEqual(results.data.map((file) => file.name).sort(), ["manifest.json", "result.csv", "results.zip"]);

    const downloaded = new Map<string, Buffer>();
    for (const result of results.data) {
      assert.equal(result.mime_type, files.find((file) => file.name === result.name)?.mime);
      assert.equal(result.size_bytes, Buffer.byteLength(files.find((file) => file.name === result.name)!.body, "utf8"));
      assert.match(result.download_url, /^\/api\/v1\/experimental\/files\/[A-Za-z0-9_-]+\/content$/);

      const response = await downloadRoute.GET(
        request(`/api/v1/experimental/tasks/${task.id}/results/${encodeURIComponent(result.result_id)}/download`),
        params({ id: task.id, resultId: result.result_id }),
      );
      assert.equal(response.status, 200);
      const link = await json<{ download_url: string }>(response);
      assert.equal(link.download_url, result.download_url);

      const fileId = decodeURIComponent(link.download_url.split("/").at(-2)!);
      const content = await contentRoute.GET(
        request(`/api/v1/experimental/files/${fileId}/content`),
        params({ fileId }),
      );
      assert.equal(content.status, 200, await content.clone().text());
      downloaded.set(result.name, Buffer.from(await content.arrayBuffer()));
    }

    // 独立复算：不信任响应里的 size/hash，按字节重新算，与 manifest 对照。
    const csv = downloaded.get("result.csv")!.toString("utf8");
    const rows = csv.trim().split("\n").slice(1).map((line) => line.split(","));
    assert.deepEqual(rows, [["BRCA1", "0.91"], ["TP53", "0.44"]]);
    assert.equal(downloaded.get("results.zip")!.subarray(0, 4).toString("latin1"), "PK\u0005\u0006");

    const replayed = JSON.parse(downloaded.get("manifest.json")!.toString("utf8")) as typeof manifest;
    assert.equal(replayed.task_id, task.id);
    for (const entry of replayed.files) {
      const bytes = downloaded.get(entry.name)!;
      assert.equal(bytes.byteLength, entry.bytes, `${entry.name} 字节数`);
      assert.equal(createHash("sha256").update(bytes).digest("hex"), entry.sha256, `${entry.name} sha256`);
    }

    // 工具块：确定性的这一轮没有工具调用，正文仍然是唯一块；块类型是契约词表。
    const assistantView = await messageRoute.GET(
      request(`/api/v1/experimental/tasks/${task.id}/messages/${assistant.id}`),
      params({ id: task.id, messageId: assistant.id }),
    );
    const body = await json<{ content: { type: string }[]; status: string }>(assistantView);
    assert.deepEqual([...new Set(body.content.map((block) => block.type))], ["text"]);
    assert.equal(body.status, "completed");

    // 账务终态：确定性引擎的公开 API 轮次不改钱包余额。
    const walletAfter = await prisma.userWallet.findUniqueOrThrow({ where: { userId: OWNER } });
    assert.equal(walletAfter.availableFen, walletBefore.availableFen);
    assert.equal(walletAfter.frozenFen, walletBefore.frozenFen);
  });
});
