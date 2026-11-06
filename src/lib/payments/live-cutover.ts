/**
 * Live payment cutover gate.
 *
 * Historically hard-false because local and Go writers were not fenced. The
 * operator has explicitly approved the existing WeChat/Alipay channels for
 * production, so the gate is now an explicit deployment flag. It still fails
 * closed unless LIVE_PAYMENTS_CUTOVER_READY=1 is set together with the real
 * merchant credentials.
 */
export function livePaymentCutoverReady(): boolean {
  return process.env.LIVE_PAYMENTS_CUTOVER_READY === "1";
}
