import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

const MIGRATION = new URL("../prisma/sql/20261117_drop_analysis_plan.sql", import.meta.url);
const FUNDING_ORIGIN = new URL("../prisma/sql/20261102_runtime_funding_origin.sql", import.meta.url);

/** The trigger body must not drift between its canonical file and the migration. */
function triggerSql(text: string, name: string): string {
  const match = text.match(new RegExp(`CREATE\\s+TRIGGER\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?"?${name}"?[\\s\\S]*?;`));
  assert.ok(match, `trigger ${name} not found`);
  // Identifier quoting and IF NOT EXISTS are presentation, not contract.
  return match[0].replace(/"/g, "").replace(/\s+/g, " ").replace(/IF NOT EXISTS /i, "").trim();
}

/**
 * Pre-S4 shape, trimmed to the columns the migration touches. The foreign key
 * from Job to AnalysisPlan is the point of the exercise: SQLite refuses to drop
 * a column that participates in one, so the table has to be rebuilt.
 */
const BEFORE_DDL = `
CREATE TABLE "User" ("id" TEXT NOT NULL PRIMARY KEY);
CREATE TABLE "Project" ("id" TEXT NOT NULL PRIMARY KEY, "userId" TEXT NOT NULL);
CREATE TABLE "AnalysisPlan" (
  "id" TEXT NOT NULL PRIMARY KEY, "userId" TEXT NOT NULL, "projectId" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'draft', "paramsJson" TEXT NOT NULL DEFAULT '{}'
);
CREATE TABLE "Job" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "userId" TEXT NOT NULL,
  "projectId" TEXT NOT NULL,
  "planId" TEXT,
  "pipelineId" TEXT NOT NULL,
  "adapter" TEXT NOT NULL DEFAULT 'mock',
  "externalId" TEXT NOT NULL DEFAULT '',
  "status" TEXT NOT NULL DEFAULT 'queued',
  "adapterStatus" TEXT NOT NULL DEFAULT '',
  "adapterElapsedSec" INTEGER NOT NULL DEFAULT 0,
  "cpus" INTEGER NOT NULL,
  "memMb" INTEGER NOT NULL,
  "timeSec" INTEGER NOT NULL,
  "logTail" TEXT NOT NULL DEFAULT '',
  "error" TEXT NOT NULL DEFAULT '',
  "forceAccruedFen" INTEGER NOT NULL DEFAULT 0,
  "workflowStage" TEXT NOT NULL DEFAULT 'plan',
  "workflowMetaJson" TEXT NOT NULL DEFAULT '{}',
  "workerLeaseUntil" DATETIME,
  "workerLeaseToken" TEXT,
  "agentId" TEXT NOT NULL DEFAULT '',
  "agentLeaseUntil" DATETIME,
  "agentLeaseToken" TEXT,
  "agentArtifactsJson" TEXT NOT NULL DEFAULT '[]',
  "startedAt" DATETIME,
  "endedAt" DATETIME,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL,
  "priority" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "Job_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "Job_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "Job_planId_fkey" FOREIGN KEY ("planId") REFERENCES "AnalysisPlan" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX "Job_userId_status_idx" ON "Job"("userId", "status");
CREATE INDEX "Job_userId_workflowStage_idx" ON "Job"("userId", "workflowStage");
CREATE INDEX "Job_externalId_idx" ON "Job"("externalId");
CREATE TABLE "AgentRun" (
  "id" TEXT NOT NULL PRIMARY KEY, "userId" TEXT NOT NULL, "projectId" TEXT NOT NULL,
  "planId" TEXT, "status" TEXT NOT NULL DEFAULT 'queued', "endedAt" DATETIME, "errorCode" TEXT,
  "billingJobId" TEXT, "startedAt" DATETIME, "cancelRequestedAt" DATETIME, "workerLeaseToken" TEXT,
  "attempt" INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE "AgentPlanRevision" ("runId" TEXT NOT NULL, "revision" INTEGER NOT NULL, "planJson" TEXT NOT NULL);
CREATE TABLE "RuntimeFundingEpoch" ("epochId" TEXT NOT NULL PRIMARY KEY);
CREATE TABLE "RuntimeFundingOrigin" (
  "runId" TEXT NOT NULL PRIMARY KEY, "jobId" TEXT NOT NULL, "userId" TEXT NOT NULL, "projectId" TEXT NOT NULL,
  "epochId" TEXT NOT NULL, "protocol" TEXT NOT NULL CHECK(protocol='local-funding-origin-v1'),
  "authority" TEXT NOT NULL CHECK(authority='local')
);
`;

function seed(): DatabaseSync {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys=ON");
  db.exec(BEFORE_DDL);
  db.exec("INSERT INTO \"User\" VALUES('u1')");
  db.exec("INSERT INTO \"Project\" VALUES('p1','u1')");
  db.exec("INSERT INTO \"AnalysisPlan\" (id,userId,projectId) VALUES('plan1','u1','p1'),('plan2','u1','p1')");
  db.exec(`INSERT INTO "Job" (id,userId,projectId,planId,pipelineId,adapter,status,cpus,memMb,timeSec,updatedAt,priority)
    VALUES ('job1','u1','p1','plan1','rna','mock','queued',2,1024,60,CURRENT_TIMESTAMP,7),
           ('job2','u1','p1',NULL,'rna','agent-runtime','running',1,256,5,CURRENT_TIMESTAMP,0),
           ('job3','u1','p1','plan2','rna','mock','completed',4,2048,600,CURRENT_TIMESTAMP,3)`);
  db.exec(`INSERT INTO "AgentRun" (id,userId,projectId,planId,status) VALUES
    ('run-legacy','u1','p1','plan1','waiting_for_approval'),
    ('run-spec','u1','p1',NULL,'waiting_for_approval'),
    ('run-done','u1','p1','plan2','completed')`);
  db.exec(`INSERT INTO "AgentPlanRevision" VALUES
    ('run-legacy',1,'{"planId":"plan1","pipelineId":"rna","params":{}}'),
    ('run-spec',1,'{"specId":"rs_1","pipelineId":"rna","params":{}}'),
    ('run-done',1,'{"planId":"plan2","pipelineId":"rna","params":{}}')`);
  db.exec("INSERT INTO \"RuntimeFundingEpoch\" VALUES('epoch1')");
  // Only the trigger the rebuild has to take down; the decision guard needs tables
  // this fixture does not model.
  db.exec(readFileSync(FUNDING_ORIGIN, "utf8").split("\n").filter((line) => line.startsWith("CREATE TRIGGER") && line.includes("RuntimeFundingOrigin_binding")).join("\n"));
  return db;
}

test("migration rebuilds Job, retires only plan-bound pending runs and keeps the funding guard", () => {
  const db = seed();
  try {
    const jobsBefore = db.prepare("SELECT id,status,cpus,priority FROM \"Job\" ORDER BY id").all();

    db.exec(readFileSync(MIGRATION, "utf8"));

    assert.deepEqual(db.prepare("SELECT id,status,cpus,priority FROM \"Job\" ORDER BY id").all(), jobsBefore, "every Job row survives with its priority column");
    assert.equal(db.prepare("SELECT COUNT(*) n FROM pragma_table_info('Job') WHERE name='planId'").get().n, 0);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM pragma_table_info('AgentRun') WHERE name='planId'").get().n, 0);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE type='table' AND name='AnalysisPlan'").get().n, 0);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM \"AgentRun\" WHERE status='completed'").get().n, 1);

    const retired = db.prepare("SELECT id,status,errorCode FROM \"AgentRun\" WHERE id='run-legacy'").get();
    assert.equal(retired.status, "cancelled");
    assert.equal(retired.errorCode, "plan_layer_removed");
    assert.equal(db.prepare("SELECT status FROM \"AgentRun\" WHERE id='run-spec'").get().status, "waiting_for_approval", "a spec-shaped run keeps waiting");
    assert.equal(db.prepare("SELECT status FROM \"AgentRun\" WHERE id='run-done'").get().status, "completed", "terminal runs are untouched");

    assert.equal(db.prepare("PRAGMA foreign_key_check").all().length, 0);
    assert.equal(db.prepare("PRAGMA foreign_keys").get().foreign_keys, 1, "the migration turns enforcement back on");
    assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check, "ok");

    // With the parent gone and enforcement on, Job must still accept a row.
    db.prepare(`INSERT INTO "Job" (id,userId,projectId,pipelineId,adapter,status,cpus,memMb,timeSec,updatedAt)
      VALUES ('job-new','u1','p1','rna','mock','queued',1,256,5,CURRENT_TIMESTAMP)`).run();
    assert.equal(db.prepare("SELECT COUNT(*) n FROM \"Job\"").get().n, 4);

    // The financial guard reads Job; it must exist again with the same body.
    const restored = db.prepare("SELECT sql FROM sqlite_master WHERE type='trigger' AND name='RuntimeFundingOrigin_binding'").get();
    assert.ok(restored?.sql, "trigger is back");
    assert.equal(
      triggerSql(restored.sql as string, "RuntimeFundingOrigin_binding"),
      triggerSql(readFileSync(FUNDING_ORIGIN, "utf8"), "RuntimeFundingOrigin_binding"),
    );
    assert.throws(
      () => db.prepare(`INSERT INTO "RuntimeFundingOrigin" VALUES('ghost','ar_ghost','u1','p1','epoch1','local-funding-origin-v1','local')`).run(),
      /funding_origin_binding/,
      "the guard still refuses an origin with no pristine run",
    );
  } finally {
    db.close();
  }
});
