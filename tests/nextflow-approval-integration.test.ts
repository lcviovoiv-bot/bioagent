import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { PROVENANCE_DDL, PROVENANCE_TRIGGERS } from "../src/lib/agent/runtime/runtime-execution-provenance";
import { CLOSE_EVIDENCE_DDL, CLOSE_INTENT_DDL, CLOSE_INDEX_DDLS } from "../src/lib/agent/runtime/runtime-billing-close-intent";
import { FUNDING_TABLE_DDLS, FUNDING_INDEX_DDLS, FUNDING_TRIGGER_DDLS, fundingEpochDigest, type FundingEpochVerifier } from "../src/lib/agent/runtime/runtime-funding-origin";

process.env.BIOAGENT_TEST_FUNDING_EPOCH_FIXTURE = "1";

test("approval route accepts a DB round-tripped frozen bundle and rejects a corrupted frozen list", async () => {
  const root = mkdtempSync(join(tmpdir(), "nextflow-approval-"));
  const url = `file:${join(root, "fixture.db").replaceAll("\\", "/")}`;
  process.env.DATABASE_URL = url;
  process.env.BIOGENIUS_CONTROL_PROXY = "0";
  let db: typeof import("../src/lib/db").prisma | undefined;
  let resetResolver: ((resolver: undefined) => void) | undefined;
  try {
    const { DatabaseSync } = await import("node:sqlite");
    new DatabaseSync(join(root, "fixture.db")).close();
    execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
    ({ prisma: db } = await import("../src/lib/db"));
    // Prisma creates the tables with its own DDL, but the runtime asserts the
    // exact explicit SQL contract (checks + triggers), so install that here.
    for (const table of ["RuntimeExecutionProvenance", "RuntimeBillingCloseIntent", "RuntimeBillingCloseEvidence", "RuntimeFundingDecision", "RuntimeFundingOrigin", "RuntimeFundingEpoch"]) {
      await db.$executeRawUnsafe(`DROP TABLE IF EXISTS ${table}`);
    }
    for (const ddl of [PROVENANCE_DDL, ...PROVENANCE_TRIGGERS, CLOSE_EVIDENCE_DDL, CLOSE_INTENT_DDL, ...CLOSE_INDEX_DDLS, ...FUNDING_TABLE_DDLS, ...FUNDING_INDEX_DDLS, ...FUNDING_TRIGGER_DDLS]) {
      await db.$executeRawUnsafe(ddl);
    }
    const { setFundingFixtureResolverForTests } = await import("../src/lib/agent/runtime/runtime-funding-context");
    const verifier: FundingEpochVerifier = async (claim) => ({
      authorized: true, epochId: claim.epochId, protocol: claim.protocol,
      authority: claim.authority, scopeJson: claim.scopeJson, evidenceDigest: claim.evidenceDigest,
    });
    setFundingFixtureResolverForTests(async (identity) => ({ epochId: `epoch-${identity.userId}`, options: { testOnlyVerifier: verifier } }));
    resetResolver = () => setFundingFixtureResolverForTests(undefined);

    const { createUserSession } = await import("../src/lib/auth");
    const { POST: createRun } = await import("../src/app/api/agent-runs/route");
    const { POST: approvePlan } = await import("../src/app/api/agent-runs/[id]/plans/[revision]/approve/route");
    const user = await db.user.create({ data: { id: randomUUID(), phone: `nf-${process.pid}`, nickname: "fixture", orgName: "fixture", wallet: { create: { availableFen: 50000, frozenFen: 0 } } } });
    const project = await db.project.create({ data: { userId: user.id, name: "fixture" } });
    const epochId = `epoch-${user.id}`;
    const scopeJson = JSON.stringify({ projectId: project.id, userId: user.id, version: 1 });
    const evidenceJson = JSON.stringify({ deploymentId: "synthetic", inFlightReconciled: true, oldEntrypointsDisabled: true, verificationRecordId: "synthetic" });
    const epoch = { epochId, protocol: "local-funding-origin-v1" as const, authority: "local" as const, scopeJson, evidenceJson };
    await db.$executeRawUnsafe("INSERT INTO RuntimeFundingEpoch VALUES(?,?,?,?,?,?,?)", epoch.epochId, epoch.protocol, epoch.authority, scopeJson, evidenceJson, fundingEpochDigest(epoch), "active");
    const nextflowFiles = [
      { path: "main.nf", content: "process X {\n  container 'docker.io/library/busybox@sha256:" + "a".repeat(64) + "'\n  script: 'echo ok'\n}\nworkflow { X() }\n" },
      { path: "nextflow.config", content: "process { cpus = 1 }\n" },
      { path: "conf/portable.config", content: "process.executor = 'local'\n" },
    ];
    const planData = () => ({
      userId: user.id, projectId: project.id, pipelineId: "biogenius-v1", status: "locked",
      paramsJson: JSON.stringify({ inputFileIds: [], nextflowFiles }), cpus: 2, memMb: 1024, timeSec: 30,
      sampleCount: 1, estimateFen: 0,
    });
    const token = await createUserSession(user.id);
    const startRun = async (planId: string, idempotencyKey: string) => createRun(new Request("http://localhost/api/agent-runs", {
      method: "POST", headers: { "x-auth-token": token, "content-type": "application/json" },
      body: JSON.stringify({ projectId: project.id, planId, idempotencyKey }),
    }));

    // Positive control: the frozen bundle must survive its SQLite JSON storage
    // and still satisfy approve. Without this, a serializer that drops fields
    // would only ever show up as a suspicious rejection.
    const approvedPlan = await db.analysisPlan.create({ data: planData() });
    const approvedCreated = await startRun(approvedPlan.id, "nextflow-integrity-route-approved");
    assert.equal(approvedCreated.status, 201, await approvedCreated.clone().text());
    const approvedBody = await approvedCreated.json() as { run: { id: string; inputHash: string }; planRevision: { budget: unknown } };
    const storedApproved = await db.agentPlanRevision.findFirstOrThrow({ where: { runId: approvedBody.run.id, revision: 1 } });
    const roundTripped = JSON.parse(storedApproved.planJson).submissionBundle;
    assert.ok(roundTripped);
    assert.equal(roundTripped.runtime, null);
    assert.equal(roundTripped.containers.length, 1);
    assert.equal(roundTripped.containers[0].objectSha256, "a".repeat(64));
    assert.deepEqual(roundTripped.inputs, []);
    assert.deepEqual(roundTripped.mounts, []);
    const approvedResponse = await approvePlan(new Request("http://localhost/approve", {
      method: "POST", headers: { "x-auth-token": token, "content-type": "application/json" },
      body: JSON.stringify({ inputHash: approvedBody.run.inputHash, budget: approvedBody.planRevision.budget }),
    }), { params: Promise.resolve({ id: approvedBody.run.id, revision: "1" }) });
    assert.equal(approvedResponse.status, 200, await approvedResponse.clone().text());
    assert.equal((await db.agentRun.findUniqueOrThrow({ where: { id: approvedBody.run.id } })).status, "queued");

    const tamperedPlan = await db.analysisPlan.create({ data: planData() });
    const tamperedCreated = await startRun(tamperedPlan.id, "nextflow-integrity-route-tampered");
    assert.equal(tamperedCreated.status, 201, await tamperedCreated.clone().text());
    const { run, planRevision } = await tamperedCreated.json() as { run: { id: string; inputHash: string }; planRevision: { budget: unknown } };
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
    resetResolver?.();
    delete process.env.BIOAGENT_TEST_FUNDING_EPOCH_FIXTURE;
    await db?.$disconnect();
    rmSync(root, { recursive: true, force: true });
  }
});
