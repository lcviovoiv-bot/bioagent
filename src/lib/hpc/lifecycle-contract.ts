import { createHash, createHmac } from "node:crypto";

/**
 * T21 — HPC 工具与任务生命周期（合同层）
 *
 * base 分支已具备 yhbatch submit/status/cancel 的底层实现（`tianhe.ts`）、
 * pull-agent 的 resume 逻辑（`app/api/agents/claim`）、回调事件去重（`agent-channel.ts`）
 * 与 GPU 队列拒绝（`refuseFakeCluster`）。本层把散落各处的语义冻结成一条
 * 可独立测试的验收合同，覆盖 T21 的三条验收标准：
 *
 *  1. run/status/logs/cancel/resume/resubmit 六操作，且非法状态转移被拒绝；
 *  2. 回调去重鉴权：同一 externalId 的重复回调不得重复推进状态/重复计费；
 *  3. GPU 不可用不能伪成功：GPU 权重任务在 GPU 队列缺失时 refuse，绝不回退到
 *     CPU 测试队列，也绝不返回占位成功结果。
 *
 * 本层是纯函数合同：不真正调用 yhbatch，不访问 HIS gateway。真实执行属
 * `tianhe.ts`/`gateway.ts` 的运行时边界与 T22 的天河实跑验收。
 */

/* ------------------------------------------------------------------ *
 * 六操作与状态机
 * ------------------------------------------------------------------ */

export const HPC_LIFECYCLE_OPERATIONS = ["run", "status", "logs", "cancel", "resume", "resubmit"] as const;
export type HpcLifecycleOperation = (typeof HPC_LIFECYCLE_OPERATIONS)[number];

export const HPC_JOB_STATES = ["queued", "running", "completed", "failed", "cancelled"] as const;
export type HpcJobState = (typeof HPC_JOB_STATES)[number];

export type HpcJobStateTerminal = "completed" | "failed" | "cancelled";

export const HPC_TERMINAL_STATES: readonly HpcJobState[] = ["completed", "failed", "cancelled"];

export function isTerminalState(state: HpcJobState): state is HpcJobStateTerminal {
  return HPC_TERMINAL_STATES.includes(state);
}

/**
 * 每个操作允许的「前置状态」。不合法的前置状态一律拒绝（fail-closed），
 * 防止例如对已 completed 的作业再 cancel，或对 queued 的作业直接 logs。
 */
export const OPERATION_PREREQUISITE_STATES: Record<HpcLifecycleOperation, readonly HpcJobState[]> = {
  run: [],                       // 新建，无前置
  status: ["queued", "running", "completed", "failed", "cancelled"], // 任何已存在状态都可查
  logs: ["queued", "running", "completed", "failed", "cancelled"],
  cancel: ["queued", "running"], // 只有活跃态可取消
  resume: ["failed", "cancelled"], // 续跑只对已终止的作业有意义
  resubmit: ["failed", "cancelled", "completed"], // 重投可基于任意已终止作业
};

export interface LifecycleAttempt {
  operation: HpcLifecycleOperation;
  fromState: HpcJobState;
  allowed: boolean;
  reason: string;
}

/** Only checks state prerequisites; an allowed result does not establish runtime support. */
export function checkLifecycleOperation(operation: HpcLifecycleOperation, fromState: HpcJobState): LifecycleAttempt {
  // 枚举合法性门禁：operation 不在六操作枚举内时，查前置状态表会得 undefined 而抛
  // TypeError（崩溃）。这里 fail-closed：非法 operation / fromState 一律返回拒绝，
  // 而不是崩溃或放行。
  if (!HPC_LIFECYCLE_OPERATIONS.includes(operation)) {
    return { operation, fromState, allowed: false, reason: `拒绝：未知操作「${operation}」不在六操作枚举内` };
  }
  if (!HPC_JOB_STATES.includes(fromState)) {
    return { operation, fromState, allowed: false, reason: `拒绝 ${operation}：未知状态「${fromState}」不在合法状态枚举内` };
  }
  const allowed = OPERATION_PREREQUISITE_STATES[operation].includes(fromState);
  return {
    operation,
    fromState,
    allowed,
    reason: allowed
      ? `${operation} 满足状态前置条件（当前 ${fromState}）；不代表运行时已支持`
      : `拒绝 ${operation}：当前状态 ${fromState} 不在允许的前置状态 [${OPERATION_PREREQUISITE_STATES[operation].join(", ")}]`,
  };
}

