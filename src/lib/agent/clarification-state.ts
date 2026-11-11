import { createHash, randomUUID } from "crypto";
import { prisma } from "@/lib/db";
import { traceEventsFromPayload, type TraceEvent } from "@/lib/agent/chat-trace";
import {
  CLARIFICATION_LIMITS,
  parseClarificationCard,
  validateClarificationSubmission,
  type ClarificationAnswer,
  type ClarificationCard,
  type ClarificationErrorCode,
  type ClarificationState,
  type ClarificationSubmission,
} from "@/lib/agent/clarification-contract";

/**
 * Server-side life cycle for clarification cards.
 *
 * Cards are authored by the server and stored on the assistant `Message.payload`
 * (`payload.clarification`), answers on the user message that carried the
 * submission. Nothing here trusts a client-supplied status, and no Prisma model
 * is added: the shared contract owns the wire format, this module owns the
 * authoritative state derived from persisted rows.
 *
 * Exactly-once claiming uses a compare-and-swap on the assistant payload string
 * (`UPDATE … WHERE id = ? AND payload = ?`). Two concurrent requests cannot both
 * match the same pre-image, so only one of them may run the model or create a
 * plan. A process that dies mid-claim leaves `processing` behind on purpose:
 * later requests then say "needs recovery" instead of pretending it never ran.
 */

export type CardStatus = "pending" | "processing" | "submitted" | "superseded";

export type PersistedClarification = {
  cardId: string;
  status: CardStatus;
  /** Family/topic key; a different topic on a later turn invalidates the card. */
  topic: string;
  submissionId?: string;
  canonicalHash?: string;
  answers?: ClarificationAnswer[];
  /** Server-authored answers inherited by this successor card. */
  contextAnswers?: ClarificationAnswer[];
  /** Original research request carried across a model-authored form chain. */
  contextGoal?: string;
  claimedAt?: string;
  /** Distinguishes retries even when their answer and timestamp are identical. */
  claimId?: string;
  /**
   * Present on claims whose result marker is generation-bound. A v2 claim must
   * carry a claimId and may only be recovered from a v2 marker with that same
   * claimId; historical (unversioned) records keep the legacy rule.
   */
  resultBindingVersion?: 2;
  /** Replay material for an idempotent retry of a completed submission. */
  outcome?: { reply: string; cards: unknown[] };
  lastError?: string;
};

type AssistantPayload = {
  cards?: unknown[];
  mode?: string;
  clarification?: PersistedClarification;
};

export const CLARIFICATION_TTL_MS = 24 * 60 * 60 * 1000;

export type CardRecord = {
  messageId: string;
  createdAt: Date;
  card: ClarificationCard;
  record: PersistedClarification;
  rawPayload: string;
};

function parsePayload(payload: string): AssistantPayload {
  try {
    const parsed: unknown = JSON.parse(payload || "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as AssistantPayload) : {};
  } catch {
    return {};
  }
}

function recordIdentityOf(value: unknown): Pick<PersistedClarification, "cardId" | "topic" | "status"> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.cardId !== "string" || typeof raw.topic !== "string" || typeof raw.status !== "string") return null;
  const status = raw.status as CardStatus;
  if (!["pending", "processing", "submitted", "superseded"].includes(status)) return null;
  return { cardId: raw.cardId, topic: raw.topic, status };
}

function recordOf(value: unknown): PersistedClarification | null {
  if (!recordIdentityOf(value)) return null;
  const raw = value as Record<string, unknown>;
  for (const key of ["submissionId", "canonicalHash", "claimedAt", "claimId", "lastError"]) {
    if (raw[key] !== undefined && typeof raw[key] !== "string") return null;
  }
  if (raw.contextGoal !== undefined && (typeof raw.contextGoal !== "string" || raw.contextGoal.length > 10_000)) return null;
  if (raw.resultBindingVersion !== undefined && raw.resultBindingVersion !== 2) return null;
  if (raw.resultBindingVersion === 2 && (typeof raw.claimId !== "string" || raw.claimId.length === 0)) return null;
  if (raw.answers !== undefined && !Array.isArray(raw.answers)) return null;
  if (raw.contextAnswers !== undefined) {
    // Inherited answers belong to earlier cards, so validate their structure
    // and shared limits without requiring membership in the successor card.
    const identifier = (id: unknown) => typeof id === "string" && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,119}$/.test(id);
    if (!Array.isArray(raw.contextAnswers) || raw.contextAnswers.some((value) => {
      if (!value || typeof value !== "object" || Array.isArray(value)) return true;
      const answer = value as Record<string, unknown>;
      return !identifier(answer.questionId) || !Array.isArray(answer.optionIds) ||
        answer.optionIds.length > CLARIFICATION_LIMITS.options || !answer.optionIds.every(identifier) ||
        new Set(answer.optionIds).size !== answer.optionIds.length ||
        (answer.text !== undefined && (typeof answer.text !== "string" || answer.text.length > CLARIFICATION_LIMITS.answerText));
    })) return null;
  }
  if (raw.outcome !== undefined) {
    if (!raw.outcome || typeof raw.outcome !== "object" || Array.isArray(raw.outcome)) return null;
    const outcome = raw.outcome as Record<string, unknown>;
    if (typeof outcome.reply !== "string" || !Array.isArray(outcome.cards)) return null;
  }
  return raw as unknown as PersistedClarification;
}

