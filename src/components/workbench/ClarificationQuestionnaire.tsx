"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  CLARIFICATION_LIMITS,
  parseClarificationCard,
  validateClarificationSubmission,
  type ClarificationAnswer,
  type ClarificationCard,
  type ClarificationState,
  type ClarificationSubmission,
} from "@/lib/agent/clarification-contract";
import { clarificationFingerprint } from "@/lib/agent/stream-client";
import { T } from "@/lib/i18n";

/**
 * Per-question draft held by the component. `optionIds` is the selected option
 * id list (empty for text-only questions); `text` is the free-text / custom
 * answer. Both can coexist when `allowCustomAnswer` is on.
 */
export type AnswerDraft = {
  optionIds: string[];
  text: string;
};

export type DraftAnswers = Record<string, AnswerDraft>;

/**
 * Turn a component draft into a wire submission and validate it against the
 * SERVER-LOADED card via the shared contract. Returns the canonical submission
 * (option order restored to the card's order) or a readable error.
 *
 * Exported for unit testing — the questionnaire itself is a thin view over it.
 */
export function buildClarificationSubmission(
  card: ClarificationCard,
  answers: DraftAnswers,
  submissionId: string,
): { ok: true; submission: ClarificationSubmission } | { ok: false; error: string } {
  const trusted = parseClarificationCard(card);
  if (!trusted) return { ok: false, error: "invalid_clarification_card" };
  const wire: ClarificationAnswer[] = trusted.questions
    .map((q) => {
      const draft = answers[q.id];
      if (!draft) return null;
      const optionIds = draft.optionIds.length ? draft.optionIds : [];
      const text = draft.text.trim();
      if (!optionIds.length && !text) return null;
      return { questionId: q.id, optionIds, ...(text ? { text } : {}) };
    })
    .filter((a): a is ClarificationAnswer => a !== null);
  const result = validateClarificationSubmission(trusted, {
    cardId: trusted.id,
    submissionId,
    answers: wire,
  });
  if (!result.ok) return { ok: false, error: result.error };
  return { ok: true, submission: result.submission };
}

/** Human-readable label for the contract's validation error codes. */
export function describeValidationError(error: string): string {
  switch (error) {
    case "required_clarification_answer_missing":
      return "还有必填问题未作答，请补充后再提交。";
    case "invalid_clarification_submission":
    case "invalid_clarification_answer":
    case "invalid_clarification_card":
      return "回答格式不合法，请检查后重试。";
    case "unknown_clarification_choice":
      return "包含无效选项，请重新选择。";
    case "custom_clarification_answer_not_allowed":
      return "该问题不支持自定义补充，请从选项中选择。";
    default:
      return "提交内容无法通过校验，请检查后重试。";
  }
}

type QuestionnaireProps = {
  /** Server-loaded card (authoritative). */
  card: ClarificationCard;
  /**
   * Server-derived lifecycle state. `null`/undefined means the client has no
   * authority yet and the card renders as pending (a card straight from the
   * turn's own response); see `unknown` for the "authority said nothing" case.
   */
  state?: ClarificationState | null;
  /**
   * The authoritative GET answered but carried no state for this card. Unknown
   * is not pending: the card must not accept a submission until a later sync
   * resolves it.
   */
  unknown?: boolean;
  /** Re-read the thread from the server (offered while the state is unknown). */
  onResync?: () => void;
  /** Perform the actual submission; resolves on success, rejects on failure. */
  onSubmit: (submission: ClarificationSubmission) => Promise<void>;
};

/**
 * Dynamic clarification questionnaire rendered inside a chat turn.
 *
 * Biomni Lab intake structure with BioAgent DSH tokens: numbered sections,
 * radio/checkbox rows with title + description, and an Other free-text choice
 * when `allowCustomAnswer` is set. Submit API contract is unchanged.
 */
