import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";
import { resolveConversationAccess } from "@/lib/workbench/conversation-access";
import { swarmView } from "@/lib/agent/swarm/run";
import { swarmCaps } from "@/lib/agent/swarm/config";
import { loadMemberSessionResults, resultFor } from "@/lib/agent/swarm/member-session";
import { swarmEnabledForRequest } from "@/lib/agent/swarm/gate";

/**
 * `GET /api/conversations/[id]/swarm` —— 这个线程上的 swarm 列表（只读）。
 *
 * 为什么按会话而不是按 run：开关上去了、计划在消息里，用户看到的是「这个任务有一条
 * swarm 支线」；UI 侧没有 run id（`TaskShell` 只有 `conversationId`）。服务端顺手把
 * 「该线程最近一次已结束的 run」也带回去，客户端要建计划时直接用它，不必先查 run 列表。
 *
 * 与 `GET /api/agent-runs/[id]/swarm/[swarmId]` 的分工：那条按 run + swarmId 精确读一个
 * 运行；这条回答「这一列要显示什么」，所以最多回 8 条、按创建倒序，并用同一份
 * `swarmView` 保证形状一致（只读端不能出现第二套字段名）。
 *
 * 开关关闭时**不返回待批准的计划**：与 `[swarmId]` 的读口径一致 —— 已花钱的结果照常
 * 可读，尚未批准的留在暗处，否则等于把批准入口留给一个关掉的开关。
 */
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const MAX_SWARMS = 8;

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
  // 共享会话的 run 属于归属人，按归属人过滤而不是当前用户（与 child-tree 一致）。
  const ownerUserId = access.access.conversation.userId;

  // 与写路径同一个判定（测试模式无 cookie 视为开启），否则本地开发看着「开关关了」而
  // 路由其实允许写，两个口径一分裂就会出「能建计划但列表不显示」。
  const enabled = swarmEnabledForRequest(req);
  const caps = swarmCaps();

  const [swarms, latestRun] = await Promise.all([
    prisma.swarmRun.findMany({
      where: { conversationId: id, userId: ownerUserId },
      orderBy: { createdAt: "desc" },
      take: MAX_SWARMS,
    }),
    prisma.agentRun.findFirst({
      where: { conversationId: id, userId: ownerUserId, status: { in: ["completed", "failed", "cancelled"] } },
      orderBy: { createdAt: "desc" },
      select: { id: true, status: true },
    }),
  ]);

  const visible = enabled
    ? swarms
    : swarms.filter((swarm) => swarm.status !== "planning" && swarm.status !== "awaiting_approval");

  // 成员的答案在子会话里（S2.1），一次查询取回本轮所有成员，不在循环里逐条查。
  const memberRows = visible.length
    ? await prisma.swarmMember.findMany({
        where: { swarmRunId: { in: visible.map((swarm) => swarm.id) } },
        orderBy: [{ round: "asc" }, { nodeName: "asc" }, { ordinal: "asc" }],
      })
    : [];
  const rounds = visible.length
    ? await prisma.swarmRound.findMany({
        where: { swarmRunId: { in: visible.map((swarm) => swarm.id) } },
        orderBy: { index: "asc" },
      })
    : [];
  const results = await loadMemberSessionResults(
    prisma,
    memberRows.map((member) => member.conversationId),
  );

  return NextResponse.json(
    {
      // 开关状态随数据一起回：按钮该不该出现由服务端口径决定，客户端不猜 cookie。
      enabled,
      caps: { maxAgents: caps.maxAgents, maxRounds: caps.maxRounds },
      latestRun,
      swarms: visible.map((swarm) =>
        swarmView(
          swarm,
          memberRows
            .filter((member) => member.swarmRunId === swarm.id)
            .map((member) => ({
              ...member,
              resultText: resultFor(results, member.conversationId).resultText,
            })),
          rounds.filter((round) => round.swarmRunId === swarm.id),
        ),
      ),
    },
    { headers },
  );
}
