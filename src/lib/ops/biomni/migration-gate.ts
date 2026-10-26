/**
 * T29 — 迁移回滚与灰度验收（合同层）
 *
 * 上游 Biomni 从旧账本/旧 engine 迁移到新栈时，最容易出「假迁移完成」的地方：
 * 备份从没演练过恢复、在途 run 和账务没收敛就切、旧 run 被悄悄切到新 engine、
 * 没有灰度开关也没有回滚路径、生产切换未经用户显式授权。
 *
 * 本模块是确定性、可测试的合同层，冻结「迁移回滚与灰度验收」的判定不变量，全部
 * 是纯判定函数，不真正执行备份/切换：它回答「这样一份迁移证据，能不能判定为可以
 * 生产切换」的问题。
 *
 *   1. 备份恢复已验证 —— `assertBackupRestoreVerified`；
 *   2. 旧 run 固定旧 engine —— `assertOldRunsPinnedToOldEngine`；
 *   3. 在途执行 / 账务已收敛 —— `assertInFlightConverged`；
 *   4. 灰度开关 + 回滚演练 —— `assertGrayReleaseReversible`；
 *   5. 生产切换须显式授权 —— `assertProductionCutoverAuthorized`；
 *   6. blocked 项不得从总目标删除 —— `assertNoBlockedDroppedFromScope`。
 *
 * 真实备份/切换属迁移 runbook 的运行时工作；本层保证的是「迁移门禁被服务端强制、
 * 且每一类假迁移都有可判定的拒绝语义」。生产切换仍需用户另行明确授权。
 */

/* ------------------------------------------------------------------ *
 * 类型
 * ------------------------------------------------------------------ */

/** 迁移准备状态声明。 */
export interface MigrationReadiness {
  /** 备份是否已演练恢复（backup + restore 都实测过）。 */
  backupRestoreVerified: boolean;
  /** 旧 run 是否固定旧 engine（迁移后不重定向到新 engine）。 */
  oldRunsPinnedToOldEngine: boolean;
  /** 在途 run 是否已收敛（明确终止/完成/挂起，无资金不确定悬空）。 */
  inFlightConverged: boolean;
  /** 是否有灰度开关（可小流量切换，非一次性全量）。 */
  grayReleaseEnabled: boolean;
  /** 是否已演练回滚。 */
  rollbackDrilled: boolean;
  /** 是否获得用户显式的生产切换授权。 */
  productionCutoverAuthorized: boolean;
}

/** 判定结果。 */
export type MigrationCheck =
  | { ok: true }
  | { ok: false; reason: string };

/* ------------------------------------------------------------------ *
 * 1. 备份恢复验证
 * ------------------------------------------------------------------ */

/**
 * 判定备份是否「已验证可恢复」。
 * 只有 backup 没测过 restore，等于没有备份 —— 拒绝。
 */
export function assertBackupRestoreVerified(
  backupRestoreVerified: boolean,
): MigrationCheck {
  if (!backupRestoreVerified) {
    return { ok: false, reason: "备份恢复未验证（仅有 backup 无 restore 演练）" };
  }
  return { ok: true };
}

/* ------------------------------------------------------------------ *
 * 2. 旧 run 固定旧 engine
 * ------------------------------------------------------------------ */

/**
 * 判定旧 run 是否固定旧 engine。
 * 迁移后旧 run 若被切到新 engine，历史行为会漂移 —— 拒绝。
 */
export function assertOldRunsPinnedToOldEngine(
  oldRunsPinned: boolean,
): MigrationCheck {
  if (!oldRunsPinned) {
    return { ok: false, reason: "旧 run 未固定旧 engine（迁移后可能被切到新 engine）" };
  }
  return { ok: true };
}

/* ------------------------------------------------------------------ *
 * 3. 在途执行 / 账务收敛
 * ------------------------------------------------------------------ */

/**
 * 判定在途 run 与账务是否收敛。
 * 在途 run 未收敛（尤其资金不确定悬空）即拒绝 —— 不能未知即退款或重放。
 */
export function assertInFlightConverged(inFlightConverged: boolean): MigrationCheck {
  if (!inFlightConverged) {
    return { ok: false, reason: "在途 run/账务未收敛（存在资金不确定或悬空执行）" };
  }
  return { ok: true };
}

/* ------------------------------------------------------------------ *
 * 4. 灰度开关 + 回滚演练
 * ------------------------------------------------------------------ */

/**
 * 判定灰度与回滚是否就绪。
 * 无灰度开关（一次性全量）或未演练回滚，即拒绝。
 */
export function assertGrayReleaseReversible(
  grayReleaseEnabled: boolean,
  rollbackDrilled: boolean,
): MigrationCheck {
  if (!grayReleaseEnabled) {
    return { ok: false, reason: "无灰度开关（一次性全量切换不可接受）" };
  }
  if (!rollbackDrilled) {
    return { ok: false, reason: "未演练回滚" };
  }
  return { ok: true };
}

/* ------------------------------------------------------------------ *
 * 5. 生产切换须显式授权
 * ------------------------------------------------------------------ */

/**
 * 判定是否获得生产切换的显式授权。
 * 没有用户明确授权，即使代码/备份全部就绪也不能切换 —— 拒绝。
 */
export function assertProductionCutoverAuthorized(
  authorized: boolean,
): MigrationCheck {
  if (!authorized) {
    return { ok: false, reason: "生产切换未经用户显式授权" };
  }
  return { ok: true };
}

/* ------------------------------------------------------------------ *
 * 6. blocked 项不得从总目标删除
 * ------------------------------------------------------------------ */

/**
 * 判定是否有 blocked 项被偷偷从总目标删除。
 * 迁移前任何 blocked 项必须显式保留在范围清单里，不能自动删除 —— 否则拒绝。
 */
export function assertNoBlockedDroppedFromScope(
  blockedItems: readonly string[],
  remainingScopeIds: ReadonlySet<string>,
): MigrationCheck {
  const dropped = blockedItems.filter((id) => !remainingScopeIds.has(id));
  if (dropped.length > 0) {
    return {
      ok: false,
      reason: `blocked 项被从总目标删除（不可接受）：${dropped.join("、")}`,
    };
  }
  return { ok: true };
}

/* ------------------------------------------------------------------ *
 * 7. 综合迁移门禁
 * ------------------------------------------------------------------ */

/**
 * 综合门禁：一份迁移准备，只有同时满足以上不变量才算可切换（且仍须另行授权）。
 * 任何一类不满足都拒绝（fail-closed）。
 */
export function assertMigrationReady(input: {
  readiness: MigrationReadiness;
  blockedItems: readonly string[];
  remainingScopeIds: ReadonlySet<string>;
}): MigrationCheck {
  const r = input.readiness;
  const checks: MigrationCheck[] = [
    assertBackupRestoreVerified(r.backupRestoreVerified),
    assertOldRunsPinnedToOldEngine(r.oldRunsPinnedToOldEngine),
    assertInFlightConverged(r.inFlightConverged),
    assertGrayReleaseReversible(r.grayReleaseEnabled, r.rollbackDrilled),
    assertProductionCutoverAuthorized(r.productionCutoverAuthorized),
    assertNoBlockedDroppedFromScope(input.blockedItems, input.remainingScopeIds),
  ];
  for (const c of checks) {
    if (!c.ok) return c;
  }
  return { ok: true };
}
