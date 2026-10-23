import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { PrismaClient } from "@prisma/client";

const dbDirectory = mkdtempSync(join(tmpdir(), "biomni-admin-integrity-"));
const dbPath = join(dbDirectory, "integrity.db");
const dbUrl = `file:${dbPath.replaceAll("\\", "/")}`;
process.env.DATABASE_URL = dbUrl;
process.env.SESSION_SECRET = "isolated-test-secret-for-admin-integrity";

let appPrisma: typeof import("../src/lib/db").prisma;
let createAdminSession: typeof import("../src/lib/auth").createAdminSession;
let createUserSession: typeof import("../src/lib/auth").createUserSession;
let hashPassword: typeof import("../src/lib/auth").hashPassword;
let OPS_COOKIE: typeof import("../src/lib/auth").OPS_COOKIE;
let SESSION_COOKIE: typeof import("../src/lib/auth").SESSION_COOKIE;
let getConsole: typeof import("../src/app/api/ops/biomni/console/route").GET;
const clients: PrismaClient[] = [];

before(async () => {
  const sqlite = await import("node:sqlite");
  const rawDb = new sqlite.DatabaseSync(dbPath);
  rawDb.exec("PRAGMA user_version=0");
  rawDb.close();
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "pipe",
  });
  ({ prisma: appPrisma } = await import("../src/lib/db"));
  ({ createAdminSession, createUserSession, hashPassword, OPS_COOKIE, SESSION_COOKIE } = await import("../src/lib/auth"));
  ({ GET: getConsole } = await import("../src/app/api/ops/biomni/console/route"));
});

after(async () => {
  await Promise.all(clients.map((client) => client.$disconnect()));
  await appPrisma?.$disconnect().catch(() => undefined);
  const fs = await import("node:fs/promises");
  await fs.rm(dbDirectory, { recursive: true, force: true });
});

async function setup() {
  const db = new PrismaClient();
  clients.push(db);
  const suffix = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const superAdmin = await db.adminUser.create({ data: { username: `integrity-super-${suffix}`, passwordHash: hashPassword("test-only"), role: "super" } });
  const ordinaryAdmin = await db.adminUser.create({ data: { username: `integrity-admin-${suffix}`, passwordHash: hashPassword("test-only"), role: "admin" } });
  const user = await db.user.create({
    data: {
      id: `integrity-user-${suffix}`, nickname: "Integrity User", orgName: "Integrity Org",
      department: "PRIVATE_DEPARTMENT_MARKER", phone: `139${String(Date.now()).slice(-8)}`,
      passwordHash: "PRIVATE_PASSWORD_HASH_MARKER", wallet: { create: { availableFen: 1234, frozenFen: 0 } },
    },
  });
  const superToken = await createAdminSession(superAdmin.id);
  const adminToken = await createAdminSession(ordinaryAdmin.id);
  const userToken = await createUserSession(user.id);
  return { db, suffix, superAdmin, superToken, adminToken, userToken, user };
}

function request(url: string, token?: string, cookieName = OPS_COOKIE) {
  const headers = new Headers();
  if (token) headers.set("cookie", `${cookieName}=${encodeURIComponent(token)}`);
  return new Request(`http://localhost${url}`, { headers });
}

const SECTIONS = [
  "dashboard", "dashboard/legacy", "insights", "llm-metrics", "query-analytics", "tool-calls", "compactions", "queue", "reports",
  "users", "invitations", "enterprise-orgs", "organization-plans", "shared-drives", "skills", "capabilities", "changelogs", "notifications",
  "apps", "integrations", "credits", "coupons", "billing-usage", "prompt-debug", "model-routing", "evaluations", "enterprise-signal", "bms-signal",
];

