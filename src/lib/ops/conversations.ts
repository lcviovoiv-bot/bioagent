import { prisma } from "@/lib/db";

/**
 * Ops read model over Conversation / Message.
 *
 * The chat engine already writes every turn here (see `src/lib/agent/engine.ts`),
 * but until now nothing under /api/ops exposed it — operators could see jobs and
 * ledgers yet had no way to read what a customer actually asked 智生, which is
 * the raw material for deciding what to fix next.
 *
 * Read-only by design. No route here mutates conversation state.
 */

/** Preview length for the list view; full text stays in the detail endpoint. */
const PREVIEW_CHARS = 160;

const USER_SELECT = { id: true, phone: true, nickname: true, orgName: true } as const;

function previewOf(content: string): string {
  const flat = content.replace(/\s+/g, " ").trim();
  return flat.length > PREVIEW_CHARS ? `${flat.slice(0, PREVIEW_CHARS)}…` : flat;
}

export type OpsConversationRow = {
  id: string;
  createdAt: Date;
  projectId: string | null;
  jobId: string | null;
  user: { id: string; phone: string; nickname: string; orgName: string };
  messageCount: number;
  lastMessageAt: Date | null;
  lastRole: string | null;
  lastPreview: string;
};

export async function listOpsConversations(input: {
  q?: string;
  take?: number;
  skip?: number;
}): Promise<{ conversations: OpsConversationRow[]; total: number }> {
  const take = Math.min(Math.max(input.take ?? 40, 1), 100);
  const skip = Math.max(input.skip ?? 0, 0);
  const q = input.q?.trim();

  const where = {
    ...(q
      ? {
          OR: [
            { id: { contains: q } },
            { user: { phone: { contains: q } } },
            { user: { nickname: { contains: q } } },
            { user: { orgName: { contains: q } } },
            // Surface threads by what was said, not just who said it.
            { messages: { some: { content: { contains: q } } } },
          ],
        }
      : {}),
  };

  const [rows, total] = await Promise.all([
    prisma.conversation.findMany({
      where,
      include: {
        user: { select: USER_SELECT },
        // Newest turn only — drives both the preview and "last activity".
        // `id` is required as a tiebreaker: messages written together in one
        // transaction share a single `createdAt` millisecond, and sorting by
        // that alone returns whichever row SQLite happens to yield — which made
        // the preview show the very first turn instead of the latest.
        // cuid is time-sortable, so descending id breaks ties in insert order.
        messages: {
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: 1,
          select: { role: true, content: true, createdAt: true },
        },
        _count: { select: { messages: true } },
      },
      orderBy: { createdAt: "desc" },
      take,
      skip,
    }),
    prisma.conversation.count({ where }),
  ]);

  return {
    conversations: rows.map((row) => {
      const last = row.messages[0];
      return {
        id: row.id,
        createdAt: row.createdAt,
        projectId: row.projectId,
        jobId: row.jobId,
        user: row.user,
        messageCount: row._count.messages,
        lastMessageAt: last?.createdAt ?? null,
        lastRole: last?.role ?? null,
        lastPreview: last ? previewOf(last.content) : "",
      };
    }),
    total,
  };
}

export async function getOpsConversation(id: string) {
  return prisma.conversation.findUnique({
    where: { id },
    include: {
      user: { select: USER_SELECT },
      messages: {
        // Same tie-break as the list preview: turns written in one transaction
        // share a createdAt millisecond, and cuid order is the insert order.
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: { id: true, role: true, content: true, payload: true, createdAt: true },
      },
    },
  });
}
