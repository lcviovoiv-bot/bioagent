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

function gatewayUrl() {
  return (process.env.BIOGENIUS_GATEWAY || "http://127.0.0.1:43128").replace(/\/$/, "");
}

export function biogeniusGatewayUrl() {
  return gatewayUrl();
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
    const res = await fetch(`${gatewayUrl()}/health`, { cache: "no-store" });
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
  taskId?: string;
  /** When set, gateway writes PLAN.json from template — LLM only fills params, not steps. */
  chainTemplateId?: string;
  chainSteps?: BiogeniusChainStep[];
}): Promise<{ taskId: string; plan: BiogeniusPlan; status: string; workflowStage?: string }> {
  const res = await fetch(`${gatewayUrl()}/plan`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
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
    headers: { "Content-Type": "application/json" },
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
  workDir?: string;
}): Promise<{ passed: boolean; phase: string; step: number }> {
  const res = await fetch(`${gatewayUrl()}/execute-step`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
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
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
    signal: AbortSignal.timeout(300_000),
  });
  const data = await parseJson(res);
  return { passed: Boolean(data.passed), phase: "debug", step: input.step };
}

export async function biogeniusCheckStep(input: {
  taskId: string;
  step: number;
  workDir?: string;
}): Promise<{ passed: boolean; checkRecord?: { analysis?: string; status?: string } }> {
  const res = await fetch(`${gatewayUrl()}/check`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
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
  workDir?: string;
  confirmToken?: string;
}): Promise<{ externalId: string; status: string }> {
  const res = await fetch(`${gatewayUrl()}/execute`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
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
}> {
  const id = taskId.replace(/^biogenius-/, "");
  const res = await fetch(`${gatewayUrl()}/jobs/${encodeURIComponent(id)}`, { cache: "no-store" });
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
  };
}

export async function biogeniusStop(taskId: string) {
  const id = taskId.replace(/^biogenius-/, "");
  await fetch(`${gatewayUrl()}/jobs/${encodeURIComponent(id)}/stop`, { method: "POST" }).catch(() => undefined);
}

export function planSteps(plan: BiogeniusPlan): string[] {
  return (plan.plan || []).map((s, i) => {
    const n = s.step_number ?? i + 1;
    const tools = s.tools ? `（${s.tools}）` : "";
    return `${n}. ${s.description || "step"}${tools}`;
  });
}
