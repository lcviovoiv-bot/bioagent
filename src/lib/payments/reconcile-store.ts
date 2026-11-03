import type { Snapshot } from "./reconcile";

type Binding = {protocolVersion: number; ledgerInstanceId: string; recipientUserId: string; recipientSubject: string};
export type Owner = {kind: "local"; userId: string} | {kind: "control"; binding: Binding};
export interface SqlTx { $queryRawUnsafe<T>(sql: string, ...values: unknown[]): Promise<T>; $executeRawUnsafe(sql: string, ...values: unknown[]): Promise<number> }
export interface SqlClient { $transaction<T>(fn: (tx: SqlTx) => Promise<T>, options?: {maxWait: number; timeout: number}): Promise<T> }
const txOptions = {maxWait: 5000, timeout: 10000};
const safeId = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9._-]{1,200}$/.test(v);
function ownerWhere(owner: Owner) {
  if (owner.kind === "local" && safeId(owner.userId)) return {table: "PaymentOrder", kind: "local-order", condition: '"userId"=? AND "walletAuthority"=?', params: [owner.userId, "local"]};
  if (owner.kind === "control" && owner.binding.protocolVersion === 2 && safeId(owner.binding.ledgerInstanceId) && safeId(owner.binding.recipientUserId) && owner.binding.recipientSubject === `control:${owner.binding.ledgerInstanceId}:${owner.binding.recipientUserId}`) return {table: "ControlPaymentOrder", kind: "control-order", condition: '"protocolVersion"=? AND "ledgerInstanceId"=? AND "recipientUserId"=? AND "recipientSubject"=?', params: [2, owner.binding.ledgerInstanceId, owner.binding.recipientUserId, owner.binding.recipientSubject]};
  throw Error("invalid_payment_owner");
}
/** Entire owner lookup and CAS run in distinct readiness-checked transactions;
 * external network is never called inside a transaction. SQL identifiers are fixed. */
export function createReconcileStore(client: SqlClient, assertReady: (tx: SqlTx) => Promise<void>, owner: Owner, orderId: string) {
  if (!safeId(orderId)) throw Error("invalid_order_id");
  const scope = ownerWhere(owner);
  const receiptCondition = owner.kind === "control"
    ? '"controlCreditKey"=\'\' AND "controlLedgerId"=\'\' AND "controlWriterEpoch" IS NULL AND "controlReceiptCreatedAt" IS NULL'
    : '"paidAt" IS NULL AND "controlCreditStatus"=\'none\' AND "controlCreditKey"=\'\' AND "controlLedgerId"=\'\' AND "controlWriterEpoch" IS NULL AND "controlReceiptCreatedAt" IS NULL';
  const select = `SELECT "id","channel","status","amountFen","currency","quoteVersion","paymentMode","merchantId","merchantAppId","providerOrderId","providerTxnKey", CASE WHEN ${receiptCondition} THEN 'none' ELSE 'present' END AS "receiptState", CASE WHEN EXISTS (SELECT 1 FROM "PaymentProviderClaim" c WHERE c."paymentKey"=('payment:'||p."id") OR (c."ownerKind"=? AND c."ownerOrderId"=p."id")) THEN 'present' ELSE 'none' END AS "claimState" FROM "${scope.table}" p WHERE p."id"=? AND ${scope.condition}`;
  async function loadOwned(): Promise<Snapshot | null> {
    return client.$transaction(async tx => {
      await assertReady(tx);
      const rows = await tx.$queryRawUnsafe<Record<string, unknown>[]>(select, scope.kind, orderId, ...scope.params);
      if (!Array.isArray(rows) || rows.length > 1) throw Error("payment_store_invalid_rows");
      if (!rows.length) return null;
      const row = rows[0];
      const amount = typeof row.amountFen === "bigint" ? Number(row.amountFen) : row.amountFen;
      if (!Number.isSafeInteger(amount)) throw Error("payment_store_invalid_amount");
      return {...row, amountFen: amount, authority: owner.kind, ...(owner.kind === "control" ? owner.binding : {})} as Snapshot;
    }, txOptions);
  }
  async function closeCas(expected: Snapshot): Promise<boolean> {
    if (expected.id !== orderId || expected.authority !== owner.kind || expected.status !== "pending" || expected.providerTxnKey !== null || expected.providerOrderId !== "" || expected.claimState !== "none" || expected.receiptState !== "none") return false;
    return client.$transaction(async tx => {
      await assertReady(tx);
      const updated = await tx.$executeRawUnsafe(`UPDATE "${scope.table}" AS p SET "status"='closed' WHERE p."id"=? AND ${scope.condition}
        AND p."status"='pending' AND p."providerOrderId"='' AND p."providerTxnKey" IS NULL AND ${receiptCondition}
        AND p."channel" IS ? AND p."amountFen" IS ? AND p."currency" IS ? AND p."quoteVersion" IS ? AND p."paymentMode" IS ? AND p."merchantId" IS ? AND p."merchantAppId" IS ?
        AND NOT EXISTS (SELECT 1 FROM "PaymentProviderClaim" c WHERE c."paymentKey"=('payment:'||p."id") OR (c."ownerKind"=? AND c."ownerOrderId"=p."id"))`,
        orderId, ...scope.params, expected.channel, expected.amountFen, expected.currency, expected.quoteVersion, expected.paymentMode, expected.merchantId, expected.merchantAppId, scope.kind);
      return updated === 1;
    }, txOptions);
  }
  return {loadOwned, closeCas};
}
