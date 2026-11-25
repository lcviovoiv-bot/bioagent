import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import {
  prismaNotesStore,
  readConversationNotes,
  writeConversationNotes,
} from "@/lib/conversations/notes";

/**
 * Per-task notes, mirroring upstream `GET|PUT /v2/sessions/{id}/notes`.
 *
 * - `GET` → `{ notes: string, updatedAt: string | null }`
 * - `PUT { notes }` → the same shape after saving (upstream spells the field
 *   `content`; the store accepts both).
 *
 * A task owned by someone else is a 404 for every body shape, so the endpoint
 * cannot be used to probe which ids exist. Notes over 100k characters are a
 * 413 rather than a silent truncation: dropping the tail of a note is data
 * loss, and the panel shows the error instead.
 */

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  const { id } = await ctx.params;
  const result = await readConversationNotes(prismaNotesStore(), id, userId);
  return NextResponse.json(result.body, { status: result.status });
}

export async function PUT(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  const { id } = await ctx.params;

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid_notes" }, { status: 400 });
  }

  const result = await writeConversationNotes(prismaNotesStore(), id, userId, raw);
  return NextResponse.json(result.body, { status: result.status });
}
