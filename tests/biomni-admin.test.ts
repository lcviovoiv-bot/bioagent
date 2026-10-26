import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "child_process";
import { resolve, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { PrismaClient } from "@prisma/client";

const dbDir = mkdtempSync(join(tmpdir(), "biomni-admin-"));
const dbPath = join(dbDir, "admin.db");
const dbUrl = `file:${dbPath.replace(/\\/g, "/")}`;
process.env.DATABASE_URL = dbUrl;
let appPrisma: typeof import("../src/lib/db").prisma;
let createAdminSession: typeof import("../src/lib/auth").createAdminSession;
let createUserSession: typeof import("../src/lib/auth").createUserSession;
let hashPassword: typeof import("../src/lib/auth").hashPassword;
let OPS_COOKIE: typeof import("../src/lib/auth").OPS_COOKIE;
let SESSION_COOKIE: typeof import("../src/lib/auth").SESSION_COOKIE;
let getOverview: typeof import("../src/app/api/ops/biomni/overview/route").GET;
let getCatalog: typeof import("../src/app/api/ops/biomni/catalog/route").GET;
let getConfig: typeof import("../src/app/api/ops/biomni/config/route").GET;
let publishConfig: typeof import("../src/app/api/ops/biomni/config/route").PUT;

before(async () => {
  const sqlite = new DatabaseSync(dbPath);
  sqlite.exec("PRAGMA user_version=0");
  sqlite.close();
  execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "db", "push", "--skip-generate"], {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "inherit",
  });
  ({ prisma: appPrisma } = await import("../src/lib/db"));
  ({ createAdminSession, createUserSession, hashPassword, OPS_COOKIE, SESSION_COOKIE } = await import("../src/lib/auth"));
  ({ GET: getOverview } = await import("../src/app/api/ops/biomni/overview/route"));
  ({ GET: getCatalog } = await import("../src/app/api/ops/biomni/catalog/route"));
  ({ GET: getConfig, PUT: publishConfig } = await import("../src/app/api/ops/biomni/config/route"));
});

after(async () => {
  await appPrisma?.$disconnect().catch(() => undefined);
  const { rm } = await import("node:fs/promises");
  await rm(dbDir, { recursive: true, force: true });
});

async function setup() {
  const prisma = new PrismaClient();
  const suffix = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const superAdmin = await prisma.adminUser.create({ data: { username: `biomni-super-${suffix}`, passwordHash: hashPassword("test-only"), role: "super" } });
  const staff = await prisma.adminUser.create({ data: { username: `biomni-admin-${suffix}`, passwordHash: hashPassword("test-only"), role: "admin" } });
  const user = await prisma.user.create({ data: { id: `biomni-user-${suffix}`, nickname: "test", orgName: "test-org", phone: `139${String(Date.now()).slice(-8)}`, wallet: { create: { availableFen: 1234, frozenFen: 0 } } } });
  const superToken = await createAdminSession(superAdmin.id);
  const staffToken = await createAdminSession(staff.id);
  const userToken = await createUserSession(user.id);
  return { prisma, superAdmin, superToken, staffToken, userToken, suffix };
}

function request(url: string, token?: string, init: RequestInit = {}, cookieName = OPS_COOKIE) {
  const headers = new Headers(init.headers);
  if (token) headers.set("cookie", `${cookieName}=${token}`);
  return new Request(`http://localhost${url}`, { ...init, headers });
}

