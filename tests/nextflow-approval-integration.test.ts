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
import type { RunBudget } from "../src/lib/agent/runtime/submit-run";

process.env.BIOAGENT_TEST_FUNDING_EPOCH_FIXTURE = "1";
// Submission funds and queues in one transaction. Pin the gate so a runner
// exporting `biomni` cannot switch the funding scope mid-test.
process.env.BIOMNI_A1_GATE = "frozen";
process.env.BIOMNI_A1_WORKER_URL = "http://127.0.0.1:43129";
process.env.BIOMNI_A1_WORKER_TOKEN = "synthetic-local-test-token-not-a-credential";

test("submission dispatches the frozen bundle and refuses a tampered one", async () => {
  const root = mkdtempSync(join(tmpdir(), "nextflow-approval-"));
  const url = `file:${join(root, "fixture.db").replaceAll("\\", "/")}`;
  process.env.DATABASE_URL = url;
  process.env.BIOMNI_CONTROL_PROXY = "0";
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
    // Dispatch freezes the platform model policy and the reviewed execution
    // policy in the same transaction, and fail-closes 503
    // `a1_model_policy_unavailable` / `a1_execution_policy_*` when either
    // PlatformConfig row is absent. They are operator-owned server config, so a
    // fresh database has none: seed the reviewed shapes here. The resources fit
    // this fixture's 2 cpu / 1024 MiB / 30 s submission.
    await db.platformConfig.createMany({ data: [
      { namespace: "model-routing", key: "a1-platform-model-policy", version: 1, updatedByAdminId: "synthetic-test", valueJson: JSON.stringify({
        enabled: true, model: "test-model", rateVersion: "v1", rateSource: "synthetic-test",
        inputMicrofenPerMillion: 1, outputMicrofenPerMillion: 1, promptValidatorId: "validator1",
        contextSource: "synthetic-test", validUntil: "2099-01-01T00:00:00.000Z",
        maxCostMicrofen: 2, maxRequests: 1, maxPromptTokens: 1, maxCompletionTokens: 1,
      }) },
      { namespace: "a1-execution", key: "docker-policy", version: 1, updatedByAdminId: "synthetic-test", valueJson: JSON.stringify({
        schema: 1, executorSelector: "a1-broker-docker-v1",
        policyVersion: "a1-docker-policy-candidate-v1", outputPolicyVersion: "a1-output-policy-candidate-v1",
        image: `fixture.invalid/image@sha256:${"a".repeat(64)}`,
        resources: { total_memory_mib: 256, controller_memory_mib: 32, payload_memory_mib: 224,
          total_cpu_millis: 1000, controller_cpu_millis: 100, payload_cpu_millis: 900,
          cumulative_cpu_millis: 10000, pids: 64, scratch_mib: 64, wall_seconds: 10 },
      }) },
    ] });

    const { createUserSession } = await import("../src/lib/auth");
    const { submitRunRequest } = await import("../src/lib/agent/runtime/submit-and-dispatch");
    const { createParkedRun } = await import("./support/park-run");
    const { dispatchSealedRun } = await import("../src/lib/agent/runtime/approve-and-dispatch");
    const prisma = db;
    const nextflowFiles = [
      { path: "main.nf", content: "process X {\n  container 'docker.io/library/busybox@sha256:" + "a".repeat(64) + "'\n  script: 'echo ok'\n}\nworkflow { X() }\n" },
      { path: "nextflow.config", content: "process { cpus = 1 }\n" },
      { path: "conf/portable.config", content: "process.executor = 'local'\n" },
    ];
    type Submitted = {
      run: { id: string; status: string; inputHash: string; billingJobId?: string | null };
      planRevision: { revision: number; status: string; inputHash: string; budget: RunBudget } | null;
    };
    const REQUEST_BODY = (idempotencyKey: string) => JSON.stringify({
      pipelineId: "biomni-v1", cpus: 2, memMb: 1024, timeSec: 30, sampleCount: 1,
      params: { execution: "a1", inputFileIds: [], nextflowFiles }, idempotencyKey,
    });
    async function fixture(label: string) {
      const user = await prisma.user.create({ data: {
        id: randomUUID(), phone: `nf-${process.pid}-${label}`, nickname: "fixture", orgName: "fixture",
        wallet: { create: { availableFen: 50000, frozenFen: 0 } },
      } });
      const project = await prisma.project.create({ data: { userId: user.id, name: "fixture" } });
      const scopeJson = JSON.stringify({ projectId: project.id, userId: user.id, version: 1 });
      const evidenceJson = JSON.stringify({ deploymentId: "synthetic", inFlightReconciled: true, oldEntrypointsDisabled: true, verificationRecordId: "synthetic" });
      const epoch = { epochId: `epoch-${user.id}`, protocol: "local-funding-origin-v1" as const, authority: "local" as const, scopeJson, evidenceJson };
      await prisma.$executeRawUnsafe("INSERT INTO RuntimeFundingEpoch VALUES(?,?,?,?,?,?,?)", epoch.epochId, epoch.protocol, epoch.authority, scopeJson, evidenceJson, fundingEpochDigest(epoch), "active");
      const token = await createUserSession(user.id);
      const headers = { "x-auth-token": token, "content-type": "application/json" };
      const req = (path: string, idempotencyKey: string) => new Request(`http://localhost${path}`, {
        method: "POST", headers, body: REQUEST_BODY(idempotencyKey),
      });
      return {
        // The product surface: one call resolves, seals, funds and dispatches.
        submit: (idempotencyKey: string) => submitRunRequest(req("/api/agent-runs", idempotencyKey)),
        // Test-only: stop after sealing so dispatch can be driven by hand.
        park: (idempotencyKey: string) => createParkedRun(req("/api/agent-runs", idempotencyKey)),
        headers,
      };
    }

    // Positive control: the frozen bundle has to survive its SQLite JSON storage
    // and still dispatch. Without this, a serializer that drops fields would only
    // ever show up as a suspicious rejection.
    const approvedFixture = await fixture("approved");
    const approvedCreated = await approvedFixture.submit("nextflow-integrity-route-approved");
    assert.equal(approvedCreated.status, 201, await approvedCreated.clone().text());
    const approvedBody = await approvedCreated.json() as Submitted;
    assert.equal(approvedBody.run.status, "queued", "submission dispatches without a second approval");
    const storedApproved = await db.agentPlanRevision.findFirstOrThrow({ where: { runId: approvedBody.run.id, revision: 1 } });
    const roundTripped = JSON.parse(storedApproved.planJson).submissionBundle;
    assert.ok(roundTripped);
    assert.equal(roundTripped.runtime, null);
    assert.equal(roundTripped.containers.length, 1);
    assert.equal(roundTripped.containers[0].objectSha256, "a".repeat(64));
    assert.deepEqual(roundTripped.inputs, []);
    assert.deepEqual(roundTripped.mounts, []);
    const approvedRun = await db.agentRun.findUniqueOrThrow({ where: { id: approvedBody.run.id } });
    assert.ok(approvedRun.billingJobId);
    const approvedBill = await db.taskBill.findUniqueOrThrow({ where: { jobId: approvedRun.billingJobId } });
    assert.equal(approvedBill.billingAuthority, "local");
    assert.ok(approvedBill.frozenFen > 0);

    const secondRun = await approvedFixture.submit("nextflow-integrity-route-over-limit");
    assert.equal(secondRun.status, 429, await secondRun.clone().text());
    assert.equal((await secondRun.json()).error, "concurrency_limit_reached");

    // The dispatch transaction still re-checks the sealed hash: a bundle edited
    // between sealing and dispatch must be refused, and the run must stay parked
    // with no job and no money moved.
    const tamperedFixture = await fixture("tampered");
    const tamperedParked = await tamperedFixture.park("nextflow-integrity-route-tampered");
    assert.equal(tamperedParked.status, 201, await tamperedParked.clone().text());
    const tamperedBody = await tamperedParked.json() as Submitted;
    const { run } = tamperedBody;
    const sealedRevision = tamperedBody.planRevision;
    assert.ok(sealedRevision);
    const stored = await db.agentPlanRevision.findFirstOrThrow({ where: { runId: run.id, revision: 1 } });
    const snapshot = JSON.parse(stored.planJson);
    assert.ok(snapshot.submissionBundle.submissionFiles.includes("main.nf"));
    snapshot.submissionBundle.submissionFiles = ["assets/unapproved.txt"];
    await db.agentPlanRevision.update({ where: { id: stored.id }, data: { planJson: JSON.stringify(snapshot) } });
    const response = await dispatchSealedRun({
      runId: run.id,
      inputHash: sealedRevision.inputHash,
      budget: sealedRevision.budget,
      request: new Request("http://localhost/api/agent-runs", { method: "POST", headers: tamperedFixture.headers }),
    });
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
