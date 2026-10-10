import { createHmac, createVerify, timingSafeEqual } from "crypto";
import { prisma } from "@/lib/db";
import { rechargeInTx } from "@/lib/billing/wallet";
import { sandboxPaymentsEnabled, PaymentError } from "@/lib/payments/orders";
import {
  CHANNEL_LABEL,
  instrumentLabel,
  isPaymentChannel,
  liveChannelConfigured,
  type PaymentChannel,
} from "@/lib/payments/catalog";

export function notifySecret() {
  const secret = process.env.PAYMENT_NOTIFY_SECRET || process.env.OBJECT_STORE_UPLOAD_SECRET;
  if (secret) return secret;
  // Hard-coded defaults are forgeable; only tests may omit an explicit secret.
  if (process.env.BIOGENIUS_TEST_MODE === "1" || process.env.NODE_ENV === "test") {
    return "biogenius-dev-pay-notify";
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
};

function asFenFromYuan(value: string | number) {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return null;
  return Math.round(n * 100);
}

function wrapPem(raw: string, kind: "PUBLIC KEY" | "RSA PUBLIC KEY") {
  if (raw.includes("BEGIN")) return raw;
  const body = raw.replace(/\s+/g, "");
  const lines = body.match(/.{1,64}/g) || [body];
  return `-----BEGIN ${kind}-----\n${lines.join("\n")}\n-----END ${kind}-----`;
}

function verifyAlipayRsa2(params: Record<string, string>) {
  const sign = params.sign || "";
  const signType = (params.sign_type || "RSA2").toUpperCase();
  if (!sign) return false;
  const pub = process.env.ALIPAY_PUBLIC_KEY || "";
  if (!pub) return false;
  const sorted = Object.keys(params)
    .filter((k) => k !== "sign" && k !== "sign_type" && params[k] !== undefined && params[k] !== "")
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join("&");
  const verifier = createVerify(signType === "RSA" ? "RSA-SHA1" : "RSA-SHA256");
  verifier.update(sorted, "utf8");
  try {
    return verifier.verify(wrapPem(pub, "PUBLIC KEY"), sign, "base64");
  } catch {
    try {
      const v2 = createVerify(signType === "RSA" ? "RSA-SHA1" : "RSA-SHA256");
      v2.update(sorted, "utf8");
      return v2.verify(wrapPem(pub, "RSA PUBLIC KEY"), sign, "base64");
    } catch {
      return false;
    }
  }
}

function verifyWechatPayV3(headers: Headers, body: string) {
  const timestamp = headers.get("wechatpay-timestamp") || headers.get("Wechatpay-Timestamp") || "";
  const nonce = headers.get("wechatpay-nonce") || headers.get("Wechatpay-Nonce") || "";
  const signature = headers.get("wechatpay-signature") || headers.get("Wechatpay-Signature") || "";
  const serial = headers.get("wechatpay-serial") || headers.get("Wechatpay-Serial") || "";
  if (!timestamp || !nonce || !signature) return false;
  // 回调头里的 serial 是**微信侧**密钥标识（平台证书序列号，或公钥模式的
  // PUB_KEY_ID_xxx），绝不是商户 API 证书序列号 WECHAT_PAY_SERIAL。
  // 之前拿商户序列号比对回调头，会让真实微信回调 100% 验签失败 → 付款成功但
  // 永远不入账。需要精确固定的场景请用 WECHAT_PAY_PLATFORM_SERIAL。
  const platformSerial = (process.env.WECHAT_PAY_PLATFORM_SERIAL || "").trim();
  if (platformSerial && serial && serial !== platformSerial) return false;
  const cert = process.env.WECHAT_PAY_PLATFORM_CERT || process.env.WECHAT_PAY_PUBLIC_KEY || "";
  if (!cert) return false;
  const message = `${timestamp}\n${nonce}\n${body}\n`;
  const verifier = createVerify("SHA256");
  verifier.update(message, "utf8");
  try {
    return verifier.verify(wrapPem(cert, "PUBLIC KEY"), signature, "base64");
  } catch {
    return false;
  }
}

async function decryptWechatResource(body: string): Promise<Record<string, unknown> | null> {
  try {
    const json = JSON.parse(body) as {
      resource?: { ciphertext?: string; nonce?: string; associated_data?: string };
      out_trade_no?: string;
    };
    if (json.out_trade_no) return json;
    const resource = json.resource;
    const key = process.env.WECHAT_PAY_APIV3_KEY || "";
    if (!resource?.ciphertext || !resource.nonce || key.length !== 32) return json;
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
  const out: Record<string, string> = {};
  for (const [k, v] of params.entries()) out[k] = v;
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
    return {
      orderId,
      amountFen,
      channel: input.channel,
      providerOrderId: String(parsed.providerOrderId || `sandbox-notify_${orderId}`),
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
    if (!verifyWechatPayV3(input.headers, input.rawBody)) {
      throw new PaymentError("wechat signature mismatch", 401);
    }
    const resource = await decryptWechatResource(input.rawBody);
    const trade = (resource || {}) as {
      out_trade_no?: string;
      transaction_id?: string;
      amount?: { total?: number };
      trade_state?: string;
    };
    if (trade.trade_state && trade.trade_state !== "SUCCESS") {
      throw new PaymentError("wechat trade not success", 400);
    }
    const oid = String(trade.out_trade_no || orderId);
    const amountFen = Number(trade.amount?.total || amountFenRaw || 0);
    if (!oid || !amountFen) throw new PaymentError("wechat notify missing order", 400);
    return {
      orderId: oid,
      amountFen,
      channel: input.channel,
      providerOrderId: String(trade.transaction_id || oid),
      mode: "live",
    };
  }

  if (channel === "alipay") {
    const params = parsed as Record<string, string>;
    if (!verifyAlipayRsa2(params)) throw new PaymentError("alipay signature mismatch", 401);
    if (params.trade_status && params.trade_status !== "TRADE_SUCCESS" && params.trade_status !== "TRADE_FINISHED") {
      throw new PaymentError("alipay trade not success", 400);
    }
    const oid = String(params.out_trade_no || orderId);
    const amountFen = asFenFromYuan(params.total_amount) || Number(amountFenRaw || 0);
    if (!oid || !amountFen) throw new PaymentError("alipay notify missing order", 400);
    return {
      orderId: oid,
      amountFen,
      channel: input.channel,
      providerOrderId: String(params.trade_no || oid),
      mode: "live",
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
  return prisma.$transaction(async (tx) => {
    const order = await tx.paymentOrder.findUnique({ where: { id: verified.orderId } });
    if (!order) throw new PaymentError("订单不存在", 404);
    const expectedChannel = order.channel === "wecom" ? "wechat" : order.channel;
    const incoming = verified.channel === "wecom" ? "wechat" : verified.channel;
    if (expectedChannel !== incoming && order.channel !== verified.channel) {
      throw new PaymentError("通道不匹配", 400);
    }
    if (order.amountFen !== verified.amountFen) {
      throw new PaymentError("金额不匹配", 400);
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
    const wallet = await rechargeInTx(tx, order.userId, order.amountFen, note);
    const paid = await tx.paymentOrder.update({
      where: { id: order.id },
      data: {
        status: "paid",
        paidAt: new Date(),
        providerOrderId: verified.providerOrderId,
        note,
      },
    });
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
