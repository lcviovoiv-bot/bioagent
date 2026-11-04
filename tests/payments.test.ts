import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { execFileSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  CHANNEL_PLAN,
  isPaymentChannel,
  normalizeInstrument,
  UNIONPAY_MULTI_INSTRUMENT,
} from "../src/lib/payments/catalog";

const dbDir = mkdtempSync(join(tmpdir(), "biogenius-payments-"));
const dbFile = join(dbDir, "pay-test.db");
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
  // Every order/funds write now re-checks the control-order schema first, so a
  // schema built by `prisma db push` alone can never accept an order. Apply the
  // reviewed payment and control-order migrations (indexes, claims and their
  // triggers) exactly as deployment does instead of letting the writer fail
  // closed.
  const { migratePaymentOrders } = await import("../scripts/payment-migration.mjs");
  const { migrateControlOrders } = await import("../scripts/control-order-migration.mjs");
  const setup = new DatabaseSync(dbFile);
  try {
    migratePaymentOrders(setup);
    migrateControlOrders(setup);
  } finally {
    setup.close();
  }
});

after(async () => {
  for (const prisma of prismaClients) await prisma.$disconnect().catch(() => undefined);
  await (await import("../src/lib/db")).prisma.$disconnect().catch(() => undefined);
  const { rm } = await import("node:fs/promises");
  await rm(dbDir, { recursive: true, force: true });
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
    const prisma = newPrismaClient();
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
    const { rechargeOrderIdForPaymentOrder } = await import("../src/lib/billing/payment-recharge-link");
    const recharge = await prisma.rechargeOrder.findUniqueOrThrow({ where: { id: rechargeOrderIdForPaymentOrder(order.id) } });
    assert.equal(recharge.status, "test");
    assert.equal(recharge.userId, uid);
    assert.equal(recharge.amountFen, order.amountFen);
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
    const prisma = newPrismaClient();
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
    const { rechargeOrderIdForPaymentOrder } = await import("../src/lib/billing/payment-recharge-link");
    const linkedRecharge = await prisma.rechargeOrder.findUniqueOrThrow({ where: { id: rechargeOrderIdForPaymentOrder(order.id) } });
    assert.equal(linkedRecharge.status, "test");
    assert.equal(linkedRecharge.userId, uid);
    assert.equal(linkedRecharge.amountFen, order.amountFen);
    assert.equal(await prisma.rechargeOrder.count({ where: { id: rechargeOrderIdForPaymentOrder(order.id) } }), 1);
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
      const prisma = newPrismaClient();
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
      const { rechargeOrderIdForPaymentOrder } = await import("../src/lib/billing/payment-recharge-link");
      const linkedRecharge = await prisma.rechargeOrder.findUniqueOrThrow({ where: { id: rechargeOrderIdForPaymentOrder(order.id) } });
      assert.equal(linkedRecharge.status, "test");
      assert.equal(linkedRecharge.userId, uid);
      assert.equal(linkedRecharge.amountFen, order.amountFen);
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
      const prisma = newPrismaClient();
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

/**
 * APIv3 notifications are an authenticated *encrypted* envelope: the merchant
 * key never sees a plaintext body, and the runtime rejects one that arrives
 * unsealed (`decryptWechatResource` returns null for a bare payload). Seal the
 * fixture exactly the way WeChat does so the signature covers the wire bytes.
 */
async function sealedWechatBody(plain: Record<string, unknown>): Promise<string> {
  const { createCipheriv, randomBytes } = await import("node:crypto");
  const key = Buffer.from(process.env.WECHAT_PAY_APIV3_KEY || "", "utf8");
  if (key.length !== 32) throw new Error("test requires a 32-byte WECHAT_PAY_APIV3_KEY");
  const nonce = randomBytes(6).toString("hex");
  const associated = "transaction";
  const cipher = createCipheriv("aes-256-gcm", key, Buffer.from(nonce));
  cipher.setAAD(Buffer.from(associated));
  const sealed = Buffer.concat([cipher.update(JSON.stringify(plain), "utf8"), cipher.final(), cipher.getAuthTag()]);
  return JSON.stringify({
    resource: { algorithm: "AEAD_AES_256_GCM", ciphertext: sealed.toString("base64"), nonce, associated_data: associated },
  });
}

describe("live wechat notify (APIv3)", () => {
  const ENV_KEYS = [
    "PAYMENT_SANDBOX",
    "LIVE_PAYMENTS",
    "WECHAT_PAY_APPID",
    "WECHAT_PAY_MCHID",
    "WECHAT_PAY_SERIAL",
    "WECHAT_PAY_PRIVATE_KEY",
    "WECHAT_PAY_APIV3_KEY",
    "WECHAT_PAY_PLATFORM_CERT",
    "WECHAT_PAY_PUBLIC_KEY",
    "WECHAT_PAY_PLATFORM_SERIAL",
  ] as const;

  function snapshotEnv() {
    const snap: Record<string, string | undefined> = {};
    for (const key of ENV_KEYS) snap[key] = process.env[key];
    return snap;
  }

  function restoreEnv(snap: Record<string, string | undefined>) {
    for (const key of ENV_KEYS) {
      if (snap[key] === undefined) delete process.env[key];
      else process.env[key] = snap[key];
    }
  }

  function liveWechatEnv(platformPublicKeyPem: string) {
    process.env.PAYMENT_SANDBOX = "0";
    process.env.LIVE_PAYMENTS = "1";
    process.env.WECHAT_PAY_APPID = "wx-test-appid";
    process.env.WECHAT_PAY_MCHID = "1900000001";
    // 商户 API 证书序列号：故意与微信回调头里的平台侧序列号不同
    process.env.WECHAT_PAY_SERIAL = "MERCHANT-CERT-SERIAL-01";
    process.env.WECHAT_PAY_PRIVATE_KEY = "unused-by-notify";
    process.env.WECHAT_PAY_APIV3_KEY = "0123456789abcdef0123456789abcdef";
    process.env.WECHAT_PAY_PLATFORM_CERT = platformPublicKeyPem;
    delete process.env.WECHAT_PAY_PUBLIC_KEY;
    delete process.env.WECHAT_PAY_PLATFORM_SERIAL;
  }

  it("parks a live platform-key callback instead of crediting it inline", async () => {
    const { createSign, generateKeyPairSync } = await import("crypto");
    const snapshot = snapshotEnv();
    const prisma = newPrismaClient();
    try {
      // 1) 沙箱模式建单，避免测试真的请求微信下单接口
      process.env.LIVE_PAYMENTS = "0";
      process.env.PAYMENT_SANDBOX = "1";
      const { createPaymentOrder } = await import("../src/lib/payments/orders");
      const uid = "u-pay-live-wechat";
      await prisma.user.create({
        data: {
          id: uid,
          nickname: "livewx",
          orgName: "x",
          phone: "13900000049",
          wallet: { create: { availableFen: 0, frozenFen: 0 } },
        },
      });
      const { order } = await createPaymentOrder({ userId: uid, channel: "wechat", amountFen: 2000 });
      assert.equal(order.status, "pending");

      // 2) 切 live，用平台私钥签回调（微信侧就是这么签的）
      const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
      liveWechatEnv(String(publicKey.export({ type: "spki", format: "pem" })));

      const timestamp = String(Math.floor(Date.now() / 1000));
      const nonce = "live-nonce-1";
      // APIv3 回调体是加密信封：签名覆盖信封 JSON，明文字段在 resource 里。
      const body = await sealedWechatBody({
        out_trade_no: order.id,
        transaction_id: "4200000202610112345",
        trade_state: "SUCCESS",
        appid: "wx-test-appid",
        mchid: "1900000001",
        amount: { total: 2000, currency: "CNY" },
      });
      const signer = createSign("RSA-SHA256");
      signer.update(`${timestamp}\n${nonce}\n${body}\n`, "utf8");
      const signature = signer.sign(privateKey, "base64");

      const { POST } = await import("../src/app/api/payments/notify/[channel]/route");
      const res = await POST(
        new Request("http://localhost/api/payments/notify/wechat", {
          method: "POST",
          headers: new Headers({
            "content-type": "application/json",
            "wechatpay-timestamp": timestamp,
            "wechatpay-nonce": nonce,
            "wechatpay-signature": signature,
            "wechatpay-serial": "PLATFORM-KEY-SERIAL-01",
          }),
          body,
        }),
        { params: Promise.resolve({ channel: "wechat" }) },
      );
      assert.equal(res.status, 503, await res.clone().text());
      // Live APIv3 callbacks are never credited inline any more: the route parks
      // a verified notice for evidence-backed processing and answers 503, so the
      // provider keeps retrying until the inbox path acknowledges it. Accepting
      // the callback here would credit a wallet from an unprocessed notice.
      const failure = (await res.json()) as { error?: string };
      assert.ok(
        failure.error === "payment_processing_pending" || failure.error === "payment_notify_unavailable",
        `unexpected notify error: ${failure.error}`,
      );

      // The decisive invariant: nothing moved.
      const wallet = await prisma.userWallet.findUniqueOrThrow({ where: { userId: uid } });
      assert.equal(wallet.availableFen, 0);
      const paid = await prisma.paymentOrder.findUniqueOrThrow({ where: { id: order.id } });
      assert.equal(paid.status, "pending");
      assert.ok(!paid.providerOrderId);
      assert.equal(await prisma.walletLedger.count({ where: { userId: uid, kind: "recharge" } }), 0);
    } finally {
      restoreEnv(snapshot);
      await prisma.$disconnect();
    }
  });

  it("rejects a callback whose serial misses the pinned platform serial", async () => {
    const { createSign, generateKeyPairSync } = await import("crypto");
    const snapshot = snapshotEnv();
    try {
      const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
      liveWechatEnv(String(publicKey.export({ type: "spki", format: "pem" })));
      process.env.WECHAT_PAY_PLATFORM_SERIAL = "PINNED-PLATFORM-SERIAL-01";

      const timestamp = String(Math.floor(Date.now() / 1000));
      const nonce = "live-nonce-2";
      const body = JSON.stringify({
        out_trade_no: "pay_pinned",
        trade_state: "SUCCESS",
        amount: { total: 100 },
      });
      const signer = createSign("RSA-SHA256");
      signer.update(`${timestamp}\n${nonce}\n${body}\n`, "utf8");

      const { verifyPaymentNotify } = await import("../src/lib/payments/notify");
      await assert.rejects(
        () =>
          verifyPaymentNotify({
            channel: "wechat",
            headers: new Headers({
              "content-type": "application/json",
              "wechatpay-timestamp": timestamp,
              "wechatpay-nonce": nonce,
              "wechatpay-signature": signer.sign(privateKey, "base64"),
              "wechatpay-serial": "SOME-OTHER-PLATFORM-KEY",
            }),
            rawBody: body,
          }),
        (e: unknown) => e instanceof Error && /wechat signature mismatch/.test(e.message),
      );
    } finally {
      restoreEnv(snapshot);
    }
  });

  it("accepts a single-line platform PEM (systemd EnvironmentFile cannot hold newlines)", async () => {
    const { createSign, generateKeyPairSync } = await import("crypto");
    const snapshot = snapshotEnv();
    try {
      const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
      // 运维只能把 PEM 压成一行：头尾齐全但没有换行
      const compact = String(publicKey.export({ type: "spki", format: "pem" })).replace(/\s+/g, "");
      assert.ok(!compact.includes("\n"));
      liveWechatEnv(compact);

      const timestamp = String(Math.floor(Date.now() / 1000));
      const nonce = "live-nonce-3";
      // 真实回调是加密信封：明文 body 会被 decryptWechatResource 直接拒绝
      const body = await sealedWechatBody({
        out_trade_no: "pay_single_line",
        transaction_id: "4200000202610112346",
        trade_state: "SUCCESS",
        appid: "wx-test-appid",
        mchid: "1900000001",
        amount: { total: 100, currency: "CNY" },
      });
      const signer = createSign("RSA-SHA256");
      signer.update(`${timestamp}\n${nonce}\n${body}\n`, "utf8");

      const { verifyPaymentNotify } = await import("../src/lib/payments/notify");
      const verified = await verifyPaymentNotify({
        channel: "wechat",
        headers: new Headers({
          "content-type": "application/json",
          "wechatpay-timestamp": timestamp,
          "wechatpay-nonce": nonce,
          "wechatpay-signature": signer.sign(privateKey, "base64"),
          "wechatpay-serial": "PLATFORM-KEY-SERIAL-01",
        }),
        rawBody: body,
      });
      assert.equal(verified.orderId, "pay_single_line");
      assert.equal(verified.mode, "live");
    } finally {
      restoreEnv(snapshot);
    }
  });

  it("keeps the original PEM label so a platform certificate is not relabelled as a public key", async () => {
    const { wrapPem } = await import("../src/lib/payments/pem");
    assert.equal(
      wrapPem("-----BEGIN CERTIFICATE-----\nAAAABBBBCCCC\n-----END CERTIFICATE-----", "PUBLIC KEY").split("\n")[0],
      "-----BEGIN CERTIFICATE-----",
    );
    assert.equal(
      wrapPem("-----BEGIN CERTIFICATE-----AAAABBBB-----END CERTIFICATE-----", "PUBLIC KEY").split("\n")[0],
      "-----BEGIN CERTIFICATE-----",
    );
    // 压成一行时连标签里的空格也被删掉（运维常见操作），标签仍要还原
    assert.equal(
      wrapPem("-----BEGINCERTIFICATE-----AAAABBBB-----ENDCERTIFICATE-----", "PUBLIC KEY").split("\n")[0],
      "-----BEGIN CERTIFICATE-----",
    );
    assert.equal(
      wrapPem("-----BEGINPUBLICKEY-----AAAABBBB-----ENDPUBLICKEY-----", "RSA PUBLIC KEY").split("\n")[0],
      "-----BEGIN PUBLIC KEY-----",
    );
    // 只有裸密钥体（没有头尾）时才使用调用方给的标签
    assert.equal(wrapPem("AAAABBBB", "PUBLIC KEY").split("\n")[0], "-----BEGIN PUBLIC KEY-----");
  });

  it("accepts callbacks signed by either the platform certificate or the WeChat public key (gray rollout)", async () => {
    const { readFileSync } = await import("node:fs");
    const { createSign, generateKeyPairSync, X509Certificate } = await import("crypto");
    const certPem = readFileSync("tests/fixtures/wechat-gray/platform-cert.crt", "utf8");
    // 平台证书的序列号：DER 里的正数可能带前导零，代码会归一化后再比对
    const certSerialRaw = new X509Certificate(certPem).serialNumber.replace(/:/g, "").toUpperCase();
    const certSerial = certSerialRaw.replace(/^0+/, "");
    const publicKeyId = "PUB_KEY_ID_0117227880072026101000191903002201";

    const snapshot = snapshotEnv();
    try {
      const wechatPublic = generateKeyPairSync("rsa", { modulusLength: 2048 });
      liveWechatEnv(String(wechatPublic.publicKey.export({ type: "spki", format: "pem" })));
      // liveWechatEnv 会清掉 WECHAT_PAY_PUBLIC_KEY，这里显式补上：灰度期间两者并存
      process.env.WECHAT_PAY_PUBLIC_KEY = String(wechatPublic.publicKey.export({ type: "spki", format: "pem" }));
      process.env.WECHAT_PAY_PLATFORM_CERT = certPem;
      process.env.WECHAT_PAY_PLATFORM_SERIAL = `${publicKeyId},${certSerial}`;

      const { verifyPaymentNotify } = await import("../src/lib/payments/notify");
      const callback = async (privateKey: import("crypto").KeyObject | string, serial: string) => {
        const timestamp = String(Math.floor(Date.now() / 1000));
        const nonce = `gray-${serial.slice(0, 8)}`;
        // APIv3 回调体是加密信封，签名覆盖的是信封 JSON 本身
        const body = await sealedWechatBody({
          out_trade_no: "pay_gray",
          transaction_id: "4200000202610112347",
          trade_state: "SUCCESS",
          appid: "wx-test-appid",
          mchid: "1900000001",
          amount: { total: 100, currency: "CNY" },
        });
        const signer = createSign("RSA-SHA256");
        signer.update(`${timestamp}\n${nonce}\n${body}\n`, "utf8");
        return verifyPaymentNotify({
          channel: "wechat",
          headers: new Headers({
            "content-type": "application/json",
            "wechatpay-timestamp": timestamp,
            "wechatpay-nonce": nonce,
            "wechatpay-signature": signer.sign(privateKey, "base64"),
            "wechatpay-serial": serial,
          }),
          rawBody: body,
        });
      };

      // 灰度后期会占满的那部分（即公钥模式）：微信支付公钥签名 + 回调头带公钥 ID
      assert.equal((await callback(wechatPublic.privateKey, publicKeyId)).mode, "live");

      // 平台证书这条路径：序列号由代码从证书里读，且证书 PEM 送进验签不能解码失败
      const { wrapPem: wrap } = await import("../src/lib/payments/pem");
      const { verifyWechatSignature, wechatCertSerial, wechatNotifyKeys, wechatSerialKey } = await import(
        "../src/lib/payments/wechat-verify"
      );
      assert.equal(wechatCertSerial(certPem), certSerial, "证书序列号必须能从证书里读出来");
      assert.equal(wechatSerialKey(certSerialRaw), certSerial, "冒号/大小写/前导零差异要归一化");
      const ids = wechatNotifyKeys().map((key) => key.id);
      assert.ok(ids.includes(publicKeyId), "公钥 ID 应出现在验签密钥集合里");
      assert.ok(ids.includes(certSerial), "平台证书序列号应出现在验签密钥集合里");
      // 压成一行的证书（systemd env 的唯一可行写法）也要能读出序列号
      process.env.WECHAT_PAY_PLATFORM_CERT = certPem.replace(/\s+/g, "");
      assert.ok(
        wechatNotifyKeys().map((key) => key.id).includes(certSerial),
        "单行证书也要能认出标识，否则退回逐把尝试",
      );
      process.env.WECHAT_PAY_PLATFORM_CERT = certPem;
      const signature = (() => {
        const signer = createSign("RSA-SHA256");
        signer.update("x\nY\n{}\n", "utf8");
        return signer.sign(wechatPublic.privateKey, "base64");
      })();
      // 证书 PEM（含压成一行的写法）必须能被验签解析：签名不匹配时返回 false，不抛解码错误
      assert.equal(verifyWechatSignature(wrap(certPem, "PUBLIC KEY"), "x\nY\n{}\n", signature), false);
      assert.equal(
        verifyWechatSignature(wrap(certPem.replace(/\s+/g, ""), "PUBLIC KEY"), "x\nY\n{}\n", signature),
        false,
      );

      // 白名单之外的 serial 一律拒绝，不是「认不出来就放行」
      await assert.rejects(
        () => callback(wechatPublic.privateKey, "DEADBEEFDEADBEEFDEADBEEFDEADBEEFDEADBEEF"),
        (e: unknown) => e instanceof Error && /wechat signature mismatch/.test(e.message),
      );
    } finally {
      restoreEnv(snapshot);
    }
  });

  it("refuses live wechat checkout without the platform cert, so no un-creditable QR ships", async () => {
    const snapshot = snapshotEnv();
    const prisma = newPrismaClient();
    try {
      liveWechatEnv("");
      delete process.env.WECHAT_PAY_PLATFORM_CERT;
      delete process.env.WECHAT_PAY_PUBLIC_KEY;

      const { createPaymentOrder } = await import("../src/lib/payments/orders");
      const uid = "u-pay-live-guard";
      await prisma.user.create({
        data: {
          id: uid,
          nickname: "liveguard",
          orgName: "x",
          phone: "13900000059",
          wallet: { create: { availableFen: 0, frozenFen: 0 } },
        },
      });
      // 活体支付总闸未开（livePaymentCutoverReady() 是写死的 false），因此拒绝
      // 发生在通道细节检查之前：既不会生成无法入账的二维码，也不会留下 pending 单。
      await assert.rejects(
        () => createPaymentOrder({ userId: uid, channel: "wechat", amountFen: 100 }),
        (e: unknown) =>
          e instanceof Error &&
          (e as { name?: string }).name === "PaymentError" &&
          (e as { status?: number }).status === 503 &&
          /^payment_live_cutover_not_ready$/.test(e.message),
      );
      const orders = await prisma.paymentOrder.findMany({ where: { userId: uid } });
      assert.equal(orders.length, 0);
    } finally {
      restoreEnv(snapshot);
      await prisma.$disconnect();
    }
  });
});
