import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";

test("approval route rejects a corrupted frozen Nextflow submission list", async () => {
  const root = mkdtempSync(join(tmpdir(), "nextflow-approval-"));
  const url = `file:${join(root, "fixture.db").replaceAll("\\", "/")}`;
  process.env.DATABASE_URL = url;
  process.env.BIOGENIUS_CONTROL_PROXY = "0";
  let db: typeof import("../src/lib/db").prisma | undefined;
  try {
    const { DatabaseSync } = await import("node:sqlite");
    new DatabaseSync(join(root, "fixture.db")).close();
    execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
    ({ prisma: db } = await import("../src/lib/db"));
    const { createUserSession } = await import("../src/lib/auth");
    const { POST: createRun } = await import("../src/app/api/agent-runs/route");
    const { POST: approvePlan } = await import("../src/app/api/agent-runs/[id]/plans/[revision]/approve/route");
    const user = await db.user.create({ data: { id: randomUUID(), phone: `nf-${process.pid}`, nickname: "fixture", orgName: "fixture", wallet: { create: { availableFen: 50000, frozenFen: 0 } } } });
    const project = await db.project.create({ data: { userId: user.id, name: "fixture" } });
    const nextflowFiles = [
      { path: "main.nf", content: "process X {\n  container 'docker.io/library/busybox:1.36'\n  script: 'echo ok'\n}\nworkflow { X() }\n" },
      { path: "nextflow.config", content: "process { cpus = 1 }\n" },
      { path: "conf/portable.config", content: "process.executor = 'local'\n" },
    ];
    const plan = await db.analysisPlan.create({ data: { userId: user.id, projectId: project.id, pipelineId: "biogenius-v1", status: "locked", paramsJson: JSON.stringify({ inputFileIds: [], nextflowFiles }), cpus: 2, memMb: 1024, timeSec: 30, sampleCount: 1, estimateFen: 0 } });
    const token = await createUserSession(user.id);
    const created = await createRun(new Request("http://localhost/api/agent-runs", { method: "POST", headers: { "x-auth-token": token, "content-type": "application/json" }, body: JSON.stringify({ projectId: project.id, planId: plan.id, idempotencyKey: "nextflow-integrity-route" }) }));
    assert.equal(created.status, 201, await created.clone().text());
    const { run, planRevision } = await created.json() as { run: { id: string; inputHash: string }; planRevision: { budget: unknown } };
    const stored = await db.agentPlanRevision.findFirstOrThrow({ where: { runId: run.id, revision: 1 } });
    const snapshot = JSON.parse(stored.planJson);
    assert.ok(snapshot.submissionBundle.submissionFiles.includes("main.nf"));
    snapshot.submissionBundle.submissionFiles = ["assets/unapproved.txt"];
    await db.agentPlanRevision.update({ where: { id: stored.id }, data: { planJson: JSON.stringify(snapshot) } });
    const response = await approvePlan(new Request("http://localhost/approve", { method: "POST", headers: { "x-auth-token": token, "content-type": "application/json" }, body: JSON.stringify({ inputHash: run.inputHash, budget: planRevision.budget }) }), { params: Promise.resolve({ id: run.id, revision: "1" }) });
    assert.equal(response.status, 409, await response.clone().text());
    assert.match(await response.text(), /nextflow_approved_bundle_changed/);
    assert.equal((await db.agentRun.findUniqueOrThrow({ where: { id: run.id } })).status, "waiting_for_approval");
    assert.equal(await db.job.count({ where: { id: `ar_${run.id}` } }), 0);
  } finally {
    await db?.$disconnect();
    rmSync(root, { recursive: true, force: true });
  }
});
