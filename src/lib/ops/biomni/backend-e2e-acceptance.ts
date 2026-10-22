/**
 * T38 — 后台计费权限参考库端到端验收（合同层）
 *
 * 上游 Biomni 的管理后台、计费账本、组织权限与 10 类参考库，验收时最容易
 * 出现的「假完成」是把「页面返回 HTTP 200」当作功能可用、把「管理接口有响应」
 * 当作变更真正生效。真实要求是：
 *
 *   1. 后台 28 个入口逐项验证，A14–A17 四组验收全部闭环，缺任何一组都不算完成；
 *   2. 每一次管理变更必须可观察地影响「真实的 run / 额度 / 出口 / 挂载」，且可撤回；
 *   3. 页面返回 200 只是可达性，不等于功能正确 —— 必须绑定真实账本/run 证据；
 *   4. 所有负例（拒绝路径）与回滚证据必须留证，不能只测 happy path；
 *   5. 真实角色矩阵（组织/管理员/资源）逐格覆盖，未实测的（大模型权重、私有页面）
 *      必须显式标 blocked 或待用户确认差异，不能自动算完成。
 *
 * 本模块是确定性、可测试的合同层，冻结「后台端到端验收」的判定不变量，全部是
 * 纯判定函数，不真正访问后台页面、不真正改账本：它回答「这样一份验收证据，能不能
 * 判定为完成」的问题。真实浏览器/账本验证属验收环境的运行时工作；本层保证的是
 * 「验收门禁被服务端强制、且每一类假完成都有可判定的拒绝语义」。
 */

/* ------------------------------------------------------------------ *
 * 类型
 * ------------------------------------------------------------------ */

/** 验收项状态：要么已完成（带证据），要么明确 blocked，要么待确认。 */
export type AcceptanceStatus =
  | "verified" // 已实测通过并留证
  | "blocked" // 明确受阻，不可自动算完成
  | "unconfirmed" // 待用户确认差异 / 未实测
  | "missing"; // 未覆盖

/** 一组验收（如 A14）的单项结果。 */
export interface AcceptanceItem {
  /** 验收项标识（如 "A14-role-matrix"）。 */
  id: string;
  /** 状态。 */
  status: AcceptanceStatus;
  /** 是否保留了负例（拒绝路径）证据。 */
  hasNegativeEvidence: boolean;
  /** 是否保留了回滚/撤回证据（仅对可变更项有意义）。 */
  hasRollbackEvidence: boolean;
}

/** 一条管理变更及其生效/撤回证据。 */
export interface AdminChange {
  /** 变更标识。 */
  id: string;
  /** 是否可观察地影响了真实的 run/额度/出口/挂载。 */
  affectsRealRun: boolean;
  /** 是否可撤回（有回滚路径且已演练）。 */
  reversible: boolean;
  /** 是否绑定了真实账本证据（而非仅接口返回 200）。 */
  boundToRealLedger: boolean;
}

/** 后台页面验证结果。 */
export interface BackendPageCheck {
  /** 页面标识。 */
  id: string;
  /** 是否返回 200（可达性）。 */
  http200: boolean;
  /** 是否绑定了真实功能证据（真实 run/账本/角色行为），而非仅 200。 */
  hasFunctionalEvidence: boolean;
}

/** 角色矩阵：组织 / 管理员 / 资源三类角色的覆盖声明。 */
export interface RoleMatrix {
  /** 组织成员角色是否逐格实测。 */
  organizationCovered: boolean;
  /** 管理员角色是否逐格实测。 */
  adminCovered: boolean;
  /** 资源角色（如 GPU/大权重访问）是否逐格实测。 */
  resourceCovered: boolean;
  /** 未实测的大模型权重/私有页面是否显式标 blocked 或待确认。 */
  untestedMarkedExplicitly: boolean;
}

/** 判定结果。 */
export type AcceptanceCheck =
  | { ok: true }
  | { ok: false; reason: string };

