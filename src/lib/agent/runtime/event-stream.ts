/**
 * Pure helpers and bounded buffering for the persistent AgentRunEvent SSE stream.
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

/**
 * Hard ceiling on how long one SSE connection stays open. A reconnect resumes
 * from the durable cursor, so bounded lifetime is not data loss — it bounds the
 * resource a single (possibly stalled) client can pin on one worker.
 */
export const EVENT_CONNECTION_MAX_MS = 25_000;

/** Upper bound on frames buffered ahead of a slow consumer. */
export const EVENT_BUFFER_MAX_EVENTS = 100;

/** Upper bound on bytes buffered ahead of a slow consumer. */
export const EVENT_BUFFER_MAX_BYTES = 64 * 1024;

/**
 * Hard ceiling on a single serialized SSE frame's UTF-8 bytes. A single
 * oversized event must never be admitted into an otherwise-empty buffer, because
 * a payload of unbounded size would blow past the aggregate byte budget and pin
 * the connection. Oversized frames are rejected (never silently skipped with an
 * advanced cursor), so the stream closes and the client resumes from the same
 * cursor on reconnect.
 */
export const EVENT_FRAME_MAX_BYTES = 256 * 1024;

export interface EventStreamTuning {
  pageSize: number;
  pollMs: number;
  heartbeatMs: number;
  connectionMaxMs: number;
  bufferMaxEvents: number;
  bufferMaxBytes: number;
  frameMaxBytes: number;
}

/** Frozen defaults; exported so docs/tests can assert the contract. */
export const DEFAULT_EVENT_TUNING: EventStreamTuning = {
  pageSize: EVENT_PAGE_SIZE,
  pollMs: EVENT_POLL_MS,
  heartbeatMs: EVENT_HEARTBEAT_MS,
  connectionMaxMs: EVENT_CONNECTION_MAX_MS,
  bufferMaxEvents: EVENT_BUFFER_MAX_EVENTS,
  bufferMaxBytes: EVENT_BUFFER_MAX_BYTES,
  frameMaxBytes: EVENT_FRAME_MAX_BYTES,
};

function positiveInt(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw === "") return fallback;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value > 0 ? value : fallback;
}

/**
 * Resolve per-request tuning. Environment overrides are an operational seam and
 * a test seam only; unset (production) values always fall back to the frozen
 * defaults above. Never reads credentials or anything besides these knobs.
 */
export function readEventTuning(env: NodeJS.ProcessEnv = process.env): EventStreamTuning {
  return {
    pageSize: positiveInt(env.BIOGENIUS_EVENT_PAGE_SIZE, DEFAULT_EVENT_TUNING.pageSize),
    pollMs: positiveInt(env.BIOGENIUS_EVENT_POLL_MS, DEFAULT_EVENT_TUNING.pollMs),
    heartbeatMs: positiveInt(env.BIOGENIUS_EVENT_HEARTBEAT_MS, DEFAULT_EVENT_TUNING.heartbeatMs),
    connectionMaxMs: positiveInt(env.BIOGENIUS_EVENT_CONNECTION_MAX_MS, DEFAULT_EVENT_TUNING.connectionMaxMs),
    bufferMaxEvents: positiveInt(env.BIOGENIUS_EVENT_BUFFER_MAX_EVENTS, DEFAULT_EVENT_TUNING.bufferMaxEvents),
    bufferMaxBytes: positiveInt(env.BIOGENIUS_EVENT_BUFFER_MAX_BYTES, DEFAULT_EVENT_TUNING.bufferMaxBytes),
    frameMaxBytes: positiveInt(env.BIOGENIUS_EVENT_FRAME_MAX_BYTES, DEFAULT_EVENT_TUNING.frameMaxBytes),
  };
}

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
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done, { once: true });
  });
}

const utf8 = new TextEncoder();

function utf8ByteLength(value: string): number {
  return utf8.encode(value).byteLength;
}

/**
 * Bounded producer→consumer handoff for SSE frames.
 *
 * The route is the producer (polling pages and building frames); the
 * `ReadableStream.pull` is the consumer. Backpressure is applied on both sides:
 * `push` blocks while the buffer is at its event/byte ceiling, and `take`
 * blocks while it is empty. A slow client therefore throttles the producer at
 * the configured ceiling instead of letting enqueue, queries, or cursor advance
 * run unbounded. Aborting wakes both sides so nothing dangles.
 */
