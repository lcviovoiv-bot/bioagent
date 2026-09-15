/** Invoiceable remainder: paid fen minus pending/issued allocations. Rejected does not occupy amount. */

export const INVOICE_ACTIVE_STATUSES = ["pending", "issued"] as const;
export const INVOICE_STATUSES = ["pending", "issued", "rejected"] as const;
export const INVOICE_TYPES = ["vat_normal", "vat_special"] as const;

export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];
export type InvoiceType = (typeof INVOICE_TYPES)[number];

export const INVOICE_STATUS_LABEL: Record<InvoiceStatus, string> = {
  pending: "待开票",
  issued: "已开票",
  rejected: "已驳回",
};

export const INVOICE_TYPE_LABEL: Record<InvoiceType, string> = {
  vat_normal: "增值税普通发票",
  vat_special: "增值税专用发票",
};

export class InvoiceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvoiceError";
  }
}

export function isInvoiceStatus(value: string): value is InvoiceStatus {
  return (INVOICE_STATUSES as readonly string[]).includes(value);
}

export function isInvoiceType(value: string): value is InvoiceType {
  return (INVOICE_TYPES as readonly string[]).includes(value);
}

export function isActiveInvoiceStatus(status: string): boolean {
  return (INVOICE_ACTIVE_STATUSES as readonly string[]).includes(status);
}

export function remainingInvoiceableFen(
  orderAmountFen: number,
  allocations: { amountFen: number; status: string }[],
): number {
  const used = allocations
    .filter((a) => isActiveInvoiceStatus(a.status))
    .reduce((sum, a) => sum + a.amountFen, 0);
  return orderAmountFen - used;
}

export function assertPositiveFen(amountFen: number, label = "金额"): number {
  if (!Number.isInteger(amountFen) || amountFen <= 0) {
    throw new InvoiceError(`${label}必须为正整数分`);
  }
  return amountFen;
}

export function assertCanAllocate(input: {
  orderAmountFen: number;
  allocations: { amountFen: number; status: string }[];
  requestFen: number;
}): number {
  const requestFen = assertPositiveFen(input.requestFen, "开票金额");
  if (!Number.isInteger(input.orderAmountFen) || input.orderAmountFen <= 0) {
    throw new InvoiceError("充值订单金额无效");
  }
  const remaining = remainingInvoiceableFen(input.orderAmountFen, input.allocations);
  if (requestFen > remaining) {
    throw new InvoiceError(`可开票余额不足：剩余 ${remaining} 分，申请 ${requestFen} 分`);
  }
  return remaining - requestFen;
}
