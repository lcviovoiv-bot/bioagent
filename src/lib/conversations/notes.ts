import { prisma } from "@/lib/db";

/**
 * Per-task notes, mirroring upstream `GET|PUT /v2/sessions/{id}/notes`.
 *
 * Upstream keeps the note in the sandbox at `execution_trace/NOTES.md`; we keep
 * it on the `Conversation` row (`notes` + `notesUpdatedAt`). The read/write
 * semantics are the same: plain Markdown, empty string = no note, last write
 * wins, only the owner can see or change it.
 *
 * Ownership failures are deliberately flattened into 404: another user's task
 * must not be distinguishable from a task that does not exist.
 */

/** Upstream has no documented cap; 100k characters is a defensive ceiling. */
export const NOTES_MAX_LENGTH = 100_000;

export type NotesRow = { notes: string; notesUpdatedAt: Date | string | null };

/** The two DB operations the handlers need. Injected so tests never touch Prisma. */
export type NotesStore = {
  /** Null when the task does not exist **or** belongs to a different user. */
  loadOwned(id: string, userId: string): Promise<NotesRow | null>;
  save(id: string, notes: string, at: Date): Promise<void>;
};

export type NotesBody = {
  notes?: string;
  /**
   * Upstream names the field `content` in both the request and the response
   * (`{"content":"...","session_id":"sess_..."}`, live probe in
   * `auth-evidence.json` / w5's route audit). We return it alongside `notes`
   * so a client written against the upstream contract reads what it expects.
   */
  content?: string;
  updatedAt?: string | null;
  error?: string;
};

export type NotesResponse = { status: number; body: NotesBody };

/**
 * Prisma-backed store. The client is injectable so a caller (or a test) can
 * supply a different one; the default is the app singleton.
 */
export function prismaNotesStore(client = prisma): NotesStore {
  return {
    loadOwned: (id, userId) =>
      client.conversation.findFirst({
        where: { id, userId },
        select: { notes: true, notesUpdatedAt: true },
      }),
    save: async (id, notes, at) => {
      await client.conversation.update({
        where: { id },
        data: { notes, notesUpdatedAt: at },
      });
    },
  };
}

type ParsedInput = { ok: true; notes: string } | { ok: false; status: 400 | 413; error: string };

/**
 * `{notes}` is our contract; upstream writes `{content}`. Accept both so a
 * client ported from the upstream bundle keeps working, but never guess a
 * value: anything that is not an object with a string field is a 400.
 */
export function parseNotesInput(raw: unknown): ParsedInput {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, status: 400, error: "invalid_notes" };
  }
  const record = raw as { notes?: unknown; content?: unknown };
  const value = record.notes !== undefined ? record.notes : record.content;
  if (typeof value !== "string") return { ok: false, status: 400, error: "invalid_notes" };
  if (value.length > NOTES_MAX_LENGTH) return { ok: false, status: 413, error: "notes_too_large" };
  return { ok: true, notes: value };
}

function toIso(value: NotesRow["notesUpdatedAt"]): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export async function readConversationNotes(
  store: NotesStore,
  id: string,
  userId: string,
): Promise<NotesResponse> {
  const row = await store.loadOwned(id, userId);
  if (!row) return { status: 404, body: { error: "conversation_not_found" } };
  const notes = row.notes ?? "";
  return { status: 200, body: { notes, content: notes, updatedAt: toIso(row.notesUpdatedAt) } };
}

export async function writeConversationNotes(
  store: NotesStore,
  id: string,
  userId: string,
  raw: unknown,
): Promise<NotesResponse> {
  // Ownership check first: a stranger's task must 404 for every body, so the
  // status code never leaks that the id exists. `save` is only reached for a
  // row we have already proven belongs to this user.
  const row = await store.loadOwned(id, userId);
  if (!row) return { status: 404, body: { error: "conversation_not_found" } };

  const parsed = parseNotesInput(raw);
  if (!parsed.ok) return { status: parsed.status, body: { error: parsed.error } };

  const at = new Date();
  await store.save(id, parsed.notes, at);
  return {
    status: 200,
    body: { notes: parsed.notes, content: parsed.notes, updatedAt: at.toISOString() },
  };
}
