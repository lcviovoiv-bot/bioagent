/**
 * Feedback vocabulary and input validation.
 *
 * Kept separate from the service so both the user-facing route and the ops
 * console share one definition of what a valid report looks like, and so the
 * labels cannot drift between the submit dialog and the triage table.
 */

export const FEEDBACK_CATEGORIES = ["bug", "suggestion", "other"] as const;
export const FEEDBACK_STATUSES = ["pending", "processing", "resolved", "rejected"] as const;

export type FeedbackCategory = (typeof FEEDBACK_CATEGORIES)[number];
export type FeedbackStatus = (typeof FEEDBACK_STATUSES)[number];

export const FEEDBACK_CATEGORY_LABEL: Record<FeedbackCategory, string> = {
  bug: "功能异常",
  suggestion: "功能建议",
  other: "其他问题",
};

export const FEEDBACK_STATUS_LABEL: Record<FeedbackStatus, string> = {
  pending: "待处理",
  processing: "处理中",
  resolved: "已解决",
  rejected: "不处理",
};

export const FEEDBACK_TITLE_MIN = 2;
export const FEEDBACK_TITLE_MAX = 120;
export const FEEDBACK_CONTENT_MIN = 5;
export const FEEDBACK_CONTENT_MAX = 4000;
export const FEEDBACK_CONTACT_MAX = 120;
export const FEEDBACK_ADMIN_NOTE_MAX = 1000;

export class FeedbackError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FeedbackError";
  }
}

export function isFeedbackCategory(value: string): value is FeedbackCategory {
  return (FEEDBACK_CATEGORIES as readonly string[]).includes(value);
}

export function isFeedbackStatus(value: string): value is FeedbackStatus {
  return (FEEDBACK_STATUSES as readonly string[]).includes(value);
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/**
 * Collapse runs of blank lines and strip control characters, so a pasted stack
 * trace cannot smuggle in layout-breaking bytes. Newlines are preserved — they
 * are the one thing a bug report genuinely needs.
 */
export function cleanText(value: string): string {
  return value
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export type NormalizedFeedback = {
  category: FeedbackCategory;
  title: string;
  content: string;
  contact: string;
};

/** Validate and normalise a submission. Throws FeedbackError with a code. */
export function normalizeFeedbackInput(input: unknown): NormalizedFeedback {
  const body = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;

  const rawCategory = asString(body.category).trim() || "bug";
  if (!isFeedbackCategory(rawCategory)) throw new FeedbackError("category_invalid");

  const title = cleanText(asString(body.title)).replace(/\n+/g, " ");
  if (title.length < FEEDBACK_TITLE_MIN) throw new FeedbackError("title_required");
  if (title.length > FEEDBACK_TITLE_MAX) throw new FeedbackError("title_too_long");

  const content = cleanText(asString(body.content));
  if (content.length < FEEDBACK_CONTENT_MIN) throw new FeedbackError("content_required");
  if (content.length > FEEDBACK_CONTENT_MAX) throw new FeedbackError("content_too_long");

  const contact = cleanText(asString(body.contact)).replace(/\n+/g, " ");
  if (contact.length > FEEDBACK_CONTACT_MAX) throw new FeedbackError("contact_too_long");

  return { category: rawCategory, title, content, contact };
}

/**
 * Why a draft cannot be submitted yet, in the reporter's own language, or null
 * when it is ready to send.
 *
 * The dialog used to just disable the submit button below the minimums. Nothing
 * said why, so a short title read as "the button is broken" rather than "add a
 * few more characters" — the exact dead-end a reporter cannot debug. The reason
 * is computed here so the button and the inline hints cannot disagree with what
 * the API will actually accept.
 */
export function describeFeedbackDraftProblem(title: string, content: string): string | null {
  const t = cleanText(title).replace(/\n+/g, " ");
  const c = cleanText(content);
  if (t.length < FEEDBACK_TITLE_MIN) return `标题至少 ${FEEDBACK_TITLE_MIN} 个字`;
  if (t.length > FEEDBACK_TITLE_MAX) return `标题请精简到 ${FEEDBACK_TITLE_MAX} 字以内`;
  if (c.length < FEEDBACK_CONTENT_MIN) return `详细描述至少 ${FEEDBACK_CONTENT_MIN} 个字`;
  if (c.length > FEEDBACK_CONTENT_MAX) return `详细描述请精简到 ${FEEDBACK_CONTENT_MAX} 字以内`;
  return null;
}

/** Triage note written by an ops admin. Empty is allowed (clears the note). */
export function normalizeAdminNote(value: unknown): string {
  const note = cleanText(asString(value));
  if (note.length > FEEDBACK_ADMIN_NOTE_MAX) throw new FeedbackError("admin_note_too_long");
  return note;
}

/** Resolved/rejected are terminal, so the console can style them differently. */
export function isClosedFeedbackStatus(status: string): boolean {
  return status === "resolved" || status === "rejected";
}
