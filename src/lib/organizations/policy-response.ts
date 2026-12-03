/**
 * 组织额度/预留错误的**唯一** HTTP 出口。
 *
 * 为什么单独一文件：`usage-errors.ts` 是纯类，必须能被 `reservation-schema.ts`
 * 在运行时边缘引用而不牵进 `next/server`；反过来 `NextResponse` 只能在这里。
 * 谁也不该在路由里再写一遍 `if (code === "organization_daily_limit")`——
 * 只要出现第二份判定，就会出现「plan 返回 429、approve 仍返回 409」的半改状态。
 *
 * 分组是按**调用方该做什么**分的，不是按「看起来多严重」：
 * - 429 额度/并发用尽：等额度重置、或等槽位释放后重试有意义。
 * - 403 策略拒绝：要人加成员、运维配额度、或用户改计划；重试无用。
 * - 400 入参非法：调用方 bug，重试同样无意义，但错在请求本身。
 * - 409 状态/幂等冲突：同一笔预留的第二个调用者，或乐观锁被打败。
 * - 503 部署未就绪：迁移没装，预留必须继续 fail closed。
 * - 500 未知码：意味着有码没登记。绝不静默降级成 409，也绝不 2xx——
 *   否则新码永远没人补，欠账会被下一次「看起来正常」的响应掩掉。
 */
import { NextResponse } from "next/server";

const POLICY_STATUS = new Map<string, number>([
  // 429：额度或并发槽用尽。
  ["organization_daily_limit", 429],
  ["organization_concurrency_limit", 429],
  // 403：策略拒绝，需要外部动作。
  ["organization_access_denied", 403],
  ["invalid_membership_role", 403],
  ["organization_entitlement_missing", 403],
  ["machine_limit_exceeded", 403],
  // 400：请求本身非法。
  ["invalid_resource_budget", 400],
  ["invalid_actual_usage", 400],
  ["invalid_clock", 400],
  // 409：预留状态或幂等冲突。
  ["organization_policy_changed_retry", 409],
  ["reservation_idempotency_conflict", 409],
  ["reservation_job_mismatch", 409],
  ["reservation_snapshot_unknown", 409],
  ["runtime_reservation_binding_invalid", 409],
  ["runtime_reservation_epoch_mismatch", 409],
  ["runtime_reservation_funding_closed", 409],
  ["runtime_reservation_not_approving", 409],
  ["runtime_close_funds_unconfirmed", 409],
  // 503：schema 未就绪。
  ["reservation_schema_not_ready", 503],
]);

/** 未登记的码。见文件头最后一条：暴露比兼容重要。 */
export const UNKNOWN_ORGANIZATION_POLICY_STATUS = 500;

/** 已登记的码全集，供门禁测试遍历（新增码忘登记会红）。 */
export const ORGANIZATION_POLICY_CODES: readonly string[] = [...POLICY_STATUS.keys()];

export function organizationPolicyStatus(code: string): number {
  return POLICY_STATUS.get(code) ?? UNKNOWN_ORGANIZATION_POLICY_STATUS;
}

/**
 * 唯一的响应构造函数。
 *
 * `error` 继续等于 code：runtime approve 的兜底分支读的就是这个字段，
 * 换成一句人话会静默改掉它的判断。`code` 是给新前端按码取文案用的，
 * 两者相等是有意的——同一份事实，两个字段名。
 */
export function organizationPolicyResponse(code: string): NextResponse {
  return NextResponse.json(
    { error: code, code },
    // 额度状态不能缓存：缓存住的 429 会在额度恢复后继续挡住用户。
    { status: organizationPolicyStatus(code), headers: { "Cache-Control": "private, no-store" } },
  );
}
