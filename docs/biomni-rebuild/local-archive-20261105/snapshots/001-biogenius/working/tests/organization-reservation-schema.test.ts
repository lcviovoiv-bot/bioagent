<<<<<<< HEAD
/**
 * WB-BILLING-06R — 资源快照迁移就绪门禁逻辑校验（CTRL-232-trigger-semantics）。
 *
 * 用真实临时库验证 `reservation-schema.ts` 的可执行 readiness 门禁：
 *  - 正例：db push + apply 迁移后 ready=true，且门禁只读、不写任何验证探针。
 *  - 负例（临时库/规范化 SQL 覆盖）：同名 no-op、OR→AND、条件取反、遗漏受保护
 *    字段、伪造 RAISE 文本、bare db push 漏触发器，全部必须 ready=false。
 *  - fail-closed：`assertReservationSchemaReady` 在缺触发器的库上必须抛
 *    `reservation_schema_not_ready`，且在任何 reserve 写入之前拒绝。
 *
 * 铁律：只读门禁本身不向生产库写探针；本测试只用隔离临时库，保留继承库哨兵。
 */
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "child_process";
import { resolve } from "node:path";
import { PrismaClient } from "@prisma/client";
import { createNotificationMigrationFixture } from "./helpers/notification-migration-fixture";

let db: PrismaClient;
let readiness: typeof import("../src/lib/organizations/reservation-schema");
let canonicalColumns: Array<{ name: string; type: string; notnull: unknown; pk: unknown }>;
let canonicalTriggers: Array<{ name: string; sql: string }>;

before(async () => {
  const fixture = createNotificationMigrationFixture("cross-pr-reservation-schema-");
  const path = fixture.path;
  const url = `file:${path.replaceAll("\\", "/")}`;
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  fixture.installCanonicalNotifications();
  execFileSync("python", [resolve("scripts/apply-biomni-schema.py"), path, "--apply"], { stdio: "pipe" });
  db = new PrismaClient({ datasources: { db: { url } } });
  readiness = await import("../src/lib/organizations/reservation-schema");
  // 绑定可信迁移：从真实库读取列结构与被安装的触发器 SQL，作为负例 stub 的基线。
  canonicalColumns = await db.$queryRawUnsafe('PRAGMA table_info("OrganizationUsageReservation")') as never;
  canonicalTriggers = await db.$queryRawUnsafe(
    "SELECT name, sql FROM sqlite_master WHERE type='trigger' AND name LIKE 'OrganizationUsageReservation_%' ORDER BY name",
  ) as never;
});

after(async () => { await db?.$disconnect(); });

/** 记录查询 SQL 的只读 stub：正例列结构 + 指定的触发器 SQL。 */
function stubDb(triggers: Array<{ name: string; sql: string }>) {
  const calls: string[] = [];
  const client = {
    $queryRawUnsafe: async (sql: string) => {
      calls.push(sql);
      if (sql.startsWith("PRAGMA")) return canonicalColumns;
      return triggers;
    },
  };
  return { client, calls };
}

/** 用一个坏触发器替换同名可信触发器，其余保持可信迁移原文。 */
function counterfeit(badName: string, badSql: string) {
  const triggers = canonicalTriggers.map((t) => (t.name === badName ? { name: badName, sql: badSql } : t));
  return stubDb(triggers);
}

