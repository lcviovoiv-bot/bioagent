/**
 * 结果集复制到 uploads 验收（上游 `/v2/files/results/copy-to-uploads/stream`）。
 *
 * 覆盖：成功复制、重名处理、部分失败清单、重复调用幂等、越权访问。
 * 语义见 `src/lib/files/result-copy.ts`：复制而非移动；同名同字节跳过，
 * 同名异字节进 `failed[]`；批量里有坏产物不影响其余。
 */
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { PrismaClient } from "@prisma/client";

const directory = mkdtempSync(join(tmpdir(), "collab-result-copy-"));
const dbFile = join(directory, "copy.db");
process.env.NODE_ENV = "test";
process.env.BIOMNI_TEST_MODE = "1";
process.env.BIOMNI_CONTROL_PROXY = "0";
process.env.DATABASE_URL = "file:" + dbFile.replaceAll("\\", "/");
process.env.BIOMNI_ARTIFACT_ROOT = join(directory, "artifacts");

const OWNER = "u-copy-owner";
const VIEWER = "u-copy-viewer";
const STRANGER = "u-copy-stranger";
const P1 = "p-copy-one";
const P2 = "p-copy-two";
const RUN = "run-copy-main";
const RUN_DUP = "run-copy-dup";
const RUN_PARTIAL = "run-copy-partial";

let prisma: PrismaClient;
let route: typeof import("../src/app/api/files/results/copy-to-uploads/route");
let blobPath: (parts: string[]) => string;
let stageRunArtifact: typeof import("../src/lib/agent/runtime/artifact-storage").stageRunArtifact;
const sessionTokens = new Map<string, string>();

