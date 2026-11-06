/**
 * SSE writer for the chat turn routes.
 *
 * The route bodies call `send(...)` from inside a long-running turn. Real
 * networks make that unsafe in ways a local socket hides:
 *
 *   - the browser cancels the request (tab closed, reconnect, `abort()`) while
 *     the model is still generating; `enqueue()` on the cancelled stream throws
 *     `TypeError` and the old writer turned that into an unhandled rejection;
 *   - a late callback could write a token after the terminal `done` frame,
 *     which older clients render as a second answer;
 *   - a run that throws outside the route's own try/catch closed the stream with
 *     no terminal frame at all, so the client could only wait.
 *
 * This writer owns those rules in one place: at most one terminal frame, nothing
 * after it, no writes after the client left, and a single abort signal that both
 * the request signal and a stream `cancel()` feed.
 */

/** Write one SSE frame. Never throws; writes after the terminal frame are dropped. */
export type SseSend = (event: string, data: unknown) => void;

export type SseStreamOptions = {
  /** Inbound request signal; Next.js aborts it when the client disconnects. */
  signal?: AbortSignal | null;
  /** Frames that end the turn. Later sends are ignored. Defaults to done/error. */
  terminalEvents?: readonly string[];
  /**
   * Frame written when the run returns without a terminal frame. `null`
   * disables the safety net (the stream then closes silently).
   */
  missingTerminal?: { event: string; data: unknown } | null;
};

const DEFAULT_TERMINAL_EVENTS = ["done", "error"] as const;

/** Backward-compatible terminal frame: the same shape the routes always sent. */
const DEFAULT_MISSING_TERMINAL: { event: string; data: unknown } = {
  event: "error",
  data: { code: "chat_turn_failed", message: "对话意外中断，请重试", retryable: true },
};

/**
 * Build an `text/event-stream` response around `run`.
 *
 * `run` receives the `send` function and the combined abort signal, which is
 * aborted when the request signal fires or when the consumer cancels the
 * stream, so the turn can stop the model and the worker instead of generating
 * for a client that is gone.
 */
export function sseResponse(
  run: (send: SseSend, signal: AbortSignal) => Promise<void>,
  options: SseStreamOptions = {},
): Response {
  const encoder = new TextEncoder();
  const terminal = new Set(options.terminalEvents ?? DEFAULT_TERMINAL_EVENTS);
  const missingTerminal =
    options.missingTerminal === null ? null : options.missingTerminal ?? DEFAULT_MISSING_TERMINAL;

  /** Aborted by the request signal or by a stream cancel. */
  const detached = new AbortController();
  let controller: ReadableStreamDefaultController<Uint8Array> | null = null;
  let terminated = false;
  let closed = false;

  const detach = () => {
    if (!detached.signal.aborted) detached.abort();
  };
  const onRequestAbort = () => detach();
  if (options.signal) {
    if (options.signal.aborted) detach();
    else options.signal.addEventListener("abort", onRequestAbort, { once: true });
  }
  const cleanup = () => {
    options.signal?.removeEventListener("abort", onRequestAbort);
  };

  const close = () => {
    if (closed) return;
    closed = true;
    try {
      controller?.close();
    } catch {
      /* already closed by cancel() */
    }
  };

  const send: SseSend = (event, data) => {
    if (closed || terminated || detached.signal.aborted) return;
    if (terminal.has(event)) terminated = true;
    try {
      controller?.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
    } catch {
      // The client vanished between the abort signal and this write.
      closed = true;
      detach();
    }
  };

  const stream = new ReadableStream<Uint8Array>({
    start(streamController) {
      controller = streamController;
      void (async () => {
        try {
          await run(send, detached.signal);
          if (!terminated && !closed && !detached.signal.aborted && missingTerminal) {
            send(missingTerminal.event, missingTerminal.data);
          }
        } catch (error) {
          // A cancelled client is not a server failure: never write an `error`
          // frame into a stream nobody is reading.
          if (!closed && !detached.signal.aborted) {
            send("error", {
              code: "chat_turn_failed",
              message: error instanceof Error && error.message ? error.message : "对话失败",
            });
          }
        } finally {
          cleanup();
          close();
        }
      })();
    },
    cancel() {
      // The consumer stopped reading (tab closed, abort, or it already saw
      // `done` and released the socket).
      closed = true;
      detach();
      cleanup();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
