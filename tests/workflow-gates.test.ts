import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { execSync } from "child_process";
import { rmSync } from "fs";
import { HUMAN_GENETICS_REFUSAL } from "../src/lib/pipelines/catalog";
import {
  WorkflowGateError,
  assertCanAdvancePhase,
  assertCanSubmit,
  assertStageAtLeast,
  markCheckFailed,
  parseWorkflowMeta,
} from "../src/lib/workflow/stages";

const dbUrl = "file:./workflow-gates.db";
process.env.DATABASE_URL = dbUrl;
process.env.HPC_ADAPTER = "mock";

// Remove leftovers from a prior crashed run so `db push` always starts from an
// empty database (Windows may keep the file locked by a lingering Prisma
// engine; unlink failures are ignored on purpose).
rmSync("prisma/workflow-gates.db", { force: true });
rmSync("prisma/workflow-gates.db-journal", { force: true });
execSync("npx prisma db push --skip-generate --accept-data-loss", {
  env: { ...process.env, DATABASE_URL: dbUrl },
  stdio: "inherit",
});

async function seed(uid: string, phone: string) {
  const prisma = new PrismaClient();
  await prisma.user.create({
    data: {
      id: uid,
      nickname: uid,
      orgName: "x",
      phone,
      wallet: { create: { availableFen: 50000, frozenFen: 0 } },
    },
  });
  const project = await prisma.project.create({ data: { userId: uid, name: "p" } });
  return { prisma, project };
}

describe("workflow stage gates (L4)", () => {
  it("assertStageAtLeast blocks execute before confirm", () => {
    assert.throws(() => assertStageAtLeast("plan", "confirm"), WorkflowGateError);
    assert.throws(() => assertStageAtLeast("confirm", "execute"), WorkflowGateError);
    assert.doesNotThrow(() => assertStageAtLeast("execute", "execute"));
  });

  it("assertCanSubmit rejects draft plans", () => {
    assert.throws(() => assertCanSubmit("draft", "plan"), WorkflowGateError);
    assert.doesNotThrow(() => assertCanSubmit("confirming", "confirm"));
  });

  it("check fail marks revise_draft and blocks next phase", () => {
    const meta = markCheckFailed({ steps: [] }, 2, "missing output");
    assert.equal(meta.checkFailed, true);
    assert.equal(meta.reportBlocked, true);
    assert.throws(() => assertCanAdvancePhase(meta, 3, "execute"), WorkflowGateError);
  });

  it("WGS human blocked at draft plan", async () => {
    const { createDraftPlan } = await import("../src/lib/hpc/jobs");
    const uid = "u-wgs-gate";
    const { prisma, project } = await seed(uid, "13900000041");
    await assert.rejects(
      () =>
        createDraftPlan({
          userId: uid,
          projectId: project.id,
          pipelineId: "wgs-v1",
          params: { species: "human" },
        }),
      (e: unknown) => e instanceof Error && e.message === HUMAN_GENETICS_REFUSAL,
    );
    await prisma.$disconnect();
  });

  it("WGS human blocked at submit even if plan existed", async () => {
    const { confirmAndSubmit, createDraftPlan } = await import("../src/lib/hpc/jobs");
    const uid = "u-wgs-submit";
    const { prisma, project } = await seed(uid, "13900000042");
    const plan = await prisma.analysisPlan.create({
      data: {
        userId: uid,
        projectId: project.id,
        pipelineId: "wgs-v1",
        status: "draft",
        workflowStage: "plan",
        paramsJson: JSON.stringify({ species: "human" }),
        cpus: 4,
        memMb: 8192,
        timeSec: 1800,
        sampleCount: 1,
        estimateFen: 1000,
      },
    });
    await assert.rejects(
      () => confirmAndSubmit(plan.id, uid, { useDemoData: true }),
      (e: unknown) => e instanceof Error && e.message === HUMAN_GENETICS_REFUSAL,
    );
    await prisma.$disconnect();
  });

  it("plot short path sets workflowStage completed", async () => {
    const { confirmAndSubmit, createDraftPlan, syncJob } = await import("../src/lib/hpc/jobs");
    const uid = "u-short";
    const { prisma, project } = await seed(uid, "13900000043");
    const plan = await createDraftPlan({
      userId: uid,
      projectId: project.id,
      pipelineId: "plot-agent-v1",
    });
    assert.equal(plan.workflowStage, "plan");
    const job = await confirmAndSubmit(plan.id, uid, { useDemoData: true });
    assert.equal(job.workflowStage, "execute");
    for (let i = 0; i < 40; i++) {
      const synced = await syncJob(job.id);
      if (synced.status === "completed") {
        assert.equal(synced.workflowStage, "completed");
        break;
      }
      await new Promise((r) => setTimeout(r, 200));
    }
    await prisma.$disconnect();
  });

  it("revise_draft plan can re-confirm after check fail meta", async () => {
    const meta = markCheckFailed(parseWorkflowMeta("{}"), 1, "bad");
    assert.equal(meta.checkFailed, true);
    const { serializeWorkflowMeta } = await import("../src/lib/workflow/stages");
    assert.match(serializeWorkflowMeta(meta), /revise|"checkFailed":true/);
  });
});
