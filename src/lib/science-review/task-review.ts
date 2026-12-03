/**
 * Scientific review of a conversation (WP7-b / product science-review).
 *
 * This is the single implementation behind two surfaces:
 * - the product route `POST /api/science-review` (session user, explicit message), and
 * - the public API `POST /api/v1/experimental/tasks/{task_id}/review` (bearer key,
 *   latest message of the task, run in the background).
 *
 * It never invents a review: if the model is unavailable or returns an
 * unparsable body, the caller gets a structured refusal instead of an empty
 * finding list. The result is stored on the reviewed message's payload
 * (`scienceReview`) exactly where the product UI reads it.
 */
import { prisma } from "@/lib/db";
import { chatCompletion, resolveLlmConfig } from "@/lib/agent/llm-client";
import { modelFailureLog } from "@/lib/agent/model-diagnostics";

export type ScienceReview = {
  approach: string[];
  materials: string[];
  hallucinations: string[];
  limitations: string[];
};

export type ScienceReviewFailureCode =
  | "invalid_review_request"
  | "conversation_not_found"
  | "message_not_found"
  | "review_material_missing"
  | "review_model_unavailable"
  | "review_response_invalid"
  | "review_model_failed";

export type ScienceReviewResult =
  | { ok: true; messageId: string; review: ScienceReview }
  | { ok: false; status: number; code: ScienceReviewFailureCode };

const SYSTEM = `You are the independent scientific reviewer for a BioAgent research session.
Review only the material supplied. Do not invent references, data, methods, or results.
Return a single JSON object with exactly these keys:
- "approach": array of concise findings about study design, controls, statistics and causal claims
- "materials": array of findings about data, code, parameters, provenance and reproducibility
- "hallucinations": array of suspected unsupported or contradicted claims; empty if none
- "limitations": array of limitations and what would be needed to resolve them
Every item must be a short sentence. Use plain text, no markdown. If the session is too thin to review, say so in "limitations".`;

function strings(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value
      .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
      .map((item) => item.trim())
      .slice(0, 12);
  }
  if (typeof value === "string" && value.trim()) return [value.trim()];
  return [];
}

export function parseScienceReview(text: string): ScienceReview | undefined {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return undefined;
  try {
    const parsed = JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>;
    return {
      approach: strings(parsed.approach),
      materials: strings(parsed.materials),
      hallucinations: strings(parsed.hallucinations),
      limitations: strings(parsed.limitations),
    };
  } catch {
    return undefined;
  }
}

/** True when a model call can be attempted (public route pre-checks this). */
export function scienceReviewModelAvailable(): boolean {
  try {
    return Boolean(resolveLlmConfig().apiKey);
  } catch {
    return false;
  }
}

/**
 * Run one review. `messageId` is optional: the public API has no message in its
 * contract and reviews the task's latest message. Status/codes match the product
 * route so the existing science-review surface is unchanged.
 */
export async function runScienceReview(input: {
  userId: string;
  conversationId: string;
  messageId?: string | null;
}): Promise<ScienceReviewResult> {
  const conversation = await prisma.conversation.findFirst({
    where: { id: input.conversationId, userId: input.userId },
    select: { id: true },
  });
  if (!conversation) return { ok: false, status: 404, code: "conversation_not_found" };

  const message = input.messageId
    ? await prisma.message.findFirst({
        where: { id: input.messageId, conversationId: conversation.id },
        select: { id: true, payload: true },
      })
    : await prisma.message.findFirst({
        where: { conversationId: conversation.id },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        select: { id: true, payload: true },
      });
  if (!message) {
    return input.messageId
      ? { ok: false, status: 404, code: "message_not_found" }
      : { ok: false, status: 422, code: "review_material_missing" };
  }

  const history = await prisma.message.findMany({
    where: { conversationId: conversation.id },
    orderBy: { createdAt: "asc" },
    select: { role: true, content: true },
  });
  if (history.length === 0) return { ok: false, status: 422, code: "review_material_missing" };
  const transcript = history
    .slice(-16)
    .map((row) => row.role.toUpperCase() + ": " + row.content.slice(0, 6000))
    .join("\n\n")
    .slice(0, 48_000);

  // A missing/malformed model configuration is a 503 refusal, not a 500 crash:
  // the product route calls this directly, so an unguarded resolveLlmConfig()
  // used to surface as an unhandled error instead of the documented code.
  let config: ReturnType<typeof resolveLlmConfig>;
  try {
    config = resolveLlmConfig();
  } catch (error) {
    console.error("science_review_config_invalid", modelFailureLog(error));
    return { ok: false, status: 503, code: "review_model_unavailable" };
  }
  if (!config.apiKey) return { ok: false, status: 503, code: "review_model_unavailable" };
  try {
    const completion = await chatCompletion({
      config,
      messages: [
        { role: "system", content: SYSTEM },
        { role: "user", content: "Review this session transcript:\n\n" + transcript },
      ],
    });
    const review = parseScienceReview(completion.message.content ?? "");
    if (!review) return { ok: false, status: 502, code: "review_response_invalid" };
    let payload: Record<string, unknown> = {};
    try {
      payload = JSON.parse(message.payload || "{}") as Record<string, unknown>;
    } catch {
      payload = {};
    }
    payload.scienceReview = review;
    await prisma.message.update({ where: { id: message.id }, data: { payload: JSON.stringify(payload) } });
    return { ok: true, messageId: message.id, review };
  } catch (error) {
    // Keep the reason: without it every provider failure looks identical and
    // 「科研模型暂时不可用」 can never be diagnosed from the logs.
    console.error("science_review_failed", {
      code: "review_model_failed",
      ...modelFailureLog(error, { model: config.model, provider: config.provider }),
    });
    return { ok: false, status: 503, code: "review_model_failed" };
  }
}
