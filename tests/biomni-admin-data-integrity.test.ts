import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { PrismaClient } from "@prisma/client";
import { BIOAGENT_ADMIN_CATALOG, getBioAgentAdminCatalog } from "../src/lib/ops/biomni/catalog";

const dbDirectory = mkdtempSync(join(tmpdir(), "bioagent-admin-integrity-"));
const dbPath = join(dbDirectory, "integrity.db");
const dbUrl = `file:${dbPath.replaceAll("\\", "/")}`;
process.env.DATABASE_URL = dbUrl;
process.env.SESSION_SECRET = "isolated-test-secret-for-admin-integrity";

const EVIDENCE_DIR = "docs/biomni-rebuild/evidence/six-lane-20261023/workbuddy-2";

let appPrisma: typeof import("../src/lib/db").prisma;
let createAdminSession: typeof import("../src/lib/auth").createAdminSession;
let hashPassword: typeof import("../src/lib/auth").hashPassword;
let OPS_COOKIE: typeof import("../src/lib/auth").OPS_COOKIE;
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
  ({ createAdminSession, hashPassword, OPS_COOKIE } = await import("../src/lib/auth"));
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
  const user = await db.user.create({
    data: {
      id: `integrity-user-${suffix}`, nickname: "Integrity User", orgName: "Integrity Org",
      department: "PRIVATE_DEPARTMENT_MARKER", phone: `138${String(Date.now()).slice(-8)}`,
      passwordHash: "PRIVATE_PASSWORD_HASH_MARKER", wallet: { create: { availableFen: 0, frozenFen: 0 } },
    },
  });
  const token = await createAdminSession(superAdmin.id);
  return { db, suffix, superAdmin, token, user };
}

function request(url: string, token?: string, cookieName = OPS_COOKIE) {
  const headers = new Headers();
  if (token) headers.set("cookie", `${cookieName}=${encodeURIComponent(token)}`);
  return new Request(`http://localhost${url}`, { headers });
}

function metric(body: { metrics: { label: string; value: number | null; format?: string }[] }, label: string) {
  const found = body.metrics.find((entry) => entry.label === label);
  assert.ok(found, `metric ${label} must exist; got ${body.metrics.map((m) => m.label).join(", ")}`);
  return found;
}

describe("BioAgent admin delivery matrix", () => {
  it("declares permission, read-write and a real missing model for all 28 entries", () => {
    assert.equal(BIOAGENT_ADMIN_CATALOG.length, 28);
    assert.equal(new Set(BIOAGENT_ADMIN_CATALOG.map((entry) => entry.id)).size, 28);
    for (const entry of BIOAGENT_ADMIN_CATALOG) {
      assert.equal(entry.permission, "platform-super", entry.id);
      assert.ok(["read-only", "write-via-existing-api"].includes(entry.readWrite), entry.id);
      if (entry.readWrite === "write-via-existing-api") {
        assert.ok(entry.writeRoute && entry.writeRoute.startsWith("/api/ops/"), `${entry.id} needs an existing write route`);
      } else {
        assert.equal(entry.writeRoute, undefined, `${entry.id} must not claim a write route while read-only`);
      }
      if (entry.status === "blocked" || entry.status === "planned") {
        assert.deepEqual(entry.api, [], `${entry.id} is ${entry.status} and must not advertise a read API`);
        assert.ok((entry.missingModel ?? "").length > 0, `${entry.id} must name the model it is missing`);
      } else {
        const consoleApi = `/api/ops/biomni/console?section=${entry.id}`;
        assert.ok(entry.api.includes(consoleApi), `${entry.id} must advertise its console read route`);
        // A partial entry may still name the missing dimension; a fully implemented one may not.
        if (entry.status === "implemented") assert.equal(entry.missingModel, undefined, `${entry.id} is implemented`);
      }
      for (const api of entry.api) {
        assert.ok(api.startsWith("/api/"), `${entry.id} advertises a non-API path: ${api}`);
        if (api.startsWith("/api/ops/biomni/console?section=")) {
          assert.equal(api, `/api/ops/biomni/console?section=${entry.id}`, `${entry.id} advertises another section`);
        }
      }
    }
  });

  it("keeps the committed evidence matrix byte-identical to the catalog projection", () => {
    const committed = JSON.parse(readFileSync(join(process.cwd(), EVIDENCE_DIR, "matrix.json"), "utf8"));
    assert.deepEqual(committed, getBioAgentAdminCatalog(), "matrix.json drifted from catalog.ts; regenerate it");
  });
});

