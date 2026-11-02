/**
 * Pure helpers for the persistent AgentRunEvent SSE stream.
 *
 * The stream serves `AgentRunEvent` rows ordered by their durable `seq`, so a
 * reconnecting client can resume from strictly-after its last acknowledged
 * cursor. Nothing here mutates the store, the worker, or the Prisma schema.
 */

/** Maximum events returned per page. The route drains in a loop. */
export const EVENT_PAGE_SIZE = 100;

/** Poll interval between pages while a run is not yet terminal. */
export const EVENT_POLL_MS = 500;

/** Keepalive cadence. Comment frames never advance the resume cursor. */
export const EVENT_HEARTBEAT_MS = 10_000;

export type CursorParse =
  | { ok: true; cursor: number }
  | { ok: false; error: "invalid_cursor" };

const NON_NEGATIVE_INTEGER = /^[0-9]+$/;

/**
 * Resolve the resume cursor from the SSE headers/query.
 *
 * `Last-Event-ID` wins over `after`. An empty value counts as "absent". Only
 * non-negative safe integers are accepted; any other shape is reported as a
 * client error so the server never silently rewinds to 0 and re-emits an entire
 * run (which would duplicate events on reconnect).
 */
export function parseResumeCursor(
  lastEventId: string | null | undefined,
  after: string | null | undefined,
): CursorParse {
  const header = lastEventId?.trim();
  const query = after?.trim();
  const raw = header || query;
  if (!raw) return { ok: true, cursor: 0 };
  if (!NON_NEGATIVE_INTEGER.test(raw)) return { ok: false, error: "invalid_cursor" };
  const value = Number(raw);
  if (!Number.isSafeInteger(value)) return { ok: false, error: "invalid_cursor" };
  return { ok: true, cursor: value };
}

/**
 * Collapse a stored payload to one canonical JSON line for the SSE `data:` field.
 *
 * `payloadJson` is produced by `JSON.stringify` in the worker, but re-serializing
 * is a defense-in-depth guarantee that no embedded CR/LF/CRLF can become an SSE
 * frame boundary or a forged `event:`/`id:` line. A malformed stored payload is
 * dropped to `{}` rather than emitted as raw (potentially credential-bearing) text.
 */
export function serializeEventData(payloadJson: string): string {
  try {
    return JSON.stringify(JSON.parse(payloadJson) as unknown) ?? "{}";
  } catch {
    return "{}";
  }
}

/**
 * Remove CR/LF from an event type so it cannot forge extra SSE lines. The
 * persisted `type` value itself is never rewritten.
 */
export function sanitizeEventType(type: string): string {
  return type.replace(/[\r\n]/g, "");
}

/**
 * Build a single SSE event frame. `id` is the durable `seq` so the client's
 * `Last-Event-ID` (or `after`) can resume from strictly greater than it.
 */
export function buildEventFrame(seq: number, type: string, payloadJson: string): string {
  return `id: ${seq}\nevent: ${sanitizeEventType(type)}\ndata: ${serializeEventData(payloadJson)}\n\n`;
}

/**
 * Sleep that resolves immediately when `signal` aborts and always clears its
 * timer, so an aborted client never leaves a dangling timeout or a busy loop.
 */
export function abortableDelay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise<void>((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const done = () => {
      if (timer !== undefined) clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    timer = setTimeout(done, ms);
    signal.addEventListener("abort", done, { once: true });
  });
}
