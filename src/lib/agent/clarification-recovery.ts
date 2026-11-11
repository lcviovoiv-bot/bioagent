import { prisma } from "@/lib/db";
import {
  canonicalAnswersDigest,
  completeClarificationSubmission,
  listClarificationRecords,
  supersedePendingCards,
  toClarificationState,
  type CardRecord,
} from "@/lib/agent/clarification-state";
import {
  validateClarificationSubmission,
  type ClarificationState,
} from "@/lib/agent/clarification-contract";
import { traceEventsFromPayload, type TraceEvent } from "@/lib/agent/chat-trace";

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
  | { kind: "recovered"; reply: string; cards: unknown[]; state: ClarificationState; traceEvents?: TraceEvent[] }
  | { kind: "not_recoverable"; reason: string };

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

/** Ids of the plan cards embedded in a persisted assistant result. */
function planIdsFromCards(cards: unknown[]): string[] {
  const ids: string[] = [];
  for (const card of cards) {
    const entry = asRecord(card);
    if (!entry || entry.kind !== "plan") continue;
    const plan = asRecord(entry.plan);
    if (plan && typeof plan.id === "string") ids.push(plan.id);
  }
  return ids;
}

/**
 * Verify that every plan referenced by a durable assistant result really
 * belongs to this user and this conversation, binding any still-unclaimed plan
 * idempotently.
 *
 * A result is only replayable when its plans can be traced back to the owner
 * and thread that produced them. A missing plan, a plan owned by another
 * account, or a plan already bound to a different thread makes the result
 * untrustworthy, so the card must stay `processing`. Binding a `null` thread is
 * the same write the engine performs after drafting — never a re-draft, never a
 * usage record — so repeating it here is safe and idempotent.
 */
async function ensureResultPlansBound(input: {
  userId: string;
  conversationId: string;
  cards: unknown[];
}): Promise<boolean> {
  const planIds = planIdsFromCards(input.cards);
  if (!planIds.length) return true;
  const plans = await prisma.analysisPlan.findMany({
    where: { id: { in: planIds } },
    select: { id: true, userId: true, conversationId: true },
  });
  const byId = new Map(plans.map((plan) => [plan.id, plan]));
  for (const id of planIds) {
    const plan = byId.get(id);
    if (!plan) return false;
    if (plan.userId !== input.userId) return false;
    if (plan.conversationId !== null && plan.conversationId !== input.conversationId) return false;
    if (plan.conversationId === null) {
      const bound = await prisma.analysisPlan.updateMany({
        where: { id, userId: input.userId, conversationId: null },
        data: { conversationId: input.conversationId },
      });
      // A lost CAS is not automatically a failure: a concurrent recovery may
      // have just bound this same plan to this same thread. Re-read and accept
      // only that exact outcome — a foreign owner, a missing row, or a bind to a
      // different conversation still fails closed.
      if (bound.count !== 1) {
        const winner = await prisma.analysisPlan.findUnique({
          where: { id },
          select: { userId: true, conversationId: true },
        });
        if (!winner || winner.userId !== input.userId || winner.conversationId !== input.conversationId) return false;
      }
    }
  }
  return true;
}

function recoveredFromRecord(record: CardRecord, records: CardRecord[]): RecoveryResult {
  if (!record.record.outcome) return { kind: "not_recoverable", reason: "result_not_persisted" };
  const later = records.slice(records.indexOf(record) + 1);
  return {
    kind: "recovered",
    reply: record.record.outcome.reply,
    cards: record.record.outcome.cards,
    state: toClarificationState(record, later),
    traceEvents: traceEventsFromPayload(record.rawPayload),
  };
}

/**
 * Find the persisted assistant result for a submission.
 *
 * The result row is the assistant message whose payload carries
 * `clarificationResult` (written by `runZhisheng` on a clarification turn).
 * Candidates are the rows matching the card/submission identity, never message
 * order or text: exactly one candidate must exist. Zero means the result was
 * never fully persisted; two or more (including a partial one) means the durable
 * evidence is ambiguous and must not be replayed. A v2 claim additionally
 * requires a v2 marker carrying the same claimId, so a marker written by another
 * generation of the same submission cannot stand in for this one.
 */
