import { createHash, createHmac, createVerify, timingSafeEqual } from "crypto";
import { prisma } from "@/lib/db";
import type { Prisma } from "@prisma/client";
import { assertControlOrderReady } from "@/lib/payments/control-order-readiness";
import { rechargeInTx } from "@/lib/billing/wallet";
import { activateProSubscription, isProCycle } from "@/lib/billing/pro-subscription";
import { sandboxPaymentsEnabled, PaymentError } from "@/lib/payments/orders";
import { livePaymentCutoverReady } from "@/lib/payments/live-cutover";
import {
  CHANNEL_LABEL,
  instrumentLabel,
  isPaymentChannel,
  liveChannelConfigured,
  type PaymentChannel,
} from "@/lib/payments/catalog";
import { wrapPem } from "@/lib/payments/pem";
import {
  verifyWechatSignature,
  wechatNotifyKeys,
  wechatSerialAllowlist,
  wechatSerialKey,
} from "@/lib/payments/wechat-verify";

/** Forgeable development HMAC key. Never accepted when any runtime env says production. */
export const DEV_PAY_NOTIFY_SECRET = "biogenius-dev-pay-notify";

function productionPayRuntime(env: NodeJS.ProcessEnv = process.env): boolean {
  return (
    env.NODE_ENV === "production" ||
    env.APP_ENV === "production" ||
    env.BIOGENIUS_ENV === "production" ||
    env.BIOAGENT_ENV === "production"
  );
}

export function notifySecret() {
  const secret = (process.env.PAYMENT_NOTIFY_SECRET || process.env.OBJECT_STORE_UPLOAD_SECRET || "").trim();
  // Production wins over BIOGENIUS_TEST_MODE. A deployed process that still
  // has the development fallback configured must fail closed, not verify HMACs.
  if (productionPayRuntime()) {
    if (!secret || secret === DEV_PAY_NOTIFY_SECRET) {
      throw new PaymentError("PAYMENT_NOTIFY_SECRET is required outside test mode", 503);
    }
    return secret;
  }
  if (secret && secret !== DEV_PAY_NOTIFY_SECRET) return secret;
  // Hard-coded defaults are forgeable; only tests may omit an explicit secret.
  if (process.env.BIOGENIUS_TEST_MODE === "1" || process.env.NODE_ENV === "test") {
    return DEV_PAY_NOTIFY_SECRET;
  }
  throw new PaymentError("PAYMENT_NOTIFY_SECRET is required outside test mode", 503);
}

export function sandboxNotifySignature(input: {
  orderId: string;
  amountFen: number;
  channel: string;
  ts: number | string;
}) {
  const payload = `${input.orderId}|${input.amountFen}|${input.channel}|${input.ts}`;
  return createHmac("sha256", notifySecret()).update(payload).digest("hex");
}

function safeEqual(a: string, b: string) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

export type VerifiedNotify = {
  orderId: string;
  amountFen: number;
  channel: PaymentChannel;
  providerOrderId: string;
  mode: "sandbox" | "live";
  currency?: "CNY";
  merchantAppId?: string;
  merchantId?: string;
  verifiedKeyVersion?: string;
};

function asFenFromYuan(value: string | number) {
  if (typeof value !== "string" || !/^(0|[1-9]\d*)(\.\d{1,2})?$/.test(value)) return null;
  const [whole, fraction = ""] = value.split(".");
  const fen = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return Number.isSafeInteger(fen) && fen > 0 ? fen : null;
}

function requiredIdentity(value: unknown): string {
  if (typeof value !== "string" || !value || value !== value.trim() || value.length > 256) {
    throw new PaymentError("通知缺少有效交易或商户标识", 400);
  }
  return value;
}

function configuredIdentity(key: string): string {
  const value = process.env[key];
  if (!value || value !== value.trim()) throw new PaymentError("支付商户身份未配置", 503);
  return value;
}

export type NotifyOrderSnapshot = {
  id: string; channel: string; amountFen: number; status: string; providerOrderId: string;
  providerTxnKey: string | null; currency: string | null; quoteVersion: string | null;
  paymentMode: string | null; merchantAppId: string | null; merchantId: string | null;
  walletAuthority: string | null;
};

export function providerTransactionKey(verified: VerifiedNotify): string | null {
  if (verified.mode !== "live") return null;
  return JSON.stringify([verified.channel === "wecom" ? "wechat" : verified.channel,
    requiredIdentity(verified.merchantId), requiredIdentity(verified.providerOrderId)]);
}

