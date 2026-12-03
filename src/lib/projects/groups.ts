/**
 * 项目任务分组（对齐上游 `POST|GET /v2/projects/{p}/groups`、`groups/reorder`）。
 *
 * 一个任务（`Conversation`）只有 `groupId` 一个归属列，空串＝未分组。分组自身
 * 只存 name + position：上游没有嵌套分组，也没有「分组颜色/图标」这类属性。
 *
 * 删除分组时**不删任务**：把组内会话的 `groupId` 清空，任务回到「等待输入」区。
 * 这也是上游的行为（分组只是视图，任务不随分组消失）。
 */

import { prisma } from "@/lib/db";
import type { Prisma } from "@prisma/client";

export const GROUP_NAME_MAX = 60;
export const GROUP_COUNT_MAX = 50;

export type ProjectTaskGroupDTO = { id: string; name: string; position: number };

export async function listProjectGroups(projectId: string): Promise<ProjectTaskGroupDTO[]> {
  const rows = await prisma.projectTaskGroup.findMany({
    where: { projectId },
    orderBy: [{ position: "asc" }, { createdAt: "asc" }],
    select: { id: true, name: true, position: true },
  });
  return rows;
}

export type GroupResult<T> = { ok: true; value: T } | { ok: false; error: string };

export function parseGroupName(raw: unknown): GroupResult<string> {
  if (typeof raw !== "string") return { ok: false, error: "name_invalid" };
  const name = raw.replace(/\s+/g, " ").trim();
  if (!name) return { ok: false, error: "name_required" };
  if (name.length > GROUP_NAME_MAX) return { ok: false, error: "name_too_long" };
  return { ok: true, value: name };
}

export async function createProjectGroup(projectId: string, rawName: unknown): Promise<GroupResult<ProjectTaskGroupDTO>> {
  const parsed = parseGroupName(rawName);
  if (!parsed.ok) return parsed;
  const count = await prisma.projectTaskGroup.count({ where: { projectId } });
  if (count >= GROUP_COUNT_MAX) return { ok: false, error: "too_many_groups" };
  const last = await prisma.projectTaskGroup.findFirst({
    where: { projectId },
    orderBy: { position: "desc" },
    select: { position: true },
  });
  try {
    const row = await prisma.projectTaskGroup.create({
      data: { projectId, name: parsed.value, position: (last?.position ?? -1) + 1 },
      select: { id: true, name: true, position: true },
    });
    return { ok: true, value: row };
  } catch (error) {
    // 唯一键 (projectId, name)：同名分组直接说清楚，不吞成 500。
    if ((error as Prisma.PrismaClientKnownRequestError)?.code === "P2002") return { ok: false, error: "name_taken" };
    throw error;
  }
}

export async function renameProjectGroup(projectId: string, groupId: string, rawName: unknown): Promise<GroupResult<ProjectTaskGroupDTO>> {
  const parsed = parseGroupName(rawName);
  if (!parsed.ok) return parsed;
  const existing = await prisma.projectTaskGroup.findFirst({ where: { id: groupId, projectId }, select: { id: true } });
  if (!existing) return { ok: false, error: "group_not_found" };
  try {
    const row = await prisma.projectTaskGroup.update({
      where: { id: groupId },
      data: { name: parsed.value },
      select: { id: true, name: true, position: true },
    });
    return { ok: true, value: row };
  } catch (error) {
    if ((error as Prisma.PrismaClientKnownRequestError)?.code === "P2002") return { ok: false, error: "name_taken" };
    throw error;
  }
}

export async function deleteProjectGroup(projectId: string, groupId: string) {
  const existing = await prisma.projectTaskGroup.findFirst({ where: { id: groupId, projectId }, select: { id: true } });
  if (!existing) return { ok: false as const, error: "group_not_found" as const };
  await prisma.$transaction([
    // 先把组内任务退回未分组，再删组：反过来的话会话会指向一个不存在的分组。
    prisma.conversation.updateMany({ where: { projectId, groupId }, data: { groupId: "" } }),
    prisma.projectTaskGroup.delete({ where: { id: groupId } }),
  ]);
  return { ok: true as const };
}

/** 重排：body 里给全量 id 顺序；不属于本项目的 id 一律忽略，避免跨项目写。 */
export async function reorderProjectGroups(projectId: string, rawIds: unknown): Promise<GroupResult<ProjectTaskGroupDTO[]>> {
  if (!Array.isArray(rawIds)) return { ok: false, error: "order_invalid" };
  const ids = rawIds.filter((id): id is string => typeof id === "string" && id.length > 0);
  const owned = await prisma.projectTaskGroup.findMany({ where: { projectId }, select: { id: true } });
  const ownedIds = new Set(owned.map((row) => row.id));
  const ordered = ids.filter((id) => ownedIds.has(id));
  await prisma.$transaction(
    ordered.map((id, index) => prisma.projectTaskGroup.update({ where: { id }, data: { position: index } })),
  );
  return { ok: true, value: await listProjectGroups(projectId) };
}

/**
 * 把任务移进分组（`groupId = ""` 表示移出分组）。
 * 任务必须属于同一项目：跨项目移分组会把两边的侧栏都弄错。
 */
export async function moveConversationToGroup(input: {
  conversationId: string;
  projectId: string;
  groupId: string;
}) {
  if (input.groupId) {
    const group = await prisma.projectTaskGroup.findFirst({
      where: { id: input.groupId, projectId: input.projectId },
      select: { id: true },
    });
    if (!group) return { ok: false as const, error: "group_not_found" as const };
  }
  const conversation = await prisma.conversation.findFirst({
    where: { id: input.conversationId, projectId: input.projectId },
    select: { id: true },
  });
  if (!conversation) return { ok: false as const, error: "task_not_found" as const };
  await prisma.conversation.update({ where: { id: input.conversationId }, data: { groupId: input.groupId } });
  return { ok: true as const };
}
