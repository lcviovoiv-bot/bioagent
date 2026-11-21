import { parseAuthorityJson } from "@/lib/agent/runtime/a1-strict-json";
import type { A1DispatchEnvelope } from "@/lib/agent/runtime/a1-dispatch-authority";
import { biomniTool, runBiomniTool } from "@/lib/agent/biomni/registry";
import { computeRpcRequestDigest } from "./worker";
import { collectReviewedResult, executeReviewedTool, prepareReviewedTool } from "./reviewed-adapter";
import type { ResolvedReferenceMount } from "@/lib/agent/runtime/reference-mounts";
import type { StagedInputsSnapshot } from "@/lib/agent/runtime/input-staging";
import { authorizedDataPlaneLoopback, collectScientificOutputs, executeLoopbackAuthorizedRun, prepareScientificInputs, readTextLimited, scientificDataPolicyEnabled, scientificDispatchReceipt, scientificWireRequestDigest, type ScientificWireExtras } from "./scientific-data-adapter";

/**
 * One bounded line per A1 seam: which stage refused and, when there is one, the
 * peer's own short code. The run keeps failing with the same stable code; this
 * only makes the reason visible, because a transport that hides its status
 * turned a configuration mismatch into a code hunt. Never bytes, never tokens.
 */
function traceA1(stage: string, detail?: unknown): void {
  const text = detail instanceof Error ? `${detail.name}:${detail.message}` : String(detail ?? "");
  console.error("[a1-adapter]", stage, text.replace(/\s+/g, " ").slice(0, 200));
}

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
  /**
   * WB5B: verified readonly reference mounts — a SEPARATE, readonly input
   * channel, never part of the writable plan params. Host paths are already
   * server-derived; consumers only see identity + container alias.
   */
  referenceMounts?: ResolvedReferenceMount[];
  /**
   * WB5S: verified staged inputs — real bytes re-derived from the approving
   * inputFileIds. Identity-only (no host paths, no prompt-only names); the
   * isolated worker mounts the verified bytes into the A1 project-private dir.
   */
  stagedInputs?: StagedInputsSnapshot;
  /** Node worker closure; never copied from plan/params or sent in the effect body. */
  prepareA1Dispatch?: (requestDigest: string) => Promise<A1DispatchEnvelope>;
  /** Trusted worker-side observer; HTTP acknowledgement is never terminal proof. */
  waitA1Completion?: (envelope: A1DispatchEnvelope) => Promise<ExecutionResult>;
};

export type ExecutionResult = { text: string; artifacts?: Array<{ name: string; uri: string; mediaType?: string; sizeBytes?: number; sha256: string; metadata?: unknown }> };

export type RemoteExecutionStatus = {
  runId: string;
  revision: number;
  requestDigest: string;
  status: "running" | "cancel_requested" | "execution_unknown" | "completed" | "failed" | "cancelled" | "cancellation_retention_expired";
  errorCode?: string;
  endedAt?: string;
  cleanupVerified?: boolean;
  response?: ExecutionResult;
};

const STATUS_TIMEOUT_MS = 5_000;
const MAX_STATUS_BYTES = 1_100_000;
const UTC_ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|\+00:00)$/;

/** Exact RPC errors whose implementations prove no A1 child was launched. */
export const RPC_PRE_EXECUTION_FAILURE_CODES = new Set([
  // HTTP/auth/request validation and RPC preflight happen before a durable run
  // is created or before its executor is invoked.
  "unauthorized", "invalid_json", "request_too_large", "request_object_required",
  "invalid_run_id", "invalid_revision", "idempotency_key_mismatch", "invalid_input_hash",
  "budget_required", "cpu_budget_exceeded", "memory_budget_exceeded", "preflight_tool_call_budget_invalid",
  "approved_plan_required", "approved_plan_invalid", "a1_adapter_disabled", "worker_auth_not_configured",
  "sandbox_policy_unverified", "egress_policy_unverified", "restricted_posix_runtime_required",
  "root_worker_forbidden", "service_uid_mismatch", "kernel_sandbox_state_unavailable",
  "kernel_sandbox_state_unverified", "biomni_source_lock_mismatch", "biomni_data_path_unavailable",
  "worker_execution_limits_invalid",
  // execute_a1 rejects these before Popen; process-start failure is an OSError
  // from Popen itself. Timeout/result/child failures are deliberately absent.
  "approved_plan_prompt_missing", "tool_call_budget_enforcement_unavailable",
  "process_tree_termination_unavailable", "a1_process_start_failed",
  // Storage failures are not no-start witnesses: a duplicate lookup can fail
  // after an earlier request launched a child and lost its response. Neither
  // execution_storage_unavailable nor cancellation_storage_unavailable proves
  // that this run is safe to restart or refund.
]);

