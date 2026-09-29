import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { execSync } from "child_process";
import { readFile } from "fs/promises";
import { join } from "path";
import {
  chooseUploadStrategy,
  DIRECT_MAX_BYTES,
  CHUNKED_MAX_BYTES,
  formatBytes,
} from "../src/lib/uploads/strategy";

const dbUrl = "file:./upload-test.db";
process.env.DATABASE_URL = dbUrl;

before(async () => {
  // Remove leftovers from a prior crashed run so `db push` always starts from
  // an empty database (Windows may keep the file locked by a lingering
  // Prisma engine; unlink failures are ignored on purpose).
  const { rm } = await import("fs/promises");
  await rm("prisma/upload-test.db", { force: true }).catch(() => undefined);
  await rm("prisma/upload-test.db-journal", { force: true }).catch(() => undefined);
  execSync("npx prisma db push --skip-generate --accept-data-loss", {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "inherit",
  });
});

after(async () => {
  const { unlink } = await import("fs/promises");
  await unlink("prisma/upload-test.db").catch(() => undefined);
});

describe("upload strategy auto-select", () => {
  it("uses direct under 50MB", () => {
    const s = chooseUploadStrategy(12 * 1024 * 1024);
    assert.equal(s.method, "direct");
    assert.equal(s.partCount, 1);
  });

  it("uses chunked between 50MB and 5GB", () => {
    const s = chooseUploadStrategy(DIRECT_MAX_BYTES + 1);
    assert.equal(s.method, "chunked");
    assert.ok(s.partCount >= 7);
  });

  it("uses object_store above 5GB for tens-of-GB datasets", () => {
    const s = chooseUploadStrategy(CHUNKED_MAX_BYTES + 1);
    assert.equal(s.method, "object_store");
    const big = chooseUploadStrategy(40 * 1024 * 1024 * 1024);
    assert.equal(big.method, "object_store");
    assert.ok(big.partCount > 100);
    assert.match(formatBytes(40 * 1024 * 1024 * 1024), /GB/);
  });

  it("rejects over absolute max", () => {
    assert.throws(() => chooseUploadStrategy(51 * 1024 * 1024 * 1024));
  });
});

describe("chunked assemble", () => {
  it("accepts parts and completes without loading whole file via FormData", async () => {
    const { initUploadSession, putUploadPart, completeUploadSession } = await import("../src/lib/uploads/session");
    const prisma = new PrismaClient();
    const uid = "u-up";
    await prisma.user.create({
      data: {
        id: uid,
        nickname: "up",
        orgName: "x",
        phone: "13900000088",
        wallet: { create: { availableFen: 0, frozenFen: 0 } },
      },
    });

    const partSize = 1024;
    const parts = [Buffer.alloc(partSize, 1), Buffer.alloc(partSize, 2), Buffer.alloc(500, 3)];
    const sizeBytes = parts.reduce((n, b) => n + b.length, 0);

    const { ensureProject } = await import("../src/lib/hpc/jobs");
    const { newId } = await import("../src/lib/ids");
    const { blobPath } = await import("../src/lib/files");
    const { mkdir } = await import("fs/promises");
    const project = await ensureProject(uid);
    const id = newId("upl");
    await mkdir(blobPath([uid, project.id, "staging", id, "parts"]), { recursive: true });
    await prisma.uploadSession.create({
      data: {
        id,
        userId: uid,
        projectId: project.id,
        name: "big.tsv",
        mime: "text/tab-separated-values",
        sizeBytes: BigInt(sizeBytes),
        method: "chunked",
        partSize,
        partCount: parts.length,
        status: "pending",
        relPath: `${uid}/${project.id}/staging/${id}`,
      },
    });

    for (let i = 0; i < parts.length; i++) {
      await putUploadPart({ userId: uid, uploadId: id, partNumber: i, body: parts[i]! });
    }
    const done = await completeUploadSession({ userId: uid, uploadId: id });
    assert.equal(done.file.name, "big.tsv");
    assert.equal(done.file.uploadMethod, "chunked");
    assert.equal(Number(done.file.size), sizeBytes);
    // Route-layer regression guard: the complete response passes through
    // NextResponse.json, so a raw Prisma BigInt (sizeBytes) 500'd the merge
    // even though the file itself was created — UI reported 合并分片失败.
    assert.doesNotThrow(() => JSON.stringify(done.session));
    assert.equal(Number((done.session as unknown as { sizeBytes: bigint }).sizeBytes), sizeBytes);
    const disk = await readFile(join(process.cwd(), "blobs", done.file.relPath));
    assert.equal(disk.length, sizeBytes);
    assert.equal(disk.subarray(0, 3).equals(Buffer.from([1, 1, 1])), true);

    const init = await initUploadSession({
      userId: uid,
      name: "huge.fastq.gz",
      sizeBytes: 80 * 1024 * 1024,
    });
    assert.equal(init.strategy.method, "chunked");
    assert.equal(init.session.partCount, init.strategy.partCount);

    await prisma.$disconnect();
  });
});

describe("delete uploaded file", () => {
  it("removes the row and blob for the owner, refuses strangers", async () => {
    const { saveDirectUpload, deleteProjectFile } = await import("../src/lib/uploads/session");
    const prisma = new PrismaClient();
    const uid = "u-del";
    await prisma.user.create({
      data: {
        id: uid,
        nickname: "del",
        orgName: "x",
        phone: "13900000099",
        wallet: { create: { availableFen: 0, frozenFen: 0 } },
      },
    });

    const saved = await saveDirectUpload({
      userId: uid,
      file: new File([Buffer.from("gene,s1\nG1,5\n")], "tiny.csv"),
    });
    const fileId = saved.file.id;
    const diskPath = join(process.cwd(), "blobs", saved.file.relPath);
    await readFile(diskPath); // blob exists before delete

    // Ownership scoping: another user's delete must not touch the file.
    await assert.rejects(() => deleteProjectFile({ userId: "u-nobody", fileId }), /不存在/);
    await readFile(diskPath); // still there after the refused delete

    await deleteProjectFile({ userId: uid, fileId });
    const gone = await prisma.projectFile.findUnique({ where: { id: fileId } });
    assert.equal(gone, null);
    await assert.rejects(() => readFile(diskPath)); // blob removed from disk

    await prisma.$disconnect();
  });
});
