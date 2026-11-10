import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { execFileSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { rechargeOrderIdForPaymentOrder } from "../src/lib/billing/payment-recharge-link";
import {
  InvoiceError,
  assertCanAllocate,
  remainingInvoiceableFen,
} from "../src/lib/billing/invoice-rules";
import { validateInvoiceProfile } from "../src/lib/billing/invoice-profile";

const dbDir = mkdtempSync(join(tmpdir(), "biogenius-invoice-test-"));
const dbFile = join(dbDir, "invoice-test.db");
const dbUrl = `file:${dbFile.replaceAll("\\", "/")}`;
process.env.DATABASE_URL = dbUrl;

before(async () => {
  const sqlite = new DatabaseSync(dbFile);
  sqlite.exec("PRAGMA user_version=0");
  sqlite.close();
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate", "--accept-data-loss"], {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "inherit",
  });
});

after(async () => {
  await (await import("../src/lib/db")).prisma.$disconnect().catch(() => undefined);
  const { rm } = await import("node:fs/promises");
  await rm(dbDir, { recursive: true, force: true });
});

describe("remainingInvoiceableFen", () => {
  it("subtracts pending and issued, ignores rejected", () => {
    assert.equal(remainingInvoiceableFen(10000, []), 10000);
    assert.equal(
      remainingInvoiceableFen(10000, [
        { amountFen: 3000, status: "pending" },
        { amountFen: 2000, status: "issued" },
        { amountFen: 4000, status: "rejected" },
      ]),
      5000,
    );
  });

  it("rejects over-allocation and non-positive fen", () => {
    assert.throws(
      () =>
        assertCanAllocate({
          orderAmountFen: 10000,
          allocations: [{ amountFen: 8000, status: "issued" }],
          requestFen: 2001,
        }),
      InvoiceError,
    );
    assert.throws(
      () =>
        assertCanAllocate({
          orderAmountFen: 10000,
          allocations: [],
          requestFen: 10.5,
        }),
      InvoiceError,
    );
    assert.equal(
      assertCanAllocate({
        orderAmountFen: 10000,
        allocations: [{ amountFen: 4000, status: "pending" }],
        requestFen: 6000,
      }),
      0,
    );
  });
});

describe("invoice profile validation", () => {
  it("accepts 普通发票 with title, tax id and email", () => {
    const p = validateInvoiceProfile({
      title: "中南大学",
      taxId: "12430000444920070c",
      invoiceType: "vat_normal",
      email: "finance@csu.edu.cn",
    });
    assert.equal(p.taxId, "12430000444920070C");
    assert.equal(p.invoiceType, "vat_normal");
  });

  it("accepts 专用发票 without the optional company fields", () => {
    const p = validateInvoiceProfile({
      title: "中南大学",
      taxId: "12430000444920070C",
      invoiceType: "vat_special",
      email: "finance@csu.edu.cn",
    });
    assert.equal(p.invoiceType, "vat_special");
    assert.equal(p.companyAddress, "");
    assert.equal(p.bankAccount, "");
  });

  it("still validates the optional company fields when provided", () => {
    const p = validateInvoiceProfile({
      title: "中南大学",
      taxId: "12430000444920070C",
      invoiceType: "vat_special",
      companyAddress: "湖南省长沙市岳麓区",
      companyPhone: "0731-88888888",
      bankName: "中国银行长沙岳麓支行",
      bankAccount: "6228480400000000001",
      email: "finance@csu.edu.cn",
    });
    assert.equal(p.invoiceType, "vat_special");
    assert.equal(p.bankAccount, "6228480400000000001");
    assert.throws(
      () =>
        validateInvoiceProfile({
          title: "中南大学",
          taxId: "12430000444920070C",
          invoiceType: "vat_special",
          companyPhone: "电话",
          email: "finance@csu.edu.cn",
        }),
      InvoiceError,
    );
    assert.throws(
      () =>
        validateInvoiceProfile({
          title: "中南大学",
          taxId: "12430000444920070C",
          invoiceType: "vat_special",
          bankAccount: "123",
          email: "finance@csu.edu.cn",
        }),
      InvoiceError,
    );
  });
});

async function createUser(prisma: PrismaClient, id: string, phone: string) {
  return prisma.user.create({
    data: {
      id,
      nickname: id,
      orgName: "lab",
      phone,
      wallet: { create: { availableFen: 0, frozenFen: 0 } },
    },
  });
}

