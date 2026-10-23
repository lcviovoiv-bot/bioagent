import { prisma } from "@/lib/db";
import {
  canonicalAnswersDigest,
  completeClarificationSubmission,
  listClarificationRecords,
  toClarificationState,
  type CardRecord,
} from "@/lib/agent/clarification-state";
import {
  validateClarificationSubmission,
  type ClarificationState,
} from "@/lib/agent/clarification-contract";

/**
 * Side-effect-free recovery for a clarification card stuck in `processing`.
 *
 * `runClarificationTurn` persists the user turn first, then the assistant
 * result (whose payload carries a `clarificationResult` marker binding it to the
 * submission), then completes the card. A process that dies between "assistant
 * result persisted" and "card completed" leaves the card in `processing` while
 * the full reply/cards are already durable. Recovery closes that window by
 * replaying the persisted result instead of re-running the model, re-drafting a
 * plan or charging again.
 *
 * The association is exclusively structural — cardId/submissionId/canonicalHash
 * plus the persisted user/assistant rows — never time, text similarity or a
 * "most recent plan" guess. The only write is a compare-and-swap on the card's
 * assistant payload, so two concurrent recoveries cannot both complete the card.
 */

export type RecoveryResult =
  | { kind: "recovered"; reply: string; cards: unknown[]; state: ClarificationState }
  | { kind: "not_recoverable"; reason: string };

/** Marker written onto the assistant result payload when the turn answers a card. */
type ResultMarker = { cardId?: unknown; submissionId?: unknown; canonicalHash?: unknown };

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function recoveredFromRecord(record: CardRecord, records: CardRecord[]): RecoveryResult {
  const later = records.slice(records.indexOf(record) + 1);
  return {
    kind: "recovered",
    reply: record.record.outcome?.reply ?? "",
    cards: record.record.outcome?.cards ?? [],
    state: toClarificationState(record, later),
  };
}

/**
 * Find the persisted assistant result for a submission.
 *
 * The result row is the assistant message whose payload carries
 * `clarificationResult` (written by `runZhisheng` on a clarification turn). It
 * is matched on all three structural keys, not on message order or text.
 */
async function findResultMessage(input: {
  userId: string;
  conversationId: string;
  cardId: string;
  submissionId: string;
  canonicalHash: string;
}): Promise<{ reply: string; cards: unknown[] } | null> {
  const rows = await prisma.message.findMany({
    where: {
      conversationId: input.conversationId,
      conversation: { userId: input.userId },
      role: "assistant",
    },
    orderBy: { createdAt: "asc" },
    select: { content: true, payload: true },
  });
  for (const row of rows) {
    let parsed: { cards?: unknown; clarificationResult?: ResultMarker };
    try {
      parsed = JSON.parse(row.payload || "{}") as typeof parsed;
    } catch {
      continue;
    }
    const marker = parsed.clarificationResult;
    if (!marker || typeof marker !== "object") continue;
    if (marker.submissionId !== input.submissionId) continue;
    if (marker.cardId !== input.cardId) continue;
    if (marker.canonicalHash !== input.canonicalHash) continue;
    return { reply: row.content, cards: Array.isArray(parsed.cards) ? parsed.cards : [] };
  }
  return null;
}

/**
 * Recover a `processing` card whose result is already fully persisted.
 *
 * Never calls the model, never creates a plan and never records usage; it only
 * atomically promotes an already-persisted result to `submitted`. When the
 * result is missing or the content does not match, it returns `not_recoverable`
 * and the card stays `processing` (never silently released back to `pending`).
 */
export async function recoverClarificationIfComplete(input: {
  userId: string;
  conversationId: string;
  cardId: string;
  submissionId: string;
  canonicalHash: string;
}): Promise<RecoveryResult> {
  const records = await listClarificationRecords({
    conversationId: input.conversationId,
    userId: input.userId,
  });
  const record = records.find((entry) => entry.card.id === input.cardId);
  if (!record) return { kind: "not_recoverable", reason: "card_not_found" };

  const stored = record.record;
  if (stored.submissionId !== input.submissionId || stored.canonicalHash !== input.canonicalHash) {
    return { kind: "not_recoverable", reason: "content_mismatch" };
  }

  // A concurrent recovery may already have completed the card; both callers
  // must observe the same submitted outcome rather than one seeing a failure.
  if (stored.status === "submitted") return recoveredFromRecord(record, records);
  if (stored.status !== "processing") return { kind: "not_recoverable", reason: "not_processing" };

  const result = await findResultMessage({
    userId: input.userId,
    conversationId: input.conversationId,
    cardId: input.cardId,
    submissionId: input.submissionId,
    canonicalHash: input.canonicalHash,
  });
  if (!result) return { kind: "not_recoverable", reason: "result_not_persisted" };

  const completed = await completeClarificationSubmission({
    messageId: record.messageId,
    expectedPayload: record.rawPayload,
    submissionId: input.submissionId,
    canonicalHash: input.canonicalHash,
    answers: stored.answers ?? [],
    reply: result.reply,
    cards: result.cards,
  });

  // Re-read the authoritative record after the CAS so a concurrent winner's
  // outcome (reply/cards/answers) is what we return, not a stale local copy.
  const after = await listClarificationRecords({
    conversationId: input.conversationId,
    userId: input.userId,
  });
  const afterRecord = after.find((entry) => entry.card.id === input.cardId);
  if (!afterRecord) return { kind: "not_recoverable", reason: "card_not_found" };
  if (afterRecord.record.status === "submitted" && afterRecord.record.submissionId === input.submissionId) {
    return recoveredFromRecord(afterRecord, after);
  }
  if (!completed) return { kind: "not_recoverable", reason: "cas_failed" };
  return { kind: "recovered", reply: result.reply, cards: result.cards, state: toClarificationState(afterRecord, after.slice(after.indexOf(afterRecord) + 1)) };
}

/**
 * Engine-facing entry: resolve a raw submission to its canonical identity, then
 * attempt recovery. Keeps the call site free of card-loading/hash plumbing.
 */
export async function recoverProcessingTurn(input: {
  userId: string;
  conversationId: string;
  submission: unknown;
}): Promise<RecoveryResult> {
  const raw = asRecord(input.submission);
  const cardId = raw?.cardId;
  const submissionId = raw?.submissionId;
  if (typeof cardId !== "string" || typeof submissionId !== "string") {
    return { kind: "not_recoverable", reason: "invalid_submission" };
  }
  const records = await listClarificationRecords({
    conversationId: input.conversationId,
    userId: input.userId,
  });
  const record = records.find((entry) => entry.card.id === cardId);
  if (!record) return { kind: "not_recoverable", reason: "card_not_found" };

  const validation = validateClarificationSubmission(record.card, input.submission);
  if (!validation.ok) return { kind: "not_recoverable", reason: "invalid_submission" };

  return recoverClarificationIfComplete({
    userId: input.userId,
    conversationId: input.conversationId,
    cardId: record.card.id,
    submissionId,
    canonicalHash: canonicalAnswersDigest(validation.submission.answers),
  });
}
