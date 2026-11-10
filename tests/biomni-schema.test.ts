import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, test } from "node:test";
import { PrismaClient } from "@prisma/client";

import {
  contentBlocks,
  extractToolCalls,
  isOutputFile,
  taskStatusFromContext,
} from "../src/lib/biomni/entity-map";
import { taskRecordView } from "../src/lib/api-keys/public-view";
import { assertBackfillTarget, runBackfill } from "../src/lib/biomni/backfill";

test("task status is a stored column, not Conversation.context", () => {
  assert.equal(taskStatusFromContext('{"cancelled":true}'), "cancelled");
  assert.equal(taskStatusFromContext("{}"), "idle");
  const view = taskRecordView({
    id: "task-1",
    title: "RNA-seq",
    createdAt: new Date("2026-11-10T00:00:00.000Z"),
    projectId: "proj-1",
    status: "completed",
    platform: "web",
    errorJson: "",
    reviewsJson: "[]",
    model: "fast",
    planMode: true,
    autoMode: false,
  });
  assert.equal(view.status, "completed");
  assert.equal(view.model, "fast");
  assert.equal(view.plan_mode, true);
  assert.equal(view.platform, "web");
  assert.equal(view.error, null);
});

test("message tool calls become Phylo content blocks", () => {
  const payload = JSON.stringify({
    a1Events: [
      { type: "tool_call", id: "call-1", name: "Bash", args: { command: "ls" }, status: "done" },
      { type: "tool_result", id: "call-1", name: "Bash", text: "ok" },
      { type: "execute", round: 1, code: "print(1)" },
      { type: "observation", round: 1, text: "1" },
    ],
  });
  const tools = extractToolCalls("msg-1", payload);
  assert.equal(tools.length, 4);
  assert.deepEqual(tools.map((tool) => tool.kind), ["tool_use", "tool_result", "tool_use", "tool_result"]);
  const blocks = contentBlocks("hello", tools);
  assert.equal(blocks[0].type, "text");
  assert.equal(blocks.filter((block) => block.type === "tool_use").length, 2);
  assert.equal(isOutputFile({ uploadMethod: "kernel", relPath: "a/b/in/c.txt" }), true);
  assert.equal(isOutputFile({ uploadMethod: "direct", relPath: "a/b/in/c.txt" }), false);
});

test("the entity migration is create-only", async () => {
  const sql = await readFile(resolve("prisma/sql/20261110_biomni_entities.sql"), "utf8");
  const statements = sql
    .split("\n")
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n")
    .split(";")
    .map((statement) => statement.trim())
    .filter(Boolean);
  assert.ok(statements.length >= 6);
  for (const statement of statements) {
    assert.match(statement, /^CREATE (UNIQUE INDEX|INDEX|TABLE IF NOT EXISTS) /);
    assert.equal(/^(DROP|DELETE|UPDATE|ALTER)\b/.test(statement), false);
  }
  assert.match(sql, /BiomniTask/);
  assert.match(sql, /BiomniResultFile/);
  assert.equal(sql.includes("DataLake"), false);
});

test("backfill refuses the production database path unless the owner opts in", () => {
  assert.throws(() => assertBackfillTarget("file:/opt/biogenius/app/prisma/dev.db", false), /backup/);
  assert.doesNotThrow(() => assertBackfillTarget("file:/opt/biogenius/app/prisma/dev.db", true));
});

