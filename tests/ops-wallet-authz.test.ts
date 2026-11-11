import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { PrismaClient } from "@prisma/client";

/**
 * Negative coverage for the two money endpoints that used to accept any active
 * admin session, plus the audit trail on the PII transcript reader.
 *
 * Non-super admins are the interesting caller here: `requireAdmin` is happy with
 * them, so a 403 proves the route now checks `role === "super"` itself instead
 * of trusting the `/admin` UI to hide the buttons.
 */

const directory = mkdtempSync(join(tmpdir(), "ops-wallet-authz-"));
const databasePath = join(directory, "ops-wallet-authz.db");
Object.assign(process.env, {
  DATABASE_URL: `file:${databasePath.replaceAll("\\", "/")}`,
  SESSION_SECRET: "isolated-ops-wallet-authz-secret",
  NODE_ENV: "test",
  BIOGENIUS_TEST_MODE: "1",
  BIOGENIUS_CONTROL_PROXY: "0",
  BIOGENIUS_CONTROL_SERVICE_TOKEN: "",
});

let db: PrismaClient;
let auth: typeof import("../src/lib/auth");
let adjustWallet: typeof import("../src/app/api/ops/customers/[id]/wallet/route").POST;
let fulfillInvoice: typeof import("../src/app/api/ops/invoices/[id]/route").POST;
let readConversation: typeof import("../src/app/api/ops/conversations/[id]/route").GET;

let superToken = "";
let opsToken = "";
let opsAdminId = "";
let userId = "";
let conversationId = "";
let invoiceRequestId = "";
let sequence = 0;

before(async () => {
  const { DatabaseSync } = await import("node:sqlite");
  const fixtureDb = new DatabaseSync(databasePath);
  fixtureDb.exec("PRAGMA user_version=0");
  fixtureDb.close();
  execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "db", "push", "--skip-generate"], {
    env: process.env,
    stdio: "pipe",
  });
  ({ prisma: db } = await import("../src/lib/db"));
  auth = await import("../src/lib/auth");
  ({ POST: adjustWallet } = await import("../src/app/api/ops/customers/[id]/wallet/route"));
  ({ POST: fulfillInvoice } = await import("../src/app/api/ops/invoices/[id]/route"));
  ({ GET: readConversation } = await import("../src/app/api/ops/conversations/[id]/route"));
});

beforeEach(async () => {
  await db.opsAudit.deleteMany();
  await db.adminSession.deleteMany();
  await db.opsSession.deleteMany();
  await db.adminUser.deleteMany();
  await db.message.deleteMany();
  await db.conversation.deleteMany();
  await db.invoiceRequest.deleteMany();
  await db.walletLedger.deleteMany();
  await db.userWallet.deleteMany();
  await db.user.deleteMany();

  const stamp = ++sequence;
  const superAdmin = await db.adminUser.create({
    data: { username: `ops-super-${stamp}`, passwordHash: auth.hashPassword("test-only"), role: "super" },
  });
  const opsAdmin = await db.adminUser.create({
    data: { username: `ops-admin-${stamp}`, passwordHash: auth.hashPassword("test-only"), role: "admin" },
  });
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

  conversationId = `ops-conv-${stamp}`;
  await db.conversation.create({
    data: {
      id: conversationId,
      userId,
      context: "{}",
      messages: {
        create: [
          { role: "user", content: "帮我看下小鼠差异表达", payload: "{}" },
          { role: "assistant", content: "建议走 bulk-rnaseq", payload: "{}" },
        ],
      },
    },
  });

  invoiceRequestId = `ops-inv-${stamp}`;
  await db.invoiceRequest.create({
    data: {
      id: invoiceRequestId,
      userId,
      amountFen: 1200,
      status: "pending",
      invoiceType: "special",
      titleSnapshot: "测试客户甲",
      taxIdSnapshot: "91310000TEST",
      emailSnapshot: "ops@example.com",
    },
  });
});

after(async () => {
  await db?.$disconnect();
  rmSync(directory, { recursive: true, force: true });
});

function cookie(token: string) {
  return `${auth.OPS_COOKIE}=${token}`;
}

