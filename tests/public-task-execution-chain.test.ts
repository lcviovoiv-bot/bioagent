/**
 * Public API execution chain (end to end, local SQLite).
 *
 * Before this change `POST /tasks` and `POST /messages` only wrote text: no
 * turn ran, so a task could never leave `idle` and the results list stayed
 * empty. This suite proves the chain now closes:
 *
 *   create task with initial_messages
 *     -> task reports running, then polls to completed
 *     -> exactly one user turn (the engine reused it, no duplicate)
 *     -> an assistant message exists
 *     -> a second message runs another turn
 *     -> GET /results projects the assistant's artifacts
 *     -> GET /results/{id}/download returns that file's URL
 *
 * The deterministic engine (`BIOMNI_CHAT_LLM=0`) is used so the turns need no
 * provider. Real kernel artifacts still require an A1 worker; the artifact
 * fixture below only exercises the read/download contract.
 */
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { PrismaClient } from "@prisma/client";

const directory = mkdtempSync(join(tmpdir(), "public-task-chain-"));
const dbFile = join(directory, "chain.db");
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
delete process.env.DEEPSEEK_API_KEY;
delete process.env.LLM_API_KEY;
delete process.env.OPENAI_API_KEY;
delete process.env.ANTHROPIC_API_KEY;

const OWNER = "u-public-chain";
const PROJECT = "p-public-chain";

let prisma: PrismaClient;
let apiKey = "";
let tasksRoute: typeof import("../src/app/api/v1/experimental/tasks/route");
let taskRoute: typeof import("../src/app/api/v1/experimental/tasks/[id]/route");
let messagesRoute: typeof import("../src/app/api/v1/experimental/tasks/[id]/messages/route");
let resultsRoute: typeof import("../src/app/api/v1/experimental/tasks/[id]/results/route");
let downloadRoute: typeof import("../src/app/api/v1/experimental/tasks/[id]/results/[resultId]/download/route");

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

async function readTaskStatus(id: string): Promise<string> {
  const response = await taskRoute.GET(request(`/api/v1/experimental/tasks/${id}`), params({ id }));
  assert.equal(response.status, 200, await response.clone().text());
  return ((await response.json()) as { status: string }).status;
}

async function waitForTerminal(id: string, timeoutMs = 20_000): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  let status = "running";
  while (Date.now() < deadline) {
    status = await readTaskStatus(id);
    if (status === "completed" || status === "failed" || status === "cancelled") return status;
    await new Promise((done) => setTimeout(done, 50));
  }
  return status;
}