function req(userId: string | null, method: string, body?: unknown): Request {
  const headers = new Headers();
  if (userId) headers.set("x-auth-token", sessionTokens.get(userId)!);
  if (body !== undefined) headers.set("content-type", "application/json");
  return new Request("http://localhost/api", {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

async function bodyOf<T>(response: Response): Promise<T> {
  return (await response.json()) as T;
}

async function seedArtifact(runId: string, name: string, content: string, mediaType = "text/csv") {
  const manifest = await stageRunArtifact({
    runId,
    ownerUserId: OWNER,
    projectId: P1,
    name,
    mediaType,
    bytes: Buffer.from(content),
    origin: { kind: "worker", runId },
  });
  return prisma.agentArtifact.create({
    data: {
      id: `art-${runId}-${name}`.replace(/[^A-Za-z0-9_-]/g, "-"),
      runId,
      ownerUserId: OWNER,
      projectId: P1,
      name: manifest.name,
      uri: manifest.uri,
      mediaType: manifest.mediaType,
      sizeBytes: BigInt(manifest.sizeBytes),
      sha256: manifest.sha256,
    },
  });
}

before(async () => {
  new DatabaseSync(dbFile).close();
  execFileSync(
    process.execPath,
    [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate", "--accept-data-loss"],
    { env: { ...process.env }, stdio: "pipe" },
  );
  prisma = new PrismaClient();
  const auth = await import("../src/lib/auth");
  blobPath = (await import("../src/lib/files")).blobPath;
  ({ stageRunArtifact } = await import("../src/lib/agent/runtime/artifact-storage"));

  let phone = 13900008400;
  for (const id of [OWNER, VIEWER, STRANGER]) {
    await prisma.user.create({
      data: {
        id,
        nickname: id,
        orgName: "copy",
        phone: String(phone++),
        wallet: { create: { availableFen: 10_000, frozenFen: 0 } },
      },
    });
    sessionTokens.set(id, await auth.createUserSession(id));
  }
  await prisma.project.createMany({
    data: [
      { id: P1, userId: OWNER, name: "结果项目" },
      { id: P2, userId: OWNER, name: "目标项目" },
    ],
  });
  await prisma.projectMember.create({
    data: { id: `${P1}-m-viewer`, projectId: P1, userId: VIEWER, role: "viewer" },
  });
  for (const runId of [RUN, RUN_DUP, RUN_PARTIAL]) {
    await prisma.agentRun.create({
      data: {
        id: runId,
        userId: OWNER,
        projectId: P1,
        conversationId: `conv-${runId}`,
        status: "completed",
        engineVersion: "test",
        idempotencyKey: `idem-${runId}`,
        inputHash: "hash",
      },
    });
  }

  await seedArtifact(RUN, "report.csv", "gene,score\nBRCA1,0.91\n");
  await seedArtifact(RUN, "figure.png", "PNG-BYTES", "image/png");
  await seedArtifact(RUN_DUP, "report.csv", "gene,score\nTP53,0.44\n");
  await seedArtifact(RUN_PARTIAL, "ok.csv", "a,b\n1,2\n");
  // 行存在、字节不在：读取时完整性校验失败，必须进 failed[]。
  await prisma.agentArtifact.create({
    data: {
      id: "art-broken",
      runId: RUN_PARTIAL,
      ownerUserId: OWNER,
      projectId: P1,
      name: "broken.csv",
      uri: "biomni-artifact://sha256/" + "0".repeat(64),
      mediaType: "text/csv",
      sizeBytes: BigInt(9),
      sha256: "0".repeat(64),
    },
  });

  route = await import("../src/app/api/files/results/copy-to-uploads/route");
});

after(async () => {
  await prisma?.$disconnect().catch(() => undefined);
  try { rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* OS reclaims */ }
  try { rmSync(join(process.cwd(), "blobs", OWNER), { recursive: true, force: true }); } catch { /* ignore */ }
});

describe("结果集复制到 uploads", () => {
  it("成功复制到目标项目 in/ 子目录：原件保留、字节一致", async () => {
    const response = await route.POST(
      req(OWNER, "POST", { run_id: RUN, dest_project_id: P2, dest_path: "run-42" }),
    );
    assert.equal(response.status, 200, await response.clone().text());
    const result = await bodyOf<{
      ok: boolean;
      destDir: string;
      total: number;
      copied: string[];
      skipped: string[];
      failed: unknown[];
    }>(response);
    assert.equal(result.ok, true);
    assert.equal(result.total, 2);
    assert.deepEqual([...result.copied].sort(), ["figure.png", "report.csv"]);
    assert.deepEqual(result.skipped, []);
    assert.deepEqual(result.failed, []);
    assert.equal(result.destDir, `${OWNER}/${P2}/in/run-42`);

    const rows = await prisma.projectFile.findMany({
      where: { projectId: P2, relPath: { startsWith: `${OWNER}/${P2}/in/run-42/` } },
    });
    assert.equal(rows.length, 2);
    const csv = rows.find((row) => row.name === "report.csv")!;
    assert.equal(readFileSync(blobPath(csv.relPath.split("/")), "utf8"), "gene,score\nBRCA1,0.91\n");
    assert.equal(csv.uploadMethod, "copy");
    assert.equal(csv.byteFidelity, "exact");
    assert.equal(csv.sourceRef.startsWith("copy-of:"), true);

    // 复制不是移动：源产物仍可完整读回。
    const origin = await prisma.agentArtifact.findFirstOrThrow({ where: { runId: RUN, name: "report.csv" } });
    const { resolveRunArtifactBytes } = await import("../src/lib/agent/runtime/artifact-storage");
    const original = await resolveRunArtifactBytes({
      runId: RUN,
      uri: origin.uri,
      sha256: origin.sha256,
      sizeBytes: origin.sizeBytes,
    });
    assert.equal(original.toString("utf8"), "gene,score\nBRCA1,0.91\n");
  });

  it("重名：同名异字节进 failed[]（dest_conflict），既有上传一字节不动", async () => {
    const existingRel = `${OWNER}/${P1}/in/uploaded-report.csv`;
    const existingBytes = "user,upload\n1,2\n";
    mkdirSync(dirname(blobPath(existingRel.split("/"))), { recursive: true });
    writeFileSync(blobPath(existingRel.split("/")), existingBytes);
    const existingSha = createHash("sha256").update(existingBytes).digest("hex");
    const seeded = await prisma.projectFile.create({
      data: {
        projectId: P1, kind: "table", name: "report.csv", relPath: existingRel,
        mime: "text/csv", size: BigInt(Buffer.byteLength(existingBytes)), sha256: existingSha,
        uploadMethod: "direct", byteFidelity: "exact",
      },
    });

    const response = await route.POST(req(OWNER, "POST", { run_id: RUN_DUP, dest_project_id: P1 }));
    assert.equal(response.status, 200, await response.clone().text());
    const result = await bodyOf<{ ok: boolean; copied: string[]; failed: { name: string; code: string }[] }>(response);
    assert.equal(result.ok, false, "有失败的文件时整体不能报成功");
    assert.deepEqual(result.copied, []);
    assert.deepEqual(result.failed, [{ name: "report.csv", code: "dest_conflict" }]);

    const after = await prisma.projectFile.findUniqueOrThrow({ where: { id: seeded.id } });
    assert.equal(after.sha256, existingSha);
    assert.equal(readFileSync(blobPath(after.relPath.split("/")), "utf8"), existingBytes);
    // 冲突没有新建第二行。
    assert.equal(await prisma.projectFile.count({ where: { projectId: P1, name: "report.csv" } }), 1);
  });

  it("部分失败：坏产物进 failed[]，好产物照常复制", async () => {
    const response = await route.POST(req(OWNER, "POST", { run_id: RUN_PARTIAL, dest_project_id: P1 }));
    assert.equal(response.status, 200, await response.clone().text());
    const result = await bodyOf<{ ok: boolean; copied: string[]; failed: { name: string; code: string }[] }>(response);
    assert.equal(result.ok, false);
    assert.deepEqual(result.copied, ["ok.csv"]);
    assert.deepEqual(result.failed, [{ name: "broken.csv", code: "artifact_missing" }]);
    const row = await prisma.projectFile.findFirstOrThrow({ where: { projectId: P1, name: "ok.csv" } });
    assert.equal(readFileSync(blobPath(row.relPath.split("/")), "utf8"), "a,b\n1,2\n");
  });

  it("重复调用幂等：第二次全部 skipped，不新增行", async () => {
    const before = await prisma.projectFile.count({ where: { projectId: P2 } });
    const response = await route.POST(
      req(OWNER, "POST", { run_id: RUN, dest_project_id: P2, dest_path: "run-42" }),
    );
    assert.equal(response.status, 200);
    const result = await bodyOf<{ ok: boolean; copied: string[]; skipped: string[] }>(response);
    assert.equal(result.ok, true);
    assert.deepEqual(result.copied, []);
    assert.deepEqual([...result.skipped].sort(), ["figure.png", "report.csv"]);
    const afterCount = await prisma.projectFile.count({ where: { projectId: P2 } });
    assert.equal(afterCount, before);
  });

  it("越权访问：无关用户 404，项目只读成员 403", async () => {
    const stranger = await route.POST(req(STRANGER, "POST", { run_id: RUN, dest_project_id: P2 }));
    assert.equal(stranger.status, 404);
    assert.equal((await bodyOf<{ error: string }>(stranger)).error, "result_set_not_found");

    // viewer 能读 run 所在项目，但没有写目标项目的权限。
    const viewer = await route.POST(req(VIEWER, "POST", { run_id: RUN, dest_project_id: P1 }));
    assert.equal(viewer.status, 403);
    const body = await bodyOf<{ code: string }>(viewer);
    assert.equal(body.code, "project_read_only");
  });
});
