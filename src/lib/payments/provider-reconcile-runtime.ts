import { prisma } from "@/lib/db";
import { assertControlOrderReady } from "@/lib/payments/control-order-readiness";
import { wechatNotifyKeys } from "@/lib/payments/wechat-verify";
import { normalizePrivateKey as normalizeWechat } from "@/lib/payments/providers/wechat";
import { normalizePrivateKey as normalizeAlipay } from "@/lib/payments/providers/alipay";
import { wrapPem } from "@/lib/payments/pem";
import { creditVerifiedNotify, type VerifiedNotify } from "@/lib/payments/notify";
import { creditVerifiedControlSubject } from "@/lib/payments/control-subject-runtime";
import { createWechatAdapter, createAlipayAdapter } from "@/lib/payments/providers/reconcile-adapters.mjs";
import { reconcileOwnedPayment, type QueryEvidence, type Snapshot } from "@/lib/payments/reconcile";
import { createReconcileStore, type Owner, type SqlClient } from "@/lib/payments/reconcile-store";

function required(name: string): string { const v = process.env[name]; if (!v || v !== v.trim()) throw Error("payment_configuration_unavailable"); return v; }
function adapter(order: Snapshot) {
  if (order.channel === "wechat" || order.channel === "wecom") {
    if (order.merchantId !== required("WECHAT_PAY_MCHID") || order.merchantAppId !== required("WECHAT_PAY_APPID")) throw Error("historical_merchant_unavailable");
    const keys: Record<string, string> = Object.create(null);
    for (const key of wechatNotifyKeys()) { if (!key.id || keys[key.id]) throw Error("payment_key_identity_ambiguous"); keys[key.id] = key.pem; }
    const responseKeyId = Object.keys(keys).find(k => k.startsWith("PUB_KEY_ID_"));
    return createWechatAdapter({mchId: order.merchantId, appId: order.merchantAppId, merchantSerial: required("WECHAT_PAY_SERIAL"), privateKey: normalizeWechat(required("WECHAT_PAY_PRIVATE_KEY")), trustedKeys: keys, responseKeyId});
  }
  if (order.channel === "alipay") {
    if (order.merchantId !== required("ALIPAY_SELLER_ID") || order.merchantAppId !== required("ALIPAY_APP_ID")) throw Error("historical_merchant_unavailable");
    return createAlipayAdapter({appId: order.merchantAppId, privateKey: normalizeAlipay(required("ALIPAY_PRIVATE_KEY")), alipayPublicKey: wrapPem(required("ALIPAY_PUBLIC_KEY"), "PUBLIC KEY")});
  }
  throw Error("provider_unavailable");
}
// Alipay TRADE_CLOSED can include refunded trades; never infer unpaid closure.
const states: Record<string, string> = {SUCCESS:"paid", NOTPAY:"unpaid", CLOSED:"closed", TRADE_SUCCESS:"paid", TRADE_FINISHED:"paid", WAIT_BUYER_PAY:"unpaid"};

/** Enabled only after coordinated migration and deployment. No caller controls
 * provider configuration, financial identity, evidence, or status. */
export async function reconcilePayment(owner: Owner, orderId: string, mode: "query" | "close") {
  if (process.env.BIOAGENT_PAYMENT_RECONCILIATION_V1 !== "1") throw Error("payment_reconciliation_unavailable");
  const client: SqlClient = {$transaction: (fn, options) => prisma.$transaction(async tx => fn(tx), options)};
  const store = createReconcileStore(client, tx => assertControlOrderReady(tx), owner, orderId);
  return reconcileOwnedPayment(mode, {
    ...store,
    query: async order => { const value = await adapter(order).query(order.id); return {...value, state: states[value.state] ?? "unknown"} as QueryEvidence; },
    close: async order => adapter(order).close(order.id),
    credit: async (order, e) => {
      if (!e.transactionId || !e.appId || !e.merchantId || !e.amountFen || e.currency !== "CNY") throw Error("provider_evidence_incomplete");
      const notice: VerifiedNotify = {orderId: order.id, amountFen: e.amountFen, channel: order.channel as VerifiedNotify["channel"], providerOrderId: e.transactionId, mode:"live", currency:"CNY", merchantAppId:e.appId, merchantId:e.merchantId};
      if (owner.kind === "control") await creditVerifiedControlSubject(notice); else await creditVerifiedNotify(notice);
    },
  });
}
