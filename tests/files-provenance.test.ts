import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";

import type { PrismaClient } from "@prisma/client";

/**
 * 结果行「在轨迹中查看来源」（对齐上游 `View source in trace`）。
 *
 * 上游锚点是 `message_id`：结果行点进去展开**该消息**的 tool 级步骤。
 * 我方没有 message 列，读时从助手消息 payload 的 `artifacts[].fileId` 反查
 * 产出轮，再用同一 payload 的 `traceEvents` 组步骤。这里钉住四件事：
 *   - 归属人查到产出轮，步骤按 tool_call/tool_result 配对成形（含耗时与错误位）；
 *   - 成员（editor）能查，工作区外的人查不到（与文件可读性同一判定）；
 *   - 没有产出消息时返回 `messageId: null` 而不是编造步骤；
 *   - `execution_trace*.ipynb` 不进列表（上游同款过滤），但文件本身仍可查来源。
 */
const tmpBase = existsSync("E:/workbuddy/_tmp") ? "E:/workbuddy/_tmp" : tmpdir();
const testDirectory = mkdtempSync(join(tmpBase, "biomni-provenance-"));
const dbFile = join(testDirectory, "provenance.db");
const dbUrl = `file:${dbFile.replaceAll("\\", "/")}`;
process.env.DATABASE_URL = dbUrl;
process.env.NODE_ENV = "test";
process.env.BIOMNI_TEST_MODE = "1";

const suffix = randomUUID().slice(0, 8);
const OWNER = `u-prov-owner-${suffix}`;
const MATE = `u-prov-mate-${suffix}`;
const OUTSIDER = `u-prov-outsider-${suffix}`;
const PROJECT = `p-prov-${suffix}`;
const ORG = `org-prov-${suffix}`;
const CONVERSATION = `c-prov-${suffix}`;
const FILE = `f-prov-${suffix}`;
const ORPHAN_FILE = `f-prov-orphan-${suffix}`;
const NOTEBOOK_FILE = `f-prov-nb-${suffix}`;

let prisma: PrismaClient;
let provenance: typeof import("../src/lib/files/provenance");
let hidden: typeof import("../src/lib/files/hidden-artifacts");

before(async () => {
  const { DatabaseSync } = await import("node:sqlite");
  new DatabaseSync(dbFile).close();
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "pipe",
  });
  prisma = (await import("../src/lib/db")).prisma;
  provenance = await import("../src/lib/files/provenance");
  hidden = await import("../src/lib/files/hidden-artifacts");

  for (const [id, phone] of [[OWNER, "13600000001"], [MATE, "13600000002"], [OUTSIDER, "13600000003"]] as const) {
    await prisma.user.create({
      data: { id, nickname: id, orgName: "test", phone, wallet: { create: { availableFen: 0, frozenFen: 0 } } },
    });
  }
  await prisma.project.create({ data: { id: PROJECT, userId: OWNER, name: "溯源项目" } });
  await prisma.organization.create({ data: { id: ORG, name: "lab", slug: ORG, ownerUserId: OWNER } });
  await prisma.organizationMember.createMany({
    data: [
      { id: `om-${suffix}-1`, organizationId: ORG, userId: OWNER, role: "owner" },
      { id: `om-${suffix}-2`, organizationId: ORG, userId: MATE, role: "member" },
    ],
  });
  await prisma.projectMember.create({ data: { id: `pm-${suffix}`, projectId: PROJECT, userId: MATE, role: "editor" } });
  await prisma.conversation.create({ data: { id: CONVERSATION, userId: OWNER, projectId: PROJECT, title: "训练线性模型" } });

  const base = { projectId: PROJECT, kind: "file", size: 12n, sha256: "0".repeat(64) };
  await prisma.projectFile.create({ data: { ...base, id: FILE, name: "answer.txt", relPath: `${OWNER}/${PROJECT}/out/${CONVERSATION}/answer.txt`, sourceRef: `kernel-turn:${CONVERSATION}` } });
  await prisma.projectFile.create({ data: { ...base, id: ORPHAN_FILE, name: "imported.csv", relPath: `${OWNER}/${PROJECT}/imported.csv` } });
  await prisma.projectFile.create({ data: { ...base, id: NOTEBOOK_FILE, name: "execution_trace_worker-0.ipynb", relPath: `${OWNER}/${PROJECT}/out/${CONVERSATION}/execution_trace_worker-0.ipynb` } });

  // 助手消息的 payload：artifacts 指向产物，traceEvents 是 tool 级步骤。
  await prisma.message.create({
    data: {
      id: `m-prov-${suffix}`,
      conversationId: CONVERSATION,
      role: "assistant",
      content: "已生成 answer.txt",
      payload: JSON.stringify({
        artifacts: [{ fileId: FILE, relPath: "out/answer.txt", href: "/api/files/x" }],
        traceEvents: [
          { type: "tool_call", round: 1, name: "python", title: "Run python computation" },
          { type: "tool_result", round: 1, durationMs: 48 },
          { type: "tool_call", round: 2, name: "bash", title: "Copy answer.txt to results folder" },
          { type: "tool_result", round: 2, durationMs: 302, isError: true },
        ],
      }),
    },
  });
});

