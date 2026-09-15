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

before(() => {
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

    // Force chunked path with a synthetic size just over 50MB, but only upload tiny
    // real bytes by creating a custom small session is awkward; instead init with 60MB
    // and upload empty-sized? Validation requires full middle parts.
    // Use init with size = 3 * 1024 and monkey… Better: call put on a handcrafted session.
    const partSize = 1024;
    const parts = [Buffer.alloc(partSize, 1), Buffer.alloc(partSize, 2), Buffer.alloc(500, 3)];
    const sizeBytes = parts.reduce((n, b) => n + b.length, 0);

    // init with real size using chooseUploadStrategy → direct for 2.5KB.
    // Handcraft chunked session:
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
    const disk = await readFile(join(process.cwd(), "blobs", done.file.relPath));
    assert.equal(disk.length, sizeBytes);
    assert.equal(disk.subarray(0, 3).equals(Buffer.from([1, 1, 1])), true);

    // also smoke init auto-select for >50MB metadata only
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
