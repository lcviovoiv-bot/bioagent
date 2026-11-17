/**
 * 用户记忆（`/api/users/me/memory`）。
 *
 * 和全局 `MemoryEpisode` 不是一回事：那张表是按**查询签名**去重的检索复用缓存，
 * 没有 userId；这里记的是**关于这个用户**的事实/偏好/指令，是对话上下文的一部分。
 * 两者混用会让"清空我的记忆"变成清空全站缓存，所以单独一张表。
 */

import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";

export const MEMORY_KINDS = ["fact", "preference", "instruction"] as const;
export type MemoryKind = (typeof MEMORY_KINDS)[number];

export const MAX_MEMORY_NOTES = 200;
const MAX_TEXT = 2000;

export type MemoryNote = {
  id: string;
  kind: MemoryKind;
  text: string;
  sourceConversationId: string;
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
};

export class MemoryInvalid extends Error {
  constructor(readonly reason: string, readonly status = 400) {
    super(reason);
    this.name = "MemoryInvalid";
  }
}

export async function listMemory(userId: string, options: { kind?: string; q?: string } = {}) {
  const kind = (MEMORY_KINDS as readonly string[]).includes(options.kind ?? "")
    ? (options.kind as MemoryKind)
    : undefined;
  const q = (options.q ?? "").trim();
  const rows = await prisma.userMemoryNote.findMany({
    where: {
      userId,
      ...(kind ? { kind } : {}),
      ...(q ? { text: { contains: q } } : {}),
    },
    orderBy: [{ pinned: "desc" }, { createdAt: "desc" }],
    take: MAX_MEMORY_NOTES,
  });
  return {
    items: rows.map((row) => ({
      id: row.id,
      kind: row.kind as MemoryKind,
      text: row.text,
      sourceConversationId: row.sourceConversationId,
      pinned: row.pinned,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    })),
    total: rows.length,
    kinds: MEMORY_KINDS,
    notice: "这就是“关于你的记忆”；与按查询签名去重的全局检索缓存（MemoryEpisode）无关。",
  };
}

export async function createMemory(
  tx: Prisma.TransactionClient,
  userId: string,
  input: { kind?: string; text: string; sourceConversationId?: string; pinned?: boolean },
): Promise<MemoryNote> {
  const text = (input.text ?? "").trim();
  if (!text) throw new MemoryInvalid("text_required");
  if (text.length > MAX_TEXT) throw new MemoryInvalid("text_too_long", 413);
  const kind = (MEMORY_KINDS as readonly string[]).includes(input.kind ?? "")
    ? (input.kind as MemoryKind)
    : "fact";

  const count = await tx.userMemoryNote.count({ where: { userId } });
  if (count >= MAX_MEMORY_NOTES) throw new MemoryInvalid("memory_limit_reached", 409);

  const row = await tx.userMemoryNote.create({
    data: {
      userId,
      kind,
      text,
      sourceConversationId: (input.sourceConversationId ?? "").slice(0, 80),
      pinned: input.pinned === true,
    },
  });
  return {
    id: row.id,
    kind: row.kind as MemoryKind,
    text: row.text,
    sourceConversationId: row.sourceConversationId,
    pinned: row.pinned,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function deleteMemory(tx: Prisma.TransactionClient, userId: string, id: string) {
  const row = await tx.userMemoryNote.findUnique({ where: { id } });
  if (!row || row.userId !== userId) throw new MemoryInvalid("not_found", 404);
  await tx.userMemoryNote.delete({ where: { id } });
  return { id, deleted: true };
}

export async function pinMemory(tx: Prisma.TransactionClient, userId: string, id: string, pinned: boolean) {
  const row = await tx.userMemoryNote.findUnique({ where: { id } });
  if (!row || row.userId !== userId) throw new MemoryInvalid("not_found", 404);
  const updated = await tx.userMemoryNote.update({ where: { id }, data: { pinned } });
  return { id, pinned: updated.pinned };
}
