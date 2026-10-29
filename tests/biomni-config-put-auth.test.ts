import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import type { PrismaClient } from "@prisma/client";

const directory = mkdtempSync(join(tmpdir(), "t35-route-auth-"));
const databasePath = join(directory, "route-auth.db");
process.env.DATABASE_URL = `file:${databasePath.replaceAll("\\", "/")}`;
process.env.SESSION_SECRET = "isolated-t35-route-auth-test-secret";
process.env.NODE_ENV = "test";
process.env.BIOGENIUS_TEST_MODE = "1";

let db: PrismaClient;
let put: typeof import("../src/app/api/ops/biomni/config/route").PUT;
let auth: typeof import("../src/lib/auth");
let adminId = "";
let token = "";
let sequence = 0;

before(async () => {
  const raw = new DatabaseSync(databasePath);
  raw.exec("PRAGMA user_version=0");
  raw.close();
  execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "db", "push", "--skip-generate"], {
    env: process.env,
    stdio: "pipe",
  });
  ({ prisma: db } = await import("../src/lib/db"));
  ({ PUT: put } = await import("../src/app/api/ops/biomni/config/route"));
  auth = await import("../src/lib/auth");
});

beforeEach(async () => {
  await db.opsAudit.deleteMany();
  await db.platformConfigChange.deleteMany();
  await db.platformConfig.deleteMany();
  await db.adminSession.deleteMany();
  await db.opsSession.deleteMany();
  await db.adminUser.deleteMany();
  const admin = await db.adminUser.create({
    data: { username: `route-auth-${++sequence}`, role: "super", passwordHash: auth.hashPassword("test-only") },
  });
  adminId = admin.id;
  token = await auth.createAdminSession(admin.id);
});

after(async () => {
  await db?.$disconnect();
  rmSync(directory, { recursive: true, force: true });
});

type Payload = {
  namespace: string;
  key: string;
  value: { enabled: boolean };
  reason: string;
  requestId: string;
  expectedVersion: number;
};

function payload(overrides: Record<string, unknown> = {}): Payload {
  return {
    namespace: "flags",
    key: `route.auth.${++sequence}`,
    value: { enabled: true },
    reason: "isolated route authorization test",
    requestId: `route-auth-request-${++sequence}`,
    expectedVersion: 0,
    ...overrides,
  } as Payload;
}

function send(body: Record<string, unknown>, cookie = token) {
  const headers = new Headers({ "content-type": "application/json" });
  if (cookie) headers.set("cookie", `${auth.OPS_COOKIE}=${cookie}`);
  return put(new Request("http://localhost/api/ops/biomni/config", {
    method: "PUT",
    headers,
    body: JSON.stringify(body),
  }));
}

test("revocation after the gate is rejected inside the transaction", async () => {
  const body = payload();
  const headers = new Headers({ "content-type": "application/json" });
  headers.set("cookie", `${auth.OPS_COOKIE}=${token}`);
  class RevokeAfterGate extends Request {
    async json() {
      await db.adminSession.updateMany({ where: { adminUserId: adminId }, data: { revokedAt: new Date() } });
      return body;
    }
  }
  const response = await put(new RevokeAfterGate("http://localhost/api/ops/biomni/config", {
    method: "PUT",
    headers,
    body: JSON.stringify(body),
  }));
  assert.ok([401, 403].includes(response.status), `unexpected status ${response.status}`);
  assert.equal(await db.platformConfig.count(), 0);
  assert.equal(await db.platformConfigChange.count(), 0);
  assert.equal(await db.opsAudit.count(), 0);
});

test("identical replay succeeds but a changed reason conflicts", async () => {
  const body = payload();
  assert.equal((await send(body)).status, 201);
  assert.equal((await send(body)).status, 200);
  const changedReason = { ...body, reason: "a different reason for the same request id" };
  assert.equal((await send(changedReason)).status, 409);
  const rows = await db.platformConfigChange.findMany({ where: { requestId: body.requestId } });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].reason, body.reason);
  assert.equal(await db.opsAudit.count({ where: { action: "biomni.config.publish" } }), 1);
  assert.equal(await db.opsAudit.count({ where: { action: "biomni.config.replay" } }), 1);
});