/** Never infer historical currency, mode or merchant identity from today's configuration. */
export function assertVerifiedNotifyMatchesOrder(order: NotifyOrderSnapshot, verified: VerifiedNotify, expectedAuthority: "local" | "control") {
  if (order.walletAuthority !== expectedAuthority) throw new PaymentError("订单钱包权威缺失或不匹配，需人工对账", 409);
  const channel = (value: string) => value === "wecom" ? "wechat" : value;
  if (order.id !== verified.orderId || channel(order.channel) !== channel(verified.channel)) throw new PaymentError("订单或通道不匹配", 400);
  if (!Number.isSafeInteger(verified.amountFen) || verified.amountFen <= 0 || order.amountFen !== verified.amountFen) throw new PaymentError("金额不匹配", 400);
  if (order.currency !== "CNY" || order.quoteVersion !== "CNY_TOPUP_V1" || order.paymentMode !== verified.mode) throw new PaymentError("订单报价或支付模式快照缺失或不匹配，需人工对账", 409);
  if (verified.mode === "live" && (verified.currency !== "CNY" || !order.merchantAppId || !order.merchantId ||
      order.merchantAppId !== verified.merchantAppId || order.merchantId !== verified.merchantId)) throw new PaymentError("订单商户或币种不匹配", 409);
  requiredIdentity(verified.providerOrderId);
  const key = providerTransactionKey(verified);
  if ((order.providerOrderId && order.providerOrderId !== verified.providerOrderId) ||
      (order.providerTxnKey !== null && order.providerTxnKey !== key) ||
      (order.status === "paid" && (order.providerOrderId !== verified.providerOrderId || order.providerTxnKey !== key))) throw new PaymentError("订单交易绑定不匹配", 409);
  if (order.status !== "pending" && order.status !== "paid") throw new PaymentError("订单已关闭，无法入账", 409);
}

/** Caller owns the transaction. Unique providerTxnKey must be installed before enabling live payments. */
export async function claimVerifiedNotify(tx: Prisma.TransactionClient, verified: VerifiedNotify, expectedAuthority: "local" | "control") {
  if (expectedAuthority === "control") await assertControlOrderReady(tx);
  const order = await tx.paymentOrder.findUnique({ where: { id: verified.orderId } });
  if (!order) throw new PaymentError("订单不存在", 404);
  assertVerifiedNotifyMatchesOrder(order, verified, expectedAuthority);
  if (order.status === "paid") return order;
  const key = providerTransactionKey(verified);
  const claimed = await tx.paymentOrder.updateMany({
    where: { id: order.id, status: "pending", providerOrderId: order.providerOrderId, providerTxnKey: order.providerTxnKey,
      amountFen: order.amountFen, currency: order.currency, quoteVersion: order.quoteVersion,
      paymentMode: order.paymentMode, merchantAppId: order.merchantAppId, merchantId: order.merchantId,
      walletAuthority: expectedAuthority },
    data: { providerOrderId: verified.providerOrderId, providerTxnKey: key },
  });
  if (claimed.count !== 1) throw new PaymentError("订单交易认领冲突", 409);
  return { ...order, providerOrderId: verified.providerOrderId, providerTxnKey: key };
}

function verifyAlipayRsa2(params: Record<string, string>) {
  const sign = params.sign || "";
  const signType = (params.sign_type || "RSA2").toUpperCase();
  if (!sign || signType !== "RSA2") return false;
  const pub = process.env.ALIPAY_PUBLIC_KEY || "";
  if (!pub) return false;
  const sorted = Object.keys(params)
    .filter((k) => k !== "sign" && k !== "sign_type" && params[k] !== undefined && params[k] !== "")
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join("&");
  const verifier = createVerify("RSA-SHA256");
  verifier.update(sorted, "utf8");
  try {
    return verifier.verify(wrapPem(pub, "PUBLIC KEY"), sign, "base64") ? `sha256:${createHash("sha256").update(pub).digest("hex")}` : "";
  } catch {
    try {
      const v2 = createVerify("RSA-SHA256");
      v2.update(sorted, "utf8");
      return v2.verify(wrapPem(pub, "RSA PUBLIC KEY"), sign, "base64") ? `sha256:${createHash("sha256").update(pub).digest("hex")}` : "";
    } catch {
      return false;
    }
  }
}