async function findResultMessage(input: {
  userId: string;
  conversationId: string;
  cardId: string;
  submissionId: string;
  canonicalHash: string;
  claimId?: string;
  resultBindingVersion?: 2;
}): Promise<{ messageId: string; reply: string; cards: unknown[]; traceEvents: TraceEvent[] } | null> {
  const rows = await prisma.message.findMany({
    where: {
      conversationId: input.conversationId,
      conversation: { userId: input.userId },
      role: "assistant",
    },
    orderBy: { createdAt: "asc" },
    select: { id: true, content: true, payload: true },
  });
  const candidates: { row: (typeof rows)[number]; record: Record<string, unknown>; marker: Record<string, unknown> }[] = [];
  for (const row of rows) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(row.payload || "{}");
    } catch {
      continue;
    }
    // Only a JSON object can be a result; a null/primitive/array payload, a
    // corrupt blob, or a record without a full marker shape is never one.
    const record = asRecord(parsed);
    if (!record) continue;
    const marker = asRecord(record.clarificationResult);
    if (!marker) continue;
    if (marker.cardId !== input.cardId) continue;
    if (marker.submissionId !== input.submissionId) continue;
    candidates.push({ row, record, marker });
  }
  // Never pick arbitrarily: a duplicate identity is a conflict, not a winner.
  if (candidates.length !== 1) return null;
  const { row, record, marker } = candidates[0];
  if (marker.canonicalHash !== input.canonicalHash) return null;
  // A complete result carries the cards it produced. A marker without a cards
  // array (or with a non-array) is a partial/unknown side effect, not a
  // finished turn to replay.
  if (!Array.isArray(record.cards)) return null;
  if (input.resultBindingVersion === 2) {
    // A v2 claim proves its generation only through a v2 marker with the same
    // claimId; an unversioned or foreign marker keeps the card processing.
    if (!input.claimId || marker.schemaVersion !== 2 || marker.claimId !== input.claimId) return null;
  } else if ("schemaVersion" in marker || "claimId" in marker) {
    // Historical claims may recover only historical markers; a versioned marker
    // belongs to another generation even if the three structural keys match.
    return null;
  }
  return {
    messageId: row.id,
    reply: row.content,
    cards: record.cards,
    traceEvents: traceEventsFromPayload(row.payload),
  };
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
    claimId: stored.claimId,
    resultBindingVersion: stored.resultBindingVersion,
  });
  if (!result) return { kind: "not_recoverable", reason: "result_not_persisted" };

  // The marker alone is not proof of completion: the plan it references must be
  // really owned by this user and bound to this thread (or bindable without
  // re-drafting). A foreign/borrowed/missing plan keeps the card processing.
  const owned = await ensureResultPlansBound({
    userId: input.userId,
    conversationId: input.conversationId,
    cards: result.cards,
  });
  if (!owned) return { kind: "not_recoverable", reason: "result_ownership_mismatch" };

  // Idempotent finalization of the trailing cleanup a process death may have
  // skipped: supersede other pending cards authored at or before this result.
  // Cards from a later turn stay live, so recovering this older card does not
  // invalidate a newer pending card a subsequent turn legitimately produced.
  await supersedePendingCards({
    conversationId: input.conversationId,
    userId: input.userId,
    keepCardId: input.cardId,
    beforeMessageId: result.messageId,
  });

  await completeClarificationSubmission({
    messageId: record.messageId,
    expectedPayload: record.rawPayload,
    submissionId: input.submissionId,
    canonicalHash: input.canonicalHash,
    answers: stored.answers,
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
  // The authoritative reread must confirm this exact claim generation: a
  // concurrent completion of another generation is not this recovery's result.
  const sameClaim = afterRecord.record.claimId === stored.claimId && afterRecord.record.resultBindingVersion === stored.resultBindingVersion;
  const sameOutcome = afterRecord.record.outcome?.reply === result.reply && JSON.stringify(afterRecord.record.outcome.cards) === JSON.stringify(result.cards);
  if (sameClaim && sameOutcome && afterRecord.record.status === "submitted" && afterRecord.record.submissionId === input.submissionId && afterRecord.record.canonicalHash === input.canonicalHash) {
    return recoveredFromRecord(afterRecord, after);
  }
  // A completed CAS is not enough if the authoritative reread no longer
  // confirms the same submitted answer (for example, concurrent replacement).
  return { kind: "not_recoverable", reason: "cas_failed" };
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