/* ------------------------------------------------------------------ *
 * 回调去重鉴权
 * ------------------------------------------------------------------ */

export interface StatusCallback {
  /** 执行身份（execution identity），用于绑定「这条回调到底属于哪次运行」。 */
  executionId: string;
  /** 调度器返回的 externalId（如 `yh-{clusterId}`）。 */
  externalId: string;
  /** 回调声称的终态。 */
  state: HpcJobState;
  /** 回调序号，用于判定「同一回调的重复投递」及拒绝旧序号。 */
  seq: number;
  /** 回调签名（HMAC-SHA256），用于鉴权；缺失或空即拒绝。 */
  signature?: string;
}

export interface CallbackDedupResult {
  accepted: boolean;
  reason: string;
  /** 本次回调是否推进了状态（false = 重复回调，已忽略）。 */
  advanced: boolean;
}

/**
 * 回调的规范化正文：签名必须绑定「执行身份 + externalId + seq + state」四者，
 * 任何一项被篡改都会导致签名不匹配而被拒绝。这是防止「签名正确但状态被篡改」
 * 的关键 —— 状态 state 一旦不参与签名，攻击者（或投递错误）就能把 running 改成
 * completed 而签名依旧通过。
 *
 * 编码采用 JSON 数组序列化而非 `\n` 连接：可变长度字段用换行拼接会产生歧义，
 * 例如 `(runA\nyhB, jobC)` 与 `(runA, yhB\njobC)` 会得到完全相同的正文与签名
 * （R181-2 的规范化碰撞）。JSON 数组对每个字段做长度与内容转义，是无歧义编码。
 */
export function callbackCanonicalBody(executionId: string, externalId: string, seq: number, state: HpcJobState): string {
  return JSON.stringify([executionId, externalId, seq, state]);
}

/**
 * 回调签名：真 HMAC-SHA256，密钥由平台持有（不落盘）。
 * 覆盖完整规范化正文（executionId + externalId + seq + state）。
 */
export function callbackSignature(secret: string, executionId: string, externalId: string, seq: number, state: HpcJobState): string {
  return createHmac("sha256", secret).update(callbackCanonicalBody(executionId, externalId, seq, state)).digest("hex");
}

/**
 * 回调去重 + 鉴权：
 *  - signature 缺失/空 → 拒绝（未鉴权）；
 *  - state 非法（不在 HPC_JOB_STATES 枚举内）→ 拒绝；
 *  - seq 非法（NaN/负数/非整数）→ 拒绝；
 *  - 签名不匹配（含 state 被篡改、externalId 对不上、seq 被改）→ 拒绝；
 *  - 同一 executionId + seq 已处理过 → 视为重复投递，忽略（不推进）。
 *
 * `processed` 是已处理回调的键集合（executionId#seq），由调用方持久化。
 * `secret` 是签名密钥；`expectedSignature` 若提供则覆盖默认的 HMAC 计算（测试注入用）。
 */
export function dedupeStatusCallback(
  callback: StatusCallback,
  processed: ReadonlySet<string>,
  secret: string,
  expectedSignature?: (executionId: string, externalId: string, seq: number, state: HpcJobState) => string,
  lastSeq?: number,
): CallbackDedupResult {
  if (!callback.signature || callback.signature.length === 0) {
    return { accepted: false, reason: "回调缺少鉴权签名", advanced: false };
  }
  // state 必须落在合法枚举内。
  if (!HPC_JOB_STATES.includes(callback.state)) {
    return { accepted: false, reason: `回调 state 非法：${callback.state}`, advanced: false };
  }
  // seq 必须是合法的非负整数，拒绝 NaN / 负数 / 小数。
  if (!Number.isSafeInteger(callback.seq) || callback.seq < 0) {
    return { accepted: false, reason: `回调 seq 非法：${callback.seq}`, advanced: false };
  }
  const sign = expectedSignature ?? ((executionId, externalId, seq, state) => callbackSignature(secret, executionId, externalId, seq, state));
  if (callback.signature !== sign(callback.executionId, callback.externalId, callback.seq, callback.state)) {
    return { accepted: false, reason: "回调签名不匹配（含状态/身份/序号被篡改）", advanced: false };
  }
  // 旧序号 / 乱序：seq 不大于已持久化的 lastSeq，说明这是一条迟到的旧回调，
  // 不得推进状态（即使签名正确）。终态一旦确立不可被旧序号回退（R181-1）。
  if (lastSeq != null && callback.seq <= lastSeq) {
    return { accepted: true, reason: `旧序号回调已忽略（seq ${callback.seq} <= lastSeq ${lastSeq}，不推进状态）`, advanced: false };
  }
  const key = `${callback.executionId}#${callback.seq}`;
  if (processed.has(key)) {
    return { accepted: true, reason: "重复回调已忽略（不重复推进）", advanced: false };
  }
  return { accepted: true, reason: "回调已接受并推进", advanced: true };
}

