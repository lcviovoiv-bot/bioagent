/**
 * One table for every failure the product can show a user (W3).
 *
 * Before this, three drifted copies existed (`runtime-client.ts` RUNTIME_ERROR_COPY,
 * `ResearchRunPane.tsx` RUN_ERROR_COPY + ARCHIVE_ERROR_COPY) and a terminal code
 * could reach the screen raw. The rule now: a code is only allowed to exist here,
 * and every code carries the *stage* it failed in so the UI can say "计费阶段失败"
 * instead of leaking `runtime_funding_failed`.
 *
 * The four stages are deliberately few. They answer one question — "how far did
 * this run get?" — and each maps to a distinct user action:
 *   plan_validation      → 改计划／重新检查
 *   plan_create_billing  → 充值／等待额度，然后重建
 *   sandbox_execution    → 重试执行
 *   artifact_publish     → 重试发布（结果可能已算完）
 */

export const FAILURE_STAGES = [
  "plan_validation",
  "plan_create_billing",
  "sandbox_execution",
  "artifact_publish",
] as const;

export type FailureStage = (typeof FAILURE_STAGES)[number];

export const FAILURE_STAGE_LABELS: Record<FailureStage, string> = {
  plan_validation: "计划校验阶段",
  plan_create_billing: "计费与启动阶段",
  sandbox_execution: "沙箱执行阶段",
  artifact_publish: "产物发布阶段",
};

export function isFailureStage(value: unknown): value is FailureStage {
  return typeof value === "string" && (FAILURE_STAGES as readonly string[]).includes(value);
}

export type ErrorSpec = {
  stage: FailureStage;
  /** Shown to the user. Chinese, no raw code, no stack. */
  copyZh: string;
  /** Whether retrying the same request can plausibly succeed. */
  retryable: boolean;
  http: number;
};

/** Shown for a code that is not in the table — visible, never a fake success. */
export const UNKNOWN_ERROR_COPY = "未收录的错误码，请把这条信息反馈给我们。";

const S = (
  stage: FailureStage,
  copyZh: string,
  http: number,
  retryable = false,
): ErrorSpec => ({ stage, copyZh, http, retryable });

/**
 * Values are the ones the three old tables already shipped, verbatim, so no
 * user-visible text changes in this wave (W3 only re-homes them).
 */
