import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { execSync } from "child_process";
import { createAdminSession, createUserSession, hashPassword, OPS_COOKIE } from "../src/lib/auth";
import { GET as listCustomers } from "../src/app/api/ops/customers/route";
import { GET as getCustomer } from "../src/app/api/ops/customers/[id]/route";
import { GET as getOrders } from "../src/app/api/ops/customers/[id]/orders/route";
import { POST as adjustWallet } from "../src/app/api/ops/customers/[id]/wallet/route";

const dbUrl = "file:./ops-customers.db";
process.env.DATABASE_URL = dbUrl;

before(async () => {
  // Remove leftovers from a prior crashed run so `db push` always starts from
  // an empty database (Windows may keep the file locked by a lingering
  // Prisma engine; unlink failures are ignored on purpose).
  const { rm } = await import("fs/promises");
  await rm("prisma/ops-customers.db", { force: true }).catch(() => undefined);
  await rm("prisma/ops-customers.db-journal", { force: true }).catch(() => undefined);
  execSync("npx prisma db push --skip-generate --accept-data-loss", {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "inherit",
  });
});

after(async () => {
  const { unlink } = await import("fs/promises");
  await unlink("prisma/ops-customers.db").catch(() => undefined);
});

async function seedAdminAndUser() {
  const prisma = new PrismaClient();
  const admin = await prisma.adminUser.create({
    data: {
      username: `ops-cust-${Date.now()}`,
      passwordHash: hashPassword("admin123"),
      role: "super",
    },
  });
  const uid = `cust-${Date.now()}`;
  await prisma.user.create({
    data: {
      id: uid,
      nickname: "测试客户甲",
      orgName: "测试生物所",
      contactName: "甲",
      phone: "13900009901",
      wallet: { create: { availableFen: 5000, frozenFen: 0 } },
    },
  });
  await prisma.paymentOrder.create({
    data: {
      id: `pay-${uid}`,
      userId: uid,
      channel: "sandbox",
      amountFen: 1000,
      status: "paid",
      note: "测试支付",
    },
  });
  await prisma.rechargeOrder.create({
    data: {
      userId: uid,
      amountFen: 2000,
      status: "completed",
      note: "测试充值",
      paidAt: new Date(),
    },
  });
  const adminToken = await createAdminSession(admin.id);
  return { prisma, admin, uid, adminToken };
}

describe("ops customer admin", () => {
  it("rejects user session on customer list", async () => {
    const prisma = new PrismaClient();
    const uid = `probe-${Date.now()}`;
    await prisma.user.create({
      data: {
        id: uid,
        nickname: "p",
        orgName: "x",
        phone: "13900009911",
        wallet: { create: { availableFen: 100, frozenFen: 0 } },
      },
    });
    const token = await createUserSession(uid);
    const res = await listCustomers(
      new Request("http://localhost/api/ops/customers", {
        headers: { "x-auth-token": token },
      }),
    );
    assert.equal(res.status, 403);
    await prisma.$disconnect();
  });

  it("lists and details customer with wallet and orders", async () => {
    const { prisma, uid, adminToken } = await seedAdminAndUser();
    const listRes = await listCustomers(
      new Request("http://localhost/api/ops/customers?q=13900009901", {
        headers: { cookie: `${OPS_COOKIE}=${adminToken}` },
      }),
    );
    assert.equal(listRes.status, 200);
    const listJson = await listRes.json();
    assert.ok(listJson.users.some((u: { id: string }) => u.id === uid));

    const detailRes = await getCustomer(
      new Request(`http://localhost/api/ops/customers/${uid}`, {
        headers: { cookie: `${OPS_COOKIE}=${adminToken}` },
      }),
      { params: Promise.resolve({ id: uid }) },
    );
    assert.equal(detailRes.status, 200);
    const detail = await detailRes.json();
    assert.equal(detail.user.phone, "13900009901");
    assert.equal(detail.user.wallet.availableFen, 5000);
    assert.equal(detail.payments.length, 1);
    assert.equal(detail.rechargeOrders.length, 1);

    const ordersRes = await getOrders(
      new Request(`http://localhost/api/ops/customers/${uid}/orders?kind=payment`, {
        headers: { cookie: `${OPS_COOKIE}=${adminToken}` },
      }),
      { params: Promise.resolve({ id: uid }) },
    );
    assert.equal(ordersRes.status, 200);
    const orders = await ordersRes.json();
    assert.equal(orders.payments.length, 1);
    assert.equal(orders.rechargeOrders.length, 0);
    await prisma.$disconnect();
  });

  it("ops wallet adjust writes ledger and audit without recharge order", async () => {
    const { prisma, uid, adminToken, admin } = await seedAdminAndUser();
    const res = await adjustWallet(
      new Request(`http://localhost/api/ops/customers/${uid}/wallet`, {
        method: "POST",
        headers: {
          cookie: `${OPS_COOKIE}=${adminToken}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ credits: 12.5, note: "客服补偿" }),
      }),
      { params: Promise.resolve({ id: uid }) },
    );
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.wallet.availableFen, 6250);
    assert.equal(json.ledger.kind, "ops_adjust");

    const rechargeCount = await prisma.rechargeOrder.count({ where: { userId: uid } });
    assert.equal(rechargeCount, 1);

    const audit = await prisma.opsAudit.findFirst({
      where: { adminUserId: admin.id, action: "wallet_ops_adjust", targetUserId: uid },
    });
    assert.ok(audit);
    assert.match(audit!.note, /客服补偿/);
    await prisma.$disconnect();
  });
});