export function isRpcPreExecutionFailureCode(code: unknown): code is string {
  return typeof code === "string" && RPC_PRE_EXECUTION_FAILURE_CODES.has(code);
}

async function readJsonLimited(response: Response, strict=false): Promise<unknown | null> {
  const declaredLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > MAX_STATUS_BYTES) return null;
  if (!response.body) return null;
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_STATUS_BYTES) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
      chunks.push(value);
    }
  } catch {
    // A reset/truncated body after dispatch is not proof of failed execution.
    return null;
  } finally {
    reader.releaseLock();
  }
  try {
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    const text=new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return strict?parseAuthorityJson(text):JSON.parse(text) as unknown;
  } catch { return null; }
}

/**
 * Execution boundary: configured A1 runs are delegated to an authenticated
 * isolated worker service. The only in-process path is a reviewed native
 * Biomni tool explicitly named by an approved plan; no shell/Python execution
 * is performed in Next or this worker process.
 */
export async function executeApprovedPlan(input: ApprovedExecution): Promise<ExecutionResult> {
  const params = input.plan.params && typeof input.plan.params === "object" ? input.plan.params as Record<string, unknown> : {};
  const reviewedSandbox = params.execution === "reviewed-upstream-tool" &&
    process.env.BIOMNI_REVIEWED_SANDBOX_POLICY?.trim() === "bwrap-cgroup-v2-deny-v1";
  // WB5R counterexample 3: the refusal must follow the FINAL effective branch,
  // not the passed execution string. `execution: "a1"` with plan.biomniTool or
  // params.biomniTool still routes to the in-process native tool — any such
  // in-process path is refused outright when readonly reference mounts are
  // present; mounts only ever travel to the isolated remote worker.
  const effectiveToolName =
    typeof input.plan.biomniTool === "string" ? input.plan.biomniTool
      : typeof params.biomniTool === "string" ? params.biomniTool : "";
  const effectiveInProcess =
    (params.execution === "reviewed-upstream-tool" && !reviewedSandbox) || Boolean(effectiveToolName);
  if (params.execution === "a1" && scientificDataPolicyEnabled() && effectiveInProcess) throw new Error("scientific_a1_requires_remote_executor");
  if (reviewedSandbox && input.referenceMounts?.length) throw new Error("sandbox_reference_mounts_unavailable");
  if (input.referenceMounts?.length && effectiveInProcess) {
    throw new Error("reference_mounts_require_isolated_worker");
  }
  // WB5S: staged inputs are real bytes, never prompt-only file names. The
  // in-process native/reviewed path cannot mount them, so any such plan with
  // staged inputs is refused instead of silently running without its inputs.
  if (input.stagedInputs?.inputs.length && effectiveInProcess) {
    throw new Error("staged_inputs_require_isolated_worker");
  }
  const scientificData = params.execution === "a1" && scientificDataPolicyEnabled() && !effectiveInProcess;
  if (input.stagedInputs?.inputs.length && !reviewedSandbox && !scientificData) throw new Error("input_staging_adapter_unavailable");
  if (params.execution === "reviewed-upstream-tool") {
    const sandboxPolicy = process.env.BIOMNI_REVIEWED_SANDBOX_POLICY?.trim();
    if (!sandboxPolicy) return executeReviewedTool(input);
    if (sandboxPolicy !== "bwrap-cgroup-v2-deny-v1") throw new Error("reviewed_sandbox_policy_invalid");
    if (!input.stagedInputs || input.stagedInputs.inputs.length !== 1) throw new Error("sandbox_input_snapshot_required");
    const prepared = await prepareReviewedTool(input);
    if (input.stagedInputs?.inputs.length) {
      const frozen = input.stagedInputs.inputs;
      if (frozen.length !== 1 || frozen[0].fileId !== prepared.uploaded.fileId ||
        frozen[0].sha256.toLowerCase() !== prepared.uploaded.sha256 || frozen[0].sizeBytes !== prepared.uploaded.sizeBytes ||
        input.stagedInputs.runId !== input.runId || input.stagedInputs.revision !== input.revision ||
        input.stagedInputs.ownerId !== input.userId || input.stagedInputs.projectId !== input.projectId ||
        input.stagedInputs.inputHash !== input.inputHash) throw new Error("sandbox_input_snapshot_mismatch");
    }
    await input.onEvent("tool_start", { toolName: prepared.tool, executor: sandboxPolicy, inputFileId: prepared.uploaded.fileId, inputSha256: prepared.uploaded.sha256 });
    const remoteInput = { ...input, plan: { ...input.plan, params: { ...params, biomniArgs: prepared.args } } };
    const requestDigest = computeRpcRequestDigest({ runId: input.runId, inputHash: input.inputHash, revision: input.revision, budget: input.budget, plan: remoteInput.plan });
    // Durable server-authored receipt, committed before the HTTP side effect.
    // It contains identity/hash evidence only; sequence bytes never enter run events.
    await input.onEvent("reviewed_remote_dispatch", {
      schema: 1, runId: input.runId, inputHash: input.inputHash, revision: input.revision,
      tool: prepared.tool, fileId: prepared.uploaded.fileId, fileSha256: prepared.uploaded.sha256,
      fileSizeBytes: prepared.uploaded.sizeBytes,
      approvedPlanDigest: computeRpcRequestDigest({ runId: input.runId, inputHash: input.inputHash, revision: input.revision, budget: input.budget, plan: input.plan }),
      requestDigest,
    });
    // This route has a durable remote receipt before HTTP. A status/body error
    // alone cannot prove that an earlier idempotent attempt was never run.
    const result = await executeRemoteApprovedPlan(remoteInput, { failClosedHttpOutcomes: true });
    return collectReviewedResult(input, prepared, result.text);
  }
  if (scientificData) {
    if (input.referenceMounts?.length) throw new Error("scientific_reference_mounts_unavailable");
    const base = process.env.BIOMNI_A1_WORKER_URL?.trim();
    const token = process.env.BIOMNI_A1_WORKER_TOKEN?.trim();
    if (!base || !token) throw new Error("a1_adapter_unconfigured");
    const parsed = new URL(base);
    if (parsed.protocol !== "https:" && parsed.hostname !== "localhost" && parsed.hostname !== "127.0.0.1") throw new Error("a1_adapter_requires_https");
    const wireExtras = await prepareScientificInputs(input, input.stagedInputs, base, token);
    const requestDigest = scientificWireRequestDigest(input, wireExtras, computeRpcRequestDigest);
    await input.onEvent("scientific_remote_dispatch", scientificDispatchReceipt(input, wireExtras, requestDigest, computeRpcRequestDigest));
    if (authorizedDataPlaneLoopback()) {
      const result = await executeLoopbackAuthorizedRun(input, wireExtras, base, token, computeRpcRequestDigest);
      let artifacts: ExecutionResult["artifacts"];
      try { artifacts = await collectScientificOutputs(input, result.artifacts ?? [], base, token); }
      catch { throw new Error("a1_execution_outcome_unknown"); }
      return { text: result.text, artifacts };
    }
    const result = await executeRemoteApprovedPlan(input, { wireExtras });
    let artifacts: ExecutionResult["artifacts"];
    try { artifacts = await collectScientificOutputs(input, result.artifacts ?? [], base, token); }
    catch { throw new Error("a1_execution_outcome_unknown"); }
    return { text: result.text, artifacts };
  }
  const toolName = effectiveToolName;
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

  return executeRemoteApprovedPlan(input);
}