/** Every clarification card of a conversation, oldest first, owner-scoped. */
export async function listClarificationRecords(input: {
  conversationId: string;
  userId: string;
}): Promise<CardRecord[]> {
  const rows = await prisma.message.findMany({
    where: {
      conversationId: input.conversationId,
      conversation: { userId: input.userId },
      role: "assistant",
    },
    orderBy: { createdAt: "asc" },
    select: { id: true, createdAt: true, payload: true },
  });
  const out: CardRecord[] = [];
  for (const row of rows) {
    const payload = parsePayload(row.payload);
    const identity = recordIdentityOf(payload.clarification);
    if (!identity) continue;
    // Keep a damaged card as an inactive history boundary. Dropping it entirely
    // would make the client render it as unanswered and revive older live cards.
    let record = recordOf(payload.clarification) ?? { ...identity, status: "superseded" as const };
    const card = Array.isArray(payload.cards)
      ? payload.cards.map(parseClarificationCard).find((c): c is ClarificationCard => Boolean(c))
      : null;
    if (!card) continue;
    if (card.id !== record.cardId) continue;
    // Keep legacy records with absent optional fields, but never expose or
    // iterate malformed stored answers. Validate against the original card;
    // retain the stored ordering so its canonical hash is not rewritten.
    if (record.answers !== undefined && !validateClarificationSubmission(card, {
      cardId: record.cardId,
      submissionId: record.submissionId ?? "persisted-record",
      answers: record.answers,
    }).ok) record = { ...identity, status: "superseded" };
    out.push({ messageId: row.id, createdAt: row.createdAt, card, record, rawPayload: row.payload });
  }
  return out;
}

/**
 * Effective state for a card: stored status, downgraded to superseded when a
 * newer card exists, the topic moved on, or the card aged out.
 */
export function effectiveStatus(
  record: CardRecord,
  later: CardRecord[],
  now: Date = new Date(),
): CardStatus {
  // Processing may already have a durable successor card from this turn.
  // Preserve it for same-submission recovery; it must never reopen as pending
  // or be mistaken for a completed turn merely because a later card exists.
  if (record.record.status === "submitted" || record.record.status === "superseded" || record.record.status === "processing") return record.record.status;
  if (later.length) return "superseded";
  if (now.getTime() - record.createdAt.getTime() > CLARIFICATION_TTL_MS) return "superseded";
  return record.record.status;
}

export function toClarificationState(record: CardRecord, later: CardRecord[], now?: Date): ClarificationState {
  const status = effectiveStatus(record, later, now);
  // `processing` is surfaced as-is: the client must render it as "answer
  // accepted, result not yet done", keep the form disabled, and must NOT treat
  // it as submitted (no result to show) nor as pending (must not re-submit).
  // Mapping it to submitted would let a reload claim completion for a turn that
  // never finished.
  const publicStatus: ClarificationState["status"] = status;
  const base: ClarificationState = { cardId: record.card.id, status: publicStatus };
  if (publicStatus === "submitted") {
    if (record.record.submissionId) base.submissionId = record.record.submissionId;
    if (record.record.answers) base.answers = record.record.answers;
  } else if (publicStatus === "processing" && record.record.submissionId) {
    // Answer was claimed; expose the submissionId so a same-payload retry can
    // be correlated, but no answers are canonical until submitted.
    base.submissionId = record.record.submissionId;
    const retry = validateClarificationSubmission(record.card, { cardId: record.card.id, submissionId: record.record.submissionId, answers: record.record.answers });
    if (retry.ok && canonicalAnswersDigest(retry.submission.answers) === record.record.canonicalHash) base.retrySubmission = retry.submission;
  }
  return base;
}

