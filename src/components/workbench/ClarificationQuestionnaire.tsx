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
  /** Server-derived lifecycle state; undefined means "no history yet" (pending). */
  state?: ClarificationState | null;
  /** Perform the actual submission; resolves on success, rejects on failure. */
  onSubmit: (submission: ClarificationSubmission) => Promise<void>;
};

/**
 * Dynamic clarification questionnaire rendered inside a chat turn.
 *
 * Renders single / multiple / text questions plus optional custom-answer inputs
 * from the server card (no hardcoded question set). Submits through the
 * dedicated clarification path (the parent routes the payload and skips
 * plan-lock classification + stale planId). Only `pending` cards are operable;
 * `submitted` shows read-only answers, `superseded` is inert and flagged.
 *
 * Submission identity: one submissionId per normalized content — retrying the
 * same answers reuses the id, changing any answer mints a new one (the server
 * resolves conflicts). Double-click is guarded while a submit is in flight.
 */
export function ClarificationQuestionnaire({ card, state, onSubmit }: QuestionnaireProps) {
  const [answers, setAnswers] = useState<DraftAnswers>({});
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  /** Fingerprint → submissionId, so retries of identical content keep the id. */
  const submissionIdsRef = useRef<Map<string, string>>(new Map());
  /** Guards against an unmounted/late resolve after the card was superseded. */
  const cardIdRef = useRef(card.id);

  const status: ClarificationState["status"] = state?.status ?? "pending";

  // Switching cards (topic change / new conversation) resets the draft and any
  // pending error, so a stale draft cannot leak into a new card.
  useEffect(() => {
    if (cardIdRef.current === card.id) return;
    cardIdRef.current = card.id;
    setAnswers({});
    setSubmitError(null);
    setSubmitting(false);
  }, [card.id]);

  const readOnly = status !== "pending";
  const superseded = status === "superseded";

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
        return { ...prev, [questionId]: { ...cur, optionIds: selected ? [optionId] : [] } };
      }
      const next = selected
        ? [...cur.optionIds, optionId]
        : cur.optionIds.filter((id) => id !== optionId);
      return { ...prev, [questionId]: { ...cur, optionIds: next } };
    });
    setSubmitError(null);
  }

  function setText(questionId: string, text: string) {
    setAnswers((prev) => {
      const cur = prev[questionId] ?? { optionIds: [], text: "" };
      return { ...prev, [questionId]: { ...cur, text } };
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
      setSubmitError(e instanceof Error ? e.message : "提交失败，请重试。");
    } finally {
      if (cardIdRef.current === card.id) setSubmitting(false);
    }
  }

  return (
    <div
      className="mt-2 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-sky-900 dark:border-sky-700/50 dark:bg-slate-950 dark:text-sky-100"
      role="group"
      aria-label={`澄清问题：${card.title}`}
    >
      <div className="flex items-baseline gap-2">
        <span className="text-xs font-medium">{card.title}</span>
        {superseded ? (
          <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
            已过期
          </span>
        ) : status === "submitted" ? (
          <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300">
            已提交
          </span>
        ) : null}
      </div>
      {card.description ? (
        <p className="mt-1 text-xs text-sky-800 dark:text-sky-200/80">{card.description}</p>
      ) : null}

      <div className="mt-2 space-y-3">
        {card.questions.map((q, qi) => {
          const draft = (readOnly ? submittedAnswers?.[q.id] : answers[q.id]) ?? {
            optionIds: [],
            text: "",
          };
          const selected = new Set(draft.optionIds);
          const displayText = draft.text;
          return (
            <fieldset key={q.id} disabled={readOnly} className="min-w-0">
              <legend className="mb-1 text-xs font-medium text-sky-900 dark:text-sky-100">
                {qi + 1}. {q.title}
                {q.required ? <span className="ml-0.5 text-rose-500">*</span> : null}
              </legend>

              {q.type !== "text" && q.options.length > 0 ? (
                <div className="space-y-1">
                  {q.options.map((opt) => {
                    const checked = selected.has(opt.id);
                    const inputType = q.type === "single" ? "radio" : "checkbox";
                    return (
                      <label
                        key={opt.id}
                        className="flex cursor-pointer items-start gap-2 rounded px-1 py-0.5 hover:bg-sky-100/60 dark:hover:bg-sky-500/10"
                      >
                        <input
                          type={inputType}
                          name={`clarify-${card.id}-${q.id}`}
                          checked={checked}
                          disabled={readOnly}
                          onChange={(e) => setOption(q.id, opt.id, e.target.checked)}
                          className="mt-0.5 shrink-0"
                        />
                        <span className="min-w-0 text-xs">
                          <span className={opt.recommended ? "font-medium" : ""}>{opt.label}</span>
                          {opt.recommended ? (
                            <span className="ml-1 rounded bg-sky-100 px-1 text-[10px] text-sky-600 dark:bg-sky-500/15 dark:text-sky-300">
                              推荐
                            </span>
                          ) : null}
                          {opt.description ? (
                            <span className="block text-[11px] text-sky-800/70 dark:text-sky-200/60">
                              {opt.description}
                            </span>
                          ) : null}
                        </span>
                      </label>
                    );
                  })}
                </div>
              ) : null}

              {(q.type === "text" || q.allowCustomAnswer) && (
                <textarea
                  value={displayText}
                  readOnly={readOnly}
                  maxLength={CLARIFICATION_LIMITS.answerText}
                  rows={q.type === "text" ? 3 : 2}
                  aria-label={`${q.title}（补充说明）`}
                  placeholder={
                    q.type === "text"
                      ? "请输入你的回答…"
                      : "可选：补充说明（自定义答案）"
                  }
                  onChange={(e) => setText(q.id, e.target.value)}
                  className="mt-1 w-full rounded border border-sky-200 bg-white px-2 py-1 text-xs text-foreground outline-none focus:border-sky-500 dark:border-sky-700/60 dark:bg-slate-900"
                />
              )}
            </fieldset>
          );
        })}
      </div>

      {!readOnly ? (
        <div className="mt-2 flex items-center gap-2">
          <button
            type="button"
            onClick={() => void handleSubmit()}
            disabled={submitting}
            className="rounded-md bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {submitting ? "提交中…" : "提交"}
          </button>
          {submitError ? (
            <span role="alert" className="text-xs text-rose-600 dark:text-rose-300">
              {submitError}
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