export const ERROR_REGISTRY: Record<string, ErrorSpec> = {
  // ---- create / plan (405/400/404/409) ----
  project_not_found: S("plan_validation", "项目不存在或无权访问（404）。", 404),
  plan_not_found: S("plan_validation", "分析计划不存在或无权访问（404）。", 404),
  conversation_not_found: S("plan_validation", "会话不存在或无权访问（404）。", 404),
  plan_requires_lock: S("plan_validation", "计划尚未锁定，先检查并锁定计划后再建立运行（409）。", 409),
  idempotency_key_conflict: S("plan_validation", "该幂等键已绑定另一计划，请重新发起（409）。", 409),
  plan_invalid: S("plan_validation", "计划内容不合法，无法建立运行（409）。", 409),
  invalid_revision: S("plan_validation", "版本号不合法（400）。", 400),
  revision_not_found: S("plan_validation", "待审核版本不存在或无权访问（404）。", 404),
  revision_not_approvable: S("plan_validation", "该版本当前不可批准（状态不匹配，409）。", 409),
  revision_snapshot_invalid: S("plan_validation", "版本快照损坏，无法批准（409）。", 409),
  approved_plan_unavailable: S("plan_validation", "计划已不可用或未锁定，无法批准（409）。", 409),
  input_hash_mismatch: S("plan_validation", "输入指纹已变化，请重新载入后再批准（409）。", 409),
  plan_inputs_changed: S("plan_validation", "计划输入在批准前发生了变化，请重新检查（409）。", 409),
  approved_snapshot_changed: S("plan_validation", "待批准快照已变化，请重新载入（409）。", 409),
  budget_mismatch: S("plan_validation", "预算与冻结快照不一致，请刷新后重试（409）。", 409),
  budget_exceeded: S("plan_validation", "预算超出该计划上限，请修正后重试（409）。", 409),
  scientific_review_required: S(
    "plan_validation",
    "科学设计审核未通过或存在未确认警告，先完成审核（409）。",
    409,
  ),
  runtime_preflight_failed: S("plan_validation", "运行前置校验失败，无法批准（409）。", 409),
  run_not_found: S("plan_validation", "运行不存在或不属于当前用户（404）。", 404),

  // ---- billing / start (503/409) ----
  runtime_funding_failed: S("plan_create_billing", "运行预算冻结失败，未启动（409）。", 409, true),
  funding_outcome_unknown: S("plan_create_billing", "预算冻结结果待核查，运行未确认启动（503）。", 503, true),
  a1_adapter_unconfigured: S("plan_create_billing", "官方 A1 执行环境尚未放行，运行已阻止（503）。", 503),
  a1_adapter_requires_https: S("plan_create_billing", "官方 A1 执行地址必须为 HTTPS，运行已阻止（503）。", 503),
  runtime_approval_cancelled: S("plan_create_billing", "运行在批准期间被取消（409）。", 409),
  revision_approval_race: S("plan_create_billing", "版本批准发生并发竞争，请刷新后重试（409）。", 409, true),
  run_approval_race: S("plan_create_billing", "运行批准发生并发竞争，请刷新后重试（409）。", 409, true),
  cancel_race_retry: S("plan_create_billing", "取消操作发生并发竞争，请重试（409）。", 409, true),
  a1_kernel_provider_insufficient_balance: S(
    "plan_create_billing",
    "模型供应商额度不足，本轮未执行。",
    402,
    true,
  ),
  // ---- quota / wallet (402 + 429). Every 402 code feeds the quota gate. ----
  payment_required: S("plan_create_billing", "余额不足，本次运行未启动，请充值后重试。", 402, true),
  /** Legacy alias of `payment_required`; older clients still emit it. */
  insufficient_balance: S("plan_create_billing", "余额不足，本次运行未启动，请充值后重试。", 402, true),
  budget_exhausted: S("plan_create_billing", "本次预算已用尽，未继续执行，请补充额度后重试。", 402, true),
  quota_exceeded: S("plan_create_billing", "已达到当前用量上限，额度恢复后可再次发起。", 429, true),
  concurrency_exceeded: S("plan_create_billing", "并发任务已达上限，请等待其他运行结束后重试。", 429, true),
  limit_unconfigured: S("plan_create_billing", "用量上限尚未配置，暂时无法发起运行，请联系管理员。", 503),
  a1_turn_cost_limit_exceeded: S(
    "plan_create_billing",
    "单轮花费超出上限，请缩小任务范围后重试。",
    409,
  ),
  a1_session_cost_limit_exceeded: S(
    "plan_create_billing",
    "本会话花费超出上限，请新开会话或调整预算。",
    409,
  ),
  budget_too_small: S("plan_validation", "预算低于单次运行的最低开销，请上调预算。", 409),
  billing_unavailable: S("plan_create_billing", "计费服务暂不可用，运行未启动，请稍后重试。", 503, true),
  billing_record_failed: S("plan_create_billing", "计费记录写入失败，运行未确认启动，请稍后重试。", 503, true),
  funding_interrupted: S("plan_create_billing", "预算冻结过程被中断，运行未确认启动，请重试。", 503, true),

  // ---- sandbox / model ----
  scientific_model_unavailable: S("sandbox_execution", "科研模型暂时不可用，请稍后重试。", 503, true),
  a1_configuration_unavailable: S("sandbox_execution", "官方 A1 执行环境配置不完整，本轮未执行。", 503),
  agent_model_request_aborted: S("sandbox_execution", "本轮请求已中断。", 499, true),
  review_model_unavailable: S("sandbox_execution", "科学审查模型暂时不可用，请稍后重试。", 503, true),
  review_model_failed: S("sandbox_execution", "科学审查模型调用失败，请重试。", 502, true),
  review_response_invalid: S("sandbox_execution", "科学审查返回内容不合规，结果已作废，请重试。", 502, true),
  review_material_missing: S("sandbox_execution", "会话材料不足，无法进行科学审查。", 400),
  invalid_review_request: S("sandbox_execution", "审查请求不合法（400）。", 400),
  message_not_found: S("sandbox_execution", "被审查的消息不存在或无权访问（404）。", 404),

  // ---- sandbox / executor / subagent (reached as Run.errorCode or Job.error) ----
  a1_executor_failed: S("sandbox_execution", "执行器在沙箱内失败，本轮未产出结果，可重试。", 502, true),
  chat_execution_result_invalid: S("sandbox_execution", "执行器返回的结果结构不合法，本轮已作废，请重试。", 502, true),
  runner_unavailable: S("sandbox_execution", "执行环境暂不可用，任务仍在排队，请稍后重试。", 503, true),
  runner_threw: S("sandbox_execution", "执行进程异常退出，本轮未产出结果，请重试。", 502, true),
  empty_result: S("sandbox_execution", "本轮没有任何产出，请补充条件后重试。", 502, true),
  subagent_failed: S("sandbox_execution", "子任务执行失败，请查看轨迹后重试。", 502, true),
  llm_config_unknown: S("sandbox_execution", "模型配置缺失，本轮无法执行，请联系管理员。", 503),
  llm_request_unknown: S("sandbox_execution", "模型请求失败且原因未知，本轮已作废，请重试。", 502, true),
  event_budget_exhausted: S("sandbox_execution", "事件额度已用尽，本轮提前结束，可重试。", 429, true),

  // ---- artifacts ----
  artifact_not_found: S("artifact_publish", "产物不存在或无权访问（404）。", 404),
  artifact_integrity_check_failed: S("artifact_publish", "产物完整性校验失败，请重试（409）。", 409, true),
  artifact_storage_unavailable: S("artifact_publish", "存储暂不可用，请稍后重试（503）。", 503, true),
  artifact_publish_failed: S("artifact_publish", "结果已算出，但产物发布失败，可重新发布。", 503, true),
  archive_too_many_items: S("artifact_publish", "选择的产物数量超过打包上限（400）。", 400),
  archive_too_large: S("artifact_publish", "产物总体积超过打包上限（413）。", 413),
  archive_busy: S("artifact_publish", "打包服务繁忙，请稍后重试（503）。", 503, true),
  bad_request: S("artifact_publish", "打包请求不合法（未选择产物）（400）。", 400),
  client_disconnect: S("artifact_publish", "下载被中断，请重试。", 499, true),
};