async function executeRemoteApprovedPlan(input: ApprovedExecution, options: { failClosedHttpOutcomes?: boolean; wireExtras?: ScientificWireExtras } = {}): Promise<ExecutionResult> {
  const base = process.env.BIOMNI_A1_WORKER_URL?.trim();
  const token = process.env.BIOMNI_A1_WORKER_TOKEN?.trim();
  if (!base || !token) throw new Error("a1_adapter_unconfigured");
  const parsed = new URL(base);
  if (parsed.protocol !== "https:" && parsed.hostname !== "localhost" && parsed.hostname !== "127.0.0.1") throw new Error("a1_adapter_requires_https");
  const key = `${input.runId}:${input.revision}`;
  const requestDigest = computeRpcRequestDigest({ runId: input.runId, inputHash: input.inputHash, revision: input.revision,
    budget: input.budget, plan: input.plan, ...(options.wireExtras ? { wireExtras: options.wireExtras } : {}) });
  const params = input.plan.params && typeof input.plan.params === "object" ? input.plan.params as Record<string, unknown> : {};
  const a1 = params.execution !== "reviewed-upstream-tool";
  // A1 authority transport has a separate route. Legacy v1 executors may ignore
  // headers and launch a process, so never send A1 execution to v1 or fall back.
  const executionRoot = a1 ? "/v2/authorized-runs" : "/v1/approved-runs";
  if (a1 && !input.prepareA1Dispatch) throw new Error("dispatch_authority_required");
  if (a1 && !input.waitA1Completion) throw new Error("a1_execution_monitor_required");
  if(a1&&input.signal.aborted){traceA1("aborted-before-dispatch");throw new Error("a1_execution_outcome_unknown");}
  let envelope: A1DispatchEnvelope | undefined;
  if (a1) {
    try {
      envelope = await input.prepareA1Dispatch!(requestDigest);
    } catch (error) {
      // The dispatch authority is the gate between an approved plan and a paid
      // remote run. Its refusal used to surface only as the caller's generic
      // outcome code, which is indistinguishable from a transport failure.
      traceA1("dispatch-refused", error);
      throw error;
    }
  }
  if (envelope && (envelope.requestDigest !== requestDigest || !envelope.ticket || !envelope.dispatchId)) throw new Error("dispatch_envelope_mismatch");
  const authorityHeaders: Record<string,string> = envelope ? {
    "x-biomni-execution-ticket": envelope.ticket,
    "x-biomni-dispatch-id": envelope.dispatchId,
    "x-biomni-execution-holder": JSON.stringify(envelope.holder),
    "x-biomni-request-digest": requestDigest,
  } : {};
  let cancelSent=false;
  const cancelRemote = () => {
    if(cancelSent)return;cancelSent=true;
    void fetch(new URL(`${executionRoot}/${encodeURIComponent(input.runId)}`, base), {
      method: "DELETE",
      signal: AbortSignal.timeout(5_000),
      redirect: a1 ? "error" : "follow",
      headers: { authorization: `Bearer ${token}`, "idempotency-key": key, "x-biomni-request-digest": requestDigest },
    }).catch(() => undefined);
  };
  if(input.signal.aborted){if(!a1)cancelRemote();throw new Error("a1_execution_outcome_unknown");}
  input.signal.addEventListener("abort", cancelRemote, { once: true });
  try {
  let response: Response;
  try {
    response = await fetch(new URL(`${executionRoot}/execute`, base), {
    method: "POST",
    redirect: a1 ? "error" : "follow",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", "idempotency-key": key, ...authorityHeaders },
      body: JSON.stringify({
        runId: input.runId, inputHash: input.inputHash, revision: input.revision, budget: input.budget, plan: input.plan,
        // Readonly mounts travel under their own key: the remote worker mounts
        // them read-only at the container alias; they can never be confused
        // with the writable plan params.
        ...(input.referenceMounts?.length ? { referenceMounts: input.referenceMounts.map(({ resourceId, version, manifestSha256, containerAlias, readOnly, isolation }) => ({ resourceId, version, manifestSha256, containerAlias, readOnly, isolation })) } : {}),
        ...(options.wireExtras ?? {}),
      }),
    signal: a1 ? AbortSignal.any([input.signal,AbortSignal.timeout(30_000)]) : input.signal,
    });
  } catch {
    // Abort/network failure says nothing about whether the remote process exited.
    console.error(`[a1-adapter] execute POST failed base=${base} aborted=${input.signal.aborted}`);
    throw new Error("a1_execution_outcome_unknown");
  }
  if (!response.ok) {
    if(a1){const detail=await readTextLimited(response,240).catch(()=>"");console.error("[a1-adapter] execute HTTP",response.status,detail.replace(/\s+/g," ").slice(0,160));throw new Error("a1_execution_outcome_unknown");}
    let errorCode = `a1_adapter_http_${response.status}`;
    let structured = false;
    try {
      const error = await readJsonLimited(response) as { error?: unknown } | null;
      if (error && typeof error.error === "string" && /^[a-z0-9_]{1,64}$/.test(error.error)) { errorCode = error.error; structured = true; }
    } catch { /* non-JSON error */ }
    if (a1 || options.failClosedHttpOutcomes || !structured || !isRpcPreExecutionFailureCode(errorCode)) throw new Error("a1_execution_outcome_unknown");
    throw new Error(errorCode);
  }
  if(a1){
    if(response.status!==202||!envelope||!input.waitA1Completion){
      // The async authority transport answers 202 plus a dispatch ack. Anything
      // else here — including a 200 that carries a finished result, which the
      // sealed loopback data plane sends — has to name itself: silently mapping
      // it to the outcome code made a client/server contract mismatch look like
      // an unreachable worker.
      const detail=await readTextLimited(response,240).catch(()=>"");
      traceA1("unexpected-status", `${response.status}:${detail}`.slice(0,240));
      throw new Error("a1_execution_outcome_unknown");
    }
    const ack=await readJsonLimited(response,true);
    if(!ack||typeof ack!=="object"||Array.isArray(ack))throw new Error("a1_execution_outcome_unknown");
    const a=ack as Record<string,unknown>;
    if(a.status!=="accepted"||a.runId!==input.runId||a.revision!==input.revision||a.requestDigest!==requestDigest||a.dispatchId!==envelope.dispatchId||input.signal.aborted){console.error(`[a1-adapter] bad ack ${JSON.stringify(a).slice(0,200)}`);throw new Error("a1_execution_outcome_unknown");}
    return await input.waitA1Completion(envelope);
  }
  const parsedBody = await readJsonLimited(response);
  if (!parsedBody || typeof parsedBody !== "object" || Array.isArray(parsedBody)) throw new Error("a1_execution_outcome_unknown");
  const body = parsedBody as { status?: unknown; text?: unknown; artifacts?: unknown };
  if (body.status !== "completed" || typeof body.text !== "string") throw new Error("a1_execution_outcome_unknown");
  if (body.artifacts !== undefined && (!Array.isArray(body.artifacts) || !body.artifacts.every(isArtifact))) throw new Error("a1_execution_outcome_unknown");
  const artifacts = Array.isArray(body.artifacts) ? body.artifacts.filter(isArtifact) : [];
  await input.onEvent("worker_observation", { adapter: "a1-http", status: body.status });
  return { text: body.text, artifacts };
  } finally {input.signal.removeEventListener("abort",cancelRemote);}
}