describe("BioAgent admin query bounds", () => {
  it("rejects oversized or control-character search terms instead of silently truncating", async () => {
    const { db, token } = await setup();
    const tooLong = "a".repeat(121);
    for (const query of [`q=${tooLong}`, `status=${"b".repeat(41)}`, "q=abc%00def", "status=ok%0Aok", "q=%1Fabc"]) {
      const response = await getConsole(request(`/api/ops/biomni/console?section=queue&${query}`, token));
      assert.equal(response.status, 400, query);
      assert.deepEqual(await response.json(), { error: "invalid_console_query" });
    }
    // A term that is only padded is normalized, not rejected.
    assert.equal((await getConsole(request("/api/ops/biomni/console?section=queue&status=queued%0A", token))).status, 200);
    const atLimit = await getConsole(request(`/api/ops/biomni/console?section=queue&q=${"a".repeat(120)}`, token));
    assert.equal(atLimit.status, 200);
    await db.$disconnect();
  });

  it("refuses out-of-range paging at the entry instead of coercing it", async () => {
    const { db, token } = await setup();
    for (const query of ["take=0", "take=101", "skip=100001", "take=-1", "skip=1.5", "days=0", "days=32", "take=1e3"]) {
      const response = await getConsole(request(`/api/ops/biomni/console?section=queue&${query}`, token));
      assert.equal(response.status, 400, query);
      assert.deepEqual(await response.json(), { error: "invalid_console_paging" });
    }
    await db.$disconnect();
  });

  it("projects only whitelisted columns, so no unlisted field can reach the client", async () => {
    const { db, suffix, token, user } = await setup();
    const project = await db.project.create({ data: { userId: user.id, name: `whitelist-project-${suffix}` } });
    const job = await db.job.create({ data: { userId: user.id, projectId: project.id, pipelineId: `whitelist-${suffix}`, status: "queued", cpus: 1, memMb: 512, timeSec: 60, workerLeaseToken: "PRIVATE_LEASE_MARKER", logTail: "PRIVATE_LOG_MARKER", error: "PRIVATE_ERROR_MARKER" } });
    await db.taskBill.create({ data: { userId: user.id, jobId: job.id, estimateFen: 100, frozenFen: 100, actualFen: 100, status: "settled" } });
    await db.walletLedger.create({ data: { userId: user.id, kind: "whitelist", amountFen: 100, availableAfterFen: 200, frozenAfterFen: 0, note: "PRIVATE_LEDGER_NOTE_MARKER" } });
    await db.agentArtifact.create({ data: { runId: `whitelist-${suffix}`, ownerUserId: user.id, projectId: project.id, name: "PRIVATE_REPORT_NAME", uri: "private://path", mediaType: "application/pdf", sizeBytes: 10n, sha256: "b".repeat(64), metadataJson: "PRIVATE_METADATA_MARKER" } });
    await db.agentToolInvocation.create({ data: { runId: `whitelist-${suffix}`, callId: "w1", toolName: `whitelist.${suffix}`, status: "completed", argsDigest: "PRIVATE_ARGS_MARKER", resultJson: "PRIVATE_RESULT_MARKER" } });

    for (const entry of BIOAGENT_ADMIN_CATALOG) {
      const body = await (await getConsole(request(`/api/ops/biomni/console?section=${encodeURIComponent(entry.id)}`, token))).json();
      const columnKeys = new Set(body.columns.map((column: { key: string }) => column.key));
      for (const row of body.rows) {
        for (const key of Object.keys(row)) {
          assert.ok(columnKeys.has(key), `${entry.id} returned unlisted field ${key}`);
        }
      }
      if (body.rows.length < 1) continue;
      for (const marker of ["PRIVATE_LEASE_MARKER", "PRIVATE_LOG_MARKER", "PRIVATE_ERROR_MARKER", "PRIVATE_LEDGER_NOTE_MARKER", "PRIVATE_REPORT_NAME", "private://path", "PRIVATE_METADATA_MARKER", "PRIVATE_ARGS_MARKER", "PRIVATE_RESULT_MARKER"]) {
        assert.equal(JSON.stringify(body).includes(marker), false, `${entry.id} leaked ${marker}`);
      }
    }
    await db.$disconnect();
  });

  it("refuses a revoked platform super on every catalog section before any query runs", async () => {
    const { db, superAdmin, token } = await setup();
    await db.adminUser.update({ where: { id: superAdmin.id }, data: { role: "admin" } });
    for (const entry of BIOAGENT_ADMIN_CATALOG) {
      const response = await getConsole(request(`/api/ops/biomni/console?section=${encodeURIComponent(entry.id)}`, token));
      assert.equal(response.status, 403, entry.id);
    }
    await db.adminUser.update({ where: { id: superAdmin.id }, data: { role: "super" } });
    assert.equal((await getConsole(request("/api/ops/biomni/console?section=dashboard", token))).status, 200);
    await db.$disconnect();
  });
});

