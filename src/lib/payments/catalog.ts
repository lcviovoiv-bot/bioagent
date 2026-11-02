/**
 * 智生云算支付板块目录。
 *
 * 商户侧对接四条收款通道：微信支付、支付宝、企业微信、云闪付（银联）。
 * 云闪付一条通道即可覆盖储蓄卡、信用卡、公务卡等付款工具，不必按卡种重复入网。
 */

export const PAYMENT_CHANNELS = ["wechat", "alipay", "wecom", "unionpay"] as const;
export type PaymentChannel = (typeof PAYMENT_CHANNELS)[number];

export const UNIONPAY_INSTRUMENTS = [
  "checkout",
  "app",
  "debit",
  "credit",
  "official",
  "bank_app",
  "mobile_pay",
] as const;
export type UnionPayInstrument = (typeof UNIONPAY_INSTRUMENTS)[number];

export type PaymentInstrument = UnionPayInstrument | "default";

export const CHANNEL_LABEL: Record<PaymentChannel, string> = {
  wechat: "微信支付",
  alipay: "支付宝",
  wecom: "企业微信",
  unionpay: "云闪付",
};

export const UNIONPAY_INSTRUMENT_LABEL: Record<UnionPayInstrument, string> = {
  checkout: "收银台内自选",
  app: "云闪付 APP",
  debit: "储蓄卡",
  credit: "信用卡",
  official: "公务卡",
  bank_app: "银行 APP",
  mobile_pay: "手机 Pay",
};

export type ChannelPlan = {
  /** 开发者向的通道说明（内部对接用，不在钱包页展示） */
  blurb: string;
  /** 面向用户的通道说明（钱包页展示，只说用户关心的事） */
  userBlurb: string;
  liveProduct: string;
  sandboxOnlyNote: string;
  /** 工作台 PC / 手机浏览器 / 微信内 / 企微内 怎么走 */
  scenes: { pc: string; mobile: string; inApp: string };
  envKeys: string[];
  notifyPath: string;
};

export const CHANNEL_PLAN: Record<PaymentChannel, ChannelPlan> = {
  wechat: {
    blurb: "C 端主通道。PC 出 Native 收款码，微信内走 JSAPI，手机浏览器走 H5。资金进入微信支付商户号。",
    userBlurb: "电脑上扫码，手机上直接跳转微信完成支付。",
    liveProduct: "Native 扫码 + JSAPI + H5（APIv3）",
    sandboxOnlyNote: "生产：统一下单拿到 code_url / prepay_id，以支付结果通知验签后入账。",
    scenes: {
      pc: "Native 下单返回 code_url，钱包页展示二维码，用户微信扫码。",
      mobile: "H5 支付跳转微信客户端；成功回跳 /wallet?paid=1。",
      inApp: "微信内打开工作台时走 JSAPI，需网页授权拿到 openid。",
    },
    envKeys: ["WECHAT_PAY_APPID", "WECHAT_PAY_MCHID", "WECHAT_PAY_SERIAL", "WECHAT_PAY_PRIVATE_KEY", "WECHAT_PAY_APIV3_KEY"],
    notifyPath: "/api/payments/notify/wechat",
  },
  alipay: {
    blurb: "C 端主通道。PC 电脑网站支付，手机网站支付。资金进入支付宝商户。",
    userBlurb: "电脑和手机上均可跳转支付宝收银台完成支付。",
    liveProduct: "alipay.trade.page.pay / alipay.trade.wap.pay",
    sandboxOnlyNote: "生产：表单跳转支付宝收银台，以异步 notify_url 验签后入账，同步 return_url 只作展示。",
    scenes: {
      pc: "电脑网站支付，跳转支付宝 PC 收银台。",
      mobile: "手机网站支付（WAP）。",
      inApp: "支付宝内打开可走 JSAPI/小程序支付（后续若做支付宝小程序再开）。",
    },
    envKeys: ["ALIPAY_APP_ID", "ALIPAY_SELLER_ID", "ALIPAY_PRIVATE_KEY", "ALIPAY_PUBLIC_KEY"],
    notifyPath: "/api/payments/notify/alipay",
  },
  wecom: {
    blurb: "企业微信不是第四套卡组织。对外收款 / 企微内 JSAPI 底层仍是微信支付商户号，适合销售在企微里向实验室客户收款，或员工在企微工作台自助充值。",
    userBlurb: "在企业微信内打开即可充值，适合团队统一结算。",
    liveProduct: "企业微信对外收款 + 企微内 JSAPI（userid 换 openid）",
    sandboxOnlyNote: "生产需同一微信支付商户号绑定企业微信；自助充值用 JSAPI，销售收款用对外收款 paymentId。",
    scenes: {
      pc: "工作台不主推企微；可展示「请在企业微信打开」或改走微信扫码。",
      mobile: "企业微信内 H5 应用走 JSAPI。",
      inApp: "userid → openid 后调微信支付 JSAPI；对外收款走 wx.qy.createExternalPayment。",
    },
    envKeys: ["WECOM_CORP_ID", "WECOM_SECRET", "WECHAT_PAY_APPID", "WECHAT_PAY_MCHID"],
    notifyPath: "/api/payments/notify/wechat",
  },
  unionpay: {
    blurb: "银联线上收银台 / 全渠道网关。用户在银联侧选择云闪付 APP、银行 APP、储蓄卡、信用卡或公务卡。商户只对接一条银联通道。",
    userBlurb: "支持储蓄卡、信用卡、公务卡，在银联页面自选付款方式。",
    liveProduct: "银联线上收银台（通用版）或全渠道网关支付（bizType=000201）",
    sandboxOnlyNote: "生产跳转银联收银台；卡种由持卡人选择。独立入口可前置卡种，仍同一商户号。",
    scenes: {
      pc: "全渠道网关 channelType=07，浏览器跳转银联页面。",
      mobile: "线上收银台 WAP / SDK，拉起云闪付 APP 或银行 APP。",
      inApp: "APP 独立入口可直接拉起云闪付或指定银行 APP。",
    },
    envKeys: ["UNIONPAY_MERCHANT_ID", "UNIONPAY_CERT_ID", "UNIONPAY_SIGN_CERT", "UNIONPAY_ENCRYPT_CERT"],
    notifyPath: "/api/payments/notify/unionpay",
  },
};