before(async () => {
  new DatabaseSync(dbFile).close();
  execFileSync(
    process.execPath,
    [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate", "--accept-data-loss"],
    { env: { ...process.env }, stdio: "pipe" },
  );
  prisma = new PrismaClient();
  await prisma.user.create({
    data: {
      id: OWNER,
      nickname: OWNER,
      orgName: "public-chain",
      phone: "13900008001",
      wallet: { create: { availableFen: 50_000, frozenFen: 0 } },
    },
  });
  await prisma.project.create({ data: { id: PROJECT, userId: OWNER, name: "public chain" } });
  const { generateApiKey } = await import("../src/lib/api-keys/key");
  const key = generateApiKey();
  apiKey = key.plaintext;
  await prisma.apiKey.create({
    data: {
      userId: OWNER,
      name: "chain",
      prefix: key.prefix,
      keyHash: key.keyHash,
      scopes: "tasks:read tasks:write projects:read projects:write",
    },
  });
  tasksRoute = await import("../src/app/api/v1/experimental/tasks/route");
  taskRoute = await import("../src/app/api/v1/experimental/tasks/[id]/route");
  messagesRoute = await import("../src/app/api/v1/experimental/tasks/[id]/messages/route");
  resultsRoute = await import("../src/app/api/v1/experimental/tasks/[id]/results/route");
  downloadRoute = await import("../src/app/api/v1/experimental/tasks/[id]/results/[resultId]/download/route");
});

after(async () => {
  await prisma?.$disconnect().catch(() => undefined);
  try {
    rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {
    /* the OS reclaims the temp dir */
  }
});

describe("public API task execution", () => {
  let taskId = "";

  it("starts a task from initial_messages and settles it through a real turn", async () => {
    const response = await tasksRoute.POST(
      request("/api/v1/experimental/tasks", {
        method: "POST",
        body: {
          project_id: PROJECT,
          title: "chain",
          initial_messages: [{ role: "user", content: "请检查项目里有哪些数据文件" }],
        },
      }),
    );
    assert.equal(response.status, 201, await response.clone().text());
    const created = (await response.json()) as { id: string; status: string };
    taskId = created.id;
    assert.equal(created.status, "running");

    const status = await waitForTerminal(taskId);
    assert.equal(status, "completed");

    const listResponse = await messagesRoute.GET(
      request(`/api/v1/experimental/tasks/${taskId}/messages`),
      params({ id: taskId }),
    );
    assert.equal(listResponse.status, 200);
    const list = (await listResponse.json()) as { data: { role: string }[] };
    // The engine reused the persisted turn: one user message, not two.
    assert.equal(list.data.filter((message) => message.role === "user").length, 1);
    assert.equal(list.data.filter((message) => message.role === "assistant").length, 1);
  });

  it("runs a follow-up message as a second turn", async () => {
    const response = await messagesRoute.POST(
      request(`/api/v1/experimental/tasks/${taskId}/messages`, {
        method: "POST",
        body: { content: "继续" },
      }),
      params({ id: taskId }),
    );
    assert.equal(response.status, 200, await response.clone().text());
    const body = (await response.json()) as { type: string; user_message: { content: { text: string }[] } };
    assert.equal(body.type, "message_result");
    assert.equal(body.user_message.content[0].text, "继续");

    const status = await waitForTerminal(taskId);
    assert.equal(status, "completed");

    const listResponse = await messagesRoute.GET(
      request(`/api/v1/experimental/tasks/${taskId}/messages`),
      params({ id: taskId }),
    );
    const list = (await listResponse.json()) as { data: { role: string }[] };
    assert.equal(list.data.filter((message) => message.role === "user").length, 2);
    assert.equal(list.data.filter((message) => message.role === "assistant").length, 2);
  });

  it("lists a produced result and re-issues its download URL", async () => {
    const assistant = await prisma.message.findFirstOrThrow({
      where: { conversationId: taskId, role: "assistant" },
      orderBy: { createdAt: "desc" },
    });
    const relPath = `${OWNER}/${PROJECT}/out/${taskId}/summary.md`;
    const projectFile = await prisma.projectFile.create({
      data: { projectId: PROJECT, kind: "output", name: "summary.md", relPath, mime: "text/markdown", size: BigInt(12) },
    });
    const href = `/api/files/${relPath}`;
    await prisma.message.update({
      where: { id: assistant.id },
      data: {
        payload: JSON.stringify({
          artifacts: [{ name: "summary.md", href, size: 12, mime: "text/markdown", kind: "output", fileId: projectFile.id }],
        }),
      },
    });

    const resultsResponse = await resultsRoute.GET(
      request(`/api/v1/experimental/tasks/${taskId}/results?with_urls=true`),
      params({ id: taskId }),
    );
    assert.equal(resultsResponse.status, 200, await resultsResponse.clone().text());
    const results = (await resultsResponse.json()) as {
      type: string;
      data: { result_id: string; name: string; size_bytes: number | null; download_url: string }[];
    };
    assert.equal(results.type, "list");
    assert.equal(results.data.length, 1);
    assert.equal(results.data[0].name, "summary.md");
    assert.equal(results.data[0].size_bytes, 12);
    // Registered outputs get a URL the bearer key can actually fetch.
    const expectedDownload = `/api/v1/experimental/files/${projectFile.id}/content`;
    assert.equal(results.data[0].download_url, expectedDownload);

    const downloadResponse = await downloadRoute.GET(
      request(`/api/v1/experimental/tasks/${taskId}/results/${encodeURIComponent(results.data[0].result_id)}/download`),
      params({ id: taskId, resultId: results.data[0].result_id }),
    );
    assert.equal(downloadResponse.status, 200, await downloadResponse.clone().text());
    const download = (await downloadResponse.json()) as { type: string; download_url: string };
    assert.equal(download.type, "result_download");
    assert.equal(download.download_url, expectedDownload);
  });

  it("stops a cancelled task from starting another turn", async () => {
    const cancelRoute = await import("../src/app/api/v1/experimental/tasks/[id]/cancel/route");
    const cancelled = await cancelRoute.POST(
      request(`/api/v1/experimental/tasks/${taskId}/cancel`, { method: "POST", body: {} }),
      params({ id: taskId }),
    );
    assert.equal(cancelled.status, 200);
    assert.equal(await readTaskStatus(taskId), "cancelled");

    const refused = await messagesRoute.POST(
      request(`/api/v1/experimental/tasks/${taskId}/messages`, {
        method: "POST",
        body: { content: "继续" },
      }),
      params({ id: taskId }),
    );
    assert.equal(refused.status, 409);
  });
});
