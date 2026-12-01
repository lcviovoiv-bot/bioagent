/**
 * `/api/agent/[id]/*` 的公共守卫：登录 + 会话归属。
 *
 * 生命周期端点（archive / cancel / fork / move / ping / title / visibility）
 * 全部是「动某个会话」，所以统一在这里回答两件事：谁在调、这个会话是不是他的。
 * 归属判定只看 `Conversation.userId`：会话不进项目共享（项目成员能读项目，但
 * 别人的会话对话不共享），所以不套 `resolveProjectAccess`。
 */
import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireLinkedUser } from "@/lib/control/session-user";

export type OwnedConversation = {
  id: string;
  userId: string;
  projectId: string | null;
  title: string | null;
  skill: string | null;
};

export async function requireOwnedConversation(
  req: Request,
  conversationId: string,
): Promise<{ userId: string; conversation: OwnedConversation } | NextResponse> {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;

  const conversation = await prisma.conversation.findFirst({
    where: { id: conversationId, userId },
    select: { id: true, userId: true, projectId: true, title: true, skill: true },
  });
  // 别人的会话与不存在的会话回同一个 404：不泄露存在性。
  if (!conversation) return NextResponse.json({ error: "session_not_found" }, { status: 404 });
  return { userId, conversation };
}

/** 统一的「缺参数」响应，省得每个端点各写一遍文案。 */
export function badRequest(error: string): NextResponse {
  return NextResponse.json({ error }, { status: 400 });
}