export class BoundedFrameBuffer {
  private frames: string[] = [];
  private bufferedBytes = 0;
  private takers: Array<{ resolve: (frame: string | null) => void }> = [];
  private spaceWaiters: Array<() => void> = [];
  private finished = false;

  constructor(
    private readonly maxEvents: number,
    private readonly maxBytes: number,
    private readonly maxFrameBytes: number,
  ) {}

  /** Number of frames currently buffered and not yet handed to the consumer. */
  get bufferedEvents(): number {
    return this.frames.length;
  }

  /** Byte size of the frames currently buffered. */
  get bufferedByteLength(): number {
    return this.bufferedBytes;
  }

  /**
   * Producer: enqueue one frame, waiting while the buffer is at its ceiling.
   *
   * A frame over `maxFrameBytes` is rejected immediately (returns `false`)
   * rather than being admitted into an empty buffer or silently dropped with an
   * advanced cursor — the caller must not advance its resume cursor on `false`.
   *
   * Delivery is exactly-once: if a consumer is already waiting, the frame is
   * handed straight to that waiter and never enters the queue; only a frame
   * with no waiting consumer is buffered. This removes the old double-delivery
   * bug where a frame was pushed *and* resolved to a taker, leaving a stale copy
   * in the queue for the next `take`.
   */
  async push(frame: string, signal: AbortSignal): Promise<boolean> {
    const bytes = utf8ByteLength(frame);
    // Oversized frame: reject before any buffer mutation. The producer must not
    // advance its cursor, so the client resumes from the same id on reconnect.
    if (bytes > this.maxFrameBytes) return false;

    while (!signal.aborted && !this.finished) {
      // If a consumer is already blocked in `take`, hand this frame to it
      // directly — no queue entry, no duplicate.
      const taker = this.takers.shift();
      if (taker) {
        taker.resolve(frame);
        return true;
      }

      const hasSpace = this.frames.length < this.maxEvents && this.bufferedBytes + bytes <= this.maxBytes;
      if (hasSpace) break;
      await this.waitForSpace(signal);
    }
    if (signal.aborted || this.finished) {
      // This producer may have received the only wakeup for a waiting taker
      // or newly available queue space. Pass it on if its own signal aborted.
      if (!this.finished) {
        const waiter = this.spaceWaiters.shift();
        if (waiter) waiter();
      }
      return false;
    }

    this.frames.push(frame);
    this.bufferedBytes += bytes;
    return true;
  }

  private waitForSpace(signal: AbortSignal): Promise<void> {
    return new Promise<void>((resolve) => {
      const wake = () => {
        signal.removeEventListener("abort", wake);
        this.spaceWaiters = this.spaceWaiters.filter((w) => w !== wake);
        resolve();
      };
      signal.addEventListener("abort", wake, { once: true });
      this.spaceWaiters.push(wake);
    });
  }

  /** Consumer: take the next frame, waiting while empty. `null` once closed. */
  async take(): Promise<string | null> {
    for (;;) {
      if (this.frames.length > 0) {
        const frame = this.frames.shift()!;
        this.bufferedBytes -= utf8ByteLength(frame);
        const waiter = this.spaceWaiters.shift();
        if (waiter) waiter();
        return frame;
      }
      if (this.finished) return null;
      // A direct handoff from `push` resolves this with the frame string; a
      // `close`/`abort` resolves it with null. Re-check `finished` on null.
      const handed = await new Promise<string | null>((resolve) => {
        this.takers.push({ resolve });
        // A legal frame may exceed the queued-byte budget. Wake its producer
        // so it can hand the frame directly to this consumer instead of both
        // sides waiting for queue space that can never fit it.
        const waiter = this.spaceWaiters.shift();
        if (waiter) waiter();
      });
      if (handed !== null) return handed;
    }
  }

  /** Producer finished normally: drain remaining frames, then end the stream. */
  close(): void {
    if (this.finished) return;
    this.finished = true;
    for (const taker of this.takers.splice(0)) taker.resolve(null);
    for (const waiter of this.spaceWaiters.splice(0)) waiter();
  }

  /** Abort: unblock producers (they return false) and consumers (they drain). */
  abort(): void {
    this.finished = true;
    for (const taker of this.takers.splice(0)) taker.resolve(null);
    for (const waiter of this.spaceWaiters.splice(0)) waiter();
  }
}