/* ------------------------------------------------------------------ *
 * 0. 冻结的后台 28 入口全集（与 plan-20261022/13 的 admin_entries 一致）
 * ------------------------------------------------------------------ */

/**
 * 后台 28 个入口的冻结 ID 全集。任何「完整验收」都必须逐项覆盖这 28 个 ID，
 * 不能只覆盖前缀（如用 `dashboard` 顶替 `dashboard/legacy`）、不能缺失、不能重复、
 * 不能出现未知 ID。缺一项都不算完成。
 */
export const BACKEND_ENTRY_IDS: readonly string[] = [
  "dashboard",
  "dashboard/legacy",
  "insights",
  "llm-metrics",
  "query-analytics",
  "tool-calls",
  "compactions",
  "queue",
  "reports",
  "users",
  "invitations",
  "enterprise-orgs",
  "organization-plans",
  "shared-drives",
  "skills",
  "capabilities",
  "changelogs",
  "notifications",
  "apps",
  "integrations",
  "credits",
  "coupons",
  "billing-usage",
  "prompt-debug",
  "model-routing",
  "evaluations",
  "enterprise-signal",
  "bms-signal",
] as const;

/* ------------------------------------------------------------------ *
 * 1. A14–A17 完整验收门禁
 * ------------------------------------------------------------------ */

/** A14–A17 四组验收的标识。 */
export const ACCEPTANCE_GROUPS = ["A14", "A15", "A16", "A17"] as const;

/**
 * 判定 A14–A17 四组验收是否全部闭环。
 * 规则：
 *   - 每个分组必须至少有一项 `verified`；
 *   - 任何 `missing`（未覆盖）都算不完整；
 *   - `blocked` / `unconfirmed` 不阻断「判定为不完整」，但会被 `assertNoBlockedFolded`
 *     强制要求显式列出，不能算完成。
 */
export function assertBackendAcceptanceComplete(
  items: AcceptanceItem[],
): AcceptanceCheck {
  const byGroup = new Map<string, AcceptanceItem[]>();
  const seenIds = new Set<string>();
  for (const it of items) {
    if (!["verified", "blocked", "unconfirmed", "missing"].includes(it.status)) {
      return { ok: false, reason: "非法验收状态" };
    }
    const g = it.id.split("-")[0];
    if (!(ACCEPTANCE_GROUPS as readonly string[]).includes(g) || !it.id.slice(g.length + 1).trim() || seenIds.has(it.id)) {
      return { ok: false, reason: "验收项标识非法、未知或重复" };
    }
    seenIds.add(it.id);
    const arr = byGroup.get(g) ?? [];
    arr.push(it);
    byGroup.set(g, arr);
  }

  const missingGroups: string[] = [];
  for (const g of ACCEPTANCE_GROUPS) {
    const arr = byGroup.get(g);
    if (!arr || arr.length === 0) {
      missingGroups.push(`${g}（无任何验收项）`);
      continue;
    }
    if (!arr.some((it) => it.status === "verified")) {
      missingGroups.push(`${g}（无 verified 项）`);
    }
  }

  const anyMissing = items.some((it) => it.status === "missing");
  if (items.some((it) => it.status === "blocked" || it.status === "unconfirmed")) {
    return { ok: false, reason: `验收仍有 blocked/unconfirmed 项，不能判定完整通过：${items.filter((it) => it.status === "blocked" || it.status === "unconfirmed").map((it) => it.id).join("、")}` };
  }
  if (missingGroups.length > 0 || anyMissing) {
    const parts: string[] = [];
    if (missingGroups.length > 0) parts.push(`验收分组未闭环：${missingGroups.join("、")}`);
    if (anyMissing) parts.push("存在 missing（未覆盖）验收项");
    return { ok: false, reason: parts.join("；") };
  }
  return { ok: true };
}

/* ------------------------------------------------------------------ *
 * 2. 管理变更影响真实 run/账本且可撤回
 * ------------------------------------------------------------------ */

