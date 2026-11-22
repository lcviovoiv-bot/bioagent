import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { randomUUID } from "node:crypto";

import type { PrismaClient } from "@prisma/client";
import type { stageRunArtifact as StageRunArtifact } from "../src/lib/agent/runtime/artifact-storage";
import type { publishRunArtifacts as PublishRunArtifacts } from "../src/lib/agent/runtime/artifact-publish";

/**
 * W2: a finished run's artifacts must reach the results dock exactly once.
 *
 * Two things are locked here:
 *   - `registerPublishedFile` is idempotent on `projectId + relPath`: same bytes
 *     reuse the row, changed bytes update it in place, a missing blob is repaired.
 *   - `publishRunArtifacts` never throws for one bad artifact, and calling it a
 *     second time publishes nothing (`published: 0, skipped: N`) — which is what
 *     makes `POST /api/agent-runs/:id/republish` safe to press twice.
 */

const tmpBase = existsSync("E:/workbuddy/_tmp") ? "E:/workbuddy/_tmp" : tmpdir();
const testDirectory = mkdtempSync(join(tmpBase, "biomni-publish-"));
const dbFile = join(testDirectory, "publish.db");
const dbUrl = `file:${dbFile.replaceAll("\\", "/")}`;
process.env.DATABASE_URL = dbUrl;
process.env.BIOMNI_ARTIFACT_ROOT = join(testDirectory, "artifacts");
process.env.BIOMNI_TEST_MODE = "1";

const suffix = randomUUID().slice(0, 8);
const UID = `u-publish-${suffix}`;
const PID = `p-publish-${suffix}`;
const CONVERSATION = `c-publish-${suffix}`;

let prisma: PrismaClient;
let stageRunArtifact: typeof StageRunArtifact;
let publishRunArtifacts: typeof PublishRunArtifacts;
let registerPublishedFile: (input: {
  userId: string; projectId: string; relPath: string; name: string; mime: string;
  bytes: Buffer; sha256?: string; sourceRef?: string; uploadMethod?: string;
}) => Promise<{ fileId: string; relPath: string; status: string; sha256: string; kind: string }>;
let blobPath: (parts: string[]) => string;

before(async () => {
  const { DatabaseSync } = await import("node:sqlite");
  new DatabaseSync(dbFile).close();
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "pipe",
  });

  // Imported after DATABASE_URL is set: `src/lib/db` bakes the URL in at import.
  const db = await import("../src/lib/db");
  prisma = db.prisma;
  const storage = await import("../src/lib/agent/runtime/artifact-storage");
  stageRunArtifact = storage.stageRunArtifact;
  const publish = await import("../src/lib/agent/runtime/artifact-publish");
  publishRunArtifacts = publish.publishRunArtifacts;
  const filesPublish = await import("../src/lib/files-publish");
  registerPublishedFile = filesPublish.registerPublishedFile;
  const files = await import("../src/lib/files");
  blobPath = files.blobPath;

  const user = await prisma.user.create({
    data: {
      id: UID,
      nickname: `publish-${suffix}`,
      orgName: "test",
      phone: `139${String(Date.now()).slice(-8)}`,
      wallet: { create: { availableFen: 0, frozenFen: 0 } },
    },
  });
  assert.equal(user.id, UID);
  await prisma.project.create({ data: { id: PID, userId: UID, name: "publish" } });
});

after(async () => {
  await prisma?.$disconnect().catch(() => undefined);
  // Cleanup is best effort: this environment's safe-delete shim can refuse a
  // recursive delete, and a leftover temp directory must not fail the suite.
  try { rmSync(testDirectory, { recursive: true, force: true }); } catch { /* ignore */ }
  try { rmSync(join(process.cwd(), "blobs", UID), { recursive: true, force: true }); } catch { /* ignore */ }
});

async function stage(runId: string, name: string, mediaType: string, text: string) {
  const staged = await stageRunArtifact({
    runId,
    ownerUserId: UID,
    projectId: PID,
    name,
    mediaType,
    bytes: Buffer.from(text, "utf8"),
    origin: { kind: "worker", runId },
  });
  return { ...staged, id: randomUUID() };
}