/** The single live card, if any (there is at most one by construction). */
export function liveCard(records: CardRecord[], now: Date = new Date()): CardRecord | null {
  for (let index = records.length - 1; index >= 0; index--) {
    const record = records[index];
    const later = records.slice(index + 1);
    if (effectiveStatus(record, later, now) === "pending") return record;
  }
  return null;
}

export function canonicalAnswersDigest(answers: ClarificationAnswer[]): string {
  return createHash("sha256").update(JSON.stringify(answers)).digest("hex");
}

export type ClaimResult =
  | {
      kind: "claimed";
      messageId: string;
      expectedPayload: string;
      card: ClarificationCard;
      answers: ClarificationAnswer[];
      submissionId: string;
      claimId: string;
      canonicalHash: string;
      topic: string;
    }
  | { kind: "replay"; reply: string; cards: unknown[]; state: ClarificationState; traceEvents?: TraceEvent[] }
  | { kind: "error"; status: 400 | 404 | 409 | 503; code: ClarificationErrorCode; retryable?: boolean };

function errorResult(status: 400 | 404 | 409 | 503, code: ClarificationErrorCode, retryable = false) {
  // Always carry a boolean so callers observe the shared ClarificationError
  // contract (`retryable: boolean`), not an absent field for non-retryable.
  return { kind: "error" as const, status, code, retryable };
}

async function writePayload(messageId: string, expectedPayload: string, payload: AssistantPayload): Promise<boolean> {
  const next = JSON.stringify(payload);
  const updated = await prisma.message.updateMany({
    where: { id: messageId, payload: expectedPayload },
    data: { payload: next },
  });
  return updated.count === 1;
}

type Evaluation =
  | { kind: "ready"; record: CardRecord; later: CardRecord[]; submission: ClarificationSubmission; canonicalHash: string }
  | { kind: "replay"; reply: string; cards: unknown[]; state: ClarificationState; traceEvents?: TraceEvent[] }
  | { kind: "error"; status: 400 | 404 | 409 | 503; code: ClarificationErrorCode; retryable?: boolean };

/**
 * Read-only evaluation of a submission against persisted state.
 * Ownership → card lookup → structural validation against the stored card →
 * lifecycle. Shared by the preflight (before an SSE stream opens) and the
 * claiming path, so both report the same codes.
 */
async function evaluateSubmission(input: {
  userId: string;
  conversationId: string;
  submission: unknown;
}): Promise<Evaluation> {
  const conversation = await prisma.conversation.findFirst({
    where: { id: input.conversationId, userId: input.userId },
    select: { id: true },
  });
  if (!conversation) return errorResult(404, "clarification_not_found");

  const rawCardId =
    input.submission && typeof input.submission === "object"
      ? (input.submission as { cardId?: unknown }).cardId
      : undefined;
  const records = await listClarificationRecords({
    conversationId: input.conversationId,
    userId: input.userId,
  });
  const index = typeof rawCardId === "string" ? records.findIndex((r) => r.card.id === rawCardId) : -1;
  if (index < 0) return errorResult(404, "clarification_not_found");
  const record = records[index];
  const later = records.slice(index + 1);

  const validation = validateClarificationSubmission(record.card, input.submission);
  if (!validation.ok) return errorResult(400, "clarification_invalid");
  const submission: ClarificationSubmission = validation.submission;
  const canonicalHash = canonicalAnswersDigest(submission.answers);
  const status = effectiveStatus(record, later);

  if (status === "submitted") {
    if (record.record.submissionId === submission.submissionId) {
      if (record.record.canonicalHash === canonicalHash) {
        if (!record.record.outcome) return errorResult(503, "clarification_failed");
        return {
          kind: "replay",
          reply: record.record.outcome.reply,
          cards: record.record.outcome.cards,
          state: toClarificationState(record, later),
          traceEvents: traceEventsFromPayload(record.rawPayload),
        };
      }
      return errorResult(409, "clarification_conflict");
    }
    return errorResult(409, "clarification_conflict");
  }
  if (status === "superseded") return errorResult(409, "clarification_superseded");
  if (status === "processing") {
    // Only an in-flight retry of the SAME answer is retryable: same
    // submissionId AND same canonical content. A different submissionId, or
    // the same submissionId with different answers, is a competing/conflicting
    // answer for an already-claimed card — a hard 409, not a retryable one.
    const sameSubmission = record.record.submissionId === submission.submissionId;
    const sameContent = sameSubmission && record.record.canonicalHash === canonicalHash;
    if (sameContent) return errorResult(409, "clarification_processing", true);
    return errorResult(409, "clarification_conflict", false);
  }
  return { kind: "ready", record, later, submission, canonicalHash };
}

