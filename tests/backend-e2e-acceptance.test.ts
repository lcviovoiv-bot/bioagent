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
  assertBackendPagesCoverAllEntries,
  assertAdminChangesPresent,
  BACKEND_ENTRY_IDS,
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

/** 覆盖冻结 28 入口全集的页面集合（全部真实功能证据）。 */
function fullPages(): BackendPageCheck[] {
  return BACKEND_ENTRY_IDS.map((id) => goodPage(id));
}

/* ------------------------------------------------------------------ *
 * 1. A14–A17 完整验收门禁
 * ------------------------------------------------------------------ */

test("A14–A17 四组全部 verified → 通过", () => {
  assert.equal(assertBackendAcceptanceComplete(fullItems()).ok, true);
});

test("验收集合拒绝未知状态、未知分组与重复ID", () => {
  assert.equal(assertBackendAcceptanceComplete([...fullItems(), { ...verifiedItem("A14-extra"), status: "hacker" as never }]).ok, false);
  assert.equal(assertBackendAcceptanceComplete([...fullItems(), verifiedItem("A99-extra")]).ok, false);
  assert.equal(assertBackendAcceptanceComplete([...fullItems(), fullItems()[0]]).ok, false);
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
    pages: fullPages(),
    roleMatrix: fullRoleMatrix(),
    completedIds: new Set(),
  });
  assert.equal(r.ok, true);
});

test("任一变更未生效 → 综合门禁失败（fail-closed）", () => {
  const r = assertBackendE2EAccepted({
    items: fullItems(),
    changes: [goodChange(), { ...goodChange("c2"), affectsRealRun: false }],
    pages: fullPages(),
    roleMatrix: fullRoleMatrix(),
    completedIds: new Set(),
  });
  assert.equal(r.ok, false);
});

test("任一页面仅 200 → 综合门禁失败", () => {
  const r = assertBackendE2EAccepted({
    items: fullItems(),
    changes: [goodChange()],
    pages: [...fullPages().slice(0, -1), { ...goodPage("bms-signal"), hasFunctionalEvidence: false }],
    roleMatrix: fullRoleMatrix(),
    completedIds: new Set(),
  });
  assert.equal(r.ok, false);
});

/* ------------------------------------------------------------------ *
 * 7b. 冻结 28 入口全集 + 非空变更（R193 反例）
 * ------------------------------------------------------------------ */

test("28 入口全集冻结为 28 项", () => {
  assert.equal(BACKEND_ENTRY_IDS.length, 28);
  assert.equal(new Set(BACKEND_ENTRY_IDS).size, 28);
});

test("页面集合覆盖全部 28 入口 → 通过", () => {
  assert.equal(assertBackendPagesCoverAllEntries(fullPages()).ok, true);
});

test("页面集合空 → 拒绝（R193：pages=[] 不得通过）", () => {
  const r = assertBackendPagesCoverAllEntries([]);
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /未覆盖完整/);
});

test("页面集合缺项 → 拒绝（R193）", () => {
  const r = assertBackendPagesCoverAllEntries(fullPages().slice(0, 27));
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /未覆盖完整/);
});

test("页面集合重复 ID → 拒绝（R193）", () => {
  const r = assertBackendPagesCoverAllEntries([...fullPages(), goodPage("dashboard")]);
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /重复 ID/);
});

test("页面集合未知 ID → 拒绝（R193）", () => {
  const r = assertBackendPagesCoverAllEntries([...fullPages().slice(0, 27), goodPage("not-a-real-entry")]);
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /未知 ID/);
});

test("只覆盖前缀不能顶替完整 ID（R193：dashboard 不得顶替 dashboard/legacy）", () => {
  // 用 "dashboard" 顶替 "dashboard/legacy"，导致 dashboard/legacy 缺失。
  const pages = BACKEND_ENTRY_IDS.filter((id) => id !== "dashboard/legacy").map((id) => goodPage(id));
  const r = assertBackendPagesCoverAllEntries(pages);
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /dashboard\/legacy/);
});

test("空变更集合 → 拒绝（R193：changes=[] 不得通过）", () => {
  const r = assertAdminChangesPresent([]);
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /管理变更集合为空/);
});

test("非空变更集合 → 通过", () => {
  assert.equal(assertAdminChangesPresent([goodChange()]).ok, true);
});

test("完整页面和变更也不能把未解决的blocked或unconfirmed项判为完整验收", () => {
  for (const status of ["blocked", "unconfirmed"] as const) {
    const result = assertBackendE2EAccepted({
      items: [...fullItems(), { ...verifiedItem("A14-extra"), status }],
      changes: [goodChange()], pages: fullPages(), roleMatrix: fullRoleMatrix(),
      completedIds: new Set(fullItems().map((item) => item.id)),
    });
    assert.equal(result.ok, false);
  }
});

test("四个前缀 verified + 空 pages/changes + 全 true 矩阵 → 综合门禁仍拒绝（R193）", () => {
  const r = assertBackendE2EAccepted({
    items: fullItems(),
    changes: [],
    pages: [],
    roleMatrix: fullRoleMatrix(),
    completedIds: new Set(),
  });
  assert.equal(r.ok, false);
});
