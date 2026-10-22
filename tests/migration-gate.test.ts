import { test } from "node:test";
import assert from "node:assert/strict";

import {
  assertBackupRestoreVerified,
  assertOldRunsPinnedToOldEngine,
  assertInFlightConverged,
  assertGrayReleaseReversible,
  assertProductionCutoverAuthorized,
  assertNoBlockedDroppedFromScope,
  assertMigrationReady,
  type MigrationReadiness,
} from "@/lib/ops/biomni/migration-gate";

/* ------------------------------------------------------------------ *
 * 构造器
 * ------------------------------------------------------------------ */

function fullReadiness(): MigrationReadiness {
  return {
    backupRestoreVerified: true,
    oldRunsPinnedToOldEngine: true,
    inFlightConverged: true,
    grayReleaseEnabled: true,
    rollbackDrilled: true,
    productionCutoverAuthorized: true,
  };
}

/* ------------------------------------------------------------------ *
 * 1. 备份恢复验证
 * ------------------------------------------------------------------ */

test("备份恢复已验证 → 通过", () => {
  assert.equal(assertBackupRestoreVerified(true).ok, true);
});

test("仅有 backup 无 restore 演练 → 拒绝", () => {
  const r = assertBackupRestoreVerified(false);
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /restore/);
});

/* ------------------------------------------------------------------ *
 * 2. 旧 run 固定旧 engine
 * ------------------------------------------------------------------ */

test("旧 run 固定旧 engine → 通过", () => {
  assert.equal(assertOldRunsPinnedToOldEngine(true).ok, true);
});

test("旧 run 未固定 → 拒绝", () => {
  assert.equal(assertOldRunsPinnedToOldEngine(false).ok, false);
});

/* ------------------------------------------------------------------ *
 * 3. 在途执行 / 账务收敛
 * ------------------------------------------------------------------ */

test("在途已收敛 → 通过", () => {
  assert.equal(assertInFlightConverged(true).ok, true);
});

test("在途未收敛 → 拒绝", () => {
  assert.equal(assertInFlightConverged(false).ok, false);
});

/* ------------------------------------------------------------------ *
 * 4. 灰度开关 + 回滚演练
 * ------------------------------------------------------------------ */

test("灰度开关 + 回滚演练 → 通过", () => {
  assert.equal(assertGrayReleaseReversible(true, true).ok, true);
});

test("无灰度开关（全量切换）→ 拒绝", () => {
  const r = assertGrayReleaseReversible(false, true);
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /灰度/);
});

test("未演练回滚 → 拒绝", () => {
  const r = assertGrayReleaseReversible(true, false);
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /回滚/);
});

/* ------------------------------------------------------------------ *
 * 5. 生产切换须显式授权
 * ------------------------------------------------------------------ */

test("已授权 → 通过", () => {
  assert.equal(assertProductionCutoverAuthorized(true).ok, true);
});

test("未授权 → 拒绝", () => {
  const r = assertProductionCutoverAuthorized(false);
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /授权/);
});

/* ------------------------------------------------------------------ *
 * 6. blocked 项不得从总目标删除
 * ------------------------------------------------------------------ */

test("blocked 项保留在范围清单 → 通过", () => {
  assert.equal(
    assertNoBlockedDroppedFromScope(["gpu-weights"], new Set(["gpu-weights", "a1"])).ok,
    true,
  );
});

test("blocked 项被从总目标删除 → 拒绝", () => {
  const r = assertNoBlockedDroppedFromScope(["gpu-weights"], new Set(["a1"]));
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /gpu-weights/);
});

/* ------------------------------------------------------------------ *
 * 7. 综合迁移门禁
 * ------------------------------------------------------------------ */

function validInput() {
  return {
    readiness: fullReadiness(),
    blockedItems: ["gpu-weights"],
    remainingScopeIds: new Set(["gpu-weights", "a1", "t38"]),
  };
}

test("全绿迁移 → 综合门禁通过", () => {
  assert.equal(assertMigrationReady(validInput()).ok, true);
});

test("未授权切换 → 综合门禁失败（即使其余全绿）", () => {
  const input = validInput();
  input.readiness = { ...fullReadiness(), productionCutoverAuthorized: false };
  assert.equal(assertMigrationReady(input).ok, false);
});

test("在途未收敛 → 综合门禁失败", () => {
  const input = validInput();
  input.readiness = { ...fullReadiness(), inFlightConverged: false };
  assert.equal(assertMigrationReady(input).ok, false);
});

test("blocked 项被删 → 综合门禁失败", () => {
  const input = validInput();
  input.remainingScopeIds = new Set(["a1", "t38"]);
  assert.equal(assertMigrationReady(input).ok, false);
});
