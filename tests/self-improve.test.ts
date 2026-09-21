import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execSync } from "child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// Deterministic, DB-isolated, no-LLM environment for the self-improvement loop.
const dbUrl = "file:./self-improve.db";
process.env.DATABASE_URL = dbUrl;
process.env.BIOGENIUS_CHAT_LLM = "0";
process.env.BIOGENIUS_SELF_IMPROVE = "1";
const lessonsRoot = mkdtempSync(join(tmpdir(), "bg-lessons-"));
process.env.BIOGENIUS_LESSONS_ROOT = lessonsRoot;

before(async () => {
  const { rm } = await import("fs/promises");
  await rm("prisma/self-improve.db", { force: true }).catch(() => undefined);
  await rm("prisma/self-improve.db-journal", { force: true }).catch(() => undefined);
  execSync("npx prisma db push --skip-generate --accept-data-loss", {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "inherit",
  });
});

after(async () => {
  const { unlink } = await import("fs/promises");
  await unlink("prisma/self-improve.db").catch(() => undefined);
});

const FAIL_A = "批次校验失败：每个分组至少 2 个样本";
const FAIL_A_VARIANT =
  "批次校验失败：每个分组至少 2 个样本 (job yh-6048123, retry 2, sha 0123456789abcdef0123456789abcdef)";

async function seedFailedJob(prisma: import("@prisma/client").PrismaClient, jobId: string, error: string) {
  const uid = `u-${jobId}`;
  await prisma.user.create({
    data: {
      id: uid,
      nickname: "t",
      orgName: "x",
      phone: "13900000090",
      wallet: { create: { availableFen: 100, frozenFen: 0 } },
    },
  });
  const project = await prisma.project.create({ data: { userId: uid, name: "t" } });
  const plan = await prisma.analysisPlan.create({
    data: { userId: uid, projectId: project.id, pipelineId: "bulk-rnaseq-fastq-v1", paramsJson: "{}" },
  });
  await prisma.job.create({
    data: {
      id: jobId,
      userId: uid,
      projectId: project.id,
      planId: plan.id,
      pipelineId: "bulk-rnaseq-fastq-v1",
      adapter: "hpc-agent",
      status: "failed",
      error,
      logTail: "star: BAM sorting done\nfastqc: exit 0",
      cpus: 4,
      memMb: 8192,
      timeSec: 1800,
    },
  });
}

