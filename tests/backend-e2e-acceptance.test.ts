import { test } from "node:test";
import assert from "node:assert/strict";

import {
  assertBackendAcceptanceComplete,
  assertAdminChangeEffectiveAndReversible,
  assertBackendPageVerified,
  assertNegativeEvidencePresent,
  assertRoleMatrixCovered,
  assertNoBlockedFoldedIntoComplete,
  assertBackendE2EAccepted,
  type AcceptanceItem,
  type AdminChange,
  type BackendPageCheck,
  type RoleMatrix,
} from "@/lib/ops/biomni/backend-e2e-acceptance";

/* ------------------------------------------------------------------ *
 * 构造器
 * ------------------------------------------------------------------ */

function verifiedItem(id: string, negative = true): AcceptanceItem {
  return {
    id,
    status: "verified",
    hasNegativeEvidence: negative,
    hasRollbackEvidence: true,
  };
}

function fullItems(): AcceptanceItem[] {
  return [
    verifiedItem("A14-role-matrix"),
    verifiedItem("A14-quota"),
    verifiedItem("A15-billing-cross-period"),
    verifiedItem("A16-admin-entries"),
    verifiedItem("A17-reference-lifecycle"),
  ];
}

function fullRoleMatrix(): RoleMatrix {
  return {
    organizationCovered: true,
    adminCovered: true,
    resourceCovered: true,
    untestedMarkedExplicitly: true,
  };
}

function goodChange(id = "c1"): AdminChange {
  return {
    id,
    affectsRealRun: true,
    reversible: true,
    boundToRealLedger: true,
  };
}

function goodPage(id = "p1"): BackendPageCheck {
  return { id, http200: true, hasFunctionalEvidence: true };
}

/* ------------------------------------------------------------------ *
 * 1. A14–A17 完整验收门禁
 * ------------------------------------------------------------------ */

test("A14–A17 四组全部 verified → 通过", () => {
  assert.equal(assertBackendAcceptanceComplete(fullItems()).ok, true);
});

test("缺 A15 分组 → 拒绝", () => {
  const items = fullItems().filter((it) => !it.id.startsWith("A15"));
  const r = assertBackendAcceptanceComplete(items);
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /A15/);
});

test("某分组无 verified 项（全是 blocked）→ 拒绝", () => {
  const items = fullItems().map((it) =>
    it.id.startsWith("A16") ? { ...it, status: "blocked" as const } : it,
  );
  const r = assertBackendAcceptanceComplete(items);
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /A16/);
});

test("存在 missing 项 → 拒绝", () => {
  const items = [...fullItems(), { ...verifiedItem("A14-extra"), status: "missing" as const }];
  assert.equal(assertBackendAcceptanceComplete(items).ok, false);
});

/* ------------------------------------------------------------------ *
 * 2. 管理变更生效且可撤回
 * ------------------------------------------------------------------ */

test("变更影响真实 run/账本且可撤回 → 通过", () => {
  assert.equal(assertAdminChangeEffectiveAndReversible(goodChange()).ok, true);
});

test("变更未影响真实 run → 拒绝", () => {
  const r = assertAdminChangeEffectiveAndReversible({ ...goodChange(), affectsRealRun: false });
  assert.equal(r.ok, false);
});

test("变更仅接口响应未绑真实账本 → 拒绝", () => {
  const r = assertAdminChangeEffectiveAndReversible({ ...goodChange(), boundToRealLedger: false });
  assert.equal(r.ok, false);
});

test("变更不可撤回 → 拒绝", () => {
  const r = assertAdminChangeEffectiveAndReversible({ ...goodChange(), reversible: false });
  assert.equal(r.ok, false);
});

/* ------------------------------------------------------------------ *
 * 3. 后台页面不能 200 即完成
 * ------------------------------------------------------------------ */

test("页面 200 + 真实功能证据 → 通过", () => {
  assert.equal(assertBackendPageVerified(goodPage()).ok, true);
});

test("页面仅 200 无功能证据 → 拒绝（不能算完成）", () => {
  const r = assertBackendPageVerified({ ...goodPage(), hasFunctionalEvidence: false });
  assert.equal(r.ok, false);
});

test("页面不可达 → 拒绝", () => {
  const r = assertBackendPageVerified({ ...goodPage(), http200: false });
  assert.equal(r.ok, false);
});

/* ------------------------------------------------------------------ *
 * 4. 负例与回滚证据
 * ------------------------------------------------------------------ */

test("全部 verified 项都有负例证据 → 通过", () => {
  assert.equal(assertNegativeEvidencePresent(fullItems()).ok, true);
});

test("某 verified 项缺负例证据 → 拒绝", () => {
  const items = fullItems().map((it) =>
    it.id === "A15-billing-cross-period" ? { ...it, hasNegativeEvidence: false } : it,
  );
  const r = assertNegativeEvidencePresent(items);
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /A15-billing-cross-period/);
});

/* ------------------------------------------------------------------ *
 * 5. 真实角色矩阵覆盖
 * ------------------------------------------------------------------ */

test("三类角色全覆盖 + 未实测显式标 → 通过", () => {
  assert.equal(assertRoleMatrixCovered(fullRoleMatrix()).ok, true);
});

test("缺管理员角色 → 拒绝", () => {
  const r = assertRoleMatrixCovered({ ...fullRoleMatrix(), adminCovered: false });
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /管理员/);
});

test("未实测项未显式标 → 拒绝", () => {
  const r = assertRoleMatrixCovered({ ...fullRoleMatrix(), untestedMarkedExplicitly: false });
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /blocked/);
});

/* ------------------------------------------------------------------ *
 * 6. blocked 不得自动算完成
 * ------------------------------------------------------------------ */

test("blocked 项不在完成清单 → 通过", () => {
  const items = fullItems().map((it) =>
    it.id === "A17-reference-lifecycle" ? { ...it, status: "blocked" as const } : it,
  );
  assert.equal(
    assertNoBlockedFoldedIntoComplete(items, new Set(["A14-role-matrix"])).ok,
    true,
  );
});

test("blocked 项被折叠进完成清单 → 拒绝", () => {
  const items = fullItems().map((it) =>
    it.id === "A17-reference-lifecycle" ? { ...it, status: "blocked" as const } : it,
  );
  const r = assertNoBlockedFoldedIntoComplete(
    items,
    new Set(["A17-reference-lifecycle"]),
  );
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /A17-reference-lifecycle/);
});

/* ------------------------------------------------------------------ *
 * 7. 综合门禁
 * ------------------------------------------------------------------ */

test("全绿证据 → 综合门禁通过", () => {
  const r = assertBackendE2EAccepted({
    items: fullItems(),
    changes: [goodChange()],
    pages: [goodPage()],
    roleMatrix: fullRoleMatrix(),
    completedIds: new Set(),
  });
  assert.equal(r.ok, true);
});

test("任一变更未生效 → 综合门禁失败（fail-closed）", () => {
  const r = assertBackendE2EAccepted({
    items: fullItems(),
    changes: [goodChange(), { ...goodChange("c2"), affectsRealRun: false }],
    pages: [goodPage()],
    roleMatrix: fullRoleMatrix(),
    completedIds: new Set(),
  });
  assert.equal(r.ok, false);
});

test("任一页面仅 200 → 综合门禁失败", () => {
  const r = assertBackendE2EAccepted({
    items: fullItems(),
    changes: [goodChange()],
    pages: [goodPage(), { ...goodPage("p2"), hasFunctionalEvidence: false }],
    roleMatrix: fullRoleMatrix(),
    completedIds: new Set(),
  });
  assert.equal(r.ok, false);
});
