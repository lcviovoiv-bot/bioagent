import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  FUNDING_TABLE_DDLS,
  FUNDING_INDEX_DDLS,
  FUNDING_TRIGGER_DDLS,
  fundingEpochDigest,
  insertNewFundingOrigin,
  readFundingOrigin,
  type FundingEpochVerifier,
} from "../src/lib/agent/runtime/runtime-funding-origin";
import {
  readProductionFundingAuthority,
  productionEvidenceMatches,
  selectUniqueProductionEpochId,
} from "../src/lib/agent/runtime/runtime-funding-authority";
import { resolveFundingContext, setFundingFixtureResolverForTests } from "../src/lib/agent/runtime/runtime-funding-context";

const saved = {
  BIOGENIUS_FUNDING_EPOCH_DIGEST: process.env.BIOGENIUS_FUNDING_EPOCH_DIGEST,
  NODE_ENV: process.env.NODE_ENV,
  BIOGENIUS_TEST_MODE: process.env.BIOGENIUS_TEST_MODE,
  BIOAGENT_TEST_FUNDING_EPOCH_FIXTURE: process.env.BIOAGENT_TEST_FUNDING_EPOCH_FIXTURE,
  BIOGENIUS_FUNDING_DEPLOYMENT_ID: process.env.BIOGENIUS_FUNDING_DEPLOYMENT_ID,
  BIOGENIUS_FUNDING_VERIFICATION_RECORD_ID: process.env.BIOGENIUS_FUNDING_VERIFICATION_RECORD_ID,
};
after(() => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

test("authority pins reject empty and synthetic sentinels", () => {
  delete process.env.BIOGENIUS_FUNDING_DEPLOYMENT_ID;
  delete process.env.BIOGENIUS_FUNDING_VERIFICATION_RECORD_ID;
  assert.equal(readProductionFundingAuthority(), null);
  process.env.BIOGENIUS_FUNDING_DEPLOYMENT_ID = "synthetic";
  process.env.BIOGENIUS_FUNDING_VERIFICATION_RECORD_ID = "ok-record";
  assert.equal(readProductionFundingAuthority(), null);
  process.env.BIOGENIUS_FUNDING_DEPLOYMENT_ID = "deploy-prod-1";
  process.env.BIOGENIUS_FUNDING_VERIFICATION_RECORD_ID = "synthetic-v";
  assert.equal(readProductionFundingAuthority(), null);
  process.env.BIOGENIUS_FUNDING_DEPLOYMENT_ID = "deploy-prod-1";
  process.env.BIOGENIUS_FUNDING_VERIFICATION_RECORD_ID = "verify-prod-1";
  assert.deepEqual(readProductionFundingAuthority(), { deploymentId: "deploy-prod-1", verificationRecordId: "verify-prod-1" });
});

test("productionEvidenceMatches requires sealed booleans and pin equality", () => {
  const auth = { deploymentId: "d1", verificationRecordId: "v1" };
  assert.equal(productionEvidenceMatches({ deploymentId: "d1", verificationRecordId: "v1", oldEntrypointsDisabled: true, inFlightReconciled: true }, auth), true);
  assert.equal(productionEvidenceMatches({ deploymentId: "d1", verificationRecordId: "v1", oldEntrypointsDisabled: true, inFlightReconciled: false }, auth), false);
  assert.equal(productionEvidenceMatches({ deploymentId: "other", verificationRecordId: "v1", oldEntrypointsDisabled: true, inFlightReconciled: true }, auth), false);
});

function ownedDb() {
  const dir = mkdtempSync(join(tmpdir(), "funding-auth-"));
  const path = join(dir, "owned.sqlite");
  const db = new DatabaseSync(path);
  db.exec(`CREATE TABLE AgentRun(id TEXT PRIMARY KEY,userId TEXT,projectId TEXT,planId TEXT,billingJobId TEXT,status TEXT,startedAt INTEGER,cancelRequestedAt INTEGER,workerLeaseToken TEXT,workerLeaseUntil INTEGER,attempt INTEGER);
CREATE TABLE Job(id TEXT PRIMARY KEY,userId TEXT,projectId TEXT,planId TEXT,adapter TEXT,externalId TEXT);
CREATE TABLE TaskBill(id TEXT PRIMARY KEY,jobId TEXT,userId TEXT,frozenFen INTEGER,status TEXT,billingAuthority TEXT,controlBillId TEXT);
CREATE TABLE WalletLedger(id TEXT PRIMARY KEY,userId TEXT,billId TEXT,kind TEXT,amountFen INTEGER);
CREATE TABLE UserWallet(userId TEXT PRIMARY KEY,availableFen INTEGER,frozenFen INTEGER);`);
  for (const ddl of [...FUNDING_TABLE_DDLS, ...FUNDING_INDEX_DDLS, ...FUNDING_TRIGGER_DDLS]) db.exec(ddl);
  const sql = {
    execute: async (q: string, ...v: (string | number | null)[]) => Number(db.prepare(q).run(...v).changes),
    query: async <T>(q: string, ...v: (string | number | null)[]) => db.prepare(q).all(...v) as T[],
  };
  return { dir, db, sql };
}

test("production trustedEpoch + resolveFundingContext accept unique pin-bound epoch", async () => {
  process.env.NODE_ENV = "production";
  delete process.env.BIOGENIUS_TEST_MODE;
  delete process.env.BIOAGENT_TEST_FUNDING_EPOCH_FIXTURE;
  process.env.BIOGENIUS_FUNDING_DEPLOYMENT_ID = "deploy-prod-1";
  process.env.BIOGENIUS_FUNDING_VERIFICATION_RECORD_ID = "verify-prod-1";
  const f = ownedDb();
  try {
    const scopeJson = JSON.stringify({ projectId: "p1", userId: "u1", version: 1 });
    const evidenceJson = JSON.stringify({ deploymentId: "deploy-prod-1", inFlightReconciled: true, oldEntrypointsDisabled: true, verificationRecordId: "verify-prod-1" });
    const epoch = { epochId: "epoch-prod-u1", protocol: "local-funding-origin-v1" as const, authority: "local" as const, scopeJson, evidenceJson };
    f.db.prepare("INSERT INTO RuntimeFundingEpoch VALUES(?,?,?,?,?,?,?)").run(
      epoch.epochId, epoch.protocol, epoch.authority, scopeJson, evidenceJson, fundingEpochDigest(epoch), "active",
    );
    f.db.prepare("INSERT INTO AgentRun VALUES(?,?,?,?,?,?,?,?,?,?,?)").run(
      "r1", "u1", "p1", "plan", null, "waiting_for_approval", null, null, null, null, 0,
    );
    const ctx = await resolveFundingContext({ runId: "r1", userId: "u1", projectId: "p1" }, f.sql.query);
    assert.equal(ctx.epochId, "epoch-prod-u1");
    assert.equal(ctx.options.testOnlyVerifier, undefined);
    await assert.rejects(insertNewFundingOrigin(f.sql, { runId: "r1", jobId: "ar_r1", userId: "u1", projectId: "p1", epochId: ctx.epochId }, ctx.options), /funding_epoch_unverified/);
    process.env.BIOGENIUS_FUNDING_EPOCH_DIGEST = fundingEpochDigest(epoch);
    const origin = await insertNewFundingOrigin(f.sql, { runId: "r1", jobId: "ar_r1", userId: "u1", projectId: "p1", epochId: ctx.epochId }, ctx.options);
    assert.equal(origin.epochId, "epoch-prod-u1");
    const read = await readFundingOrigin(f.sql, "r1", ctx.options);
    assert.equal(read.epochId, "epoch-prod-u1");
    process.env.BIOGENIUS_FUNDING_EPOCH_DIGEST = fundingEpochDigest({ ...epoch, epochId: "copied-epoch", scopeJson: JSON.stringify({ projectId: "p2", userId: "u1", version: 1 }) });
    await assert.rejects(readFundingOrigin(f.sql, "r1", ctx.options), /funding_epoch_unverified/);

  } finally {
    f.db.close();
    rmSync(f.dir, { recursive: true, force: true });
  }
});

test("production path denies without pins and rejects synthetic fixture evidence", async () => {
  process.env.NODE_ENV = "production";
  delete process.env.BIOGENIUS_TEST_MODE;
  delete process.env.BIOAGENT_TEST_FUNDING_EPOCH_FIXTURE;
  delete process.env.BIOGENIUS_FUNDING_DEPLOYMENT_ID;
  delete process.env.BIOGENIUS_FUNDING_VERIFICATION_RECORD_ID;
  await assert.rejects(resolveFundingContext({ runId: "r", userId: "u", projectId: "p" }), /funding_epoch_unverified/);

  process.env.BIOGENIUS_FUNDING_DEPLOYMENT_ID = "deploy-prod-1";
  process.env.BIOGENIUS_FUNDING_VERIFICATION_RECORD_ID = "verify-prod-1";
  const f = ownedDb();
  try {
    const scopeJson = JSON.stringify({ projectId: "p1", userId: "u1", version: 1 });
    const evidenceJson = JSON.stringify({ deploymentId: "synthetic", inFlightReconciled: true, oldEntrypointsDisabled: true, verificationRecordId: "synthetic" });
    const epoch = { epochId: "epoch-syn", protocol: "local-funding-origin-v1" as const, authority: "local" as const, scopeJson, evidenceJson };
    f.db.prepare("INSERT INTO RuntimeFundingEpoch VALUES(?,?,?,?,?,?,?)").run(
      epoch.epochId, epoch.protocol, epoch.authority, scopeJson, evidenceJson, fundingEpochDigest(epoch), "active",
    );
    await assert.rejects(
      resolveFundingContext({ runId: "r1", userId: "u1", projectId: "p1" }, f.sql.query),
      /funding_epoch_unverified/,
    );
    assert.throws(
      () => selectUniqueProductionEpochId(
        [{ epochId: epoch.epochId, protocol: epoch.protocol, authority: epoch.authority, scopeJson, evidenceJson, evidenceDigest: fundingEpochDigest(epoch), state: "active" }],
        { userId: "u1", projectId: "p1" },
        { deploymentId: "deploy-prod-1", verificationRecordId: "verify-prod-1" },
      ),
      /funding_epoch_unverified/,
    );
  } finally {
    f.db.close();
    rmSync(f.dir, { recursive: true, force: true });
  }
});

test("fixture gate still wins over production pins when test fixture is active", async () => {
  process.env.NODE_ENV = "test";
  process.env.BIOGENIUS_TEST_MODE = "1";
  process.env.BIOAGENT_TEST_FUNDING_EPOCH_FIXTURE = "1";
  process.env.BIOGENIUS_FUNDING_DEPLOYMENT_ID = "deploy-prod-1";
  process.env.BIOGENIUS_FUNDING_VERIFICATION_RECORD_ID = "verify-prod-1";
  const verifier: FundingEpochVerifier = async (c) => ({
    authorized: true, epochId: c.epochId, protocol: c.protocol, authority: c.authority, scopeJson: c.scopeJson, evidenceDigest: c.evidenceDigest,
  });
  setFundingFixtureResolverForTests(async (identity) => ({ epochId: `fixture-${identity.userId}`, options: { testOnlyVerifier: verifier } }));
  try {
    const ctx = await resolveFundingContext({ runId: "r", userId: "u", projectId: "p" });
    assert.equal(ctx.epochId, "fixture-u");
    assert.equal(typeof ctx.options.testOnlyVerifier, "function");
  } finally {
    setFundingFixtureResolverForTests(undefined);
  }
});
