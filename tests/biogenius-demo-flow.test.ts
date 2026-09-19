import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { execSync } from "child_process";
import { BIOGENIUS_DEMO_TEMPLATE_ID, biogeniusDemoChainSteps } from "../src/lib/biogenius/demo-plan";
import { biogeniusHealth } from "../src/lib/biogenius/client";

const dbUrl = "file:./biogenius-demo-flow.db";
process.env.DATABASE_URL = dbUrl;
process.env.HPC_ADAPTER = "local";
process.env.MAX_RUNNING_PER_USER = "8";

before(async () => {
  // Remove leftovers from a prior crashed run so `db push` always starts from
  // an empty database (Windows may keep the file locked by a lingering
  // Prisma engine; unlink failures are ignored on purpose).
  const { rm } = await import("fs/promises");
  await rm("prisma/biogenius-demo-flow.db", { force: true }).catch(() => undefined);
  await rm("prisma/biogenius-demo-flow.db-journal", { force: true }).catch(() => undefined);
  execSync("npx prisma db push --skip-generate --accept-data-loss", {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "inherit",
  });
});

after(async () => {
  const { unlink } = await import("fs/promises");
  await unlink("prisma/biogenius-demo-flow.db").catch(() => undefined);
});

async function waitDone(syncJob: (id: string) => Promise<{ status: string }>, jobId: string) {
  let job = { status: "queued" };
  for (let i = 0; i < 80; i++) {
    await new Promise((r) => setTimeout(r, 250));
    job = await syncJob(jobId);
    if (["completed", "failed", "cancelled", "paused_forfeit"].includes(job.status)) return job;
  }
  return job;
}

describe("biogenius-v1 demo confirm plans first", () => {
  it("demo chain steps are Class-1 (no biogenius/biomni tools)", () => {
    const steps = biogeniusDemoChainSteps();
    assert.equal(BIOGENIUS_DEMO_TEMPLATE_ID, "biogenius-demo-local");
    assert.ok(steps.length >= 2);
    for (const s of steps) {
      assert.ok(s.sku);
      assert.doesNotMatch(s.sku, /biogenius|biomni/i);
    }
  });

  it("catalog confirm with useDemoData completes via template /plan", { timeout: 120_000 }, async (t) => {
    const health = await biogeniusHealth();
    if (!health.ok) {
      // The gateway is a live service dependency (token + python3-venv +
      // uvicorn). Skip with the setup reason instead of failing every machine
      // that does not run it; the fail-closed client behavior is covered by
      // tests/biogenius-client.test.ts.
      t.skip(
        `gateway required for biogenius-v1 (python3-venv + BIOGENIUS_GATEWAY_TOKEN in .env + npm run biogenius:gateway): ${health.detail || "down"}`,
      );
      return;
    }

    const { createDraftPlan, confirmAndSubmit, syncJob } = await import("../src/lib/hpc/jobs");
    const prisma = new PrismaClient();
    const uid = "u-biogenius-demo";
    await prisma.user.create({
      data: {
        id: uid,
        nickname: "bg",
        orgName: "x",
        phone: "13900000088",
        wallet: { create: { availableFen: 1_000_000, frozenFen: 0 } },
      },
    });
    const project = await prisma.project.create({ data: { userId: uid, name: "biogenius-demo" } });

    const plan = await createDraftPlan({
      userId: uid,
      projectId: project.id,
      pipelineId: "biogenius-v1",
      params: { species: "mouse", useBiomniDemo: true },
      sampleCount: 1,
    });
    // Catalog draft has no taskId — confirm must /plan first (demo template, no LLM).
    assert.equal(JSON.parse(plan.paramsJson || "{}").taskId, undefined);

    const job = await confirmAndSubmit(plan.id, uid, { useDemoData: true });
    const synced = await waitDone(syncJob, job.id);
    const fresh = await prisma.analysisPlan.findUniqueOrThrow({ where: { id: plan.id } });
    const params = JSON.parse(fresh.paramsJson || "{}") as {
      taskId?: string;
      chainTemplateId?: string;
      chainSteps?: { sku: string }[];
    };

    assert.ok(params.taskId, "confirm must assign gateway taskId via /plan");
    assert.equal(params.chainTemplateId, BIOGENIUS_DEMO_TEMPLATE_ID);
    assert.ok((params.chainSteps || []).length >= 2);
    assert.equal(synced.status, "completed", JSON.stringify(synced));
    assert.equal(job.adapter, "biogenius");
    await prisma.$disconnect();
  });
});
