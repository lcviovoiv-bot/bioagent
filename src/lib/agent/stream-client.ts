"use client";

import { authHeaders } from "@/lib/client-auth";
import { createSseFramer } from "@/lib/agent/sse-framer";
import type {
  ClarificationAnswer,
  ClarificationErrorCode,
  ClarificationSubmission,
} from "@/lib/agent/clarification-contract";
import type { ModelTier } from "@/lib/agent/biomni/model-tier";

/** A coarse progress event surfaced in the chat as the turn runs. */
export type ProgressStage = {
  phase: string;
  label: string;
  detail?: string;
  /** Set once the phase is superseded (a later stage arrived). */
  done?: boolean;
};

/**
 * One visible reasoning step emitted between tool-calling rounds. This mirrors
 * the server's `DialogueThinking` without importing server-only modules into
 * the client bundle.
 */
export type ThinkingStep = {
  round: number;
  text: string;
  source?: "reasoning" | "narrative";
};

/** Strict Biomni A1 events. `thinking` is token text; the other three are
 *  complete blocks, so the UI can render code and observations separately. */
export type A1StreamEvent =
  | { type: "thinking"; round: number; text: string }
  | { type: "execute"; round: number; code: string }
  | { type: "observation"; round: number; text: string }
  | { type: "solution"; round: number; text: string }
  | { type: "parse_error"; round: number; text: string };

/**
 * One normalized stream failure. The clarification protocol defines the same
 * envelope for HTTP error JSON and SSE `error` data (`code`/`message`/
 * `retryable`); legacy message-only errors still arrive as `message` with no
 * `code` and are treated as non-retryable unless the server says otherwise.
 *
 * `aborted` is client-side only: the caller cancelled the turn (thread switch /
 * superseded card), the server did not fail.
 */
export type StreamError = {
  code?: ClarificationErrorCode;
  message: string;
  retryable: boolean;
  aborted: boolean;
};

export type StreamHandlers = {
  onStage?: (stage: ProgressStage) => void;
  /** Visible reasoning for one tool-calling round, in arrival order. */
  onThinking?: (step: ThinkingStep) => void;
  /** Strict A1 event stream (token thinking + execute/observation/solution). */
  onA1Event?: (event: A1StreamEvent) => void;
  onReply?: (reply: string) => void;
  onCards?: (cards: unknown[]) => void;
  onDone?: (payload: { conversationId?: string; mode?: string }) => void;
  onError?: (error: StreamError) => void;
  /**
   * Fired when `abort()` wins the race. Exactly one of
   * `onDone` / `onError` / `onAbort` runs per turn — never zero.
   */
  onAbort?: () => void;
};

/**
 * POST a chat turn body. When `clarification` is present the turn is a
 * clarification submission: the UI sends the answer payload on the dedicated
 * path and MUST omit `planId` (the server skips plan-lock classification).
 * `query` remains a display summary only and is not used for intent routing.
 */
export type ChatTurnBody = {
  query: string;
  conversationId?: string;
  mode?: string;
  /** The run this turn is focused on (a card id in the transcript). */
  runId?: string;
  /**
   * Q1: project-file IDs of the uploads attached to THIS message. The kernel
   * stages exactly these files; the server rejects a non-string/oversized list.
   */
  attachmentIds?: string[];
  /** Skill slugs attached in the composer; server resolves the bodies. */
  skills?: string[];
  clarification?: ClarificationSubmission;
  /**
   * WP7-a: requested model tier (standard/fast/max). Omitted means `standard`,
   * which the server treats as the unchanged default; an unknown value is a 400.
   */
  modelTier?: ModelTier;
  /**
   * 新会话的显式项目（用户选中的项目）。已有会话忽略该字段：线程归属只由
   * `Conversation.projectId` 决定。缺省时服务端沿用旧行为（最早创建的项目）。
   */
  projectId?: string;
  /** Optional Auto mode preference from composer run options. */
  autoMode?: boolean;
  auto_mode?: boolean;
  /** Optional Swarm mode toggle from composer run options. */
  agentSwarm?: boolean;
  agent_swarm?: boolean;
};

/** Retryability per contract: only `processing` and `failed` may be retried. */
export function isRetryableClarificationCode(code: ClarificationErrorCode): boolean {
  return code === "clarification_processing" || code === "clarification_failed";
}

const CLARIFICATION_CODES: readonly ClarificationErrorCode[] = [
  "clarification_invalid",
  "clarification_not_found",
  "clarification_superseded",
  "clarification_conflict",
  "clarification_processing",
  "clarification_failed",
];

