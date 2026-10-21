import { biomniTool, runBiomniTool } from "@/lib/agent/biomni/registry";

export type ApprovedExecution = {
  runId: string;
  inputHash: string;
  revision: number;
  budget: { cpuSeconds: number; memoryMb: number; maxToolCalls: number };
  plan: Record<string, unknown>;
  userId: string;
  projectId: string;
  signal: AbortSignal;
  onEvent: (type: string, payload: unknown) => Promise<void>;
};

export type ExecutionResult = { text: string; artifacts?: Array<{ name: string; uri: string; mediaType?: string; sizeBytes?: number; sha256: string; metadata?: unknown }> };

/**
 * Execution boundary: configured A1 runs are delegated to an authenticated
 * isolated worker service. The only in-process path is a reviewed native
 * Biomni tool explicitly named by an approved plan; no shell/Python execution
 * is performed in Next or this worker process.
 */
export async function executeApprovedPlan(input: ApprovedExecution): Promise<ExecutionResult> {
  const params = input.plan.params && typeof input.plan.params === "object" ? input.plan.params as Record<string, unknown> : {};
  const toolName = typeof input.plan.biomniTool === "string" ? input.plan.biomniTool : typeof params.biomniTool === "string" ? params.biomniTool : "";
  if (toolName) {
    const tool = biomniTool(toolName);
    if (!tool || tool.kind !== "native") throw new Error("tool_not_runnable_in_process");
    await input.onEvent("tool_start", { toolName });
    const args = input.plan.biomniArgs && typeof input.plan.biomniArgs === "object" ? input.plan.biomniArgs : params.biomniArgs && typeof params.biomniArgs === "object" ? params.biomniArgs : {};
    const text = await runBiomniTool(toolName, JSON.stringify(args), { userId: input.userId, projectId: input.projectId });
    if (/^(错误|error|failed)\s*[:：]/i.test(text)) throw new Error("native_tool_execution_failed");
    await input.onEvent("tool_result", { toolName, result: text });
    return { text };
  }

  const base = process.env.BIOGENIUS_A1_WORKER_URL?.trim();
  const token = process.env.BIOGENIUS_A1_WORKER_TOKEN?.trim();
  if (!base || !token) throw new Error("a1_adapter_unconfigured");
  const parsed = new URL(base);
  if (parsed.protocol !== "https:" && parsed.hostname !== "localhost" && parsed.hostname !== "127.0.0.1") throw new Error("a1_adapter_requires_https");
  const key = `${input.runId}:${input.revision}`;
  const cancelRemote = () => {
    void fetch(new URL(`/v1/approved-runs/${input.runId}`, base), {
      method: "DELETE",
      headers: { authorization: `Bearer ${token}`, "idempotency-key": key },
    }).catch(() => undefined);
  };
  if (input.signal.aborted) cancelRemote();
  input.signal.addEventListener("abort", cancelRemote, { once: true });
  let response: Response;
  try {
    response = await fetch(new URL("/v1/approved-runs/execute", base), {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", "idempotency-key": key },
    body: JSON.stringify({ runId: input.runId, inputHash: input.inputHash, revision: input.revision, budget: input.budget, plan: input.plan }),
    signal: input.signal,
    });
  } catch {
    // Abort/network failure says nothing about whether the remote process exited.
    throw new Error("a1_execution_outcome_unknown");
  } finally {
    input.signal.removeEventListener("abort", cancelRemote);
  }
  if (!response.ok) {
    let errorCode = `a1_adapter_http_${response.status}`;
    let structured = false;
    try {
      const error = await response.json() as { error?: unknown };
      if (typeof error.error === "string" && /^[a-z0-9_]{1,64}$/.test(error.error)) { errorCode = error.error; structured = true; }
    } catch { /* non-JSON error */ }
    const preStartRejection = new Set(["tool_call_budget_enforcement_unavailable", "a1_disabled", "sandbox_policy_required", "biomni_source_lock_mismatch", "a1_process_start_failed"]);
    if (!structured || (!preStartRejection.has(errorCode) && !["unauthorized", "invalid_json", "request_too_large"].includes(errorCode))) throw new Error("a1_execution_outcome_unknown");
    throw new Error(errorCode);
  }
  let body: { status?: unknown; text?: unknown; artifacts?: unknown };
  try { body = await response.json() as typeof body; }
  catch { throw new Error("a1_execution_outcome_unknown"); }
  if (body.status !== "completed" || typeof body.text !== "string") throw new Error("a1_adapter_invalid_result");
  if (body.artifacts !== undefined && (!Array.isArray(body.artifacts) || !body.artifacts.every(isArtifact))) throw new Error("a1_adapter_invalid_artifacts");
  const artifacts = Array.isArray(body.artifacts) ? body.artifacts.filter(isArtifact) : [];
  await input.onEvent("worker_observation", { adapter: "a1-http", status: body.status });
  return { text: body.text, artifacts };
}

function isArtifact(value: unknown): value is NonNullable<ExecutionResult["artifacts"]>[number] {
  if (!value || typeof value !== "object") return false;
  const a = value as Record<string, unknown>;
  return typeof a.name === "string" && typeof a.uri === "string" && typeof a.sha256 === "string" && /^[a-f0-9]{64}$/i.test(a.sha256) &&
    (a.mediaType === undefined || typeof a.mediaType === "string") && (a.sizeBytes === undefined || (Number.isSafeInteger(a.sizeBytes) && Number(a.sizeBytes) >= 0));
}
