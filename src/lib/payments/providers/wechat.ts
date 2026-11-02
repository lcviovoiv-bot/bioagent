/**
 * 微信支付下单客户端（APIv3）。
 *
 * 三种收款形态，覆盖不同打开场景：
 *   - native：PC 网页出二维码，微信扫码支付 -> 返回 code_url
 *   - h5：手机浏览器拉起微信客户端 -> 返回 h5_url
 *   - jsapi：微信内置浏览器内支付 -> 返回 prepay_id（需先拿到用户 openid）
 *
 * 与资金相关的两条铁律：
 *   1. 这里只负责「下单」，绝不入账；入账只在 notify 验签通过后发生（见 notify.ts）。
 *   2. 任何下单失败都直接抛错，不降级成沙箱 —— 生产环境宁可让用户看到失败，
 *      也不能生成一个「看起来能付」的假二维码。
 */

import { createSign, randomBytes } from "crypto";

const API_HOST = "https://api.mch.weixin.qq.com";

export class WechatPayError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
    this.name = "WechatPayError";
  }
}

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new WechatPayError(`缺少微信支付配置 ${name}`);
  return value;
}

/** 与 alipay.ts 相同的 PEM 兜底：运维常把私钥粘成一行。 */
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

/**
 * 构造 Authorization 头，格式：
 *   WECHATPAY2-SHA256-RSA2048 mchid="..",nonce_str="..",signature="..",timestamp="..",serial_no=".."
 *
 * 待签串固定为五行，每行末尾都要换行，包括最后一行。
 */
export function buildAuthorization(input: {
  method: string;
  urlPath: string;
  timestamp: string;
  nonce: string;
  body: string;
  mchId: string;
  serialNo: string;
  privateKeyPem: string;
}): string {
  const message = `${input.method}\n${input.urlPath}\n${input.timestamp}\n${input.nonce}\n${input.body}\n`;
  const signer = createSign("RSA-SHA256");
  signer.update(message, "utf8");
  const signature = signer.sign(normalizePrivateKey(input.privateKeyPem), "base64");
  // 注意：认证类型与各参数之间是「空格」，参数彼此之间是「逗号」。
  // 写成逗号会导致微信侧返回 401（签名验证失败），这个坑很隐蔽。
  const params = [
    `mchid="${input.mchId}"`,
    `nonce_str="${input.nonce}"`,
    `signature="${signature}"`,
    `timestamp="${input.timestamp}"`,
    `serial_no="${input.serialNo}"`,
  ].join(",");
  return `WECHATPAY2-SHA256-RSA2048 ${params}`;
}

export type WechatTradeType = "native" | "h5" | "jsapi";

export type WechatCheckoutInput = {
  appId?: string;
  mchId?: string;
  orderId: string;
  amountFen: number;
  description: string;
  notifyUrl: string;
  tradeType: WechatTradeType;
  /** JSAPI 必需：用户在当前 appid 下的 openid */
  openid?: string;
  /** H5 必需：用户终端 IP，用于风控 */
  clientIp?: string;
};

export type WechatCheckoutResult = {
  tradeType: WechatTradeType;
  /** native 有值：需转成二维码给用户扫 */
  codeUrl?: string;
  /** h5 有值：直接跳转 */
  h5Url?: string;
  /** jsapi 有值：前端需用它调起微信支付 */
  prepayId?: string;
  provider: "wechat";
};

function requestBody(input: WechatCheckoutInput) {
  const appId = input.appId ?? requiredEnv("WECHAT_PAY_APPID");
  const mchId = input.mchId ?? requiredEnv("WECHAT_PAY_MCHID");
  const body: Record<string, unknown> = {
    appid: appId,
    mchid: mchId,
    description: input.description,
    out_trade_no: input.orderId,
    notify_url: input.notifyUrl,
    amount: { total: input.amountFen, currency: "CNY" },
  };
  if (input.tradeType === "h5") {
    if (!input.clientIp) throw new WechatPayError("H5 支付缺少用户终端 IP");
    body.scene_info = {
      payer_client_ip: input.clientIp,
      h5_info: { type: "Wap" },
    };
  }
  if (input.tradeType === "jsapi") {
    if (!input.openid) throw new WechatPayError("JSAPI 支付缺少 openid（需网页授权）");
    body.payer = { openid: input.openid };
  }
  return body;
}

function endpointFor(tradeType: WechatTradeType): string {
  if (tradeType === "h5") return "/v3/pay/transactions/h5";
  if (tradeType === "jsapi") return "/v3/pay/transactions/jsapi";
  return "/v3/pay/transactions/native";
}

/**
 * 平台证书 → 公钥模式切换时，「应答」侧的灰度由商户自己控制：请求头带上微信支付
 * 公钥 ID，微信才会用公钥私钥签名应答；应答比例（近 7 天公钥调用占比）不到 100%，
 * 商户号就无法确认完成切换。没配公钥 ID 时不带该头，保持平台证书模式。
 */
export function wechatSerialHeader(): Record<string, string> {
  const publicKeyId = (process.env.WECHAT_PAY_PLATFORM_SERIAL || "")
    .split(",")
    .map((value) => value.trim())
    .find((value) => value.startsWith("PUB_KEY_ID_"));
  return publicKeyId ? { "Wechatpay-Serial": publicKeyId } : {};
}

/**
 * 向微信支付发起下单请求。失败一律抛错，不做静默降级。
 */
export async function createWechatCheckout(
  input: WechatCheckoutInput,
  fetchImpl: typeof fetch = fetch,
): Promise<WechatCheckoutResult> {
  const mchId = input.mchId ?? requiredEnv("WECHAT_PAY_MCHID");
  const serialNo = requiredEnv("WECHAT_PAY_SERIAL");
  const privateKey = requiredEnv("WECHAT_PAY_PRIVATE_KEY");

  const urlPath = endpointFor(input.tradeType);
  const bodyRaw = JSON.stringify(requestBody(input));
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const nonce = randomBytes(16).toString("hex");

  const authorization = buildAuthorization({
    method: "POST",
    urlPath,
    timestamp,
    nonce,
    body: bodyRaw,
    mchId,
    serialNo,
    privateKeyPem: privateKey,
  });

  const res = await fetchImpl(`${API_HOST}${urlPath}`, {
    method: "POST",
    headers: {
      Authorization: authorization,
      Accept: "application/json",
      "Content-Type": "application/json",
      "User-Agent": "BioGenius/1.0",
      ...wechatSerialHeader(),
    },
    body: bodyRaw,
  });

  const text = await res.text();
  if (!res.ok) {
    // 微信返回的错误体里 message 通常有可读原因，保留下来便于排查
    throw new WechatPayError(`微信支付下单失败 HTTP ${res.status}: ${text.slice(0, 300)}`, res.status);
  }

  const parsed = JSON.parse(text) as { code_url?: string; h5_url?: string; prepay_id?: string };
  if (input.tradeType === "native" && !parsed.code_url) {
    throw new WechatPayError("微信支付未返回 code_url，无法生成收款二维码");
  }
  if (input.tradeType === "h5" && !parsed.h5_url) {
    throw new WechatPayError("微信支付未返回 h5_url");
  }
  if (input.tradeType === "jsapi" && !parsed.prepay_id) {
    throw new WechatPayError("微信支付未返回 prepay_id");
  }

  return {
    tradeType: input.tradeType,
    codeUrl: parsed.code_url,
    h5Url: parsed.h5_url,
    prepayId: parsed.prepay_id,
    provider: "wechat",
  };
}
