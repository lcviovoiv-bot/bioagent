import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  consumeReceipt,
  loadStoredReceipt,
  readRegistrationEvidence,
  signRegistrationReceipt,
  type ReceiptTable,
  type RegistrationReceiptPayload,
} from "../src/lib/agent/runtime/a1-model-registration";

const dirs: string[] = [];
const openDbs: DatabaseSync[] = [];
after(() => {
  for (const db of openDbs) { try { db.close(); } catch { /* already closed */ } }
  for (const dir of dirs) { try { rmSync(dir, { recursive: true, force: true }); } catch { /* windows may still hold a handle */ } }
});

const secret = "a1-receipt-store-secret-at-least-32-bytes";
const binding = { runId: "11111111-1111-4111-8111-111111111111", revisionId: "rev_1", policyHash: "a".repeat(64) };
const revocation = { revokedReceiptIds: new Set<string>(["receipt_other"]) };
const basePayload: RegistrationReceiptPayload = {
  schemaVersion: 1, ...binding, model: "deepseek-chat", configVersion: 3,
  issuedAt: "2026-10-30T00:00:00.000Z", validUntil: "2099-01-01T00:00:00.000Z", receiptId: "receipt_1",
};

type Store = { db: DatabaseSync; table: ReceiptTable };

function iso(value: Date) { return value.toISOString(); }

function openStore(): Store {
  const dir = mkdtempSync(join(tmpdir(), "a1-receipt-store-"));
  dirs.push(dir);
  const db = new DatabaseSync(join(dir, "receipts.db"));
  openDbs.push(db);
  const sql = readFileSync(resolve("prisma/sql/20261030_a1_registration_receipt.sql"), "utf8");
  db.exec(sql);
  const get = (sqlText: string, ...params: unknown[]) => db.prepare(sqlText).get(...params as never[]) as Record<string, unknown> | undefined;

  const table: ReceiptTable = {
    // Mirrors the two shapes the module is allowed to send; anything else is a
    // contract drift and must fail loudly instead of silently matching rows.
    findFirst: async (args) => {
      const where = (args as { where?: { runId?: unknown; status?: { in?: unknown } } }).where;
      if (!where || typeof where.runId !== "string" || !Array.isArray(where.status?.in)) throw new Error("unsupported findFirst");
      const statuses = where.status.in as string[];
      const placeholders = statuses.map(() => "?").join(",");
      const row = get(
        `SELECT * FROM AgentModelRegistrationReceipt WHERE runId=? AND status IN (${placeholders}) ORDER BY createdAt DESC, receiptId DESC LIMIT 1`,
        where.runId, ...statuses,
      );
      return row ?? null;
    },
    updateMany: async (args) => {
      const { where, data } = args as {
        where?: { receiptId?: unknown; runId?: string; revisionId?: string; policyHash?: string; receiptToken?: string; consumedAt?: Date | null; revokedAt?: null; status?: string; workerLeaseToken?: string; reservedUntil?: { equals?: Date; gt?: Date }; OR?: Array<{ status?: string; reservedUntil?: { lte?: Date } }> };
        data?: { status?: string; workerLeaseToken?: string; reservedUntil?: Date; consumedAt?: Date };
      };
      if (!where || typeof where.receiptId !== "string" || where.revokedAt !== null || !where.runId || !where.revisionId || !where.policyHash || !where.receiptToken) throw new Error("unsupported updateMany");
      if (where.status === "reserved" && typeof where.workerLeaseToken === "string" && where.reservedUntil?.gt instanceof Date && where.reservedUntil.equals instanceof Date && data?.status === "reserved") {
        const result = db.prepare(`UPDATE AgentModelRegistrationReceipt SET status='reserved' WHERE receiptId=? AND runId=? AND revisionId=? AND policyHash=? AND receiptToken=? AND status='reserved' AND workerLeaseToken=? AND reservedUntil = ? AND reservedUntil > ? AND revokedAt IS NULL`).run(where.receiptId, where.runId, where.revisionId, where.policyHash, where.receiptToken, where.workerLeaseToken, iso(where.reservedUntil.equals), iso(where.reservedUntil.gt)) as { changes: number | bigint };
        return { count: Number(result.changes) };
      }
      if (!Array.isArray(where.OR) || !data?.reservedUntil) throw new Error("unsupported updateMany");
      const issued = where.OR.some((clause) => clause.status === "issued");
      const reclaimable = where.OR.some((clause) => clause.status === "reserved" && clause.reservedUntil?.lte instanceof Date);
      if (!issued || !reclaimable) throw new Error("unsupported updateMany predicates");
      const lapsed = where.OR.find((clause) => clause.status === "reserved" && clause.reservedUntil?.lte instanceof Date)!.reservedUntil!.lte!;
      const result = db.prepare(
        `UPDATE AgentModelRegistrationReceipt SET status=?, workerLeaseToken=?, reservedUntil=?, consumedAt=?, updatedAt=?
         WHERE receiptId=? AND runId=? AND revisionId=? AND policyHash=? AND receiptToken=? AND revokedAt IS NULL AND consumedAt IS ? AND (status='issued' OR (status='reserved' AND reservedUntil IS NOT NULL AND reservedUntil <= ?))`,
      ).run(
        data.status ?? "reserved", data.workerLeaseToken ?? null, iso(data.reservedUntil), iso(data.consumedAt ?? data.reservedUntil), iso(new Date()),
        where.receiptId, where.runId, where.revisionId, where.policyHash, where.receiptToken, where.consumedAt ? iso(where.consumedAt) : null, iso(lapsed),
      ) as { changes: number | bigint };
      return { count: Number(result.changes) };
    },
  };
  return { db, table };
}

