import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  chooseUploadStrategy,
  DIRECT_MAX_BYTES,
  CHUNKED_MAX_BYTES,
  formatBytes,
} from "../src/lib/uploads/strategy";

const fixtureRoot = mkdtempSync(join(tmpdir(), "uploads-test-"));
const dbFile = join(fixtureRoot, "test.db");
const dbUrl = `file:${dbFile.replaceAll("\\", "/")}`;
const previous = { cwd: process.cwd(), databaseUrl: process.env.DATABASE_URL };
const clients: PrismaClient[] = [];
let appPrisma: typeof import("../src/lib/db").prisma;
process.env.DATABASE_URL = dbUrl;

function createTestClient() {
  const client = new PrismaClient();
  clients.push(client);
  return client;
}

before(async () => {
  // Initialize an actual SQLite file before schema push on Windows.
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(dbFile);
  try { db.exec("PRAGMA user_version=0"); } finally { db.close(); }
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "inherit",
  });
  ({ prisma: appPrisma } = await import("../src/lib/db"));
  await import("../src/lib/uploads/session");
  // All blobs belong to this fixture, never to the repository's shared store.
  process.chdir(fixtureRoot);
});

after(async () => {
  try {
    await Promise.all([...clients.map((client) => client.$disconnect()), appPrisma?.$disconnect()]);
  } finally {
    process.chdir(previous.cwd);
    if (previous.databaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previous.databaseUrl;
    await rm(fixtureRoot, { recursive: true, force: true });
  }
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
    const prisma = createTestClient();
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

    await assert.rejects(initUploadSession({
      userId: uid,
      name: "huge.fastq.gz",
      sizeBytes: 80 * 1024 * 1024,
    }), { status: 413 });

    await prisma.$disconnect();
  });
});

describe("delete uploaded file", () => {
  it("removes the row and blob for the owner, refuses strangers", async () => {
    const { saveDirectUpload, deleteProjectFile } = await import("../src/lib/uploads/session");
    const prisma = createTestClient();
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

describe("content-addressed re-upload", () => {
  it("keeps one row for the same name and reports the duplicate", async () => {
    const { saveDirectUpload } = await import("../src/lib/uploads/session");
    const prisma = createTestClient();
    const uid = "u-dup";
    await prisma.user.create({
      data: {
        id: uid,
        nickname: "dup",
        orgName: "x",
        phone: "13900000098",
        wallet: { create: { availableFen: 0, frozenFen: 0 } },
      },
    });

    const bytes = Buffer.from("gene,s1\nG1,5\nG2,7\n");
    const first = await saveDirectUpload({ userId: uid, file: new File([bytes], "matrix.csv") });
    assert.equal(first.duplicate, false, "a first upload is not a duplicate");

    await new Promise((r) => setTimeout(r, 15));
    const again = await saveDirectUpload({ userId: uid, file: new File([bytes], "matrix.csv") });
    assert.equal(again.duplicate, true, "the caller is told why nothing was added");
    assert.equal(again.file.id, first.file.id, "the existing row is reused");
    assert.ok(
      again.file.createdAt.getTime() > first.file.createdAt.getTime(),
      "the row is bumped so the re-upload shows at the top of the drive",
    );

    const rows = await prisma.projectFile.findMany({ where: { projectId: first.file.projectId } });
    assert.equal(rows.length, 1, "one name yields one row, no matter how many times it is sent");

    await prisma.$disconnect();
  });

  it("keeps a renamed copy as its own findable row", async () => {
    const { saveDirectUpload } = await import("../src/lib/uploads/session");
    const prisma = createTestClient();
    const uid = "u-rename";
    await prisma.user.create({
      data: {
        id: uid,
        nickname: "rename",
        orgName: "x",
        phone: "13900000099",
        wallet: { create: { availableFen: 0, frozenFen: 0 } },
      },
    });

    // Content addressing used to collapse these into one row, which silently
    // made the new name unsearchable and unselectable for a new task.
    const bytes = Buffer.from("gene,s1\nG1,5\nG2,7\n");
    const first = await saveDirectUpload({ userId: uid, file: new File([bytes], "matrix.csv") });
    const renamed = await saveDirectUpload({ userId: uid, file: new File([bytes], "matrix-copy.csv") });

    assert.equal(renamed.duplicate, false, "a different name is a new file, not a duplicate");
    assert.notEqual(renamed.file.id, first.file.id);
    assert.equal(renamed.file.name, "matrix-copy.csv");

    const projectId = first.file.projectId;
    const byNewName = await prisma.projectFile.findMany({ where: { projectId, name: "matrix-copy.csv" } });
    assert.equal(byNewName.length, 1, "the new name is queryable, so the drive and the picker can find it");
    const rows = await prisma.projectFile.findMany({ where: { projectId } });
    assert.equal(rows.length, 2, "both names survive");

    await prisma.$disconnect();
  });

  it("replaces the row in place when the same name carries new bytes", async () => {
    const { saveDirectUpload } = await import("../src/lib/uploads/session");
    const prisma = createTestClient();
    const uid = "u-replace";
    await prisma.user.create({
      data: {
        id: uid,
        nickname: "replace",
        orgName: "x",
        phone: "13900000100",
        wallet: { create: { availableFen: 0, frozenFen: 0 } },
      },
    });

    const first = await saveDirectUpload({ userId: uid, file: new File([Buffer.from("a,b\n1,2\n")], "same.csv") });
    const second = await saveDirectUpload({ userId: uid, file: new File([Buffer.from("a,b\n3,4\n5,6\n")], "same.csv") });

    assert.equal(second.file.id, first.file.id, "one visible name means one row");
    const rows = await prisma.projectFile.findMany({ where: { projectId: first.file.projectId } });
    assert.equal(rows.length, 1);
    assert.equal(rows[0].size, BigInt(12), "the row points at the newest bytes");

    const blob = await readFile(join(process.cwd(), "blobs", rows[0].relPath));
    assert.deepEqual(blob, Buffer.from("a,b\n3,4\n5,6\n"), "the stored bytes are the last upload, verbatim");

    await prisma.$disconnect();
  });
});
