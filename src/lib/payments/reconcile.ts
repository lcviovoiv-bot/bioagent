import { walletAuthority } from "@/lib/control/wallet-authority";
import { prisma } from "@/lib/db";

export type PaymentAlignment = "aligned" | "mismatch" | "failed" | "pending" | "local" | "unchecked";
export type GoCreditView = "credited" | "missing" | "amount_mismatch" | "unknown";
const MAX_CURSOR_LENGTH = 8192;

/** A cursor is an opaque, canonical encoding of the exact historical ID. */
export function decodeReconciliationCursor(cursor: string): string {
  if (!/^[A-Za-z0-9_-]+$/.test(cursor) || cursor.length > MAX_CURSOR_LENGTH) throw new Error("invalid_reconciliation_cursor");
  try {
    const bytes = Buffer.from(cursor, "base64url");
    const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error();
    const item = value as { v?: unknown; id?: unknown };
    if (Object.keys(item).length !== 2 || item.v !== 1 || typeof item.id !== "string" ||
        Buffer.from(JSON.stringify({ v: 1, id: item.id }), "utf8").toString("base64url") !== cursor) throw new Error();
    return item.id;
  } catch { throw new Error("invalid_reconciliation_cursor"); }
}

function encodeReconciliationCursor(id: string): string | null {
  const cursor = Buffer.from(JSON.stringify({ v: 1, id }), "utf8").toString("base64url");
  return cursor.length <= MAX_CURSOR_LENGTH ? cursor : null;
}

/**
 * Legacy rows have no proven immutable mapping to a specific wallet ledger.
 * A flag, a phone lookup, a missing v1/v2 receipt or a failed transport cannot
 * establish the financial authority or prove that credit did not occur.
 */
export function classifyPaymentCredit(_input: {
  proxy: boolean;
  prismaStatus: string;
  controlCreditStatus: string;
  go: GoCreditView;
}): { alignment: PaymentAlignment; detail: string } {
  return { alignment: "unchecked", detail: "Historical authority and original ledger require independent reconciliation; no credit or absence is inferred." };
}

/**
 * Read-only inventory of legacy PaymentOrder rows, not a complete payment
 * reconciliation: it excludes ControlPaymentOrder and does not inspect any
 * ledger or provider. Cursor pagination is stable only during a quiescent
 * inventory; new/removed rows require a new pass.
 */
export async function listPaymentReconciliation(take: number, cursor?: string) {
  const limit = Number.isFinite(take) ? Math.min(50, Math.max(1, Math.floor(take))) : 40;
  const afterId = cursor === undefined ? undefined : decodeReconciliationCursor(cursor);
  const page = await prisma.paymentOrder.findMany({
    ...(afterId !== undefined ? { where: { id: { gt: afterId } } } : {}),
    orderBy: { id: "asc" },
    take: limit + 1,
    include: { user: { select: { phone: true } } },
  });
  const more = page.length > limit;
  const orders = page.slice(0, limit);
  const nextCursor = more ? encodeReconciliationCursor(orders[orders.length - 1].id) : null;
  const rows = orders.map(order => ({
    orderId: order.id,
    phone: order.user.phone,
    channel: order.channel,
    amountFen: order.amountFen,
    prismaStatus: order.status,
    controlCreditStatus: order.controlCreditStatus,
    controlLedgerId: order.controlLedgerId,
    controlCreditKey: order.controlCreditKey || null,
    go: "unknown" as const,
    goLedgerId: "",
    goAmountFen: null,
    ...classifyPaymentCredit({ proxy: false, prismaStatus: order.status, controlCreditStatus: order.controlCreditStatus, go: "unknown" }),
    paidAt: order.paidAt,
  }));
  return {
    // Retained as configuration information only; it never determines ownership.
    proxy: walletAuthority() === "control",
    summary: { aligned: 0, mismatch: 0, failed: 0, pending: 0, local: 0, unchecked: rows.length },
    orders: rows,
    nextCursor,
    coverage: { scope: "legacy_payment_order_inventory", controlSubjectOrdersIncluded: false, ledgerEvidenceIncluded: false,
      requiresQuiescentInventory: true, hasMore: more, manualExportRequired: more && nextCursor === null },
  };
}

/** Financial orchestration. Dependencies MUST load the order by the authenticated
 * owner, verify provider responses, and implement the database CAS atomically.
 * No client-supplied identity, amount, or provider evidence is accepted here. */
