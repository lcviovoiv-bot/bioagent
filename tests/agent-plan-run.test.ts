import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { execSync } from "child_process";
import { attachPlanRun, createDraftPlan } from "../src/lib/hpc/jobs";
import { parseRun } from "../src/lib/agent/plan-steps";
import { advance, passGate, recordStepArtifacts, startExecution, type RunState } from "../src/lib/agent/orchestrator";

const dbUrl = "file:./agent-plan-run.db";
process.env.DATABASE_URL = dbUrl;

const UID_PREFIX = "u-plan-run";

before(async () => {
  const { rm } = await import("fs/promises");
  await rm("prisma/agent-plan-run.db", { force: true }).catch(() => undefined);
  await rm("prisma/agent-plan-run.db-journal", { force: true }).catch(() => undefined);
  execSync("npx prisma db push --skip-generate --accept-data-loss", {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "inherit",
  });
});

after(async () => {
  const { unlink } = await import("fs/promises");
  await unlink("prisma/agent-plan-run.db").catch(() => undefined);
});

async function seedPlan(tag: string) {
  const uid = `${UID_PREFIX}-${tag}`;
  const prisma = new PrismaClient();
  await prisma.user.create({
    data: {
      id: uid,
      nickname: "plan-run",
      orgName: "x",
      phone: `1390000${tag.padStart(4, "0").slice(-4)}`,
      wallet: { create: { availableFen: 50000, frozenFen: 0 } },
    },
  });
  const project = await prisma.project.create({ data: { userId: uid, name: "p" } });
  const plan = await createDraftPlan({
    userId: uid,
    projectId: project.id,
    pipelineId: "plot-agent-v1",
  });
  return { prisma, plan };
}

describe("attachPlanRun / persistence", () => {
  it("writes a step contract and a run into the plan's own params, preserving the rest", async () => {
    const { prisma, plan } = await seedPlan("1001");

    const run = await attachPlanRun(plan.id, ["上传与数据校验", "差异分析（DESeq2）", "绘图"]);
    assert.ok(run, "attachPlanRun must return the created run");
    assert.equal(run.phase, "intake");
    assert.equal(run.runId, `run_${plan.id}`);

    const row = await prisma.analysisPlan.findUniqueOrThrow({ where: { id: plan.id } });
    const params = JSON.parse(row.paramsJson) as Record<string, unknown>;

    // The route evidence createDraftPlan wrote must survive the update.
    assert.ok(params.selectedRouteId, "selectedRouteId was clobbered");
    assert.equal(params.selectedRouteSource, "catalog");

    const contracts = params.stepContracts as { stepId: string; acceptanceCriteria: string[] }[];
    assert.equal(contracts.length, 3);
    for (const c of contracts) assert.ok(c.acceptanceCriteria.length > 0, `${c.stepId} has no criteria`);

    const back = parseRun(params);
    assert.ok(back, "runState must round-trip through paramsJson");
    assert.equal(back.steps.length, 3);
    assert.equal(back.phase, "intake");

    await prisma.$disconnect();
  });

  it("is a no-op for empty labels and for an unknown plan", async () => {
    assert.equal(await attachPlanRun("does-not-exist", ["质控"]), null);
    assert.equal(await attachPlanRun("does-not-exist", []), null);
  });

  it("does not disturb an already-attached run when re-attached", async () => {
    const { prisma, plan } = await seedPlan("2002");
    await attachPlanRun(plan.id, ["质控"]);
    const second = await attachPlanRun(plan.id, ["质控", "绘图"]);
    assert.equal(second?.steps.length, 2);

    const row = await prisma.analysisPlan.findUniqueOrThrow({ where: { id: plan.id } });
    const params = JSON.parse(row.paramsJson) as Record<string, unknown>;
    assert.equal((params.stepContracts as unknown[]).length, 2);
    // The first run's state is replaced wholesale, not merged into.
    assert.equal(parseRun(params)?.steps.length, 2);
    await prisma.$disconnect();
  });
});

describe("attachPlanRun / the persisted contract is gate-able", () => {
  it("drives a real drafted plan through the state machine", async () => {
    const { prisma, plan } = await seedPlan("3003");
    await attachPlanRun(plan.id, ["上传与数据校验", "绘图"]);

    const row = await prisma.analysisPlan.findUniqueOrThrow({ where: { id: plan.id } });
    const persisted = parseRun(JSON.parse(row.paramsJson) as Record<string, unknown>);
    assert.ok(persisted);

    // intake → plan → execute
    let state: RunState = startExecution(advance(persisted, "plan"));

    state = recordStepArtifacts(state, [{ name: "blobs/u/in/counts.tsv", rows: 20, columns: ["gene", "c1", "c2"] }]);
    assert.equal(state.phase, "check");
    state = passGate(state, {
      runId: `run_${plan.id}`,
      overallStatus: "pass",
      checks: [{ name: "input_present", status: "pass" }],
    });
    assert.equal(state.cursor, 1);

    // The 绘图 step only requires an artifact to exist; an empty one counts.
    state = recordStepArtifacts(state, [{ name: "volcano.svg", rows: 0 }]);
    assert.equal(state.phase, "check", "artifacts>=1 accepts a zero-row image");
    state = passGate(state, {
      runId: `run_${plan.id}`,
      overallStatus: "pass",
      checks: [{ name: "figure_ok", status: "pass" }],
    });

    assert.equal(state.phase, "done");
    await prisma.$disconnect();
  });
});
