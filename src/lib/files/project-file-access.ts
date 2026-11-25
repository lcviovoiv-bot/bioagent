import { resolveProjectAccess } from "@/lib/projects/access";
import { resolveConversationAccess } from "@/lib/workbench/conversation-access";
import { prisma } from "@/lib/db";

/** Task outputs follow the task's visibility even when their project is shared. */
export async function resolveProjectFileAccess(userId: string, file: { projectId: string; relPath: string; sourceRef: string }) {
  const access = await resolveProjectAccess(userId, file.projectId);
  if (!access || access.role === "none") return null;
  const [, project, folder, scope, ...filename] = file.relPath.split(/[\\/]/);
  const conversationId = file.sourceRef.startsWith("kernel-turn:")
    ? file.sourceRef.slice("kernel-turn:".length)
    : project === file.projectId && folder === "out" && filename.length ? scope : "";
  if (!conversationId) return access;
  const task = await resolveConversationAccess(userId, conversationId);
  if (task.kind === "missing") {
    if (access.role === "owner") return access;
    // Some old runs stored their own ID in the output directory and never had a conversation.
    const standalone = await prisma.agentRun.findFirst({
      where: { id: conversationId, projectId: file.projectId, conversationId: null }, select: { id: true },
    });
    return standalone ? access : null;
  }
  if (task.kind !== "ok") return null;
  return task.access.role === "owner" || task.access.conversation.projectId === file.projectId ? access : null;
}
