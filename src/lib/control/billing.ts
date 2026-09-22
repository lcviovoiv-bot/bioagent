import { InsufficientBalanceError } from "@/lib/billing/wallet";
import { controlServiceToken } from "@/lib/control/config";
import { callControl, type ControlHttp, type ControlUpstream } from "@/lib/control/proxy";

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