describe("BioAgent admin metric scope", () => {
  it("aggregates money in integer fen inside the filtered scope, not globally", async () => {
    const { db, suffix, token, user } = await setup();
    const other = await db.user.create({
      data: { id: `integrity-other-${suffix}`, nickname: "Other", orgName: "Other Org", phone: `137${String(Date.now()).slice(-8)}`, passwordHash: "x" },
    });
    await db.walletLedger.create({ data: { userId: user.id, kind: "grant", amountFen: 500, availableAfterFen: 500, frozenAfterFen: 0 } });
    await db.walletLedger.create({ data: { userId: other.id, kind: "grant", amountFen: 300, availableAfterFen: 300, frozenAfterFen: 0 } });

    const scoped = await (await getConsole(request(`/api/ops/biomni/console?section=credits&q=${encodeURIComponent(user.id)}`, token))).json();
    assert.equal(scoped.total, 1);
    assert.equal(metric(scoped, "grant 笔数").value, 1);
    assert.equal(metric(scoped, "grant 金额").value, 500, "metrics must follow the same scope as the rows");
    assert.equal(metric(scoped, "grant 金额").format, "money");
    assert.ok(Number.isInteger(metric(scoped, "grant 金额").value), "money metrics are integer fen");
    assert.equal(JSON.stringify(scoped.metrics).includes("800"), false, "global sum must not leak into a filtered page");

    const global = await (await getConsole(request("/api/ops/biomni/console?section=credits", token))).json();
    assert.equal(metric(global, "grant 金额").value, 800);
    await db.$disconnect();
  });

  it("reports settled billing totals per status in integer fen", async () => {
    const { db, suffix, token, user } = await setup();
    const project = await db.project.create({ data: { userId: user.id, name: `integrity-project-${suffix}` } });
    const jobA = await db.job.create({ data: { userId: user.id, projectId: project.id, pipelineId: `p-${suffix}-a`, status: "completed", cpus: 1, memMb: 512, timeSec: 60 } });
    const jobB = await db.job.create({ data: { userId: user.id, projectId: project.id, pipelineId: `p-${suffix}-b`, status: "completed", cpus: 1, memMb: 512, timeSec: 60 } });
    await db.taskBill.create({ data: { userId: user.id, jobId: jobA.id, estimateFen: 500, frozenFen: 500, actualFen: 500, status: "settled" } });
    await db.taskBill.create({ data: { userId: user.id, jobId: jobB.id, estimateFen: 200, frozenFen: 200, actualFen: 200, status: "settled" } });

    const body = await (await getConsole(request("/api/ops/biomni/console?section=billing-usage&status=settled", token))).json();
    // Compare against the authoritative aggregate instead of a fixed count: other
    // tests in this file share the database and may add settled bills.
    const expected = await db.taskBill.aggregate({ where: { status: "settled" }, _sum: { actualFen: true }, _count: { _all: true } });
    assert.ok(expected._count._all >= 2);
    assert.ok((expected._sum.actualFen ?? 0) >= 700);
    assert.equal(body.total, expected._count._all);
    assert.equal(metric(body, "settled 笔数").value, expected._count._all);
    assert.equal(metric(body, "settled 实扣").value, expected._sum.actualFen);
    assert.ok(Number.isInteger(metric(body, "settled 实扣").value));
    assert.ok(body.rows.every((row: { id?: unknown }) => typeof row.id === "string"), "rows keep the bill id for detail lookup");
    assert.ok(body.rows.every((row: { status: string }) => row.status === "settled"), "the status filter applies to rows");

    const dashboard = await (await getConsole(request("/api/ops/biomni/console?section=dashboard", token))).json();
    const settled = await db.taskBill.aggregate({ where: { status: { in: ["settled", "forfeit"] } }, _sum: { actualFen: true } });
    assert.equal(metric(dashboard, "已实际扣款").value, settled._sum.actualFen);
    assert.equal(metric(dashboard, "已实际扣款").format, "money");
    await db.$disconnect();
  });

  it("reports a settled sum of zero fen as known zero instead of unknown", async () => {
    const { db, token } = await setup();
    await db.taskBill.deleteMany({});
    const body = await (await getConsole(request("/api/ops/biomni/console?section=dashboard", token))).json();
    const settled = body.metrics.find((entry: { label: string }) => entry.label === "已实际扣款");
    assert.equal(settled.value, 0, "no bill rows sums to zero fen, not null");
    assert.notEqual(settled.value, null);
    await db.$disconnect();
  });

  it("keeps an unset daily allowance distinct from an explicit zero", async () => {
    const { db, suffix, token } = await setup();
    const unlimited = await db.organization.create({ data: { id: `org-unset-${suffix}`, name: "Unset Org", slug: `unset-${suffix}`, ownerUserId: `owner-${suffix}` } });
    const zero = await db.organization.create({ data: { id: `org-zero-${suffix}`, name: "Zero Org", slug: `zero-${suffix}`, ownerUserId: `owner-${suffix}` } });
    await db.organizationEntitlement.create({ data: { organizationId: unlimited.id, dailyLimitFen: null } });
    await db.organizationEntitlement.create({ data: { organizationId: zero.id, dailyLimitFen: 0 } });

    const body = await (await getConsole(request("/api/ops/biomni/console?section=organization-plans", token))).json();
    const unsetRow = body.rows.find((row: { organizationId: string }) => row.organizationId === unlimited.id);
    const zeroRow = body.rows.find((row: { organizationId: string }) => row.organizationId === zero.id);
    assert.equal(unsetRow.dailyLimitFen, null);
    assert.equal(unsetRow.dailyLimitScope, "未设日额度上限（≠无限钱包）");
    assert.equal(zeroRow.dailyLimitFen, 0);
    assert.equal(zeroRow.dailyLimitScope, "已设日额度上限");
    assert.notEqual(unsetRow.dailyLimitFen, zeroRow.dailyLimitFen, "null allowance must not collapse into zero");
    await db.$disconnect();
  });

  it("states the counting window for every section so no figure is unlabelled", async () => {
    const { db, token } = await setup();
    for (const entry of BIOAGENT_ADMIN_CATALOG) {
      const body = await (await getConsole(request(`/api/ops/biomni/console?section=${encodeURIComponent(entry.id)}&days=3`, token))).json();
      assert.ok(body.window, entry.id);
      assert.ok(["utc-day-range", "all-time"].includes(body.window.kind), entry.id);
      assert.ok(body.window.label.length > 0 && body.window.definition.length > 0, entry.id);
      if (body.window.kind === "utc-day-range") assert.equal(body.window.days, 3, entry.id);
    }
    const dashboard = await (await getConsole(request("/api/ops/biomni/console?section=dashboard&days=3", token))).json();
    assert.equal(dashboard.window.kind, "utc-day-range");
    assert.equal(dashboard.series.length, 3);
    await db.$disconnect();
  });

  it("orders grouped rows deterministically so paging cannot repeat or skip rows", async () => {
    const { db, suffix, token, user } = await setup();
    const conversation = await db.conversation.create({ data: { userId: user.id, title: `integrity-${suffix}` } });
    for (const role of ["tool", "user", "assistant", "user", "assistant"]) {
      await db.message.create({ data: { conversationId: conversation.id, role, content: "body" } });
    }
    const analytics = await (await getConsole(request("/api/ops/biomni/console?section=query-analytics&take=2&skip=0", token))).json();
    const kinds = analytics.rows.map((row: { kind: string }) => row.kind);
    assert.deepEqual(kinds, [...kinds].sort(), "grouped rows must be ordered by key");
    assert.equal(analytics.total >= analytics.rows.length, true);

    for (const kind of ["zeta", "alpha", "mid"]) {
      await db.walletLedger.create({ data: { userId: user.id, kind, amountFen: 1, availableAfterFen: 1, frozenAfterFen: 0 } });
    }
    const credits = await (await getConsole(request("/api/ops/biomni/console?section=credits&take=2", token))).json();
    const labels = credits.metrics.filter((entry: { format?: string }) => entry.format === "money").map((entry: { label: string }) => entry.label);
    assert.deepEqual(labels, [...labels].sort(), "facet metrics must be ordered by kind");
    await db.$disconnect();
  });

  it("keeps tool-call detail fields while dropping arguments, results and error bodies", async () => {
    const { db, suffix, token } = await setup();
    const startedAt = new Date("2026-10-23T02:00:00.000Z");
    const endedAt = new Date("2026-10-23T02:05:00.000Z");
    await db.agentToolInvocation.create({ data: { runId: `run-${suffix}`, callId: "c1", toolName: `alpha.${suffix}`, status: "completed", argsDigest: "PRIVATE_ARGS_MARKER", resultJson: "PRIVATE_RESULT_MARKER", errorCode: "PRIVATE_ERROR_MARKER", startedAt, endedAt } });
    await db.agentToolInvocation.create({ data: { runId: `run-${suffix}`, callId: "c2", toolName: "", status: "started", argsDigest: "digest", startedAt } });

    const body = await (await getConsole(request(`/api/ops/biomni/console?section=tool-calls&q=${encodeURIComponent(`run-${suffix}`)}`, token))).json();
    const done = body.rows.find((row: { toolName: string }) => row.toolName === `alpha.${suffix}`);
    const unnamed = body.rows.find((row: { toolName: string }) => row.toolName === "");
    assert.equal(done.module, "alpha");
    assert.equal(done.endedAt, endedAt.toISOString(), "the ending timestamp is fetched and must reach the client");
    assert.equal(unnamed.module, "tool", "a nameless tool still gets a module label");
    const payload = JSON.stringify(body);
    for (const marker of ["PRIVATE_ARGS_MARKER", "PRIVATE_RESULT_MARKER", "PRIVATE_ERROR_MARKER", "argsDigest", "resultJson"]) {
      assert.equal(payload.includes(marker), false, marker);
    }
    await db.$disconnect();
  });
});