/**
 * 判定一条管理变更是否「生效且可撤回」。
 * 变更若未可观察地影响真实 run/额度/出口/挂载，或不可撤回，即拒绝 ——
 * 「管理接口有响应」不能代替「变更真实生效」。
 */
export function assertAdminChangeEffectiveAndReversible(
  change: AdminChange,
): AcceptanceCheck {
  if (!change.affectsRealRun) {
    return { ok: false, reason: `变更 ${change.id} 未影响真实 run/额度/出口/挂载` };
  }
  if (!change.boundToRealLedger) {
    return { ok: false, reason: `变更 ${change.id} 未绑定真实账本证据（仅接口响应）` };
  }
  if (!change.reversible) {
    return { ok: false, reason: `变更 ${change.id} 不可撤回` };
  }
  return { ok: true };
}

/* ------------------------------------------------------------------ *
 * 3. 后台页面不能 200 即完成
 * ------------------------------------------------------------------ */

/**
 * 判定一个后台页面验证是否真实。
 * HTTP 200 只是可达性，必须绑定真实功能证据（真实 run/账本/角色行为）。
 */
export function assertBackendPageVerified(page: BackendPageCheck): AcceptanceCheck {
  if (!page.http200) {
    return { ok: false, reason: `页面 ${page.id} 未返回 200（不可达）` };
  }
  if (!page.hasFunctionalEvidence) {
    return { ok: false, reason: `页面 ${page.id} 仅返回 200，无真实功能证据（不能算完成）` };
  }
  return { ok: true };
}

/* ------------------------------------------------------------------ *
 * 4. 负例与回滚证据
 * ------------------------------------------------------------------ */

/**
 * 判定一组验收项是否保留了负例（拒绝路径）证据。
 * 只测 happy path 的验收不成立 —— 拒绝路径未留证即失败。
 */
export function assertNegativeEvidencePresent(
  items: AcceptanceItem[],
): AcceptanceCheck {
  const withoutNegative = items.filter(
    (it) => it.status === "verified" && !it.hasNegativeEvidence,
  );
  if (withoutNegative.length > 0) {
    const ids = withoutNegative.map((it) => it.id).join("、");
    return { ok: false, reason: `以下 verified 项未保留负例（拒绝路径）证据：${ids}` };
  }
  return { ok: true };
}

/* ------------------------------------------------------------------ *
 * 5. 真实角色矩阵覆盖
 * ------------------------------------------------------------------ */

/**
 * 判定角色矩阵是否逐格覆盖：组织 / 管理员 / 资源三类缺一不可，
 * 且未实测的大模型权重/私有页面必须显式标 blocked 或待确认。
 */
export function assertRoleMatrixCovered(m: RoleMatrix): AcceptanceCheck {
  const missing: string[] = [];
  if (!m.organizationCovered) missing.push("组织成员角色未逐格实测");
  if (!m.adminCovered) missing.push("管理员角色未逐格实测");
  if (!m.resourceCovered) missing.push("资源角色未逐格实测");
  if (!m.untestedMarkedExplicitly) missing.push("未实测项未显式标 blocked/待确认");
  if (missing.length > 0) {
    return { ok: false, reason: `角色矩阵未覆盖：${missing.join("、")}` };
  }
  return { ok: true };
}

/* ------------------------------------------------------------------ *
 * 6. blocked 不得自动算完成
 * ------------------------------------------------------------------ */

/**
 * 判定验收集合里是否有 blocked/unconfirmed 项被折叠进「完成」。
 * 任何 blocked/unconfirmed 项若没有显式保留在未完成清单里，即视为「偷偷从
 * 总目标删除」，拒绝。
 */
export function assertNoBlockedFoldedIntoComplete(
  items: AcceptanceItem[],
  completedIds: ReadonlySet<string>,
): AcceptanceCheck {
  const folded = items.filter(
    (it) =>
      (it.status === "blocked" || it.status === "unconfirmed") &&
      completedIds.has(it.id),
  );
  if (folded.length > 0) {
    const ids = folded.map((it) => it.id).join("、");
    return {
      ok: false,
      reason: `blocked/unconfirmed 项被折叠进完成清单（不能自动从总目标删除）：${ids}`,
    };
  }
  return { ok: true };
}

