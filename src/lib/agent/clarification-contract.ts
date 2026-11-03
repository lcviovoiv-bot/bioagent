/** Shared browser/server wire format. Validation here is structural only.
 * The server must load the pending card from the authenticated conversation,
 * check its lifecycle and apply submissionId idempotently before using answers.
 * An answer is research context; it never grants execution or payment approval.
 */
export const CLARIFICATION_VERSION = 1 as const;
export const CLARIFICATION_LIMITS = Object.freeze({
  questions: 6, options: 8, title: 500, description: 2000, answerText: 2000,
});

export type ClarificationOption = {
  id: string;
  label: string;
  description?: string;
  recommended?: boolean;
};
export type ClarificationQuestion = {
  id: string;
  title: string;
  type: "single" | "multiple" | "text";
  required: boolean;
  allowCustomAnswer: boolean;
  options: ClarificationOption[];
};
export type ClarificationCard = {
  kind: "clarification";
  version: typeof CLARIFICATION_VERSION;
  id: string;
  title: string;
  description?: string;
  questions: ClarificationQuestion[];
};
export type ClarificationAnswer = {
  questionId: string;
  optionIds: string[];
  text?: string;
};
export type ClarificationSubmission = {
  cardId: string;
  /** Stable across retries of the same answer payload; generated once by UI. */
  submissionId: string;
  answers: ClarificationAnswer[];
};
/** Server-derived history metadata, never trusted as request authority. */
export type ClarificationState = {
  cardId: string;
  status: "pending" | "processing" | "submitted" | "superseded";
  submissionId?: string;
  answers?: ClarificationAnswer[];
  /** Processing-only server-validated claim snapshot for an identical retry;
   * it is not a completed answer or an authorization. */
  retrySubmission?: ClarificationSubmission;
};
/** Same application error envelope for JSON errors and SSE error data. */
export type ClarificationErrorCode =
  | "clarification_invalid"
  | "clarification_not_found"
  | "clarification_superseded"
  | "clarification_conflict"
  | "clarification_processing"
  | "clarification_failed";
export type ClarificationError = {
  code: ClarificationErrorCode;
  message: string;
  retryable: boolean;
};
export type ClarificationValidation =
  | { ok: true; submission: ClarificationSubmission }
  | { ok: false; error: string };

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function identifier(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,119}$/.test(value);
}
function text(value: unknown, max: number): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= max;
}
function description(value: unknown): value is string | undefined {
  return value === undefined || (typeof value === "string" && value.length <= CLARIFICATION_LIMITS.description);
}
function onlyKeys(value: Record<string, unknown>, keys: string[]): boolean {
  return Object.keys(value).every((key) => keys.includes(key));
}

/** Parse a persisted/received card into a bounded copy; never invent defaults. */
export function parseClarificationCard(value: unknown): ClarificationCard | null {
  if (!record(value) || value.kind !== "clarification" || value.version !== CLARIFICATION_VERSION ||
      !identifier(value.id) || !text(value.title, CLARIFICATION_LIMITS.title) || !description(value.description) ||
      !Array.isArray(value.questions) || value.questions.length < 1 || value.questions.length > CLARIFICATION_LIMITS.questions) return null;
  const questions: ClarificationQuestion[] = [];
  const ids = new Set<string>();
  for (const raw of value.questions) {
    if (!record(raw) || !identifier(raw.id) || ids.has(raw.id) || !text(raw.title, CLARIFICATION_LIMITS.title) ||
        (raw.type !== "single" && raw.type !== "multiple" && raw.type !== "text") ||
        typeof raw.required !== "boolean" || typeof raw.allowCustomAnswer !== "boolean" || !Array.isArray(raw.options) ||
        raw.options.length > CLARIFICATION_LIMITS.options || (raw.type === "text" ? raw.options.length !== 0 : raw.options.length < 1)) return null;
    ids.add(raw.id);
    const options: ClarificationOption[] = [];
    const optionIds = new Set<string>();
    for (const option of raw.options) {
      if (!record(option) || !identifier(option.id) || optionIds.has(option.id) || !text(option.label, CLARIFICATION_LIMITS.title) ||
          !description(option.description) || (option.recommended !== undefined && typeof option.recommended !== "boolean")) return null;
      optionIds.add(option.id);
      options.push({ id: option.id, label: option.label.trim(),
        ...(option.description !== undefined ? { description: option.description } : {}),
        ...(option.recommended !== undefined ? { recommended: option.recommended } : {}) });
    }
    if (options.filter((option) => option.recommended).length > 1) return null;
    questions.push({ id: raw.id, title: raw.title.trim(), type: raw.type as ClarificationQuestion["type"],
      required: raw.required, allowCustomAnswer: raw.allowCustomAnswer, options });
  }
  return { kind: "clarification", version: CLARIFICATION_VERSION, id: value.id, title: value.title.trim(),
    ...(value.description !== undefined ? { description: value.description } : {}), questions };
}

/** Validate against a SERVER-LOADED card, never a client-supplied definition.
 * Canonical question/option order makes equivalent answers stable for hashing.
 * This function does not check ownership, freshness or persist consumption.
 */
export function validateClarificationSubmission(card: ClarificationCard, value: unknown): ClarificationValidation {
  const trusted = parseClarificationCard(card);
  if (!trusted) return { ok: false, error: "invalid_clarification_card" };
  if (!record(value) || !onlyKeys(value, ["cardId", "submissionId", "answers"]) || value.cardId !== trusted.id ||
      !identifier(value.submissionId) || !Array.isArray(value.answers) || value.answers.length > trusted.questions.length) {
    return { ok: false, error: "invalid_clarification_submission" };
  }
  const byId = new Map<string, ClarificationAnswer>();
  for (const raw of value.answers) {
    if (!record(raw) || !onlyKeys(raw, ["questionId", "optionIds", "text"]) || !identifier(raw.questionId) ||
        byId.has(raw.questionId) || !Array.isArray(raw.optionIds) || raw.optionIds.length > CLARIFICATION_LIMITS.options ||
        !raw.optionIds.every(identifier) || new Set(raw.optionIds).size !== raw.optionIds.length ||
        (raw.text !== undefined && (typeof raw.text !== "string" || raw.text.length > CLARIFICATION_LIMITS.answerText))) {
      return { ok: false, error: "invalid_clarification_answer" };
    }
    const selectedIds: string[] = raw.optionIds;
    const question = trusted.questions.find((entry) => entry.id === raw.questionId);
    if (!question || selectedIds.some((id) => !question.options.some((option) => option.id === id)) ||
        (question.type === "single" && selectedIds.length > 1) || (question.type === "text" && selectedIds.length > 0)) {
      return { ok: false, error: "unknown_clarification_choice" };
    }
    const answerText = typeof raw.text === "string" ? raw.text.trim() : "";
    if (answerText && question.type !== "text" && !question.allowCustomAnswer) return { ok: false, error: "custom_clarification_answer_not_allowed" };
    byId.set(raw.questionId, { questionId: raw.questionId,
      optionIds: question.options.filter((option) => selectedIds.includes(option.id)).map((option) => option.id),
      ...(answerText ? { text: answerText } : {}) });
  }
  for (const question of trusted.questions) {
    const answer = byId.get(question.id);
    if (question.required && (!answer || (!answer.optionIds.length && !answer.text))) return { ok: false, error: "required_clarification_answer_missing" };
  }
  return { ok: true, submission: { cardId: trusted.id, submissionId: value.submissionId,
    answers: trusted.questions.flatMap((question) => byId.has(question.id) ? [byId.get(question.id)!] : []) } };
}