async function createVerifiedPaidRecharge(prisma: PrismaClient, userId: string, amountFen: number, note: string) {
  const paymentOrderId = `test_payment_${Date.now()}_${Math.random().toString(36).slice(2)}`;
  const paidAt = new Date();
  await prisma.paymentOrder.create({
    data: {
      id: paymentOrderId,
      userId,
      channel: "wechat",
      instrument: "native",
      amountFen,
      status: "paid",
      providerOrderId: `provider_${paymentOrderId}`,
      providerTxnKey: JSON.stringify(["wechat", "merchant_test", `provider_${paymentOrderId}`]),
      currency: "CNY",
      quoteVersion: "CNY_TOPUP_V1",
      paymentMode: "live",
      walletAuthority: "local",
      paidAt,
    },
  });
  return prisma.rechargeOrder.create({
    data: {
      id: rechargeOrderIdForPaymentOrder(paymentOrderId),
      userId,
      amountFen,
      status: "completed",
      note,
      paidAt,
    },
  });
}

describe("invoice requests vs recharge orders", () => {
  it("cannot invoice more than paid, cannot double-invoice the same amount, rejected frees quota", async () => {
    const { submitInvoiceRequest, fulfillInvoiceRequest, listInvoiceDashboard, upsertInvoiceProfile } =
      await import("../src/lib/billing/invoice");
    const prisma = new PrismaClient();
    const uid = "u-inv-a";
    const other = "u-inv-b";
    await createUser(prisma, uid, "13900001001");
    await createUser(prisma, other, "13900001002");

    await createVerifiedPaidRecharge(prisma, uid, 10000, "测试充值 100");
    await createVerifiedPaidRecharge(prisma, other, 8000, "他人充值");

    const profile = await upsertInvoiceProfile(uid, {
      title: "智生云算测试单位",
      taxId: "91110000710930490X",
      invoiceType: "vat_normal",
      email: "a@example.com",
      isDefault: true,
    });

    const mine = await prisma.rechargeOrder.findMany({ where: { userId: uid } });
    assert.equal(mine.length, 1);
    assert.equal(mine[0].amountFen, 10000);
    assert.equal(mine[0].status, "completed");
    const orderId = mine[0].id;
    const otherOrder = await prisma.rechargeOrder.findFirstOrThrow({ where: { userId: other } });

    await assert.rejects(
      () =>
        submitInvoiceRequest({
          userId: uid,
          profileId: profile.id,
          items: [{ rechargeOrderId: orderId, amountFen: 10001 }],
        }),
      (e: unknown) => e instanceof InvoiceError && String(e.message).includes("可开票余额不足"),
    );

    await assert.rejects(
      () =>
        submitInvoiceRequest({
          userId: uid,
          profileId: profile.id,
          items: [{ rechargeOrderId: otherOrder.id, amountFen: 1000 }],
        }),
      InvoiceError,
    );

    const first = await submitInvoiceRequest({
      userId: uid,
      profileId: profile.id,
      items: [{ rechargeOrderId: orderId, amountFen: 6000 }],
      userNote: "部分开票",
    });
    assert.equal(first.status, "pending");
    assert.equal(first.amountFen, 6000);

    let dash = await listInvoiceDashboard(uid);
    assert.equal(dash.orders[0].remainingFen, 4000);
    assert.equal(dash.requests.length, 1);
    assert.ok(dash.profiles.every((p) => p.userId === uid));
    const otherDash = await listInvoiceDashboard(other);
    assert.equal(otherDash.requests.length, 0);
    assert.equal(otherDash.orders[0].remainingFen, 8000);

    await assert.rejects(
      () =>
        submitInvoiceRequest({
          userId: uid,
          profileId: profile.id,
          items: [{ rechargeOrderId: orderId, amountFen: 4001 }],
        }),
      InvoiceError,
    );

    await assert.rejects(
      () =>
        submitInvoiceRequest({
          userId: uid,
          profileId: profile.id,
          items: [{ rechargeOrderId: orderId, amountFen: 6000 }],
        }),
      (e: unknown) => e instanceof InvoiceError && String(e.message).includes("可开票余额不足"),
    );

    const second = await submitInvoiceRequest({
      userId: uid,
      profileId: profile.id,
      items: [{ rechargeOrderId: orderId, amountFen: 4000 }],
    });
    dash = await listInvoiceDashboard(uid);
    assert.equal(dash.orders[0].remainingFen, 0);

    await assert.rejects(
      () =>
        submitInvoiceRequest({
          userId: uid,
          profileId: profile.id,
          items: [{ rechargeOrderId: orderId, amountFen: 1 }],
        }),
      InvoiceError,
    );

    await fulfillInvoiceRequest({ requestId: first.id, action: "reject", adminNote: "抬头与税号不一致" });
    dash = await listInvoiceDashboard(uid);
    assert.equal(dash.orders[0].remainingFen, 6000);

    const retry = await submitInvoiceRequest({
      userId: uid,
      profileId: profile.id,
      items: [{ rechargeOrderId: orderId, amountFen: 6000 }],
    });
    const issued = await fulfillInvoiceRequest({
      requestId: retry.id,
      action: "issue",
      invoiceNumber: "044000000000",
      invoiceUrl: "https://example.com/e-invoice/044000000000",
    });
    assert.equal(issued.status, "issued");
    assert.equal(issued.invoiceNumber, "044000000000");

    dash = await listInvoiceDashboard(uid);
    assert.equal(dash.orders[0].remainingFen, 0);
    assert.equal(dash.orders[0].invoicedFen, 10000);

    await assert.rejects(
      () =>
        submitInvoiceRequest({
          userId: uid,
          profileId: profile.id,
          items: [{ rechargeOrderId: orderId, amountFen: 1 }],
        }),
      InvoiceError,
    );

    await fulfillInvoiceRequest({
      requestId: second.id,
      action: "issue",
      invoiceNumber: "044000000001",
    });
    dash = await listInvoiceDashboard(uid);
    assert.equal(dash.orders[0].remainingFen, 0);

    const pending = await prisma.rechargeOrder.create({
      data: { userId: uid, amountFen: 5000, status: "pending", note: "未支付" },
    });
    await assert.rejects(
      () =>
        submitInvoiceRequest({
          userId: uid,
          profileId: profile.id,
          items: [{ rechargeOrderId: pending.id, amountFen: 5000 }],
        }),
      (e: unknown) => e instanceof InvoiceError && String(e.message).includes("已完成"),
    );

    await prisma.$disconnect();
  });

  it("blocks legacy sandbox, cross-owner and amount-mismatched payment links even when sandbox is disabled", async () => {
    const { fulfillInvoiceRequest, submitInvoiceRequest, upsertInvoiceProfile } = await import("../src/lib/billing/invoice");
    const prisma = new PrismaClient();
    const uid = "u-inv-unverified";
    const other = "u-inv-unverified-other";
    await createUser(prisma, uid, "13900001008");
    await createUser(prisma, other, "13900001009");
    const profile = await upsertInvoiceProfile(uid, {
      title: "未核验测试单位",
      taxId: "91310000MA1FL1YX0A",
      invoiceType: "vat_normal",
      email: "unverified@example.com",
    });

    const prevNodeEnv = process.env.NODE_ENV;
    const prevSandbox = process.env.PAYMENT_SANDBOX;
    process.env.NODE_ENV = "production";
    process.env.PAYMENT_SANDBOX = "0";
    try {
      const legacy = await prisma.rechargeOrder.create({
        data: { userId: uid, amountFen: 5000, status: "completed", note: "沙箱 notify 入账" },
      });
      await assert.rejects(
        () => submitInvoiceRequest({ userId: uid, profileId: profile.id, items: [{ rechargeOrderId: legacy.id, amountFen: 5000 }] }),
        /真实支付订单/,
      );

      const legacyRequest = await prisma.invoiceRequest.create({
        data: {
          userId: uid,
          profileId: profile.id,
          amountFen: 1000,
          status: "pending",
          invoiceType: profile.invoiceType,
          titleSnapshot: profile.title,
          taxIdSnapshot: profile.taxId,
          emailSnapshot: profile.email,
          items: { create: [{ rechargeOrderId: legacy.id, amountFen: 1000 }] },
        },
      });
      await assert.rejects(
        () => fulfillInvoiceRequest({ requestId: legacyRequest.id, action: "issue", invoiceNumber: "legacy-invoice" }),
        /真实支付订单/,
      );
      assert.equal((await prisma.invoiceRequest.findUniqueOrThrow({ where: { id: legacyRequest.id } })).status, "pending");

      for (const invalid of [
        { suffix: "cross_owner", paymentUserId: other, paymentAmountFen: 5000 },
        { suffix: "amount_mismatch", paymentUserId: uid, paymentAmountFen: 4999 },
      ]) {
        const paymentOrderId = `invalid_${invalid.suffix}`;
        await prisma.paymentOrder.create({
          data: {
            id: paymentOrderId,
            userId: invalid.paymentUserId,
            channel: "wechat",
            amountFen: invalid.paymentAmountFen,
            status: "paid",
            paymentMode: "live",
          },
        });
        const recharge = await prisma.rechargeOrder.create({
          data: {
            id: rechargeOrderIdForPaymentOrder(paymentOrderId),
            userId: uid,
            amountFen: 5000,
            status: "completed",
            note: "真实支付入账",
          },
        });
        await assert.rejects(
          () => submitInvoiceRequest({ userId: uid, profileId: profile.id, items: [{ rechargeOrderId: recharge.id, amountFen: 1000 }] }),
          /真实支付订单/,
        );
      }
    } finally {
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNodeEnv;
      if (prevSandbox === undefined) delete process.env.PAYMENT_SANDBOX;
      else process.env.PAYMENT_SANDBOX = prevSandbox;
    }
    await prisma.$disconnect();
  });

  it("allows only one concurrent issue or reject and records manual mail state once", async () => {
    const { fulfillInvoiceRequest, recordManualInvoiceEmailSent, submitInvoiceRequest, upsertInvoiceProfile } =
      await import("../src/lib/billing/invoice");
    const prisma = new PrismaClient();
    const uid = "u-inv-race";
    await createUser(prisma, uid, "13900001010");
    const order = await createVerifiedPaidRecharge(prisma, uid, 3000, "live notify");
    const profile = await upsertInvoiceProfile(uid, {
      title: "并发开票测试单位",
      taxId: "91310000MA1FL1YX0A",
      invoiceType: "vat_normal",
      email: "race@example.com",
    });
    const request = await submitInvoiceRequest({
      userId: uid,
      profileId: profile.id,
      items: [{ rechargeOrderId: order.id, amountFen: 3000 }],
    });
    const actions = await Promise.allSettled([
      fulfillInvoiceRequest({ requestId: request.id, action: "issue", invoiceNumber: "race-invoice" }),
      fulfillInvoiceRequest({ requestId: request.id, action: "reject", adminNote: "race reject" }),
    ]);
    assert.equal(actions.filter((action) => action.status === "fulfilled").length, 1);
    const finalRequest = await prisma.invoiceRequest.findUniqueOrThrow({ where: { id: request.id } });
    assert.ok(finalRequest.status === "issued" || finalRequest.status === "rejected");

    if (finalRequest.status === "issued") {
      const admin = await prisma.adminUser.create({
        data: { username: "invoice-mail-test", passwordHash: "test-hash", role: "super" },
      });
      const first = await recordManualInvoiceEmailSent(request.id, admin.id);
      const second = await recordManualInvoiceEmailSent(request.id, admin.id);
      assert.equal(first.emailSentAt.getTime(), second.emailSentAt.getTime());
      assert.equal(await prisma.opsAudit.count({ where: { action: "invoice.email_sent", note: request.id } }), 1);
    }

    const mailOrder = await createVerifiedPaidRecharge(prisma, uid, 1000, "mail-state live notify");
    const mailRequest = await submitInvoiceRequest({
      userId: uid,
      profileId: profile.id,
      items: [{ rechargeOrderId: mailOrder.id, amountFen: 1000 }],
    });
    await fulfillInvoiceRequest({ requestId: mailRequest.id, action: "issue", invoiceNumber: "mail-state-invoice" });
    const mailAdmin = await prisma.adminUser.create({
      data: { username: "invoice-mail-test-state", passwordHash: "test-hash", role: "super" },
    });
    const firstMail = await recordManualInvoiceEmailSent(mailRequest.id, mailAdmin.id);
    const secondMail = await recordManualInvoiceEmailSent(mailRequest.id, mailAdmin.id);
    assert.equal(firstMail.emailSentAt.getTime(), secondMail.emailSentAt.getTime());
    assert.equal(await prisma.opsAudit.count({ where: { action: "invoice.email_sent", note: mailRequest.id } }), 1);
    await prisma.$disconnect();
  });

  it("one request can cover multiple completed recharge orders", async () => {
    const { submitInvoiceRequest, upsertInvoiceProfile, listInvoiceDashboard } = await import(
      "../src/lib/billing/invoice"
    );
    const prisma = new PrismaClient();
    const uid = "u-inv-multi";
    await createUser(prisma, uid, "13900001003");
    await createVerifiedPaidRecharge(prisma, uid, 3000, "a");
    await createVerifiedPaidRecharge(prisma, uid, 7000, "b");
    const profile = await upsertInvoiceProfile(uid, {
      title: "多订单开票单位",
      taxId: "91310000MA1FL1YX0A",
      invoiceType: "vat_normal",
      email: "multi@example.com",
    });
    const orders = await prisma.rechargeOrder.findMany({ where: { userId: uid }, orderBy: { amountFen: "asc" } });
    const req = await submitInvoiceRequest({
      userId: uid,
      profileId: profile.id,
      items: [
        { rechargeOrderId: orders[0].id, amountFen: 3000 },
        { rechargeOrderId: orders[1].id, amountFen: 2000 },
      ],
    });
    assert.equal(req.amountFen, 5000);
    const dash = await listInvoiceDashboard(uid);
    const byId = Object.fromEntries(dash.orders.map((o) => [o.id, o.remainingFen]));
    assert.equal(byId[orders[0].id], 0);
    assert.equal(byId[orders[1].id], 5000);
    await prisma.$disconnect();
  });
});
