/** Provider-specific non-success states are intentionally not guessed. */
export function providerState(provider: string, state: string): "paid" | "unpaid" | "closed" | "unknown" {
  if (provider === "wechat") {
    if (state === "SUCCESS") return "paid";
    if (state === "NOTPAY") return "unpaid";
    if (state === "CLOSED") return "closed";
  }
  if (provider === "alipay") {
    if (state === "TRADE_SUCCESS" || state === "TRADE_FINISHED") return "paid";
    if (state === "WAIT_BUYER_PAY") return "unpaid";
    // TRADE_CLOSED can also mean a fully refunded transaction.
  }
  return "unknown";
}
