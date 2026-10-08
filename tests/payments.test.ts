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

  it("rejects live UnionPay that only carries a sandbox HMAC", async () => {
    const prevSandbox = process.env.PAYMENT_SANDBOX;
    const prevLive = process.env.LIVE_PAYMENTS;
    process.env.PAYMENT_SANDBOX = "0";
    process.env.LIVE_PAYMENTS = "1";
    process.env.UNIONPAY_MERCHANT_ID ||= "merchant";
    process.env.UNIONPAY_CERT_ID ||= "cert";
    process.env.UNIONPAY_SIGN_CERT ||= "sign";
    process.env.UNIONPAY_ENCRYPT_CERT ||= "encrypt-not-a-real-key";
    try {
      const { sandboxNotifySignature, verifyPaymentNotify } = await import("../src/lib/payments/notify");
      const ts = String(Date.now());
      const orderId = "pay_union_forge";
      const amountFen = 1000;
      const sig = sandboxNotifySignature({ orderId, amountFen, channel: "unionpay", ts });
      await assert.rejects(
        () =>
          verifyPaymentNotify({
            channel: "unionpay",
            headers: new Headers({ "content-type": "application/json" }),
            rawBody: JSON.stringify({
              orderId,
              amountFen,
              txnAmt: amountFen,
              txnTime: ts,
              signature: sig,
            }),
          }),
        (e: unknown) =>
          e instanceof Error && /unionpay signature mismatch|PAYMENT_NOTIFY_SECRET|未配置/.test(e.message),
      );
    } finally {
      process.env.PAYMENT_SANDBOX = prevSandbox;
      process.env.LIVE_PAYMENTS = prevLive;
    }
  });

  it("refuses a missing notify secret outside test mode", async () => {
    const prevSecret = process.env.PAYMENT_NOTIFY_SECRET;
    const prevUpload = process.env.OBJECT_STORE_UPLOAD_SECRET;
    const prevTest = process.env.BIOGENIUS_TEST_MODE;
    const prevNode = process.env.NODE_ENV;
    delete process.env.PAYMENT_NOTIFY_SECRET;
    delete process.env.OBJECT_STORE_UPLOAD_SECRET;
    process.env.BIOGENIUS_TEST_MODE = "0";
    process.env.NODE_ENV = "production";
    try {
      const { notifySecret } = await import("../src/lib/payments/notify");
      assert.throws(() => notifySecret(), /PAYMENT_NOTIFY_SECRET/);
    } finally {
      if (prevSecret === undefined) delete process.env.PAYMENT_NOTIFY_SECRET;
      else process.env.PAYMENT_NOTIFY_SECRET = prevSecret;
      if (prevUpload === undefined) delete process.env.OBJECT_STORE_UPLOAD_SECRET;
      else process.env.OBJECT_STORE_UPLOAD_SECRET = prevUpload;
      process.env.BIOGENIUS_TEST_MODE = prevTest;
      process.env.NODE_ENV = prevNode;
    }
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

describe("control proxy credits Go and leaves Prisma wallet alone", () => {
  it("sandbox complete posts idempotent recharge and does not mutate Prisma balances", async () => {
    const { createServer } = await import("node:http");
    const { once } = await import("node:events");
    const hits: { url: string; body: string; cookie: string }[] = [];
    const server = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      const body = Buffer.concat(chunks).toString("utf8");
      const url = req.url || "";
      hits.push({ url, body, cookie: req.headers.cookie || "" });
      const token = /(?:^|;\s*)zs_session=([^;]+)/.exec(req.headers.cookie || "");
      if (!token) {
        res.writeHead(401, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "unauthorized" }));
        return;
      }
      if (url === "/v1/me") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ user: { id: "go-user", phone: "13900000029", displayName: "go" } }));
        return;
      }
      if (url === "/v1/wallet" && req.method === "GET") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ userId: "go-user", availableFen: 8800, frozenFen: 0, updatedAt: "2026-09-22T00:00:00Z" }));
        return;
      }
      if (url === "/v1/wallet/recharge") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ userId: "go-user", availableFen: 8800, frozenFen: 0, updatedAt: "2026-09-22T00:00:00Z" }));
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
    process.env.BIOGENIUS_CONTROL_URL = `http://127.0.0.1:${port}`;
    process.env.BIOGENIUS_CONTROL_PROXY = "1";
    try {
      const { createPaymentOrder } = await import("../src/lib/payments/orders");
      const { POST } = await import("../src/app/api/payments/[id]/complete/route");
      const prisma = new PrismaClient();
      const uid = "u-pay-control";
      await prisma.user.create({
        data: {
          id: uid,
          nickname: "ctl",
          orgName: "x",
          phone: "13900000029",
          wallet: { create: { availableFen: 300, frozenFen: 12 } },
        },
      });
      const { order } = await createPaymentOrder({ userId: uid, channel: "alipay", amountFen: 1500 });
      const res = await POST(
        new Request(`http://localhost/api/payments/${order.id}/complete`, {
          method: "POST",
          headers: { cookie: "zs_session=go-sess" },
        }),
        { params: Promise.resolve({ id: order.id }) },
      );
      assert.equal(res.status, 200, await res.clone().text());
      const body = (await res.json()) as { alreadyPaid: boolean; wallet: { availableFen: number }; order: { status: string } };
      assert.equal(body.alreadyPaid, false);
      assert.equal(body.order.status, "paid");
      assert.equal(body.wallet.availableFen, 8800);
      const wallet = await prisma.userWallet.findUniqueOrThrow({ where: { userId: uid } });
      assert.equal(wallet.availableFen, 300);
      assert.equal(wallet.frozenFen, 12);
      const ledgers = await prisma.walletLedger.count({ where: { userId: uid } });
      assert.equal(ledgers, 0);
      const recharge = await prisma.rechargeOrder.count({ where: { userId: uid } });
      assert.equal(recharge, 1);
      assert.equal(hits.filter((h) => h.url === "/v1/wallet/recharge").length, 1);
      const posted = JSON.parse(hits.find((h) => h.url === "/v1/wallet/recharge")?.body || "{}") as {
        idempotencyKey?: string;
        amountFen?: number;
      };
      assert.equal(posted.amountFen, 1500);
      assert.equal(posted.idempotencyKey, `payment:${order.id}`);
      assert.match(hits.find((h) => h.url === "/v1/wallet/recharge")?.cookie || "", /zs_session=go-sess/);

      const again = await POST(
        new Request(`http://localhost/api/payments/${order.id}/complete`, {
          method: "POST",
          headers: { cookie: "zs_session=go-sess" },
        }),
        { params: Promise.resolve({ id: order.id }) },
      );
      assert.equal(again.status, 200);
      const againBody = (await again.json()) as { alreadyPaid: boolean };
      assert.equal(againBody.alreadyPaid, true);
      assert.equal(hits.filter((h) => h.url === "/v1/wallet/recharge").length, 1);
      const wallet2 = await prisma.userWallet.findUniqueOrThrow({ where: { userId: uid } });
      assert.equal(wallet2.availableFen, 300);
      await prisma.$disconnect();
    } finally {
      if (prevUrl === undefined) delete process.env.BIOGENIUS_CONTROL_URL;
      else process.env.BIOGENIUS_CONTROL_URL = prevUrl;
      if (prevFlag === undefined) delete process.env.BIOGENIUS_CONTROL_PROXY;
      else process.env.BIOGENIUS_CONTROL_PROXY = prevFlag;
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    }
  });

  it("notify credits Go by phone and does not mutate Prisma balances", async () => {
    const { createServer } = await import("node:http");
    const { once } = await import("node:events");
    const hits: { url: string; service: string; body: string }[] = [];
    const server = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      const body = Buffer.concat(chunks).toString("utf8");
      hits.push({
        url: req.url || "",
        service: String(req.headers["x-biogenius-service-token"] || ""),
        body,
      });
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ userId: "go-user", availableFen: 4200, frozenFen: 0, updatedAt: "2026-09-22T00:00:00Z" }));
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
    process.env.BIOGENIUS_CONTROL_SERVICE_TOKEN = "svc-test";
    try {
      const { createPaymentOrder } = await import("../src/lib/payments/orders");
      const { sandboxNotifySignature } = await import("../src/lib/payments/notify");
      const { POST } = await import("../src/app/api/payments/notify/[channel]/route");
      const prisma = new PrismaClient();
      const uid = "u-pay-notify-control";
      await prisma.user.create({
        data: {
          id: uid,
          nickname: "ntf",
          orgName: "x",
          phone: "13900000039",
          wallet: { create: { availableFen: 80, frozenFen: 4 } },
        },
      });
      const { order } = await createPaymentOrder({ userId: uid, channel: "wechat", amountFen: 2000 });
      const ts = Date.now();
      const sig = sandboxNotifySignature({ orderId: order.id, amountFen: 2000, channel: "wechat", ts });
      const res = await POST(
        new Request("http://localhost/api/payments/notify/wechat", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ orderId: order.id, amountFen: 2000, ts, sig }),
        }),
        { params: Promise.resolve({ channel: "wechat" }) },
      );
      assert.equal(res.status, 200, await res.clone().text());
      const wallet = await prisma.userWallet.findUniqueOrThrow({ where: { userId: uid } });
      assert.equal(wallet.availableFen, 80);
      assert.equal(wallet.frozenFen, 4);
      assert.equal(await prisma.walletLedger.count({ where: { userId: uid } }), 0);
      assert.equal(hits.length, 1);
      assert.equal(hits[0].url, "/v1/internal/wallet/credit");
      assert.equal(hits[0].service, "svc-test");
      const posted = JSON.parse(hits[0].body) as { phone?: string; idempotencyKey?: string; amountFen?: number };
      assert.equal(posted.phone, "13900000039");
      assert.equal(posted.amountFen, 2000);
      assert.equal(posted.idempotencyKey, `payment:${order.id}`);
      const paid = await prisma.paymentOrder.findUniqueOrThrow({ where: { id: order.id } });
      assert.equal(paid.status, "paid");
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
