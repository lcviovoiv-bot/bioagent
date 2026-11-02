/**
 * Deliberately not configurable: historical/local and Go v1 writers are not
 * yet fenced by a common authority. A flag or a new table cannot fence old
 * binaries or establish that an old provider transaction was never credited.
 * Replace this gate only as part of the independently reviewed cutover.
 */
export function livePaymentCutoverReady(): boolean {
  return false;
}
