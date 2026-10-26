/**
 * WB2S — framework-free runtime operations client for the workbench run
 * lifecycle: create → review → approve → cancel → terminal report/archive.
 *
 * This module is the *programmatic contract* for the same HTTP surface the
 * ResearchRunPane drives through its inline fetch calls. It reuses the existing
 * agent-runs APIs (approve, cancel, SSE, report, ZIP) and adds the one thing the
 * pane's ad-hoc helper did not formalise: a single, leak-free error
 * normalisation so 409/503/unknown surface as typed, human-readable outcomes —
 * never as a fabricated success.
 *
 * Design constraints (pinned by the flow test):
 * - framework-free and dependency-injected (fetchImpl/baseUrl/headers) so plain
 *   node tests and real React mounts drive the exact same code path;
 * - a non-2xx is ALWAYS an error; an empty/unknown body is reported as
 *   `unknown`, never silently treated as success;
 * - downloads return a Blob only on 2xx; an error body is parsed and thrown as a
 *   typed `RuntimeClientError` (the same shape the pane renders);
 * - run isolation for downloads is the caller's AbortController: a switched run
 *   aborts the in-flight request, and the client never resolves an aborted fetch.
 */

export type RuntimeRun = {
  id: string;
  status: string;
  planId: string | null;
  errorCode?: string | null;
};

export type RuntimeRevision = {
  revision: number;
  status: string;
  inputHash: string;
  budgetJson: string;
  planJson: string;
};

export type RuntimeArtifact = {
  id: string;
  name: string;
  sha256: string;
  sizeBytes: string;
};

export type RuntimeDetail = {
  run: RuntimeRun;
  revisions: RuntimeRevision[];
  lastEventSeq: number;
  artifacts: RuntimeArtifact[];
};

export type RuntimeErrorKind =
  | "invalid_request"
  | "forbidden"
  | "not_found"
  | "conflict"
  | "unavailable"
  | "unknown";

export type RuntimeClientError = {
  kind: RuntimeErrorKind;
  status: number;
  /** The leak-free server error code, when the body carried one. */
  serverCode?: string;
  message: string;
};

/** Server error codes → readable copy. Only leak-free, stable codes appear. */
export const RUNTIME_ERROR_COPY: Record<string, string> = {
  // create (POST /api/agent-runs)
  project_not_found: "项目不存在或无权访问（404）。",
  plan_not_found: "分析计划不存在或无权访问（404）。",
  conversation_not_found: "会话不存在或无权访问（404）。",
  plan_requires_lock: "计划尚未锁定，先检查并锁定计划后再建立运行（409）。",
  idempotency_key_conflict: "该幂等键已绑定另一计划，请重新发起（409）。",
  plan_invalid: "计划内容不合法，无法建立运行（409）。",
  // approve (POST .../plans/[revision]/approve)
  invalid_revision: "版本号不合法（400）。",
  revision_not_found: "待审核版本不存在或无权访问（404）。",
  revision_not_approvable: "该版本当前不可批准（状态不匹配，409）。",
  input_hash_mismatch: "输入指纹已变化，请重新载入后再批准（409）。",
  revision_snapshot_invalid: "版本快照损坏，无法批准（409）。",
  budget_mismatch: "预算与冻结快照不一致，请刷新后重试（409）。",
  budget_exceeded: "预算超出该计划上限，请修正后重试（409）。",
  approved_plan_unavailable: "计划已不可用或未锁定，无法批准（409）。",
  plan_inputs_changed: "计划输入在批准前发生了变化，请重新检查（409）。",
  approved_snapshot_changed: "待批准快照已变化，请重新载入（409）。",
  scientific_review_required: "科学设计审核未通过或存在未确认警告，先完成审核（409）。",
  runtime_preflight_failed: "运行前置校验失败，无法批准（409）。",
  revision_approval_race: "版本批准发生并发竞争，请刷新后重试（409）。",
  run_approval_race: "运行批准发生并发竞争，请刷新后重试（409）。",
  runtime_approval_cancelled: "运行在批准期间被取消（409）。",
  runtime_funding_failed: "运行预算冻结失败，未启动（409）。",
  // approve — A1 not released / funding unknown (503)
  a1_adapter_unconfigured: "官方 A1 执行环境尚未放行，运行已阻止（503）。",
  a1_adapter_requires_https: "官方 A1 执行地址必须为 HTTPS，运行已阻止（503）。",
  funding_outcome_unknown: "预算冻结结果待核查，运行未确认启动（503）。",
  // cancel (POST .../cancel)
  cancel_race_retry: "取消操作发生并发竞争，请重试（409）。",
  // report / archive / artifact
  run_not_found: "运行不存在或不属于当前用户（404）。",
  artifact_not_found: "产物不存在或无权访问（404）。",
  artifact_integrity_check_failed: "产物完整性校验失败，请重试（409）。",
  artifact_storage_unavailable: "存储暂不可用，请稍后重试（503）。",
  archive_too_many_items: "选择的产物数量超过打包上限（400）。",
  archive_too_large: "产物总体积超过打包上限（413）。",
  bad_request: "打包请求不合法（未选择产物）（400）。",
  client_disconnect: "下载被中断，请重试。",
};

function kindForStatus(status: number): RuntimeErrorKind {
  if (status === 400 || status === 413) return "invalid_request";
  if (status === 401 || status === 403) return "forbidden";
  if (status === 404) return "not_found";
  if (status === 409) return "conflict";
  if (status === 499 || status >= 500) return "unavailable";
  return "unknown";
}

