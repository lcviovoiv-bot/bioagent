import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { PrismaClient } from "@prisma/client";
import { isRunAdmissionValue, readRunAdmissionPolicy, RUN_ADMISSION_CONFIG } from "../src/lib/ops/biomni/run-admission-policy";

const directory = mkdtempSync(join(tmpdir(), "admission-policy-"));
const path = join(directory, "policy.db");
process.env.DATABASE_URL = `file:${path.replaceAll("\\", "/")}`;
process.env.SESSION_SECRET = "isolated-admission-policy-test-secret";
let db: PrismaClient;
let put: typeof import("../src/app/api/ops/biomni/config/route").PUT;
let superToken: string;
let staffToken: string;
let cookieName: string;
let sequence = 0;

before(async () => {
  const raw = new DatabaseSync(path); raw.exec("PRAGMA user_version=0"); raw.close();
  execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "db", "push", "--skip-generate"], { env: process.env, stdio: "pipe" });
  ({ prisma: db } = await import("../src/lib/db"));
  ({ PUT: put } = await import("../src/app/api/ops/biomni/config/route"));
  const auth = await import("../src/lib/auth");
  cookieName = auth.OPS_COOKIE;
  const admin = await db.adminUser.create({ data: { username: "policy-super", role: "super", passwordHash: auth.hashPassword("test-only") } });
  const staff = await db.adminUser.create({ data: { username: "policy-staff", role: "admin", passwordHash: auth.hashPassword("test-only") } });
  superToken = await auth.createAdminSession(admin.id);
  staffToken = await auth.createAdminSession(staff.id);
});
after(async () => { await db?.$disconnect(); rmSync(directory, { recursive: true, force: true }); });
function publish(value: unknown, expectedVersion: number, token = superToken, extra: Record<string, unknown> = {}) {
  const headers = new Headers({ "content-type": "application/json" });
  if (token) headers.set("cookie", `${cookieName}=${token}`);
  return put(new Request("http://localhost/api/ops/biomni/config", { method: "PUT", headers, body: JSON.stringify({ ...RUN_ADMISSION_CONFIG, value, expectedVersion, requestId: `policy-request-${++sequence}`, reason: "Isolated policy contract verification", ...extra }) }));
}
const read = () => db.$transaction(tx => readRunAdmissionPolicy(tx));

test("strict contract accepts only one boolean enabled property", () => {
  for (const value of [null, true, false, [], {}, { enabled: "false" }, { enabled: 1 }, { enabled: false, scope: "user" }, { enabled: true, version: 3 }]) assert.equal(isRunAdmissionValue(value), false);
  assert.equal(isRunAdmissionValue({ enabled: false }), true);
  assert.equal(isRunAdmissionValue({ enabled: true }), true);
});

test("default policy is explicit, errors are fail closed, and API remains super-only", async () => {
  assert.deepEqual(await read(), { ...RUN_ADMISSION_CONFIG, status: "allowed", enabled: true, source: "default", version: 0 });
  assert.equal((await publish({ enabled: false }, 0, "")).status, 401);
  assert.equal((await publish({ enabled: false }, 0, staffToken)).status, 403);
  assert.equal(await db.platformConfig.count(), 0);
  const failing = { platformConfig: { findUnique: async () => { throw new Error("PRIVATE_DATABASE_DETAILS"); } } } as unknown as Parameters<typeof readRunAdmissionPolicy>[0];
  assert.deepEqual(await readRunAdmissionPolicy(failing), { status: "unavailable", enabled: false, error: "admission_policy_unavailable" });
});

test("designated key rejects malformed values without creating config or change history", async () => {
  for (const value of [null, false, {}, { enabled: "true" }, { enabled: true, organizationId: "spoof" }]) {
    const response = await publish(value, 0);
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error, "invalid_admission_policy");
  }
  assert.equal(await db.platformConfig.count(), 0);
  assert.equal(await db.platformConfigChange.count(), 0);
});

test("stored policy versions, idempotency and restoring prior value preserve history", async () => {
  const replay = { requestId: "policy-identical-request" };
  assert.equal((await publish({ enabled: false }, 0, superToken, replay)).status, 201);
  assert.deepEqual(await read(), { ...RUN_ADMISSION_CONFIG, status: "disabled", enabled: false, source: "stored", version: 1 });
  assert.equal((await publish({ enabled: false }, 0, superToken, replay)).status, 200);
  assert.equal((await publish({ enabled: true }, 0, superToken, replay)).status, 409);
  assert.equal((await publish({ enabled: true }, 0)).status, 409);
  assert.equal((await publish({ enabled: true }, 1)).status, 201);
  assert.deepEqual(await read(), { ...RUN_ADMISSION_CONFIG, status: "allowed", enabled: true, source: "stored", version: 2 });
  const changes = await db.platformConfigChange.findMany({ where: RUN_ADMISSION_CONFIG, orderBy: { version: "asc" } });
  assert.equal(changes.length, 2);
  assert.equal(changes[1].beforeJson, changes[0].afterJson);
  assert.equal(changes[1].afterJson, '{"enabled":true}');
  // No run integration exists in this package; the helper performs reads only.
  assert.equal(await db.agentRun.count(), 0);
  assert.equal(await db.agentRunEvent.count(), 0);
});

test("corrupt persisted JSON, shapes and versions never silently enable admission", async () => {
  for (const [valueJson, version] of [["broken", 3], ['{"enabled":"false"}', 3], ['{"enabled":true,"extra":1}', 3], ['{"enabled":true}', 0]] as const) {
    await db.platformConfig.update({ where: { namespace_key: RUN_ADMISSION_CONFIG }, data: { valueJson, version } });
    assert.deepEqual(await read(), { status: "unavailable", enabled: false, error: "invalid_admission_policy" });
  }
});

test("unrelated config keys retain their existing generic value contract", async () => {
  assert.equal((await publish({ custom: "value" }, 0, superToken, { key: "unrelated-policy-key" })).status, 201);
});
