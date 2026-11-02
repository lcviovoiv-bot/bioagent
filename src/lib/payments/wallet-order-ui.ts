import type { CheckoutClientPayload } from "@/lib/payments/checkout-client";

export type WalletOrder = { id: string; channel: string; amountFen: number; currency?: string | null; paymentMode?: string | null; status: string; createdAt?: string };
export type StoredCheckout = { ownerId: string; orderId: string; channel: string; amountFen: number; mode: string | null; checkout: CheckoutClientPayload };

/** Only show locally cached checkout data after the owned server order matches it. */
export function restoreCheckout(order: WalletOrder | null, stored: StoredCheckout | null, ownerId: string): CheckoutClientPayload | null {
  if (!order || !stored || !ownerId || stored.ownerId !== ownerId || order.status !== "pending" || order.currency !== "CNY" ||
      stored.orderId !== order.id || stored.channel !== order.channel || stored.amountFen !== order.amountFen ||
      stored.mode !== order.paymentMode || !stored.checkout || typeof stored.checkout !== "object") return null;
  if (order.paymentMode === "sandbox") return stored.checkout.mode === "sandbox" ? stored.checkout : null;
  if (order.paymentMode === "live") return ["qr", "redirect"].includes(stored.checkout.mode ?? "") ? stored.checkout : null;
  return null;
}

export function walletOrderStatus(status: string): string {
  return ({ pending: "待支付", paid: "已支付", expired: "已过期", failed: "支付失败", cancelled: "已取消", canceled: "已取消" } as Record<string, string>)[status] ?? "状态待确认";
}