describe("self-improvement loop (L1-L5)", () => {
  it("L1/L3: failure signatures ignore ids, numbers and hashes", async () => {
    const { failureSignature } = await import("../src/lib/ops/param-tune");
    const s1 = failureSignature(FAIL_A);
    const s2 = failureSignature(FAIL_A_VARIANT);
    assert.equal(s1, s2, "ids/numbers/hashes must normalize away");
    assert.ok(s1.length > 0 && s1.length <= 200);
  });
  it("L1: ingest is idempotent and proposes an ops review only on first signature", async () => {
    const { PrismaClient } = await import("@prisma/client");
    const prisma = new PrismaClient();
    const { ingestFailedJob } = await import("../src/lib/ops/postmortem");
    const { LESSONS_ROOT, lessonFileForJob } = await import("../src/lib/ops/lessons");

    await seedFailedJob(prisma, "job_l1a", FAIL_A);
    const first = await ingestFailedJob("job_l1a");
    assert.ok(first?.created, "first ingest must create a lesson");
    const file = lessonFileForJob(LESSONS_ROOT, "job_l1a");
    assert.ok(existsSync(file));

    const again = await ingestFailedJob("job_l1a");
    assert.equal(again, null, "second ingest of the same job must be a no-op");

    // A different job with the SAME signature: tune reinforced, no new review.
    await seedFailedJob(prisma, "job_l1b", FAIL_A_VARIANT);
    const third = await ingestFailedJob("job_l1b");
    assert.ok(third?.created);

    const tune = await prisma.paramTune.findUniqueOrThrow({
      where: { pipelineId_signature: { pipelineId: "bulk-rnaseq-fastq-v1", signature: first.signature } },
    });
    assert.equal(tune.hits, 2, "the recurring signature reinforces the tune");
    const reviews = await prisma.opsChangeRequest.findMany({ where: { action: "lesson.review" } });
    assert.equal(reviews.length, 1, "ops queue gets one entry per new signature");
    assert.equal(reviews[0].status, "pending");
    await prisma.$disconnect();
  });

  it("L2: lessons are retrievable; L3: diagnosis merges the remembered patch", async () => {
    const { searchLessons } = await import("../src/lib/ops/lessons");
    const hits = searchLessons("每个分组至少", { pipelineId: "bulk-rnaseq-fastq-v1" });
    assert.ok(hits.length >= 1, "sedimented lesson must be searchable");
    assert.equal(hits[0].pipelineId, "bulk-rnaseq-fastq-v1");

    const { diagnoseFailurePreferred } = await import("../src/lib/agent/revise");
    const { failureSignature } = await import("../src/lib/ops/param-tune");
    const { PrismaClient } = await import("@prisma/client");
    const prisma = new PrismaClient();
    const tune = await prisma.paramTune.findUniqueOrThrow({
      where: {
        pipelineId_signature: {
          pipelineId: "bulk-rnaseq-fastq-v1",
          signature: failureSignature(FAIL_A),
        },
      },
    });
    const patch = JSON.parse(tune.patchJson) as Record<string, unknown>;
    assert.ok(Object.keys(patch).length > 0, "the rule diagnosis must have recorded a patch");

    const proposal = await diagnoseFailurePreferred({
      id: "job_new",
      pipelineId: "bulk-rnaseq-fastq-v1",
      error: FAIL_A_VARIANT,
      logTail: "",
      params: { species: "mouse" },
    });
    for (const [k, v] of Object.entries(patch)) {
      assert.deepEqual(proposal.params[k], v, `tuned key ${k} must be merged into the proposal`);
    }
    assert.equal(proposal.params.species, "mouse", "original params survive the merge");
    await prisma.$disconnect();
  });

  it("L4: lesson.publish goes through propose → approve → apply with a token", async () => {
    const { PrismaClient } = await import("@prisma/client");
    const prisma = new PrismaClient();
    const admin = await prisma.adminUser.create({
      data: { username: "ops-reviewer-selftest", passwordHash: "!", role: "super" },
    });
    const { proposeChange, decideChange, applyChange } = await import("../src/lib/ops/ai-ops");

    const content = "<!-- biogenius-lesson {\"jobId\":\"job_l4\",\"pipelineId\":\"bulk-rnaseq-fastq-v1\",\"signature\":\"curated\",\"source\":\"llm\",\"createdAt\":\"2026-09-21T00:00:00.000Z\"} -->\n# curated\n\n人工修订后的复盘结论。\n";
    const change = await proposeChange({
      proposedById: admin.id,
      action: "lesson.publish",
      payload: { jobId: "job_l4", content },
      reason: "curate lesson",
    });
    const { approvalToken } = await decideChange({
      changeRequestId: change.id,
      reviewerId: admin.id,
      decision: "approve",
    });
    assert.ok(approvalToken, "approval must mint a token");
    const applied = await applyChange({ changeRequestId: change.id, approvalToken: approvalToken!, actorId: admin.id });
    assert.equal(applied.change.status, "applied");
    const written = readFileSync(join(lessonsRoot, "job_l4.lesson.md"), "utf8");
    assert.ok(written.includes("人工修订后的复盘结论"));

    // Path traversal must be rejected before any filesystem/git effect.
    const evil = await proposeChange({
      proposedById: admin.id,
      action: "lesson.publish",
      payload: { jobId: "../evil", content: "nope" },
      reason: "attack",
    });
    const { approvalToken: evilToken } = await decideChange({
      changeRequestId: evil.id,
      reviewerId: admin.id,
      decision: "approve",
    });
    await assert.rejects(
      () => applyChange({ changeRequestId: evil.id, approvalToken: evilToken!, actorId: admin.id }),
      /lesson_jobid_invalid/,
    );
    await prisma.$disconnect();
  });

  it("L5: code.propose rejects path traversal and non-allowlisted targets", async () => {
    const { PrismaClient } = await import("@prisma/client");
    const prisma = new PrismaClient();
    const admin = await prisma.adminUser.findUniqueOrThrow({ where: { username: "ops-reviewer-selftest" } });
    const { proposeChange, decideChange, applyChange } = await import("../src/lib/ops/ai-ops");

    for (const bad of ["../evil.ts", "C:/abs/evil.ts", "payloads/binary.exe"]) {
      const change = await proposeChange({
        proposedById: admin.id,
        action: "code.propose",
        payload: { files: [{ path: bad, content: "x" }], commitMessage: "attempt" },
        reason: "validation probe",
        sensitive: true,
      });
      const { approvalToken } = await decideChange({
        changeRequestId: change.id,
        reviewerId: admin.id,
        decision: "approve",
      });
      await assert.rejects(
        () => applyChange({ changeRequestId: change.id, approvalToken: approvalToken!, actorId: admin.id }),
        /files_invalid/,
        `${bad} must be rejected`,
      );
    }
    await prisma.$disconnect();
  });
});