/** Preflight for the SSE route: reject before HTTP 200 when we already know. */
export async function preflightClarificationSubmission(input: {
  userId: string;
  conversationId: string;
  submission: unknown;
}): Promise<Evaluation> {
  return evaluateSubmission(input);
}

export type ClarificationEvaluation = Evaluation;

/**
 * Atomically claim a submission for the server-loaded card.
 *
 * A rejected attempt writes nothing; the CAS below is the only write, so two
 * concurrent requests cannot both run the model or create a plan.
 */
export async function claimClarificationSubmission(input: {
  userId: string;
  conversationId: string;
  submission: unknown;
}): Promise<ClaimResult> {
  const evaluation = await evaluateSubmission(input);
  if (evaluation.kind !== "ready") return evaluation;
  const { record, submission, canonicalHash } = evaluation;

  const payload = parsePayload(record.rawPayload);
  const claimId = randomUUID();
  payload.clarification = {
    ...record.record,
    status: "processing",
    submissionId: submission.submissionId,
    canonicalHash,
    answers: submission.answers,
    claimedAt: new Date().toISOString(),
    claimId,
    resultBindingVersion: 2,
  };
  const claimed = await writePayload(record.messageId, record.rawPayload, payload);
  if (!claimed) return errorResult(409, "clarification_processing", true);

  return {
    kind: "claimed",
    messageId: record.messageId,
    expectedPayload: JSON.stringify(payload),
    card: record.card,
    answers: submission.answers,
    submissionId: submission.submissionId,
    claimId,
    canonicalHash,
    topic: record.record.topic,
  };
}

/** Mark a claimed submission complete and keep the result for idempotent replay. */
export async function completeClarificationSubmission(input: {
  messageId: string;
  expectedPayload: string;
  submissionId: string;
  canonicalHash: string;
  /** Old processing rows can lack answers; preserve absence during recovery. */
  answers?: ClarificationAnswer[];
  reply: string;
  cards: unknown[];
}): Promise<boolean> {
  const expected = recordOf(parsePayload(input.expectedPayload).clarification);
  if (!expected || expected.status !== "processing" || expected.submissionId !== input.submissionId || expected.canonicalHash !== input.canonicalHash) return false;
  const sameCompletedClaim = (record: PersistedClarification | null): boolean => Boolean(
    record?.status === "submitted" && record.claimId === expected.claimId &&
    record.submissionId === input.submissionId && record.canonicalHash === input.canonicalHash &&
    record.outcome?.reply === input.reply && JSON.stringify(record.outcome.cards) === JSON.stringify(input.cards),
  );
  const rows = await prisma.message.findUnique({ where: { id: input.messageId }, select: { payload: true } });
  if (!rows) return false;
  const payload = parsePayload(rows.payload);
  const record = recordOf(payload.clarification);
  if (!record) return false;
  if (record.status === "submitted") return sameCompletedClaim(record);
  if (record.status !== "processing") return false;
  if (record.submissionId !== input.submissionId || record.canonicalHash !== input.canonicalHash) return false;
  // Never use a newly read claim as a replacement for the caller's claim CAS.
  // A released and reclaimed submission can have the same ID and answers but
  // a different claim generation, which the old worker does not own.
  if (rows.payload !== input.expectedPayload) return false;
  payload.clarification = {
    ...record,
    status: "submitted",
    answers: input.answers,
    outcome: { reply: input.reply, cards: input.cards },
  };
  if (await writePayload(input.messageId, input.expectedPayload, payload)) return true;
  // A concurrent identical completion may have won the CAS. Only acknowledge
  // that exact claim generation and outcome, never a newer reused submission.
  const after = await prisma.message.findUnique({ where: { id: input.messageId }, select: { payload: true } });
  return after ? sameCompletedClaim(recordOf(parsePayload(after.payload).clarification)) : false;
}

