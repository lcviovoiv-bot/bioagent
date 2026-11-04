import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { PrismaClient } from "@prisma/client";

/**
 * Coverage for the last high-risk ops entry points after the wallet/invoice
 * tightening (2ff732c8):
 *
 * - job PATCH: forfeit / forceAccruedFen move money, so they need the super
 *   role, while a body without billing intent keeps the ordinary admin gate;
 * - feedback triage closes a customer report, so it needs the super role;
 * - customer / ledger / invoice reads expose PII or money state, so each one
 *   must leave an OpsAudit row — and still serve the data if that write fails.
 *
 * Non-super admins are the interesting caller: `requireAdmin` accepts them, so
 * a 403 proves the route enforces the role itself instead of trusting `/admin`.
 */

const directory = mkdtempSync(join(tmpdir(), "ops-admin-authz-"));
const databasePath = join(directory, "ops-admin-authz.db");
Object.assign(process.env, {
  DATABASE_URL: `file:${databasePath.replaceAll("\\", "/")}`,
  SESSION_SECRET: "isolated-ops-admin-authz-secret",
  NODE_ENV: "test",
  BIOGENIUS_TEST_MODE: "1",
  BIOGENIUS_CONTROL_PROXY: "0",
  BIOGENIUS_CONTROL_SERVICE_TOKEN: "",
});

let db: PrismaClient;
let auth: typeof import("../src/lib/auth");
let patchJob: typeof import("../src/app/api/ops/jobs/[id]/route").PATCH;
let triageFeedback: typeof import("../src/app/api/ops/feedback/[id]/route").POST;
let getCustomer: typeof import("../src/app/api/ops/customers/[id]/route").GET;
let listLedgers: typeof import("../src/app/api/ops/ledgers/route").GET;
let listInvoices: typeof import("../src/app/api/ops/invoices/route").GET;

let superToken = "";
let opsToken = "";
let superAdminId = "";
let opsAdminId = "";
let userId = "";
let jobId = "";
let feedbackId = "";
let sequence = 0;

before(async () => {
  // Fresh mkdtemp directory: `db push` creates the schema from nothing.
  execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "db", "push", "--skip-generate"], {
    env: process.env,
    stdio: "pipe",
  });
  ({ prisma: db } = await import("../src/lib/db"));
  auth = await import("../src/lib/auth");
  ({ PATCH: patchJob } = await import("../src/app/api/ops/jobs/[id]/route"));
  ({ POST: triageFeedback } = await import("../src/app/api/ops/feedback/[id]/route"));
  ({ GET: getCustomer } = await import("../src/app/api/ops/customers/[id]/route"));
  ({ GET: listLedgers } = await import("../src/app/api/ops/ledgers/route"));
  ({ GET: listInvoices } = await import("../src/app/api/ops/invoices/route"));
});

beforeEach(async () => {
  await db.opsAudit.deleteMany();
  await db.adminSession.deleteMany();
  await db.opsSession.deleteMany();
  await db.feedback.deleteMany();
  await db.invoiceRequest.deleteMany();
  await db.walletLedger.deleteMany();
  await db.taskBill.deleteMany();
  await db.job.deleteMany();
  await db.project.deleteMany();
  await db.userWallet.deleteMany();
  await db.user.deleteMany();
  await db.adminUser.deleteMany();

  const stamp = ++sequence;
  const superAdmin = await db.adminUser.create({
    data: { username: `ops-super-${stamp}`, passwordHash: auth.hashPassword("test-only"), role: "super" },
  });
  const opsAdmin = await db.adminUser.create({
    data: { username: `ops-admin-${stamp}`, passwordHash: auth.hashPassword("test-only"), role: "admin" },
  });
  superAdminId = superAdmin.id;
  opsAdminId = opsAdmin.id;
  superToken = await auth.createAdminSession(superAdmin.id);
  opsToken = await auth.createAdminSession(opsAdmin.id);

  userId = `ops-cust-${stamp}`;
  await db.user.create({
    data: {
      id: userId,
      nickname: "测试客户甲",
      orgName: "测试生物所",
      phone: "13900008801",
      wallet: { create: { availableFen: 5000, frozenFen: 0 } },
    },
  });

  const projectId = `ops-proj-${stamp}`;
  await db.project.create({ data: { id: projectId, userId, name: "测试项目" } });

  jobId = `ops-job-${stamp}`;
  await db.job.create({
    data: {
      id: jobId,
      userId,
      projectId,
      pipelineId: "bulk-rnaseq",
      status: "queued",
      cpus: 4,
      memMb: 8192,
      timeSec: 3600,
    },
  });

  await db.walletLedger.create({
    data: { userId, kind: "recharge", amountFen: 5000, availableAfterFen: 5000, frozenAfterFen: 0, note: "seed" },
  });

  await db.invoiceRequest.create({
    data: {
      id: `ops-inv-${stamp}`,
      userId,
      amountFen: 1200,
      status: "pending",
      invoiceType: "special",
      titleSnapshot: "测试客户甲",
      taxIdSnapshot: "91310000TEST",
      emailSnapshot: "ops@example.com",
    },
  });

  feedbackId = `ops-fb-${stamp}`;
  await db.feedback.create({
    data: { id: feedbackId, userId, title: "任务卡住", content: "任务一直没有开始", status: "pending" },
  });
});

