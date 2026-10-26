import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { execFileSync } from "child_process";
import { createHash } from "crypto";
import { mkdtempSync } from "fs";
import { readFile, rm } from "fs/promises";
import { tmpdir } from "os";
import { join, resolve } from "path";

// These routes import "@/lib/db" behind static imports; Prisma resolves the
// datasource URL lazily at first query, so setting env at module top works
// (same pattern as tests/sms.test.ts).
const testRoot = mkdtempSync(join(tmpdir(), "biogenius-hpc-agent-routes-"));
const dbFile = join(testRoot, "routes.db");
const dbUrl = `file:${dbFile.replaceAll("\\", "/")}`;
process.env.DATABASE_URL = dbUrl;
process.env.BIOGENIUS_AGENT_ID = "tianhe-main";
process.env.BIOGENIUS_AGENT_TOKEN = "hpc-agent-route-test-token";
process.env.BIOGENIUS_AGENT_PIPELINES = "bulk-rnaseq-fastq-v1";
process.env.BIOGENIUS_HPC_DEFAULT_QUEUE = "ft_test";
const eventsPath = join(testRoot, "events.ndjson");
process.env.BIOGENIUS_AGENT_EVENT_LOG = eventsPath;

const AGENT_ID = "tianhe-main";

function sha256Hex(buf: Buffer): string {
  return createHash("sha256").update(buf).digest("hex");
}

function authRequest(path: string, body: unknown) {
  return new Request(`http://localhost${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${process.env.BIOGENIUS_AGENT_TOKEN}`,
    },
    body: JSON.stringify(body),
  });
}

async function postClaim(body: { maxJobs?: number; capabilities?: string[] } = {}) {
  const { POST } = await import("../src/app/api/agents/claim/route");
  return POST(
    authRequest("/api/agents/claim", {
      agentId: AGENT_ID,
      capabilities: ["bulk-rnaseq-fastq-v1"],
      ...body,
    }),
  );
}

async function postStatus(
  jobId: string,
  leaseToken: string,
  status: string,
  extra: Record<string, unknown> = {},
) {
  const { POST } = await import("../src/app/api/agents/jobs/[id]/status/route");
  return POST(authRequest(`/api/agents/jobs/${jobId}/status`, { agentId: AGENT_ID, leaseToken, status, ...extra }), {
    params: Promise.resolve({ id: jobId }),
  });
}

async function postUpload(jobId: string, leaseToken: string, body: Record<string, unknown>) {
  const { POST } = await import("../src/app/api/agents/jobs/[id]/upload/route");
  return POST(authRequest(`/api/agents/jobs/${jobId}/upload`, { agentId: AGENT_ID, leaseToken, ...body }), {
    params: Promise.resolve({ id: jobId }),
  });
}

function jobData(overrides: Record<string, unknown>) {
  return {
    pipelineId: "bulk-rnaseq-fastq-v1",
    adapter: "hpc-agent",
    status: "queued",
    cpus: 4,
    memMb: 8000,
    timeSec: 3600,
    ...overrides,
  };
}

async function seedUser(prisma: PrismaClient, uid: string, phone: string, wallet?: { availableFen: number; frozenFen: number }) {
  await prisma.user.create({
    data: {
      id: uid,
      nickname: uid,
      orgName: "x",
      phone,
      wallet: wallet ? { create: wallet } : { create: { availableFen: 20000, frozenFen: 0 } },
    },
  });
  return prisma.project.create({ data: { userId: uid, name: "p" } });
}

before(async () => {
  // Bootstrap an owned SQLite file; never delete a fixed repository DB path.
  const { DatabaseSync } = await import("node:sqlite");
  new DatabaseSync(dbFile).close();
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "inherit",
  });
});

after(async () => {
  const { prisma } = await import("../src/lib/db");
  await prisma.$disconnect();
  await rm(testRoot, { recursive: true, force: true });
});

