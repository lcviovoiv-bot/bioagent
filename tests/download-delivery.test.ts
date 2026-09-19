import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { execSync } from "child_process";
import { gunzipSync } from "zlib";
import { mkdir, rm, writeFile } from "fs/promises";
import { join } from "path";
import { hashSessionToken } from "../src/lib/auth";

const dbUrl = "file:./download-delivery-test.db";
process.env.DATABASE_URL = dbUrl;

const blobsRoot = join(process.cwd(), "blobs", "u-dl");

before(async () => {
  await rm("prisma/download-delivery-test.db", { force: true }).catch(() => undefined);
  await rm("prisma/download-delivery-test.db-journal", { force: true }).catch(() => undefined);
  execSync("npx prisma db push --skip-generate --accept-data-loss", {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "inherit",
  });
});

after(async () => {
  await rm("prisma/download-delivery-test.db", { force: true }).catch(() => undefined);
  await rm(blobsRoot, { recursive: true, force: true }).catch(() => undefined);
});

async function seedUserWithSession(prisma: PrismaClient, uid: string, phone: string) {
  await prisma.user.create({
    data: {
      id: uid,
      nickname: uid,
      orgName: "x",
      phone,
      wallet: { create: { availableFen: 1000, frozenFen: 0 } },
    },
  });
  const project = await prisma.project.create({ data: { userId: uid, name: "p" } });
  const token = `${uid}-session-token`;
  await prisma.session.create({
    data: { userId: uid, tokenHash: hashSessionToken(token), expiresAt: new Date(Date.now() + 3600_000) },
  });
  return { project, token };
}

describe("job delivery download gate", () => {
  it("refuses delivery before verified completion (409, not a partial package)", async () => {
    const prisma = new PrismaClient();
    const uid = "u-dl";
    const { project, token } = await seedUserWithSession(prisma, uid, "13900000081");
    await prisma.job.create({
      data: {
        id: "job_dl_running",
        userId: uid,
        projectId: project.id,
        pipelineId: "bulk-rnaseq-v1",
        adapter: "local",
        status: "running",
        cpus: 2,
        memMb: 4000,
        timeSec: 600,
      },
    });
    const { GET } = await import("../src/app/api/jobs/[id]/download/route");
    const res = await GET(
      new Request("http://localhost/api/jobs/job_dl_running/download", { headers: { "x-auth-token": token } }),
      { params: Promise.resolve({ id: "job_dl_running" }) },
    );
    assert.equal(res.status, 409);
    const body = (await res.json()) as { error: string };
    assert.match(body.error, /verified completion/);
    await prisma.$disconnect();
  });

  it("refuses delivery without a session (401)", async () => {
    const { GET } = await import("../src/app/api/jobs/[id]/download/route");
    const res = await GET(new Request("http://localhost/api/jobs/whatever/download"), {
      params: Promise.resolve({ id: "whatever" }),
    });
    assert.equal(res.status, 401);
  });

  it("streams a real gzip tarball for a completed job with verified content", async () => {
    const prisma = new PrismaClient();
    const uid = "u-dl2";
    const { project, token } = await seedUserWithSession(prisma, uid, "13900000082");
    const jobId = "job_dl_done";
    await prisma.job.create({
      data: {
        id: jobId,
        userId: uid,
        projectId: project.id,
        pipelineId: "bulk-rnaseq-v1",
        adapter: "local",
        status: "completed",
        cpus: 2,
        memMb: 4000,
        timeSec: 600,
        endedAt: new Date(),
      },
    });
    const outDir = join(process.cwd(), "blobs", uid, project.id, jobId, "out");
    await mkdir(outDir, { recursive: true });
    const report = "gene\tlog2fc\nA\t1.5\n";
    await writeFile(join(outDir, "report.tsv"), report, "utf8");

    const { GET } = await import("../src/app/api/jobs/[id]/download/route");
    const res = await GET(
      new Request(`http://localhost/api/jobs/${jobId}/download`, { headers: { "x-auth-token": token } }),
      { params: Promise.resolve({ id: jobId }) },
    );
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-type"), "application/gzip");
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.match(res.headers.get("content-disposition") ?? "", /delivery\.tgz/);

    const buf = Buffer.from(await res.arrayBuffer());
    assert.ok(buf.length > 2, "delivery body must not be empty");
    assert.equal(buf[0], 0x1f, "gzip magic byte 1");
    assert.equal(buf[1], 0x8b, "gzip magic byte 2");
    const tar = gunzipSync(buf).toString("latin1");
    assert.ok(tar.includes("report.tsv"), "tarball must contain the delivered file name");
    assert.ok(tar.includes(report.slice(0, 8)), "tarball must contain the delivered file content");
    await prisma.$disconnect();
  });
});
