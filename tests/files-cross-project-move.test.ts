import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";

import type { PrismaClient } from "@prisma/client";
import type { moveProjectFile as MoveProjectFile } from "../src/lib/files/cross-project-move";

/**
 * 文件跨项目搬移（对齐上游 `POST /v2/files/move-to-path {dest_project_id}`）。
 *
 * 钉住四件事：
 *   - 搬移是「一次服务端搬迁」：库里的 `projectId` + `relPath` 前缀一起换，字节到新位置；
 *   - 目标项目必须是自己名下的，否则 404 且源不动；
 *   - 目标已有同名行或已有字节 → 409，绝不覆盖；
 *   - 文件夹显式拒绝（上游走 SSE 进度流），不静默半成功。
 */
const tmpBase = existsSync("E:/workbuddy/_tmp") ? "E:/workbuddy/_tmp" : tmpdir();
const testDirectory = mkdtempSync(join(tmpBase, "biomni-move-"));
const dbFile = join(testDirectory, "move.db");
const dbUrl = `file:${dbFile.replaceAll("\\", "/")}`;
process.env.DATABASE_URL = dbUrl;
process.env.NODE_ENV = "test";
process.env.BIOMNI_TEST_MODE = "1";

const suffix = randomUUID().slice(0, 8);
const UID = `u-move-${suffix}`;
const OTHER = `u-move-other-${suffix}`;
const P1 = `p-move-a-${suffix}`;
const P2 = `p-move-b-${suffix}`;
const PFOREIGN = `p-move-foreign-${suffix}`;

let prisma: PrismaClient;
let moveProjectFile: typeof MoveProjectFile;
let CrossProjectMoveError: typeof import("../src/lib/files/cross-project-move").CrossProjectMoveError;
let blobPath: (parts: string[]) => string;

async function seedBlob(relPath: string, text: string) {
  const full = blobPath(relPath.split("/"));
  await mkdir(dirname(full), { recursive: true });
  await writeFile(full, text);
}

async function fileRow(input: { id: string; projectId: string; relPath: string; kind?: string }) {
  const full = blobPath(input.relPath.split("/"));
  let size = 0;
  try {
    size = (await readFile(full)).byteLength;
  } catch {
    size = 0;
  }
  return prisma.projectFile.create({
    data: {
      id: input.id,
      projectId: input.projectId,
      kind: input.kind ?? "data",
      name: input.relPath.split("/").pop() ?? "f",
      relPath: input.relPath,
      mime: input.kind === "folder" ? "inode/directory" : "text/plain",
      size: BigInt(size),
      uploadMethod: "direct",
      byteFidelity: "exact",
    },
  });
}

before(async () => {
  const { DatabaseSync } = await import("node:sqlite");
  new DatabaseSync(dbFile).close();
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "pipe",
  });

  const db = await import("../src/lib/db");
  prisma = db.prisma;
  const lib = await import("../src/lib/files/cross-project-move");
  moveProjectFile = lib.moveProjectFile;
  CrossProjectMoveError = lib.CrossProjectMoveError;
  blobPath = (await import("../src/lib/files")).blobPath;

  await prisma.user.create({
    data: {
      id: UID,
      nickname: `move-${suffix}`,
      orgName: "test",
      phone: `137${String(Date.now()).slice(-8)}`,
      wallet: { create: { availableFen: 0, frozenFen: 0 } },
    },
  });
  await prisma.user.create({
    data: {
      id: OTHER,
      nickname: `move-other-${suffix}`,
      orgName: "test",
      phone: `138${String(Date.now()).slice(-8)}`,
      wallet: { create: { availableFen: 0, frozenFen: 0 } },
    },
  });
  for (const [id, userId] of [[P1, UID], [P2, UID], [PFOREIGN, OTHER]] as const) {
    await prisma.project.create({ data: { id, userId, name: id } });
  }
});

after(async () => {
  await prisma?.$disconnect().catch(() => undefined);
  try { rmSync(testDirectory, { recursive: true, force: true }); } catch { /* safe-delete shim may refuse */ }
  try { rmSync(join(process.cwd(), "blobs", UID), { recursive: true, force: true }); } catch { /* ignore */ }
});

