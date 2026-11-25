import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { featureFlags } from "@/lib/flags";

export const dynamic = "force-dynamic";

/**
 * 只读旗标回显（对齐上游 `GET /v2/flags`）。
 *
 * 上游把旗标随会话下发，前端拿它和 `org.type` 一起算「这个工作区能不能分享」。
 * 我方没有旗标服务，值来自 `src/lib/flags.ts` 的部署级 JSON；这里只**回显**
 * 实际生效的取值，不做任何判定。
 *
 * 特别声明：`enable_team_sharing` 不是第二权限源。旗标为 true 时个人工作区
 * 依然不可分享 —— 真正挡分享的是「没有 active 组织行 ⇒ org.type === personal」，
 * 判定实现在 `src/lib/organizations/sharing.ts`。把这句话写进响应，是为了
 * 让前端与排查者不必再猜「旗标开了为什么还 403」。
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
  return NextResponse.json(
    { flags: featureFlags(), predicates: PREDICATES },
    { headers: { "cache-control": "no-store" } },
  );
}
