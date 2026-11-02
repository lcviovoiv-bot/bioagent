import { creditControlPaymentV2, lookupControlPaymentCreditV2, type ControlPaymentReceiptV2 } from "@/lib/control/billing";
import { ControlSubjectPaymentError, type ControlSubjectClaim, type ControlSubjectDependencies, type ControlSubjectOrder, type ControlSubjectTransaction } from "@/lib/payments/control-subject-callback";

/** Structural subset implemented by Prisma's interactive TransactionClient. SQLite only. */
export interface ControlSubjectSqlTransaction {
  $queryRawUnsafe<T = unknown>(query: string, ...values: unknown[]): Promise<T>;
  $executeRawUnsafe(query: string, ...values: unknown[]): Promise<number>;
}
export interface ControlSubjectSqlClient {
  $transaction<T>(fn: (tx: ControlSubjectSqlTransaction) => Promise<T>, options?: { maxWait: number; timeout: number }): Promise<T>;
}

const columns = ["id", "protocolVersion", "ledgerInstanceId", "recipientUserId", "recipientSubject", "channel", "instrument", "amountFen", "currency", "quoteVersion", "paymentMode", "merchantAppId", "merchantId", "providerOrderId", "providerTxnKey", "status", "controlCreditKey", "controlLedgerId", "controlWriterEpoch", "controlReceiptCreatedAt", "createdAt", "updatedAt"] as const;
const selectColumns = columns.map(name => `"${name}"`).join(", ");
// Column names come exclusively from this fixed list, never from requests or stored object keys.
const snapshotWhere = columns.map(name => `"${name}" IS ?`).join(" AND ");
const nullable = new Set<string>(["providerTxnKey", "controlWriterEpoch", "controlReceiptCreatedAt"]);
function conflict(code: string): never { throw new ControlSubjectPaymentError(code); }

function parseOrder(raw: unknown): ControlSubjectOrder {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) conflict("control_store_bad_row");
  const row = raw as Record<string, unknown>;
  const result: Record<string, unknown> = {};
  for (const key of columns) {
    const value = row[key];
    if (key === "protocolVersion" || key === "amountFen") {
      const n = typeof value === "bigint" ? Number(value) : value;
      if (typeof n !== "number" || !Number.isSafeInteger(n) || (typeof value === "bigint" && BigInt(n) !== value)) conflict("control_store_bad_integer");
      result[key] = n;
    } else {
      if (typeof value !== "string" && !(nullable.has(key) && value === null)) conflict("control_store_bad_text");
      result[key] = value;
    }
  }
  return result as unknown as ControlSubjectOrder;
}

function snapshotValues(order: ControlSubjectOrder): unknown[] {
  // Reject partial/undefined predicates rather than letting the driver silently omit conditions.
  const checked = parseOrder(order);
  return columns.map(key => checked[key]);
}

function validateClaim(claim: ControlSubjectClaim) {
  if (claim.ownerKind !== "control-order" || !/^cpo_[A-Za-z0-9._-]{1,180}$/.test(claim.ownerOrderId) || claim.ownerOrderId !== claim.ownerOrderId.trim() ||
      claim.paymentKey !== `payment:${claim.ownerOrderId}` || typeof claim.providerTxnKey !== "string") conflict("control_store_bad_claim");
}

/** Readiness is REQUIRED, called inside each same transaction; no permissive default exists.
 * Actual Prisma handles BEGIN/COMMIT/ROLLBACK. Never nest BEGIN or perform external I/O inside fn.
 * Global claims are inserted only by the reviewed UPDATE trigger, never manually by this store.
 */
