export type BiogeniusPlanStep = {
  step_number?: number;
  description?: string;
  tools?: string;
  input_filename?: string[];
  output_filename?: string[];
};

export type BiogeniusPlan = { plan?: BiogeniusPlanStep[] };

export type BiogeniusStepStatus = {
  step: number;
  execute?: string;
  debug?: string;
  check?: string;
  stats?: boolean | null;
  analyze?: string;
  checkRecord?: { step: number; status: string; analysis?: string };
};

export const BIOGENIUS_GATEWAY_TOKEN_HEADER = "X-BioGenius-Gateway-Token";

function gatewayUrl() {
  return (process.env.BIOGENIUS_GATEWAY || "http://127.0.0.1:43128").replace(/\/$/, "");
}

export function biogeniusGatewayUrl() {
  return gatewayUrl();
}

/** Explicit test mode: allows gateway calls without the service token. Never enable in production. */
export function biogeniusGatewayTestMode() {
  return process.env.BIOGENIUS_GATEWAY_TEST_MODE === "1";
}

function gatewayToken() {
  return (process.env.BIOGENIUS_GATEWAY_TOKEN || "").trim();
}

/** True when the web app is allowed to call the Python BioGenius gateway. */
export function biogeniusGatewayConfigured(): boolean {
  return Boolean(gatewayToken()) || biogeniusGatewayTestMode();
}

/**
 * Fail closed: without BIOGENIUS_GATEWAY_TOKEN the client refuses to call the
 * gateway (outside explicit BIOGENIUS_GATEWAY_TEST_MODE=1). The gateway rejects
 * every endpoint except GET /health without the token, so calling it anyway
 * could only produce 401/503 errors — better to fail with a clear config error.
 */
function requireGatewayToken(): string {
  const token = gatewayToken();
  if (!token && !biogeniusGatewayTestMode()) {
    throw new Error(
      "BIOGENIUS_GATEWAY_TOKEN is not configured — refusing to call the BioGenius gateway (fail closed); set it in .env (see .env.example)",
    );
  }
  return token;
}

function gatewayHeaders(): Record<string, string> {
  const token = requireGatewayToken();
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (token) headers[BIOGENIUS_GATEWAY_TOKEN_HEADER] = token;
  return headers;
}

function gatewayAuthHeaders(): Record<string, string> {
  const token = requireGatewayToken();
  return token ? { [BIOGENIUS_GATEWAY_TOKEN_HEADER]: token } : {};
}

async function parseJson(res: Response) {
  const data = (await res.json()) as Record<string, unknown>;
  if (!res.ok) {
    const detail = data.detail;
    const msg =
      typeof detail === "string"
        ? detail
        : typeof detail === "object" && detail !== null
          ? JSON.stringify(detail)
          : `HTTP ${res.status}`;
    throw new Error(msg);
  }
  return data;
}

export async function biogeniusHealth(): Promise<{ ok: boolean; agents?: string[]; detail?: string }> {
  try {
    const res = await fetch(`${gatewayUrl()}/health`, { cache: "no-store", headers: gatewayAuthHeaders() });
    if (!res.ok) return { ok: false, detail: `HTTP ${res.status}` };
    return (await res.json()) as { ok: boolean; agents?: string[] };
  } catch (e) {
    return { ok: false, detail: e instanceof Error ? e.message : "gateway down" };
  }
}

export type BiogeniusChainStep = {
  sku: string;
  fiDir?: string;
  label: string;
  layer?: string;
  phase?: number;
  spatialStep?: string;
};

export async function biogeniusPlan(input: {
  goal: string;
  files?: string[];
  /**
   * Deprecated and never sent: the gateway generates taskId server-side and
   * returns it in the response; client-chosen task ids are not accepted.
   */
  taskId?: string;
  /** When set, gateway writes PLAN.json from template — LLM only fills params, not steps. */
  chainTemplateId?: string;
  chainSteps?: BiogeniusChainStep[];
}): Promise<{ taskId: string; plan: BiogeniusPlan; status: string; workflowStage?: string }> {
  const { goal, files, chainTemplateId, chainSteps } = input;
  const res = await fetch(`${gatewayUrl()}/plan`, {
    method: "POST",
    headers: gatewayHeaders(),
    body: JSON.stringify({ goal, files, chainTemplateId, chainSteps }),
    signal: AbortSignal.timeout(180_000),
  });
  const data = await parseJson(res);
  if (!data.taskId || !data.plan) throw new Error("BioGenius PLAN empty");
  return {
    taskId: String(data.taskId),
    plan: data.plan as BiogeniusPlan,
    status: String(data.status || "planned"),
    workflowStage: String(data.workflowStage || "confirm"),
  };
}

export async function biogeniusConfirm(input: {
  taskId: string;
  confirmToken: string;
}): Promise<{ taskId: string; workflowStage: string; confirmToken: string }> {
  const res = await fetch(`${gatewayUrl()}/confirm`, {
    method: "POST",
    headers: gatewayHeaders(),
    body: JSON.stringify(input),
    signal: AbortSignal.timeout(30_000),
  });
  const data = await parseJson(res);
  return {
    taskId: String(data.taskId),
    workflowStage: String(data.workflowStage || "execute"),
    confirmToken: String(data.confirmToken || input.confirmToken),
  };
}