/** HTTP status → contract code, used only when the body carried no code. */
const STATUS_FALLBACK_CODE: Record<number, ClarificationErrorCode> = {
  400: "clarification_invalid",
  404: "clarification_not_found",
  409: "clarification_conflict",
  503: "clarification_failed",
};

function isClarificationCode(value: unknown): value is ClarificationErrorCode {
  return typeof value === "string" && (CLARIFICATION_CODES as readonly string[]).includes(value);
}

/**
 * Normalize any server-provided error payload into a `StreamError`.
 *
 * Accepts the shared envelope (`{code,message,retryable}`), the older shapes
 * (`{error:{...}}`, `{error:"text"}`, `{message:"text"}`) and plain strings.
 * Never derives permission or retryability from the message text.
 */
export function parseStreamError(raw: unknown, fallbackMessage: string): StreamError {
  if (typeof raw === "string") {
    return { message: raw.trim() || fallbackMessage, retryable: false, aborted: false };
  }
  if (raw && typeof raw === "object") {
    const outer = raw as Record<string, unknown>;
    const inner =
      outer.error && typeof outer.error === "object"
        ? (outer.error as Record<string, unknown>)
        : outer;
    const code = isClarificationCode(inner.code)
      ? inner.code
      : isClarificationCode(outer.code)
        ? outer.code
        : undefined;
    const messageSource = inner.message ?? outer.message ?? outer.error;
    const message =
      typeof messageSource === "string" && messageSource.trim()
        ? messageSource.trim()
        : fallbackMessage;
    const retryable =
      typeof inner.retryable === "boolean"
        ? inner.retryable
        : typeof outer.retryable === "boolean"
          ? outer.retryable
          : code
            ? isRetryableClarificationCode(code)
            : false;
    return { ...(code ? { code } : {}), message, retryable, aborted: false };
  }
  return { message: fallbackMessage, retryable: false, aborted: false };
}

/** True when the turn was cancelled by the caller rather than failing. */
export function isAbortedStreamError(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && (error as StreamError).aborted === true);
}

/**
 * Normalize answers to a canonical form so two structurally identical payloads
 * (different option ordering, extra whitespace) hash to the same fingerprint.
 * Mirrors the server contract's "canonical question/option order" intent:
 * questions sorted by id, options sorted by id, text trimmed. Never mutates.
 */
export function canonicalizeClarificationAnswers(
  answers: ClarificationAnswer[],
): ClarificationAnswer[] {
  return [...answers]
    .sort((a, b) => a.questionId.localeCompare(b.questionId))
    .map((a) => ({
      questionId: a.questionId,
      optionIds: [...a.optionIds].sort((x, y) => x.localeCompare(y)),
      ...(typeof a.text === "string" && a.text.trim() ? { text: a.text.trim() } : {}),
    }));
}

/**
 * Stable content fingerprint for a clarification answer payload. Retrying the
 * same normalized content reuses the same fingerprint, which lets the UI keep
 * the same submissionId across retries while a changed payload gets a new one.
 */
export function clarificationFingerprint(
  cardId: string,
  answers: ClarificationAnswer[],
): string {
  return `${cardId}|${JSON.stringify(canonicalizeClarificationAnswers(answers))}`;
}

/**
 * POST a chat turn and consume the SSE progress stream.
 *
 * Uses fetch + ReadableStream rather than EventSource because the endpoint is a
 * POST with auth headers. Returns an abort function so the caller can cancel.
 *
 * Terminal-callback guarantee: every turn settles exactly once — `onDone`,
 * `onError` or `onAbort`. A stream that ends without a `done` frame settles as
 * a retryable error instead of leaving the caller waiting forever.
 */