describe("BioAgent admin data integrity", () => {
  it("rejects malformed pagination at the route boundary", async () => {
    const { db, superToken } = await setup();
    const malformed = ["take=-1", "skip=-2", "take=0", "skip=-0", "take=101", "take=9999999999", "skip=100001", "skip=abc", "take=1.5", "days=0", "days=32"];
    for (const query of malformed) {
      const res = await getConsole(request(`/api/ops/biomni/console?section=users&${query}`, superToken));
      assert.equal(res.status, 400, `expected 400 for ${query}`);
      const body = await res.json();
      assert.deepEqual(body, { error: "invalid_console_paging" });
    }
    // A valid bounded request still succeeds after the rejects.
    assert.equal((await getConsole(request("/api/ops/biomni/console?section=users&take=1&skip=0&days=7", superToken))).status, 200);
    await db.$disconnect();
  });

  it("requires platform super-admin and rejects downgraded roles on the next request", async () => {
    const { db, superAdmin, superToken, adminToken, userToken } = await setup();
    assert.equal((await getConsole(request("/api/ops/biomni/console?section=users"))).status, 401);
    assert.equal((await getConsole(request("/api/ops/biomni/console?section=users", userToken, SESSION_COOKIE))).status, 403);
    assert.equal((await getConsole(request("/api/ops/biomni/console?section=users", adminToken))).status, 403);
    // Role revocation takes effect on the next request, not only on a new session.
    await db.adminUser.update({ where: { id: superAdmin.id }, data: { role: "admin" } });
    assert.equal((await getConsole(request("/api/ops/biomni/console?section=users", superToken))).status, 403);
    await db.$disconnect();
  });

  it("projects only whitelisted metadata columns and never leaks sensitive payloads", async () => {
    const { db, suffix, superToken, user } = await setup();
    const project = await db.project.create({ data: { userId: user.id, name: `integrity-project-${suffix}` } });
    const job = await db.job.create({ data: { userId: user.id, projectId: project.id, pipelineId: `integrity-pipeline-${suffix}`, status: "queued", cpus: 1, memMb: 512, timeSec: 60, workerLeaseToken: "PRIVATE_LEASE_MARKER", logTail: "PRIVATE_LOG_MARKER" } });
    const org = await db.organization.create({ data: { name: `Integrity Org ${suffix}`, slug: `integrity-${suffix}`, ownerUserId: user.id } });
    await db.organizationEntitlement.create({ data: { organizationId: org.id, dailyLimitFen: null, maxConcurrent: 2, maxCpuCores: 8, maxMemoryMb: 32768, timezone: "Asia/Shanghai" } });
    await db.walletLedger.create({ data: { userId: user.id, kind: "integrity-credit", amountFen: 500, availableAfterFen: 1234, frozenAfterFen: 0, note: "PRIVATE_LEDGER_NOTE_MARKER" } });
    await db.taskBill.create({ data: { userId: user.id, jobId: job.id, estimateFen: 500, frozenFen: 500, actualFen: 500, status: "settled" } });
    await db.agentToolInvocation.create({ data: { runId: `private-run-${suffix}`, callId: "call-1", toolName: `integrity.${suffix}`, status: "completed", argsDigest: "digest", resultJson: "PRIVATE_TOOL_RESULT_MARKER" } });
    await db.agentArtifact.create({ data: { runId: `run-${suffix}`, ownerUserId: user.id, projectId: project.id, name: "PRIVATE_REPORT_NAME", uri: "private://artifact/path", mediaType: "application/pdf", sizeBytes: 500n, sha256: "a".repeat(64), metadataJson: "PRIVATE_ARTIFACT_METADATA" } });
    await db.platformConfigChange.create({ data: { namespace: "flags", key: `private-key-${suffix}`, version: 1, beforeJson: "{}", afterJson: JSON.stringify({ apiKey: "PRIVATE_CONFIG_MARKER" }), adminUserId: "admin-test", reason: "private reason", requestId: `private-request-${suffix}` } });

    // Every row must expose only keys declared by its section columns.
    for (const section of SECTIONS) {
      const res = await getConsole(request(`/api/ops/biomni/console?section=${encodeURIComponent(section)}&take=10&skip=0&days=7`, superToken));
      assert.equal(res.status, 200, section);
      const body = await res.json();
      if (body.availability === "unavailable") continue;
      const keys = new Set(body.columns.map((column: { key: string }) => column.key));
      for (const row of body.rows) {
        for (const key of Object.keys(row)) {
          assert.ok(keys.has(key), `${section} leaked non-whitelisted key: ${key}`);
        }
      }
    }

    // Targeted checks: sensitive bodies, tokens, URIs, and cross-tenant identifiers stay out.
    const users = await (await getConsole(request(`/api/ops/biomni/console?section=users&q=${user.id}`, superToken))).json();
    assert.equal(JSON.stringify(users).includes("PRIVATE_DEPARTMENT_MARKER"), false);
    assert.equal(JSON.stringify(users).includes("PRIVATE_PASSWORD_HASH_MARKER"), false);

    const queue = await (await getConsole(request(`/api/ops/biomni/console?section=queue&q=${job.id}`, superToken))).json();
    assert.equal(JSON.stringify(queue).includes("PRIVATE_LEASE_MARKER"), false);
    assert.equal(JSON.stringify(queue).includes("PRIVATE_LOG_MARKER"), false);

    const calls = await (await getConsole(request(`/api/ops/biomni/console?section=tool-calls&q=${encodeURIComponent(`integrity.${suffix}`)}`, superToken))).json();
    assert.equal(JSON.stringify(calls).includes("PRIVATE_TOOL_RESULT_MARKER"), false);

    const reports = await (await getConsole(request(`/api/ops/biomni/console?section=reports&q=${encodeURIComponent(`run-${suffix}`)}`, superToken))).json();
    assert.equal(JSON.stringify(reports).includes("PRIVATE_REPORT_NAME"), false);
    assert.equal(JSON.stringify(reports).includes("private://artifact/path"), false);
    assert.equal(JSON.stringify(reports).includes("PRIVATE_ARTIFACT_METADATA"), false);

    const changes = await (await getConsole(request(`/api/ops/biomni/console?section=changelogs&q=${encodeURIComponent(suffix)}`, superToken))).json();
    assert.equal(JSON.stringify(changes).includes("PRIVATE_CONFIG_MARKER"), false);
    assert.equal(JSON.stringify(changes).includes(`private-key-${suffix}`), false);
    assert.equal(JSON.stringify(changes).includes(`private-request-${suffix}`), false);

    const credits = await (await getConsole(request(`/api/ops/biomni/console?section=credits&q=${encodeURIComponent(user.id)}`, superToken))).json();
    assert.equal(JSON.stringify(credits).includes("PRIVATE_LEDGER_NOTE_MARKER"), false);

    const plans = await (await getConsole(request(`/api/ops/biomni/console?section=organization-plans&q=${encodeURIComponent(`Integrity Org ${suffix}`)}`, superToken))).json();
    assert.equal(plans.total, 1);
    assert.equal(plans.rows[0].dailyLimitFen, null);
    assert.equal(Object.keys(plans.rows[0]).sort().join(","), ["organization", "dailyLimitFen", "maxConcurrent", "maxCpuCores", "maxMemoryMb", "timezone"].sort().join(","));
    await db.$disconnect();
  });
});
