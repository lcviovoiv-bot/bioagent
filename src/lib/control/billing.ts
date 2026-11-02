import { InsufficientBalanceError } from "@/lib/billing/wallet";
import { controlServiceToken } from "@/lib/control/config";
import { callControl, type ControlHttp, type ControlUpstream } from "@/lib/control/proxy";
import { sessionTokenFromRequest } from "@/lib/control/proxy";
import { livePaymentCutoverReady } from "@/lib/payments/live-cutover";

const SERVICE_HEADER = "x-biogenius-service-token";

export class ControlCallError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
    this.name = "ControlCallError";
  }
}

export type ControlWallet = {
  userId?: string;
  availableFen: number;
  frozenFen: number;
  updatedAt?: string;
  alreadyCredited?: boolean;
};

export type ControlLedger = {
  id: string;
  userId: string;
  kind: string;
  amountFen: number;
  availableAfterFen: number;
  frozenAfterFen: number;
  note: string;
  createdAt: string;
};

function httpOrThrow(up: ControlUpstream | { kind: "no_token" }): ControlHttp {
  if (up.kind === "no_token") throw new ControlCallError("control_service_unconfigured", 500);
  if (up.kind === "unreachable") throw new ControlCallError("control_unreachable", 502);
  if (up.kind === "too_large") throw new ControlCallError("payload_too_large", 413);
  if (up.kind === "bad_base") throw new ControlCallError("control_url_invalid", 500);
  return up;
}

function throwIfError(up: ControlHttp): void {
  if (up.status >= 200 && up.status < 300) return;
  const body = (up.json && typeof up.json === "object" ? up.json : {}) as {
    error?: string;
    needFen?: number;
    availableFen?: number;
  };
  if (up.status === 402 && typeof body.needFen === "number") {
    throw new InsufficientBalanceError(body.needFen, typeof body.availableFen === "number" ? body.availableFen : 0);
  }
  throw new ControlCallError(typeof body.error === "string" ? body.error : "control_error", up.status);
}

export type ControlCreditResult = ControlWallet & {
  ledgerId: string;
  /** Null when the control response omitted the ledger amount. */
  ledgerAmountFen: number | null;
};

function asWallet(body: unknown): ControlWallet {
  const w = (body && typeof body === "object" ? body : {}) as Partial<ControlWallet>;
  return {
    userId: typeof w.userId === "string" ? w.userId : undefined,
    availableFen: typeof w.availableFen === "number" ? w.availableFen : 0,
    frozenFen: typeof w.frozenFen === "number" ? w.frozenFen : 0,
    updatedAt: typeof w.updatedAt === "string" ? w.updatedAt : undefined,
    alreadyCredited: w.alreadyCredited === true,
  };
}

function asCredit(body: unknown): ControlCreditResult {
  const extra = (body && typeof body === "object" ? body : {}) as { ledgerId?: unknown; ledgerAmountFen?: unknown };
  return {
    ...asWallet(body),
    ledgerId: typeof extra.ledgerId === "string" ? extra.ledgerId : "",
    ledgerAmountFen: typeof extra.ledgerAmountFen === "number" ? extra.ledgerAmountFen : null,
  };
}

async function serviceCall(path: string, method: string, body: unknown): Promise<ControlHttp> {
  const token = controlServiceToken();
  if (!token) throw new ControlCallError("control_service_unconfigured", 500);
  const up = await callControl(new Request(`http://control.internal${path}`), path, {
    method,
    body: body == null ? null : JSON.stringify(body),
    headers: {
      "content-type": "application/json",
      [SERVICE_HEADER]: token,
    },
  });
  const http = httpOrThrow(up);
  throwIfError(http);
  return http;
}

function safePhone(phone: string): string {
  if (!/^[0-9]{8,20}$/.test(phone)) throw new ControlCallError("invalid phone", 400);
  return phone;
}

/** Session-user recharge. Forwards zs_session. Idempotency key posts at most once. */
export async function creditSessionWallet(
  req: Request,
  input: { amountFen: number; note: string; idempotencyKey: string },
): Promise<ControlCreditResult> {
  const up = httpOrThrow(
    await callControl(req, "/v1/wallet/recharge", {
      method: "POST",
      body: JSON.stringify({
        amountFen: input.amountFen,
        note: input.note,
        idempotencyKey: input.idempotencyKey,
      }),
    }),
  );
  throwIfError(up);
  return asCredit(up.json);
}

