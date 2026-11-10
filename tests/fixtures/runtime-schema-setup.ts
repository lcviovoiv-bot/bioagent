/**
 * Canonical explicit runtime schema for a freshly pushed, newly owned test DB.
 *
 * `prisma db push` can only express the Prisma models: the runtime readiness
 * checks compare the stored `sqlite_master` text against the canonical DDL, so
 * the CHECK constraints, triggers and exact CREATE text must come from
 * `prisma/sql/` verbatim. Re-exec them (and the prestart-fence fixture) after
 * `db push`, before any test data exists and before `src/lib/db` is imported.
 *
 * The funding/close helpers below only ever touch this newly owned fixture
 * database. They install synthetic rows that say so (`synthetic-test`): they are
 * not evidence of a production funding epoch, cleanup, or financial close.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { PrismaClient } from "@prisma/client";
import { closeGrantSql } from "../../src/lib/agent/runtime/runtime-billing-close-guard";
import { runtimeRevisionSetDigest } from "../../src/lib/agent/runtime/runtime-billing-close-intent";
import {
  fundingEpochDigest,
  insertNewFundingOrigin,
  type FundingEpochClaim,
  type FundingEpochVerifier,
} from "../../src/lib/agent/runtime/runtime-funding-origin";
import { installPrestartFenceFixture } from "./prestart-fence-setup";

type FixtureDb = { exec(sql: string): void; prepare(sql: string): { get(...args: string[]): unknown } };

/** Order matters: later files index/reference tables created by earlier ones. */
export const CANONICAL_RUNTIME_SQL = [
  "20261102_a1_execution_grant.sql",
  "20261102_a1_closing_seal.sql",
  "20261102_runtime_billing_close_intent.sql",
  "20261102_runtime_execution_provenance.sql",
  "20261102_runtime_never_started_cancel.sql",
  "20261102_runtime_funding_origin.sql",
] as const;

/** Tables owned by this fixture that `db push` creates without the constraints. */
export const CANONICAL_RUNTIME_TABLES = [
  "AgentExecutionGrant",
  "RuntimeBillingCloseEvidence",
  "RuntimeBillingCloseIntent",
  "RuntimeExecutionProvenance",
  "RuntimeNeverStartedCancelProof",
  "RuntimeFundingDecision",
  "RuntimeFundingOrigin",
  "RuntimeFundingEpoch",
  "RuntimePrestartFailureFence",
] as const;