describe("hpc-agent claim/resume", () => {
  it("claims a fresh job with resume=false and immutable startedAt", async () => {
    const prisma = new PrismaClient();
    const project = await seedUser(prisma, "u-claim-fresh", "13900000071");
    const plan = await prisma.analysisPlan.create({ data: {
      userId: "u-claim-fresh", projectId: project.id, pipelineId: "bulk-rnaseq-fastq-v1",
      cpus: 4, memMb: 8000, timeSec: 3600, estimateFen: 100,
      paramsJson: JSON.stringify({ script: "/untrusted/override.sh" }),
    } });
    await prisma.job.create({
      data: jobData({ id: "job_claim_fresh", userId: "u-claim-fresh", projectId: project.id, planId: plan.id, externalId: "agent-job_claim_fresh" }),
    });
    const res = await postClaim({ maxJobs: 1 });
    assert.equal(res.status, 200);
    const body = (await res.json()) as { jobs: Array<{ jobId: string; pipelineId: string; resume: boolean; externalId: string; startedAt: string; leaseToken: string }> };
    const claimed = body.jobs.find((job) => job.jobId === "job_claim_fresh");
    assert.ok(claimed, "fresh job must be claimable");
    assert.equal(Object.hasOwn(claimed, "script"), false, "claim cannot select an agent-local executable");
    assert.equal(claimed.pipelineId, "bulk-rnaseq-fastq-v1");
    assert.equal(claimed.resume, false);
    assert.equal(claimed.externalId, "");
    assert.ok(claimed.leaseToken);
    const started = new Date(claimed.startedAt);
    assert.ok(!Number.isNaN(started.getTime()), "startedAt must be a parseable ISO timestamp");
    const row = await prisma.job.findUniqueOrThrow({ where: { id: "job_claim_fresh" } });
    assert.ok(row.agentLeaseToken);
    assert.ok(row.startedAt);
    assert.equal(row.startedAt.toISOString(), claimed.startedAt);
    await prisma.$disconnect();
  });

  it("resumes an already-submitted yh job with scheduler id + startedAt", async () => {
    const prisma = new PrismaClient();
    const project = await seedUser(prisma, "u-claim-resume", "13900000072");
    const startedAt = new Date("2026-01-02T03:04:05.000Z");
    const plan = await prisma.analysisPlan.create({ data: {
      userId: "u-claim-resume", projectId: project.id, pipelineId: "bulk-rnaseq-fastq-v1",
      cpus: 4, memMb: 8000, timeSec: 3600, estimateFen: 100,
      paramsJson: JSON.stringify({ script: "/untrusted/resume-override.sh" }),
    } });
    await prisma.job.create({
      data: jobData({
        id: "job_resume",
        userId: "u-claim-resume",
        projectId: project.id,
        planId: plan.id,
        status: "running",
        externalId: "yh-424242",
        agentId: AGENT_ID,
        startedAt,
      }),
    });
    const res = await postClaim({ maxJobs: 1 });
    assert.equal(res.status, 200);
    const body = (await res.json()) as { jobs: Array<{ jobId: string; resume: boolean; externalId: string; startedAt: string; leaseToken: string }> };
    const resumed = body.jobs.find((job) => job.jobId === "job_resume");
    assert.ok(resumed, "submitted job must be returned for resume");
    assert.equal(Object.hasOwn(resumed, "script"), false, "resume cannot override the local script map either");
    assert.equal(resumed.resume, true);
    assert.equal(resumed.externalId, "yh-424242");
    assert.equal(resumed.startedAt, startedAt.toISOString());
    assert.ok(resumed.leaseToken);
    await prisma.$disconnect();
  });
});

