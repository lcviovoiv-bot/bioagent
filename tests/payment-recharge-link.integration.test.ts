import { after, before, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const dbDir = mkdtempSync(join(tmpdir(), "biogenius-payment-recharge-link-"));
const dbFile = join(dbDir, "payment-recharge-link.db");
const dbUrl = `file:${dbFile.replaceAll("\\", "/")}`;
process.env.DATABASE_URL = dbUrl;
process.env.PAYMENT_SANDBOX = "1";
let prisma: typeof import("../src/lib/db").prisma;

before(async () => {
  const sqlite = new DatabaseSync(dbFile);
  sqlite.exec("PRAGMA user_version=0");
  sqlite.close();
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate", "--accept-data-loss"], {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "inherit",
  });
  const migrationDb = new DatabaseSync(dbFile);
  const { migrateControlOrders } = await import("../scripts/control-order-migration.mjs");
  migrateControlOrders(migrationDb);
  const paymentDdl = JSON.parse((await import("node:fs")).readFileSync(resolve("src/lib/payments/migration-ddl.json"), "utf8")) as { triggers: Record<string, string> };
  for (const [name, sql] of Object.entries(paymentDdl.triggers)) {
    migrationDb.exec(`DROP TRIGGER IF EXISTS "${name}"`);
    migrationDb.exec(sql);
  }
  migrationDb.close();
  prisma = (await import("../src/lib/db")).prisma;
});

after(async () => {
  await prisma?.$disconnect().catch(() => undefined);
  await prisma?.$disconnect().catch(() => undefined);
  const { rm } = await import("node:fs/promises");
  await rm(dbDir, { recursive: true, force: true });
});

it("local verified notify replay creates exactly one server-mapped test recharge", async () => {
  const userId = "user-local-notify";
  await prisma.user.create({
    data: {
      id: userId,
      nickname: "notify",
      orgName: "test",
      phone: "13900000001",
      wallet: { create: { availableFen: 0, frozenFen: 0 } },
    },
  });
  const orderId = "pay_local_notify_replay";
  await prisma.paymentOrder.create({
    data: {
      id: orderId,
      userId,
      channel: "wechat",
      amountFen: 1200,
      status: "pending",
      currency: "CNY",
      quoteVersion: "CNY_TOPUP_V1",
      paymentMode: "sandbox",
      walletAuthority: "local",
    },
  });

  const { creditVerifiedNotify } = await import("../src/lib/payments/notify");
  const { rechargeOrderIdForPaymentOrder } = await import("../src/lib/billing/payment-recharge-link");
  const verified = {
    orderId,
    amountFen: 1200,
    channel: "wechat" as const,
    providerOrderId: `sandbox_${orderId}`,
    mode: "sandbox" as const,
  };
  assert.equal((await creditVerifiedNotify(verified)).alreadyPaid, false);
  assert.equal((await creditVerifiedNotify(verified)).alreadyPaid, true);

  const linkedRecharge = await prisma.rechargeOrder.findUniqueOrThrow({
    where: { id: rechargeOrderIdForPaymentOrder(orderId) },
  });
  assert.equal(linkedRecharge.userId, userId);
  assert.equal(linkedRecharge.amountFen, 1200);
  assert.equal(linkedRecharge.status, "test");
  assert.equal(await prisma.rechargeOrder.count({ where: { id: linkedRecharge.id } }), 1);
  assert.equal(await prisma.userWallet.findUniqueOrThrow({ where: { userId } }).then((wallet) => wallet.availableFen), 1200);
});

it("sandbox checkout completion stays non-invoiceable and reuses its payment link on replay", async () => {
  const userId = "user-sandbox-complete";
  const orderId = "pay_sandbox_complete";
  await prisma.user.create({
    data: {
      id: userId,
      nickname: "sandbox",
      orgName: "test",
      phone: "13900000002",
      wallet: { create: { availableFen: 0, frozenFen: 0 } },
    },
  });
  await prisma.paymentOrder.create({
    data: {
      id: orderId,
      userId,
      channel: "wechat",
      amountFen: 1500,
      status: "pending",
      currency: "CNY",
      quoteVersion: "CNY_TOPUP_V1",
      paymentMode: "sandbox",
      walletAuthority: "local",
    },
  });

  const { completeSandboxPayment } = await import("../src/lib/payments/orders");
  const { rechargeOrderIdForPaymentOrder } = await import("../src/lib/billing/payment-recharge-link");
  assert.equal((await completeSandboxPayment({ userId, orderId })).alreadyPaid, false);
  assert.equal((await completeSandboxPayment({ userId, orderId })).alreadyPaid, true);
  const linkedRecharge = await prisma.rechargeOrder.findUniqueOrThrow({
    where: { id: rechargeOrderIdForPaymentOrder(orderId) },
  });
  assert.equal(linkedRecharge.status, "test");
  assert.equal(linkedRecharge.userId, userId);
  assert.equal(linkedRecharge.amountFen, 1500);
  assert.equal(await prisma.rechargeOrder.count({ where: { id: linkedRecharge.id } }), 1);
});