export function installCanonicalRuntimeSchema(db: FixtureDb): void {
  db.exec("BEGIN IMMEDIATE");
  try {
    for (const table of CANONICAL_RUNTIME_TABLES) {
      const count = db.prepare(`SELECT count(*) AS n FROM "${table}"`).get() as { n?: number | bigint } | undefined;
      if (Number(count?.n) !== 0) throw new Error(`refusing to replace nonempty ${table}`);
      db.exec(`DROP TABLE "${table}"`);
    }
    for (const file of CANONICAL_RUNTIME_SQL) db.exec(readFileSync(resolve("prisma/sql", file), "utf8"));
    installPrestartFenceFixture(db);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

/** Test-gate env required by `resolveFundingContext` and `trustedEpoch`. */
export const RUNTIME_FIXTURE_ENV_NAMES = ["NODE_ENV", "BIOGENIUS_TEST_MODE", "BIOAGENT_TEST_FUNDING_EPOCH_FIXTURE", "DATABASE_URL"] as const;

/**
 * Authorizes only the synthetic epochs of this owned fixture database. The real
 * production path pins `deploymentId`/`verificationRecordId` instead.
 */
export const runtimeFixtureVerifier: FundingEpochVerifier = async claim => ({
  authorized: true,
  epochId: claim.epochId,
  protocol: claim.protocol,
  authority: claim.authority,
  scopeJson: claim.scopeJson,
  evidenceDigest: claim.evidenceDigest,
});

export function runtimeFixtureEpoch(userId: string, projectId: string): Omit<FundingEpochClaim, "evidenceDigest"> {
  const scopeJson = JSON.stringify({ projectId, userId, version: 1 });
  const evidenceJson = JSON.stringify({
    deploymentId: "synthetic-runtime-fixture",
    inFlightReconciled: true,
    oldEntrypointsDisabled: true,
    verificationRecordId: "synthetic-runtime-fixture",
  });
  return { epochId: `fixture-${userId}`, protocol: "local-funding-origin-v1", authority: "local", scopeJson, evidenceJson };
}

/**
 * Insert the epoch the funding-origin trigger requires. Synthetic, this DB only.
 */
export async function insertRuntimeFundingEpoch(
  prisma: PrismaClient,
  input: { userId: string; projectId: string },
): Promise<string> {
  const claim = runtimeFixtureEpoch(input.userId, input.projectId);
  const digest = fundingEpochDigest(claim);
  await prisma.$executeRawUnsafe(
    "INSERT INTO RuntimeFundingEpoch VALUES(?,?,?,?,?,?,?)",
    claim.epochId,
    claim.protocol,
    claim.authority,
    claim.scopeJson,
    claim.evidenceJson,
    digest,
    "active",
  );
  return claim.epochId;
}

/**
 * Bind a freshly created `waiting_for_approval` run to its synthetic epoch.
 * Must run before the run reaches `approving`, exactly like the create route.
 */
export async function insertRuntimeFundingOrigin(
  prisma: PrismaClient,
  input: { runId: string; userId: string; projectId: string; epochId: string },
): Promise<void> {
  await prisma.$transaction(async tx => {
    await insertNewFundingOrigin(
      closeGrantSql(tx),
      { runId: input.runId, jobId: `ar_${input.runId}`, userId: input.userId, projectId: input.projectId, epochId: input.epochId },
      { testOnlyVerifier: runtimeFixtureVerifier },
    );
  });
}

/** The close-intent revision digest needs at least one persisted revision. */
export async function insertRuntimePlanRevision(prisma: PrismaClient, runId: string): Promise<void> {
  await prisma.agentPlanRevision.create({
    data: { runId, revision: 1, status: "approved", planJson: "{}", budgetJson: "{}", inputHash: "a" },
  });
}

export type SyntheticTerminalStatus = "completed" | "failed" | "cancelled";

/**
 * Stand-in for the trusted financial-close producer (`runtime-close-producer.ts`),
 * which this fixture does not exercise. The row is labelled `synthetic-test` and
 * proves nothing about cleanup or funding authority. Mirrors
 * `tests/runtime-billing-close-wallet.test.ts`.
 */
export async function installSyntheticCloseEvidence(
  prisma: PrismaClient,
  runId: string,
  terminalStatus: SyntheticTerminalStatus,
  actualFenOverride?: number,
): Promise<void> {
  const sql = {
    execute: (statement: string, ...values: (string | number | null)[]) => prisma.$executeRawUnsafe(statement, ...values),
    query: <T>(statement: string, ...values: (string | number | null)[]) => prisma.$queryRawUnsafe<T[]>(statement, ...values),
  };
  const run = await prisma.agentRun.findUniqueOrThrow({ where: { id: runId }, select: { billingJobId: true } });
  if (!run.billingJobId) throw new Error("synthetic_close_evidence_requires_billing_job");
  const job = await prisma.job.findUniqueOrThrow({ where: { id: run.billingJobId }, include: { bill: true } });
  if (!job.bill) throw new Error("synthetic_close_evidence_requires_running_bill");
  const revisionSetDigest = await runtimeRevisionSetDigest(sql, runId);
  // A completion consumes the whole freeze; a failed/cancelled run refunds it.
  // Callers that assert a partial close pass the settled amount explicitly.
  const actualFen = actualFenOverride ?? (terminalStatus === "completed" ? job.bill.frozenFen : 0);
  if (!Number.isSafeInteger(actualFen) || actualFen < 0 || actualFen > job.bill.frozenFen) {
    throw new Error("synthetic_close_evidence_amount_invalid");
  }
  await sql.execute(
    "INSERT OR REPLACE INTO RuntimeBillingCloseEvidence VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
    runId,
    job.id,
    job.bill.id,
    "dispatch-grant-v1",
    terminalStatus,
    "settle",
    actualFen,
    "synthetic-test",
    revisionSetDigest,
    "a".repeat(64),
    job.bill.billingAuthority,
    job.bill.controlBillId,
    "b".repeat(64),
    "c".repeat(64),
  );
}
