import { prisma } from "@/lib/db";
import { assertControlOrderReady } from "@/lib/payments/control-order-readiness";
import { handleControlSubjectCallback, type VerifiedControlSubjectNotice } from "@/lib/payments/control-subject-callback";
import { createControlSubjectPrismaDependencies, type ControlSubjectSqlClient } from "@/lib/payments/control-subject-prisma-store";
import { PaymentError } from "@/lib/payments/orders";
import type { VerifiedNotify } from "@/lib/payments/notify";

/** The caller must have verified the provider signature before invoking this. */
export async function creditVerifiedControlSubject(verified: VerifiedNotify) {
  if (verified.mode !== "live" || verified.currency !== "CNY" || !verified.merchantAppId || !verified.merchantId ||
      !["wechat", "wecom", "alipay"].includes(verified.channel)) throw new PaymentError("control_payment_notice_invalid", 400);
  const notice: VerifiedControlSubjectNotice = {
    orderId: verified.orderId, channel: verified.channel as VerifiedControlSubjectNotice["channel"], amountFen: verified.amountFen,
    currency: "CNY", mode: "live", merchantAppId: verified.merchantAppId, merchantId: verified.merchantId, providerOrderId: verified.providerOrderId,
  };
  const client: ControlSubjectSqlClient = {
    $transaction: (fn, options) => prisma.$transaction(async tx => fn(tx), options),
  };
  const deps = createControlSubjectPrismaDependencies(client, tx => assertControlOrderReady(tx));
  return handleControlSubjectCallback(notice, deps);
}