describe("Biomni platform administration", () => {
  it("requires platform super-admin on global overview/catalog/config endpoints", async () => {
    const { prisma, superToken, staffToken, userToken } = await setup();
    for (const handler of [getOverview, getCatalog, getConfig]) {
      assert.equal((await handler(request("/api/ops/biomni"))).status, 401);
      assert.equal((await handler(request("/api/ops/biomni", userToken, {}, SESSION_COOKIE))).status, 403);
      assert.equal((await handler(request("/api/ops/biomni", staffToken))).status, 403);
      assert.equal((await handler(request("/api/ops/biomni", superToken))).status, 200);
    }
    await prisma.$disconnect();
  });

  it("serves real database metrics and explicitly marks unavailable LLM metrics", async () => {
    const { prisma, superToken, suffix } = await setup();
    const user = await prisma.user.findFirstOrThrow({ where: { id: { startsWith: "biomni-user-" } }, orderBy: { createdAt: "desc" } });
    const project = await prisma.project.create({ data: { userId: user.id, name: `metric-${suffix}` } });
    await prisma.job.create({ data: { userId: user.id, projectId: project.id, pipelineId: "test-pipeline", status: "queued", cpus: 1, memMb: 512, timeSec: 30 } });
    const response = await getOverview(request("/api/ops/biomni/overview", superToken));
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.ok(body.metrics.users.value >= 1);
    assert.ok(body.metrics.jobs.value >= 1);
    assert.equal(body.metrics.llmCalls.value, null);
    assert.equal(body.metrics.llmCalls.status, "unavailable");
    assert.equal(body.metrics.settledCostFen.value, null);
    await prisma.$disconnect();
  });

  it("keeps exactly 28 route entries and distinguishes incomplete areas", async () => {
    const { prisma, superToken } = await setup();
    const response = await getCatalog(request("/api/ops/biomni/catalog", superToken));
    const body = await response.json();
    assert.equal(body.modules.length, 28);
    assert.equal(new Set(body.modules.map((entry: { id: string }) => entry.id)).size, 28);
    assert.equal(body.modules.find((entry: { id: string }) => entry.id === "model-routing").status, "partial");
    assert.equal(body.modules.find((entry: { id: string }) => entry.id === "users").status, "implemented");
    await prisma.$disconnect();
  });

  it("publishes versioned config atomically and handles identical retries idempotently", async () => {
    const { prisma, superToken, superAdmin, suffix } = await setup();
    const body = { namespace: "flags", key: `biomni.test.${suffix}`, value: { enabled: true }, reason: "test controlled feature toggle", requestId: `req-${suffix}`, expectedVersion: 0 };
    const publish = () => publishConfig(request("/api/ops/biomni/config", superToken, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
    const first = await publish();
    assert.equal(first.status, 201);
    assert.equal((await first.json()).version, 1);
    const retry = await publish();
    assert.equal(retry.status, 200);
    assert.equal((await retry.json()).replayed, true);
    const changes = await prisma.platformConfigChange.findMany({ where: { requestId: body.requestId } });
    assert.equal(changes.length, 1);
    assert.equal(changes[0].adminUserId, superAdmin.id);
    const beforeReadAudits = await prisma.opsAudit.count({ where: { adminUserId: superAdmin.id, action: "biomni.config.read" } });
    const readResponse = await getConfig(request("/api/ops/biomni/config?namespace=flags", superToken));
    assert.equal(readResponse.status, 200);
    const readBody = await readResponse.json();
    assert.ok(readBody.configs.some((row: { key: string }) => row.key === body.key));
    assert.equal(await prisma.opsAudit.count({ where: { adminUserId: superAdmin.id, action: "biomni.config.read" } }), beforeReadAudits + 1);

    const changedRequest = { ...body, value: { enabled: false } };
    const conflict = await publishConfig(request("/api/ops/biomni/config", superToken, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(changedRequest) }));
    assert.equal(conflict.status, 409);
    const next = await publishConfig(request("/api/ops/biomni/config", superToken, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...body, value: { enabled: false }, requestId: `req-next-${suffix}`, expectedVersion: 1 }) }));
    assert.equal((await next.json()).version, 2);
    const current = await prisma.platformConfig.findUniqueOrThrow({ where: { namespace_key: { namespace: "flags", key: body.key } } });
    assert.equal(current.version, 2);
    const stale = await publishConfig(request("/api/ops/biomni/config", superToken, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...body, value: { enabled: true }, requestId: `req-stale-${suffix}`, expectedVersion: 0 }) }));
    assert.equal(stale.status, 409);
    await prisma.$disconnect();
  });

  it("rejects unsupported namespaces, missing reasons and secret material", async () => {
    const { prisma, superToken, suffix } = await setup();
    const send = (body: unknown) => publishConfig(request("/api/ops/biomni/config", superToken, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
    assert.equal((await send({ namespace: "global", key: "x", value: true, reason: "reason long enough", requestId: `request-${suffix}`, expectedVersion: 0 })).status, 400);
    assert.equal((await send({ namespace: "flags", key: "x", value: true, reason: "short", requestId: `request-${suffix}`, expectedVersion: 0 })).status, 400);
    assert.equal((await send({ namespace: "flags", key: "x", value: { apiKey: "do-not-store" }, reason: "reason long enough", requestId: `request-${suffix}`, expectedVersion: 0 })).status, 400);
    assert.equal((await send({ namespace: "flags", key: "x", value: "sk-123456789012345678901234567890", reason: "reason long enough", requestId: `request-${suffix}`, expectedVersion: 0 })).status, 400);
    await prisma.$disconnect();
  });
});
