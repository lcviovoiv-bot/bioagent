export type BiomasterPlanStep = {
  step_number?: number;
  description?: string;
  tools?: string;
  input_filename?: string[];
  output_filename?: string[];
};

export type BiomasterPlan = { plan?: BiomasterPlanStep[] };

function gatewayUrl() {
  return (process.env.BIOMASTER_GATEWAY || "http://127.0.0.1:43128").replace(/\/$/, "");
}

export function biomasterGatewayUrl() {
  return gatewayUrl();
}

export async function biomasterHealth(): Promise<{ ok: boolean; agents?: string[]; detail?: string }> {
  try {
    const res = await fetch(`${gatewayUrl()}/health`, { cache: "no-store" });
    if (!res.ok) return { ok: false, detail: `HTTP ${res.status}` };
    return (await res.json()) as { ok: boolean; agents?: string[] };
  } catch (e) {
    return { ok: false, detail: e instanceof Error ? e.message : "gateway down" };
  }
}

export async function biomasterPlan(input: {
  goal: string;
  files?: string[];
  taskId?: string;
}): Promise<{ taskId: string; plan: BiomasterPlan; status: string }> {
  const res = await fetch(`${gatewayUrl()}/plan`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
    signal: AbortSignal.timeout(180_000),
  });
  const data = (await res.json()) as { taskId?: string; plan?: BiomasterPlan; detail?: string; status?: string };
  if (!res.ok) throw new Error(data.detail || "BioMaster PLAN failed");
  if (!data.taskId || !data.plan) throw new Error("BioMaster PLAN empty");
  return { taskId: data.taskId, plan: data.plan, status: data.status || "planned" };
}

export async function biomasterExecute(input: {
  taskId: string;
  files?: string[];
  goal?: string;
  workDir?: string;
}): Promise<{ externalId: string; status: string }> {
  const res = await fetch(`${gatewayUrl()}/execute`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
    signal: AbortSignal.timeout(30_000),
  });
  const data = (await res.json()) as { externalId?: string; status?: string; detail?: string; taskId?: string };
  if (!res.ok) throw new Error(data.detail || "BioMaster EXECUTE failed");
  return { externalId: data.externalId || `biomaster-${input.taskId}`, status: data.status || "running" };
}

export async function biomasterStatus(taskId: string): Promise<{
  status: string;
  elapsedSec: number;
  logTail: string;
  error?: string;
  steps?: { step: number; stats?: boolean | null; analyze?: string }[];
}> {
  const id = taskId.replace(/^biomaster-/, "");
  const res = await fetch(`${gatewayUrl()}/jobs/${encodeURIComponent(id)}`, { cache: "no-store" });
  const data = (await res.json()) as {
    status?: string;
    elapsedSec?: number;
    logTail?: string;
    error?: string;
    steps?: { step: number; stats?: boolean | null; analyze?: string }[];
    detail?: string;
  };
  if (!res.ok) throw new Error(data.detail || "BioMaster status failed");
  return {
    status: data.status || "running",
    elapsedSec: data.elapsedSec || 1,
    logTail: data.logTail || "",
    error: data.error,
    steps: data.steps,
  };
}

export async function biomasterStop(taskId: string) {
  const id = taskId.replace(/^biomaster-/, "");
  await fetch(`${gatewayUrl()}/jobs/${encodeURIComponent(id)}/stop`, { method: "POST" }).catch(() => undefined);
}

export function planSteps(plan: BiomasterPlan): string[] {
  return (plan.plan || []).map((s, i) => {
    const n = s.step_number ?? i + 1;
    const tools = s.tools ? `（${s.tools}）` : "";
    return `${n}. ${s.description || "step"}${tools}`;
  });
}
