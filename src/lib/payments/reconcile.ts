import { controlProxyEnabled } from "@/lib/control/config";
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
    proxy: controlProxyEnabled(),
    summary: { aligned: 0, mismatch: 0, failed: 0, pending: 0, local: 0, unchecked: rows.length },
    orders: rows,
    nextCursor,
    coverage: { scope: "legacy_payment_order_inventory", controlSubjectOrdersIncluded: false, ledgerEvidenceIncluded: false,
      requiresQuiescentInventory: true, hasMore: more, manualExportRequired: more && nextCursor === null },
  };
}