export type Snapshot = {
  id: string; authority: "local" | "control"; channel: string; status: string;
  amountFen: number; currency: string | null; quoteVersion: string | null; paymentMode: string | null;
  merchantId: string | null; merchantAppId: string | null; providerOrderId: string;
  providerTxnKey: string | null; claimState: "none" | "present" | "unknown";
  receiptState: "none" | "present" | "unknown";
  protocolVersion?: number | null; ledgerInstanceId?: string | null;
  recipientUserId?: string | null; recipientSubject?: string | null;
};
export type QueryEvidence = {
  provider: "wechat" | "alipay"; operation: "query"; orderId: string;
  appId?: string; merchantId?: string; state: string; amountFen?: number;
  currency?: string; transactionId?: string;
};
export type CloseEvidence = { provider: "wechat" | "alipay"; operation: "close"; orderId: string; result: string };
export interface ReconcileDependencies {
  loadOwned(): Promise<Snapshot | null>;
  query(order: Snapshot): Promise<QueryEvidence>;
  close(order: Snapshot): Promise<CloseEvidence>;
  credit(order: Snapshot, evidence: QueryEvidence): Promise<void>;
  closeCas(order: Snapshot): Promise<boolean>;
}
export type ReconcileResult = "not_found" | "manual_reconciliation" | "unresolved" | "pending" | "paid" | "closed";
const id = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9._-]{1,200}$/.test(v);
function provider(c: string): "wechat" | "alipay" | null { return c === "wecom" || c === "wechat" ? "wechat" : c === "alipay" ? "alipay" : null; }
function eligible(o: Snapshot): boolean {
  if (!id(o.id) || !provider(o.channel) || !id(o.merchantId) || !id(o.merchantAppId) ||
      o.paymentMode !== "live" || o.currency !== "CNY" || o.quoteVersion !== "CNY_TOPUP_V1" ||
      !Number.isSafeInteger(o.amountFen) || o.amountFen < 100 || o.amountFen > 5000000) return false;
  if (o.authority === "control") return o.protocolVersion === 2 && id(o.ledgerInstanceId) && id(o.recipientUserId) &&
    o.recipientSubject === `control:${o.ledgerInstanceId}:${o.recipientUserId}`;
  return o.authority === "local";
}
function match(o: Snapshot, e: QueryEvidence): boolean {
  return !!e && e.operation === "query" && e.provider === provider(o.channel) && e.orderId === o.id &&
    e.appId === o.merchantAppId && e.merchantId === o.merchantId;
}
function closable(o: Snapshot): boolean {
  return o.status === "pending" && o.providerOrderId === "" && o.providerTxnKey === null &&
    o.claimState === "none" && o.receiptState === "none";
}
async function consume(o: Snapshot, e: QueryEvidence, deps: ReconcileDependencies): Promise<ReconcileResult> {
  if (!match(o, e)) return "unresolved";
  if (e.state === "paid") {
    if (e.amountFen !== o.amountFen || e.currency !== o.currency || !id(e.transactionId)) return "unresolved";
    await deps.credit(o, e); // existing verified-notice claim and credit path; CAS inside it
    return "paid";
  }
  if (e.state === "unpaid") return "pending";
  if (e.state === "closed" && closable(o)) return await deps.closeCas(o) ? "closed" : "unresolved";
  return "unresolved";
}
export async function reconcileOwnedPayment(mode: "query" | "close", deps: ReconcileDependencies): Promise<ReconcileResult> {
  const raw = await deps.loadOwned();
  if (!raw) return "not_found";
  const order = Object.freeze({ ...raw });
  if (!eligible(order)) return "manual_reconciliation";
  if (order.status !== "pending" && order.status !== "paid") return "unresolved";
  const first = await deps.query(order);
  if (!first) return "unresolved";
  if (mode === "query" || first.state !== "unpaid" || !match(order, first)) return consume(order, first, deps);
  if (!closable(order)) return "unresolved";
  const closed = await deps.close(order);
  if (!closed || closed.operation !== "close" || closed.provider !== provider(order.channel) || closed.orderId !== order.id || closed.result !== "accepted") return "unresolved";
  // A close response alone is never proof; another authenticated query is required.
  return consume(order, await deps.query(order), deps);
}