test("backfill copies conversations into tasks and is idempotent", async () => {
  const root = await mkdtemp(join(tmpdir(), "biomni-schema-"));
  const path = join(root, "dev.db");
  const url = `file:${path}`;
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  const db = new PrismaClient({ datasources: { db: { url } } });
  try {
    await db.user.create({ data: { id: "user-1", nickname: "c", orgName: "lab", phone: "13800000000" } });
    await db.userWallet.create({ data: { userId: "user-1", availableFen: 4200, frozenFen: 100 } });
    await db.project.create({ data: { id: "proj-1", userId: "user-1", name: "Quick Sessions", description: "notes" } });
    await db.analysisPlan.create({ data: { id: "plan-1", userId: "user-1", projectId: "proj-1", pipelineId: "rnaseq" } });
    await db.conversation.create({
      data: { id: "conv-1", userId: "user-1", projectId: "proj-1", title: "RNA-seq", context: "{\"cancelled\":true}" },
    });
    await db.message.create({
      data: {
        id: "msg-1",
        conversationId: "conv-1",
        role: "assistant",
        content: "done",
        aiDisclosure: "ai-generated",
        payload: JSON.stringify({
          scienceReview: { approach: ["paired design"] },
          a1Events: [
            { type: "tool_call", id: "call-1", name: "Bash", args: { command: "ls" }, status: "done" },
            { type: "tool_result", id: "call-1", name: "Bash", text: "ok" },
          ],
          artifacts: [{ name: "volcano.png", href: "/api/files/user-1/proj-1/out/conv-1/volcano.png", relPath: "user-1/proj-1/out/conv-1/volcano.png", mime: "image/png", size: 9, fileId: "file-1" }],
        }),
      },
    });
    await db.projectFile.create({
      data: {
        id: "file-1",
        projectId: "proj-1",
        kind: "plot",
        name: "volcano.png",
        relPath: "user-1/proj-1/out/conv-1/volcano.png",
        mime: "image/png",
        size: 9n,
        sha256: "ab".repeat(32),
        uploadMethod: "kernel",
      },
    });
    await db.dataset.create({ data: { id: "ds-1", userId: "user-1", projectId: "proj-1", name: "counts", source: "object" } });
    await db.datasetObject.create({
      data: { id: "obj-1", datasetId: "ds-1", name: "counts.csv", uri: "bgostore://counts.csv", sizeBytes: 20n },
    });
    await db.agentRun.create({
      data: {
        id: "run-1",
        userId: "user-1",
        projectId: "proj-1",
        conversationId: "conv-1",
        engineVersion: "test",
        idempotencyKey: "once",
        inputHash: "hash",
      },
    });
    await db.agentArtifact.create({
      data: {
        id: "art-1",
        runId: "run-1",
        ownerUserId: "user-1",
        projectId: "proj-1",
        name: "table.csv",
        uri: "biogenius-artifact://sha256/" + "cd".repeat(32),
        mediaType: "text/csv",
        sizeBytes: 4n,
        sha256: "cd".repeat(32),
      },
    });

    const dry = await runBackfill(db, false);
    assert.equal(dry.dryRun, true);
    assert.equal(dry.planned.tasks, 1);
    assert.equal(dry.planned.toolCalls, 2);
    assert.equal(await db.biomniTask.count(), 0);
    assert.equal(dry.preserved.includes("4200"), true);

    const applied = await runBackfill(db, true);
    assert.equal(applied.dryRun, false);
    const task = await db.biomniTask.findUniqueOrThrow({ where: { id: "conv-1" } });
    assert.equal(task.status, "cancelled");
    assert.equal(task.title, "RNA-seq");
    assert.equal(task.projectId, "proj-1");
    assert.equal(JSON.parse(task.reviewsJson).length, 1);

    const message = await db.biomniMessage.findUniqueOrThrow({ where: { id: "msg-1" } });
    const blocks = JSON.parse(message.contentJson) as Array<{ type: string }>;
    assert.ok(blocks.some((block) => block.type === "tool_use"));
    assert.equal(message.completedAt instanceof Date, true);
    assert.equal(await db.biomniToolCall.count(), 2);

    const input = await db.biomniFile.findFirstOrThrow({ where: { sourceKind: "dataset_object", legacyId: "obj-1" } });
    assert.equal(input.purpose, "input");
    assert.equal(input.publicId, "obj-1");
    const output = await db.biomniFile.findFirstOrThrow({ where: { sourceKind: "project_file", legacyId: "file-1" } });
    assert.equal(output.purpose, "output");
    assert.equal(output.taskId, "conv-1");
    const artifact = await db.biomniResultFile.findFirstOrThrow({ where: { sourceKind: "agent_artifact", legacyId: "art-1" } });
    assert.equal(artifact.taskId, "conv-1");
    assert.equal(artifact.name, "table.csv");

    const project = await db.biomniProject.findUniqueOrThrow({ where: { id: "proj-1" } });
    assert.equal(project.title, "Quick Sessions");
    assert.equal(project.updatedAt, null);

    const wallet = await db.userWallet.findUniqueOrThrow({ where: { userId: "user-1" } });
    assert.equal(wallet.availableFen, 4200);
    assert.equal(wallet.frozenFen, 100);
    assert.equal(await db.analysisPlan.count(), 1);

    const again = await runBackfill(db, true);
    assert.deepEqual(again.tables, applied.tables);
    assert.equal((await db.userWallet.findUniqueOrThrow({ where: { userId: "user-1" } })).availableFen, 4200);
  } finally {
    await db.$disconnect();
    await rm(root, { recursive: true, force: true });
  }
});

after(() => {
  /* temp dirs are removed inside the test */
});