function fallbackMessage(status: number): string {
  if (status === 409) return "操作与当前状态冲突，请刷新后重试。";
  if (status === 503) return "服务暂不可用，请稍后重试。";
  if (status === 404) return "目标不存在或无权访问。";
  if (status === 401 || status === 403) return "登录已失效或无权访问，请重新登录。";
  if (status === 400) return "请求不合法。";
  return `请求失败（HTTP ${status}）。`;
}

/**
 * Normalise a non-2xx response into a typed, readable error. `body` is the
 * parsed JSON body (or `undefined` when the body is empty/binary). An unknown
 * or empty body still becomes an error — never a silent success.
 */
export function normalizeRuntimeError(status: number, body: unknown): RuntimeClientError {
  let serverCode: string | undefined;
  if (body && typeof body === "object") {
    const code = (body as { error?: unknown }).error;
    if (typeof code === "string" && code.trim()) serverCode = code.trim();
  }
  const kind = kindForStatus(status);
  const message = serverCode ? RUNTIME_ERROR_COPY[serverCode] ?? serverCode : fallbackMessage(status);
  return { kind, status, ...(serverCode ? { serverCode } : {}), message };
}

export type RuntimeClientOptions = {
  /** Absolute base; empty means same origin (browser default). */
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  /** Extra request headers (auth). Defaults to none. */
  headers?: () => Record<string, string>;
};

const JSON_HEADERS = { "Content-Type": "application/json" };

export class RuntimeClient {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly headers: () => Record<string, string>;

  constructor(options: RuntimeClientOptions = {}) {
    this.baseUrl = options.baseUrl ?? "";
    this.fetchImpl = options.fetchImpl ?? (globalThis.fetch.bind(globalThis) as typeof fetch);
    this.headers = options.headers ?? (() => ({}));
  }

  private url(path: string): string {
    return `${this.baseUrl}${path}`;
  }

  /** GET JSON. Throws a typed `RuntimeClientError` on any non-2xx. */
  async getJson<T>(path: string, init?: RequestInit): Promise<T> {
    const response = await this.fetchImpl(this.url(path), {
      ...init,
      credentials: "same-origin",
      headers: { accept: "application/json", ...this.headers(), ...(init?.headers ?? {}) },
    });
    return (await this.unwrapJson<T>(response));
  }

  /** POST JSON. Throws a typed `RuntimeClientError` on any non-2xx. */
  async postJson<T>(path: string, body: unknown): Promise<T> {
    const response = await this.fetchImpl(this.url(path), {
      method: "POST",
      credentials: "same-origin",
      headers: { ...JSON_HEADERS, ...this.headers() },
      body: JSON.stringify(body),
    });
    return (await this.unwrapJson<T>(response));
  }

  /** GET a binary blob (report/archive/artifact). Abort = caller cancels. */
  async getBlob(path: string, signal?: AbortSignal): Promise<Blob> {
    const response = await this.fetchImpl(this.url(path), {
      credentials: "same-origin",
      headers: this.headers(),
      signal,
    });
    if (response.ok) return response.blob();
    throw normalizeRuntimeError(response.status, await safeJson(response));
  }

  private async unwrapJson<T>(response: Response): Promise<T> {
    if (response.ok) return (await safeJson(response)) as T;
    throw normalizeRuntimeError(response.status, await safeJson(response));
  }

  // ----- workbench run lifecycle -----

  getRunDetail(id: string): Promise<RuntimeDetail> {
    return this.getJson<RuntimeDetail>(`/api/agent-runs/${encodeURIComponent(id)}`);
  }

  createRun(input: {
    projectId: string;
    planId: string;
    idempotencyKey: string;
    conversationId?: string;
  }): Promise<{ run: RuntimeRun }> {
    return this.postJson<{ run: RuntimeRun }>(`/api/agent-runs`, input);
  }

  approveRevision(
    id: string,
    revision: number,
    input: { inputHash: string; budget: unknown; acknowledgedWarnings?: string[] },
  ): Promise<{ run: RuntimeRun; revision: number }> {
    return this.postJson<{ run: RuntimeRun; revision: number }>(
      `/api/agent-runs/${encodeURIComponent(id)}/plans/${revision}/approve`,
      input,
    );
  }

  cancelRun(id: string): Promise<{ run: RuntimeRun; alreadyTerminal?: boolean; cancellationPending?: boolean }> {
    return this.postJson<{ run: RuntimeRun; alreadyTerminal?: boolean; cancellationPending?: boolean }>(
      `/api/agent-runs/${encodeURIComponent(id)}/cancel`,
      {},
    );
  }

  downloadReport(id: string, format: "html" | "json" = "html", signal?: AbortSignal): Promise<Blob> {
    return this.getBlob(
      `/api/agent-runs/${encodeURIComponent(id)}/report?format=${format}`,
      signal,
    );
  }

  downloadArchive(id: string, artifactIds: string[], signal?: AbortSignal): Promise<Blob> {
    const ids = encodeURIComponent(artifactIds.join(","));
    return this.getBlob(
      `/api/agent-runs/${encodeURIComponent(id)}/artifacts/archive?ids=${ids}`,
      signal,
    );
  }

  downloadArtifact(id: string, artifactId: string, signal?: AbortSignal): Promise<Blob> {
    return this.getBlob(
      `/api/agent-runs/${encodeURIComponent(id)}/artifacts/${encodeURIComponent(artifactId)}`,
      signal,
    );
  }
}

async function safeJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return undefined;
  }
}
