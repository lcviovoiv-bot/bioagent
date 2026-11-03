import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { execSync } from "child_process";
import { mkdirSync, writeFileSync } from "fs";
import { PIPELINES } from "../src/lib/pipelines/catalog";
import { INDEPENDENT_PROJECT_IDS } from "../src/lib/pipelines/independent-projects";
import { UPSTREAM_PROJECT_IDS } from "../src/lib/pipelines/upstream-projects";

const dbUrl = "file:./pipeline-flows.db";
process.env.DATABASE_URL = dbUrl;
process.env.HPC_ADAPTER = "local";
process.env.MAX_RUNNING_PER_USER = "8";
// @prisma/client re-loads the developer .env at import time; the Tianhe agent
// pipeline list would otherwise force bulk-rnaseq-fastq-v1 onto the hpc-agent
// adapter, where no agent exists in the sandbox and the job sticks queued.
process.env.BIOGENIUS_AGENT_PIPELINES = "";
// This suite intentionally produces failed jobs (negative gates); keep the
// self-improvement loop out of the sandbox repo tree.
process.env.BIOGENIUS_SELF_IMPROVE = "0";

before(async () => {
  // Remove leftovers from a prior crashed run so `db push` always starts from
  // an empty database (Windows may keep the file locked by a lingering
  // Prisma engine; unlink failures are ignored on purpose).
  const { rm } = await import("fs/promises");
  await rm("prisma/pipeline-flows.db", { force: true }).catch(() => undefined);
  await rm("prisma/pipeline-flows.db-journal", { force: true }).catch(() => undefined);
  execSync("npx prisma db push --skip-generate --accept-data-loss", {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "inherit",
  });
});

after(async () => {
  const { unlink } = await import("fs/promises");
  await unlink("prisma/pipeline-flows.db").catch(() => undefined);
});

async function waitDone(syncJob: (id: string) => Promise<{ status: string }>, jobId: string) {
  let job = { status: "queued" };
  for (let i = 0; i < 480; i++) {
    await new Promise((r) => setTimeout(r, 250));
    job = await syncJob(jobId);
    if (["completed", "failed", "cancelled", "paused_forfeit"].includes(job.status)) return job;
  }
  return job;
}