export async function readSessionWallet(req: Request): Promise<ControlWallet> {
  const up = httpOrThrow(await callControl(req, "/v1/wallet", { method: "GET" }));
  throwIfError(up);
  return asWallet(up.json);
}

/** Provider notify credit. No user cookie; Go looks the wallet up by phone. */
export async function creditWalletByPhone(input: {
  phone: string;
  amountFen: number;
  note: string;
  idempotencyKey: string;
}): Promise<ControlCreditResult> {
  const http = await serviceCall("/v1/internal/wallet/credit", "POST", {
    phone: safePhone(input.phone),
    amountFen: input.amountFen,
    note: input.note,
    idempotencyKey: input.idempotencyKey,
  });
  return asCredit(http.json);
}

/** Live check of one Go credit. Null means the control plane could not be read. */
export async function lookupControlCredit(
  phone: string,
  idempotencyKey: string,
): Promise<{ found: true; ledgerId: string; amountFen: number } | { found: false } | null> {
  const key = idempotencyKey.trim();
  if (!key || key.length > 200) return null;
  let http;
  try {
    http = await serviceCall("/v1/internal/wallet/credit/lookup", "POST", {
      phone: safePhone(phone),
      idempotencyKey: key,
    });
  } catch {
    return null;
  }
  const body = (http.json && typeof http.json === "object" ? http.json : {}) as {
    found?: unknown;
    ledgerId?: unknown;
    amountFen?: unknown;
  };
  if (body.found !== true) return { found: false };
  return {
    found: true,
    ledgerId: typeof body.ledgerId === "string" ? body.ledgerId : "",
    amountFen: typeof body.amountFen === "number" ? body.amountFen : 0,
  };
}

export async function adjustWalletByPhone(input: {
  phone: string;
  amountFen: number;
  note: string;
}): Promise<{ wallet: ControlWallet; ledger: ControlLedger }> {
  const http = await serviceCall("/v1/internal/wallet/adjust", "POST", {
    phone: safePhone(input.phone),
    amountFen: input.amountFen,
    note: input.note,
  });
  const body = (http.json && typeof http.json === "object" ? http.json : {}) as {
    wallet?: unknown;
    ledger?: ControlLedger;
  };
  const ledger = body.ledger;
  if (!ledger || typeof ledger.id !== "string") {
    throw new ControlCallError("control_error", 502);
  }
  return { wallet: asWallet(body.wallet), ledger };
}

/** Session-less settle/forfeit for Next jobs whose freeze lives in Go. Idempotent 409 is success. */
export async function releaseControlBill(jobId: string, actualFen: number, mode: "settle" | "forfeit"): Promise<unknown> {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(jobId)) throw new ControlCallError("invalid id", 400);
  const path = mode === "forfeit" ? "/v1/internal/wallet/forfeit" : "/v1/internal/wallet/settle";
  const http = await serviceCall(path, "POST", { jobId, actualFen: Math.max(0, Math.round(actualFen)) });
  return http.json;
}

/** `no` only on a definite 404. Transport and auth failures stay `unknown`. */
export async function controlUserByPhone(phone: string): Promise<"yes" | "no" | "unknown"> {
  const token = controlServiceToken();
  if (!token) return "unknown";
  let safe: string;
  try {
    safe = safePhone(phone);
  } catch {
    return "unknown";
  }
  const up = await callControl(new Request(`http://control.internal/v1/internal/wallets/${safe}`), `/v1/internal/wallets/${safe}`, {
    method: "GET",
    body: null,
    headers: { [SERVICE_HEADER]: token },
  });
  if (up.kind !== "http") return "unknown";
  if (up.status === 404) return "no";
  if (up.status >= 200 && up.status < 300) return "yes";
  return "unknown";
}

/** Null when the phone is not a Go user. Other failures throw. */
export async function lookupWalletByPhone(phone: string): Promise<{ wallet: ControlWallet; ledger: ControlLedger[] } | null> {
  const token = controlServiceToken();
  if (!token) return null;
  let safe: string;
  try {
    safe = safePhone(phone);
  } catch {
    return null;
  }
  const up = await callControl(new Request(`http://control.internal/v1/internal/wallets/${safe}`), `/v1/internal/wallets/${safe}`, {
    method: "GET",
    body: null,
    headers: { [SERVICE_HEADER]: token },
  });
  if (up.kind !== "http") return null;
  if (up.status === 404) return null;
  throwIfError(up);
  const body = (up.json && typeof up.json === "object" ? up.json : {}) as { wallet?: unknown; ledger?: unknown };
  const ledger = Array.isArray(body.ledger) ? (body.ledger as ControlLedger[]) : [];
  return { wallet: asWallet(body.wallet), ledger };
}