function verifyWechatPayV3(headers: Headers, body: string) {
  const timestamp = headers.get("wechatpay-timestamp") || headers.get("Wechatpay-Timestamp") || "";
  const nonce = headers.get("wechatpay-nonce") || headers.get("Wechatpay-Nonce") || "";
  const signature = headers.get("wechatpay-signature") || headers.get("Wechatpay-Signature") || "";
  const serial = (headers.get("wechatpay-serial") || headers.get("Wechatpay-Serial") || "").trim();
  if (!timestamp || !nonce || !signature) {
    return false;
  }

  // 回调头里的 serial 是**微信侧**密钥标识（平台证书序列号，或公钥模式的 PUB_KEY_ID_xxx），
  // 绝不是商户 API 证书序列号 WECHAT_PAY_SERIAL —— 拿商户序列号比对会让真实回调
  // 100% 验签失败、付款成功却永不入账。
  const incoming = wechatSerialKey(serial);
  const allowlist = wechatSerialAllowlist();
  if (allowlist.length > 0 && incoming && !allowlist.includes(incoming)) {
    return false;
  }

  const keys = wechatNotifyKeys();
  if (keys.length === 0) {
    return false;
  }

  // 优先用回调头声明的标识挑密钥（微信官方要求的方式）；认不出来再逐把尝试，
  // 依然是完整的密码学验签，不是放行。
  const exact = keys.filter((key) => key.id && key.id === incoming);
  const message = `${timestamp}\n${nonce}\n${body}\n`;
  for (const key of exact.length > 0 ? exact : keys) {
    const ok = verifyWechatSignature(key.pem, message, signature);
    if (ok) return `sha256:${createHash("sha256").update(key.pem).digest("hex")}`;
  }
  return false;
}