test("operation and rollback target fields are rejected even on an existing replay", async () => {
  const body = payload({ requestId: "route-auth-unknown-fields" });
  assert.equal((await send(body)).status, 201);
  for (const extra of [
    { operationKind: "rollback" },
    { rollbackTargetVersion: 999 },
    { rollbackTargetChangeId: "missing-target" },
    { targetId: "missing-target" },
  ]) {
    const response = await send({ ...body, ...extra });
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error, "unsupported_operation");
  }
  assert.equal(await db.platformConfig.count(), 1);
  assert.equal(await db.platformConfigChange.count(), 1);
  assert.equal(await db.opsAudit.count(), 1);
});

test("catch-path winner cannot return 200 after revocation", async () => {
  const body = payload({ requestId: "route-auth-catch-winner" });
  await db.platformConfig.create({
    data: {
      namespace: body.namespace,
      key: body.key,
      valueJson: JSON.stringify(body.value),
      version: 1,
      updatedByAdminId: adminId,
    },
  });
  await db.platformConfigChange.create({
    data: {
      namespace: body.namespace,
      key: body.key,
      requestId: body.requestId,
      version: 1,
      beforeJson: "null",
      afterJson: JSON.stringify(body.value),
      reason: body.reason,
      adminUserId: adminId,
    },
  });

  const original = db.$transaction.bind(db);
  let first = true;
  (db as any).$transaction = async (...args: unknown[]) => {
    if (first) {
      first = false;
      await db.adminSession.updateMany({ where: { adminUserId: adminId }, data: { revokedAt: new Date() } });
      throw Object.assign(new Error("synthetic unique race"), { code: "P2002" });
    }
    return (original as any)(...args);
  };
  try {
    const response = await send(body);
    assert.ok([401, 403].includes(response.status), `unexpected status ${response.status}`);
    assert.notEqual(response.status, 200);
  } finally {
    (db as any).$transaction = original;
  }
  assert.equal(await db.platformConfig.count(), 1);
  assert.equal(await db.platformConfigChange.count(), 1);
  assert.equal(await db.opsAudit.count(), 0);
});

test("selected CLI revocation cannot fall back to a valid browser cookie", async () => {
  const cli = await auth.createOpsCliSession(adminId);
  const body = payload();
  const headers = new Headers({ "content-type": "application/json", "x-ops-cli-token": cli.token });
  headers.set("cookie", `${auth.OPS_COOKIE}=${token}`);
  class RevokeCliAfterGate extends Request {
    async json() {
      await db.opsSession.updateMany({ where: { adminUserId: adminId }, data: { revokedAt: new Date() } });
      return body;
    }
  }
  const response = await put(new RevokeCliAfterGate("http://localhost/api/ops/biomni/config", {
    method: "PUT",
    headers,
    body: JSON.stringify(body),
  }));
  assert.ok([401, 403].includes(response.status), `unexpected status ${response.status}`);
  assert.equal(await db.platformConfig.count(), 0);
  assert.equal(await db.platformConfigChange.count(), 0);
  assert.equal(await db.opsAudit.count(), 0);
});

test("audit insert failure rolls back configuration and history", async () => {
  await db.$executeRawUnsafe("DROP TRIGGER IF EXISTS route_auth_audit_fail");
  await db.$executeRawUnsafe(
    "CREATE TRIGGER route_auth_audit_fail BEFORE INSERT ON OpsAudit BEGIN SELECT RAISE(ABORT, 'synthetic_audit_failure'); END",
  );
  try {
    const response = await send(payload());
    assert.equal(response.status, 409);
  } finally {
    await db.$executeRawUnsafe("DROP TRIGGER IF EXISTS route_auth_audit_fail");
  }
  assert.equal(await db.platformConfig.count(), 0);
  assert.equal(await db.platformConfigChange.count(), 0);
  assert.equal(await db.opsAudit.count(), 0);
});
