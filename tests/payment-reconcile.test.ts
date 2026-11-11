import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { execFileSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createServer } from "node:http";
import { once } from "node:events";

const dbDir = mkdtempSync(join(tmpdir(), "biogenius-pay-reconcile-"));
const dbFile = join(dbDir, "pay-reconcile.db");
const dbUrl = `file:${dbFile.replaceAll("\\", "/")}`;
process.env.DATABASE_URL = dbUrl;
process.env.PAYMENT_SANDBOX = "1";
const prismaClients = new Set<PrismaClient>();
function newPrismaClient(): PrismaClient {
  const prisma = new PrismaClient();
  prismaClients.add(prisma);
  return prisma;
}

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
  for (const prisma of prismaClients) await prisma.$disconnect().catch(() => undefined);
  await (await import("../src/lib/db")).prisma.$disconnect().catch(() => undefined);
  const { rm } = await import("node:fs/promises");
  await rm(dbDir, { recursive: true, force: true });
});

describe("payment credit alignment rules", () => {
  it("keeps historical ownership unverified without authoritative receipts", async () => {
    const { classifyPaymentCredit } = await import("../src/lib/payments/reconcile");
    assert.equal(
      classifyPaymentCredit({ proxy: true, prismaStatus: "paid", controlCreditStatus: "credited", go: "credited" }).alignment,
      "unchecked",
    );
    assert.equal(
      classifyPaymentCredit({ proxy: true, prismaStatus: "pending", controlCreditStatus: "none", go: "credited" }).alignment,
      "unchecked",
    );
    assert.equal(
      classifyPaymentCredit({ proxy: true, prismaStatus: "paid", controlCreditStatus: "credited", go: "missing" }).alignment,
      "unchecked",
    );
    assert.equal(
      classifyPaymentCredit({ proxy: true, prismaStatus: "pending", controlCreditStatus: "failed", go: "missing" }).alignment,
      "unchecked",
    );
    assert.equal(
      classifyPaymentCredit({ proxy: false, prismaStatus: "paid", controlCreditStatus: "none", go: "unknown" }).alignment,
      "unchecked",
    );
  });
});

it("refuses unbound control orders and reports historical credits as unchecked", async (t) => {
  const hits: string[] = [];
  const server = createServer((req, res) => {
    hits.push(req.url ?? "");
    res.writeHead(404).end();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const env = {
    BIOGENIUS_CONTROL_URL: `http://127.0.0.1:${address.port}`,
    BIOGENIUS_CONTROL_PROXY: "1",
    BIOGENIUS_CONTROL_SERVICE_TOKEN: "svc-pay",
  };
  const previous = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
  Object.assign(process.env, env);
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  const { createAdminSession, hashPassword, OPS_COOKIE } = await import("../src/lib/auth");
  const { createPaymentOrder } = await import("../src/lib/payments/orders");
  const { GET } = await import("../src/app/api/ops/payments/reconciliation/route");
  const prisma = newPrismaClient();
  const uid = "u-reconcile";
  await prisma.user.create({ data: {
    id: uid, nickname: "rec", orgName: "x", phone: "13900000049",
    wallet: { create: { availableFen: 80, frozenFen: 4 } },
  } });
  await assert.rejects(
    createPaymentOrder({ userId: uid, channel: "wechat", amountFen: 2000 }),
    /control_payment_recipient_binding_unavailable/,
  );
  assert.equal(await prisma.paymentOrder.count({ where: { userId: uid } }), 0);
  const wallet = await prisma.userWallet.findUniqueOrThrow({ where: { userId: uid } });
  assert.equal(wallet.availableFen, 80);
  assert.equal(wallet.frozenFen, 4);
  assert.deepEqual(hits, []);

  const historical = await prisma.paymentOrder.create({ data: {
    id: "pay_historical_reconcile", userId: uid, channel: "alipay", amountFen: 3000, status: "paid",
    controlCreditStatus: "credited", controlLedgerId: "led_historical",
  } });
  const url = "http://localhost/api/ops/payments/reconciliation";
  assert.equal((await GET(new Request(url))).status, 401);
  const admin = await prisma.adminUser.create({ data: {
    username: "ops-pay-reconcile", passwordHash: hashPassword("admin123"), role: "super",
  } });
  const token = await createAdminSession(admin.id);
  const response = await GET(new Request(url, { headers: { cookie: `${OPS_COOKIE}=${token}` } }));
  assert.equal(response.status, 200);
  const report = await response.json() as {
    proxy: boolean;
    orders: { orderId: string; alignment: string; go: string }[];
  };
  assert.equal(report.proxy, true);
  const order = report.orders.find(row => row.orderId === historical.id);
  assert.equal(order?.alignment, "unchecked");
  assert.equal(order?.go, "unknown");
  assert.deepEqual(hits, []);
});
