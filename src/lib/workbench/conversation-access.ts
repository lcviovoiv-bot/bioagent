/**
 * 单个会话的读/写判定（归属人、项目成员、工作区可见）。
 *
 * 为什么单独一层：会话本身没有成员表，共享是**项目**级的（`ProjectMember` /
 * `Project.workspaceAccess`），所以「这个任务能不能打开」必须先看会话属于哪个
 * 项目，再复用 `resolveProjectAccess` 的唯一判定。任何路由都不要自己拼条件。
 *
 * 语义口径：**成员能读对话内容，不能写，不能看账本。**
 *   - owner  —— 会话归属人；写、作业派发、计费、账单全部沿用现有 owner 语义。
 *   - editor —— 本轮只读。写路径（引擎 `Conversation.userId` 过滤、AgentRun、
 *               作业冻结）整条链都是 owner 视角，半截放开只会让 editor 的
 *               消息落进一个属于别人的会话或另起一个幽灵会话，所以宁可只读。
 *   - viewer —— 只读。
 */
import { prisma } from "@/lib/db";
import { resolveProjectAccess, type ProjectRole } from "@/lib/projects/access";

export type ConversationRole = "owner" | "editor" | "viewer";

export type ConversationAccess = {
  role: ConversationRole;
  conversation: {
    id: string;
    /** 归属人：run / 作业 / 账单的归属人，共享行的读模型要用它取数。 */
    userId: string;
    projectId: string | null;
    title: string | null;
  };
};

export type ConversationAccessResult =
  /** 可读（owner / editor / viewer）。 */
  | { kind: "ok"; access: ConversationAccess }
  /** 会话存在，但当前用户与它无关：调用方一律按 404 回答，不泄露存在性。 */
  | { kind: "forbidden" }
  /** 没有这条会话。 */
  | { kind: "missing" };

/**
 * 归属人之外的读权限只来自项目：会话的 `projectId` → 项目角色。
 * 没有项目的会话（历史遗留）只有归属人能读。
 */
export function sharedConversationRole(role: ProjectRole | "admin"): "editor" | "viewer" | null {
  if (role === "admin") return "viewer";
  return role === "editor" || role === "viewer" ? role : null;
}

export async function resolveConversationAccess(
  userId: string,
  conversationId: string,
): Promise<ConversationAccessResult> {
  const conversation = await prisma.conversation.findUnique({
    where: { id: conversationId },
    select: { id: true, userId: true, projectId: true, title: true },
  });
  if (!conversation) return { kind: "missing" };
  if (conversation.userId === userId) return { kind: "ok", access: { role: "owner", conversation } };
  if (!conversation.projectId) return { kind: "forbidden" };

  const projectAccess = await resolveProjectAccess(userId, conversation.projectId);
  const role = projectAccess ? sharedConversationRole(projectAccess.role) : null;
  if (!role) return { kind: "forbidden" };
  return { kind: "ok", access: { role, conversation } };
}

/**
 * 写权限：本轮只有归属人。
 *
 * editor 的写（发消息、改名、移动到项目、删除）不在这一轮放开：消息写入、
 * AgentRun、作业冻结与结算全部按 `Conversation.userId` / `userId` 过滤，
 * 放开 editor 会绕开归属人同意，还会把账单挂到读的人头上。
 */
export function canWriteConversation(role: ConversationRole): boolean {
  return role === "owner";
}