/** @deprecated use CHANNEL_PLAN */
export const CHANNEL_META = CHANNEL_PLAN;

/**
 * 云闪付能否用银行卡、信用卡、公务卡？
 *
 * 可以。商户对接的是「银联/云闪付」这一条通道，不是每种卡一张商户协议。
 * - 储蓄卡、信用卡：银联无跳转/网关明确「贷记卡与借记卡接入方式一致」。
 * - 公务卡：银联标准公务卡，本质是贷记卡（专属 BIN）。个人公务卡可按信用卡在已开通银联线上受理的商户使用；
 *   单位公务卡限制更多（禁取现、禁分期），是否允许该 MCC 需收单机构与发卡行确认。
 * - 独立入口：可在自有收银台前置「储蓄卡 / 信用卡 / 公务卡 / 云闪付 APP」，仍走同一银联商户号。
 *
 * 高校/医院报销：请开增值税发票，并保留银联签购要素（交易时间、卡号后四位、授权号），供国库集中支付核对。
 */
export const UNIONPAY_MULTI_INSTRUMENT = {
  merchantIntegrations: 1,
  userSelectable: true,
  officialCardIsCreditProduct: true,
} as const;

export function isPaymentChannel(value: string): value is PaymentChannel {
  return (PAYMENT_CHANNELS as readonly string[]).includes(value);
}

export function normalizeInstrument(channel: PaymentChannel, instrument?: string): PaymentInstrument {
  if (channel !== "unionpay") return "default";
  if (instrument && (UNIONPAY_INSTRUMENTS as readonly string[]).includes(instrument)) {
    return instrument as UnionPayInstrument;
  }
  return "checkout";
}

export function instrumentLabel(channel: PaymentChannel, instrument: string): string {
  if (channel !== "unionpay") return CHANNEL_LABEL[channel];
  if ((UNIONPAY_INSTRUMENTS as readonly string[]).includes(instrument)) {
    return `${CHANNEL_LABEL.unionpay} · ${UNIONPAY_INSTRUMENT_LABEL[instrument as UnionPayInstrument]}`;
  }
  return CHANNEL_LABEL.unionpay;
}

export function liveChannelConfigured(channel: PaymentChannel): boolean {
  return CHANNEL_PLAN[channel].envKeys.every((key) => Boolean(process.env[key]));
}