describe("all catalog pipeline flows (Biomni demo inputs)", () => {
  it("drafts, confirms, and completes every live id except human WGS/WES", { timeout: 600_000 }, async (t) => {
    const { createDraftPlan, confirmAndSubmit, syncJob } = await import("../src/lib/hpc/jobs");
    const prisma = new PrismaClient();
    const uid = "u-all-pipes";
    await prisma.user.create({
      data: {
        id: uid,
        nickname: "all",
        orgName: "x",
        phone: "13900000077",
        wallet: { create: { availableFen: 10_000_000, frozenFen: 0 } },
      },
    });
    const project = await prisma.project.create({ data: { userId: uid, name: "biomni-demo" } });

    const results: { id: string; added: boolean; status: string; error?: string }[] = [];
    // SKUs whose documented demo path needs an explicit method. bioimaging-seg-v1
    // only implements the 64×64 threshold prototype; without method=threshold it
    // fails closed on purpose, because it never pretends to run nnU-Net or
    // registration. See catalogHonestyNote / catalogSteps for the contract.
    const demoParams: Record<string, Record<string, unknown>> = {
      "bioimaging-seg-v1": { method: "threshold" },
    };
    for (const pipe of PIPELINES) {
      const params: Record<string, unknown> = {
        species: "mouse",
        useBiomniDemo: true,
        ...(demoParams[pipe.id] ?? {}),
      };
      try {
        const plan = await createDraftPlan({
          userId: uid,
          projectId: project.id,
          pipelineId: pipe.id,
          params,
          sampleCount: pipe.priceMode === "per_sample" ? 1 : pipe.defaultSamples,
        });
        const job = await confirmAndSubmit(plan.id, uid, { useDemoData: true });
        const synced = await waitDone(syncJob, job.id);
        const logTail = "logTail" in synced ? String((synced as { logTail?: string }).logTail || "") : "";
        const error = "error" in synced ? String((synced as { error?: string }).error || "") : "";
        results.push({
          id: pipe.id,
          added: UPSTREAM_PROJECT_IDS.includes(pipe.id) || INDEPENDENT_PROJECT_IDS.includes(pipe.id),
          status: synced.status,
          error: [error, logTail].filter(Boolean).join("\n"),
        });
      } catch (e) {
        results.push({
          id: pipe.id,
          added: UPSTREAM_PROJECT_IDS.includes(pipe.id) || INDEPENDENT_PROJECT_IDS.includes(pipe.id),
          status: "failed",
          error: e instanceof Error ? e.message : String(e),
        });
      }
    }

    const outDir = "/tmp/pipeline-flow-results";
    mkdirSync(outDir, { recursive: true });
    writeFileSync(`${outDir}/results.json`, JSON.stringify(results, null, 2));

    const failed = results.filter((r) => r.status !== "completed");
    const gatewayDown = failed.filter(
      (r) =>
        r.id === "biogenius-v1" &&
        /fetch failed|ECONNREFUSED|gateway down|network|BIOGENIUS_GATEWAY_TOKEN/i.test(r.error || ""),
    );
    // SKUs that need outbound network / public APIs. Without
    // BIOGENIUS_EXTERNAL_DBS=1 they fail closed with an honest error instead of
    // placeholder rows, which is the documented behavior, not a flow defect.
    const publicApiClosed = new Set([
      "structure-query-v1",
      "pharmacology-admet-v1",
      "literature-search-v1",
      "database-query-v1",
    ]);
    const gpuWeightRefuse = new Set(["protein-design-v1", "sc-foundation-v1"]);
    const gpuFails = failed.filter((r) => gpuWeightRefuse.has(r.id));
    assert.equal(gpuFails.length, gpuWeightRefuse.size, JSON.stringify(gpuFails, null, 2));
    for (const row of gpuFails) {
      assert.match(row.error || "", /GPU|权重/);
      assert.match(row.error || "", /拒绝/);
    }
    // plot-pro-v1 draws panel/heatmap/survival with the R engine on Tianhe. The
    // local adapter must refuse it and say why instead of faking a figure.
    const tianheOnly = new Set(["plot-pro-v1"]);
    for (const row of failed.filter((r) => tianheOnly.has(r.id))) {
      assert.match(row.error || "", /需要天河 R\/Python 出图引擎/);
    }
    // Honest fail-closed refusals that depend on infrastructure a bare test host lacks
    // (outbound network, nnU-Net weights). Each must name its own missing
    // prerequisite; a placeholder success or any other failure still fails.
    const needsInfra: Record<string, RegExp> = {
      "literature-search-v1": /BIOGENIUS_EXTERNAL_DBS|出站访问/,
      "database-query-v1": /查询失败.*不写入占位|BIOGENIUS_EXTERNAL_DBS/,
      "bioimaging-seg-v1": /没有 GPU 权重.*不返回占位/,
    };
    const infraRefused = failed.filter((r) => needsInfra[r.id] && needsInfra[r.id].test(r.error || ""));
    const otherFails = failed.filter((r) => {
      if (infraRefused.includes(r)) return false;
      if (gpuWeightRefuse.has(r.id)) return false;
      if (tianheOnly.has(r.id)) return false;
      if (r.id === "biogenius-v1" && gatewayDown.includes(r)) return false;
      if (publicApiClosed.has(r.id) && process.env.BIOGENIUS_EXTERNAL_DBS !== "1") {
        return !/BIOGENIUS_EXTERNAL_DBS|不写入占位|不返回占位/.test(r.error || "");
      }
      return true;
    });
    assert.equal(otherFails.length, 0, JSON.stringify(otherFails, null, 2));
    assert.ok(results.length === PIPELINES.length);
    if (gatewayDown.length) {
      // biogenius-v1 needs the live BioGenius gateway; the other pipelines'
      // local flows are already asserted above. Skip with the setup reason on
      // machines that do not run it instead of failing the whole suite.
      t.skip(
        `biogenius-v1 needs gateway (:43128) with BIOGENIUS_GATEWAY_TOKEN set in .env. Install python3-venv then: npm run biogenius:gateway — ${gatewayDown[0].error}`,
      );
      return;
    }
    await prisma.$disconnect();
  });
});
