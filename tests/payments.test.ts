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

before(() => {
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
