import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { buildFeatures, evaluateRuntimeFlags, featureFlags } from "@/lib/flags";

export const dynamic = "force-dynamic";

/**
 * 只读旗标评估端点（对齐上游 `GET /v2/flags`，INV-06 §1.1）。
 *
 * 响应体的**契约部分**是两个键，与上游 zod 定义逐字一致：
 *
 *   `{ flags: Record<string, { key: string, value: boolean | string, reason: string }>,
 *      evaluated_at: string }`
 *
 * 语义要点（照上游实现，不自行发挥）：
 * - `flags[key].value` 是 OpenFeature 风格的**评估结果**，不是裸布尔；
 *   消费端判定是 `flags[key].value === true`，字符串 `"false"` 绝不判真。
 * - 只返回 15 个已知 key；外来 override 键不泄漏到响应里。
 * - 会话内不刷新（上游 `staleTime: Infinity`），因此响应带 `no-store` 与
 *   每次评估的 `evaluated_at`，让调用方自己决定何时重取。
 *
 * 响应里还带了两个**附加**键，均不属于上游契约，供本仓前端/排查使用：
 * - `legacy_flags`：旗标服务之前就在用的 `enable_team_sharing` 等扁平布尔
 *   （消费方 `src/lib/organizations/sharing.ts`），保持原位以免破坏既有调用方；
 * - `predicates`：声明"旗标不是第二权限源"，把真正的拦截点写在响应里，
 *   免得有人看到 `true` 就以为可以绕过组织类型判定。
 *
 * `features` 是**编译期**的 20 项，不属于这个端点的上游契约（它们随页面下发），
 * 但运维排查"为什么选择器不渲染"时必须能一眼看到，所以只读回显一份。
 */
const PREDICATES = {
  canShareWithWorkspace: {
    expression: 'enable_team_sharing === true && (org.type === "team" || org.type === "enterprise")',
    allowedWorkspaceTypes: ["team", "enterprise"],
    deniedReason: "sharing_disabled_for_workspace",
    /** 旗标只是闸门的一半，不能单独授权。 */
    flagIsNotPermissionSource: true,
    /** 真正把个人工作区挡在外面的是组织类型，不是旗标。 */
    realBlocker: 'org.type === "personal"（没有 active 组织行的用户即个人工作区）',
    evaluatedBy: "src/lib/organizations/sharing.ts#sharingCapability",
  },
} as const;

export async function GET(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  const snapshot = evaluateRuntimeFlags();
  return NextResponse.json(
    {
      flags: snapshot.flags,
      evaluated_at: snapshot.evaluated_at,
      legacy_flags: featureFlags(),
      features: buildFeatures(),
      predicates: PREDICATES,
    },
    { headers: { "cache-control": "no-store" } },
  );
}