function postWallet(token: string, body: Record<string, unknown>) {
  return new Request(`http://localhost/api/ops/customers/${userId}/wallet`, {
    method: "POST",
    headers: { cookie: cookie(token), "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

function postInvoice(token: string, id: string, body: Record<string, unknown>) {
  return new Request(`http://localhost/api/ops/invoices/${id}`, {
    method: "POST",
    headers: { cookie: cookie(token), "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

function getConversation(token: string) {
  return new Request(`http://localhost/api/ops/conversations/${conversationId}`, {
    headers: { cookie: cookie(token) },
  });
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

describe("ops wallet adjust requires the super role", () => {
  it("rejects an active non-super admin without moving a fen", async () => {
    const res = await adjustWallet(postWallet(opsToken, { credits: 10, note: "越权加积分" }), params(userId));
    await assertOpaqueForbidden(res, "ops_requires_super");

    const wallet = await db.userWallet.findUniqueOrThrow({ where: { userId } });
    assert.equal(wallet.availableFen, 5000);
    assert.equal(await db.walletLedger.count(), 0);
    // The rejected call must not leave an audit row that reads like a real adjustment.
    assert.equal(await db.opsAudit.count(), 0);
  });

  it("still lets a super admin adjust and audit the movement", async () => {
    const res = await adjustWallet(postWallet(superToken, { credits: 10, note: "客服补偿" }), params(userId));
    assert.equal(res.status, 200);

    const wallet = await db.userWallet.findUniqueOrThrow({ where: { userId } });
    assert.equal(wallet.availableFen, 6000);
    const audit = await db.opsAudit.findFirstOrThrow({ where: { action: "wallet_ops_adjust", targetUserId: userId } });
    assert.match(audit.note, /客服补偿/);
  });
});

describe("ops invoice issue/reject requires the super role", () => {
  it("rejects issue from a non-super admin before the request is touched", async () => {
    const res = await fulfillInvoice(
      postInvoice(opsToken, invoiceRequestId, { action: "issue", invoiceNumber: "INV-1" }),
      params(invoiceRequestId),
    );
    await assertOpaqueForbidden(res, "ops_requires_super");

    const request = await db.invoiceRequest.findUniqueOrThrow({ where: { id: invoiceRequestId } });
    assert.equal(request.status, "pending");
    assert.equal(request.invoiceNumber, "");
    assert.equal(await db.opsAudit.count(), 0);
  });

  it("rejects reject from a non-super admin", async () => {
    const res = await fulfillInvoice(
      postInvoice(opsToken, invoiceRequestId, { action: "reject", adminNote: "抬头与税号不一致" }),
      params(invoiceRequestId),
    );
    await assertOpaqueForbidden(res, "ops_requires_super");

    const request = await db.invoiceRequest.findUniqueOrThrow({ where: { id: invoiceRequestId } });
    assert.equal(request.status, "pending");
    assert.equal(request.adminNote, "");
  });

  it("lets a super admin past the gate and into the fulfilment handler", async () => {
    // Reaches the domain layer, which reports the missing request as a 400 —
    // proof the denial above is role-based and not a happy-path failure.
    const missing = await fulfillInvoice(
      postInvoice(superToken, "no-such-invoice", { action: "reject", adminNote: "找不到的申请" }),
      params("no-such-invoice"),
    );
    assert.equal(missing.status, 400);
    assert.equal(((await missing.json()) as { error: string }).error, "申请不存在");

    const rejected = await fulfillInvoice(
      postInvoice(superToken, invoiceRequestId, { action: "reject", adminNote: "抬头与税号不一致" }),
      params(invoiceRequestId),
    );
    assert.equal(rejected.status, 200);
    const request = await db.invoiceRequest.findUniqueOrThrow({ where: { id: invoiceRequestId } });
    assert.equal(request.status, "rejected");
  });
});

describe("ops conversation detail reads leave an audit trail", () => {
  it("records who read which transcript without copying its content", async () => {
    const res = await readConversation(getConversation(opsToken), params(conversationId));
    assert.equal(res.status, 200);

    const audit = await db.opsAudit.findFirstOrThrow({ where: { action: "ops.conversation.read" } });
    assert.equal(audit.adminUserId, opsAdminId);
    assert.equal(audit.targetUserId, userId);
    assert.match(audit.note, new RegExp(`conversationId=${conversationId}`));
    assert.match(audit.note, /messages=2/);
    // The audit row points at the thread; it must not duplicate the PII itself.
    assert.ok(!audit.note.includes("差异表达"));
  });

  it("does not block the read when the audit write fails, but logs it", async () => {
    await db.$executeRawUnsafe(
      "CREATE TRIGGER ops_conversation_audit_fail BEFORE INSERT ON \"OpsAudit\" BEGIN SELECT RAISE(ABORT,'synthetic_audit_failure'); END",
    );
    const logged: unknown[][] = [];
    const originalError = console.error;
    console.error = (...args: unknown[]) => {
      logged.push(args);
    };
    try {
      const res = await readConversation(getConversation(opsToken), params(conversationId));
      assert.equal(res.status, 200);
      const json = (await res.json()) as { conversation: { messages: { content: string }[] } };
      assert.equal(json.conversation.messages.length, 2);
      assert.equal(await db.opsAudit.count(), 0);

      // A failed audit must not look like a successful one: the server log carries it.
      assert.equal(logged.length, 1);
      assert.match(String(logged[0][0]), /audit write failed/);
      const context = logged[0][1] as Record<string, unknown>;
      assert.equal(context.conversationId, conversationId);
      assert.equal(context.adminId, opsAdminId);
      // Prisma rewraps the trigger abort (it surfaces as a foreign-key failure),
      // so assert the error was captured rather than matching the driver text.
      assert.ok(String(context.error).length > 0);
    } finally {
      console.error = originalError;
      await db.$executeRawUnsafe("DROP TRIGGER IF EXISTS ops_conversation_audit_fail");
    }
  });
});
