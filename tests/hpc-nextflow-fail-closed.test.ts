import assert from "node:assert/strict";
import { test } from "node:test";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";

test("ordinary HPC refuses explicit Nextflow requests before jobs, funding or adapter dispatch", async () => {
  const root = mkdtempSync(join(tmpdir(), "hpc-nextflow-gate-"));
  const url = `file:${join(root, "fixture.db").replaceAll("\\", "/")}`;
  process.env.DATABASE_URL = url;
  process.env.HPC_ADAPTER = "mock";
  process.env.BIOGENIUS_CONTROL_PROXY = "0";
  process.env.BIOGENIUS_AGENT_PIPELINES = "";
  let db: typeof import("../src/lib/db").prisma | undefined;
  try {
    const { DatabaseSync } = await import("node:sqlite");
    new DatabaseSync(join(root, "fixture.db")).close();
    execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
    ({ prisma: db } = await import("../src/lib/db"));
    const { confirmAndSubmit } = await import("../src/lib/hpc/jobs");
    const { assertLegacyHpcDoesNotSubmitNextflow } = await import("../src/lib/references/nextflow/hpc-gate");
    const { createUserSession } = await import("../src/lib/auth");
    const { POST } = await import("../src/app/api/plans/[id]/confirm/route");
    const { getAdapter } = await import("../src/lib/hpc/adapter");
    const mock = getAdapter("mock");
    const originalSubmit = mock.submit;
    let dispatches = 0;
    mock.submit = async (...args) => { dispatches++; return originalSubmit.apply(mock, args); };
    try {
      const uid = randomUUID();
      await db.user.create({ data: { id: uid, phone: `hpc-${process.pid}`, nickname: "fixture", orgName: "fixture", wallet: { create: { availableFen: 50000, frozenFen: 0 } } } });
      const project = await db.project.create({ data: { userId: uid, name: "fixture" } });
      const variants: Record<string, unknown>[] = [
        { nextflowFiles: [] }, { nextflowFiles: null }, { nextflowFiles: "bad" },
        { nextflowFiles: [{ path: "main.nf", content: "workflow {}" }], submissionBundle: { bundleHash: "a".repeat(64) } },
        { engine: " NEXTFLOW " }, { executionEngine: "nextflow" }, { workflowEngine: "nextflow" },
        { execution: "nextflow" }, { engine: "shell", nextflowFiles: [] },
      ];
      const newPlan = (params: Record<string, unknown>) => db!.analysisPlan.create({ data: { userId: uid, projectId: project.id, pipelineId: "plot-agent-v1", status: "locked", paramsJson: JSON.stringify(params), cpus: 2, memMb: 1024, timeSec: 30, sampleCount: 1, estimateFen: 0 } });
      for (const params of variants) {
        const plan = await newPlan({ ...params, planLocked: true });
        await assert.rejects(() => confirmAndSubmit(plan.id, uid, { useDemoData: true }), (error: unknown) => error instanceof Error && "code" in error && error.code === "nextflow_hpc_submission_unsupported");
        assert.equal((await db.analysisPlan.findUniqueOrThrow({ where: { id: plan.id } })).status, "locked");
      }
      const routePlan = await newPlan({ nextflowFiles: [] });
      const token = await createUserSession(uid);
      const res = await POST(new Request("http://localhost/confirm", { method: "POST", headers: { "x-auth-token": token, "content-type": "application/json" }, body: JSON.stringify({ useDemoData: true }) }), { params: Promise.resolve({ id: routePlan.id }) });
      assert.equal(res.status, 400, await res.clone().text());
      assert.equal((await res.json() as { code: string }).code, "nextflow_hpc_submission_unsupported");
      assert.equal(await db.job.count({ where: { userId: uid } }), 0);
      assert.equal(await db.taskBill.count({ where: { userId: uid } }), 0);
      assert.equal((await db.userWallet.findUniqueOrThrow({ where: { userId: uid } })).frozenFen, 0);
      assert.equal(dispatches, 0);
      assert.doesNotThrow(() => assertLegacyHpcDoesNotSubmitNextflow({ engine: "shell", inputFileIds: [] }));
      // Exercise an existing non-Nextflow path with the local mock adapter.
      // All work directories stay under this test's temporary root.
      const previousCwd = process.cwd();
      try {
        mkdirSync(join(root, "data", "demo"), { recursive: true });
        copyFileSync(join(previousCwd, "data", "demo", "deg.tsv"), join(root, "data", "demo", "deg.tsv"));
        process.chdir(root);
        const ordinary = await newPlan({ engine: "shell", inputFileIds: [] });
        const first = await confirmAndSubmit(ordinary.id, uid, { useDemoData: true });
        const replay = await confirmAndSubmit(ordinary.id, uid, { useDemoData: true });
        assert.equal(first.id, replay.id);
        assert.equal(dispatches, 1);
      } finally { process.chdir(previousCwd); }
    } finally { mock.submit = originalSubmit; }
  } finally {
    await db?.$disconnect();
    rmSync(root, { recursive: true, force: true });
  }
});