describe("hpc-agent status callbacks", () => {
  it("never overwrites startedAt and records elapsed correctly", async () => {
    const prisma = new PrismaClient();
    const project = await seedUser(prisma, "u-imm", "13900000073");
    await prisma.job.create({
      data: jobData({ id: "job_imm", userId: "u-imm", projectId: project.id, externalId: "agent-job_imm" }),
    });
    const claimRes = await postClaim({ maxJobs: 1 });
    const claimBody = (await claimRes.json()) as { jobs: Array<{ jobId: string; leaseToken: string; startedAt: string }> };
    const claimed = claimBody.jobs.find((job) => job.jobId === "job_imm");
    assert.ok(claimed);
    const baseline = new Date(claimed.startedAt).getTime();

    const first = await postStatus("job_imm", claimed.leaseToken, "running", { externalId: "yh-101", elapsedSec: 7 });
    assert.equal(first.status, 200);
    const afterFirst = await prisma.job.findUniqueOrThrow({ where: { id: "job_imm" } });
    assert.equal(afterFirst.startedAt?.getTime(), baseline, "startedAt must stay at the claim baseline");
    assert.equal(afterFirst.adapterElapsedSec, 7);

    const second = await postStatus("job_imm", claimed.leaseToken, "running", { externalId: "yh-101", elapsedSec: 42 });
    assert.equal(second.status, 200);
    const afterSecond = await prisma.job.findUniqueOrThrow({ where: { id: "job_imm" } });
    assert.equal(afterSecond.startedAt?.getTime(), baseline, "running callbacks must not reset startedAt");
    assert.equal(afterSecond.adapterElapsedSec, 42);
    assert.equal(afterSecond.externalId, "yh-101");
    await prisma.$disconnect();
  });

  it("marks dry-run terminal as non-billable and settles zero", async () => {
    const prisma = new PrismaClient();
    const project = await seedUser(prisma, "u-dry", "13900000074", { availableFen: 4000, frozenFen: 1000 });
    await prisma.job.create({
      data: jobData({
        id: "job_dry",
        userId: "u-dry",
        projectId: project.id,
        externalId: "agent-job_dry",
        bill: { create: { userId: "u-dry", estimateFen: 1000, frozenFen: 1000 } },
      }),
    });
    const claimRes = await postClaim({ maxJobs: 1 });
    const claimBody = (await claimRes.json()) as { jobs: Array<{ jobId: string; leaseToken: string }> };
    const claimed = claimBody.jobs.find((job) => job.jobId === "job_dry");
    assert.ok(claimed);

    const res = await postStatus("job_dry", claimed.leaseToken, "completed", {
      dryRun: true,
      executionMode: "dry_run",
      externalId: "yh-9",
      elapsedSec: 30,
      logTail: "dry-run done",
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as { status: string };
    assert.equal(body.status, "completed");

    const row = await prisma.job.findUnique({ where: { id: "job_dry" }, include: { bill: true } });
    assert.ok(row);
    assert.equal(row.status, "completed");
    assert.equal(row.adapterStatus, "completed");
    assert.ok(row.endedAt);
    assert.equal(row.agentLeaseToken, null, "lease must be released");
    const meta = JSON.parse(row.workflowMetaJson) as { agentExecutionMode?: string; agentDryRun?: boolean };
    assert.equal(meta.agentExecutionMode, "dry_run");
    assert.equal(meta.agentDryRun, true);
    assert.equal(row.bill?.status, "settled");
    assert.equal(row.bill?.actualFen, 0, "dry-run completion must not bill");
    const wallet = await prisma.userWallet.findUniqueOrThrow({ where: { userId: "u-dry" } });
    assert.equal(Number(wallet.frozenFen), 0);
    assert.equal(Number(wallet.availableFen), 5000, "freeze must be fully refunded");
    await prisma.$disconnect();
  });

  it("serves duplicate terminal callbacks idempotently", async () => {
    const prisma = new PrismaClient();
    const project = await seedUser(prisma, "u-dup", "13900000075");
    await prisma.job.create({
      data: jobData({ id: "job_dup", userId: "u-dup", projectId: project.id, externalId: "agent-job_dup" }),
    });
    const claimRes = await postClaim({ maxJobs: 1 });
    const claimBody = (await claimRes.json()) as { jobs: Array<{ jobId: string; leaseToken: string }> };
    const claimed = claimBody.jobs.find((job) => job.jobId === "job_dup");
    assert.ok(claimed);

    // Delivery must satisfy the SKU's declared acceptance outputs
    // (bulk-rnaseq-fastq-v1: counts.txt + task.log) or completion is refused.
    const first = await postUpload("job_dup", claimed.leaseToken, {
      manifest: [
        { path: "counts.txt", sizeBytes: 6, sha256: sha256Hex(Buffer.from("counts")) },
        { path: "task.log", sizeBytes: 4, sha256: sha256Hex(Buffer.from("log\n")) },
      ],
      files: [
        { path: "counts.txt", contentBase64: Buffer.from("counts").toString("base64"), sha256: sha256Hex(Buffer.from("counts")) },
        { path: "task.log", contentBase64: Buffer.from("log\n").toString("base64"), sha256: sha256Hex(Buffer.from("log\n")) },
      ],
    });
    assert.equal(first.status, 200);
    const terminal = await postStatus("job_dup", claimed.leaseToken, "completed", { externalId: "yh-10", elapsedSec: 15 });
    assert.equal(terminal.status, 200);
    const terminalBody = (await terminal.json()) as { status: string };
    assert.equal(terminalBody.status, "completed");

    // Retry after the lease was released must be a 200, not a 409.
    const second = await postStatus("job_dup", claimed.leaseToken, "completed", { externalId: "yh-10", elapsedSec: 15 });
    assert.equal(second.status, 200);
    const secondBody = (await second.json()) as { status: string };
    assert.equal(secondBody.status, "completed");
    await prisma.$disconnect();
  });

  it("rejects live completed without a verified manifest and fails the job", async () => {
    const prisma = new PrismaClient();
    const project = await seedUser(prisma, "u-gate", "13900000077", { availableFen: 5000, frozenFen: 800 });
    await prisma.job.create({
      data: jobData({
        id: "job_gate",
        userId: "u-gate",
        projectId: project.id,
        externalId: "agent-job_gate",
        bill: { create: { userId: "u-gate", estimateFen: 800, frozenFen: 800 } },
      }),
    });
    const claimRes = await postClaim({ maxJobs: 1 });
    const claimBody = (await claimRes.json()) as { jobs: Array<{ jobId: string; leaseToken: string }> };
    const claimed = claimBody.jobs.find((job) => job.jobId === "job_gate");
    assert.ok(claimed, "job_gate must be claimable");

    const res = await postStatus("job_gate", claimed.leaseToken, "completed", { externalId: "yh-77", elapsedSec: 25 });
    assert.equal(res.status, 422, "live completed without a verified upload manifest must be refused");
    const body = (await res.json()) as { status: string };
    assert.equal(body.status, "failed");

    const row = await prisma.job.findUnique({ where: { id: "job_gate" }, include: { bill: true } });
    assert.ok(row);
    assert.equal(row.status, "failed");
    assert.match(row.error ?? "", /artifact delivery incomplete or unverified/);
    assert.equal(row.agentLeaseToken, null, "lease must be released on gate rejection");
    assert.equal(row.bill?.status, "settled", "a gate-failed job must still settle its running bill");
    await prisma.$disconnect();
  });
});

describe("hpc-agent artifact upload", () => {
  it("enforces direct upload bound, sha256, and manifest completeness", async () => {
    const prisma = new PrismaClient();
    const project = await seedUser(prisma, "u-up", "13900000076");
    await prisma.job.create({
      data: jobData({
        id: "job_up",
        userId: "u-up",
        projectId: project.id,
        status: "running",
        agentId: AGENT_ID,
        agentLeaseToken: "tok-up",
        externalId: "yh-20",
        startedAt: new Date(),
      }),
    });

    const small = "gene\tvalue\nA\t1\n";
    const smallBuf = Buffer.from(small);
    const smallHash = sha256Hex(smallBuf);
    const bigBuf = Buffer.alloc(9 * 1024 * 1024, 7);
    const bigHash = sha256Hex(bigBuf);
    const refHash = "a".repeat(64);

    // Direct upload within the strict bound.
    const ok = await postUpload("job_up", "tok-up", {
      manifest: [{ path: "ok.tsv", sizeBytes: smallBuf.length, sha256: smallHash }],
      files: [{ path: "ok.tsv", contentBase64: smallBuf.toString("base64"), sha256: smallHash }],
    });
    assert.equal(ok.status, 200);
    let body = (await ok.json()) as { written: string[]; failed: Array<{ path: string; reason: string }>; manifestComplete: boolean };
    assert.deepEqual(body.written, ["ok.tsv"]);
    assert.equal(body.manifestComplete, true);

    // Oversized file is refused and the manifest is incomplete -> not completed.
    const oversized = await postUpload("job_up", "tok-up", {
      manifest: [{ path: "big.bin", sizeBytes: bigBuf.length, sha256: bigHash }],
      files: [{ path: "big.bin", contentBase64: bigBuf.toString("base64"), sha256: bigHash }],
    });
    assert.equal(oversized.status, 200);
    body = (await oversized.json()) as { written: string[]; failed: Array<{ path: string; reason: string }>; manifestComplete: boolean };
    assert.equal(body.written.includes("big.bin"), false);
    assert.equal(body.manifestComplete, false);
    const oversizeFailure = body.failed.find((item) => item.path === "big.bin");
    assert.ok(oversizeFailure);
    assert.match(oversizeFailure.reason, /exceeds direct upload limit/);

    // sha256 is mandatory for direct content.
    const noSha = await postUpload("job_up", "tok-up", {
      manifest: [{ path: "x.tsv", sizeBytes: smallBuf.length, sha256: smallHash }],
      files: [{ path: "x.tsv", contentBase64: smallBuf.toString("base64") }],
    });
    assert.equal(noSha.status, 200);
    body = (await noSha.json()) as { written: string[]; failed: Array<{ path: string; reason: string }>; manifestComplete: boolean };
    assert.match(body.failed[0].reason, /sha256 required/);
    assert.equal(body.manifestComplete, false);

    // Large artifact arrives as a shared-storage reference, not base64.
    const ref = await postUpload("job_up", "tok-up", {
      manifest: [{ path: "ref.bam", sizeBytes: 999, sha256: refHash, ref: "share://tianhe-main/job_up/ref.bam" }],
      references: [{ path: "ref.bam", sizeBytes: 999, sha256: refHash, ref: "share://tianhe-main/job_up/ref.bam" }],
    });
    assert.equal(ref.status, 200);
    body = (await ref.json()) as { written: string[]; referenced: Array<{ path: string; ref: string }>; failed: Array<{ path: string; reason: string }>; manifestComplete: boolean };
    assert.deepEqual(body.referenced.map((entry) => entry.path), ["ref.bam"]);
    assert.equal(body.manifestComplete, true);

    // Manifest entry with no delivery -> partial -> not completed.
    const partial = await postUpload("job_up", "tok-up", {
      manifest: [{ path: "ghost.txt", sizeBytes: 1, sha256: refHash }],
    });
    assert.equal(partial.status, 200);
    body = (await partial.json()) as { written: string[]; failed: Array<{ path: string; reason: string }>; manifestComplete: boolean };
    assert.equal(body.manifestComplete, false);
    assert.match(body.failed[0].reason, /not delivered/);

    // Old agent payload (files only, no manifest) remains backward-safe.
    const legacy = await postUpload("job_up", "tok-up", {
      files: [{ path: "legacy.tsv", contentBase64: smallBuf.toString("base64"), sha256: smallHash }],
    });
    assert.equal(legacy.status, 200);
    body = (await legacy.json()) as { written: string[]; failed: Array<{ path: string; reason: string }>; manifestComplete: boolean };
    assert.deepEqual(body.written, ["legacy.tsv"]);
    assert.equal(body.manifestComplete, true);

    // The direct content was actually persisted under the job out dir.
    const disk = await readFile(join(process.cwd(), "blobs", "u-up", project.id, "job_up", "out", "ok.tsv"), "utf8");
    assert.equal(disk, small);

    await rm(join(process.cwd(), "blobs", "u-up", project.id, "job_up"), { recursive: true, force: true });
    await prisma.$disconnect();
  });
});

describe("hpc-agent event trail", () => {
  it("writes structured claim/status/upload events", async () => {
    const text = await readFile(eventsPath, "utf8");
    const events = text
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { event: string; jobId?: string; mode?: string; detail?: { billed?: boolean } });
    const kinds = new Set(events.map((event) => event.event));
    assert.ok(kinds.has("claim"), "claim event recorded");
    assert.ok(kinds.has("status"), "status event recorded");
    assert.ok(kinds.has("upload"), "upload event recorded");
    const dryRunStatus = events.find((event) => event.event === "status" && event.mode === "dry_run" && event.detail?.billed === false);
    assert.ok(dryRunStatus, "dry-run terminal must be audited as non-billed");
  });
});

describe("ops metrics endpoint", () => {
  it("returns aggregate queue/billing metrics for the agent token", async () => {
    const { GET } = await import("../src/app/api/agents/metrics/route");
    const res = await GET(
      new Request("http://localhost/api/agents/metrics", {
        headers: { authorization: `Bearer ${process.env.BIOGENIUS_AGENT_TOKEN}` },
      }),
    );
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      jobs: { total: number; byStatus: Record<string, number>; failureRate: number; completed: number };
      delivery: { verifiedManifestAgentJobs: number };
      billing: { bills: number; actualFen: number };
    };
    assert.ok(body.jobs.total >= 1, "seeded jobs must be counted");
    assert.ok(Number.isFinite(body.jobs.failureRate));
    assert.ok(body.jobs.byStatus["completed"] >= 1, "completed jobs must be aggregated");
    assert.ok(body.delivery.verifiedManifestAgentJobs >= 1, "verified envelopes must be counted");
    assert.ok(typeof body.billing.bills === "number" && body.billing.bills >= 1);
    // Refuse without the token.
    const anon = await GET(new Request("http://localhost/api/agents/metrics"));
    assert.equal(anon.status, 401);
  });
});
