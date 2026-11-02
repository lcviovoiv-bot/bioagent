import { prisma } from "@/lib/db";
import { canonicalAnswersDigest } from "@/lib/agent/clarification-state";
import { parseClarificationCard, validateClarificationSubmission } from "@/lib/agent/clarification-contract";

const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const id = (value: string) => /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,119}$/.test(value);

/** Point-in-time evidence of one completed historical answer, not authority,
 * freshness, plan lineage, a signature, or proof of a claim generation. An
 * approval consumer must re-read and bind it within its own trusted transaction. */
export async function readClarificationEvidence(input: { userId: string; conversationId: string; cardId: string; submissionId: string; canonicalHash: string }) {
  if (!id(input.conversationId) || !id(input.cardId) || !id(input.submissionId) || !/^[a-f0-9]{64}$/.test(input.canonicalHash)) return null;
  const rows = await prisma.message.findMany({
    where: { conversationId: input.conversationId, conversation: { userId: input.userId }, role: "assistant" },
    select: { payload: true },
  });
  const candidates: Record<string, unknown>[] = [];
  for (const row of rows) {
    let payload: unknown;
    try { payload = JSON.parse(row.payload); } catch { continue; }
    if (object(payload) && object(payload.clarification) && payload.clarification.cardId === input.cardId) candidates.push(payload);
  }
  // Ambiguous IDs fail closed even if one duplicate row is malformed.
  if (candidates.length !== 1) return null;
  const payload = candidates[0];
  const stored = payload.clarification as Record<string, unknown>;
  if (stored.status !== "submitted" || stored.submissionId !== input.submissionId || stored.canonicalHash !== input.canonicalHash ||
    !Array.isArray(stored.answers) || !object(stored.outcome) || typeof stored.outcome.reply !== "string" || !Array.isArray(stored.outcome.cards) || !Array.isArray(payload.cards)) return null;
  const cards = payload.cards.filter((card) => object(card) && card.kind === "clarification" && card.id === input.cardId);
  if (cards.length !== 1) return null;
  const card = parseClarificationCard(cards[0]);
  if (!card) return null;
  const result = validateClarificationSubmission(card, { cardId: input.cardId, submissionId: input.submissionId, answers: stored.answers });
  if (!result.ok || canonicalAnswersDigest(result.submission.answers) !== input.canonicalHash) return null;
  return { schema: 1 as const, conversationId: input.conversationId, cardId: input.cardId, submissionId: input.submissionId, canonicalHash: input.canonicalHash, hashAlgorithm: "sha256-canonical-answers-v1" as const, answers: result.submission.answers };
}
