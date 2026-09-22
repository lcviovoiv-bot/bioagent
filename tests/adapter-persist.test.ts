import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { execSync } from "child_process";
import { readFile } from "fs/promises";
import { join } from "path";
import { resetMockAdapterMemory, mockAdapter } from "../src/lib/hpc/mock";
import { confirmAndSubmit, createDraftPlan } from "../src/lib/hpc/jobs";

const dbUrl = "file:./persist-test.db";
process.env.DATABASE_URL = dbUrl;
process.env.HPC_ADAPTER = "mock";
process.env.RNASEQ_LOCAL_LITE = "1";

before(async () => {
  // Remove leftovers from a prior crashed run so `db push` always starts from
  // an empty database (Windows may keep the file locked by a lingering
  // Prisma engine; unlink failures are ignored on purpose).
  const { rm } = await import("fs/promises");
  await rm("prisma/persist-test.db", { force: true }).catch(() => undefined);
  await rm("prisma/persist-test.db-journal", { force: true }).catch(() => undefined);
  execSync("npx prisma db push --skip-generate --accept-data-loss", {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "inherit",
  });
});

after(async () => {
  const { unlink } = await import("fs/promises");
  await unlink("prisma/persist-test.db").catch(() => undefined);
});

describe("adapter status persistence", () => {
  it("survives in-memory adapter reset via Job.externalId", async () => {
    const prisma = new PrismaClient();
    const uid = "u-persist";
    await prisma.user.create({
      data: {
        id: uid,
        nickname: "p",
        orgName: "x",
        phone: "13900002201",
        wallet: { create: { availableFen: 50000, frozenFen: 0 } },
      },
    });
    const project = await prisma.project.create({ data: { userId: uid, name: "p" } });
    const plan = await createDraftPlan({
      userId: uid,
      projectId: project.id,
      pipelineId: "plot-agent-v1",
    });
    const job = await confirmAndSubmit(plan.id, uid, { useDemoData: true });
    assert.ok(job.externalId.startsWith("mock-"));
    assert.equal(job.adapterStatus, "running");
    resetMockAdapterMemory();
    const st = await mockAdapter.status(job.externalId);
    assert.ok(st.status === "running" || st.status === "completed");
    assert.match(st.logTail, /非天河|mock/);
    const row = await prisma.job.findUniqueOrThrow({ where: { id: job.id } });
    assert.equal(row.externalId, job.externalId);
    assert.ok(row.adapterStatus);
    await prisma.$disconnect();
  });
});

describe("yhbatch template", () => {
  it("uses /scratch/zhisheng and env-driven cpus, not hardcoded 16/64G", async () => {
    const text = await readFile(join(process.cwd(), "pipelines/submit_rna_seq.yhbatch.sh"), "utf8");
    assert.match(text, /(?:ZS_SCRATCH_DIR|\/scratch\/zhisheng\/\$\{TENANT_ID\}\/\$\{TASK_ID\})/);
    assert.match(text, /ZS_CPUS/);
    assert.match(text, /fastp/);
    assert.match(text, /hisat2/);
    assert.match(text, /featureCounts/);
    assert.match(text, /ZS_ANALYSIS_SCRIPT/);
    assert.match(text, /python3/);
    assert.match(text, /in\/out\/work/);
    assert.equal(text.includes("/scratch/jobs/${TASK_ID}"), false);
    assert.equal(/--cpus-per-task=16/.test(text), false);
  });
});
