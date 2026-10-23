"use client";

import { authHeaders } from "@/lib/client-auth";
import type {
  ClarificationAnswer,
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

export type StreamHandlers = {
  onStage?: (stage: ProgressStage) => void;
  onReply?: (reply: string) => void;
  onCards?: (cards: unknown[]) => void;
  onDone?: (payload: { conversationId?: string; mode?: string }) => void;
  onError?: (message: string) => void;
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
  clarification?: ClarificationSubmission;
};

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
 */
export function streamZhisheng(
  body: ChatTurnBody,
  handlers: StreamHandlers,
): { abort: () => void } {
  const controller = new AbortController();

  void (async () => {
    try {
      const res = await fetch("/api/chat/stream", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        credentials: "same-origin",
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      if (!res.ok || !res.body) {
        const detail =
          res.status === 401
            ? "未登录或会话已失效，请重新登录后再试"
            : `对话失败（HTTP ${res.status}）`;
        handlers.onError?.(detail);
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      // SSE frames are separated by a blank line; keep the tail for the next chunk.
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let sep = buffer.indexOf("\n\n");
        while (sep !== -1) {
          const frame = buffer.slice(0, sep);
          buffer = buffer.slice(sep + 2);
          handleFrame(frame, handlers);
          sep = buffer.indexOf("\n\n");
        }
      }
      // Flush any trailing frame without a final blank line.
      if (buffer.trim()) handleFrame(buffer, handlers);
    } catch (e) {
      if (!controller.signal.aborted) {
        handlers.onError?.(e instanceof Error ? e.message : "对话失败");
      }
    }
  })();

  return { abort: () => controller.abort() };
}

function handleFrame(frame: string, handlers: StreamHandlers) {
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
      handlers.onDone?.(data as { conversationId?: string; mode?: string });
      break;
    case "error":
      handlers.onError?.((data as { message?: string }).message || "对话失败");
      break;
    default:
      break;
  }
}