/* ------------------------------------------------------------------ *
 * 7. 综合验收门禁
 * ------------------------------------------------------------------ */

/**
 * 判定后台页面集合是否「逐项覆盖」冻结的 28 个入口全集。
 * 规则（fail-closed）：
 *   - 缺失：28 个 ID 里任何一个没有对应页面 → 拒绝；
 *   - 重复：同一 ID 出现多个页面 → 拒绝（重复不能充数）；
 *   - 未知：出现不在冻结全集里的 ID → 拒绝；
 *   - 只覆盖前缀：必须精确匹配完整 ID（`dashboard` 不能顶替 `dashboard/legacy`）。
 * partial 报告（只覆盖部分页面）在这里返回不通过，调用方据此不得宣称「完整验收」。
 */
export function assertBackendPagesCoverAllEntries(
  pages: BackendPageCheck[],
): AcceptanceCheck {
  const seen = new Set<string>();
  const duplicates: string[] = [];
  const unknown: string[] = [];
  for (const p of pages) {
    if (seen.has(p.id)) duplicates.push(p.id);
    seen.add(p.id);
    if (!(BACKEND_ENTRY_IDS as readonly string[]).includes(p.id)) unknown.push(p.id);
  }
  if (duplicates.length > 0) {
    return { ok: false, reason: `后台页面集合存在重复 ID：${Array.from(new Set(duplicates)).join("、")}` };
  }
  if (unknown.length > 0) {
    return { ok: false, reason: `后台页面集合存在未知 ID（不在冻结 28 入口全集内）：${Array.from(new Set(unknown)).join("、")}` };
  }
  const missing = BACKEND_ENTRY_IDS.filter((id) => !seen.has(id));
  if (missing.length > 0) {
    return { ok: false, reason: `后台 28 入口未覆盖完整（缺 ${missing.length} 项）：${missing.join("、")}` };
  }
  return { ok: true };
}

/**
 * 判定管理变更集合非空且全部合法。
 * 空 `changes` 意味着「没有可观察的管理变更证据」，不能算完整验收。
 * 每条变更仍需通过 `assertAdminChangeEffectiveAndReversible`。
 */
export function assertAdminChangesPresent(changes: AdminChange[]): AcceptanceCheck {
  if (changes.length === 0) {
    return { ok: false, reason: "管理变更集合为空：没有可观察的 run/额度/出口/挂载变更证据，不能算完整验收" };
  }
  return { ok: true };
}

/**
 * 综合门禁：一份后台端到端验收证据，只有同时满足以下不变量才算完成。
 * 任何一类不满足都拒绝（fail-closed）。
 *
 * 关键：`pages` 必须逐项覆盖冻结的 28 个入口全集（空集合/缺项/重复/未知/只覆盖
 * 前缀都不通过），`changes` 必须非空。partial 报告不能因此返回完整 accepted。
 */
export function assertBackendE2EAccepted(input: {
  items: AcceptanceItem[];
  changes: AdminChange[];
  pages: BackendPageCheck[];
  roleMatrix: RoleMatrix;
  completedIds: ReadonlySet<string>;
}): AcceptanceCheck {
  const checks: AcceptanceCheck[] = [
    assertBackendAcceptanceComplete(input.items),
    assertNegativeEvidencePresent(input.items),
    assertRoleMatrixCovered(input.roleMatrix),
    assertNoBlockedFoldedIntoComplete(input.items, input.completedIds),
    assertAdminChangesPresent(input.changes),
    assertBackendPagesCoverAllEntries(input.pages),
    ...input.changes.map(assertAdminChangeEffectiveAndReversible),
    ...input.pages.map(assertBackendPageVerified),
  ];
  for (const c of checks) {
    if (!c.ok) return c;
  }
  return { ok: true };
}