describe("reservation schema readiness (WB-BILLING-06R)", () => {
  it("positive: db push + apply migration is ready with snapshot columns and all triggers", async () => {
    const r = await readiness.checkReservationSchemaReadiness(db);
    assert.equal(r.ready, true, JSON.stringify(r.problems));
    assert.equal(r.columns.cpus, "INTEGER");
    assert.equal(r.columns.memMb, "INTEGER");
    for (const name of readiness.RESERVATION_TRIGGERS) {
      assert.ok(r.triggersFound.includes(name), `missing ${name}`);
    }
  });

  it("positive: readiness is read-only and writes no verification probe", async () => {
    const { client, calls } = counterfeit("", "");
    await readiness.checkReservationSchemaReadiness(client as never);
    for (const sql of calls) {
      const kind = sql.trimStart().slice(0, 7).toUpperCase();
      assert.ok(
        sql.startsWith("PRAGMA") || sql.toUpperCase().startsWith("SELECT"),
        `readiness must only read, got: ${sql}`,
      );
      assert.ok(!/^\s*(INSERT|UPDATE|DELETE|ALTER|CREATE|DROP)\b/i.test(sql), `readiness must not write: ${sql}`);
    }
    // 真实库上跑门禁后不产生任何写入（无探针行）。
    const reservations = await db.organizationUsageReservation.count();
    await readiness.checkReservationSchemaReadiness(db);
    assert.equal(await db.organizationUsageReservation.count(), reservations);
  });

  it("negative: same-name no-op trigger is rejected", async () => {
    const badSql = `CREATE TRIGGER "OrganizationUsageReservation_immutable_identity_snapshot"
BEFORE UPDATE ON "OrganizationUsageReservation"
BEGIN SELECT RAISE(IGNORE); END`;
    const { client } = counterfeit("OrganizationUsageReservation_immutable_identity_snapshot", badSql);
    const r = await readiness.checkReservationSchemaReadiness(client as never);
    assert.equal(r.ready, false);
    assert.ok(r.problems.some((p) => p.startsWith("weakened_trigger:OrganizationUsageReservation_immutable_identity_snapshot:")));
  });

  it("negative: OR→AND in snapshot_required is rejected", async () => {
    const badSql = `CREATE TRIGGER "OrganizationUsageReservation_snapshot_required"
BEFORE INSERT ON "OrganizationUsageReservation"
WHEN typeof(NEW."cpus") <> 'integer'
  AND NEW."cpus" < 1
  AND NEW."cpus" > 9007199254740991
  AND typeof(NEW."memMb") <> 'integer'
  AND NEW."memMb" < 1
  AND NEW."memMb" > 9007199254740991
BEGIN
  SELECT RAISE(ABORT, 'organization_reservation_snapshot_required');
END`;
    const { client } = counterfeit("OrganizationUsageReservation_snapshot_required", badSql);
    const r = await readiness.checkReservationSchemaReadiness(client as never);
    assert.equal(r.ready, false, JSON.stringify(r.problems));
    assert.ok(r.problems.some((p) => p.startsWith("weakened_trigger:OrganizationUsageReservation_snapshot_required:")));
  });

  it("negative: OR→AND in immutable_identity_snapshot is rejected", async () => {
    const badSql = `CREATE TRIGGER "OrganizationUsageReservation_immutable_identity_snapshot"
BEFORE UPDATE ON "OrganizationUsageReservation"
WHEN NEW."id" IS NOT OLD."id"
  AND NEW."organizationId" IS NOT OLD."organizationId"
  AND NEW."userId" IS NOT OLD."userId"
  AND NEW."jobId" IS NOT OLD."jobId"
  AND NEW."windowKey" IS NOT OLD."windowKey"
  AND NEW."timezone" IS NOT OLD."timezone"
  AND NEW."reservedFen" IS NOT OLD."reservedFen"
  AND NEW."cpus" IS NOT OLD."cpus"
  AND NEW."memMb" IS NOT OLD."memMb"
  AND NEW."createdAt" IS NOT OLD."createdAt"
BEGIN
  SELECT RAISE(ABORT, 'organization_reservation_immutable');
END`;
    const { client } = counterfeit("OrganizationUsageReservation_immutable_identity_snapshot", badSql);
    const r = await readiness.checkReservationSchemaReadiness(client as never);
    assert.equal(r.ready, false);
    assert.ok(r.problems.some((p) => p.startsWith("weakened_trigger:OrganizationUsageReservation_immutable_identity_snapshot:")));
  });

  it("negative: condition negation is rejected", async () => {
    const badSql = `CREATE TRIGGER "OrganizationUsageReservation_snapshot_required"
BEFORE INSERT ON "OrganizationUsageReservation"
WHEN typeof(NEW."cpus") <> 'integer'
  OR NEW."cpus" >= 1
  OR NEW."cpus" > 9007199254740991
  OR typeof(NEW."memMb") <> 'integer'
  OR NEW."memMb" < 1
  OR NEW."memMb" > 9007199254740991
BEGIN
  SELECT RAISE(ABORT, 'organization_reservation_snapshot_required');
END`;
    const { client } = counterfeit("OrganizationUsageReservation_snapshot_required", badSql);
    const r = await readiness.checkReservationSchemaReadiness(client as never);
    assert.equal(r.ready, false);
    assert.ok(r.problems.some((p) => p.startsWith("weakened_trigger:OrganizationUsageReservation_snapshot_required:")));
  });

  it("negative: omitted protected field (windowKey) is rejected", async () => {
    const badSql = `CREATE TRIGGER "OrganizationUsageReservation_immutable_identity_snapshot"
BEFORE UPDATE ON "OrganizationUsageReservation"
WHEN NEW."id" IS NOT OLD."id"
  OR NEW."organizationId" IS NOT OLD."organizationId"
  OR NEW."userId" IS NOT OLD."userId"
  OR NEW."jobId" IS NOT OLD."jobId"
  OR NEW."timezone" IS NOT OLD."timezone"
  OR NEW."reservedFen" IS NOT OLD."reservedFen"
  OR NEW."cpus" IS NOT OLD."cpus"
  OR NEW."memMb" IS NOT OLD."memMb"
  OR NEW."createdAt" IS NOT OLD."createdAt"
BEGIN
  SELECT RAISE(ABORT, 'organization_reservation_immutable');
END`;
    const { client } = counterfeit("OrganizationUsageReservation_immutable_identity_snapshot", badSql);
    const r = await readiness.checkReservationSchemaReadiness(client as never);
    assert.equal(r.ready, false);
    assert.ok(r.problems.some((p) => p.startsWith("weakened_trigger:OrganizationUsageReservation_immutable_identity_snapshot:")));
  });

  it("negative: forged RAISE text is rejected", async () => {
    const badSql = `CREATE TRIGGER "OrganizationUsageReservation_snapshot_required"
BEFORE INSERT ON "OrganizationUsageReservation"
WHEN typeof(NEW."cpus") <> 'integer'
  OR NEW."cpus" < 1
  OR NEW."cpus" > 9007199254740991
  OR typeof(NEW."memMb") <> 'integer'
  OR NEW."memMb" < 1
  OR NEW."memMb" > 9007199254740991
BEGIN
  SELECT RAISE(ABORT, 'weaker_reservation_error');
END`;
    const { client } = counterfeit("OrganizationUsageReservation_snapshot_required", badSql);
    const r = await readiness.checkReservationSchemaReadiness(client as never);
    assert.equal(r.ready, false);
    assert.ok(r.problems.some((p) => p.startsWith("weakened_trigger:OrganizationUsageReservation_snapshot_required:")));
  });

  it("negative: bare db push (columns without triggers) is rejected", async () => {
    const { client } = stubDb([]);
    const r = await readiness.checkReservationSchemaReadiness(client as never);
    assert.equal(r.ready, false);
    assert.ok(r.problems.includes("missing_trigger:OrganizationUsageReservation_snapshot_required"));
    assert.ok(r.problems.includes("missing_trigger:OrganizationUsageReservation_immutable_identity_snapshot"));
    assert.ok(r.problems.includes("missing_trigger:OrganizationUsageReservation_no_replace"));
  });

  it("fail-closed: assertReservationSchemaReady rejects before any reserve write", async () => {
    const { client, calls } = stubDb([]);
    readiness.resetReservationSchemaVerification();
    await assert.rejects(readiness.assertReservationSchemaReady(client as never), /reservation_schema_not_ready/);
    // 只读门禁在拒绝前不得发起任何写入探针。
    for (const sql of calls) {
      assert.ok(!/^\s*(INSERT|UPDATE|DELETE|ALTER|CREATE|DROP)\b/i.test(sql), `gate must not write: ${sql}`);
    }
    // 恢复进程态：真实库重新通过门禁，避免影响其它用例。
    await readiness.assertReservationSchemaReady(db);
  });

  it("real temp-db negative: OR→AND counterfeit trigger is refused by the gate", async () => {
    const name = "OrganizationUsageReservation_snapshot_required";
    const canon = canonicalTriggers.find((t) => t.name === name)!.sql;
    const badSql = `CREATE TRIGGER "OrganizationUsageReservation_snapshot_required"
BEFORE INSERT ON "OrganizationUsageReservation"
WHEN typeof(NEW."cpus") <> 'integer'
  AND NEW."cpus" < 1
  AND NEW."cpus" > 9007199254740991
  AND typeof(NEW."memMb") <> 'integer'
  AND NEW."memMb" < 1
  AND NEW."memMb" > 9007199254740991
BEGIN
  SELECT RAISE(ABORT, 'organization_reservation_snapshot_required');
END`;
    await db.$executeRawUnsafe(`DROP TRIGGER IF EXISTS "${name}"`);
    await db.$executeRawUnsafe(badSql);
    try {
      const r = await readiness.checkReservationSchemaReadiness(db);
      assert.equal(r.ready, false);
      assert.ok(r.problems.some((p) => p.startsWith(`weakened_trigger:${name}:`)));
    } finally {
      // 恢复可信迁移原文，保证后续用例与库状态一致。
      await db.$executeRawUnsafe(`DROP TRIGGER IF EXISTS "${name}"`);
      await db.$executeRawUnsafe(canon);
    }
    assert.equal((await readiness.checkReservationSchemaReadiness(db)).ready, true);
=======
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
>>>>>>> origin/codex/biomni-review-wave207-210-20261022
  });
});
