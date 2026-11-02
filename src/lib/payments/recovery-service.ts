import { createHash, timingSafeEqual } from "node:crypto";
import { prisma } from "@/lib/db";
import { lookupControlPaymentCreditV2 } from "@/lib/control/billing";
import { livePaymentCutoverReady } from "@/lib/payments/live-cutover";

/** Dedicated service credential; never accepts a user session or body actor. */
export function authenticatePaymentRecovery(header: string | null, configured: string | undefined = process.env.PAYMENT_RECOVERY_SERVICE_TOKEN): boolean {
  if (!configured || configured.length < 32 || configured.length > 512 || configured !== configured.trim() || !header?.startsWith("Bearer ")) return false;
  const presented = header.slice(7);
  if (!presented || presented.length > 512 || presented !== presented.trim()) return false;
  const left = createHash("sha256").update(configured).digest();
  const right = createHash("sha256").update(presented).digest();
  return timingSafeEqual(left, right);
}

/** The caller must have authenticated the dedicated recovery service first. */
export async function processPaymentRecovery(caseId: string, operationId: string) {
  if (!livePaymentCutoverReady()) throw Error("payment_live_cutover_not_ready");
  if (!/^[a-f0-9-]{36}$/.test(caseId) || !/^[A-Za-z0-9._-]{1,180}$/.test(operationId)) throw Error("payment_recovery_request_invalid");
  const [{ openPaymentRecoveryDatabase }, { recoverControlReceipt }, { assertPaymentInboxReady }, { assertControlOrderReady }] = await Promise.all([
    import("@/lib/payments/recovery-runtime.mjs"), import("@/lib/payments/recovery-worker.mjs"),
    import("@/lib/payments/recovery-inbox.mjs"), import("../../../scripts/control-order-migration.mjs"),
  ]);
  const db = await openPaymentRecoveryDatabase(prisma);
  try {
    const assertReady = () => { assertControlOrderReady(db); assertPaymentInboxReady(db); };
    return await recoverControlReceipt({ db, caseId, operationId, credential: null,
      authorize: async (_credential: unknown, permission: string) => permission === "payments.recover" ? { actor: "service:payments-recovery" } : null,
      lookup: lookupControlPaymentCreditV2, clock: () => Date.now(), assertReady,
      leaseMs: 30000, maxAttempts: 8, retryDelayMs: 1000 });
  } finally { db.close(); }
}
