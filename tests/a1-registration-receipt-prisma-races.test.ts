import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createRequire } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { consumeReceipt, signRegistrationReceipt, type ReceiptTable } from "../src/lib/agent/runtime/a1-model-registration";

// The optional path supplies a client generated in an isolated validation directory.
const require = createRequire(import.meta.url);
const { PrismaClient } = require(process.env.A1_TEST_PRISMA_CLIENT || "@prisma/client");
const secret = "a1-receipt-concurrency-test-secret-32-bytes";
const binding = { runId: "11111111-1111-4111-8111-111111111111", revisionId: "rev_1", policyHash: "a".repeat(64) };
const payload = { schemaVersion: 1 as const, ...binding, model: "deepseek-chat", configVersion: 3, issuedAt: "2026-10-30T00:00:00.000Z", validUntil: "2099-01-01T00:00:00.000Z", receiptId: "receipt_1" };
const now = new Date("2026-10-30T01:00:00.000Z");

async function fixture(record = payload) {
  const file = join(mkdtempSync(join(tmpdir(), "a1-prisma-receipt-")), "receipt.db");
  const sqlite = new DatabaseSync(file);
  sqlite.exec(readFileSync(resolve("prisma/sql/20261030_a1_registration_receipt.sql"), "utf8"));
  sqlite.close();
  const url = `file:${file.replaceAll("\\", "/")}`;
  const a = new PrismaClient({ datasources: { db: { url } } });
  const b = new PrismaClient({ datasources: { db: { url } } });
  await a.agentModelRegistrationReceipt.create({ data: { ...binding, receiptId: record.receiptId, model: record.model, configVersion: record.configVersion, receiptToken: signRegistrationReceipt(record, secret), payloadJson: JSON.stringify(record), issuedAt: new Date(record.issuedAt), validUntil: new Date(record.validUntil) } });
  return { a, b };
}
const params = (workerLeaseToken: string, when = now) => ({ binding, secret, revocation: { revokedReceiptIds: new Set(["unrelated"]) }, workerLeaseToken, now: when, leaseMs: 1000 });

test("two independent Prisma clients claim once; replay, expiry and lease reclaim", async () => {
  const { a, b } = await fixture();
  try {
    const results = await Promise.all([consumeReceipt(a.agentModelRegistrationReceipt as ReceiptTable, params("lease-a")), consumeReceipt(b.agentModelRegistrationReceipt as ReceiptTable, params("lease-b"))]);
    assert.equal(results.filter(r => r.ok).length, 1);
    const row = await a.agentModelRegistrationReceipt.findUniqueOrThrow({ where: { receiptId: payload.receiptId } });
    const held = row.workerLeaseToken as string;
    assert.equal((await consumeReceipt(a.agentModelRegistrationReceipt as ReceiptTable, params(held, new Date(now.getTime()+100)))).ok, true);
    const replayed = await a.agentModelRegistrationReceipt.findUniqueOrThrow({ where: { receiptId: payload.receiptId } });
    assert.equal(replayed.workerLeaseToken, row.workerLeaseToken);
    assert.equal(replayed.reservedUntil?.getTime(), row.reservedUntil?.getTime());
    assert.equal(replayed.consumedAt?.getTime(), row.consumedAt?.getTime());
    assert.equal((await consumeReceipt(b.agentModelRegistrationReceipt as ReceiptTable, params("lease-c", new Date(now.getTime()+100)))).ok, false);
    assert.equal((await consumeReceipt(b.agentModelRegistrationReceipt as ReceiptTable, params("lease-c", new Date(now.getTime()+2000)))).ok, true);
    assert.equal((await consumeReceipt(a.agentModelRegistrationReceipt as ReceiptTable, params("lease-x", new Date("2100-01-01T00:00:00Z")))).ok, false);
  } finally { await a.$disconnect(); await b.$disconnect(); }
});