/* ------------------------------------------------------------------ *
 * GPU 不可用不伪成功
 * ------------------------------------------------------------------ */

export interface GpuRequirement {
  /** 该作业是否属于 GPU 权重 SKU。 */
  requiresGpu: boolean;
  /** 平台是否已配置可用的 GPU 队列。 */
  gpuQueueAvailable: boolean;
  /** GPU 队列不可用时的原因。 */
  gpuQueueError?: string;
}

export interface GpuAdmissionResult {
  admitted: boolean;
  reason: string;
  /** 若拒绝，给出拒绝原因（绝不含「回退到 CPU 测试队列」）。 */
  queue: string | null;
}

/**
 * GPU 准入：GPU 权重任务在 GPU 队列不可用时必须拒绝，且绝不回退到
 * CPU 测试队列（ft_test/mt_test），也绝不返回占位成功。
 */
export function admitGpuRequirement(req: GpuRequirement): GpuAdmissionResult {
  if (!req.requiresGpu) {
    return { admitted: true, reason: "非 GPU 任务", queue: null };
  }
  if (!req.gpuQueueAvailable) {
    return {
      admitted: false,
      reason:
        req.gpuQueueError ||
        "GPU 权重任务在 GPU 队列不可用时拒绝执行，不投 CPU 测试队列，不返回占位结果",
      queue: null,
    };
  }
  return { admitted: true, reason: "GPU 队列可用", queue: "gpu" };
}

/* ------------------------------------------------------------------ *
 * 续跑 / 重投语义
 * ------------------------------------------------------------------ */

export interface ResumeDecision {
  operation: "resume" | "resubmit" | null;
  fromState: HpcJobState;
  allowed: boolean;
  reason: string;
  /** 旧调度器 ID 不能作为新提交的 ID 或续跑能力的证明。 */
  carryExternalId: boolean;
}

/**
 * 这里只判断合同层面的状态资格，不执行提交，也不证明运行器具备该能力。
 * 调用方必须显式指定意图；旧调度器 ID 不证明 Nextflow 缓存可恢复。
 * 真实 resume 接线和缓存验证尚未实现，暂时拒绝该意图。
 */
export function decideResumeOrResubmit(fromState: HpcJobState, _hasExternalId: boolean, operation?: "resume" | "resubmit"): ResumeDecision {
  if (operation !== "resume" && operation !== "resubmit") return { operation: null, fromState, allowed: false, reason: "必须明确选择续跑或重投", carryExternalId: false };
  if (operation === "resume") return { operation, fromState, allowed: false, reason: "续跑运行器与缓存验证尚未接入", carryExternalId: false };
  if (fromState === "failed" || fromState === "cancelled" || fromState === "completed") {
    return { operation, fromState, allowed: true, reason: "终止作业符合重投状态条件；实际提交仍需独立验证", carryExternalId: false };
  }
  return { operation, fromState, allowed: false, reason: `活跃状态 ${fromState} 不可重投`, carryExternalId: false };
}

/* ------------------------------------------------------------------ *
 * 生命周期摘要
 * ------------------------------------------------------------------ */

export function lifecycleContractDigest(): string {
  const snapshot = {
    operations: HPC_LIFECYCLE_OPERATIONS,
    states: HPC_JOB_STATES,
    prerequisites: OPERATION_PREREQUISITE_STATES,
  };
  return createHash("sha256").update(JSON.stringify(snapshot)).digest("hex");
}