export function createControlSubjectPrismaDependencies(
  client: ControlSubjectSqlClient,
  assertControlOrderReady: (tx: ControlSubjectSqlTransaction) => Promise<void>,
  remote: Pick<ControlSubjectDependencies, "credit" | "lookup"> = { credit: creditControlPaymentV2, lookup: lookupControlPaymentCreditV2 },
  clock: () => Date = () => new Date(),
): ControlSubjectDependencies {
  if (typeof assertControlOrderReady !== "function") throw new ControlSubjectPaymentError("control_store_readiness_required", 503);
  const timestamp = () => {
    const now = clock();
    if (!(now instanceof Date) || !Number.isFinite(now.getTime())) conflict("control_store_clock_invalid");
    return now.toISOString();
  };
  return {
    credit: input => remote.credit(input),
    lookup: input => remote.lookup(input),
    transaction: fn => client.$transaction(async raw => {
      await assertControlOrderReady(raw);
      const assertClaim = async (claim: ControlSubjectClaim) => {
        validateClaim(claim);
        const rows = await raw.$queryRawUnsafe<Record<string, unknown>[]>(
          'SELECT "providerTxnKey", "paymentKey", "ownerKind", "ownerOrderId" FROM "PaymentProviderClaim" WHERE "providerTxnKey" = ? OR "paymentKey" = ? OR ("ownerKind" = ? AND "ownerOrderId" = ?)',
          claim.providerTxnKey, claim.paymentKey, claim.ownerKind, claim.ownerOrderId,
        );
        if (!Array.isArray(rows) || rows.length !== 1 || rows[0].providerTxnKey !== claim.providerTxnKey || rows[0].paymentKey !== claim.paymentKey ||
            rows[0].ownerKind !== claim.ownerKind || rows[0].ownerOrderId !== claim.ownerOrderId) conflict("control_store_claim_conflict");
      };
      const tx: ControlSubjectTransaction = {
        assertReady: () => assertControlOrderReady(raw),
        findOrder: async id => {
          const rows = await raw.$queryRawUnsafe<unknown[]>(`SELECT ${selectColumns} FROM "ControlPaymentOrder" WHERE "id" = ?`, id);
          if (!Array.isArray(rows) || rows.length > 1) conflict("control_store_bad_rows");
          return rows.length === 0 ? null : parseOrder(rows[0]);
        },
        claimTransaction: async (expected, claim, providerOrderId) => {
          validateClaim(claim);
          const canonical = JSON.stringify([expected.channel === "wecom" ? "wechat" : expected.channel, expected.merchantId, providerOrderId]);
          if (expected.id !== claim.ownerOrderId || expected.status !== "pending" || claim.providerTxnKey !== canonical ||
              (expected.providerTxnKey !== null && expected.providerTxnKey !== canonical) ||
              (expected.providerOrderId !== "" && expected.providerOrderId !== providerOrderId) ||
              (expected.controlCreditKey !== "" && expected.controlCreditKey !== claim.paymentKey)) conflict("control_store_claim_mismatch");
          const count = await raw.$executeRawUnsafe(
            `UPDATE "ControlPaymentOrder" SET "providerOrderId" = ?, "providerTxnKey" = ?, "controlCreditKey" = ?, "updatedAt" = ? WHERE ${snapshotWhere}`,
            providerOrderId, canonical, claim.paymentKey, timestamp(), ...snapshotValues(expected),
          );
          if (count !== 1) conflict("control_store_claim_cas_conflict");
          await assertClaim(claim);
        },
        assertClaim,
        compareAndSetPaid: async (expected, receipt: ControlPaymentReceiptV2) => {
          if (expected.status !== "pending" || expected.controlLedgerId !== "" || expected.controlWriterEpoch !== null || expected.controlReceiptCreatedAt !== null ||
              receipt.protocolVersion !== expected.protocolVersion || receipt.ledgerInstanceId !== expected.ledgerInstanceId || receipt.recipientUserId !== expected.recipientUserId ||
              receipt.recipientSubject !== expected.recipientSubject || receipt.paymentKey !== expected.controlCreditKey || receipt.amountFen !== expected.amountFen ||
              receipt.currency !== expected.currency || receipt.mode !== expected.paymentMode || receipt.provider !== (expected.channel === "wecom" ? "wechat" : expected.channel) ||
              receipt.merchantId !== expected.merchantId || receipt.providerTransactionId !== expected.providerOrderId ||
              typeof receipt.ledgerId !== "string" || !receipt.ledgerId || typeof receipt.writerEpoch !== "string" || !receipt.writerEpoch || typeof receipt.createdAt !== "string" || !receipt.createdAt) conflict("control_store_receipt_mismatch");
          if (expected.providerTxnKey === null) conflict("control_store_claim_missing");
          await assertClaim({ ownerKind: "control-order", ownerOrderId: expected.id, paymentKey: expected.controlCreditKey, providerTxnKey: expected.providerTxnKey });
          const count = await raw.$executeRawUnsafe(
            `UPDATE "ControlPaymentOrder" SET "status" = 'paid', "controlLedgerId" = ?, "controlWriterEpoch" = ?, "controlReceiptCreatedAt" = ?, "updatedAt" = ? WHERE ${snapshotWhere}`,
            receipt.ledgerId, receipt.writerEpoch, receipt.createdAt, timestamp(), ...snapshotValues(expected),
          );
          return count === 1;
        },
      };
      return fn(tx);
    }, { maxWait: 5_000, timeout: 10_000 }),
  };
}
