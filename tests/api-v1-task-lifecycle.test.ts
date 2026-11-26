/**
 * 公开任务 API（/api/v1/experimental/tasks）验收：第 1–5 项。
 *
 * 这份测试只钉「现在真实发生的行为」，不替产品许诺：
 *   1. 追问携带 `file_ids` / `skill` → 400 `unsupported_field`（契约字段被显式拒绝）；
 *   2. 任务详情没有 `reviews` / `error` 两个契约字段；
 *   3. 复核结果写在消息 payload 上，但任务与消息的读面都读不回来；
 *   4. 消息内容是类型化数组，但只有 `text` 块（无 tool_use / tool_result / status）；
 *   5. `plan_mode` / `auto_mode` / `disable_fallbacks` 通过校验后被丢弃，不进 context。
 *
 * 契约来源：docs/biomni-rebuild/biomni-full-audit-20261107/openapi.json（Task /
 * SendMessageRequest / Message）与 docs/biomni-parity/API-PARTIAL-NOTICES.md（5 条临时提示）。
 * 一项能力落地后，本文件对应用例会失败——那是提醒更新提示台账与验收报告。
 */
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { PrismaClient } from "@prisma/client";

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

/** Remove every model credential so the review route's precondition is deterministic. */
function clearModelEnv() {
  for (const key of Object.keys(process.env)) {
    if (/^(BIOMNI_LLM|BIOMNI_SOURCE|BIOMNI_CUSTOM_|LLM_|DEEPSEEK_|OPENAI_|ANTHROPIC_)/.test(key)) {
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
  let taskId = "";

  before(async () => {
    const response = await tasksRoute.POST(
      request("/api/v1/experimental/tasks", { method: "POST", body: { project_id: PROJECT, title: "follow-up" } }),
    );
    assert.equal(response.status, 201);
    taskId = ((await response.json()) as { id: string }).id;
  });

  it("file_ids 被显式拒绝（400 unsupported_field），不是静默丢弃", async () => {
    const response = await messagesRoute.POST(
      request(`/api/v1/experimental/tasks/${taskId}/messages`, {
        method: "POST",
        body: { content: "看图", file_ids: ["file_abc"] },
      }),
      params({ id: taskId }),
    );
    assert.equal(response.status, 400);
    const body = await json<{ type: string; error: { code: string } }>(response);
    assert.equal(body.type, "error");
    assert.equal(body.error.code, "unsupported_field");
  });

  it("skill 被显式拒绝（400 unsupported_field）", async () => {
    const response = await messagesRoute.POST(
      request(`/api/v1/experimental/tasks/${taskId}/messages`, {
        method: "POST",
        body: { content: "跑技能", skill: "genetic-variant-annotation" },
      }),
      params({ id: taskId }),
    );
    assert.equal(response.status, 400);
    assert.equal((await json<{ error: { code: string } }>(response)).error.code, "unsupported_field");
  });

  it("纯 content 仍然接受，字符串与 text 块数组都会归一成一条用户消息", async () => {
    const response = await messagesRoute.POST(
      request(`/api/v1/experimental/tasks/${taskId}/messages`, {
        method: "POST",
        body: { content: [{ type: "text", text: "第一段" }, { type: "text", text: "第二段" }] },
      }),
      params({ id: taskId }),
    );
    assert.equal(response.status, 200, await response.clone().text());
    const body = await json<{ user_message: { content: { type: string; text: string }[] } }>(response);
    assert.deepEqual(body.user_message.content, [{ type: "text", text: "第一段\n第二段" }]);
    assert.equal(await waitForTerminal(taskId), "completed");
  });
});

describe("2. 任务详情的 reviews 与 error", () => {
  it("Task 只返回核心字段，缺 reviews 与 error（契约要求两者可空存在）", async () => {
    const created = await tasksRoute.POST(
      request("/api/v1/experimental/tasks", { method: "POST", body: { project_id: PROJECT, title: "shape" } }),
    );
    const task = (await created.json()) as Record<string, unknown>;
    assert.deepEqual(Object.keys(task).sort(), [
      "created_at", "id", "platform", "project_id", "status", "title", "type",
    ]);
    assert.equal("reviews" in task, false);
    assert.equal("error" in task, false);
  });

  it("失败的 apiTurn 带 error 时，Task 仍不返回 error 对象", async () => {
    const created = await tasksRoute.POST(
      request("/api/v1/experimental/tasks", { method: "POST", body: { project_id: PROJECT, title: "failed" } }),
    );
    const id = ((await created.json()) as { id: string }).id;
    await prisma.conversation.update({
      where: { id },
      data: {
        context: JSON.stringify({
          apiTurn: { status: "failed", startedAt: new Date().toISOString(), error: "provider_rejected" },
        }),
      },
    });
    const response = await taskRoute.GET(request(`/api/v1/experimental/tasks/${id}`), params({ id }));
    const task = await json<Record<string, unknown>>(response);
    assert.equal(task.status, "failed");
    assert.equal("error" in task, false);
  });
});

describe("3. 复核的写后读回", () => {
  let taskId = "";
  let messageId = "";

  before(async () => {
    const created = await tasksRoute.POST(
      request("/api/v1/experimental/tasks", {
        method: "POST",
        body: { project_id: PROJECT, title: "review", initial_messages: [{ role: "user", content: "分析这些数据" }] },
      }),
    );
    taskId = ((await created.json()) as { id: string }).id;
    assert.equal(await waitForTerminal(taskId), "completed");
    messageId = (await prisma.message.findFirstOrThrow({
      where: { conversationId: taskId }, orderBy: { createdAt: "desc" },
    })).id;
  });

  it("没有材料时同步拒绝 422 review_material_missing（ack 不吞前置错误）", async () => {
    const empty = await tasksRoute.POST(
      request("/api/v1/experimental/tasks", { method: "POST", body: { project_id: PROJECT, title: "empty" } }),
    );
    const id = ((await empty.json()) as { id: string }).id;
    const response = await reviewRoute.POST(request(`/api/v1/experimental/tasks/${id}/review`, { method: "POST" }), params({ id }));
    assert.equal(response.status, 422);
    assert.equal((await json<{ error: { code: string } }>(response)).error.code, "review_material_missing");
  });

  it("模型未配置时同步拒绝 503 review_model_unavailable", async () => {
    clearModelEnv();
    const response = await reviewRoute.POST(
      request(`/api/v1/experimental/tasks/${taskId}/review`, { method: "POST" }),
      params({ id: taskId }),
    );
    assert.equal(response.status, 503);
    assert.equal((await json<{ error: { code: string } }>(response)).error.code, "review_model_unavailable");
  });

  it("复核写进消息 payload.scienceReview 后，任务与消息读面都读不回来", async () => {
    // runScienceReview 的落库形态（src/lib/science-review/task-review.ts:155-156）：
    // 结果写在被复核消息的 payload 上，没有任务级 reviews 记录。
    const review = { approach: ["分组合理"], materials: ["原始 CSV 可追溯"], hallucinations: [], limitations: ["缺重复实验"] };
    const message = await prisma.message.findUniqueOrThrow({ where: { id: messageId } });
    await prisma.message.update({
      where: { id: messageId },
      data: { payload: JSON.stringify({ ...JSON.parse(message.payload || "{}"), scienceReview: review }) },
    });

    const taskResponse = await taskRoute.GET(request(`/api/v1/experimental/tasks/${taskId}`), params({ id: taskId }));
    const task = await json<Record<string, unknown>>(taskResponse);
    assert.equal("reviews" in task, false, "任务读面没有 reviews");

    const messageResponse = await messageRoute.GET(
      request(`/api/v1/experimental/tasks/${taskId}/messages/${messageId}`),
      params({ id: taskId, messageId }),
    );
    const single = await json<Record<string, unknown>>(messageResponse);
    assert.deepEqual(Object.keys(single).sort(), [
      "ai_disclosure", "content", "created_at", "id", "role", "task_id", "type",
    ]);
    assert.equal(JSON.stringify(single).includes("scienceReview"), false);
    assert.equal(JSON.stringify(single.content).includes("分组合理"), false);
  });
});

describe("4. 消息块类型化", () => {
  it("content 是类型化数组，但只出现 text 块；没有 status / input / tool_use", async () => {
    const created = await tasksRoute.POST(
      request("/api/v1/experimental/tasks", {
        method: "POST",
        body: { project_id: PROJECT, title: "blocks", initial_messages: [{ role: "user", content: "列出文件" }] },
      }),
    );
    const id = ((await created.json()) as { id: string }).id;
    assert.equal(await waitForTerminal(id), "completed");

    const response = await messagesRoute.GET(request(`/api/v1/experimental/tasks/${id}/messages`), params({ id }));
    const list = await json<{ data: Record<string, unknown>[] }>(response);
    assert.ok(list.data.length >= 2);
    const kinds = new Set<string>();
    for (const message of list.data) {
      assert.ok(Array.isArray(message.content));
      for (const block of message.content as Array<Record<string, unknown>>) {
        assert.equal(typeof block, "object");
        assert.equal(typeof block.type, "string");
        kinds.add(block.type as string);
      }
      // 契约里 Message 还有 status / input / output；这边一个都没有。
      for (const key of ["status", "input", "output", "finish_reason", "stop_reason"]) {
        assert.equal(key in message, false, `message.${key} 不在当前读面`);
      }
    }
    assert.deepEqual([...kinds], ["text"], "只产出 text 块：tool_use / tool_result 未映射");
  });
});

describe("5. plan_mode / auto_mode / disable_fallbacks", () => {
  it("三个开关通过校验后被丢弃：context 里只有 model 与 apiTurn", async () => {
    const response = await tasksRoute.POST(
      request("/api/v1/experimental/tasks", {
        method: "POST",
        body: {
          project_id: PROJECT,
          title: "flags",
          model: "max",
          plan_mode: true,
          auto_mode: true,
          disable_fallbacks: true,
        },
      }),
    );
    assert.equal(response.status, 201, await response.clone().text());
    const id = ((await response.json()) as { id: string }).id;
    const row = await prisma.conversation.findUniqueOrThrow({ where: { id } });
    const context = JSON.parse(row.context || "{}") as Record<string, unknown>;
    assert.equal(context.model, "max", "model 会被记录并传给引擎");
    for (const key of ["planMode", "autoMode", "disableFallbacks", "plan_mode", "auto_mode", "disable_fallbacks"]) {
      assert.equal(key in context, false, `context 不应出现 ${key}`);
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
  it("正文、CSV、ZIP、manifest、工具步骤与账务终态", async () => {
    const walletBefore = await prisma.userWallet.findUniqueOrThrow({ where: { userId: OWNER } });
    const created = await tasksRoute.POST(
      request("/api/v1/experimental/tasks", {
        method: "POST",
        body: { project_id: PROJECT, title: "deliverables", initial_messages: [{ role: "user", content: "生成交付物" }] },
      }),
    );
    const taskId = ((await created.json()) as { id: string }).id;
    assert.equal(await waitForTerminal(taskId), "completed");

    const followUp = await messagesRoute.POST(
      request(`/api/v1/experimental/tasks/${taskId}/messages`, { method: "POST", body: { content: "再导出表格" } }),
      params({ id: taskId }),
    );
    assert.equal(followUp.status, 200);
    assert.equal(await waitForTerminal(taskId), "completed");

    // 复核前置仍按真实条件拒绝（无模型），不伪造 findings。
    const review = await reviewRoute.POST(
      request(`/api/v1/experimental/tasks/${taskId}/review`, { method: "POST" }),
      params({ id: taskId }),
    );
    assert.equal(review.status, 503);

    const assistant = await prisma.message.findFirstOrThrow({
      where: { conversationId: taskId, role: "assistant" },
      orderBy: { createdAt: "desc" },
    });

    const payloadFiles = [
      { name: "result.csv", mime: "text/csv", body: "gene,score\nBRCA1,0.91\nTP53,0.44\n" },
      { name: "results.zip", mime: "application/zip", body: "PK\u0005\u0006" + "\u0000".repeat(18) },
    ];
    const manifest = {
      task_id: taskId,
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
      const relPath = `${OWNER}/${PROJECT}/out/${taskId}/${file.name}`;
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
      request(`/api/v1/experimental/tasks/${taskId}/results?with_urls=true`),
      params({ id: taskId }),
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
        request(`/api/v1/experimental/tasks/${taskId}/results/${encodeURIComponent(result.result_id)}/download`),
        params({ id: taskId, resultId: result.result_id }),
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
    assert.equal(replayed.task_id, taskId);
    for (const entry of replayed.files) {
      const bytes = downloaded.get(entry.name)!;
      assert.equal(bytes.byteLength, entry.bytes, `${entry.name} 字节数`);
      assert.equal(createHash("sha256").update(bytes).digest("hex"), entry.sha256, `${entry.name} sha256`);
    }

    // 工具步骤：助手正文仍只有 text 块，没有 tool_use / tool_result。
    const assistantView = await messageRoute.GET(
      request(`/api/v1/experimental/tasks/${taskId}/messages/${assistant.id}`),
      params({ id: taskId, messageId: assistant.id }),
    );
    const body = await json<{ content: { type: string }[] }>(assistantView);
    assert.deepEqual([...new Set(body.content.map((block) => block.type))], ["text"]);

    // 账务终态：确定性引擎的公开 API 轮次不改钱包余额。
    const walletAfter = await prisma.userWallet.findUniqueOrThrow({ where: { userId: OWNER } });
    assert.equal(walletAfter.availableFen, walletBefore.availableFen);
    assert.equal(walletAfter.frozenFen, walletBefore.frozenFen);
  });
});