/**
 * Give the claim back after a caught failure so the user can retry. A crash
 * cannot run this, which is exactly the difference between "recoverable" and
 * "pretend nothing happened".
 */
export async function releaseClarificationClaim(input: {
  messageId: string;
  expectedPayload: string;
  error: string;
}): Promise<boolean> {
  const rows = await prisma.message.findUnique({ where: { id: input.messageId }, select: { payload: true } });
  // The caller must still own this exact claim generation. Re-reading a newer
  // payload and using it as the CAS pre-image would release somebody else's retry.
  if (!rows || rows.payload !== input.expectedPayload) return false;
  const payload = parsePayload(rows.payload);
  const record = recordOf(payload.clarification);
  if (!record || record.status !== "processing") return false;
  payload.clarification = {
    ...record,
    status: "pending",
    lastError: input.error.slice(0, 200),
  };
  return writePayload(input.messageId, input.expectedPayload, payload);
}

/**
 * Invalidate older pending cards. Called when a new card is authored, and when
 * the conversation moves to another topic (the decided topic differs).
 */
export async function supersedePendingCards(input: {
  conversationId: string;
  userId: string;
  keepCardId?: string;
  topic?: string;
  /** Only supersede pending cards authored at or before this instant. Cards from
   *  a later turn stay live, so a recovery of an older card never clobbers a
   *  newer pending card that a subsequent turn legitimately produced. */
  before?: Date;
  /** SQLite insertion boundary, evaluated atomically with the payload CAS. */
  beforeMessageId?: string;
}): Promise<number> {
  const records = await listClarificationRecords({
    conversationId: input.conversationId,
    userId: input.userId,
  });
  let count = 0;
  for (const record of records) {
    if (record.record.status !== "pending") continue;
    if (input.keepCardId && record.card.id === input.keepCardId) continue;
    if (input.topic && record.record.topic === input.topic) continue;
    if (input.before && record.createdAt.getTime() > input.before.getTime()) continue;
    const payload = parsePayload(record.rawPayload);
    payload.clarification = { ...record.record, status: "superseded" };
    if (input.beforeMessageId) {
      // Do not infer turn order from millisecond timestamps or random message ids.
      // Compare current SQLite insertion order in the same statement as the CAS;
      // rowid is only a runtime predicate, never persisted as a cross-migration id.
      const changed = await prisma.$executeRaw`
        UPDATE "Message" SET "payload" = ${JSON.stringify(payload)}
        WHERE "id" = ${record.messageId}
          AND "conversationId" = ${input.conversationId}
          AND "payload" = ${record.rawPayload}
          AND "Message".rowid < (
            SELECT boundary.rowid FROM "Message" AS boundary
            WHERE boundary."id" = ${input.beforeMessageId}
              AND boundary."conversationId" = ${input.conversationId}
          )
          AND EXISTS (
            SELECT 1 FROM "Conversation" AS owner
            WHERE owner."id" = ${input.conversationId} AND owner."userId" = ${input.userId}
          )
      `;
      if (changed === 1) count++;
    } else if (await writePayload(record.messageId, record.rawPayload, payload)) count++;
  }
  return count;
}

/** Slots already answered for a topic — never re-asked on the next turn. */
export async function answeredSlotsForTopic(input: {
  conversationId: string;
  userId: string;
  topic: string;
  /** Internal claimed card whose inherited context is needed during processing. */
  currentCardId?: string;
}): Promise<{ questionIds: string[]; answers: ClarificationAnswer[] }> {
  const records = await listClarificationRecords({
    conversationId: input.conversationId,
    userId: input.userId,
  });
  const answers: ClarificationAnswer[] = [];
  for (const record of records) {
    if (record.record.topic !== input.topic) continue;
    const submitted = record.record.status === "submitted";
    const current = record.record.cardId === input.currentCardId && record.record.status === "processing";
    if (!submitted && !current) continue;
    for (const answer of [...(record.record.contextAnswers ?? []), ...(submitted ? record.record.answers ?? [] : [])]) {
      answers.push(answer);
    }
  }
  const latest = new Map(answers.map(answer => [answer.questionId, answer]));
  return { questionIds: [...latest.keys()], answers: [...latest.values()] };
}
