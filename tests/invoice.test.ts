import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { execSync } from "child_process";
import {
  InvoiceError,
  assertCanAllocate,
  remainingInvoiceableFen,
} from "../src/lib/billing/invoice-rules";
import { validateInvoiceProfile } from "../src/lib/billing/invoice-profile";

const dbUrl = "file:./invoice-test.db";
process.env.DATABASE_URL = dbUrl;

before(async () => {
  // Own database + explicit cleanup: billing.test.ts used to share
  // file:./test.db, and a Windows-locked unlink there leaked rows into this
  // suite as unique-constraint failures. Always start from an empty database.
  const { rm } = await import("fs/promises");
  await rm("prisma/invoice-test.db", { force: true }).catch(() => undefined);
  await rm("prisma/invoice-test.db-journal", { force: true }).catch(() => undefined);
  execSync("npx prisma db push --skip-generate --accept-data-loss", {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "inherit",
  });
});

after(async () => {
  const { unlink } = await import("fs/promises");
  await unlink("prisma/invoice-test.db").catch(() => undefined);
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

  it("requires extra fields for 专用发票", () => {
    assert.throws(
      () =>
        validateInvoiceProfile({
          title: "中南大学",
          taxId: "12430000444920070C",
          invoiceType: "vat_special",
          email: "finance@csu.edu.cn",
        }),
      InvoiceError,
    );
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

describe("invoice requests vs recharge orders", () => {
  it("cannot invoice more than paid, cannot double-invoice the same amount, rejected frees quota", async () => {
    const { recharge } = await import("../src/lib/billing/wallet");
    const { submitInvoiceRequest, fulfillInvoiceRequest, listInvoiceDashboard, upsertInvoiceProfile } =
      await import("../src/lib/billing/invoice");
    const prisma = new PrismaClient();
    const uid = "u-inv-a";
    const other = "u-inv-b";
    await createUser(prisma, uid, "13900001001");
    await createUser(prisma, other, "13900001002");

    await recharge(uid, 10000, "测试充值 100");
    await recharge(other, 8000, "他人充值");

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

  it("one request can cover multiple completed recharge orders", async () => {
    const { recharge } = await import("../src/lib/billing/wallet");
    const { submitInvoiceRequest, upsertInvoiceProfile, listInvoiceDashboard } = await import(
      "../src/lib/billing/invoice"
    );
    const prisma = new PrismaClient();
    const uid = "u-inv-multi";
    await createUser(prisma, uid, "13900001003");
    await recharge(uid, 3000, "a");
    await recharge(uid, 7000, "b");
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
