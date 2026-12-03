/**
 * Scheduler COMPLETED with an empty remote out/ and an empty local out/ must
 * not retry forever. A few polls still allow a late flush; the next one fails
 * the job closed and settles it as a failure.
 */
// Must stay the first import: it pins DATABASE_URL before any module that
// evaluates `src/lib/db` is loaded. A relative `file:./…` URL here resolved into
// the checkout, and the leftovers made the next run collide on a primary key.
import { ownedDbFile, ownedDbUrl } from "./support/owned-db-env";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import { jobWorkDir } from "../src/lib/files";
import { setTianheGatewayFactory, type TianheGatewayClient } from "../src/lib/hpc/gateway";
import { parseWorkflowMeta } from "../src/lib/workflow/stages";

const dbUrl = ownedDbUrl;
process.env.TIANHE_EMPTY_ARTIFACT_POLLS = "2";
process.env.HPC_ADAPTER = "tianhe-yh";
process.env.BIOMNI_AGENT_PIPELINES = "";
process.env.BIOMNI_CONTROL_PROXY = "0";

function setHisEnv() {
  process.env.HPC_GATEWAY_HOST = "25.8.100.22";
  process.env.HPC_SSH_KEY = "/tmp/dummy-tianhe-key";
  process.env.HPC_HIS_ACCOUNT = "hnyy_lc";
  process.env.HPC_GATEWAY_USER = "hnyy_lc";
  delete process.env.HPC_GATEWAY_PASSWORD;
}

function clearHisEnv() {
  delete process.env.HPC_GATEWAY_HOST;
  delete process.env.HPC_SSH_KEY;
  delete process.env.HPC_HIS_ACCOUNT;
  delete process.env.HPC_GATEWAY_USER;
}

function completedEmptyClient(): TianheGatewayClient {
  return {
    probe: async () => true,
    exec: async (cmd: string) => {
      if (cmd.includes("yhqueue")) return { stdout: "JOBID ST\n", stderr: "", code: 0 };
      if (cmd.includes("yhacct") || cmd.includes("yhcontrol")) {
        return { stdout: "4242 COMPLETED 0:0\n", stderr: "", code: 0 };
      }
      if (cmd.includes("find . -type f")) return { stdout: "", stderr: "", code: 0 };
      return { stdout: "", stderr: "", code: 0 };
    },
    download: async () => ({ stdout: "", stderr: "", code: 0 }),
  };
}

before(async () => {
  assert.ok(ownedDbFile.endsWith(".db"));
  execSync("npx prisma db push --skip-generate --accept-data-loss", {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "inherit",
  });
  setHisEnv();
  setTianheGatewayFactory(() => completedEmptyClient());
});

after(async () => {
  setTianheGatewayFactory(null);
  clearHisEnv();
  const { prisma } = await import("../src/lib/db");
  await prisma.$disconnect().catch(() => undefined);
  await rm("blobs/u-empty-fail", { recursive: true, force: true }).catch(() => undefined);
  await rm("blobs/u-empty-late", { recursive: true, force: true }).catch(() => undefined);
});

async function seedRunningJob(input: { uid: string; phone: string; jobId: string }) {
  const prisma = new PrismaClient();
  await prisma.user.create({
    data: {
      id: input.uid,
      nickname: input.uid,
      orgName: "x",
      phone: input.phone,
      wallet: { create: { availableFen: 0, frozenFen: 100_000 } },
    },
  });
  const project = await prisma.project.create({ data: { userId: input.uid, name: "p" } });
  await prisma.job.create({
    data: {
      id: input.jobId,
      userId: input.uid,
      projectId: project.id,
      pipelineId: "scrna-seq-v1",
      adapter: "tianhe-yh",
      externalId: "yh-4242",
      status: "running",
      cpus: 4,
      memMb: 8192,
      timeSec: 600,
      startedAt: new Date(),
      workflowStage: "execute",
      workflowMetaJson: "{}",
      bill: {
        create: {
          userId: input.uid,
          estimateFen: 100_000,
          frozenFen: 100_000,
          tokenFen: 0,
          status: "running",
        },
      },
    },
  });
  await prisma.$disconnect();
  return project;
}

describe("tianhe COMPLETED with empty out/", () => {
  it("fails closed after N empty retrieves and stays failed", async () => {
    const { syncJob } = await import("../src/lib/hpc/jobs");
    const jobId = "job_empty_fail";
    await seedRunningJob({ uid: "u-empty-fail", phone: "13900009001", jobId });

    const first = await syncJob(jobId);
    assert.equal(first.status, "running");
    assert.equal(first.bill?.status, "running");
    assert.equal(parseWorkflowMeta(first.workflowMetaJson).emptyArtifactPolls, 1);
    assert.match(first.logTail, /1\/2/);

    const second = await syncJob(jobId);
    assert.equal(second.status, "failed");
    assert.equal(second.bill?.status, "settled");
    assert.match(second.error || "", /没有产物/);
    assert.equal(parseWorkflowMeta(second.workflowMetaJson).emptyArtifactPolls, 2);
    assert.equal(parseWorkflowMeta(second.workflowMetaJson).falseCompletionGuard, "blocked");
    // Failure settle is compute + token, not the scrna success price (2000).
    assert.ok((second.bill?.actualFen ?? 0) < 2000);

    const third = await syncJob(jobId);
    assert.equal(third.status, "failed");
    assert.equal(third.bill?.status, "settled");
    assert.equal(third.bill?.actualFen, second.bill?.actualFen);
  });

  it("completes when required artifacts appear before the poll limit", async () => {
    const { syncJob } = await import("../src/lib/hpc/jobs");
    const jobId = "job_empty_late";
    const project = await seedRunningJob({ uid: "u-empty-late", phone: "13900009002", jobId });

    const first = await syncJob(jobId);
    assert.equal(first.status, "running");
    assert.equal(first.bill?.status, "running");

    const out = join(jobWorkDir("u-empty-late", project.id, jobId), "out");
    await mkdir(out, { recursive: true });
    await writeFile(join(out, "REPORT.md"), "# already retrieved\n");
    await writeFile(join(out, "task.log"), "done\n");
    await writeFile(join(out, "outputs.json"), "{}\n");

    const second = await syncJob(jobId);
    assert.equal(second.status, "completed");
    assert.equal(second.bill?.status, "settled");
    assert.equal(second.bill?.actualFen, 2000);
  });
});
