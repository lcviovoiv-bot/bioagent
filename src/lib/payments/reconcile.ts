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
