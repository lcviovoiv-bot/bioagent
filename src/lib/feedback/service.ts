import { prisma } from "@/lib/db";
import {
  FeedbackError,
  isFeedbackStatus,
  normalizeAdminNote,
  normalizeFeedbackInput,
} from "@/lib/feedback/rules";

/** Fields the reporter is allowed to see about their own report. */
const SELF_SELECT = {
  id: true,
  category: true,
  title: true,
  content: true,
  contact: true,
  status: true,
  adminNote: true,
  handledAt: true,
  createdAt: true,
  updatedAt: true,
} as const;

export type FeedbackPublic = {
  id: string;
  category: string;
  title: string;
  content: string;
  contact: string;
  status: string;
  adminNote: string;
  handledAt: string | null;
  createdAt: string;
  updatedAt: string;
};

type FeedbackRow = {
  id: string;
  category: string;
  title: string;
  content: string;
  contact: string;
  status: string;
  adminNote: string;
  handledAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

export function publicFeedback(row: FeedbackRow): FeedbackPublic {
  return {
    id: row.id,
    category: row.category,
    title: row.title,
    content: row.content,
    contact: row.contact,
    status: row.status,
    adminNote: row.adminNote,
    handledAt: row.handledAt ? row.handledAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** File a new report. Throws FeedbackError on invalid input. */
export async function createFeedback(input: {
  userId: string;
  category?: unknown;
  title?: unknown;
  content?: unknown;
  contact?: unknown;
}): Promise<FeedbackPublic> {
  const normalized = normalizeFeedbackInput(input);
  const row = await prisma.feedback.create({
    data: {
      userId: input.userId,
      category: normalized.category,
      title: normalized.title,
      content: normalized.content,
      contact: normalized.contact,
    },
    select: SELF_SELECT,
  });
  return publicFeedback(row);
}

/**
 * The reporter's own history, newest first.
 *
 * Scoped by userId in the query rather than filtered after the fact, so a
 * caller can never widen it into someone else's reports.
 */
export async function listUserFeedback(
  userId: string,
  input: { take?: number; skip?: number } = {},
): Promise<{ feedback: FeedbackPublic[]; total: number }> {
  const take = Math.min(Math.max(input.take ?? 20, 1), 50);
  const skip = Math.max(input.skip ?? 0, 0);
  const where = { userId };

  const [rows, total] = await Promise.all([
    prisma.feedback.findMany({
      where,
      select: SELF_SELECT,
      orderBy: { createdAt: "desc" },
      take,
      skip,
    }),
    prisma.feedback.count({ where }),
  ]);

  return { feedback: rows.map(publicFeedback), total };
}

/** Ops triage queue: every reporter, with the reporter attached. */
export async function listOpsFeedback(input: {
  status?: string;
  category?: string;
  q?: string;
  take?: number;
  skip?: number;
} = {}) {
  const take = Math.min(Math.max(input.take ?? 40, 1), 100);
  const skip = Math.max(input.skip ?? 0, 0);
  const status = input.status && isFeedbackStatus(input.status) ? input.status : undefined;
  const category = input.category?.trim() || undefined;
  const q = input.q?.trim();

  const where = {
    ...(status ? { status } : {}),
    ...(category ? { category } : {}),
    ...(q
      ? {
          OR: [
            { id: { contains: q } },
            { title: { contains: q } },
            { content: { contains: q } },
            { contact: { contains: q } },
            { user: { phone: { contains: q } } },
            { user: { nickname: { contains: q } } },
            { user: { orgName: { contains: q } } },
          ],
        }
      : {}),
  };

  const [rows, total] = await Promise.all([
    prisma.feedback.findMany({
      where,
      include: {
        user: { select: { id: true, phone: true, nickname: true, orgName: true } },
        handledBy: { select: { username: true } },
      },
      orderBy: { createdAt: "desc" },
      take,
      skip,
    }),
    prisma.feedback.count({ where }),
  ]);

  return { feedback: rows, total };
}

/**
 * Move a report through triage. Setting a status always stamps who did it and
 * when; the reporter cannot edit these fields (they have no write path at all).
 */
export async function updateFeedbackStatus(input: {
  id: string;
  status: unknown;
  adminNote?: unknown;
  adminUserId: string;
}): Promise<FeedbackPublic> {
  const status = typeof input.status === "string" ? input.status.trim() : "";
  if (!isFeedbackStatus(status)) throw new FeedbackError("status_invalid");

  const existing = await prisma.feedback.findUnique({
    where: { id: input.id },
    select: { id: true },
  });
  if (!existing) throw new FeedbackError("not_found");

  const adminNote = normalizeAdminNote(input.adminNote);

  const row = await prisma.feedback.update({
    where: { id: input.id },
    data: {
      status,
      adminNote,
      handledById: input.adminUserId,
      handledAt: new Date(),
    },
    select: SELF_SELECT,
  });

  return publicFeedback(row);
}