export async function forfeitControlJob(jobId: string, actualFen: number): Promise<unknown> {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(jobId)) throw new ControlCallError("invalid id", 400);
  const http = await serviceCall(`/v1/internal/jobs/${jobId}/forfeit`, "POST", { actualFen });
  return http.json;
}

// Payment v2 is deliberately separate from the permissive legacy wallet parsers.
export type ControlPaymentBindingV2 = {
  protocolVersion: 2;
  ledgerInstanceId: string;
  recipientUserId: string;
  recipientSubject: string;
};

export type ControlPaymentCreditV2Input = ControlPaymentBindingV2 & {
  paymentKey: string;
  amountFen: number;
  currency: "CNY";
  mode: "live";
  provider: "wechat" | "alipay" | "unionpay";
  merchantId: string;
  providerTransactionId: string;
};

export type ControlPaymentReceiptV2 = ControlPaymentCreditV2Input & {
  ledgerId: string;
  writerEpoch: string;
  createdAt: string;
};

const PAYMENT_BINDING_FIELDS = ["protocolVersion", "ledgerInstanceId", "recipientUserId", "recipientSubject"] as const;
const PAYMENT_INPUT_FIELDS = [...PAYMENT_BINDING_FIELDS, "paymentKey", "amountFen", "currency", "mode", "provider", "merchantId", "providerTransactionId"] as const;
const PAYMENT_RECEIPT_FIELDS = [...PAYMENT_INPUT_FIELDS, "ledgerId", "writerEpoch", "createdAt"] as const;
const PAYMENT_IDENTIFIER = /^[A-Za-z0-9._-]{1,200}$/;
const PAYMENT_KEY = /^[A-Za-z0-9:._-]{1,200}$/;

function paymentV2Error(status = 503): ControlCallError {
  return new ControlCallError(status === 409 ? "control_payment_receipt_conflict" : "control_payment_v2_unavailable", status);
}

function paymentRecord(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw paymentV2Error();
  const object = value as Record<string, unknown>;
  const actual = Object.keys(object);
  if (actual.length !== keys.length || keys.some(key => !Object.prototype.hasOwnProperty.call(object, key))) throw paymentV2Error();
  return object;
}

function paymentIdentifier(value: unknown): value is string {
  return typeof value === "string" && value === value.trim() && PAYMENT_IDENTIFIER.test(value);
}

function parsePaymentBinding(value: unknown): ControlPaymentBindingV2 {
  const row = paymentRecord(value, PAYMENT_BINDING_FIELDS);
  if (row.protocolVersion !== 2 || !paymentIdentifier(row.ledgerInstanceId) || !paymentIdentifier(row.recipientUserId) ||
      row.recipientSubject !== `control:${row.ledgerInstanceId}:${row.recipientUserId}`) throw paymentV2Error();
  return { protocolVersion: 2, ledgerInstanceId: row.ledgerInstanceId, recipientUserId: row.recipientUserId, recipientSubject: row.recipientSubject as string };
}

function validatePaymentInput(value: unknown): ControlPaymentCreditV2Input {
  const row = paymentRecord(value, PAYMENT_INPUT_FIELDS);
  const binding = parsePaymentBinding(Object.fromEntries(PAYMENT_BINDING_FIELDS.map(key => [key, row[key]])));
  if (typeof row.paymentKey !== "string" || row.paymentKey !== row.paymentKey.trim() || !PAYMENT_KEY.test(row.paymentKey) ||
      typeof row.amountFen !== "number" || !Number.isSafeInteger(row.amountFen) || row.amountFen < 100 || row.amountFen > 5_000_000 ||
      row.currency !== "CNY" || row.mode !== "live" || typeof row.provider !== "string" || !["wechat", "alipay", "unionpay"].includes(row.provider) ||
      !paymentIdentifier(row.merchantId) || !paymentIdentifier(row.providerTransactionId)) throw paymentV2Error();
  return { ...binding, paymentKey: row.paymentKey, amountFen: row.amountFen, currency: "CNY", mode: "live",
    provider: row.provider as ControlPaymentCreditV2Input["provider"], merchantId: row.merchantId, providerTransactionId: row.providerTransactionId };
}