after(async () => {
  await db?.$disconnect();
  rmSync(directory, { recursive: true, force: true });
});

function cookie(token: string) {
  return `${auth.OPS_COOKIE}=${token}`;
}

function patchJobRequest(token: string, body: Record<string, unknown>) {
  return new Request(`http://localhost/api/ops/jobs/${jobId}`, {
    method: "PATCH",
    headers: { cookie: cookie(token), "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

function triageRequest(token: string, body: Record<string, unknown>) {
  return new Request(`http://localhost/api/ops/feedback/${feedbackId}`, {
    method: "POST",
    headers: { cookie: cookie(token), "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

function getRequest(path: string) {
  return new Request(`http://localhost${path}`, { headers: { cookie: cookie(opsToken) } });
}

function params(id: string) {
  return { params: Promise.resolve({ id }) };
}

/** A 403 body must name a policy, never a row, a token or a stack frame. */
async function assertOpaqueForbidden(res: Response, code: string) {
  assert.equal(res.status, 403);
  const body = (await res.json()) as Record<string, unknown>;
  assert.deepEqual(Object.keys(body), ["error"]);
  assert.equal(body.error, code);
  const serialized = JSON.stringify(body).toLowerCase();
  for (const leak of ["prisma", "stack", "tokenhash", "adminsession", "password", opsAdminId.toLowerCase()]) {
    assert.ok(!serialized.includes(leak), `403 body leaked ${leak}`);
  }
}

describe("ops job PATCH requires the super role for billing edits", () => {
  it("rejects a non-super forceAccruedFen before the job row is written", async () => {
    const before = await db.job.findUniqueOrThrow({ where: { id: jobId } });

    const res = await patchJob(patchJobRequest(opsToken, { forceAccruedFen: 4321 }), params(jobId));
    await assertOpaqueForbidden(res, "ops_requires_super");

    const after = await db.job.findUniqueOrThrow({ where: { id: jobId } });
    assert.equal(after.forceAccruedFen, 0);
    assert.equal(after.status, "queued");
    assert.equal(after.updatedAt.getTime(), before.updatedAt.getTime(), "rejected billing edit must not write the job");
    assert.equal(await db.opsAudit.count(), 0);
  });

  it("rejects a non-super forfeit in control mode before any control call", async () => {
    const previous = {
      proxy: process.env.BIOGENIUS_CONTROL_PROXY,
      token: process.env.BIOGENIUS_CONTROL_SERVICE_TOKEN,
      url: process.env.BIOGENIUS_CONTROL_URL,
    };
    // A live-looking target: without the super gate the handler would call it
    // and answer 502/500, so a 403 proves the rejection happens first.
    process.env.BIOGENIUS_CONTROL_PROXY = "1";
    process.env.BIOGENIUS_CONTROL_SERVICE_TOKEN = "svc-test";
    process.env.BIOGENIUS_CONTROL_URL = "http://127.0.0.1:9";
    try {
      const res = await patchJob(patchJobRequest(opsToken, {}), params(jobId));
      await assertOpaqueForbidden(res, "ops_requires_super");

      const job = await db.job.findUniqueOrThrow({ where: { id: jobId } });
      assert.equal(job.status, "queued");
      assert.equal(job.endedAt, null);
      assert.equal(await db.opsAudit.count(), 0);
    } finally {
      for (const [key, value] of [
        ["BIOGENIUS_CONTROL_PROXY", previous.proxy],
        ["BIOGENIUS_CONTROL_SERVICE_TOKEN", previous.token],
        ["BIOGENIUS_CONTROL_URL", previous.url],
      ] as const) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });

  it("still lets a non-super admin tick the watchdog (no billing intent)", async () => {
    const res = await patchJob(patchJobRequest(opsToken, {}), params(jobId));
    assert.equal(res.status, 200);

    const body = (await res.json()) as { job: { id: string; status: string; forceAccruedFen: number } };
    assert.equal(body.job.id, jobId);
    assert.equal(body.job.status, "queued");
    assert.equal(body.job.forceAccruedFen, 0);
    assert.equal(await db.opsAudit.count(), 0);
  });

  it("lets a super admin force the accrued amount and audits it", async () => {
    const res = await patchJob(patchJobRequest(superToken, { forceAccruedFen: 250 }), params(jobId));
    assert.equal(res.status, 200);

    const job = await db.job.findUniqueOrThrow({ where: { id: jobId } });
    assert.equal(job.forceAccruedFen, 250);
    const audit = await db.opsAudit.findFirstOrThrow({ where: { action: "forceAccruedFen", targetJobId: jobId } });
    assert.equal(audit.adminUserId, superAdminId);
    assert.equal(audit.targetUserId, userId);
    assert.equal(audit.note, "250");
  });
});

describe("ops feedback triage requires the super role", () => {
  it("rejects a non-super admin before the report is touched", async () => {
    const res = await triageFeedback(
      triageRequest(opsToken, { status: "resolved", adminNote: "非超管越权处置" }),
      params(feedbackId),
    );
    await assertOpaqueForbidden(res, "ops_requires_super");

    const feedback = await db.feedback.findUniqueOrThrow({ where: { id: feedbackId } });
    assert.equal(feedback.status, "pending");
    assert.equal(feedback.adminNote, "");
    assert.equal(feedback.handledById, null);
    assert.equal(feedback.handledAt, null);
    assert.equal(await db.opsAudit.count(), 0);
  });

  it("lets a super admin resolve the report", async () => {
    const res = await triageFeedback(
      triageRequest(superToken, { status: "resolved", adminNote: "已联系客户" }),
      params(feedbackId),
    );
    assert.equal(res.status, 200);

    const feedback = await db.feedback.findUniqueOrThrow({ where: { id: feedbackId } });
    assert.equal(feedback.status, "resolved");
    assert.equal(feedback.adminNote, "已联系客户");
    assert.equal(feedback.handledById, superAdminId);
    assert.ok(feedback.handledAt);
  });
});

describe("ops PII / money reads leave an audit trail", () => {
  it("records who read what without copying the sensitive payload", async () => {
    const startedAt = Date.now();

    const customerRes = await getCustomer(
      getRequest(`/api/ops/customers/${userId}`),
      params(userId),
    );
    assert.equal(customerRes.status, 200);
    const customerJson = (await customerRes.json()) as { user: { phone: string } };
    assert.equal(customerJson.user.phone, "13900008801");

    const ledgerRes = await listLedgers(
      getRequest("/api/ops/ledgers?kind=recharge&q=13900008801"),
    );
    assert.equal(ledgerRes.status, 200);
    const ledgerJson = (await ledgerRes.json()) as { ledgers: { user: { phone: string } }[]; total: number };
    assert.equal(ledgerJson.ledgers[0].user.phone, "13900008801");

    const invoiceRes = await listInvoices(getRequest("/api/ops/invoices?status=pending"));
    assert.equal(invoiceRes.status, 200);
    const invoiceJson = (await invoiceRes.json()) as { requests: { taxIdSnapshot: string }[]; total: number };
    assert.equal(invoiceJson.requests[0].taxIdSnapshot, "91310000TEST");

    const audits = await db.opsAudit.findMany();
    assert.equal(audits.length, 3);

    const customerAudit = audits.find((row) => row.action === "ops.customer.read");
    assert.ok(customerAudit, "customer detail read must be audited");
    assert.equal(customerAudit.adminUserId, opsAdminId);
    assert.equal(customerAudit.targetUserId, userId);
    assert.match(customerAudit.note, new RegExp(`customerId=${userId}`));
    assert.ok(customerAudit.createdAt.getTime() >= startedAt - 1000);
    assert.ok(customerAudit.createdAt.getTime() <= Date.now() + 1000);
    assert.ok(!customerAudit.note.includes("13900008801"), "customer audit must not copy the phone");

    const ledgerAudit = audits.find((row) => row.action === "ops.ledgers.read");
    assert.ok(ledgerAudit, "ledger list read must be audited");
    assert.equal(ledgerAudit.adminUserId, opsAdminId);
    assert.match(ledgerAudit.note, /kind=recharge/);
    assert.match(ledgerAudit.note, /q=set/);
    assert.match(ledgerAudit.note, /rows=1/);
    assert.ok(!ledgerAudit.note.includes("13900008801"), "ledger audit must not copy the search keyword");

    const invoiceAudit = audits.find((row) => row.action === "ops.invoices.read");
    assert.ok(invoiceAudit, "invoice list read must be audited");
    assert.equal(invoiceAudit.adminUserId, opsAdminId);
    assert.match(invoiceAudit.note, /status=pending/);
    assert.match(invoiceAudit.note, /q=none/);
    assert.ok(!invoiceAudit.note.includes("91310000TEST"), "invoice audit must not copy the tax id");
    assert.ok(!invoiceAudit.note.includes("ops@example.com"), "invoice audit must not copy the email");
  });

  it("does not block reads when the audit write fails, but logs it", async () => {
    await db.$executeRawUnsafe(
      "CREATE TRIGGER ops_admin_read_audit_fail BEFORE INSERT ON \"OpsAudit\" BEGIN SELECT RAISE(ABORT,'synthetic_audit_failure'); END",
    );
    const logged: unknown[][] = [];
    const originalError = console.error;
    console.error = (...args: unknown[]) => {
      logged.push(args);
    };
    try {
      const customerRes = await getCustomer(getRequest(`/api/ops/customers/${userId}`), params(userId));
      assert.equal(customerRes.status, 200);
      assert.equal(((await customerRes.json()) as { user: { phone: string } }).user.phone, "13900008801");

      const ledgerRes = await listLedgers(getRequest("/api/ops/ledgers?kind=recharge"));
      assert.equal(ledgerRes.status, 200);
      assert.equal(((await ledgerRes.json()) as { total: number }).total, 1);

      const invoiceRes = await listInvoices(getRequest("/api/ops/invoices?status=pending"));
      assert.equal(invoiceRes.status, 200);
      assert.equal(((await invoiceRes.json()) as { total: number }).total, 1);

      assert.equal(await db.opsAudit.count(), 0);
      // One loud log per skipped audit row; a silent skip would hide the gap.
      assert.equal(logged.length, 3);
      for (const entry of logged) {
        assert.match(String(entry[0]), /audit write failed/);
        const context = entry[1] as Record<string, unknown>;
        assert.equal(context.adminId, opsAdminId);
        assert.equal(typeof context.action, "string");
        assert.ok(String(context.error).length > 0);
      }
      assert.deepEqual(
        logged.map((entry) => (entry[1] as Record<string, unknown>).action).sort(),
        ["ops.customer.read", "ops.invoices.read", "ops.ledgers.read"],
      );
    } finally {
      console.error = originalError;
      await db.$executeRawUnsafe("DROP TRIGGER IF EXISTS ops_admin_read_audit_fail");
    }
  });
});
