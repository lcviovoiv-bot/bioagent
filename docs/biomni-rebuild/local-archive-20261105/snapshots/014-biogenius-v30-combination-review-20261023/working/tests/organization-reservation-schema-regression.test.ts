import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  assertReservationSchemaReady,
  checkReservationSchemaReadiness,
  resetReservationSchemaVerification,
} from "../src/lib/organizations/reservation-schema";

function fixture() {
  const db = new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE "OrganizationUsageReservation" (
    id TEXT PRIMARY KEY, organizationId TEXT, userId TEXT, jobId TEXT UNIQUE,
    windowKey TEXT, timezone TEXT, reservedFen INTEGER,
    consumedFen INTEGER DEFAULT 0, status TEXT DEFAULT 'reserved',
    createdAt TEXT DEFAULT CURRENT_TIMESTAMP, closedAt TEXT
  )`);
  db.exec(readFileSync(resolve("prisma/sql/20261023_organization_reservation_resources.sql"), "utf8"));
  const client = {
    $queryRawUnsafe: async (sql: string) => db.prepare(sql).all(),
  } as unknown as Parameters<typeof checkReservationSchemaReadiness>[0];
  return { db, client };
}

function replaceTrigger(db: DatabaseSync, name: string, mutate: (sql: string) => string) {
  const row = db.prepare("SELECT sql FROM sqlite_master WHERE type='trigger' AND name=?").get(name) as { sql: string };
  const sql = mutate(row.sql);
  assert.notEqual(sql, row.sql, "the probe must actually change the installed trigger");
  db.exec(`DROP TRIGGER "${name}"`);
  db.exec(sql);
}

function insert(db: DatabaseSync, cpuSql = "1") {
  db.exec(`INSERT INTO "OrganizationUsageReservation"
    (id, organizationId, userId, jobId, windowKey, timezone, reservedFen, cpus, memMb)
    VALUES ('r','o','u','j','2026-10-23','Asia/Shanghai',10,${cpuSql},512)`);
}

describe("reservation readiness rejects weakened installed SQLite triggers", () => {
  it("accepts the real migration, with normal inserts and closing still permitted", async () => {
    const { db, client } = fixture();
    try {
      assert.equal((await checkReservationSchemaReadiness(client)).ready, true);
      insert(db);
      db.exec("UPDATE OrganizationUsageReservation SET status='closed', consumedFen=4, closedAt=CURRENT_TIMESTAMP WHERE id='r'");
      assert.equal(db.prepare("SELECT status FROM OrganizationUsageReservation").get()?.status, "closed");
    } finally { db.close(); }
  });

  it("rejects OR-to-AND snapshot predicates even though every old regex still matches", async () => {
    const { db, client } = fixture();
    try {
      replaceTrigger(db, "OrganizationUsageReservation_snapshot_required", (sql) => sql.replace(/\bOR\b/g, "AND"));
      insert(db, "NULL"); // Real SQLite demonstrates the weakened trigger admits bad data.
      const result = await checkReservationSchemaReadiness(client);
      assert.equal(result.ready, false);
      assert.ok(result.problems.some((p) => p.startsWith("weakened_trigger:OrganizationUsageReservation_snapshot_required")));
    } finally { db.close(); }
  });

  it("rejects OR-to-AND immutable predicates that permit a single-field rewrite", async () => {
    const { db, client } = fixture();
    try {
      insert(db);
      replaceTrigger(db, "OrganizationUsageReservation_immutable_identity_snapshot", (sql) => sql.replace(/\bOR\b/g, "AND"));
      db.exec("UPDATE OrganizationUsageReservation SET cpus=8 WHERE id='r'");
      assert.equal(db.prepare("SELECT cpus FROM OrganizationUsageReservation").get()?.cpus, 8);
      assert.equal((await checkReservationSchemaReadiness(client)).ready, false);
    } finally { db.close(); }
  });

  it("rejects appended AND 0 even when all original predicates remain", async () => {
    for (const name of ["OrganizationUsageReservation_snapshot_required", "OrganizationUsageReservation_immutable_identity_snapshot", "OrganizationUsageReservation_no_replace"]) {
      const { db, client } = fixture();
      try {
        replaceTrigger(db, name, (sql) => sql.replace(/\s+BEGIN/, " AND 0 BEGIN"));
        if (name.endsWith("snapshot_required")) {
          db.exec(`INSERT INTO OrganizationUsageReservation (id, jobId, cpus, memMb) VALUES ('r','j',1,9007199254740992)`);
        } else if (name.endsWith("immutable_identity_snapshot")) {
          insert(db);
          db.exec("UPDATE OrganizationUsageReservation SET createdAt='rewritten' WHERE id='r'");
        } else {
          insert(db);
          db.exec(`INSERT OR REPLACE INTO OrganizationUsageReservation (id, jobId, cpus, memMb) VALUES ('r','j',2,512)`);
        }
        assert.equal((await checkReservationSchemaReadiness(client)).ready, false, name);
      } finally { db.close(); }
    }
  });

  it("rejects reversed resource predicates", async () => {
    const { db, client } = fixture();
    try {
      replaceTrigger(db, "OrganizationUsageReservation_snapshot_required", (sql) => sql.replace('NEW."cpus" < 1', 'NEW."cpus" >= 1'));
      insert(db, "0");
      assert.equal((await checkReservationSchemaReadiness(client)).ready, false);
    } finally { db.close(); }
  });

  it("rejects missing protection for each identity, window, amount or snapshot field", async () => {
    for (const field of ["organizationId", "userId", "jobId", "windowKey", "timezone", "reservedFen", "cpus", "memMb", "createdAt"]) {
      const { db, client } = fixture();
      try {
        replaceTrigger(db, "OrganizationUsageReservation_immutable_identity_snapshot", (sql) =>
          sql.replace(new RegExp(`\\s+OR NEW\\."${field}" IS NOT OLD\\."${field}"`), ""));
        assert.equal((await checkReservationSchemaReadiness(client)).ready, false, field);
      } finally { db.close(); }
    }
  });

  it("does not mistake predicate text inside comments for enforcement", async () => {
    const { db, client } = fixture();
    try {
      replaceTrigger(db, "OrganizationUsageReservation_snapshot_required", (sql) =>
        sql.replace(/WHEN ([\s\S]+?)\s+BEGIN/, (_match, predicate: string) => `WHEN 0 /* ${predicate} */ BEGIN`));
      insert(db, "NULL");
      assert.equal((await checkReservationSchemaReadiness(client)).ready, false);
    } finally { db.close(); }
  });

  it("does not reuse a successful readiness result for a different database", async () => {
    const a = fixture(), b = fixture();
    resetReservationSchemaVerification();
    try {
      await assertReservationSchemaReady(a.client);
      b.db.exec('DROP TRIGGER "OrganizationUsageReservation_snapshot_required"');
      await assert.rejects(assertReservationSchemaReady(b.client), /reservation_schema_not_ready/);
    } finally { a.db.close(); b.db.close(); resetReservationSchemaVerification(); }
  });

  it("rechecks installed enforcement after a successful readiness check", async () => {
    const { db, client } = fixture();
    resetReservationSchemaVerification();
    try {
      await assertReservationSchemaReady(client);
      db.exec('DROP TRIGGER "OrganizationUsageReservation_snapshot_required"');
      await assert.rejects(assertReservationSchemaReady(client), /reservation_schema_not_ready/);
    } finally { db.close(); resetReservationSchemaVerification(); }
  });
});