export async function biogeniusExecuteStep(input: {
  taskId: string;
  step: number;
  files?: string[];
  /** Must resolve inside the gateway allowlist (BIOGENIUS_WORK_DIR_ROOTS) or the request is rejected 400. */
  workDir?: string;
}): Promise<{ passed: boolean; phase: string; step: number }> {
  const res = await fetch(`${gatewayUrl()}/execute-step`, {
    method: "POST",
    headers: gatewayHeaders(),
    body: JSON.stringify(input),
    signal: AbortSignal.timeout(300_000),
  });
  const data = await parseJson(res);
  return { passed: Boolean(data.passed), phase: "execute", step: input.step };
}

export async function biogeniusDebugStep(input: {
  taskId: string;
  step: number;
  files?: string[];
}): Promise<{ passed: boolean; phase: string; step: number }> {
  const res = await fetch(`${gatewayUrl()}/debug`, {
    method: "POST",
    headers: gatewayHeaders(),
    body: JSON.stringify(input),
    signal: AbortSignal.timeout(300_000),
  });
  const data = await parseJson(res);
  return { passed: Boolean(data.passed), phase: "debug", step: input.step };
}

export async function biogeniusCheckStep(input: {
  taskId: string;
  step: number;
  /** Must resolve inside the gateway allowlist (BIOGENIUS_WORK_DIR_ROOTS) or the request is rejected 400. */
  workDir?: string;
}): Promise<{ passed: boolean; checkRecord?: { analysis?: string; status?: string } }> {
  const res = await fetch(`${gatewayUrl()}/check`, {
    method: "POST",
    headers: gatewayHeaders(),
    body: JSON.stringify(input),
    signal: AbortSignal.timeout(120_000),
  });
  const data = await parseJson(res);
  return {
    passed: Boolean(data.passed),
    checkRecord: data.checkRecord as { analysis?: string; status?: string } | undefined,
  };
}

export async function biogeniusExecute(input: {
  taskId: string;
  files?: string[];
  goal?: string;
  /** Must resolve inside the gateway allowlist (BIOGENIUS_WORK_DIR_ROOTS) or the request is rejected 400. */
  workDir?: string;
  confirmToken?: string;
}): Promise<{ externalId: string; status: string }> {
  const res = await fetch(`${gatewayUrl()}/execute`, {
    method: "POST",
    headers: gatewayHeaders(),
    body: JSON.stringify(input),
    signal: AbortSignal.timeout(30_000),
  });
  const data = await parseJson(res);
  return { externalId: String(data.externalId || `biogenius-${input.taskId}`), status: String(data.status || "running") };
}

export async function biogeniusStatus(taskId: string): Promise<{
  status: string;
  workflowStage: string;
  elapsedSec: number;
  logTail: string;
  error?: string;
  confirmed?: boolean;
  checkFailed?: boolean;
  reportBlocked?: boolean;
  currentStep?: number;
  totalSteps?: number;
  steps?: BiogeniusStepStatus[];
  events?: Array<Record<string, unknown>>;
}> {
  const id = taskId.replace(/^biogenius-/, "");
  const res = await fetch(`${gatewayUrl()}/jobs/${encodeURIComponent(id)}`, {
    cache: "no-store",
    headers: gatewayAuthHeaders(),
  });
  const data = await parseJson(res);
  return {
    status: String(data.status || "running"),
    workflowStage: String(data.workflowStage || "plan"),
    elapsedSec: Number(data.elapsedSec || 1),
    logTail: String(data.logTail || ""),
    error: data.error ? String(data.error) : undefined,
    confirmed: Boolean(data.confirmed),
    checkFailed: Boolean(data.checkFailed),
    reportBlocked: Boolean(data.reportBlocked),
    currentStep: Number(data.currentStep || 0),
    totalSteps: Number(data.totalSteps || 0),
    steps: data.steps as BiogeniusStepStatus[] | undefined,
    events: data.events as Array<Record<string, unknown>> | undefined,
  };
}

export async function biogeniusEvents(taskId: string, after = 0): Promise<{
  events: Array<Record<string, unknown>>;
  next: number;
}> {
  const id = taskId.replace(/^biogenius-/, "");
  const res = await fetch(
    `${gatewayUrl()}/jobs/${encodeURIComponent(id)}/events?after=${Math.max(0, Math.floor(after))}`,
    { cache: "no-store", headers: gatewayAuthHeaders() },
  );
  const data = await parseJson(res);
  return {
    events: Array.isArray(data.events) ? (data.events as Array<Record<string, unknown>>) : [],
    next: Number(data.next || after),
  };
}

export async function biogeniusStop(taskId: string) {
  const id = taskId.replace(/^biogenius-/, "");
  await fetch(`${gatewayUrl()}/jobs/${encodeURIComponent(id)}/stop`, {
    method: "POST",
    headers: gatewayHeaders(),
  }).catch(() => undefined);
}

export function planSteps(plan: BiogeniusPlan): string[] {
  return (plan.plan || []).map((s, i) => {
    const n = s.step_number ?? i + 1;
    const tools = s.tools ? `（${s.tools}）` : "";
    return `${n}. ${s.description || "step"}${tools}`;
  });
}
