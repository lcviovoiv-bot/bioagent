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
      hint: `${instrumentLabel(channel, instrument)}：已配置商户密钥，生产将${channel === "wechat" ? "展示收款码" : "跳转收银台"}。`,
    };
  }
  return {
    mode: "sandbox",
    product: plan.liveProduct,
    notifyPath: plan.notifyPath,
    hint: `${instrumentLabel(channel, instrument)}：当前为沙箱。生产对接 ${plan.liveProduct}，异步通知 ${plan.notifyPath}。`,
  };
}