after(async () => {
  await prisma?.$disconnect().catch(() => undefined);
  try { rmSync(testDirectory, { recursive: true, force: true }); } catch { /* safe-delete shim may refuse */ }
});

describe("file provenance", () => {
  it("returns the producing message and its tool steps for the owner", async () => {
    const result = await provenance.resolveFileProvenance(OWNER, FILE);
    assert.ok(result);
    assert.equal(result.messageId, `m-prov-${suffix}`);
    assert.equal(result.conversationId, CONVERSATION);
    assert.equal(result.taskName, "训练线性模型");
    assert.deepEqual(
      result.steps.map((step) => [step.round, step.title, step.durationMs, step.isError]),
      [
        [1, "Run python computation", 48, false],
        [2, "Copy answer.txt to results folder", 302, true],
      ],
    );
  });

  it("lets a project editor look up provenance and refuses outsiders", async () => {
    assert.equal(await provenance.resolveFileProvenance(MATE, FILE), null);
    await prisma.conversation.update({ where: { id: CONVERSATION }, data: { sharedWithProjectId: PROJECT } });
    const mate = await provenance.resolveFileProvenance(MATE, FILE);
    assert.ok(mate);
    assert.equal(mate.messageId, `m-prov-${suffix}`);
    assert.equal(await provenance.resolveFileProvenance(OUTSIDER, FILE), null);
    await prisma.conversation.update({ where: { id: CONVERSATION }, data: { sharedWithProjectId: null } });
    assert.equal(await provenance.resolveFileProvenance(MATE, FILE), null);
  });

  it("does not invent steps when no producing message exists", async () => {
    const result = await provenance.resolveFileProvenance(OWNER, ORPHAN_FILE);
    assert.ok(result);
    assert.equal(result.messageId, null);
    assert.equal(result.conversationId, null);
    assert.deepEqual(result.steps, []);
  });

  it("hides execution_trace notebooks from lists but keeps their provenance", async () => {
    assert.equal(hidden.isHiddenRunArtifact("execution_trace_worker-0.ipynb"), true);
    assert.equal(hidden.isHiddenRunArtifact(`${OWNER}/${PROJECT}/out/x/execution_trace.ipynb`), true);
    assert.equal(hidden.isHiddenRunArtifact("answer.txt"), false);
    assert.equal(hidden.isHiddenRunArtifact("execution_trace_notes.md"), false);
    const result = await provenance.resolveFileProvenance(OWNER, NOTEBOOK_FILE);
    assert.ok(result);
    assert.equal(result.messageId, null);
  });
});
