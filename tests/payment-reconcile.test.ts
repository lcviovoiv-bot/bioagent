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

describe("channel callback credits Go once and ops can see the Prisma order", () => {
  it("notify is idempotent, records the Go ledger id, and reconciliation matches", async () => {
    type Row = { ledgerId: string; amountFen: number };
    const credits = new Map<string, Row>();
    let available = 5000;
    let failCredit = false;
    const hits: string[] = [];
    const server = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      const body = Buffer.concat(chunks).toString("utf8");
      const url = req.url || "";
      hits.push(`${req.method} ${url}`);
      const posted = body ? (JSON.parse(body) as { idempotencyKey?: string; amountFen?: number; phone?: string }) : {};
      if (url === "/v1/internal/wallet/credit" && req.method === "POST") {
        if (failCredit) {
          res.writeHead(500, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: "control_error" }));
          return;
        }
        const key = posted.idempotencyKey || "";
        const existing = credits.get(key);
        if (existing) {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              userId: "go-user",
              availableFen: available,
              frozenFen: 0,
              alreadyCredited: true,
              ledgerId: existing.ledgerId,
              ledgerAmountFen: existing.amountFen,
            }),
          );
          return;
        }
        const amount = posted.amountFen || 0;
        available += amount;
        const row = { ledgerId: `led_${credits.size + 1}`, amountFen: amount };
        credits.set(key, row);
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            userId: "go-user",
            availableFen: available,
            frozenFen: 0,
            ledgerId: row.ledgerId,
            ledgerAmountFen: row.amountFen,
          }),
        );
        return;
      }
      if (url === "/v1/internal/wallet/credit/lookup" && req.method === "POST") {
        const row = credits.get(posted.idempotencyKey || "");
        res.writeHead(200, { "content-type": "application/json" });
        res.end(row ? JSON.stringify({ found: true, ledgerId: row.ledgerId, amountFen: row.amountFen }) : JSON.stringify({ found: false }));
        return;
      }
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "not found" }));
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const addr = server.address();
    const port = addr && typeof addr === "object" ? addr.port : 0;
    const prevUrl = process.env.BIOGENIUS_CONTROL_URL;
    const prevFlag = process.env.BIOGENIUS_CONTROL_PROXY;
    const prevService = process.env.BIOGENIUS_CONTROL_SERVICE_TOKEN;
    process.env.BIOGENIUS_CONTROL_URL = `http://127.0.0.1:${port}`;
    process.env.BIOGENIUS_CONTROL_PROXY = "1";
    process.env.BIOGENIUS_CONTROL_SERVICE_TOKEN = "svc-pay";
    try {
      const { createAdminSession, hashPassword, OPS_COOKIE } = await import("../src/lib/auth");
      const { createPaymentOrder } = await import("../src/lib/payments/orders");
      const { sandboxNotifySignature } = await import("../src/lib/payments/notify");
      const { POST } = await import("../src/app/api/payments/notify/[channel]/route");
      const { GET } = await import("../src/app/api/ops/payments/reconciliation/route");
      const prisma = newPrismaClient();
      const admin = await prisma.adminUser.create({
        data: { username: `ops-pay-${Date.now()}`, passwordHash: hashPassword("admin123"), role: "super" },
      });
      const adminToken = await createAdminSession(admin.id);
      const headers = { cookie: `${OPS_COOKIE}=${adminToken}` };

      const anon = await GET(new Request("http://localhost/api/ops/payments/reconciliation"));
      assert.equal(anon.status, 401);

      const uid = "u-reconcile";
      await prisma.user.create({
        data: {
          id: uid,
          nickname: "rec",
          orgName: "x",
          phone: "13900000049",
          wallet: { create: { availableFen: 80, frozenFen: 4 } },
        },
      });
      const { order } = await createPaymentOrder({ userId: uid, channel: "wechat", amountFen: 2000 });
      const ts = Date.now();
      const sig = sandboxNotifySignature({ orderId: order.id, amountFen: 2000, channel: "wechat", ts });
      const payload = JSON.stringify({ orderId: order.id, amountFen: 2000, ts, sig });
      const notify = () =>
        POST(new Request("http://localhost/api/payments/notify/wechat", { method: "POST", headers: { "content-type": "application/json" }, body: payload }), {
          params: Promise.resolve({ channel: "wechat" }),
        });

      const first = await notify();
      assert.equal(first.status, 200, await first.clone().text());
      const second = await notify();
      assert.equal(second.status, 200);
      assert.equal(hits.filter((h) => h.includes("/v1/internal/wallet/credit") && !h.includes("lookup")).length, 1);
      assert.equal(available, 7000);
      const wallet = await prisma.userWallet.findUniqueOrThrow({ where: { userId: uid } });
      assert.equal(wallet.availableFen, 80);
      assert.equal(wallet.frozenFen, 4);
      const paid = await prisma.paymentOrder.findUniqueOrThrow({ where: { id: order.id } });
      assert.equal(paid.status, "paid");
      assert.equal(paid.controlCreditStatus, "credited");
      assert.equal(paid.controlLedgerId, "led_1");
      assert.equal(paid.controlCreditKey, `payment:${order.id}`);

      const { order: replay } = await createPaymentOrder({ userId: uid, channel: "wechat", amountFen: 2000 });
      credits.set(`payment:${replay.id}`, { ledgerId: "led_replay", amountFen: 2000 });
      available += 2000;
      const replayTs = Date.now();
      const replaySig = sandboxNotifySignature({ orderId: replay.id, amountFen: 2000, channel: "wechat", ts: replayTs });
      const replayRes = await POST(
        new Request("http://localhost/api/payments/notify/wechat", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ orderId: replay.id, amountFen: 2000, ts: replayTs, sig: replaySig }),
        }),
        { params: Promise.resolve({ channel: "wechat" }) },
      );
      assert.equal(replayRes.status, 200, await replayRes.clone().text());
      assert.equal(available, 9000);
      const replayOrder = await prisma.paymentOrder.findUniqueOrThrow({ where: { id: replay.id } });
      assert.equal(replayOrder.status, "paid");
      assert.equal(replayOrder.controlCreditStatus, "credited");
      assert.equal(replayOrder.controlLedgerId, "led_replay");
      const rechargeRows = await prisma.rechargeOrder.count({ where: { userId: uid, amountFen: 2000 } });
      assert.equal(rechargeRows, 2);

      const reportRes = await GET(new Request("http://localhost/api/ops/payments/reconciliation", { headers }));
      assert.equal(reportRes.status, 200, await reportRes.clone().text());
      const report = (await reportRes.json()) as {
        proxy: boolean;
        summary: { unchecked: number };
        orders: { orderId: string; alignment: string; go: string; controlCreditStatus: string }[];
      };
      assert.equal(report.proxy, true);
      const aligned = report.orders.find((row) => row.orderId === order.id);
      assert.equal(aligned?.alignment, "unchecked");
      assert.equal(aligned?.go, "unknown");
      assert.equal(report.orders.find((row) => row.orderId === replay.id)?.alignment, "unchecked");
      assert.ok((report.summary.unchecked || 0) >= 2);

      const ghost = await prisma.paymentOrder.create({
        data: {
          id: "pay_ghost",
          userId: uid,
          channel: "alipay",
          amountFen: 3000,
          status: "paid",
          controlCreditStatus: "credited",
          controlLedgerId: "led_missing",
          controlCreditKey: "payment:pay_ghost",
        },
      });
      const mismatchRes = await GET(new Request("http://localhost/api/ops/payments/reconciliation", { headers }));
      const mismatch = (await mismatchRes.json()) as { orders: { orderId: string; alignment: string }[] };
      assert.equal(mismatch.orders.find((row) => row.orderId === ghost.id)?.alignment, "unchecked");

      failCredit = true;
      const { order: broken } = await createPaymentOrder({ userId: uid, channel: "alipay", amountFen: 1100 });
      const brokenTs = Date.now();
      const brokenSig = sandboxNotifySignature({ orderId: broken.id, amountFen: 1100, channel: "alipay", ts: brokenTs });
      const brokenRes = await POST(
        new Request("http://localhost/api/payments/notify/alipay", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ orderId: broken.id, amountFen: 1100, ts: brokenTs, sig: brokenSig }),
        }),
        { params: Promise.resolve({ channel: "alipay" }) },
      );
      assert.equal(brokenRes.status, 500);
      const brokenOrder = await prisma.paymentOrder.findUniqueOrThrow({ where: { id: broken.id } });
      assert.equal(brokenOrder.status, "pending");
      assert.equal(brokenOrder.controlCreditStatus, "failed");
      const walletAfterFail = await prisma.userWallet.findUniqueOrThrow({ where: { userId: uid } });
      assert.equal(walletAfterFail.availableFen, 80);
      const failedRes = await GET(new Request("http://localhost/api/ops/payments/reconciliation", { headers }));
      const failedBody = (await failedRes.json()) as { orders: { orderId: string; alignment: string }[] };
      assert.equal(failedBody.orders.find((row) => row.orderId === broken.id)?.alignment, "unchecked");

      process.env.BIOGENIUS_CONTROL_PROXY = "0";
      await prisma.paymentOrder.create({
        data: {
          id: "pay_local",
          userId: uid,
          channel: "wechat",
          amountFen: 400,
          status: "paid",
          controlCreditStatus: "none",
        },
      });
      const localRes = await GET(new Request("http://localhost/api/ops/payments/reconciliation", { headers }));
      const localBody = (await localRes.json()) as { proxy: boolean; orders: { orderId: string; alignment: string }[] };
      assert.equal(localBody.proxy, false);
      assert.equal(localBody.orders.find((row) => row.orderId === "pay_local")?.alignment, "unchecked");
      await prisma.$disconnect();
    } finally {
      if (prevUrl === undefined) delete process.env.BIOGENIUS_CONTROL_URL;
      else process.env.BIOGENIUS_CONTROL_URL = prevUrl;
      if (prevFlag === undefined) delete process.env.BIOGENIUS_CONTROL_PROXY;
      else process.env.BIOGENIUS_CONTROL_PROXY = prevFlag;
      if (prevService === undefined) delete process.env.BIOGENIUS_CONTROL_SERVICE_TOKEN;
      else process.env.BIOGENIUS_CONTROL_SERVICE_TOKEN = prevService;
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    }
  });
});