function seed(store: Store, options: { payload?: RegistrationReceiptPayload; status?: string; reservedUntil?: Date; workerLeaseToken?: string } = {}) {
  const payload = options.payload ?? basePayload;
  const token = signRegistrationReceipt(payload, secret);
  store.db.prepare(
    `INSERT INTO AgentModelRegistrationReceipt
     (receiptId, runId, revisionId, policyHash, model, configVersion, receiptToken, payloadJson, issuedAt, validUntil, status, workerLeaseToken, reservedUntil, createdAt, updatedAt)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    payload.receiptId, payload.runId, payload.revisionId, payload.policyHash, payload.model, payload.configVersion,
    token, JSON.stringify(payload), payload.issuedAt, payload.validUntil, options.status ?? "issued",
    options.workerLeaseToken ?? null, options.reservedUntil ? iso(options.reservedUntil) : null,
    iso(new Date()), iso(new Date()),
  );
  return { payload, token };
}

const claimInput = (token: { workerLeaseToken: string; now?: Date; leaseMs?: number }) => ({
  binding, secret, revocation, workerLeaseToken: token.workerLeaseToken,
  ...(token.now === undefined ? {} : { now: token.now }),
  ...(token.leaseMs === undefined ? {} : { leaseMs: token.leaseMs }),
});

test("claims an issued receipt once under the worker lease", async () => {
  const store = openStore();
  const { payload } = seed(store);
  const result = await consumeReceipt(store.table, claimInput({ workerLeaseToken: "lease-a" }));
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.reclaimed, false);
  assert.equal(result.payload.receiptId, payload.receiptId);
  const row = store.db.prepare(`SELECT status, workerLeaseToken, consumedAt FROM AgentModelRegistrationReceipt WHERE receiptId=?`).get(payload.receiptId) as Record<string, unknown>;
  assert.equal(row.status, "reserved");
  assert.equal(row.workerLeaseToken, "lease-a");
  assert.equal(typeof row.consumedAt, "string");
});

test("refuses a second worker while the first lease is live", async () => {
  const store = openStore();
  seed(store);
  const now = new Date("2026-10-30T01:00:00.000Z");
  assert.equal((await consumeReceipt(store.table, claimInput({ workerLeaseToken: "lease-a", now }))).ok, true);
  const second = await consumeReceipt(store.table, claimInput({ workerLeaseToken: "lease-b", now: new Date(now.getTime() + 60_000) }));
  assert.deepEqual(second, { ok: false, code: "a1_model_registration_receipt_claimed" });
});

test("a retry inside the same lease is idempotent, not a second claim", async () => {
  const store = openStore();
  seed(store);
  const now = new Date("2026-10-30T01:00:00.000Z");
  assert.equal((await consumeReceipt(store.table, claimInput({ workerLeaseToken: "lease-a", now }))).ok, true);
  const retry = await consumeReceipt(store.table, claimInput({ workerLeaseToken: "lease-a", now: new Date(now.getTime() + 1_000) }));
  assert.equal(retry.ok, true);
  if (retry.ok) assert.equal(retry.reclaimed, false);
});

test("an abandoned claim becomes reclaimable once its lease lapses", async () => {
  const store = openStore();
  seed(store);
  const now = new Date("2026-10-30T01:00:00.000Z");
  assert.equal((await consumeReceipt(store.table, claimInput({ workerLeaseToken: "lease-dead", now, leaseMs: 60_000 }))).ok, true);
  // The first worker disappears without dispatching; its lease lapses.
  const rescue = await consumeReceipt(store.table, claimInput({ workerLeaseToken: "lease-b", now: new Date(now.getTime() + 61_000) }));
  assert.equal(rescue.ok, true);
  if (!rescue.ok) return;
  assert.equal(rescue.reclaimed, true);
  const row = store.db.prepare(`SELECT workerLeaseToken, status FROM AgentModelRegistrationReceipt WHERE receiptId=?`).get(basePayload.receiptId) as Record<string, unknown>;
  assert.equal(row.workerLeaseToken, "lease-b");
  assert.equal(row.status, "reserved");
});

test("refuses a receipt whose signed window has closed", async () => {
  const store = openStore();
  seed(store, { payload: { ...basePayload, validUntil: "2020-01-01T00:00:00.000Z" } });
  const result = await consumeReceipt(store.table, claimInput({ workerLeaseToken: "lease-a" }));
  assert.equal(result.ok, false);
  if (!result.ok) assert.match(result.code, /a1_model_registration_receipt_expired/);
});

test("refuses a withdrawn receipt from the row and from the static list", async () => {
  const withdrawn = openStore();
  seed(withdrawn, { status: "revoked" });
  const rowRevoked = await consumeReceipt(withdrawn.table, claimInput({ workerLeaseToken: "lease-a" }));
  assert.deepEqual(rowRevoked, { ok: false, code: "a1_model_registration_receipt_revoked" });

  const listed = openStore();
  seed(listed);
  const listRevoked = await consumeReceipt(listed.table, {
    binding, secret, workerLeaseToken: "lease-a", revocation: { revokedReceiptIds: new Set([basePayload.receiptId]) },
  });
  assert.deepEqual(listRevoked, { ok: false, code: "a1_model_registration_receipt_revoked" });
});

test("refuses a row bound to a different revision or policy", async () => {
  const store = openStore();
  seed(store, { payload: { ...basePayload, revisionId: "rev_2" } });
  const revisionDrift = await consumeReceipt(store.table, claimInput({ workerLeaseToken: "lease-a" }));
  assert.deepEqual(revisionDrift, { ok: false, code: "a1_model_registration_receipt_mismatch" });

  const policyStore = openStore();
  seed(policyStore, { payload: { ...basePayload, policyHash: "b".repeat(64) } });
  const policyDrift = await consumeReceipt(policyStore.table, claimInput({ workerLeaseToken: "lease-a" }));
  assert.deepEqual(policyDrift, { ok: false, code: "a1_model_registration_receipt_mismatch" });
});

test("concurrent claims produce exactly one winner", async () => {
  const store = openStore();
  seed(store);
  const now = new Date("2026-10-30T01:00:00.000Z");
  const results = await Promise.all([
    consumeReceipt(store.table, claimInput({ workerLeaseToken: "lease-a", now })),
    consumeReceipt(store.table, claimInput({ workerLeaseToken: "lease-b", now })),
  ]);
  assert.equal(results.filter((result) => result.ok).length, 1);
  assert.equal(results.filter((result) => !result.ok && result.code === "a1_model_registration_receipt_claimed").length, 1);
  const row = store.db.prepare(`SELECT COUNT(*) AS n FROM AgentModelRegistrationReceipt WHERE status='reserved'`).get() as Record<string, unknown>;
  assert.equal(Number(row.n), 1);
});

test("the environment receipt path still works when no table is available", async () => {
  const { token } = seed(openStore());
  assert.equal(await loadStoredReceipt(undefined, binding), null);
  assert.deepEqual(await consumeReceipt(undefined, claimInput({ workerLeaseToken: "lease-a" })), { ok: false, code: "a1_model_registration_receipt_missing" });
  const evidence = readRegistrationEvidence({
    BIOGENIUS_A1_MODEL_REGISTRATION_RECEIPT: token,
    BIOGENIUS_A1_MODEL_REGISTRATION_SECRET: secret,
    BIOGENIUS_A1_MODEL_REGISTRATION_REVOKED_IDS: "receipt_other",
  });
  assert.ok(evidence);
  assert.equal(evidence.receipt, token);
});

test("refuses to claim without any withdrawal source", async () => {
  const store = openStore();
  seed(store);
  const bare = await consumeReceipt(store.table, {
    binding, secret, workerLeaseToken: "lease-a", revocation: { revokedReceiptIds: new Set<string>() },
  });
  assert.deepEqual(bare, { ok: false, code: "a1_model_registration_revocation_unavailable" });
});

test("the additive migration is idempotent and keeps receipt identity immutable", () => {
  const store = openStore();
  const sql = readFileSync(resolve("prisma/sql/20261030_a1_registration_receipt.sql"), "utf8");
  store.db.exec(sql); // second application must be a no-op
  seed(store);
  assert.throws(() => store.db.prepare(`UPDATE AgentModelRegistrationReceipt SET runId='other' WHERE receiptId=?`).run(basePayload.receiptId), /immutable|abort/i);
  store.db.prepare(`UPDATE AgentModelRegistrationReceipt SET status='revoked', revokedAt=? WHERE receiptId=?`).run(iso(new Date()), basePayload.receiptId);
  const row = store.db.prepare(`SELECT status FROM AgentModelRegistrationReceipt WHERE receiptId=?`).get(basePayload.receiptId) as Record<string, unknown>;
  assert.equal(row.status, "revoked");
});
