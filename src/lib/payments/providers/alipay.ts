/**
 * 支付宝下单客户端（电脑网站支付 / 手机网站支付）。
 *
 * 用户的钱不经过本站：请求在服务端拼好并 RSA2 签名后，浏览器跳转到支付宝收银台。
 *   - 电脑网站支付 alipay.trade.page.pay -> 跳转到支付宝 PC 收银台
 *   - 手机网站支付 alipay.trade.wap.pay  -> 跳转到支付宝 WAP 收银台
 *
 * 资金入账不依赖本文件：真正入账由 `/api/payments/notify/alipay` 验签后完成。
 * 这里只负责「把用户送到收银台」，任何失败都直接抛错，不退回沙箱，
 * 避免生产环境出现「以为付了、其实没付」的错觉。
 */

import { createSign } from "crypto";

const GATEWAY = "https://openapi.alipay.com/gateway.do";
const SANDBOX_GATEWAY = "https://openapi-sandbox.dl.alipaydev.com/gateway.do";

export class AlipayError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AlipayError";
  }
}

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new AlipayError(`缺少支付宝配置 ${name}`);
  return value;
}

/**
 * 支付宝要求私钥为 PKCS#8 PEM。运维粘贴进来时常常没有换行，
 * 这里做一次兜底修复（和 notify.ts 里 wrapPem 的思路一致）。
 */
export function normalizePrivateKey(raw: string): string {
  const trimmed = raw.trim();
  const body = trimmed
    .replace(/-----BEGIN[^-]+-----/g, "")
    .replace(/-----END[^-]+-----/g, "")
    .replace(/\s+/g, "");
  if (!body) return trimmed;
  const lines = body.match(/.{1,64}/g) || [body];
  return `-----BEGIN PRIVATE KEY-----\n${lines.join("\n")}\n-----END PRIVATE KEY-----`;
}

/** 过滤 sign / 空值，按 key 升序拼接待签名串 —— 支付宝开放平台的通用规则。 */
export function buildSignContent(params: Record<string, string>): string {
  return Object.keys(params)
    .filter((key) => key !== "sign" && params[key] !== "" && params[key] !== undefined)
    .sort()
    .map((key) => `${key}=${params[key]}`)
    .join("&");
}

export function signAlipayParams(params: Record<string, string>, privateKeyPem: string): string {
  const content = buildSignContent(params);
  const signer = createSign("RSA-SHA256");
  signer.update(content, "utf8");
  return signer.sign(normalizePrivateKey(privateKeyPem), "base64");
}

export type AlipayCheckoutInput = {
  appId?: string;
  /** 站内支付订单号，支付宝侧通过 out_trade_no 回传 */
  orderId: string;
  /** 金额，单位：分 */
  amountFen: number;
  subject: string;
  notifyUrl: string;
  returnUrl: string;
  /** wap = 手机网站支付；page = 电脑网站支付 */
  product: "page" | "wap";
  /** 是否走支付宝沙箱网关（仅联调用，生产必须 false） */
  sandbox?: boolean;
};

export type AlipayCheckoutResult = {
  gateway: string;
  params: Record<string, string>;
  payUrl: string;
};

function publicSiteUrl(): string {
  const raw = process.env.BIOGENIUS_PUBLIC_URL || "";
  return raw.replace(/\/+$/, "");
}

export function notifyUrlFor(channel: "alipay" | "wechat"): string {
  const base = publicSiteUrl();
  if (!base) {
    throw new AlipayError(
      "缺少 BIOGENIUS_PUBLIC_URL —— 支付结果通知需要一个可被支付宝/微信访问的 HTTPS 地址",
    );
  }
  return `${base}/api/payments/notify/${channel}`;
}

export function returnUrlFor(params: Record<string, string> = {}): string {
  const base = publicSiteUrl() || "/";
  const search = new URLSearchParams({ paid: "1", ...params }).toString();
  return `${base}/wallet?${search}`;
}

/**
 * 生成「跳转支付宝收银台」所需的全部参数与地址。
 *
 * 注意：绝不要信任同步 return_url 判断支付结果，那只是浏览器跳回来的展示；
 * 真正的入账只看异步 notify（见 notify.ts verifyAlipayRsa2）。
 */
export function createAlipayCheckout(input: AlipayCheckoutInput): AlipayCheckoutResult {
  const appId = input.appId ?? requiredEnv("ALIPAY_APP_ID");
  const privateKey = requiredEnv("ALIPAY_PRIVATE_KEY");

  const bizContent = JSON.stringify({
    out_trade_no: input.orderId,
    total_amount: (input.amountFen / 100).toFixed(2),
    subject: input.subject,
    product_code: input.product === "wap" ? "QUICK_WAP_WAY" : "FAST_INSTANT_TRADE_PAY",
  });

  const params: Record<string, string> = {
    app_id: appId,
    method: input.product === "wap" ? "alipay.trade.wap.pay" : "alipay.trade.page.pay",
    format: "JSON",
    charset: "utf-8",
    sign_type: "RSA2",
    timestamp: new Date().toISOString().replace("T", " ").slice(0, 19),
    version: "1.0",
    notify_url: input.notifyUrl,
    return_url: input.returnUrl,
    biz_content: bizContent,
  };

  const sign = signAlipayParams(params, privateKey);
  const signed: Record<string, string> = { ...params, sign };

  // 拼接 URL 时每个值都要 encode —— 中文 Merchant 名称不 encode 会拿到 "invalid-signature"
  const query = Object.keys(signed)
    .sort()
    .map((key) => `${key}=${encodeURIComponent(signed[key])}`)
    .join("&");
  const gateway = input.sandbox ? SANDBOX_GATEWAY : GATEWAY;

  return { gateway, params: signed, payUrl: `${gateway}?${query}` };
}
