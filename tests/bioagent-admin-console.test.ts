import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { PrismaClient } from "@prisma/client";

const dbDirectory = mkdtempSync(join(tmpdir(), "bioagent-admin-console-"));
const dbPath = join(dbDirectory, "console.db");
const dbUrl = `file:${dbPath.replaceAll("\\", "/")}`;
process.env.DATABASE_URL = dbUrl;
process.env.SESSION_SECRET = "isolated-test-secret-for-admin-console";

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
  const superAdmin = await db.adminUser.create({ data: { username: `console-super-${suffix}`, passwordHash: hashPassword("test-only"), role: "super" } });
  const ordinaryAdmin = await db.adminUser.create({ data: { username: `console-admin-${suffix}`, passwordHash: hashPassword("test-only"), role: "admin" } });
  const user = await db.user.create({
    data: {
      id: `console-user-${suffix}`, nickname: "Research User", orgName: "Testing Org",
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

describe("BioAgent admin console read API", () => {
  it("rechecks platform role and fails closed when read auditing is unavailable", async () => {
    const { db, superAdmin, superToken } = await setup();
    const res = await getConsole(request("/api/ops/biomni/console?section=users", superToken));
    assert.equal(res.headers.get("cache-control"), "private, no-store");
    await db.adminUser.update({ where: { id: superAdmin.id }, data: { role: "admin" } });
    assert.equal((await getConsole(request("/api/ops/biomni/console?section=users", superToken))).status, 403);
    await db.adminUser.update({ where: { id: superAdmin.id }, data: { role: "super" } });
    const original = appPrisma.opsAudit.create;
    try {
      appPrisma.opsAudit.create = async () => { throw new Error("synthetic audit outage"); };
      const unavailable = await getConsole(request("/api/ops/biomni/console?section=users", superToken));
      assert.equal(unavailable.status, 503);
      assert.deepEqual(await unavailable.json(), { error: "admin_console_unavailable" });
    } finally { appPrisma.opsAudit.create = original; }
    await db.$disconnect();
  });
  it("requires platform super-admin and validates bounded section and pagination", async () => {
    const { db, superAdmin, superToken, adminToken, userToken } = await setup();
    assert.equal((await getConsole(request("/api/ops/biomni/console?section=users"))).status, 401);
    assert.equal((await getConsole(request("/api/ops/biomni/console?section=users", userToken, SESSION_COOKIE))).status, 403);
    assert.equal((await getConsole(request("/api/ops/biomni/console?section=users", adminToken))).status, 403);
    assert.equal((await getConsole(request("/api/ops/biomni/console?section=not-a-section", superToken))).status, 400);
    assert.equal((await getConsole(request("/api/ops/biomni/console?section=users&take=0", superToken))).status, 400);
    assert.equal((await getConsole(request("/api/ops/biomni/console?section=users&skip=100001", superToken))).status, 400);
    const ok = await getConsole(request("/api/ops/biomni/console?section=users", superToken));
    assert.equal(ok.status, 200);
    assert.equal(await db.opsAudit.count({ where: { action: "bioagent.admin.read", adminUserId: superAdmin.id } }), 1);
    await db.$disconnect();
  });

  it("serves real, paginated records while omitting sensitive fields", async () => {
    const { db, suffix, superToken, user } = await setup();
    const project = await db.project.create({ data: { userId: user.id, name: `console-project-${suffix}` } });
    const job = await db.job.create({ data: { userId: user.id, projectId: project.id, pipelineId: `console-pipeline-${suffix}`, status: "queued", cpus: 1, memMb: 512, timeSec: 60, workerLeaseToken: "PRIVATE_LEASE_MARKER", logTail: "PRIVATE_LOG_MARKER" } });
    await db.walletLedger.create({ data: { userId: user.id, kind: "test-credit", amountFen: 500, availableAfterFen: 1234, frozenAfterFen: 0, note: "PRIVATE_LEDGER_NOTE_MARKER" } });
    await db.taskBill.create({ data: { userId: user.id, jobId: job.id, estimateFen: 500, frozenFen: 500, actualFen: 500, status: "settled" } });
    await db.agentToolInvocation.create({ data: { runId: `private-run-${suffix}`, callId: "call-1", toolName: `test.${suffix}`, status: "completed", argsDigest: "digest", resultJson: "PRIVATE_TOOL_RESULT_MARKER" } });
    await db.agentToolInvocation.create({ data: { runId: `private-run-${suffix}`, callId: "call-2", toolName: `test.${suffix}`, status: "completed", argsDigest: "digest", resultJson: "PRIVATE_TOOL_RESULT_MARKER_2" } });
    await db.platformConfigChange.create({ data: { namespace: "flags", key: `private-key-${suffix}`, version: 1, beforeJson: "{}", afterJson: JSON.stringify({ apiKey: "PRIVATE_CONFIG_MARKER" }), adminUserId: "admin-test", reason: "private reason", requestId: `private-request-${suffix}` } });
    await db.agentArtifact.create({ data: { runId: `run-${suffix}`, ownerUserId: user.id, projectId: project.id, name: "PRIVATE_REPORT_NAME", uri: "private://artifact/path", mediaType: "application/pdf", sizeBytes: 500n, sha256: "a".repeat(64), metadataJson: "PRIVATE_ARTIFACT_METADATA" } });

    const users = await getConsole(request(`/api/ops/biomni/console?section=users&q=${encodeURIComponent(user.id)}&take=1&skip=0`, superToken));
    assert.equal(users.status, 200);
    const userBody = await users.json();
    assert.equal(userBody.total, 1);
    assert.deepEqual(Object.keys(userBody.rows[0]).sort(), ["createdAt", "id", "nickname", "organization"]);
    assert.equal(userBody.rows[0].nickname, "Research User");
    assert.equal(userBody.rows[0].organization, "Testing Org");
    assert.equal(JSON.stringify(userBody).includes("PRIVATE_DEPARTMENT_MARKER"), false);
    assert.equal(JSON.stringify(userBody).includes("PRIVATE_PASSWORD_HASH_MARKER"), false);

    const queue = await getConsole(request(`/api/ops/biomni/console?section=queue&q=${job.id}&take=1`, superToken));
    const queueBody = await queue.json();
    assert.equal(queueBody.total, 1);
    assert.equal(queueBody.rows[0].id, job.id);
    assert.equal(JSON.stringify(queueBody).includes("PRIVATE_LEASE_MARKER"), false);
    assert.equal(JSON.stringify(queueBody).includes("PRIVATE_LOG_MARKER"), false);

    const calls = await getConsole(request(`/api/ops/biomni/console?section=tool-calls&q=${encodeURIComponent(`test.${suffix}`)}&take=1&skip=1`, superToken));
    const callBody = await calls.json();
    assert.equal(callBody.total, 2);
    assert.equal(callBody.rows.length, 1);
    assert.equal(JSON.stringify(callBody).includes("PRIVATE_TOOL_RESULT_MARKER"), false);

    const credits = await getConsole(request(`/api/ops/biomni/console?section=credits&q=${encodeURIComponent(user.id)}`, superToken));
    const creditBody = await credits.json();
    assert.equal(creditBody.rows[0].amountFen, 500);
    assert.equal(JSON.stringify(creditBody).includes("PRIVATE_LEDGER_NOTE_MARKER"), false);
    const bills = await getConsole(request(`/api/ops/biomni/console?section=billing-usage&status=settled`, superToken));
    const billBody = await bills.json();
    assert.equal(billBody.rows[0].actualFen, 500);
    const dashboard = await getConsole(request("/api/ops/biomni/console?section=dashboard", superToken));
    const dashboardBody = await dashboard.json();
    assert.equal(dashboardBody.metrics.find((metric: { format?: string }) => metric.format === "money").value, 500);
    const reports = await getConsole(request(`/api/ops/biomni/console?section=reports&q=${encodeURIComponent(`run-${suffix}`)}`, superToken));
    const reportBody = await reports.json();
    assert.equal(reportBody.availability, "partial");
    assert.equal(reportBody.total, 1);
    assert.equal(reportBody.rows[0].sizeBytes, "500");
    assert.equal(JSON.stringify(reportBody).includes("PRIVATE_REPORT_NAME"), false);
    assert.equal(JSON.stringify(reportBody).includes("private://artifact/path"), false);
    assert.equal(JSON.stringify(reportBody).includes("PRIVATE_ARTIFACT_METADATA"), false);

    const changes = await getConsole(request(`/api/ops/biomni/console?section=changelogs&q=${encodeURIComponent(suffix)}`, superToken));
    const changeBody = await changes.json();
    assert.equal(changeBody.total, 1);
    assert.equal(JSON.stringify(changeBody).includes("PRIVATE_CONFIG_MARKER"), false);
    assert.equal(JSON.stringify(changeBody).includes(`private-key-${suffix}`), false);
    assert.equal(JSON.stringify(changeBody).includes(`private-request-${suffix}`), false);
    await db.$disconnect();
  });

  it("searches organization plans by organization name and preserves null daily limits", async () => {
    const { db, suffix, superToken, user } = await setup();
    const uncapped = await db.organization.create({ data: { name: `Acme Genomics ${suffix}`, slug: `acme-${suffix}`, ownerUserId: user.id } });
    const capped = await db.organization.create({ data: { name: `Beta Labs ${suffix}`, slug: `beta-${suffix}`, ownerUserId: user.id } });
    await db.organizationEntitlement.create({ data: { organizationId: uncapped.id, dailyLimitFen: null, maxConcurrent: 4, maxCpuCores: 16, maxMemoryMb: 65536, timezone: "Asia/Shanghai" } });
    await db.organizationEntitlement.create({ data: { organizationId: capped.id, dailyLimitFen: 7500, maxConcurrent: 2, maxCpuCores: 8, maxMemoryMb: 32768, timezone: "Asia/Shanghai" } });

    // The displayed column is the joined organization name, so a name search must hit.
    const byName = await getConsole(request(`/api/ops/biomni/console?section=organization-plans&q=${encodeURIComponent(`Acme Genomics ${suffix}`)}`, superToken));
    assert.equal(byName.status, 200);
    const byNameBody = await byName.json();
    assert.equal(byNameBody.total, 1);
    assert.equal(byNameBody.rows[0].organization, `Acme Genomics ${suffix}`);
    assert.equal(byNameBody.rows[0].dailyLimitFen, null);
    assert.ok(byNameBody.notice.includes("null"), "null 日额度语义须在 notice 中说明");

    // Searching by the raw organization id keeps working.
    const byId = await getConsole(request(`/api/ops/biomni/console?section=organization-plans&q=${encodeURIComponent(capped.id)}`, superToken));
    assert.equal(byId.status, 200);
    const byIdBody = await byId.json();
    assert.equal(byIdBody.total, 1);
    assert.equal(byIdBody.rows[0].dailyLimitFen, 7500);

    // Empty query returns both, without fabricating a zero allowance.
    const all = await getConsole(request("/api/ops/biomni/console?section=organization-plans", superToken));
    const allBody = await all.json();
    assert.equal(allBody.total, 2);
    assert.equal(allBody.rows.find((row: { organization: string }) => row.organization === `Acme Genomics ${suffix}`).dailyLimitFen, null);
    await db.$disconnect();
  });

  it("aligns search fields with displayed columns for searchable sections", async () => {
    const { db, suffix, superToken, user } = await setup();
    const namedUser = await db.user.create({
      data: { id: `searchable-user-${suffix}`, nickname: "Searchable User", orgName: `Searchable User Org ${suffix}`, phone: `138${String(Date.now()).slice(-8)}`, passwordHash: hashPassword("test-only") },
    });
    await db.organization.create({ data: { name: `Searchable Org ${suffix}`, slug: `searchable-${suffix}`, ownerUserId: user.id } });
    // users: orgName is rendered as the "organization" column, so it must be searchable.
    const byOrgName = await getConsole(request(`/api/ops/biomni/console?section=users&q=${encodeURIComponent(`Searchable User Org ${suffix}`)}`, superToken));
    const byOrgNameBody = await byOrgName.json();
    assert.equal(byOrgNameBody.total, 1);
    assert.equal(byOrgNameBody.rows[0].organization, `Searchable User Org ${suffix}`);
    assert.equal(byOrgNameBody.rows[0].nickname, namedUser.nickname);
    // enterprise-orgs: name is displayed and searchable.
    const byOrg = await getConsole(request(`/api/ops/biomni/console?section=enterprise-orgs&q=${encodeURIComponent(`Searchable Org ${suffix}`)}`, superToken));
    const byOrgBody = await byOrg.json();
    assert.equal(byOrgBody.total, 1);
    assert.equal(byOrgBody.rows[0].name, `Searchable Org ${suffix}`);
    await db.$disconnect();
  });

  it("returns the same safe envelope for all 28 catalog sections", async () => {
    const { db, superToken } = await setup();
    const sections = [
      "dashboard", "dashboard/legacy", "insights", "llm-metrics", "query-analytics", "tool-calls", "compactions", "queue", "reports",
      "users", "invitations", "enterprise-orgs", "organization-plans", "shared-drives", "skills", "capabilities", "changelogs", "notifications",
      "apps", "integrations", "credits", "coupons", "billing-usage", "prompt-debug", "model-routing", "evaluations", "enterprise-signal", "bms-signal",
    ];
    for (const section of sections) {
      const response = await getConsole(request(`/api/ops/biomni/console?section=${encodeURIComponent(section)}&take=5&skip=0&days=7`, superToken));
      assert.equal(response.status, 200, section);
      const body = await response.json();
      assert.equal(body.section, section);
      assert.ok(["available", "partial", "unavailable"].includes(body.availability), section);
      assert.equal(typeof body.title, "string", section);
      assert.equal(typeof body.description, "string", section);
      assert.equal(typeof body.source, "string", section);
      assert.equal(typeof body.generatedAt, "string", section);
      assert.ok(Array.isArray(body.columns), section);
      assert.ok(Array.isArray(body.rows), section);
      assert.ok(Array.isArray(body.metrics), section);
      assert.ok(Number.isInteger(body.total), section);
      assert.ok(body.rows.length <= 5, section);
    }
    await db.$disconnect();
  });

  it("does not fabricate records for unsupported upstream management sections", async () => {
    const { db, superToken } = await setup();
    // WB3A landed in-app notifications, so "notifications" is now `partial`
    // (real persisted records) rather than `unavailable`; it no longer belongs
    // in the unsupported-section list below.
    for (const section of ["compactions", "invitations", "shared-drives", "apps", "coupons", "prompt-debug", "evaluations", "enterprise-signal", "bms-signal"]) {
      const response = await getConsole(request(`/api/ops/biomni/console?section=${section}`, superToken));
      assert.equal(response.status, 200, section);
      const body = await response.json();
      assert.equal(body.availability, "unavailable", section);
      assert.equal(body.rows.length, 0, section);
      assert.ok(body.notice.length > 0, section);
    }
    await db.$disconnect();
  });

  it("shows persisted model authorization receipts without exposing receipt secrets or claiming call telemetry", async () => {
    const { db, suffix, superToken } = await setup();
    const now = new Date();
    await db.agentModelApproval.create({ data: {
      runId: `model-run-${suffix}`, revisionId: `model-revision-${suffix}`, revision: 1,
      userId: `model-user-${suffix}`, projectId: `model-project-${suffix}`, inputHash: "input-hash",
      configVersion: 1, configHash: "config-hash", policyJson: "{}", policyHash: "policy-hash",
    } });
    await db.agentModelRegistrationReceipt.create({ data: {
      receiptId: `private-receipt-${suffix}`, runId: `model-run-${suffix}`, revisionId: `model-revision-${suffix}`,
      policyHash: "policy-hash", model: "test-model", configVersion: 1,
      receiptToken: "PRIVATE_RECEIPT_TOKEN_MARKER", payloadJson: "PRIVATE_RECEIPT_PAYLOAD_MARKER",
      issuedAt: now, validUntil: new Date(now.getTime() + 60_000), status: "issued",
    } });
    const response = await getConsole(request(`/api/ops/biomni/console?section=llm-metrics&q=${encodeURIComponent(`model-run-${suffix}`)}`, superToken));
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.availability, "partial");
    assert.equal(body.total, 1);
    assert.equal(body.rows[0].runId, `model-run-${suffix}`);
    assert.equal(body.rows[0].model, "test-model");
    assert.equal(body.metrics.find((metric: { label: string }) => metric.label === "已批准运行").value, 1);
    assert.match(body.notice, /不代表模型已实际调用/);
    assert.equal(JSON.stringify(body).includes("PRIVATE_RECEIPT_TOKEN_MARKER"), false);
    assert.equal(JSON.stringify(body).includes("PRIVATE_RECEIPT_PAYLOAD_MARKER"), false);
    assert.equal(JSON.stringify(body).includes(`private-receipt-${suffix}`), false);
    await db.$disconnect();
  });

  it("reports recorded in-app notifications as partial without claiming external delivery", async () => {
    const { db, superToken, user, suffix } = await setup();
    const marker = `notification-facet-${suffix}`;
    await db.notificationDelivery.create({ data: {
      recipientUserId: user.id, eventKey: `${marker}-unread`, title: marker,
      body: "PRIVATE_NOTIFICATION_BODY_MARKER",
    } });
    await db.notificationDelivery.create({ data: {
      recipientUserId: user.id, eventKey: `${marker}-read`, title: marker,
      body: "PRIVATE_NOTIFICATION_BODY_MARKER", readAt: new Date(),
    } });
    await db.notificationDelivery.create({ data: {
      recipientUserId: user.id, eventKey: `other-${suffix}`, title: "different notification",
      body: "PRIVATE_NOTIFICATION_BODY_MARKER",
    } });
    const response = await getConsole(request(`/api/ops/biomni/console?section=notifications&q=${encodeURIComponent(marker)}&take=5`, superToken));
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.availability, "partial");
    assert.equal(body.source, "NotificationTemplate, NotificationDelivery");
    assert.match(body.notice, /仅站内.*in-app recorded/);
    assert.match(body.notice, /不包含邮件\/短信送达证据/);
    assert.equal(body.total, 2);
    assert.equal(body.rows.length, 2);
    for (const row of body.rows) {
      assert.equal(row.channel, "in_app");
      assert.equal(row.status, "recorded");
      assert.equal(row.recipientUserId, user.id);
      assert.ok(row.eventKey.startsWith(marker));
      assert.equal("body" in row, false);
    }
    assert.equal(body.rows.filter((row: { readAt: string | null }) => row.readAt === null).length, 1);
    assert.equal(JSON.stringify(body).includes("PRIVATE_NOTIFICATION_BODY_MARKER"), false);
    await db.$disconnect();
  });

  it("uses UTC calendar days for the daily job series and applies row paging to grouped data", async () => {
    const { db, superToken } = await setup();
    const dashboard = await getConsole(request("/api/ops/biomni/console?section=dashboard&days=7&take=1&skip=0", superToken));
    const dashboardBody = await dashboard.json();
    assert.equal(dashboardBody.series.length, 7);
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    assert.equal(dashboardBody.series.at(-1).label, today.toISOString().slice(0, 10));
    const analytics = await getConsole(request("/api/ops/biomni/console?section=query-analytics&take=1&skip=0", superToken));
    const analyticsBody = await analytics.json();
    assert.ok(analyticsBody.rows.length <= 1);
    assert.ok(analyticsBody.total >= analyticsBody.rows.length);
    await db.$disconnect();
  });
});