test("invalid lease or timestamp cannot claim a receipt", async () => {
  const { a, b } = await fixture();
  try {
    for (const invalid of [0, -1, 1.5, Number.POSITIVE_INFINITY, 86_400_001]) {
      const result = await consumeReceipt(a.agentModelRegistrationReceipt as ReceiptTable, { ...params("lease-a"), leaseMs: invalid });
      assert.equal(result.ok, false);
    }
    assert.equal((await consumeReceipt(a.agentModelRegistrationReceipt as ReceiptTable, { ...params("lease-a"), now: new Date(NaN) })).ok, false);
    assert.equal((await b.agentModelRegistrationReceipt.findUniqueOrThrow({ where: { receiptId: payload.receiptId } })).status, "issued");
  } finally { await a.$disconnect(); await b.$disconnect(); }
});

test("expiry during remote revocation check blocks the claim", async (t) => {
  const instant = new Date("2026-10-30T01:00:00.000Z");
  t.mock.timers.enable({ apis: ["Date"], now: instant });
  const record = { ...payload, issuedAt: new Date(instant.getTime() - 1000).toISOString(), validUntil: new Date(instant.getTime() + 5000).toISOString() };
  const { a, b } = await fixture(record);
  try {
    let checked = false;
    const input = { binding, secret, revocation: { revokedReceiptIds: new Set<string>(), revocationUrl: "http://127.0.0.1/unused" }, workerLeaseToken: "lease-a", leaseMs: 1000 };
    const delayed: typeof fetch = async () => {
      checked = true;
      t.mock.timers.tick(5001);
      return new Response(JSON.stringify({ revoked: false }), { status: 200 });
    };
    const result = await consumeReceipt(a.agentModelRegistrationReceipt as ReceiptTable, input, delayed);
    assert.equal(checked, true);
    assert.deepEqual(result, { ok: false, code: "a1_model_registration_receipt_expired" });
    assert.equal((await b.agentModelRegistrationReceipt.findUniqueOrThrow({ where: { receiptId: record.receiptId } })).status, "issued");
  } finally { await a.$disconnect(); await b.$disconnect(); }
});

test("expiry while the database write waits fails closed without reopening", async (t) => {
  const instant = new Date("2026-10-30T01:00:00.000Z");
  t.mock.timers.enable({ apis: ["Date"], now: instant });
  const record = { ...payload, issuedAt: new Date(instant.getTime() - 1000).toISOString(), validUntil: new Date(instant.getTime() + 5000).toISOString() };
  const { a, b } = await fixture(record);
  try {
    const table: ReceiptTable = {
      findFirst: args => a.agentModelRegistrationReceipt.findFirst(args),
      updateMany: async args => { t.mock.timers.tick(5001); return a.agentModelRegistrationReceipt.updateMany(args); },
    };
    const result = await consumeReceipt(table, { binding, secret, revocation: { revokedReceiptIds: new Set(["unrelated"]) }, workerLeaseToken: "lease-a", leaseMs: 10000 });
    assert.deepEqual(result, { ok: false, code: "a1_model_registration_receipt_expired" });
    const row = await b.agentModelRegistrationReceipt.findUniqueOrThrow({ where: { receiptId: record.receiptId } });
    assert.equal(row.status, "reserved");
    assert.equal(row.reservedUntil?.toISOString(), record.validUntil);
  } finally { await a.$disconnect(); await b.$disconnect(); }
});

test("same-lease retry rejects expiry during its database write", async (t) => {
  const instant = new Date("2026-10-30T01:00:00.000Z");
  t.mock.timers.enable({ apis: ["Date"], now: instant });
  const record = { ...payload, issuedAt: new Date(instant.getTime() - 1000).toISOString(), validUntil: new Date(instant.getTime() + 5000).toISOString() };
  const { a, b } = await fixture(record);
  try {
    const input = { binding, secret, revocation: { revokedReceiptIds: new Set(["unrelated"]) }, workerLeaseToken: "lease-a", leaseMs: 10000 };
    assert.equal((await consumeReceipt(a.agentModelRegistrationReceipt as ReceiptTable, input)).ok, true);
    const table: ReceiptTable = {
      findFirst: args => a.agentModelRegistrationReceipt.findFirst(args),
      updateMany: async args => { t.mock.timers.tick(5001); return a.agentModelRegistrationReceipt.updateMany(args); },
    };
    const result = await consumeReceipt(table, input);
    assert.deepEqual(result, { ok: false, code: "a1_model_registration_receipt_expired" });
    assert.equal((await b.agentModelRegistrationReceipt.findUniqueOrThrow({ where: { receiptId: record.receiptId } })).status, "reserved");
  } finally { await a.$disconnect(); await b.$disconnect(); }
});