export type DescribedError = {
  code: string;
  known: boolean;
  stage: FailureStage | null;
  copyZh: string;
  retryable: boolean;
  http: number | null;
};

/** Never throws and never returns an empty string: an unknown code stays visible. */
export function describeError(code: string | null | undefined): DescribedError {
  const key = typeof code === "string" ? code.trim() : "";
  const spec = key ? ERROR_REGISTRY[key] : undefined;
  if (!spec) {
    return { code: key, known: false, stage: null, copyZh: UNKNOWN_ERROR_COPY, retryable: false, http: null };
  }
  return { code: key, known: true, stage: spec.stage, copyZh: spec.copyZh, retryable: spec.retryable, http: spec.http };
}

/**
 * Persisted as `Run.failureStage` / `Job.failureStage`. Unknown codes return null
 * rather than a guessed stage — a wrong stage sends the user to the wrong fix.
 */
export function inferFailureStage(code: string | null | undefined): FailureStage | null {
  const spec = code ? ERROR_REGISTRY[String(code).trim()] : undefined;
  return spec ? spec.stage : null;
}

/** `job/run` copy lookup that keeps the legacy `Record<code, string>` shape. */
export const ERROR_COPY: Record<string, string> = Object.fromEntries(
  Object.entries(ERROR_REGISTRY).map(([code, spec]) => [code, spec.copyZh]),
);

/**
 * Codes that mean "you are out of allowance", not "this run was wrong".
 *
 * Two families: anything the registry prices at 402 (wallet / provider balance),
 * and the rate-limit codes that behave the same from the user's side — the fix
 * is wait-or-top-up, never edit the plan. Kept here so the quota gate (UI) and
 * the server's 402 paths agree on one list instead of drifting apart.
 */
const QUOTA_EXTRA_CODES = new Set([
  "quota_exceeded",
  "concurrency_exceeded",
  "a1_turn_cost_limit_exceeded",
  "a1_session_cost_limit_exceeded",
  "insufficient_balance",
  "payment_required",
  "a1_kernel_provider_insufficient_balance",
]);

export function isQuotaErrorCode(code: string | null | undefined): boolean {
  const key = typeof code === "string" ? code.trim() : "";
  if (!key) return false;
  if (QUOTA_EXTRA_CODES.has(key)) return true;
  return ERROR_REGISTRY[key]?.http === 402;
}