describe("registerPublishedFile: one row per (projectId, relPath)", () => {
  const relPath = () => `${UID}/${PID}/out/${CONVERSATION}/table.tsv`;

  it("creates a row with byteFidelity=generated and writes the blob", async () => {
    const bytes = Buffer.from("a\tb\n1\t2\n", "utf8");
    const first = await registerPublishedFile({
      userId: UID, projectId: PID, relPath: relPath(), name: "table.tsv", mime: "text/tab-separated-values",
      bytes, sourceRef: "kernel-turn:test",
    });
    assert.equal(first.status, "created");
    const row = await prisma.projectFile.findFirstOrThrow({ where: { id: first.fileId } });
    assert.equal(row.byteFidelity, "generated");
    assert.equal(row.uploadMethod, "agent");
    assert.equal(row.sourceRef, "kernel-turn:test");
    assert.equal(readFileSync(blobPath(relPath().split("/"))).toString("utf8"), "a\tb\n1\t2\n");
  });

  it("reuses the row when the bytes are identical (re-publish is a no-op)", async () => {
    const bytes = Buffer.from("a\tb\n1\t2\n", "utf8");
    const before = await prisma.projectFile.count({ where: { projectId: PID } });
    const again = await registerPublishedFile({
      userId: UID, projectId: PID, relPath: relPath(), name: "table.tsv", mime: "text/tab-separated-values", bytes,
    });
    assert.equal(again.status, "unchanged");
    assert.equal(await prisma.projectFile.count({ where: { projectId: PID } }), before, "no second row");
  });

  it("updates the same row in place when the bytes change", async () => {
    const bytes = Buffer.from("a\tb\n1\t3\n", "utf8");
    const updated = await registerPublishedFile({
      userId: UID, projectId: PID, relPath: relPath(), name: "table.tsv", mime: "text/tab-separated-values", bytes,
    });
    assert.equal(updated.status, "updated");
    const rows = await prisma.projectFile.findMany({ where: { projectId: PID, relPath: relPath() } });
    assert.equal(rows.length, 1, "changed bytes must not fork the row");
    assert.equal(rows[0].sha256, updated.sha256);
    assert.equal(rows[0].size, 8n);
  });

  it("refuses bytes that do not match the claimed sha256", async () => {
    await assert.rejects(
      () => registerPublishedFile({
        userId: UID, projectId: PID, relPath: relPath(), name: "table.tsv", mime: "text/tab-separated-values",
        bytes: Buffer.from("a\tb\n9\t9\n", "utf8"), sha256: "d".repeat(64),
      }),
      /published_file_sha_mismatch/,
    );
  });
});

describe("publishRunArtifacts: worker artifacts reach the results dock", () => {
  const runId = `run-publish-${suffix}`;

  it("publishes every artifact under out/<conversationId>/", async () => {
    const table = await stage(runId, "deg.tsv", "text/tab-separated-values", "gene\tlog2fc\nTP53\t1.2\n");
    const plot = await stage(runId, "volcano.png", "image/png", "not-a-real-png");
    const outcome = await publishRunArtifacts({
      runId, userId: UID, projectId: PID, conversationId: CONVERSATION, artifacts: [table, plot],
    });
    assert.deepEqual(outcome.failed, []);
    assert.deepEqual([...outcome.published].sort(), ["deg.tsv", "volcano.png"]);

    // Scoped to this run's two artifacts: an earlier case already published
    // `table.tsv` into the same `out/<conversationId>/`, and it must not be
    // counted as if this run produced it.
    const rows = await prisma.projectFile.findMany({
      where: {
        projectId: PID,
        relPath: { contains: `/out/${CONVERSATION}/` },
        name: { in: ["deg.tsv", "volcano.png"] },
      },
    });
    assert.equal(rows.length, 2);
    const tableRow = rows.find((row) => row.name === "deg.tsv");
    assert.ok(tableRow);
    assert.equal(tableRow.sha256, table.sha256);
    assert.equal(tableRow.kind, "output");
    assert.equal(tableRow.sourceRef, `agent-artifact:${table.id}`);
    assert.equal(rows.find((row) => row.name === "volcano.png")?.kind, "plot");
  });

  it("is idempotent: a second publish adds no rows and reports skipped", async () => {
    const table = await stage(runId, "deg.tsv", "text/tab-separated-values", "gene\tlog2fc\nTP53\t1.2\n");
    const plot = await stage(runId, "volcano.png", "image/png", "not-a-real-png");
    const countBefore = await prisma.projectFile.count({ where: { projectId: PID } });
    const outcome = await publishRunArtifacts({
      runId, userId: UID, projectId: PID, conversationId: CONVERSATION, artifacts: [table, plot],
    });
    assert.deepEqual(outcome.published, [], "republish publishes nothing new");
    assert.deepEqual([...outcome.skipped].sort(), ["deg.tsv", "volcano.png"]);
    assert.equal(await prisma.projectFile.count({ where: { projectId: PID } }), countBefore);
  });

  it("repairs a deleted blob on the next publish", async () => {
    const table = await stage(runId, "deg.tsv", "text/tab-separated-values", "gene\tlog2fc\nTP53\t1.2\n");
    rmSync(blobPath([UID, PID, "out", CONVERSATION, "deg.tsv"]), { force: true });
    const outcome = await publishRunArtifacts({
      runId, userId: UID, projectId: PID, conversationId: CONVERSATION, artifacts: [table],
    });
    assert.deepEqual(outcome.published, ["deg.tsv"], "a row whose blob vanished is rewritten");
    assert.equal(
      readFileSync(blobPath([UID, PID, "out", CONVERSATION, "deg.tsv"])).toString("utf8"),
      "gene\tlog2fc\nTP53\t1.2\n",
    );
  });

  it("collects one bad artifact into failed and still publishes the good one", async () => {
    const good = await stage(runId, "summary.md", "text/plain", "# summary\n");
    const missing = {
      id: randomUUID(), name: "gone.csv", uri: `biomni-artifact://sha256/${"e".repeat(64)}`,
      mediaType: "text/csv", sizeBytes: 10, sha256: "e".repeat(64),
    };
    const outcome = await publishRunArtifacts({
      runId, userId: UID, projectId: PID, conversationId: CONVERSATION, artifacts: [missing, good],
    });
    assert.deepEqual(outcome.published, ["summary.md"]);
    assert.equal(outcome.failed.length, 1);
    assert.equal(outcome.failed[0].name, "gone.csv");
    assert.equal(outcome.failed[0].code, "artifact_missing");
  });
});