export function streamZhisheng(
  body: ChatTurnBody,
  handlers: StreamHandlers,
): { abort: () => void } {
  const controller = new AbortController();
  let settled = false;

  const settle = (fn?: () => void) => {
    if (settled) return false;
    settled = true;
    fn?.();
    return true;
  };

  const settleError = (error: StreamError) => settle(() => handlers.onError?.(error));

  void (async () => {
    try {
      const res = await fetch("/api/chat/stream", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        credentials: "same-origin",
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      if (settled) return;
      if (!res.ok || !res.body) {
        const fallback =
          res.status === 401
            ? "未登录或会话已失效，请重新登录后再试"
            : `对话失败（HTTP ${res.status}）`;
        if (res.status === 401) {
          settleError({ message: fallback, retryable: false, aborted: false });
          return;
        }
        // The error body carries the contract envelope; fall back to the status
        // mapping when it is empty (proxy HTML, truncated body, …).
        let payload: unknown = null;
        try {
          payload = await res.json();
        } catch {
          payload = null;
        }
        const parsed = parseStreamError(payload, fallback);
        const statusCode = STATUS_FALLBACK_CODE[res.status];
        settleError(
          parsed.code || !statusCode
            ? parsed
            : { ...parsed, code: statusCode, retryable: isRetryableClarificationCode(statusCode) },
        );
        return;
      }

      const reader = res.body.getReader();
      // Release the socket as soon as the turn settles. A server may keep the
      // stream open for minutes after `done` (keep-alive, a followed run), and
      // cancelling the reader is also how a proxied server learns that nobody
      // is listening any more.
      let readerReleased = false;
      const releaseReader = () => {
        if (readerReleased) return;
        readerReleased = true;
        try {
          void reader.cancel().catch(() => undefined);
        } catch {
          /* already closed */
        }
      };

      const state: FrameState = {};
      const framer = createSseFramer((frame) => {
        // A terminal frame ends the turn. A token, a second `done` or a
        // trailing `error` that arrives after it (same chunk or a late flush)
        // must never reach the UI.
        if (settled) return;
        handleFrame(frame.event, frame.data, handlers, settle, settleError, state);
      });

      try {
        for (;;) {
          if (settled) break;
          const { value, done } = await reader.read();
          if (done) break;
          framer.push(value);
        }
        if (!settled) {
          // Flush a final frame that arrived without its blank line.
          framer.end();
          // A 200 stream that closes without `done` never reached a terminal state.
          settleError({ message: "对话意外中断，请重试", retryable: true, aborted: false });
        }
      } finally {
        releaseReader();
      }
    } catch (e) {
      if (settled) return;
      if (controller.signal.aborted) {
        settle(); // abort() already reported onAbort; nothing else to settle.
        return;
      }
      const message = e instanceof Error && e.message ? e.message : "对话失败";
      settleError({ message, retryable: true, aborted: false });
    }
  })();

  return {
    abort: () => {
      controller.abort();
      // Settle the caller immediately: waiting for the reader to reject can take
      // arbitrarily long, and until it rejects the submit guard stays held.
      settle(() => handlers.onAbort?.());
    },
  };
}

/**
 * Clarification submission as a promise. Same transport as `streamZhisheng`,
 * but the caller gets a single settlement it can `await` (and a `finally` that
 * releases the pane's submit guard). `abort()` rejects as an abort instead of
 * leaving the promise pending.
 */
export function submitClarificationTurn(
  body: ChatTurnBody,
  handlers: Omit<StreamHandlers, "onDone" | "onError" | "onAbort"> = {},
): {
  promise: Promise<{ conversationId?: string; mode?: string }>;
  abort: () => void;
} {
  let resolve!: (payload: { conversationId?: string; mode?: string }) => void;
  let reject!: (error: StreamError) => void;
  const promise = new Promise<{ conversationId?: string; mode?: string }>((res, rej) => {
    resolve = res;
    reject = rej;
  });

  const { abort } = streamZhisheng(body, {
    ...handlers,
    onDone: (payload) => {
      resolve(payload);
    },
    onError: (error) => {
      reject(error);
    },
    onAbort: () => {
      reject({ message: "已取消本次提交", retryable: false, aborted: true });
    },
  });

  return { promise, abort };
}

/** Per-turn dispatch state, carried across chunks. */
type FrameState = { lastReply?: string };

function handleFrame(
  event: string,
  rawData: string,
  handlers: StreamHandlers,
  settle: (fn?: () => void) => boolean,
  settleError: (error: StreamError) => boolean,
  state: FrameState,
) {
  if (!rawData) return;

  let data: unknown;
  try {
    data = JSON.parse(rawData);
  } catch {
    // A non-JSON frame is a proxy/keep-alive artefact, not a turn failure.
    return;
  }

  switch (event) {
    case "stage":
      handlers.onStage?.(data as ProgressStage);
      break;
    case "thinking":
      handlers.onThinking?.(data as ThinkingStep);
      break;
    case "a1":
      handlers.onA1Event?.(data as A1StreamEvent);
      break;
    case "reply": {
      const reply = (data as { reply?: string }).reply || "";
      // A replayed or duplicated frame must not append the same answer twice.
      if (state.lastReply === reply) break;
      state.lastReply = reply;
      handlers.onReply?.(reply);
      break;
    }
    case "cards":
      handlers.onCards?.((data as { cards?: unknown[] }).cards || []);
      break;
    case "done":
      settle(() => handlers.onDone?.(data as { conversationId?: string; mode?: string }));
      break;
    case "error":
      settleError(parseStreamError(data, "对话失败"));
      break;
    default:
      break;
  }
}
