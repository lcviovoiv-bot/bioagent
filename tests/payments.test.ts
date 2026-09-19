import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { execSync } from "child_process";
import {
  CHANNEL_PLAN,
  isPaymentChannel,
  normalizeInstrument,
  UNIONPAY_MULTI_INSTRUMENT,
} from "../src/lib/payments/catalog";

const dbUrl = "file:./pay-test.db";
process.env.DATABASE_URL = dbUrl;
process.env.PAYMENT_SANDBOX = "1";

before(async () => {
  // Explicit cleanup: a Windows-locked unlink in a previous run leaks rows
  // into the next run as unique-constraint failures. Always start empty.
  const { rm } = await import("fs/promises");
  await rm("prisma/pay-test.db", { force: true }).catch(() => undefined);
  await rm("prisma/pay-test.db-journal", { force: true }).catch(() => undefined);
  execSync("npx prisma db push --skip-generate --accept-data-loss", {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "inherit",
  });
});

after(async () => {
  const { unlink } = await import("fs/promises");
  await unlink("prisma/pay-test.db").catch(() => undefined);
});

describe("payment catalog", () => {
  it("covers wechat alipay wecom unionpay", () => {
    assert.equal(isPaymentChannel("wechat"), true);
    assert.equal(isPaymentChannel("alipay"), true);
    assert.equal(isPaymentChannel("wecom"), true);
    assert.equal(isPaymentChannel("unionpay"), true);
    assert.equal(CHANNEL_PLAN.wecom.notifyPath, CHANNEL_PLAN.wechat.notifyPath);
    assert.equal(UNIONPAY_MULTI_INSTRUMENT.merchantIntegrations, 1);
  });

  it("unionpay instruments stay on one channel", () => {
    assert.equal(normalizeInstrument("unionpay", "official"), "official");
    assert.equal(normalizeInstrument("unionpay", "debit"), "debit");
    assert.equal(normalizeInstrument("wechat", "credit"), "default");
  });
});

describe("payment order sandbox credit", () => {
  it("credits wallet once and is idempotent", async () => {
    const { createPaymentOrder, completeSandboxPayment } = await import("../src/lib/payments/orders");
    const prisma = new PrismaClient();
    const uid = "u-pay";
    await prisma.user.create({
      data: {
        id: uid,
        nickname: "pay",
        orgName: "x",
        phone: "13900000009",
        wallet: { create: { availableFen: 200, frozenFen: 0 } },
      },
    });
    const { order } = await createPaymentOrder({
      userId: uid,
      channel: "unionpay",
      instrument: "official",
      amountFen: 10000,
    });
    assert.equal(order.status, "pending");
    const first = await completeSandboxPayment({ userId: uid, orderId: order.id });
    assert.equal(first.alreadyPaid, false);
    assert.equal(first.wallet.availableFen, 10200);
    const second = await completeSandboxPayment({ userId: uid, orderId: order.id });
    assert.equal(second.alreadyPaid, true);
    const wallet = await prisma.userWallet.findUniqueOrThrow({ where: { userId: uid } });
    assert.equal(wallet.availableFen, 10200);
    const ledgers = await prisma.walletLedger.findMany({ where: { userId: uid, kind: "recharge" } });
    assert.equal(ledgers.length, 1);
    await prisma.$disconnect();
  });
});

describe("production notify", () => {
  it("rejects unsigned callbacks", async () => {
    const { POST } = await import("../src/app/api/payments/notify/[channel]/route");
    const res = await POST(
      new Request("http://localhost/api/payments/notify/wechat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ orderId: "pay_nope", amountFen: 100, ts: 1 }),
      }),
      { params: Promise.resolve({ channel: "wechat" }) },
    );
    assert.ok(res.status === 401 || res.status === 400);
    assert.notEqual(res.status, 501);
  });

  it("credits wallet after sandbox HMAC and is idempotent", async () => {
    const { createPaymentOrder } = await import("../src/lib/payments/orders");
    const { sandboxNotifySignature } = await import("../src/lib/payments/notify");
    const { POST } = await import("../src/app/api/payments/notify/[channel]/route");
    const prisma = new PrismaClient();
    const uid = "u-pay-notify";
    await prisma.user.create({
      data: {
        id: uid,
        nickname: "payn",
        orgName: "x",
        phone: "13900000019",
        wallet: { create: { availableFen: 50, frozenFen: 0 } },
      },
    });
    const { order } = await createPaymentOrder({
      userId: uid,
      channel: "wechat",
      amountFen: 2000,
    });
    const ts = Date.now();
    const sig = sandboxNotifySignature({
      orderId: order.id,
      amountFen: 2000,
      channel: "wechat",
      ts,
    });
    const res = await POST(
      new Request("http://localhost/api/payments/notify/wechat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ orderId: order.id, amountFen: 2000, ts, sig }),
      }),
      { params: Promise.resolve({ channel: "wechat" }) },
    );
    assert.equal(res.status, 200, await res.clone().text());
    const again = await POST(
      new Request("http://localhost/api/payments/notify/wechat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ orderId: order.id, amountFen: 2000, ts, sig }),
      }),
      { params: Promise.resolve({ channel: "wechat" }) },
    );
    assert.equal(again.status, 200);
    const wallet = await prisma.userWallet.findUniqueOrThrow({ where: { userId: uid } });
    assert.equal(wallet.availableFen, 2050);
    const paid = await prisma.paymentOrder.findUniqueOrThrow({ where: { id: order.id } });
    assert.equal(paid.status, "paid");
    await prisma.$disconnect();
  });
});