test("revocation committed after read must prevent a subsequent claim", async () => {
  const { a, b } = await fixture();
  try {
    const input = { ...params("lease-a"), revocation: { revokedReceiptIds: new Set<string>(), revocationUrl: "http://127.0.0.1/unused" } };
    const interleave: typeof fetch = async () => {
      await b.agentModelRegistrationReceipt.update({ where: { receiptId: payload.receiptId }, data: { revokedAt: new Date() } });
      return new Response(JSON.stringify({ revoked: false }), { status: 200 });
    };
    const result = await consumeReceipt(a.agentModelRegistrationReceipt as ReceiptTable, input, interleave);
    assert.equal(result.ok, false, "committed revocation must prevent claim");
    const row = await b.agentModelRegistrationReceipt.findUniqueOrThrow({ where: { receiptId: payload.receiptId } });
    assert.notEqual(row.status, "reserved");
  } finally { await a.$disconnect(); await b.$disconnect(); }
});

test("a concurrent status revocation prevents a subsequent claim", async () => {
  const { a, b } = await fixture();
  try {
    const input = { ...params("lease-a"), revocation: { revokedReceiptIds: new Set<string>(), revocationUrl: "http://127.0.0.1/unused" } };
    const interleave: typeof fetch = async () => {
      await b.agentModelRegistrationReceipt.update({ where: { receiptId: payload.receiptId }, data: { status: "revoked", revokedAt: new Date() } });
      return new Response(JSON.stringify({ revoked: false }), { status: 200 });
    };
    const result = await consumeReceipt(a.agentModelRegistrationReceipt as ReceiptTable, input, interleave);
    assert.equal(result.ok, false);
    const row = await b.agentModelRegistrationReceipt.findUniqueOrThrow({ where: { receiptId: payload.receiptId } });
    assert.equal(row.status, "revoked");
  } finally { await a.$disconnect(); await b.$disconnect(); }
});

test("same-lease replay refuses a revocation committed after its read", async () => {
  const { a, b } = await fixture();
  try {
    assert.equal((await consumeReceipt(a.agentModelRegistrationReceipt as ReceiptTable, params("lease-a"))).ok, true);
    const input = { ...params("lease-a", new Date(now.getTime() + 100)), revocation: { revokedReceiptIds: new Set<string>(), revocationUrl: "http://127.0.0.1/unused" } };
    const interleave: typeof fetch = async () => {
      await b.agentModelRegistrationReceipt.update({ where: { receiptId: payload.receiptId }, data: { status: "revoked", revokedAt: new Date() } });
      return new Response(JSON.stringify({ revoked: false }), { status: 200 });
    };
    const result = await consumeReceipt(a.agentModelRegistrationReceipt as ReceiptTable, input, interleave);
    assert.equal(result.ok, false, "same lease must not survive committed revocation");
  } finally { await a.$disconnect(); await b.$disconnect(); }
});

for (const change of ["owner", "deadline"] as const) {
  test(`same-lease retry rejects a concurrent ${change} change`, async () => {
    const { a, b } = await fixture();
    try {
      assert.equal((await consumeReceipt(a.agentModelRegistrationReceipt as ReceiptTable, params("lease-a"))).ok, true);
      const input = { ...params("lease-a", new Date(now.getTime() + 100)), revocation: { revokedReceiptIds: new Set<string>(), revocationUrl: "http://127.0.0.1/unused" } };
      const interleave: typeof fetch = async () => {
        const data = change === "owner" ? { workerLeaseToken: "lease-other" } : { reservedUntil: new Date(now.getTime() + 5000) };
        await b.agentModelRegistrationReceipt.update({ where: { receiptId: payload.receiptId }, data });
        return new Response(JSON.stringify({ revoked: false }), { status: 200 });
      };
      assert.equal((await consumeReceipt(a.agentModelRegistrationReceipt as ReceiptTable, input, interleave)).ok, false);
    } finally { await a.$disconnect(); await b.$disconnect(); }
  });
}