/**
 * Read-only recovery lookup. Fail closed: unavailable, malformed, missing,
 * unauthenticated or mismatched status data is never interpreted as an
 * execution outcome. The caller must still verify requestDigest against the
 * exact approved snapshot before making a terminal transition.
 */
export async function getApprovedRunStatus(input: Pick<ApprovedExecution, "runId" | "revision"> & { protocol?: "authorized-v2" | "reviewed-v1" }): Promise<RemoteExecutionStatus | null> {
  const base = process.env.BIOMNI_A1_WORKER_URL?.trim();
  const token = process.env.BIOMNI_A1_WORKER_TOKEN?.trim();
  if (!base || !token) return null;
  let url: URL;
  try {
    url = new URL(base);
    if (url.protocol !== "https:" && url.hostname !== "localhost" && url.hostname !== "127.0.0.1") return null;
  } catch { return null; }
  const idempotencyKey = `${input.runId}:${input.revision}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), STATUS_TIMEOUT_MS);
  timeout.unref?.();
  try {
    const executionRoot = input.protocol === "reviewed-v1" ? "/v1/approved-runs" : "/v2/authorized-runs";
    const response = await fetch(new URL(`${executionRoot}/${encodeURIComponent(input.runId)}`, base), {
      method: "GET",
      redirect: input.protocol === "reviewed-v1" ? "follow" : "error",
      headers: { authorization: `Bearer ${token}`, "idempotency-key": idempotencyKey, accept: "application/json" },
      signal: controller.signal,
      cache: "no-store",
    });
    if (!response.ok) return null;
    // v2 terminal evidence/cleanup verification has not yet been integrated.
    if (input.protocol !== "reviewed-v1") return null;
    const parsed = await readJsonLimited(response);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const raw = parsed as Record<string, unknown>;
    if (!raw || typeof raw !== "object" || Array.isArray(raw) || raw.runId !== input.runId || raw.revision !== input.revision ||
      typeof raw.requestDigest !== "string" || !/^[a-f0-9]{64}$/.test(raw.requestDigest) ||
      !["running", "cancel_requested", "execution_unknown", "completed", "failed", "cancelled", "cancellation_retention_expired"].includes(String(raw.status)) ||
      (raw.cleanupVerified !== undefined && typeof raw.cleanupVerified !== "boolean")) return null;
    if (raw.errorCode !== undefined && (typeof raw.errorCode !== "string" || !/^[a-z0-9_]{1,64}$/.test(raw.errorCode))) return null;
    const status = raw.status as RemoteExecutionStatus["status"];
    if (status !== "completed") {
      const endedAt = raw.endedAt;
      if (["failed", "cancelled", "cancellation_retention_expired"].includes(status) && (typeof endedAt !== "string" || !UTC_ISO_TIMESTAMP.test(endedAt) || !Number.isFinite(Date.parse(endedAt)))) return null;
      return {
      runId: raw.runId,
      revision: raw.revision,
      requestDigest: raw.requestDigest,
      status,
      ...(typeof raw.errorCode === "string" ? { errorCode: raw.errorCode } : {}),
      ...(typeof endedAt === "string" ? { endedAt } : {}),
      ...(typeof raw.cleanupVerified === "boolean" ? { cleanupVerified: raw.cleanupVerified } : {}),
      };
    }
    if (typeof raw.endedAt !== "string" || !UTC_ISO_TIMESTAMP.test(raw.endedAt) || !Number.isFinite(Date.parse(raw.endedAt))) return null;
    if (!raw.response || typeof raw.response !== "object" || Array.isArray(raw.response)) return null;
    const result = raw.response as Record<string, unknown>;
    if (typeof result.text !== "string" || (result.artifacts !== undefined && (!Array.isArray(result.artifacts) || !result.artifacts.every(isArtifact)))) return null;
    return {
      runId: raw.runId,
      revision: raw.revision,
      requestDigest: raw.requestDigest,
      status,
      endedAt: raw.endedAt,
      ...(typeof raw.cleanupVerified === "boolean" ? { cleanupVerified: raw.cleanupVerified } : {}),
      response: { text: result.text, artifacts: Array.isArray(result.artifacts) ? result.artifacts.filter(isArtifact) : [] },
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

function isArtifact(value: unknown): value is NonNullable<ExecutionResult["artifacts"]>[number] {
  if (!value || typeof value !== "object") return false;
  const a = value as Record<string, unknown>;
  return typeof a.name === "string" && typeof a.uri === "string" && typeof a.sha256 === "string" && /^[a-f0-9]{64}$/i.test(a.sha256) &&
    (a.mediaType === undefined || typeof a.mediaType === "string") && (a.sizeBytes === undefined || (Number.isSafeInteger(a.sizeBytes) && Number(a.sizeBytes) >= 0));
}
