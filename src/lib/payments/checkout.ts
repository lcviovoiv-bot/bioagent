import {
  CHANNEL_PLAN,
  instrumentLabel,
  liveChannelConfigured,
  type PaymentChannel,
} from "@/lib/payments/catalog";
import { createAlipayCheckout, notifyUrlFor, returnUrlFor } from "@/lib/payments/providers/alipay";
import { createWechatCheckout } from "@/lib/payments/providers/wechat";

export type Scene = "pc" | "mobile" | "inApp";

export type CheckoutIntent = {
  mode: "sandbox" | "qr" | "redirect";
  hint: string;
  product: string;
  notifyPath: string;
  /** redirect 场景：浏览器跳转到这里（支付宝收银台 / 微信 H5） */
  payUrl?: string;
  /** qr 场景：把这个值渲染成二维码给用户扫（微信 Native） */
  codeUrl?: string;
  /** JSAPI 场景：前端用它拉起微信支付 */
  prepayId?: string;
};

/** 极简 UA 判定：仅用于决定出二维码还是跳转支付 App。 */
export function detectScene(userAgent?: string): Scene {
  const ua = (userAgent || "").toLowerCase();
  if (ua.includes("micromessenger")) return "inApp";
  if (/android|iphone|ipad|mobile/.test(ua)) return "mobile";
  return "pc";
}

function wechatTradeType(scene: Scene) {
  if (scene === "inApp") return "jsapi" as const;
  if (scene === "mobile") return "h5" as const;
  return "native" as const;
}

/**
 * 沙箱意图。生产环境只有显式开启沙箱才允许走这里（见 orders.ts sandboxPaymentsEnabled）。
 * 注意：这里故意不引入 PaymentError，避免与 orders.ts 形成循环依赖；
 * 错误统一以普通 Error 抛出，由 orders.ts 转成 PaymentError。
 */
export function buildCheckout(channel: PaymentChannel, instrument: string): CheckoutIntent {
  const plan = CHANNEL_PLAN[channel];
  return {
    mode: "sandbox",
    product: plan.liveProduct,
    notifyPath: plan.notifyPath,
    hint: `${instrumentLabel(channel, instrument)}：当前为沙箱环境，可点「沙箱确认到账」完成测试入账。`,
  };
}

export type CheckoutRequest = {
  channel: PaymentChannel;
  instrument: string;
  orderId: string;
  amountFen: number;
  paymentMode: "sandbox" | "live";
  merchantAppId: string | null;
  merchantId: string | null;
  scene?: Scene;
  clientIp?: string;
  openid?: string;
  /** 收银台商品标题；默认「账户充值」，Pro 订阅传订阅名。 */
  subject?: string;
};

/**
 * 生成真实收款入口。
 *
 * 生产纪律：配置了 LIVE_PAYMENTS=1 且密钥齐全时，必须拿到真实付款地址/二维码；
 * 失败一律抛错，**绝不退回沙箱**，以免出现「以为付了其实没付」的账目事故。
 */
export async function createCheckoutIntent(input: CheckoutRequest): Promise<CheckoutIntent> {
  const plan = CHANNEL_PLAN[input.channel];
  const label = instrumentLabel(input.channel, input.instrument);

  if (input.paymentMode === "sandbox") {
    return buildCheckout(input.channel, input.instrument);
  }
  if (!liveChannelConfigured(input.channel) || !input.merchantAppId || !input.merchantId) throw new Error("支付通道未完成配置");

  const scene = input.scene || "pc";
  const subject = input.subject?.trim() || "账户充值";

  // 企业微信通道底层复用同一个微信支付商户号
  if (input.channel === "wechat" || input.channel === "wecom") {
    // 回调验签（verifyWechatPayV3）必须有微信侧平台证书/公钥。缺了它，用户能扫出
    // 二维码并成功付款，但回调永远验不过 → 钱收了账不入。这里直接拒绝下单，
    // 宁可报错也不能放出无法入账的收款入口。
    if (!process.env.WECHAT_PAY_PLATFORM_CERT && !process.env.WECHAT_PAY_PUBLIC_KEY) {
      throw new Error(
        "微信支付缺少 WECHAT_PAY_PLATFORM_CERT / WECHAT_PAY_PUBLIC_KEY（回调验签必需），拒绝下单以免付了款入不了账",
      );
    }
    const result = await createWechatCheckout({
      orderId: input.orderId,
      amountFen: input.amountFen,
      appId: input.merchantAppId,
      mchId: input.merchantId,
      description: subject,
      notifyUrl: notifyUrlFor("wechat"),
      // 微信内若还没拿到 openid，退化为 Native 扫码，保证任何场景都能付
      tradeType: scene === "inApp" && !input.openid ? "native" : wechatTradeType(scene),
      openid: input.openid,
      clientIp: input.clientIp,
    });
    if (result.codeUrl) {
      return {
        mode: "qr",
        product: plan.liveProduct,
        notifyPath: plan.notifyPath,
        codeUrl: result.codeUrl,
        hint: `${label}：请使用微信扫描二维码完成支付。`,
      };
    }
    if (result.h5Url) {
      return {
        mode: "redirect",
        product: plan.liveProduct,
        notifyPath: plan.notifyPath,
        payUrl: result.h5Url,
        hint: `${label}：即将跳转微信完成支付。`,
      };
    }
    return {
      mode: "redirect",
      product: plan.liveProduct,
      notifyPath: plan.notifyPath,
      prepayId: result.prepayId,
      hint: `${label}：请在微信内完成支付。`,
    };
  }

  if (input.channel === "alipay") {
    const result = createAlipayCheckout({
      orderId: input.orderId,
      amountFen: input.amountFen,
      appId: input.merchantAppId,
      subject,
      notifyUrl: notifyUrlFor("alipay"),
      returnUrl: returnUrlFor({ orderId: input.orderId }),
      product: scene === "pc" ? "page" : "wap",
      sandbox: false,
    });
    return {
      mode: "redirect",
      product: plan.liveProduct,
      notifyPath: plan.notifyPath,
      payUrl: result.payUrl,
      hint: `${label}：即将跳转支付宝收银台完成支付。`,
    };
  }

  // 银联/云闪付：对外支付要素尚未实现，明确报错而不是假装成功
  throw new Error("云闪付通道尚未完成下单对接，请改用微信或支付宝");
}
