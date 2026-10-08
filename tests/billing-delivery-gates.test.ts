import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { execSync } from "child_process";
import { mkdir, rm, writeFile } from "fs/promises";
import { join } from "path";
import { jobWorkDir } from "../src/lib/files";
import { isAgentDryRun } from "../src/lib/workflow/stages";

const dbUrl = "file:./billing-delivery-gates.db";
process.env.DATABASE_URL = dbUrl;

before(async () => {
  await rm("prisma/billing-delivery-gates.db", { force: true }).catch(() => undefined);
  await rm("prisma/billing-delivery-gates.db-journal", { force: true }).catch(() => undefined);
  execSync("npx prisma db push --skip-generate --accept-data-loss", {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "inherit",
  });
});

after(async () => {
  await rm("prisma/billing-delivery-gates.db", { force: true }).catch(() => undefined);
});

describe("billing delivery and dry-run gates", () => {
  it("recognizes dry-run markers", () => {
    assert.equal(isAgentDryRun(JSON.stringify({ agentDryRun: true })), true);
    assert.equal(isAgentDryRun(JSON.stringify({ agentExecutionMode: "dry_run" })), true);
    assert.equal(isAgentDryRun(JSON.stringify({ agentExecutionMode: "live" })), false);
  });

  it("finalizeTerminalJob charges zero for dry-run completed jobs", async () => {
    const prisma = new PrismaClient();
    const uid = "u-dry-finalize";
    await prisma.user.create({
      data: {
        id: uid,
        nickname: "dry",
        orgName: "x",
        phone: "13900000992",
        wallet: { create: { availableFen: 8000, frozenFen: 2000 } },
      },
    });
    const project = await prisma.project.create({ data: { userId: uid, name: "p" } });
    const jobId = "job_dry_finalize";
    await prisma.job.create({
      data: {
        id: jobId,
        userId: uid,
        projectId: project.id,
        pipelineId: "enrichment-v1",
        adapter: "hpc-agent",
        externalId: "agent-dry",
        status: "completed",
        cpus: 4,
        memMb: 4096,
        timeSec: 3600,
        adapterElapsedSec: 120,
        startedAt: new Date(),
        endedAt: new Date(),
        workflowMetaJson: JSON.stringify({ agentDryRun: true, agentExecutionMode: "dry_run" }),
        bill: {
          create: {
            userId: uid,
            estimateFen: 2000,
            frozenFen: 2000,
            tokenFen: 100,
            status: "running",
          },
        },
      },
    });
    const { finalizeTerminalJob } = await import("../src/lib/hpc/jobs");
    const job = await prisma.job.findUniqueOrThrow({
      where: { id: jobId },
      include: { bill: true, plan: true },
    });
    await finalizeTerminalJob(job);
    const after = await prisma.job.findUniqueOrThrow({ where: { id: jobId }, include: { bill: true } });
    assert.equal(after.bill?.status, "settled");
    assert.equal(after.bill?.actualFen, 0);
    const wallet = await prisma.userWallet.findUniqueOrThrow({ where: { userId: uid } });
    assert.equal(Number(wallet.frozenFen), 0);
    assert.equal(Number(wallet.availableFen), 10000);
    await prisma.$disconnect();
  });

  it("finalizeTerminalJob settles failed price when required outputs are empty", async () => {
    const prisma = new PrismaClient();
    const uid = "u-empty-finalize";
    await prisma.user.create({
      data: {
        id: uid,
        nickname: "empty",
        orgName: "x",
        phone: "13900000993",
        wallet: { create: { availableFen: 5000, frozenFen: 1500 } },
      },
    });
    const project = await prisma.project.create({ data: { userId: uid, name: "p" } });
    const jobId = "job_empty_finalize";
    const work = jobWorkDir(uid, project.id, jobId);
    await mkdir(join(work, "out"), { recursive: true });
    await writeFile(join(work, "out", "REPORT.md"), "");
    await writeFile(join(work, "out", "MANIFEST.tsv"), "");
    await prisma.job.create({
      data: {
        id: jobId,
        userId: uid,
        projectId: project.id,
        pipelineId: "enrichment-v1",
        adapter: "mock",
        externalId: "mock-empty",
        status: "completed",
        cpus: 1,
        memMb: 1024,
        timeSec: 60,
        adapterElapsedSec: 5,
        startedAt: new Date(),
        endedAt: new Date(),
        bill: {
          create: {
            userId: uid,
            estimateFen: 1500,
            frozenFen: 1500,
            tokenFen: 0,
            status: "running",
          },
        },
      },
    });
    const { finalizeTerminalJob } = await import("../src/lib/hpc/jobs");
    const job = await prisma.job.findUniqueOrThrow({
      where: { id: jobId },
      include: { bill: true, plan: true },
    });
    await finalizeTerminalJob(job);
    const after = await prisma.job.findUniqueOrThrow({ where: { id: jobId }, include: { bill: true } });
    assert.equal(after.status, "failed");
    assert.equal(after.bill?.status, "settled");
    // Failed settle = compute + token, never pipeline success price.
    assert.ok((after.bill?.actualFen ?? 9999) < 500, `unexpected actualFen=${after.bill?.actualFen}`);
    await prisma.$disconnect();
  });
});