function paymentReceiptTime(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?(?:Z|([+-])(\d{2}):(\d{2}))$/.exec(value);
  if (!match || value !== value.trim()) return false;
  const [, y, m, d, h, minute, second, , offsetH, offsetM] = match;
  const year = Number(y), month = Number(m), day = Number(d);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return year >= 1 && month >= 1 && month <= 12 && day >= 1 && day <= days[month - 1] &&
    Number(h) <= 23 && Number(minute) <= 59 && Number(second) <= 59 &&
    (offsetH === undefined || (Number(offsetH) <= 23 && Number(offsetM) <= 59)) && Number.isFinite(Date.parse(value));
}

function parsePaymentReceipt(value: unknown, expected: ControlPaymentCreditV2Input): ControlPaymentReceiptV2 {
  const row = paymentRecord(value, PAYMENT_RECEIPT_FIELDS);
  const input = validatePaymentInput(Object.fromEntries(PAYMENT_INPUT_FIELDS.map(key => [key, row[key]])));
  if (PAYMENT_INPUT_FIELDS.some(key => input[key] !== expected[key])) throw paymentV2Error(409);
  if (!paymentIdentifier(row.ledgerId) || !paymentIdentifier(row.writerEpoch) || !paymentReceiptTime(row.createdAt)) throw paymentV2Error();
  return { ...input, ledgerId: row.ledgerId, writerEpoch: row.writerEpoch, createdAt: row.createdAt };
}

type PaymentV2Path = "/v2/internal/wallet/payment-recipient" | "/v2/internal/wallet/payment-credit" | "/v2/internal/wallet/payment-credit/lookup";

async function paymentV2Call(path: PaymentV2Path, body: unknown, sessionRequest?: Request): Promise<unknown> {
  const token = controlServiceToken();
  if (!token || token !== token.trim()) throw paymentV2Error();
  // No incoming user credential is accepted on service-only credit/lookup.
  const req = sessionRequest ?? new Request(`http://control.internal${path}`);
  let up: ControlUpstream;
  try {
    up = await callControl(req, path, { method: path.endsWith("payment-recipient") ? "GET" : "POST",
      body: body === null ? null : JSON.stringify(body), headers: { "content-type": "application/json", [SERVICE_HEADER]: token } });
  } catch { throw paymentV2Error(); }
  if (up.kind !== "http") throw paymentV2Error();
  if (up.status === 409) throw paymentV2Error(409);
  if (up.status === 401 || up.status === 403) throw new ControlCallError("control_payment_v2_unauthorized", up.status);
  if (up.status !== 200 || !/^application\/json(?:\s*;|$)/i.test(up.contentType) || up.text.length > 8192) throw paymentV2Error();
  return up.json;
}

/** Resolve only through the authenticated user session AND service token; persist this immutable binding. */
export async function resolveControlPaymentRecipientV2(req: Request): Promise<ControlPaymentBindingV2> {
  if (!sessionTokenFromRequest(req)) throw new ControlCallError("control_payment_v2_session_required", 401);
  return parsePaymentBinding(await paymentV2Call("/v2/internal/wallet/payment-recipient", null, req));
}

/** A malformed/unknown response never counts as credit success. No automatic retry or legacy fallback. */
export async function creditControlPaymentV2(input: ControlPaymentCreditV2Input): Promise<{ receipt: ControlPaymentReceiptV2; replayed: boolean }> {
  if (!livePaymentCutoverReady()) throw new ControlCallError("payment_live_cutover_not_ready", 503);
  const expected = validatePaymentInput(input);
  const body = paymentRecord(await paymentV2Call("/v2/internal/wallet/payment-credit", expected), ["receipt", "replayed"]);
  if (typeof body.replayed !== "boolean") throw paymentV2Error();
  return { receipt: parsePaymentReceipt(body.receipt, expected), replayed: body.replayed };
}

/** Full expected snapshot is required even though Go lookup accepts only binding + key. */
export async function lookupControlPaymentCreditV2(input: ControlPaymentCreditV2Input): Promise<{ found: true; receipt: ControlPaymentReceiptV2 } | { found: false; receipt: null }> {
  const expected = validatePaymentInput(input);
  const query = { protocolVersion: expected.protocolVersion, ledgerInstanceId: expected.ledgerInstanceId,
    recipientUserId: expected.recipientUserId, recipientSubject: expected.recipientSubject, paymentKey: expected.paymentKey };
  const body = paymentRecord(await paymentV2Call("/v2/internal/wallet/payment-credit/lookup", query), ["found", "receipt"]);
  if (body.found === false && body.receipt === null) return { found: false, receipt: null };
  if (body.found !== true) throw paymentV2Error();
  return { found: true, receipt: parsePaymentReceipt(body.receipt, expected) };
}
