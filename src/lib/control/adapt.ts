import { CONTROL_SESSION_COOKIE } from "@/lib/control/config";

/** Workbench reads nickname/orgName. Go users expose displayName. */
export function adaptControlUser(user: unknown): unknown {
  if (!user || typeof user !== "object") return user;
  const u = user as Record<string, unknown>;
  const display = typeof u.displayName === "string" ? u.displayName : "";
  const phone = typeof u.phone === "string" ? u.phone : "";
  const nickname =
    typeof u.nickname === "string" && u.nickname ? u.nickname : display || phone;
  return {
    ...u,
    nickname,
    orgName: typeof u.orgName === "string" ? u.orgName : "",
    avatar: typeof u.avatar === "string" ? u.avatar : "",
    department: typeof u.department === "string" ? u.department : "",
    contactName: typeof u.contactName === "string" ? u.contactName : "",
  };
}

export function tokenFromSetCookie(
  setCookies: string[],
  name = CONTROL_SESSION_COOKIE,
): string {
  for (const raw of setCookies) {
    const pair = raw.split(";")[0] ?? "";
    const i = pair.indexOf("=");
    if (i < 0) continue;
    if (pair.slice(0, i).trim() !== name) continue;
    const value = pair.slice(i + 1).trim();
    if (!value) return "";
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  }
  return "";
}

export function asWalletEnvelope(body: unknown): {
  wallet: unknown;
  ledger: unknown[];
  bills: unknown[];
} {
  if (body && typeof body === "object" && "wallet" in body) {
    const wrapped = body as { wallet: unknown; ledger?: unknown; bills?: unknown };
    return {
      wallet: wrapped.wallet,
      ledger: Array.isArray(wrapped.ledger) ? wrapped.ledger : [],
      bills: Array.isArray(wrapped.bills) ? wrapped.bills : [],
    };
  }
  return { wallet: body, ledger: [], bills: [] };
}

export function asJobsEnvelope(body: unknown): { jobs: unknown[] } {
  if (Array.isArray(body)) return { jobs: body };
  if (body && typeof body === "object" && "jobs" in body) {
    const jobs = (body as { jobs: unknown }).jobs;
    return { jobs: Array.isArray(jobs) ? jobs : [] };
  }
  return { jobs: [] };
}

/** Token pad confirmAndSubmit passes to freezeForJob when the client omits it. */
export const CONFIRM_TOKEN_ESTIMATE_FEN = 15;

/**
 * Fill the Go confirm body. An explicit pipelineId is kept. Otherwise copy
 * the Prisma plan's pipeline and resources. Price is copied only when the
 * caller already has one; an omitted price is filled by Go from its catalog.
 * Omitted tokenEstimateFen becomes 15.
 */
export function withConfirmDefaults(
  body: Record<string, unknown>,
  plan?: {
    pipelineId: string;
    pipelinePriceFen?: number;
    sampleCount?: number;
    cpus: number;
    memMb: number;
    timeSec: number;
  } | null,
): Record<string, unknown> {
  const next = { ...body };
  const hasPipeline = typeof next.pipelineId === "string" && next.pipelineId.trim() !== "";
  if (!hasPipeline && plan) {
    next.pipelineId = plan.pipelineId;
    if (plan.pipelinePriceFen != null) next.pipelinePriceFen = plan.pipelinePriceFen;
    if (plan.sampleCount != null) next.sampleCount = plan.sampleCount;
    next.cpus = plan.cpus;
    next.memMb = plan.memMb;
    next.timeSec = plan.timeSec;
  }
  if (next.tokenEstimateFen == null) next.tokenEstimateFen = CONFIRM_TOKEN_ESTIMATE_FEN;
  return next;
}

export function asConfirmEnvelope(body: unknown): { job: unknown; bill: unknown } {
  if (body && typeof body === "object" && "job" in body) {
    const wrapped = body as { job: unknown; bill?: unknown };
    return { job: wrapped.job, bill: wrapped.bill ?? null };
  }
  return { job: body, bill: null };
}

export function asJobEnvelope(body: unknown): { job: unknown; resume: null } {
  if (body && typeof body === "object" && "job" in body) {
    return { job: (body as { job: unknown }).job, resume: null };
  }
  return { job: body, resume: null };
}

/** Go freeze/settle/forfeit return a task bill object. Next callers read `{ bill }`. */
export function asBillEnvelope(body: unknown): { bill: unknown } {
  if (body && typeof body === "object" && "bill" in body) {
    return { bill: (body as { bill: unknown }).bill };
  }
  return { bill: body };
}

const JOB_CREATE_FIELDS = ["cpus", "memMb", "timeSec", "pipelinePriceFen", "tokenEstimateFen"] as const;

/**
 * Plan confirm on the control plane is Go job create (freeze, then mock submit).
 * The path id is the pipeline id unless the body already names one.
 * Draft-only fields such as `useDemoData` stay off the upstream body.
 */
export function jobCreateFromPlanConfirm(planId: string, raw: unknown): Record<string, unknown> {
  const body =
    raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const fromBody = typeof body.pipelineId === "string" ? body.pipelineId.trim() : "";
  const out: Record<string, unknown> = { pipelineId: fromBody || planId };
  for (const key of JOB_CREATE_FIELDS) {
    if (body[key] !== undefined) out[key] = body[key];
  }
  return out;
}
