import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { PrismaClient } from "@prisma/client";
import { readRunAdmissionHistory } from "../src/lib/ops/biomni/run-admission-history";
import { RUN_ADMISSION_CONFIG } from "../src/lib/ops/biomni/run-admission-policy";

const directory = mkdtempSync(join(tmpdir(), "t35-db-"));
const path = join(directory, "policy.db");
process.env.DATABASE_URL = `file:${path.replaceAll("\\", "/")}`;
process.env.SESSION_SECRET = "isolated-t35-db-contract-test-secret";
let db: PrismaClient;
let put: typeof import("../src/app/api/ops/biomni/config/route").PUT;
let auth: typeof import("../src/lib/auth");
let adminId: string;
let token: string;
let sequence = 0;
before(async () => {
  const raw = new DatabaseSync(path); raw.exec("PRAGMA user_version=0"); raw.close();
  execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "db", "push", "--skip-generate"], { env: process.env, stdio: "pipe" });
  ({ prisma: db } = await import("../src/lib/db"));
  ({ PUT: put } = await import("../src/app/api/ops/biomni/config/route"));
  auth = await import("../src/lib/auth");
});
beforeEach(async () => {
  await db.platformConfigChange.deleteMany(); await db.platformConfig.deleteMany();
  const admin = await db.adminUser.create({ data: { username: `t35-super-${++sequence}`, role: "super", passwordHash: auth.hashPassword("test-only") } });
  adminId = admin.id; token = await auth.createAdminSession(admin.id);
});
after(async () => { await db?.$disconnect(); rmSync(directory, { recursive: true, force: true }); });
const read = (version: number) => db.$transaction(tx => readRunAdmissionHistory(tx, version));
function publish(enabled: boolean, expectedVersion: number, extra: Record<string, unknown> = {}) {
  return put(new Request("http://localhost/api/ops/biomni/config", { method: "PUT", headers: { "content-type": "application/json", cookie: `${auth.OPS_COOKIE}=${token}` }, body: JSON.stringify({ ...RUN_ADMISSION_CONFIG, value: { enabled }, expectedVersion, requestId: `t35-request-${++sequence}`, reason: "isolated T35 configuration observation", ...extra }) }));
}
async function row(version: number, afterJson = '{"enabled":true}', extra: Record<string, string> = {}) {
  return db.platformConfigChange.create({ data: { ...RUN_ADMISSION_CONFIG, requestId: `t35-history-${++sequence}`, version, beforeJson: "null", afterJson, reason: "PRIVATE_REASON", adminUserId: "PRIVATE_ACTOR", ...extra } });
}

test("historical boolean and version remain distinct from subsequent current config", async () => {
  assert.equal((await publish(true, 0)).status, 201);
  const first = await read(1);
  assert.deepEqual(first, { status: "found", version: 1, enabled: true });
  assert.equal((await publish(false, 1)).status, 201);
  assert.deepEqual(await read(1), first);
  assert.deepEqual(await read(2), { status: "found", version: 2, enabled: false });
  assert.equal((await publish(true, 0)).status, 409);
  assert.equal(await db.platformConfigChange.count(), 2);
  // Restoring a value is an ordinary new publication, NOT a target-bound rollback.
  assert.equal((await publish(true, 2)).status, 201);
  assert.deepEqual(await read(3), { status: "found", version: 3, enabled: true });
  assert.deepEqual(await read(2), { status: "found", version: 2, enabled: false });
  assert.equal(await db.agentRun.count(), 0);
  assert.equal(await db.agentRunEvent.count(), 0);
});

test("revoked browser sessions cannot publish even an identical replay", async () => {
  const requestId = "t35-revoked-replay";
  assert.equal((await publish(true, 0, { requestId })).status, 201);
  await db.adminSession.updateMany({ where: { adminUserId: adminId }, data: { revokedAt: new Date() } });
  assert.equal((await publish(true, 0, { requestId })).status, 401);
  assert.equal((await publish(false, 1)).status, 401);
  assert.equal(await db.platformConfigChange.count(), 1);
});

test("demoted or disabled administrators cannot publish", async () => {
  await db.adminUser.update({ where: { id: adminId }, data: { role: "admin" } });
  assert.equal((await publish(true, 0)).status, 403);
  await db.adminUser.update({ where: { id: adminId }, data: { role: "super", active: false } });
  assert.equal((await publish(true, 0)).status, 401);
  assert.equal(await db.platformConfigChange.count(), 0);
});

test("history scopes namespace/key and suppresses actor, reason and raw JSON", async () => {
  await row(1);
  await row(1, '{"enabled":false}', { key: "other-policy" });
  await row(1, '{"enabled":false}', { namespace: "skills" });
  const result = await read(1);
  assert.deepEqual(result, { status: "found", version: 1, enabled: true });
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE|afterJson|requestId|admin/);
  assert.deepEqual(await read(2), { status: "unavailable", reason: "history_missing" });
});

test("duplicate or malformed history fails closed, including same-value duplicates", async () => {
  await row(1); await row(1);
  assert.deepEqual(await read(1), { status: "unavailable", reason: "history_ambiguous" });
  for (const [version, json] of [[2, "broken"], [3, '{"enabled":"true"}'], [4, '{"enabled":true,"secret":"PRIVATE"}']] as const) {
    await row(version, json);
    assert.deepEqual(await read(version), { status: "unavailable", reason: "history_invalid" });
  }
  await row(5, " ".repeat(16_000) + '{"enabled":true}');
  assert.deepEqual(await read(5), { status: "unavailable", reason: "history_invalid" });
  for (const version of [0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.deepEqual(await read(version), { status: "unavailable", reason: "invalid_version" });
  }
});

test("storage exceptions are redacted", async () => {
  const broken = { platformConfigChange: { findMany: async () => { throw new Error("PRIVATE_PATH"); } } } as unknown as Parameters<typeof readRunAdmissionHistory>[0];
  assert.deepEqual(await readRunAdmissionHistory(broken, 1), { status: "unavailable", reason: "history_storage_failure" });
});

test("unsupported operation metadata is refused instead of read as a rollback", async () => {
  const requestId = "t35-legacy-binding-gap";
  // The PUT accepts a closed field set. A caller that labels its write as a
  // rollback (and names a target version) is not reinterpreted: the write is
  // rejected before anything is stored, so a bogus rollback can never become a
  // publication with an unrelated reason attached.
  const refused = await publish(true, 0, { requestId, operationKind: "rollback", rollbackTargetVersion: 999, reason: "different requested rollback reason" });
  assert.equal(refused.status, 400);
  assert.deepEqual(await refused.json(), { error: "unsupported_operation" });
  assert.equal(await db.platformConfigChange.count(), 0);
  assert.equal(await db.platformConfig.count({ where: { namespace: RUN_ADMISSION_CONFIG.namespace, key: RUN_ADMISSION_CONFIG.key } }), 0);

  // The same publication without the operation metadata still works, and the
  // reason it stores is the reason the caller sent.
  assert.equal((await publish(true, 0, { requestId, reason: "original persisted publication reason" })).status, 201);
  const persisted = await db.platformConfigChange.findUniqueOrThrow({ where: { requestId } });
  assert.equal(await db.platformConfigChange.count(), 1);
  assert.equal(persisted.reason, "original persisted publication reason");
  // No rollback endpoint exists. Do not infer cross-route idempotency guarantees.
});