export function ClarificationQuestionnaire({
  card,
  state,
  unknown = false,
  onResync,
  onSubmit,
}: QuestionnaireProps) {
  const [answers, setAnswers] = useState<DraftAnswers>({});
  const [otherOpen, setOtherOpen] = useState<Record<string, boolean>>({});
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  /** Fingerprint → submissionId, so retries of identical content keep the id. */
  const submissionIdsRef = useRef<Map<string, string>>(new Map());
  /** Guards against an unmounted/late resolve after the card was superseded. */
  const cardIdRef = useRef(card.id);

  const status: ClarificationState["status"] | "unknown" = unknown
    ? "unknown"
    : (state?.status ?? "pending");

  // Switching cards (topic change / new conversation) resets the draft and any
  // pending error, so a stale draft cannot leak into a new card.
  useEffect(() => {
    if (cardIdRef.current === card.id) return;
    cardIdRef.current = card.id;
    setAnswers({});
    setOtherOpen({});
    setSubmitError(null);
    setSubmitting(false);
  }, [card.id]);

  const readOnly = status !== "pending";
  const superseded = status === "superseded";
  const processing = status === "processing";
  const unknownStatus = status === "unknown";

  /** Server-restored answers win over a local draft once submitted. */
  const submittedAnswers = useMemo<DraftAnswers | null>(() => {
    if (status !== "submitted" || !state?.answers?.length) return null;
    const map: DraftAnswers = {};
    for (const a of state.answers) {
      map[a.questionId] = { optionIds: a.optionIds, text: a.text ?? "" };
    }
    return map;
  }, [status, state]);

  function setOption(questionId: string, optionId: string, selected: boolean) {
    setAnswers((prev) => {
      const q = card.questions.find((qq) => qq.id === questionId);
      if (!q) return prev;
      const cur = prev[questionId] ?? { optionIds: [], text: "" };
      if (q.type === "single") {
        return {
          ...prev,
          [questionId]: { optionIds: selected ? [optionId] : [], text: "" },
        };
      }
      const next = selected
        ? [...cur.optionIds, optionId]
        : cur.optionIds.filter((id) => id !== optionId);
      return { ...prev, [questionId]: { ...cur, optionIds: next } };
    });
    if (selected) {
      const q = card.questions.find((qq) => qq.id === questionId);
      if (q?.type === "single") {
        setOtherOpen((prev) => ({ ...prev, [questionId]: false }));
      }
    }
    setSubmitError(null);
  }

  function setText(questionId: string, text: string) {
    setAnswers((prev) => {
      const cur = prev[questionId] ?? { optionIds: [], text: "" };
      return { ...prev, [questionId]: { ...cur, text } };
    });
    setSubmitError(null);
  }

  function toggleOther(questionId: string) {
    const q = card.questions.find((qq) => qq.id === questionId);
    if (!q || !q.allowCustomAnswer || q.type === "text") return;
    setOtherOpen((prev) => {
      const next = !prev[questionId];
      if (q.type === "single") {
        setAnswers((answersPrev) => {
          const cur = answersPrev[questionId] ?? { optionIds: [], text: "" };
          return {
            ...answersPrev,
            [questionId]: { optionIds: next ? [] : cur.optionIds, text: next ? cur.text : "" },
          };
        });
      } else if (!next) {
        setText(questionId, "");
      }
      return { ...prev, [questionId]: next };
    });
    setSubmitError(null);
  }

  async function handleSubmit() {
    if (submitting || readOnly) return;
    setSubmitError(null);

    // Mint or reuse a submissionId keyed by normalized content.
    const wire: ClarificationAnswer[] = card.questions
      .map((q) => {
        const draft = answers[q.id];
        if (!draft) return null;
        const text = draft.text.trim();
        if (!draft.optionIds.length && !text) return null;
        return { questionId: q.id, optionIds: draft.optionIds, ...(text ? { text } : {}) };
      })
      .filter((a): a is ClarificationAnswer => a !== null);
    const fingerprint = clarificationFingerprint(card.id, wire);
    let submissionId = submissionIdsRef.current.get(fingerprint);
    if (!submissionId) {
      submissionId = crypto.randomUUID();
      submissionIdsRef.current.set(fingerprint, submissionId);
    }

    const built = buildClarificationSubmission(card, answers, submissionId);
    if (!built.ok) {
      setSubmitError(describeValidationError(built.error));
      return;
    }

    setSubmitting(true);
    try {
      await onSubmit(built.submission);
      // Success: the parent (server GET is the authority) flips state to
      // submitted, which renders this read-only. Local draft is left intact so
      // a transient state lag still shows the user's own answers.
    } catch (e) {
      // The transport hands back the contract envelope; only the message text
      // is retryability-agnostic, so the suffix comes from the `retryable` flag.
      const error = e as { message?: string; retryable?: boolean } | null;
      const text =
        error && typeof error.message === "string" && error.message
          ? error.message
          : "提交失败，请重试。";
      setSubmitError(error?.retryable ? `${text}（可重试）` : text);
    } finally {
      if (cardIdRef.current === card.id) setSubmitting(false);
    }
  }

  return (
    <div
      className="mt-2 rounded-lg border border-border bg-background px-3 py-2 text-foreground"
      role="group"
      aria-label={`澄清问题：${card.title}`}
    >
      <div className="flex items-baseline gap-2">
        <span className="text-sm font-semibold">{card.title}</span>
        {superseded ? (
          <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
            <T>{"已过期"}</T></span>
        ) : status === "submitted" ? (
          <span className="rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary">
            <T>{"已提交"}</T></span>
        ) : processing ? (
          <span
            role="status"
            className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground"
          >
            <T>{"处理中"}</T></span>
        ) : unknownStatus ? (
          <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
            <T>{"状态待同步"}</T></span>
        ) : null}
      </div>
      {card.description ? (
        <p className="mt-1 text-xs text-muted-foreground">{card.description}</p>
      ) : null}

      <div className="mt-2 space-y-4">
        {card.questions.map((q, qi) => {
          const draft = (readOnly ? submittedAnswers?.[q.id] : answers[q.id]) ?? {
            optionIds: [],
            text: "",
          };
          const selected = new Set(draft.optionIds);
          const displayText = draft.text;
          const showOther = q.allowCustomAnswer && q.type !== "text";
          const otherActive =
            showOther &&
            (otherOpen[q.id] ||
              (q.type === "single" && selected.size === 0 && Boolean(displayText.trim())) ||
              (q.type === "multiple" && Boolean(displayText.trim())));
          return (
            <fieldset key={q.id} disabled={readOnly} className="min-w-0 space-y-1.5">
              <legend className="mb-1 text-sm font-medium text-foreground">
                {qi + 1}. {q.title}
                {q.required ? <span className="ml-0.5 text-muted-foreground">*</span> : null}
              </legend>

              {q.type !== "text" && q.options.length > 0 ? (
                <div className="space-y-1">
                  {q.options.map((opt) => {
                    const checked = selected.has(opt.id);
                    const inputType = q.type === "single" ? "radio" : "checkbox";
                    return (
                      <label
                        key={opt.id}
                        className="flex cursor-pointer items-start gap-2.5 rounded-md px-1.5 py-1.5 hover:bg-muted/60"
                      >
                        <input
                          type={inputType}
                          name={`clarify-${card.id}-${q.id}`}
                          checked={checked}
                          disabled={readOnly}
                          onChange={(e) => setOption(q.id, opt.id, e.target.checked)}
                          className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-primary"
                        />
                        <span className="min-w-0 text-sm">
                          <span className={opt.recommended ? "font-medium text-foreground" : "text-foreground"}>
                            {opt.label}
                          </span>
                          {opt.recommended ? (
                            <span className="ml-1.5 rounded bg-primary/10 px-1 text-[10px] font-medium text-primary">
                              <T>{"推荐"}</T></span>
                          ) : null}
                          {opt.description ? (
                            <span className="mt-0.5 block text-xs leading-snug text-muted-foreground">
                              {opt.description}
                            </span>
                          ) : null}
                        </span>
                      </label>
                    );
                  })}

                  {showOther ? (
                    <div className="space-y-1.5">
                      <label className="flex cursor-pointer items-start gap-2.5 rounded-md px-1.5 py-1.5 hover:bg-muted/60">
                        <input
                          type={q.type === "single" ? "radio" : "checkbox"}
                          name={`clarify-${card.id}-${q.id}`}
                          checked={otherActive}
                          disabled={readOnly}
                          onChange={() => toggleOther(q.id)}
                          className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-primary"
                        />
                        <span className="text-sm text-foreground"><T>{"其他"}</T></span>
                      </label>
                      {otherActive ? (
                        <textarea
                          value={displayText}
                          readOnly={readOnly}
                          maxLength={CLARIFICATION_LIMITS.answerText}
                          rows={2}
                          aria-label={`${q.title}（其他）`}
                          placeholder="请输入自定义回答…"
                          onChange={(e) => {
                            if (q.type === "single") {
                              setAnswers((prev) => ({
                                ...prev,
                                [q.id]: { optionIds: [], text: e.target.value },
                              }));
                              setSubmitError(null);
                            } else {
                              setText(q.id, e.target.value);
                            }
                          }}
                          className="ml-6 w-[calc(100%-1.5rem)] rounded-md border border-border bg-background px-2 py-1.5 text-sm text-foreground outline-none focus:ring-1 focus:ring-ring"
                        />
                      ) : null}
                    </div>
                  ) : null}
                </div>
              ) : null}

              {q.type === "text" ? (
                <textarea
                  value={displayText}
                  readOnly={readOnly}
                  maxLength={CLARIFICATION_LIMITS.answerText}
                  rows={3}
                  aria-label={`${q.title}（补充说明）`}
                  placeholder="请输入你的回答…"
                  onChange={(e) => setText(q.id, e.target.value)}
                  className="mt-1 w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm text-foreground outline-none focus:ring-1 focus:ring-ring"
                />
              ) : null}
            </fieldset>
          );
        })}
      </div>

      {processing ? (
        <p className="mt-2 text-xs text-muted-foreground" role="status">
          <T>{"答案已送达，正在生成下一步；处理中不可修改，也不会重复提交。"}</T></p>
      ) : null}
      {unknownStatus ? (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <p className="text-xs text-muted-foreground">
            <T>{"暂未取到该卡片的服务端状态，为避免重复提交，先不可提交。"}</T></p>
          {onResync ? (
            <button
              type="button"
              onClick={onResync}
              className="rounded-md border border-border px-2 py-1 text-xs text-foreground hover:bg-muted"
            >
              <T>{"重新同步"}</T></button>
          ) : null}
        </div>
      ) : null}
      {!readOnly ? (
        <div className="mt-3 flex items-center gap-2">
          <button
            type="button"
            onClick={() => void handleSubmit()}
            disabled={submitting}
            aria-label="Submit"
            className="rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {submitting ? "提交中…" : "提交"}
          </button>
          {submitError ? (
            <span role="alert" className="text-xs text-destructive">
              {submitError}
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