describe("cross-project file move", () => {
  it("rewrites projectId, relPath prefix and blob location in one move", async () => {
    const rel = `${UID}/${P1}/uploads/report.csv`;
    await seedBlob(rel, "a,b\n1,2\n");
    await fileRow({ id: "f1", projectId: P1, relPath: rel });

    const result = await moveProjectFile({ userId: UID, fileId: "f1", destProjectId: P2 });
    assert.equal(result.moved, true);
    assert.equal(result.fromProjectId, P1);
    assert.equal(result.destProjectId, P2);
    const expected = `${UID}/${P2}/report.csv`;
    assert.equal(result.relPath, expected);

    const row = await prisma.projectFile.findUniqueOrThrow({ where: { id: "f1" } });
    assert.equal(row.projectId, P2);
    assert.equal(row.relPath, expected);
    assert.equal(await readFile(blobPath(expected.split("/")), "utf8"), "a,b\n1,2\n");
    assert.equal(existsSync(blobPath(rel.split("/"))), false, "source bytes must not be left behind");
  });

  it("lands inside the destination folder when destFolderId is given", async () => {
    const rel = `${UID}/${P1}/uploads/second.csv`;
    await seedBlob(rel, "x\n");
    await fileRow({ id: "f2", projectId: P1, relPath: rel });
    await fileRow({ id: "d2", projectId: P2, relPath: `${UID}/${P2}/folders/${"d2"}`, kind: "folder" });

    const result = await moveProjectFile({ userId: UID, fileId: "f2", destProjectId: P2, destFolderId: "d2" });
    assert.equal(result.relPath, `${UID}/${P2}/folders/d2/second.csv`);
    assert.equal(await readFile(blobPath(result.relPath.split("/")), "utf8"), "x\n");
  });

  it("refuses a foreign destination project and leaves the source untouched", async () => {
    const rel = `${UID}/${P1}/uploads/keep.csv`;
    await seedBlob(rel, "keep\n");
    await fileRow({ id: "f3", projectId: P1, relPath: rel });

    await assert.rejects(
      () => moveProjectFile({ userId: UID, fileId: "f3", destProjectId: PFOREIGN }),
      (error: unknown) => error instanceof CrossProjectMoveError && error.code === "dest_project_not_found" && error.status === 404,
    );
    const row = await prisma.projectFile.findUniqueOrThrow({ where: { id: "f3" } });
    assert.equal(row.projectId, P1);
    assert.equal(row.relPath, rel);
    assert.equal(existsSync(blobPath(rel.split("/"))), true);
  });

  it("refuses to overwrite an existing name at the destination", async () => {
    const rel = `${UID}/${P1}/uploads/clash.csv`;
    const dest = `${UID}/${P2}/clash.csv`;
    await seedBlob(rel, "source\n");
    await seedBlob(dest, "occupied\n");
    await fileRow({ id: "f4", projectId: P1, relPath: rel });
    await fileRow({ id: "f5", projectId: P2, relPath: dest });

    await assert.rejects(
      () => moveProjectFile({ userId: UID, fileId: "f4", destProjectId: P2 }),
      (error: unknown) => error instanceof CrossProjectMoveError && error.code === "dest_conflict" && error.status === 409,
    );
    assert.equal(await readFile(blobPath(dest.split("/")), "utf8"), "occupied\n");
    assert.equal(await readFile(blobPath(rel.split("/")), "utf8"), "source\n");
  });

  it("rejects folder moves instead of half-moving a subtree", async () => {
    await fileRow({ id: "f6", projectId: P1, relPath: `${UID}/${P1}/folders/f6`, kind: "folder" });
    await assert.rejects(
      () => moveProjectFile({ userId: UID, fileId: "f6", destProjectId: P2 }),
      (error: unknown) => error instanceof CrossProjectMoveError && error.code === "folder_move_requires_stream",
    );
  });

  it("is a no-op when the file is already at the destination", async () => {
    const rel = `${UID}/${P2}/idempotent.csv`;
    await seedBlob(rel, "same\n");
    await fileRow({ id: "f7", projectId: P2, relPath: rel });
    const result = await moveProjectFile({ userId: UID, fileId: "f7", destProjectId: P2 });
    assert.equal(result.moved, false);
    assert.equal(result.relPath, rel);
  });
});
