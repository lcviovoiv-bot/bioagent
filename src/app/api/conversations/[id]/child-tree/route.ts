import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";
import { resolveConversationAccess } from "@/lib/workbench/conversation-access";
import { childTreeBody, toChildTreeNode } from "@/lib/conversations/swarm";

/**
 * Biomni Swarm 执行树（只读），对应上游 `GET /v2/agent/{sessionId}/child-tree`。
 *
 * 上游形状（chunks_lazy/7597 的 `map.tree = "child-tree"`，30s 轮询）：
 *   `{ session_status, nodes: [{ session_id, session_name, task_name,
 *      session_status, parent_session_id, root_session_id, descendant_count,
 *      swarm_plan }] }`
 *
 * 与 upstream 的差异（本轮有意为之，见 docs/biomni-parity/SPEC-20261125-swarm-slice1.md）：
 *  - `swarm_plan` 恒为 null：计划存在 `SwarmRun.planJson`，不挂在每个节点上。前端
 *    `parsePlan(null)` 返回 null，图卡不渲染，不会报错。
 *  - 节点由 swarm 执行器写入（S2.1：派发时建子会话），所以树只在 swarm 真的跑过之后
 *    才有内容；普通会话的子会话仍然按 `parent_session_id` 出现。
 *
 * 鉴权口径与会话读模型一致：归属人 + 共享项目成员可读（`resolveConversationAccess`
 * 覆盖 editor/viewer），与「成员能读对话内容」的既有语义相同；未登录一律 401。
 */
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };

/** 一次最多回 200 个直接子会话；上游执行树同理按层展开，不做全量递归。 */
const MAX_CHILDREN = 200;

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) {
    userId.headers.set("Cache-Control", headers["Cache-Control"]);
    return userId;
  }
  const { id } = await ctx.params;

  const access = await resolveConversationAccess(userId, id);
  if (access.kind !== "ok") {
    // missing 与 forbidden 同答 404：不泄露会话是否存在。
    return NextResponse.json({ error: "conversation_not_found" }, { status: 404, headers });
  }
  // 读共享会话时，run 与子会话都属于归属人，所以按归属人过滤而不是当前用户。
  const ownerUserId = access.access.conversation.userId;

  const [rootRun, children] = await Promise.all([
    prisma.agentRun.findFirst({
      where: { conversationId: id, userId: ownerUserId },
      orderBy: { createdAt: "desc" },
      select: { status: true },
    }),
    prisma.conversation.findMany({
      where: { parentSessionId: id, userId: ownerUserId },
      orderBy: { createdAt: "asc" },
      take: MAX_CHILDREN,
      select: { id: true, title: true, parentSessionId: true, rootSessionId: true, descendantCount: true },
    }),
  ]);

  // 一次查询取回所有子会话的 run，再在内存里取每个会话的最后一条（createdAt 升序覆盖）。
  // 不用 N+1：子会话最多 MAX_CHILDREN 个，而 run 行数受会话数限制。
  const childIds = children.map((child) => child.id);
  const latestRunStatus = new Map<string, string>();
  const taskNameBySession = new Map<string, string>();
  if (childIds.length > 0) {
    const [runs, members] = await Promise.all([
      prisma.agentRun.findMany({
        where: { conversationId: { in: childIds }, userId: ownerUserId },
        orderBy: { createdAt: "asc" },
        select: { conversationId: true, status: true },
      }),
      // swarm 成员把计划节点名放在自己的行上；普通子会话没有这一行，`task_name` 回退标题。
      prisma.swarmMember.findMany({
        where: { conversationId: { in: childIds }, userId: ownerUserId },
        select: { conversationId: true, nodeName: true },
      }),
    ]);
    for (const run of runs) {
      if (run.conversationId) latestRunStatus.set(run.conversationId, run.status);
    }
    for (const member of members) taskNameBySession.set(member.conversationId, member.nodeName);
  }

  const nodes = children.map((child) =>
    toChildTreeNode(child, latestRunStatus.get(child.id), taskNameBySession.get(child.id)),
  );
  return NextResponse.json(childTreeBody(rootRun?.status, nodes), { headers });
}