async function decryptWechatResource(body: string): Promise<Record<string, unknown> | null> {
  try {
    const json = JSON.parse(body) as {
      resource?: { ciphertext?: string; nonce?: string; associated_data?: string };
      out_trade_no?: string;
    };
    // Live APIv3 notifications must carry an authenticated encrypted resource.
    if (json.out_trade_no) return null;
    const resource = json.resource;
    const key = process.env.WECHAT_PAY_APIV3_KEY || "";
    if (!resource?.ciphertext || !resource.nonce || key.length !== 32) return null;
    const { createDecipheriv } = await import("crypto");
    const buf = Buffer.from(resource.ciphertext, "base64");
    const authTag = buf.subarray(buf.length - 16);
    const data = buf.subarray(0, buf.length - 16);
    const decipher = createDecipheriv("aes-256-gcm", Buffer.from(key), Buffer.from(resource.nonce));
    if (resource.associated_data) decipher.setAAD(Buffer.from(resource.associated_data));
    decipher.setAuthTag(authTag);
    const plain = Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
    return JSON.parse(plain) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function formToRecord(text: string) {
  const params = new URLSearchParams(text);
  const out: Record<string, string> = Object.create(null);
  for (const [k, v] of params.entries()) {
    if (Object.prototype.hasOwnProperty.call(out, k)) throw new PaymentError("duplicate notify parameter", 400);
    out[k] = v;
  }
  return out;
}

export async function verifyPaymentNotify(input: {
  channel: string;
  headers: Headers;
  rawBody: string;
}): Promise<VerifiedNotify> {
  if (!isPaymentChannel(input.channel)) {
    throw new PaymentError("unknown channel", 404);
  }
  const channel: PaymentChannel = input.channel === "wecom" ? "wechat" : input.channel;
  let parsed: Record<string, unknown> = {};
  const trimmed = input.rawBody.trim();
  if (trimmed.startsWith("{")) {
    try {
      parsed = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      parsed = {};
    }
  } else if (trimmed.includes("=")) {
    parsed = formToRecord(trimmed);
  }

  const sandboxSig = String(parsed.sig || parsed.signature || input.headers.get("x-sandbox-signature") || "");
  const orderId = String(parsed.orderId || parsed.out_trade_no || parsed.order_id || "");
  const ts = String(parsed.ts || parsed.timestamp || "0");
  const amountFenRaw = parsed.amountFen ?? parsed.amount_fen;
  if (sandboxPaymentsEnabled() && sandboxSig && orderId) {
    const amountFen =
      typeof amountFenRaw === "number"
        ? amountFenRaw
        : Number(amountFenRaw || asFenFromYuan(String(parsed.total_amount || parsed.amount || "0")) || 0);
    const expected = sandboxNotifySignature({ orderId, amountFen, channel: input.channel, ts });
    if (!safeEqual(sandboxSig, expected)) {
      throw new PaymentError("sandbox signature mismatch", 401);
    }
    if (!Number.isSafeInteger(amountFen) || amountFen <= 0) throw new PaymentError("金额非法", 400);
    return {
      orderId,
      amountFen,
      channel: input.channel,
      providerOrderId: `sandbox_${orderId}`,
      mode: "sandbox",
    };
  }

  if (process.env.LIVE_PAYMENTS !== "1") {
    throw new PaymentError("生产 notify 需要 LIVE_PAYMENTS=1 或沙箱 HMAC（PAYMENT_SANDBOX=1）", 401);
  }
  if (!liveChannelConfigured(channel)) {
    throw new PaymentError(`通道 ${channel} 未配置商户密钥，拒绝入账`, 503);
  }

  if (channel === "wechat") {
    const verifiedKeyVersion = verifyWechatPayV3(input.headers, input.rawBody);
    if (!verifiedKeyVersion) {
      throw new PaymentError("wechat signature mismatch", 401);
    }
    const resource = await decryptWechatResource(input.rawBody);
    const trade = (resource || {}) as {
      out_trade_no?: string;
      transaction_id?: string;
      amount?: { total?: number };
      trade_state?: string;
      appid?: string; mchid?: string;
    };
    if (trade.trade_state !== "SUCCESS") {
      throw new PaymentError("wechat trade not success", 400);
    }
    const oid = requiredIdentity(trade.out_trade_no);
    const amountFen = trade.amount?.total;
    const currency = (trade.amount as { currency?: unknown } | undefined)?.currency;
    const merchantAppId = requiredIdentity(trade.appid), merchantId = requiredIdentity(trade.mchid);
    if (merchantAppId !== configuredIdentity("WECHAT_PAY_APPID") || merchantId !== configuredIdentity("WECHAT_PAY_MCHID")) throw new PaymentError("微信商户不匹配", 400);
    if (typeof amountFen !== "number" || !Number.isSafeInteger(amountFen) || amountFen <= 0 || currency !== "CNY") throw new PaymentError("微信金额或币种非法", 400);
    return {
      orderId: oid,
      amountFen,
      channel: input.channel,
      providerOrderId: requiredIdentity(trade.transaction_id),
      mode: "live",
      currency: "CNY", merchantAppId, merchantId, verifiedKeyVersion,
    };
  }

  if (channel === "alipay") {
    const params = parsed as Record<string, string>;
    const verifiedKeyVersion = verifyAlipayRsa2(params);
    if (!verifiedKeyVersion) throw new PaymentError("alipay signature mismatch", 401);
    if (params.trade_status !== "TRADE_SUCCESS" && params.trade_status !== "TRADE_FINISHED") {
      throw new PaymentError("alipay trade not success", 400);
    }
    const oid = requiredIdentity(params.out_trade_no);
    const amountFen = asFenFromYuan(params.total_amount);
    const merchantAppId = requiredIdentity(params.app_id), merchantId = requiredIdentity(params.seller_id);
    if (merchantAppId !== configuredIdentity("ALIPAY_APP_ID") || merchantId !== configuredIdentity("ALIPAY_SELLER_ID")) throw new PaymentError("支付宝商户不匹配", 400);
    if (amountFen === null) throw new PaymentError("支付宝金额非法", 400);
    return {
      orderId: oid,
      amountFen,
      channel: input.channel,
      providerOrderId: requiredIdentity(params.trade_no),
      mode: "live",
      currency: "CNY", merchantAppId, merchantId, verifiedKeyVersion,
    };
  }

  // Live UnionPay must use cert-based RSA verification. Sandbox HMAC must never
  // stand in for production — that would let anyone who knows the notify secret
  // forge credits when LIVE_PAYMENTS=1.
  if (channel === "unionpay") {
    const params = Object.fromEntries(
      Object.entries(parsed).map(([k, v]) => [k, v == null ? "" : String(v)]),
    ) as Record<string, string>;
    if (!verifyUnionPayRsa(params)) {
      throw new PaymentError("unionpay signature mismatch", 401);
    }
    const oid = String(params.orderId || params.OrderId || "");
    const amountFen = Number(params.txnAmt || params.amountFen || 0);
    if (!oid || !amountFen) throw new PaymentError("unionpay notify missing order", 400);
    return {
      orderId: oid,
      amountFen,
      channel: input.channel,
      providerOrderId: String(params.queryId || oid),
      mode: "live",
    };
  }

  throw new PaymentError(`unsupported live channel ${channel}`, 400);
}

/** UnionPay open-api style: sorted key=value&… excluding signature, RSA-SHA256. */
function verifyUnionPayRsa(params: Record<string, string>) {
  const sign = params.signature || params.Signature || "";
  if (!sign) return false;
  const pub =
    process.env.UNIONPAY_VERIFY_PUBLIC_KEY ||
    process.env.UNIONPAY_ENCRYPT_CERT ||
    "";
  if (!pub) return false;
  const sorted = Object.keys(params)
    .filter((k) => {
      const lower = k.toLowerCase();
      return lower !== "signature" && lower !== "sign" && params[k] !== undefined && params[k] !== "";
    })
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join("&");
  const verifier = createVerify("RSA-SHA256");
  verifier.update(sorted, "utf8");
  try {
    return verifier.verify(wrapPem(pub, "PUBLIC KEY"), sign, "base64");
  } catch {
    try {
      const v2 = createVerify("RSA-SHA256");
      v2.update(sorted, "utf8");
      return v2.verify(wrapPem(pub, "RSA PUBLIC KEY"), sign, "base64");
    } catch {
      return false;
    }
  }
}

export async function creditVerifiedNotify(verified: VerifiedNotify) {
  if (verified.mode === "live" && !livePaymentCutoverReady()) throw new PaymentError("payment_live_cutover_not_ready", 503);
  return prisma.$transaction(async (tx) => {
    const order = await claimVerifiedNotify(tx, verified, "local");
    const pro = await tx.proCheckout.findUnique({ where: { paymentOrderId: order.id } });
    if (pro) {
      if (!isProCycle(pro.cycle)) throw new PaymentError("Pro 订单周期无效，需人工对账", 409);
      if (order.status !== "paid") {
        const confirmed = await tx.paymentOrder.updateMany({
          where: {
            id: order.id,
            status: "pending",
            providerOrderId: verified.providerOrderId,
            providerTxnKey: providerTransactionKey(verified),
            walletAuthority: "local",
            currency: "CNY",
            quoteVersion: "CNY_TOPUP_V1",
            paymentMode: verified.mode,
            amountFen: order.amountFen,
            merchantAppId: order.merchantAppId,
            merchantId: order.merchantId,
          },
          data: {
            status: "paid",
            paidAt: new Date(),
            providerOrderId: verified.providerOrderId,
            note: `Pro ${pro.cycle === "annual" ? "按年" : "按月"}订阅 · 已支付`,
          },
        });
        if (confirmed.count !== 1) throw new PaymentError("订单确认并发冲突", 409);
      }
      const subscription = await activateProSubscription(tx, {
        userId: order.userId,
        checkoutId: pro.id,
        paymentOrderId: order.id,
        cycle: pro.cycle,
        amountFen: pro.amountFen,
      });
      const paid = await tx.paymentOrder.findUniqueOrThrow({ where: { id: order.id } });
      return { order: paid, wallet: null, subscription, alreadyPaid: order.status === "paid" };
    }
    if (order.status === "paid") {
      const wallet = await tx.userWallet.findUniqueOrThrow({ where: { userId: order.userId } });
      return { order, wallet, alreadyPaid: true as const };
    }
    if (order.status !== "pending") {
      throw new PaymentError("订单已关闭，无法入账", 409);
    }
    const channel = order.channel as PaymentChannel;
    const label = instrumentLabel(channel, order.instrument);
    const note =
      verified.mode === "sandbox"
        ? `沙箱 notify 入账 · ${label}`
        : `${CHANNEL_LABEL[channel]} notify 验签入账 · ${label}`;
    const wallet = await rechargeInTx(tx, order.userId, order.amountFen, note, {
      paymentOrderId: order.id,
      status: verified.mode === "live" ? "completed" : "test",
    });
    const confirmed = await tx.paymentOrder.updateMany({
      where: { id: order.id, status: "pending", providerOrderId: verified.providerOrderId,
        providerTxnKey: providerTransactionKey(verified), walletAuthority: "local",
        currency: "CNY", quoteVersion: "CNY_TOPUP_V1", paymentMode: verified.mode,
        amountFen: order.amountFen, merchantAppId: order.merchantAppId, merchantId: order.merchantId },
      data: {
        status: "paid",
        paidAt: new Date(),
        providerOrderId: verified.providerOrderId,
        note,
      },
    });
    if (confirmed.count !== 1) throw new PaymentError("订单确认并发冲突", 409);
    const paid = await tx.paymentOrder.findUniqueOrThrow({ where: { id: order.id } });
    return { order: paid, wallet, alreadyPaid: false as const };
  });
}

export function notifySuccessBody(channel: string, mode: "sandbox" | "live") {
  if (mode === "sandbox") return { ok: true, mode };
  if (channel === "wechat" || channel === "wecom") {
    // 微信支付 APIv3 回调要求 JSON 应答 {"code":"SUCCESS"}（或 HTTP 204）。
    // 返回 APIv2 的 XML 体不算成功，微信会持续重推通知。
    return '{"code":"SUCCESS"}';
  }
  if (channel === "alipay") return "success";
  return "ok";
}
