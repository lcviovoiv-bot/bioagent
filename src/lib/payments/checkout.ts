import {
  CHANNEL_PLAN,
  instrumentLabel,
  liveChannelConfigured,
  type PaymentChannel,
} from "@/lib/payments/catalog";

export type CheckoutIntent = {
  mode: "sandbox" | "qr" | "redirect";
  hint: string;
  product: string;
  notifyPath: string;
};

/** Live SDKs are not called until merchant keys are present; default is sandbox checkout. */
export function buildCheckout(channel: PaymentChannel, instrument: string): CheckoutIntent {
  const plan = CHANNEL_PLAN[channel];
  if (process.env.LIVE_PAYMENTS === "1" && liveChannelConfigured(channel)) {
    return {
      mode: channel === "wechat" ? "qr" : "redirect",
      product: plan.liveProduct,
      notifyPath: plan.notifyPath,
      hint: `${instrumentLabel(channel, instrument)}：${channel === "wechat" ? "请扫码完成支付" : "即将跳转收银台"}。`,
    };
  }
  return {
    mode: "sandbox",
    product: plan.liveProduct,
    notifyPath: plan.notifyPath,
    // User-facing only — the merchant/integration details live on `product`/`notifyPath`.
    hint: `${instrumentLabel(channel, instrument)}：当前为沙箱环境，可点「沙箱确认到账」完成测试入账。`,
  };
}
