"use client";

import { authHeaders } from "@/lib/client-auth";
import type {
  ClarificationAnswer,
  ClarificationErrorCode,
  ClarificationSubmission,
} from "@/lib/agent/clarification-contract";

/** A coarse progress event surfaced in the chat as the turn runs. */
export type ProgressStage = {
  phase: string;
  label: string;
  detail?: string;
  /** Set once the phase is superseded (a later stage arrived). */
  done?: boolean;
};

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
  planId?: string;
  /** Stable idempotency key for this client turn; reuse it on transport retry. */
  clientTurnId?: string;
  /** Optional one-turn request to review the plan before starting the task. */
  planMode?: boolean;
  clarification?: ClarificationSubmission;
};

export type PendingClientTurn = { signature: string; id: string; planMode: boolean };
export type ClientTurnStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** Hash turn identity without persisting research text in browser storage. */
export async function clientTurnSignature(parts: readonly string[]): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(parts)));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Scope pending retries to both the signed-in owner and the conversation. */
export function pendingClientTurnStorageKey(ownerId: string, threadId: string): string {
  return `biomni:pending-client-turn:${encodeURIComponent(ownerId || "anon")}:${encodeURIComponent(threadId)}`;
}

export function readPendingClientTurn(storage: ClientTurnStorage, key: string): PendingClientTurn | null {
  try {
    const value: unknown = JSON.parse(storage.getItem(key) || "null");
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    const turn = value as Record<string, unknown>;
    if (typeof turn.signature !== "string" || !/^[a-f0-9]{64}$/.test(turn.signature) ||
        typeof turn.id !== "string" || turn.id.length < 8 || turn.id.length > 128 || typeof turn.planMode !== "boolean") return null;
    return { signature: turn.signature, id: turn.id, planMode: turn.planMode };
  } catch { return null; }
}

export function writePendingClientTurn(storage: ClientTurnStorage, key: string, turn: PendingClientTurn): void {
  try { storage.setItem(key, JSON.stringify(turn)); } catch { /* in-memory retry remains available */ }
}

export function clearPendingClientTurn(storage: ClientTurnStorage, key: string, expectedId?: string): void {
  try {
    if (!expectedId || readPendingClientTurn(storage, key)?.id === expectedId) storage.removeItem(key);
  } catch { /* storage may be disabled */ }
}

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
      const decoder = new TextDecoder();
      let buffer = "";

      // SSE frames are separated by a blank line; keep the tail for the next chunk.
      for (;;) {
        const { value, done } = await reader.read();
        if (done || settled) break;
        buffer += decoder.decode(value, { stream: true });

        let sep = buffer.indexOf("\n\n");
        while (sep !== -1) {
          const frame = buffer.slice(0, sep);
          buffer = buffer.slice(sep + 2);
          handleFrame(frame, handlers, settle, settleError);
          sep = buffer.indexOf("\n\n");
        }
      }
      // Flush any trailing frame without a final blank line.
      if (!settled && buffer.trim()) handleFrame(buffer, handlers, settle, settleError);
      // A 200 stream that closes without `done` never reached a terminal state.
      settleError({ message: "对话意外中断，请重试", retryable: true, aborted: false });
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

function handleFrame(
  frame: string,
  handlers: StreamHandlers,
  settle: (fn?: () => void) => boolean,
  settleError: (error: StreamError) => boolean,
) {
  let event = "message";
  const dataLines: string[] = [];
  for (const line of frame.split("\n")) {
    if (line.startsWith("event:")) event = line.slice(6).trim();
    else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
  }
  if (!dataLines.length) return;

  let data: unknown;
  try {
    data = JSON.parse(dataLines.join("\n"));
  } catch {
    return;
  }

  switch (event) {
    case "stage":
      handlers.onStage?.(data as ProgressStage);
      break;
    case "reply":
      handlers.onReply?.((data as { reply?: string }).reply || "");
      break;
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
